#!/usr/bin/env node
// B1 mutation runner (design/29 section 1.13, docs/design/23-testing.md): a mutation is a committed
// patch, tools/mutations/<id>.patch, that breaks one guarded behaviour; the tests that guard it must go red, for the
// reason the patch names.
//
//   pnpm mutate <id>                     apply and leave applied (look around; the lock tools/mutations/.applied
//                                        stays until: pnpm mutate <id> --revert)
//   pnpm mutate <id> --revert            revert an applied mutation and remove the lock
//   pnpm mutate <id> --run [--no-baseline]
//                                        apply, run the patch's Run lines, revert: red for the named reason or not
//   pnpm mutate <id> [--no-baseline] -- <command...>
//                                        the same with this command instead of the Run lines (the Expect lines apply)
//   pnpm mutate <id> --learn             once per patch: run it and write its failed tests as its Expect lines
//   pnpm mutate --all [--unit] [--grep <re>] [--no-baseline]
//                                        every patch in turn (--unit: not the end-to-end ones), one table, the worst exit
//   pnpm mutate --list                   id, unit|e2e, first line of the description
//
// Patch header (the lines before the first "diff --git"):
//   <id>: <what it breaks>. Red: <files/titles, prose>
//   Run: pnpm mutate <id> -- <command>   1..n; every one must go red
//   Expect: <regexp>                     0..n after a Run, bound to it: each must match a FAILED test's name
//                                        ("<file> > <describe> > <title>" from the JSON report)
//   Build: <command>                     0..1: run on the clean tree before the baseline, after the patch is applied
//                                        and again after it is reverted
//   Timeout: <seconds>                   0..1 (default 180, 1800 with Build or a Playwright run)
//   Baseline: expected                   0..1: the clean-tree baseline is judged by the tests the Expect lines name
//                                        (each must be in the report and pass), not by the exit code and the other
//                                        tests (ab44-ab47: the golden run exits 1 wherever WebGPU does not draw)
//
// Exit: 0 red as expected | 1 stayed green | 2 runner error, NOT red (the command could not start, was killed or
// timed out, ran no test, was red for another reason; baseline already red; stale patch; lock present; dirty files)
// | 3 could not revert or rebuild (the lock stays) | 130 interrupted (reverted). A baseline that is not green leaves its
// JSON report at test-results/mutate-baseline/<id>.json (the release gate reads it).
// A vitest Run gets a JSON report through --outputFile.json; a Playwright run writes one when its command asks for the
// json reporter (PLAYWRIGHT_JSON_OUTPUT_FILE is set for it); any other command may write one in Playwright's shape to
// MUTATE_REPORT_FILE ({ suites: [{ title, specs: [{ title, ok }] }] }; golden:compositor does). A Run with no Expect line is judged by its exit code
// alone, with the word "unverified"; --all refuses it (exit 2).
// MUTATE_RUN_ENV (the release gate, O61): a JSON object keyed by a Run line's command text (as written after "--"),
// each value that Run's environment over the runner's: a string sets a variable, null removes it. The Run's baseline
// and its mutant run both get it, and the runner prints what it changed; anything else in it is a runner error (exit 2).
import { spawn, spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, relative } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = process.env.MUTATE_ROOT ?? join(dirname(fileURLToPath(import.meta.url)), '..');
const DIR = join(ROOT, 'tools', 'mutations');
const LOCK = join(DIR, '.applied');

class Exit extends Error {
  constructor(code, msg) {
    super(msg);
    this.code = code;
  }
}

const git = (args) => spawnSync('git', args, { cwd: ROOT, stdio: 'inherit' }).status === 0;
const gitOut = (args) => spawnSync('git', args, { cwd: ROOT, encoding: 'utf8' }).stdout ?? '';
const treeSha = () =>
  createHash('sha1')
    .update(gitOut(['diff', 'HEAD']))
    .digest('hex');

