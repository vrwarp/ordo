# Answers19: O58 (a forced stand-in window in arms J and K) and O59 (a Chrome-trace switch) (2026-12-09/10)

Worktree /home/user/wt/Answers19, branch b1r/Answers19, from origin/claude/gallant-cray-w126y8 at 0beed1e (the plan's
O58-O60). A container restart at about 23:25Z on 2026-12-09 stopped the first attempt with 120a6e3 pushed and
127308d committed; this continuation kept both and went on from them. APP_VERSION unchanged (0.12.5).

Commits: 30ce95f (the window and the switch), a53a868, 31725cf, 1d80f80, e025056 (the window's rule, from its first
runs), 120a6e3 (mutation a19a and its plan row), 127308d, 10ec2b2, ca3dee6 (gf10a and gf10b in the window: tried, not
kept as Runs; below), and these notes.

## O58: the forced stand-in window

What runs (e2e/prerender-arms.ts): arms J and K (1920 and 3840) keep their plain and hooked windows unchanged and gain a
third window with the same script, `forcedHooks`: pictures held 200 ms at 'decode' (`FORCED_PICTURE_MS`) and every
fallback draw held 300 ms (`FORCED_FALLBACK_MS`, test-mode `fallbackDelay`, which reports progress each slice so the
watchdog never calls it hung). Neither can flip before the 150 ms give-up, so a GO whose content was not already held
at the GO shows its live stand-in at the give-up: the path GateFix10 changed. `judgeForced` judges the window as the
hooked one (`judgeScripted(..., true)`: the same 183.3 ms bound, none lost, none superseded, a stand-in never the end
state, the rank) and adds `standInPathMisses` (e2e/flipring.ts): every GO's first flip must be its stand-in. Arm J
allows no exception. Arm K's revisits and +1 steps show content the renderer already holds at the GO (no hook reaches
it): such a GO is counted apart ("held content first") only if that content is on screen before its give-up fired and
it is not a slide the link drew for the GO (a fallback send); anything else first is a miss.

Why the values (RECONSTRUCTION, in the code comments): the first form held pictures 150 ms (JK_DECODE_MS, the hooked
window's), which equals the give-up; a picture in the decode cache was then held to about +152 and flipped instead of
the stand-in (a19a's first baseline, arm J GO 28 cue 10, "first flip picture +168.5 ms"). 200 ms puts every picture
after the give-up's stand-in flip; two holds in a row stay at the 400 ms hung limit.

### Red first (quoted)

Unit (e2e/flipring.test.ts, `standInPathMisses`), each shown red before its code, scratchpad a19/red-*.txt:

```
× standInPathMisses (O58, the forced stand-in window) > arm K: a GO whose picture was held at the GO must flip that picture first; the others the stand-in
× standInPathMisses (O58, the forced stand-in window) > arm K: a picture shown before its give-up is allowed; one shown after it, or a fallback, is a miss
× standInPathMisses (O58, the forced stand-in window) > arm K: content held at the GO and shown before its give-up is allowed; anything else first is a miss
      Tests  1 failed | 3 passed | 57 skipped (61)      (each)
```

The window's own check with the hold removed (mutation a19a, plan section 6 row; `pnpm mutate a19a --run`, 23:04Z):
`a19a  run 1  2/2  red, 2/2 failed, every Expect matched`; mutation reverted. From its run:

```
arm J forced: stand-in path on 0 of 30 GOs, held content first 0 (none allowed)
arm J forced: GO 0 cue 6 did not take the stand-in path (first flip fallback +21.6 ms)
... (all 30 GOs: the fallback first, +6.3 to +32.5 ms)
arm K forced: stand-in path on 0 of 25 GOs, held content first 3
arm K forced: GO 0 cue 3 did not take the stand-in path (first flip fallback +49.7 ms, a slide drawn for the GO)
```

Three earlier a19a attempts stopped with "baseline is not green" (the clean tree red): the 150 ms picture hold (above)
and arm K's held content at the GO (first a held picture at +2.7 to +20.4 ms on 7 GOs, "did not take the stand-in
path"; then LinkCore's held slide at +1.7 ms). Those are what a53a868, 1d80f80 and e025056 changed (the rule, never
the bound); each rule change was shown red first in the unit tests above.

### gf10a and gf10b in the forced window: they do not reliably reach it

Both were given a second Run on arms J and K (127308d) and run with `pnpm mutate <id> --run` (CHROMIUM_KEEP_GL_SWITCHES=1,
flock, taskset 0,1):

- gf10a, run A (23:11Z, the interrupted attempt): unit Run red, Expect matched; arm J forced red, arm K green, so
  "red for another reason: no failed test matches ... arm K". Arm J's failure:
  `arm J forced GO 28 cue 10: late (LOST), flip +245.3 ms (picture) ... 244.2 vs 183.3 ms FAIL` and
  `arm J forced: GO 28 cue 10 did not take the stand-in path (first flip picture +245.3 ms)`: the GateFix10 form.
- gf10a with arm J only (10ec2b2), run B (23:31-23:41Z): `gf10a  run 2  0/1  stayed GREEN` (arm J forced 30 of 30 stand-ins).
- gf10b (23:42Z): `gf10b  run 2  0/2  stayed GREEN` (J 30 of 30, K 25 of 25 GOs ok; K 20 stand-ins, 5 held first).

The forced window makes every GO take the stand-in path, but gf10a's refusal also needs the render worker busy when
the GO's goSeen, its stand-in and its expectFlip queue on two ports (GateFix10's diagnosis), and gf10b's needs the
stand-in before every message of its GO; no hook forces either. A Run that is red 1 time in 2 is not a gate Run, so
ca3dee6 keeps their unit Runs only and records these counts in the patch headers; plan section 6 rows gf10a and gf10b
(unit cases) still describe what runs. A render-busy test hook would make gf10a's race forcible; that is a test and
product-hook change, asked below.

