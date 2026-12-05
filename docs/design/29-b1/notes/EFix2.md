# EFix2 notes: Q144 base silence 160 ms, Q145 scaled fresh grace, the arm reruns (2026-12-05, 16:21Z-18:00Z)

Worktree /home/user/wt/EFix2, branch b1r/EFix2, new from origin/claude/gallant-cray-w126y8 1094349 (nothing to
stash). Read: the plan with every owner-answer section (fifth batch: Q144, Q145, O19), O1-O19, the EFix notes (F9,
F10). Timed runs: heavy lock per run, `taskset -c 0,1`, not niced, retries 0, ORDO_PRERENDER=on; unlocked work on
CPUs 2,3 at nice 19. Logs in the scratchpad (ef2/, ef2/runs/).

## 1. What changed

### Q144: HEARTBEAT_MISS_MS 160

- picture-contract.ts: `HEARTBEAT_MISS_MS = 160`. `silentLimitMs(w, h)` = 160 x max(1, w x h / (1920 x 1080)), capped
  at 400: 1920x1080 160 ms, 2560x1440 284.4 ms, 3840x2160 400 ms. O11's warm-gap rule (`o11WarmLimit`) is the same
  function, so the arms judge 1920 windows at 160.
- design/29 b1:chain item 4, docs/b1-contracts.md (table row, D6, the scaled-limit paragraph), bounds.test.ts (the
  pinned value, the chain text, the contracts text with 284.4), comments in watchdog.ts, picture-link.ts,
  armhelpers.ts and prerender-arms.ts that said 120. The plan's section 6: m21 names the watchdog's 160/400 and the
  fresh grace; rows ef17-ef22 added.

### Q145: the fresh grace scales with the window

- `freshSilentLimitMs(w, h)` = FRESH_SILENT_MS (400) x max(1, w x h / (1920 x 1080)), not capped: 1920x1080 400 ms,
  2560x1440 711.1 ms, 3840x2160 1600 ms. The watchdog state carries `freshMs` beside `silentMs` (kept across `watch`,
  i.e. across generations); `initial(gen, silentMs, freshMs)`; PictureLink takes `freshMs` from its deps; LinkCore
  passes `freshSilentLimitMs(width, height)` of its canvas. It holds until the generation's first job ends, as Q139.
- HUNG and the grace: a fresh 3840 generation whose long first draw is a STARTED live job was still killed at 400 ms
  by HUNG (no beat and no progress), so Q145 did nothing for the case it was given for (red: the picture-link Q145
  case, `{"why":"hung","fresh":true,"mono":410}`). O4 defines HUNG as "beats but no progress": the watchdog now judges
  HUNG only while the generation beats within its warm limit (`silentFor < silentMs`); a thread away longer is in one
  long turn and SILENT alone judges it (the fresh grace on a fresh generation; on a warm one SILENT's limit is reached
  first anyway, so warm behaviour is unchanged). HUNG's 400 ms is unchanged. Stated in design/29 item 4 and
  b1-contracts.md. See ask A1.

### The arms: no fault-free verdict or respawn

- `watchdogVerdicts(trace)` (armhelpers.ts) lists every 'stall' and 'respawn' record of a run. gapCheck prints it for
  every arm and, in a run with no fault injected, fails the arm on any (the task: no fault-free respawn; O15, Q145).
  `verdictContext` (split out of noVerdict) prints the link's records in the 1.5 s before the verdict (ARMS_DUMP
  writes the whole snap).

## 2. Red first (quoted)

| case                                     | red (before the fix)                                                                       |
| ---------------------------------------- | ------------------------------------------------------------------------------------------ |
| watchdog Q144 160 / 159                  | `expected 120 to be 160`                                                                   |
| watchdog Q143, Q144 scaled limit         | `expected 213.33333333333331 to be close to 284.44444444444446`                            |
| watchdog 2560 window (284.4)             | `expected 'silent' to be 'ok'`                                                             |
| watchdog Q145 x2                         | `TypeError: (0 , freshSilentLimitMs) is not a function`                                    |
| watchdog O15 / Q139 first job end        | `expected 'silent' to be 'ok'` (the 120 base)                                              |
| watchdog Q145 with O4 (HUNG needs beats) | `expected 'hung' to be 'ok'`                                                               |
| picture-link Q145 x2 (fake, real sides)  | `TypeError: (0 , freshSilentLimitMs) is not a function`, then `expected [ 3 ] to deeply equal []` (HUNG at 410, fresh) |
| link-core Q145 (wiring)                  | `expected [ { t: 'restartWorker', …(3) } ] to deeply equal []`                             |
| bounds x3                                | `expected 120 to be 160`; `freshSilentLimitMs is not a function`; `expected '213.3' to be '284.4'` |
| armhelpers Q144                          | `expected 120 to be 160`                                                                   |
| armhelpers watchdogVerdicts (ef22)       | `expected [ [ 'stall', 'hung', 1, false, 5 ] ] to deeply equal [ …(3) ]`                    |

