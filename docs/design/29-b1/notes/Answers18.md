# Answers18: O54 (250 ms idle floor) and O55 (flip-ring glue test, L2 conformance diagnosis)

Worktree /home/user/wt/Answers18, branch b1r/Answers18 from origin/claude/gallant-cray-w126y8 at 5ed8f47. Read first:
docs/design/29-b1/notes/GateFix9.md. All times UTC, 2026-12-09.

## O54: IDLE_REDRAW_MS is 250 ms (cae715f, 4796949)

- packages/renderer/src/engine.ts: `IDLE_REDRAW_MS = 250` (was 500); its comment names O54.
- packages/renderer/src/engine.idle.test.ts: new case "draws an unchanged frame again once 250 ms of the frame clock
  passed, not before (O54)". It pins the constant (`expect(IDLE_REDRAW_MS).toBe(250)`) and the behaviour with literal
  numbers, not the constant: after a drawn frame, 15 frames (240 ms) draw nothing, the 16th (256 ms) draws, 63 more
  frames (1008 ms) draw three more.
- Red first against 500 (15:38Z): `expected 500 to be 250`; with the constant pin commented out, the behaviour alone:
  `AssertionError: expected +0 to be 1` at engine.idle.test.ts:138 (the 16th frame).
- gf9a-gf9k at the new head, `pnpm mutate gf9<x> --run` each (15:38:40-15:39:39Z): all eleven exit 0, every Expect
  matched, baseline green. Red counts out of 11: gf9a 8, gf9b 1, gf9c 1, gf9d 2, gf9e 1, gf9f 1, gf9g 1, gf9h 1,
  gf9i 2 (the floor case and the new O54 case, "also red"), gf9j 2, gf9k 1. No Expect text carried the number, so no
  patch changed (the hunks sit below line 95, whose line count did not change).
- PR draft (docs/design/29-b1/release-notes-draft.md), new section "An idle output draws at least every 250 ms, not 60
  times a second": says it changes main's behaviour too, what still draws, why, and what the floor bounds.

## O55 (a): the render worker's flip-ring glue under a unit test (422f8d4, 79d9e83, bd5a8ec)

- The glue (a frame the engine skipped because the canvas already shows it counts as drawn for the B1 flip ring)
  moved from apps/output/src/render.worker.ts, which no unit test loads, into apps/output/src/render-frame.ts
  (`shownFrames`, `frameLoop`); the worker wires it the same way (`frameLoop(() => engine, () => cueFlips, rafNative,
  performance.timeOrigin, monoNow)`). packages/renderer/src/hot-lint.test.ts reads `afterEngineFrame`'s hot mark from
  the new file and lints both files for allocations.
- apps/output/src/render-frame.test.ts drives `frameLoop` with the real RenderEngine (no-op compositor), the real
  CueFlips and FlipRing: cue 1 flips to A (drawn), then cue 2 re-sends A; the engine skips that frame
  (`framesSkipped` +1, `framesDrawn` unchanged) and the ring's flip of cue 2 must be `drawn: true`.
