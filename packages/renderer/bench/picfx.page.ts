import type { ImageObject, Slide, SlideObject } from '@ordo/domain';
import { clampObject } from '../src/clamp.ts';
import { clearEffectCache, effectCacheBytes, effectWork, useShadowSkip } from '../src/effects.ts';
import { drawnEffectArea } from '../src/geombudget.ts';
import { type PictureTarget, pictureTarget, preparePicture, preparePictureSteps } from '../src/picture.ts';
import { drawSlide2D, type ImageLookup } from '../src/text2d.ts';

/**
 * Browser side of the picture-effects bench (B5 Part B: reflection and inner shadow; runner: picfx.ts). Headless
 * Chromium, CPU canvases, the page's main thread:
 * - a full-width reflected photo (with a shadow, an inner shadow and a soft edge in turn) drawn as the outputs
 *   draw it (prepared) and as the thumbnails and the editor draw it (from the source), at 1920 and 3840, cold
 *   (the effect cache emptied before each draw) and warm, with the canvas px each makes and its effect area
 *   (`drawnEffectArea`, slide areas against `EFFECT_COST.slide` = 10);
 * - a thumbnail strip of slides with reflected pictures, drawn twice: the time, the canvas px and the effect
 *   cache's bytes;
 * - the inner shadow's prepare steps (`INNER_SHADOW_STEP`, banded): their count and the longest.
 */

export type Work = { full: number; reduced: number; all: number; canvases: number };
export type Stats = { p50: number; p95: number; max: number };
export type DrawRow = {
  name: string;
  path: 'prepared' | 'source';
  width: number;
  area: number;
  cold: Stats;
  warm: Stats;
  /** Canvas px made by a cold draw: the composites and full layers, the reduced layers. */
  coldPx: Work;
  warmPx: Work;
  cacheBytes: number;
};
export type StripRow = {
  name: string;
  slides: number;
  width: number;
  first: number;
  second: number;
  firstPx: Work;
  secondPx: Work;
  cacheBytes: number;
};
export type StepRow = {
  name: string;
  scale: number;
  steps: number;
  longest: number;
  total: number;
  /** Each step's time in the best run (ms), in order. */
  each: number[];
};
export type PicFxReport = { draws: DrawRow[]; strips: StripRow[]; steps: StepRow[] };

const BLACK = (a: number) => ({ r: 0, g: 0, b: 0, a });

/** Every canvas made on the page, in px (the effect layers, the reflection and inner-shadow layers included). */
const made = { px: 0, count: 0 };
const Native = globalThis.OffscreenCanvas;
globalThis.OffscreenCanvas = class extends Native {
  constructor(w: number, h: number) {
    super(w, h);
    made.px += w * h;
    made.count++;
  }
} as typeof OffscreenCanvas;

/** A photo-like source: gradients and noise, 4000 x 1500. */
function photo(): OffscreenCanvas {
  const w = 4000;
  const h = 1500;
  const c = new OffscreenCanvas(w, h);
  const x = c.getContext('2d')!;
  const g = x.createLinearGradient(0, 0, w, h);
  g.addColorStop(0, '#2a5d9f');
  g.addColorStop(0.5, '#e0a040');
  g.addColorStop(1, '#3a8040');
  x.fillStyle = g;
  x.fillRect(0, 0, w, h);
  let s = 7;
  const rnd = () => {
    s = (s * 1103515245 + 12345) & 0x7fffffff;
    return s / 0x7fffffff;
  };
  for (let i = 0; i < 4000; i++) {
    x.fillStyle = `rgba(${(rnd() * 255) | 0},${(rnd() * 255) | 0},${(rnd() * 255) | 0},0.5)`;
    x.fillRect(rnd() * w, rnd() * h, 10 + rnd() * 120, 10 + rnd() * 120);
  }
  return c;
}

let SRC: OffscreenCanvas | undefined;
const source = () => (SRC ??= photo());
const fromSource: ImageLookup = () => source();

function preparedLookup(): ImageLookup {
  const made = new Map<string, ImageBitmap>();
  return (_id, target?: PictureTarget) => {
    const src = source();
    if (!target) return src;
    let bmp = made.get(target.key);
    if (!bmp) {
      bmp = preparePicture(src, target);
      if (bmp) made.set(target.key, bmp);
    }
    return bmp ?? src;
  };
}

function image(id: string, box: [number, number, number, number], extra: Partial<ImageObject>): ImageObject {
  return {
    id,
    type: 'image',
    box: { x: box[0], y: box[1], w: box[2], h: box[3], rotation: 0 },
    mediaId: 'photo',
    fit: 'cover',
    opacity: 1,
    radius: 0,
    ...extra,
  };
}

