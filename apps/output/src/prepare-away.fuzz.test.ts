import fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import type { PictureTarget } from '@ordo/renderer';
import { RANK } from './lanes.ts';
import { type FromPrepare, PrepareServer, type ToPrepare } from './prepare-away.ts';

/*
 * Deepen 1 (H, D3/D4): the prepare worker's server under any interleaving of requests, cancels, turns, failing
 * decodes and bands, and a restart of its asset worker (`close()`), with mocked bitmaps. After everything settles:
 * - every request is answered exactly once (a refused one at once; a cancelled one once the worker is done with it),
 *   unless its asset worker restarted (then never: nobody listens);
 * - a request whose cancel arrived before its answer never gets a bitmap, and runs at most one more band after it;
 * - every bitmap made is either handed over (transferred) once or closed, and every decode is closed;
 * - at most one request is decoded or prepared at a time.
 */

class Bmp {
  closed = 0;
  readonly width: number;
  readonly height: number;
  readonly onClose: (() => void) | undefined;
  constructor(width: number, height: number, onClose?: () => void) {
    this.width = width;
    this.height = height;
    this.onClose = onClose;
  }
  close(): void {
    if (this.closed++ === 0) this.onClose?.();
  }
}

const T = (key: string): PictureTarget => ({
  x: 0,
  y: 0,
  w: 3840,
  h: 2160,
  fit: 'cover',
  bx: 0,
  by: 0,
  bw: 3840,
  bh: 2160,
  key,
});
const blob = { size: 1000, slice: () => blob, type: 'image/png' } as unknown as Blob;

type Op =
  | { k: 'prepare'; id: number; rank: number; failDecode: boolean; failBand: number }
  | { k: 'cancel'; id: number }
  | { k: 'turn'; n: number }
  | { k: 'close' };

const op: fc.Arbitrary<Op> = fc.oneof(
  {
    weight: 4,
    arbitrary: fc.record({
      k: fc.constant('prepare' as const),
      id: fc.integer({ min: 1, max: 12 }),
      rank: fc.constantFrom(RANK.live, RANK.armed, RANK.late, RANK.bulk, 99),
      failDecode: fc.boolean(),
      failBand: fc.integer({ min: -1, max: 6 }),
    }),
  },
  {
    weight: 3,
    arbitrary: fc.record({ k: fc.constant('cancel' as const), id: fc.integer({ min: 1, max: 12 }) }),
  },
  { weight: 4, arbitrary: fc.record({ k: fc.constant('turn' as const), n: fc.integer({ min: 0, max: 4 }) }) },
  { weight: 1, arbitrary: fc.record({ k: fc.constant('close' as const) }) },
);

async function settle(turns: (() => void)[], rounds = 400): Promise<void> {
  for (let i = 0; i < rounds; i++) {
    await Promise.resolve();
    for (const r of turns.splice(0)) r();
  }
}