14 failed of 210 in the first red run (watchdog, bounds, picture-link, link-core, armhelpers), before any code change.

## 3. Mutation rows of this step (`pnpm mutate <id> --run`, each red with every Expect matched)

| id   | rule broken                                                 | red        |
| ---- | ----------------------------------------------------------- | ---------- |
| ef17 | HEARTBEAT_MISS_MS back at 120 (Q144)                        | 11/41      |
| ef18 | the watchdog judges a fresh generation at 400 at any size   | 4/124      |
| ef19 | LinkCore passes the 1080 fresh grace                        | 1/75       |
| ef20 | the fresh grace capped at 400                               | 6/36       |
| ef21 | HUNG judged while the thread is silent (O4)                 | 3/124      |
| ef22 | the arms' check sees only warm stall verdicts               | 1/6        |

Re-cut on changed lines (same rule each; Expect lines renamed where a test title changed), each re-run red: c1l 2/29,
c1m 9/29, c1o 1/29, c1p 1/29, c1s 1/29, ef1 4/124, ef2 1/75, ef3 6/36, ef4 1/5, f24 3/7, f29 1/7, jf2 6/124, m11
(e2e, Build, lock, 17:43Z-17:45Z) 2/3 (stall S2 and S3, "respawns in 5 s"). Expect lines renamed only: jf1 (re-run
red, 2/95).

## 4. Runs (heavy lock, `taskset -c 0,1`, retries 0, ORDO_PRERENDER=on; w = longest warm beat gap, f = fresh)

### Arm Q2 and S7c (task item 3)

- Arm Q2, LibreOffice hub, 10 runs 16:54Z-16:58Z: 9 green, 1 red. 1920 window: w 50.5-104.7 ms (limit 160), no
  verdict in 10/10. 3840 window: w 79.5-275.2 ms, f 65.2-382.6 ms (no fresh respawn: Q145); run 3 red on a WARM
  HUNG verdict and respawn at cue 10 (`["stall","hung",0,false,10]`), 2 ms after the render side held the live
  picture.
- Arm Q2, hub without LibreOffice, 5 runs 16:58Z-17:00Z: 3 green, 2 red. 1920: w 57.7-121.1 ms, no verdict. 3840:
  run 1 a warm beat gap of 602.9 ms (limit 400) and a SILENT respawn at cue 10; run 2 a warm HUNG respawn at cue 10.
- S7c, hub without LibreOffice, 5 runs 17:00Z-17:01Z: 5/5 green; w 44-96.7 ms, f 40.1-117.9 ms, no verdict, no respawn.
- Arm Q2 again with the records dumped, 6 per hub alternating, 17:01Z-17:06Z: 10/12 green. 1920: w 54.3-152.4 ms, no
  verdict. 3840: 2 red (no-LO run 1, LO run 2) on a warm SILENT respawn at cue 10. Finding F12 reads the dumps.
- In the PR sets below, Q2: 5/6 green; LO run 3 red on a warm SILENT respawn of the 1920 window at cue 10.
- Totals for arm Q2 (33 runs): the 1920 window's warm gaps 50.5-152.4 ms, all inside 160 (F9 closed by Q144);
  fault-free respawns in 7 of 33 runs (3840 window 6, 1920 window 1), all at cue 10's live picture, none fresh.
  Not green; not loosened.

### The PR-job picture arms (20 untagged on the no-LO hub; their 19 counterparts on the LO hub), 3 runs a hub

| run | hub   | window (Z)  | result                                                                           |
| --- | ----- | ----------- | -------------------------------------------------------------------------------- |
| 1   | no LO | 17:08-17:13 | 20 passed                                                                        |
| 1   | LO    | 17:13-17:18 | 19 passed                                                                        |
| 2   | no LO | 17:21-17:26 | 20 passed                                                                        |
| 2   | LO    | 17:26-17:31 | 19 passed                                                                        |
| 3   | no LO | 17:31-17:36 | 20 passed                                                                        |
| 3   | LO    | 17:36-17:41 | 18 passed, Q2 failed: the 1920 window's warm SILENT respawn at cue 10 (F12)      |

