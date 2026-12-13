#!/usr/bin/env node
// B1 release-gate driver (rebuild plan section 5, owner Q134 and Q137; guidance 27). Run from the gate worktree:
//
//   node docs/design/29-b1/gate/gate.mjs run       resume or start the gate at this worktree's code key
//   node docs/design/29-b1/gate/gate.mjs status    the verdict, recomputed from the ledger only (--json for JSON)
//   node docs/design/29-b1/gate/gate.mjs summary   the PR block (markdown), from the ledger only
//   node docs/design/29-b1/gate/gate.mjs reopen O<n>  a new attempt at this code key after an over-budget exit, or
//                                                    after a stop on lint confined to docs/design/29-b1/ (O44)
//   ... reopen O<n> --run-mode <plan entry> <run id> [--dry-run]  after a stop the owner answered with a change to
//                                                    how the stopped run is run (O75); --dry-run writes nothing
//
// The verdict is a function of the ledger (GATE_LEDGER, append-only JSON lines) and nothing else. The code key is the
// hash of `git ls-tree -r HEAD` without docs/design/29-b1/, so gate notes and this driver do not change it. A run
// start with no end is `interrupted` on resume and run again (cap per item). A stop is sticky per code key. Timing
// runs (tier 0, arms) are never niced; tier 5 is pinned to CPUs 0,1. A heavy run holds /dev/shm/b1/heavy.lock for
// that run only; its machine time starts when the lock is held. Only process groups this driver recorded are ever
// killed, never by name. Exit: 0 passed or done with the tiers asked, 2 stopped, 3 projection over the ceiling, 5 not
// started because `biome check docs/design/29-b1/` fails (O44: no record written, so a docs slip never uses a key), or
// because a mutation's Build line builds the Pages VM and the plan's mutation environment has no Node 24 (GateFix7).
import { spawn, spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import {
  appendFileSync,
  closeSync,
  existsSync,
  fsyncSync,
  mkdirSync,
  openSync,
  readFileSync,
  rmSync,
  statSync,
  utimesSync,
  writeFileSync,
} from 'node:fs';
import { dirname, join } from 'node:path';

const ROOT = spawnSync('git', ['rev-parse', '--show-toplevel'], { encoding: 'utf8' }).stdout.trim();
const PLAN_FILE = process.env.GATE_PLAN ?? join(ROOT, 'docs/design/29-b1/gate/gate-plan.json');
const PLAN = JSON.parse(readFileSync(PLAN_FILE, 'utf8'));
const LEDGER =
  process.env.GATE_LEDGER ??
  '/tmp/claude-0/-home-user-ordo/59de8d68-d788-50c0-9fba-2ec7fa311cc3/scratchpad/b1r/gate/ledger.jsonl';
const DIR = dirname(LEDGER);
const LOGS = join(DIR, 'logs');
const HB = join(DIR, 'heartbeat');
const HEAVY = process.env.GATE_HEAVY_LOCK ?? '/dev/shm/b1/heavy.lock';
const EXCLUDE = 'docs/design/29-b1/';
const UPTO = Number(process.env.GATE_UPTO ?? 3); // the last tier this invocation runs (GATE_UPTO=4: tier 4's group)
const BIOME = process.env.GATE_BIOME ?? 'pnpm exec biome';

const sh = (c, cwd = ROOT) => {
  const r = spawnSync('bash', ['-c', c], { cwd, encoding: 'utf8', maxBuffer: 1 << 28 });
  return { code: r.status ?? 128, out: (r.stdout ?? '').trim(), err: (r.stderr ?? '').trim() };
};
const sha = (s) => createHash('sha256').update(s).digest('hex').slice(0, 16);
const now = () => new Date().toISOString();
const round = (x) => Math.round(x * 100) / 100;

/** The code key: every tracked path at HEAD except docs/design/29-b1/ (gate notes, this driver). */
export function codeKeyOf(lsTree) {
  return sha(
    lsTree
      .split('\n')
      .filter((l) => l && !l.split('\t')[1]?.startsWith(EXCLUDE))
      .join('\n'),
  );
}
const codeKey = (cwd = ROOT) => codeKeyOf(sh('git ls-tree -r HEAD', cwd).out);
/** `biome check` at error level over the given paths (O44); its exit code and output. */
const biome = (paths) => sh(`${BIOME} check --diagnostic-level=error ${paths}`);
/** O44: why `run` may not start (the docs folder fails biome), or null. Pure over the check's result. */
export const docsLintPreflight = (r) =>
  r.code === 0
    ? null
    : `biome check ${EXCLUDE} fails (exit ${r.code}); fix it before the gate starts (no record written)\n${r.out}\n${r.err}`.trim();
const dirty = (cwd = ROOT) => sh(`git status --porcelain -- . ':(exclude)${EXCLUDE}'`, cwd).out;
const distHash = () =>
  sha(sh('find apps/*/dist site -type f -print0 2>/dev/null | sort -z | xargs -0 sha256sum').out);

// ---------- ledger ----------
export function readLedger(file = LEDGER) {
  if (!existsSync(file)) return [];
  return readFileSync(file, 'utf8')
    .split('\n')
    .filter(Boolean)
    .map((l) => JSON.parse(l));
}
let KEY;
let HEAD;
function put(type, o = {}) {
  mkdirSync(DIR, { recursive: true });
  const fd = openSync(LEDGER, 'a');
  appendFileSync(fd, `${JSON.stringify({ v: 1, t: now(), head: HEAD, codeKey: KEY, type, ...o })}\n`);
  fsyncSync(fd);
  closeSync(fd);
}
/**
 * The records of the current attempt at a code key: those after its last `reopen`. Guidance 27: an over-budget exit
 * writes no stop, and a plan change other than the ceiling voids the attempt; `reopen` records that void with the
 * decision that made it (O41 changed the timing tiers' environment, so epoch 3's projection no longer measured what
 * the gate runs). Earlier attempts stay in the ledger and in the summary's machine time.
 */
export const attemptOf = (rs) => rs.slice(rs.findLastIndex((r) => r.type === 'reopen') + 1);
/**
 * O44: a stop whose only failure is the tier-1 lint run (exit 1, biome's error exit) is a docs-only stop when the
 * whole tree now passes `biome check` and docs/design/29-b1/ does too. The code key covers every tracked path outside
 * that folder and tier 1 refuses a dirty tree, so the files outside it are the ones the stopped run linted: if they
 * pass now they passed then, and the error was confined to docs/design/29-b1/. `lintNow()` runs the two checks and
 * is called only for a stop of that shape.
 */
export function docsLintStopRefusal(cur, lintNow) {
  const st = cur.filter((r) => r.type === 'stop');
  const bad = cur.filter((r) => r.type === 'run-end' && r.outcome !== 'pass' && r.outcome !== 'void');
  const s = st[0];
  if (st.length !== 1 || s.tier !== 1 || s.item !== 'lint' || s.reason !== 'fail')
    return 'the attempt stopped: a stop is sticky per code key';
  if (bad.length !== 1 || bad[0].item !== 'lint' || bad[0].exit !== 1)
    return 'the attempt stopped: a stop is sticky per code key (not a lint-only failure)';
  const now = lintNow();
  if (!now.docs) return `the lint stop is not cleared: biome check ${EXCLUDE} still fails`;
  if (!now.all)
    return 'the attempt stopped: a stop is sticky per code key (lint fails outside docs/design/29-b1/)';
  return null;
}
/** A run's id: its log name without the key and attempt (`t3-e2e-chromium-3840-00-try1`). */
export const runIdOf = (r) =>
  `t${r.tier}-${r.item.replace(/[^\w.-]+/g, '_')}-${String(r.idx).padStart(2, '0')}-try${r.try}`;
/** The stopped run of an attempt: the last run-start of the stop's tier, item and index (null if none). */
export const stoppedRunOf = (cur) => {
  const s = cur.find((r) => r.type === 'stop');
  return s
    ? (cur.findLast(
        (r) => r.type === 'run-start' && r.tier === s.tier && r.item === s.item && r.idx === s.idx,
      ) ?? null)
    : null;
};
/**
 * O75 (Q191): a stop the owner answered with a change to how the stopped run is run (O72 for epoch 15's
 * e2e-chromium-3840 stop). `m.entry` names the plan entry the answer changed (`m.hasEntry(entry)`: it is in the plan
 * now), `m.run` the stopped run's id (runIdOf); the plan must differ from the one at gate-start, and the switch the
 * driver now selects for the stopped item (`m.glNow(stop)`: 'on' | 'off', null when it cannot say) must differ from the
 * one the stopped run had. Anything else stays sticky.
 */
export function runModeRefusal(cur, planHash, m) {
  const s = cur.find((r) => r.type === 'stop');
  const run = stoppedRunOf(cur);
  if (!m.entry || !m.hasEntry(m.entry))
    return `name the plan entry the answer changed (got ${String(m.entry)})`;
  if (!run || m.run !== runIdOf(run))
    return `name the stopped run (${run ? runIdOf(run) : 'none recorded'}; got ${String(m.run)})`;
  if (cur.find((r) => r.type === 'gate-start')?.plan === planHash)
    return 'the plan did not change since gate-start: the stopped run would be run the same way';
  const now = m.glNow(s);
  if (run.gl !== 'on' && run.gl !== 'off')
    return 'the attempt stopped: a stop is sticky per code key (the stopped run recorded no switch)';
  if (now !== 'on' && now !== 'off')
    return "the attempt stopped: a stop is sticky per code key (the driver cannot recompute the stopped run's switch)";
  if (now === run.gl)
    return `the attempt stopped: a stop is sticky per code key (the stopped run would be run the same way: switch ${now})`;
  return null;
}
/** Why the current attempt may not be reopened, or null. A stop is sticky (except a docs-only lint stop, O44); a
 * stop-free attempt reopens only after an owner-decided budget exit. */
export function reopenRefusal(
  rs,
  planHash,
  decision,
  lintNow = () => ({ docs: false, all: false }),
  runMode = null,
) {
  const cur = attemptOf(rs);
  if (!cur.length) return 'nothing to reopen at this code key';
  if (runMode && !cur.some((r) => r.type === 'stop'))
    return 'no stop in this attempt: --run-mode answers a stop (O75)';
  if (cur.some((r) => r.type === 'stop')) {
    if (!/^[OQ]\d+$/.test(decision ?? '')) return 'name the owner or orchestrator decision (O<n> or Q<n>)';
    return runMode ? runModeRefusal(cur, planHash, runMode) : docsLintStopRefusal(cur, lintNow);
  }
  if (cur.findLast((r) => r.type === 'budget')?.verdict !== 'over')
    return 'only an over-budget attempt (Q137) is reopened';
  if (!/^[OQ]\d+$/.test(decision ?? '')) return 'name the owner or orchestrator decision (O<n> or Q<n>)';
  if (cur.find((r) => r.type === 'gate-start')?.plan === planHash)
    return 'the plan did not change: the same plan would give the same projection';
  return null;
}
const mine = () => attemptOf(readLedger().filter((r) => r.codeKey === KEY));
/** Machine minutes: every run's held-lock time, timing runs, interrupted partial time. */
export const spentMin = (rs) =>
  round(rs.reduce((a, r) => a + (r.type === 'run-end' || r.type === 'interrupted' ? (r.min ?? 0) : 0), 0));
const beat = () => {
  const n = new Date();
  try {
    utimesSync(HB, n, n);
  } catch {
    writeFileSync(HB, '');
  }
};

// ---------- one run (heavy lock held for this run only) ----------
/**
 * O39, scoped by O41: a run's environment is the caller's, then the plan's `env` (CHROMIUM_KEEP_GL_SWITCHES=1: this
 * container's Chromium wrapper then keeps the suite's --use-angle=swiftshader, as CI's browser does) for the tiers in
 * the plan's `envTiers` (1-3: correctness and goldens), then the run's own. Runs of any other tier (0, 4, 5, 6: the
 * timing tiers and the evidence tier) run without the plan's keys, even if the caller has them set, as in epoch 2.
 * Every run names its tier; a run without one is refused.
 */
export const runEnv = (base = process.env, extra = {}, tier, wide = false) => {
  if (!Number.isInteger(tier)) throw new Error(`runEnv: a run needs its tier (got ${String(tier)})`);
  const plan = PLAN.env ?? {};
  if (switchOn(tier, wide)) return { ...base, ...plan, ...extra };
  const e = { ...base, ...extra };
  for (const k of Object.keys(plan)) delete e[k];
  return e;
};

// ---------- O61: 3840 runs of tiers 1-3 without the switch ----------
/**
 * O61 (Q180): a run of tiers 1-3 that opens a 3840 window (`wide`) runs without the plan's `env`, as O41 runs the
 * timing tiers; a run with only 1080 windows keeps it. Tiers 0, 4, 5 and 6 stay as O41 set them (never).
 */
export const switchOn = (tier, wide) => (PLAN.envTiers ?? []).includes(tier) && !wide;
const SWITCH = () =>
  Object.entries(PLAN.env ?? {})
    .map(([k, v]) => `${k}=${v}`)
    .join(' ');
const SWITCH_KEYS = () => Object.keys(PLAN.env ?? {}).join(', ');
/**
 * O72 (Q189), O73 (Q190): a run drops the switch only when O61 (`wide`: its 3840 tests) or O65 (`o65`: arm I's
 * mutation Run line) asks for it and no test it selects lies outside the plan's `renderer2d.files` (`gpu`: the tests
 * that may open a renderer=webgpu window, which this container's Chromium cannot present without the switch).
 */
export const dropsSwitch = (wide, o65 = [], gpu = []) =>
  (wide.length > 0 || o65.length > 0) && gpu.length === 0;
/**
 * The line printed for every run (`name`), with the tests that turned the switch off: the 3840 ones (`wide`, O61) or,
 * for a tier-2 mutation Run line, the plan's `mutationSwitchOff` tests it selects (`o65`, O65: arm I); or, when O61 or
 * O65 asked for it but the run also selects tests outside `renderer2d.files` (`gpu`), those tests (O72: kept on).
 */
export const switchLine = (name, tier, wide, o65 = [], gpu = []) =>
  switchOn(tier, dropsSwitch(wide, o65, gpu))
    ? (wide.length > 0 || o65.length > 0) && gpu.length > 0
      ? `GATE: ${name}: ${SWITCH()} on (O72: ${gpu.length} test${gpu.length === 1 ? '' : 's'} outside renderer2d.files (windows not all renderer=2d): ${gpu.join('; ')})`
      : `GATE: ${name}: ${SWITCH()} on (O39, O61: 1080 only)`
    : !(PLAN.envTiers ?? []).includes(tier)
      ? `GATE: ${name}: ${SWITCH_KEYS()} off (O41: tier ${tier})`
      : wide.length
        ? `GATE: ${name}: ${SWITCH_KEYS()} off (O61: ${wide.length} test${wide.length === 1 ? '' : 's'} open${wide.length === 1 ? 's' : ''} a 3840 window: ${wide.join('; ')})`
        : `GATE: ${name}: ${SWITCH_KEYS()} off (O65: arm I's 1080 mutation Run line: ${o65.join('; ')})`;
/**
 * A Playwright command (a suite of tier 3 or a mutation's Run line) as the command that lists its own selection
 * (spec files, project, grep) as JSON; null for a command that is not Playwright. The pin, xvfb, the reporter, the
 * retries and --forbid-only are left out: they do not change which tests run.
 */
export function listCmdOf(cmd) {
  if (!/\bplaywright test\b|\bpnpm e2e\b/.test(cmd)) return null;
  const c = cmd
    .replace(/^((?:\w+=\S*\s+)*)(?:(?:xvfb-run -a|taskset -c \S+)\s+)+/, '$1')
    .replace(/\s--(?:reporter|retries)[= ]\S+/g, '')
    .replace(/\s--forbid-only\b/g, '');
  return `${c} --list --reporter=json`;
}
/** Every test of a JSON listing (Playwright's stdout, after any line it prints first): 'spec file > title', tags. */
function listedIn(out) {
  const at = out.indexOf('{');
  let j;
  try {
    j = JSON.parse(out.slice(at));
  } catch {
    throw new Error(`O61: the listing is not Playwright's JSON: ${out.slice(0, 300)}`);
  }
  const rows = [];
  const walk = (x, file) => {
    for (const sp of x.specs ?? []) rows.push({ file, name: `${file} > ${sp.title}`, tags: sp.tags ?? [] });
    for (const c of x.suites ?? []) walk(c, file);
  };
  for (const x of j.suites ?? []) walk(x, x.file);
  return rows;
}
/** The tests of a JSON listing tagged as opening a 3840 window, as 'spec file > title'. */
export function taggedIn(out) {
  const tag = PLAN.wide.tag.replace(/^@/, '');
  return listedIn(out)
    .filter((r) => r.tags.includes(tag))
    .map((r) => r.name);
}
/** O65: the tests of a JSON listing named in the plan's `mutationSwitchOff` (exact 'spec file > title'). */
export function o65In(out) {
  const named = PLAN.mutationSwitchOff?.tests ?? [];
  return listedIn(out)
    .map((r) => r.name)
    .filter((n) => named.includes(n));
}
/** O72: the tests of a JSON listing outside the plan's `renderer2d.files` (windows not all renderer=2d). */
export function gpuIn(out) {
  const files = PLAN.renderer2d?.files ?? [];
  return listedIn(out)
    .filter((r) => !files.includes(r.file))
    .map((r) => r.name);
}
/** Playwright's JSON listing of `cmd`'s own selection in `cwd`, or null for a command that is not Playwright. */
function listingOf(cmd, cwd = ROOT) {
  const list = listCmdOf(cmd);
  if (!list) return null;
  const r = spawnSync('bash', ['-c', list], {
    cwd,
    encoding: 'utf8',
    maxBuffer: 1 << 28,
    env: { ...process.env, PLAYWRIGHT_JSON_OUTPUT_FILE: '' },
  });
  if (r.status !== 0)
    throw new Error(`O61: listing failed (exit ${r.status}): ${list}: ${(r.stderr ?? '').slice(-400)}`);
  return r.stdout ?? '';
}
/** The 3840 tests `cmd` selects, listed by Playwright in `cwd` ([] for a command that is not Playwright). */
export function wideTitles(cmd, cwd = ROOT) {
  const out = listingOf(cmd, cwd);
  return out === null ? [] : taggedIn(out);
}
/** A suite's 3840 tests (O61) and its tests outside `renderer2d.files` (O72), from one listing of `cmd`. */
export function suiteSelection(cmd, cwd = ROOT) {
  const out = listingOf(cmd, cwd);
  return out === null ? { wide: [], gpu: [] } : { wide: taggedIn(out), gpu: gpuIn(out) };
}
/** O65: the plan's `mutationSwitchOff` tests `cmd` selects ([] for a command that is not Playwright). */
export function o65Titles(cmd, cwd = ROOT) {
  const out = listingOf(cmd, cwd);
  return out === null ? [] : o65In(out);
}
/**
 * A mutation's MUTATE_RUN_ENV (tools/mutate.mjs): its Run lines that open a 3840 window (`wideOf(text)` non-empty, O61)
 * or select a test of the plan's `mutationSwitchOff` (`o65Of(text)` non-empty, O65: arm I), and select no test outside
 * `renderer2d.files` (`gpuOf(text)` empty, O72), run without the plan's env keys in tiers 1-3; {} otherwise (no Run
 * changes, and tier 0's sample is O41's).
 */
export function mutRunEnv(runs, wideOf, tier, o65Of = () => [], gpuOf = () => []) {
  if (!(PLAN.envTiers ?? []).includes(tier)) return {};
  const out = {};
  for (const r of runs)
    if (dropsSwitch(wideOf(r.text), o65Of(r.text), gpuOf(r.text)))
      out[r.text] = Object.fromEntries(Object.keys(PLAN.env ?? {}).map((k) => [k, null]));
  return out;
}
/** O39/O41: printed at every start: which tiers get the plan's browser environment, and the O35 backstop. */
export const envLine = () => {
  const on = PLAN.envTiers ?? [];
  const off = [0, ...PLAN.tiers.map((t) => t.n)].filter((n) => !on.includes(n));
  const kv = Object.entries(PLAN.env ?? {})
    .map(([k, v]) => `${k}=${v}`)
    .join(' ');
  return `GATE: tiers ${on.join(', ')} run with ${kv} (O39, O41); tiers ${off.join(', ')} without; void patterns kept as a backstop (O35): ${Object.keys(PLAN.voids.reasons).join(', ')}`;
};

/**
 * Runs `cmd` under the heavy lock in its own process group; the group id is recorded in run-start so a resumed
 * driver kills exactly that group and nothing else. Machine time is measured from the moment the lock is held.
 */
function exec(cmd, base, { tier, pin, quiet, cwd = ROOT, env = {}, wide = false } = {}) {
  const t0f = `${base}.t0`;
  const waitQuiet = quiet
    ? `for i in $(seq 1 ${PLAN.quietWaitMin * 6}); do awk '{exit !($1 <= ${PLAN.loadMax})}' /proc/loadavg && break; sleep 10; done; awk '{exit !($1 <= ${PLAN.loadMax})}' /proc/loadavg || { echo 'GATE: not quiet' >&2; exit 97; }; `
    : '';
  const inner = `date +%s.%N > '${t0f}'; echo "gate $$ $(date -u +%FT%TZ) ${base}" > /dev/shm/b1/heavy.owner; ${waitQuiet}cat /proc/loadavg; ${pin ? `taskset -c ${pin} ` : ''}bash -c ${JSON.stringify(cmd)}`;
  mkdirSync(dirname(HEAVY), { recursive: true });
  const fd = openSync(`${base}.log`, 'a');
  return new Promise((res) => {
    const p = spawn('flock', [HEAVY, 'bash', '-c', inner], {
      cwd,
      detached: true,
      stdio: ['ignore', fd, fd],
      env: runEnv(process.env, env, tier, wide),
    });
    put('run-pid', { base, pgid: p.pid });
    const hb = setInterval(beat, 20_000);
    p.on('exit', (code, sig) => {
      clearInterval(hb);
      closeSync(fd);
      let t0 = Date.now() / 1000;
      try {
        t0 = Number(readFileSync(t0f, 'utf8'));
      } catch {}
      res({ exit: code ?? 128, sig, min: round((Date.now() / 1000 - t0) / 60) });
    });
  });
}

/** Kills a recorded process group if it is still ours (its leader's command line names the run's log base). */
function killRecorded(pgid, base) {
  try {
    const cmdline = readFileSync(`/proc/${pgid}/cmdline`, 'utf8');
    if (!cmdline.includes(base)) return false;
    process.kill(-pgid, 'SIGTERM');
    spawnSync('sleep', ['5']);
    try {
      process.kill(-pgid, 'SIGKILL');
    } catch {}
    return true;
  } catch {
    return false;
  }
}

// ---------- judging reports ----------
/** Every test of a Playwright JSON report: file, title path, status, runs, error messages. */
export function pwRows(report) {
  const out = [];
  const walk = (s, parent) => {
    const path = s.title ? [...parent, s.title] : parent;
    for (const x of s.specs ?? [])
      for (const t of x.tests ?? [])
        out.push({
          file: x.file ?? s.file ?? '',
          title: [...path, x.title].join(' > '),
          status: t.status,
          runs: (t.results ?? []).length,
          errors: (t.results ?? []).flatMap((r) => [
            ...(r.errors ?? []).map((e) => e.message ?? ''),
            ...(r.error ? [r.error.message ?? ''] : []),
          ]),
        });
    for (const c of s.suites ?? []) walk(c, path);
  };
  for (const s of report.suites ?? []) walk(s, []);
  return out;
}
const VOID_RE = Object.entries(PLAN.voids.reasons).map(([k, re]) => [k, new RegExp(re)]);
/** Q134: the void reason of a failed test, from the fixed list only (null: not void). */
const ANSI = new RegExp(`${String.fromCharCode(27)}\\[[0-9;]*m`, 'g');
export function voidReason(errors) {
  // Playwright's JSON report keeps the terminal colour codes in its messages.
  const plain = errors.map((m) => m.replace(ANSI, ''));
  for (const [k, re] of VOID_RE) if (plain.some((m) => re.test(m))) return k;
  return null;
}
/**
 * O35 (tier 2): the void reason of a mutation that errored only because its clean-tree baseline failed for a listed
 * environment reason, read from the runner's saved baseline report (test-results/mutate-baseline/<id>.json); null for
 * any other error, a report without a failed test, or a failed test outside the list.
 */
export function baselineVoid(row, report) {
  if (row.verdict !== 2 || !/baseline is not green/.test(String(row.detail)) || !report) return null;
  const failed = pwRows(report).filter((r) => r.status === 'unexpected' || r.status === 'flaky');
  if (!failed.length) return null;
  const whys = failed.map((r) => voidReason(r.errors));
  return whys.every(Boolean) ? whys[0] : null;
}
export const voidCap = (judged) => PLAN.voids.perThirty * Math.max(1, Math.ceil(judged / 30));

/** Judges a Playwright item's report: pass | fail | error, with the voided tests and the skipped ones listed. */
export function judgePlaywright(item, report, listed) {
  const rows = pwRows(report);
  const failed = rows.filter((r) => r.status === 'unexpected' || r.status === 'flaky');
  const voids = [];
  const real = [];
  for (const r of failed) {
    const why = r.status === 'unexpected' ? voidReason(r.errors) : null;
    if (why) voids.push({ file: r.file, title: r.title, why });
    else
      real.push({ file: r.file, title: r.title, status: r.status, error: (r.errors[0] ?? '').slice(0, 400) });
  }
  const skipped = rows.filter((r) => r.status === 'skipped').map((r) => r.title);
  const o = {
    judged: rows.length,
    passed: rows.filter((r) => r.status === 'expected').length,
    failed: real,
    voids,
    skipped,
  };
  if (!rows.length) return { ...o, outcome: 'error', cause: 'no test ran' };
  if (item.everyListed && listed !== rows.length)
    return { ...o, outcome: 'error', cause: `listed ${listed}, reported ${rows.length}` };
  if ((item.noSkips || item.everyListed) && skipped.length)
    return { ...o, outcome: 'error', cause: `${skipped.length} skipped` };
  if (real.length) return { ...o, outcome: 'fail', cause: `${real.length} failed` };
  return { ...o, outcome: voids.length ? 'void' : 'pass' };
}

/** Vitest JSON: the failed tests (file relative to ROOT, full name). */
export function vitestFailed(report) {
  return (report.testResults ?? []).flatMap((f) => {
    const file = (f.name ?? '').replace(`${ROOT}/`, '');
    const bad = (f.assertionResults ?? []).filter((a) => a.status === 'failed');
    if (!bad.length && f.status === 'failed') return [{ file, title: '(file failed to run)' }];
    return bad.map((a) => ({ file, title: a.fullName ?? a.title }));
  });
}
const isLoadSensitive = (f) =>
  PLAN.loadSensitive.tests.some((t) => t.file === f.file && new RegExp(t.title).test(f.title));

// ---------- O64: units-live :192 under the O18 rule in tier 3 ----------
const isRaceRow = (row, t) => row.file === t.file && row.title === `${t.file} > ${t.title}`;
/**
 * O64 (Q183), O70 (Q188): the plan's `raceRerun` test (by file and exact title) when it is among a judged run's failures
 * in one of the plan's tiers (outcome 'fail', the test failed as 'unexpected', retries 0), whatever else failed or was
 * voided in the run. null for anything else: it did not fail, an error outcome, a pass, or another tier.
 */
export function raceTest(o, tier) {
  const rr = PLAN.raceRerun;
  if (!rr || !(rr.tiers ?? []).includes(tier)) return null;
  if (o?.outcome !== 'fail') return null;
  for (const f of o.failed ?? []) {
    if (f.status !== 'unexpected') continue;
    const t = rr.tests.find((x) => isRaceRow(f, x));
    if (t) return t;
  }
  return null;
}
/**
 * O70: the run's verdict after the re-run of its race test `t`. The re-run decides that test only: when it passes,
 * the test leaves the run's failures; when it fails or errs, it decides the run (fail or error). Every other failure
 * and void keeps its own rule (another failure: fail; voids only: void, replaced as before). Both results are kept.
 */
export function raceJudge(o, t, rerun) {
  const first = o.failed.find((f) => isRaceRow(f, t));
  const rest = o.failed.filter((f) => f !== first);
  const name = `${t.file} > ${t.title}`;
  const how =
    rest.length || o.voids.length
      ? ` with ${rest.length} other failure(s), ${o.voids.length} void(s)`
      : ' alone';
  const o64 = { test: t, first, others: rest.length, rerun };
  const cause = (c) => `${c}; O64/O70: ${name} failed${how}; re-run once alone: ${rerun.outcome}`;
  if (rerun.outcome !== 'pass')
    return { ...o, outcome: rerun.outcome === 'fail' ? 'fail' : 'error', cause: cause(o.cause), o64 };
  if (rest.length) return { ...o, failed: rest, outcome: 'fail', cause: cause(`${rest.length} failed`), o64 };
  const outcome = o.voids.length ? 'void' : 'pass';
  return { ...o, failed: rest, outcome, cause: cause(outcome), o64 };
}
/** What tier 3 does with a judged run: pass, void (a replacement run, as before), or the stop it makes. */
export const t3Action = (o) =>
  o.outcome === 'pass' || o.outcome === 'void'
    ? o.outcome
    : o.outcome === 'error'
      ? 'error'
      : 'blocking-fail';
const shq = (s) => `'${s.replace(/'/g, `'\\''`)}'`;
/**
 * The re-run: the item's own command (its flags, project and reporter) with the test alone, by its spec file and its
 * exact title (Playwright matches -g against 'project file title'; the space before the file makes the name exact).
 */
export const raceRerunCmd = (cmd, t) =>
  `${cmd} e2e/${t.file} -g ${shq(` ${`${t.file} ${t.title}`.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}$`)}`;
/** The re-run's verdict from its report: pass only when that one test ran, alone, and passed with exit 0. */
export function raceVerdict(t, report, exit) {
  let rows;
  try {
    rows = pwRows(report);
  } catch {
    return { outcome: 'error', cause: 'no JSON report' };
  }
  if (!report || rows.length !== 1 || !isRaceRow(rows[0], t))
    return { outcome: 'error', cause: `the re-run ran ${rows.length} test(s), not that one alone` };
  const [x] = rows;
  if (x.status === 'expected')
    return exit === 0
      ? { outcome: 'pass' }
      : { outcome: 'error', cause: `exit ${exit} with the test passed` };
  return { outcome: 'fail', status: x.status, error: (x.errors[0] ?? '').slice(0, 400) };
}

// ---------- run records ----------
function tries(rs, tier, item, idx) {
  return rs.filter((r) => r.type === 'run-start' && r.tier === tier && r.item === item && r.idx === idx)
    .length;
}
function decided(rs, tier, item, idx) {
  return rs.find(
    (r) =>
      r.type === 'run-end' && r.tier === tier && r.item === item && r.idx === idx && r.outcome !== 'void',
  );
}
function stop(tier, item, idx, reason, detail) {
  put('stop', { tier, item, idx, reason, detail });
  console.log(
    `GATE STOP tier ${tier} ${item ?? ''} #${idx ?? ''}: ${reason} ${JSON.stringify(detail ?? '')}`,
  );
  return reason;
}
/** A run's log path (without extension). Attempt 1 keeps the bare name; a reopened attempt n adds `-a<n>`, so a new
 * attempt never overwrites the logs an earlier attempt's ledger records point to. */
