# B1 rebuild, step Answers8: owner answers Q159 and Q160 (O32, O33), the two Answers7 flakes, m17

Worktree /home/user/wt/Answers8, branch b1r/Answers8 from origin/claude/gallant-cray-w126y8 at 579bfaf. Machine: 4
CPUs (nproc). Unit work `taskset -c 2,3 nice -n 19`; builds, e2e and the whole unit suite under
`flock /dev/shm/b1/heavy.lock`; e2e `taskset -c 0,1` (2 CPUs) unless a run says 4 CPUs (`taskset -c 0-3`),
retries 0, `ORDO_PRERENDER=on`, hub without LibreOffice unless stated. Times are UTC from `date -u` (2026-12-06).

## 1. O32 (Q159): the 3840 timing arms report-only on every CPU count and hub

- c8af58c `e2e/reportonly.ts`: `reportOnlyFor` returns one reason, `O32_REASON`, for J, K, L and N at 3840 whatever
  the hub and CPU count; Q108/Q114's LibreOffice-hub branch and O27's 4-CPU branch are gone (O32 replaces both).
  `mainAt3840(arm)` prints main 4c712d2's counts from notes/Answers7.md section 2 (J 0/30 x3, K 0/25 x3, L's six
  windows, the hooked windows not run on main, N not measured on main).
  - Red first (reportonly.test.ts written first): `× reportOnlyFor > O32 (Q159): J, K, L and N at 3840 are
    report-only on every CPU count and hub, and nothing else at any size → J lo=false cpus=1 "3840x2160": expected
    false to be true`, and the mainAt3840 case (`expected 'arm N at 3840: not measured on main (…' to contain 'not
    measured on main (no bitmap count…'`): `Tests 2 failed | 8 passed (10)`; green after: `10 passed`.
  - Mutations: o32 (new: the old LibreOffice-only shape) `o32 run 1 1/10 red, 1/10 failed, every Expect matched`;
    e12 re-cut (every arm report-only at 3840) `e12 run 1 1/10 red`; o27 removed (its rule no longer exists).