Warm gaps in the PR sets: 1920 windows with no fault at most 138.5 ms (arm I, LO run 2); arm Q
(3840) w 49.4-123.3 ms, f 77.8-277.3 ms, no verdict; arm Q2 3840 f up to 430.3 ms (no-LO run 1) without a respawn
(Q145's grace at work; it was a respawn at 400 before). The stall arms S2/S3 respawn as designed (fault injected).

### Arm K (O15)

- No LO 17:41Z green (no verdict). LO 17:42Z red, then 3 more LO runs 17:46Z-17:49Z: 2 green, 1 red. Both reds are
  the hooked half's GO 13 (cue 4), the picture flipped at +201.5 / +187.6 ms over the 183.3 ms bound, no stand-in,
  no watchdog verdict (finding F13). The unhooked half: 25/25 ok in all 4.

## 5. Checks and pushes

- Push 1 16:52Z (de37cfd): typecheck 0, biome check 0 errors, vitest apps/output + packages/renderer + e2e + tools
  3035 passed (16:48Z-16:52Z, lock). Push 2 17:17Z (f173caf): the same, 3037 passed (17:13Z-17:17Z).
- An unlocked first run of those suites (16:3xZ, my error: it held browser tests and ran beside nothing heavy of mine
  but without the lock) failed the L2 browser case once; under the lock it passed (16:39Z, verdicts as designed:
  hang SILENT at 425.6 ms, never-settles HUNG at 426.8 ms).
- Whole suite at f173caf (O18: lock held, nothing else heavy, `taskset -c 0-3`, 17:48Z-17:57Z): typecheck 0; biome
  lint 0 errors; `pnpm test` 624 files: 7832 passed, 1 skipped, 1 failed: apps/hub review2 item 6 (30 s timeout).
  Re-run alone under the lock twice (17:57Z, 17:58Z): red both times (29.2 s); the same test at the previous head
  28263e5 in /home/user/wt/EFix, alone under the lock (17:59Z): red the same way (28.9 s). apps/hub and packages/
  are unchanged since 28263e5. Reported as O18's load-sensitive item 6, not changed, not loosened.

## 6. Findings (for the orchestrator)

- F12 (fault-free respawns at cue 10's live picture): 7 of 33 arm Q2 runs, both hubs, mostly the 3840 window. The
  dumps show the asset worker turning but its messages reaching the link late: no-LO dump run 1, the live picture's
  decode slice ran 128978.4-129073.9 (worker clock) and the armed one ended at 129103.7, yet the link received
  both, with the job end and a burst of beats (largest gap 60.1 ms), only at 129446.7, 1.4 ms after it judged SILENT
  at 129445.3 (434.9 ms after the last beat it had received). LO dump run 2: a beat received 0.3 ms before the
  SILENT verdict carried a 93.4 ms gap, the next messages 20-30 ms after it. The HUNG verdicts sit 2 ms after the
  render side held the picture (the asset worker's progress for it not yet received). The link judges on the beat's
  own `at` (by design: never on its receipt), so a delivery delay of 160-430 ms between the asset and link workers
  under load reads as a silent worker. One case (no-LO Q2 run 1) was a real 602.9 ms gap between beat stamps.
  Not fixed: the options change the contract (judge a verdict only after a reply to a ping on the asset port; or
  measure silence from the later of the beat's `at` and its receipt; or count a message burst as a lag and defer
  until the port is drained). Asked (A2).
- F13: arm K on the LibreOffice hub, hooked half, GO 13 cue 4: picture flipped at +201.5 / +187.6 ms (bound 183.3), in
  2 of 4 runs; no watchdog verdict, no stand-in. EFix had it green once per hub. Not investigated in this step.
- F9 closed: under Q144 the 1920 window's warm gaps stayed inside 160 ms in all 33 Q2 runs (max 152.4 ms) and in
  every PR-set arm with no fault.
- F10 closed for fresh windows: no fresh respawn in any run (3840 fresh gaps up to 430.3 ms).

## 7. Open (plan items of this step not done)

- Arm Q2 with no fault-free respawn on either hub: not reached (F12, 7 of 33 runs; asked, A2).
- Arm K green on the LibreOffice hub: 2 of 4 (F13).
- ab44-ab47 Expect lines: need a WebGPU-capable runner (unchanged).
