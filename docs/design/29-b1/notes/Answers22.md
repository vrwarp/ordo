# Answers22: O69 (chaos-operator hand-back probe) and O70 (O64's re-run for units-live :192, whatever else failed)

Worktree /home/user/wt/Answers22, branch b1r/Answers22 from origin/claude/gallant-cray-w126y8 at 51b7a91. APP_VERSION
unchanged (0.12.5). No bound was widened. No retry was added, and nothing was skipped, voided or loosened. Raw logs are
in the scratchpad, under a22/, and none of them are committed:

- `red-old-x12.log`, `diag-x12.log` and `green-new-x30.log`
- `mut-o69a.log`
- `chaos-op-whole.log`
- `gate-red-stubs.txt`, `red-D.txt`, `red-F.txt` and `gate-green.txt`
- `harness/`
- `tc.log`, `lint.log`, `op-unit.log`, `tools.log` and `unit.log`

## O69: chaos-operator.spec.ts hand-back probe

The test is 'the core dies while handing the service back to the hub: the hub ends up with the operator state'. It
was at line 674. It is now at line 675, because one line was added to the spec's `Hooks` type.

### (1) The miss reproduced (old probe, head 51b7a91)

The test ran alone with the gate's flags:
`CHROMIUM_KEEP_GL_SWITCHES=1 ORDO_E2E_NO_PICTURE_ARMS=1 playwright test e2e/chaos-operator.spec.ts:674 --project=chromium --retries=0 --workers=1 --repeat-each=12`,
under the heavy lock, at 01:35-01:38Z.

```
core killed during the hand-back, phase: missed (authority hub)
  ✘   2 [chromium] › e2e/chaos-operator.spec.ts:674:1 › the core dies while handing the service back to the hub: the hub ends up with the operator state (13.1s)
    Expected pattern: not /missed/
    Received string:      "missed (authority hub)"
  3 failed
  9 passed (3.4m)
```

Result: 3 of 12 missed. The other runs killed at `adopting` (7) or `awaitState` (2).

### (2) Why the probe missed

A temporary diagnostic was added, not committed. In test mode it recorded every change of the page's live read model
(`authority|hubConnected|reconcile`, with `performance.now()`), and it recorded each poll of the old probe. Run x12 at
01:39-01:42Z (diag-x12.log), 1 of 12 missed (the others: `adopting` 7, `awaitState` 4):

```
missed (authority hub) polls 10647.4
trail ... "8014.7 fallback|false|null","10569.0 fallback|true|awaitState","10586.0 fallback|true|adopting",
          "10588.0 hub|true|null","10644.5 hub|false|null"
```

- The probe made exactly one poll, at 10647.4 ms. By then the hand-back had run from 10569.0 to 10588.0, so it took
  19 ms, and it had finished 59 ms before the probe's first poll.
- The probe was armed only after `await hub.start()` resolved. The operator's core reconnects on its own backoff. It
  reached the restarted hub while `hub.start()` was still confirming the hub was up, and it handed the service back
  before the probe existed.
- At 10644.5 the page shows `hub|false`. This is the test's `kickHub()`, which dropped the socket after the hand-back
  had already finished.
- In the runs that passed, the hand-back started after the probe was armed: on the kick, or on a later backoff step.
- The window is short even when the probe is armed in time. awaitState to adopting took 3-9 ms, and adopting to hub
  took 2 ms (10586.0 to 10588.0). The 2 ms interval is clamped to at least 4 ms after five nestings, and several
  view-model messages can arrive between two polls. A sample can therefore also miss it.

The product is not at fault: every hand-back state reached the page, in order. On main 4c712d2 the test is unchanged
(`git diff 4c712d2 HEAD -- e2e/chaos-operator.spec.ts` was empty before this step), and it misses at the same rate
there (gate epoch 14: 1 of 6). So this is not a product defect.

### The rework (672bcab)

- `apps/operator/src/services/controller.ts`, test hooks only: `__ordo.onLive(fn)` calls `fn` on every change of the
  live read model, as the page receives it from the core (`useLive.subscribe`). It returns the unsubscribe. Nothing
  changes outside test mode.
- `e2e/chaos-operator.spec.ts`:
  - The probe is armed (stored as `window.__handBack`) before `hub.start()`.
  - On every live state, and once at arming, it checks the same condition as before:
    `authority === 'fallback' && (reconcile || hubConnected)`. It kills the core on the first such state and resolves
    with the phase.
  - As before, it resolves `missed (authority …)` if the authority leaves `fallback` first, or after 30 s.
  - The kick, `expect(phase).not.toMatch(/missed/)`, the `until(..., 30_000, 'the hand-back by the restarted core')`
    condition, the screen-hold check, exactly-once on the hub and the GO after it are all unchanged.

