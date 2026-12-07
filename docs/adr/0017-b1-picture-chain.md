# ADR 0017: B1 picture chain ("Pictures on", 0.13.0)

## Context

Status: accepted (owner decisions Q98-Q153, QD1, QD2). Date: 2026-12-06. Deviates from design/29 §1.6 (the
fallback chain) and §1.11 (the switch); design/29 is edited in the same change (design/24: a deviation is an ADR plus
the design edit).

- Pre-rendered pictures of heavy slides were built behind `PRERENDER_ON` (design/29, 0.10.0-0.12.x): the hub stored
  them and listed them at Go live, the operator baked them, and no screen read them.
- On a 2-CPU hub with LibreOffice, plain GOs flipped late with pictures on (126, 188 and 270 ms, 3 of 7 runs), an
  asset-worker stall delayed one cue by 10.5 s, and the arm that checks queue waits failed about 1 run in 10-14 because
  a picture job held the asset thread. Measured before the rebuild: the plain live draw of a photo-heavy slide at
  1080 on 2 CPUs takes p95 0.7-1.3 s cold; the longest synchronous slice of the asset thread was 169.5 ms; the flip
  ring records at most about 43 records/s.
- The first branch that built the output side was lost before it was pushed; this release is its rebuild. Six
  earlier decisions (Q98-Q103) were recovered from the session history verbatim. The check that fails a give-up timer
  more than 150 ms late is a reconstruction (its source was not recovered), and the end-to-end arms are rebuilt from
  their names and the decisions, not recovered.

## Decision

1. **Picture.** A screen decodes at most a 1920-wide picture; a wider window (`?res=3840x2160`) upscales it at
   composite time. Outputs render at 1920x1080 by default whatever the display's pixel ratio. The link leaves the
   files only a 3840 row names out of its cache fill, and the hub lists only rows of at most 1920 to screens.
2. **Fallback.** The slide as the presentation stores it, drawn live, started at the GO only when the link's cache
   probe says the picture is not ready (a ready picture adds no job). Whichever is ready first is shown; a later
   picture replaces the fallback only while that cue is still the live cue. Readiness is checked again at the flip: a
   picture evicted in between starts the fallback at once. "Ready" means held by the render worker (Q148): until
   then the next cue's live-drawn slide is armed too, and it is released once the picture is held. A picture row
   fits only while its key is current: a live text fix of a pictured slide is accepted and that slide's rows go
   stale (Q152), so the slide is drawn live until it is rendered again.
3. **Stand-in.** The asset worker sends each armed and live cue's stand-in (text and colours, no photos) with the arm;
   the render worker keeps it for exactly those cues in a per-layer slot (about two 1080 bitmaps). It is flipped
   150 ms after the link received the GO (monotonic clock) when neither picture nor fallback is held; an empty
   stand-in is never flipped and the previous slide stays until something of the cue is ready. The tests' hold bound
   is 183.3 ms (150 + two frames at 60 Hz), less the give-up timer's own lateness, link lag and the GO's scheduled wait.
4. **Watchdog.** The link judges the asset worker SILENT after 160 ms without a heartbeat (at 1920x1080; scaled with
   the window's pixels, at most 400 ms) and HUNG after 400 ms without progress of a started live job (slice end,
   decode or read settle, report). A fresh or replaced worker gets a 400 ms grace (scaled the same way, not capped)
   until its first job ends. Before acting on a verdict the link pings the worker and waits up to 400 ms; only a
   window with nothing from the worker (or, for HUNG, no progress of the live job) confirms it. A confirmed verdict
   flips the stand-in (or keeps the hold image), replaces the worker and resends only the live cue's jobs; this stall
   path may exceed the 150 ms first-draw bound (about 850 ms from the stall). At most 2 confirmed respawns in 60 s,
   then pictures are off for that window until the oldest is 60 s old.
5. **Slices.** Asset-worker prepare slices are capped at 50 ms so the heartbeat keeps coming; the slide draw and the
   stand-in draw each stay one turn (typically 40-53 ms, at most about 100 ms on 2 CPUs), known exceptions.
