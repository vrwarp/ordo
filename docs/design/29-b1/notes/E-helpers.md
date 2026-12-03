# E-helpers notes: arm helpers, rank test, nightly workflow (2026-12-03, 09:40Z-10:10Z)

Worktree /home/user/wt/E-helpers, branch b1r/E-helpers from origin/claude/gallant-cray-w126y8 697615f. Plan Track E,
helpers part only (no arm specs: E-arms writes e2e/prerender\*.spec.ts). All helpers are pure functions over
snapshots with vitest unit tests on synthetic data in `e2e/*.test.ts` (run by `pnpm test`); no browser. Each guarded
rule has a committed mutation under tools/mutations/ (e1-e15), each run red with `pnpm mutate <id> -- <its Run line>`.

## 1. Flip ring helpers, e2e/flipring.ts (9074750)

- `assertNoDrops(snap, ring, arm)`: fails a ring or trace with `dropped > 0`, or whose records are not the contiguous
  newest ones (gap, uncounted wrap), naming the ring and the arm.
- `realFramesBetween(ring, from, to, {arm, takenAt?, since?})` (Q111.a): counts only RECORDED stalled frames (runs
  wholly inside the window; straddling runs listed apart, never split by time); no `time / 16.7` estimate. Fails when
  the ring dropped records or does not cover the window (start: first record at or before `from`, or an earlier
  snapshot `since` of the same ring; end: last record or `takenAt` at or after `to`); prints the coverage.
- `holdVerdict(hold, 183.3, 150)` (Q112.a, Q116.a): effective = hold - max(lag meter, give-up timer lateness); fails
  above the bound, and separately when the timer was more than 150 ms late; negative figures subtract nothing,
  non-finite ones fail.
- `classifyLost({arm, gos, ring, takenAt, since, holds})` (Q109.a strict): ok / late (drawn before its successor,
  hold verdict fails) / superseded (never drawn AND successor strictly before its own GO + 150) / unseen (never drawn,
  deadline passed first, or last GO) / stale (drawn only after a newer GO). Lost = late, unseen, stale. Asserts
  dropped === 0 first; attaches stalled frames per GO for attribution only (they never change a class); revisits take
  the flip inside their own turn.
- `s1Residue(arm, on, off)`: GOs never drawn with pictures that the off arm drew, by position and cue, printed.
- Red (mutations): e1 (every undrawn GO with a successor superseded): 3 failed | 19 passed, "expected [ 'superseded',
  'superseded', …(2) ] to deeply equal [ 'superseded', 'unseen', 'ok', 'ok' ]"; e2 (lag only, Q116.a removed): 3
  failed, "expected false to be true", "expected 300 to be 149", "expected 'late' to be 'ok'"; e3 (no coverage check):
  1 failed, "expected [Function] to throw an error"; e4 (dropped let through): 3 failed, "expected [Function] to throw
  error matching /arm N: the flip ring dropped 7 records/ but got 'arm N: the flip ring holds 4 records …'" (the
  contiguity check still stops it, under a different message).
- Green: 22/22.
- RECONSTRUCTION: the round-8 sources were lost. Q111.a's text is only "real frames"; here it means recorded stalled
  frames used for attribution, never to excuse a late flip. classifyLost's input shape (GO marks = the link's receipt
  times, mono; ring 'flip' records by cue) is this rebuild's.

## 2. Q115.a causal check, e2e/causalcheck.ts (ec1aeab)

- `causalCheck(trace, {arm, frameMs, skipFirst})`: a live 'send' (role 'live', else its cue is the cue of the newest
  'flip' at or before it) or 'fbstart', waiting more than one frame for its 'jobstart', fails only when picture work ran
  during the wait. First live send of the window skipped and printed (Q113.a). Max and p99 printed. `pictureBlockedMs`
  (a picture job in the GENERAL pool overlapping any live wait) fails (Q117). Long waits with only non-picture work
  are printed as unattributed. `permitWaitLine` prints the permit-wait max-vs-max only (Q117), never asserted.
- Holes closed: (1) `jobSpans` ends a span at the worker's 'jobend' (real settle), never at a link cancel record; a
  'respawn' ends open spans; a span still open runs to Infinity; (2) `isPictureWork` by job kind, else pool
  'picture', else lane name 'picture...' (never lane name alone); (3) a wrapped or gapped trace is refused.
