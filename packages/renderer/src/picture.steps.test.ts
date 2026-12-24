import type { ImageObject } from '@ordo/domain';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { isOpaque, useShadowSkip } from './effects.ts';
import { RecPath } from './geom/path2d.test-util.ts';
import {
  INNER_SHADOW_STEP,
  isVectorPicture,
  PREPARE_STEP_PIXELS,
  paintPicture,
  type PictureDraw,
  type PictureFrom,
  type PictureShape,
  type PictureSourceStep,
  pictureTarget,
  preparedKey,
  preparePicture,
  preparePictureSteps,
  registerPicturePost,
  registerPictureSource,
  registerPictureTarget,
  sourceSize,
  TURNED_STEP_PIXELS,
  type VectorPicture,
} from './picture.ts';
import { drawImageFit } from './text2d.ts';
import { type TraceCtx, traceCtx, traceDigest } from './trace.test-util.ts';

/*
 * The picture pipeline's seams (design/27 M9 render-seams): a picture is prepared from a source step (a canvas
 * image as today, or a source a step draws, such as a vector picture), then post steps, with keys that target
 * extensions can widen. With nothing registered, `preparePicture` must make the bitmap it made before the
 * seam: each case logs every call and assignment on the preparation's canvas and pins the log's digest,
 * recorded on the code before the seam.
 */

/** Canvases the preparations made, newest last; each one's context logs what is drawn on it. */
const made: { canvas: FakeCanvas; ctx: TraceCtx; w: number; h: number }[] = [];

class FakeCanvas {
  ctx: TraceCtx;
  public width: number;
  public height: number;
  constructor(width: number, height: number) {
    this.width = width;
    this.height = height;
    this.ctx = traceCtx(width, height);
    // Its size as made (deepen round 2: a preparation lets go of its canvas, width and height 0, after the take).
    made.push({ canvas: this, ctx: this.ctx, w: width, h: height });
  }
  getContext(_kind: string, opts?: unknown) {
    this.ctx.trace.push(['call', 'getContext', JSON.stringify(opts ?? null)]);
    return this.ctx;
  }
  transferToImageBitmap() {
    this.ctx.trace.push(['call', 'transferToImageBitmap']);
    return { width: this.width, height: this.height, close() {} };
  }
}

beforeAll(() => {
  vi.stubGlobal('OffscreenCanvas', FakeCanvas);
  vi.stubGlobal('Path2D', RecPath);
});
afterAll(() => vi.unstubAllGlobals());

const photo = { width: 1600, height: 1000, id: 'photo' } as unknown as CanvasImageSource;
const picture = (o: Partial<ImageObject>): PictureDraw =>
  ({
    box: { x: 200, y: 100, w: 800, h: 450, rotation: 0 },
    fit: 'cover',
    radius: 0,
    ...o,
  }) as PictureDraw;

const CASES: Record<string, { o: PictureDraw; scale: number; from?: PictureFrom; step?: number }> = {
  cover: { o: picture({}), scale: 1 },
  'contain 4k': { o: picture({ fit: 'contain' }), scale: 2 },
  'crop and stretch': {
    o: picture({ fit: 'stretch', crop: { l: 0.1, t: -0.05, r: 0.2, b: 0.1 } }),
    scale: 1.5,
  },
  'off the frame': { o: picture({ box: { x: 1500, y: 800, w: 900, h: 600, rotation: 0 } }), scale: 1 },
  'masked and flipped': {
    o: picture({ mask: { preset: 'ellipse' }, flipH: true, radius: 20 }),
    scale: 1,
  },
  'turned in a mask': {
    o: picture({ mask: { preset: 'star5' }, box: { x: 300, y: 200, w: 600, h: 400, rotation: 30 } }),
    scale: 2,
  },
  'banded with a mask': {
    o: picture({ mask: { preset: 'roundRect' }, flipV: true }),
    scale: 2,
    step: 300_000,
  },
  'banded crop-aware': {
    o: picture({ crop: { l: 0.2, t: 0.1, r: 0.1, b: 0.2 } }),
    scale: 2,
    from: { iw: 6000, ih: 4000, x: 1000, y: 300, w: 4500, h: 3000 },
    step: 500_000,
  },
};

