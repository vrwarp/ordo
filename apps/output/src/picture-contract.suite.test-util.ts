import fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import {
  type AssetBeat,
  type AssetPong,
  type FlipAck,
  type FlipLayer,
  type FromRenderPicture,
  isLiveRank,
  isStandInKey,
  type JobRank,
  type JobSpan,
  type PictureGone,
  type PictureHeld,
  type PictureRank,
  type PictureReport,
  RANK_LIVE_FALLBACK,
  RANK_LIVE_PICTURE,
  RANK_LIVE_STANDIN,
  RANK_NEXT_PICTURE,
  RANK_OTHER,
  RING_STALL_MS,
  type RingSnapshot,
  SLICE_CAP_MS,
  type StandInReport,
  standInKey,
} from './picture-contract.ts';
import type {
  AssetCaps,
  AssetOut,
  AssetSide,
  AssetSideOptions,
  RenderCaps,
  RenderSide,
} from './picture-fakes.test-util.ts';
import { fallbackSend, pictureJob, standInSend } from './picture-fakes.test-util.ts';

/**
 * The ONE shared contract suite of B1 (design/29 B1 §4, T0; extended by the contract freeze, guidance 46 and 47):
 * each side's behaviour under `picture-contract.ts`, parameterised over its implementation. The fakes run it in
 * `picture-contract.test.ts`; Track A runs `renderSideContract` on the real stack and ring
 * (`render-side.contract.test.ts`), Track B `assetSideContract` on the real picture queue (`picture-decode.test.ts`).
 *
 * Capabilities: a case that needs a capability a real side has not built yet runs only where its cap is true; it is
 * SKIPPED (never deleted, never loosened) for a side whose cap is false. Each real runner also has an `it.fails`
 * test "every contract cap is built", flipped to `it` at C1 integration, so a missing capability cannot reach the
 * gate unnoticed. A track's real implementation is done when it passes every case unchanged with every cap true.
 */

const acks = (ms: FromRenderPicture[]) => ms.filter((m): m is FlipAck => m.t === 'flipAck');
const heldMsgs = (ms: FromRenderPicture[]) => ms.filter((m): m is PictureHeld => m.t === 'pictureHeld');
const goneMsgs = (ms: FromRenderPicture[]) => ms.filter((m): m is PictureGone => m.t === 'pictureGone');
const ringOf = (side: RenderSide, at: number): RingSnapshot => {
  side.take();
  side.send({ t: 'ring' }, at);
  const r = side.take().find((m) => m.t === 'ring');
  if (r?.t !== 'ring') throw new Error('no ring answer');
  return r.ring;
};
const flipsOf = (r: RenderSide, at: number) => ringOf(r, at).records.filter((x) => x.kind === 'flip');

/** The stand-in key of the fallback 'F' (contract D2). */
const SI = standInKey('F');
const si = (layer: number, key = SI): FlipLayer => ({ layer, key, standIn: true });
const exp = (r: RenderSide, cue: number, go: number, layers: FlipLayer[], at: number) =>
  r.send({ t: 'expectFlip', layers, cue, go }, at);
const flip = (
  r: RenderSide,
  o: { seq: number; cue: number; go: number; layers: FlipLayer[]; at: number },
  sentAt: number,
) => r.send({ t: 'flipCue', fadeMs: 0, ...o }, sentAt);
/** Cue 1 expected on layer 1 with picture key P, and its stand-in SI in the slot. */
const withStandIn = (r: RenderSide) => {
  exp(r, 1, 1, [{ layer: 1, key: 'P' }], 0);
  r.offer(1, SI, 1, { standIn: { cue: 1 }, what: 'standin', job: 7 });
};