- Busy loop: a 130 ms picture span over one cue's 120 ms wait, with another 50 ms wait behind a warm job elsewhere:
  exactly one offender, the other wait unattributed.
- Red: e5 (span ends at the link cancel): 3 failed | 11 passed, "expected [] to deeply equal [ 's2' ]"; e6 (lane name
  only): 2 failed, "expected false to be true", "expected [] to deeply equal [ 's2' ]"; e7 (no wrap guard): 1 failed,
  "expected [Function] to throw an error"; e8 (coincidence in time ignored): first stayed GREEN (no second long wait in
  the busy-loop case), the case was given the second wait, then 1 failed, "expected [] to deeply equal [ 's12' ]".
- Green: 14/14.
- Contract gap (for the orchestrator, T0 owns picture-contract.ts; C1 emits the trace): `LinkTraceRecord` has no job
  kind and no send role. The check reads two optional fields when present, `jobKind` on 'jobstart' (the JobSpan
  `kind`) and `role` on 'send', and otherwise falls back to pool/lane and the newest-flip rule. Without `jobKind`, a
  picture job running in the general pool (m15's mutation) looks like any general job and pictureBlockedMs stays 0, so
  m15 needs `jobKind` in the trace. There is also no trace kind for the link cancelling a PICTURE (only 'fbcancel');
  the check never ends a span on a cancel, so that is harmless, but the e5 case uses 'fbcancel' as the cancel record.
- The e2e half of m14 (a busy-loop mutation in the real asset worker's picture lane giving exactly one offender in arm
  I, mutation file under e2e/) is E-arms' (needs B's picture path); the unit half is here.

## 3. arm N memory, e2e/memsample.ts (b4402a2)

- `sampleMemory(read, {count, everyMs, deadlineMs, clock})`: races every read and the run against the deadline;
  returns `timedOut` with the samples so far, never hangs, leaves no timer; a throwing read ends with `reason`.
- `memBounds(samples, {arm, warmup, minSamples, ceilingBytes, growthRatio})`: at least 6 samples after the warm-up,
  max <= ceiling, late-third median <= early-third median x ratio; slope printed.
- Red: e9 (no deadline race): "Error: Test timed out in 5000ms." 1 failed | 8 passed; e10 (growth check 10x looser):
  "expected true to be false", 1 failed.
- Green: 9/9.
- RECONSTRUCTION: memBounds' rules are stated, not recovered; the ceiling and ratio are the arm's to name (no owner
  bound).

## 4. Report-only and the gate, e2e/reportonly.ts (202602a)

- `reportOnlyFor(arm, lo, res, gpu)`: report-only exactly for J, K, L, N at 3840 on the LO hub (Q108, Q114) and for L
  on WebGPU over SwiftShader (Q109.b); null (blocking) for every other arm, size and hub, checked exhaustively. Arm E's
  non-blocking status (Q105.b) is not folded in: E-arms prints E itself.
- `gatedWith(arm, reportOnly, judge, {deadlineMs, log})`: blocking: fail, error and deadline throw (a hang fails);
  report-only: each is printed as the outcome and returned. The judge's signal is aborted at the deadline.
- Red: e11 (blocking hang passes): "promise resolved "{ outcome: 'deadline', …(2) }" instead of rejecting"; e12 (every
  LO 3840 arm report-only): "E lo=true "3840x2160": expected true to be false".
- Green: 8/8.

## 5. Arm E rank test, e2e/ranktest.ts (b989a98)

- `mannWhitneyGreater(x, y)`: one-sided (pictures stochastically larger). Exact p over the permutation distribution
  given the ties (a DP over tie groups) up to 2500 pairs, so the tied per-window late-flip counts get an exact p;
  above that (per-GO, about 285 a side) the tie-corrected normal approximation with continuity correction.
