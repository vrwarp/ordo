# 49 Ticket: cue-flip.ts (stand-in flip, pictureGone, ring `what`, monotonic flip stamp)

Read at origin/claude/gallant-cray-w126y8. CF = packages/renderer/src/cue-flip.ts (144 lines), CFT = its test
(8 cases, harness `setup()` lines 17-49), RING = packages/renderer/src/ring.ts, PC = picture-contract.ts,
ST = stacks.ts, RW = apps/output/src/render.worker.ts. Builds on guidance 2 (1.10, 1.11), 6 (#3), 21 (frozen
types: FlipLayer.standIn, FlipCue.go, PictureHeld slot/cue/job/what, PictureGone, RingRecord flipSeq/go/what).
Not on the branch today: `standIn`, `pictureGone`, `what`, `flipSeq` (grep finds none in packages/ or apps/output).

## Order and dependencies

1. T-contract (guidance 21) lands the types first; this ticket only compiles after it.
2. Step A (monotonic stamp) and step B (ring fields) need no stand-in slot: do them first, each its own commit.
3. Step C (stand-in flip, parked real cue) needs the ST stand-in slot (`LayerStack.takeStandIn`/slot API from the
   stacks ticket). Until it lands, write C against a two-method seam on the host (below) so CFT can fake it.
4. Step D (pictureGone) last; it touches `offer` and `presented` only.
5. RW:65 changes with step A; link-side consumers (C1) read `what`/`flipSeq` after B.

## Step A. Flip stamped with monoNow, rAF ts only for frame durations (guidance 6 #3)

