# 6. Timing bounds and their math (advisor, read-only; branch head 38ee080)

Scope read: apps/output/src/picture-contract.ts, bounds.test.ts, picture-decode.ts; packages/renderer/src/
picture-contract.ts, ring.ts, cue-flip.ts; apps/output/src/render.worker.ts; e2e/flipring.ts; design/29 b1:chain block;
docs/b1-contracts.md table; notes/B.md, phase0.md; plan + owner answers. C1 (link race, watchdog decision, lag meter,
link trace producer) is NOT built yet, so several items are "build it this way" rather than "this line is wrong".
The pinned constants themselves are right (150; 150 + 2000/60 = 183.33; 150; 120/400; 25). The problems are in what
they are measured against.

## Ranked findings

### 1. BLOCKER. Q128(a) is not what the code and docs state; as worded, the 400 ms limit can never fire, and 120 ms false-fires today

- picture-contract.ts:44-50, design/29 chain point 4 ("a job past 400 ms while a live cue waits"), b1-contracts.md
  rows, bounds.test.ts:59-61 (pins that sentence): all still Q123 wall-time-in-flight. Q128(a) overrides: only time
  with NO progress counts. Phase 0: 231 of 670 healthy jobs run > 400 ms. If C1 builds from the constant comment or
  the chain block -> healthy worker killed on most cold photo-heavy fallbacks, respawn, same job re-issued, killed again
  (livelock on that cue). Change the comment, the chain sentence and the pinned test string in one commit.
- Logic hole in Q128(a) as worded ("no heartbeat, no decode settle, no slice end"): the timer beat (every 40 ms,
  picture-decode.ts:163-167) keeps arriving while the thread is idle awaiting an async decode. If a beat counts as
  progress, rule (a) is subsumed by rule (b): any 400 ms without progress already had 120 ms without a beat. Scenario:
  createImageBitmap / cache read never settles, event loop alive -> beats forever -> never STALLED -> the single
  picture slot (pool 1, slot 1; notes/B.md) is held forever -> every later cue shows only stand-in/fallback, no
  respawn. Build two classes: liveness = any beat (120 ms); job progress = span start/end, decode settle, slice end
  ONLY (400 ms, while a live cue wants a result). `AssetBeat` does not say why it was sent (notes/B.md:71-72): C1
  must take job progress from `JobSpan` + `PictureReport` only, or T0 adds `why` to the beat. Then check the 400 against
  the longest single no-event stretch of a healthy job (one 12 MP decode under 3-in-flight contention on 2 CPUs):
  Phase 0 gives job totals, not the longest gap between settles. Measure before trusting 400.
- 120 ms false stall today: slices are NOT capped at 50 ms (notes/B.md:69-70; Phase 0 max 143.4 and 169.5 ms).
  Q128(a) requires the cap. Until Track B caps slide-draw and prepare slices, a 169 ms slice -> no beat for > 120 ms
  -> healthy worker killed mid-draw of the live cue -> re-issued -> same slice -> killed again. Either the cap lands
  before C1's watchdog is switched on, or the watchdog ships with a respawn backoff (no second kill for the same key
  within N s). ADMIT_WINDOW_MIN_MS = 170 (picture-contract.ts:75) documents the uncapped slice; after the cap, re-derive.
- bounds.test.ts:81 `WATCHDOG_STANDIN_MS >= JOB_HARD_LIMIT_MS + FRAME` is the Q123 derivation. Under Q128(a) a thread
  stall is caught by the beat rule at about 80-120 ms after the stall begins (+ check granularity + one frame), the
  no-progress rule at 400 + check period + frame + two message hops (a 40 ms check period gives up to ~460 > 450).
  Keep 450 as "about", do not assert <= 450 anywhere, and state the check period.
