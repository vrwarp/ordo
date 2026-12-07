# Gate: epoch 1, group 1-3, attempt 1 (2026-12-07)

The release gate of plan section 5, with Q134 (a fixed void list checked in code, at most 2 per 30 runs) and Q137 (the
12-hour ceiling covers blocking tiers 1-5 only). Worktree /home/user/wt/Gate, branch b1r/Gate. Driver and plan:
docs/design/29-b1/gate/ (outside the code key). Ledger:
/tmp/claude-0/-home-user-ordo/59de8d68-d788-50c0-9fba-2ec7fa311cc3/scratchpad/b1r/gate/ledger.jsonl. Two starts so
far, each at its own code key; both stopped in tier 2. Nothing in this step fixes a stop.

## Start 2: STOPPED at tier 2, mutation ab5 stayed GREEN (code key 54f353d82331cd9f, head 68d3b51)

Driver started 09:32:37Z at 68d3b51 (GateFix1, O35 void patterns and Baseline: expected, O36 split-full fix), plan
hash dfa76571c5bd2cab, node v22.23.5, 4 CPUs. The verdict below is `gate.mjs status` over the ledger (143 records at
this key).

| tier                                                  | status  | runs | failures | voids |
| ----------------------------------------------------- | ------- | ---- | -------- | ----- |
| 0 timing pass and projection                          | pass    | 18   | 0        | 0     |
| 1 lint, typecheck, unit, build, bundle                | pass    | 5    | 0        | 0     |
| 2 mutation sweep (`pnpm mutate --all`)                | FAIL    | 63   | 2        | 0     |
| 3 PR-equivalent e2e, phones, shell, fidelity, goldens | not run | 0    | 0        | 0     |

(Tier 2's "2 failures" are one event counted twice by `status`: the chunk's run-end `fail` and the mutation's
`GREEN` record.) Machine time spent: 47.07 min of 720.

### Tier 1 (09:32:37-09:43:27Z, each under the heavy lock)

| item      | min  | result                                                              |
| --------- | ---- | ------------------------------------------------------------------- |
| lint      | 0.09 | exit 0 (`biome check .`, 31 warnings, pre-existing)                 |
| typecheck | 1.99 | exit 0                                                              |
| unit      | 7.59 | exit 0: 7962 passed, 1 skipped (7963); O18's pair passed in the run |
| build     | 1.17 | exit 0 (`pnpm build && ORDO_VM=off pnpm build:pages`); dist pinned  |
| bundle    | 0.01 | exit 0 (`tools/bundle-report.mjs --check`)                          |

### Tier 0 (09:43-10:12Z): projection 417 min of 720, ok

One timed run of every tier 4-5 item (no nice; tier 5 items under `taskset -c 0,1`; each waited for load <= 1.5
inside the lock), every one exit 0. Minutes per run: H-nolo 2.66, L-nolo 1.23, I-nolo 0.38, P1-nolo 0.45, Q 0.47, S7
0.72, stall 0.71, liveSince 0.57, H-lo 1.71, L-lo 1.10, I-lo 0.74, P1-lo 0.64, JK 2.35, M 0.48, N-lo 6.06, N-nolo
6.09. Mutation sample in /home/user/wt/Gate-mut: 6 unit ids (a17, a17b, a18, a4, a6, ab1) in 0.33 min (0.06 per
id), m11 in 2.15 min. Budget record: projected 417 min (309 unit x 0.06 + 25 e2e x 2.15; tier 3 from estMin, marked
estimate, 105 min; tiers 4-5 n x tier-0 minutes; tiers 0-1 as spent, 39.69 min). Under the 720-min ceiling, so the
gate went on to tier 2.

### Tier 2 (10:12-10:20Z): 59 red, 1 GREEN, then the stop

Chunks of 20 unit ids, `pnpm mutate --all --grep '^(...)$'` in /home/user/wt/Gate-mut at 68d3b51:

- mut-unit-00: 0.86 min, 20 red.
- mut-unit-01: 3.28 min, 20 red.
- mut-unit-02 (ab45-ab57, ab5-ab9, b1, b2): 3.24 min, exit 1, 19 red and ab5 GREEN. ab44-ab47's "Baseline:
  expected" ran as built in Answers10 (red, every Expect matched).