/** PowerPoint's "Full Reflection, touching" preset with a little blur. */
const REFL = { dist: 0, blur: 0.67, stA: 0.5, stPos: 0, endA: 0.003, endPos: 0.9 };
const SHADOW = { dx: 12, dy: 12, blur: 24, color: BLACK(0.6) };
const INNER = { dx: 0, dy: 8, blur: 16, color: BLACK(0.6) };

const FULL_WIDTH: [string, ImageObject][] = [
  ['reflection', image('p', [0, 40, 1920, 640], { reflection: REFL })],
  ['reflection + shadow', image('p', [0, 40, 1920, 640], { reflection: REFL, shadow: SHADOW })],
  [
    'reflection + shadow + inner shadow',
    image('p', [0, 40, 1920, 640], { reflection: REFL, shadow: SHADOW, innerShadow: INNER }),
  ],
  [
    'reflection + shadow + inner shadow + soft edge',
    image('p', [0, 40, 1920, 640], { reflection: REFL, shadow: SHADOW, innerShadow: INNER, softEdge: 12 }),
  ],
  ['inner shadow, full frame', image('p', [0, 0, 1920, 1080], { innerShadow: INNER })],
  // An effect of before B5 at the same weight (1): what the inner shadow is weighed against.
  ['shadow, full frame (weight 1, before B5)', image('p', [0, 0, 1920, 1080], { shadow: SHADOW })],
  // The baselines: the same pictures with no effects.
  ['no effects, full width (baseline)', image('p', [0, 40, 1920, 640], {})],
  ['no effects, full frame (baseline)', image('p', [0, 0, 1920, 1080], {})],
];

function stats(xs: number[]): Stats {
  const s = [...xs].sort((a, b) => a - b);
  const at = (q: number) => s[Math.min(s.length - 1, Math.floor(q * s.length))]!;
  return { p50: at(0.5), p95: at(0.95), max: s[s.length - 1]! };
}

function canvas(w: number, h: number) {
  const c = new OffscreenCanvas(w, h);
  return c.getContext('2d', { willReadFrequently: true })!;
}

/** One draw, flushed (a 1 px read waits for the canvas's work). */
function drawOnce(ctx: OffscreenCanvasRenderingContext2D, slide: Slide, scale: number, images: ImageLookup) {
  ctx.clearRect(0, 0, ctx.canvas.width, ctx.canvas.height);
  drawSlide2D(ctx, slide, { scale, images, isSong: false });
  ctx.getImageData(0, 0, 1, 1);
}

const work = (): Work => ({ ...effectWork(), all: made.px, canvases: made.count });
const px = (a: Work, b: Work): Work => ({
  full: b.full - a.full,
  reduced: b.reduced - a.reduced,
  all: b.all - a.all,
  canvases: b.canvases - a.canvases,
});

function drawRows(iterations: number, only?: string): DrawRow[] {
  const rows: DrawRow[] = [];
  for (const [name, o] of FULL_WIDTH) {
    if (only && !name.includes(only)) continue;
    const slide: Slide = { id: `s-${name}`, objects: [o as SlideObject] };
    const area = drawnEffectArea(clampObject(o) as SlideObject);
    for (const width of [1920, 3840]) {
      const scale = width / 1920;
      const ctx = canvas(width, (width * 9) / 16);
      for (const path of ['prepared', 'source'] as const) {
        const lookup = path === 'prepared' ? preparedLookup() : fromSource;
        // The prepared bitmap is made once, before the timing (the asset worker's prepare step).
        drawOnce(ctx, slide, scale, lookup);
        const cold: number[] = [];
        let coldPx: Work = { full: 0, reduced: 0, all: 0, canvases: 0 };
        for (let i = 0; i < iterations; i++) {
          clearEffectCache();
          const w0 = work();
          const t0 = performance.now();
          drawOnce(ctx, slide, scale, lookup);
          cold.push(performance.now() - t0);
          coldPx = px(w0, work());
        }
        const warm: number[] = [];
        let warmPx: Work = { full: 0, reduced: 0, all: 0, canvases: 0 };
        for (let i = 0; i < iterations; i++) {
          const w0 = work();
          const t0 = performance.now();
          drawOnce(ctx, slide, scale, lookup);
          warm.push(performance.now() - t0);
          warmPx = px(w0, work());
        }
        rows.push({
          name,
          path,
          width,
          area,
          cold: stats(cold),
          warm: stats(warm),
          coldPx,
          warmPx,
          cacheBytes: effectCacheBytes(),
        });
      }
    }
  }
  return rows;
}

