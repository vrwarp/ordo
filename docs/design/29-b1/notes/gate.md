# Gate: epoch 1, group 1-3, attempt 1 (2026-12-07)

The release gate of plan section 5, with Q134 (a fixed void list checked in code, at most 2 per 30 runs) and Q137 (the
12-hour ceiling covers blocking tiers 1-5 only). Worktree /home/user/wt/Gate, branch b1r/Gate, from
origin/claude/gallant-cray-w126y8 at 6c3d255.

## Result: STOPPED at tier 2 before any run (code key 42b276bd0af28cea, head 6c3d255)

| tier                                                  | status  | runs | failures | voids |
| ----------------------------------------------------- | ------- | ---- | -------- | ----- |
| 0 timing pass                                         | not run | 0    | 0        | 0     |
| 1 lint, typecheck, unit, build, bundle                | not run | 0    | 0        | 0     |
| 2 mutation sweep (`pnpm mutate --all`)                | FAIL    | 0    | 1        | 0     |
| 3 PR-equivalent e2e, phones, shell, fidelity, goldens | not run | 0    | 0        | 0     |

Ledger: /tmp/claude-0/-home-user-ordo/59de8d68-d788-50c0-9fba-2ec7fa311cc3/scratchpad/b1r/gate/ledger.jsonl (2
records: `gate-start` at 02:51:10Z, `stop` at 02:51:10Z). Machine time spent: 0 min of 720. No projection was made:
the stop came first.

The stop is sticky at this code key. A fix changes the key (tools/mutations/ is in it), and the next attempt starts
from tier 0 at the new key.

## The stop: tier 2, mutation `hubops-record` has a Run with no Expect line

The driver checks every committed patch before it spends any run. Each patch must apply at the head, and each of its
Run lines must have an Expect line, because `pnpm mutate --all` refuses a Run without one. One patch of 334 fails:

- `tools/mutations/hubops-record.patch` (added by 0b4b0f1, 2026-12-04, HubOps / guidance 77): one Run line
  (`sh -c 'pnpm --filter @ordo/hub build && npx playwright test ... e2e/pptx-tables.spec.ts e2e/pptx-text.spec.ts'`,
  followed by the prose "; then rebuild the hub ...") and no Expect line.
- The runner says so itself (02:51:14Z, clean tree):

  ```
  id	verdict	seconds	detail
  hubops-record	error	0	mutation hubops-record: a Run without an Expect line
  exit 2
  ```

So the sweep cannot be all red. By the stop rule this is a stop: a mutation that is not shown red for its named
reason. Every other patch applies at 6c3d255 and has an Expect line for every Run.

No flip ring or trace is involved: this is a gap in the gate's inputs, not a timing failure. I did not fix it (this
step does not fix). What the fix needs: give hubops-record an Expect line for each Run (`pnpm mutate hubops-record
--learn` writes them from a red run). Its Run line also ends in prose after the closing quote, which the parser turns
into extra argv words. Check that the Run line still does what it says.

## Diagnosis beyond the stop (not gate evidence): ab44-ab47 will error under `--all` in this container

These are diagnostic runs, not gate runs. I made them so the next attempt does not stop on the next deterministic
error. They ran in /home/user/wt/Gate-mut at the same head, under the heavy lock, 02:51:26-02:51:36Z:

```
ab44	error	3	mutation ab44: baseline is not green (already red on the clean tree) for: pnpm --filter @ordo/renderer golden:compositor --case scaled-opaque
ab45	error	2	... --case scaled-over-sprite
ab46	error	2	... --case scaled-over-sprite --case scaled-hole-over-sprite
ab47	error	2	... --case scaled-hole-over-sprite
```

The cause in every one: `golden:compositor: WebGPU unavailable: WebGPU acquired but its frame differs from Canvas 2D on
100.0% of the background`, then `1 failure(s)`. The Canvas 2D case lines are ok (`scaled-opaque: ok (webgpu not run; 2d
vs ref 0.000% (max 1))`). Each patch header prescribes `--no-baseline` for this reason. `--all` has no per-patch form of
that flag. A plain `pnpm mutate --all` therefore exits 2 on these four here, and the gate would stop on ab44 even after
hubops-record is fixed. This needs a decision before the next gate start (see asks).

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

  With a zero-failure tier 3, the split-full failure is expected to stop the gate there unless it is diagnosed or
  decided first.

## Open items of this step

- Tiers 0, 1, 2 and 3 were not run at a passing code key: the gate stopped at its input check.

## Asks

- (non-blocking, orchestrator or owner) ab44-ab47 cannot have a green baseline in this container (WebGPU frame differs
  from Canvas 2D). For the gate's sweep, choose one before the next gate start:
  - (a) run these four with `--no-baseline`, as their headers prescribe, with the Canvas 2D case lines judged by their
    Expect lines;
  - (b) list them as CI-only, run where WebGPU works.

  The choice goes into gate-plan.json, fixed before the next gate start.
- (non-blocking) e2e split-full :220 (g) fails 5/5 on main and at head in this container (Integrate). At retries 0 with
  zero failures allowed, tier 3 will stop on it unless it is decided first. It is not on the Q134 void list.