- Red first, glue removed (`shownFrames` counting `framesDrawn` only), 15:43:44Z:
  `AssertionError: expected false to be true` at render-frame.test.ts:102 (cue 2's `drawn`).
- Committed mutation tools/mutations/a18a.patch (the same removal): `pnpm mutate a18a --run` 15:48Z:
  `a18a run 1 1/1 red, 1/1 failed, every Expect matched`, exit 0 (baseline green). Plan section 6 row a18a.
- Lens 4, the weakest pass: the worker could stop calling `frameLoop` and inline other glue; render.worker.ts is
  still not unit-loaded. The import and the one call are all that is left there.

## O55 (b): the L2 conformance case, diagnosed: two races in the test, both fixed (d31082f, 2a54bb8)

Reproduced alone under the heavy lock (`flock /dev/shm/b1/heavy.lock taskset -c 0,1 npx vitest run
apps/output/src/picture.workers.browser.test.ts -t "conformance subset"`), first with an uncommitted probe that
returned the receipt time of the report, the span end and the bitmap and when the wait resolved (40 runs,
15:56:20-16:02:05Z). Logs: scratchpad o55/ (`dbg-<n>.log`, `pre-<n>.log`, `after-<n>.log`, `*.idx`).

1. **'the picture was delivered to the render port: expected null not to be null'** (runs 15 and 35). The asset
   worker posts the bitmap to the render port, then the report, then the span end on the link port, in one turn
   (picture-decode.ts `end`: `settlePicture` reports, the `finally` ends the span). The case waited for the report and
   the bitmap only, then read the span end, and `delivered` is null when any of the three is missing. Run 15: wait
   resolved at ...905118.80, report received ...118.60, span end received ...119.00 (0.2 ms after the poll); run 35:
   resolved ...415.70, span end ...415.90. Every passing run had the span end 0.1-0.4 ms after the report: the 10 ms
   poll fell into that gap. A test race, not the product (the order is the worker's and is unchanged), and not the
   machine. Fix: the wait also waits for the span end.
   Deterministic repro (uncommitted: the rig handles every span end 50 ms after receipt): before the fix red 3 of 3
   (16:03:32Z, `expected null not to be null`), after it green 3 of 3 (16:03:57Z).
2. **'a job cancelled mid-decode never reports: expected 1 to be +0'** (run 4, same case, a second race). The case
   cancelled job 2 when its span start arrived; a small decode can end before the cancel reaches the worker, and then
   the product rightly delivers and reports it. The precondition "mid-decode" was never established. Fix: the job is
   held 1500 ms after its start by the test-mode chaos hook (`pictureDelay`, stage 'run'), set behind a same-port
   barrier (`Rig.chaos`: a `bitmapCounts` answered after the `chaos` on the worker's port), then decodes for real
   and is dropped as cancelled. The cancel's send time after the span start is returned and asserted under the hold
   (`the cancel was sent mid-job`), so a machine too slow for the hold fails loudly instead of testing something
   else. Observed 9.8-10.6 ms in the 60 runs after.
   Deterministic repro (uncommitted: the rig's cancel reaches the worker 300 ms after it is sent): before the fix red
   3 of 3 (16:05:15Z, `expected 1 to be +0`), after it green 3 of 3 (16:05:40Z).

Nothing loosened: every assertion of the case stays, one precondition was added, no bound moved, no retry.

Rates, the case alone under the heavy lock, CPUs 0,1:

| tree                                 | runs | failed | which                                   |
| ------------------------------------ | ---- | ------ | --------------------------------------- |
| 3fcce09 + probe (15:56-16:02Z)       | 40   | 3      | 2 delivered null (15, 35), 1 cancel (4) |
| 3fcce09, own worktree (16:07-16:16Z) | 30   | 0      |                                         |
| before, total                        | 70   | 3      | 4.3 %                                   |
| 2a54bb8 (16:06:47-16:21:24Z)         | 60   | 0      |                                         |

The before and after loops ran interleaved (each run takes the lock for itself), so both saw the same machine.
GateFix9 saw the first failure about 1 in 10, mostly in loaded whole-suite runs; the cause does not depend on load,
only the gap's odds do.

## Checks

- Unit: packages/renderer + apps/output under the heavy lock (15:50:15-15:55:26Z) at bd5a8ec: 174 files, 2291 tests
  passed. tools/mutate.test.ts 375 passed.
- Typecheck (whole repo) 0 at 2a54bb8. Biome `check .` errors 0 (31 warnings, none in files changed here).
- Biome was red at a896899 (GateFix9.md's table, formatting only): formatted in 3fcce09. My first push (4796949) went
  out with that pre-existing error; the docs lint was clean after 3fcce09.
- Whole unit suite under the heavy lock: see the last section.

## Open items

None of this step.

## Whole unit suite

At 2a54bb8 (this step's code; after it only comments in the L2 page util, 32cb279, and these notes), alone under the heavy lock, CPUs
0,1 (16:21:46-16:48:55Z): `Test Files 2 failed | 631 passed (633)`, `Tests 2 failed | 8056 passed | 1 skipped`.
Neither file is one this step touched, and neither is in a package it touched:

- packages/pptx-scene/src/smartart.test.ts, "leaves SmartArt to LibreOffice past the drawings a deck may read (one
  drawing named from 40 slides)": 5152 ms against its 5 s bound. GateFix9's ask 2 (gate epoch 9), not touched here.
- apps/hub/test/pptx-rasters-import.test.ts, "H6: one picture is stored, the slide is complete at version 1, and
  nothing is left running": `expected { candidates: 2, shapes: +0, ... } to match object { pictures: 1, stored: 1,
  ... }` (1833 ms). Not seen in GateFix9's two whole-suite runs.

Both files alone right after, under the lock, three times (16:49:01-16:50:01Z): 28 of 28 passed each time. Nothing
re-run to green: headGreen is false at the head returned, by the definition. Both are listed as asks.
