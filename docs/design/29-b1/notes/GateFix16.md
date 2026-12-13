# GateFix16: gate epoch 16 tier 5 stop (arm L hooked window on the LibreOffice hub, one GO unseen)

Worktree /home/user/wt/GateFix16, branch b1r/GateFix16 from origin/claude/gallant-cray-w126y8 at 0956344. The stop:
epoch 16, group 5, tier 5, L-lo run 0 at code key f1413a641f3edc21. In arm L's hooked window, GO 0 (cue 2) was never
drawn before the next GO at +177.7 ms. Nothing in this step loosens a test or a bound, extends O37, or re-runs the gate.
APP_VERSION is unchanged (0.12.5). The diagnosis build is committed as GateFix16-diag.patch.txt and is never in a gate
build. Raw data is in scratchpad gf16/: d1-d4 window dumps, the Chrome trace in d2, the e2e/ logs and the tools/*.py
analysis scripts.

## Diagnosis

1. The gate's ring (gate.md, epoch 16 group 5) has two `go` records for cue 2: the stand-in at +153.1 and the picture at
   +165.5. It has no `flip` and no stall record. Its next record is the next GO's `seen`, at +180.1, with `frames` 1,
   which means the GO counter was read at a frame (byCounter).
   - A frame that started between the two commits would have shown the stand-in and recorded it.
   - So the first frame after +153.1 started after +165.5, with both flips pending. That frame was still drawing when
     GO 3 arrived (+177.7). The O46 guard took the frame back, and the GO was lost.
   - The question is why that frame took more than 12 ms.
2. The diagnosis build adds per-frame ring records to the render worker: rAF time, callback lag, callback duration, and
   flags for drawn/skipped, flip and stand-in pending, guard redraw, snapshot and fades. It also adds per-message timing
   (render.worker.ts and render-frame.ts). It ran only arm L's hooked window, looped (`DIAG_HOOK_ONLY`). The command
   matched the gate's: `taskset -c 0,1`, nice 0, heavy lock, no GL switch, `e2e/prerender-lo.spec.ts -g 'arm L: rapid'`.
   - d1: 20 hooked windows before the fix (00:11Z). 0 GOs were lost in 240 judged GOs, the closest margin being 5.9 ms.
     The time from a GO's first commit to its flip was p50 5.9 ms, p99 19.6 ms, max 22.1 ms.
   - Drawn frames in the pictures window take about 5 ms (p50 5.9 ms). In the `?picture=off` window they take 0.7 ms.
3. The Chrome trace (d2, `ARMS_CHROME_TRACE`, one hooked window) shows where the 5 ms goes. On the render worker thread,
   `OffscreenCanvasRenderingContext2D::FinalizeFrame` ran inside the rAF callback 143 times: p50 4.61 ms, max 7.93 ms,
   543 ms in total. A micro-benchmark in the same Chromium shows that `drawImage` of any ImageBitmap source is deferred
   (0.0-0.1 ms). So the synchronous cost is the Canvas 2D crossfade: it mixes into the scratch canvas, and
   `drawImage(scratch)` forces that canvas's raster. Flags from d3:
   - slideFade frames: p50 5.2 ms, n=597;
   - frames with a settled-flip snapshot: about 4.7 ms. This cost comes after the flip stamp.
4. Why it fades: the picture replaces a stand-in with REFRESH_FADE_MS (300 ms; guidance 40 item 2). On the failing frame
   the stand-in had never been on the screen. LayerStack.tick showed the stand-in, which is a cut (D3), and then flipped
   the picture on the same frame with a 300 ms fade from it. That made a full-frame mix inside the frame for a stand-in
   nobody saw.
   - In d1, 19 GOs had both flips pending on their first frame. Frame start to flip stamp: p50 2.56 ms, p90 6.51 ms, max
     7.07 ms. GOs with the stand-in alone took 0.12 / 0.22 / 0.42 ms.
   - In the gate run (CPU busy with the decode and the next stand-in job) it took at least 12 ms.

Cause: on a 2-CPU machine, the frame that first shows a hooked GO, when its picture arrives before that frame, ran a
synchronous Canvas 2D crossfade from a stand-in that was never on the screen. That pushed the frame past the next GO.

## Fix (7fac53d)

packages/renderer/src/stacks.ts `tick`/`tickFlip`: a real flip on the same frame as the stand-in's flip is a cut. The
stand-in's own flip is a cut (D3), and design/29 fades only over what the screen shows: "a ~0.3 s fade if the slide is on
screen, a silent swap if it is only armed". A stand-in that was on screen (an earlier frame) still fades to its picture,
as guidance 40 asks. Nothing else changed: no flip is delayed, no bound or arm is touched, both compositors.

## Tests, red first

- New case in packages/renderer/src/stacks.test.ts: "a real flip on the frame its stand-in flips is a cut: no fade from
  a stand-in never on screen (GateFix16)". The second half of the case checks that the fade over a stand-in shown earlier
  is kept.
- Red at 0956344 before the fix (00:30:57Z):
  `AssertionError: expected true to be false ... ❯ packages/renderer/src/stacks.test.ts:673:23 expect(ls.fading).toBe(false)`
  (Tests 1 failed | 41 passed).
- Committed mutations (6d9cfc9), plan section 6 rows (c581c9e):
  - `pnpm mutate gf16a --run`: the fix reverted. Result: `red, 1/42 failed, every Expect matched`, assertion
    `expected true to be false` at :673.
  - `pnpm mutate gf16b --run`: every flip from a stand-in cut. Result: `red, 1/42 failed, every Expect matched`,
    assertion `expected false to be true` at :688, the second half.
- Green:
  - renderer + output unit suites: 175 files, 2311 tests.
  - renderer again after push prep: 1586 tests.
  - `pnpm typecheck` exit 0; `pnpm lint` exit 0 (31 warnings, as before).

## Runs after the fix (taskset -c 0,1, nice 0, heavy lock, no GL switch, retries 0)

- Diagnosis build with the fix (d4, 00:25Z), 20 hooked windows:
  - 0 lost of 240 judged GOs; 53 GOs had both flips pending.
  - Frame start to flip stamp for those: p50 0.10 ms, p90 0.15 ms, max 0.57 ms (before: 2.56 / 6.51 / 7.07).
  - First commit to flip: max 17.6 ms (before 22.1).
- Gate commands at 7fac53d's build (scratchpad gf16/e2e/summary.txt, 00:43-00:59Z). All passed:
  - L-lo 10 of 10, each hooked window 0/13 lost (stand-in-only 1-6 per window);
  - JK 1 of 1 (arm J forced: stand-in path on 30 of 30 GOs; arm K forced: 18 of 25, held content first 7);
  - I-lo 2 of 2;
  - L-nolo 2 of 2.

These runs show the mechanism is gone. They cannot show that the rate went down: the stop's rate is low (0 of 20 hooked
windows before the fix in d1), so a rate comparison would need hundreds of windows. The e2e arm stays the gate's judge.
The unit case and mutations pin the mechanism (plan section 6, "unit only").

## Test-honesty review (guidance 26, lens 4) of this fix

1. Rows and patches: gf16a and gf16b have rows in plan section 6 and patches under tools/mutations. Both still apply at
   the head and go red for the stated reason: the named assertion, not a compile error or timeout (outputs above).
2. Claim: "a picture shown on the frame its stand-in flips is a cut; a stand-in already on screen still fades to its
   picture." Weaker programs that would pass a one-sided test, and how this test fails each:
   - Always cut from a stand-in (gf16b): fails the second half.
   - Never cut (gf16a): fails the first half.
   - Skip showing the stand-in and cut: fails `armedStack.key === 'si:p'` and `released === ['x']`.
   - A flag set at flipStandIn and spent on the next real flip: cuts in the second half too, which fails it.
   - No weaker passing program found.
3. The ring and stand-in claims: with the cut the ring records the picture's `flip` for the GO, and the stand-in's
   pending record settles as superseded (presented(), unchanged). Arm L counts that GO as shown by its picture, not as a
   stand-in, so O22's stand-in rule has one stand-in fewer to judge. That is true to the screen, since the stand-in was
   never drawn. The hooked window's void check (at least one stand-in) held in all 12 runs: 1-6 stand-in-only GOs per
   window. Arm J/K's forced window (every GO's first flip is its stand-in) cannot meet the cut, because its pictures are
   held to +200, after the stand-in's frame. 30/30 GOs held for J.
4. Nothing was skipped, loosened or retried. No e2e file, playwright config or bound changed. The diagnosis patch is a
   notes file only.
5. Gap (stated, not fixed): no e2e case forces the same-frame case on purpose. A hook that delays the stand-in's frame
   would be a new product test hook, so it is not added without the owner.

## Open items

None for this step. The gate's sticky stop at f1413a641f3edc21 is cleared by the new code key (7fac53d), which starts a
new attempt from tier 1. The non-blocking JK `?picture=off` ask from gate.md stands for the orchestrator.