```
ab5  run 1  0/37  stayed GREEN  (npx vitest run packages/renderer/src/cue-flip.test.ts)
GATE STOP tier 2 mut-unit-02 #0: mutation-green {"bad":[["ab5",1,"stayed GREEN"]],"missing":[]}
```

The stop is sticky at code key 54f353d82331cd9f. 250 unit ids and all 25 e2e mutations were not run; tier 3 was not
run.

### Diagnosis (unit only: no flip ring or trace is involved)

ab5 (AB2, 80d8d47) mutates the stand-in branch of `CueFlips.flipCue` in packages/renderer/src/cue-flip.ts:354:

```
-        if (ls.flipPending && this.flipOwner(x.layer, ls.flipKey) !== m.cue) ls.cancelFlip();
+        if (ls.flipPending && this.flipOwner(x.layer, ls.flipKey) === -2) ls.cancelFlip();
```

Its test, cue-flip.test.ts:508 "an older cue's pending real flip never shows after a newer cue's stand-in on that
layer", sends cue 2's expectFlip with `go: 2` (:512) before the stand-in flip. Since review correctness-2 (6d85fde,
2026-12-06), `expectFlip` with go > 0 calls `dropOlder`, which already cancels cue 1's pending real flip of 'A' on
layer 1 (it is not one of cue 2's targets). By the time the stand-in flip runs, `ls.flipPending` is false, so the
mutated guard is never reached by this test, and the test passes with or without it. The mutation was red at AB2
(notes/AB2.md) and went stale when 6d85fde added the earlier drop; no later run of ab5 caught it.

Diagnostic runs (not gate evidence), /home/user/wt/Gate-mut at 68d3b51, 10:20-10:21Z, CPUs 2,3 nice 19, the tree
restored clean after:

- ab5 applied, the test file as committed: `Tests 37 passed (37)` (GREEN, as the gate saw).
- ab5 applied and :512 changed to `go: 0` (an arm's expectFlip, which skips `dropOlder`): `× CueFlips > an older
  cue's pending real flip never shows after a newer cue's stand-in on that layer`, `AssertionError: expected 'A' to
  be 'si:N'`, `Tests 1 failed | 36 passed (37)`.
- ab5 reverted, :512 still `go: 0`: `Tests 37 passed (37)`.

So the guard at :354 is still live code, reachable on the go 0 path (an arm's expectFlip) and by any flip whose
expectFlip did not drop the older pending flip; only its test stopped reaching it. Not a product regression.

What a fix needs (for the next step, not done here): a case that reaches :354 with an older pending real flip still
in place, for example the existing case with `go: 0`, or a second case beside it, shown red under ab5 and green
without it; ab5's Expect line then names that case (`pnpm mutate ab5 --learn`). The fix changes the code key, so the
next attempt starts at tier 0 again (its projection and tiers 1-2 re-run).

## Start 1: STOPPED at tier 2 input check (code key 42b276bd0af28cea, head 6c3d255, 02:51Z)

`tools/mutations/hubops-record.patch` had a Run line with no Expect line, which `pnpm mutate --all` refuses (exit
2); found by the driver's static check before any run. Fixed by GateFix1 (50200fa). ab44-ab47's baseline (WebGPU
frame differs from Canvas 2D in this container) was settled by Answers10 under O35 ("Baseline: expected", void
pattern).

## The driver (built here; it executed only up to the stop)

`docs/design/29-b1/gate/gate.mjs` and `gate-plan.json` follow guidance 27. Both live under docs/design/29-b1/, so they
are outside the code key. Plan hash at gate-start: c998b38937fd9a45 (`sha(JSON.stringify(plan))`).

- The verdict comes from the ledger only: `gate.mjs status [--json]` recomputes the tiers from ledger.jsonl.
- Code key: sha256 of `git ls-tree -r HEAD` without the docs/design/29-b1/ lines, truncated to 16 hex characters.
- Interrupted runs: a run-start with no run-end becomes `interrupted` on resume and is run again. Interrupt cap: 3 per
  item.
- Kills: only the process group recorded in `run-pid` is killed, and only if its leader's command line still names
  that run's log base. Nothing is killed by name.
- Stop rule: a stop is sticky per code key. A changed plan at the same key is refused.
- Locks: one driver at a time (flock -n on driver.lock). Each run holds /dev/shm/b1/heavy.lock for that run only.
  Machine minutes count from when the lock is held.
- Timing runs: no nice. Tier 5 runs under taskset 0,1. The load-average quiet wait (at most 10 min, then STOP
  not-quiet) applies only to timing runs, and runs inside the lock.
- Q134: the void reasons are fixed in gate-plan.json (browser-crash, compositor, hub-start) as patterns over a failed
  test's error messages in the Playwright JSON report. The cap is 2 x ceil(judged/30) per item. A voided run is
  replaced by one re-run of the voided tests' spec files.
- O18: a unit failure that is only review2 item 6 and/or smartart M6 is re-run once alone. Any other unit failure is
  red.
- Tier 0: one run of every tier 4-5 item, plus a mutation sample (the first 6 unit ids and m11). The projection adds:
  - tier 1 as spent;
  - 309 unit x sample and 25 e2e x m11 for tier 2;
  - tier 3 from the estMin figures (Integrate-measured walls plus margin, marked "estimate" in the record);
  - n x minutes for tiers 4-5.
    If the projection is over 720 min, the driver exits 3 before any tier 2 or 3 spending.
- Tier 2 runs `pnpm mutate --all --grep '^(ids)$'` in chunks of 20 unit ids and one e2e id per run, in
  /home/user/wt/Gate-mut, so the gate's pinned dist is never mutated. It resumes per id. Any verdict that is not red
  stops the gate.
- Tier 3 runs Chromium e2e whole (CI's two shards, Chromium part), picture-arms with every listed arm ran
  (arms-ran's rule), phones (Android and tablet), shell (no skips allowed), the pro7 and census ratchets, and goldens
  locally compared against origin/main. A run checks the dist hash and a clean tree first.
- Self-test (`GATE_SELFTEST=1` with a scratch plan and ledger, 02:49-02:51Z): an item killed mid-run gave
  `interrupted` with `killed: [[32096, true]]` (its own group only) and was re-run as try 2 (pass, 0.67 min). The dist
  pin, tier-end and the budget record were written. Fixed after the self-test: the NaN projection when no e2e sample
  exists, and the mutation worktree's own install and build.
- Not exercised yet: the tier 0, 2 and 3 paths against real runs, the Playwright and vitest JSON judging on real
  reports, and the goldens comparison. Tiers 4-5 have commands for timing only. Their arm verdict parser (cause,
  causal, dropped, wrap) belongs to the group that runs them.

## Known before the next attempt (environment, from earlier notes; not run here)

- No WebKit: webkit-ipad, webkit-ipad-portrait and webkit-iphone are CI only.
- No Docker daemon: goldens are a local comparison only.
- No VM cache: pages-demo-vm skips and is CI only.
- WebGPU device loss in this container (HubOps, Integrate): effect-units, live-frame, pptx-lineart, pptx-native and
  slide-media fail with "WebGPU device lost 3 times in a minute". The compositor void pattern covers that message.
- Pre-existing at retries 0 (Integrate notes):
  - split-full :220 (g): 5/5 on main;
  - chaos-output (d) and local-golive :37: load-sensitive.

  split-full (g) was fixed by Answers10 (7866598, O36).

## Open items of this step

- Tier 2 from mut-unit-02 on (250 unit ids, 25 e2e ids) and all of tier 3 were not run: the gate stopped on ab5 at
  code key 54f353d82331cd9f. The next attempt, at the fixed code key, starts from tier 0.

## Asks

- None blocking. Answers10's non-blocking ask (export `CHROMIUM_KEEP_GL_SWITCHES=1` for tiers 1-3) is still open;
  this start ran as built (O35: void, CI decides), and no compositor void occurred before the stop.