/** The digests of each case's log on the code before the seam, recorded then. */
const BEFORE: Record<string, string> = {
  'banded crop-aware': '1600x900 0 0 1600 900 cover 0.2 0.1 0.1 0.2 8d37d38f1aa1cc39',
  'banded with a mask': '1600x900 0 0 1600 900 cover vm1p6mhye6onskdm d41f60d14fa72772',
  'contain 4k': '1600x900 0 0 1600 900 contain d90306be4630b707',
  cover: '800x450 0 0 800 450 cover d777fe87d5f5c927',
  'crop and stretch': '1200x675 0 0 1200 675 stretch 0.1 -0.05 0.2 0.1 4e9e1a9596fdc26c',
  'masked and flipped': '800x450 0 0 800 450 cover hmc02kn61qmfxn7k 59e7b07e0c48c4d7',
  'off the frame': '420x280 0 0 900 600 cover 12d7e4f4acdc0e0d',
  'turned in a mask': '1440x1294 120 247 1200 800 cover r30 m1wvka2n1nmahrni 2c5a94c1c3069a03',
};

function prepare(c: (typeof CASES)[string]): { digest: string; key?: string } {
  made.length = 0;
  const t = pictureTarget(c.o, c.scale);
  if (!t) return { digest: 'no target' };
  const bmp =
    c.step === undefined
      ? preparePicture(photo, t, c.from)
      : (() => {
          const g = preparePictureSteps(photo, t, c.from, c.step);
          for (;;) {
            const r = g.next();
            if (r.done) return r.value;
          }
        })();
  const trace = made.flatMap((m) => [['call', 'canvas', m.w, m.h] as const, ...m.ctx.trace]);
  return { digest: `${t.key} ${traceDigest(trace)}`, key: bmp ? preparedKey(bmp) : undefined };
}