/** Split a command line on spaces, "double" and 'single' quotes honoured (no shell). */
export function tokens(line) {
  const out = [];
  const re = /"([^"]*)"|'([^']*)'|(\S+)/g;
  for (let m = re.exec(line); m; m = re.exec(line)) out.push(m[1] ?? m[2] ?? m[3]);
  return out;
}

/** The header of a patch: description, Runs (each with its Expects), Build, Timeout. */
export function parseHeader(text, id) {
  const head = text.slice(0, Math.max(0, text.indexOf('diff --git')));
  const lines = head.split('\n');
  const runs = [];
  let build;
  let timeout;
  let baseline;
  for (const l of lines.slice(1)) {
    const run = /^Run: pnpm mutate (\S+) -- (.+)$/.exec(l);
    if (run) {
      if (run[1] !== id) throw new Exit(2, `mutation ${id}: a Run line names ${run[1]}`);
      runs.push({ text: run[2], argv: tokens(run[2]), expect: [] });
      continue;
    }
    const ex = /^Expect: (.+)$/.exec(l);
    if (ex) {
      if (!runs.length) throw new Exit(2, `mutation ${id}: an Expect line before any Run`);
      runs.at(-1).expect.push(new RegExp(ex[1]));
      continue;
    }
    const b = /^Build: (.+)$/.exec(l);
    if (b) build = tokens(b[1]);
    const t = /^Timeout: (\d+)$/.exec(l);
    if (t) timeout = Number(t[1]);
    const bl = /^Baseline: (.*)$/.exec(l);
    if (bl) {
      if (bl[1] !== 'expected')
        throw new Exit(2, `mutation ${id}: Baseline: ${bl[1]} (only "expected" is known)`);
      baseline = 'expected';
    }
  }
  const e2e = !!build || runs.some((r) => r.text.includes('playwright'));
  return {
    desc: lines[0] ?? '',
    runs,
    build,
    e2e,
    baseline,
    timeoutMs: 1000 * (timeout ?? (e2e ? 1800 : 180)),
  };
}

/**
 * Total, failed and skipped test names of a vitest or Playwright JSON report. Skipped: vitest 'skipped', 'pending' or
 * 'todo'; a Playwright spec whose every test has status 'skipped' (a report without `tests`, a command of its own
 * writing Playwright's shape, has none).
 */
export function readReport(rep) {
  if (Array.isArray(rep.testResults)) {
    const failed = [];
    const names = [];
    const skipped = [];
    for (const f of rep.testResults)
      for (const a of f.assertionResults ?? []) {
        const n = [relative(ROOT, f.name), ...(a.ancestorTitles ?? []), a.title].join(' > ');
        names.push(n);
        if (a.status === 'failed') failed.push(n);
        if (['skipped', 'pending', 'todo'].includes(a.status)) skipped.push(n);
      }
    return { total: rep.numTotalTests ?? 0, failed, names, skipped };
  }
  const failed = [];
  const names = [];
  const skipped = [];
  let total = 0;
  const walk = (s, path) => {
    const p = s.title ? [...path, s.title] : path;
    for (const x of s.specs ?? []) {
      total++;
      const n = [...p, x.title].join(' > ');
      names.push(n);
      if (x.ok === false) failed.push(n);
      if (x.tests?.length && x.tests.every((t) => t.status === 'skipped')) skipped.push(n);
    }
    for (const c of s.suites ?? []) walk(c, p);
  };
  for (const s of rep.suites ?? []) walk(s, []);
  return { total, failed, names, skipped };
}

/**
 * Whether a clean-tree run is a green baseline (null) or why not. Plain: it exits 0, reports no failed test and, with a
 * report, ran at least one. 'expected' (a Baseline: expected header): only the tests the Expect lines name are judged;
 * each Expect must match a test of the report, and none of the tests it matches may have failed. Both (GateFix7): a
 * baseline vouches only for tests it ran, so with a report it is not green when every test was skipped, or when every
 * test an Expect line matches was skipped (gate epoch 7: i1's only test skipped without site/vm and passed as green).
 */