### fx3 and plan section 6

fx3's Run (`-g "arm [JKL]: "`) selects the 1080 tests of arms J, K and L, which now include J's and K's forced windows
(the 3840 tests are "arm J 3840: ..." and do not match). Its row ("arms J and K late (hold); arm L lost") still
describes what runs. Section 6 has the a19a row; gf10a and gf10b rows unchanged (unit). Run at ca3dee6 to be sure
(`pnpm mutate fx3 --run`, 02:18-02:38Z, 2026-12-10): the clean-tree baseline passed arms J, K and L with the forced
windows (J forced 30 of 30 on the stand-in path, K forced 18 of 25 and 7 held first, none lost); with the mutation,
`fx3  run 1  3/3  red, 3/3 failed, every Expect matched`; the forced windows were also red
(`arm J forced: 30 GOs: 0 ok, ... 30 lost (30 late ...)`, `arm K forced: 25 GOs: 0 ok, ... 25 lost (24 late, 1
unseen ...)`).

### Runs of the new windows (1920, CHROMIUM_KEEP_GL_SWITCHES=1, flock /dev/shm/b1/heavy.lock, taskset -c 0,1)

Five runs of `-g "arm [JK]: "` at ca3dee6 (00:04-00:47Z, 2026-12-10), all passed (exit 0). Forced windows:

| run | arm J forced: GOs ok, stand-in path | J forced warm gap | arm K forced: GOs ok, stand-in path, held first | K forced warm gap |
| --- | ----------------------------------- | ----------------- | ----------------------------------------------- | ----------------- |
| 1   | 30 of 30; 30 of 30                  | 50.4 ms           | 25 of 25; 18, held first 7                      | 71.2 ms           |
| 2   | 30 of 30; 30 of 30                  | 56.7 ms           | 25 of 25; 18, held first 7                      | 48.6 ms           |
| 3   | 30 of 30; 30 of 30                  | 50.2 ms           | 25 of 25; 18, held first 7                      | 48.0 ms           |
| 4   | 30 of 30; 30 of 30                  | 50.3 ms           | 25 of 25; 19, held first 6                      | 52.1 ms           |
| 5   | 30 of 30; 30 of 30                  | 50.0 ms           | 25 of 25; 18, held first 7                      | 74.1 ms           |

Clean-tree baselines of the mutate runs at the window's final rule (a19a run 4, gf10a runs A and B, gf10b runs A and
B) and fx3's (below) add 6 arm J and 4 arm K forced windows, all passed. With the 20 traced arm J runs below, arm J's forced window ran
31 times at this rule: 930 GOs, every one on the stand-in path, none lost or late; arm K's 9 times, 225 GOs, none
lost or late, 18-20 on the stand-in path and the rest held first. In the 5 untraced runs the hooked window was in
stand-in mode in arm J once and arm K twice, and in 3 of the 20 traced arm J runs: the forced window is what makes the GateFix10 path run every time.