function stripRows(): StripRow[] {
  const rows: StripRow[] = [];
  const slides: Slide[] = [];
  for (let i = 0; i < 60; i++)
    slides.push({
      id: `t${i}`,
      objects: [
        image(`a${i}`, [60 + (i % 7) * 20, 60, 1200, 500], { reflection: REFL, shadow: SHADOW }),
        image(`b${i}`, [1300, 200 + (i % 5) * 30, 520, 360], { reflection: { ...REFL, endPos: 0.5 } }),
      ],
    });
  // Each slide its own two pictures (a deck's photos), small sources as a thumbnail's decode.
  const own = new Map<string, OffscreenCanvas>();
  for (const s of slides)
    for (const o of s.objects) {
      const c = new Native(600, 300);
      const x = c.getContext('2d')!;
      x.drawImage(source(), (own.size * 37) % 3000, 0, 1000, 500, 0, 0, 600, 300);
      own.set(o.id, c);
    }
  const lookup: ImageLookup = (id) => own.get(id.slice(6));
  for (const s of slides) for (const o of s.objects) (o as ImageObject).mediaId = `media-${o.id}`;
  const plain: Slide[] = slides.map((s) => ({
    ...s,
    objects: s.objects.map((o) => {
      const { reflection: _r, shadow: _s, ...rest } = o as ImageObject;
      return rest;
    }),
  }));
  for (const [name, set] of [
    ['60 slides, 2 reflected pictures each (one with a shadow), their own sources', slides],
    ['the same 60 slides with no effects (baseline)', plain],
  ] as const)
    for (const width of [240, 480]) {
      const scale = width / 1920;
      clearEffectCache();
      const ctx = canvas(width, (width * 9) / 16);
      const pass = () => {
        const w0 = work();
        const t0 = performance.now();
        for (const s of set) drawOnce(ctx, s, scale, lookup);
        return { ms: performance.now() - t0, px: px(w0, work()) };
      };
      const a = pass();
      const b = pass();
      rows.push({
        name,
        slides: set.length,
        width,
        first: a.ms,
        second: b.ms,
        firstPx: a.px,
        secondPx: b.px,
        cacheBytes: effectCacheBytes(),
      });
    }
  return rows;
}

function stepRows(): StepRow[] {
  const rows: StepRow[] = [];
  for (const [name, o] of [
    ['inner shadow blur 16, full frame', image('p', [0, 0, 1920, 1080], { innerShadow: INNER })],
    [
      'inner shadow blur 200, full frame',
      image('p', [0, 0, 1920, 1080], { innerShadow: { dx: 30, dy: 30, blur: 200, color: BLACK(0.8) } }),
    ],
    [
      'inner shadow blur 200 + soft edge, masked, full frame',
      image('p', [0, 0, 1920, 1080], {
        innerShadow: { dx: 30, dy: 30, blur: 200, color: BLACK(0.8) },
        softEdge: 40,
        mask: { preset: 'ellipse' },
      }),
    ],
  ] as const) {
    for (const scale of [1, 2]) {
      const t = pictureTarget(o as ImageObject, scale)!;
      let best = Number.POSITIVE_INFINITY;
      let bestTotal = Number.POSITIVE_INFINITY;
      let steps = 0;
      let bestEach: number[] = [];
      for (let run = 0; run < 3; run++) {
        const g = preparePictureSteps(source(), t);
        let longest = 0;
        let total = 0;
        const each: number[] = [];
        steps = 0;
        for (;;) {
          const t0 = performance.now();
          const r = g.next();
          const d = performance.now() - t0;
          each.push(d);
          longest = Math.max(longest, d);
          total += d;
          steps++;
          if (r.done) break;
        }
        if (longest < best) bestEach = each;
        best = Math.min(best, longest);
        bestTotal = Math.min(bestTotal, total);
      }
      rows.push({ name, scale, steps, longest: best, total: bestTotal, each: bestEach });
    }
  }
  return rows;
}

/**
 * `opts.only`: the draw rows whose name holds it. `opts.shadowSkip` (0.16.0 FX1): `SHADOW_SKIP_OPAQUE_ON` injected
 * (`useShadowSkip`) for the whole run, prepare included; absent, the build's.
 */
export function runPicFx(
  iterations: number,
  parts: string,
  opts: { only?: string; shadowSkip?: boolean } = {},
): PicFxReport {
  const undo = opts.shadowSkip === undefined ? undefined : useShadowSkip(opts.shadowSkip);
  try {
    return {
      draws: parts.includes('draw') ? drawRows(iterations, opts.only) : [],
      strips: parts.includes('strip') ? stripRows() : [],
      steps: parts.includes('step') ? stepRows() : [],
    };
  } finally {
    undo?.();
  }
}

(globalThis as unknown as { __picfx: typeof runPicFx }).__picfx = runPicFx;