export function baselineWhy(r, expect, mode) {
  if (r.error || r.signal || r.code === null)
    return `runner error (${r.error ?? r.signal ?? 'no exit code'})`;
  const skipped = r.skipped ?? [];
  const ranNone = () =>
    r.report && r.total > 0 && skipped.length >= r.total
      ? `no test ran on the clean tree: ${skipped.length} skipped`
      : null;
  const expectSkipped = () => {
    for (const e of expect) {
      const hit = r.names.filter((n) => e.test(n));
      if (hit.length && hit.every((n) => skipped.includes(n)))
        return `skipped on the clean tree: ${hit.join(' | ')}`;
    }
    return null;
  };
  if (mode !== 'expected') {
    if (r.code !== 0 || r.failed.length || (r.report && r.total === 0))
      return 'already red on the clean tree';
    return r.report ? (ranNone() ?? expectSkipped()) : null;
  }
  if (!expect.length) return 'Baseline: expected with no Expect line';
  if (!r.report) return 'no JSON report to judge the Expect lines by';
  for (const e of expect) {
    if (!r.names.some((n) => e.test(n))) return `no test of the clean run matches ${e}`;
    const bad = r.failed.filter((n) => e.test(n));
    if (bad.length) return `already red: ${bad.join(' | ')}`;
  }
  return expectSkipped();
}

/** The verdict of one Run: [0 red | 1 green | 2 runner error, reason]. */
export function verdict(r, expect) {
  if (r.error || r.signal || r.code === null)
    return [2, `runner error (${r.error ?? r.signal ?? 'no exit code'}), not red`];
  if (r.code === 0) return [1, 'stayed GREEN'];
  if (r.report && r.total === 0) return [2, 'no tests ran (renamed file? filter matched nothing?)'];
  if (!expect.length)
    return [
      0,
      r.report
        ? `red, ${r.failed.length}/${r.total} failed (unverified: no Expect)`
        : 'red by exit code (unverified: no report, no Expect)',
    ];
  if (!r.report) return [2, 'no JSON report to check the Expect lines against'];
  const miss = expect.filter((e) => !r.failed.some((n) => e.test(n)));
  if (miss.length)
    return [
      2,
      `red for another reason: no failed test matches ${miss.map(String).join(', ')}; failed: ${r.failed.join(' | ')}`,
    ];
  return [0, `red, ${r.failed.length}/${r.total} failed, every Expect matched`];
}

let child = null;
let interrupted = false;

/**
 * Stopping a run (a timeout or an interrupt). The run is spawned as a process-group leader. Its descendants are noted
 * first, then the group gets SIGINT, as a terminal's Ctrl-C would, so Playwright stops gracefully and writes its report;
 * whatever of the group is left after the grace gets SIGKILL (Playwright's workers ignore SIGINT and SIGTERM). Last,
 * every process group a noted descendant leads is killed: Playwright starts its web server and its browser each in a
 * group of its own, and under `pnpm exec` the runner can die before it stops them. A plain SIGTERM to the leader left
 * Playwright's worker, browser and web server running (gate epoch 6; GateFix6).
 */
