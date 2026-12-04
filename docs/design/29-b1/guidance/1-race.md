# Guidance 1: link race, clock, fallback, watchdog, stand-in (plan 1.2, 1.3, C1, C1-int; Q125, Q128a, Q129a)

Read at head 38ee080 (2026-12-04 00:38Z-00:45Z). Line numbers: apps/output/src/link-core.ts, host.ts,
render.worker.ts, picture-contract.ts (apps/output and packages/renderer) at that head. Nothing was run; every item
is from reading. Ranked, most important first. "Decide" = the orchestrator must pin it before C1 codes it.

## A. Contradictions that change what C1 builds (pin these first)

1. **The stall e2e and its mutation no longer prove the watchdog (Q129a broke plan 1.3's test).** With the stand-in
   resident in the render worker, the +150 give-up flips it with no asset worker involved. "Block the asset worker
   10 s during a live cue, stand-in flipped < 1000 ms" is then green with the watchdog DISABLED, so the mutation
   "watchdog disabled -> red (flip at about 10 s)" stays green. Fix the assertion: (a) a `respawn` trace record
   within WATCHDOG_E2E_LIMIT_MS of the stall, AND (b) the FULL slide (fallback or picture key, not the stand-in key)
   presented within a bound far below 10 s (respawn + fonts + redraw; measure, expect 1-3 s). The disabled-watchdog
   mutation is then red on (b). Keep a second mutation "stand-in slot never filled" red on the +150 flip.

2. **Q123a/Q128a: what the 120 ms does and what the 400 ms does is not defined, and the literal reading makes 400
   unreachable.** If a beat counts as progress and a missed beat (120) already means STALLED, the 400 ms no-progress
   limit can never fire first; yet Q123 says the stand-in flips "about 450 ms after a stall", which implies the kill
   is at 400, not 120. Also the beat is a 40 ms timer (picture-contract.ts HEARTBEAT_MS): it keeps coming while a
   job only awaits an async decode, so "no beat" detects a blocked thread only; a createImageBitmap that never
   settles is never detected by beats. Decide one reading and pin it in bounds.test.ts. Suggested: no-progress
   clock = time since the last of {beat, span end, slice-end beat}; 120 ms without any = SUSPECT (trace `stall`,
   no kill, no admission of new R2/R3 work); 400 ms without any = STALLED (kill + respawn). A separate, much larger
   wall limit (seconds, engineering constant, not owner-pinned) for "job in flight, beats fine, no settle" or it is
   left to the existing Supervisor; say which. Unit tests: beats-only for 2 s with a job in flight -> no kill
   (Phase 0: 231 of 670 healthy jobs ran > 400 ms); no beat 130 ms then a beat -> no kill; no event 400 ms -> one kill.

3. **Q125 "next cue's fallback stays armed and warm as on main" collides with the layer stack and with plan 1.2.**
   The stack has live/armed/queued per layer (Track A notes). If the next cue has its picture AND main's armed
   live-draw bitmap AND a stand-in offered on the same layer, one goes to `queued` and is promoted after the GO:
   scenario picture armed, fallback queued, GO flips the picture, the fallback is promoted to armed and either
   blocks the next cue's arm or flips over the picture (a second visible flip per GO). Decide: is "armed and warm"
   (i) main's warm job only (photos and units prepared in the asset worker, nothing sent to render; then a fallback
   at the GO is the warm 22 ms p50 / 189 ms p95 draw), or (ii) a second bitmap held in render? (i) fits the stack
   and plan 1.2 "probe ready -> zero fallback jobs". If (ii), it needs its own slot and an explicit "which one
   flips" rule, and costs a full photo decode per arm (0.6-1.3 s CPU on 2 CPUs) even when the picture exists.
   Test either way: paced Next with pictures -> exactly one flip record per GO in the ring, no promotion flip.

