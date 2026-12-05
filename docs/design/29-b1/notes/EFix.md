# EFix notes: closing the E-arms findings (2026-12-05, 07:00Z-)

Worktree /home/user/wt/EFix, branch b1r/EFix, new from origin/claude/gallant-cray-w126y8 5174d9e (nothing to stash).
Read: the plan with every owner-answer section, O1-O18 and Q143, recovered-knowledge.md, the E-arms notes (sections
6-9, findings F1-F8). Timed runs: heavy lock per run, `taskset -c 0,1`, not niced, retries 0, ORDO_PRERENDER=on;
unlocked work on CPUs 2,3 at nice 19. Logs in the scratchpad (ef/, ef/runs/).

## 1. What changed

### Q143: the SILENT limit scales with the window (F1, F7)

- `silentLimitMs(w, h)` (picture-contract.ts) = HEARTBEAT_MISS_MS x max(1, w x h / (1920 x 1080)), capped at
  JOB_HARD_LIMIT_MS; a size that is not a positive finite number is judged as 1080. 1920x1080: 120; 2560x1440: 213.3;
  3840x2160: 400. The fresh grace (FRESH_SILENT_MS, Q139) stays 400.
- The watchdog state carries `silentMs` (kept across `watch`, i.e. across generations); `initial(gen, silentMs)`;
  PictureLink takes `silentMs` from its deps; LinkCore passes `silentLimitMs(width, height)` of its canvas.
- O11 in the arms: `o11WarmLimit(s.res)` (e2e/armhelpers.ts) is the same function; `gapCheck` prints the limit and
  the window size, and prints the window's records around a failing warm gap.
- design/29 b1:chain item 4 and docs/b1-contracts.md state it; bounds.test.ts checks both texts and the values.

### O15 (F2): HUNG counts only started, not-ended live jobs; and the F2 root cause

- Watchdog: `started` (keys the worker started and has not ended: span start; span end, report, stand-in report,
  fallback done or failed); events `jobStart`, `jobStop`; HUNG is judged only while a job is BOTH named live and
  started, its clock armed when the first such job appears. SILENT still needs no start (a frozen thread starts
  nothing; judged while a live job is outstanding). design/29 and b1-contracts.md say so.
- The L2 browser case "a decode that never settles" used the chaos `pictureDelay` stage 'decode', which holds the
  decode BEFORE its start: under O15 that is no live job (red: `verdicts []`). A new stage 'run' holds it after the
  start (messages.ts, host-protocol, the arms' hook type); the L2 case uses it and keeps its one HUNG verdict.
- F2's root cause (found when O15 removed the respawn that hid it): a GO to the armed cue reranked its armed picture
  although that job had already ended and its result was not held (arm Q, LibreOffice hub, 2 of 5 at 08:5xZ:
  "the 1920 picture flipped" false, no start or end of the reranked job, only the fallback shown). The link now marks
  the armed picture's job ended (span end or report); at the GO such a picture is not promoted: held, it is flipped,
  else it is sent again live (quick from the decode cache). The armed stand-in keeps its rerank (a refused stand-in
  stays refused; re-sending it too added 0.5 trace records a GO and broke arm N's budget test of 20, so it was left).

### O12 (F3): the stand-in stays; a failed fallback draw is reported, counted, logged

- LinkCore keeps the live cue pictured while its race holds it (`PictureLink.keeps(cue, pictureKey)`), so a picture
  failure no longer drops the live cue to the base path (which cancelled the fallback and flipped the undrawn slide
  key over the held stand-in). A failed picture still takes the base path from its next showing.
- The asset worker answers a failed fallback draw (a real draw error or the chaos hook) with an 'error' that echoes
  the fallback's `gen` and `job` (`postError`; messages.ts 'error' gains optional gen/job); LinkCore hands it to
  `PictureLink.onFallbackFailed`: counted (`fallbackFailed`, in introspect's `pictures` with give-ups, stalls and
  no-stand-in), logged ("cue N: its fallback draw failed (...); the stand-in stays"), the job ended; the draw is not
  sent again for that showing.
- Arm S7d: its next GO goes to a cue that was not armed while the hooks were on (A + 2): the cue armed after A had its
  picture fail under the hook and is drawn on the base path, whose flips carry no GO, so `holdOf` could not find it
  ("cue 10 (GO 3): never flipped", 08:39Z). The rule judged is unchanged.

### O13 (F5): the live cue is drawn again after a render restart

- `onRenderGen` cleared nothing of the live entry's job numbers, so `drive` sent nothing (a job number set means
  sent): it now clears them, so the picture, the stand-in and the fallback go out again (give-up re-anchored at that
  send, liveSince). It also clears `missing`.
- Arm M then showed the second half (09:2xZ, records printed): the armed cue was armed in the same turn (onRenderGen
  set liveAcked), its picture and stand-in reached the new renderer with the live cue's and evicted them (held then
  gone). D4 now holds on the new renderer (`liveAcked = !this.e`).