- The stall e2e (thread blocked 10 s, limit 1000 ms) exercises only the beat rule; mutation m11 cannot tell a broken
  400 rule from a working one. Add a unit case (beats keep coming, no span/settle for 400 ms -> STALLED; with a settle
  at 390 ms -> not) and a mutation "beats count as job progress" -> red.

### 2. HIGH. Watchdog judged on link receipt time -> a link stall reads as a worker stall

Not built yet; the trap: link blocked 130 ms (its own lag), on wake the watchdog timer callback runs before the queued
beat messages are dispatched -> "no beat for 120 ms" -> healthy worker terminated and, per plan 1.3, the stand-in
flipped over a good live picture. Build: judge on `beat.at` (worker monoNow) AND require the link to have been
responsive: on timer fire, if the link's own gap since its last turn is > ~20 ms (LAG_METER_MIN_GAP_MS), defer the
verdict one macrotask (MessageChannel hop) so queued beats land first. Same after system sleep/resume.
Also: rule (b) has no "while a live cue wants a result" qualifier (chain point 4 reads as if both flip the stand-in).
Stand-in flip only if the live cue is not yet presented; otherwise respawn only. Unit test: stall with the live cue
already shown -> no flip message.
Double fire: stall in the first 150 ms -> beat rule (~+120..170) and give-up (+150) both want to flip the stand-in.
Make the flip idempotent per cue and emit one 'giveup' record (m7/m11 tests count records).

### 3. HIGH. Ring 'flip' is stamped with the rAF timestamp, 'go' and GoMark with monoNow -> flip can precede its GO

render.worker.ts:63-66: `afterFrame(performance.timeOrigin + ts)`; cue-flip.ts:68-69 `go(m.cue, monoNow())`,
cue-flip.ts:130 `ring.flip(p.cue, at)`. In Chromium a worker rAF `ts` is the frame's begin time, which can be several
ms (under load tens of ms) before the callback runs. Scenario (2 CPUs, render thread busy 10 ms after vsync V): link
receives GO at L > V, posts flipCue, render handles it at T > L (go.at = T), then the rAF callback for V runs and the
ready cue goes live -> flip.at = V < L. e2e/flipring.ts:263 `flips.find(f => f.cue === go.cue && f.at >= go.at ...)`
finds nothing -> the GO is classed 'unseen' (LOST) or 'superseded' although it was drawn in under a frame. Also
ring `at` is then not monotonic in `seq` (realFramesBetween coverage uses first/last `at`). Fix (Track A, one line):
stamp the flip with `max(timeOrigin + ts, the go's at)`, or simply monoNow() at the callback (later, hence
conservative for the bound). Keep the rAF ts only for frame durations. Same for `pictureHeld.at` vs flip.
Secondary: add a one-time guard that `ts` is on the worker's time base (|ts - performance.now()| < 1 s on the first
frame, else use performance.now()); the setTimeout fallback (render.worker.ts:60) already passes performance.now().
`wallNow` (render.worker.ts:72) is monoNow under a wall-clock name: rename or import monoNow.

### 4. HIGH. The flip itself is still scheduled in hub time; the monotonic deadline does not cover ack -> present