4. **The stand-in needs contract changes T0 has not made (no stand-in variant exists in either
   picture-contract.ts).** Needed, in one T0 change before C1 codes around it: an asset->render stand-in message or
   a marked `content` (own key namespace, e.g. a prefix, plus cue and layer); a per-layer stand-in slot in
   LayerStack (A notes line 135-138: as an ordinary offer it would take the armed/queued slot and evict the
   picture); a way for `flipCue` to name a stand-in target; a ring/trace mark so a stand-in flip is told from the
   real flip (RingRecord and LinkTraceKind have none; otherwise arms count two flips for one GO or count the
   stand-in as the first draw without saying so); a `go` trace kind (see C2 below).

5. **The probe must not treat a held stand-in as "ready".** If the stand-in arrives as a held key for the cue's
   layer, plan 1.2's probe ("render-held key") says ready -> flip, no fallback job -> the text-only stand-in stays
   on screen for good. Test: only the stand-in held at the GO -> fallback posted at the GO at R0, nothing flipped
   until picture/fallback lands or +150.

## B. Respawn path (host.ts, C1 owns it)

6. **An asset respawn re-wires the link<->render port and drops what is in flight on it.** host.ts:444-463 `wire()`
   makes three fresh channels after ANY restart; render.worker.ts:169-176 closes the old link port. Plan 1.3 says
   "flip the stand-in at once, terminate and respawn": the flipCue (or its flipAck / pictureHeld) is on the old
   link<->render channel, racing main's `ports` to the render worker -> the flip or its ack can be lost; the link
   then waits for an ack that never comes. Fix in host.ts: on an asset restart recreate only asset<->render and
   link<->asset; keep link<->render. Until then: resend the flip after `ports` (idempotent by seq) and time out
   acks. Test (fake): port swap between flipCue and ack -> exactly one flip presented, link not stuck. Also
   render.worker.ts:124-130 closes the old asset port: bitmaps queued on it are dropped unclosed (GC only); count it
   in the bitmap created==closed check or exempt it explicitly.

7. **Watchdog kills consume the Supervisor's restart budget (5 per minute, packages/client/src/isolation.ts:141-148);
   after that the asset worker is torn down for good and only a log line is written (host.ts:223-227, no fatal for
   'asset').** Scenario: 6 false positives in a minute (throttled timers in an occluded window, a slow venue PC)
   -> no asset worker -> every later cue is a stand-in or the previous frame, silently. Needed: the link's own
   back-off (no second kill until the new generation has beaten at least once, then a growing minimum gap); the
   watchdog armed only while a live cue wants a result (plan has this for rule (a); apply it to the beat rule too);
   `gaveUp` for 'asset' surfaced to health/Diagnostics. Tests: "no double respawn" must include "new worker not yet
   beating for 2 s -> no second kill"; 6 stalls in a minute -> health shows it.

8. **The no-progress clock must not run across the respawn or before `watch`.** A fresh worker posts no beats until
   it gets `watch` (B notes), and after an asset generation change link-core.ts:701-715 resets fonts and runs
   verifyCache(true); the re-issued fallback cannot draw text until fonts load. Start the clock at the new
   generation's first beat; send `watch` first on the new port; re-issue the live fallback only after `watch`.
   Test: respawn, first beat after 600 ms -> no kill.

9. **Two restart sources.** The Supervisor's own heartbeat check (5000 ms, host.ts:251) and the link's watchdog can
   both restart the worker; the restart goes link -> main (`restartWorker`, host.ts:624) -> `sup.restart`, so a busy
   main thread delays it. The link's `gen` must come from `gens.asset` in the `ports` message (link-core.ts:643),
   not a private counter that the Supervisor's own restart does not bump (the contract comment allows both; pick
   gens.asset). Test: Supervisor restart while a watchdog restart is requested -> one generation step seen, late
   reports of both older generations discarded.

10. **False stall from the link's own lag.** Beats are judged in the link worker; when the link is busy (a long
    sync(), verifyCache, a large state message) the beats sit queued and a timer check that runs first sees
    "no beat for 400 ms". Judge by the beat's own `at` (sender monoNow) and, when the link's own gap since its last
    turn is >= LAG_METER_MIN_GAP_MS, defer the verdict one macrotask so queued beats are read first. Test: block
    the link 500 ms with beats queued -> no stall, no respawn.

