# GateFix8: epoch 8's tier-1 stop (review2 item 6 over its 20 s bound) (2026-12-09)

Worktree /home/user/wt/GateFix8, branch b1r/GateFix8 from 54ab624. Scratch evidence:
`/tmp/claude-0/-home-user-ordo/59de8d68-d788-50c0-9fba-2ec7fa311cc3/scratchpad/b1r/gf8/`.

## The cause: the worker heap limit was never 512 MB in this container

Gate epoch 8 stopped in tier 1 on apps/hub/test/review2.test.ts item 6 ("a runaway parse fails inside its
worker", `budgetMs(20_000)`): 21.8 s in the whole suite, 20.1 s alone. The gate notes put it down to the machine
being slower after its 06:39Z reboot. The machine is slower, but that is not why the test was anywhere near 20 s.

This container sets `NODE_OPTIONS=--use-openssl-ca --max-old-space-size=8192`. V8 takes a process-wide
`--max-old-space-size` (and `--max-semi-space-size`, `--max-heap-size`) over the `resourceLimits` a Worker is
given. So the CPU pool's `WORKER_LIMITS` (512 MB old space, apps/hub/src/pool.ts) and the goLive worker's
`GOLIVE_WORKER_LIMITS` (1024 MB) did nothing here. Item 6's runaway parse filled an 8 GB heap, not a 512 MB one,
before the pool reported the out-of-memory error. The same holds for any operator who starts the hub with that flag.

Probe (scratchpad gf8/probe.mjs: one Worker with the pool's limits running fixtures/oom.worker.mjs, `taskset -c
0,1` under the heavy lock, 06:55-07:00Z):

| NODE_OPTIONS                                    | worker                            | time to ERR_WORKER_OUT_OF_MEMORY                                              | process RSS max                |
| ----------------------------------------------- | --------------------------------- | ----------------------------------------------------------------------------- | ------------------------------ |
| container default (`--max-old-space-size=8192`) | oom.worker.mjs (item 6)           | 20012 ms, 20306 ms, 20602 ms                                                  | heap to 8173 MB (`--trace-gc`) |
| container default                               | small objects (`{a, b: [1,2,3]}`) | none: V8's FATAL "Reached heap limit" ended the whole process after 113878 ms | 8125 MB heap                   |
| `--use-openssl-ca` only                         | oom.worker.mjs                    | 932 ms                                                                        | 589 MB                         |
| `--use-openssl-ca` only                         | small objects                     | 6987 ms                                                                       | 744 MB                         |

Heap limit as the worker sees it (`v8.getHeapStatistics().heap_size_limit`): 8288 MB with the container's flags,
608 MB without; after `v8.setFlagsFromString('--max-old-space-size=0')` in the parent, 608 MB again.

So item 6 measured an 8 GB fill all along: 13.5-16.6 s in earlier gates, about 21 s on the slower host. With the
limit honoured it takes about 1 s. The second row is the product's worse face: with small objects the runaway
parse did not fail inside its worker at all, it took the whole library process down (V8's fatal OOM is
process-wide), which is exactly what the pool's small heap exists to prevent. Flip ring and traces do not apply
(no browser runs in this test).

## The fix (no bound touched)

- apps/hub/src/worker-heap.ts (new): `letWorkerLimitsHold()` sets `--max-old-space-size=0`,
  `--max-semi-space-size=0` and `--max-heap-size=0` (0 is unset in V8) with `v8.setFlagsFromString`. The process's
  own heap was sized at its start and keeps the operator's flags; only later isolates (workers) are sized from
  their `resourceLimits` again. Every Worker the hub starts names its own limits (pool.ts, golive-worker.ts; the
  supervisor's children are processes and keep NODE_OPTIONS).
- apps/hub/src/pool.ts `spawn()` and apps/hub/src/golive-worker.ts `spawn()`: call it right before `new Worker`.
  It is called for every worker, so a flag set again later cannot widen the next one.
- packages/importers/src/bounded-run.test-util.ts `runBounded`: the same reset before its Worker. The
  rtf.limits and pptx.limits tests claim "runs in a 64-200 MB heap"; in this container their workers had 8 GB, so
  those claims were not tested here.

Commits: c0f4b1c (hub fix and worker-heap.test.ts), d40e9cf (runBounded fix and bounded-run.test.ts), 7959789
(the tests made stricter after the review below).

## Red first

New tests: apps/hub/test/worker-heap.test.ts (a child hub process per worker kind, run with the flags in
NODE_OPTIONS or on node's command line, and the heap limit its worker got; fixtures heap-child.ts and
heap.worker.mjs), packages/importers/src/bounded-run.test.ts (sets the flags in its own process, then checks the
runBounded worker's limit).

Before the fix (first form of the test, upper bound limit + 256 MB):

```
   × ... keeps its own limit with NODE_OPTIONS "--max-old-space-size=8192" and flags [] 515ms
     → expected 8288 to be less than or equal to 768
   × ... with NODE_OPTIONS "--max-old-space-size=8192 --max-semi-space-size=64" and flags [] 455ms
     → expected 8384 to be less than or equal to 768
   × ... with NODE_OPTIONS "" and flags ["--max-heap-size=8192"] 456ms
     → expected 8192 to be less than or equal to 768
      Tests  3 failed (3)
```

```
   × runBounded under process-wide V8 heap flags > the worker keeps its small heap after --max-old-space-size=8192
     → expected 8216 to be less than 256
   × ... after --max-heap-size=8192
     → expected 8192 to be less than 256
      Tests  2 failed (2)
```

Final form, each reset removed alone (temporary edits, restored from a copy; `git status` clean after):

| removed                                     | result                                                                                     |
| ------------------------------------------- | ------------------------------------------------------------------------------------------ |
| the call in pool.ts                         | cpu case red: `- "heapMb": 608` / `+ "heapMb": 8288` (options `--max-old-space-size=8192`) |
| the call in golive-worker.ts                | golive case red: `- "heapMb": 1120` / `+ "heapMb": 8288`                                   |
| `--max-semi-space-size=0` in worker-heap.ts | both red: `- "heapMb": 608` / `+ "heapMb": 704` (options with `--max-semi-space-size=64`)  |
| `--max-heap-size=0` in worker-heap.ts       | both red on `flags: ["--max-heap-size=8192"]`                                              |
| each of the three resets in runBounded      | `expected 8216 to be 88`, `expected 256 to be 88`, `expected 8192 to be 88`                |

Green after: worker-heap.test.ts 2 passed, bounded-run.test.ts 3 passed, rtf.limits 7 and pptx.limits 8 passed
(now in their real small heaps). review2 item 6 alone under the heavy lock at `taskset -c 0,1`: 1230 ms (was 20.1-21.8
s), bound unchanged at `budgetMs(20_000)`.

## Test-honesty review of the fix (guidance 26, lens 4)

1. Plan section 6 rows and mutations: the new tests are unit tests of a fix outside the plan's numbered items; no
   e2e or arm changed, so no section-6 row is missing. Red was shown by temporary reverts (table above), not a
   committed mutation; adding one would change the gate's tier-2 set, which is the plan's to decide.
2. Assertion versus claim. Claim: "a hub worker gets the heap its `resourceLimits` name, whatever V8 heap flags
   the process runs with". Weakest passing programs, checked against the first form of the test:
   - Finding 1 (fixed in 7959789): the first test started the CPU and goLive workers in one child, pool first. The
     pool's reset also covered the goLive worker, so removing the goLive call stayed green (`Tests 3 passed (3)`
     with the call removed). Each kind now runs in its own child process.
   - Finding 2 (fixed in 7959789): the upper bound limit + 256 MB let a fix without the semi-space reset pass (704
     MB against 768). Each flagged run must now equal a control child without flags exactly (608 MB cpu, 1120 MB
     goLive here), and the control itself must lie within [limit, limit + 256]. Same change in bounded-run.test.ts
     (control 88 MB).
   - With both fixed, each of the five resets removed alone turns a case red for the stated reason (a heap of 8 GB,
     or 704 MB against 608), not a compile error or timeout.
   - The tests check the heap limit, not the out-of-memory path; item 6 (unchanged) still checks that path: the
     message, `stats().oom`, the replacement worker, and the time.
3. No skip, no retry, no bound or tolerance changed. Item 6 keeps `budgetMs(20_000)`; it now passes with about 18 s
   of margin because it tests the 512 MB heap it always claimed. The machine is still about a third slower than
   before its reboot; that is not addressed here and needs nothing loosened for this test.
4. Not covered: a flag set in the hub process after the last `new Worker` (no such code exists; the reset runs per
   spawn anyway). A real operator's NODE_OPTIONS is covered by the child-process cases. Node 24 (the Pages VM)
   is not run here; `v8.setFlagsFromString` exists there unchanged.

## Runs

At 7959789 (= the pushed code; only this notes file follows):

- lint (`pnpm lint`, biome, whole repo): no errors (31 warnings, as before). typecheck (`pnpm typecheck`): exit 0
  (07:08-07:12Z).
- Whole unit suite (`vitest run`, under the heavy lock, 07:12:57-07:21:44Z): `Test Files 631 passed (631)`,
  `Tests 8030 passed | 1 skipped (8031)` (epoch 8: 8024 passed, 1 failed, 1 skipped of 8026; +5 are the new
  cases), duration 525.84 s. review2 item 6 in it: 1123 ms (epoch 8: 21772 ms).

## Open items

- None of this step. The gate's code key changes with this fix (apps/hub/src, packages/importers/src), so
  epoch 8's sticky stop does not apply to it; whether a further epoch runs is the owner's under O51.