FlipCue.at is hub time (picture-contract.ts FlipCue; cue-flip.ts:88 -> engine.ts:439 requestFlip(..., hubNow());
stacks.ts:298 flipDue(now, flipAt)), and hubNow = mono + clockOffset (link-core.ts:2523-2530, resent on a 0.5 ms
change). Scenario: hub clock re-sync or hub restart lowers the offset by 200 ms between flipCue and the frame (or the
hub stamps the GO with a lead, or the screen's clock is ahead of the hub): flipAck 'ok' at +5 ms, link stops its
give-up, the layer flips at +205 ms -> hold 205 > 183.3 with no give-up, no lateness to subtract; "wall-clock step or
hub skew changes nothing" (C1 test 3) is false end to end. Q127.a says hub time is never used for a deadline. Build:
(a) for a B1 GO flip the link sends `at` = "now" (hubNow at send, or a sentinel 0 = next frame), never the hub's
stamp; and (b) the give-up is disarmed by the cue PRESENTED (a render report / ring flip), not by flipAck 'ok'; at due
with ack-but-not-presented, re-send the flip with at = 0. Add C1 test: offset steps -200 ms after the ack -> still
presented by +150 + frame.

### 5. HIGH. classifyLost applies lateness per CUE and the lag meter per WINDOW -> over-subtraction hides late holds

e2e/flipring.ts:267 `input.holds?.get(go.cue)`: (i) a cue GOed twice in one window (back/forward, arm L/N scripts)
shares one entry: GO#1's give-up fired 100 ms late, GO#2 holds 280 ms with a punctual timer -> 280 - 100 = 180 "ok".
(ii) `lagMs` is documented as "largest gap in the window" (flipring.ts:137): a single 120 ms link gap anywhere in a
333 s window subtracts 120 ms from every GO -> a real 300 ms hold passes. Key `holds` by GO index and pass, per GO,
only link gaps that overlap [go.at, flipAt] (and only the lateness of that GO's own 'giveup' record, matched by
mono in [go.at, successor)). Add mutation: window-wide lag -> red on a synthetic late GO.
Related: `holdVerdict` subtracts give-up lateness even when the give-up did not cause the flip; with (i)/(ii)
fixed this is acceptable (same link stall), keep max(), never sum (current code is right: flipring.ts:177).

### 6. MEDIUM. Order of "apply message" vs "check deadline" on a link message; lateness with no give-up

Plan 1.2: the deadline is checked on every link message. If the check runs BEFORE the message is applied: timer 20 ms
late, `pictureHeld` arrives at due + 5 -> give-up flips the stand-in, then the picture replaces it one frame later
(needless flash, two flips, S1 residue noise). If the message is applied first and the give-up is then skipped
because something is held: flip at ~+172..190, no 'giveup' record, no lateness, lag meter saw < 20 ms -> hold 185 >
183.3 = LOST although the only cause was the late timer (exactly the Q116 case). Build: apply the message, then run
the check; when now >= due the give-up fires, flips the best thing held (picture > fallback > stand-in) and ALWAYS
writes the 'giveup' record with lateness = now - due. Unit test both orders (extend C1 test 3/9; m7 covers it).

### 7. MEDIUM. 183.3 has no slack on the stand-in path, and the measured end is the frame start, not the present

Path at give-up: due (+150) -> [timer lateness, subtracted] -> postMessage link->render -> next rAF (<= 16.7 ms at 60
Hz) -> flip stamped at frame begin. So normal = 150 + <= 1 frame + hop: one frame of margin at 60 Hz. But: (a) if the
give-up comes from the render-tick check (timer dead), add a render->link hop and up to a frame before the check,
all of which IS "lateness" only if recorded as now - due (finding 6); (b) a single render frame of 34+ ms at the wrong
moment (ring stall-run; printed, "never changes a class") -> hold > 183.3 -> LOST, with nothing subtracted because the
lag meter is the link's, not the render's. On 2-CPU SwiftShader runs this is the likely residual flake of arm L.
Decide and state it: either a render stall is a real late GO (then expect a rate and put it under the Q118-style
statistics), or print the stalled-frame attribution beside each 'late' so a STOP can be diagnosed in one read.
(c) At a 30 Hz or 50 Hz panel "two frames" is 66.7/40 ms: the constant is a 60 Hz test bound only; never use
HOLD_BOUND_MS for a venue alarm (Q105.d Diagnostics). (d) Because flip.at is the frame begin, real photons are one to
two frames later: the two-frame allowance is not also a present allowance; do not add another frame anywhere
(FRAME_MS re-export at flipring.ts:341 invites `+ FRAME_MS`; plan 1.5 forbids it for arm I as well).

### 8. MEDIUM. GoMark source and the 'superseded' deadline

- LinkTraceKind (picture-contract.ts:93-104) has no GO-receipt kind. The hold must start at the link's receipt
  (Q127.a). If an arm takes the ring's 'go' record (the render's receipt of flipCue, which for a not-ready cue is sent
  at +150 or when the picture lands) as GoMark.at, every hold reads as about one frame and the 183.3 bound is vacuous;
  a superseded cue has no 'go' at all. Add a 'go' trace kind stamped at receipt (mono), or define 'arm'/'send' as
  that mark explicitly, and assert in the arm that GoMark.at <= ring go.at for the same cue.