export function renderSideContract(
  name: string,
  make: (ringCapacity?: number) => RenderSide,
  caps: RenderCaps,
): void {
  /** A case that needs these caps: skipped for a side that has not built them. */
  const needs = (...cs: (keyof RenderCaps)[]) => (cs.every((c) => caps[c]) ? it : it.skip);

  describe(`render side contract (${name})`, () => {
    it('expectFlip keeps the armed GO target: a later offer queues, the flip shows it, the newest queued is promoted', () => {
      const r = make();
      r.offer(1, 'A', 0);
      exp(r, 1, 1, [{ layer: 1, key: 'A' }], 1);
      r.offer(1, 'B', 2);
      r.offer(1, 'C', 3);
      expect(r.held(1)).toEqual({ live: '', armed: 'A', queued: 'C' });
      r.take();
      flip(r, { layers: [{ layer: 1, key: 'A' }], at: 4, cue: 1, seq: 7, go: 1 }, 4);
      expect(acks(r.take())).toEqual([{ t: 'flipAck', seq: 7, cue: 1, outcome: 'ok' }]);
      r.frame(5, 16);
      expect(r.held(1).live).toBe('A');
      expect(r.held(1).armed).toBe('C');
    });

    it("expectFlip may name two keys of one layer (a GO's fallback and picture): an arm that overtakes the flipCue evicts neither (C1-int R1)", () => {
      const r = make();
      exp(
        r,
        1,
        1,
        [
          { layer: 1, key: 'F' },
          { layer: 1, key: 'P' },
        ],
        1,
      );
      r.offer(1, 'P', 1); // the picture lands first
      r.offer(1, 'N', 2); // the next cue's content, before the link's flipCue is in
      r.offer(1, 'F', 3); // the fallback lands too: the newcomer N is let go
      r.offer(1, 'M', 4);
      expect([r.held(1).armed, r.held(1).queued].sort()).toEqual(['F', 'P']);
      r.take();
      flip(r, { layers: [{ layer: 1, key: 'P' }], at: 5, cue: 1, seq: 2, go: 1 }, 5);
      expect(acks(r.take())).toEqual([{ t: 'flipAck', seq: 2, cue: 1, outcome: 'ok' }]);
      r.frame(6, 16);
      expect(r.held(1).live).toBe('P');
    });

    it('an acknowledged flip protects its target until it presents', () => {
      const r = make();
      r.offer(1, 'A', 0);
      flip(r, { layers: [{ layer: 1, key: 'A' }], at: 50, cue: 1, seq: 1, go: 1 }, 1);
      r.offer(1, 'N', 2);
      r.frame(40, 16);
      expect(r.held(1).armed).toBe('A');
      r.frame(56, 16);
      expect(r.held(1).live).toBe('A');
    });

    it('a target evicted after the probe is answered missing at the flip, and nothing flips', () => {
      const r = make();
      r.offer(1, 'L', 0);
      flip(r, { layers: [{ layer: 1, key: 'L' }], at: 0, cue: 0, seq: 0, go: 1 }, 0);
      r.frame(1, 16);
      r.offer(1, 'A', 2); // the link's probe sees A held
      r.offer(1, 'B', 3); // no expectFlip: the next arm evicts A
      r.take();
      flip(r, { layers: [{ layer: 1, key: 'A' }], at: 4, cue: 1, seq: 1, go: 2 }, 4);
      expect(acks(r.take())).toEqual([{ t: 'flipAck', seq: 1, cue: 1, outcome: 'missing', missing: ['A'] }]);
      r.frame(20, 16);
      expect(r.held(1).live).toBe('L');
    });

    it('a cue flips all its layers on one frame; the next arm on every layer evicts none of them', () => {
      const r = make();
      r.offer(0, 'A0', 0);
      r.offer(1, 'A1', 0);
      exp(
        r,
        3,
        1,
        [
          { layer: 0, key: 'A0' },
          { layer: 1, key: 'A1' },
        ],
        1,
      );
      r.offer(0, 'N0', 2);
      r.offer(1, 'N1', 2);
      r.take();
      flip(
        r,
        {
          layers: [
            { layer: 0, key: 'A0' },
            { layer: 1, key: 'A1' },
          ],
          at: 10,
          cue: 3,
          seq: 2,
          go: 1,
        },
        3,
      );
      expect(acks(r.take())[0]?.outcome).toBe('ok');
      r.frame(5, 16);
      expect([r.held(0).live, r.held(1).live]).toEqual(['', '']);
      r.frame(21, 16);
      expect([r.held(0).live, r.held(1).live]).toEqual(['A0', 'A1']);
      const flips = flipsOf(r, 40);
      expect(flips).toHaveLength(1);
      expect(flips[0]).toMatchObject({ cue: 3, at: 21 });
    });

    it('one missing layer makes the whole cue missing with only that key, and no layer flips', () => {
      const r = make();
      r.offer(0, 'A0', 0);
      r.take();
      flip(
        r,
        {
          layers: [
            { layer: 0, key: 'A0' },
            { layer: 1, key: 'A1' },
          ],
          at: 0,
          cue: 1,
          seq: 3,
          go: 1,
        },
        1,
      );
      expect(acks(r.take())).toEqual([{ t: 'flipAck', seq: 3, cue: 1, outcome: 'missing', missing: ['A1'] }]);
      r.frame(2, 16);
      expect(r.held(0).live).toBe('');
    });

    it('reports every key it KEEPS with a counting seq, its slot, and the content what/job/cue it came with', () => {
      const r = make();
      r.take();
      r.offer(1, 'A', 5);
      r.offer(2, 'B', 6, { what: 'picture', job: 9, cue: 4 });
      const held = heldMsgs(r.take());
      expect(held.map((m) => [m.layer, m.key, m.at, m.slot, m.cue, m.job, m.what])).toEqual([
        [1, 'A', 5, 'stack', -1, 0, 'other'],
        [2, 'B', 6, 'stack', 4, 9, 'picture'],
      ]);
      expect(held[1]!.seq).toBe(held[0]!.seq + 1);
    });

    it('the ring records go and flip with seq, and coalesces consecutive stalled frames exactly', () => {
      const r = make();
      r.offer(1, 'A', 0);
      flip(r, { layers: [{ layer: 1, key: 'A' }], at: 0, cue: 4, seq: 0, go: 1 }, 10);
      r.frame(10, 16); // presents A; not a stall
      r.frame(26, RING_STALL_MS); // exactly the limit: not a stall
      r.frame(51, 30);
      r.frame(81, 40);
      r.frame(121, 26);
      r.frame(147, 10); // ends the run
      r.frame(157, 100);
      const ring = ringOf(r, 300);
      expect(ring.dropped).toBe(0);
      expect(ring.records.map((x) => [x.kind, x.at, x.cue, x.frames, x.maxDur, x.totalDur])).toEqual([
        ['go', 10, 4, 0, 0, 0],
        ['flip', 10, 4, 0, 0, 0],
        ['stall-run', 51, -1, 3, 40, 96],
        ['stall-run', 157, -1, 1, 100, 100],
      ]);
      expect(ring.records.map((x) => x.seq)).toEqual([0, 1, 2, 3]);
      expect(ring.seq).toBe(4);
    });

    it('the ring counts exactly what it overwrote and keeps the newest, oldest first', () => {
      const r = make(4);
      for (let i = 0; i < 6; i++) {
        r.frame(i * 100, 50);
        r.frame(i * 100 + 50, 10);
      }
      const ring = ringOf(r, 1000);
      expect(ring.capacity).toBe(4);
      expect(ring.seq).toBe(6);
      expect(ring.dropped).toBe(2);
      expect(ring.records.map((x) => x.seq)).toEqual([2, 3, 4, 5]);
      expect(ring.records.map((x) => x.at)).toEqual([200, 300, 400, 500]);
    });

    // ---- the contract freeze: stand-in slot (D2, D3 as amended by O5), pictureGone, ring ids (guidance 46) ----

    needs('slot')('S1 a stand-in for the expected cue is held in the slot and evicts nothing', () => {
      const r = make();
      r.offer(1, 'L', 0); // armed stack key
      exp(r, 1, 1, [{ layer: 1, key: 'P' }], 1);
      r.take();
      r.offer(1, SI, 2, { standIn: { cue: 1 }, what: 'standin', job: 7 });
      const out = r.take();
      expect(heldMsgs(out)).toEqual([
        expect.objectContaining({
          layer: 1,
          key: SI,
          at: 2,
          slot: 'standIn',
          cue: 1,
          job: 7,
          what: 'standin',
        }),
      ]);
      expect(goneMsgs(out)).toEqual([]);
      expect(r.held(1)).toEqual({ live: '', armed: 'L', queued: '' });
      expect(r.standIn(1)).toBe(SI);
      expect(r.bitmaps()).toEqual({ created: 2, closed: 0 });
    });

    needs('slot', 'gone')(
      'S2 a stand-in for a cue that does not own the slot is refused and its bitmap closed',
      () => {
        const r = make();
        exp(r, 1, 1, [{ layer: 1, key: 'P' }], 0);
        r.take();
        r.offer(1, SI, 1, { standIn: { cue: 2 }, what: 'standin', job: 8 });
        const out = r.take();
        expect(heldMsgs(out)).toEqual([]);
        expect(goneMsgs(out)).toEqual([
          expect.objectContaining({
            layer: 1,
            key: SI,
            at: 1,
            slot: 'standIn',
            why: 'refused',
            refusal: 'not-owner',
          }),
        ]);
        expect(r.standIn(1)).toBe('');
        expect(r.bitmaps()).toEqual({ created: 1, closed: 1 });
        const r2 = make(); // no expectFlip at all: the same answer
        r2.offer(1, SI, 0, { standIn: { cue: 1 } });
        expect(goneMsgs(r2.take())[0]).toEqual(
          expect.objectContaining({ why: 'refused', refusal: 'not-owner' }),
        );
        expect(r2.bitmaps()).toEqual({ created: 1, closed: 1 });
      },
    );

    needs('slot', 'ring')(
      'S3 flipCue {standIn} at +150 is ok, moves the stand-in on its frame, one flip record',
      () => {
        const r = make();
        withStandIn(r);
        r.take();
        flip(r, { seq: 1, cue: 1, go: 1, layers: [si(1)], at: 150 }, 10);
        expect(acks(r.take())).toEqual([{ t: 'flipAck', seq: 1, cue: 1, outcome: 'ok' }]);
        r.frame(140, 16);
        expect(r.held(1).live).toBe('');
        expect(r.standIn(1)).toBe(SI); // still in the slot until it presents
        r.frame(156, 16);
        expect(r.held(1).live).toBe(SI); // MOVED into the layer (D3)
        expect(r.standIn(1)).toBe('');
        const f = flipsOf(r, 200);
        expect(f).toHaveLength(1);
        expect(f[0]).toMatchObject({ cue: 1, at: 156, what: 'standin', flipSeq: 1, go: 1 });
        expect(r.bitmaps().closed).toBe(0); // moved, not closed
      },
    );

    needs('slot', 'ring')(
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
          ['standin', 1, 156],
          ['picture', 2, 316],
        ]);
        expect(f[1]!.seq).toBeGreaterThan(f[0]!.seq);
      },
    );

    needs('slot', 'gone')(
      'S5 the slot is released when its cue presents a picture, and when a newer cue is expected',
      () => {
        const r = make();
        r.offer(1, 'P', 0, { what: 'picture' });
        withStandIn(r); // cue 1 expected (P protected), SI in the slot
        r.take();
        flip(r, { seq: 1, cue: 1, go: 1, layers: [{ layer: 1, key: 'P' }], at: 5 }, 5);
        expect(goneMsgs(r.take())).toEqual([]); // not on the ack (the held cue owns it): on the present
        r.frame(16, 16);
        expect(goneMsgs(r.take())).toEqual([
          expect.objectContaining({ layer: 1, key: SI, slot: 'standIn', why: 'released', at: 16 }),
        ]);
        expect(r.standIn(1)).toBe('');
        expect(r.bitmaps()).toEqual({ created: 2, closed: 1 });

        const r2 = make();
        withStandIn(r2);
        r2.take();
        exp(r2, 2, 2, [{ layer: 1, key: 'Q' }], 9);
        expect(goneMsgs(r2.take())).toEqual([
          expect.objectContaining({ key: SI, slot: 'standIn', why: 'released', at: 9 }),
        ]);
        expect(r2.standIn(1)).toBe('');
        expect(r2.bitmaps()).toEqual({ created: 1, closed: 1 });
        exp(r2, 2, 2, [{ layer: 1, key: 'Q' }], 10); // nothing more to close
        expect(goneMsgs(r2.take())).toEqual([]);
      },
    );

    needs('slot', 'gone')(
      'S5b O5: the held cue outranks the expected cue: its stand-in survives the next expectFlip',
      () => {
        const r = make();
        withStandIn(r); // cue 1 expected, SI in the slot
        flip(r, { seq: 1, cue: 1, go: 1, layers: [si(1)], at: 150 }, 10); // cue 1 held (the GO, +150 pending)
        exp(r, 2, 0, [{ layer: 1, key: 'N' }], 20); // the next cue's arm (go 0) after the ack (D4)
        r.take();
        r.offer(1, standInKey('G'), 21, { standIn: { cue: 2 } }); // the expected cue's stand-in: refused
        expect(goneMsgs(r.take())).toEqual([
          expect.objectContaining({ key: standInKey('G'), why: 'refused', refusal: 'slot-held' }),
        ]);
        expect(r.standIn(1)).toBe(SI);
        r.frame(156, 16);
        expect(r.held(1).live).toBe(SI);
        expect(flipsOf(r, 200)).toHaveLength(1);
      },
    );

    needs('slot', 'gone')(
      "S5c GateFix10: a GO's live stand-in that overtakes its expectFlip (the asset port is not ordered with the link port) is kept for the GO's cue seen by goSeen, and flips at the give-up",
      () => {
        const r = make();
        exp(r, 8, 0, [{ layer: 1, key: 'N' }], 0); // the armed cue 8 (the GO below jumps elsewhere)
        r.offer(1, standInKey('E'), 1, { standIn: { cue: 8 }, what: 'standin', job: 3 }); // cue 8's armed stand-in
        r.take();
        r.send({ t: 'goSeen', cue: 1, go: 5 }, 10); // a GO to cue 1 reached the link: nothing of cue 1 is held
        r.offer(1, SI, 12, { standIn: { cue: 1 }, what: 'standin', job: 9 }); // its live stand-in, before the expectFlip
        const out = r.take();
        expect(goneMsgs(out)).toEqual([
          expect.objectContaining({ key: standInKey('E'), slot: 'standIn', why: 'evicted' }),
        ]);
        expect(heldMsgs(out)).toEqual([expect.objectContaining({ key: SI, slot: 'standIn', cue: 1 })]);
        exp(r, 1, 5, [{ layer: 1, key: 'P' }], 13); // the GO's own expectFlip: the slot stays
        r.frame(17, 16);
        expect(r.standIn(1)).toBe(SI);
        expect(goneMsgs(r.take())).toEqual([]);
        flip(r, { seq: 1, cue: 1, go: 5, layers: [si(1)], at: 160 }, 160); // the give-up
        expect(acks(r.take())).toEqual([expect.objectContaining({ seq: 1, outcome: 'ok' })]);
        r.frame(167, 16);
        expect(r.held(1).live).toBe(SI);
      },
    );

    needs('slot', 'gone')(
      'S5d GateFix10: the GO seen owns the slot only until its own messages: a stand-in of an older cue is still refused',
      () => {
        const r = make();
        r.send({ t: 'goSeen', cue: 1, go: 5 }, 10);
        r.offer(1, standInKey('E'), 11, { standIn: { cue: 8 }, what: 'standin' }); // not the GO's cue
        expect(goneMsgs(r.take())).toEqual([
          expect.objectContaining({ key: standInKey('E'), why: 'refused', refusal: 'not-owner' }),
        ]);
        exp(r, 2, 0, [{ layer: 1, key: 'N' }], 12); // a newer expectFlip (an arm): cue 2 is the expected cue now
        r.offer(1, SI, 13, { standIn: { cue: 1 }, what: 'standin' }); // a late stand-in of the GO's cue
        expect(goneMsgs(r.take())).toEqual([
          expect.objectContaining({ key: SI, why: 'refused', refusal: 'not-owner' }),
        ]);
      },
    );

    needs('slot')('S6 flipCue {standIn} with an empty slot is missing, and nothing flips', () => {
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

    needs('slot', 'ring')('S7 a mixed cue flips on one frame and its record carries the worst what', () => {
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
      r.offer(1, SI, 2, { standIn: { cue: 1 }, what: 'standin' });
      r.take();
      flip(r, { seq: 1, cue: 1, go: 1, layers: [{ layer: 0, key: 'A0' }, si(1)], at: 10 }, 3);
      expect(acks(r.take())[0]?.outcome).toBe('ok');
      r.frame(5, 16);
      expect([r.held(0).live, r.held(1).live]).toEqual(['', '']);
      r.frame(21, 16);
      expect([r.held(0).live, r.held(1).live]).toEqual(['A0', SI]);
      const f = flipsOf(r, 40);
      expect(f).toHaveLength(1);
      expect(f[0]).toMatchObject({ cue: 1, at: 21, what: 'standin' });
    });

    needs('slot', 'gone')(
      'S8 a stand-in key without standIn is refused; stand-in content is never a stack key',
      () => {
        const r = make();
        exp(r, 1, 1, [{ layer: 1, key: 'P' }], 0);
        r.take();
        r.offer(1, 'si:x', 1); // no standIn field
        const out = r.take();
        expect(heldMsgs(out)).toEqual([]);
        expect(goneMsgs(out)).toEqual([
          expect.objectContaining({ key: 'si:x', slot: 'stack', why: 'refused', refusal: 'standin-key' }),
        ]);
        expect(r.held(1)).toEqual({ live: '', armed: '', queued: '' });
        expect(r.bitmaps()).toEqual({ created: 1, closed: 1 });
        r.offer(1, 'L', 2);
        r.offer(1, SI, 3, { standIn: { cue: 1 } });
        expect(r.held(1)).toEqual({ live: '', armed: 'L', queued: '' }); // not armed, not queued
        fc.assert(
          fc.property(fc.array(fc.constantFrom('A', 'B', 'si:A', 'si:B'), { maxLength: 12 }), (keys) => {
            const q = make();
            exp(q, 1, 1, [{ layer: 1, key: 'A' }], 0);
            for (const [i, k] of keys.entries())
              q.offer(1, k, i + 1, k.startsWith('si:') && i % 2 ? { standIn: { cue: 1 } } : undefined);
            const h = q.held(1);
            return ![h.live, h.armed, h.queued].some((k) => k.startsWith('si:'));
          }),
        );
      },
    );

    needs('slot')('S9 with only a stand-in held, a flipCue naming the picture key is missing (D5)', () => {
      const r = make();
      withStandIn(r);
      r.take();
      flip(r, { seq: 1, cue: 1, go: 1, layers: [{ layer: 1, key: 'P' }], at: 2 }, 2);
      expect(acks(r.take())).toEqual([{ t: 'flipAck', seq: 1, cue: 1, outcome: 'missing', missing: ['P'] }]);
      flip(r, { seq: 2, cue: 1, go: 1, layers: [{ layer: 1, key: SI }], at: 3 }, 3); // SI without standIn
      expect(acks(r.take())).toEqual([{ t: 'flipAck', seq: 2, cue: 1, outcome: 'missing', missing: [SI] }]);
      r.frame(20, 16);
      expect(r.held(1).live).toBe('');
      expect(r.standIn(1)).toBe(SI); // a missing answer does not consume the slot
    });

    needs('slot')(
      'S10 after expectFlip the present step runs every frame until that cue flips or a newer one is expected',
      () => {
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
        exp(r, 2, 2, [{ layer: 1, key: 'Q' }], 130); // a newer expectFlip keeps it running
        r.frame(144, 16);
        expect(r.presents() - idle).toBe(7);
      },
    );

    needs('ring')(
      'S11 ring go/flip carry the flipCue seq and go; a superseded flipCue leaves go, go, one flip',
      () => {
        const r = make();
        r.offer(1, 'A', 0);
        flip(r, { seq: 5, cue: 1, go: 3, layers: [{ layer: 1, key: 'A' }], at: 50 }, 1);
        r.offer(1, 'B', 2); // A is protected by the ack: B queues
        flip(r, { seq: 6, cue: 2, go: 4, layers: [{ layer: 1, key: 'B' }], at: 50 }, 3);
        expect(acks(r.take()).map((a) => [a.seq, a.outcome])).toEqual([
          [5, 'ok'],
          [6, 'ok'],
        ]); // a queued key is 'ok'
        r.frame(56, 16);
        expect(r.held(1).live).toBe('B');
        const recs = ringOf(r, 100).records;
        expect(recs.map((x) => [x.kind, x.cue, x.flipSeq, x.go])).toEqual([
          ['go', 1, 5, 3],
          ['go', 2, 6, 4],
          ['flip', 2, 6, 4],
        ]);
        expect(recs.every((x) => x.what === 'other')).toBe(true); // offers carried no `what`
        r.frame(70, 60);
        expect(ringOf(r, 200).records.at(-1)).toMatchObject({
          kind: 'stall-run',
          flipSeq: 0,
          go: 0,
          what: 'other',
        });
      },
    );

    needs('gone')(
      'S12 an offer evicted from queued is reported gone on the same counter, before the newcomer',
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

    needs('gone')(
      'S13 a newcomer let go behind a protected queued key is not held and is reported refused',
      () => {
        const r = make();
        r.offer(1, 'P', 0);
        flip(r, { seq: 1, cue: 1, go: 1, layers: [{ layer: 1, key: 'P' }], at: 50 }, 1); // P held
        r.offer(1, 'Q', 2); // queued behind the held P
        exp(r, 2, 2, [{ layer: 1, key: 'Q' }], 3); // Q is now the expected target, in the queue
        r.take();
        r.offer(1, 'R', 4);
        const out = r.take();
        expect(heldMsgs(out)).toEqual([]);
        expect(goneMsgs(out)).toEqual([
          expect.objectContaining({ key: 'R', slot: 'stack', why: 'refused', refusal: 'stack' }),
        ]);
        expect(r.held(1)).toEqual({ live: '', armed: 'P', queued: 'Q' });
      },
    );
  });
}

