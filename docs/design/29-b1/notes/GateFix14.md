# GateFix14: gate epoch 14's stop (sw2-seams A: one late flip after the hub restart)

Worktree /home/user/wt/GateFix14, branch b1r/GateFix14 from origin/claude/gallant-cray-w126y8 at 42b066d. The stop:
epoch 14 (O67) at code key 302f0d85c32ebf6d, tier 3, e2e-chromium, three failures (docs/design/29-b1/notes/gate.md,
epoch 14). This step finds and fixes failure 1 (e2e/sw2-seams.spec.ts:194, "(A)": one late flip between the hub restart
and the GO back; 0 of 10 on main), a B1 regression in the render engine. Failures 2 and 3 are owner rulings (asks
below); nothing here changes them. APP_VERSION unchanged (0.12.5). No test, bound or spec was changed, skipped or
loosened. Raw logs: scratchpad b1r/gf14/ (`b1-gf14-d1..d6.log`, `-v0-gf14a.log`, `-v1.log`, the analysis scripts
`b1-gf14-an.py`, `b1-gf14-an2.py`). Runs below are alone, with the gate's flags (`CHROMIUM_KEEP_GL_SWITCHES=1
ORDO_E2E_NO_PICTURE_ARMS=1`, `--project=chromium --retries=0 --workers=1 --repeat-each=N`), 4 CPUs not pinned, under
the heavy lock, unless said otherwise.

## Diagnosis

1. The window is not in test mode, so it has no ring. With `test=1` added (d1, 22:05Z) the test passed 8 of 8: test
   mode hides it. A diagnosis build instead exposed the render ring and the link trace outside test mode (committed as
   GateFix14-diag.patch.txt, never in a gate build; it also prints the late-flip count after each GO). That build still
   failed (d3: 3 of 10, d5: 2 of 10; the spec-only logging build d2: 2 of 8). The late flip is on the GO to cue 1 (the
   flat slide) in some runs and on the GO back to cue 0 in others; some runs also had one on the first GO, before the
   restart, which the test does not count.
2. The flip ring (d3) put the late flips on frames of two vsyncs (33.3 ms) around the GO's time; a further diagnosis
   record per frame (d5: the rAF time, the callback's start, drawn or skipped, a slide flip pending, ms until it is due)
   showed the cause. One failing GO (d5 run 1, GO 2, times relative to the GO's `at`, the link's receipt at -23.5):

   ```
   frame ts  -44.7 lag   0.5  skipped                      (idle: the frame shows what the canvas shows)
   frame ts  -28.0 lag   0.3  skipped
   seen      -23.3            (the GO reached the render worker)
   frame ts  -11.3 lag   0.5  DRAWN, flip pending, due in +11.6 ms   (not due: shows what the canvas shows)
   frame ts   +5.3 lag  13.4  DRAWN, flip pending, due -18.0 -> flips, LATE (now - at > one frame)
   ```

   `lag` is how long after its rAF time the callback started. Skipped frames start within 0.5 ms; a frame after a drawn
   1920x1080 Canvas 2D frame starts 7-15 ms late (the draw's commit). The flip decision uses the hub time at the
   callback (`hubNow()`), so the frame that was due at +5.3 ran at +18.7 and its flip counted as late.
3. Why the frame at -11.3 was drawn: engine.ts `onFrame` computed `same = !cp && c === this.drawnBy &&
   this.showsDrawn()`. With the GO counter's guard (O46, every output window with shared memory) any frame with a flip
   pending takes a checkpoint (`cp`), and `!cp` made it draw, though the flip was not due and nothing on the canvas
   changed (GateFix9's notes: "a flip is pending with the GO counter's guard (O46's checkpoint frame), as before"). So
   each GO made an idle window draw an unchanged frame one frame before its flip, and the flip frame's callback ran a
   draw late. On main every frame is drawn, so the lag is the same on every frame and the flip lands within half a
   frame of its time (main 0 of 10); before GateFix9 the head drew every frame too. That is why neither GateFix13 nor
   the picture path was the cause (gate.md: 13ec6ed 5/10, pictures off 3/10).
4. Confirming runs: every frame drawn again (IDLE_REDRAW_MS 0, a temporary edit; d4) gave flips -8.5 to +30.6 ms from
   their time and 1 of 10 failed (on a 33 ms frame before the GO, as main can); the fix below (d6, still with the
   diagnosis build, and a first variant that also read the GO counter on a skipped frame, dropped before commit as
   untested and not needed: the counter is applied at every frame's start) gave 12 of 12 and no late flip in 36 GOs,
   flips -7.2 to +14.1 ms from their time (before: up to +49.3).

## Fix (39b3810)

packages/renderer/src/engine.ts `onFrame`: `same = c === this.drawnBy && this.showsDrawn()`. A frame with a flip pending
that does not flip shows what the canvas shows and is skipped like any unchanged frame; its checkpoint is committed (so
the bitmaps a layer lets go meanwhile are released, not kept for a checkpoint the next frame would forget). A frame that
flips changes a live index or version, so `showsDrawn` is false and it is drawn under the guard exactly as before
(`guardFrame`, the in-frame take-back). The GO counter is still applied at every frame's start. The idle floor
(IDLE_REDRAW_MS, 250 ms, O54) is unchanged.

## Tests (packages/renderer/src/engine.idle.test.ts), red first

- "does not draw the frames before a pending flip is due, with the GO guard; the frame due flips and draws (GateFix14)":
  a guard engine, A live, B armed, a flip to B four frames ahead; the three frames before it draw nothing, the fourth
  flips to B and draws once, no late flip. Red at 42b066d's engine.ts (22:21Z):

  ```
  FAIL  packages/renderer/src/engine.idle.test.ts > RenderEngine: an unchanged frame is not drawn again (GateFix9) > does not draw the frames before a pending flip is due, with the GO guard; the frame due flips and draws (GateFix14)
  AssertionError: no draw while the flip waits for its time: expected 5 to be 2 // Object.is equality
        Tests  1 failed | 16 passed (17)
  ```

- "lets a bitmap go at once between frames that wait for a flip with the GO guard (their checkpoint is committed)
  (GateFix14)": a duplicate arm of the live key between two skipped waiting frames closes its bitmap at once and only
  once. It passes on the old engine (that frame was drawn and committed), so its red is mutation gf14b.

Mutations (tools/mutations/, plan section 6 rows added), each `pnpm mutate <id> --run` at c9c2c51 (22:22Z), exit 0:

| id    | breaks                                                   | result                                                    |
| ----- | -------------------------------------------------------- | --------------------------------------------------------- |
| gf14a | `!cp &&` back: the not-due flip frame is drawn           | red, 1/17 failed, every Expect matched (the not-due case) |
| gf14b | the skipped frame's checkpoint not committed             | red, 1/17 failed, every Expect matched (the commit case)  |
| gf9a  | rebased (context of the changed line): every frame drawn | red as expected (also red: the GateFix11 period case)     |
| gf9h  | rebased: the last drawn compositor not compared          | red, 1/17 failed, every Expect matched                    |
| gf9i  | rebased: no floor                                        | red as expected (also red: a GateFix11 case)              |
| gf9j  | rebased: a skipped frame uploads no armed content        | red as expected (also red: the GateFix14 commit case)     |

Every other unit mutation whose Run line runs a packages/renderer test (54 ids, among them gc1/gc3, O46's in-frame and
between-frames guard cases), `pnpm mutate --all --unit --grep` at c9c2c51 (22:22-22:26Z): all red, every Expect matched.

## Runs after the fix

- sw2-seams A, clean build at c9c2c51, x20 (22:26:49-22:30:21Z): 20 passed (b1-gf14-v1.log).
- The same with gf14a applied and built (the old behaviour, otherwise the same tree), x20 (22:31-22:35Z): 3 failed,
  17 passed, each `Error: no late flip from the restart to the GO back` (b1-gf14-v0-gf14a.log). Over all builds with
  the old frame skip: 12 failed of 54 (gate diag 2/6, d2 2/8, d3 3/10, d5 2/10, gf14a 3/20); with the fix 0 of 32.
- units-live.spec.ts:192 (O64's test), x10 then x20 (22:35-22:40Z): 1 of 30 failed, on its jump step (`flip 21.5 ms
  after its GO time, late flips 0`: content that arrived after its time, the GO-hurried race O64 lists as main's).
  The fix does not change that race; ask (c) below stands.
- Arm M (as ef16's baseline runs it: switch on, `taskset -c 0,1`, `-g "arm M:"`), x5 (22:40-22:42Z): 5 passed.
- Arms J, K, L (as fx3's baseline runs them: switch on, `taskset -c 0,1`, `-g "arm [JKL]: "`), x3
  (22:42:45-23:07:35Z): 9 passed; every J and K window 30/30 and 25/25 ok, 0 lost, 0 late; arm L's hooked windows
  0 lost.
- typecheck 0 and lint 0 (31 warnings, none in the changed files) at c9c2c51 (22:52-22:55Z); packages/renderer unit
  tests 135 files, 1585 passed; whole unit suite at c9c2c51 (23:07-23:27Z, `taskset -c 2,3 nice -n 19`): 636 files,
  8111 passed, 1 skipped (the suite's own skip, not this step's).

## Lens 4 review of the fix's tests (guidance 26, test honesty)

1. Rows and patches: gf14a and gf14b have plan section 6 rows and committed patches; both apply at c9c2c51 and went
   red for the stated reason (exactly the named test failed, the assertion text above; no compile error or timeout).
   The four rebased gf9 patches still apply and are red as before.
2. Claim vs assertion. Claim: with the GO guard, frames before a flip's time are not drawn and the flip happens and
   is drawn on its frame. The weakest program that passes: one that skips those frames, flips on the due frame and
   draws it. A program that flips a frame late fails (`liveStack.key` B after exactly the fourth frame, `lateFlips` 0);
   one that never draws the flip fails (`draws` +1). The test cannot see the real defect, the callback lag after a
   draw: no fake has it. That part is e2e only and statistical (sw2-seams A, 3/20 red with gf14a, 0/20 green with the
   fix), so no e2e Run line was added to gf14a: a Run line red about one time in seven is not an honest mutation.
   Labelled here as "unit only" for the mechanism, e2e evidence quoted.
3. The commit case asserts the bitmap closed at once and still closed once three frames later, so a program that
   leaks it (the gf14b mutant: kept, then forgotten) or closes it twice fails.
4. The guard stub in the new tests never reports a GO during a frame; the in-frame and between-frames guard cases stay
   in go-guard.test.ts on the real cue flip, and their mutations (gc1, gc3) are still red at the fix.
5. No `.skip`, `.fixme`, retries, loosened bound or widened tolerance: e2e/ and every bound unchanged
   (`git diff 42b066d -- e2e playwright.config.ts` empty).
6. Fakes: the counting compositor makes armed content ready at once; the real Canvas 2D path was exercised by the e2e
   runs above.

No finding against the fix's tests.

## Open

- (none for sw2-seams A)

## Asks (owner; carried from gate.md epoch 14, not decided here)

- chaos-operator.spec.ts:674 (gate ask 2): unchanged from main, misses its hand-back probe about 1 in 6 on head and
  main alike. Not touched by this step.
- units-live.spec.ts:192 (gate ask 3): after the fix 1 of 30 alone (the jump step, late flips 0, O64's race). Whether
  O64's re-run-once applies when it fails beside other tests is the owner's.
