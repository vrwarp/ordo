# 46. Render-side contract cases S1-S12 as test code

Read at origin/claude/gallant-cray-w126y8: SU = apps/output/src/picture-contract.suite.test-util.ts (372 lines;
`renderSideContract` is lines 36-193, last render case ends line 192), FK = apps/output/src/picture-fakes.test-util.ts
(`RenderSide` 80-90, `FakeRenderSide` 159-252). Builds on guidance 7 section C and guidance 21 (D1-D8, section 1 shapes,
section 5 fakes, section 6 list). Nothing run; the code below is written against the shapes of guidance 21 and must
be compiled in the freeze commit. Depends on: the freeze commit's RC/OC types (FlipLayer.standIn, FlipCue.go,
ExpectFlip.go, PictureHeld.slot/cue/job/what, PictureGone, RingRecord.flipSeq/go/what, standInKey).

## 1. API the cases need (FK lines 80-90): four additions, all optional-compatible

The current `RenderSide` cannot express a stand-in offer, a closed bitmap or "presented ran". Change it to:

```ts
export type OfferOpts = { standIn?: { cue: number }; what?: ContentWhat; job?: number };
export type RenderCaps = { standIn: boolean; gone: boolean };
export interface RenderSide {
  caps: RenderCaps; // fake: both true; real adapter: false until built (g21 s5)
  offer(layer: number, key: string, at: number, o?: OfferOpts): void; // o mirrors MSG what/standIn/job
  send(m: ToRenderPicture, at: number): void;
  frame(at: number, dur: number): void;
  held(layer: number): HeldKeys; // unchanged: live/armed/queued are STACK keys only
  standIn(layer: number): string; // key in the layer's stand-in slot, '' when empty
  bitmaps(): { created: number; closed: number }; // one created per offer; closed on refuse/evict/release
  presents(): number; // how many frames ran the present step (S10)
  take(): FromRenderPicture[];
}
```
`HeldKeys` (OC) is NOT widened: the slot is read through `standIn()`, so S8's "never armed/queued" is checkable.
Existing cases (SU 38-192) only need `go: 1` (or `go: 0`) added to every `flipCue`/`expectFlip` literal: lines 41,
47, 56, 68, 82-91, 96-108, 127-139, 159. Line 146-156 ("reports every key") keeps passing if `pictureHeld` literal
checks stay on `[layer,key,at]`.

## 2. Helpers (add after `ringOf`, SU line 34)

```ts
import {
  standInKey,
  type ContentWhat,
  type FlipLayer,
  type PictureGone,
  type PictureHeld,
} from './picture-contract.ts';

const heldMsgs = (ms: FromRenderPicture[]) => ms.filter((m): m is PictureHeld => m.t === 'pictureHeld');
const gone = (ms: FromRenderPicture[]) => ms.filter((m): m is PictureGone => m.t === 'pictureGone');
const SI = standInKey('F'); // 'si:F'
const si = (layer: number, key = SI): FlipLayer => ({ layer, key, standIn: true });
const exp = (r: RenderSide, cue: number, go: number, layers: FlipLayer[], at: number) =>
  r.send({ t: 'expectFlip', layers, cue, go }, at);
const flip = (
  r: RenderSide,
  o: { seq: number; cue: number; go: number; layers: FlipLayer[]; at: number },
  sentAt: number,
) => r.send({ t: 'flipCue', fadeMs: 0, ...o }, sentAt);
const flipsOf = (r: RenderSide, at: number) => ringOf(r, at).records.filter((x) => x.kind === 'flip');
/** Cue 1 expected on layer 1 with picture key P, and its stand-in SI sitting in the slot. */
const withStandIn = (r: RenderSide) => {
  exp(r, 1, 1, [{ layer: 1, key: 'P' }], 0);
  r.offer(1, SI, 1, { standIn: { cue: 1 }, what: 'stand-in', job: 7 });
};
```
Inside `renderSideContract`, after `describe(` line 37: `const sIt = (c: keyof RenderCaps) => (make().caps[c] ? it : it.skip);`

## 3. The cases (append before SU line 192 `});`)