describe('picture steps (M9 render-seams)', () => {
  it('lets go of its canvas once the bitmap is taken (deepen round 2: a canvas kept its backing until the heap collected it)', () => {
    made.length = 0;
    const t = pictureTarget(picture({ box: { x: 0, y: 0, w: 1920, h: 1080, rotation: 0 } }), 2)!;
    const bmp = preparePicture(photo, t);
    expect(bmp).toMatchObject({ width: 3840, height: 2160 });
    expect(made).toHaveLength(1);
    expect(made[0]!.ctx.trace.some((e) => e[1] === 'transferToImageBitmap')).toBe(true);
    expect([made[0]!.canvas.width, made[0]!.canvas.height]).toEqual([0, 0]);
  });

  it('no steps registered = today’s prepared bitmap', () => {
    const got: Record<string, string> = {};
    for (const [name, c] of Object.entries(CASES)) {
      const r = prepare(c);
      got[name] = r.digest;
      expect(r.key).toBe(r.digest.slice(0, r.digest.lastIndexOf(' ')));
    }
    expect(got).toEqual(BEFORE);
  });

  it('a full-frame 1080 target is prepared in bands of at most 2^19 px; a turned one in the bands of before (O1)', () => {
    // The slice cap (Q128 a, O1): a labelled run named the first band of a full-frame 1080 picture
    // ('picture-first', up to 62.5 ms on 2 CPUs) when it was one band. Bands are the one pass byte for byte except
    // at a turned picture's own edge (asset.lanes.browser.test.ts), so a turned one keeps 2^21 px a band: the
    // pictures made before, baked ones included, keep their pixels.
    const bandsOf = (o: PictureDraw, scale: number) => {
      made.length = 0;
      const t = pictureTarget(o, scale)!;
      const g = preparePictureSteps(photo, t);
      let steps = 1;
      while (!g.next().done) steps++;
      const fills = made[0]!.ctx.trace.filter((e) => e[1] === 'drawImage').length;
      return { steps, fills, px: t.w * t.h };
    };
    const full = picture({ box: { x: 0, y: 0, w: 1920, h: 1080, rotation: 0 } });
    // The picture's own bands, with FX1's opaque scan off (injected; 0.16.0 ships SHADOW_SKIP_OPAQUE_ON on, below).
    const skip = useShadowSkip(false);
    try {
      // 1920 x 273 rows = 524,160 px a band: 4 bands, no step over 2^19 px.
      expect(bandsOf(full, 1)).toEqual({ steps: 4, fills: 4, px: 1920 * 1080 });
      expect(Math.floor((1 << 19) / 1920) * 1920).toBeLessThanOrEqual(1 << 19);
      // At 4K: 3840 x 136 rows a band, 16 bands.
      expect(bandsOf(full, 2).steps).toBe(16);
      // A turned masked picture of 1.86 M px (under 2^21) stays one pass, as before.
      const turned = CASES['turned in a mask']!;
      expect(bandsOf(turned.o, turned.scale)).toMatchObject({ steps: 1 });
    } finally {
      skip();
    }
    // The shipped value (scan on): the same bands, then the scan's steps (a band a step, up to the first band with a
    // pixel short of opaque: here the fake canvas reads clear, so one), never more than a band each.
    const on = useShadowSkip(true);
    try {
      expect(bandsOf(full, 1)).toEqual({ steps: 5, fills: 4, px: 1920 * 1080 });
      expect(bandsOf(full, 2).steps).toBe(17);
      const turned = CASES['turned in a mask']!;
      expect(bandsOf(turned.o, turned.scale)).toMatchObject({ steps: 1 });
    } finally {
      on();
    }
  });

  const vector: VectorPicture = { kind: 'vector', width: 1600, height: 1000, bytes: 4096, close() {} };

  it('draws a vector picture through the source step that accepts it, where drawImage draws a bitmap', () => {
    expect(isVectorPicture(vector)).toBe(true);
    expect(isVectorPicture(photo)).toBe(false);
    expect(sourceSize(vector)).toEqual([1600, 1000]);
    const drawn: number[][] = [];
    const step: PictureSourceStep = {
      name: 'vector',
      accepts: isVectorPicture,
      draw: (_ctx, src, ...rect) => {
        expect(src).toBe(vector);
        drawn.push(rect.map((v) => Math.round(v * 1e9) / 1e9)); // as the trace logs numbers
      },
    };
    // With no step a vector picture draws nothing (no decoder hands one out without its step).
    const none = traceCtx(1920, 1080);
    paintPicture(none, vector, 0, 0, 800, 500, 'cover', undefined);
    expect(none.trace.filter((e) => e[1] === 'drawImage')).toEqual([]);
    const off = registerPictureSource(step);
    try {
      for (const crop of [undefined, { l: 0.1, t: 0.2, r: 0, b: 0.1 }]) {
        drawn.length = 0;
        const bitmap = traceCtx(1920, 1080);
        paintPicture(bitmap, photo, 10, 20, 800, 500, 'contain', crop);
        const vec = traceCtx(1920, 1080);
        paintPicture(vec, vector, 10, 20, 800, 500, 'contain', crop);
        expect(vec.trace.filter((e) => e[1] === 'drawImage')).toEqual([]);
        // The 9-argument rectangles a bitmap of the same size is drawn with (the 5-argument call: its whole).
        const call = bitmap.trace.find((e) => e[1] === 'drawImage')!.slice(3) as number[];
        expect(drawn).toEqual([call.length === 4 ? [0, 0, 1600, 1000, ...call] : call]);
      }
      // A prepared vector picture is played into the bitmap at its device size, then copied 1:1.
      drawn.length = 0;
      const t = pictureTarget(picture({}), 2)!;
      const bmp = preparePicture(vector, t)!;
      expect(preparedKey(bmp)).toBe(t.key);
      expect(drawn).toEqual([[0, 0, 1600, 1000, 0, -50, 1600, 1000]]);
      const out = traceCtx(3840, 2160);
      drawImageFit(out, bmp, picture({}).box, 2, 'cover', 1, 0, undefined, t);
      expect(out.trace.filter((e) => e[1] === 'drawImage')).toEqual([
        ['call', 'drawImage', { image: [1600, 900, ''] }, 400, 200],
      ]);
    } finally {
      off();
    }
  });

  it('a target extension widens the key and hands its data on, or refuses to prepare', () => {
    const o = { ...picture({}), look3d: { bevel: { w: 6 } } } as PictureDraw & { look3d?: unknown };
    const plain = pictureTarget(o, 1)!;
    const off = registerPictureTarget({
      name: 'look3d',
      extend: (p) => {
        const look = (p as { look3d?: { bevel?: { w: number } } }).look3d;
        if (!look) return undefined;
        return look.bevel?.w === 0 ? false : { key: `b${look.bevel?.w}`, data: look };
      },
    });
    try {
      const t = pictureTarget(o, 1)!;
      expect(t.key).toBe(`${plain.key} look3d:b6`);
      expect(t.ext).toEqual({ look3d: o.look3d });
      expect({ ...t, key: plain.key, ext: undefined }).toEqual({ ...plain, ext: undefined });
      // Nothing to add: the same target as before.
      expect(pictureTarget(picture({}), 1)).toEqual(plain);
      expect(pictureTarget({ ...o, look3d: { bevel: { w: 0 } } } as PictureDraw, 1)).toBeUndefined();
    } finally {
      off();
    }
    expect(pictureTarget(o, 1)).toEqual(plain);
  });

  it('post steps run over the finished pixels, after the mask’s cut, in a step of their own', () => {
    const seen: string[] = [];
    const off = registerPicturePost({
      name: 'rim',
      applies: (t) => !!t.shape?.mask,
      run: (ctx, t, src) => {
        expect(src).toBe(photo);
        seen.push(t.key);
        ctx.fillRect(0, 0, 1, 1);
      },
    });
    try {
      const masked = pictureTarget(picture({ mask: { preset: 'ellipse' } }), 2)!;
      made.length = 0;
      const g = preparePictureSteps(photo, masked, undefined, 300_000);
      let steps = 0;
      for (;;) {
        const r = g.next();
        if (r.done) break;
        steps++;
      }
      expect(seen).toEqual([masked.key]);
      const trace = made[0]!.ctx.trace;
      const cut = trace.findIndex((e) => e[0] === 'set' && e[1] === 'globalCompositeOperation');
      const post = trace.findIndex((e) => e[1] === 'fillRect');
      const taken = trace.findIndex((e) => e[1] === 'transferToImageBitmap');
      expect(cut).toBeGreaterThan(0);
      expect(post).toBeGreaterThan(cut);
      expect(taken).toBeGreaterThan(post);
      // One more step than without it (the bands, the cut, then the post step).
      const plainSteps = [
        ...(function* () {
          const h = preparePictureSteps(photo, masked, undefined, 300_000);
          for (;;) {
            const r = h.next();
            if (r.done) return;
            yield 1;
          }
        })(),
      ].length;
      expect(steps).toBe(plainSteps);
      // A target it does not apply to: today's bitmap.
      expect(prepare(CASES.cover!).digest).toBe(BEFORE.cover);
    } finally {
      off();
    }
  });
  it('B5: the inner shadow (INNER_SHADOW_STEP) keeps the slice cap: one band a step, no layer past a step’s pixels', () => {
    const inner = { dx: 30, dy: 30, blur: 200, color: { r: 0, g: 0, b: 0, a: 0.8 } };
    for (const [o, scale, cap] of [
      [
        picture({ box: { x: 0, y: 0, w: 1920, h: 1080, rotation: 0 }, innerShadow: inner }),
        2,
        PREPARE_STEP_PIXELS,
      ],
      [
        picture({ box: { x: 0, y: 0, w: 1920, h: 1080, rotation: 0 }, innerShadow: inner }),
        1,
        PREPARE_STEP_PIXELS,
      ],
      // A turned picture is prepared only in a mask (as before B5), in the bands of before.
      [
        picture({
          box: { x: 300, y: 200, w: 600, h: 400, rotation: 30 },
          mask: { preset: 'star5' },
          innerShadow: inner,
        }),
        2,
        TURNED_STEP_PIXELS,
      ],
    ] as const) {
      made.length = 0;
      const t = pictureTarget(o, scale)!;
      expect(t, JSON.stringify(o.box)).toBeDefined();
      expect(INNER_SHADOW_STEP.applies(t)).toBe(true);
      // The picture's and the shadow's steps alone: FX1's opaque scan off (injected; on, it adds its read steps
      // after these, as the 1080 case above shows).
      const skip = useShadowSkip(false);
      const g = preparePictureSteps(photo, t);
      let steps = 1;
      try {
        while (!g.next().done) steps++;
      } finally {
        skip();
      }
      const rows = Math.max(1, Math.floor(cap / t.w));
      const bands = Math.ceil(t.h / rows);
      // The target's canvas, then one layer a band, each at most a step's pixels.
      const layers = made.slice(1).map((m) => m.canvas.width * m.canvas.height);
      expect(layers.length).toBe(bands);
      expect(Math.max(...layers)).toBeLessThanOrEqual(cap);
      // The picture's bands, then the shadow's setup step and one step a band (a one-band target: one post step).
      expect(steps).toBe(bands === 1 ? 2 : 2 * bands + 1);
    }
  });
  it('B5: the inner shadow’s layers are CPU-backed, as the target they are drawn into and every effect sprite', () => {
    // A GPU-backed layer drawn into the CPU-backed target is read back from the GPU process, blur and all: on a
    // software GPU (SwiftShader) one 1600 px wide picture's layer took 300-750 ms to read back (PR 69's CI).
    const inner = { dx: 4, dy: 4, blur: 10, color: { r: 0, g: 0, b: 0, a: 0.45 } };
    made.length = 0;
    const t = pictureTarget(
      picture({ box: { x: 0, y: 0, w: 1920, h: 1080, rotation: 0 }, innerShadow: inner }),
      1,
    )!;
    preparePicture(photo, t);
    const opts = made.map((m) => m.ctx.trace.find((e) => e[0] === 'call' && e[1] === 'getContext')?.[2]);
    expect(opts.length).toBeGreaterThan(1);
    for (const o of opts) expect(JSON.parse(o as string)).toMatchObject({ willReadFrequently: true });
  });
  it('B5: a reflected picture’s layers are all CPU-backed, the reflection’s as every effect sprite', () => {
    // The reflection's layer is drawn into what the picture is drawn on: a CPU-backed effect sprite or unit, or a
    // thumbnail's canvas (operator thumb.worker.ts). A GPU-backed layer would be read back from the GPU process there.
    const reflection = { dist: 4, blur: 6, stA: 0.5, stPos: 0, endA: 0, endPos: 0.35 };
    const inner = { dx: 4, dy: 4, blur: 10, color: { r: 0, g: 0, b: 0, a: 0.45 } };
    const ctx = traceCtx(1920, 1080);
    (ctx as unknown as { canvas: unknown }).canvas = { width: 1920, height: 1080 };
    const shapes: PictureShape[] = [{ reflection }, { reflection, innerShadow: inner, softEdge: 12 }];
    for (const shape of shapes) {
      made.length = 0;
      const box = { x: 200, y: 100, w: 800, h: 450, rotation: 0 };
      drawImageFit(ctx, photo, box, 1, 'cover', 1, 0, undefined, undefined, shape);
      const opts = made.map((m) => m.ctx.trace.find((e) => e[0] === 'call' && e[1] === 'getContext')?.[2]);
      expect(opts.length).toBeGreaterThan(0);
      for (const o of opts) expect(JSON.parse(o as string)).toMatchObject({ willReadFrequently: true });
    }
  });
});

