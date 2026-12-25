import fc from 'fast-check';
import type { TextObject } from '@ordo/domain';
import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import type { Ctx2D } from '../ctx.ts';
import { spriteCache } from '../spritecache.ts';
import type { PaintPlan } from './paint.ts';
import {
  drawPictured,
  drawWithoutMakingPictures,
  LIVE_TRANSIENT_BYTES,
  LIVE_TRANSIENT_COUNT,
  paintedReach,
  picturesAhead,
  setCloseRefusedPictures,
  TransientPictures,
  WARP_PICTURE,
  warpPictureCounts,
  withTransientPictures,
} from './pictures.ts';
import type { FontEnv } from './types.ts';

/*
 * C2 track M (spec-M §3.2, §3.3b): bent texts' pictures a job holds only for its draw (`TransientPictures`), never
 * the shared sprite cache's; the picture the cache refuses is closed. Node has no canvas: an OffscreenCanvas fake whose
 * bitmaps count their closes, and a recording context.
 */

type Bitmap = { width: number; height: number; closed: boolean; close(): void };
const bitmaps: Bitmap[] = [];

function fakeCtx(canvas?: { width: number; height: number }) {
  let m = { a: 1, b: 0, c: 0, d: 1, e: 0, f: 0 };
  const stack: (typeof m)[] = [];
  const ctx = {
    canvas,
    font: '10px sans-serif',
    globalAlpha: 1,
    globalCompositeOperation: 'source-over',
    shadowBlur: 0,
    shadowOffsetX: 0,
    shadowOffsetY: 0,
    filter: 'none',
    drawn: [] as unknown[],
    texts: 0,
    getTransform: () => ({ ...m }),
    setTransform: (a: number, b: number, c: number, d: number, e: number, f: number) => {
      m = { a, b, c, d, e, f };
    },
    save: () => stack.push({ ...m }),
    restore: () => {
      m = stack.pop() ?? m;
    },
    drawImage: (img: unknown) => ctx.drawn.push(img),
    fillText: () => {
      ctx.texts++;
    },
    fillRect: () => {},
    measureText: () => ({ width: 10 }),
  };
  return ctx;
}

class FakeOffscreenCanvas {
  width: number;
  height: number;
  constructor(width: number, height: number) {
    this.width = width;
    this.height = height;
  }
  getContext() {
    return fakeCtx(this);
  }
  transferToImageBitmap(): Bitmap {
    const b: Bitmap = {
      width: this.width,
      height: this.height,
      closed: false,
      close() {
        b.closed = true;
      },
    };
    bitmaps.push(b);
    return b;
  }
}

beforeAll(() => {
  vi.stubGlobal('OffscreenCanvas', FakeOffscreenCanvas);
});
afterAll(() => {
  vi.unstubAllGlobals();
});
afterEach(() => {
  spriteCache.clear();
});

const env = (generation = 1) => ({ generation }) as unknown as FontEnv;
let serial = 0;
/** A bent text whose paint fills `w` x `h` px at the origin (logical = device at scale 1). */
function bent(w: number, h: number) {
  const o = {
    id: `t${serial++}`,
    type: 'text',
    text: `T${serial}`,
    box: { x: 0, y: 0, w, h },
  } as unknown as TextObject;
  const plan = { glyphs: [], bullets: [] } as unknown as PaintPlan;
  let paints = 0;
  const paint = (c: Ctx2D) => {
    paints++;
    c.fillRect(0, 0, w, h);
  };
  return { o, plan, paint, paints: () => paints };
}

/** The prepare step's context: it makes pictures, draws nothing. */
const ahead = () => {
  const c = fakeCtx() as unknown as Ctx2D;
  picturesAhead(c);
  return c;
};

