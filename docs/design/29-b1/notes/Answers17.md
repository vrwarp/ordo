# Answers17: O52, committed mutations for GateFix8's worker heap fix (2026-12-09)

Worktree /home/user/wt/Answers17, branch b1r/Answers17 from origin/claude/gallant-cray-w126y8 at f376a37. No product
code, test or bound changed: four patches under tools/mutations/ and four rows in plan section 6.

## Mutations

| id  | what the patch removes                                                                 | Run (its tests)                            | red                                                                                                |
| --- | -------------------------------------------------------------------------------------- | ------------------------------------------ | -------------------------------------------------------------------------------------------------- |
| hw1 | `letWorkerLimitsHold()` before `new Worker` in apps/hub/src/pool.ts `spawn()`          | apps/hub/test/worker-heap.test.ts          | cpu case: `- "heapMb": 608` / `+ "heapMb": 8288` (`--max-old-space-size=8192`); 1 failed, 1 passed |
| hw2 | `letWorkerLimitsHold()` before `new Worker` in apps/hub/src/golive-worker.ts `spawn()` | apps/hub/test/worker-heap.test.ts          | golive case: `- "heapMb": 1120` / `+ "heapMb": 8288`; 1 failed, 1 passed                           |
| hw3 | the reset loop (three `setFlagsFromString(...=0)`) in packages/importers runBounded    | packages/importers/src/bounded-run.test.ts | all three: `- 88` / `+ 8192` (and the others); 3 failed                                            |
| hw4 | `--max-semi-space-size=0` from apps/hub/src/worker-heap.ts `HEAP_FLAGS`                | apps/hub/test/worker-heap.test.ts          | both: `- "heapMb": 608` / `+ "heapMb": 704` (with `--max-semi-space-size=64`); 2 failed            |

hw4 goes beyond O52's minimum: it is GateFix8's review finding 2 (a reset without the semi-space flag) as a committed
mutation. Each Expect line names one test by its full title; hw1 and hw2 each name only their own kind, so the
other kind's case passing under the mutation is shown in the counts (1 failed, 1 passed).

## Runs

- `pnpm mutate hwN --run`, one after another, 08:55:30-08:56:10Z (`taskset -c 2,3 nice -n 19`; vitest unit runs,
  not heavy): each printed `red, N/N failed, every Expect matched` and `mutation hwN: red as expected, reverted`,
  exit 0. `git status` afterwards: only the new patch files.
- Baselines ran their tests (GateFix7's rule), from a second run of hw1 and hw3: baseline `Tests 2 passed (2)`
  (worker-heap) and `Tests 3 passed (3)` (bounded-run), no skipped test; hw2 and hw4 use hw1's test file.
- tools/ (`vitest run tools/`, which includes tools/mutate.test.ts's header checks on every patch): `Test Files 48
  passed (48)`, `Tests 720 passed (720)`.
- typecheck (`pnpm typecheck`) exit 0; lint (`pnpm lint`, biome, whole repo) no errors, 31 warnings as before
  (08:58Z).
- Whole unit suite, under the heavy lock, at c38641b (this step's code; only this notes file follows):
  - Run 1, 09:02:45-09:27:53Z, at `taskset -c 2,3 nice -n 19` (my mistake: a locked run need not be niced):
    `Test Files 1 failed | 630 passed (631)`, `Tests 1 failed | 8033 passed | 1 skipped (8035)`, 1506.64 s. The
    failure: packages/pptx-scene/src/smartart.test.ts M6 (40 slides) `expected 5176.9624 to be less than 5000`.
  - That file alone, 09:28:06Z, `taskset -c 0,1`, not niced: `Tests 20 passed (20)`, the M6 case 4100 ms.
  - Run 2, 09:28:15-09:36:58Z, not pinned, not niced, nothing else heavy: `Test Files 1 failed | 630 passed (631)`,
    `Tests 1 failed | 8033 passed | 1 skipped (8035)`, 522.35 s; the same case, `expected 5626.596619 to be less than
    5000`. Every other test passed. 8035 tests against GateFix8's 8031: the 4 more come from others'
    commits since; this step adds no test.
  - By O18 (smartart M6 is one of its two load-sensitive wall-clock tests, not loosened) it was re-run once alone,
    09:37:32Z, `taskset -c 0,1` under the lock: `Tests 20 passed (20)`, M6 4196 ms.
  - So the suite is green by O18's rule, not outright. Observation for epoch 9: alone, M6 now takes 4.1-4.2 s of its
    5 s bound on this slower host (review2 item 6, O18's other test, no longer runs near its bound since GateFix8).

## Open items

- None of this step. The gate's tier 2 picks up hw1-hw4 by the patch glob; the code key changes (tools/).
  Epoch 9 is O53's.
