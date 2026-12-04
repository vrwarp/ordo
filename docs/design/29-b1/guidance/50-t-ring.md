# 50 t-ring: FlipRing layout for what / go / flipSeq / drawn, size re-derivation, afterFrame stamping

Branch read: origin/claude/gallant-cray-w126y8. Builds on 21 (contract D8, RingRecord), 6 #3 (flip stamp), 13 #4
(drawn), 14 (m9/m9b). Note: the worker is apps/output/src/render.worker.ts (not packages/renderer).

## 1. Changes

### 1a. packages/renderer/src/picture-contract.ts

- :213-227 RingRecord: add `flipSeq: number; go: number; what: ContentWhat; drawn: boolean` (21's shape + drawn).
  Doc: "go/flip: FlipCue.seq, FlipCue.go; stall-run: 0, 0, 'other'. `drawn`: flip only: the engine drew the frame
  the cue went live on; always true on go and stall-run." :208-211 comment updated to say so.
- :40-44 FLIP_RING_RECORDS comment: re-derive (1d). Value stays 65_536.
- Export a code table next to WHAT_ORDER so ring and helpers share it:
  `export const WHAT_CODES: readonly ContentWhat[] = ['other', 'picture', 'fallback', 'stand-in'];` (index = code;
  0 = 'other' so a zeroed slot / stall run reads 'other' with no write).

### 1b. packages/renderer/src/ring.ts

Layout: keep one array per field (no DataView, no packing into `kind`: `kind` stays readable and m-mutations stay
one-liners). Add three arrays, ctor :34-39:
```ts
private readonly flipSeq: Int32Array;   // FlipCue.seq; 0 on a stall run
private readonly goId: Int32Array;      // FlipCue.go;  0 on a stall run  (field named goId: `go` is the method)
private readonly flags: Uint8Array;     // bits 0-1 = WHAT_CODES index, bit 2 (0x04) = drawn
```
Constants at :3-6: `const WHAT_MASK = 0x03; const DRAWN = 0x04;` and a module-level
`const whatCode = (w: ContentWhat): number => (w === 'picture' ? 1 : w === 'fallback' ? 2 : w === 'stand-in' ? 3 : 0);`
(branch chain, not indexOf/Map: no allocation, @hot safe).
- write() :47-58 gains `flipSeq: number, go: number, flags: number`; writes all three EVERY time (a slot is reused
  after wrap: an unwritten field would leak the overwritten record's value; this is the main bug risk).
- go() :61 -> `go(cue: number, at: number, flipSeq = 0, go = 0, what: ContentWhat = 'other'): void` ->
  `write(KIND_GO, at, cue, 0, 0, flipSeq, go, whatCode(what) | DRAWN)`.
- flip() :68 -> `flip(cue, at, flipSeq = 0, go = 0, what: ContentWhat = 'other', drawn = true)` ->
  flags `whatCode(what) | (drawn ? DRAWN : 0)`.
  Defaults keep the 6 existing tests and cue-flip.test.ts compiling; remove the defaults once cue-flip.ts passes all
  (preferred: no defaults in the final diff, so a forgotten argument is a type error).
- frame() :91 -> `write(KIND_STALL, at, -1, 1, dur, 0, 0, DRAWN)`. The in-place extend path (:84-89) touches none of
  the new arrays.
- snapshot() :100-108 adds `flipSeq: this.flipSeq[i]!, go: this.goId[i]!, what: WHAT_CODES[this.flags[i]! & WHAT_MASK]!,
  drawn: (this.flags[i]! & DRAWN) !== 0`.
- Int32 range: FlipCue.seq and go are counters from 1; if the link ever uses a wall/time-derived id it overflows
  Int32 silently. Add in the hub/link where ids are minted nothing; in ring.test add the range case (2c). If C1's go
  id is not a small counter, use Float64Array for goId (+4 B/record) instead.

### 1c. packages/renderer/src/cue-flip.ts

- Pending type (above :40): add `flipSeq: number; go: number; what: ContentWhat`.
- flipCue() :69: compute what BEFORE the go record: worst over m.layers by WHAT_ORDER of
  `x.standIn ? 'stand-in' : (layers[x.layer]?.whatOf(x.key) ?? 'other')` (whatOf = the `what` kept from
  StackContent on offer, 21 :158; a missing key -> 'other'). Loop with an index compare, no array alloc beyond the
  existing `missing`. Then `this.ring.go(m.cue, at, m.seq, m.go, what)`; :89 push carries the three fields.
  The 'go' record is written also when the ack is 'missing' (as today, :69 before :76): keep; S11 of 21 relies on
  "superseded leaves go, go, one flip".
- afterFrame :102 -> `afterFrame(frameAt: number, drew = true, now = monoNow())`:
  `ring.frame(lastFrameAt, frameAt - lastFrameAt)` unchanged (durations on the rAF base);
  `this.presented(Math.max(frameAt, now), drew)` (6 #3: a flip must never precede its go; `now` at the callback is
  later, hence conservative for the 150 bound).
- presented :113 -> `presented(at, drew = true)`; :130 `if (done) this.ring.flip(p.cue, at, p.flipSeq, p.go, p.what, drew)`.
  DECISION (13 #4): record-and-mark, do not defer. Holds are released exactly as today (no product behaviour
  change this late); the record carries drawn=false and helper E / flipring.ts treats `kind==='flip' && !drawn` as
  NOT presented: counted in a reported `undrawn` total, excluded from hold percentiles, and every arm except the
  device-loss chaos arm asserts `undrawn === 0`. (Deferring the settle until a drawn frame would keep holds pinned
  through a rebuild = memory risk per 12; rejected.)

### 1d. packages/renderer/src/engine.ts (digested file: one record with 13 #2)

- Add `framesDrawn = 0` (public readonly getter) incremented as the LAST statement of drawFrame (:591 body end), so a
  throw inside the draw does not count. The early returns at :249 (rebuilding/not running) and :529 (no compositor)
  leave it unchanged.

### 1e. apps/output/src/render.worker.ts :63-66

```ts
const afterEngineFrame = (ts: number): void => {
  const before = engine?.framesDrawn ?? 0;
  try {
    engineFrame?.(ts);
  } finally {
    cueFlips?.afterFrame(performance.timeOrigin + ts, (engine?.framesDrawn ?? 0) !== before, wallNow());
  }
};
```
(`finally`: a draw throw today skips afterFrame entirely, so the frame gap vanishes from the ring and the cue stays
pending; with finally it is recorded with drew=false. Rethrow is preserved.) Rename `wallNow` :72 -> import monoNow
(6 #3). One-time guard from 6 #3 for the setTimeout fallback :59 stays as that ticket.

### 1f. Size re-derivation (FLIP_RING_RECORDS stays 65_536; fix the comment and both tests)

- Rate: 43.3/s = 30 stall runs/s (60 Hz alternating stalled/short) + 6.67 GO/s x 2 records (go + flip).
  B1 adds the stand-in swap: a cue can take TWO flipCues (stand-in at +150, picture later; 21 S3/S4) = 4 records per
  GO -> 30 + 6.67 x 4 = 56.7/s. x 333 s x 2 = ceil((30 + 26.667) x 666) = 37_741 <= 65_536 (margin 1.73x on top of the 2x).
  The drawn bit adds no records (it is a bit on the flip record; that is why it is not a separate 'undrawn' kind).
- Bytes: per record 33 B today (1+4+4+8+8+8) -> 42 B (+4 flipSeq, +4 go, +1 flags) = 2.75 MB at 65_536 (was 2.16 MB);
  allocated once in the render worker. State this number in the comment and in 12/31's byte budget table.
- apps/output/src/bounds.test.ts:88 and ring.test.ts:80-87: replace 43.3 with the derived
  `30 + (1000 / 150) * 4` and `expect(need).toBe(37_741)` (node: Math.ceil((30+(1000/150)*4)*222*1.5*2) = 37741; use the
  exact expression in the test and pin whatever it yields, do not pin my rounded figure).

## 2. Tests (packages/renderer/src/ring.test.ts; extend `rows` with flipSeq, go, what, drawn)

a. "go and flip carry flipSeq, go and what; a stall run carries 0, 0, 'other', drawn"
r.go(7, 10, 41, 5, 'stand-in'); r.flip(7, 20, 41, 5, 'stand-in', true); r.frame(30, 40).
Assert records = [{kind go, flipSeq 41, go 5, what 'stand-in', drawn true}, {flip, same}, {stall-run, 0, 0,
   'other', true}]. Mutations: (r1) drop `this.flipSeq[i] = flipSeq` in write; (r2) swap flipSeq/go args in go();
(r3) WHAT_MASK 0x01 -> 'stand-in' reads 'picture'.
b. "every ContentWhat round-trips" - for w of WHAT_CODES: flip(.., w) -> snapshot what === w; and
`expect(new Set(WHAT_CODES)).toEqual(new Set(WHAT_ORDER))` (a 5th ContentWhat breaks the 2-bit field: also assert
WHAT_CODES.length <= 4). Mutation (r4): whatCode returns 1 for 'fallback'.
c. "an undrawn flip is marked and does not disturb what" - flip(1, 5, 2, 3, 'picture', false) -> drawn false, what
'picture'; then flip(.., true) -> true. Mutations: (r5) flags `| DRAWN` unconditionally; (r6) DRAWN = 0x02
(collides with what: 'picture' undrawn reads 'stand-in' drawn... caught by both asserts).
d. "a reused slot does not keep the overwritten record's fields" - capacity 2: flip(1,1,99,77,'stand-in',false);
go(2,2,1,1,'other'); frame(3,40); frame(200,40 after a short frame) so slot 0 is overwritten by a stall run ->
that record has flipSeq 0, go 0, what 'other', drawn true; dropped === 1. Mutation (r7): frame() passes no
flags/ids (write skips them when kind is STALL) -> reads 99/77/'stand-in'/false. This is the red-first that
matters most.
e. "extending a run in place leaves ids and flags alone" - capacity 1 (existing :64 test): add the four fields to
its expected row.
f. Range: go(1, 0, 2**31 - 1, 2**31 - 1) round-trips; document (comment in test) that ids are counters.
g. Size test :80: new figure (1f); drive loop writes go, flip, go, flip per GO (4 records) + alternating frames;
assert dropped === 0. Mutation m9 (FLIP_RING_RECORDS = 32_768 -> need 37_741 fails) and m9b of 14 unchanged.
h. No-allocation: keep `/* @hot */` on go/flip/frame/write; if the repo's hot-path lint checks for `[]`/`{}`/closures
in @hot bodies, whatCode must stay module-level (it is).

cue-flip.test.ts (helper at :36 calls cf.afterFrame(t)):
i. "the flip record carries the flipCue's seq, go and the worst what" - offer layer A what 'picture', layer B
standIn; flipCue {seq 9, go 4}; afterFrame -> records go+flip both flipSeq 9, go 4, what 'stand-in' (21 S7/S11).
Mutation (c1): what from first layer only; (c2) pass m.cue as flipSeq.
j. "a frame that was not drawn records an undrawn flip; holds still release" - flipCue ready; afterFrame(t, false)
-> one flip, drawn false, holdKey '' ; next afterFrame(t+16, true) writes NO second flip. Mutation (c3): ignore
`drew` (pass true).
k. "a flip is never stamped before its go" - flipCue at monoNow 1000; afterFrame(frameAt 990, true, now 1001) ->
flip.at 1001 >= go.at; stall durations still from frameAt (afterFrame(950..) then 990: frame dur 40 recorded with
at 950). Mutation (c4): presented(frameAt).
l. "a superseded cue leaves go, go, one flip with the second's ids" (S11). Mutation a7 of 14.
apps/output/src/render-side.contract.test.ts: one case with a fake engine whose frame throws / does not advance
framesDrawn -> ring flip drawn false (mutation: `!== before` -> `true`). e2e/flipring.ts: unit test for the helper:
snapshot with one undrawn flip -> `undrawn: 1`, that GO not counted as presented (mutation: drop the `drawn` filter).

## 3. Order / dependencies

1. Contract freeze (21): RingRecord + ContentWhat + WHAT_ORDER + WHAT_CODES land first (one commit; compile breaks
   everything that builds a RingRecord literal: e2e/flipring.ts fixtures, render-side.contract.test.ts - grep
   `kind: 'flip'` and `kind: 'go'` in tests and add the 4 fields).
2. ring.ts + ring.test.ts a-h (red-first: write tests against defaults-less signatures, see them fail to compile /
   fail, then implement). Pure, no other dependency; can run in parallel with C1.
3. cue-flip.ts + tests i-l. Needs `whatOf`/`what` kept on the layer stack at offer (C1/21 :158) - if that is not in
   yet, pass 'other' and leave test i as it.todo with the ticket id; do not fake it.
4. engine.framesDrawn (digest record, same commit as 13 #2) -> render.worker.ts 1e -> contract test.
5. flipring.ts helper `undrawn` + arm assertions; bounds.test.ts:88 figure. Then m9/m9b/r1-r7/c1-c4 mutation run (14).
   Risks: (i) slot reuse leak (test d); (ii) `go` name clash method vs field (use goId); (iii) Int32 if ids are not
   counters; (iv) `finally` in the worker changes nothing on the happy path but now records a frame after a throwing
   draw: confirm the engine frame does not already catch (engine.ts :249-261) before adding.

## 4. Verified after writing (corrections to the above)

- engine.ts:529 `if (!c) return;` (rebuilding) and :530-535 `try { this.drawFrame(c) } catch { this.error = ...; return }`:
  the engine ALREADY swallows a draw throw, so the worker never sees it. Hence: (a) `framesDrawn++` goes as the last
  line of drawFrame (:595, after the second drainUploads) and is the only reliable signal; both undrawn paths
  (:529 no compositor, :533 throw) leave it unchanged; (b) the `try/finally` in 1e is optional (keep the plain two
  statements if the digest/hot rules object); risk (iv) is closed. The :261 first-GPU-adoption draw also increments
  it outside the rAF: harmless (the worker compares before/after one engineFrame call only).
- `whatOf` does not exist on the layer stack yet (no `what?:` in packages/renderer/src at this branch): step 3
  depends on C1 adding `what` to StackContent and keeping it per held key. Until then pass 'other'.
- The worker's engine variable is `engine` (render.worker.ts:25, set :107): 1e compiles as written.
- tools/mutations/*.patch is where m9 lives: add r7 (slot-reuse leak), c3 (ignore drew), c4 (flip stamped frameAt)
  as patches there; the others (r1-r6, c1-c2) are proven by hand red-first in the commit message, per 14.