6. **Order.** At every GO every older cue's picture and fallback jobs are cancelled; the asset queue ranks the live
   cue's stand-in, then its fallback, then its picture, then the next cue's picture, then the rest. The next cue's
   fallback stays armed and warm as before B1; a cancelled picture decode frees the picture slot at once and its late
   bitmap is closed (Q151); a jump to an unprepared photo-heavy cue shows the stand-in at +150 ms
   and the slide when ready (about 0.6-1.3 s on a 2-CPU hub with LibreOffice).
7. **Switch.** `PRERENDER_ON` is true: `ORDO_PRERENDER=auto` is on for every hub, the demo's VM hub and a
   shell-started hub included. The demo's service-worker hub (`?hub=legacy`) answers off; the demo bakes nothing.
   `?picture=off` on an output (test mode only) is the base path, whose message stream is 0.12.5's. Slide pages stay
   unread by screens (`PRERENDER_FILES`, `GOLIVE_SLIDE_PAGES` false).

## Owner decisions

| Id         | Decision                                                                                                                                                                                        | Where it lands            |
| ---------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------- |
| Q98.a      | Arms E and H judge over about 5 interleaved windows per arm, comparing medians; every limit kept                                                                                                | timing arms               |
| Q99.a      | The operator bundle lands as is; lazy loading of the picture card and strip slot is the next release's first item                                                                               | backlog                   |
| Q100.a     | Fix the cause of late flips; arm E compares medians against pooled no-picture windows                                                                                                           | arm E                     |
| Q101.b     | Arm E is `@nightly`                                                                                                                                                                             | nightly.yml               |
| Q102.a     | Arm E uses a one-sided Mann-Whitney rank test, at most 1 % false alarms per run, about 15 windows a side, with an A/A false-alarm check (at most 5 %) and an injected late-flip power check     | arm E                     |
| Q103.a     | Arm E judges every GO's flip delay with that rank test (own A/A and power checks), a per-window gate for big regressions only if power is lacking; Q105.b later made arm E non-blocking at 1080 | arm E                     |
| Q104       | Correct at every size; screens are 1920x1080, the operator computer may be 4K                                                                                                                   | all                       |
| Q105.a     | Outputs default to 1920x1080 at any pixel ratio; `?res=3840x2160` stays an override                                                                                                             | output `resolution()`     |
| Q105.b     | Arm E at 1080, non-blocking, plus an E4k print-only arm                                                                                                                                         | arm E                     |
| Q105.c     | The 3840 bake comes later                                                                                                                                                                       | backlog                   |
| Q105.d     | Above-1080 timing alarms go to Diagnostics, 1080 bounds keep the banner (read from the recovered words "4K alarms move to Diagnostics")                                                         | operator Diagnostics      |
| Q105.e-h   | The 50 ms bounds gate at 1080 and 4K keeps a relaxed ceiling; operator-at-4K checks; import sizes unchanged                                                                                     | bounds, import            |
| Q106       | Pictures narrower than the window are upscaled: at composite until O28, since O28 once, when the render worker receives them                                                                    | renderer                  |
| Q107       | 1080 fallback and race: the first ready is shown, never a stale cue, a GO waits at most 150 ms                                                                                                  | link worker               |
| Q108       | 3840 on a 2-CPU LibreOffice hub is report-only for arms J, K, L, N; persistent canvas and GPU scale later                                                                                       | arms                      |
| Q109.a     | "Superseded unseen" (a successor GO before the cue's own 150 ms, never drawn) is not a lost GO                                                                                                  | `classifyLost`            |
| Q109.b     | WebGPU SwiftShader rapid-GO runs are report-only; a venue GPU run is wanted                                                                                                                     | arms, backlog             |
| Q110.c     | Pictures are capped at 1920 on screens                                                                                                                                                          | asset worker              |
| Q111.a     | Hold verdicts count real frames                                                                                                                                                                 | flip ring                 |
| Q112.a     | The hold verdict subtracts timer lateness                                                                                                                                                       | `holdVerdict`             |
| Q113.a     | Arm I skips each window's first live send from the verdict and prints it                                                                                                                        | arm I                     |
| Q114.a     | Q108 also covers the 3840 LibreOffice-hub memory runaway; the in-flight byte budget comes later                                                                                                 | arms, backlog             |
| Q115.a     | A steady-state live send that waited more than a frame fails only if a picture job ran in the asset worker during the wait; max and p99 printed                                                 | causal check              |
| Q116.a     | The give-up timer's own lateness is recorded and subtracted with the lag meter's; the 150 ms late-timer check stays                                                                             | link trace                |
| Q117       | Arm I's permit-wait max-vs-max is print only; `pictureBlockedMs` 0 stays blocking                                                                                                               | arm I                     |
| Q118       | The causal rule stays blocking and flags real picture-held waits on the 2-CPU LibreOffice hub (about 1 in 10-14); banded picture draws come later                                               | arm I, backlog            |
| Q119       | The fallback starts at the GO when the probe says the picture is not ready                                                                                                                      | link worker               |
| Q120       | One switch for all hubs, the demo's VM hub included                                                                                                                                             | `PRERENDER_ON`, apps/demo |
| Q121       | Q98-Q103 recovered verbatim; none governs the chain, the 4K size, the switch or the output defaults                                                                                             | this table                |
| Q122       | One pull request, the 0.13.0 bump as its last commit                                                                                                                                            | release                   |
| Q123.a     | A watchdog on the asset worker; its stall path may exceed the 150 ms first-draw bound                                                                                                           | link worker               |
| Q124.a     | LibreOffice-hub variants of arms H and I are `@nightly` (retries 0); the no-LibreOffice variants run on pull requests                                                                           | nightly.yml, ci.yml       |
| Q125 a+b   | The next cue's fallback stays armed and warm; an unprepared jump shows the stand-in at +150 ms and the slide when ready                                                                         | link worker               |
| Q127.a     | The 150 ms clock and the give-up lateness use a monotonic clock; the wall clock only in the trace                                                                                               | link worker               |
| Q128.a     | The watchdog counts only time without progress; slices capped at 50 ms                                                                                                                          | watchdog, asset worker    |
| Q129.a     | A per-cue stand-in is sent with the arm and kept in a per-layer slot of the render worker                                                                                                       | asset and render workers  |
| Q130.a     | In the nightly run, an arm I failure on the LibreOffice hub of exactly the Q118 form within a wait-size limit is a stated outcome                                                               | arm I                     |
| Q131.a     | Nothing held and no stand-in ready at +150 ms: the previous slide stays until something of the cue is ready, logged and counted; never an older cue after a newer one                           | render and link workers   |
| Q132, Q138 | The W33 line reads 'N slides of "T" have no picture yet. In this service the screens draw them themselves, so they may appear a moment late.', every hub, critical                              | domain, operator          |
| Q133.a     | The checklist asks to leave ordo open a few minutes after importing or editing so it can make pictures                                                                                          | operator checklist        |
| Q134.a     | Gate runs are void only for a fixed list of environment reasons, at most 2 per 30, each listed                                                                                                  | release gate              |
| Q136.a     | The pull request is squash-merged                                                                                                                                                               | release                   |
| Q137.a     | The gate's time ceiling covers blocking runs; print-only runs follow on the same code                                                                                                           | release gate              |
| 4K uploads | The operator uploads only the 1920 picture and the 640 preview; the hub lists only rows of at most 1920 to screens and still accepts 3840                                                       | operator bake, goLive     |
| Q139       | A fresh or respawned worker's SILENT limit is the HUNG limit until its first job ends                                                                                                           | watchdog                  |
| Q140       | Arm H blocks only on late plain GOs (over 183.3 ms); the render-side composite cost stays deferred                                                                                              | arm H, backlog            |
| Q141       | The stand-in hold verdict also subtracts the GO's scheduled wait (`schedMs`)                                                                                                                    | `holdVerdict`             |
| Q142       | The asset worker's slide draw stays one turn, an exception to the 50 ms cap                                                                                                                     | asset worker              |
| Q143, Q144 | The warm SILENT limit is 160 x max(1, w x h / (1920 x 1080)) ms, capped at 400                                                                                                                  | `silentLimitMs`           |
| Q145       | The fresh grace is 400 x max(1, w x h / (1920 x 1080)) ms, not capped                                                                                                                           | `freshSilentLimitMs`      |
| Q146       | A verdict pings the worker and waits up to 400 ms (`PING_CONFIRM_MS`); only a quiet window confirms it; the respawn budget counts confirmed verdicts                                            | watchdog, link worker     |
| Q147       | The stand-in draw stays one turn; a warm gap that is one known one-turn draw is printed, not failed, unless a verdict was confirmed                                                             | asset worker, arms        |
| Q148       | "Ready" means held: until the render worker holds the cue's picture, main's live-drawn slide is also armed; a GO shows the picture if held, else that slide; released once held                 | link worker               |
| Q151       | Cancelling a picture decode frees the picture slot at once; a late result is closed and dropped; bitmap accounting balances                                                                     | asset worker              |
| Q152       | A live text fix on a pictured slide is accepted and its picture rows go stale (the link compares row.key); the operator's refusal is removed. It replaces Q76.a for B1                          | live state, link worker   |
| Q153       | Arms J, K, L, N at 3840: blocking on the hub without LibreOffice, report-only on the LibreOffice hub; the WebGPU arm L is listed as not run (no GPU here)                                       | arms, pull request        |
| QD1.a      | The demo's service-worker hub keeps answering prerender off (no picture store or routes)                                                                                                        | apps/demo                 |
| QD2.a      | No bake in the demo; on the VM hub a heavy slide goes live with the W33 line and is drawn live                                                                                                  | apps/demo                 |

Q126 (re-baselining the bundle budget) was not asked: the output bundle stays within its budget.

## Engineering decisions taken during the rebuild (O1-O34)

| Id  | Decision                                                                                                                                                                                                                                                                                                      |
| --- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| O1  | Q128 (later) wins over Q118 for the asset worker's slices; Q118's deferral covers only the render worker's draw and upload of a finished picture; the causal check reasons per slice                                                                                                                          |
| O2  | Q125 "armed and warm": exactly one bitmap armed per layer, the picture if ready, otherwise the live-drawn slide; one flip record per GO                                                                                                                                                                       |
| O3  | W33 counts a slide as pictured only with a row of at most 1920                                                                                                                                                                                                                                                |
| O4  | SILENT = no beat of the current generation; HUNG = beats but no progress of a live job; judged only with a live job outstanding and after the first beat; respawn budget 2 per 60 s                                                                                                                           |
| O5  | The stand-in slot belongs to the held cue first, else the expected cue; a stand-in flip parks the pending real cue; one spelling, `standin`; an empty stand-in is never flipped                                                                                                                               |
| O6  | Every raster or upload alarm of a screen whose raster budget is above the 1080 budget is a Diagnostics note                                                                                                                                                                                                   |
| O7  | Existing end-to-end specs at the switch are decided per file: 3 pin the plan of before (pictures off), 11 run on                                                                                                                                                                                              |
| O8  | Arm I's allowance has a wait-size limit and prints the interval for k of 30                                                                                                                                                                                                                                   |
| O9  | The link trace holds 131,072 records and records only in test mode or behind the trace switch                                                                                                                                                                                                                 |
| O10 | The rebuild's working files do not land on main; decisions move to this ADR                                                                                                                                                                                                                                   |
| O11 | The gate prints the longest gap between asset beats per run; a warm gap at the window's SILENT limit with no fault injected is a defect                                                                                                                                                                       |
| O12 | When picture and fallback both fail and the stand-in is shown, it stays; the link never flips the base path's undrawn slide over it; a failed fallback is reported, counted and logged                                                                                                                        |
| O13 | After a render-worker restart the live cue is redrawn: its picture if held, else the stand-in or the base path                                                                                                                                                                                                |
| O14 | With the picture capability off or unknown the output requests no picture files                                                                                                                                                                                                                               |
| O15 | HUNG counts only jobs the asset worker has started and not ended                                                                                                                                                                                                                                              |
| O16 | The unattributed-wait bound against the off arm is print only; the base path's message stream is not changed, not even in test mode                                                                                                                                                                           |
| O17 | O11 is judged over the whole run                                                                                                                                                                                                                                                                              |
| O18 | Two load-sensitive wall-clock unit tests that predate B1 are not changed; the gate runs the unit suite alone; a failure of either is re-run once alone and reported                                                                                                                                           |
| O19 | HUNG counts started, not-ended live jobs; SILENT is judged while any live job is outstanding, started or not                                                                                                                                                                                                  |
| O20 | HUNG is judged only while the generation beats within its warm limit; a silent thread is judged by SILENT                                                                                                                                                                                                     |
| O21 | A generation that never beats is judged SILENT at its fresh grace counted from the watch, then the ping, then the budget (Q149)                                                                                                                                                                               |
| O22 | Arm L fails if a GO shown only by its stand-in is not replaced by its full slide within STANDIN_REPLACE_MS while live; the stand-in-only count is printed against `?picture=off`                                                                                                                              |
| O23 | chaos-output (d) 'never showed cue 1' after a reload (2 of 20 at the head, 0 of 20 on main) is investigated before merge; the test is not loosened                                                                                                                                                            |
| O24 | units-live :192 at the head against main on 2 pinned CPUs is compared and any difference fixed; main's own rate is a pre-existing 2-CPU limit; the bound is not loosened                                                                                                                                      |
| O25 | Where the device cannot bake (the demo, phones) the import card and the PowerPoint report say 'made on a computer with Chrome or Edge'                                                                                                                                                                        |
| O26 | Arms J, K and L may be shown red by a timing mutation only; their rank and revisit rules stay held by unit mutations                                                                                                                                                                                          |
| O27 | The 3840 arms J, K, L and N were run on main at 3840 on 2 pinned CPUs: where main also loses GOs (arm L) the arm is report-only on 2 CPUs and blocks on the 4-CPU run; where main keeps up (J, K) a head loss is a regression fixed before merge (Q155)                                                       |
| O28 | A picture or stand-in narrower than the window is scaled to the window once, when the render worker receives it, with linear smoothing; this replaces Q106 and Q110.c for the upscale (a 1920 picture is still never decoded larger); the extra bitmap (about 33 MB at 3840) counts in the Q114 budget (Q158) |
| O29 | units-live :192 (O24) is closed: 25 of 40 failed at the head and 31 of 40 on main, run alternately on 2 pinned CPUs; main's rate is a pre-existing 2-CPU limit; the bound is not loosened (Q156)                                                                                                              |
| O30 | chaos-output (d) 'never showed cue 1' (O23) is closed: it did not reproduce (0 of 40 at the head, 0 of 20 on main; 2 of 60 head runs over both sessions); the pull request states both and the white-screen rates (Q157)                                                                                      |
| O31 | After O28 the 3840 arms are run again on 4 CPUs; the hooked windows and arm N, which main cannot run, block there (O27); a failure is found and fixed, or asked when the fix would conflict with a recorded decision                                                                                          |
| O32 | The 3840 timing arms (J, K, L, N and their hooked windows) are report-only on every CPU count and hub, their counts printed against main's; the 3840 gap against main (J and K on 2 CPUs) is a known regression; O28 stays; nothing is decoded above 1920 (Q159)                                              |
| O33 | Q114's memory ceiling at 3840 is 800 MB (the 1080 ceiling stays 680 MB); arm N's memory check at 3840 blocks at it, its lateness is report-only (Q160)                                                                                                                                                        |
| O34 | The 3840 memory ceiling is 950 MB, replacing O33's 800 MB (the 1080 ceiling stays 680 MB); arm N at 3840 measured 742-876 MB in the Answers8 runs; its memory gate judges the maximum and blocks, as do its growth, bitmap-balance, ring and every-GO-drawn checks (Q161)                                     |

## Consequences

- Known limits, each stated with its cause and rate in the pull request: on a 2-CPU hub with LibreOffice, rapid GOs
  can leave a cue drawn only by its fallback, and arm I flags real picture-held waits about 1 run in 10-14 (Q118);
  the stall path exceeds 150 ms; 4K screens show an upscaled 1920 picture; there is no 3840 bake; the demo has no
  bake; the slide draw and the stand-in draw are one turn each. At 3840 the timing arms are report-only on every CPU
  count and hub (O32): arms J and K lose GOs late on 2 CPUs where main does not, a known regression (the pre-scale of
  O28 costs the render thread 37-45 ms a bitmap). The memory ceiling at 3840 is 950 MB (the 1080 ceiling stays
  680 MB), O34 replacing O33's 800 MB; arm N at 3840 measured 742-876 MB.
- Nightly evidence: a workflow that is not on the default branch cannot be dispatched, so before merge the evidence
  is the local retries-0 gate plus the pull request's own jobs; the first scheduled nightly run is after merge.
- Next: banded picture draws, a persistent canvas, the 3840 bake, the lazy picture card and strip slot (Q99.a), the
  in-flight byte budget (Q114.a), a venue GPU run (Q109.b), the render-side composite cost of a shown picture (Q140).
- Rollback: `ORDO_PRERENDER=off` on the hub (stored pictures are kept); `?picture=off` is test mode only.
