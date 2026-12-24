# Handoff: the prepare-away browser test's awaiting-thread gap goes over 5 ms on CI

> **Resolved** (see "Resolution" at the end). The test blocks again: its `knownFailure` wrapper and its entry in
> `e2e/known-failures.ts` are gone, and the 5 ms bound, the five runs and the median rule are unchanged.

This document is self-contained. It was written at `702f8ae6` (the head of PR 76, vrwarp/ordo) on 2026-12-24.
Nothing here needs the machine it was written on.

If, by the time you read this, the test prints a warning and passes instead of failing (the owner asked for that
until this is fixed), the failure underneath is the same. Look for the `prepare away, the awaiting thread's longest
gap:` line in the job log. The goal is a test that passes on CI under its own bound and blocks again.

## The test

- File: `apps/output/src/prepare.away.browser.test.ts` (vitest; headless Chromium through Playwright).
- Title: `the prepare worker in headless Chromium (track H, H2) > prepares a 3840 target byte for byte as the asset
  thread does, without blocking the thread that awaits it`.
- What it does:
  1. Bundles the real prepare worker (`prepare.worker.ts`) and a side worker (`prepare.away.side.test-util.ts`) with
     esbuild, and starts both in one page.
  2. The side worker plays the asset worker. It asks the prepare worker to prepare a 1920 picture for a 3840x2160
     target, and runs a heartbeat while it awaits the answer.
  3. It repeats this 5 times. For each run it records the longest gap between its heartbeats (`awayGapMs`). As a
     control, it also runs the same prepare on its own thread, in the asset worker's bands.
- The assertion that fails (line 113 at `702f8ae6`): the median of the five runs' longest gaps must be **under
  5 ms**.

  ```ts
  const gaps = runs.map((r) => r.awayGapMs).sort((a, b) => a - b);
  expect(gaps[Math.floor(gaps.length / 2)]).toBeLessThan(5);
  ```

  The byte-for-byte checks, beat counts and the control pass every time.
- CI job: `Lint, types, unit tests, build` in `.github/workflows/ci.yml`. It runs `pnpm test` (`vitest run`) on the
  runner's 4 CPUs, together with the rest of the unit suite.
- Run it locally:

  ```sh
  pnpm install --frozen-lockfile
  pnpm exec playwright install --with-deps chromium
  npx vitest run apps/output/src/prepare.away.browser.test.ts
  # as the earlier diagnosis ran it: 2 pinned CPUs, with and without one CPU hog on the same CPUs
  taskset -c 0,1 python3 -c 'while True: pass' &   # the hog; kill it afterwards
  taskset -c 0,1 npx vitest run apps/output/src/prepare.away.browser.test.ts
  ```

## CI history (PR 76)

Job ids are under `https://github.com/vrwarp/ordo/actions/runs/<run>/job/<job>`. Confirm them with `gh api
repos/vrwarp/ordo/commits/<sha>/check-runs` (REST; GraphQL is refused in these sessions). Job logs come from `gh api
repos/vrwarp/ordo/actions/jobs/<job>/logs`.

| Commit     | Run / job                  | The five longest gaps (ms), in run order | Median  | Result   |
| ---------- | -------------------------- | ---------------------------------------- | ------- | -------- |
| `b8c4b7ea` | 51560659634 / 159354958264 | 3.0, 2.9, 29.2, 2.4, 5.0                 | 3.0     | pass     |
| `403271f7` | 51571283331 / 159390519229 | 1.7, 5.1, 5.0, 0.9, 4.6                  | 4.6     | pass     |
| `1be6b0eb` | 51588360510 / 159447435131 | 3.0, 6.1, 0.7, 3.1, 3.2                  | 3.1     | pass     |
| `73d641b8` | 51596341309 / 159473889385 | 2.7, 9.1, 6.1, 7.1, 7.7                  | **7.1** | **fail** |
| `f59cf24e` | 51610504693 / 159521300775 | 4.4, 5.0, 2.0, 2.8, 2.1                  | 2.8     | pass     |
| `cc9bf667` | 51619442789 / 159551312184 | 9.3, 0.3, 3.3, 3.8, 6.0                  | 3.8     | pass     |
| `702f8ae6` | 51633999844 / 159600036587 | 6.1, 3.1, 26.0, 3.0, 6.1                 | **6.1** | **fail** |

