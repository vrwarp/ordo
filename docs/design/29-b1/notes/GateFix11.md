# GateFix11: gate epoch 11's stop (m18e's arm Q2 baseline past its 240 s timeout under SwiftShader)

Worktree /home/user/wt/GateFix11, branch b1r/GateFix11 from origin/claude/gallant-cray-w126y8 at 844944d. The stop:
epoch 11 (O60) at code key 80a820bfa7735329, tier 2, m18e's clean-tree baseline for its arm Q2 Run line
(CHROMIUM_KEEP_GL_SWITCHES=1, taskset 0,1): every check of the arm passed, then a 1x1 `page.screenshot` took 54 s
(1920 window) and 82.6 s (3840 window) and `ctx2.close` was still pending at the timeout (docs/design/29-b1/notes/gate.md,
epoch 11). Part of the cost was ours and is fixed here, failing-first. The rest is SwiftShader running the O54 floor at
3840, and how the gate runs that is still the owner's question (ask 1 below). APP_VERSION unchanged (0.12.5). No test,
bound, timeout or tolerance was loosened, skipped or voided. Raw logs: scratchpad gf11/ (`<run>.log`, `<run>.gpu` = the
run's GPU process CPU ticks and RSS every 5 s, `mut-<id>.log`, the experiment patches expE1.patch, expE2.patch and the
probe probe.patch; none of them committed).

## Diagnosis

Each probe run is arm Q2 alone at head with a local, uncommitted probe (probe.patch). The probe printed the time of each
screenshot and close and each window's telemetry. The runs used the gate's conditions: the switch on, `taskset -c 0,1`,
the heavy lock, one run at a time. The GPU process of the run was sampled from /proc.

| run (UTC start)            | code                                 | result      | 1920 shot | 3840 shot | ctx2.close | GPU process                             |
| -------------------------- | ------------------------------------ | ----------- | --------- | --------- | ---------- | --------------------------------------- |
| base1 (06:45:20)           | 844944d                              | timed out   | 54.1 s    | 81.8 s    | 108.6 s    | 185-195 %, RSS 0.5 GB rising to 1.96 GB |
| E1 (06:50:32), expE1.patch | no idle floor (IDLE_REDRAW_MS 250 s) | passed 1.1m | 42.0 s    | 0.05 s    | 1.5 s      | 180-187 % until the backlog drained     |
| E2 (06:52:18), expE2.patch | no idle copies (SNAP_IDLE_MS 500 s)  | passed 2.6m | 51.8 s    | 46.3 s    | 36.9 s     | 181-196 %, RSS flat about 455 MB        |

What we learned:

- The probe's telemetry shows both windows at 60 fps presented, with frames drawn only on a change or on the O54 floor
  (GateFix9). An unchanged window still costs two things every period. The floor draws the whole frame again every
  250 ms. On top of that, the engine copied that unchanged frame for the hold every 500 ms. A copy is a
  `createImageBitmap` of the whole canvas, which at 3840 is a GPU readback scaled to 1920x1080 on SwiftShader. The main
  thread then paints the copy onto the hold canvas (host.ts `paintHold`).
- The copies are the part that grows. Base1's GPU process RSS climbed by about 14 MB/s once the arm was idle (0.5 to
  1.96 GB), and the screenshots and close waited behind that queue. Without the idle copies (E2), RSS stayed flat and the
  arm ended in 2.6 min.