export const logBaseOf = (dir, key, attempt, tier, id, idx, t) =>
  join(
    dir,
    `${key}${attempt > 1 ? `-a${attempt}` : ''}-t${tier}-${id.replace(/[^\w.-]+/g, '_')}-${String(idx).padStart(2, '0')}-try${t}`,
  );
const attemptNo = () => readLedger().filter((r) => r.codeKey === KEY && r.type === 'reopen').length + 1;
const logBase = (tier, id, idx, t) => logBaseOf(LOGS, KEY, attemptNo(), tier, id, idx, t);

/**
 * One run of an item. O61: `opts.wide` lists the 3840 tests the run selects (the switch is then off in tiers 1-3);
 * the switch line is printed and recorded for every run (`gl`), and `opts.runLines` (a mutation chunk's Playwright
 * Run lines, each with its own switch through MUTATE_RUN_ENV) are recorded with it.
 */
async function runPlain(tier, item, idx, opts = {}) {
  const t = tries(mine(), tier, item.id, idx) + 1;
  const base = logBase(tier, item.id, idx, t);
  const wide = opts.wide ?? [];
  const gpu = opts.gpu ?? [];
  const drop = dropsSwitch(wide, [], gpu);
  console.log(switchLine(`t${tier} ${item.id}`, tier, wide, [], gpu));
  put('run-start', {
    tier,
    item: item.id,
    idx,
    try: t,
    log: `${base}.log`,
    load1: loadOf(),
    gl: switchOn(tier, drop) ? 'on' : 'off',
    ...(wide.length ? { wide } : {}),
    ...(wide.length && gpu.length ? { o72: gpu } : {}),
    ...(opts.runLines?.length ? { runLines: opts.runLines } : {}),
  });
  // a mutation chunk's per-Run environment (tools/mutate.mjs MUTATE_RUN_ENV), never one the caller had set
  const env = opts.mutRunEnv ? { ...opts.env, MUTATE_RUN_ENV: JSON.stringify(opts.mutRunEnv) } : opts.env;
  const r = await exec(opts.cmd ?? item.cmd, base, { ...opts, env, tier, wide: drop });
  return { r, base, t };
}
const loadOf = () => Number(readFileSync('/proc/loadavg', 'utf8').split(' ')[0]);