What the test asserts is unchanged:

- The kill must land during the hand-back, and 'missed' still fails the test.
- The hand-back must still complete by the restarted core within the same 30 s.
- The 30 s probe limit now counts from before the hub starts, so it is no longer.

### (3) The new probe alone x30 with the gate's flags

01:43:46-01:51:43Z, under the heavy lock (green-new-x30.log):

```
     30 core killed during the hand-back, phase: awaitState
  30 passed (7.9m)
```

The whole chaos-operator.spec.ts ran once with the same flags at 02:05-02:09Z, after a fresh `pnpm build`:
`9 passed (4.2m)`, with the hand-back test at `phase: awaitState`.

The new probe kills at the first hand-back state the page sees, which is always `awaitState` in these runs. The old
probe, when it hit, mostly killed at `adopting` (14 of the 20 hits in the two x12 runs). See ask 1.

### (4) Mutation o69a (2728310)

- What it changes: `LiveCore.onState` no longer reconciles with the hub's state while the operator is the fallback
  authority, so the hand-back never completes.
- Run line: the test alone, `--retries=0`, pinned `taskset -c 0,1`.
- Build: `pnpm -s build`.
- Expect: `chaos-operator\.spec\.ts > the core dies while handing the service back to the hub: the hub ends up with
  the operator state`.
- Plan section 6 has a new row for it.

`CHROMIUM_KEEP_GL_SWITCHES=1 ORDO_E2E_NO_PICTURE_ARMS=1 flock … pnpm mutate o69a --run`, 01:52:23-01:54:34Z
(mut-o69a.log):

- Baseline, clean tree: `core killed during the hand-back, phase: awaitState`, `1 passed (23.3s)`.
- Mutant:
  `core killed during the hand-back, phase: awaitState` → `Error: timed out after 30000 ms waiting for the hand-back by the restarted core`.
- `o69a  run 1  1/1  red, 1/1 failed, every Expect matched`, then `mutation o69a: red as expected, reverted`.

The mutant is red against the new probe: the probe caught the hand-back's start and killed the core there, and the
hand-back the test requires never came.

### PR draft

release-notes-draft.md, 'Decided by CI', lists this as a change to a test main also has:

- Before: head 3 of 12 and 1 of 12 missed (this step) and 1 of 6 (epoch 14); main 1 of 6 (epoch 14).
- After: head 0 of 30.
- Mutation o69a fails the test.

## O70: the re-run-once for units-live :192 whatever else failed (a19d487)

docs/design/29-b1/gate/gate.mjs:

- **`raceTest(o, tier)`** now names the test whenever it is among a judged run's failures. The run must be in a plan
  tier (3), have outcome `fail`, and the test must have status `unexpected` (retries 0). Other failures or voids in
  the run do not matter.
  - It is still null when the test did not fail.
  - It is still null for a `flaky` row, an `error` outcome (for example an unallowed skip, or no report), a pass,
    another tier, or a title that is not exact.
  - Why an `error` outcome is still not re-run: the run stops on that error by its own rule, and the re-run could not
    change that.
- **`raceJudge(o, t, rerun)`** is new. It applies the re-run to that test only:
  - The re-run passes: the test leaves `failed`. The rest is judged by its own rule: another failure gives `fail`, so
    the run stops; voids only give `void`, so they are replaced as before; nothing else gives `pass`.
  - The re-run fails: outcome `fail`, with the test kept in `failed`, so the run stops.
  - The re-run errs: outcome `error`.
  - The record keeps `o64: { test, first, others, rerun: { outcome, exit, min, log, ... } }`.
  - `cause` names the first failure (alone, or with n other failures and m voids) and the re-run's verdict.
- **`t3Action(o)`** is new: `pass`, `void`, `error` or `blocking-fail`. tier3Item uses it for the decision it made
  before (a void starts a replacement run; anything else that is not a pass stops).
- **tier3Item** prints three lines:
  1. `GATE: O64 t3 <item>: first run: <test> failed alone|with n other failure(s) and m void(s) (...)`.
  2. The re-run line, as before.
  3. New: `GATE: O64 t3 <item>: the run after the re-run: <outcome> (<cause>)`.

  The run-end record is still written after the re-run.

gate-plan.json `raceRerun.about` states O70's scope. Its tiers, file and title are unchanged.

### Failing first (`node --test docs/design/29-b1/gate/gate.test.mjs`)