- The floor is the part that stays. Without it (E1) the 3840 screenshot took 0.05 s and the close 1.5 s. But O54 (the
  owner's 250 ms floor) is a decision, so it is not touched here.
- The 1920 screenshot's 42-54 s in every run is the backlog of the arm's own active phase: crossfades at 60 fps in both
  windows, one of them 3840. That is the base path's fade, the same as main's.

Copying a frame the hold already holds is waste. It is ours, and it costs real GPUs and power too. The fix is below. The
O54 floor at 3840 under SwiftShader on two CPUs still holds the GPU process near 190 %, so the queue no longer grows
but does not drain while the 3840 window is open.

## Fix (failing-first)

- packages/renderer/src/engine.ts: `setSnapshot(everyMs, width, height, changedOnly = false)`. With `changedOnly`, a
  drawn frame is copied only when it shows something the last copy does not:
  - The skip test is split. `showsDrawn()` is GateFix9's comparison without the time. `onFrame` skips a frame when it is
    the same and younger than IDLE_REDRAW_MS. Every other drawn frame that is not `same` advances `shownSeq`.
  - A copy records `snapSeq = shownSeq`. A copy that is dropped (taken around a device loss) resets `snapSeq`. Every
    `setSnapshot` takes one fresh copy.
  - The floor redraw is unchanged (O54). Fades, a new compositor and a restored 2D context all count as new.
  - Without `changedOnly` the behaviour is exactly as before.
- apps/output/src/snapshot-rate.ts (new; SNAP_IDLE_MS and SNAP_PROGRAM_MS moved from host.ts): `snapshotRequest` asks
  for changed-only copies while no program view is watched. The program view's 10 fps `captureStream` track
  (program.ts) gets a copy on every period as before, because a canvas that is not painted sends no frames.
  - host.ts sends the request.
  - packages/renderer/src/messages.ts gains `changedOnly?` on the `snapshot` message.
  - render.worker.ts passes it on.
- Red first, before the product change:
  - engine.idle.test.ts "takes no new copy of an idle floor redraw when the copies are for the hold only": `copies of the
    unchanged frame: expected 14 to be 2`.
  - "copies the unchanged frame again after the copies switch from the program view back to the hold":
    `expected 6 to be 2`.
  - The program-view case ("keeps copying on every period ...") was green before and after: it guards against
    over-reach.
  - snapshot-rate.test.ts: both cases red (`- "changedOnly": true`, `- "changedOnly": false`) against the moved helper
    before it set the flag.
- e2e, arm Q2 (prerender-arms.ts): after the new picture is on both windows and 1 s has passed, each window's render
  worker hands the main thread no new frame copy over 2 s (`render.transferred` from the test-mode `bitmapCounts`). It
  must also have copied at least one frame since the edit (see lens 4 below). Shown red with committed mutations, so
  there is no red commit (gf11c, gf11f below).

The gf9a-gf9k mutations named the old `unchanged` method. They are rebased onto the split, with the same breakage. Each
is still red with every Expect matched (gf9a 9/14, gf9b 1/14, gf9c 1/14, gf9d 3/14, gf9e 1/14, gf9f 1/14, gf9g 1/14,
gf9h 1/14, gf9i 5/14, gf9j 2/14, gf9k 1/14). tools/ is 48 files and 739 tests, all passing.

## Mutations (plan section 6 rows gf11a-gf11f)

| id    | breaks                                             | result                                                                                                                                                                                           |
| ----- | -------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| gf11a | `changedOnly` ignored (the old behaviour)          | `run 1  2/14  red, every Expect matched`                                                                                                                                                         |
| gf11b | the main thread never asks for changed-only copies | `run 1  1/2  red, every Expect matched`                                                                                                                                                          |
| gf11c | the render worker drops `changedOnly`              | 07:20:42-07:25:57Z, switch on, heavy lock: baseline passed (2.5m, copies 0 and 0); mutant `1920: copies of an unchanged frame over 2 s ... Received: 4`, `run 1  1/1  red, every Expect matched` |
| gf11d | a new period takes no fresh copy                   | `run 1  1/14  red, every Expect matched`                                                                                                                                                         |
| gf11e | the frame that ends a fade does not count as new   | `the last copy is of the frame that ends the fade or later: expected 1824 to be greater than or equal to 1840`, `run 1  1/15  red, every Expect matched`                                         |
| gf11f | changed-only copies are never taken                | `pnpm mutate gf11f --run`, 07:43:14-07:48:31Z: `run 1  3/15  red`, `run 2  1/1  red` (`1920: frame copies since the edit ... Received: 0`), every Expect matched                                 |

m18e itself, with the switch (`pnpm mutate m18e --run`, heavy lock, 07:48:40-07:54:11Z): clean-tree baselines S7c
passed (18.8 s) and arm Q2 passed (2.6 min, copies 0 and 0). The mutant gave `run 1  1/1  red` and `run 2  1/1  red`,
every Expect matched.

## Arm Q2 after the fix (the same conditions as base1)

| run (UTC start) | result      | 1920 shot | 3840 shot | ctx2.close |
| --------------- | ----------- | --------- | --------- | ---------- |
| F1 (06:59:03)   | passed 2.5m | 47.9 s    | 43.1 s    | 31.3 s     |
| F2 (07:01:48)   | passed 2.4m | 48.1 s    | 41.1 s    | 31.5 s     |
| F3 (07:04:15)   | passed 2.4m | 46.1 s    | 41.6 s    | 31.8 s     |
| F4 (07:06:43)   | passed 2.5m | 51.3 s    | 43.3 s    | 30.5 s     |
| F5 (07:09:16)   | passed 2.6m | 50.3 s    | 46.1 s    | 34.5 s     |

- After the copies check was added: G1 passed in 2.1 min, H1 in 2.4 min, and m18e's baselines in 2.5 and 2.6 min.
- So 9 of 9 runs passed at 2.1-2.6 min. Before the fix, 2 of 9 at this code timed out at 240 s: base1 here and 2 of the
  gate's 8. The passing runs before took 2.8-4.0 min.
- The GPU process's RSS is now flat (about 490 MB) instead of growing to 1.8-2 GB, and its CPU still sits at 185-197 %.
- 5 runs are not a rate. The margin left to the 240 s timeout is about 90 s, and that margin is SwiftShader working off
  the active phase's backlog plus the O54 floor at 3840. Nothing here makes it robust by loosening.

## Test-honesty review of the fix (guidance 26, lens 4)

1. Rows and patches. gf11a-gf11f have plan section 6 rows, each patch applies at head, and each went red for its stated
   reason with every Expect matched (above). No red came from a timeout or a compile error: gf11c's mutant failed at
   the copies assertion in 1.2 min, and gf11f's at "copies since the edit" in 59 s.
2. Claim against the weakest passing program.
   - Claim of the first version: "an unchanged frame is copied once". The weakest program that passed it was one that
     never copies, or one that stops copying before a fade has settled. Either leaves the hold showing an old or
     half-faded frame.
   - Found in this review and closed with two tests, both shown red by a mutation:
     - "copies the frame that ends a crossfade, not only frames within it" (unit, red under gf11e).
     - Arm Q2 now also requires at least one copy per window since the edit (e2e, red under gf11f).
   - Claim of the program-view case: "copies continue on every period while the program view is watched". It holds
     against the weakest program, because the case asserts one copy per drawn frame over 3 s (at least 10).
3. Stand-in, Q115.a, Q117: not touched by this fix.
4. Report-only, skips, retries:
   - No `.skip`, `.fixme`, retry or report-only change.
   - The arm's 240 s timeout and every bound are unchanged.
   - Two assertions were added to arm Q2 and none removed.
5. Fakes.
   - The engine cases use a counting compositor and a stubbed `createImageBitmap`. What they pin is the engine's
     decision only.
   - The whole chain (host request, worker message, real engine, real copies) is pinned by arm Q2 on real Chromium
     (gf11c, gf11f).
   - Not pinned by any test: the program-view branch end to end. No e2e watches a program view with an unchanged screen.
     That branch is the old behaviour, unit-pinned by snapshotRequest and the engine's program-view case.
   - Not pinned: the drop-reset on a copy taken around a device loss. It is a defensive path with no fake for a loss
     during an in-flight copy. It is listed here as unit-unpinned.

## Checks

| what                           | when (UTC)                     | where                         | result                                    |
| ------------------------------ | ------------------------------ | ----------------------------- | ----------------------------------------- |
| `pnpm typecheck`               | before push                    | CPUs 2,3, nice 19             | exit 0                                    |
| `pnpm lint`                    | before push                    | CPUs 2,3, nice 19             | exit 0 (31 warnings, as before)           |
| tools/ (`vitest run tools/`)   | 07:31Z                         | CPUs 2,3, nice 19             | 48 files, 739 passed                      |
| whole unit suite (`pnpm test`) | 07:58:15Z to 08:19Z at 19182c9 | heavy lock, CPUs 2,3, nice 19 | exit 0; 634 files, 8085 passed, 1 skipped |

## Open items

None of this step's. The owner's ask 1 stays open (below).

## Asks

1. (blocking for another epoch, still open) The fix removes the growing part of arm Q2's cost: 9 of 9 runs passed at
   2.1-2.6 min, against 2 of 9 timed out before. The remaining cost is SwiftShader drawing the O54 floor at 3840 and
   the active phase's crossfades on two pinned CPUs. With it, the GPU process sits at about 190 % for the whole arm,
   and the screenshots and the 3840 context's close still take 30-50 s each. That leaves about 90 s of margin to the
   240 s timeout, measured over 9 runs. Whether the gate runs m18e's arm Q2 line (and the other 3840-window arms in
   tiers 1-3) with the switch as it is now, or without the switch as O41 does for the timing tiers, is the owner's
   decision. This step did not change the gate.
2. (not blocking) Unchanged: m18f, m19, m20, m23-m26, o33 and tier 3 have not yet run in any epoch with the switch.