// ---------- tier 1 ----------
async function tier1Item(tier, item) {
  if (decided(mine(), tier.n, item.id, 0)) return null;
  if (dirty()) return stop(tier.n, item.id, 0, 'dirty-tree', dirty());
  let cmd = item.cmd;
  const t = tries(mine(), tier.n, item.id, 0) + 1;
  const base = logBase(tier.n, item.id, 0, t);
  if (item.kind === 'vitest') cmd += ` --reporter=default --reporter=json --outputFile.json=${base}.json`;
  const { r } = await runPlain(tier.n, item, 0, { cmd });
  if (r.exit === 97) return stop(tier.n, item.id, 0, 'not-quiet');
  let o = { outcome: r.exit === 0 ? 'pass' : 'fail' };
  if (item.kind === 'vitest') {
    let failed = null;
    try {
      failed = vitestFailed(JSON.parse(readFileSync(`${base}.json`, 'utf8')));
    } catch {}
    if (failed === null) o = { outcome: 'error', cause: 'no vitest JSON report' };
    else if (r.exit !== 0 && !failed.length)
      o = { outcome: 'error', cause: 'exit non-zero with no failed test' };
    else if (failed.length && failed.every(isLoadSensitive)) {
      // O18: each re-run once alone; red again = fail.
      const again = [];
      for (const f of failed) {
        const rr = await exec(
          `pnpm exec vitest run ${f.file} -t ${JSON.stringify(f.title.split(' ').slice(-6).join(' '))}`,
          `${base}-o18-${again.length}`,
          { tier: tier.n },
        );
        again.push({ ...f, exit: rr.exit, min: rr.min });
      }
      r.min = round(r.min + again.reduce((a, x) => a + x.min, 0));
      o = {
        outcome: again.every((a) => a.exit === 0) ? 'pass' : 'fail',
        loadSensitive: again,
        cause: 'O18 load-sensitive re-run alone',
      };
    } else if (failed.length) o = { outcome: 'fail', failed };
  }
  put('run-end', { tier: tier.n, item: item.id, idx: 0, try: t, exit: r.exit, min: r.min, ...o });
  if (o.outcome !== 'pass') return stop(tier.n, item.id, 0, o.outcome === 'error' ? 'error' : 'fail', o);
  if (item.then === 'pin-dist') put('build', { distHash: distHash() });
  return null;
}