- The passing runs are close to the bound too: a median of 4.6 ms at `403271f7`. At least one single gap of 5 ms or
  more (up to 29 ms) shows up in every one of the seven runs.
- None of the commits in this table changed the prepare path. This is a margin problem on a shared runner, not a
  step change.

The failing log lines (timestamps stripped):

`73d641b8`:

```text
prepare away, the awaiting thread's longest gap: 2.7, 9.1, 6.1, 7.1, 7.7 ms (49148, 39244, 49514, 32850, 51184 beats); on the thread itself: first band 17.9, 22.9, 18.8, 22.1, 23.5 ms, longest 17.9, 22.9, 18.8, 22.1, 23.5 ms; one draw of the bitmap: away 2.9, 2.8, 2.3, 2.5, 2.8 ms, here 2.7, 2.8, 2.5, 2.6, 3.4 ms
 ❯ apps/output/src/prepare.away.browser.test.ts (1 test | 1 failed) 6151ms
 FAIL  apps/output/src/prepare.away.browser.test.ts > the prepare worker in headless Chromium (track H, H2) > prepares a 3840 target byte for byte as the asset thread does, without blocking the thread that awaits it
AssertionError: expected 7.099999999976717 to be less than 5
 ❯ apps/output/src/prepare.away.browser.test.ts:113:47
 Test Files  1 failed | 956 passed (957)
```

`702f8ae6`:

```text
prepare away, the awaiting thread's longest gap: 6.1, 3.1, 26.0, 3.0, 6.1 ms (37610, 38474, 14342, 37080, 47280 beats); on the thread itself: first band 23.4, 21.8, 17.6, 22.1, 20.2 ms, longest 23.4, 21.8, 17.6, 22.1, 20.2 ms; one draw of the bitmap: away 2.3, 2.1, 2.5, 2.3, 2.2 ms, here 2.5, 2.1, 2.2, 2.1, 2.3 ms
 ❯ apps/output/src/prepare.away.browser.test.ts (1 test | 1 failed) 5496ms
AssertionError: expected 6.099999999976717 to be less than 5
 ❯ apps/output/src/prepare.away.browser.test.ts:113:47
 Test Files  1 failed | 959 passed (960)
```

## Diagnosis so far

### Main has the same sensitivity

This release adds nothing to the awaiting thread:

- `prepare-away.ts`, `prepare.worker.ts`, `decode.ts` and the side test util are unchanged from main `78cd4119`.
- The test's bundle contains neither the GPU copy on arrival (`GPU_UPLOAD_ON`) nor the armed-picture resend.
- The one added piece of work is on the prepare worker: the opaque-pixel read in `preparePictureSteps`
  (`packages/renderer/src/picture.ts`, under `SHADOW_SKIP_OPAQUE_ON`). It reads the finished 3840 picture's pixels,
  about 40 ms at 3840 by that code's own comment, p95 56 ms on 2 CPUs.

The test was run 20 times per worktree, alternating, on 2 pinned CPUs (`taskset -c 0,1`). A run fails when the
median of its five longest gaps is 5 ms or more.

| Load                          | head `73d641b8`           | main `78cd4119`           | head with `SHADOW_SKIP_OPAQUE_ON` off |
| ----------------------------- | ------------------------- | ------------------------- | ------------------------------------- |
| no extra load                 | 0/20 fail, median 0.65 ms | 0/20 fail, median 0.40 ms | not run                               |
| one CPU hog                   | 20/20 fail, median 9.2 ms | 20/20 fail, median 8.3 ms | not run                               |
| one CPU hog, second set (x15) | 15/15 fail, median 9.4 ms | 14/14 fail, median 8.3 ms | 15/15 fail, median 8.2 ms             |