- Arm M's snap then failed on `#out`: the host's restart path and `replaceCanvas` made a fresh canvas without the
  element id; both now copy it.

### O14 (F4): no picture request with the capability off or unknown

- `ensureFiles` leaves out every picture row's file (manifest rows and those baked during the service) unless
  `picturesOn(switch, hub answer)`; a file a media item or font also names stays. A change of the hub's answer re-runs
  ensureFiles. The fill cases that test the picture order now say the hub is on.
- m22 re-cut: its first form made the hub list the rows with the capability off, which the hub does anyway (store
  open), so it stayed green once the output was fixed. It now breaks the output's gate (`picturesOn` takes 'off' as
  on): red on pre-flip safety ("picture-path records with the capability off").

## 2. Red first (quoted)

| case                     | red (before the fix)                                                                                                    |
| ------------------------ | ----------------------------------------------------------------------------------------------------------------------- |
| watchdog Q143 x2         | `TypeError: (0 , silentLimitMs) is not a function` (2 failed, 22 passed)                                                |
| picture-link Q143 x2     | `expected [ 3 ] to deeply equal []` (a 1080-limit respawn at 3840)                                                      |
| bounds x2                | design/29 chain block and b1-contracts.md texts missing (2 failed, 5 passed)                                            |
| armhelpers Q143          | `TypeError: (0 , o11WarmLimit) is not a function`                                                                       |
| link-core Q143 (wiring)  | red through ef2 (1/72)                                                                                                  |
| watchdog O15 x2          | unknown events (every case red), then the O15 rules                                                                     |
| picture-link O15 x2      | `expected [ { kind: 'stall', key: '', …(8) } ] to deeply equal []`                                                      |
| L2 never settles (O15)   | `{"verdicts":[],"beatsAfterStart":37,...}` with the 'decode' stage                                                      |
| picture-link F2 x2       | `sent again, live: expected [ 'armed' ] to deeply equal [ 'armed', 'live' ]`                                            |
| link-core O12            | `a base flip of the slide layer: expected [ { t: 'flip', layer: 1, …(4) } ] to deeply equal []`                         |
| picture-link O12 x2      | `TypeError: pl.onFallbackFailed is not a function` / `pl.keeps is not a function`                                       |
| asset worker O12         | `expected [] to deeply equal [ ObjectContaining{…} ]` (no error reply with ids)                                         |
| picture-link O13 x4      | `the live cue's jobs go out again: expected [] to deeply equal ArrayContaining{…}`                                      |
| picture-link O13 x4 (D4) | `the armed cue before the live flip: expected [ { t: 'standIn', …(3) }, …(1) ] to deeply equal []`                      |
| arm M                    | `render: the live cue again` (Expected 3, Received null; 20 s), then `Cannot read properties of null (reading 'width')` |
| link-core O14            | `hub off: expected [ …(3) ] to deeply equal [ Array(1) ]`                                                               |
| arm pre-flip safety      | E-arms F4 (6 of 6 seeded files fetched)                                                                                 |

## 3. Mutation rows of this step (each run red with its Expect lines; `pnpm mutate <id> --run`)

