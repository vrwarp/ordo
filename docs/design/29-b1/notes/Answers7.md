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