- Without load, single gaps of 5 ms or more were 14 in 100 at head and 17 in 100 at main.
- Head's gaps were slightly higher in every set: rank-sum z of 1.9, 2.1 and 1.2, none clearly significant. Turning
  the opaque read off brought head back to main's distribution.
- So **main fails this test just the same under one CPU hog**. The CI failures (medians 6.1 and 7.1 ms) match the
  loaded runs. Head is at most marginally worse, which fits the prepare worker's extra read competing for the CPU.

### The opaque read is wasted on the prepare worker

This defect was found while checking the above:

1. `markOpaque` (`packages/renderer/src/effects.ts`) records the picture in a WeakSet on the prepare worker.
2. The bitmap is then transferred to the asset worker in the `prepared` message (`apps/output/src/prepare-away.ts`:
   `{ t: 'prepared'; id; ok: true; bitmap }`).
3. The mark does not travel with it, because the message carries no opaque flag.

So a 3840 picture prepared on that worker never skips its shadow, and it still pays for the read.

## The fix being added in PR 76

The prepare worker is to skip that read. This is being added on branch `d/prepfix`. It may land just before the
merge, so **check whether it is in main** before you start:

```sh
git log --oneline origin/main | grep -i -E 'prepare worker|opaque'
git grep -n 'shadowSkipOn' -- packages/renderer/src/picture.ts apps/output/src
```

That fix only removes the wasted read; it does not make the test robust. Main fails the same way under load, so
expect the test to stay sensitive after it.

## Follow-ups

1. **Carry an opaque flag across workers.** Add `opaque?: boolean` to the `prepared` message, set it from the
   prepare worker's read, and re-mark the bitmap with `markOpaque` on receipt in the asset worker. Then a 3840
   picture prepared away does skip its shadow, as one prepared on the asset thread does. This changes how shadows
   are drawn for those pictures, so check the effect goldens and units, and get the owner's agreement. If
   `d/prepfix` skipped the read on the prepare worker, this follow-up brings it back with a purpose.
2. **Find what blocks the awaiting thread under load.** On 2 CPUs with three busy threads (the prepare worker, the
   side worker, the page) plus a hog, gaps of 8 to 9 ms are the scheduler's, on main too. Two ways forward:
   - **A product change to the awaiting thread.** The real asset worker must stay responsive while a prepare is
     away. Find out what the side worker's heartbeat actually waits on during the run: message handling for the
     `prepared` reply, structured clone or transfer of the 33 MB bitmap on receipt, GC, or simple preemption.
     A Chrome trace (`chrome://tracing` categories `v8`, `devtools.timeline`, `disabled-by-default-devtools.timeline`)
     of a loaded run should show it. If the transfer or receipt costs several ms on the awaiting thread, that is a
     product cost worth removing.
   - **A deeper look at the measurement.** Check whether the longest gap lines up with the `prepared` reply's
     arrival or with the prepare worker's heaviest step: the 3840 draw, the opaque read (if it still runs), or
     `transferToImageBitmap`. A gap that lines up with the prepare worker's work means the two workers share a CPU.
     That is a property of the box, and the right fix may be in how much the prepare worker does in one task (yield
     more often), not in the awaiting thread.
3. A 26 to 29 ms single gap appeared in 2 of the 7 CI runs (`b8c4b7ea`, `702f8ae6`), each time in the run with the
   fewest beats of its CI run: 31311 at `b8c4b7ea` (the others 40662 to 47902) and 14342 at `702f8ae6` (the others
   37080 to 47280). Across all seven CI runs the other runs had 26977 to 54040 beats, so 14342 stands out. That
   run's thread was starved for a long stretch; it is worth one look in a trace.

## Rules (do not loosen)

- The 5 ms bound on the median of five runs stays. So do the run count (5) and the median rule.
- Do not change the test's heartbeat, its beat-count check or its control to make it pass. Any temporary
  warn-and-pass the owner asked for comes off once this is fixed, and the test blocks again.
- A fix is either a product change (on the prepare worker or on the awaiting thread) or a measured explanation the
  owner accepts. Show the before/after under one CPU hog on 2 pinned CPUs, head against main, x20 each, as above.

## Resolution

### What the gaps are