// ---------- tier 2: mutations ----------
/** Static check of every patch, before any run is spent: it applies, and every Run has an Expect (--all's rule). */
export async function mutationStatic(cwd = ROOT) {
  const { parseHeader } = await import(join(cwd, 'tools/mutate.mjs'));
  const ids = sh('ls tools/mutations/*.patch', cwd)
    .out.split('\n')
    .filter(Boolean)
    .map((p) => p.replace(/^.*\//, '').replace(/\.patch$/, ''));
  const bad = [];
  const kinds = {};
  for (const id of ids) {
    const text = readFileSync(join(cwd, 'tools/mutations', `${id}.patch`), 'utf8');
    const h = parseHeader(text, id);
    kinds[id] = h.e2e ? 'e2e' : 'unit';
    if (!h.runs.length) bad.push({ id, why: 'no Run line' });
    else if (h.runs.some((x) => !x.expect.length))
      bad.push({ id, why: 'a Run without an Expect line (pnpm mutate --all refuses it, exit 2)' });
    if (sh(`git apply --check tools/mutations/${id}.patch`, cwd).code !== 0)
      bad.push({ id, why: 'does not apply at this head' });
  }
  // Driver self-test only (a plan other than the gate's own): the static check is not judged.
  if (process.env.GATE_PLAN && process.env.GATE_SELFTEST === '1') return { ids, kinds, bad: [] };
  return { ids, kinds, bad };
}

/** Each mutation's id and Build line as text ('' without one), read with the runner's own header parser. */
export function mutationBuilds(cwd = ROOT) {
  return sh('ls tools/mutations/*.patch', cwd)
    .out.split('\n')
    .filter(Boolean)
    .map((p) => p.replace(/^.*\//, '').replace(/\.patch$/, ''))
    .map((id) => {
      const text = readFileSync(join(cwd, 'tools/mutations', `${id}.patch`), 'utf8');
      const b = /^Build: (.*)$/m.exec(text.slice(0, text.indexOf('diff --git')));
      return { id, build: b?.[1] ?? '' };
    });
}

/**
 * GateFix7 (epoch 7 stopped on i1): a Build line that runs build:pages without ORDO_VM=off builds the Pages VM, which
 * needs a Node 24 binary: the gate's mutation environment (plan `mutations.env`) must name one in ORDO_VM_NODE, and an
 * ORDO_VM_EXTRA_CA it names must exist. `major(path)` is the major version that binary reports (null: it does not run).
 * Why the gate may not start, or null; checked before gate-start, so a missing binary never uses a code key.
 */
export function vmNodeRefusal(builds, env, major, exists) {
  const vm = builds.filter((b) => /build:pages/.test(b.build) && !/ORDO_VM=off/.test(b.build));
  for (const b of vm) {
    const head = `${b.id}: its Build line builds the Pages VM (${b.build})`;
    const node = env.ORDO_VM_NODE;
    if (!node) return `${head} and the plan's mutations.env names no ORDO_VM_NODE (a Node 24 binary)`;
    const m = major(node);
    if (m === null) return `${head}: ORDO_VM_NODE ${node} does not run`;
    if (m < 24) return `${head}: ORDO_VM_NODE ${node} is Node ${m}, not 24 or later`;
    if (env.ORDO_VM_EXTRA_CA && !exists(env.ORDO_VM_EXTRA_CA))
      return `${head}: ORDO_VM_EXTRA_CA ${env.ORDO_VM_EXTRA_CA} does not exist`;
  }
  return null;
}
/**
 * O78: a file an item needs before the gate may start (plan `requires`: shell's Electron binary, without which all its
 * tests skip and `noSkips` stops the gate on an environment cause). Why the gate may not start, or null; checked before
 * gate-start and before any record, so a missing file never uses a code key. `exists(path)` takes a path under `root`.
 */
export function requiresRefusal(plan, root, exists) {
  for (const tier of plan.tiers ?? [])
    for (const item of tier.items ?? [])
      for (const r of item.requires ?? [])
        if (!exists(join(root, r.path)))
          return `tier ${tier.n} ${item.id} needs ${r.what ?? r.path}: ${join(root, r.path)} is missing (${r.how ?? 'install it'})`;
  return null;
}
/** The plan's environment for every mutation run (tier 2 and the tier 0 sample), over the tier's own. */
const mutEnv = () => PLAN.mutations.env ?? {};
/** The major version a Node binary reports, or null when it does not run. */
const nodeMajor = (p) => {
  const r = spawnSync(p, ['-v'], { encoding: 'utf8' });
  const m = r.status === 0 ? /^v(\d+)\./.exec(r.stdout) : null;
  return m ? Number(m[1]) : null;
};

/** Whether the mutation worktree's dist must be built again: missing, or last built by this driver at another key. */
export const mutDistStale = (hasDist, stampKey, key) => !hasDist || stampKey.trim() !== key;

function mutWorktreeReady() {
  const wt = PLAN.mutations.worktree;
  if (!existsSync(join(wt, '.git'))) {
    const a = sh(`git worktree add --detach ${wt} ${HEAD}`);
    if (a.code !== 0) return `worktree add: ${a.err}`;
  }
  if (sh('git rev-parse HEAD', wt).out !== HEAD) {
    if (dirty(wt)) return 'mutation worktree is dirty at another head';
    sh(`git checkout -q --detach ${HEAD}`, wt);
  }
  if (codeKey(wt) !== KEY) return 'mutation worktree code key differs';
  // Its own install and build (the e2e mutations' baselines run against its dist); never the gate's dist.
  if (!existsSync(join(wt, 'node_modules')) && sh('pnpm install --offline', wt).code !== 0)
    return 'pnpm install --offline failed in the mutation worktree';
  // Its dist must be built at this code key: the e2e baselines run against it before any mutation rebuilds it, so a
  // dist left by an earlier head would test old code (epoch 7: Gate-mut's dist was fda302b's at key 9d9b012ae298c1ca).
  const stamp = join(DIR, 'mut-dist-key');
  if (
    mutDistStale(
      existsSync(join(wt, 'apps/hub/dist/main.js')),
      existsSync(stamp) ? readFileSync(stamp, 'utf8') : '',
      KEY,
    )
  ) {
    rmSync(stamp, { force: true });
    if (sh(`flock ${HEAVY} pnpm -s build`, wt).code !== 0) return 'build failed in the mutation worktree';
    writeFileSync(stamp, KEY);
  }
  if (dirty(wt)) return `mutation worktree dirty: ${dirty(wt)}`;
  if (existsSync(join(wt, 'tools/mutations/.applied')))
    return 'mutation lock present in the mutation worktree';
  return null;
}

/** Runs one chunk of mutation ids through `pnpm mutate --all --grep` in the mutation worktree. */
async function mutChunk(tier, chunkId, ids) {
  const wt = PLAN.mutations.worktree;
  const grep = `^(${ids.join('|')})$`;
  const item = { id: chunkId, cmd: `pnpm mutate --all --grep '${grep}'` };
  // O61: each Playwright Run line is listed; one that opens a 3840 window runs without the switch (MUTATE_RUN_ENV).
  let runLines;
  let spec;
  try {
    ({ runLines, spec } = await mutRunLines(ids, tier, wt));
  } catch (e) {
    return stop(tier, chunkId, 0, 'error', String(e.message ?? e).slice(0, 600));
  }
  for (const x of runLines)
    console.log(switchLine(`t${tier} ${chunkId} ${x.id} Run "${x.text}"`, tier, x.wide, x.o65, x.gpu));
  rmSync(join(wt, 'test-results/mutations.json'), { force: true });
  rmSync(join(wt, 'test-results/mutate-baseline'), { recursive: true, force: true });
  const { r, base, t } = await runPlain(tier, item, 0, {
    cwd: wt,
    env: mutEnv(),
    mutRunEnv: spec,
    runLines: runLines.map((x) => ({
      id: x.id,
      text: x.text,
      gl: x.gl,
      ...(x.o65.length ? { o65: x.o65 } : {}),
      ...((x.wide.length || x.o65.length) && x.gpu.length ? { o72: x.gpu } : {}),
    })),
  });
  let rows = [];
  try {
    rows = JSON.parse(readFileSync(join(wt, 'test-results/mutations.json'), 'utf8'));
    writeFileSync(`${base}.json`, JSON.stringify(rows, null, 1));
  } catch {}
  const missing = ids.filter((id) => !rows.some((x) => x.id === id));
  // O35: a baseline that failed only for a listed environment reason (the runner's saved report) is void, once per
  // mutation; its mutation is run again alone. Anything else not red stops the gate.
  const voided = [];
  for (const x of rows) {
    if (x.verdict === 0) continue;
    let rep;
    try {
      rep = JSON.parse(readFileSync(join(wt, 'test-results/mutate-baseline', `${x.id}.json`), 'utf8'));
    } catch {}
    const why = baselineVoid(x, rep);
    if (why) voided.push({ id: x.id, why });
  }
  const bad = rows.filter((x) => x.verdict !== 0 && !voided.some((v) => v.id === x.id));
  for (const row of rows)
    put('mutation', {
      tier,
      chunk: chunkId,
      id: row.id,
      verdict: voided.some((v) => v.id === row.id)
        ? 'void'
        : (['red', 'GREEN', 'error', 'NOT RESTORED'][row.verdict] ?? String(row.verdict)),
      seconds: row.seconds,
      detail: String(row.detail).slice(0, 600),
    });
  const clean = !bad.length && !missing.length;
  const outcome = clean && (r.exit === 0 || voided.length) ? (voided.length ? 'void' : 'pass') : 'fail';
  put('run-end', {
    tier,
    item: chunkId,
    idx: 0,
    try: t,
    exit: r.exit,
    min: r.min,
    outcome,
    missing,
    ...(voided.length ? { voids: voided } : {}),
  });
  if (clean && voided.length) {
    for (const v of voided)
      console.log(`GATE: void (O35 backstop) tier ${tier} ${chunkId}: ${v.id} ${v.why}`);
    const before = mine().filter((x) => x.type === 'mutation' && x.tier === tier && x.verdict === 'void');
    const twice = voided.filter((v) => before.filter((x) => x.id === v.id).length > 1);
    if (
      twice.length ||
      before.length > voidCap(before.length + mine().filter((x) => x.type === 'mutation').length)
    )
      return stop(tier, chunkId, 0, 'void-cap', { voids: voided, twice: twice.map((v) => v.id) });
    for (const v of voided) {
      const s = await mutChunk(tier, `${chunkId}-void-${v.id}`, [v.id]);
      if (s) return s;
    }
    return null;
  }
  if (bad.length || missing.length)
    return stop(tier, chunkId, 0, bad.some((x) => x.verdict === 1) ? 'mutation-green' : 'mutation-error', {
      bad: bad.map((x) => [x.id, x.verdict, String(x.detail).slice(0, 300)]),
      missing,
    });
  return null;
}

/** The Playwright Run lines of `ids` with their 3840 tests (O61), their arm I tests (O65) and switch, and the chunk's
 * MUTATE_RUN_ENV. */
export async function mutRunLines(ids, tier, wt) {
  const { parseHeader } = await import(join(wt, 'tools/mutate.mjs'));
  // one listing per Run line, read for both the 3840 tag (O61) and the plan's mutationSwitchOff tests (O65)
  const cache = new Map();
  const listed = (text) => {
    if (!cache.has(text)) {
      const out = listingOf(text, wt);
      cache.set(
        text,
        out === null
          ? { wide: [], o65: [], gpu: [] }
          : { wide: taggedIn(out), o65: o65In(out), gpu: gpuIn(out) },
      );
    }
    return cache.get(text);
  };
  const wideOf = (text) => listed(text).wide;
  const o65Of = (text) => listed(text).o65;
  const gpuOf = (text) => listed(text).gpu;
  const runs = ids.flatMap((id) =>
    parseHeader(readFileSync(join(wt, 'tools/mutations', `${id}.patch`), 'utf8'), id).runs.map((r) => ({
      id,
      text: r.text,
    })),
  );
  const runLines = runs
    .filter((r) => listCmdOf(r.text))
    .map((r) => {
      const { wide, o65, gpu } = listed(r.text);
      return { ...r, wide, o65, gpu, gl: switchOn(tier, dropsSwitch(wide, o65, gpu)) ? 'on' : 'off' };
    });
  return { runLines, spec: mutRunEnv(runs, wideOf, tier, o65Of, gpuOf) };
}

function mutChunks(st) {
  const unit = st.ids.filter((id) => st.kinds[id] === 'unit');
  const e2e = st.ids.filter((id) => st.kinds[id] === 'e2e');
  const out = [];
  for (let i = 0; i < unit.length; i += PLAN.mutations.unitChunk)
    out.push([
      `mut-unit-${String(i / PLAN.mutations.unitChunk).padStart(2, '0')}`,
      unit.slice(i, i + PLAN.mutations.unitChunk),
    ]);
  for (const id of e2e) out.push([`mut-e2e-${id}`, [id]]);
  return out;
}

async function tier2(tier) {
  const st = await mutationStatic();
  if (st.bad.length) return stop(tier.n, 'mutation-static', 0, 'mutation-error', st.bad);
  const why = mutWorktreeReady();
  if (why) return stop(tier.n, 'mutation-worktree', 0, 'error', why);
  const done = new Set(
    mine()
      .filter((r) => r.type === 'mutation' && r.verdict === 'red')
      .map((r) => r.id),
  );
  for (const [chunkId, ids] of mutChunks(st)) {
    const todo = ids.filter((id) => !done.has(id));
    if (!todo.length) continue;
    const s = await mutChunk(tier.n, chunkId, todo);
    if (s) return s;
  }
  return null;
}

// ---------- tier 3 ----------
async function tier3Item(tier, item, pinned) {
  if (decided(mine(), tier.n, item.id, 0)) return null;
  for (;;) {
    if (dirty()) return stop(tier.n, item.id, 0, 'dirty-tree', dirty());
    if (distHash() !== pinned) return stop(tier.n, item.id, 0, 'dist-changed');
    const rs = mine();
    const prevVoids = rs.filter(
      (r) => r.type === 'run-end' && r.tier === tier.n && r.item === item.id && r.outcome === 'void',
    );
    const t = tries(rs, tier.n, item.id, 0) + 1;
    const base = logBase(tier.n, item.id, 0, t);
    // A replacement run (after a void) runs the spec files of the voided tests only.
    const lastVoid = prevVoids.at(-1);
    const files = lastVoid ? [...new Set(lastVoid.voids.map((v) => `e2e/${v.file}`))] : [];
    if (item.kind === 'goldens') return goldens(tier, item, t, base);
    let listed = 0;
    if (item.everyListed && !lastVoid) {
      const l = sh(item.list);
      listed = Number(/^Total: (\d+) tests?/m.exec(l.out)?.[1] ?? 0);
      writeFileSync(`${base}.list.txt`, l.out);
    }
    const cmd =
      item.kind === 'playwright' ? `${item.cmd}${files.length ? ` ${files.join(' ')}` : ''}` : item.cmd;
    // O61, O72: the run's own selection, listed: one that opens a 3840 window and selects only tests of
    // renderer2d.files runs without the switch; any other test (a renderer=webgpu window) keeps it on.
    let wide = [];
    let gpu = [];
    try {
      ({ wide, gpu } = suiteSelection(cmd));
    } catch (e) {
      return stop(tier.n, item.id, 0, 'error', String(e.message ?? e).slice(0, 600));
    }
    const { r } = await runPlain(tier.n, item, 0, {
      cmd,
      wide,
      gpu,
      env: item.kind === 'playwright' ? { PLAYWRIGHT_JSON_OUTPUT_FILE: `${base}.json` } : {},
    });
    let o;
    if (item.kind === 'playwright') {
      try {
        o = judgePlaywright(
          lastVoid ? { ...item, everyListed: false } : item,
          JSON.parse(readFileSync(`${base}.json`, 'utf8')),
          listed,
        );
      } catch (e) {
        o = { outcome: 'error', cause: `no JSON report (${e.message})` };
      }
      if (o.outcome === 'pass' && r.exit !== 0)
        o = { ...o, outcome: 'error', cause: `exit ${r.exit} with no failed test` };
    } else o = { outcome: r.exit === 0 ? 'pass' : 'fail' };
    // O64, O70: units-live :192 failing in the run (alone or with others) is re-run once, alone, with the same flags
    // and environment. The re-run decides that test only; every other failure keeps its own rule. Both results go in
    // this run's record and are printed.
    const race = item.kind === 'playwright' ? raceTest(o, tier.n) : null;
    if (race) {
      const name = `${race.file} > ${race.title}`;
      const first = o.failed.find((f) => isRaceRow(f, race));
      const others = o.failed.length - 1;
      console.log(
        `GATE: O64 t${tier.n} ${item.id}: first run: ${name} failed${others || o.voids.length ? ` with ${others} other failure(s) and ${o.voids.length} void(s)` : ' alone'} (${o.passed} of ${o.judged} passed): ${first.error.replace(/\s+/g, ' ').slice(0, 200)}`,
      );
      const rbase = `${base}-o64`;
      console.log(switchLine(`t${tier.n} ${item.id} O64 re-run`, tier.n, wide, [], gpu));
      const rr = await exec(raceRerunCmd(cmd, race), rbase, {
        tier: tier.n,
        wide: dropsSwitch(wide, [], gpu),
        env: { PLAYWRIGHT_JSON_OUTPUT_FILE: `${rbase}.json` },
      });
      let rep = null;
      try {
        rep = JSON.parse(readFileSync(`${rbase}.json`, 'utf8'));
      } catch {}
      const v = raceVerdict(race, rep, rr.exit);
      console.log(
        `GATE: O64 t${tier.n} ${item.id}: re-run alone: ${name} ${v.outcome === 'pass' ? 'passed' : v.outcome === 'fail' ? 'failed' : `error (${v.cause})`} (exit ${rr.exit}, ${rr.min} min, ${rbase}.log)`,
      );
      r.min = round(r.min + rr.min);
      o = raceJudge(o, race, { ...v, exit: rr.exit, min: rr.min, log: `${rbase}.log` });
      console.log(`GATE: O64 t${tier.n} ${item.id}: the run after the re-run: ${o.outcome} (${o.cause})`);
    }
    if (lastVoid) o.replaces = lastVoid.try;
    put('run-end', { tier: tier.n, item: item.id, idx: 0, try: t, exit: r.exit, min: r.min, files, ...o });
    const action = t3Action(o);
    if (action === 'void') {
      for (const v of o.voids)
        console.log(`GATE: void (O35 backstop) tier ${tier.n} ${item.id}: ${v.file} > ${v.title}: ${v.why}`);
      const nVoids = prevVoids.reduce((a, x) => a + x.voids.length, 0) + o.voids.length;
      const judged =
        rs
          .filter((x) => x.type === 'run-end' && x.tier === tier.n && x.item === item.id)
          .reduce((a, x) => a + (x.judged ?? 0), 0) + o.judged;
      if (nVoids > voidCap(judged))
        return stop(tier.n, item.id, 0, 'void-cap', { nVoids, judged, voids: o.voids });
      continue;
    }
    if (action !== 'pass') return stop(tier.n, item.id, 0, action, o);
    return null;
  }
}

/** The /proc/loadavg line (`0.26 0.21 0.09 2/172 4019`) that `exec` writes before the command runs. */
const LOADAVG_LINE = /^\d+\.\d+ \d+\.\d+ \d+\.\d+ \d+\/\d+ \d+$/;

/**
 * A golden command's output as goldens-local compares it: timing figures and timestamps removed, blank lines and
 * pnpm's script banner dropped, and (O77) each worktree root in `roots` (head and main) written as one placeholder,
 * the longest first (/home/user/wt/Gate-main holds /home/user/wt/Gate): pnpm's failure line and an image folder print
 * the root, so identical results of the two worktrees must compare equal. (O80) The /proc/loadavg line `exec` writes
 * at the top of each log is the driver's, not the command's output, and is dropped.
 */
export function goldenNorm(s, roots) {
  const byLength = [...roots].filter(Boolean).sort((a, b) => b.length - a.length);
  return s
    .split('\n')
    .map((l) => byLength.reduce((x, r) => x.split(r).join('<worktree>'), l))
    .map((l) => l.replace(/\d+(\.\d+)?\s?(ms|s|min)\b/g, '#').replace(/\d{4}-\d\d-\d\dT[\d:.]+Z/g, '#'))
    .filter((l) => !/^\s*$/.test(l) && !/^> /.test(l) && !LOADAVG_LINE.test(l))
    .join('\n');
}

/** A golden case's result line: two spaces, the case name, a colon and its verdict (`ok`, `MISMATCH`, ...). */
const CASE_LINE = /^\s+(\S+): (\S+)/;

/**
 * (O80) Whether goldens-local counts a golden command's head and main output (both normalised by `goldenNorm`) as
 * equal. They are when both exit codes match and every difference is a line only the head has for a case that reads
 * ok and that main does not have (a new passing case, such as B1's scaled-* compositor cases): main's lines appear in
 * the head's in order, and each head line between them is such a case. A changed line, a line only main has, or a
 * head-only line that is not a new ok case still differs. Returns `{ equal, added }`, `added` the new ok case lines.
 */
export function goldenCompare(head, main, headExit, mainExit) {
  const h = head.split('\n');
  const m = main.split('\n');
  const mainCases = new Set(m.map((l) => CASE_LINE.exec(l)?.[1]).filter(Boolean));
  const added = [];
  let j = 0;
  let other = false;
  for (const l of h) {
    if (j < m.length && l === m[j]) {
      j++;
      continue;
    }
    const c = CASE_LINE.exec(l);
    if (c && c[2] === 'ok' && !mainCases.has(c[1])) added.push(l);
    else other = true;
  }
  return { equal: headExit === mainExit && j === m.length && !other, added };
}

/** No Docker here: the golden commands at head and at origin/main, compared after removing timing figures. */
async function goldens(tier, item, t, base) {
  const wt = item.mainWorktree;
  const main = sh('git rev-parse origin/main').out;
  if (!existsSync(join(wt, '.git'))) {
    sh(`git worktree add --detach ${wt} ${main}`);
    sh('pnpm install --offline', wt);
  }
  const norm = (s) => goldenNorm(s, [ROOT, wt]);
  put('run-start', { tier: tier.n, item: item.id, idx: 0, try: t, log: `${base}.log`, mainSha: main });
  let min = 0;
  const diffs = [];
  const exits = [];
  const added = [];
  for (const [k, c] of item.cmds.entries()) {
    console.log(switchLine(`t${tier.n} ${item.id} ${c} (head and main)`, tier.n, []));
    const h = await exec(c, `${base}-head-${k}`, { tier: tier.n });
    const m = await exec(c, `${base}-main-${k}`, { tier: tier.n, cwd: wt });
    min += h.min + m.min;
    exits.push([c, h.exit, m.exit]);
    const a = norm(readFileSync(`${base}-head-${k}.log`, 'utf8'));
    const b = norm(readFileSync(`${base}-main-${k}.log`, 'utf8'));
    const cmp = goldenCompare(a, b, h.exit, m.exit);
    if (cmp.added.length) {
      console.log(`${c}: ${cmp.added.length} case(s) only the head has, each ok:`);
      for (const l of cmp.added) console.log(`  ${l.trim()}`);
    }
    added.push([c, cmp.added.length]);
    if (!cmp.equal) diffs.push(c);
  }
  const outcome = diffs.length ? 'fail' : 'pass';
  put('run-end', {
    tier: tier.n,
    item: item.id,
    idx: 0,
    try: t,
    exit: 0,
    min: round(min),
    outcome,
    exits,
    diffs,
    added,
    note: 'equal = no change seen against main, not a pass of the pinned-container job',
  });
  return diffs.length ? stop(tier.n, item.id, 0, 'blocking-fail', { diffs }) : null;
}

// ---------- tier 4: no-LO 1080 arms, round-robin (plan section 5, guidance 27 decisions 3, 4, 8, 10, 12) ----------
/**
 * Guidance 27 decision 8: the runs of a round-robin tier in order H1 L1 I1 P1 Q S7 stall liveSince H2 L2 I2 P2 ...: a
 * defect in any arm shows in the first rounds, and any failure stops the tier, so 'n consecutive' per arm holds.
 */
export function roundRobinOrder(items) {
  const max = Math.max(0, ...items.map((i) => i.n ?? 1));
  const out = [];
  for (let k = 0; k < max; k++) for (const i of items) if ((i.n ?? 1) > k) out.push([i, k]);
  return out;
}
/** An arm run's command: the plan's own, at retries 0 (in the plan), with --forbid-only and a JSON report. */
export const armCmd = (item) => `${item.cmd} --forbid-only --reporter=list,json`;
/**
 * An arm run's verdict from its Playwright JSON report and exit code: every listed test ran and none was skipped
 * (guidance 3 A13: a skipped arm is vacuous), each failure is void only by Q134's fixed list, and a pass with a
 * non-zero exit (a crash after the report, a hub that failed its teardown) is an error, not a pass.
 */
export function armJudge(item, report, exit) {
  let o;
  try {
    o = judgePlaywright({ ...item, noSkips: true }, report, 0);
  } catch (e) {
    return { outcome: 'error', cause: `no JSON report (${e.message})` };
  }
  if (o.outcome === 'pass' && exit !== 0)
    return { ...o, outcome: 'error', cause: `exit ${exit} with no failed test` };
  // O82: an item with `printed` (tier 5 JK: both arms' ?picture=off counts) passes only when every pattern matched a
  // printed line; the matched lines are returned so the driver prints them.
  if (o.outcome === 'pass' && item.printed?.length) {
    const lines = pwStdout(report)
      .flatMap((x) => x.text.split('\n'))
      .map((l) => l.trim());
    const missing = [];
    const printed = [];
    for (const p of item.printed) {
      const l = lines.find((x) => new RegExp(p).test(x));
      if (l === undefined) missing.push(p);
      else printed.push(l);
    }
    if (missing.length) return { ...o, outcome: 'error', cause: `not printed: ${missing.join(', ')}` };
    return { ...o, printed };
  }
  return o;
}
/**
 * What a judged arm run does to the tier. Rule 'zero' (plan section 5): ONE failure stops ('blocking-fail'); an error
 * (no report, a skip, nothing ran, a bad exit) stops; a void (Q134) is replaced by one re-run of the same index while
 * the item's voids stay within the cap (2 per 30 judged, counted over all its runs, this one included). Any other rule
 * belongs to another tier's group and is refused before a run is spent.
 */
export function armAction(item, o, prevEnds = []) {
  if (item.rule !== 'zero' && item.rule !== 'q118') return 'error';
  if (o.outcome === 'error') return 'error';
  // Plan section 5: under 'q118' any failure that is not the Q118 form (judged by q118Judge) is a stop.
  if (o.outcome === 'fail') return item.rule === 'q118' ? 'non-causal' : 'blocking-fail';
  if (o.outcome === 'q118') {
    if (item.rule !== 'q118') return 'error';
    // Guidance 27 decision 9: stop at the (kMax + 1)th Q118-form run; no early pass.
    const k = [...prevEnds, o].filter((x) => x.outcome === 'q118').length;
    return k > item.kMax ? 'k-over' : 'pass';
  }
  if (o.outcome === 'void') {
    const ends = [...prevEnds, o];
    const nVoids = ends.reduce((a, x) => a + (x.outcome === 'void' ? (x.voids?.length ?? 0) : 0), 0);
    const judged = ends.reduce((a, x) => a + (x.judged ?? 0), 0);
    return nVoids > voidCap(judged) ? 'void-cap' : 'void';
  }
  return o.outcome === 'pass' ? 'pass' : 'error';
}
/** Guidance 27 decision 10: the per-run budget check (Q137: the ceiling covers tiers 1-5); null when it fits. */
export function budgetRefusal(spent, estMin, ceilingMin) {
  const est = Number.isFinite(estMin) ? estMin : 0;
  return spent + est > ceilingMin
    ? `spent ${round(spent)} + this run's tier-0 time ${round(est)} min > ceiling ${ceilingMin} min (Q137)`
    : null;
}

async function armRun(tier, item, idx, pinned, limitMs) {
  for (;;) {
    const rs = mine();
    if (decided(rs, tier.n, item.id, idx)) return null;
    if (dirty()) return stop(tier.n, item.id, idx, 'dirty-tree', dirty());
    if (distHash() !== pinned) return stop(tier.n, item.id, idx, 'dist-changed');
    const est = rs.find((r) => r.type === 'run-end' && r.tier === 0 && r.item === item.id)?.min;
    const over = budgetRefusal(spentMin(rs), est, PLAN.ceilingMin);
    if (over) return stop(tier.n, item.id, idx, 'budget', over);
    const t = tries(rs, tier.n, item.id, idx) + 1;
    const base = logBase(tier.n, item.id, idx, t);
    const { r } = await runPlain(tier.n, item, idx, {
      cmd: armCmd(item),
      pin: tier.pin,
      quiet: true,
      env: { PLAYWRIGHT_JSON_OUTPUT_FILE: `${base}.json` },
    });
    if (r.exit === 97) return stop(tier.n, item.id, idx, 'not-quiet');
    let report = null;
    try {
      report = JSON.parse(readFileSync(`${base}.json`, 'utf8'));
    } catch {}
    const o = !report
      ? { outcome: 'error', cause: `no JSON report (exit ${r.exit})` }
      : item.rule === 'q118'
        ? q118Judge(item, report, r.exit, limitMs)
        : armJudge(item, report, r.exit);
    const prev = rs.filter((x) => x.type === 'run-end' && x.tier === tier.n && x.item === item.id);
    const action = armAction(item, o, prev);
    put('run-end', { tier: tier.n, item: item.id, idx, try: t, exit: r.exit, min: r.min, ...o });
    console.log(
      `GATE: t${tier.n} ${item.id} #${idx} try ${t}: ${o.outcome}${o.cause ? ` (${o.cause})` : ''}, ${r.min} min, ${base}.log`,
    );
    for (const l of o.printed ?? []) console.log(`GATE: t${tier.n} ${item.id} #${idx}: ${l}`);
    for (const x of o.offenders ?? [])
      console.log(
        `GATE: t${tier.n} ${item.id} #${idx}: ${o.outcome === 'q118' ? 'Q118 form' : 'OUTSIDE the allowance'}: form=${x.form} wait=${x.waitMs} ms overlap=${x.overlapMs} ms limit=${limitMs} ms key=${x.key}`,
      );
    if (action === 'void') {
      for (const v of o.voids)
        console.log(`GATE: void (Q134) t${tier.n} ${item.id} #${idx}: ${v.title}: ${v.why}`);
      continue;
    }
    if (action !== 'pass') return stop(tier.n, item.id, idx, action, o);
    return null;
  }
}

async function tierArms(tier, pinned, limitMs) {
  const bad = tier.items.filter((i) => i.rule !== 'zero' && !(i.rule === 'q118' && Number.isFinite(i.kMax)));
  if (bad.length)
    return stop(
      tier.n,
      bad[0].id,
      0,
      'error',
      `rule ${bad[0].rule} is not judged by this driver (tier ${tier.n})`,
    );
  for (const [item, idx] of roundRobinOrder(tier.items)) {
    const s = await armRun(tier, item, idx, pinned, limitMs);
    if (s) return s;
  }
  return null;
}

// ---------- tier 5: LO 1080 arms at taskset 0,1; arm I under Q118's allowance (rule 'q118') ----------
/** The stdout of every test of a Playwright JSON report, one string per test (title path as pwRows). */
export function pwStdout(report) {
  const out = [];
  const walk = (s, parent) => {
    const path = s.title ? [...parent, s.title] : parent;
    for (const x of s.specs ?? [])
      for (const t of x.tests ?? [])
        out.push({
          title: [...path, x.title].join(' > '),
          text: (t.results ?? [])
            .flatMap((r) =>
              (r.stdout ?? []).map((e) => e.text ?? Buffer.from(e.buffer ?? '', 'base64').toString()),
            )
            .join(''),
        });
    for (const c of s.suites ?? []) walk(c, path);
  };
  for (const s of report.suites ?? []) walk(s, []);
  return out;
}
/** O8 (Q130.a): the wait-size limit, read from the code under test (e2e/armhelpers.ts), NaN when it is not there. */
export const waitLimitOf = (src) =>
  Number(/export const Q118_WAIT_LIMIT_MS = (\d+(?:\.\d+)?);/.exec(src)?.[1] ?? Number.NaN);
const Q118_LINE = /^I-Q118 form=(\S+) wait=([\d.]+)ms overlap=([\d.]+)ms key=(\S+) limit=([\d.]+)ms$/;
/**
 * Arm I on the LibreOffice hub (plan section 5, Q118, Q130.a, O8). The spec passes a run whose causal check failed
 * ONLY in the Q118 form (each offender a live job that started after waiting behind picture work, wait <= the limit,
 * pictureBlockedMs 0, enough waits judged) and prints one `I-Q118` line per offender. The driver judges the report:
 * a failed test is 'fail' (non-causal: a stop); a pass that printed `I-Q118` lines is 'q118' (counted in k) only when
 * the stated-outcome line is there and every line reads form=causal with a wait within the limit read from the code
 * (and printed with that limit); an `I-FAIL` line in a passing run, Q118 lines without the stated line, or a pass that
 * printed no causal verdict at all is an error.
 */
export function q118Judge(item, report, exit, limitMs) {
  const o = armJudge(item, report, exit);
  if (o.outcome !== 'pass') return o;
  if (!Number.isFinite(limitMs)) return { ...o, outcome: 'error', cause: 'no wait-size limit (O8)' };
  const lines = pwStdout(report)
    .flatMap((x) => x.text.split('\n'))
    .map((l) => l.trim());
  if (lines.some((l) => /^I-FAIL\b/.test(l)))
    return { ...o, outcome: 'error', cause: 'an I-FAIL line in a passing run' };
  const ok = lines.includes('arm I: causal check ok');
  const stated = lines.some((l) =>
    /^arm I: the Q118 form on the LibreOffice hub within [\d.]+ ms: a stated outcome/.test(l),
  );
  const offenders = lines
    .map((l) => Q118_LINE.exec(l))
    .filter(Boolean)
    .map((m) => ({
      form: m[1],
      waitMs: Number(m[2]),
      overlapMs: Number(m[3]),
      key: m[4],
      limitMs: Number(m[5]),
    }));
  if (!offenders.length && !stated)
    return ok ? o : { ...o, outcome: 'error', cause: 'no causal verdict printed' };
  if (ok || !stated || !offenders.length)
    return { ...o, outcome: 'error', cause: 'Q118 lines and the stated outcome do not agree' };
  const bad = offenders.filter((x) => x.form !== 'causal' || !(x.waitMs <= limitMs) || x.limitMs !== limitMs);
  if (bad.length)
    return {
      ...o,
      outcome: 'fail',
      cause: `${bad.length} offender(s) outside the Q118 allowance (limit ${limitMs} ms)`,
      offenders,
    };
  return {
    ...o,
    outcome: 'q118',
    cause: `Q118 form: ${offenders.length} offender(s), max wait ${Math.max(...offenders.map((x) => x.waitMs))} ms of ${limitMs}`,
    offenders,
  };
}
/** The regularised lower tail P(X <= k) of Binomial(n, p). */
const binomCdf = (k, n, p) => {
  let s = 0;
  let t = (1 - p) ** n;
  for (let i = 0; i <= k; i++) {
    s += t;
    t *= ((n - i) / (i + 1)) * (p / (1 - p));
  }
  return Math.min(1, s);
};
/** The p in (0, 1) where a decreasing f(p) crosses target (bisection). */
const solve = (f, target) => {
  let lo = 0;
  let hi = 1;
  for (let i = 0; i < 100; i++) {
    const mid = (lo + hi) / 2;
    if (f(mid) > target) lo = mid;
    else hi = mid;
  }
  return (lo + hi) / 2;
};
/**
 * The 95 % interval of a failure rate from k of n (guidance 27): k = 0 gives the one-sided upper bound 1 - 0.05^(1/n)
 * (30 -> 9.5 %, the plan's 'about 3/N'); k > 0 the exact two-sided Clopper-Pearson interval.
 */
export function clopperPearson(k, n) {
  if (!n) return [0, 1];
  const r4 = (x) => Math.round(x * 10000) / 10000;
  if (k === 0) return [0, r4(1 - 0.05 ** (1 / n))];
  const lo = solve((p) => binomCdf(k - 1, n, p), 0.975);
  const hi = k === n ? 1 : solve((p) => binomCdf(k, n, p), 0.025);
  return [r4(lo), r4(hi)];
}
/** A round-robin tier's end: per item the decided runs n, the counted k (rule 'q118'), voids and the 95 % interval. */
export function armStats(rs, tier) {
  const stats = {};
  for (const i of tier.items) {
    const ends = rs.filter((r) => r.type === 'run-end' && r.tier === tier.n && r.item === i.id);
    const dec = ends.filter((r) => r.outcome !== 'void');
    const k = dec.filter((r) => r.outcome !== 'pass').length;
    stats[i.id] = {
      n: dec.length,
      k,
      voids: ends.filter((r) => r.outcome === 'void').length,
      cp95: clopperPearson(k, dec.length),
      min: round(ends.reduce((a, r) => a + (r.min ?? 0), 0)),
    };
  }
  return stats;
}

// ---------- tier 0: timing pass and projection ----------
async function timingPass() {
  const st = await mutationStatic();
  for (const tier of PLAN.tiers.filter((x) => x.n >= 4 && x.items && PLAN.blockingTiers.includes(x.n)))
    for (const item of tier.items) {
      if (mine().some((r) => r.type === 'run-end' && r.tier === 0 && r.item === item.id)) continue;
      const { r, t } = await runPlain(0, item, 0, { pin: tier.pin, quiet: true });
      if (r.exit === 97) return stop(0, item.id, 0, 'not-quiet');
      put('run-end', { tier: 0, item: item.id, idx: 0, try: t, exit: r.exit, min: r.min, outcome: 'timing' });
    }
  // Tier 2's cost from a sample: the first unit ids in order and the plan's e2e sample, in the mutation worktree.
  const why = mutWorktreeReady();
  if (why) return stop(0, 'mutation-worktree', 0, 'error', why);
  const unit = st.ids.filter((id) => st.kinds[id] === 'unit').slice(0, PLAN.mutations.sampleUnit);
  for (const [id, ids] of [
    ['sample-unit', unit],
    ...PLAN.mutations.sampleE2e.map((x) => [`sample-${x}`, [x]]),
  ]) {
    if (mine().some((r) => r.type === 'run-end' && r.tier === 0 && r.item === id)) continue;
    const item = { id, cmd: `pnpm mutate --all --grep '^(${ids.join('|')})$'` };
    const { r, t } = await runPlain(0, item, 0, { cwd: PLAN.mutations.worktree, env: mutEnv() });
    put('run-end', { tier: 0, item: id, idx: 0, try: t, exit: r.exit, min: r.min, outcome: 'timing', ids });
  }
  return projection(st);
}

function projection(st) {
  const rs = mine();
  const tm = Object.fromEntries(
    rs.filter((r) => r.type === 'run-end' && r.tier === 0).map((r) => [r.item, r]),
  );
  const perItem = {};
  let projected = spentMin(rs); // tier 1 and tier 0 as spent
  const nUnit = st.ids.filter((id) => st.kinds[id] === 'unit').length;
  const nE2e = st.ids.length - nUnit;
  const su = tm['sample-unit'];
  const unitPer = su ? su.min / su.ids.length : 1;
  const e2eS = PLAN.mutations.sampleE2e.map((x) => tm[`sample-${x}`]?.min).filter((x) => x !== undefined);
  const e2ePer = e2eS.length ? e2eS.reduce((a, b) => a + b, 0) / e2eS.length : Number.NaN;
  perItem.mutations = { unit: [nUnit, round(unitPer)], e2e: [nE2e, round(e2ePer)] };
  projected += nUnit * unitPer + nE2e * e2ePer;
  for (const tier of PLAN.tiers.filter((x) => x.items && PLAN.blockingTiers.includes(x.n) && x.n >= 3))
    for (const i of tier.items) {
      const per = tier.n === 3 ? i.estMin : (tm[i.id]?.min ?? Number.NaN);
      const n = i.n ?? 1;
      perItem[i.id] = [n, per, tier.n === 3 ? 'estimate' : 'tier-0'];
      projected += n * per;
    }
  const over = !(projected <= PLAN.ceilingMin);
  put('budget', {
    projectedMin: Math.round(projected),
    spentMin: spentMin(rs),
    ceilingMin: PLAN.ceilingMin,
    verdict: over ? 'over' : 'ok',
    perItem,
  });
  console.log(`GATE projection ${Math.round(projected)} min of ${PLAN.ceilingMin}: ${over ? 'OVER' : 'ok'}`);
  return over ? 'over-budget' : null;
}

// ---------- resume and main ----------
function resume() {
  const rs = mine();
  const ends = new Set(
    rs
      .filter((r) => r.type === 'run-end' || r.type === 'interrupted')
      .map((r) => `${r.tier}/${r.item}/${r.idx}/${r.try}`),
  );
  for (const s of rs.filter(
    (r) => r.type === 'run-start' && !ends.has(`${r.tier}/${r.item}/${r.idx}/${r.try}`),
  )) {
    const base = s.log.replace(/\.log$/, '');
    const pids = rs.filter((r) => r.type === 'run-pid' && r.base === base);
    const killed = pids.map((p) => [p.pgid, killRecorded(p.pgid, base)]);
    let partial = 0;
    try {
      partial = Math.max(0, (statSync(HB).mtimeMs - Date.parse(s.t)) / 60000);
    } catch {}
    put('interrupted', { tier: s.tier, item: s.item, idx: s.idx, try: s.try, min: round(partial), killed });
    const n = mine().filter((r) => r.type === 'interrupted' && r.tier === s.tier && r.item === s.item).length;
    if (n > PLAN.interruptCap) return stop(s.tier, s.item, s.idx, 'interrupt-cap', n);
  }
  return null;
}

async function main() {
  mkdirSync(LOGS, { recursive: true });
  HEAD = sh('git rev-parse HEAD').out;
  KEY = codeKey();
  const rs = mine();
  if (rs.some((r) => r.type === 'stop')) {
    console.log(`GATE: stopped at code key ${KEY}; a fix (new key) starts a new attempt`);
    return 2;
  }
  if (rs.some((r) => r.type === 'budget' && r.verdict === 'over') && !process.env.GATE_CEILING_RAISED) {
    console.log('GATE: projection over the ceiling at this code key; owner decision needed');
    return 3;
  }
  const pre = docsLintPreflight(biome(EXCLUDE));
  if (pre) {
    console.error(`GATE: not started at ${KEY}: ${pre}`);
    return 5;
  }
  // GateFix7: a Build line that builds the Pages VM needs a Node 24 binary in the mutation environment (epoch 7, i1).
  const vm = vmNodeRefusal(mutationBuilds(), mutEnv(), nodeMajor, existsSync);
  if (vm) {
    console.error(`GATE: not started at ${KEY}: ${vm} (no record written)`);
    return 5;
  }
  // O78: shell's Electron binary (plan `requires`) is there, or the gate does not start (no record).
  const req = requiresRefusal(PLAN, ROOT, existsSync);
  if (req) {
    console.error(`GATE: not started at ${KEY}: ${req} (no record written)`);
    return 5;
  }
  console.log(envLine());
  const planHash = sha(JSON.stringify(PLAN));
  const start = rs.find((r) => r.type === 'gate-start');
  if (!start) {
    const st = await mutationStatic();
    put('gate-start', {
      plan: planHash,
      node: process.version,
      nproc: sh('nproc').out,
      ceilingMin: PLAN.ceilingMin,
      base: sh('git rev-parse origin/main').out,
      mutations: { total: st.ids.length, unit: st.ids.filter((id) => st.kinds[id] === 'unit').length },
      voidReasons: PLAN.voids.reasons,
      env: PLAN.env ?? {},
    });
    // Inputs fixed before the gate starts: a patch that --all cannot judge is a tier-2 stop found before spending.
    if (st.bad.length) return stop(2, 'mutation-static', 0, 'mutation-error', st.bad) && 2;
  } else if (start.plan !== planHash) {
    console.log('GATE: the plan changed after gate-start at this code key; refused');
    return 2;
  }
  if (resume()) return 2;
  const tiers = Object.fromEntries(PLAN.tiers.map((t) => [t.n, t]));
  // Tier 1.
  if (UPTO >= 1) for (const item of tiers[1].items) if (await tier1Item(tiers[1], item)) return 2;
  const pinned = mine().findLast((r) => r.type === 'build')?.distHash;
  if (!pinned) return 2;
  if (distHash() !== pinned) return stop(1, 'build', 0, 'dist-changed', 'after restart') && 2;
  if (!mine().some((r) => r.type === 'tier-end' && r.tier === 1))
    put('tier-end', { tier: 1, status: 'pass' });
  // Tier 0 (needs the build), then its projection.
  if (!mine().some((r) => r.type === 'budget')) {
    const why = await timingPass();
    if (why === 'over-budget') return 3;
    if (why) return 2;
  }
  // Tier 2.
  if (UPTO >= 2 && !mine().some((r) => r.type === 'tier-end' && r.tier === 2)) {
    if (await tier2(tiers[2])) return 2;
    put('tier-end', { tier: 2, status: 'pass' });
  }
  // Tier 3.
  if (UPTO >= 3 && !mine().some((r) => r.type === 'tier-end' && r.tier === 3)) {
    for (const item of tiers[3].items) if (await tier3Item(tiers[3], item, pinned)) return 2;
    put('tier-end', { tier: 3, status: 'pass' });
  }
  // Tier 4: the no-LO 1080 arms, round-robin, rule 'zero'.
  if (UPTO >= 4 && !mine().some((r) => r.type === 'tier-end' && r.tier === 4)) {
    if (await tierArms(tiers[4], pinned)) return 2;
    put('tier-end', { tier: 4, status: 'pass' });
  }
  // Tier 5: the LO 1080 arms at taskset 0,1 (the plan's pin), round-robin; arm I under 'q118' with O8's limit.
  if (UPTO >= 5 && !mine().some((r) => r.type === 'tier-end' && r.tier === 5)) {
    const limitMs = waitLimitOf(readFileSync(join(ROOT, 'e2e/armhelpers.ts'), 'utf8'));
    if (!Number.isFinite(limitMs))
      return stop(5, 'I-lo', 0, 'error', 'no Q118_WAIT_LIMIT_MS in e2e/armhelpers.ts') && 2;
    console.log(`GATE: t5 arm I wait-size limit ${limitMs} ms (e2e/armhelpers.ts Q118_WAIT_LIMIT_MS, O8)`);
    if (await tierArms(tiers[5], pinned, limitMs)) return 2;
    const stats = armStats(mine(), tiers[5]);
    for (const [id, x] of Object.entries(stats))
      console.log(
        `GATE: t5 ${id}: k ${x.k}/${x.n}, 95 % interval ${(x.cp95[0] * 100).toFixed(1)}-${(x.cp95[1] * 100).toFixed(1)} %, voids ${x.voids}`,
      );
    put('tier-end', { tier: 5, status: 'pass', stats, limitMs });
  }
  console.log(`GATE: tiers up to ${UPTO} done at code key ${KEY}`);
  return 0;
}

/**
 * O75: the switch the driver now selects for a stopped tier 1-3 item ('on' | 'off'): a Playwright item from its own
 * listing (O61, O72), any other item by its tier (O39, O41); null for a stop it cannot recompute (a tier-2 mutation
 * chunk, an item no longer in the plan).
 */
function glNowOf(s) {
  const item = PLAN.tiers.find((t) => t.n === s?.tier)?.items?.find((i) => i.id === s.item);
  if (!item?.cmd && !item?.cmds) return null;
  const { wide, gpu } = item.cmd ? suiteSelection(item.cmd) : { wide: [], gpu: [] };
  return switchOn(s.tier, dropsSwitch(wide, [], gpu)) ? 'on' : 'off';
}

// ---------- status and summary (ledger only) ----------
export function status(all, key) {
  const every = all.filter((r) => r.codeKey === key);
  const rs = attemptOf(every);
  const stopRec = rs.find((r) => r.type === 'stop');
  const budget = rs.findLast((r) => r.type === 'budget');
  const tiers = [0, 1, 2, 3, 4, 5].map((n) => {
    const ends = rs.filter((r) => r.type === 'run-end' && r.tier === n);
    const muts = rs.filter((r) => r.type === 'mutation' && r.tier === n);
    const st = rs.some((r) => r.type === 'tier-end' && r.tier === n)
      ? 'pass'
      : stopRec?.tier === n
        ? 'fail'
        : n === 0 && budget
          ? budget.verdict === 'over'
            ? 'over-budget'
            : 'pass'
          : ends.length || rs.some((r) => r.type === 'run-start' && r.tier === n)
            ? stopRec
              ? 'incomplete'
              : 'running'
            : 'not-run';
    return {
      tier: String(n),
      status: st,
      runs: ends.length + muts.length,
      failures:
        ends.filter((r) => r.outcome === 'fail' || r.outcome === 'error').length +
        muts.filter((r) => r.verdict !== 'red' && r.verdict !== 'void').length,
      voids: ends.filter((r) => r.outcome === 'void').reduce((a, r) => a + (r.voids?.length ?? 0), 0),
      q118: ends.filter((r) => r.outcome === 'q118').length,
    };
  });
  return {
    codeKey: key,
    attempt: every.filter((r) => r.type === 'reopen').length + 1,
    allAttemptsMin: spentMin(every),
    heads: [...new Set(rs.map((r) => r.head))],
    stopped: stopRec ?? null,
    budget: budget ?? null,
    spentMin: spentMin(rs),
    tiers,
  };
}

const cmd = process.argv[2];
if (cmd === 'status' || cmd === 'summary') {
  HEAD = sh('git rev-parse HEAD').out;
  KEY = process.argv[3] && !process.argv[3].startsWith('--') ? process.argv[3] : codeKey();
  const s = status(readLedger(), KEY);
  console.log(JSON.stringify(s, null, process.argv.includes('--json') ? 0 : 1));
} else if (cmd === 'run') {
  if (!process.env.GATE_LOCKED) {
    mkdirSync(DIR, { recursive: true });
    const r = spawnSync(
      'flock',
      ['-n', join(DIR, 'driver.lock'), process.execPath, ...process.argv.slice(1)],
      {
        stdio: 'inherit',
        env: { ...process.env, GATE_LOCKED: '1' },
      },
    );
    process.exit(r.status ?? 1);
  }
  main().then(
    (c) => process.exit(c),
    (e) => {
      console.error(e);
      process.exit(4);
    },
  );
} else if (cmd === 'reopen') {
  HEAD = sh('git rev-parse HEAD').out;
  KEY = codeKey();
  const decision = process.argv[3];
  const planHash = sha(JSON.stringify(PLAN));
  const rs = readLedger().filter((r) => r.codeKey === KEY);
  const lintNow = () => ({ docs: biome(EXCLUDE).code === 0, all: biome('.').code === 0 });
  // O75: `reopen O<n> --run-mode <plan entry> <stopped run id> [--dry-run]`
  const argv = process.argv.slice(4);
  const dry = argv.includes('--dry-run');
  const at = argv.indexOf('--run-mode');
  const runMode =
    at < 0
      ? null
      : {
          entry: argv[at + 1],
          run: argv[at + 2],
          hasEntry: (e) => Object.hasOwn(PLAN, e),
          glNow: (s) => glNowOf(s),
        };
  const why = reopenRefusal(rs, planHash, decision, lintNow, runMode);
  if (why) {
    console.error(`GATE: reopen refused at ${KEY}: ${why}`);
    process.exit(2);
  }
  const cur = attemptOf(rs);
  const cause = runMode ? 'run-mode' : cur.some((r) => r.type === 'stop') ? 'docs-lint-stop' : 'over-budget';
  const extra = runMode
    ? {
        entry: runMode.entry,
        run: runMode.run,
        glWas: stoppedRunOf(cur).gl,
        glNow: glNowOf(cur.find((r) => r.type === 'stop')),
      }
    : {};
  const how = runMode
    ? ` (run-mode: plan entry ${extra.entry}, stopped run ${extra.run}, switch ${extra.glWas} -> ${extra.glNow})`
    : '';
  if (dry) {
    console.log(
      `GATE: dry run: reopen would be accepted at ${KEY} after ${decision}${how}; plan ${planHash}; nothing written`,
    );
    process.exit(0);
  }
  put('reopen', { decision, plan: planHash, cause, ...extra });
  console.log(`GATE: new attempt at ${KEY} after ${decision}${how}; plan ${planHash}`);
} else if (cmd === 'wide') {
  // O61, O65, O72: every Playwright run of tiers 1-3 (tier 3's suites, every mutation's Run lines) and its switch.
  const ids = sh('ls tools/mutations/*.patch')
    .out.split('\n')
    .filter(Boolean)
    .map((p) => p.replace(/^.*\//, '').replace(/\.patch$/, ''));
  for (const t of PLAN.tiers.filter((x) => (PLAN.envTiers ?? []).includes(x.n) && x.items))
    for (const i of t.items.filter((x) => x.cmd && listCmdOf(x.cmd))) {
      const { wide, gpu } = suiteSelection(i.cmd);
      console.log(switchLine(`t${t.n} ${i.id}`, t.n, wide, [], gpu));
    }
  mutRunLines(ids, 2, ROOT).then(({ runLines }) => {
    for (const x of runLines) console.log(switchLine(`t2 ${x.id} Run "${x.text}"`, 2, x.wide, x.o65, x.gpu));
  });
} else if (cmd) {
  console.error(
    'usage: gate.mjs run | status [key] [--json] | summary [key] | reopen <decision> [--run-mode <plan entry> <run id>] [--dry-run] | wide',
  );
  process.exit(2);
}