describe('FX1 opaque scan (0.16.0 deepen 2)', () => {
  /** A canvas whose context answers `getImageData` (every pixel opaque but `hole`) and records each scan read. */
  const reads: { y: number; px: number; step: number }[] = [];
  let step = 0;
  let hole: { x: number; y: number } | undefined;
  class ScanCanvas extends FakeCanvas {
    override getContext(kind: string, opts?: unknown) {
      const ctx = super.getContext(kind, opts);
      return new Proxy(ctx, {
        get(t, k) {
          if (k !== 'getImageData') return (t as unknown as Record<string | symbol, unknown>)[k];
          return (x: number, y: number, w: number, h: number) => {
            // `settle`'s 1 px reads (a flush) are not the scan.
            if (w * h > 1) reads.push({ y, px: w * h, step });
            const data = new Uint8ClampedArray(w * h * 4).fill(255);
            if (hole && hole.y >= y && hole.y < y + h && hole.x >= x && hole.x < x + w)
              data[((hole.y - y) * w + (hole.x - x)) * 4 + 3] = 254;
            return { data, width: w, height: h };
          };
        },
      });
    }
  }
  const scan = (scale: number, at?: { x: number; y: number }) => {
    reads.length = 0;
    step = 0;
    hole = at;
    const t = pictureTarget(picture({ box: { x: 0, y: 0, w: 1920, h: 1080, rotation: 0 } }), scale)!;
    const g = preparePictureSteps(photo, t);
    for (;;) {
      const r = g.next();
      if (r.done) return { t, bmp: r.value, steps: step + 1 };
      step++;
    }
  };

  it('reads a banded target a band a step, at most a step’s pixels a read, and stops at the first clear pixel', () => {
    vi.stubGlobal('OffscreenCanvas', ScanCanvas);
    const off = useShadowSkip(true);
    try {
      for (const scale of [1, 2]) {
        const { t, bmp, steps } = scan(scale);
        const rows = Math.floor(PREPARE_STEP_PIXELS / t.w);
        const bands = Math.ceil(t.h / rows);
        // Every row read once, in order, a band a read, each read in a step of its own after the picture's bands.
        expect(reads.map((r) => r.y)).toEqual(Array.from({ length: bands }, (_, i) => i * rows));
        expect(reads.reduce((n, r) => n + r.px, 0)).toBe(t.w * t.h);
        expect(Math.max(...reads.map((r) => r.px))).toBeLessThanOrEqual(PREPARE_STEP_PIXELS);
        expect(new Set(reads.map((r) => r.step)).size).toBe(bands);
        expect(Math.min(...reads.map((r) => r.step))).toBe(bands);
        expect(steps).toBe(2 * bands);
        expect(isOpaque(bmp)).toBe(true);
      }
      // A pixel short of opaque in the second band: not opaque, and the bands after it are not read.
      const rows = Math.floor(PREPARE_STEP_PIXELS / 3840);
      const { bmp } = scan(2, { x: 3000, y: rows + 5 });
      expect(isOpaque(bmp)).toBe(false);
      expect(reads.map((r) => r.y)).toEqual([0, rows]);
    } finally {
      off();
      vi.stubGlobal('OffscreenCanvas', FakeCanvas);
    }
  });

  it('reads a one-band target once, and nothing with the switch off', () => {
    vi.stubGlobal('OffscreenCanvas', ScanCanvas);
    const off = useShadowSkip(true);
    try {
      reads.length = 0;
      step = 0;
      hole = undefined;
      const t = pictureTarget(picture({}), 1)!;
      expect(t.w * t.h).toBeLessThanOrEqual(PREPARE_STEP_PIXELS);
      expect(isOpaque(preparePicture(photo, t))).toBe(true);
      expect(reads).toEqual([{ y: 0, px: t.w * t.h, step: 0 }]);
    } finally {
      off();
    }
    const off2 = useShadowSkip(false);
    try {
      expect(scan(2).steps).toBe(16);
      expect(reads).toEqual([]);
    } finally {
      off2();
      vi.stubGlobal('OffscreenCanvas', FakeCanvas);
    }
  });
});
