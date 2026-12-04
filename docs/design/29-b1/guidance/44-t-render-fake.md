# 44. Ticket: make the render fake faithful to CueFlips/LayerStack (+ stand-in slot, pictureGone)

Read at origin/claude/gallant-cray-w126y8 (read-only, nothing run). Builds on guidance 7 (B.5.1-5.7, C render 1-9)
and 21 (D2-D5 frozen shapes: `FlipLayer.standIn`, `PictureHeld.slot/cue`, `PictureGone`). Paths:
FK = apps/output/src/picture-fakes.test-util.ts, SU = apps/output/src/picture-contract.suite.test-util.ts,
CF = packages/renderer/src/cue-flip.ts, ST = packages/renderer/src/stacks.ts,
RS = apps/output/src/render-side.contract.test.ts, PT = apps/output/src/picture-contract.test.ts.

Principle: the fake is a MODEL of ST+CF with fadeMs 0 and content always `ready`; every rule below cites the real
line it copies. Fake == real is proved by (a) the shared suite (new cases, run on both through RS), and (b) one
differential property test that drives fake and real with the same random script and compares outputs.

## 1. Edits to FK

### 1.1 Layer state (FK:148) - replace

```ts
type FakeLayer = {
  live: string;
  armed: string;
  queued: string;
  expectKey: string; // ST:145 (expectFlip)
  holdKey: string; // ST:146 (holdFlip) - kept APART from expectKey (ST:261-266)
  flipPending: boolean;
  flipKey: string;
  flipAt: number; // ST:141-147, hub time
  standIn: { key: string; cue: number } | null; // guidance 21 D3
};
```
Delete `protect`. Add to the class: `private expectCue = -1` (CF:47), `private pending: {cue:number; layers:{layer:number;key:string}[]}[]`
(CF:41; no longer `FlipCue[]`), `readonly clockOffset: number` (constructor 2nd arg, default 0).
Helpers copied from ST:268-279:
```ts
const protects = (l: FakeLayer, k: string) => k !== '' && (k === l.expectKey || k === l.holdKey);
const holds = (l: FakeLayer, k: string) =>
  k === l.live || k === l.armed || (l.queued !== '' && k === l.queued);
```

### 1.2 offer (FK:181-188) - replace [fixes 5.1, 5.7]

