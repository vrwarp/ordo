# EFix3 notes: Q146 ping before a watchdog verdict acts, Q147 one-turn draw gaps, the arm reruns (2026-12-05, 20:15Z-22:00Z)

Worktree /home/user/wt/EFix3, branch b1r/EFix3, new from origin/claude/gallant-cray-w126y8 163ed1b (nothing to stash).
Read: the plan with every owner-answer section (sixth batch: Q146, Q147, O20), O1-O20, the EFix2 notes (F12, F14).
Timed runs: heavy lock per run, `taskset -c 0,1`, not niced, retries 0, ORDO_PRERENDER=on; unlocked work on CPUs 2,3
at nice 19. Logs in the scratchpad (ef3/, ef3/runs/).

## 1. What changed

### Q146: a ping before a verdict acts

- Contract (packages/renderer picture-contract.ts, messages.ts comments): ToAsset `{t:'ping', gen, seq}`; FromAsset
  `AssetPong` `{t:'pong', gen, seq, at, running: [{key, job, role, lastWorkAt}]}` (the queue's started, not-ended
  jobs and each one's last progress: start, slice end, read or decode settle). Exhaustive handlers: asset.worker.ts
  `case 'ping'` (answered at the worker's turn), link-core.ts `case 'pong'` -> `PictureClient.onPong`;
  messages.types.test.ts lists both tags. Fakes: FakeAssetSide and RealAssetSide answer at the thread's next turn
  (not while a slice or stall holds it); the shared suite has two pong cases (both sides).
- picture-decode.ts: `Entry.workAt` (start, `progress(key)`), `ping(gen, seq)`.
- watchdog.ts (pure): `judge` still gives the verdict; new state `ping` (PingWait) and `quietFrom`; events 'ping',
  'heard', 'pong', 'pingEnd'; `pingOutcome(s, now)`: SILENT is cancelled by any message of the generation
  ('heard': beat, pong, span, slice, report); HUNG only by progress of a live job (liveWork, a counted job's stop,
  liveEnd, a rising `liveWork`), by no counted job any more, or by a pong naming a counted live job with
  `at - lastWorkAt < JOB_HARD_LIMIT_MS` (that progress then restarts the HUNG clock); 'void' with no live job;
  'confirmed' after PING_CONFIRM_MS (400) else 'wait'. After a cancelled SILENT ping the silence counts from the
  cancel at the earliest (`quietFrom`), so one non-beat message cannot start a ping loop.
- picture-link.ts: a verdict posts the ping and arms a PING_CONFIRM_MS timer; every asset message of the current
  generation calls `heard` then `pingCheck` (a cancel ends the ping at once and the watchdog goes back to its
  cadence); at the timer: the lag deferral as before (one turn to read what queued), then `judge` again; still
  SILENT/HUNG -> 'confirmed': only now the 'stall' record, the stand-in flip (live cue not shown), the respawn or
  pictures off, and `judge`'s state (the budget) is taken, so the budget counts confirmed verdicts only. A verdict
  that no longer holds at the confirmation (e.g. a fresh generation now in one long turn, judged by its grace, O20)
  ends 'void'. A new generation ends a pending ping 'void'.
- Trace: kind 'ping', one record a ping at its outcome (`why`, `gen`, `outcome` cancelled|confirmed|void, `by`,
  `waitMs`; TRACE_REQUIRED ping: why, gen, outcome, waitMs). LINK_TRACE_PER_GO 28 -> 29 (29 x 6.67 x 333 x 2 =
  128,760 < 131,072, O9's ring unchanged).
- Constants: PING_CONFIRM_MS 400 (owner). Expected timings moved by the ping's 400 ms (the task allows +up to 400):
  WATCHDOG_STANDIN_MS 450 -> 850, WATCHDOG_E2E_LIMIT_MS 1000 -> 1400 (GO -> respawn in S2/S3),
  STALL_FULL_SLIDE_MS 2200 -> 2600 (2200 + PING_CONFIRM_MS). The stall arms' other asserts are unchanged.
- Docs: design/29 b1:chain item 4 (the ping sentence, Q147's sentence); docs/b1-contracts.md (D6, ping/pong in the
  message lists, the table rows, a "Ping before a verdict acts" and a "stand-in draw in one turn" paragraph, the trace
  kinds and fields, `onPong`); bounds.test.ts pins PING_CONFIRM_MS, 850, the derivation (STANDIN >= 400 + 400 +
  frame), both doc texts and 20 trace kinds.
- Unit tests whose timings Q146 moved (said so in each): picture-link 'a stalled asset worker' (respawn exactly
  PING_CONFIRM_MS after the ping, not before), 'Q139 fresh then warm' (warm block 600 ms: 160 + 400 < 600, judged at
  the grace it would not restart), 'Q143' (the 1080 window's verdict at 160 is pinged and cancelled by the draw's
  end; the 3840 window pings nothing), 'Q139 never beats again' (+400), 'gone for good' (+400); link-core Q143
  (tick 250 -> 650) and Q145 (700 -> 1100). L2 browser rig: a verdict posts a real ping to the real worker; asserts
  the 2 s hang and the never-settling decode are CONFIRMED (no pong / a pong with the job's stale progress).

### Q147: a warm gap that is one one-turn draw

- watchdog.ts: event 'draw' (a slide, fallback or stand-in span of the generation, worker clock, fed by the link
  from the span start/end); at a beat, a warm gap is "one one-turn draw" when the newest draw lies inside it and
  covers all of it but at most one beat period (HEARTBEAT_MS 40). State `maxGapWarmDrawMs`, `maxGapWarmBare`.
  Verdicts are unchanged.
- picture-link.ts traceGaps: a new warm maximum carries `drawMs` when explained; the longest warm gap without it
  (bare) gets its own records.
- e2e/armhelpers.ts: `beatGaps().bare`, `pingOutcomes`, `o11Judge(trace, res, faultFree)`: prints always; fails,
  with no fault injected, a bare warm gap at the window's limit or more, an explained one when a verdict was
  confirmed, and any confirmed verdict or respawn. A cancelled ping is printed, never failed. prerender-arms.ts
  gapCheck uses it.
- Limit of the rule: a gap that is the slide-draw turn INSIDE a sliced fallback (its span began before the gap)
  is not shown as one draw by the trace (no per-slice record of fallbacks) and stays bare. Not seen in any run here.

## 2. Red first (quoted; the first run 20:25Z, before any code change: 46 failed of 363 in 7 files)

| case                                                       | red                                                                                                                        |
| ---------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------- |
| watchdog Q146 x9, Q147 x3                                  | `TypeError: (0 , pingOutcome) is not a function`; `expected undefined to be 400`                                           |
| shared suite Q146 pong x2 (fake, real)                     | `expected [] to deeply equal [ { t: 'pong', gen: 2, seq: 3, …(2) } ]`                                                      |
| picture-link Q146 F12, HUNG x2, older pong, stalled (both) | `expected [ 3 ] to deeply equal []` (the restart at the verdict); `expected [] to have a length of 1 but got +0` (no ping) |
| picture-link Q147 (both)                                   | `TypeError: actual value must be number or bigint, received "undefined"` (no drawMs)                                       |
| picture-link Q139 never beats again, Q143 (both)           | `expected [ 4 ] to deeply equal []`; `expected [ 3 ] to deeply equal []`                                                   |
| link-core Q146, Q143                                       | `expected [ { t: 'restartWorker', …(3) } ] to deeply equal []`                                                             |
| bounds x5                                                  | `expected undefined to be 400`; `… to have a length of 20 but got 19`; the docs texts                                      |
| armhelpers Q147 x5, beatGaps x2                            | `TypeError: (0 , o11Judge) is not a function`; `… to deeply equal { …(3) }` (no `bare`)                                    |
| L2 browser (Q146 asserts)                                  | via ef29 (below): `pongs naming the hung job: expected 0 to be greater than 0`                                             |

## 3. Mutation rows of this step (`pnpm mutate <id> --learn`, then each red with every Expect matched)

| id   | rule broken                                                             | red       |
| ---- | ----------------------------------------------------------------------- | --------- |
| ef24 | the link acts on a verdict at once, before its ping is answered         | 16/183    |
| ef25 | a SILENT ping is cancelled only by a pong                               | 5/148     |
| ef26 | a HUNG ping is cancelled by any message (a beat)                        | 3/148     |
| ef27 | a pong cancels HUNG whatever the job's last progress                    | 3/148     |
| ef28 | the respawn budget counts pinged (cancelled) verdicts                   | 2/41      |
| ef29 | the asset worker never answers a ping (run 2: L2 browser, lock, 21:57Z) | 2/52; 2/2 |
| ef30 | a pong reports a job's start as its last progress, never a slice end    | 1/52      |
| ef31 | no warm gap is ever one one-turn draw                                   | 3/148     |
| ef32 | any draw explains a warm gap wherever it lies                           | 1/41      |
| ef33 | O11 no longer fails a bare warm gap over the limit                      | 1/11      |
| ef34 | link-core drops the pong                                                | 1/76      |
| ef35 | a cancelled SILENT ping leaves the silence where it was (ping loop)     | 1/41      |

A candidate ef36 (the confirmation timer at 0 ms instead of 400) stayed green and was dropped: an equivalent mutant
(`pingOutcome` itself waits until PING_CONFIRM_MS has passed since the post, so an early timer only re-arms).

Re-cut on changed lines (same rule each; ea54 placed by hand on onSlice's generation check, c1s on the new silence
line), each re-run red with every Expect matched (20:42Z-20:47Z): ab53 1/100, c1af 2/107, c1l 2/41, c1n 11/41,
c1p 1/41, c1s 1/41, ea54 2/107, ef1 4/148, ef18 4/148, ef20 6/49, ef5 5/148, f17 1/68, f33 1/68, f35 1/68, jf1
2/107, jf2 6/148, jf5 3/148, jf7 11/41; m11 (e2e, Build, lock, 21:08Z-21:10Z) 2/3 (stall S2 and S3, "respawns in
5 s").

## 4. Runs (heavy lock, `taskset -c 0,1`, retries 0, ORDO_PRERENDER=on; build 21:04Z at f1b996b)

### Stall arms S2-S4, 3 a hub (21:04Z-21:08Z): 6/6 green (18 tests)

- S2 (blocked after the GO): GO -> respawn 608-623 ms (limit 1400), stand-in at +165..185, full slide 767-902 ms
  (limit 2600). S3 (blocked at the GO): respawn 483-531 ms, full slide 654-818 ms. Every one a SILENT ping
  CONFIRMED after 400.4-408.9 ms, then one stall and one respawn. Before Q146 these respawns came about 400 ms
  earlier (the expected timings moved by the ping, as stated in section 1).
- S4: no ping, no verdict, no flip, no respawn (6/6).

### Arm Q2, 10 a hub (21:10Z-21:18Z, alternating): 20/20 green, ZERO confirmed verdicts, zero respawns

| hub   | window | warm gap (min-max) | bare max | fresh (min-max) | pings                                            |
| ----- | ------ | ------------------ | -------- | --------------- | ------------------------------------------------ |
| LO    | 1920   | 58.6-117.4         | 117.4    | 40.1-153.8      | none                                             |
| LO    | 3840   | 125.7-267.1        | 267.1    | 82.4-413.3      | 1: HUNG at cue 10, cancelled by progress, 2 ms   |
| no LO | 1920   | 60.3-122.3         | 122.3    | 38.4-150.8      | none                                             |
| no LO | 3840   | 112.1-217.2        | 217.2    | 36.5-581.5      | 1: HUNG at cue 10, cancelled by progress, 0.4 ms |

The two pings are F12 exactly (HUNG reached a few ms before the live picture's progress was delivered): before Q146
both were fault-free respawns; now each was cancelled by the delayed progress and nothing acted. No Q147 print was
needed (no warm gap reached its limit; F14 did not recur).

### PR-job picture arms, 3 a hub (20 untagged on the no-LO hub, their 19 counterparts on the LO hub)

| run | hub   | window (Z)  | result    |
| --- | ----- | ----------- | --------- |
| 1   | no LO | 21:18-21:23 | 20 passed |
| 1   | LO    | 21:23-21:28 | 19 passed |
| 2   | no LO | 21:28-21:33 | 20 passed |
| 2   | LO    | 21:33-21:38 | 19 passed |
| 3   | no LO | 21:38-21:42 | 20 passed |
| 3   | LO    | 21:42-21:47 | 19 passed |

Pings in these sets: the stall arms' 12 confirmed SILENT pings (400.5-409.2 ms) and one HUNG ping in arm Q2 3840
cancelled by progress after 17 ms; confirmed verdicts only in the stall arms (fault injected). Longest fault-free
warm gaps: 3840 windows up to 245.3 ms (limit 400); every 1920 window under 160.

## 5. Checks and pushes

- Push 1 21:04Z (f1b996b): typecheck 0, biome 0 errors, vitest apps/output + packages/renderer + e2e + tools 3085
  passed (lock, 20:51Z-20:53Z). (My first typecheck read at 20:37Z was wrong: `pnpm -s typecheck` printed nothing and
  I did not read its exit code; the messages.types and `enqueue` type errors were fixed into the feature commit
  before any push.)
- Whole suite (O18: lock held, nothing else heavy, `taskset -c 0-3`, 21:48Z-21:56Z) at c125f91 (ef29's L2 Run
  line on top of f1b996b; no code change): typecheck 0; biome lint 0 errors (31 warnings, as before); `pnpm test`
  624 files: 7881 passed, 1 skipped, 0 failed (apps/hub review2 item 6 passed this time).

## 6. Findings

- F12 (EFix2): fixed by Q146 as the owner decided. Over 20 Q2 runs and the 6 PR sets: 3 F12-type HUNG verdicts,
  every one cancelled by the late progress (0.4-17 ms after the ping), 0 confirmed.
- F14: not seen (1920 warm gaps at most 122.3 ms). Q147's print path is unit-tested (armhelpers, picture-link) but
  was not exercised by a real run.
- Reading of Q146 recorded here (no ask): "a pong whose reply says the job is still running" is taken as a pong that
  names the live job with progress within JOB_HARD_LIMIT_MS of the pong; a decode that never settles reports its
  start as its last progress and stays HUNG (L2 browser case: confirmed). The stand-in flip on a stall waits for the
  confirmation too (everything a verdict does happens at the confirmation).

## 7. Open (plan items of this step not done)

- None of EFix3's items. Unchanged from before: ab44-ab47 Expect lines need a WebGPU-capable runner for --learn.
