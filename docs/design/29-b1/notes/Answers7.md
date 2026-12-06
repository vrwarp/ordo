# B1 rebuild, step Answers7: the seventh batch of owner answers (Q148-Q153, O21-O27)

Worktree /home/user/wt/Answers7, branch b1r/Answers7 from origin/claude/gallant-cray-w126y8 at 52a5d01 (the Fix step's
last head). Machine: 4 CPUs (nproc). Unit work `taskset -c 2,3 nice -n 19`; builds, e2e and the whole unit suite under
`flock /dev/shm/b1/heavy.lock`; e2e `taskset -c 0,1` (2 CPUs) unless a run says 4 CPUs (`taskset -c 0-3`, O27's full
run), retries 0, `ORDO_PRERENDER=on`. Times are UTC from `date -u`.

## 1. What the Fix step had already built, and what this step added

The Fix step built Q148 (9a94246), Q151 (3ac8e79), Q152 with the critic's e2e case (768e9b7, fx1), O21 (8436ce3),
O22 (2519079, fx4), O25 (9dea506) and wrote O26 into the PR draft. Each was shown red by a temporary revert; Q148,
Q151 and O21 had no committed mutation. This step:

- Committed mutations (4068fb1), each through `pnpm mutate <id> --run`, unit, every Expect matched:
  - q148a (the next cue's live-drawn slide not armed while its picture is only listed): `q148a run 1 1/80 red, 1/80
    failed, every Expect matched` (link-core.test.ts, "Q148: ... armed until its picture is held, then released").
  - q148b (never released once held): `q148b run 1 1/80 red`.
  - q151a (a cancelled decode keeps the picture slot): `q151a run 1 1/53 red` ("B started while the cancelled A
    still runs").
  - q151b (the cancelled decode's late bitmap not closed): `q151b run 1 6/53 red` (the Q151 case plus five older
    bitmap-balance cases: the balance is held at unit level by six cases).
  - o21 (a generation that never beats is never judged): `o21 run 1 1/42 red` (watchdog.test.ts, "Q139: a generation
    that never beats at birth is SILENT at its fresh grace from its watch").
  - The testing table (design/23) lists them, fx4 (O22) and O26's reading of J, K and L.
- ADR 0017 and design/29 (c184c30): the chain block states Q148, Q151, Q152 (replacing Q76.a for B1) and O21; the ADR
  lists Q148, Q151-Q153 and O21-O26 and says Q152 replaces Q76.a. bounds.test.ts requires both. Red first: `Q148:
  expected ' **B1 (0.13.0, "Pictures on"): the ch...' to contain 'Q148'` and `Q148: expected '# ADR 0017: ...' to
  match /\| Q148\b/` (2 failed | 9 passed); green after (11 passed). m21c re-cut, `red, 1/11`.
- O27 (Q155), answered during this step, see section 2: 106499e (the CPU rule for arm L), mutation o27 (`o27 run 1
  1/10 red, 1/10 failed, every Expect matched`), e12 re-cut (`e12 run 1 1/10 red`).

## 2. Q153 and O27: the 3840 arms against main

The Q153 patch (the Fix step's notes/Fix-q153-arms.patch.txt, still applying at 52a5d01) parameterizes arms J, K, L
and N at 3840. It is kept, uncommitted, as notes/Answers7-q153-arms.patch.txt (with O27's CPU count passed to the gate).

O27 (Q155, plan commit 43e2f8d, answered at 09:47Z during this step): run the four 3840 arms on main 4c712d2 at 3840 on
2 pinned CPUs without LibreOffice, by the same harness and counts. Main has no flip ring or link trace, so main was
given a measurement-only patch (notes/Answers7-o27-instrument-main.patch.txt, in its own worktree, never committed to
a product file): B1's FlipRing (packages/renderer/src/ring.ts, contract types inlined) recording main's slide flips as
B1's CueFlips.baseFlip/afterFrame do (a slide flip with a cue index is presented on the first frame its key is the
live key), the link's 'go' record stamped in the mirror's change handler as B1 stamps it, and `__ordo.ring()` /
`__ordo.trace()` in test mode. The head's harness (this worktree, the Q153 patch applied) ran against main's hub and
output through `ORDO_E2E_HUB_CMD="node <main worktree>/apps/hub/dist/main.js"`. On main every window is the base path
(main has no picture path, so 'pictures' and 'off' windows are both main's live draw); main has no chaos hooks (the
hooked windows throw 'contract: __ordo.chaos.pictureDelay is not wired') and no bitmap counters (arm N throws before
its GO line), so main's counts are J's and K's unhooked windows and L's six windows.

Lost GOs / GOs per window (Q109.a classes; L 'w<n> pictures' and 'w<n> off' are the arm's own two sides; 'hook' the
arm's fault-injected window):

| lost/GOs      | head 2 CPU r1 | r2     | r3     | head 4 CPU r1 | r2     | r3     | main 2 CPU r1 | r2   | r3   | nearest r1 | r2    | LO hub r1 | LO r3  |
| ------------- | ------------- | ------ | ------ | ------------- | ------ | ------ | ------------- | ---- | ---- | ---------- | ----- | --------- | ------ |
| L w0 pictures | 1/13          | 4/13   | 0/13   | 0/13          | 0/13   | 0/13   | 3/13          | 3/13 | 1/13 | -          | -     | 0/13      | 0/13   |
| L w0 off      | 3/13          | 5/13   | 2/13   | 5/13          | 3/13   | 5/13   | 1/13          | 4/13 | 3/13 | -          | -     | 4/13      | 3/13   |
| L w1 pictures | 0/13          | 3/13   | 2/13   | 0/13          | 0/13   | 0/13   | 3/13          | 1/13 | 5/13 | -          | -     | 6/13      | 4/13   |
| L w1 off      | 3/13          | 4/13   | 5/13   | 4/13          | 5/13   | 5/13   | 3/13          | 3/13 | 2/13 | -          | -     | 4/13      | 3/13   |
| L w2 pictures | 0/13          | 0/13   | 2/13   | 0/13          | 2/13   | 0/13   | 3/13          | 2/13 | 4/13 | -          | -     | 3/13      | 1/13   |
| L w2 off      | 2/13          | 2/13   | 3/13   | 4/13          | 5/13   | 4/13   | 3/13          | 4/13 | 3/13 | -          | -     | 2/13      | 6/13   |
| L hook        | 12/13         | 13/13  | 12/13  | 13/13         | 11/13  | 12/13  | -             | -    | -    | -          | -     | 13/13     | 13/13  |
| J             | 9/30          | 7/30   | 12/30  | 0/30          | 7/30   | 2/30   | 0/30          | 0/30 | 0/30 | 0/30       | 0/30  | 17/30     | 17/30  |
| J hook        | 26/30         | 17/30  | 16/30  | 7/30          | 13/30  | 13/30  | -             | -    | -    | 19/30      | 2/30  | 21/30     | 18/30  |
| K             | 8/25          | 3/25   | 8/25   | 1/25          | 3/25   | 1/25   | 0/25          | 0/25 | 0/25 | 0/25       | 0/25  | 10/25     | 5/25   |
| K hook        | 8/25          | 18/25  | 11/25  | 17/25         | 7/25   | 7/25   | -             | -    | -    | 8/25       | 10/25 | 13/25     | 9/25   |
| N             | 52/222        | 41/222 | 51/222 | 12/222        | 14/222 | 36/222 | -             | -    | -    | -          | -     | 50/222    | 36/222 |

Runs (hub without LibreOffice unless stated; each 'r' one Playwright run of `-g "arm [JKLN] 3840"`): head 2 CPU r1
09:44-09:53Z, r2 10:02-10:12Z (4 failed each), r3 11:15-11:27Z (with O27's gate: L passed report-only, J, K, N
failed); head 4 CPU (`taskset -c 0-3`, nproc 4) r1-r3 10:14-11:15Z, 4 failed each; main r1-r3 10:13-11:06Z; the
LibreOffice hub r1 09:53-10:02Z '4 passed' (all four report-only by Q108/Q114, each verdict 'fail'), r2 cut short by
this step's own batch stop (only L and J's first window ran; not counted), r3 11:27-11:38Z '4 passed' (report-only,
each verdict 'fail'). 'nearest': an experiment build
(section 2b), not committed.

Reading, by O27:

- Arm L: main loses GOs there too (1-5 of 13 a window, every window of 3 runs, both sides), as does the head's own
  `?picture=off` side (2-5 a window, also on 4 CPUs). So L at 3840 is report-only below 4 CPUs and blocks on the
  4-CPU run (106499e). On 4 CPUs the head's pictures side lost 0 in 7 of 9 windows (2 stale in one), but the hooked
  window (O22's rapid jumps with a 250 ms fallback delay) loses 11-13 of 13 there: the stand-in flips at +195-225 ms
  (bound 183.3). L therefore still fails its blocking 4-CPU run.
- Arms J and K: main keeps up on 2 CPUs (90/90 and 75/75 ok in 3 runs) where the head loses 7-12 of 30 and 3-8 of
  25. By O27 that is a regression, to be found and fixed before merge. They stay blocking at any CPU count; they also
  fail on 4 CPUs (J 0-7/30, K 1-3/25).
- Arm N: not measured on main (main has no bitmap counters; its GO line is printed after the balance check). The
  head loses 41-52 of 222 late on 2 CPUs and 12-36 on 4 CPUs. Blocking.

### 2b. The cause of the J and K regression: the bilinear upscale at composite

A dump of one head J run at 3840, 2 CPUs (ARMS_DUMP, 10:30-10:40Z: 11/30 lost, all late) shows, per late GO: the
GO's three jobs end by +60-100 ms, the render worker reports the picture held at +106-146 ms, the link's flipCue
reaches the render worker 20-60 ms later and the flip shows at +185-250 ms. Around each picture flip the ring has a
stall run of 6-47 frames of 66-100 ms each (median 9 frames, 600 ms stalled, after picture flips; fallback flips in
the hooked window 2.5 frames, 133 ms): the render worker is behind by whole frames while it composites. A 1920
picture or stand-in on a 3840 window is drawn scaled by 2 every frame of its fade, with bilinear smoothing
(canvas2d.ts `bilinear`, 'low'; Q106: upscale at composite); main's live-drawn slide is a 3840 bitmap drawn 1:1.

Experiment (not committed; worktree Answers7-exp, 10:58-11:29Z): the same build with Canvas 2D smoothing off
(nearest neighbour) at 3840 on 2 CPUs, J and K x2: J 0/30 and 0/30 lost, K 0/25 and 0/25 (the head with bilinear:
7-12/30 and 3-8/25). So the unhooked J and K losses come from the bilinear upscale. The hooked windows did not
settle (J hook 19/30 then 2/30; K hook 8/25, 10/25): with the picture's decode delayed, the stand-in flips at +150
and must be on screen within one frame.

Not fixed: nearest neighbour is against canvas2d.ts's recorded rule ('Never high, never nearest': a Canvas 2D picture
as sharp as WebGPU's linear sampler; canvas2d.scene.test.ts pins smoothing on and 'low', and the scaled
compositor goldens compare Canvas 2D with the reference), and pre-scaling a picture
once to 3840 in the render worker is against Q106/Q110.c and adds a 33 MB bitmap a held picture (Q114's 3840 memory).
Both are owner decisions: asked as Q158 (blocking for the merge, since O27 says the regression is fixed before it).
The 3840 arms are not committed (they would be red); O27's gate for arm L is.

### 2c. The PR-job picture arms, 3 runs a hub

Every PR-job picture arm (`--grep-invert @nightly` on the hub without LibreOffice: 21; their counterparts on the
LibreOffice hub, `--grep-invert "arm [EJKLN]"`: 20), taskset -c 0,1, retries 0, the head's build with the Q153 patch
applied (the patch touches only J, K, L and N): no LO 11:38-11:43Z, 11:47-11:53Z, 11:57-12:02Z '21 passed' x3; LO
11:43-11:48Z, 11:53-11:57Z, 12:02-12:07Z '20 passed' x3.


## 3. O23, O24 (F-I1, F-I2)

Not run again in this step: the Fix step's continuation 4 compared head and main under identical load (chaos-output
(d): 40 head runs and 20 main runs, 'never showed cue 1' 0/40 and 0/20; units-live :192 in alternation 4 x 10: head
25/40, main 31/40 failed). No head-only cause was found, nothing was changed, no bound was touched; Q156 and Q157
(whether that evidence closes O23 and O24) are still unanswered. The heavy lock was fully used by the O27 runs.

## 4. Checks at the head

Typecheck 0 and biome lint 0 errors (31 warnings, as before) at 106499e's tree; e2e and tools unit tests 68 files, 895
passed. Whole unit suite, ORDO_CI=1, alone under the heavy lock, `taskset -c 0-3`, 12:07-12:13Z: 625 files, 7930
passed, 1 skipped, 0 failed.

## 5. Open

- Q153 / O27: the 3840 arms J, K, L and N are built (notes/Answers7-q153-arms.patch.txt) but not in the suite: J and K
  regress against main on 2 CPUs (the bilinear upscale at composite, section 2b), and J, K, L's hooked window and N
  fail on 4 CPUs too. The fix needs an owner decision (Q158). The WebGPU arm L is listed as not run (no GPU here).
- Arm N against main: not measured (main has no bitmap counters).
- O23, O24: Q156, Q157 unanswered (section 3).
- performance-5 (WebGPU stand-in pre-upload, no GPU here) and performance-6 (a bitmap-balance check with a proven red
  at 3840 or across a respawn) are unchanged; Q151's balance is held at unit level (q151b red on six cases).
- The critic's LO-hub timing measurements at taskset 0,1 (correctness-2 window, ordering-1/3/4) were not taken.

## 6. Rerun for O28-O31 (owner answers Q156-Q158, 2026-12-06 14:07Z)

Same worktree, rebased on 4573b73. Machine: 4 CPUs, idle at start (uptime 3 min). Runs as in the header; every
e2e run below retries 0, `ORDO_PRERENDER=on`, hub without LibreOffice unless stated.

### 6.1 O28 built: a picture or stand-in is scaled to the window once, when the render worker receives it

- 3ab8257: renderer `prescale.ts` (`prescaleContent`, `canvasScaler`): content with `scale` above 1 is drawn into one
  reused OffscreenCanvas at its drawn size (`drawnPx`) with bilinear 'low' smoothing (the compositors' setting), handed
  over by `transferToImageBitmap`, the received bitmap closed, offered at scale 1. render.worker.ts `offerContent`
  applies it to B1 content (`what`) after the `pictureFits` check. A scaler that throws leaves the content at its
  stated scale (the compositors still upscale it). Doc comments (stacks.ts, picture-contract.ts, asset.worker.ts) say
  O28. prescale.ts is in prerender-version's NOT_PIXELS (no bake reaches it; the digest test was red with it in:
  'The drawing sources changed (digest f2a38eec...)').
- 92fc220: L2 case (picture.workers.browser.test.ts, the real render worker at 3840x2160, test-mode counters): over
  the two offers received +2, closed +2, kept (created - transferred) +2, both held, the picture flips ok and
  presents. Seen: `{"created":3,"received":2,"closed":2,"transferred":1},"held":2,"ack":"ok","presented":true`.
- Red first, committed mutations (`pnpm mutate <id> --run`):
  - o28u (prescaleContent a no-op): `o28u run 1 3/7 red, 3/7 failed, every Expect matched`.
  - o28 (the render worker offers the 1920 bitmap unscaled, the per-frame upscale restored): `o28 run 1 1/3 red, 1/3
    failed, every Expect matched` (the L2 case).
  - m17 re-cut (the scaler draws the 1920 picture 1:1 into the 3840 bitmap): `m17 run 1 2/7 red` (scaler unit
    cases), `m17 run 2 1/1 red, every Expect matched` (arm Q). Note: arm Q went red on 'the 1920 picture flipped'
    (the picture armed before the GO was not held at it under the mutant, twice), not on its 90 % pixel; the cause of
    that form was not read.
  - jf8 re-cut (its line moved): `jf8 run 1 1/3 red`. m21b re-cut (design/29 constants context): `1/12 red`; m21c,
    m21e, f29 still red (1/12 each).
- Docs (d80feb3): bounds.test.ts requires the chain block to cite O28 and ADR 0017 to list O27-O31 with "replaces Q106
  and Q110.c for the upscale". Red first: `O28: expected ' **B1 (0.13.0, "Pictures on"): the ch...' to contain 'O28'`
  and `O27: expected '# ADR 0017: ...' to match /\| O27\b/` (2 failed | 10 passed); green after (12 passed).
- 2d73241: the PR note (release-notes-draft.md) states O29 and O30 with both sides' rates.
- Arm Q (the PR job's 3840 arm) after O28: 3 of 3 passed (14:24-14:27Z, 2 CPUs).

### 6.2 The O28 proof: J and K at 3840 on 2 CPUs do NOT keep up as main does

Red baseline, the head before O28 (4573b73 + the Q153 patch), 14:10-14:12Z: J 15/30 lost (all late), J hook 27/30,
K 6/25, K hook 14/25. Main 4c712d2 (section 2): J 0/30 x3, K 0/25 x3.

With O28 (lost/GOs, all late unless stated):

| run (2 CPUs unless stated)      | J     | J hook | K     | K hook | L w0-w2 pictures / off | L hook | N 3840 lost | N max PSS |
| ------------------------------- | ----- | ------ | ----- | ------ | ---------------------- | ------ | ----------- | --------- |
| fix r1 14:13-14:15Z (J, K only) | 9/30  | 5/30   | 7/25  | 6/25   | -                      | -      | -           | -         |
| dump 14:15-14:17Z (J only)      | 5/30  | 5/30   | -     | -      | -                      | -      | -           | -         |
| b1 r1 14:38-14:47Z              | 10/30 | 15/30  | 3/25  | 15/25  | 4,2,3 / 3,0,1          | 10/13  | 36/222      | 759.1 MB  |
| b1 r2 15:16-15:25Z              | 4/30  | 3/30   | 10/25 | 4/25   | 4,2,2 / 2,5,2          | 13/13  | 44/222      | 733.7 MB  |
| 4 CPUs r1 14:47-14:57Z          | 1/30  | 9/30   | 1/25  | 11/25  | 1,1,6 / 3,6,4          | 13/13  | 25/222      | 732.5 MB  |
| LO hub r1 14:57-15:08Z (report) | 5/30  | 1/30   | 7/25  | 3/25   | 0,3,5 / 2,5,2          | 8/13   | 46/222      | 765.7 MB  |

The batch's remaining runs (2-CPU r3, 4-CPU r2-r3, LO r2-r3) were stopped once arm N showed the Q114 budget
exceeded (6.3): O28 says the step stops and asks.

Cause (dump of one J run, ARMS_DUMP, and a micro-benchmark in headless Chromium in a worker on 2 pinned CPUs): the
scale-once costs the render thread 37-45 ms per bitmap (bilinear 2x drawImage 24-27 ms plus transferToImageBitmap;
`createImageBitmap` with resize 34-38 ms, and it blocks the thread too), and a GO in J makes a picture AND a stand-in
(57 stand-ins, 44 pictures in 30 GOs). In the dump a picture's job ends at +54-88 ms and the render worker reports it
held at +152-172 ms; stand-ins end at +27-32 and are held at +77-109; flips land at +195-274 (bound 183.3). The
per-frame composite is cheap now (1:1 3840 draw 2.5-5 ms against 24 ms bilinear 2x), so what is left is the one
scale per bitmap on the critical path.

Experiments (not committed; patches kept as notes/Answers7-o28-exp-*.patch.txt):
- exp1, the scale in the asset worker: a 1920 picture decoded at the window size in its decode
  (`createImageBitmap(blob, {resizeWidth, resizeHeight, resizeQuality: 'low'})`) and the stand-in drawn at the
  window size; the render worker gets scale-1 bitmaps. J 0/30, 0/30, K 0/25, 0/25 (as main), but the hooked windows
  lost GOs unseen (J hook 8/30, 0/30; K hook 6/25, 6/25), not analysed. It is against O28's place ("when the render
  worker receives it") and Q110.c's 1920 decode cap.
- exp2, the render worker's scale on a helper thread of its own (a nested worker, offers kept in arrival order): J
  15/30, 2/30; K 7/25, 3/25. No better: on 2 CPUs the scale's CPU time is the cost, not the thread it runs on.

Asked as Q159 (blocking for the merge).

### 6.3 The Q114 budget is exceeded at 3840 (O28: stop and ask)

Arm N at 3840 on 2 CPUs (its ceiling N_CEILING_BYTES 680 MB, the Q114 bound the arm names): the head before O28
(4573b73 + the Q153 patch, its own worktree and build) max 632.0 MB and 644.8 MB (15:02-15:32Z, 2 runs, 'ok'); with O28
759.1 and 733.7 MB (2 CPUs), 732.5 MB (4 CPUs), 765.7 MB (LibreOffice hub): about +100 MB, over the ceiling in every
run. Nothing was loosened and nothing was reverted; the step stops here on it and asks (Q160, blocking). At 1080 no
bitmap is scaled (scale 1), so arm N at 1080 is unchanged.

### 6.4 O29, O30, O31

- O29, O30: closed in the PR note (2d73241) and ADR 0017 (d80feb3); nothing run.
- O31 (the 3840 arms on 4 CPUs after O28): one run (6.2): J 1/30, K 1/25, the hooked windows 9/30 and 11/25, L hook
  13/13, N 25/222 late and 732.5 MB. They still fail; the fix depends on Q159 and Q160.

### 6.5 Checks

- The PR-job picture arms, 3 runs a hub, head 92fc220's build with the Q153 patch applied (it touches only J, K, L
  and N), 2 CPUs: without LibreOffice (`--grep-invert @nightly`) '21 passed' 15:17-15:37Z, '21 passed' 15:41-15:46Z,
  '1 failed, 20 passed' 15:51-15:56Z; with LibreOffice (`--grep-invert "arm [EJKLN]"`) '1 failed, 19 passed'
  15:37-15:42Z, '20 passed' 15:46-15:51Z, '20 passed' 15:56-16:01Z.
  - The no-LO failure: arm Q2 on its 3840 window, 'the 3840 window showed the old picture before the edit': the
    picture was held at +1227 ms and +141 ms after the two GOs, yet the link flipped the fallback both times (the form
    arm Q's own comment records, 'the picture evicted on arrival, held and gone in one turn'). Q2 alone 5 more times
    on each side, alternating, 16:01-16:05Z: head 5/5 passed, the head before O28 5/5 passed. 1 of 8 at the head;
    not attributed. Open.
  - The LO failure: the stand-in arm at 1920 (no picture is scaled at 1920, so O28 changes nothing there): a give-up
    on the window's first GO (cue 0, `shown: none`). 1 of 3; the earlier runs of this step had it 0 of 3. Open.
- At 2d73241's tree (the Q153 patch stashed): typecheck 0; whole unit suite, ORDO_CI=1, alone under the heavy lock,
  `taskset -c 0-3`, 16:05-16:13Z: 626 files, 7941 passed, 1 skipped, 0 failed. Lint: bounds.test.ts needed the
  formatter (fixed into d80feb3 before the push). At c8d494a: typecheck 0, biome lint 0 errors (31 warnings), renderer, output and tools unit tests 2941 passed.

### 6.6 Open (this rerun)

- O28's proof fails: J and K at 3840 on 2 CPUs still lose 4-10 of 30 and 3-10 of 25 (main 0); Q159.
- O28 exceeds the Q114 budget at 3840 (arm N 733-766 MB against 680; 632-645 before O28); the step stops here; Q160.
- O31: the 3840 arms still fail on 4 CPUs (one run); the batch was stopped at the budget (6.2). Only 1-2 runs a hub
  of the 3840 arms were taken, not 3.
- The 3840 arms (notes/Answers7-q153-arms.patch.txt) are still not committed: they are red.
- Arm Q2 1 of 8 and the LO stand-in arm 1 of 3 (6.5), not attributed.
- m17's e2e red is on 'the 1920 picture flipped', not on arm Q's pixel (6.1).
- Unchanged from section 5: performance-5, performance-6, the critic's LO-hub timing measurements, arm N on main.