```ts
offer(layer: number, key: string, at: number): void {
  const l = this.layer(layer);
  if (isStandInKey(key)) { this.gone(layer, key, at, 'stack', 'refused'); return; }   // 21 D2
  if (key !== l.live) {                       // ST:218-222: a duplicate of the live key is dropped, still "held"
    const busy = !this.unprotected &&
      ((l.flipPending && l.armed === l.flipKey && key !== l.flipKey) ||   // ST:229-230
       (protects(l, l.armed) && key !== l.armed));                        // ST:231
    if (busy) {
      if (l.queued && protects(l, l.queued) && key !== l.queued) {        // ST:233-239: newcomer let go
        this.gone(layer, key, at, 'stack', 'refused'); return;            // NO pictureHeld
      }
      if (l.queued && l.queued !== key) this.gone(layer, l.queued, at, 'stack', 'evicted');
      l.queued = key;
    } else {
      if (l.armed && l.armed !== key) this.gone(layer, l.armed, at, 'stack', 'evicted');
      l.armed = key;
    }
  }
  if (key !== '' && holds(l, key))            // CF:56-58: reported only when KEPT
    this.out.push({ t: 'pictureHeld', layer, key, at, seq: this.heldSeq++, slot: 'stack', cue: -1 });
}
private gone(layer: number, key: string, at: number, slot: 'stack'|'standIn', why: 'evicted'|'refused'|'released') {
  this.out.push({ t: 'pictureGone', layer, key, at, seq: this.heldSeq++, slot, why });   // same counter (21)
}
```
`pictureGone` only for keys never flipped: do NOT emit it when the old live content leaves at a flip, nor for a
key that is still held elsewhere on the layer (check `holds` after the mutation before emitting 'evicted').
The same emission must be added to the real side: CF.offer (CF:54-59) has to learn what ST.offer displaced. Smallest
real change: ST.offer returns `evictedKey: string` ('' none; the newcomer's own key when let go) written to a field
`lastGone` (no allocation, @hot safe), CF reads it after `host.offer`. Track A owns that; the fake is the spec.

### 1.3 send (FK:190-217) - replace the two cases [fixes 5.2, 5.4, 5.5]

```ts
case 'expectFlip':                                        // CF:61-65
  for (const [i, l] of this.layers) {
    l.expectKey = '';
    if (l.standIn && l.standIn.cue !== m.cue) { this.gone(i, l.standIn.key, at, 'standIn', 'released'); l.standIn = null; }
  }
  for (const x of m.layers) this.layer(x.layer).expectKey = x.key;
  this.expectCue = m.cue; return;
case 'flipCue': {
  this.ring.go(m.cue, at);                                // CF:68
  const missing = m.layers.filter((x) => {
    const l = this.layer(x.layer);
    if (x.standIn) return l.standIn?.key !== x.key;       // 21: revalidated like any key, against the SLOT
    return x.key !== '' && !holds(l, x.key);              // CF:74 + ST:276: '' accepted, QUEUED counts as held
  }).map((x) => x.key);
  if (missing.length) { ack 'missing'; return; }          // nothing changes: no hold, no expect cleared
  if (m.cue === this.expectCue) { for (const l of this.layers.values()) l.expectKey = ''; this.expectCue = -1; }  // CF:80-83
  for (const x of m.layers) {
    const l = this.layer(x.layer);
    if (x.standIn) this.moveStandIn(x.layer, l, at);      // see 1.5
    l.holdKey = x.key;                                    // CF:85
    if (!(x.key === l.live && !l.flipPending)) {          // ST:282
      l.flipPending = true; l.flipKey = x.key; l.flipAt = m.at;   // a 2nd flipCue OVERWRITES (supersede, 5.3)
    }
  }
  this.pending.push({ cue: m.cue, layers: m.layers.map((x) => ({ layer: x.layer, key: x.key })) });
  ack 'ok'; return;
}
```
Note CF:80-83 clears the slot's protection too: the stand-in slot of the flipped cue stays until the cue presents
(1.4), because `standIn.cue === m.cue`.

### 1.4 frame (FK:219-239) - replace [fixes 5.2, 5.3, 5.6]

```ts
frame(at: number, dur: number): void {
  const hub = at + this.clockOffset;                      // 5.6: FlipCue.at is HUB time (CF:36), frames are mono
  for (const [i, l] of this.layers) {                     // ST.tick, fade-free, ready always (ST:323-352)
    if (!l.flipPending || l.flipAt > hub) continue;
    const k = l.flipKey;
    if (k === l.live) { l.flipPending = false; continue; }
    if (l.armed !== k) {
      if (l.queued && l.queued === k) { this.dropArmed(i, l, at); l.armed = l.queued; l.queued = ''; }   // promoteQueued
      else if (k === '') { this.dropArmed(i, l, at); l.armed = ''; }
      else continue;                                      // not held any more: the OLD content stays (5.2), flip stays pending
    }
    const old = l.live; l.live = l.armed; l.armed = old; l.flipPending = false;
    if (l.queued) { l.armed = l.queued; l.queued = ''; }  // ST:352 (old live leaves: no pictureGone, it was flipped)
  }
  // CF.presented (CF:108-138), verbatim logic:
  const keep: typeof this.pending = [], settled: typeof this.pending = [];
  for (const p of this.pending) {
    let done = true, gone = false;
    for (const x of p.layers) { const l = this.layer(x.layer);
      if (l.live === x.key) continue; done = false;
      if (!(l.flipPending && l.flipKey === x.key)) gone = true; }
    if (done || gone) { settled.push(p); if (done) this.ring.flip(p.cue, at); } else keep.push(p);
  }
  this.pending = keep;
  for (const p of settled) for (const x of p.layers) { const l = this.layer(x.layer);
    if (l.holdKey !== x.key) continue;
    if (keep.some((q) => q.layers.some((y) => y.layer === x.layer && y.key === x.key))) continue;
    l.holdKey = '';
    if (l.standIn && l.standIn.cue === p.cue && !isStandInKey(x.key)) { this.gone(x.layer, l.standIn.key, at, 'standIn', 'released'); l.standIn = null; }  // 21 D3
  }
  this.ring.frame(at, dur);
}
```
`dropArmed` emits `pictureGone 'evicted'` for a non-empty armed key that was never live. Caveat to settle with A:
the real engine holds the other layers of one `at` while one uploads (ST `uploadWaiting`, `tick(hold)`); with content
always ready the fake needs no such rule, but a layer whose key is GONE does not hold the others in real (uploadWaiting
false) -> the cue tears. Suite case S3 below pins what happens; if real tears, that is a product bug for A, not a fake edit.
Ring order: real writes the stalled-frame record BEFORE the flip of that frame (CF:98-101: ring.frame(last, at-last),
then presented); the fake writes flip then frame(at,dur). RS hides this by feeding durations itself. Keep the fake
order, but add suite case S8 so the split of a stall run by go/flip is the same on both.

### 1.5 Stand-in slot (new; guidance 21 D2-D5)

`RenderSide` (FK:80-90) gains: `offerStandIn(layer: number, key: string, cue: number, at: number): void;` and
`held()` returns `HeldKeys & { standIn: string }`.
```ts
offerStandIn(layer, key, cue, at) {
  const l = this.layer(layer);
  if (!isStandInKey(key) || cue !== this.expectCue) { this.gone(layer, key, at, 'standIn', 'refused'); return; }  // D2, D3, D4
  if (l.standIn && l.standIn.key !== key) this.gone(layer, l.standIn.key, at, 'standIn', 'evicted');
  l.standIn = { key, cue };
  this.out.push({ t: 'pictureHeld', layer, key, at, seq: this.heldSeq++, slot: 'standIn', cue });
}
private moveStandIn(i, l, at) {   // D3: the bitmap MOVES into the layer; slot empty after
  const k = l.standIn!.key; l.standIn = null;
  if (l.armed && l.armed !== k) {            // PROPOSAL (not in 21; A must confirm, then it is contract text):
    if (!l.queued) l.queued = l.armed;       // the armed content (often this cue's late picture) waits in the queue
    else this.gone(i, l.armed, at, 'stack', 'evicted');
  }
  l.armed = k;
}
```
A stand-in offer NEVER touches live/armed/queued, so no stack key can be evicted by it (guidance 7 A.1 scenarios a-c).
Open point to raise, not decide here: CF:80-83 sets expectCue = -1 at the 'ok' flip, so a stand-in arriving AFTER
flipCue(N) ok but before it presents is refused. That is right under D3 ("first-draw only") only if the link never
sends flipCue(N) before the stand-in is held; state it in the contract.

### 1.6 Keep `unprotected` (FK:166) as the red switch; add two more test switches

`reportEveryOffer = false` (old 5.1 behaviour) and `flipEvicted = false` (old 5.2: present unconditionally). PT gets
one test per switch asserting the matching new suite case FAILS with it on (run the case body inside
`expect(() => ...).toThrow()` by exporting the case bodies from SU as named functions).

## 2. Suite cases to add in SU `renderSideContract` (run on fake in PT and on real in RS, unchanged)

Edit first SU:142 'reports every key it is offered' -> rename 'reports every key it KEEPS'; body unchanged.
RS adapter: add `offerStandIn` (calls `flips.offerStandIn`), pass `clockOffset` through `make(ringCapacity, clockOffset)`
(engine option `clockOffset`, RS:50).

| #   | name                                                                                 | script -> assertion                                                                                                                                                                                                                                                                                                                         | red-first mutation                                                    |
| --- | ------------------------------------------------------------------------------------ | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | --------------------------------------------------------------------- |
| S1  | the next cue's expectFlip and arm, between a flip's ack and its frame, evict nothing | offer(1,A); expectFlip{A,cue1}; flipCue A cue1 at 100 -> ok; expectFlip{B,cue2}; offer(1,B); offer(1,C); frame(100) -> held.live==='A'; ring has flip cue1; B held (armed after promote or queued), C gone-refused or queued per ST:233                                                                                                     | fake: one `protect` (today's FK) ; real: `holdFlip` writing expectKey |
| S2  | a superseded cue leaves one flip record and no hold                                  | offer A, offer B (queued? arm B after A is live: offer A, flip A, frame; offer B, offer... ) simplest: A live; offer(1,B); flipCue B cue2 at 50 ok; offer(1,C)->queued; flipCue C cue3 at 50 ok; frame(50) -> live C; ring kinds go,go,flip(cue3) only; then offer(1,D) evicts freely (holdKey '')                                          | fake: FK:222 loop over due cues                                       |
| S3  | a flip whose key left the layer holds the old content                                | A live; offer B; flipCue B ok; (unprotected route: second flipCue to '' then back is complex) use: flipCue B at 100 ok; flipCue A(live key) at 100 -> B's flip superseded? no: ST:282 returns only when !flipPending -> flipKey=A; frame(100) -> live A, NO flip record for cue of B, one for A's cue; B still armed and evictable          | `flipEvicted=true`                                                    |
| S4  | flipCue to a queued key is ok and presents                                           | A live; offer P; expectFlip{P}; offer(Q) -> queued; flipCue Q -> ack ok (not missing); frame -> live Q                                                                                                                                                                                                                                      | fake FK:201 (`armed                                                   |     | live` only) |
| S5  | a cue with an empty layer ('') is ok once the layer has content                      | offer(1,A), flip, frame; offer(2,X); flipCue [{1,''},{2,X}] -> ok; frame -> held(1).live==='' ; held(2).live==='X'                                                                                                                                                                                                                          | FK:201 without `x.key !== ''`                                         |
| S6  | flipCue of the live key acks ok, writes go and flip, changes nothing                 | A live; flipCue A -> ok; frame -> ring go+flip; live A; armed unchanged                                                                                                                                                                                                                                                                     | remove ST:282 guard in fake                                           |
| S7  | an offer let go is not reported held and is reported gone                            | expectFlip{P}; offer P; flip prev... minimal: offer(1,P); expectFlip{P,cue1}; offer(1,Q) (queued); expectFlip{[P... keep P, also protect Q impossible with one key} -> use flipCue(P) ok then expectFlip{Q,cue2}: armed P held, queued Q expected; offer(1,R) -> take(): no pictureHeld R, one pictureGone R 'refused'; held().queued==='Q' | `reportEveryOffer=true`                                               |
| S7b | latest-wins queue reports the loser gone                                             | P protected+armed; offer Q; offer R -> pictureGone Q 'evicted', held seq/gone seq strictly increasing on one counter                                                                                                                                                                                                                        | drop the gone() call                                                  |
| S8  | a go or flip record splits a stall run                                               | frame(0,60); frame(16,60); send flipCue; frame(32,60); frame(48,60) -> records stall-run(frames 2), go, [flip], stall-run(...)                                                                                                                                                                                                              | FakeRing.go without `run = null`                                      |
| S9  | flipCue.at is hub time                                                               | make(undefined, 1000): offer A at 0; flipCue A at: 1100; frame(50) -> live '' ; frame(100) -> live A                                                                                                                                                                                                                                        | fake `f.at <= at` without offset                                      |
| S10 | expectFlip before the content arrives protects it on arrival                         | expectFlip{P,cue1}; offer(1,P); offer(1,Q) -> armed P, queued Q                                                                                                                                                                                                                                                                             | FK:184-style protect only if armed at expect time                     |
| S11 | a newer expectFlip releases the old target; a missing flipCue changes nothing        | expectFlip{P}; offer P; expectFlip{X,cue9}; offer Q -> armed Q, pictureGone P 'evicted'. Then flipCue P -> missing ['P'], held() unchanged, expect still X                                                                                                                                                                                  | clear expectKey on a missing flip                                     |
| SI1 | the stand-in is kept through the picture and the next arm on every layer             | expectFlip{P,cue1}; offerStandIn(1,'si:f',1); offer(1,P); offer(1,Q); offer(1,R) -> held().standIn==='si:f'; pictureHeld slot 'standIn' cue 1                                                                                                                                                                                               | store stand-in in `armed`                                             |
| SI2 | flipped from the slot when the picture is absent                                     | expectFlip{P,cue1}; offerStandIn; flipCue [{1,'si:f',standIn:true}] -> ok; frame -> live 'si:f', standIn '' ; then offer(1,P) arms P; flipCue P -> live P                                                                                                                                                                                   | revalidate against the stack, not the slot                            |
| SI3 | closed when its cue is no longer expected                                            | offerStandIn cue1; expectFlip cue2 -> pictureGone slot 'standIn' 'released'; flipCue standIn -> missing                                                                                                                                                                                                                                     | drop the release loop                                                 |
| SI4 | refused for a cue that is not expected, and as a stack offer                         | offerStandIn(1,'si:f',7) with expectCue 1 -> gone 'refused'; offer(1,'si:f') -> gone 'refused', armed unchanged                                                                                                                                                                                                                             | remove the cue check                                                  |
| SI5 | closed when its cue presents with the picture                                        | expectFlip{P,1}; offerStandIn; offer P; flipCue P; frame -> gone 'released' slot standIn after the flip record; standIn ''                                                                                                                                                                                                                  | drop the release in presented                                         |
| SI6 | a held stand-in never satisfies a stack flip                                         | offerStandIn only; flipCue [{1,'si:f'}] (no standIn flag) -> missing                                                                                                                                                                                                                                                                        | `holds` including the slot                                            |

(S2/S3/S7 scripts: write them out and check them on the fake first; where the table hedges, the fake after 1.1-1.5 is
the oracle, then the real side must agree or the difference is a finding for A.)

## 3. The differential test (the real proof of fake == real)

New file apps/output/src/render-side.diff.test.ts (reuses RS's `RealRenderSide`: move it and `startEngine` to
`render-side.real.test-util.ts`, RS imports it). Test 'property: the fake and the real render side answer every
script alike': fast-check (already used at SU:317) script of 1..60 ops over 2 layers, keys from {'', A..F},
cues 1..6, ops: offer, offerStandIn, expectFlip (1-2 layers), flipCue (1-2 layers, at = now or now+33, fadeMs 0,
standIn flag only with an si: key), frame(+16, dur 5 or 60), ring. After EVERY op compare `take()` (deep equal, incl.
seq) and `held(0..1)`; at the end compare ring snapshots (records, seq, dropped). numRuns 300, fixed seed in CI.
Red-first: each switch of 1.6 (`unprotected`, `reportEveryOffer`, `flipEvicted`) must make it fail within the seed
(assert in PT-style meta test, or note the shrunk counterexample in the commit). Limits to state in the file header:
fadeMs 0 only (fades make armed "busy", ST:228), content always ready, one engine per run from the pool (RS:71:
raise the pool or build engines in `beforeAll`).

## 4. Order and dependencies

1. T0 contract commit (guidance 21): `PictureGone`, `PictureHeld.slot/cue`, `FlipLayer.standIn`, `isStandInKey`,
   `HeldKeys.standIn`. Nothing here compiles without it.
2. FK 1.1-1.4 + suite S1-S11 without pictureGone assertions that need real support -> fake green, run RS: expected
   real failures only in S7/S7b/S11 (gone reports). Any other real failure = fake wrong or a real bug: decide per case.
3. Track A: `lastGone` in ST.offer + CF posts `pictureGone`; stand-in slot in CF/ST (`offerStandIn`, slot close rules)
   -> SI1-SI6 green on real.
4. Differential test (3) last; it must pass before C1 writes race tests against the fake.
5. PT meta tests for the three switches. Update docs/b1-contracts.md: "every offer KEPT is reported; pictureGone for
   the rest; only the ack is authoritative".

Checked after the first draft:
- ST:191-192: the live-duplicate branch is `c.key === live && c.key !== ''`. So in 1.2 the guard must be
  `if (!(key === l.live && key !== ''))`: an offer of '' while live is '' goes on to REPLACE the armed key with ''
  (evicting it -> pictureGone 'evicted'), unless armed is busy. Add suite case S12 'an empty offer clears an
  unprotected armed key and never a protected one' (offer A; offer '' -> armed '', gone A; expectFlip{B}; offer B;
  offer '' -> armed B, queued ''). CF:57 never reports '' held.
- ST has no same-key branch for armed/queued (ST:224-243): the same key offered twice replaces the armed copy and is
  reported held twice (two seqs), no pictureGone (the fake's `l.armed !== key` guard already says so). Case S13
  'the same key offered twice is held twice and never gone'.
- FlipRing (packages/renderer/src/ring.ts:61-91) ends a stall run on go, on flip and on a short frame, and extends
  only while the run is the newest record: FakeRing (FK:114-136) already matches; S8 pins it on both.
- fast-check is already imported in SU:1, so the differential test adds no dependency.

Still unverified (time): the `moveStandIn` proposal in 1.5 (needs Track A's agreement), S3 on the real engine, and
whether a layer whose flip key is gone lets the cue's other layers flip (tear) in the engine's `tickLayers`.