11. Reports to the link are discarded by gen, but `content` to the render worker carries no gen: a bitmap the dead
    worker posted before terminate can still land. Low risk (same key, same pixels), but a superseded cue's late
    bitmap becomes an unexpected offer; the expectFlip protection covers eviction. Add one fake test, no more.

## C. Clock and give-up (plan 1.2)

12. **Where goReceipt is stamped.** Stamp it in the message handler that receives the GO, before the
    `queueMicrotask` in requestSync (link-core.ts:1006-1010) and before any await; not inside sync(). The same GO
    can arrive twice (hub socket and fallback bus, link-core.ts:856/900/1993) and again from the persisted state
    on a link restart (:511): the second copy must not move the anchor (it would stretch the hold to 150 + gap);
    the restored one takes the liveSince rule. Test: duplicate GO 80 ms later -> give-up still at first + 150.

13. **The trace has no GO record.** LinkTraceKind has no `go`, and the render ring's 'go' is "flipCue received",
    which for a not-ready GO is sent only when something lands or at +150, so ring go->flip is always about one
    frame and hides the hold. The hold must be link GO receipt (mono) -> ring flip `at` (monoNow on both sides).
    Add a `go` trace kind with the mono receipt (T0 change) and make holdVerdict use it; check E-helpers do not
    use the ring 'go' as the hold's start.

14. **liveSince rule applied to re-draws of an already shown cue flips a stand-in over a good slide.** The live
    cue's key changes without a GO: props second (propsTimer :1944), unit refresh (:1545), late image refresh
    (refreshKeys :1260, :2119), fallback-font redraw (:323), a live edit. Under "cue already live when its job is
    first sent: due = sendAt + 150", a 600 ms re-draw hits the give-up and the text-only stand-in replaces the
    correct slide for half a second. Rule: give-up and the watchdog's stand-in flip apply only while the layer is
    NOT yet showing this cue (first draw); a re-draw of the cue on screen never gives up to a stand-in, the old
    content stays. Same for STALLED: live cue fully shown, the stall is in the next cue's arm -> no flip at all.
    Tests for both (unit, fakes).

15. **Mixed cue at +150.** flipCue flips all layers on one frame and answers `missing` if one key is not held.
    At give-up: layers that are held flip their real key, the others their stand-in key (only the slide layer has
    one; decide what a not-held non-slide layer does: stay). One flipCue, not two. Test: two-layer cue, one layer
    held at +150.

16. **A scheduled GO.** The base path flips at hub time `at` (link-core.ts:1687). The 150 ms clock runs from local
    receipt; if `at` is in the future the picture path must not flip early and the hold bound must not count the
    scheduled wait. State which wins in the contract doc and test "GO with at = receipt + 80".

17. Timer checks "on every render tick" depend on Track A's "presented runs every frame while a cue is pending"
    (416dc6e): for a not-ready GO no flipCue has been sent, so the render worker may not know a cue is pending and
    may send no ticks. C1-int test: not-ready GO, the timer mocked 35 ms late, real render side -> give-up at the
    first tick. If there are no ticks in that state, the link must ask for them (expectFlip at the GO).

18. `missing` after the probe: the fallback starts then, not at the GO, so its 150 ms is already partly spent; due
    stays goReceipt + 150 (do not re-anchor). Also `missing` can name the stand-in key at +150 (slot dropped by a
    newer arm): then nothing flips, the previous frame stays; no loop of flip/missing. Test both.

## D. Stand-in lifecycle (Q129a) cases likely missed

19. **Rapid Next plus the admission window means no stand-in at the GO.** The stand-in comes "with the arm"; arm
    jobs are R2 and deferred inside ADMIT_WINDOW_MS (200) around a GO. GOs every 150 ms -> the next cue's arm never
    starts -> at +150 neither picture, fallback nor stand-in is held. Decide the fall-through (keep the previous
    frame; do NOT raise the host hold canvas, host.ts:867-898 hides the canvas and has its own reasons and time
    limit) and give the stand-in its own place in the order: the live cue's stand-in first at R0 (ahead of or as
    the first slice of the fallback), the armed cue's stand-in ahead of its picture at R2. Trace the give-up with
    what was shown (stand-in or nothing) so arms can count it.