const GRACE_MS = Number(process.env.MUTATE_KILL_GRACE_MS ?? 90000);
const kill = (pid, s) => {
  try {
    process.kill(pid, s);
    return true;
  } catch {
    return false; // gone
  }
};
/** The descendants of a process, as [pid, pgid] pairs, from one `ps` listing. */
function descendants(root) {
  const ps = spawnSync('ps', ['-A', '-o', 'pid=,ppid=,pgid='], { encoding: 'utf8' }).stdout ?? '';
  const rows = ps
    .split('\n')
    .map((l) => l.trim().split(/\s+/).map(Number))
    .filter((r) => r.length === 3);
  const out = [];
  const seen = new Set([root]);
  for (let grew = true; grew; ) {
    grew = false;
    for (const [pid, ppid, pgid] of rows)
      if (seen.has(ppid) && !seen.has(pid)) {
        seen.add(pid);
        out.push([pid, pgid]);
        grew = true;
      }
  }
  return out;
}
function stopRun(c) {
  if (c.stopping) return;
  c.stopping = descendants(c.pid);
  kill(-c.pid, 'SIGINT');
  c.graceTimer = setTimeout(() => kill(-c.pid, 'SIGKILL'), GRACE_MS);
}
/** After the leader of a stopped run exits: waits for its group (the grace's SIGKILL ends it), then sweeps the rest. */
async function reapRun(c) {
  const t0 = Date.now();
  while (kill(-c.pid, 0) && Date.now() - t0 < GRACE_MS + 5000) await new Promise((ok) => setTimeout(ok, 100));
  clearTimeout(c.graceTimer);
  const own = new Set([c.pid, process.pid]);
  for (const [pid, pgid] of c.stopping) {
    if (pgid === pid && !own.has(pgid)) kill(-pgid, 'SIGKILL');
    kill(pid, 'SIGKILL');
  }
}

/** MUTATE_RUN_ENV read and checked: { [run text]: { [name]: string | null } } ({} when unset). */
export function runEnvSpec(raw) {
  if (raw === undefined || raw === '') return {};
  let spec;
  try {
    spec = JSON.parse(raw);
  } catch {
    throw new Exit(2, `MUTATE_RUN_ENV is not JSON: ${raw}`);
  }
  const obj = (x) => x !== null && typeof x === 'object' && !Array.isArray(x);
  if (!obj(spec)) throw new Exit(2, `MUTATE_RUN_ENV is not an object of Run lines: ${raw}`);
  for (const [text, over] of Object.entries(spec))
    if (!obj(over) || Object.values(over).some((v) => v !== null && typeof v !== 'string'))
      throw new Exit(2, `MUTATE_RUN_ENV for "${text}" is not an object of strings and nulls`);
  return spec;
}

/** A Run's environment: `base` with its MUTATE_RUN_ENV entry applied (a string sets, null removes). */
export function runEnvFor(base, text, spec) {
  const over = spec[text];
  if (!over) return base;
  const e = { ...base };
  for (const [k, v] of Object.entries(over)) {
    if (v === null) delete e[k];
    else e[k] = v;
  }
  return e;
}

/** What a Run's MUTATE_RUN_ENV entry changes, printed before its first run ('' when nothing). */
export function runEnvNote(id, text, spec) {
  const over = spec[text];
  if (!over) return '';
  const unset = Object.keys(over).filter((k) => over[k] === null);
  const set = Object.keys(over).filter((k) => over[k] !== null);
  return `${id}: Run "${text}": MUTATE_RUN_ENV ${[
    unset.length ? `unsets ${unset.join(', ')}` : '',
    set.length ? `sets ${set.map((k) => `${k}=${over[k]}`).join(', ')}` : '',
  ]
    .filter(Boolean)
    .join('; ')}`;
}