describe('TransientPictures (C2 track M, spec-M §3.2)', () => {
  it('M-1: a picture made ahead inside the holder goes to the holder, never the shared cache; the draw copies it; close closes it', () => {
    const t = bent(400, 100);
    const h = new TransientPictures();
    const before = warpPictureCounts();
    const cacheBytes = spriteCache.bytes();
    expect(withTransientPictures(h, () => drawPictured(ahead(), t.o, t.plan, env(), 1, t.paint))).toBe(true);
    expect(h.count).toBe(1);
    expect(h.bytes).toBeGreaterThanOrEqual(400 * 100 * 4);
    expect(spriteCache.count('warp')).toBe(0);
    expect(spriteCache.bytes()).toBe(cacheBytes);
    // The GO's draw (makes none) copies it: one drawImage, no paint.
    const draw = fakeCtx({ width: 3840, height: 2160 });
    const paints = t.paints();
    const done = withTransientPictures(h, () =>
      drawWithoutMakingPictures(() => drawPictured(draw as unknown as Ctx2D, t.o, t.plan, env(), 1, t.paint)),
    );
    expect(done).toBe(true);
    expect(draw.drawn).toHaveLength(1);
    expect(t.paints()).toBe(paints);
    // Outside the holder the shared cache has nothing: drawn directly.
    expect(
      drawWithoutMakingPictures(() =>
        drawPictured(fakeCtx() as unknown as Ctx2D, t.o, t.plan, env(), 1, t.paint),
      ),
    ).toBe(false);
    const pic = draw.drawn[0] as Bitmap;
    expect(pic.closed).toBe(false);
    h.close();
    expect(pic.closed).toBe(true);
    expect(h.count).toBe(0);
    expect(h.bytes).toBe(0);
    const after = warpPictureCounts();
    expect(after.transientMade - before.transientMade).toBe(1);
    expect(after.transientClosed - before.transientClosed).toBe(1);
  });

  it('M-3: making transient pictures evicts nothing from the shared cache (an armed slide effect sprite and warp picture stay)', () => {
    spriteCache.clear();
    const budget = spriteCache.budgetBytes;
    // Seeded to its budget: an effect sprite with no close (an OffscreenCanvas) and a warp picture.
    const effect = { bytes: Math.floor(budget / 2) - 1024 };
    let warpClosed = false;
    const warp = { bytes: Math.floor(budget / 2) - 1024, close: () => (warpClosed = true) };
    expect(spriteCache.set('effect', 'armed-fx', effect)).toBe(true);
    expect(spriteCache.set('warp', 'armed-warp', warp)).toBe(true);
    const h = new TransientPictures();
    for (let i = 0; i < 3; i++) {
      const t = bent(1600, 400);
      withTransientPictures(h, () => drawPictured(ahead(), t.o, t.plan, env(), 1, t.paint));
    }
    expect(h.count).toBe(3);
    expect(spriteCache.get('effect', 'armed-fx')).toBe(effect);
    expect(spriteCache.get('warp', 'armed-warp')).toBe(warp);
    expect(warpClosed).toBe(false);
    h.close();
  });

  it('M-5: caps (fast-check): never more than LIVE_TRANSIENT_COUNT pictures nor LIVE_TRANSIENT_BYTES held; the rest is drawn directly', () => {
    expect(LIVE_TRANSIENT_COUNT).toBe(6);
    expect(LIVE_TRANSIENT_BYTES).toBe(32 * 1024 * 1024);
    const side = Math.floor(Math.sqrt(WARP_PICTURE.pixels)) - 8;
    fc.assert(
      fc.property(
        fc.array(fc.tuple(fc.integer({ min: 1, max: side }), fc.integer({ min: 1, max: side })), {
          minLength: 0,
          maxLength: 20,
        }),
        (sizes) => {
          const h = new TransientPictures();
          const texts = sizes.map(([w, hh]) => bent(w, hh));
          for (const t of texts) {
            withTransientPictures(h, () => drawPictured(ahead(), t.o, t.plan, env(), 1, t.paint));
            expect(h.count).toBeLessThanOrEqual(LIVE_TRANSIENT_COUNT);
            expect(h.bytes).toBeLessThanOrEqual(LIVE_TRANSIENT_BYTES);
          }
          // The draw: each text copied (held) or painted directly (not), never both, never neither.
          let copied = 0;
          for (const t of texts) {
            const d = fakeCtx({ width: 8192, height: 8192 });
            const before = t.paints();
            const done = withTransientPictures(h, () =>
              drawWithoutMakingPictures(() =>
                drawPictured(d as unknown as Ctx2D, t.o, t.plan, env(), 1, t.paint),
              ),
            );
            if (done) {
              copied++;
              expect(d.drawn).toHaveLength(1);
              expect(t.paints()).toBe(before);
            } else expect(d.drawn).toHaveLength(0);
          }
          expect(copied).toBe(h.count);
          h.close();
          expect(h.count).toBe(0);
          expect(spriteCache.count('warp')).toBe(0);
        },
      ),
      { numRuns: 60 },
    );
  });

  it('M-8: a face that loads between the picture turn and the draw (font generation) misses: drawn directly with the new face, never the stale picture', () => {
    const t = bent(500, 120);
    const h = new TransientPictures();
    withTransientPictures(h, () => drawPictured(ahead(), t.o, t.plan, env(1), 1, t.paint));
    expect(h.count).toBe(1);
    // A face that loads bumps the generation, which lays the text out again (rich.ts): a new plan.
    const relaid = { glyphs: [], bullets: [] } as unknown as PaintPlan;
    const d = fakeCtx({ width: 3840, height: 2160 });
    const done = withTransientPictures(h, () =>
      drawWithoutMakingPictures(() => drawPictured(d as unknown as Ctx2D, t.o, relaid, env(2), 1, t.paint)),
    );
    expect(done).toBe(false);
    expect(d.drawn).toHaveLength(0);
    h.close();
    expect(bitmaps.at(-1)!.closed).toBe(true);
  });

  it('a closed holder takes no picture (a late turn after its job ended): the picture is closed at once, nothing kept', () => {
    const h = new TransientPictures();
    h.close();
    const t = bent(300, 80);
    const from = bitmaps.length;
    withTransientPictures(h, () => drawPictured(ahead(), t.o, t.plan, env(), 1, t.paint));
    expect(h.count).toBe(0);
    expect(spriteCache.count('warp')).toBe(0);
    // None made, or made and closed at once: nothing left open.
    expect(bitmaps.slice(from).filter((b) => !b.closed)).toEqual([]);
  });
});