```ts
sIt('standIn')('S1 a stand-in for the expected cue is held in the slot and evicts nothing', () => {
  const r = make();
  r.offer(1, 'L', 0); // armed stack key
  exp(r, 1, 1, [{ layer: 1, key: 'P' }], 1);
  r.take();
  r.offer(1, SI, 2, { standIn: { cue: 1 }, what: 'stand-in', job: 7 });
  const out = r.take();
  expect(heldMsgs(out)).toEqual([
    expect.objectContaining({ layer: 1, key: SI, at: 2, slot: 'standIn', cue: 1, job: 7, what: 'stand-in' }),
  ]);
  expect(gone(out)).toEqual([]);
  expect(r.held(1)).toEqual({ live: '', armed: 'L', queued: '' });
  expect(r.standIn(1)).toBe(SI);
  expect(r.bitmaps()).toEqual({ created: 2, closed: 0 });
});

sIt('standIn')('S2 a stand-in for a cue that is not expected is refused and its bitmap closed', () => {
  const r = make();
  exp(r, 1, 1, [{ layer: 1, key: 'P' }], 0);
  r.take();
  r.offer(1, SI, 1, { standIn: { cue: 2 }, what: 'stand-in', job: 8 });
  const out = r.take();
  expect(heldMsgs(out)).toEqual([]); // held only when kept (g7 5.1)
  expect(gone(out)).toEqual([
    expect.objectContaining({ layer: 1, key: SI, at: 1, slot: 'standIn', why: 'refused' }),
  ]);
  expect(r.standIn(1)).toBe('');
  expect(r.bitmaps()).toEqual({ created: 1, closed: 1 });
  const r2 = make(); // no expectFlip at all: same answer
  r2.offer(1, SI, 0, { standIn: { cue: 1 } });
  expect(gone(r2.take())[0]?.why).toBe('refused');
  expect(r2.bitmaps()).toEqual({ created: 1, closed: 1 });
});

sIt('standIn')('S3 flipCue {standIn} at +150 is ok, records one stand-in flip, and empties the slot', () => {
  const r = make();
  withStandIn(r);
  r.take();
  flip(r, { seq: 1, cue: 1, go: 1, layers: [si(1)], at: 150 }, 10);
  expect(acks(r.take())).toEqual([{ t: 'flipAck', seq: 1, cue: 1, outcome: 'ok' }]);
  r.frame(140, 16);
  expect(r.held(1).live).toBe('');
  expect(r.standIn(1)).toBe(SI); // still protected in the slot until it presents
  r.frame(156, 16);
  expect(r.held(1).live).toBe(SI); // MOVED into the layer (D3)
  expect(r.standIn(1)).toBe('');
  const f = flipsOf(r, 200);
  expect(f).toHaveLength(1);
  expect(f[0]).toMatchObject({ cue: 1, at: 156, what: 'stand-in', flipSeq: 1, go: 1 });
  expect(r.bitmaps().closed).toBe(0); // moved, not closed
});

sIt('standIn')(
  'S4 the picture landing after the stand-in flip flips again: two ordered flips for one go',
  () => {
    const r = make();
    withStandIn(r);
    flip(r, { seq: 1, cue: 1, go: 1, layers: [si(1)], at: 150 }, 10);
    r.frame(156, 16);
    r.take();
    r.offer(1, 'P', 300, { what: 'picture', job: 9 });
    expect(heldMsgs(r.take())).toEqual([
      expect.objectContaining({ key: 'P', slot: 'stack', what: 'picture', job: 9 }),
    ]);
    expect(r.held(1)).toEqual({ live: SI, armed: 'P', queued: '' });
    flip(r, { seq: 2, cue: 1, go: 1, layers: [{ layer: 1, key: 'P' }], at: 300 }, 301);
    expect(acks(r.take())).toEqual([{ t: 'flipAck', seq: 2, cue: 1, outcome: 'ok' }]);
    r.frame(316, 16);
    expect(r.held(1).live).toBe('P');
    const f = flipsOf(r, 400).filter((x) => x.go === 1);
    expect(f.map((x) => [x.what, x.flipSeq, x.at])).toEqual([
      ['stand-in', 1, 156],
      ['picture', 2, 316],
    ]);
    expect(f[1]!.seq).toBeGreaterThan(f[0]!.seq);
  },
);

sIt('standIn')(
  'S5 the slot is closed when its cue presents a picture, and when a newer cue is expected',
  () => {
    const r = make();
    r.offer(1, 'P', 0, { what: 'picture' });
    withStandIn(r); // expect cue 1 (P protected), SI in slot
    r.take();
    flip(r, { seq: 1, cue: 1, go: 1, layers: [{ layer: 1, key: 'P' }], at: 5 }, 5);
    expect(gone(r.take())).toEqual([]); // not on the ack: on the present
    r.frame(16, 16);
    expect(gone(r.take())).toEqual([
      expect.objectContaining({ layer: 1, key: SI, slot: 'standIn', why: 'released', at: 16 }),
    ]);
    expect(r.standIn(1)).toBe('');
    expect(r.bitmaps()).toEqual({ created: 2, closed: 1 });

    const r2 = make();
    withStandIn(r2);
    r2.take();
    exp(r2, 2, 2, [{ layer: 1, key: 'Q' }], 9);
    expect(gone(r2.take())).toEqual([
      expect.objectContaining({ key: SI, slot: 'standIn', why: 'released', at: 9 }),
    ]);
    expect(r2.standIn(1)).toBe('');
    expect(r2.bitmaps()).toEqual({ created: 1, closed: 1 });
    exp(r2, 2, 2, [{ layer: 1, key: 'Q' }], 10); // same cue again: nothing more to close, no second pictureGone
    expect(gone(r2.take())).toEqual([]);
  },
);

sIt('standIn')('S6 flipCue {standIn} with an empty slot is missing, and nothing flips', () => {
  const r = make();
  r.offer(1, 'L', 0);
  flip(r, { seq: 1, cue: 0, go: 1, layers: [{ layer: 1, key: 'L' }], at: 0 }, 0);
  r.frame(1, 16);
  exp(r, 1, 2, [{ layer: 1, key: 'P' }], 2);
  r.take();
  flip(r, { seq: 2, cue: 1, go: 2, layers: [si(1)], at: 3 }, 3);
  expect(acks(r.take())).toEqual([{ t: 'flipAck', seq: 2, cue: 1, outcome: 'missing', missing: [SI] }]);
  r.frame(20, 16);
  expect(r.held(1).live).toBe('L');
  expect(flipsOf(r, 30)).toHaveLength(1); // only cue 0's
});

sIt('standIn')('S7 a mixed cue flips on one frame and its record carries the worst what', () => {
  const r = make();
  r.offer(0, 'A0', 0, { what: 'picture' });
  exp(
    r,
    1,
    1,
    [
      { layer: 0, key: 'A0' },
      { layer: 1, key: 'P' },
    ],
    1,
  );
  r.offer(1, SI, 2, { standIn: { cue: 1 }, what: 'stand-in' });
  r.take();
  flip(r, { seq: 1, cue: 1, go: 1, layers: [{ layer: 0, key: 'A0' }, si(1)], at: 10 }, 3);
  expect(acks(r.take())[0]?.outcome).toBe('ok');
  r.frame(5, 16);
  expect([r.held(0).live, r.held(1).live]).toEqual(['', '']);
  r.frame(21, 16);
  expect([r.held(0).live, r.held(1).live]).toEqual(['A0', SI]);
  const f = flipsOf(r, 40);
  expect(f).toHaveLength(1);
  expect(f[0]).toMatchObject({ cue: 1, at: 21, what: 'stand-in' });
});

sIt('standIn')('S8 a stand-in key without standIn is refused; stand-in content is never a stack key', () => {
  const r = make();
  exp(r, 1, 1, [{ layer: 1, key: 'P' }], 0);
  r.take();
  r.offer(1, 'si:x', 1); // no standIn field
  const out = r.take();
  expect(heldMsgs(out)).toEqual([]);
  expect(gone(out)).toEqual([expect.objectContaining({ key: 'si:x', slot: 'stack', why: 'refused' })]);
  expect(r.held(1)).toEqual({ live: '', armed: '', queued: '' });
  expect(r.bitmaps()).toEqual({ created: 1, closed: 1 });
  r.offer(1, 'L', 2);
  r.offer(1, SI, 3, { standIn: { cue: 1 } });
  expect(r.held(1)).toEqual({ live: '', armed: 'L', queued: '' }); // not armed, not queued
  fc.assert(
    fc.property(fc.array(fc.constantFrom('A', 'B', 'si:A', 'si:B'), { maxLength: 12 }), (keys) => {
      const q = make();
      exp(q, 1, 1, [{ layer: 1, key: 'A' }], 0);
      keys.forEach((k, i) =>
        q.offer(1, k, i + 1, k.startsWith('si:') && i % 2 ? { standIn: { cue: 1 } } : undefined),
      );
      const h = q.held(1);
      return ![h.live, h.armed, h.queued].some((k) => k.startsWith('si:'));
    }),
  );
});

sIt('standIn')('S9 with only a stand-in held, a flipCue naming the picture key is missing', () => {
  const r = make();
  withStandIn(r);
  r.take();
  flip(r, { seq: 1, cue: 1, go: 1, layers: [{ layer: 1, key: 'P' }], at: 2 }, 2);
  expect(acks(r.take())).toEqual([{ t: 'flipAck', seq: 1, cue: 1, outcome: 'missing', missing: ['P'] }]);
  flip(r, { seq: 2, cue: 1, go: 1, layers: [{ layer: 1, key: SI }], at: 3 }, 3); // SI without standIn: stack lookup
  expect(acks(r.take())).toEqual([{ t: 'flipAck', seq: 2, cue: 1, outcome: 'missing', missing: [SI] }]);
  r.frame(20, 16);
  expect(r.held(1).live).toBe('');
  expect(r.standIn(1)).toBe(SI); // a missing answer does not consume the slot
});

it('S10 after expectFlip the present step runs every frame until that cue flips or a newer one is expected', () => {
  const r = make();
  r.frame(0, 16);
  r.frame(16, 16);
  const idle = r.presents(); // whatever the idle policy is, it is the baseline
  exp(r, 1, 1, [{ layer: 1, key: 'P' }], 20); // nothing held
  for (let i = 0; i < 5; i++) r.frame(32 + i * 16, 16);
  expect(r.presents() - idle).toBe(5);
  r.offer(1, 'P', 120);
  flip(r, { seq: 1, cue: 1, go: 1, layers: [{ layer: 1, key: 'P' }], at: 120 }, 121);
  r.frame(128, 16); // the flip frame still counts
  expect(r.presents() - idle).toBe(6);
  expect(r.held(1).live).toBe('P');
  // a newer expectFlip keeps it running for the new cue, not the old one
  exp(r, 2, 2, [{ layer: 1, key: 'Q' }], 130);
  r.frame(144, 16);
  expect(r.presents() - idle).toBe(7);
});

it('S11 ring go/flip carry the flipCue seq and go; a superseded flipCue leaves go, go, one flip', () => {
  const r = make();
  r.offer(1, 'A', 0);
  flip(r, { seq: 5, cue: 1, go: 3, layers: [{ layer: 1, key: 'A' }], at: 50 }, 1);
  r.offer(1, 'B', 2); // A is protected by the ack: B queues
  flip(r, { seq: 6, cue: 2, go: 4, layers: [{ layer: 1, key: 'B' }], at: 50 }, 3);
  expect(acks(r.take()).map((a) => [a.seq, a.outcome])).toEqual([
    [5, 'ok'],
    [6, 'ok'],
  ]); // queued key is 'ok' (g7 5.4)
  r.frame(56, 16);
  expect(r.held(1).live).toBe('B');
  const recs = ringOf(r, 100).records;
  expect(recs.map((x) => [x.kind, x.cue, x.flipSeq, x.go])).toEqual([
    ['go', 1, 5, 3],
    ['go', 2, 6, 4],
    ['flip', 2, 6, 4],
  ]);
  expect(recs.every((x) => x.what === 'other')).toBe(true); // offers carried no `what`
});

sIt('gone')(
  'S12 an offer evicted from queued is reported gone on the same counter, after its pictureHeld',
  () => {
    const r = make();
    r.offer(1, 'A', 0);
    exp(r, 1, 1, [{ layer: 1, key: 'A' }], 1);
    r.take();
    r.offer(1, 'B', 2); // queued
    r.offer(1, 'C', 3); // evicts B from queued
    const out = r.take().filter((m) => m.t === 'pictureHeld' || m.t === 'pictureGone') as (
      | PictureHeld
      | PictureGone
    )[];
    expect(out.map((m) => [m.t, m.key])).toEqual([
      ['pictureHeld', 'B'],
      ['pictureGone', 'B'],
      ['pictureHeld', 'C'],
    ]);
    expect(out[1]).toMatchObject({ layer: 1, slot: 'stack', why: 'evicted', at: 3 });
    expect(out.map((m) => m.seq)).toEqual([out[0]!.seq, out[0]!.seq + 1, out[0]!.seq + 2]);
    expect(r.held(1)).toEqual({ live: '', armed: 'A', queued: 'C' });
    expect(r.bitmaps()).toEqual({ created: 3, closed: 1 });
  },
);
```
Order note for S12: gone-before-held for the evicting offer ('pictureGone B' then 'pictureHeld C') is what the
code above pins; it is the order a link needs (forget B before counting C). Say it in the PictureGone doc comment.