/** Run one command: resolves {code, signal, error, total, failed[], report} (report: a JSON report was read). */
function exec(argv, timeoutMs, baseEnv = process.env) {
  const tmp = mkdtempSync(join(tmpdir(), 'mutate-'));
  const json = join(tmp, 'report.json');
  const args = [...argv];
  if (args.includes('vitest'))
    args.push('--reporter=default', '--reporter=json', `--outputFile.json=${json}`);
  return new Promise((resolve) => {
    let error;
    const c = spawn(args[0], args.slice(1), {
      cwd: ROOT,
      stdio: 'inherit',
      shell: false,
      // its own process group, so a timeout or an interrupt stops every process of the run (stopRun)
      detached: true,
      // Playwright's JSON report to the file, for a Playwright run only (a vitest run that lists Playwright tests
      // itself must keep its stdout). MUTATE_REPORT_FILE: a command of its own (golden:compositor) writes a report in
      // Playwright's shape there, so its Expect lines can be checked too.
      env: args.includes('vitest')
        ? baseEnv
        : { ...baseEnv, PLAYWRIGHT_JSON_OUTPUT_FILE: json, MUTATE_REPORT_FILE: json },
    });
    child = c;
    const timer = setTimeout(() => {
      error = `timeout after ${Math.round(timeoutMs / 1000)} s`;
      stopRun(c);
    }, timeoutMs);
    c.on('error', (e) => {
      error = e.code ?? String(e);
    });
    c.on('close', async (code, signal) => {
      clearTimeout(timer);
      child = null;
      if (c.stopping) await reapRun(c);
      const r = {
        code,
        signal,
        error,
        total: 0,
        failed: [],
        names: [],
        skipped: [],
        report: false,
        raw: undefined,
      };
      try {
        r.raw = readFileSync(json, 'utf8');
        Object.assign(r, readReport(JSON.parse(r.raw)), { report: true });
      } catch {
        // no report: judged by the exit code (and Expect lines then cannot be checked)
      }
      rmSync(tmp, { recursive: true, force: true });
      resolve(r);
    });
  });
}

const baselines = new Map();