describe('a picture the sprite cache refuses (C2 track M, spec-M §3.3b, M-6)', () => {
  /** A draw inside a raster whose paint fills the cache's room meanwhile (its own sprites): the set is refused. */
  function refusedDraw(): { done: boolean; pic: Bitmap | undefined; drawn: unknown[] } {
    spriteCache.clear();
    const budget = spriteCache.budgetBytes;
    const t = bent(600, 200);
    const d = fakeCtx({ width: 3840, height: 2160 });
    const paint = (c: Ctx2D) => {
      t.paint(c);
      // The text's own sprites, made by its paint onto the picture (a shadow's; not by the bounds pass, which has no
      // canvas): the raster's, never evicted for its later sets.
      if (!(c as unknown as { canvas?: unknown }).canvas) return;
      spriteCache.set('effect', `fx${serial++}`, { bytes: Math.floor(budget / 2) });
      spriteCache.set('effect', `fx${serial++}`, { bytes: Math.floor(budget / 2) - 1024 });
    };
    // The first draw marks it; the second makes it (inline, a draw that may make pictures).
    drawPictured(d as unknown as Ctx2D, t.o, t.plan, env(), 1, paint);
    const from = bitmaps.length;
    const done = spriteCache.raster(() => drawPictured(d as unknown as Ctx2D, t.o, t.plan, env(), 1, paint));
    return { done, pic: bitmaps[from], drawn: d.drawn };
  }

  it('off (0.14.0): copied once, then left open to the garbage collector (counted)', () => {
    setCloseRefusedPictures(false);
    const before = warpPictureCounts().refusedOpen;
    const r = refusedDraw();
    expect(r.done).toBe(true);
    expect(r.drawn).toEqual([r.pic]);
    expect(r.pic!.closed).toBe(false);
    expect(spriteCache.count('warp')).toBe(0);
    expect(warpPictureCounts().refusedOpen - before).toBe(1);
  });

  it('on: copied once, then closed at once', () => {
    setCloseRefusedPictures(true);
    try {
      const before = warpPictureCounts().refusedOpen;
      const r = refusedDraw();
      expect(r.done).toBe(true);
      expect(r.drawn).toEqual([r.pic]);
      expect(r.pic!.closed).toBe(true);
      expect(spriteCache.count('warp')).toBe(0);
      expect(warpPictureCounts().refusedOpen - before).toBe(0);
    } finally {
      setCloseRefusedPictures(false);
    }
  });
});

describe("a picture's key leaves out what is not drawn (follow-up 0.17.0)", () => {
  it('an object locked by the user (`lock`) is the same picture: its reach is bounded once', () => {
    const t = bent(300, 80);
    const measure = fakeCtx() as unknown as Ctx2D;
    const first = paintedReach(measure, t.o, t.plan, env(), t.paint);
    expect(t.paints()).toBe(1);
    for (const lock of ['all', 'position', 'none']) {
      // A new plan each time (the keys are memoised by plan): only the object's fields key it.
      const plan = { glyphs: [], bullets: [] } as unknown as PaintPlan;
      const o = { ...t.o, lock } as unknown as TextObject;
      expect(paintedReach(measure, o, plan, env(), t.paint)).toEqual(first);
    }
    expect(t.paints()).toBe(1);
    // What is drawn still keys it apart.
    const plan = { glyphs: [], bullets: [] } as unknown as PaintPlan;
    paintedReach(measure, { ...t.o, text: 'other' } as TextObject, plan, env(), t.paint);
    expect(t.paints()).toBe(2);
  });
});