| id           | rule broken                                     | red                                                                                 |
| ------------ | ----------------------------------------------- | ----------------------------------------------------------------------------------- |
| ef1          | warm SILENT at 120 whatever the window          | watchdog Q143, picture-link Q143 x2 (3/111)                                         |
| ef2          | LinkCore does not pass its size                 | link-core Q143 (1/72)                                                               |
| ef3          | the scaled limit not capped                     | watchdog + bounds Q143 cases (4/31)                                                 |
| ef4          | O11 at 120 at every size                        | armhelpers Q143 (1/5)                                                               |
| ef5          | HUNG counts every job named live                | watchdog O15 x2 + picture-link O15 x2 (4/119)                                       |
| ef6          | the link never feeds jobStop                    | picture-link O15 x2 (2/93)                                                          |
| ef7          | the chaos 'run' stage does not start the job    | L2 browser (1/2), lock                                                              |
| ef8          | LinkCore drops a failed-picture live cue        | link-core O12 (1/74); arm S7d (1/1: "cue 9 (GO 2): never flipped")                  |
| ef9          | failed fallback reported without ids            | asset worker chaos case (1/100)                                                     |
| ef10         | LinkCore does not route the failure             | link-core O12 (1/73)                                                                |
| ef11         | the race never keeps a failed-picture cue       | picture-link O12 x2 and the failed-picture case (4/87)                              |
| ef12         | render restart keeps the job numbers            | picture-link O13 x4 (4/93); arm M (1/1: "render: the live cue again")               |
| ef13         | picture files fetched whatever the capability   | link-core O14 (1/74); pre-flip safety ("a seeded picture file fetched")             |
| ef14         | a late hub answer does not re-run the file list | link-core O14 'answered late' (first STAYED GREEN; case added; then 1/74)           |
| ef15         | an ended armed picture is promoted              | picture-link F2 x2 (2/93)                                                           |
| ef16         | D4 not held on the new renderer                 | picture-link O13 x4 (4/93); arm M (1/1)                                             |
| m22 (re-cut) | the gate takes the hub's 'off' as on            | pre-flip safety (1/1: "picture-path records with the capability off")               |
| m18e         | (existing) + Run line for arm Q2                | S7c 1/1 and Q2 1/1 ("the 1920 window flipped the old picture for the edited slide") |

Re-cut on changed lines, same rule each, each re-run red with every Expect matched: c1l, c1m, c1n, c1o, c1p, c1s
(it first STAYED GREEN: its case armed a job never started; the case now starts it, O15), f29, jf1, jf2, jf7 (unit
and L2), m11 (unit and stall S2/S3 under the lock: "respawns in 5 s"), ef1, c1aj, ea44, c1ak, c1ba, c1ae, m18e.

## 4. Runs (heavy lock, `taskset -c 0,1`, retries 0, ORDO_PRERENDER=on; w = longest warm beat gap, f = fresh)

### Arms Q and Q2, 5 runs each per hub (Q143)

- No LibreOffice, 08:47Z-08:50Z: Q 5/5 green (warm 78-242 ms at 3840, limit 400; gens 0 every run: no respawn);
  Q2 5/5 green (1920 w 66.8-84.4 ms; 3840 w 136-270 ms; a FRESH 3840 generation respawned in 2 of 5: f 490.6, 238
  then gen 1, finding F10).
- LibreOffice, 08:50Z-08:53Z (before the F2 fix): Q 3/5 ("the 1920 picture flipped" false in 2: the F2 root cause,
  fixed, section 1); Q2 4/5 (1920 w 120.8 ms in 1).
- LibreOffice, 09:15Z-09:18Z (after the F2 fix): Q 5/5 green (w 56.7-140 ms, gens 0); Q2 4/5 (1920 w 121.2 ms in 1).
- LibreOffice Q2 alone with the gap's records printed, 09:18Z-09:21Z: 4/6 (1920 w 138.5 and 126.5 ms; the gap ends
  at the settle of an ARMED picture's decode, finding F9).
- So: arm Q green on both hubs (10/10 after the fix); arm Q2 green 5/5 on the hub without LibreOffice, NOT green on
  the LibreOffice hub (its 1920 window fails O11 at 120 ms in 4 of 16 runs). Q143 keeps 120 ms at 1920; not
  loosened. Asked.

### The PR-job picture arms (the 20 untagged arms of prerender.spec.ts; their 19 counterparts on the LO hub), 3 runs a hub

