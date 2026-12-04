# Guidance 27: resumable release-gate driver (plan section 5)

Advisor, read-only, branch head as fetched 2026-12-04 00:44Z. Read: plan section 5 and both Owner answers, guidance 3 (tests/gate), 5 section 1 (critic), 20 section 5 (heavy lock), tools/mutate.mjs, playwright.config.ts, package.json. Nothing was run; the driver below is a sketch that has not been executed. Builds on 3 and 5, does not repeat them.

## Ranked decisions (the driver encodes each)

1. **The gate's verdict is a function of the ledger only.** No prose, no grep of logs for "failed". `gate.mjs status --json` recomputes `{passed, stoppedTier, tiers[], headTested}` from ledger.jsonl every time (the schema guidance 5.1 asks for). The workflow loops on `passed`/`stoppedTier`; a dead agent = call `gate.mjs run` again.
2. **Key the gate on a code key, not the commit sha, or the ledger cannot be made durable.** The scratchpad can be cleared by a reboot, so the ledger must be pushed (guidance 20: "a ledger pushed per block"). Committing it moves HEAD and a plain "same head sha" check then discards the gate. Proposal: `codeKey = sha256(git ls-tree -r HEAD minus docs/design/29-b1/gate/**)`. Ledger and summary live in `docs/design/29-b1/gate/`, are committed and pushed after every block (about 30 min), and do not change the key. Every record carries both `head` (commit) and `codeKey`. Consequence for Q122 ("bump is the last commit"): the 0.13.0 bump changes code, so it must be made BEFORE the gate; only gate-evidence commits follow it. Say this in the PR (or squash the evidence commits into one "gate evidence" commit after the bump). If the owner reads "last commit" strictly, the alternative is ledger in scratchpad plus a copy posted as a PR comment per block; the driver's `--ledger-dir` covers both.
3. **Interrupted is a third outcome, not pass and not fail.** A `run-start` with no `run-end` (container restart, killed agent) is recorded on resume as `interrupted` and the same index is run again. It does not break a streak and does not count as k. Cap: 3 interrupted per item, else STOP (a run that reliably kills the container is a hang, which section 5 lists as a stop). Its partial time (start to last heartbeat) counts in the budget.
4. **Void is decided before the result is known, or not at all** (guidance 3 C6). Two forms only: (a) pre-run: load average above the limit -> the driver WAITS (up to 10 min, then STOP "machine not quiet"); nothing is voided. (b) post-run: the arm's own result line says `void: 'browser-crash' | 'hub-start' | 'compositor'`, and the driver checks the cap (2 per item) and replaces the run. The driver never classifies a void from log text.
5. **Arms report through one machine-readable line**, `GATE-RESULT {json}` on stdout, written by a tiny helper in the spec's afterEach (verdict, cause, causal, dropped, wrapped, compositor, hubPid, judged). Missing line = `error` = STOP, both with exit 0 (vacuous or skipped: guidance 3 A13) and exit non-zero (crash). Arm I's allowance needs `cause: 'q118'` AND `causal: true` AND the magnitude fields; anything else is non-causal.
6. **STOP is sticky per codeKey.** After a `stop` record the driver refuses to run at that key. A fix changes the key, which starts a new attempt: tiers 1-3 always re-run (guidance 5.1). Tiers 4+ from the old key are NOT carried over by default; "final head" means what it says. The only carry-over the driver offers is `--carry-from <key>` and it is honoured only when `git diff --name-only old new` touches nothing outside `e2e/**`, `docs/**`, `tools/mutations/**`, `.github/**`; and never for the tier that stopped. The summary prints every carried tier with the key it was run at. This makes "restart that tier" (section 5) and "final head" (also section 5) compatible; today they contradict.
7. **The build is pinned.** After tier 1 the driver records a hash of `apps/*/dist`; before EVERY e2e run it checks the hash and `git status --porcelain` is empty (a mutation left applied, a worker that rebuilt, guidance 3 B2). Mismatch = STOP, not rebuild-and-go-on. Mutation runs (tier 2) happen in a SEPARATE worktree (`/home/user/wt/gate-mut`, own dist), so the gate's dist is never mutated; this also lets tier 2 run in two halves.
8. **Round-robin inside a tier, not arm by arm.** Tier 5 as H1 L1 I1 H2 L2 I2 ... : a defect in any arm shows in the first rounds (a failure at H run 25 otherwise costs 2 hours before L and I are tried once), drift over time hits all arms equally, and "30 consecutive zero-failure" per arm is unchanged because any failure stops the tier.
9. **Early stop for arm I.** Stop at the 6th failure or the first non-causal one; do not finish the 30. Also the opposite: k can no longer exceed 5 only after 30 runs, so no early pass.
10. **Budget is checked three times**: after tier 0 (projection = sum n x measured minutes; over the ceiling -> record `budget-over`, exit 3, owner decides BEFORE spending, per 5.1); before every run (spent + this item's measured minutes > ceiling -> `stop` reason `budget`); in the summary (spent per tier, projected vs actual). "Machine-hour" is defined as wall time the driver holds the heavy lock plus tier 0 and interrupted partial time, per codeKey; the cumulative figure over all attempts is printed too. Tier-0 runs are not counted in the 30 (they are run before the mutation tier and with a cold cache; counting them would be a choice made after seeing them).
11. **Two locks.** `gate/driver.lock` (flock -n, whole driver: no second driver) and the shared `/dev/shm/b1/heavy.lock` per RUN (guidance 20) with `/dev/shm/b1/heavy.owner` = step, pid, date. The lock does not keep unlocked work off CPUs 0,1, so the driver also (a) prints `uptime` into every run record, (b) applies decision 4a. No `nice` on timing runs.
12. **Per-run independence**: one `playwright test` invocation per run, own `ORDO_E2E_PORT` data directory wiped before the run, `--retries=0 --forbid-only --reporter=json,list`; the JSON report is checked for expected >= 1, skipped = 0, flaky = 0, unexpected = 0 and that the expected title regexp ran. Hub pid in the result line must differ from the previous run's.

## Ledger: docs/design/29-b1/gate/ledger.jsonl (append-only, one JSON object per line, fsync per line)

Common fields: `v:1, t` (ISO UTC), `head, codeKey, attempt` (1.. per codeKey change), `type`.

| type          | extra fields                                                                                      |
| ------------- | ------------------------------------------------------------------------------------------------- |
| `gate-start`  | `plan` (sha256 of gate-plan.json), `node`, `nproc`, `ceilingMin`, `base` (origin/main sha)        |
| `timing`      | `tier:0, item, min, exit` (one per item; informative only)                                        |
| `budget`      | `projectedMin, spentMin, ceilingMin, verdict:'ok'                                                 | 'over'`, `perItem:{id:[n,min]}` |
| `build`       | `distHash, bundleBytes`                                                                           |
| `run-start`   | `tier, item, idx, try, pid, log, load1, uptime, distHash`                                         |
| `run-end`     | `tier, item, idx, try, exit, min, outcome:'pass'                                                  | 'fail'                          | 'void' | 'error', cause, causal, dropped, wrapped, compositor, hubPid, judged, report:{expected,unexpected,skipped,flaky}` |
| `interrupted` | `tier, item, idx, try, partialMin` (written on resume for a dangling run-start)                   |
| `mutation`    | `tier:2, id, exit, redTest, redMatched:bool, min` (green or wrong red = stop)                     |
| `tier-end`    | `tier, status:'pass', runs, failures, voids, interrupted, min`, `stats:{item:{n,k,cp95:[lo,hi]}}` |
| `stop`        | `tier, item, idx, reason:'blocking-fail'                                                          | 'non-causal'                    | 'k>5'  | 'dropped'                                                                                                         | 'wrap' | 'mutation-green' | 'error' | 'void-cap' | 'interrupt-cap' | 'budget' | 'dirty-tree' | 'dist-changed' | 'not-quiet'`, `detail` |
| `carry`       | `tier, fromKey, diffPaths`                                                                        |
| `gate-end`    | `passed:bool, spentMin`                                                                           |

Rules: a run is identified by (codeKey, tier, item, idx); the newest `run-end` for that identity wins only if its outcome is void (replaced) or the earlier record was `interrupted`; a second `run-end` with pass after a fail for the same identity is a driver bug and `status` reports the gate as failed ("no rerun-until-green" enforced by the reader, not by good behaviour). The heartbeat is `gate/heartbeat` (mtime touched every 20 s by the driver), not a ledger line.

## gate-plan.json (data, reviewed with the PR; its hash is in gate-start)

```json
{
  "ceilingMin": 720,
  "loadMax": 0.5,
  "voidCap": 2,
  "interruptCap": 3,
  "tiers": [
    {
      "n": 1,
      "items": [
        { "id": "lint", "cmd": "pnpm lint" },
        { "id": "typecheck", "cmd": "pnpm typecheck" },
        { "id": "unit", "cmd": "pnpm test" },
        { "id": "build", "cmd": "pnpm build", "then": "pin-dist" },
        { "id": "bundle", "cmd": "node tools/bundle-check.mjs" }
      ]
    },
    { "n": 2, "kind": "mutations", "worktree": "/home/user/wt/gate-mut", "parallel": 2 },
    {
      "n": 3,
      "items": [
        { "id": "e2e-1", "cmd": "pnpm e2e --shard=1/2 --retries=0 --forbid-only" },
        { "id": "e2e-2", "cmd": "pnpm e2e --shard=2/2 --retries=0 --forbid-only" },
        { "id": "phones", "cmd": "..." },
        { "id": "shell", "cmd": "..." },
        { "id": "fidelity", "cmd": "..." }
      ]
    },
    {
      "n": 4,
      "roundRobin": true,
      "items": [
        {
          "id": "H-nolo",
          "n": 15,
          "rule": "zero",
          "arm": true,
          "title": "arm H",
          "cmd": "pnpm e2e e2e/prerender.spec.ts -g 'arm H' --retries=0"
        },
        { "id": "L-nolo", "n": 15, "rule": "zero", "arm": true, "...": "" },
        { "id": "I-nolo", "n": 15, "rule": "zero", "arm": true },
        { "id": "P1-nolo", "n": 10, "rule": "zero", "arm": true },
        { "id": "Q", "n": 1, "rule": "zero", "arm": true },
        { "id": "S7", "n": 1, "rule": "zero", "arm": true },
        { "id": "stall", "n": 1, "rule": "zero", "arm": true },
        { "id": "liveSince", "n": 1, "rule": "zero", "arm": true }
      ]
    },
    {
      "n": 5,
      "roundRobin": true,
      "pin": "0,1",
      "items": [
        { "id": "H-lo", "n": 30, "rule": "zero", "arm": true },
        { "id": "L-lo", "n": 30, "rule": "zero", "arm": true },
        { "id": "I-lo", "n": 30, "rule": "q118", "kMax": 5, "arm": true },
        { "id": "P1-lo", "n": 10, "rule": "zero", "arm": true },
        { "id": "JK-on", "n": 1, "rule": "zero", "arm": true },
        { "id": "JK-off", "n": 1, "rule": "zero", "arm": true },
        { "id": "M", "n": 1, "rule": "zero", "arm": true },
        { "id": "N-lo", "n": 1, "rule": "zero", "arm": true },
        { "id": "N-nolo", "n": 1, "rule": "zero", "arm": true },
        { "id": "E", "n": 1, "rule": "print", "arm": true }
      ]
    },
    {
      "n": 6,
      "items": [
        { "id": "4k-J", "n": 1, "rule": "zero", "arm": true },
        { "id": "4k-P1", "n": 3, "rule": "zero", "arm": true },
        { "id": "4k-lo-J", "n": 1, "rule": "report", "deadlineMin": 15, "arm": true }
      ]
    },
    { "n": 7, "items": [{ "id": "pptx-media-133", "n": 20, "rule": "print", "cmd": "..." }] },
    { "n": 8, "items": [{ "id": "overload", "n": 1, "rule": "zero", "arm": true }] }
  ]
}
```

`rule`: `zero` = any fail stops; `q118` = see below; `print` = recorded, never stops except error/dropped/wrap; `report` = fail and deadline tolerated, `error` still stops (guidance 3 A11). `dropped>0` and `wrapped` stop under every rule.

## Driver: tools/gate.mjs (sketch, about 230 lines; not executed)

```js
#!/usr/bin/env node
// usage: node tools/gate.mjs run [--carry-from <key>] | status [--json] | summary > gate-summary.md
// start: setsid nohup node tools/gate.mjs run >> docs/design/29-b1/gate/driver.log 2>&1 &
import { spawn, spawnSync, execFileSync } from 'node:child_process';
import { appendFileSync, closeSync, existsSync, fsyncSync, mkdirSync, openSync, readFileSync, statSync, utimesSync, writeFileSync, rmSync } from 'node:fs';
import { createHash } from 'node:crypto';
import { loadavg } from 'node:os';

const DIR = process.env.GATE_DIR ?? 'docs/design/29-b1/gate';
const LEDGER = `${DIR}/ledger.jsonl`, HB = `${DIR}/heartbeat`, HEAVY = '/dev/shm/b1/heavy.lock';
const PLAN = JSON.parse(readFileSync('tools/gate-plan.json', 'utf8'));
const sh = (c) => execFileSync('bash', ['-c', c], { encoding: 'utf8' }).trim();
const sha = (s) => createHash('sha256').update(s).digest('hex').slice(0, 16);
const head = () => sh('git rev-parse HEAD');
const codeKey = () => sha(sh(`git ls-tree -r HEAD | grep -v "\t${DIR}/" `));
const distHash = () => sha(sh(`find apps/*/dist -type f -print0 | sort -z | xargs -0 sha256sum`));
const dirty = () => sh(`git status --porcelain -- . ":(exclude)${DIR}"`);

// ---------- ledger ----------
const read = () => existsSync(LEDGER) ? readFileSync(LEDGER, 'utf8').split('\n').filter(Boolean).map((l) => JSON.parse(l)) : [];
let KEY, HEAD, ATTEMPT;
function put(type, o = {}) {
  const fd = openSync(LEDGER, 'a');
  appendFileSync(fd, JSON.stringify({ v: 1, t: new Date().toISOString(), head: HEAD, codeKey: KEY, attempt: ATTEMPT, type, ...o }) + '\n');
  fsyncSync(fd); closeSync(fd);
}
const mine = () => read().filter((r) => r.codeKey === KEY);
const spentMin = (rs) => rs.reduce((a, r) => a + (r.min ?? r.partialMin ?? 0), 0);   // run-end, timing, mutation, interrupted

// ---------- one run ----------
function quiet() {                                   // decision 4a: wait, never void
  for (let i = 0; i < 60; i++) { if (loadavg()[0] <= PLAN.loadMax) return true; spawnSync('sleep', ['10']); beat(); }
  return false;
}
const beat = () => { try { const n = new Date(); utimesSync(HB, n, n); } catch { writeFileSync(HB, ''); } };
function exec(cmd, log, pin, deadlineMin) {
  // heavy lock per RUN; owner file for orphan hunting; own process group so a deadline kills hub + LO + browser
  const inner = `echo "gate $$ $(date -u +%FT%TZ)" > /dev/shm/b1/heavy.owner; ${pin ? `taskset -c ${pin} ` : ''}${cmd}`;
  const t0 = Date.now();
  return new Promise((res) => {
    const p = spawn('flock', [HEAVY, 'bash', '-c', `${inner} > ${log} 2>&1`], { detached: true, stdio: 'ignore' });
    const hb = setInterval(beat, 20_000);
    const kill = deadlineMin && setTimeout(() => { try { process.kill(-p.pid, 'SIGKILL'); } catch {} }, deadlineMin * 60_000);
    p.on('exit', (code, sig) => { clearInterval(hb); clearTimeout(kill); res({ exit: code ?? 128, sig, min: +((Date.now() - t0) / 60000).toFixed(2) }); });
  });
}
function parse(log, item, r) {                       // decision 5 and 12
  const txt = readFileSync(log, 'utf8');
  const lines = [...txt.matchAll(/^GATE-RESULT (\{.*\})$/gm)].map((m) => JSON.parse(m[1]));
  if (!item.arm) return { outcome: r.exit === 0 ? 'pass' : 'fail' };
  let rep = null; try { rep = JSON.parse(readFileSync(log.replace(/\.log$/, '.json'), 'utf8')).stats; } catch {}
  const g = lines.at(-1);
  if (!g || lines.length !== 1 || !rep) return { outcome: 'error', cause: 'no single GATE-RESULT line or no report' };
  const bad = rep.skipped > 0 || rep.flaky > 0 || rep.expected + rep.unexpected < 1;
  const o = { ...g, report: rep };
  if (g.dropped > 0 || g.wrapped) return { ...o, outcome: 'fail', cause: g.dropped > 0 ? 'dropped' : 'wrap' };
  if (g.void) return { ...o, outcome: 'void', cause: g.void };
  if (bad || (r.exit === 0) !== (g.verdict === 'pass')) return { ...o, outcome: 'error', cause: 'report and result line disagree, or skipped/flaky' };
  if (r.sig || (item.deadlineMin && r.min >= item.deadlineMin)) return { ...o, outcome: item.rule === 'report' ? 'fail' : 'error', cause: 'deadline' };
  return { ...o, outcome: g.verdict === 'pass' ? 'pass' : 'fail' };
}

// ---------- rules ----------
function tally(rs, tier, id) {                        // final outcome per idx; voids and interrupted do not count
  const fin = new Map(); let voids = 0, intr = 0;
  for (const r of rs) if (r.tier === tier && r.item === id) {
    if (r.type === 'interrupted') intr++;
    if (r.type === 'run-end') { if (r.outcome === 'void') voids++; else { if (fin.has(r.idx)) throw new Error(`rerun of a decided run ${id}#${r.idx}`); fin.set(r.idx, r); } }
  }
  const done = [...fin.values()];
  return { done, n: done.length, k: done.filter((r) => r.outcome === 'fail').length, voids, intr, fin };
}
function verdict(item, t, last) {                     // returns a stop reason or null
  if (last.outcome === 'error') return 'error';
  if (last.cause === 'dropped') return 'dropped';
  if (last.cause === 'wrap') return 'wrap';
  if (last.outcome === 'void') return t.voids > PLAN.voidCap ? 'void-cap' : null;
  if (last.outcome !== 'fail') return null;
  if (item.rule === 'print' || item.rule === 'report') return null;
  if (item.rule === 'q118') {
    if (!(last.cause === 'q118' && last.causal === true && last.withinMagnitude === true)) return 'non-causal';
    return t.k > item.kMax ? 'k>5' : null;
  }
  return 'blocking-fail';                             // rule zero: ONE failure
}

// ---------- tiers ----------
async function runItem(tier, item, idx) {
  const rs = mine(), t = tally(rs, tier.n, item.id);
  if (t.fin.has(idx)) return null;                    // already decided: resume skips it
  const tries = rs.filter((r) => r.type === 'run-start' && r.tier === tier.n && r.item === item.id && r.idx === idx).length;
  if (dirty()) return stop(tier, item, idx, 'dirty-tree', dirty());
  if (tier.n >= 3 && distHash() !== PINNED) return stop(tier, item, idx, 'dist-changed');
  const est = EST[item.id] ?? 5;
  if (spentMin(rs) + est > PLAN.ceilingMin) return stop(tier, item, idx, 'budget');
  if (item.arm && !quiet()) return stop(tier, item, idx, 'not-quiet');
  const base = `${DIR}/logs/t${tier.n}-${item.id}-${String(idx).padStart(2, '0')}-try${tries + 1}`;
  const port = 4600 + tier.n * 10; rmSync(`.e2e-data/web-${port}`, { recursive: true, force: true });
  const cmd = item.arm ? `ORDO_E2E_PORT=${port} PLAYWRIGHT_JSON_OUTPUT_NAME=${base}.json ${item.cmd} --forbid-only --reporter=json,list` : item.cmd;
  put('run-start', { tier: tier.n, item: item.id, idx, try: tries + 1, pid: process.pid, log: `${base}.log`, load1: loadavg()[0], distHash: PINNED });
  const r = await exec(cmd, `${base}.log`, tier.pin, item.deadlineMin);
  const o = parse(`${base}.log`, item, r);
  put('run-end', { tier: tier.n, item: item.id, idx, try: tries + 1, exit: r.exit, min: r.min, ...o });
  const why = verdict(item, tally(mine(), tier.n, item.id), o);
  if (why) return stop(tier, item, idx, why, o.cause);
  if (o.outcome === 'void') return runItem(tier, item, idx);   // replaced under the cap
  if (item.then === 'pin-dist') { PINNED = distHash(); put('build', { distHash: PINNED }); }
  return null;
}
function stop(tier, item, idx, reason, detail) { put('stop', { tier: tier.n, item: item?.id, idx, reason, detail }); return reason; }

async function runTier(tier) {
  if (mine().some((r) => r.type === 'tier-end' && r.tier === tier.n)) return null;
  if (mine().some((r) => r.type === 'carry' && r.tier === tier.n)) return null;
  if (tier.kind === 'mutations') return runMutations(tier);
  const max = Math.max(...tier.items.map((i) => i.n ?? 1));
  const order = tier.roundRobin
    ? Array.from({ length: max }, (_, k) => tier.items.filter((i) => (i.n ?? 1) > k).map((i) => [i, k])).flat()
    : tier.items.flatMap((i) => Array.from({ length: i.n ?? 1 }, (_, k) => [i, k]));
  for (const [item, idx] of order) { const why = await runItem(tier, item, idx); if (why) return why; }
  const rs = mine(), stats = {};
  for (const i of tier.items) { const t = tally(rs, tier.n, i.id); stats[i.id] = { n: t.n, k: t.k, voids: t.voids, interrupted: t.intr, cp95: clopperPearson(t.k, t.n) }; }
  put('tier-end', { tier: tier.n, status: 'pass', stats, min: spentMin(rs.filter((r) => r.tier === tier.n)) });
  return null;
}
async function runMutations(tier) {
  // separate worktree at the same HEAD with its own install and dist; two halves pinned 0,1 and 2,3 at once.
  // each patch header: "Run: <cmd>" and "Red: <test title regexp> :: <message regexp>"; red counts only if the JSON
  // report shows THAT test failing with THAT message (guidance 3 B1). e2e mutations: red in 3 of 3.
  // put('mutation', {id, exit, redTest, redMatched, min}); a green or wrong-red one -> stop 'mutation-green'.
}

// ---------- resume + main ----------
let PINNED = null, EST = {};
async function main() {
  mkdirSync(`${DIR}/logs`, { recursive: true }); mkdirSync('/dev/shm/b1', { recursive: true });
  HEAD = head(); KEY = codeKey();
  const all = read(), prev = all.at(-1);
  ATTEMPT = (all.filter((r) => r.type === 'gate-start' && r.codeKey !== KEY).map((r) => r.codeKey).filter((k, i, a) => a.indexOf(k) === i).length) + 1;
  const rs = mine();
  if (rs.some((r) => r.type === 'stop')) { console.log('STOPPED at this code key; fix (new key) or report'); process.exit(2); }
  if (rs.some((r) => r.type === 'gate-end')) process.exit(0);
  // dangling run-start -> interrupted (decision 3)
  const ends = new Set(rs.filter((r) => r.type === 'run-end' || r.type === 'interrupted').map((r) => `${r.tier}/${r.item}/${r.idx}/${r.try}`));
  for (const s of rs.filter((r) => r.type === 'run-start' && !ends.has(`${r.tier}/${r.item}/${r.idx}/${r.try}`))) {
    const partialMin = +((statSync(HB).mtimeMs - Date.parse(s.t)) / 60000).toFixed(2);
    put('interrupted', { tier: s.tier, item: s.item, idx: s.idx, try: s.try, partialMin: Math.max(0, partialMin) });
    spawnSync('bash', ['-c', 'pkill -f "apps/hub/dist/main.js"; pkill -f soffice; true']);   // orphans of the dead run
    if (mine().filter((r) => r.type === 'interrupted' && r.item === s.item).length > PLAN.interruptCap) { put('stop', { tier: s.tier, item: s.item, reason: 'interrupt-cap' }); process.exit(2); }
  }
  if (!rs.some((r) => r.type === 'gate-start')) {
    put('gate-start', { plan: sha(JSON.stringify(PLAN)), nproc: sh('nproc'), ceilingMin: PLAN.ceilingMin, base: sh('git rev-parse origin/main') });
    const from = process.argv[process.argv.indexOf('--carry-from') + 1];
    if (process.argv.includes('--carry-from')) carry(from, all);            // decision 6: path check, never the stopped tier, never 1-3
  }
  PINNED = mine().findLast((r) => r.type === 'build')?.distHash ?? null;
  if (PINNED && distHash() !== PINNED) { put('stop', { tier: 1, reason: 'dist-changed', detail: 'after restart' }); process.exit(2); }
  for (const tier of PLAN.tiers) {
    if (tier.n === 3 && !mine().some((r) => r.type === 'budget')) await timingPass();   // tier 0: after the build exists, before any expensive tier
    const why = await runTier(tier);
    if (why) process.exit(2);
    spawnSync('bash', ['-c', `git add ${DIR}/ledger.jsonl && git commit -qm "gate: ledger after tier ${tier.n}" && git push -q`]);  // code key unchanged
  }
  put('gate-end', { passed: true, spentMin: spentMin(mine()) });
}
async function timingPass() {                        // tier 0
  for (const tier of PLAN.tiers.filter((t) => t.n >= 3 && t.items)) for (const item of tier.items) {
    if (mine().some((r) => r.type === 'timing' && r.item === item.id)) continue;       // resumable too
    const r = await exec(item.arm ? `${item.cmd} --reporter=list` : item.cmd, `${DIR}/logs/t0-${item.id}.log`, tier.pin, item.deadlineMin ?? 20);
    put('timing', { tier: 0, item: item.id, min: r.min, exit: r.exit });               // exit is recorded, not judged
  }
  const t = Object.fromEntries(mine().filter((r) => r.type === 'timing').map((r) => [r.item, r.min]));
  const perItem = {}; let projected = spentMin(mine());
  for (const tier of PLAN.tiers.filter((x) => x.items && x.n >= 3)) for (const i of tier.items) { perItem[i.id] = [i.n ?? 1, t[i.id]]; projected += (i.n ?? 1) * t[i.id]; }
  projected += MUT_EST_MIN;                                                              // tier 2 runs after this; estimated from patch count
  const over = projected > PLAN.ceilingMin;
  put('budget', { projectedMin: Math.round(projected), spentMin: Math.round(spentMin(mine())), ceilingMin: PLAN.ceilingMin, verdict: over ? 'over' : 'ok', perItem });
  if (over) { console.log('projected over the ceiling: owner decision needed before spending'); process.exit(3); }
}
// driver singleton: re-exec under flock -n so two agents cannot both drive
if (!process.env.GATE_LOCKED) { const r = spawnSync('flock', ['-n', `${DIR}/driver.lock`, process.execPath, ...process.argv.slice(1)], { stdio: 'inherit', env: { ...process.env, GATE_LOCKED: '1' } }); process.exit(r.status ?? 1); }
const cmd = process.argv[2];
if (cmd === 'run') await main(); else if (cmd === 'status') status(); else if (cmd === 'summary') summary();
```

Notes on the sketch:
- Order of tier 0: the timing pass needs the build, so it runs after tier 1 and BEFORE tier 2 in the real order (the loop above places it before tier 3; move the call to `tier.n === 2`). Its `EST` map must be loaded from the `timing` records on every start (`EST = Object.fromEntries(...)`), or the per-run budget check falls back to 5 min after a restart.
- `exit 3` (budget over at tier 0) writes NO `stop`: the owner may raise `ceilingMin` in gate-plan.json; that changes the plan hash, which the driver must record as a new `gate-start` line with the old runs kept (plan edits that change n, rule or kMax must instead void the attempt: compare everything except `ceilingMin`).
- `status` (not shown): group `mine()` by tier; `passed` = gate-end present; `stoppedTier` = the stop record's tier; for each tier `pass | fail | running | not-run`, runs, failures; also prints "driver alive" from the heartbeat age (< 60 s) and the lock owner. It also re-runs `tally` for every item, so the "rerun of a decided run" check runs on every status call.
- `summary` (not shown) emits the PR block below from the ledger only.
- `clopperPearson(k, n)`: exact interval through the regularised incomplete beta; for k = 0 the upper bound is `1 - 0.05 ** (1 / n)` (30 -> 9.5 %, 15 -> 18.1 %).
- The orphan clean-up `pkill` after a restart is safe only because the gate runs alone (decision 11); with another worker active it would kill that worker's hub. Match on the gate's port instead if workers may run.
- The ledger commit uses the main worktree's index; run the gate in its own worktree (`/home/user/wt/gate`) so no other track's staged files are swept in, and `git add` only the two gate files.
- The agent's loop: start in the background, then poll `status --json` every few minutes with a foreground call well under the 10-minute Bash limit. Never `wait` on the driver.

## PR summary (generated: gate-summary.md)

```
Release gate, code key <key> (head <sha>, base <main sha>), attempt <a> of <A>; plan <hash>; <nproc> CPUs.
Result: PASSED | STOPPED at tier <n> (<item> run <idx>: <reason>) | NOT RUN beyond tier <n> (budget)
Machine time: <spent> of <ceiling> min this attempt; <cumulative> min over all attempts. Projection at tier 0: <p> min.

| tier | status | items | runs | failures | voids | interrupted | min |
| item | rule | n | k | 95 % interval for the failure rate | minutes/run (median, max) | compositor | notes |
H-lo  zero  30  0  0-9.5 %   "excludes the old 43 %; does not exclude a 3-5 % residue"
I-lo  q118  30  k  CP(k,30)  each failure: run, wait ms, overlap ms, causal yes; "the allowance cannot tell 10 % from 20 %"
E     print ... rank test p, smallest attainable p, A/A rate, power
Voids: list with cause (cap 2 per item). Interrupted: list with time and try.
Carried tiers: tier, from key, changed paths (or "none").
Earlier attempts: key, stopped tier, reason, fix commit.
Not run / open: ...
```
Wording rules for the generator: never "fixed", never "stable"; the bound is always printed next to a zero; a carried tier is always marked; a report-only arm prints its outcome and the word "report-only".

## Time budget (estimate, minutes, 4-CPU box, serial; tier 0 replaces every figure)

Unit times from guidance 3 E (H about 5, L and I about 2, fresh hub per run included). Not measured.

| step | content                                                                                                                                                                                                           | n x unit        | estimate | cumulative |
| ---- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | --------------- | -------- | ---------- |
| 1    | lint, typecheck, unit, build, bundle                                                                                                                                                                              |                 | 15       | 15         |
| 0    | timing pass: one run of each of about 25 items                                                                                                                                                                    |                 | 45       | 60         |
| 2    | mutations in a second worktree, two halves at once (35 unit x 0.5; 18 e2e x 8 x up to 3 runs for red-3-of-3 is 430 serial: keep 3-of-3 for the 6 timing-arm mutations only, 1 run for the rest: about 200 serial) |                 | 100      | 160        |
| 3    | PR-equivalent e2e, phones, shell, fidelity, goldens                                                                                                                                                               |                 | 90       | 250        |
| 4    | no-LO: H 15x5, L 15x2, I 15x2, P1 10x1.5, four singles                                                                                                                                                            | 75+30+30+15+10  | 160      | 410        |
| 5    | LO pinned 0,1: H 30x5, L 30x2, I 30x2, P1 10x2, J/K x2, M, N x2                                                                                                                                                   | 150+60+60+20+20 | 310      | 720        |
| 5    | E 30 a side, printed                                                                                                                                                                                              |                 | 35       | 755        |
| 6    | 3840 arms, LO report-only at deadline                                                                                                                                                                             |                 | 60       | 815        |
| 7    | pptx-media:133 x20 at head (main = Phase 0 baseline, not re-run)                                                                                                                                                  |                 | 25       | 840        |
| 8    | overload                                                                                                                                                                                                          |                 | 15       | 855        |
| -    | quiet-waits, ledger pushes, hub start variance (5 %)                                                                                                                                                              |                 | 40       | 895        |

One clean pass is about 15 hours against a 12-hour (720 min) ceiling: the ceiling is reached at the END of tier 5's blocking arms with tiers 6-8 and arm E not started. The tier-0 projection will therefore say "over" and exit 3; decide this now instead of at hour 1. Options, in the order I would offer them to the owner:
1. Raise the ceiling to 18 h per attempt (one clean pass plus margin), keep every count. Honest and simple.
2. Keep 12 h and shorten arm H runs to about 3 min (6 windows instead of 10): saves 90 min (to about 13.4 h), only if the off-vs-off A/A of guidance 3 C2 still passes 30/30 at the shorter length. Still over.
3. Keep 12 h and move tier 6 LO report-only, tier 7 and arm E (all printed/non-blocking, about 120 min) outside the ceiling as "evidence runs after the gate, same code key, same ledger". With option 2 this lands at about 11.4 h for the blocking part. This is the only combination that fits, and it changes no blocking count.
   Do not: run tier 4 on CPUs 2,3 beside tier 5 on 0,1 (shared memory and disk; it measures the neighbour), count tier-0 runs in the 30, or cut 30 to 20 (bound 14 %, above L's old rate).

Expected cost of restarts: each stop with a code fix is a new key: tiers 1-3 again (about 3.4 h with tier 2) plus the stopped tier from zero. With guidance 3 C6's figure (about 150 zero-tolerance runs), even a 0.5 % ambient failure rate gives a 53 % chance of at least one stop per pass. So plan for two attempts (about 25-30 machine-hours in total) and state the per-attempt and cumulative figures separately; a single 12-hour figure for the whole gate is not attainable.

## Scenarios (what the driver does)

| scenario                                                        | outcome                                                                                                                                                                                                                                                |
| --------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| container restarts during H-lo run 17                           | resume: `interrupted` for 17/try1, orphans killed, dist hash re-checked, run 17/try2; streak intact; partial minutes counted                                                                                                                           |
| restart wiped node_modules or dist                              | dist hash differs -> STOP `dist-changed` (rebuild is a new build: tier 1 must pin it again; the driver offers `--repin` only if the rebuilt hash EQUALS the recorded one, i.e. the build is reproducible; check that once in tier 1 by building twice) |
| someone pushes a commit to the branch mid-gate                  | the gate worktree's HEAD does not move, the gate goes on; `status` prints "branch head differs from tested head" and `passed` is false in the summary until the gate is run at the final key                                                           |
| I-lo: 5 causal failures by run 22, a 6th at run 27              | STOP `k>5` at run 27                                                                                                                                                                                                                                   |
| I-lo: failure with pictureBlockedMs > 0 but no overlap evidence | STOP `non-causal` at once                                                                                                                                                                                                                              |
| H-lo fails at run 25                                            | STOP `blocking-fail`; L and I have 24 runs each already (round-robin) and are in the summary as evidence, not as a pass                                                                                                                                |
| arm exits 0 but was skipped (no LibreOffice)                    | report skipped > 0 -> `error` -> STOP                                                                                                                                                                                                                  |
| two agents start the driver                                     | the second exits at once (driver.lock)                                                                                                                                                                                                                 |
| agent edits gate-plan.json to n = 20 after a failure            | plan hash differs from gate-start with a non-ceiling change -> driver refuses; summary lists the plan hash                                                                                                                                             |
| load average 1.2 because a worker is building                   | waits up to 10 min, then STOP `not-quiet`; no run is taken and none is voided                                                                                                                                                                          |

## Not checked

The arm specs are not on the branch, so the `GATE-RESULT` line, the `-g` titles, the cause/magnitude fields for Q118 and every unit time are assumptions. Whether `pnpm build` output is byte-reproducible (the `--repin` rule depends on it). Whether Playwright's JSON `stats` field names (`expected, unexpected, skipped, flaky`) are unchanged in 1.63 (from memory). Whether pushes of evidence commits after the bump are acceptable under Q122. The driver sketch was not run or type-checked.