- `rankGate(figures, 0.01)`: Bonferroni, alpha 0.01 / figures. `armEFigures(on, off, 'per-window' | 'per-go')`: late
  flips and p95 delay per window, or every GO's delay pooled. `aaRate`, `powerRate` (resampled, +0.7 late flips a
  window injected by `injectLateFlips`), `chooseArmERule` (Q103.a: per-GO only with A/A <= 5 % and power >= 80 %,
  else the per-window test as a gross-regression gate).
- Checks: exact p equals a full permutation enumeration with and without ties (to 1e-10); the normal p is within 15 %
  of the exact one at 80 a side with heavy ties.
- Synthetic model (19 GOs a window, 0.98 late flips a window, delay two frames plus 4 ms jitter, a late flip one
  frame more), 15 windows a side, 400 resampled runs: A/A 1.3 % (5/400) per window and 0.5 % (2/400) per GO (limit
  5 %); +3 late flips caught 100 % and 83.5 %; +0.7 late flips caught 22.5 % per window and 5.3 % per GO. So on this
  model Q103.a falls back to the per-window gross-regression gate, as round 7 found on real windows (7-12 %). Arm E
  prints the rule and does not gate (Q105.b); E-arms runs `aaRate`/`powerRate`/`chooseArmERule` on its real windows.
- Red: e13 (wrong tail): 6 failed | 10 passed; e14 (no Bonferroni): "expected 0.01 to be 0.0025"; e15 (no tie
  correction): "seed 5: 0.0008657856891860967 vs 0.0003547168109414973". A first version used the normal
  approximation for tied small samples; its p was 25 % below the exact one (0.0334 vs 0.0452), anti-conservative, so
  the exact tied path replaced it before the commit.
- Green: 16/16.

## 6. CI: nightly.yml, ci.yml, design/23 (677642c)

- .github/workflows/nightly.yml (new): one job per hub, `e2e/prerender-lo.spec.ts` under `taskset -c 0,1` and
  `e2e/prerender.spec.ts`, `--project=chromium --grep @nightly --retries=0`, ORDO_CI unset, reporters list, json
  (`PLAYWRIGHT_JSON_OUTPUT_FILE`) and html, artifacts on every run, 120 min backstop; a list step fails when a spec has
  no @nightly test (checked: "Total: 0 tests in 0 files" fails the grep, "Total: 1 test in 1 file" passes). Triggers:
  nightly cron 03:17 UTC, workflow_dispatch, and pull_request on the picture-chain paths (so the release PR runs it
  before merge: the owner's Q122 answer cites "the pull_request run of any job the PR adds"). Until E-arms writes the
  specs, a run fails at the list step (truthful: nothing to judge).
- ci.yml: the shard step gains `--grep-invert @nightly`, `--reporter=list,html,json` and an always-uploaded
  `e2e-report-<n>.json`, so the gate can count a prerender test that passed only on its retry as a failure. Re-derived
  shard counts (`--list`, three projects, `ORDO_E2E_WEBKIT=1`): 93 and 93, with and without the invert (no @nightly
  tests exist yet). Local check of the reporter set: `--list --reporter=list,html,json` wrote the JSON file.
- docs/design/23-testing.md "CI": the table row, a Nightly paragraph and the helper list.
- YAML parsed with PyYAML; actionlint is not installed here, so the workflow is not linted beyond that; its first real
  run is the PR's.

## Checks before each push

- biome: 0 errors, 31 warnings (main's count). tsc -p tsconfig.e2e.json clean.
- vitest e2e/ + tools/: 59 files, 432 tests passed at the last push (from 373 before this track). Every e1-e15
  mutation red in a final sweep at 677642c.

## What stays open

- Contract request (orchestrator; T0 file, C1 emitter): `jobKind?` on 'jobstart'/'jobend' and `role?` on 'send' in
  `LinkTraceRecord`; a trace kind for a picture cancel if C1 wants one. Without `jobKind` the m15 mutation (picture in
  the general pool) cannot be seen from the trace.
- E-arms: the arms; the e2e busy-loop mutation for arm I (m14 e2e half); the per-GO/per-window rule chosen on real
  windows; shard counts re-derived once the arms exist; the LO file's shard placement.
- nightly.yml's first real run (no actionlint here; GitHub runs it on the PR).
- Reconstructions to list in the PR: Q111.a meaning, classifyLost input shape, memBounds rules, arm E figures.