/** One mutation: preconditions, baseline, apply under the lock, build, runs, revert, rebuild. */
async function runOne(id, opts) {
  const patch = join(DIR, `${id}.patch`);
  if (!existsSync(patch)) throw new Exit(2, `mutation ${id}: no patch ${relative(ROOT, patch)}`);
  const h = parseHeader(readFileSync(patch, 'utf8'), id);
  const runs = opts.command
    ? [{ text: opts.command.join(' '), argv: opts.command, expect: h.runs.flatMap((r) => r.expect) }]
    : h.runs;
  if (!runs.length) throw new Exit(2, `mutation ${id}: no Run line and no command`);
  if (opts.requireExpect && runs.some((r) => !r.expect.length))
    throw new Exit(2, `mutation ${id}: a Run without an Expect line`);
  const spec = runEnvSpec(process.env.MUTATE_RUN_ENV);
  const envOf = (run) => runEnvFor(process.env, run.text, spec);
  for (const run of runs) {
    const note = runEnvNote(id, run.text, spec);
    if (note) console.log(note);
  }
  if (existsSync(LOCK))
    throw new Exit(
      2,
      `lock ${relative(ROOT, LOCK)} exists (${readFileSync(LOCK, 'utf8')}); run: pnpm mutate <id> --revert`,
    );
  const files = gitOut(['apply', '--numstat', patch])
    .split('\n')
    .filter(Boolean)
    .map((l) => l.split('\t')[2]);
  if (!files.length || spawnSync('git', ['apply', '--check', patch], { cwd: ROOT }).status !== 0)
    throw new Exit(2, `mutation ${id}: the patch does not apply (stale against the code?)`);
  if (gitOut(['status', '--porcelain', '--', ...files]) !== '')
    throw new Exit(2, `mutation ${id}: files the mutation touches are modified`);
  const before = treeSha();
  rmSync(join(ROOT, 'test-results', 'mutate-baseline', `${id}.json`), { force: true });
  if (opts.noBaseline) console.log(`mutation ${id}: baseline skipped`);
  else {
    // GateFix7: the baseline runs on the clean tree as its Build line builds it, the state the mutant's run is compared
    // with and the one the rebuild after the revert leaves (epoch 7: i1's site/vm existed only after its Build line).
    if (
      h.build &&
      runs.some((run) => !baselines.has(run.text)) &&
      (await exec(h.build, h.timeoutMs)).code !== 0
    )
      throw new Exit(2, `mutation ${id}: Build failed on the clean tree (before the baseline), not red`);
    for (const run of runs) {
      if (baselines.has(run.text)) continue;
      const r = await exec(run.argv, h.timeoutMs, envOf(run));
      const why = baselineWhy(r, run.expect, h.baseline);
      if (why && r.raw !== undefined) {
        // For the release gate (tier 2): it re-runs a baseline whose only failures are a listed environment reason.
        mkdirSync(join(ROOT, 'test-results', 'mutate-baseline'), { recursive: true });
        writeFileSync(join(ROOT, 'test-results', 'mutate-baseline', `${id}.json`), r.raw);
      }
      if (why)
        throw new Exit(
          2,
          h.baseline === 'expected'
            ? `mutation ${id}: baseline is not green (Baseline: expected; ${why}) for: ${run.text}`
            : `mutation ${id}: baseline is not green (${why}) for: ${run.text}`,
        );
      baselines.set(run.text, true);
    }
  }
  writeFileSync(LOCK, JSON.stringify({ id, pid: process.pid, at: new Date().toISOString() }), { flag: 'wx' });
  const results = [];
  let failure;
  try {
    if (!git(['apply', patch])) throw new Exit(2, `mutation ${id}: the patch does not apply`);
    if (h.build && (await exec(h.build, h.timeoutMs)).code !== 0)
      throw new Exit(2, `mutation ${id}: Build failed with the mutation applied (not red)`);
    for (const run of runs) {
      if (interrupted) break;
      const r = await exec(run.argv, h.timeoutMs, envOf(run));
      results.push({ run, r, v: verdict(r, run.expect) });
    }
  } catch (e) {
    failure = e;
  } finally {
    const reverted = git(['apply', '-R', patch]) || git(['checkout', '--', ...files]);
    let rebuilt = true;
    if (reverted && h.build) rebuilt = (await exec(h.build, h.timeoutMs)).code === 0;
    if (reverted && rebuilt && treeSha() === before) rmSync(LOCK, { force: true });
    else
      failure = new Exit(
        3,
        `mutation ${id}: NOT restored (reverted=${reverted} rebuilt=${rebuilt}); lock kept`,
      );
  }
  if (failure) throw failure;
  if (interrupted) throw new Exit(130, `mutation ${id}: interrupted, reverted`);
  let worst = 0;
  results.forEach(({ run, r, v }, i) => {
    console.log(
      `${id}  run ${i + 1}  ${r.report ? `${r.failed.length}/${r.total}` : `exit ${r.code}`}  ${v[1]}  (${run.text})`,
    );
    if (v[0] === 0 && run.expect.length)
      for (const n of r.failed) if (!run.expect.some((e) => e.test(n))) console.log(`${id}  also red: ${n}`);
    worst = Math.max(worst, v[0]);
  });
  return { worst, results };
}

/** Writes the failed tests of a red run as the patch's Expect lines (one per Run, at most three names each). */
function learn(id, results) {
  const patch = join(DIR, `${id}.patch`);
  const text = readFileSync(patch, 'utf8');
  const at = text.indexOf('diff --git');
  if (/^Expect: /m.test(text.slice(0, at))) throw new Exit(2, `mutation ${id}: has Expect lines already`);
  const esc = (s) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  const out = [];
  let ri = 0;
  for (const l of text.slice(0, at).split('\n')) {
    out.push(l);
    if (!l.startsWith('Run: ')) continue;
    const r = results[ri++]?.r;
    if (!r?.report || !r.failed.length)
      throw new Exit(2, `mutation ${id}: run ${ri} gave no failed test names`);
    for (const n of r.failed.slice(0, 3)) out.push(`Expect: ${esc(n)}`);
  }
  writeFileSync(patch, out.join('\n') + text.slice(at));
  console.log(`mutation ${id}: Expect lines written`);
}

const onSig = () => {
  interrupted = true;
  if (child) stopRun(child);
};