| run | hub   | window (Z)  | result                                                                                              |
| --- | ----- | ----------- | --------------------------------------------------------------------------------------------------- |
| 1   | no LO | 10:04-10:09 | 20 passed                                                                                           |
| 1   | LO    | 10:09-10:14 | 19 passed                                                                                           |
| 2   | no LO | 10:14-10:19 | 19 passed, S7c failed O11: warm 126.1 ms at 1920 (gap ends at an armed picture's decode settle, F9) |
| 2   | LO    | 10:19-10:24 | 18 passed, Q2 failed O11: 1920 window warm 121.7 ms (F9)                                            |
| 3   | no LO | 10:24-10:29 | 20 passed                                                                                           |
| 3   | LO    | 10:29-10:33 | 19 passed                                                                                           |

Every other arm green in every run: stand-in, Q125 jump and away, stall S2-S4, P1 x3, S7a, S7b, S7d (6/6, the stand-in
at +150..183.3 and nothing else of the cue), S7e, S7f, I, Q, pre-flip safety (0 picture records, 0 seeded files
fetched), H. Earlier singles: S7d + pre-flip 08:39Z (pre-flip green; S7d red on its next-GO cue, fixed in the arm),
S7d 08:40Z red once on its hold: 191.7 ms (give-up at +162: the clock anchored about 10 ms late, by a scheduled `at`
the GO's own `schedMs` did not show; not seen in the 8 runs since; recorded, F11), the no-LO PR set 08:41Z (18/20:
Q2 precondition and S7d next-GO, both arm defects fixed).

### Arm M (F5) and arm K (O15)

- Arm M (no LO): 09:21Z, 09:23Z red ("render: the live cue again", then records printed: held then gone, the armed
  cue evicting the live one), 09:25Z and 09:26Z red (the fresh canvas without id 'out'), 09:27Z GREEN: render
  restart, the live cue 3 shown again within 3933 ms, next GO picture hold 16.7 ms; asset restart: within 4965 ms,
  next GO 19.8 ms; reload: within 515 ms, next GO 27.0 ms.
- Arm K 10:33Z (no LO) and 10:34Z (LO): green, gens 0 (no respawn without a fault), warm 54 / 71.8 ms. Arm Q: gens 0 in
  every run since 08:47Z. No fault-free respawn in K or Q.

## 5. Checks and pushes

- Pushes: 07:31Z 1d202ae, 07:47Z 51424af, 08:35Z 5a15de1 (its tools suite was red: c1ak and c1ba did not apply after
  O14; re-cut and pushed 08:36Z 2193818), 09:14Z 7ff722f, 09:30Z 5d3e14c, 09:56Z f404b48, then these notes. A 07:31Z
  push also carried a lint error (a lost edit), fixed at 07:47Z. Before each (from 07:47Z): typecheck 0, biome check 0,
  vitest apps/output + packages/renderer + e2e + tools.
- Whole suite at f404b48 (O18: heavy lock held, nothing else heavy, `taskset -c 0-3`, 10:35Z-10:44Z): typecheck 0;
  biome lint 0 errors; `pnpm test` 624 files: 7820 passed, 1 skipped, 0 failed (review2 item 6 and smartart M6 passed;
  no re-run needed).

## 6. Findings (for the orchestrator)

- F9 (O11 at 1920 under an armed picture decode): a warm beat gap of 120.8-138.5 ms at 1920x1080 with no fault, each
  ending at the settle of an ARMED picture's decode (`createImageBitmap`, off the asset thread; the read and decode are
  async): arm Q2's 1920 window on the LibreOffice hub (a 3840 window drawing beside it) in 5 of 19 runs, and S7c on the
  hub without LibreOffice (one 1920 window) in 1 of 4. Reading: the decode thread and the other window starve the
  asset thread of the 2 CPUs; no long turn of the asset thread was found. Q143 keeps 120 ms at 1920 (and noted the
  118.5 ms as inside it); not loosened. Asked (blocking for the gate's 30-run counts).
- F10: arm Q2's 3840 window has FRESH beat gaps of 449-650 ms (its first draws at 3840 on a cold generation) and is
  respawned without a fault in 5 of 21 runs (both hubs); Q143 keeps the fresh grace at 400. The arm passes (it judges
  warm gaps); arm Q, one 3840 window, never respawned. Asked (non-blocking).
- F11: one S7d hold of 191.7 ms (stand-in; give-up at +162 with 0.6 ms timer lateness: the give-up anchored at the
  plan's `at`, about 10 ms ahead of the hub clock, while the GO record's `schedMs` was 0); 1 of 9 S7d runs. Recorded.
- O15 reading: HUNG counts only live jobs the worker started and has not ended; SILENT is still judged while any live
  job is outstanding, started or not (a frozen thread starts nothing, so requiring a start would make a stuck worker
  invisible). Asked whether that is the intended reading (non-blocking; the stall arms S2/S3 rely on it).
- The F2 fix also changes what a GO to the armed cue does with a finished, unheld armed picture (sent again live); the
  armed stand-in keeps its rerank (unchanged).

## 7. Open (plan items of this step not done)

- Arm Q2 green 5/5 on the LibreOffice hub: not reached (F9, asked).
- ab44-ab47 Expect lines: need a WebGPU-capable runner (unchanged from E-arms).
