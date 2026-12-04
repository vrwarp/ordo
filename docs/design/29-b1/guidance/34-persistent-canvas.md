# 34. Persistent canvas (post-B1): what it is, design, tests, size

Read-only advice. Nothing here belongs in the B1 PR except three sentences of docs (section 6).

## 1. What the plan item refers to (ranked by evidence)

No document defines "persistent canvas". It appears only as a list entry: recovered-knowledge.md:28 (Q108: "the
persistent canvas and WebGPU composite scale come after B1"), :179 ("Later"), rebuild-plan.md:60 ("Dormant by
design"), e2e/reportonly.ts:6. Two readings; the evidence favours the first.

**Reading 1 (most likely): the render worker's Canvas 2D output canvas keeps its pixels between frames, so a still
frame is not redrawn.** Evidence:
- It is always paired with Q108/Q114 (3840 on the 2-CPU LibreOffice hub, arms J/K/L/N) and with "WebGPU composite
  scale": both are 4K frame-cost items, not restart items.
- recovered-history.md:567 gives the owner-facing wording of the same list: "reworking how the output canvas is kept
  between frames".
- recovered-history.md:545 describes the partial version the old branch had: "On Canvas 2D, a window wider than 1920
  only redraws when something on it changed, which saves a 33 MB copy per frame."
- The rebuild does not have it: engine.ts `drawFrame` (:591-596) calls `c.draw` every frame, and canvas2d.ts
  :148-155 does a full-frame `'copy'` drawImage (or fillRect + every layer) each time, 33 MB at 3840, 60 times a
  second, on a software canvas, in the same 2 CPUs the asset worker and LibreOffice need.

**Reading 2 (the one the brief suggested): the host's hold canvas made permanent**, an always-painted layer under
the live canvas so a worker restart or device loss never shows blank. Nothing in the recovered documents calls this
"persistent canvas", but it is a real gap of its own (section 4) and it touches Q129 and the watchdog, so both are
covered. They are independent pieces of work; do not merge them into one change.

Proposal: rename the item in the "known limits / what comes next" list (guidance 19 line 78) to two plain entries:
"Canvas 2D: still frames are redrawn every frame (4K cost)" and "the hold image is half resolution and can time
out". That removes the ambiguity for whoever picks it up.

## 2. Reading 1: the problem

Scenario -> outcome today (rebuild branch):
- 3840 window on Canvas 2D (no GPU, SwiftShader refused, odd machine), a still slide: one 33 MB copy per frame for
  nothing. Outcome: a core is busy while idle; a GO's picture decode and fallback draw compete with it; late flips
  and long permit waits in J/K/L at 3840 on 2 CPUs (the reason those arms are report-only).
- Same at 1920: 8.3 MB per frame. Smaller, but the same waste; recovered-history.md:148 records "+0.4 to +1.1 late
  flips per 19 GOs on a software canvas".
- WebGPU is not affected the same way (a draw is a few quads), but an unchanged frame is still submitted.

## 3. Reading 1: design options (ranked)

**Option A (recommended): a per-frame "changed" verdict in the engine; skip `c.draw` when false.** A 2D
OffscreenCanvas from `transferControlToOffscreen` keeps its bitmap when nothing is drawn in a rAF turn, so skipping
is safe on Canvas 2D. A frame must be drawn when any of these holds:
1. a layer is fading, has an in-place fade (`incoming`), or flipped this tick (`l.fading`, `l.flipPending`, a change
   of `l.flips`: the same fields the snapshot code reads at engine.ts:544-550);
2. a video slot presented a new frame, or a scene with a playing video is live (`sceneVideoPresent`);
3. the clear colour changed (canvas2d.ts `clearKey`), the test pixel changed (`updateTestPixel`), the compositor was
   created or rebuilt, or a fresh canvas was adopted (`t:'canvas'`);
4. a live stack's content was replaced without a flip (late parts, a stand-in swapped for the picture under the
   same cue: Q129 (a)).
   Put the verdict in the engine, not in canvas2d.ts: the engine already owns 1-4, and canvas2d.ts is a digested
   source of the picture version (notes/A.md:112-116), so editing it forces a re-record. Start with Canvas 2D at every
   width (not only > 1920: the width test in the old branch was an artefact of where it hurt). Leave WebGPU drawing
   every frame in the first change: a presented-but-unchanged swap chain has `desynchronized`-like subtleties and the
   gain is small.

Hazards to design for, each needs a test:
- **A missed invalidation is a stale screen**, the worst failure this system has. Make the default "draw", and
  list the reasons to skip, not the reasons to draw: skip only if (no layer changed since the last drawn frame)
  AND (no video) AND (same clear) AND (same canvas). Add a safety redraw every 1 s so a missed case heals itself.
