# B1 "Pictures on" (0.13.0): release-notes draft

Draft of the sections of the pull request description that are the release notes (there is no CHANGELOG file;
guidance 19 section 6). Integrate moves this text into the PR body and ADR 0017; like the rest of
docs/design/29-b1/ it does not land on main (O10). Started by JoinFix (2026-12-04); later steps add to it.

## Known exceptions

- **The asset worker's slide draw is one turn (owner Q142).** Slide draw and picture prepare work in the asset
  worker is sliced at 50 ms so the worker's heartbeat keeps coming (Q128.a), except the slide draw itself: it stays
  one uninterrupted turn, typically 40-53 ms and at most about 100 ms on a 2-CPU machine. The watchdog's warm silence
  limit still holds over it (160 ms at 1920x1080, owner Q144; a beat comes before and after the draw). Splitting it needs one more canvas per
  layer (about 8 MB at 1080, 33 MB at 4K) and is on the post-B1 list (guidance 36 #37).
- **The flip away from a shown picture costs the renderer more than a plain flip (owner Q140, kept deferred).** On a
  2-CPU hub with LibreOffice a plain GO that leaves a shown picture flips with a median of about 33 ms and a 99th
  percentile of about 84 ms, against 11 and 35 ms with pictures off: the render worker composites the outgoing
  1920 picture during the fade (Q118/O1 defer banded draws of a finished picture). No plain GO was over the 183.3 ms
  bound in the runs so far. Arm H blocks only on a plain GO over 183.3 ms; the split is printed as evidence. On the
  post-B1 list (guidance 36 #36).

- **Arm L's hooked window: the stand-in hold tail on 2 CPUs (owner Q164, O37).** In arm L's hooked window (a GO
  every 170 ms, the 150 ms give-up, a slow decode hooked in) the stand-in hold is judged against 183.3 ms as
  blocking only on 4 CPUs. On 2 pinned CPUs it is report-only: every stand-in hold is printed against the bound, and
  a GO lost only by a hold over it does not fail the arm. After the clock fix (50dd1f5), 2 of 11 clean runs on 2
  pinned CPUs had one hold over the bound, 185.0 and 189.6 ms (GateFix2): the parts after the give-up (the render
  worker's turn, the next frame, the draw) leave two frames, and one or two stalled frames on 2 CPUs exceed them.
  A stale or unseen GO, a late picture or fallback, a late give-up timer and O22's stand-in replacement still block
  on every CPU count, and the give-up stays anchored at max(receipt, send) (guidance 58 rule #1). Mutation fx4 is
  judged on 4 CPUs.

## Known regression: 3840 timing (owner Q159, O32)

- At 3840x2160 a screen keeps fewer GOs inside the 183.3 ms first-draw bound than main does. Main 4c712d2, by the
  same harness on 2 pinned CPUs without LibreOffice (3 runs): arm J 0 of 30 lost, arm K 0 of 25. This release, same
  machine and runs (Answers8, 2026-12-06): arm J 13, 9, 7 of 30 and arm K 11, 8, 10 of 25 lost, all late (4 CPUs: 3 and
  3; LibreOffice hub: 16 and 11). The cause is the one-time scale of each 1920 picture and stand-in to the 3840 window
  in the render worker (O28, 37-45 ms of render-thread time a bitmap on 2 CPUs), on the critical path of a GO that
  shows a new picture. The 3840 timing arms (J, K, L, N and their hooked windows) are report-only on every CPU count
  and hub; the 1920 arms stay blocking. Nothing is decoded above 1920 in the asset worker (Q110.c).
- Memory at 3840: the ceiling on the summed memory of the browser's processes in arm N's 222-GO window is 950 MB at
  3840 (owner Q161, O34, replacing O33's 800 MB; 680 MB at 1080, unchanged). Arm N at 3840 measured a maximum of
  742-876 MB in the Answers8 runs (632-645 MB before O28); against 950 MB in the Answers9 runs (3 on 2 CPUs, 1 on 4
  CPUs, 1 on the LibreOffice hub) its maximum was 737-794 MB and its memory gate (the maximum, the growth, bitmap
  balance, rings, every GO received and drawn) passed in all 5.

## Watchdog on the asset worker (owners Q139, Q143-Q146)

- Silence limit (SILENT): 160 ms without a heartbeat at 1920x1080 (HEARTBEAT_MISS_MS 160, Q144), scaled with the
  window's pixels, 160 x max(1, w x h / (1920 x 1080)), capped at 400 ms (400 at 3840x2160; Q143).
- A newly started or replaced asset worker is allowed 400 x max(1, w x h / (1920 x 1080)) ms without a heartbeat
  until its first job ends (400 ms at 1080, 1600 ms at 3840; Q139, Q145): its first drawings load fonts and make the
  first canvas. A worker that never beats at birth is still replaced at that grace, counted from when it was
  watched (Q139; the release fixes the code that judged nothing before a first beat).
- No progress on a started live job for 400 ms (HUNG, JOB_HARD_LIMIT_MS) is unchanged.
- Before any replacement the link pings the worker and waits up to 400 ms (PING_CONFIRM_MS, Q146): any message of
  the worker cancels a silence verdict. At most 2 replacements per 60 s, then pictures are off for that window.

## Live text fix on a pictured slide (Q152)

- A live typo fix (Edit words) is accepted on a slide that has a picture, as on any other slide. The slide's picture
  rows go stale (the screens compare each row's key with the service's list of stale rows), so the slide is drawn
  live with its fixed words for the rest of the service; a picture of the old words is never shown.

## Next cue and cancelled pictures (Q148, Q151)

- The next cue's slide is also drawn live (armed) until its picture is ready on the screen: a GO before that shows
  the full slide at once, never a wait for the picture.
- A picture decode cancelled by a jump gives its place to the new cue's picture at once; its late result is closed.

## An idle output draws at least every 250 ms, not 60 times a second (GateFix9, owner Q175, O54)

- Changes main's behaviour too, not only B1's. Main draws every frame of every output, changed or not: an
  unchanged 1920x1080 frame 60 times a second. From this release the render worker draws a frame only when what it
  shows changed (a cut, a fade and the frame that ends it, new content of the live cue, a new video frame, a new
  clear colour or test pixel, a new or restored canvas, a pending GO's checkpoint frame), and an output whose frame
  has not changed still draws at least once every 250 ms (IDLE_REDRAW_MS). The canvas keeps showing the last drawn
  frame in between.
- Why: on a software GPU (SwiftShader on 2 CPUs) the unchanged redraws held both CPUs and queued work that a
  reloaded output page waited 40-90 s behind (gate epoch 9, arm M). On real hardware they cost GPU time and power for
  nothing.
- The 250 ms floor bounds how long an input the change check missed could leave a stale frame on screen.

## Decided by CI, not in the build container (O35, owner Q162)

The build container's own Chromium (a 158 build behind a wrapper script) drops the suite's `--use-angle=swiftshader`,
and its WebGPU then does not draw. The same checks fail the same way on main 4c712d2 there, so the gate voids exactly
these two messages (Q134's compositor reason) and CI's runners, on Playwright's pinned Chromium 153 with the flag,
decide them:

- `WebGPU acquired but its frame differs from Canvas 2D on 100.0% of the background` (the compositor golden, and the
  baselines of mutations ab44-ab47). In the container: main 5 of 5 failed (its older golden: "uploads did not
  settle", compositor none), head 5 of 5. With the flag kept (`CHROMIUM_KEEP_GL_SWITCHES=1`): main 5 of 5 and head 5
  of 5 passed. ab44-ab47 now run their baseline under `pnpm mutate --all` by their named Canvas 2D cases
  (`Baseline: expected`) and are red for their stated reason there.
- `Expected: "webgpu" / Received: "2d"` (pptx-text :83, and the same line in pptx-media, pptx-native and the other
  `renderer=webgpu` checks). pptx-text :83 in the container on 4 CPUs: main 0 of 5, head 0 of 5 failed; pinned to 2
  CPUs: main 5 of 10, head 3 of 10; with the flag kept, 0 of 5 each on 4 CPUs and 0 of 5
  each pinned to 2 CPUs.

The gate lists each such void in the PR (at most 2 per 30 runs of an item).

O41 keeps the flag (`CHROMIUM_KEEP_GL_SWITCHES=1`) for the gate's tiers 1-3 only (correctness and goldens, as CI runs
them). The timing tiers and the long arms run without it: with it, all drawing in the container goes through
SwiftShader in the GPU process, the timing arms ran 1.3-5x slower, and arm N's GPU process grew without bound. That
growth is SwiftShader's, measured against main 4c712d2 in the container (arm N's cue cycle, 222 GOs in 335 s, two
pinned CPUs; Answers12 notes):

- With the flag, main's GPU process grows too: 192 MB/min at 1920x1080 (head with `?picture=off` 194). Head with
  pictures grows 478 MB/min: the same per-minute part plus about one queued 1920x1080 picture upload per GO.
- The GPU process is then saturated (186-190% of two CPUs) and its queued work grows; a window's teardown waits 10-15
  minutes for it. Where it keeps up (a 640x360 window, 157%), head stays bounded with the flag through the same 222
  GOs (107-158 MB), as main does (93-111 MB): nothing is kept by the product. Without the flag both are flat at 1080
  (head 127-128 MB, main 109-119 MB).
- Whether CI's runners (which keep the flag) show the growth in arm N (`@nightly`) is for CI to show; arm N's memory
  gate in the container's gate runs without the flag.
- The 3840 arms' long pauses under the flag (O48, Answers16 notes): arm J at 3840 spent about 8.7 minutes between its
  two windows and 9 in teardown, all of it in one Playwright call each (the next `newPage`, the context's close) while
  the GPU process drained, on SwiftShader at 195% of two CPUs, the frames the closed 3840 window had queued at 60 Hz
  (the page's close took 21 ms, the next window's preparation 0.6 s; the hub and the test idle). Part was the
  product's: the Canvas 2D compositor drew an opaque full-frame picture with `'copy'`, which Chromium gives an extra
  full-canvas pass; it now draws it `'source-over'` (pixel-equal by the compositor goldens; mutation o48), and the
  pause fell to about 6.9 and 6.6 minutes. The rest is SwiftShader's own cost of drawing a full-frame image at 3840 on
  two CPUs, the same on main 4c712d2 (a slide with a full-bleed image: 293 s of drain for 27 s shown, head's base path
  alike; a plain text slide 168-184 s); without the flag it is 0.1 s. Arm L at 3840 with the flag runs past its
  10-minute test limit for the same reason. These arms are report-only (O32) and the gate runs them without the flag
  (O41); what CI's runners show for them under the flag is CI's to decide.

- J, K, L and N at 3840 (Q153): in the suite (@nightly) since the Answers8 step. By O32 (owner Q159) their timing is
  report-only on every CPU count and hub; each verdict prints its lost GOs a window against main's (see Known
  regression). Arm N's memory check at 3840 blocks at 950 MB (O34, owner Q161, replacing O33's 800 MB). The WebGPU arm L (Q109.b) is not run:
  this machine has no working GPU.

- units-live.spec.ts:192, 'a GO to a slide not prepared, or 50 ms after its arm, flips at once and its line art fades
  in' (O29, owner Q156; O64, owner Q183): main's race, not loosened (the 17 ms bound and the 33 ms lead are
  unchanged). A GO-hurried arm job can finish a few ms after its GO time, and the flip then lands on the next frame,
  just past the bound.
  - On 2 pinned CPUs (O29): run alternately, head 25 of 40 and main 31 of 40 failed. Main's rate is a pre-existing
    2-CPU limit.
  - On 4 CPUs, alone, with the gate's flags (switch on, retries 0; GateFix12): main 4c712d2 failed it 1 of 20, the head
    0 of 20. Gate epoch 12 saw it fail once in the whole tier 3 suite (the flip 17.13 ms after its GO time).
  - In tier 3 the gate judges it under the O18 rule (O64; O70, owner Q188): whenever it fails in a run, whatever else
    failed there, it is re-run once, alone, with the same flags. The re-run decides this test only: if it fails, the
    gate stops; if it passes, every other failure of the run is still judged by its own rule (another failure stops,
    a void is replaced). Both results are recorded and listed here. CI's runners decide its rate there.

- chaos-operator.spec.ts, 'the core dies while handing the service back to the hub: the hub ends up with the operator
  state' (O69, owner Q187): a change to a test main also has. Its probe (kill the core the moment the hand-back starts)
  missed the hand-back: it was armed only after the restarted hub was up and then sampled every 2 ms, and the core
  could reconnect on its own and finish the hand-back (about 20 ms) before the first sample (Answers22 notes). It
  is now armed before the hub starts and checks every live state the page receives. What it asserts is unchanged: the
  kill must happen during the hand-back ('missed' still fails it), and the hand-back by the restarted core, its 30 s
  limit and exactly-once on the hub are as before.
  - Before, alone with the gate's flags: head 3 of 12 and 1 of 12 missed (this step) and 1 of 6 (gate epoch 14); main 4c712d2
    1 of 6 (epoch 14). Gate epoch 14 saw it once in tier 3.
  - After: head 0 of 30 missed, 30 of 30 passed (killed at `awaitState` each time). Mutation o69a (the operator never
    reconciles with the hub in fallback) fails it against the new probe.

- packages/renderer/golden/compositor-page.ts, the compositor goldens harness (`golden:compositor`, CI's `goldens`
  job; O76, owner Q192): a change to a test main also has. The harness read each frame with `transferToImageBitmap`,
  which hands the canvas's image over and leaves the canvas empty. Since GateFix9 the engine does not draw a frame
  that would show what the last drawn frame shows, so while a due flip waits for its strips the second read got an
  empty canvas. A read after frames the engine did not draw (its `framesDrawn` unchanged) now returns the last drawn
  image, as an output's canvas (handed over with `transferControlToOffscreen`) keeps showing it. The engine is
  unchanged, and so is what the strip cases assert (each held frame against the picture before, against Canvas 2D
  and the reference, and the flip waiting for its strips).
  - Before, with the gate's switch: head 3 of 3 runs plus 3 whole goldens-local passes (Scout16) and 1 of 1 (this
    step) exit 1, the three `strip-*:during` cases MISMATCH (100% of pixels, max delta 244-255); main 4c712d2 3 of 3
    exit 0. First bad commit 2414b12 (GateFix9).
  - After: head 7 of 7 whole runs exit 0 (one of them inside goldens-local), 43 cases ok, every strip case ok
    (`ref 0.000%`, `2d 0.000%`). Mutation o76a (a held frame drawn blank and counted as drawn) still fails
    `strip-full-frame:during`, `strip-sprite:during` and `strip-scene-tight-over:during`, every Expect matched, clean
    baseline green.

The review critic's list, verbatim (as of the review head fa54d70; the fix step's runs are in its notes):

- No release gate (plan section 5) has run at HEAD fa54d70: no scratchpad/b1r/gate ledger exists; H x30, L x30, I x30, P1 x10 per hub, 3840 tiers, pptx-media x20 head vs main all not done at this head.
- Arm H LO-hub evidence is from builds up to aa21784 (154 commits before HEAD), worker-run only (armH-ledger.jsonl).
- Every confirmed finding's run was made by one reviewer plus at most one verifier, at 4 CPUs (nproc) unless stated; correctness-1/2 are unit only; the stale-picture-on-screen outcome of correctness-1 was not observed end to end.
- Never run at 2 CPUs on the LibreOffice hub by any reviewer: ordering-1, ordering-3, ordering-4, correctness-2 window, test-honesty-4, performance-1 CPU cost, arm N on LO.
- test-honesty-1 runs (th1, th1-p1) were at nproc 2 on a hub WITHOUT LibreOffice, 1 run each.
- Unit only: correctness-1, correctness-2, ordering-1, ordering-2, ordering-4, ordering-6 refutation, contract-order pin between link send order and stack behaviour on fakes, A2b/U6 stack cases, fallback-also-errors (m20 missing), Canvas 2D composite scale variants ab44-ab47 (no Expect line).
- Reconstructed: Integrate.md section 10 states build, bundle, e2e, VM, shell and fidelity runs at 98e7f48 'stand for this head'; unit suite 7886 passed at f81ec02 run by the Integrate worker only.
- Only CI can check: pinned-container goldens, the picture-arms job, shard minutes, WebKit iPad, 2-CPU runner behaviour; no GitHub Actions run exists for this branch.
- WebGPU: no arm runs the WebGPU compositor; real-GPU run is an open risk; stand-in whole upload stall (performance-5) unmeasured.
- 3840: no J/K/L/N arm at 3840 on either hub (test-honesty-5). [Since Answers8: they run, timing report-only by O32.]
- Owner-asked, unanswered: F-I1 chaos (d) 'never showed cue 1' 2/20 head vs 0/20 main; F-I2 units-live :192 8/10 failed at head vs 4/10 main at taskset 0,1; F-I3 local-golive :37 1/5; F-I4 kept-whole wording without deviceCanBake.
- Arm N growth (~4 MB/min, one no-LO 4-CPU run) unattributed; growth bound cannot see it (performance-3).
- ordering-3 unclear: hub-offset step after flipCue posted, needs the gate-ledger LO run in the finding.

Also not verified, or verified only in part:

- chaos-output (d) after a reload (F-I1, closed by O30, owner Q157): Integrate saw a new form, 'never showed cue 1',
  in 2 of 20 runs at the head against 0 of 20 on main. It did not reproduce: 40 more head runs on 2 pinned CPUs (fix
  step, continuation 4) and 20 more on main showed it 0 times (2 of 60 head runs over both sessions). The
  pre-existing white-screen form of (d) (white before the first frame): head 18 of 40, main 6 of 20 that day. The test is not loosened.
- units-live :192 on 2 pinned CPUs (F-I2, closed by O29, owner Q156): 8 of 10 at the head against 4 of 10 on main in
  Integrate; run in alternation, 10 at a time (fix step), head 25 of 40 and main 31 of 40 failed. No head-only
  difference was found; main's own rate is a pre-existing 2-CPU limit. The 17 ms bound is not loosened; green on 4
  CPUs.
- F-I3 local-golive :37 failed 1/5 at the head vs 0/5 on main (not diagnosed). F-I4 is fixed (O25): the demo and a
  device that cannot make pictures show the W2 wording.
- Arm I on the LibreOffice hub: the rate of the Q118 form (a stated outcome under Q130.a) has not been measured at
  the release head (the gate's 30 runs are pending).
- Goldens run only in CI's pinned container; WebKit iPad and iPhone runs are CI only.
- WebGPU: no arm runs the WebGPU compositor; a real-GPU run is open; pptx-media.spec.ts :133 failed in this
  container on its WebGPU environment ('webgpu' line 247), so its head and main rates are not measured here.
- The @nightly arms' evidence is local retries-0 runs on the two hubs plus, once the PR is open, the pull_request run
  of the jobs it adds (Q122); nightly.yml cannot be dispatched from this branch.
- Arm N's memory slope (about 4 MB/min in one no-LO run) is printed, not judged, and its cause is unknown
  (review performance-3); a service-length window was not measured.
- The pre-flip safety arm in PR CI cannot see its own mutation (m22) since the switch: it runs the rollback
  (ORDO_PRERENDER=off), so the capability-off gate is guarded by unit tests only (link-core.test.ts,
  picture-gate.test.ts). It is a pin, not an end-to-end proof (review test-honesty-9).
- Bitmap balance is checked in arms I and N only (1080); not in a respawn arm or at 3840 (review performance-6).
- A WebGPU stand-in flip uploads the whole stand-in in the flip frame; its cost is not measured (review
  performance-5).
- Since the review (the fix step): correctness-1 has an end-to-end case ('Q152 hotfix then GO', mutation fx1 red)
  and the fallback-also-errors row has its e2e mutation (m20, red on S7d through the link's failed-fallback count; the
  screen alone cannot tell it, the stand-in stays either way). Stall S4 has one too (fx2: the watchdog judging with
  nothing live respawns the worker). Arms J, K and L are red under fx3 (the race's flips scheduled 200 ms late) only;
  m24 and a 200 ms debounce of the link's sync stayed green on all three, and no mutation shows J's rank check or K's
  revisit check catching a fault alone (review test-honesty-3). By O26 that is accepted: their rank and revisit rules
  stay held by unit mutations (guidance 24 G3.B4).