- flipring.ts:265 uses go.at + 150 for 'superseded'; for a cue already live at first send due = max(goReceipt, sendAt)
  - 150. Restart/take-over e2e must pass the mark as max(goReceipt, sendAt) or those cues are classed 'unseen' (lost)
         when a successor arrives inside the real deadline. Boundary is strict `<` on both sides (successor exactly at
         +150 -> 'unseen'): fine, but the link must use the same comparison (give-up at now >= due).
- A stand-in flip at +150 must write a ring 'flip' for the cue (it goes through flipCue with the stand-in key),
  otherwise Q125's "stand-in at +150" reads as 'unseen'. Conversely a cue whose ONLY flip is the stand-in is 'ok' to
  the classifier: print "stand-in only" separately so Q125's 0.6-1.3 s full-slide time stays visible.

### 9. LOW. Constants/tests that disagree with their own comments

- HEARTBEAT_MS 40 "three beats inside one miss window" (picture-contract.ts:53-56, table row); the third beat lands
  AT 120, and bounds.test.ts:85 only checks 2 x 40 < 120. Say "two", or use a strict 3 x HEARTBEAT_MS < MISS (36).
  With progress beats at >= beatMs/2 (picture-decode.ts:184) the healthy worst gap is one slice length, so the real
  invariant to test is slice cap (50) + HEARTBEAT_MS (40) < HEARTBEAT_MISS_MS (120): add it once the cap exists.
- LINK_TRACE_RECORDS derivation "about 12 records a GO": with `watch`, spans cover slide/image/warm jobs too
  (JobSpan.kind), 2 records each; a jump GO has 2 jobs + 1 warm + up to 3 cancels (Phase 0) plus image spans on a
  photo slide (9 photos -> 18 records if 'image' spans are traced). If beats or image spans are ever written to the
  trace, 65,536 wraps inside arm N (dropped > 0 = STOP). Do not trace beats; bound or exclude 'image' spans; assert
  the measured records/GO in arm N's output.
- bounds.test.ts:44 `toFixed(1) === '183.3'` and flipring.test.ts:129 `holdVerdict({holdMs: 183.3}).ok`: fine.
  Precision: monoNow is epoch-based (~1.8e12 ms), Float64 ulp there is 0.00024 ms: no issue for differences.
- RING_STALL_MS 25 < 33.3: on a 30 Hz head every frame is one endless stall run; it straddles every window and is
  never counted (attribution only, harmless). 50 Hz (20 ms) is under 25: fine.

## Clock-base summary (what must hold in C1)

- One base for every comparison: monoNow() = timeOrigin + performance.now(), same-process workers share it
  (clamped to 0.1 ms; fine). Never subtract a bare performance.now() (link-core.ts:388, 747 lastTick; lanes.ts:185
  default clock) from a monoNow value: the lag meter and due must both be monoNow.
- Hub time appears in exactly one place, FlipCue.at; see finding 4. Date.now() only in trace `t`.
- rAF `ts` only for frame durations; event stamps from monoNow() (finding 3).

## Not verified (time limit)

C1 code does not exist yet; the lag meter, link-trace producer and arms L/N/H were not readable. Engine behaviour for
`at` in the past/future was read only at stacks.ts:298 / engine.ts:439 level. No tests were run.