async function main(argv) {
  const list = () =>
    readdirSync(DIR)
      .filter((f) => f.endsWith('.patch'))
      .sort()
      .map((f) => f.replace(/\.patch$/, ''));
  if (argv[0] === '--list') {
    for (const id of list()) {
      const h = parseHeader(readFileSync(join(DIR, `${id}.patch`), 'utf8'), id);
      console.log(`${id}\t${h.e2e ? 'e2e' : 'unit'}\t${h.desc}`);
    }
    return 0;
  }
  process.on('SIGINT', onSig);
  process.on('SIGTERM', onSig);
  process.on('SIGHUP', onSig);
  const noBaseline = argv.includes('--no-baseline');
  if (argv[0] === '--all') {
    if (gitOut(['status', '--porcelain', '--untracked-files=no']) !== '')
      throw new Exit(2, 'mutate --all: the working tree is not clean');
    const gi = argv.indexOf('--grep');
    const grep = gi >= 0 ? new RegExp(argv[gi + 1]) : null;
    const rows = [];
    let worst = 0;
    for (const id of list()) {
      if (grep && !grep.test(id)) continue;
      if (argv.includes('--unit') && parseHeader(readFileSync(join(DIR, `${id}.patch`), 'utf8'), id).e2e)
        continue;
      const t0 = Date.now();
      let code;
      let detail;
      try {
        const o = await runOne(id, { noBaseline, requireExpect: true });
        code = o.worst;
        detail = o.results.map((x) => x.v[1]).join('; ');
      } catch (e) {
        if (!(e instanceof Exit)) throw e;
        code = e.code;
        detail = e.message;
      }
      rows.push({ id, verdict: code, seconds: Math.round((Date.now() - t0) / 1000), detail });
      worst = Math.max(worst, code === 130 ? 3 : code);
      if (code === 3 || code === 130) break;
    }
    console.log('\nid\tverdict\tseconds\tdetail');
    const name = (c) => ['red', 'GREEN', 'error', 'NOT RESTORED'][c] ?? String(c);
    for (const r of rows) console.log(`${r.id}\t${name(r.verdict)}\t${r.seconds}\t${r.detail}`);
    mkdirSync(join(ROOT, 'test-results'), { recursive: true });
    writeFileSync(join(ROOT, 'test-results', 'mutations.json'), JSON.stringify(rows, null, 1));
    return worst;
  }
  const id = argv[0];
  if (!id || !/^[\w.-]+$/.test(id))
    throw new Exit(
      2,
      'usage: pnpm mutate <id> [--revert | --run | --learn | -- <command...>] | --all [--unit] | --list',
    );
  const patch = join(DIR, `${id}.patch`);
  if (argv[1] === '--revert') {
    const ok = git(['apply', '-R', patch]);
    rmSync(LOCK, { force: true });
    return ok ? 0 : 1;
  }
  const dash = argv.indexOf('--');
  if (argv.length === 1) {
    if (existsSync(LOCK)) throw new Exit(2, `lock ${relative(ROOT, LOCK)} exists; revert first`);
    if (!git(['apply', patch]))
      throw new Exit(2, `mutation ${id}: the patch does not apply (stale against the code?)`);
    writeFileSync(LOCK, JSON.stringify({ id, pid: process.pid, at: new Date().toISOString() }));
    console.log(`mutation ${id} applied; revert with: pnpm mutate ${id} --revert`);
    return 0;
  }
  const o = await runOne(id, { noBaseline, ...(dash >= 0 ? { command: argv.slice(dash + 1) } : {}) });
  if (argv[1] === '--learn' && o.worst === 0) learn(id, o.results);
  if (o.worst === 1) console.error(`mutation ${id} stayed GREEN: the guarding test did not catch it`);
  else if (o.worst === 0) console.log(`mutation ${id}: red as expected, reverted`);
  return o.worst;
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  main(process.argv.slice(2)).then(
    (code) => process.exit(code),
    (e) => {
      console.error(e instanceof Exit ? e.message : e);
      process.exit(e instanceof Exit ? e.code : 2);
    },
  );
}