- dd57bac `e2e/prerender-arms.ts`: the Q153 arms from notes/Answers7-q153-arms.patch.txt, committed. J, K and L go
  through `gateArm`, whose verdict lines are the counts (`arm J 3840: 13/30 lost (13 late)`, per window for L with
  the off side's count), the failures and, at 3840, main's line. Arm N is split: a blocking gate `arm N[ 3840]
  memory` (every GO received and drawn, bitmap balance, rings at most half full, memory ceiling and growth) and a
  timing gate `arm N[ 3840] timing` (lost GOs; report-only at 3840, blocking at 1080). Seen in every run:
  `arm J 3840: REPORT-ONLY (O32 (Q159): 3840 timing, ...): fail` followed by the counts and main's line.
- The PR draft (release-notes-draft.md, a9d039d) has a section 'Known regression: 3840 timing' with
  the J/K gap against main on 2 CPUs; nothing is decoded above 1920 (Q110.c stands).

## 2. O33 (Q160): the 3840 memory ceiling is 800 MB

- 20cc6be: `picture-contract.ts` MEMORY_CEILING_1080_MB 680 (unchanged), MEMORY_CEILING_3840_MB 800,
  `memoryCeilingMb(w, h)`; design/29's constants block lists both; ADR 0017 lists O32 and O33, states the 3840
  figure and the known 3840 timing regression. Arm N takes its ceiling from `memoryCeilingMb` (the
  `ARM_N_CEILING_MB` environment override is gone: a bound is not set from outside).
  - Red first (bounds.test.ts first): `× the owner-pinned values are the decided ones → expected undefined to be 680`
    and `× ADR 0017 lists the answers to Q159 and Q160 (O32, O33) and the 3840 memory ceiling → O32: expected '#
    ADR 0017: B1 picture chain ("Pictur…' to match /\| O32\b/` (2 failed | 11 passed); after the constants, `×
    design/29's constants block lists every constant ... expected [ 'ADMIT_WINDOW_MIN_MS', …(22) ] to deeply equal
    [ …(24) ]`; green after the docs: 13 passed. m21b re-cut for the re-formatted table (`m21b run 1 1/13 red`).
  - Mutation o33 (the 3840 ceiling left at 680): `o33 run 1 1/13 red` (bounds) and `o33 run 2 1/1 red, every
    Expect matched` (arm N 3840 on 2 CPUs, 21:00-21:12Z: `arm N 3840: memory 33 samples, ... max 855.5 MB ...:
    FAIL (max 855.5 MB > ceiling 680.0 MB)`, `Error: arm N 3840 memory: FAIL (fail)`). Its clean baseline in the
    same call passed (max 781.5 MB).

## 3. The 3840 arms, counts (lost/GOs, all lost J/K/N GOs late)

| run                         | J     | J hook | K     | K hook | L w0-w2 pictures (off) | L hook (off) | N lost  | N max PSS | N memory |
| --------------------------- | ----- | ------ | ----- | ------ | ---------------------- | ------------ | ------- | --------- | -------- |
| 2 CPU r1 20:14-20:23Z       | 13/30 | 1/30   | 11/25 | 3/25   | 5,6,5 (2,2,3)          | 9/13 (3)     | 53/222  | 783.4 MB  | pass     |
| 2 CPU r2 20:23-20:32Z       | 9/30  | 2/30   | 8/25  | 3/25   | 2,2,3 (3,4,4)          | 10/13 (1)    | 78/222  | 742.0 MB  | pass     |
| 2 CPU r3 20:32-20:41Z       | 7/30  | 2/30   | 10/25 | 3/25   | 6,0,1 (1,3,3)          | 11/13 (1)    | 51/222  | 876.0 MB  | FAIL     |
| 4 CPU r1 20:41-20:50Z       | 3/30  | 0/30   | 3/25  | 7/25   | 2,1,6 (3,2,5)          | 12/13 (2)    | 50/222  | 866.3 MB  | FAIL     |
| LO hub r1 20:50-20:59Z      | 16/30 | 6/30   | 11/25 | 3/25   | 5,4,4 (2,3,2)          | 11/13 (3)    | 84/222  | 828.0 MB  | FAIL     |
| 2 CPU, fb2b9ec 22:46-22:55Z | 16/30 | 4/30   | 11/25 | 2/25   | 0,8,5 (2,2,3)          | 12/13 (1)    | 66/222  | 871.7 MB  | FAIL     |
| N alone (o33 baseline)      | -     | -      | -     | -      | -                      | -            | 104/222 | 781.5 MB  | pass     |
| N alone (o33 mutant, 680)   | -     | -      | -     | -      | -                      | -            | -       | 855.5 MB  | (mutant) |

Main 4c712d2 (Answers7, 2 CPUs, 3 runs): J 0/30 x3, K 0/25 x3, L pictures 1-5/13 and off 1-4/13 a window, hooked
windows and N not run. J, K, L and N's timing gates printed REPORT-ONLY in every run; J, K and L passed (report-only)
in every run.

## 4. Arm N at 3840 against 800 MB: over the ceiling in 5 of 8 runs (step stops and asks, Q161)

The task asked for 3 runs on 2 CPUs, 1 on 4 CPUs and 1 on the LibreOffice hub, all under 800. They were not: max
783.4, 742.0, 876.0 (2 CPUs), 866.3 (4 CPUs), 828.0 (LibreOffice hub); arm N alone 781.5 and 855.5; after the
Q2 fix (fb2b9ec, 2 CPUs) 871.7. Before O28 the
same arm measured 632-645 MB, with O28 in Answers7 733-766 MB. Bitmap balance held in every run (`balanced`, render
held 3 at the end); the rings never wrapped; no verdict, no respawn.

Where it goes (a /proc sampler of my own, every 10 s, per process type, during the LO-hub run and the o33 runs):
the output page's renderer process (its render and asset workers) moves between about 410 and 560 MB in steps of
about 30 MB (one 3840x2160 bitmap is 33 MB), the GPU process between 96 and 176 MB; in the LO-hub run the renderer
stepped from about 450 to 520-560 MB at 20:57:27Z and stayed there. The arm's figure is the maximum of 33 samples of
the summed PSS, so a sample taken while one scale has two 3840 bitmaps alive (the scaled one and the shown one, plus
the reused scaling canvas) counts; the late medians were 705-860 MB.

Experiment (not committed, worktree Answers8-exp): the scaler drawing on a fresh OffscreenCanvas per scale instead of
the reused one: 890.8 MB in its first run (21:14-21:20Z), worse; stopped after one run.

Nothing was loosened. By O28's rule (the budget exceeded: stop and ask) this is asked as Q161 (blocking for the
merge: arm N 3840's blocking memory gate fails about half the runs at the head).

## 5. The two Answers7 flakes, each alone 10x

### 5.1 Arm Q2's 3840 window: 2 of 10 at the head before 084e3c2, a head fault, fixed

Runs 21:20-21:25Z (each `-g "arm Q2:"` alone): q2 runs 2 and 7 failed 'the 3840 window showed the old picture
before the edit' (2/10). A debug build (worktree Answers8-exp, every trace record of the window printed, not
committed) failed the same way at once (21:40Z). The trace of GO 10 on the 3840 window: its picture armed earlier
was let go during cue 9's fade, so GO 10 showed its live-drawn slide (Q148) at +8 ms with a fade and sent the live
picture job; the link armed cue 11 at +8; GO 10's picture was held at +260 (queued: the fade still ran), and cue
11's armed picture, held at +310, replaced it in the queue (the queue keeps the latest offer): `gone` at +308, before
the link's flipCue reached the render worker; the link flipped the live-drawn slide again (+358) and the picture
never showed. At 1920 the picture lands before the next cue's arm, so the order hides it.