describe('the prepare worker’s server under any interleaving (deepen 1, H)', () => {
  it('answers each request once, never hands a cancelled one a bitmap, closes or transfers every bitmap', async () => {
    await fc.assert(
      fc.asyncProperty(fc.array(op, { minLength: 1, maxLength: 40 }), async (ops) => {
        const BANDS = 5;
        const posted: { m: FromPrepare; transfer: boolean; gen: number }[] = [];
        const made: Bmp[] = [];
        const srcs: Bmp[] = [];
        const turns: (() => void)[] = [];
        let active = 0;
        let maxActive = 0;
        let gen = 0;
        /** The bands run per key after its cancel arrived. */
        const bandsAfterCancel = new Map<string, number>();
        const cancelledAt = new Set<string>();
        const failBandOf = new Map<string, number>();
        const failDecodeOf = new Map<string, boolean>();
        const s = new PrepareServer<Bmp>({
          async decode(_b, t) {
            active++;
            maxActive = Math.max(maxActive, active);
            await Promise.resolve();
            if (failDecodeOf.get(t.key)) {
              active--;
              throw new Error('corrupt');
            }
            // Busy from the decode's start until the decode is closed (the request is done with it).
            const src = new Bmp(1920, 1080, () => active--);
            srcs.push(src);
            return src;
          },
          *steps(_src, t) {
            for (let i = 0; i < BANDS; i++) {
              if (cancelledAt.has(t.key)) bandsAfterCancel.set(t.key, (bandsAfterCancel.get(t.key) ?? 0) + 1);
              if (failBandOf.get(t.key) === i) throw new Error('band');
              yield;
            }
            const b = new Bmp(t.w, t.h);
            made.push(b);
            return b;
          },
          turn: () => new Promise<void>((r) => turns.push(r)),
          post: (m, transfer) => posted.push({ m, transfer: !!transfer?.length, gen }),
        });
        s.onMessage({ t: 'size', w: 3840, h: 2160 });
        /** Per generation (each `close()` starts one): the requests sent, and when a cancel arrived. */
        const sent: { id: number; gen: number; key: string; refusedNow: boolean; at: number; n: number }[] =
          [];
        const cancels: { id: number; gen: number; at: number; n: number }[] = [];
        let seq = 0;
        for (const o of ops) {
          seq++;
          if (o.k === 'prepare') {
            const key = `g${gen}-${o.id}-${seq}`;
            failBandOf.set(key, o.failBand);
            failDecodeOf.set(key, o.failDecode);
            const before = posted.length;
            s.onMessage({ t: 'prepare', id: o.id, blob, target: T(key), rank: o.rank } as ToPrepare);
            sent.push({ id: o.id, gen, key, refusedNow: posted.length > before, at: before, n: seq });
          } else if (o.k === 'cancel') {
            for (const r of sent) if (r.gen === gen && r.id === o.id) cancelledAt.add(r.key);
            if (sent.some((r) => r.gen === gen && r.id === o.id))
              cancels.push({ id: o.id, gen, at: posted.length, n: seq });
            s.onMessage({ t: 'cancel', id: o.id });
          } else if (o.k === 'turn') {
            for (let i = 0; i < o.n; i++) {
              await Promise.resolve();
              turns.shift()?.();
            }
          } else {
            s.close();
            gen++;
          }
        }
        await settle(turns);

        expect(maxActive).toBeLessThanOrEqual(1);
        // Every bitmap made: transferred once, or closed once; never both. Every decode closed.
        const handed = new Set(posted.filter((p) => p.m.ok).map((p) => (p.m as { bitmap: unknown }).bitmap));
        for (const b of made) {
          if (handed.has(b)) expect(b.closed).toBe(0);
          else expect(b.closed).toBe(1);
        }
        for (const src of srcs) expect(src.closed).toBe(1);
        // At most one band after a cancel arrived (the stop within 250 ms is one band, a few ms).
        for (const n of bandsAfterCancel.values()) expect(n).toBeLessThanOrEqual(1);
        // Answers: in the last generation each request is answered exactly once (a refused one at once, a cancelled
        // queued one at once, any other when it ends); requests of an earlier one (their asset worker restarted)
        // are never answered after the restart.
        const live = sent.filter((r) => r.gen === gen);
        for (const id of new Set(live.map((r) => r.id)))
          expect(posted.filter((p) => p.m.id === id && p.gen === gen).length).toBe(
            live.filter((r) => r.id === id).length,
          );
        // A request cancelled before its answer never gets a bitmap after the cancel.
        // (Up to the next request sent with that id, which may be a new one.)
        for (const c of cancels) {
          const next =
            sent.find((r) => r.gen === c.gen && r.id === c.id && r.at >= c.at)?.at ?? posted.length;
          expect(posted.slice(c.at, next).some((p) => p.gen === c.gen && p.m.id === c.id && p.m.ok)).toBe(
            false,
          );
        }
        for (const p of posted.filter((x) => x.m.ok)) expect(p.transfer).toBe(true);
      }),
      { numRuns: 1000 },
    );
  });
});