20. **Jump to an unprepared cue (Q125 b) with a stalled worker:** no stand-in exists yet, so "stand-in at +150"
    and "stand-in about 450 ms after a stall" are both impossible there; the first thing on screen comes from the
    respawned worker (boot + fonts + draw). The e2e bound for this case must be measured, not 1000 ms assumed.

21. cancelSuperseded (link-core.ts:1250-1268) builds `need` from one key per plan layer: picture, fallback and
    stand-in keys of the live and armed cues must all be in `need`, or each sync() cancels them and forgets them
    (and the laneStats cancel count rises every tick). Test: three syncs in a row with picture + fallback in flight
    -> zero cancels.

22. A GO while the armed cue's job is already queued at R2/R3: the contract sets rank at send only; there is no
    re-rank message. Main's `hurry` (link-core.ts:1348, 1486) stops unit waits, it does not reorder. Either a
    re-rank message (T0) or cancel + resend at R0/R1 (then the worker must not dedup by key against the cancelled
    one). Test on the real queue (C1-int): GO while the cue's picture is queued behind another R2 -> it is the next
    job started.

23. Stand-in slots: dropped (bitmap closed) when the cue is no longer live or armed (jump away, playlist change);
    kept for the live cue until its real content has presented; re-requested after a render restart (the slots are
    gone) and NOT after an asset respawn; replaced when the cue's text changes (key from content). Leak test: 200
    rapid jumps, stand-in bitmaps created == closed + at most 2 per layer held.

24. Stand-in drawn by a fresh worker before fonts load -> wrong font; the fallback-font redraw machinery
    (link-core.ts:323) must either skip stand-in keys or redraw them; say which.

25. Replacement of a shown stand-in by the picture/fallback: "only while still live" needs the cue check at
    REPORT time and again at flip time (a newer GO between the two); use a short fade (late.ts REFRESH_FADE_MS
    exists) or a cut, pinned in the contract. Test: fallback lands 1 ms after a newer GO -> never shown.

## E. Smaller

26. Q128a slice cap (50 ms) is Track B work in prepare/ and the slide draw (B notes "Open"); until it lands, a
    143-170 ms slice alone trips a 120 ms rule. C1's unit tests on the fake pass regardless; C1-int must run after
    the cap, and should record the longest gap between progress events (assert < 120 ms on 2 CPUs, report-only
    first).
27. AssetBeat has no reason field (timer / slice / settle). Not needed if the link treats every beat and span end
    alike; do not add it unless reading 2 above needs it.
28. link-core uses Date.now() throughout (delivered grace :1282, error retry :1288). Only the new deadline, the
    lateness and the watchdog need the monotonic clock; do not convert the rest in this PR. A lint-style unit test
    that the give-up and watchdog modules never call Date.now() except for the trace `t` keeps Q127a true.
29. monoNow() across workers (timeOrigin + performance.now()) is assumed comparable, including for a respawned
    worker. One browser test: asset beat `at` vs link receipt mono, |diff| < 50 ms, before and after a respawn.
30. `?picture=off` / capability-off stream equality (C1 test 13): also assert no `watch` is sent (B: no beats or
    spans before `watch`), no expectFlip, no stand-in job, and no watchdog timer exists.

## Sequencing

- Before C1 goes further: orchestrator pins items 2, 3, 4 (T0 contract change incl. stand-in slot/key, `go` trace
  kind, stand-in mark in ring/trace, re-rank or not) and tells C1 items 5, 14, 21. These change core structure.
- Then: Track A adds the stand-in slot and the stand-in flip; Track B adds the stand-in draw, its order (item 19)
  and the 50 ms slice cap; both extend the shared contract suite (fake first, so C1 keeps working on fakes).
- C1: clock/give-up (12-18) -> stand-in handling on fakes (5, 15, 19, 21, 23, 25) -> watchdog (2, 7, 8, 10) ->
  host.ts respawn (6, 9) last, since it is the only part touching the shared file.
- C1-int after A and B: items 17, 22, 26, the rewritten stall e2e (1) and the jump-while-stalled measurement (20).