## 4. Fake changes that make them pass (FK 159-252)

- `FakeLayer` gains `slot: {key, cue} | undefined`; side gains `expectCue = -1`, `created`, `closed`, `nPresents`,
  `what: Map<key, ContentWhat>`, `job: Map<key, number>`.
- `offer` (181-188): `created++`; if `o?.standIn`: keep only when `o.standIn.cue === expectCue` and the layer is in
  the expected layers, else `closed++` + `pictureGone refused slot standIn` and RETURN (no pictureHeld). If key
  starts `si:` without standIn: `closed++`, gone refused slot 'stack', return. When `queued` is overwritten: `closed++`
  and gone 'evicted' BEFORE the new pictureHeld. When `armed` is overwritten unprotected: same ('evicted').
  heldSeq is shared by held and gone.
- `expectFlip` (192-195): if `m.cue !== expectCue` close every slot (gone 'released'); set expectCue; `expecting = true`.
- `flipCue` (196-211): `ring.go(m.cue, at, m.seq, m.go, worstWhat)`; a layer with `standIn` is present iff
  `slot?.key === x.key`; a layer without is present iff armed/queued/live === key (queued is 'ok', g7 5.4). On ok:
  drop pending entries that share a layer (superseded: no flip record for them).
- `frame` (219-239): `if (expecting || due.length) nPresents++` (fake's idle policy = no present); on a due standIn
  layer move slot -> live, slot = undefined; on a due non-stand-in layer with a slot: closed++, gone 'released';
  when the due cue === expectCue: `expecting = false`. A queued target: live = queued, queued = ''.

## 5. Red-first mutation per case (flip in the fake, see the named case go red, restore)

| case | mutation in FakeRenderSide                                                             | fails at                                                            |
| ---- | -------------------------------------------------------------------------------------- | ------------------------------------------------------------------- |
| S1   | stand-in offer goes through the stack branch (`l.armed = key`)                         | `held(1)` armed 'L' / `standIn(1)`                                  |
| S2   | drop the `cue === expectCue` check                                                     | `heldMsgs` [] and created==closed                                   |
| S3   | on flip keep `slot` set (copy instead of move)                                         | `standIn(1)` '' after 156                                           |
| S4   | ring `what` taken from the cue's first flip (cached per go)                            | second record 'picture'                                             |
| S5   | no close on non-stand-in present                                                       | gone 'released' / closed 1                                          |
| S6   | `standIn` layer validated against `expectCue` only, not the slot                       | ack 'missing'                                                       |
| S7   | `what` = first layer's instead of worst by WHAT_ORDER                                  | 'stand-in'                                                          |
| S8   | remove the `si:` prefix refusal                                                        | gone refused / property                                             |
| S9   | flipCue lookup also accepts `slot.key` for a non-standIn layer                         | missing [SI]; and accept 'P' when slot cue matches -> missing ['P'] |
| S10  | `nPresents++` only when `due.length`                                                   | `presents() - idle` 5                                               |
| S11  | keep superseded pending (main-like: both flip)                                         | records length 3                                                    |
| S12  | no gone on queued overwrite (existing `unprotected`-style switch `silentEvict = true`) | sequence held,gone,held                                             |

Add each as a one-line switch on the fake only if cheap; otherwise run the mutation by hand once and note it in the
commit body (guidance 14's table format).

## 6. Order and dependencies

1. Freeze commit (orchestrator, guidance 21): RC/OC types -> FK interface (section 1) -> FK fake (section 4) ->
   SU helpers + S1-S12 -> `go` added to old cases. All in one commit; `pnpm --filter output test picture-contract`.
2. Track A's real adapter (the file that calls `renderSideContract` on the real stack and ring) implements
   `standIn()`, `bitmaps()` (count fake ImageBitmap `close()`), `presents()` (count calls of the stack's present),
   `caps`. S10, S11 are NOT cap-gated: they must pass on the real side as soon as the freeze lands.
3. `allCaps` (`it.fails` until C1-int, guidance 21 section 5) covers `caps.standIn && caps.gone`.

## 7. Open points (decide in the freeze, each is one line in RC's doc comments)

- S5 `why` for a slot closed by a newer expectFlip: 'released' here (no fourth value). If the link must tell
  "superseded" from "picture won", add `why: 'superseded'` now.
- S9 second half: a flipCue naming the stand-in key WITHOUT `standIn: true` is 'missing'. This keeps D2 strict.
- S10 counts present-step runs, not rAF ticks: the real adapter must count the stack's present call. The idle
  baseline is subtracted, so a render side that presents every frame always also passes (5 of 5).
- S11 assumes the superseding flipCue targets the same layer; cues on disjoint layers both flip (existing case
  SU 81-117 covers same-cue multi-layer only). Add a disjoint-layer case if the link can ever send that.
- S3 `at: 150` is HubMs in production; the suite passes the same number as frame time, as the old cases do.