const reports = (o: AssetOut[]) => o.filter((m): m is PictureReport => m.t === 'picture');
const spans = (o: AssetOut[]) => o.filter((m): m is JobSpan => m.t === 'span');
const pongsOf = (o: AssetOut[]) => o.filter((m): m is AssetPong => m.t === 'pong');
const beatsOf = (o: AssetOut[]) => o.filter((m): m is AssetBeat => m.t === 'beat');
const standIns = (o: AssetOut[]) => o.filter((m): m is StandInReport => m.t === 'standIn');
const startsOf = (o: AssetOut[]) =>
  spans(o)
    .filter((s) => s.phase === 'start')
    .map((s) => s.key);
const endsOf = (o: AssetOut[]) => spans(o).filter((s) => s.phase === 'end');
const watch = (a: AssetSide, gen = 0, beatMs = 1000, sliceMs = SLICE_CAP_MS) =>
  a.send({ t: 'watch', gen, beatMs, sliceMs });

export function assetSideContract(
  name: string,
  make: (o: AssetSideOptions) => AssetSide,
  caps: AssetCaps,
): void {
  /** A case that needs these caps: skipped for a side that has not built them. */
  const needs = (...cs: (keyof AssetCaps)[]) => (cs.every((c) => caps[c]) ? it : it.skip);

  describe(`asset side contract (${name})`, () => {
    it('delivers a picture with its generation, job and the real decode span', () => {
      const a = make({ durationOf: () => 30 });
      watch(a, 5);
      a.send({ t: 'picture', job: pictureJob('P', { gen: 5, job: 3 }) });
      a.advance(40);
      const out = a.take();
      const [rep] = reports(out);
      expect(rep).toMatchObject({ t: 'picture', key: 'P', gen: 5, job: 3, outcome: 'delivered' });
      expect(rep!.decodeEndAt! - rep!.decodeStartAt!).toBeGreaterThanOrEqual(30);
      const sp = spans(out);
      expect(sp.map((s) => [s.phase, s.key, s.pool, s.gen, s.job, s.kind, s.role])).toEqual([
        ['start', 'P', 'picture', 5, 3, 'picture', 'armed'],
        ['end', 'P', 'picture', 5, 3, 'picture', 'armed'],
      ]);
      expect(sp[1]!.at).toBeGreaterThanOrEqual(rep!.decodeEndAt!);
    });

    it('refuses a picture wider than 1920 without decoding it', () => {
      const a = make({});
      watch(a, 1);
      a.send({ t: 'picture', job: pictureJob('W', { w: 3840, h: 2160, gen: 1, job: 2 }) });
      a.advance(100);
      const out = a.take();
      expect(reports(out)).toEqual([
        { t: 'picture', layer: 1, key: 'W', gen: 1, job: 2, outcome: 'refused' },
      ]);
      expect(spans(out)).toEqual([]);
      expect(a.bitmaps().created).toBe(0);
    });

    it('starts strictly by rank (R0 first, FIFO within a rank) after the job in flight', () => {
      const a = make({ durationOf: () => 50 });
      watch(a);
      a.send({ t: 'picture', job: pictureJob('busy', { rank: RANK_OTHER }) });
      a.send({ t: 'picture', job: pictureJob('other', { rank: RANK_OTHER }) });
      a.send({ t: 'picture', job: pictureJob('next1', { rank: RANK_NEXT_PICTURE }) });
      a.send({ t: 'picture', job: pictureJob('next2', { rank: RANK_NEXT_PICTURE }) });
      a.send({ t: 'picture', job: pictureJob('livePic', { rank: RANK_LIVE_PICTURE, role: 'live' }) });
      a.send(fallbackSend('liveFb', 'livePic'));
      a.advance(1000);
      expect(startsOf(a.take())).toEqual(['busy', 'liveFb', 'livePic', 'next1', 'next2', 'other']);
    });

    it('a cancelled queued job never starts and never reports', () => {
      const a = make({ durationOf: () => 50 });
      watch(a);
      a.send({ t: 'picture', job: pictureJob('A') });
      a.send({ t: 'picture', job: pictureJob('B') });
      a.send({ t: 'cancel', keys: ['B'] });
      a.advance(500);
      const out = a.take();
      expect(spans(out).map((s) => s.key)).not.toContain('B');
      expect(reports(out).map((r) => r.key)).toEqual(['A']);
    });

    it('a cancelled decode in flight settles, closes its bitmap once, ends its span then, and never reports', () => {
      const a = make({ durationOf: () => 80 });
      watch(a);
      a.send({ t: 'picture', job: pictureJob('A') });
      a.advance(10);
      a.send({ t: 'cancel', keys: ['A'] });
      const cancelAt = a.now();
      a.advance(200);
      const out = a.take();
      expect(reports(out)).toEqual([]);
      const end = spans(out).find((s) => s.phase === 'end');
      expect(end).toMatchObject({ key: 'A', cancelled: true });
      expect(end!.at).toBeGreaterThanOrEqual(cancelAt + 70);
      expect(a.bitmaps()).toEqual({ created: 1, closed: 1 });
    });

    it('a failed decode reports an error with its cause', () => {
      const a = make({
        failOf: (k) =>
          k === 'X' ? 'corrupt' : k === 'M' ? { error: 'not cached', cause: 'missing' } : undefined,
      });
      a.send({ t: 'picture', job: pictureJob('X', { gen: 2, job: 1 }) });
      a.send({ t: 'picture', job: pictureJob('M', { gen: 2, job: 2 }) });
      a.advance(100);
      expect(reports(a.take())).toMatchObject([
        { key: 'X', gen: 2, job: 1, outcome: 'error', cause: 'invalid' },
        { key: 'M', gen: 2, job: 2, outcome: 'error', cause: 'missing' },
      ]);
    });

    it("a fallback is a live slide job: 'done' with its generation and job, a span in the general pool", () => {
      const a = make({ durationOf: () => 30 });
      watch(a, 3);
      a.send(fallbackSend('F', 'P', { gen: 3, job: 4, go: 1 }));
      a.advance(50);
      const out = a.take();
      expect(out.find((m) => m.t === 'done')).toMatchObject({ key: 'F', gen: 3, job: 4 });
      expect(spans(out).map((s) => [s.kind, s.pool, s.job, s.role])).toEqual([
        ['fallback', 'general', 4, 'live'],
        ['fallback', 'general', 4, 'live'],
      ]);
    });

    it('beats with its generation through a long decode, and not while its thread is stalled', () => {
      const a = make({ durationOf: () => 1000 });
      watch(a, 9, 40);
      a.send({ t: 'picture', job: pictureJob('slow') });
      a.advance(400);
      const beats = beatsOf(a.take());
      expect(beats.filter((b) => b.why === 'timer').length).toBeGreaterThanOrEqual(9);
      expect(beats.every((b) => b.gen === 9)).toBe(true);
      const t0 = a.now();
      a.send({ t: 'stall', ms: 500 });
      a.advance(499);
      expect(beatsOf(a.take())).toEqual([]);
      a.advance(100);
      const after = beatsOf(a.take());
      expect(after.length).toBeGreaterThan(0);
      expect(after.every((b) => b.at >= t0 + 500)).toBe(true);
    });

    // ---- the contract freeze: stand-in, admission, rerank, same key, beats, generations (guidance 47) ----

    needs('beats')('Q1 a live stand-in overtakes a fallback mid-draw at the next slice boundary', () => {
      const a = make({ durationOf: (k) => (k === 'F' ? 200 : 20) }); // F: 4 slices of 50; stand-in 20
      watch(a, 1, 1000, 50);
      a.send(fallbackSend('F', 'P', { gen: 1, job: 1, go: 1 }));
      a.advance(60); // inside F's second slice
      a.send(standInSend('F', { role: 'live', gen: 1, job: 2, go: 1 }));
      a.advance(400);
      const out = a.take();
      const s = standIns(out)[0]!;
      const done = out.find((m) => m.t === 'done' && m.key === 'F');
      expect(s).toMatchObject({ key: SI, gen: 1, job: 2, outcome: 'delivered' });
      expect(out.indexOf(s)).toBeLessThan(out.indexOf(done!));
      expect(s.drawStartAt).toBe(100); // the slice boundary, not 60, not 200
      expect(s.drawEndAt! - s.drawStartAt!).toBeLessThanOrEqual(SLICE_CAP_MS);
      expect(
        spans(out)
          .filter((x) => x.key === SI)
          .map((x) => [x.phase, x.kind, x.role, x.pool, x.job]),
      ).toEqual([
        ['start', 'standin', 'live', 'general', 2],
        ['end', 'standin', 'live', 'general', 2],
      ]);
      expect(
        spans(out)
          .filter((x) => x.key === 'F')
          .map((x) => x.phase),
      ).toEqual(['start', 'end']); // F not restarted
    });

    needs('admit')(
      'Q2 an armed stand-in runs before its cue picture; inside an admit window neither starts',
      () => {
        const a = make({ durationOf: () => 20 });
        watch(a);
        a.send({ t: 'admit', goAt: 100, windowMs: 40, go: 0 }); // window [60, 140)
        a.advance(70);
        a.send({ t: 'picture', job: pictureJob('P', { cue: 3, job: 1 }) }); // sent FIRST
        a.send(standInSend('F', { role: 'armed', cue: 3, job: 2 })); // sent second, still runs first
        a.advance(69); // now 139
        expect(spans(a.take())).toEqual([]);
        a.advance(200);
        const out = a.take();
        expect(startsOf(out)).toEqual([SI, 'P']);
        expect(spans(out)[0]!.at).toBe(140);
      },
    );

    needs('admit')(
      'Q3 admission: an armed job neither starts nor is delivered inside the window; its own timer ends it',
      () => {
        const a = make({ durationOf: () => 30, slots: 1 });
        watch(a);
        a.send({ t: 'picture', job: pictureJob('early', { job: 1 }) }); // starts at 0, settles at 30
        a.send({ t: 'admit', goAt: 50, windowMs: 30, go: 0 }); // window [20, 80)
        a.send({ t: 'picture', job: pictureJob('late', { job: 2 }) });
        a.advance(79);
        let out = a.take();
        expect(reports(out)).toEqual([]); // 'early' settled at 30 but its delivery is held
        expect(startsOf(out)).toEqual(['early']);
        a.advance(1); // now 80: NO message sent, the worker's own timer
        out = a.take();
        expect(reports(out).map((r) => r.key)).toEqual(['early']);
        expect(startsOf(out)).toEqual(['late']);
        expect(spans(out).find((s) => s.key === 'late')!.at).toBe(80);
      },
    );

    needs('admit')(
      'Q3b a live job starts inside the window; admit null releases at once; a cancelled held job stays silent',
      () => {
        const a = make({ durationOf: () => 10 });
        watch(a);
        a.send({ t: 'admit', goAt: 100, windowMs: 100, go: 0 }); // [0, 200)
        a.send({ t: 'picture', job: pictureJob('armedA', { job: 1 }) });
        a.send({ t: 'picture', job: pictureJob('armedB', { job: 2 }) });
        a.send({
          t: 'picture',
          job: pictureJob('live', { job: 3, role: 'live', rank: RANK_LIVE_PICTURE, go: 1 }),
        });
        a.advance(20);
        let out = a.take();
        expect(startsOf(out)).toEqual(['live']);
        expect(reports(out).map((r) => r.key)).toEqual(['live']);
        a.send({ t: 'cancel', keys: ['armedB'] });
        a.send({ t: 'admit', goAt: null, windowMs: 0, go: 0 });
        a.advance(0);
        expect(startsOf(a.take())).toEqual(['armedA']); // at once
        a.advance(500);
        out = a.take();
        expect(reports(out).map((r) => r.key)).toEqual(['armedA']);
        expect(spans(out).map((s) => s.key)).not.toContain('armedB');
      },
    );

    needs('admit')(
      'Q3c a live picture starts beside a waiting live fallback; a non-live one waits for every live job',
      () => {
        const a = make({ durationOf: (k) => (k.startsWith('f') ? 40 : 10) });
        watch(a, 0, 1000, 10); // draws in slices of 10
        a.send(fallbackSend('f1', 'p1', { job: 1, go: 1 })); // draws 0-40 on the thread
        a.advance(1);
        a.send(fallbackSend('f2', 'p2', { job: 2, go: 2 })); // waits for the fallback slot
        a.send({ t: 'picture', job: pictureJob('q', { job: 3 }) }); // R2: waits while f2 (live) waits
        a.send({
          t: 'picture',
          job: pictureJob('p2', { job: 4, role: 'live', rank: RANK_LIVE_PICTURE, go: 2 }),
        });
        a.advance(200);
        const starts = spans(a.take()).filter((s) => s.phase === 'start');
        const at = (k: string) => starts.find((s) => s.key === k)!.at;
        expect(at('f2')).toBeGreaterThanOrEqual(40); // after f1's draw
        expect(at('p2')).toBeLessThan(at('f2')); // beside the waiting f2, at a slice boundary of f1
        expect(at('q')).toBeGreaterThanOrEqual(at('f2')); // never while a live job waits
      },
    );

    needs('rerank')(
      'Q4 rerank of a waiting job moves it ahead of an older job of the old rank; its job is kept',
      () => {
        const a = make({ durationOf: () => 50 });
        watch(a);
        a.send({ t: 'picture', job: pictureJob('busy', { job: 1 }) });
        a.send({ t: 'picture', job: pictureJob('old', { job: 2 }) });
        a.send({ t: 'picture', job: pictureJob('promo', { job: 3 }) });
        a.send({
          t: 'rerank',
          items: [{ key: 'promo', job: 3, rank: RANK_LIVE_PICTURE, role: 'live', go: 7 }],
        });
        a.advance(500);
        const out = a.take();
        expect(startsOf(out)).toEqual(['busy', 'promo', 'old']);
        expect(reports(out).find((r) => r.key === 'promo')).toMatchObject({ job: 3, outcome: 'delivered' });
        expect(
          spans(out)
            .filter((s) => s.key === 'promo')
            .map((s) => [s.role, s.job]),
        ).toEqual([
          ['live', 3],
          ['live', 3],
        ]);
      },
    );

    needs('rerank', 'admit')(
      'Q5 rerank of a decode in flight relabels it: one decode, one report, delivered inside an admit window',
      () => {
        const a = make({ durationOf: () => 60 });
        watch(a);
        a.send({ t: 'picture', job: pictureJob('P', { job: 4 }) }); // armed, starts at 0
        a.advance(10);
        a.send({ t: 'admit', goAt: 50, windowMs: 100, go: 9 }); // [-50, 150) covers the settle at 60
        a.send({ t: 'rerank', items: [{ key: 'P', job: 4, rank: RANK_LIVE_PICTURE, role: 'live', go: 9 }] });
        a.advance(55); // now 65 < 150
        const out = a.take();
        expect(reports(out)).toHaveLength(1);
        expect(reports(out)[0]).toMatchObject({ key: 'P', job: 4, outcome: 'delivered' });
        expect(spans(out).map((s) => [s.phase, s.role])).toEqual([
          ['start', 'armed'],
          ['end', 'live'],
        ]);
        expect(a.bitmaps().created).toBe(1);
        a.advance(500);
        expect(reports(a.take())).toEqual([]);
      },
    );

    needs('rerank')(
      'Q6 rerank of an unknown key, or a known key with another job number, does nothing',
      () => {
        const a = make({ durationOf: () => 50 });
        watch(a);
        a.send({ t: 'picture', job: pictureJob('busy', { job: 1 }) });
        a.send({ t: 'picture', job: pictureJob('x', { job: 2 }) });
        a.send({ t: 'picture', job: pictureJob('y', { job: 3 }) });
        a.take();
        a.send({
          t: 'rerank',
          items: [
            { key: 'ghost', job: 9, rank: RANK_LIVE_PICTURE, role: 'live', go: 1 },
            { key: 'y', job: 99, rank: RANK_LIVE_PICTURE, role: 'live', go: 1 }, // a stale job number
          ],
        });
        expect(a.take().filter((m) => m.t !== 'beat')).toEqual([]);
        a.advance(500);
        const out = a.take();
        expect(startsOf(out)).toEqual(['x', 'y']);
        expect(reports(out).map((r) => r.key)).toEqual(['busy', 'x', 'y']);
        expect(spans(out).every((s) => s.role === 'armed')).toBe(true);
      },
    );

    it('Q7a a key resent while waiting replaces the waiting job: one start, one report, the new job number', () => {
      const a = make({ durationOf: () => 50 });
      watch(a);
      a.send({ t: 'picture', job: pictureJob('busy', { job: 1 }) });
      a.send({ t: 'picture', job: pictureJob('K', { job: 2 }) });
      a.send({ t: 'picture', job: pictureJob('K', { job: 3 }) });
      a.advance(500);
      const out = a.take();
      expect(startsOf(out).filter((k) => k === 'K')).toHaveLength(1);
      expect(
        reports(out)
          .filter((r) => r.key === 'K')
          .map((r) => r.job),
      ).toEqual([3]);
    });

    needs('rerank')(
      'Q7b a key resent while in flight adopts the decode: one decode, one report, the new job number',
      () => {
        const a = make({ durationOf: () => 50 });
        watch(a);
        a.send({ t: 'picture', job: pictureJob('K', { job: 2 }) });
        a.advance(10);
        a.send({ t: 'picture', job: pictureJob('K', { job: 3 }) });
        a.advance(500);
        const out = a.take();
        expect(reports(out).map((r) => [r.key, r.job])).toEqual([['K', 3]]);
        expect(a.bitmaps().created).toBe(1);
        expect(endsOf(out).map((s) => s.job)).toEqual([3]);
      },
    );

    it('Q7c a key resent after its in-flight decode was cancelled runs again: old span cancelled, new one reports', () => {
      const a = make({ durationOf: () => 50, slots: 2 });
      watch(a);
      a.send({ t: 'picture', job: pictureJob('K', { job: 2 }) });
      a.advance(10);
      a.send({ t: 'cancel', keys: ['K'] });
      a.send({ t: 'picture', job: pictureJob('K', { job: 3 }) });
      a.advance(500);
      const out = a.take();
      expect(endsOf(out).map((s) => [s.job, s.cancelled ?? false])).toEqual([
        [2, true],
        [3, false],
      ]);
      expect(reports(out).map((r) => r.job)).toEqual([3]);
      expect(a.bitmaps()).toEqual({ created: 2, closed: 1 });
    });

    needs('beats')(
      'Q8 beats: one on watch; a work beat per slice end and decode settle; liveWork only for live jobs',
      () => {
        const a = make({ durationOf: (k) => (k === 'F' ? 120 : 30) });
        watch(a, 2, 10_000, 50);
        let b = beatsOf(a.take());
        expect(b).toMatchObject([{ gen: 2, why: 'timer', work: 0, liveWork: 0, liveOpen: 0 }]);
        a.send({ t: 'picture', job: pictureJob('armed', { gen: 2, job: 1 }) }); // 30 ms, one settle
        a.advance(40);
        b = beatsOf(a.take());
        expect(b.map((x) => [x.why, x.work, x.liveWork, x.liveOpen])).toEqual([['work', 1, 0, 0]]);
        a.send(fallbackSend('F', 'P', { gen: 2, job: 2, go: 1 })); // 120 ms = slices 50, 50, 20
        expect(beatsOf(a.take())).toEqual([]); // receipt alone is not work
        a.advance(60);
        b = beatsOf(a.take());
        expect(b.map((x) => [x.why, x.work, x.liveWork, x.liveOpen])).toEqual([['work', 2, 1, 1]]);
        a.advance(200);
        b = beatsOf(a.take());
        expect(b.map((x) => [x.work, x.liveWork])).toEqual([
          [3, 2],
          [4, 3],
        ]);
        expect(b.at(-1)!.liveOpen).toBe(0);
        for (const x of b) expect(x.at).toBeLessThanOrEqual(a.now());
      },
    );

    needs('beats')(
      'Q146 ping: one pong at the next turn echoing gen and seq, naming the started jobs with their last progress; none without watch or for another generation',
      () => {
        const a = make({ hangKey: 'H', durationOf: () => 30 });
        a.send({ t: 'ping', gen: 0, seq: 1 });
        a.advance(10);
        expect(pongsOf(a.take())).toEqual([]);
        watch(a, 2, 40, 50);
        a.send({
          t: 'picture',
          job: pictureJob('H', { role: 'live', rank: RANK_LIVE_PICTURE, job: 4, go: 1, gen: 2 }),
        });
        a.advance(5);
        const startAt = spans(a.take()).find((x) => x.phase === 'start')?.at;
        expect(startAt).toBeDefined();
        a.advance(500);
        a.take();
        a.send({ t: 'ping', gen: 1, seq: 2 });
        a.send({ t: 'ping', gen: 2, seq: 3 });
        a.advance(1);
        const p = pongsOf(a.take());
        expect(p).toEqual([
          {
            t: 'pong',
            gen: 2,
            seq: 3,
            at: expect.any(Number),
            running: [{ key: 'H', job: 4, role: 'live', lastWorkAt: startAt }],
          },
        ]);
        // a hung decode's last progress is its start: the link's HUNG verdict stands (Q146)
        expect(p[0]!.at - p[0]!.running[0]!.lastWorkAt).toBeGreaterThanOrEqual(500);
        // a thread held by a stall answers when it is free again, not before
        a.send({ t: 'stall', ms: 300 });
        a.send({ t: 'ping', gen: 2, seq: 4 });
        a.advance(299);
        expect(pongsOf(a.take())).toEqual([]);
        a.advance(2);
        const late = pongsOf(a.take());
        expect(late.map((x) => x.seq)).toEqual([4]);
        expect(late[0]!.at).toBeGreaterThanOrEqual(a.now() - 2);
      },
    );

    needs('beats')('Q146 ping: a draw that ran a slice reports that slice end as its last progress', () => {
      const a = make({ durationOf: () => 200 });
      watch(a, 0, 40, 50);
      a.send(fallbackSend('F', 'P', { gen: 0, job: 3, go: 1 }));
      a.advance(120);
      a.take();
      a.send({ t: 'ping', gen: 0, seq: 1 });
      a.advance(60);
      const p = pongsOf(a.take());
      expect(p).toHaveLength(1);
      const r = p[0]!.running.find((x) => x.key === 'F');
      expect(r).toMatchObject({ job: 3, role: 'live' });
      // its first slice ended 50 ms after its start: progress, not the start
      expect(p[0]!.at - r!.lastWorkAt).toBeLessThan(SLICE_CAP_MS + 1);
    });

    needs('beats')('Q9 a hung live job: timer beats go on, liveWork stays flat, liveOpen stays 1', () => {
      const a = make({ hangKey: 'H', durationOf: () => 30 });
      watch(a, 0, 40, 50);
      a.send({
        t: 'picture',
        job: pictureJob('H', { role: 'live', rank: RANK_LIVE_PICTURE, job: 1, go: 1 }),
      });
      a.advance(1000);
      const out = a.take();
      const b = beatsOf(out);
      expect(b.filter((x) => x.why === 'timer').length).toBeGreaterThanOrEqual(24);
      expect(b.filter((x) => x.why === 'work')).toEqual([]);
      expect(new Set(b.slice(1).map((x) => `${x.liveWork}/${x.liveOpen}`))).toEqual(new Set(['0/1']));
      expect(reports(out)).toEqual([]);
      expect(spans(out).map((s) => s.phase)).toEqual(['start']);
    });

    needs('beats')(
      'Q10 a job that blocks the thread: no beat of any kind during the block, its span ends after it',
      () => {
        const a = make({ blockOf: (k) => (k === 'B' ? 300 : 0), durationOf: () => 10 });
        watch(a, 0, 40, 50);
        a.advance(100);
        a.take();
        const t0 = a.now();
        a.send(fallbackSend('B', 'P', { job: 1, go: 1 }));
        a.advance(299);
        expect(beatsOf(a.take())).toEqual([]);
        a.advance(100);
        const out = a.take();
        expect(beatsOf(out).length).toBeGreaterThan(0);
        expect(beatsOf(out).every((x) => x.at >= t0 + 300)).toBe(true);
        expect(endsOf(out).find((s) => s.key === 'B')!.at).toBeGreaterThanOrEqual(t0 + 300);
        expect(beatsOf(out).filter((x) => x.why === 'timer' && x.at < t0 + 340).length).toBeLessThanOrEqual(
          1,
        );
      },
    );

    needs('beats')(
      'Q11 every span and report carries job and gen; after a new watch nothing of the older gen',
      () => {
        const a = make({ durationOf: () => 40, slots: 1 });
        watch(a, 1);
        a.send({ t: 'picture', job: pictureJob('old1', { gen: 1, job: 1 }) }); // in flight at the re-watch
        a.send({ t: 'picture', job: pictureJob('old2', { gen: 1, job: 2 }) }); // waiting at the re-watch
        a.advance(10);
        a.take();
        watch(a, 2);
        a.send({ t: 'picture', job: pictureJob('new', { gen: 2, job: 3 }) });
        a.send(fallbackSend('F', 'new', { gen: 2, job: 4, go: 1 }));
        a.send(standInSend('F', { gen: 2, job: 5, go: 1 }));
        a.advance(1000);
        const out = a.take();
        const tagged = out.filter((m) => m.t !== 'done') as { gen: number; t: string }[];
        expect(tagged.every((m) => m.gen === 2)).toBe(true);
        for (const m of [...spans(out), ...reports(out), ...standIns(out)])
          expect([3, 4, 5]).toContain(m.job);
        expect(out.find((m) => m.t === 'done')).toMatchObject({ key: 'F', gen: 2, job: 4 });
        expect(a.bitmaps().created - a.bitmaps().closed).toBe(1); // old1's bitmap closed, only 'new' open
      },
    );

    it('Q12 without watch: no beat and no span; standIn, admit and rerank are ignored', () => {
      const a = make({ durationOf: () => 20 });
      a.send({ t: 'admit', goAt: 10, windowMs: 1000, go: 0 });
      a.send({ t: 'picture', job: pictureJob('P', { job: 1 }) });
      a.send(standInSend('F', { job: 2 }));
      a.send({ t: 'rerank', items: [{ key: 'P', job: 1, rank: RANK_LIVE_PICTURE, role: 'live', go: 1 }] });
      a.advance(200);
      expect(a.take()).toEqual([
        expect.objectContaining({ t: 'picture', key: 'P', job: 1, outcome: 'delivered' }),
      ]);
    });

    it('property: per kind every start takes the most urgent waiting job; no non-live job starts while a live one waits; no cancelled key starts', () => {
      type Op =
        | { op: 'push'; rank: PictureRank }
        | { op: 'cancel'; pick: number }
        | { op: 'wait'; ms: number };
      const op: fc.Arbitrary<Op> = fc.oneof(
        fc.record({ op: fc.constant('push' as const), rank: fc.constantFrom<PictureRank>(0, 1, 2, 3) }),
        fc.record({ op: fc.constant('cancel' as const), pick: fc.nat(50) }),
        fc.record({ op: fc.constant('wait' as const), ms: fc.integer({ min: 1, max: 60 }) }),
      );
      fc.assert(
        fc.property(fc.array(op, { maxLength: 40 }), (ops) => {
          const a = make({ durationOf: () => 25 });
          watch(a, 0, 10_000);
          const rank = new Map<string, JobRank>();
          const kind = new Map<string, 'fallback' | 'picture'>();
          const waiting = new Set<string>();
          const cancelled = new Set<string>();
          let n = 0;
          const check = () => {
            for (const s of spans(a.take())) {
              if (s.phase !== 'start') continue;
              expect(cancelled.has(s.key)).toBe(false);
              const r = rank.get(s.key)!;
              for (const w of waiting) {
                if (w === s.key) continue;
                if (kind.get(w) === kind.get(s.key)) expect(rank.get(w)!).toBeGreaterThanOrEqual(r);
                if (!isLiveRank(r)) expect(isLiveRank(rank.get(w)!)).toBe(false);
              }
              waiting.delete(s.key);
            }
          };
          for (const o of ops) {
            if (o.op === 'push') {
              const key = `k${n++}`;
              rank.set(key, o.rank);
              waiting.add(key);
              if (o.rank === RANK_LIVE_FALLBACK) {
                kind.set(key, 'fallback');
                a.send(fallbackSend(key, `p-${key}`, { job: n }));
              } else {
                kind.set(key, 'picture');
                a.send({
                  t: 'picture',
                  job: pictureJob(key, { rank: o.rank, role: isLiveRank(o.rank) ? 'live' : 'armed', job: n }),
                });
              }
            } else if (o.op === 'cancel') {
              const keys = [...waiting];
              const key = keys[o.pick % Math.max(1, keys.length)];
              if (key) {
                a.send({ t: 'cancel', keys: [key] });
                waiting.delete(key);
                cancelled.add(key);
              }
            } else a.advance(o.ms);
            check();
          }
          a.advance(5000);
          check();
          expect([...waiting]).toEqual([]); // liveness: every key not cancelled started
        }),
        {
          numRuns: 200,
          // f21's shrunk counterexample, always run first (review test-honesty-6: random runs alone missed it once).
          examples: [
            [
              [
                { op: 'push', rank: 0 },
                { op: 'push', rank: 0 },
                { op: 'push', rank: 1 },
              ],
            ],
          ],
        },
      );
    });

    /** The op stream of the widened properties (guidance 47 section 2). */
    type WideOp =
      | { op: 'push'; rank: PictureRank }
      | { op: 'standIn'; role: 'live' | 'armed' }
      | { op: 'cancel'; pick: number }
      | { op: 'rerank'; pick: number }
      | { op: 'resend'; pick: number }
      | { op: 'admit'; inMs: number; w: number }
      | { op: 'admitOff' }
      | { op: 'wait'; ms: number };
    const wideOp = (withAdmission: boolean): fc.Arbitrary<WideOp> => {
      // Weighted so queues build up (pushes outnumber waits, most waits shorter than a job) and every op that
      // changes the queue is common enough for its red mutation to show within the runs (guidance 47 section 2).
      const w = <T>(weight: number, arbitrary: fc.Arbitrary<T>) => ({ weight, arbitrary });
      const ops: { weight: number; arbitrary: fc.Arbitrary<WideOp> }[] = [
        w(5, fc.record({ op: fc.constant('push' as const), rank: fc.constantFrom<PictureRank>(0, 1, 2, 3) })),
        w(
          2,
          fc.record({
            op: fc.constant('standIn' as const),
            role: fc.constantFrom<'live' | 'armed'>('live', 'armed'),
          }),
        ),
        w(2, fc.record({ op: fc.constant('cancel' as const), pick: fc.nat(50) })),
        w(
          3,
          fc.record({
            op: fc.constant('wait' as const),
            ms: fc.oneof(fc.integer({ min: 1, max: 20 }), fc.integer({ min: 1, max: 60 })),
          }),
        ),
      ];
      if (withAdmission)
        ops.push(
          w(3, fc.record({ op: fc.constant('rerank' as const), pick: fc.nat(50) })),
          w(3, fc.record({ op: fc.constant('resend' as const), pick: fc.nat(50) })),
          w(
            2,
            fc.record({
              op: fc.constant('admit' as const),
              inMs: fc.integer({ min: 0, max: 80 }),
              w: fc.integer({ min: 1, max: 60 }),
            }),
          ),
          w(1, fc.record({ op: fc.constant('admitOff' as const) })),
        );
      return fc.oneof(...ops);
    };

    needs('rerank', 'admit')(
      'property (widened): rank order per kind with admission, rerank and resend; each job starts once, as the newest job of its key; no armed start or delivery inside a window; every report once; everything not cancelled starts; no bitmap leaks',
      () => {
        fc.assert(
          fc.property(fc.array(wideOp(true), { maxLength: 40 }), (ops) => {
            const a = make({ durationOf: () => 25 });
            watch(a, 0, 10_000);
            type K = 'picture' | 'fallback' | 'standin';
            const rank = new Map<string, JobRank>();
            const role = new Map<string, 'live' | 'armed'>();
            const kind = new Map<string, K>();
            const jobOf = new Map<string, number>();
            const waiting = new Set<string>();
            const cancelled = new Set<string>();
            /** Keys whose current job has reported (or was delivered as 'done'). */
            const reported = new Set<string>();
            const started = new Set<string>();
            const reportedJobs = new Set<string>();
            let win: { from: number; to: number } | null = null;
            let delivered = 0;
            let n = 0;
            let j = 0;
            const inWin = (at: number) => win !== null && at >= win.from && at < win.to;
            const check = () => {
              const out = a.take();
              for (const s of spans(out)) {
                if (s.phase !== 'start') continue;
                expect(cancelled.has(s.key)).toBe(false);
                const id = `${s.key}#${s.job}`;
                expect(started.has(id)).toBe(false); // P2 no job starts twice
                started.add(id);
                expect(s.job).toBe(jobOf.get(s.key)); // P3 the newest job of its key
                const r = rank.get(s.key)!;
                for (const w of waiting) {
                  if (w === s.key || (role.get(w) === 'armed' && inWin(s.at))) continue;
                  if (kind.get(w) === kind.get(s.key)) expect(rank.get(w)!).toBeGreaterThanOrEqual(r); // P1
                  if (!isLiveRank(r)) expect(isLiveRank(rank.get(w)!)).toBe(false);
                }
                if (role.get(s.key) === 'armed') expect(inWin(s.at)).toBe(false); // P4
                waiting.delete(s.key);
              }
              const done = out.filter((m): m is Extract<AssetOut, { t: 'done' }> => m.t === 'done') as {
                key: string;
                job?: number;
              }[];
              const delivers = reports(out).filter((m) => m.outcome === 'delivered').length;
              delivered += delivers;
              for (const m of [...reports(out), ...standIns(out), ...done]) {
                const id = `${m.key}#${m.job}`;
                expect(reportedJobs.has(id)).toBe(false); // P5 one report per job
                reportedJobs.add(id);
                expect(cancelled.has(m.key)).toBe(false);
                expect(m.job).toBe(jobOf.get(m.key));
                expect(waiting.has(m.key)).toBe(false);
                if (role.get(m.key) === 'armed') expect(inWin(a.now())).toBe(false);
                reported.add(m.key);
              }
            };
            const sendKey = (key: string) => {
              const job = ++j;
              jobOf.set(key, job);
              const k = kind.get(key)!;
              const r = rank.get(key)!;
              if (k === 'fallback') a.send(fallbackSend(key, `p-${key}`, { job }));
              else if (k === 'standin')
                a.send(standInSend(key.slice(standInKey('').length), { role: role.get(key)!, job }));
              else
                a.send({
                  t: 'picture',
                  job: pictureJob(key, { rank: r as PictureRank, role: role.get(key)!, job }),
                });
            };
            for (const o of ops) {
              if (o.op === 'push') {
                const key = `k${n++}`;
                rank.set(key, o.rank);
                kind.set(key, o.rank === RANK_LIVE_FALLBACK ? 'fallback' : 'picture');
                role.set(key, isLiveRank(o.rank) ? 'live' : 'armed');
                waiting.add(key);
                sendKey(key);
              } else if (o.op === 'standIn') {
                const key = standInKey(`f${n++}`);
                rank.set(key, o.role === 'live' ? RANK_LIVE_STANDIN : RANK_NEXT_PICTURE);
                kind.set(key, 'standin');
                role.set(key, o.role);
                waiting.add(key);
                sendKey(key);
              } else if (o.op === 'cancel') {
                // A waiting job, or one in flight (started, not yet reported: running, or settled and held).
                const inFlight = [...kind.keys()].filter(
                  (k) => started.has(`${k}#${jobOf.get(k)}`) && !reported.has(k) && !cancelled.has(k),
                );
                const keys = [...waiting, ...inFlight];
                const key = keys[o.pick % Math.max(1, keys.length)];
                if (key) {
                  a.send({ t: 'cancel', keys: [key] });
                  waiting.delete(key);
                  cancelled.add(key);
                }
              } else if (o.op === 'rerank' || o.op === 'resend') {
                // Pictures not yet reported: waiting or in flight (resend also takes a cancelled one, Q7c).
                // An even pick prefers a waiting one (the queue order is what rerank changes).
                const open = [...kind.keys()].filter(
                  (k) =>
                    kind.get(k) === 'picture' && !reported.has(k) && (o.op === 'resend' || !cancelled.has(k)),
                );
                const queued = open.filter((k) => waiting.has(k));
                const keys = o.pick % 2 === 0 && queued.length > 0 ? queued : open;
                const key = keys[Math.floor(o.pick / 2) % Math.max(1, keys.length)];
                if (!key) continue;
                if (o.op === 'rerank') {
                  rank.set(key, RANK_LIVE_PICTURE);
                  role.set(key, 'live');
                  a.send({
                    t: 'rerank',
                    items: [{ key, job: jobOf.get(key)!, rank: RANK_LIVE_PICTURE, role: 'live', go: 1 }],
                  });
                } else {
                  // Waiting: replaced. In flight: adopted (the new job, one decode). Cancelled: runs again.
                  if (cancelled.delete(key)) waiting.add(key);
                  sendKey(key);
                }
              } else if (o.op === 'admit') {
                const goAt = a.now() + o.inMs;
                win = { from: goAt - o.w, to: goAt + o.w };
                a.send({ t: 'admit', goAt, windowMs: o.w, go: 0 });
              } else if (o.op === 'admitOff') {
                win = null;
                a.send({ t: 'admit', goAt: null, windowMs: 0, go: 0 });
              } else {
                // 1 ms steps: a report is checked against the window at the time it was sent.
                for (let i = 0; i < o.ms; i++) {
                  a.advance(1);
                  check();
                }
              }
              check();
            }
            win = null;
            a.send({ t: 'admit', goAt: null, windowMs: 0, go: 0 });
            a.advance(5000);
            check();
            expect([...waiting]).toEqual([]); // P6 liveness: everything not cancelled started ...
            expect([...kind.keys()].filter((k) => !cancelled.has(k) && !reported.has(k))).toEqual([]); // ... and reported
            expect(a.bitmaps().created - a.bitmaps().closed).toBe(delivered); // P7 no leak
          }),
          {
            numRuns: 200,
            // Shrunk counterexamples of the red mutations (tools/mutations/f30-f36), always run first.
            examples: [
              [
                [
                  { op: 'standIn', role: 'armed' },
                  { op: 'standIn', role: 'live' },
                ],
              ], // f30
              [
                [
                  { op: 'standIn', role: 'armed' },
                  { op: 'push', rank: 2 },
                  { op: 'push', rank: 3 },
                ],
              ], // f31
              [
                [
                  { op: 'push', rank: 0 },
                  { op: 'push', rank: 3 },
                  { op: 'rerank', pick: 0 },
                  { op: 'push', rank: 2 },
                ],
              ], // f32
              [
                [
                  { op: 'standIn', role: 'live' },
                  { op: 'wait', ms: 1 },
                  { op: 'push', rank: 1 },
                  { op: 'resend', pick: 0 },
                ],
              ], // f33
              [
                [
                  { op: 'admit', inMs: 0, w: 1 },
                  { op: 'standIn', role: 'armed' },
                  { op: 'standIn', role: 'armed' },
                  { op: 'wait', ms: 1 },
                ],
              ], // f34
              [
                [
                  { op: 'push', rank: 3 },
                  { op: 'cancel', pick: 0 },
                  { op: 'resend', pick: 0 },
                ],
              ], // f35
              [
                [
                  { op: 'push', rank: 1 },
                  { op: 'rerank', pick: 0 },
                ],
              ], // f36
              [
                [
                  { op: 'push', rank: 2 },
                  { op: 'wait', ms: 10 },
                  { op: 'admit', inMs: 20, w: 30 },
                  { op: 'wait', ms: 30 },
                ],
              ], // f14: an armed job started before a window is not delivered inside it (review test-honesty-6)
            ],
          },
        );
      },
    );

    needs('beats')(
      'property (beats): work and liveWork never decrease, liveWork <= work, liveOpen ends 0, no beat gap over beatMs + slice',
      () => {
        fc.assert(
          fc.property(
            fc.array(wideOp(false), { maxLength: 40 }),
            fc.array(fc.integer({ min: 1, max: 200 }), { minLength: 64, maxLength: 64 }),
            (ops, ms) => {
              // A stand-in is drawn in one slice (contract): its draw fits one.
              const dur = (k: string) => {
                const d = ms[Number(k.replace(/\D/g, '')) % ms.length]!;
                return isStandInKey(k) ? Math.min(d, SLICE_CAP_MS) : d;
              };
              const a = make({ durationOf: dur });
              watch(a, 0, 40, SLICE_CAP_MS);
              const beats: AssetBeat[] = [];
              const waiting: string[] = [];
              let n = 0;
              for (const o of ops) {
                if (o.op === 'push') {
                  const key = `k${n++}`;
                  waiting.push(key);
                  if (o.rank === RANK_LIVE_FALLBACK) a.send(fallbackSend(key, `p-${key}`, { job: n }));
                  else
                    a.send({
                      t: 'picture',
                      job: pictureJob(key, {
                        rank: o.rank,
                        role: isLiveRank(o.rank) ? 'live' : 'armed',
                        job: n,
                      }),
                    });
                } else if (o.op === 'standIn') {
                  const f = `f${n++}`;
                  waiting.push(standInKey(f));
                  a.send(standInSend(f, { role: o.role, job: n }));
                } else if (o.op === 'cancel') {
                  const key = waiting[o.pick % Math.max(1, waiting.length)];
                  if (key) a.send({ t: 'cancel', keys: [key] });
                } else if (o.op === 'wait') a.advance(o.ms);
                beats.push(...beatsOf(a.take()));
              }
              a.advance(5000);
              beats.push(...beatsOf(a.take()));
              for (let i = 1; i < beats.length; i++) {
                const [p, b] = [beats[i - 1]!, beats[i]!];
                expect(b.work).toBeGreaterThanOrEqual(p.work);
                expect(b.liveWork).toBeGreaterThanOrEqual(p.liveWork);
                expect(b.at - p.at).toBeLessThanOrEqual(40 + SLICE_CAP_MS);
              }
              for (const b of beats) {
                expect(b.liveWork).toBeLessThanOrEqual(b.work);
                expect(b.liveOpen).toBeGreaterThanOrEqual(0);
              }
              expect(beats.at(-1)!.liveOpen).toBe(0);
            },
          ),
          {
            numRuns: 200,
            // The shrunk counterexample of f37 (no 'work' beat at a slice end), always run first.
            examples: [
              [
                [
                  { op: 'push', rank: 0 },
                  { op: 'push', rank: 0 },
                ],
                [1, 91, ...Array<number>(62).fill(1)],
              ],
            ],
          },
        );
      },
    );
  });
}