## O59: the Chrome-trace switch

`ARMS_CHROME_TRACE=<path prefix>` (e2e/prerender-arms.ts, documented at the switch): off by default, test-only. Each
window `runWindow` opens (arms J, K, L) is recorded with `browser.startTracing` (started before the window's page opens,
so its fresh workers' start-up is in it; categories: toplevel, blink, devtools.timeline and its disabled-by-default
form, v8, v8.execute, v8.gc, gpu, cc, viz, sequence_manager, scheduler) into `<prefix>.<arm>.<n>.json`. It never
changes a verdict. A traced window is about 170 MB and has every renderer, worker and pool thread named (checked on
the first traced run: 801,608 events, 3 DedicatedWorker threads, 11 ThreadPoolForegroundWorker threads).

Arm J (1920) under the switch, `CHROMIUM_KEEP_GL_SWITCHES=1 ARMS_CHROME_TRACE=<scratch>/cur flock
/dev/shm/b1/heavy.lock taskset -c 0,1 pnpm -s exec playwright test e2e/prerender.spec.ts --project=chromium
--retries=0 -g "arm J: "`, looped until a window showed a warm beat gap of 160 ms or more or 60 windows passed
(00:46-02:19Z, 2026-12-10; the loop was stopped by the tool's 2 h limit during run 19 and resumed; the cut run is
not counted).

**Not caught: 60 windows in 20 runs, all passed (exit 0); no window had a warm gap of 160 ms or more.**

| window | n   | warm gap max | warm gap median | fresh gap max |
| ------ | --- | ------------ | --------------- | ------------- |
| plain  | 20  | 141.5 ms     | 78.8 ms         | 174.1 ms      |
| hook   | 20  | 77.0 ms      | 56.9 ms         | 36.0 ms       |
| forced | 20  | 85.7 ms      | 51.4 ms         | 35.9 ms       |

(The 174.1 ms fresh gap, run 1, is in the fresh grace, as Q145 scales it; it is not run 6's form, which was warm.)
With the 5 untraced runs above, 75 arm J windows at this head, none with run 6's form; GateFix10 put its rate at
about 1 in 90 plain windows, so 25 plain windows here is not evidence that it is gone. Traces of passing runs were
deleted (170 MB each). Nothing was changed in code for O59 beyond the switch; nothing loosened, skipped or voided.
The PR draft's 'Decided by CI' section is not changed (nothing was found outside our code).

## Checks

- Typecheck 0, `pnpm -s lint` (biome check .) 0 errors, e2e and tools unit tests (66 files, 942 tests) at ca3dee6
  before its push.
- Whole unit suite under the heavy lock at ca3dee6 (00:04-00:19Z, 2026-12-10): 632 of 633 files, 8072 tests passed,
  1 skipped, 1 failed: packages/pptx-scene/src/smartart.test.ts M6 "leaves SmartArt to LibreOffice past the drawings a
  deck may read" (5562 ms against its 5 s bound; the O18/O57 test, not in a package this step touched). Re-run alone
  under the lock once (00:27Z): 20 of 20 passed (3572 ms).
- Whole unit suite under the heavy lock at ca3dee6 with these notes (02:38-02:45Z, 2026-12-10; no code changed after
  added): 633 of 633 files, 8073 tests passed, 1 skipped.
- `pnpm mutate`: a19a red (above); gf10a, gf10b unit Runs red, every Expect matched (both runs); fx3 red.

## Open items

None of this step's plan items are left (O58 and O59 are built and run; O60, epoch 11, is the gate's).

## Asks of the owner

Non-blocking:

1. gf10a's race (a GO's stand-in before its expectFlip, the render worker busy) is reached by the forced window only
   by chance (1 of 2 mutant runs); gf10b's not at all. A test-mode hook that keeps the render worker busy for a few ms
   after a GO would force it, so gf10a could gain an e2e Run. It is a new product test hook, so it is not added
   without the owner.
2. Run 6's O11 form was not caught in 60 traced arm J windows (20 plain). Its rate (about 1 in 90 plain windows) means
   it may still stop an epoch. Should the gate run its arm J/K windows with ARMS_CHROME_TRACE set (it costs CPU on
   the pinned cores, so a traced run is evidence, not a timing baseline), or keep hunting it outside the gate?
