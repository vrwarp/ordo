# 58. Ticket: the give-up clock in apps/output/src/link-core.ts (track C1)

Builds on guidance 1 section C (items 12-18) and 6 #4, #6. Line numbers are at origin/claude/gallant-cray-w126y8.
State of the branch: link-core.ts has NO give-up, receipt stamp, flipCue or trace call yet (grep `giveup|goReceipt|
flipCue|monoNow` = 0 hits); link-trace.ts is the T0 stub (emit is a no-op); the constants exist
(picture-contract.ts:18 PICTURE_FIRST_DRAW_MS = 150; LinkTraceKind has 'giveup' at :98, `lateness` at :119; there is
no 'go' kind). So this ticket adds a new module and six wiring points. Not verified by running anything (read-only).

## 1. Changes

### 1a. New file apps/output/src/giveup-clock.ts (pure; no Date.now, no postMessage)

```ts
import { PICTURE_FIRST_DRAW_MS, monoNow } from './picture-contract.ts';
export type GiveUpEntry = { cue: number; receipt: number; sendAt?: number; due?: number; fired?: number };
export class GiveUpClock {
  private e?: GiveUpEntry;
  private timer?: ReturnType<typeof setTimeout>;
  constructor(
    private fire: (e: GiveUpEntry, now: number, lateness: number) => void,
    private now: () => number = monoNow,
  ) {}
  /** In the message handler, BEFORE the state is applied. A second GO for the same cue keeps the first stamp. */
  go(cue: number): void {
    if (this.e?.cue === cue) return; // dup GO / resync replay: first receipt stays
    this.disarm();
    this.e = { cue, receipt: this.now() };
  }
  /** When the cue's job (or flipCue probe) is first sent and it is not ready. Idempotent: never re-anchors. */
  sent(cue: number): void {
    const e = this.e?.cue === cue ? this.e : (this.e = (this.disarm(), { cue, receipt: this.now() }));
    if (e.due !== undefined) return; // `missing` after the probe, a re-send: due does not move
    e.sendAt = this.now();
    e.due = Math.max(e.receipt, e.sendAt) + PICTURE_FIRST_DRAW_MS; // monotone: max of two mono stamps
    this.arm();
  }
  /** The cue was PRESENTED (ring flip / presented report for its cue). Not on flipAck 'ok'. */
  presented(cue: number): void {
    if (this.e?.cue === cue) this.disarm();
  }
  /** Called after EVERY applied message and on every render/host tick. */
  check(): void {
    const e = this.e;
    if (!e || e.due === undefined || e.fired !== undefined) return;
    const now = this.now();
    if (now < e.due) return;
    e.fired = now; // once per cue (6 #2 double fire with the watchdog)
    clearTimeout(this.timer);
    this.fire(e, now, now - e.due);
  }
  private arm(): void {
    clearTimeout(this.timer);
    this.timer = setTimeout(() => this.check(), Math.max(0, this.e!.due! - this.now()));
  }
  private disarm(): void {
    clearTimeout(this.timer);
    this.timer = undefined;
    this.e = undefined;
  }
  get entry(): GiveUpEntry | undefined {
    return this.e;
  }
}
```
Notes: `fired` keeps the entry (not cleared) so a late dup GO for the same cue does not re-arm; a GO for another
cue replaces it (guidance 6 #4: entries are per GO, never shared). A timer that fires early (clamped clocks) just
re-arms: in `check()` when `now < e.due` and no timer is pending call `arm()`.

### 1b. link-core.ts wiring (six points)

1. **Field** near :302 (`rearmTimer`): `private giveUp = new GiveUpClock((e, now, late) => this.onGiveUp(e, now, late));`
   and `private trace = new LinkTrace();` (import from ./link-trace.ts; C1 replaces the stub body).
2. **Stamp, :535-538** (`mirror.on('change', ({ event }) => ...)`). This is the handler that receives the GO.
   Before `this.onMirrorChange(...)`:

   ```ts
   if (event?.k === 'go') { this.giveUp.go(event.cueIndex); this.trace.emit({ kind: 'go', key: '', cue: event.cueIndex }); }
   else if (event === undefined) this.giveUp.go(this.link.mirror.state.live ?? -1);   // full state: a cue already live
   ```

   then `this.onMirrorChange(...)`, then `this.giveUp.check()` (apply-then-check, see 4). Do NOT stamp inside
   `sync()` (:1054): it runs in a microtask (`requestSync` :1006-1012) and can be re-run by any 'held' report, so
   a stamp there moves with unrelated messages. Needs the T0 contract change: add `'go'` to LinkTraceKind
   (picture-contract.ts:94-104) - guidance 1 #13 / 6 line 113. If the freeze forbids it, reuse 'arm' with the
   receipt mono and document it; the hold must not start at the ring's 'go'.
   Also the cached-state path (:526-531 `this.cachedState = state; this.onState()`): call
   `this.giveUp.go(state.live ?? -1)` there too - a restart has no GO, so receipt = boot and sendAt decides.
3. **sendAt, in the live loop :1121-1130.** Where C1 replaces `this.sendFlip(name, this.shown(lp.key), lp.at, ...)`
   for the slide layer on the picture path: if every live key is held -> send flipCue now; else, the first time a
   live job / fallback is sent for `live.slideCue`, call `this.giveUp.sent(live.slideCue)`. `sent` is idempotent,
   so calling it on every sync pass is safe and is what makes "already live at first send" = max(receipt, sendAt)
   - 150 (render restart :2330 'lost' / :2336 'restored', late rows, take-over): on 'lost' call a new
     `giveUp.resend(cue)` = clear `due`/`fired`/`sendAt` only, keep `receipt`, so the next `sent` anchors at the new
     sendAt. Guard (1 #14): arm only while the layer is NOT already showing its real key (`this.has(lp.key)` false
     and `this.flips[layer]?.key !== lp.key`); a re-draw of a slide that is on screen never arms.
4. **Apply-then-check order (6 #6).** Rename `onRender` (:2287) -> `applyRender`, `onAsset` (:2352) ->
   `applyAsset` (both `return` out of their switch, so a trailing line is unreachable today) and add

   ```ts
   private onRender(m: FromRender): void { this.applyRender(m); this.giveUp.check(); }
   private onAsset(m: FromAsset): void { this.applyAsset(m); this.giveUp.check(); }
   ```

   :656-657 keep pointing at onRender/onAsset. Same trailing `this.giveUp.check()` in `onTick()` (:745-748),
   `onHost()` (:753-765, the host's render tick status) and after the hub message in point 2. The message is applied
   synchronously first (heldSet at :2304-2311 updated, pictureHeld recorded), so at the check the best thing held is
   known. The microtask `sync()` is NOT awaited: `onGiveUp` reads `heldSet` directly, not the plan.
5. **onGiveUp(e, now, lateness)** (new, next to sendFlip :1681):

   ```ts
   const layers = PLAN_LAYERS.map((n) => ({ layer: LAYER_INDEX[n], key: this.bestHeld(n) }));  // picture > fallback > stand-in
   this.trace.emit({ kind: 'giveup', key: layers[LAYER_INDEX.slide].key, cue: e.cue, lateness });  // ALWAYS, even lateness 0 and even when the picture is what flips
   this.postRender({ t: 'flipCue', layers, cue: e.cue, at: now, fadeMs: 0 });
   ```

   `at: now` is `monoNow()` at the decision, NOT `lp.at` (today's sendFlip passes `lp.at`, the hub's wall-clock GO
   time, :1129/:1687). Reasons: hub time is another machine's Date clock (Q127.a forbids comparing it), and a past
   `at` makes the renderer treat the flip as already late (its fade starts from `at`, see the comment :1126-1128), so
   a give-up crossfade would be shown half-done. Scheduled GO (1 #16): if the hub `at` is in the future convert once
   at receipt, `atMono = receipt + (lp.at - clock.now())`, and use `due = max(receipt, sendAt, atMono) + 150` and
   flip `at = max(now, atMono)`; the wait until `atMono` is not hold. Nothing held at all (1 #19/#20): still write
   the record, send nothing, keep the previous cue, set `fired` (the watchdog owns the rest).
6. **Disarm, on presented only.** In `applyRender`: `case 'flipAck'` -> 'ok' does nothing to the clock; 'missing'
   -> start the fallback for the named layers and call `giveUp.sent(cue)` (no-op if due is set: 1 #18, no
   re-anchor); 'unsupported' -> old sendFlip path and `giveUp.presented(cue)`. Disarm where the render reports the cue
   presented (the ring 'flip' record / the telemetry field C1 adds carrying the last presented cue):
   `this.giveUp.presented(cue)`. Case this closes (6 #4b): ack 'ok' at +140, compositor then drops the frame; with
   disarm-on-ack nothing flips until the next message; with disarm-on-presented the +150 check re-sends the flipCue.
   After `fired`, a later pictureHeld for the same cue flips the picture normally (one flip, no second record).

## 2. Tests (apps/output/src/giveup-clock.test.ts, pure, `now` injected, vi.useFakeTimers({toFake:['setTimeout']}))

| #   | name                                 | setup -> assertion                                                                                                       | red-first mutation                                             |
| --- | ------------------------------------ | ------------------------------------------------------------------------------------------------------------------------ | -------------------------------------------------------------- |
| 1   | due is receipt + 150                 | now=1000 go(3); now=1010 sent(3) -> entry.due === 1160 (sendAt 1010 > receipt, max) ; with sent at the same instant 1150 | `due = sendAt + 150` only is green here: pair with #2          |
| 2   | a cue already live anchors at sendAt | go(3)@1000; resend/sent(3)@5000 -> due 5150, check()@5000 does not fire                                                  | `due = receipt + 150` -> fires at once                         |
| 3   | duplicate GO keeps the first receipt | go(3)@1000, sent@1000, go(3)@1080 -> due still 1150; fire at 1150 not 1230                                               | drop the `this.e?.cue === cue` return                          |
| 4   | sent twice does not re-anchor        | sent(3)@1000, sent(3)@1100 (missing after probe) -> due 1150                                                             | drop `if (e.due !== undefined) return`                         |
| 5   | fires once with lateness             | due 1150; advance now to 1185, check(); check() -> fire called once with lateness 35                                     | remove `fired` guard -> 2 calls; `lateness = 0` -> 35 expected |
| 6   | timer alone fires                    | sent@1000; vi.advanceTimersByTime(150) with now=1150 -> fire called, lateness 0                                          | delete `arm()`                                                 |
| 7   | check alone fires (dead timer)       | stub setTimeout to never run; now=1160 check() -> fired, lateness 10                                                     | make check() a no-op unless called from the timer              |
| 8   | presented disarms, ack does not      | sent@1000; presented(3)@1100; now=1200 check() -> no fire. Second: no presented -> fires                                 | disarm in a (new) `acked()`                                    |
| 9   | a new GO replaces the entry          | go(3) sent(3); go(4)@1100 sent(4) -> one timer, due 1250, cue 3 never fires                                              | keep the old timer                                             |
| 10  | monotone                             | `now` steps back 500 after sent -> due unchanged, no fire until now >= due                                               | compute due from Date.now                                      |

link-core.test.ts (new `describe('link worker core: give-up clock')`, uses `setup()` :62 with a real render
MessageChannel; push state with `stateMsg` :109 through `link.mirror`; fake 'setTimeout' + mock
`performance.now`):

- L1 "the GO is stamped in the message handler": deliver GO; before any microtask runs, trace has a 'go' record
  with mono = now; advance now 40 ms, flush microtasks -> record unchanged, due = receipt + 150. Mutation: stamp in
  `sync()`.
- L2 "duplicate GO 80 ms later -> give-up at first + 150" (1 #12): assert flipCue posted at 150 not 230.
- L3 "apply then check, picture lands at due + 5" (6 #6): timer blocked; at due+5 deliver the render 'held'
  (:2304) holding the picture key -> exactly ONE flipCue, its slide key is the picture (not the stand-in), and
  one 'giveup' record with lateness 5. Mutation A: check before apply -> two flipCues (stand-in then picture).
  Mutation B: skip the record when the picture is held -> 0 records.
- L4 "flip at is the mono instant, not hub time": state.at = Date-based hub time far from mono -> flipCue.at ===
  mocked monoNow at fire. Mutation: pass `lp.at`.
- L5 "flipAck ok does not disarm": not-ready GO, post flipAck 'ok' at +140, no presented -> a flipCue at +150;
  then with a presented report at +145 -> none. Mutation: disarm on ack.
- L6 "render tick fires it with a dead timer": setTimeout never runs; `core.onTick()` (and separately `onHost`)
  at +160 -> flipCue + record lateness 10. Mutation: remove the check from onTick.
- L7 "render restart re-anchors": cue live, post 'lost' then 'restored' at +5000 -> no flip at once; give-up at
  restore-send + 150. Mutation: `due = receipt + 150`.
- L8 "a re-draw of the slide on screen never arms" (1 #14): live key held, unitRefresh re-draw 600 ms -> no
  'giveup' record, no stand-in flipCue.
- L9 "scheduled GO at = receipt + 80": no flip before +80; due = +230; hold measured from atMono.
- L10 "nothing held at due": record written, no flipCue, previous cue's flips untouched.

## 3. Order / dependencies

1. Contract: add 'go' to LinkTraceKind (+ bounds/contract suite) - blocks L1 and the e2e hold (flipring.ts:265
   must use max(goReceipt, sendAt)).
2. giveup-clock.ts + tests 1-10 (no dependency; can land first, red-first per row).
3. LinkTrace real body (C1) -> wiring points 1, 2, 4 (stamp + checks; inert while nothing calls `sent`).
4. flipCue/flipAck/presented wiring (points 3, 5, 6) with L1-L10; needs the render side's presented report
   (track R) - until then L5 uses a faked message on `render.port2`.
5. Watchdog shares `fired` per cue (6 #2): it calls the same `onGiveUp` path, never its own flip.

## 4. Corrections found on a second read of the contract (apply these over section 1)

- **Contract conflict on flipCue.at.** packages/renderer/src/picture-contract.ts:168-179 documents FlipCue `at` as
  "hub time as `flip`'s", while its own header (:13) says every `at` that crosses a thread is `monoNow()`. Point 5
  above (flip `at` = monoNow at the decision) needs that doc comment changed in the contract-freeze step, and the
  render side (track R) must compare `at` with monoNow, not its hub-clock estimate. Decide this BEFORE C1 and R
  diverge; test L4 is the link half, R needs the mirror test ("flipCue.at = monoNow() - 1 flips on the next
  frame, fade starts at presentation").
- **FlipCue needs `seq`** (:178, answered by FlipAck.seq): add a link flip counter `private flipSeq = 0` and send
  `seq: ++this.flipSeq`; store `{seq, cue}` of the last flipCue so a stale flipAck 'missing' (older seq) is ignored
  and never calls `giveUp.sent`.
- **The presented signal already exists**: telemetry carries `tel.slideCue` / `tel.slideFlipAt` (read at
  link-core.ts:2726). Disarm in `applyRender` `case 'telemetry'` (:2296-2300): after `this.tel = m.tel`,
  `if (m.tel.slideCue !== undefined) this.giveUp.presented(m.tel.slideCue)`. Telemetry is periodic, so the disarm
  can lag a frame or more: that is safe only because a fire after presentation finds the key live and must then
  send nothing. Add to `onGiveUp`: if `this.tel.slideCue === e.cue`, write no record and return (test L11:
  "presented at +140, telemetry arrives at +170, check at +150 -> no flipCue, no 'giveup' record"; mutation: drop
  the guard -> a spurious record that the hold verdict would subtract as lateness). If R adds a prompt
  per-flip report, prefer it and keep the telemetry path as the backstop.
- Verify `event.k === 'go'` / `event.cueIndex` against the mirror's change payload before coding point 2 (the
  reducer event at link-core.ts:1079 is `{ k: 'go', cueIndex, at }`; the wire event name was not checked here).