| change                                                                     | red first                                                                                                                                                                                                                                                                                                                                                                                                                                                           |
| -------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| 6 new O70 cases and the updated tier3Item source check                     | Against stubs (`raceJudge` returning the run as judged, `t3Action` treating anything but a pass as a stop) and the old `raceTest`: `not ok` 43 (':192 is re-run whenever it fails ... with another failure, with a void', `actual null`), 44 (':192 and another failure, the re-run passes: the run still stops on the other failure'), 45, 46 (':192 and a voided test, the re-run passes: no stop from :192'), 48, 51; `# pass 50 # fail 6` (gate-red-stubs.txt). |
| 47 ':192 and a voided test, the re-run fails: the run stops'               | Green on the stubs, so it was shown red by mutation D (raceJudge ignores a failed re-run when the run has voids): `not ok 47`, `# fail 1` (red-D.txt).                                                                                                                                                                                                                                                                                                              |
| 42 'a different test failing ... no re-run' (old 'any other failure' case) | Its new assertions (another test with a void, another test with a flaky :192) were shown red by mutation F (raceTest names the race test for any unexpected failure): `not ok 42`, `# fail 1` (red-F.txt).                                                                                                                                                                                                                                                          |

The mutations were temporary edits, restored from a saved copy, and never committed.

The old O64 assertions that :192 with another failure, or with a void, is not re-run were replaced by O70's. Q188
reverses them.

Green after: `# pass 56 # fail 0`.

### Driver path end to end

Scratchpad a22/harness, 01:57-01:59Z. The setup:

- a throwaway git repo
- a copy of gate.mjs exporting tier3Item and the dist hash
- a fake Playwright command writing JSON reports
- the real gate-plan.json
- its own ledger and lock (the copy does not write /dev/shm/b1/heavy.owner)

| first run                         | re-run | result                                                                                                                                                |
| --------------------------------- | ------ | ----------------------------------------------------------------------------------------------------------------------------------------------------- |
| :192 + another test fail          | passes | `GATE STOP tier 3 e2e-fake #0: blocking-fail`, failed = the other test only, `cause "1 failed; O64/O70: ... failed with 1 other failure(s) ... pass"` |
| :192 + another test fail          | fails  | `GATE STOP ... blocking-fail`, both in failed                                                                                                         |
| :192 + a voided test (compositor) | passes | run-end `void` with `o64.rerun.outcome: pass`; the replacement run (files `["e2e/x.spec.ts"]`) passes; `RESULT null`                                  |
| :192 + a voided test              | fails  | `GATE STOP ... blocking-fail`                                                                                                                         |
| :192 alone                        | passes | `the run after the re-run: pass`, `RESULT null`                                                                                                       |

Each case printed the first-run line, the re-run's switch line (`CHROMIUM_KEEP_GL_SWITCHES=1 on`), the re-run line and
the line for the run after the re-run.

## Checks

| what                                                   | when (UTC)              | where                         | result                                    |
| ------------------------------------------------------ | ----------------------- | ----------------------------- | ----------------------------------------- |
| `node --test docs/design/29-b1/gate/gate.test.mjs`     | before push             | CPUs 2,3, nice 19             | 56 pass, 0 fail                           |
| `biome check docs/design/29-b1/` and the changed files | before push             | CPUs 2,3, nice 19             | clean                                     |
| `pnpm typecheck`                                       | 01:58-01:59Z            | CPUs 2,3, nice 19             | exit 0                                    |
| `pnpm lint`                                            | 01:59-02:01Z            | CPUs 2,3, nice 19             | exit 0 (31 warnings, as before)           |
| `npx vitest run apps/operator`                         | 02:01-02:03Z            | CPUs 2,3, nice 19             | 126 files, 1451 passed                    |
| `npx vitest run tools/`                                | 02:03-02:04Z            | CPUs 2,3, nice 19             | 48 files, 754 passed                      |
| chaos-operator.spec.ts whole, gate flags               | 02:05-02:09Z            | heavy lock                    | 9 passed                                  |
| whole unit suite (`pnpm test`)                         | 02:09-02:28Z at 41a9f11 | heavy lock, CPUs 2,3, nice 19 | 636 files, 8112 passed, 1 skipped, 1144 s |

## Open items

None of this step's plan items are open. O71 (gate epoch 15) is the next step.

## Asks

1. (not blocking) The new probe kills at the first hand-back state the page sees. In 30 of 30 runs that was
   `awaitState`, before the operator sent its adopt. The old probe, when it hit, killed at `adopting` 14 times in 20
   (after the adopt was sent; the two x12 runs above). That made the exactly-once check meet a hub that may already hold the adopted state.
   The test's assertions are unchanged, but the `adopting` kill is now rarely exercised. Should a second case be added
   that kills at the first `adopting` state, with the same probe and the same assertions? Nothing was added here.