- **Frame accounting.** `clock.presented/missed`, the flip ring, the trace ring ("every frame slower than 25 ms",
  Q111.a) and `realFramesBetween` count frames. A skipped frame must still tick the clock and layers; only the draw
  is skipped. Record skipped frames as their own counter (`stillFrames`) so arm verdicts do not read a quiet window
  as a stall.
- **Heartbeat and silence.** host.ts `RENDER_SILENT_MS = 200` and link-core.ts `RENDER_SILENT_MS = 1000` judge the
  worker by its beat. The beat must come from the rAF turn, not from the draw.
- **Snapshots.** engine.ts:551 takes a snapshot every `snapEvery` ms even when still. With a still verdict, skip
  the snapshot too unless a flip settled (the hold copy is already current). That removes a second periodic 4K
  readback.
- **First frame after a skip run.** The first drawn frame after seconds of skipping must not be late: no lazy
  allocation on that path (scratch canvases are already made in `prepare`).

**Option B: dirty rectangles** (redraw only the rect that changed). More saving during sprite fades, far more
state, and canvas2d.ts changes. Not worth it until A is measured.

**Option C: stop the rAF loop when still, restart on a message.** Saves the tick as well, but breaks the heartbeat,
the frame clock (`frameMs`, `fps`), and flip scheduling at a hub time. Reject.

## 4. Reading 2: the hold canvas (host.ts), what is weak today

Facts: `<canvas id="hold" hidden>` (apps/output/index.html:11). Each snapshot is copied onto it on the main thread
(host.ts:783-791, `paintHold` :942). It is shown, and the live canvas hidden, for reasons `restart` (:247, :354),
`silent` (:908), `lost`; it comes down on a covered view of the current render generation + 200 ms (:584-593), on
`restored` + 100 ms, or at `HOLD_MAX_MS = 20 s` / `HOLD_LOST_MAX_MS = 30 s` (:913-922).

Scenario -> outcome today:
1. Render worker killed on a 4K screen: the audience sees a 1920x1080 copy upscaled 2x (`snapshotSize` :73, half
   size). With B1's 1080 default (Q105.a) the usual hold is 960x540 upscaled 2x on a 1080 screen, the same as main
   (notes/C2.md:82-83). A soft slide for 0.3-1 s. Text edges visibly soften and then snap sharp.
2. The copy is up to 500 ms old (`SNAP_IDLE_MS`), 140 ms after a settled flip (`SNAP_MIN_MS`). A crash within
   140 ms of a GO holds the previous cue; chaos-output.spec.ts compares against the value before the kill, so this
   is accepted behaviour, not a bug.
3. Device lost before any snapshot: `paintHoldBlack` (:926). Black, correct.
4. A rebuild that takes longer than 20 s: the hold is removed and the canvas under it is shown, which may be white
   or empty (:918). Rare, but it is the one path where the screen can go wrong on its own timer.
5. `raiseHold` shows nothing if `holdPainted` is false (:872): a crash before the first snapshot shows the dead
   canvas (possibly white).

Options (ranked):
- **H1 (small, recommended first): full-resolution hold after a settled flip.** Keep the half-size periodic copy;
  when a flip has settled and nothing is fading, take one full-size snapshot (the frame will not change until the
  next GO). Cost: one 8.3 MB (1080) or 33 MB (4K) main-thread copy per GO, off the GO's critical path. Guard at 4K:
  only when the previous snapshot finished and the engine is still. With Option A in place this is nearly free,
  because a still engine has spare time; do A first.
- **H2: never uncover on a timer while the canvas underneath is not proven drawn.** Replace the 20 s removal with
  "keep holding, raise the degraded line / alarm, let the supervisor escalate to a window reload". A frozen correct
  slide is better than a white one.
- **H3: paint the hold black at start-up** so case 5 holds black instead of a dead canvas.
- **H4 (the literal "persistent canvas"): the hold canvas is always visible under the live canvas**, and the live
  canvas is simply hidden when its worker dies. Saves the show/hide logic, but an always-composited second
  full-screen canvas costs the browser compositor a layer every frame and makes the half-resolution copy visible
  during any transparent moment. Not recommended; H1-H3 give the benefit without it.

## 5. Interaction with the stand-in (Q129 (a)) and the watchdog (Q123/Q128 (a))

- Different workers, different failures. The watchdog respawns the **asset** worker; the render worker and its
  canvas stay alive, so the hold canvas must NOT be raised for an asset stall (guidance 1-race.md:143 already says
  this; host.ts :867-898 hides the live canvas and has its own timers). The stall path is: flip the stand-in held
  in the render worker's per-layer slot, respawn, re-issue the live cue's fallback.
- rebuild-plan.md:37 says "flip the stand-in (or hold image if the stand-in is not held)". Under Q129 (a) read
  "hold image" there as "the last frame stays on the live canvas" (do nothing), not as `raiseHold`. Worth one
  sentence in the plan so no worker wires `raiseHold` into the watchdog.
