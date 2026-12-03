import fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import type { AssetOut, AssetSide, RenderSide } from './picture-fakes.test-util.ts';
import { fallbackJob, pictureJob } from './picture-fakes.test-util.ts';
import {
  type FlipAck,
  type FromRenderPicture,
  type JobSpan,
  type PictureRank,
  type PictureReport,
  RANK_LIVE_FALLBACK,
  RANK_LIVE_PICTURE,
  RANK_NEXT_PICTURE,
  RANK_OTHER,
  RING_STALL_MS,
  type RingSnapshot,
} from './picture-contract.ts';

/**
 * The ONE shared contract suite of B1 (design/29 B1 §4, T0): each side's behaviour under `picture-contract.ts`,
 * parameterised over its implementation. T0 runs it on the fakes (`picture-contract.test.ts`); Track A runs
 * `renderSideContract` on the real stack and ring, Track B `assetSideContract` on the real asset worker's picture
 * path, each from a test file of its own. A track's real implementation is done when it passes unchanged.
 */

const acks = (ms: FromRenderPicture[]) => ms.filter((m): m is FlipAck => m.t === 'flipAck');
const ringOf = (side: RenderSide, at: number): RingSnapshot => {
  side.take();
  side.send({ t: 'ring' }, at);
  const r = side.take().find((m) => m.t === 'ring');
  if (r?.t !== 'ring') throw new Error('no ring answer');
  return r.ring;
};