Bug today: RW:65 `cueFlips?.afterFrame(performance.timeOrigin + ts)`; CF:68-69 stamps `go` with monoNow();
CF:105 -> CF:130 stamps `flip` with the rAF ts. The rAF ts is the frame's begin time, so a flipCue handled
after vsync and presented by that frame's callback gives flip.at < go.at; e2e/flipring.ts pairs with `f.at >= go.at`
and classes the GO unseen.
Change CF:102-106:
```ts
afterFrame(frameAt: number, now = monoNow()): void {
  if (this.lastFrameAt >= 0) this.ring.frame(this.lastFrameAt, frameAt - this.lastFrameAt);
  this.lastFrameAt = frameAt;
  this.presented(now < frameAt ? frameAt : now);
}
```
RW:65 keeps its one argument (the default takes monoNow at the callback). Fix the doc comment CF:98-101 and
CF:35 ("event stamps are monoNow at the callback; the rAF ts only measures frame gaps"). RW:72 `wallNow` is
monoNow under another name: import monoNow.
CFT harness line 36-40: `frame(t, now = t)` passes both.
Test A1 "a cue presented by a frame that began before its flipCue is stamped at or after its go":
`offer(1,'A'); cf.flipCue(cue(1,[[1,'A']],0), 105); frame(100, 106)`. Assert ring records are
`[['go',105],['flip',106]]`, `flip.at >= go.at`, and `seq` order equals `at` order. Red-first: pass `frameAt` to
`presented` (today's code) -> flip.at 100 < 105.
Test A2: existing "ring takes each frame from the rAF gaps" (CFT:174) must stay green with `now` 5 ms later than
each `frameAt` (durations still 44/40 from frameAt). Red-first: use `now` for `ring.frame` -> durations change
when `now` jitters (frame(16,16), frame(60,71), frame(100,101): 44 expected, 55 seen).

## Step B. Ring `what`, `flipSeq`, `go` (guidance 2 item 1.11, guidance 21 RingRecord)

RING: add `flipSeq: Uint32Array`, `goNo: Uint32Array`, `what: Uint8Array`; `write(kind, at, cue, frames, dur,
flipSeq, go, what)`; `go(cue, at, flipSeq, go, what)`, `flip(cue, at, flipSeq, go, what)`; stall runs write
0, 0, 'other'. Snapshot (RING:~102) maps the what index through a `WHATS: ContentWhat[]` table in the frozen order.
CF: `type Pending = { cue; seq; go; what: number; standIn: boolean; fadeMs: number; layers: FlipLayer[] }`.
`what` of a cue = the worst among its layers (order from guidance 21 ContentWhat; a `standIn` layer is 'stand-in',
which ranks worst). CueFlips learns a key's what at `offer`: add the optional `what` to the offer call
(`offer(layer, c, at, meta?: { what?: ContentWhat; job?: number; standIn?: { cue: number } })`) and keep
`private whatOf: Map<string, number>[]` per layer; delete an entry when the key is reported gone or leaves live.
A key never offered through CueFlips (base path) is 'other'.
CF:69 `ring.go` moves AFTER the missing check so that a `missing` answer writes go with the what it could
resolve; keep one `go` record per flipCue received (the header says 'go' = flipCue received), and rely on
`flipSeq` to pair: consumers pair go and flip on `flipSeq`, never on `cue` alone.
Tests (CFT):
- B1 "go and flip of one flipCue carry its seq, go number and what": offer picture with what 'picture', flipCue
  seq 7 go 3, frame. Records `[go, flip]` both `{flipSeq: 7, go: 3, what: 'picture'}`. Red-first: write 0 for flipSeq.
- B2 "a mixed cue records its worst what": layer 1 'picture', layer 2 fallback what; expect the fallback what.
  Red-first: take the first layer's what.
- B3 "missing writes a go and no flip": after CFT:95 scenario assert one go record with that flipSeq and no flip.
- ring.test.ts: capacity wrap keeps flipSeq/go/what aligned with seq (write capacity+3 records, check the oldest
  kept record's fields). Red-first: forget to write `what` in `write` (stale value from the overwritten record).
- bounds/ring-size derivation test: records per GO now up to 2 go + 2 flip (stand-in, then real); state it.

## Step C. flipCue to a stand-in, and a stand-in flip does not settle a pending real cue as gone (guidance 2 1.10)

Two defects today, both hit when the real flipCue was acked ok and still waits (upload gate, or `at` ahead) and the
link flips the stand-in at +150 (guidance 6 #4: the give-up is disarmed by presented, not by the ack):
- CF:86 `holdFlip(x.key)` overwrites the layer's single `holdKey` (ST:265-267) with the stand-in key: the real
  target loses its protection at once.
- CF:126: ST:283-286 `requestFlip` overwrote `flipKey`, so the real pending is `gone`, CF:135-141 releases what is
  left and the flip request is lost. The screen stays on the stand-in though the picture is held.
  Changes:

1. Host seam (CF:12-16), provided by the engine over the ST slot:
   `standInHeld(layer: number, key: string, cue: number): boolean` and
   `flipStandIn(layer: number, key: string, at: number, fadeMs: number): void` (moves the slot bitmap into the layer
   as its pending content, D3; the engine then calls requestFlip itself).
2. CF:72-75 revalidation: for `x.standIn`, held means `host.standInHeld(x.layer, x.key, m.cue)`; an empty slot or
   another cue's stand-in goes to `missing` (guidance 21: the link then flips nothing, no retry).
3. CF:85-88: a `standIn` layer calls `host.flipStandIn(...)` and does NOT call `holdFlip` (the moved bitmap is the
   layer's pending content; `holdKey` keeps the real key). Pass `cueIndex` undefined for a stand-in on the slide
   layer only if the engine uses it for the "cue shown" report; decide with the engine ticket, test either way.
4. Idempotent per cue (guidance 6 double fire): a second stand-in flipCue for a cue whose stand-in pending exists
   or already presented answers 'ok' and writes no second go/flip. Keep `private standInCue = -1` per layer array.
5. `presented` CF:119-132, new third state "parked":
```ts
for (const x of p.layers) {
  const ls = layers[x.layer]!;
  if (ls.liveStack.key === x.key) continue;
  done = false;
  if (ls.flipPending && ls.flipKey === x.key) continue; // waiting as before
  if (!p.standIn && this.standInCue[x.layer] === p.cue && ls.holds(x.key)) {
    parked = true;
    continue;
  }
  gone = true;
}
```
A parked cue stays in `pending` with its holds. After the settle loop, for every cue still pending with a parked
layer whose stand-in is now live (`ls.liveStack.key === standInKey` and `!ls.flipPending`): re-request the real
flip once, `this.host.flip(x.layer, x.key, 0 /* next frame */, p.fadeMs, slideCue)`. If the stacks ticket
chooses "the real flip is never replaced while it only waits for its upload" instead, the parked branch is
never taken and stays as a guard; keep the test.
A parked cue whose key is no longer held (`!ls.holds`) is gone as today, and step D reports `pictureGone`.
6. Stand-in pending settles as a normal cue: `ring.flip(cue, at, seq, go, what = 'stand-in')`. Then the real one:
a second flip record, same cue and go, its own flipSeq and what. On the real present clear `standInCue[layer]`
(slot close and `pictureGone 'released'` are the stacks ticket's, D3).
7. A flipCue for ANOTHER cue on the layer clears `standInCue[layer]`, so the old real pending is `gone` (CFT:150
behaviour unchanged).
8. `expectFlip` (CF:62-66): with a slot open, `presented` must run every frame until the cue flips (guidance 21
ExpectFlip comment): CF:114 early return becomes `if (pending.length === 0 && this.expectCue < 0) return`.
Tests (CFT; extend `setup()` with a fake slot: `slot[layer] = {key, cue}`, `standInHeld`, `flipStandIn` that offers
the bitmap to the stack under the si key and calls requestFlip; add `gate(layer)` so a real key can be held but not
ready, or use `at` ahead):
- C1 "a stand-in flip does not lose a pending real cue": offer(1,'A'); flipCue(cue 1, A, at 1000) -> ok, pending.
  put stand-in 'si:A' cue 1; flipCue(cue 1, [{layer 1, key 'si:A', standIn: true}], at 0, seq 2) -> ok.
  frame(160): live 'si:A'; `layers[1].holdKey === 'A'`; `holds('A')` true. frame(176), frame(1010): live 'A'.
  Ring flips: `[{cue 1, flipSeq 2, what 'stand-in'}, {cue 1, flipSeq 1, what 'picture'}]`.
  Red-first mutations: (m1) keep `holdFlip` for the stand-in layer -> holdKey 'si:A'; (m2) drop the parked branch
  -> live stays 'si:A' at 1010 and only one flip record.
- C2 "an arm between the stand-in flip and the real flip does not evict the real target": as C1, then offer(1,'B')
  and offer(1,'C') before frame(1010); A still presents. Red-first: m1.
- C3 "a stand-in flipCue with an empty slot, or another cue's stand-in, is missing and flips nothing": ack
  `{outcome: 'missing', missing: ['si:A']}`, live unchanged, no flip record.
- C4 "the stand-in is flipped once per cue": two stand-in flipCues (seq 2, 3) for cue 1 -> both ack ok, one
  what 'stand-in' go and one flip. Red-first: remove the idempotence check.
- C5 "a newer cue on the layer after a stand-in supersedes the parked real cue": as C1 then flipCue(cue 2, B) ->
  live B, flips cue list [1 stand-in, 2], holdKey '' at the end, no flip record for seq 1.
  Red-first: do not clear `standInCue` on another cue's flip -> hold on 'A' never released (guidance 12 line 122).
- C6 "mixed cue: held layers real, the others stand-in, one frame" (guidance 21 rule 4): layer 1 real, layer 2
  standIn in one flipCue; both live on the same frame; what 'stand-in'.
- C7 "a stand-in is not flipped over a cue already shown" (guidance 1 item 14 / 6 #2): cue 1 presented with 'A',
  then stand-in flipCue for cue 1 -> answered 'ok' with no layer change (or 'missing', per the contract text;
  pin whichever the header states), live stays 'A', no ring record. Red-first: remove the guard -> live 'si:A'.

## Step D. pictureGone

CF:55-60 `offer`: after `host.offer`, (1) if the key is not held -> `pictureGone {why: 'refused'}`;
(2) for each key previously reported held on that layer and not flipped: if `!ls.holds(k)` ->
`pictureGone {why: 'evicted'}` and forget it. Keep `private reported: Set<string>[]` per layer (at most the
stack depth, 3 keys: live, armed, queued; no growth), delete a key when it becomes live in `presented`
("only keys never flipped"). Both messages share `heldSeq` (one counter, so the link orders held/gone).
`pictureHeld` gains `slot: 'stack'`, `cue` (the expected cue if the key is in its expectFlip set, else -1),
`job`, `what` from the offer meta. Stamp `at` with monoNow (already the default).
Also in `presented`: a parked or pending cue found `gone` because its key is no longer held posts
`pictureGone 'evicted'` for that key once (through the same `reported` set, so never twice).
Tests:
- D1 extend CFT:163: third offer on a full layer whose oldest unprotected key is dropped -> messages
  `[held C seq 2, gone A seq 3 why 'evicted' slot 'stack']`. Red-first: skip the sweep -> no gone message.
- D2 "an offer the stack does not keep is reported refused": protect armed+queued via expectFlip, offer a fourth
  key -> `pictureGone refused`, no pictureHeld. Red-first: post only when held (today's code) -> nothing posted.
- D3 "a key that flipped is never reported gone": A presents, then is replaced by B, C offers -> no gone for A.
  Red-first: do not delete from `reported` on present.
- D4 "held and gone share one counting seq": seqs strictly 0..n over both kinds.
- D5 `reported` stays bounded: 1,000 offers on one layer, set size <= 3 at the end.

## Things to state in the CF header (CF:20-36)

- 'go' = flipCue received, one per flipCue; pair with 'flip' on flipSeq.
- Stamps: monoNow at the handler / the frame callback; the rAF ts only for frame gaps.
- A stand-in layer takes no hold; a real pending on that layer is parked, re-requested when the stand-in is live.
- `pending` is bounded: at most one real + one stand-in entry per cue in flight; a newer cue on every layer settles
  the older ones on the next frame.

## Checked after the first draft (ST at the branch)

- ContentWhat = 'picture' | 'fallback' | 'stand-in' | 'other', WHAT_ORDER = ['stand-in','fallback','picture','other']
  (guidance 21 lines 57-59): "worst" = the lowest WHAT_ORDER index; store that index in the ring's Uint8Array.
- ST:219-224: an offer of the key already live (duplicate arm, no fade) is released on purpose. Step D must NOT
  report it `refused`: in `offer`, treat `ls.liveStack.key === c.key` as held-and-flipped (no message). Add test
  D6 "a duplicate arm of the live key reports nothing". Red-first: the plain `!holds -> refused` rule.
- ST:227-246 + tick ST:~326: with the real target A armed and its flip pending, a stand-in moved into the layer
  lands in `queued` (armedBusy); the flip to the queued key promotes it over the armed stack. Whether that promotion
  releases A's bitmap decides step C: if it does, parking cannot work (A is gone, the link must send the picture
  again) and the stacks ticket must instead flip the stand-in from its own slot without touching armed/queued.
  Ask the stacks ticket to pin this with a test: "stand-in flipped while the real target is armed and held:
  `holds(real)` stays true, created == closed at the end". C1 and C2 above are the cue-level proof of the same.

## Not verified (time limit)

The exact ContentWhat members and their order (taken from guidance 21 by reference); the ST slot API names (the
stacks ticket owns them); whether the engine uses `cueIndex` for a shown report; how `holds` answers for a key
that is live. No test was run.