The awaiting thread is taken off its CPU by the kernel. Nothing in the product blocks it.

- **The gaps are scheduler ticks.** Under one CPU hog on 2 pinned CPUs, every gap over 1.5 ms in the five runs was
  logged with its start time. They lasted 4.0, 4.1, 8.0, 8.1 or 12.1 ms and started on one 4 ms grid (the kernel's
  250 Hz tick). A run of 120 to 150 ms had 13 to 17 of them, and at least one of 8 ms. A thread blocked by work
  (a receipt, GC, a lock) would not start and stop on the tick.
- **The thread was waiting for a CPU.** `/proc/<pid>/task/<tid>/schedstat` of the side worker, polled from a third
  CPU, shows 60 to 79 ms of run-queue wait and 60 to 75 ms on the CPU in each run. The wait rises in the same
  4 ms steps as the gaps.
- **The reply is not in it.** The `prepared` message arrived 0.1 to 0.2 ms before the request resolved, in all five
  runs. Receiving the 33 MB bitmap costs the awaiting thread nothing that shows.
- **The same gaps appear with no prepare at all.** The test's heartbeat was run in a page that awaits only a 130 ms
  timer, beside workers that spin (`for(;;){}`), on the same 2 pinned CPUs:

  | Beside the heartbeat          | Median of five longest gaps, three runs |
  | ----------------------------- | --------------------------------------- |
  | one CPU hog                   | 4.6, 4.4, 4.4 ms                        |
  | one CPU hog, one spinning worker | 8.0, 8.1, 8.0 ms                     |
  | two spinning workers, no hog  | 8.2, 8.0 ms                             |

  The loaded prepare-away runs measured 8.0 to 8.2 ms: the same number, with no prepare worker in the page.

The heartbeat spins (about 30,000 beats in 130 ms), so to the kernel it is a CPU-bound thread like the hog. With
more busy threads than CPUs it gets its share in slices and waits one or two ticks between them. One tick is 4 ms,
two are 8 ms, and the 5 ms bound lies between them. A product change cannot move this: the control fails the same
way with no product code running. The real asset worker awaits a message and does not spin, so this is a limit of
the measurement on a loaded box, not a cost to a venue.

On CI the load was the rest of the unit suite: `pnpm test` ran this file beside about 960 others on the runner's
4 CPUs.

### The fix

`vitest.config.ts` now has two projects. `unit` runs every test file but this one, in parallel as before. `alone`
runs the files listed in `ALONE` (this one) after `unit` has finished (`sequence.groupOrder`), one file at a time.
`pnpm test` and the CI step are unchanged, and `npx vitest run apps/output/src/prepare.away.browser.test.ts` still
runs the file.

Measured on a 4-CPU machine with the new config:

- The file alone, 20 runs: 20 of 20 pass. The median of the five longest gaps was 0.1 to 0.3 ms in every run.
- The whole `pnpm test`: 962 files and 10,891 tests pass, the same tests as before the split. This file ran last
  and alone, with gaps of 0.1, 0.1, 6.2, 0.1 and 0.2 ms (median 0.1 ms).
- Not yet run on a GitHub runner: CI runs on pull requests only.

One thing left open: 15 of those 20 runs had a single gap of 6.1 to 9.3 ms, in the last of the five runs 11 times.
It is not a tick multiple and the box was idle, so it is the side worker's own work (a garbage collection is the
likely cause, not confirmed). The median rule absorbs it, as it was written to.

The test's heartbeat, beat-count check, control, run count, median rule and bound are unchanged. Only the wrapper
came off.

The opaque-pixel read on the prepare worker was removed in PR 76 (`picture.ts`, `opaqueScan`). Follow-up 1 (carry
the opaque flag across workers) is still open and is not needed for this test.

### What this does not do

Under a CPU hog on 2 pinned CPUs the test still fails, at head and at main, as the control above does. The "x20
under one hog" comparison this document asked for would show 20 of 20 failing on both sides, before and after. The
owner should accept that explanation or ask for a different measurement (for example a paced heartbeat, which the
rules above forbid changing without their say).