Fix (084e3c2, red first): CueFlips gives a picture of the live cue (the newest flipCue answered 'ok') the layer's hold
when no pending flip owns it, until the link flips it (its own hold then), a newer GO's expectFlip or a plain GO
(`baseFlip`) drops it; the next cue's armed picture arriving meanwhile is let go ('refused'), as the stacks already do
for a protected queue. Red: `× ... the live cue's late picture is not evicted by the next cue's arm before the link
flips it (Q119; arm Q2 at 3840) → the live cue's picture was evicted by the next cue's arm: expected [ Array(1) ] to
deeply equal []` and `× a late picture's protection ends ... → expected '' to be 'P10'` (2 failed | 35 passed);
green 37. Mutation q2l: `q2l run 1 2/37 red, 2/37 failed, every Expect matched`.

After the fix (fb2b9ec's build, 22:11-22:16Z), arm Q2 alone 10 times: 10 passed. In the PR jobs before the fix
the LibreOffice hub's Q2 failed once more the same way (prlo 2, 21:46-21:51Z, 'the 3840 window showed the old
picture before the edit'); after the fix 0 in 6 PR-job runs (section 7). Not touched: the first eviction in the
trace (the armed picture let go during the previous cue's fade because the queue held the protected live-drawn
slide) is the stacks' recorded rule; the link sends the picture again at the GO.

The second debug run (21:46Z) failed on a different form, `O11 arm Q2 1920` (a warm beat gap on the 1920 window);
it ran while my unit tests ran on CPUs 2 and 3. Counted, not attributed.

### 5.2 The LibreOffice-hub stand-in arm: 1 of 10, a different form

Runs 21:25-21:30Z (`e2e/prerender-lo.spec.ts -g "stand-in: prepared cues"` alone, 2 CPUs): 9 passed, run 9 failed on
`O11 standin-prepared: longest beat gap warm 203.5 ms (gen 0) ... limit 160 ms at 1920x1080; no fault injected`
('a warm beat gap of 203.5 ms (limit 160 ms) with no fault injected, not one one-turn draw'), the gap ending at a
picture decode slice and its job end. Answers7's failure of this arm was a give-up on the window's first GO; that
form did not recur in 10. Not reproducible enough to read its cause (1/10); reported.

## 6. m17: red on arm Q's pixel

`pnpm mutate m17 --run` (21:12-21:14Z, its Build line): `m17 run 1 2/7 red` (scaler unit cases) and `m17 run 2 1/1
red, every Expect matched` on arm Q's pixel: `arm Q: flips [["picture",60]] ...`, `arm Q: pixel at 90 %
{"r":0,"g":0,"b":0}, the picture's [65,90,150], distance 150`, `Error: the picture's colour at 90 % of the canvas`.
The clean baseline in the same call passed (distance 0). Answers7's two red runs were on 'the 1920 picture flipped'
(the armed picture let go before the GO, the form arm Q's own comment records); this run flipped the picture and
failed on the pixel, so m17's red reason is the pixel check.

## 7. PR-job picture arms, 3 runs a hub

Without LibreOffice `e2e/prerender.spec.ts --grep-invert @nightly` (21 tests), with LibreOffice
`e2e/prerender-lo.spec.ts --grep-invert "arm [EJKLN]"` (20 tests), 2 CPUs, retries 0, alternating.

| build                    | no LO r1               | LO r1                  | no LO r2               | LO r2                                      | no LO r3               | LO r3                  |
| ------------------------ | ---------------------- | ---------------------- | ---------------------- | ------------------------------------------ | ---------------------- | ---------------------- |
| before the fix (dd57bac) | 21 passed 21:29-21:35Z | 20 passed 21:35-21:40Z | 21 passed 21:40-21:45Z | 1 failed (Q2 3840), 19 passed 21:46-21:51Z | 21 passed 21:51-21:56Z | 20 passed 21:56-22:01Z |
| after the fix (fb2b9ec)  | 21 passed 22:16-22:21Z | 20 passed 22:21-22:26Z | 21 passed 22:26-22:31Z | 20 passed 22:31-22:36Z                     | 21 passed 22:36-22:41Z | 20 passed 22:41-22:46Z |

## 8. Checks

- Typecheck 0 and `pnpm lint` (biome check) 0 errors (31 warnings, as before) at fb2b9ec's tree.
- Renderer, output, e2e and tools unit tests at fb2b9ec: 238 files, 3146 passed.
- Whole unit suite, ORDO_CI=1, alone under the heavy lock, `taskset -c 0-3`, at 084e3c2's tree 22:01-22:09Z: 4 failed
  (626 files, 7942 passed, 1 skipped): ab8, m24 and m2b no longer applied to cue-flip.ts (re-cut in fb2b9ec: ab8 and
  m2b `red as expected`, m24 below), and apps/hub review2 item 6, the O18 load-sensitive test, which passed when
  re-run once alone under the lock (22:10-22:11Z, 15 passed).
- Whole unit suite again at fb2b9ec, 22:57-23:05Z: 1 failed (626 files, 7945 passed, 1 skipped): apps/hub
  pptx-rasters-import.test.ts 'M-SR8 words arm' (`putBack: 1, stored: 0` where 1 picture stored is expected: the
  hub's own Chromium put the picture back); hub code is untouched by this step and the test passed in the 22:01Z run;
  re-run alone under the lock 23:05Z: 8 passed. A third whole run at fb2b9ec,
  23:06-23:14Z, alone under the lock: 626 files, 7946 passed, 1 skipped, 0 failed.
- m24 (e2e, re-cut) at fb2b9ec, 22:56-22:57Z: `m24 run 1 1/1 red, 1/1 failed, every Expect matched` (Q125 jump).

## 9. Open

- Q161 (asked, blocking): arm N at 3840 over O33's 800 MB in 5 of 8 runs at the head (section 4). Nothing loosened.
- The LibreOffice-hub stand-in arm: 1 of 10 on a warm beat gap of 203.5 ms (a different form from Answers7's give-up),
  not attributed (section 5.2). Arm Q2's 1920 window: one O11 warm gap in a debug run, not attributed.
- Unchanged from Answers7: performance-5 (WebGPU stand-in pre-upload; no GPU here), performance-6, the critic's
  LO-hub timing measurements at 2 CPUs, arm N on main (no bitmap counters there). The WebGPU arm L is not run.