- A **render** worker restart loses the stand-in slots with the worker. After the rebuild, the link re-arms the live
  cue; the hold stays until the covered view of the new generation (:584-593). The new worker's first content may
  be the stand-in (arrives first, cheap) and then the picture: the hold may come down on the stand-in. That is
  correct (the right cue, drawn whole) and must not be "fixed" by waiting for the picture; state it in the test.
- Option A x stand-in: replacing a stand-in by the picture under the same cue is a content change without a cue
  change. It must set the changed verdict (rule 4). This is the most likely missed invalidation; write its test
  first.
- Option A x watchdog: the asset worker's heartbeat and the render worker's beat are separate; skipping draws must
  not slow either. A stall flip (stand-in) arriving during a skip run must draw on the next rAF turn.
- H1 x stand-in: do not take the full-resolution hold copy of a stand-in frame as "settled" if the picture is still
  wanted; take it, then take it again when the picture lands (the settled-flip rule already does this if the
  swap counts as a flip; if it is an in-place replace, count it explicitly).

## 6. For B1 itself (now)

1. Change nothing in code. Both items are correctly dormant.
2. Docs/PR body: say plainly that on a screen without WebGPU every frame is redrawn even when still, that this is
   the main known cost at 3840 on 2 CPUs (Q108/Q114 report-only arms), and that the hold image during a renderer
   restart is half resolution (960x540 at the 1080 default, unchanged from main).
3. Plan wording fix: "hold image" in the stall path means "leave the live canvas as it is" (section 5).
4. If a 4K arm prints a bad number in the final gate, do not start Option A inside B1: canvas2d.ts and engine.ts
   are digested/hot sources and the change needs its own gate.

## 7. Tests (for the later change)

Unit (packages/renderer):
- engine "still frames": N ticks with nothing changed -> `draw` called once, `stillFrames` = N-1, clock.presented
  still advances, heartbeat still posted.
- One test per invalidation: flip, fade in progress, in-place fade, video frame pushed, clear colour change, test
  pixel change, compositor rebuild, fresh canvas, stand-in replaced by picture under the same cue (rule 4).
- Safety redraw: after 1 s of skips a draw happens.
- Mutations: remove each invalidation in turn; each must turn a test red (same style as the existing m-series).
- Snapshot: no periodic snapshot while still; one after a settled flip.
- host "full hold" (H1): `snapshotSize` unchanged for the periodic copy; a settled-flip message requests full size;
  `paintHold` keeps the previous copy when a full-size bitmap fails.
- host H2: at the time limit with the canvas unproven the hold stays and an alarm is raised.

End to end:
- chaos-output.spec.ts already samples the test pixel and a picture pixel every 100 ms across a render kill; add a
  sharpness sample for H1 (a 1 px line in the fixture stays 1 px on the hold) at 1080 and at `?res=3840x2160`.
- A pixel test for Option A: GO, wait 2 s still, read a pixel (unchanged), GO again, the first flip is not late
  (flip ring), on `?compositor=2d` or the equivalent switch.
- Arms J/K/L/N at 3840 on the LO hub before and after: this is the acceptance measure. Print idle CPU of the output
  process (or `longTasks`/`missed` over a 10 s still window) before and after; expect the still-window render cost
  to drop to near zero. Only then propose to the owner that Q108's report-only status be narrowed; that is an owner
  decision, not an engineering one.

## 8. Size

- Option A (engine verdict, Canvas 2D only, counters, tests, mutations, docs/14 section): about 150-250 lines of
  source, 300-400 of tests; one worker, one day including the 3840 before/after runs. Touches engine.ts (hot,
  digested: re-record the drawing-source digest once, at integrate), not canvas2d.ts.
- H1 + H2 + H3 (host.ts, host-protocol.ts, engine snapshot request, chaos spec): about 100-150 lines of source,
  150-200 of tests; half a day. host.ts only, no digest.
- Order: A first (it frees the time H1 spends), then H1-H3, then re-measure 3840 with WebGPU composite scale (the
  other Q108 item) as its own change. Three small PRs, not one.

## 9. Uncertainty

- Reading 1 is inferred from three list entries and one owner-facing sentence; no brief or code for it survives
  in the documents read. If the owner or an old branch (b1/integrate, not present in this checkout) says
  otherwise, section 4 is the alternative.
- "A 2D OffscreenCanvas keeps its pixels when nothing is drawn in a frame" is standard behaviour and the old branch
  relied on it at > 1920, but `desynchronized: true` (canvas2d.ts:106) deserves one pixel test on the pinned
  Chromium before trusting it.
- No measurement was run for this note; the costs are from the documents (33 MB per frame at 3840) and arithmetic.