export function renderSideContract(name: string, make: (ringCapacity?: number) => RenderSide): void {
  describe(`render side contract (${name})`, () => {
    it('expectFlip keeps the armed GO target: a later offer queues, the flip shows it, the newest queued is promoted', () => {
      const r = make();
      r.offer(1, 'A', 0);
      r.send({ t: 'expectFlip', layers: [{ layer: 1, key: 'A' }], cue: 1 }, 1);
      r.offer(1, 'B', 2);
      r.offer(1, 'C', 3);
      expect(r.held(1)).toEqual({ live: '', armed: 'A', queued: 'C' });
      r.take();
      r.send({ t: 'flipCue', layers: [{ layer: 1, key: 'A' }], at: 4, fadeMs: 0, cue: 1, seq: 7 }, 4);
      expect(acks(r.take())).toEqual([{ t: 'flipAck', seq: 7, cue: 1, outcome: 'ok' }]);
      r.frame(5, 16);
      expect(r.held(1).live).toBe('A');
      expect(r.held(1).armed).toBe('C');
    });

    it('an acknowledged flip protects its target until it presents', () => {
      const r = make();
      r.offer(1, 'A', 0);
      r.send({ t: 'flipCue', layers: [{ layer: 1, key: 'A' }], at: 50, fadeMs: 0, cue: 1, seq: 1 }, 1);
      r.offer(1, 'N', 2);
      r.frame(40, 16);
      expect(r.held(1).armed).toBe('A');
      r.frame(56, 16);
      expect(r.held(1).live).toBe('A');
    });

    it('a target evicted after the probe is answered missing at the flip, and nothing flips', () => {
      const r = make();
      r.offer(1, 'L', 0);
      r.send({ t: 'flipCue', layers: [{ layer: 1, key: 'L' }], at: 0, fadeMs: 0, cue: 0, seq: 0 }, 0);
      r.frame(1, 16);
      r.offer(1, 'A', 2); // the link's probe sees A held
      r.offer(1, 'B', 3); // no expectFlip: the next arm evicts A
      r.take();
      r.send({ t: 'flipCue', layers: [{ layer: 1, key: 'A' }], at: 4, fadeMs: 0, cue: 1, seq: 1 }, 4);
      expect(acks(r.take())).toEqual([{ t: 'flipAck', seq: 1, cue: 1, outcome: 'missing', missing: ['A'] }]);
      r.frame(20, 16);
      expect(r.held(1).live).toBe('L');
    });

    it('a cue flips all its layers on one frame; the next arm on every layer evicts none of them', () => {
      const r = make();
      r.offer(0, 'A0', 0);
      r.offer(1, 'A1', 0);
      r.send(
        {
          t: 'expectFlip',
          layers: [
            { layer: 0, key: 'A0' },
            { layer: 1, key: 'A1' },
          ],
          cue: 3,
        },
        1,
      );
      r.offer(0, 'N0', 2);
      r.offer(1, 'N1', 2);
      r.take();
      r.send(
        {
          t: 'flipCue',
          layers: [
            { layer: 0, key: 'A0' },
            { layer: 1, key: 'A1' },
          ],
          at: 10,
          fadeMs: 0,
          cue: 3,
          seq: 2,
        },
        3,
      );
      expect(acks(r.take())[0]?.outcome).toBe('ok');
      r.frame(5, 16);
      expect([r.held(0).live, r.held(1).live]).toEqual(['', '']);
      r.frame(21, 16);
      expect([r.held(0).live, r.held(1).live]).toEqual(['A0', 'A1']);
      const flips = ringOf(r, 40).records.filter((x) => x.kind === 'flip');
      expect(flips).toHaveLength(1);
      expect(flips[0]).toMatchObject({ cue: 3, at: 21 });
    });

    it('one missing layer makes the whole cue missing with only that key, and no layer flips', () => {
      const r = make();
      r.offer(0, 'A0', 0);
      r.take();
      r.send(
        {
          t: 'flipCue',
          layers: [
            { layer: 0, key: 'A0' },
            { layer: 1, key: 'A1' },
          ],
          at: 0,
          fadeMs: 0,
          cue: 1,
          seq: 3,
        },
        1,
      );
      expect(acks(r.take())).toEqual([{ t: 'flipAck', seq: 3, cue: 1, outcome: 'missing', missing: ['A1'] }]);
      r.frame(2, 16);
      expect(r.held(0).live).toBe('');
    });

    it('reports every key it is offered with a counting seq', () => {
      const r = make();
      r.take();
      r.offer(1, 'A', 5);
      r.offer(2, 'B', 6);
      const held = r.take().filter((m) => m.t === 'pictureHeld');
      expect(held.map((m) => m.t === 'pictureHeld' && [m.layer, m.key, m.at])).toEqual([
        [1, 'A', 5],
        [2, 'B', 6],
      ]);
      const seqs = held.map((m) => (m.t === 'pictureHeld' ? m.seq : -1));
      expect(seqs[1]).toBe(seqs[0]! + 1);
    });

    it('the ring records go and flip with seq, and coalesces consecutive stalled frames exactly', () => {
      const r = make();
      r.offer(1, 'A', 0);
      r.send({ t: 'flipCue', layers: [{ layer: 1, key: 'A' }], at: 0, fadeMs: 0, cue: 4, seq: 0 }, 10);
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
  });
}

const reports = (o: AssetOut[]) => o.filter((m): m is PictureReport => m.t === 'picture');
const spans = (o: AssetOut[]) => o.filter((m): m is JobSpan => m.t === 'span');

export function assetSideContract(
  name: string,
  make: (o: {
    slots?: number;
    durationOf?: (key: string) => number;
    failOf?: (key: string) => string | undefined;
  }) => AssetSide,
): void {
  describe(`asset side contract (${name})`, () => {
    it('delivers a picture with its generation and the real decode span', () => {
      const a = make({ durationOf: () => 30 });
      a.send({ t: 'watch', gen: 5, beatMs: 1000 });
      a.send({ t: 'picture', job: pictureJob('P', { gen: 5 }) });
      a.advance(40);
      const out = a.take();
      const [rep] = reports(out);
      expect(rep).toMatchObject({ t: 'picture', key: 'P', gen: 5, outcome: 'delivered' });
      expect(rep!.decodeEndAt! - rep!.decodeStartAt!).toBeGreaterThanOrEqual(30);
      const sp = spans(out);
      expect(sp.map((s) => [s.phase, s.key, s.pool, s.gen])).toEqual([
        ['start', 'P', 'picture', 5],
        ['end', 'P', 'picture', 5],
      ]);
      expect(sp[1]!.at).toBeGreaterThanOrEqual(rep!.decodeEndAt!);
    });

    it('refuses a picture wider than 1920 without decoding it', () => {
      const a = make({});
      a.send({ t: 'watch', gen: 1, beatMs: 1000 });
      a.send({ t: 'picture', job: pictureJob('W', { w: 3840, h: 2160, gen: 1 }) });
      a.advance(100);
      const out = a.take();
      expect(reports(out)).toEqual([{ t: 'picture', layer: 1, key: 'W', gen: 1, outcome: 'refused' }]);
      expect(spans(out)).toEqual([]);
      expect(a.bitmaps().created).toBe(0);
    });

    it('starts strictly by rank (R0 first, FIFO within a rank) after the job in flight', () => {
      const a = make({ durationOf: () => 50 });
      a.send({ t: 'watch', gen: 0, beatMs: 1000 });
      a.send({ t: 'picture', job: pictureJob('busy', { rank: RANK_OTHER }) });
      a.send({ t: 'picture', job: pictureJob('other', { rank: RANK_OTHER }) });
      a.send({ t: 'picture', job: pictureJob('next1', { rank: RANK_NEXT_PICTURE }) });
      a.send({ t: 'picture', job: pictureJob('next2', { rank: RANK_NEXT_PICTURE }) });
      a.send({ t: 'picture', job: pictureJob('livePic', { rank: RANK_LIVE_PICTURE, role: 'live' }) });
      a.send({ t: 'job', job: fallbackJob('liveFb', 'livePic'), role: 'live', rank: RANK_LIVE_FALLBACK });
      a.advance(1000);
      const starts = spans(a.take())
        .filter((s) => s.phase === 'start')
        .map((s) => s.key);
      expect(starts).toEqual(['busy', 'liveFb', 'livePic', 'next1', 'next2', 'other']);
    });

    it('a cancelled queued job never starts and never reports', () => {
      const a = make({ durationOf: () => 50 });
      a.send({ t: 'watch', gen: 0, beatMs: 1000 });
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
      a.send({ t: 'watch', gen: 0, beatMs: 1000 });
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

    it('a failed decode reports an error', () => {
      const a = make({ failOf: (k) => (k === 'X' ? 'corrupt' : undefined) });
      a.send({ t: 'picture', job: pictureJob('X', { gen: 2 }) });
      a.advance(100);
      expect(reports(a.take())).toMatchObject([{ key: 'X', gen: 2, outcome: 'error' }]);
    });

    it("a fallback is a live slide job: 'done' with its generation, a span in the general pool", () => {
      const a = make({ durationOf: () => 30 });
      a.send({ t: 'watch', gen: 3, beatMs: 1000 });
      a.send({ t: 'job', job: fallbackJob('F', 'P', { gen: 3 }), role: 'live', rank: RANK_LIVE_FALLBACK });
      a.advance(50);
      const out = a.take();
      expect(out.find((m) => m.t === 'done')).toMatchObject({ key: 'F', gen: 3 });
      expect(spans(out).map((s) => [s.kind, s.pool])).toEqual([
        ['fallback', 'general'],
        ['fallback', 'general'],
      ]);
    });

    it('beats every beatMs with its generation through a long decode, and not while its thread is stalled', () => {
      const a = make({ durationOf: () => 1000 });
      a.send({ t: 'watch', gen: 9, beatMs: 40 });
      a.send({ t: 'picture', job: pictureJob('slow') });
      a.advance(400);
      const beats = a.take().filter((m) => m.t === 'beat');
      expect(beats.length).toBeGreaterThanOrEqual(9);
      expect(beats.every((b) => b.t === 'beat' && b.gen === 9)).toBe(true);
      const t0 = a.now();
      a.send({ t: 'stall', ms: 500 });
      a.advance(499);
      expect(a.take().filter((m) => m.t === 'beat')).toEqual([]);
      a.advance(100);
      const after = a.take().filter((m) => m.t === 'beat');
      expect(after.length).toBeGreaterThan(0);
      expect(after.every((b) => b.t === 'beat' && b.at >= t0 + 500)).toBe(true);
    });

    it('property: every start takes the highest waiting rank, and no cancelled key ever starts', () => {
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
          a.send({ t: 'watch', gen: 0, beatMs: 10_000 });
          const rank = new Map<string, PictureRank>();
          const waiting = new Set<string>();
          const cancelled = new Set<string>();
          let n = 0;
          const check = () => {
            for (const s of spans(a.take())) {
              if (s.phase !== 'start') continue;
              expect(cancelled.has(s.key)).toBe(false);
              const r = rank.get(s.key)!;
              for (const w of waiting) if (w !== s.key) expect(rank.get(w)!).toBeGreaterThanOrEqual(r);
              waiting.delete(s.key);
            }
          };
          for (const o of ops) {
            if (o.op === 'push') {
              const key = `k${n++}`;
              rank.set(key, o.rank);
              waiting.add(key);
              a.send(
                o.rank === RANK_LIVE_FALLBACK
                  ? { t: 'job', job: fallbackJob(key, `p-${key}`), role: 'live', rank: o.rank }
                  : { t: 'picture', job: pictureJob(key, { rank: o.rank }) },
              );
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
        }),
        { numRuns: 200 },
      );
    });
  });
}
