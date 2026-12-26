import { canonicalJson, type TextObject } from '@ordo/domain';
import type { Ctx2D } from '../ctx.ts';
import { digest } from '../digest.ts';
import { noteHeavyDraw } from '../effects.ts';
import { spriteCache } from '../spritecache.ts';
import type { PaintPlan } from './paint.ts';
import { glyphPaintersGeneration } from './painterLoaders.ts';
import type { FontEnv } from './types.ts';

/*
 * Pictures of text objects (deepen round 2, B3 WordArt). A warped text costs many times plain text to draw (each slice
 * of a glyph rasterizes the glyph again under its own matrix, about 20 µs a slice at 1920 on the outputs' CPU canvas),
 * so an object whose painter asks for it (`GlyphPainter.pictured`: the warp painter, for a bent object) is drawn
 * through a picture of its own (`drawPictured`, from `paintRich`): the object painted onto an offscreen canvas the
 * size of what it reaches (`paintedBounds`), copied 1:1. The outputs make it ahead, one object a turn of the prepare
 * step (`picturesAhead`, text2d.ts `prepareTextPictures`), so the slide's draws copy it; a draw that finds none draws
 * the object directly, as before (a GO's draw costs no more than it did), and the object's next draw makes it (the
 * decorations' rule). Core code, not the lazy painter's chunk, which three builds (the operator's, the bake's and the
 * thumbnail worker's) each carry.
 *
 * Measured first (deepen round 2): drawing each glyph once into a picture and placing each slice's strip of it with
 * `drawImage` under the slice's affine is slower on the CPU canvas than the clip draw (a strip under a turned matrix
 * costs 35-45 µs against 20-25 µs a clip and a glyph; the three-title bench went from 13 to 25 ms at 1920), so the
 * slices are drawn as before and the whole object is pictured instead.
 *
 * - **Pixels**: the picture is painted under the device transform with its translation moved by whole pixels, so
 *   every glyph and slice lands on the same sub-pixel phase; copied at that whole-pixel offset, 1:1: pixel for pixel
 *   the direct draw on a canvas of the picture's size and place (warp.picture.browser.test.ts). Skia's anti-aliased
 *   clips are not invariant under a whole-pixel translation, so against the direct draw at the object's own place a
 *   few slice-seam pixels differ (at most 0.05 % of the ink, all 40 warps).
 * - **Where** (`paintedBounds`): the paint run once on a context that draws nothing and bounds what each call would
 *   paint, on the device (glyph ink from `measureText`, grown by its outline and `INK_PAD_EM`; paths' points, a
 *   stroked path's grown as a stroked text's; clips;
 *   shadows by their offset and three blur radii). A call it does not know leaves the object unpictured (drawn
 *   directly).
 * - **Key**: a digest of what the object draws (its fields but id, origin and lock), the plan's font strings and the
 *   font environment's generation (a face that loads changes them), the scale it is painted at, the device
 *   transform's linear part and sub-pixel
 *   phase, and the picture's rect from the transform's whole-pixel origin: a canvas moved by whole pixels (a tight
 *   sprite, the prepare step's context) finds the same picture. The picture holds the whole object, wherever the
 *   canvas ends (the copy is cut by the canvas). Kept in the sprite cache (kind 'warp', within `WARP_PICTURE.share` of it); a picture past
 *   `WARP_PICTURE.pixels` is never made.
 * - **When not**: a context with a shadow, a filter or a blend mode of its own set (the copy would apply it once more
 *   or differently), no offscreen canvas (node), a picture the cache would not keep, or bounds not found: the object is
 *   drawn directly, as before.
 * - **Health**: the draw that makes a picture, or draws a bent text directly, counts its pixels with the effect
 *   canvases made (`noteHeavyDraw`), so the outputs' estimate marks it heavy by its content (design/27 §13); a copy does not.
 * - **Coverage**: a copy draws no text on the context, so the runs are noted on it with a zero width, which draws
 *   nothing (`fillText` with `maxWidth` 0), for the outputs' font coverage probe.
 */

/** A picture's pixels at most (16 MiB), and the share of the sprite cache warped pictures may hold. */
export const WARP_PICTURE = { pixels: 4 * 1024 * 1024, share: 0.5 } as const;
/** Ink grown on every side by this many ems: a face's ink can reach a little past its measured box. */
const INK_PAD_EM = 0.08;
/** Device px added around the bounds (anti-aliasing). */
const AA_PX = 2;

/** False inside `drawWithoutMakingPictures`: a draw copies pictures it finds and makes none. */
let makeInline = true;

/**
 * Runs `fn` (a draw that must be done now: an output's live job, a GO's hurried or rushed one) so that it copies the
 * pictures it finds but makes none: an object without one is drawn directly, never pictured inline (a bounds pass, a
 * raster and a copy more than its direct paint, on the GO's path). Its mark stays, so a later draw makes it.
 */
export function drawWithoutMakingPictures<T>(fn: () => T): T {
  const was = makeInline;
  makeInline = false;
  try {
    return fn();
  } finally {
    makeInline = was;
  }
}

/** Where `collectWarpPictures` puts the keys of the pictures made meanwhile, if it runs. */
let collected: string[] | undefined;

/**
 * Runs `fn` and adds to `into` the sprite cache key ('warp' kind) of each picture it made: the outputs' heavy live
 * draw (closing round) makes them in turns of its own only to bound its draw turn, and lets them go after it.
 */
export function collectWarpPictures<T>(into: string[], fn: () => T): T {
  const was = collected;
  collected = into;
  try {
    return fn();
  } finally {
    collected = was;
  }
}

/** Pictures one job holds at most (C2 track M, `TransientPictures`): past it the rest is drawn directly. */
export const LIVE_TRANSIENT_COUNT = 6;
/** Bytes of pictures one job holds at most (32 MiB; each picture also within `WARP_PICTURE.pixels`). */
export const LIVE_TRANSIENT_BYTES = 32 * 1024 * 1024;

/**
 * C2 track M (spec-M §3.2): the bent texts' pictures a job that must draw now makes only to bound its draw turn
 * (an output's live B2 composite or slide job of heavy WordArt at 3840), held by the job, never by the shared sprite
 * cache: a GO's pictures never push an armed slide's sprites out of the cache (whose canvas sprites have no `close`
 * and wait for the garbage collector once evicted). Made inside `withTransientPictures` on a context of
 * `picturesAhead` (the prepare step's turns), copied by a draw inside it, and closed, every one, by `close` (after the
 * draw turn, or on the job's cancel, failure or stale end). At most `LIVE_TRANSIENT_COUNT` pictures and
 * `LIVE_TRANSIENT_BYTES` (an untrusted deck's other bent texts are drawn directly, as before). A closed holder takes
 * nothing more.
 */
export class TransientPictures {
  private readonly held = new Map<string, WarpPicture>();
  private total = 0;
  private shut = false;

  private readonly caps: { count: number; bytes: number };

  constructor(
    caps: { count: number; bytes: number } = { count: LIVE_TRANSIENT_COUNT, bytes: LIVE_TRANSIENT_BYTES },
  ) {
    this.caps = caps;
  }

  /** Pictures held. */
  get count(): number {
    return this.held.size;
  }

  /** Bytes held. */
  get bytes(): number {
    return this.total;
  }

  /** Whether it is closed (`close`). */
  get closed(): boolean {
    return this.shut;
  }

  get(key: string): WarpPicture | undefined {
    return this.held.get(key);
  }

  /** Whether a picture of `bytes` would be kept (open, within both caps). */
  room(bytes: number): boolean {
    const b = Number.isFinite(bytes) && bytes > 0 ? bytes : 0;
    return !this.shut && this.held.size < this.caps.count && this.total + b <= this.caps.bytes;
  }

  /** Keep `pic` under `key`: false (the caller closes it) when closed, past a cap or the key is held already. */
  put(key: string, pic: WarpPicture): boolean {
    if (this.held.has(key) || !this.room(pic.bytes)) return false;
    this.held.set(key, pic);
    this.total += Math.max(0, pic.bytes);
    transientCounts.made++;
    return true;
  }

  /** Close every picture held and take none after. */
  close(): void {
    this.shut = true;
    for (const p of this.held.values()) {
      p.close?.();
      transientCounts.closed++;
    }
    this.held.clear();
    this.total = 0;
  }
}

/** The job's holder while `withTransientPictures` runs. */
let transientHolder: TransientPictures | undefined;

/**
 * Runs `fn` with `holder` as the job's transient pictures: a draw looks a picture up there before the shared cache,
 * and a picture made ahead (`picturesAhead`) goes there only, never into the shared cache.
 */
export function withTransientPictures<T>(holder: TransientPictures, fn: () => T): T {
  const was = transientHolder;
  transientHolder = holder;
  try {
    return fn();
  } finally {
    transientHolder = was;
  }
}

/** Contexts that only make pictures ahead of a draw (`picturesAhead`): nothing is drawn on them. */
const ahead = new WeakSet<object>();

/** Mark `ctx` as making pictures ahead: an object drawn on it through its picture has its picture made, no more. */
export function picturesAhead(ctx: Ctx2D): void {
  ahead.add(ctx);
}

/** Whether `ctx` makes pictures ahead (`picturesAhead`) rather than draws. */
export function aheadOf(ctx: Ctx2D): boolean {
  return ahead.has(ctx);
}

/** The px size in a CSS font string, else 16. */
function fontPx(font: string): number {
  const m = /(\d+(?:\.\d+)?)px/.exec(font);
  const v = m ? Number(m[1]) : Number.NaN;
  return Number.isFinite(v) && v > 0 ? v : 16;
}

/** A device rect as its edges. */
export type Bounds = { x0: number; y0: number; x1: number; y1: number };

const NO_BOUNDS = (): Bounds => ({
  x0: Number.POSITIVE_INFINITY,
  y0: Number.POSITIVE_INFINITY,
  x1: Number.NEGATIVE_INFINITY,
  y1: Number.NEGATIVE_INFINITY,
});

/** The context state the bounds follow (and hand to `measure` for text). */
const BOUNDS_STATE = {
  font: '10px sans-serif',
  direction: 'ltr',
  lang: 'inherit',
  letterSpacing: '0px',
  textAlign: 'start',
  textBaseline: 'alphabetic',
  lineWidth: 1,
  lineJoin: 'miter',
  miterLimit: 10,
  shadowBlur: 0,
  shadowOffsetX: 0,
  shadowOffsetY: 0,
  globalAlpha: 1,
  /** Only the shadow of what is drawn stays on the canvas (stroke.ts `shadowAlone`). */
  shadowOnly: false,
  fillStyle: '#000' as unknown,
  strokeStyle: '#000' as unknown,
};
const TEXT_STATE = [
  'font',
  'direction',
  'letterSpacing',
  'wordSpacing',
  'fontKerning',
  'textAlign',
  'textBaseline',
];

/** `p` cut to `clip`. */
function cut(p: Bounds, clip: Bounds): Bounds {
  return {
    x0: Math.max(p.x0, clip.x0),
    y0: Math.max(p.y0, clip.y0),
    x1: Math.min(p.x1, clip.x1),
    y1: Math.min(p.y1, clip.y1),
  };
}

/**
 * Where `paint` would draw on a canvas of `canvas`'s size (none: anywhere) under the device transform `t`, in device
 * px (whole px, cut to the canvas, grown by `AA_PX`): null when it draws nothing there, undefined when a call is not known (the
 * caller then draws directly). `measure` measures text (its font and text state are set, then restored). `parts`, when
 * given, collects each call's device rect (its shape's, cut to the clip: no shadow, not cut to the canvas, unpadded).
 */
export function paintedBounds(
  measure: Ctx2D,
  t: { a: number; b: number; c: number; d: number; e: number; f: number },
  canvas: { width: number; height: number } | undefined,
  paint: (c: Ctx2D) => void,
  parts?: Bounds[],
): Bounds | null | undefined {
  let m = [t.a, t.b, t.c, t.d, t.e, t.f];
  // The context: the state as plain fields (read and assigned by the drawers directly) and the calls it bounds.
  const state = { ...BOUNDS_STATE } as typeof BOUNDS_STATE & Record<string, unknown>;
  const STATE_KEYS = Object.keys(BOUNDS_STATE);
  let clip: Bounds | undefined;
  let path = NO_BOUNDS();
  const stack: { m: number[]; saved: unknown[]; clip: Bounds | undefined }[] = [];
  const out = NO_BOUNDS();
  let unknown = false;
  const grow = (b: Bounds, x: number, y: number) => {
    const dx = m[0]! * x + m[2]! * y + m[4]!;
    const dy = m[1]! * x + m[3]! * y + m[5]!;
    if (!Number.isFinite(dx) || !Number.isFinite(dy)) {
      unknown = true;
      return;
    }
    b.x0 = Math.min(b.x0, dx);
    b.y0 = Math.min(b.y0, dy);
    b.x1 = Math.max(b.x1, dx);
    b.y1 = Math.max(b.y1, dy);
  };
  const quad = (b: Bounds, x0: number, y0: number, x1: number, y1: number) => {
    grow(b, x0, y0);
    grow(b, x1, y0);
    grow(b, x0, y1);
    grow(b, x1, y1);
  };
  /** A device rect `b` painted (grown by `pad` device px): cut to the clip, with its shadow. */
  const add = (b: Bounds, pad = 0) => {
    if (!(b.x1 >= b.x0) || !(b.y1 >= b.y0)) return;
    const r = { x0: b.x0 - pad, y0: b.y0 - pad, x1: b.x1 + pad, y1: b.y1 + pad };
    // Only its shadow stays where only the shadow is drawn (stroke.ts `shadowAlone`): no part, no reach of its own.
    if (!state.shadowOnly) parts?.push(clip ? cut(r, clip) : r);
    const reach = state.shadowOnly ? [] : [r];
    const blur = Number(state.shadowBlur) || 0;
    const ox = Number(state.shadowOffsetX) || 0;
    const oy = Number(state.shadowOffsetY) || 0;
    if (blur > 0 || ox || oy) {
      const k = 1.5 * blur + 1;
      reach.push({ x0: r.x0 + ox - k, y0: r.y0 + oy - k, x1: r.x1 + ox + k, y1: r.y1 + oy + k });
    }
    for (const p of reach) {
      const q = clip ? cut(p, clip) : p;
      if (!(q.x1 > q.x0) || !(q.y1 > q.y0)) continue;
      out.x0 = Math.min(out.x0, q.x0);
      out.y0 = Math.min(out.y0, q.y0);
      out.x1 = Math.max(out.x1, q.x1);
      out.y1 = Math.max(out.y1, q.y1);
    }
  };
  /** Device px a logical px may become under the transform at most (its largest singular value, bounded above). */
  const stretch = () => Math.hypot(m[0]!, m[1]!) + Math.hypot(m[2]!, m[3]!);
  const strokePad = () => {
    const w = Math.max(0, Number(state.lineWidth) || 0) / 2;
    const k = state.lineJoin === 'miter' ? Math.max(1, Number(state.miterLimit) || 1) : 1;
    return w * k * stretch();
  };
  const mul = (a: number, b: number, c: number, d: number, e: number, f: number) => {
    const [ma, mb, mc, md, me, mf] = m as [number, number, number, number, number, number];
    m = [
      ma * a + mc * b,
      mb * a + md * b,
      ma * c + mc * d,
      mb * c + md * d,
      ma * e + mc * f + me,
      mb * e + md * f + mf,
    ];
  };
  // Text is measured with `measure` given the text state (set only where it differs; restored at the end), and each
  // string once per state (a slice draws its grapheme again under each matrix).
  const r = measure as unknown as Record<string, unknown>;
  const saved = TEXT_STATE.map((k) => r[k]);
  const metrics = new Map<string, TextMetrics>();
  const measured = (s: string): TextMetrics => {
    const at = `${TEXT_STATE.map((k) => state[k as keyof typeof state]).join('|')}|${s}`;
    let tm = metrics.get(at);
    if (!tm) {
      for (const k of TEXT_STATE) {
        const v = state[k as keyof typeof state];
        // A field the paint never set (word spacing, kerning) is left as it is: assigning undefined is ignored by the
        // context, but costs a failed parse each time.
        if (v !== undefined && k in r && r[k] !== v) r[k] = v;
      }
      tm = measure.measureText(s);
      if (metrics.size < 4096) metrics.set(at, tm);
    }
    return tm;
  };
  const text = (stroke: boolean) => (s: string, x: number, y: number, maxWidth?: number) => {
    if (maxWidth !== undefined && !(maxWidth > 0)) return;
    const tm = measured(String(s));
    const px = fontPx(state.font);
    const pad = INK_PAD_EM * px;
    const f = (v: number, d: number) => (Number.isFinite(v) ? v : d);
    const l = f(tm.actualBoundingBoxLeft, 0);
    const r = f(tm.actualBoundingBoxRight, f(tm.width, 0));
    const asc = f(tm.actualBoundingBoxAscent, px);
    const desc = f(tm.actualBoundingBoxDescent, 0.3 * px);
    // A width given squeezes the text, never widens it.
    const b = NO_BOUNDS();
    quad(b, x - l - pad, y - asc - pad, x + r + pad, y + desc + pad);
    add(b, stroke ? strokePad() : 0);
  };
  const handlers: Record<string, (...a: never[]) => unknown> = {
    save: () => {
      stack.push({ m: [...m], saved: STATE_KEYS.map((k) => state[k]), clip });
    },
    restore: () => {
      const top = stack.pop();
      if (!top) return;
      ({ m, clip } = top);
      STATE_KEYS.forEach((k, i) => {
        state[k] = top.saved[i];
      });
    },
    scale: (x: number, y: number) => mul(x, 0, 0, y, 0, 0),
    translate: (x: number, y: number) => mul(1, 0, 0, 1, x, y),
    rotate: (a: number) => mul(Math.cos(a), Math.sin(a), -Math.sin(a), Math.cos(a), 0, 0),
    transform: (a: number, b: number, c: number, d: number, e: number, f: number) => mul(a, b, c, d, e, f),
    setTransform: (...a: never[]) => {
      const v = a[0] as unknown as
        | { a: number; b: number; c: number; d: number; e: number; f: number }
        | number;
      m =
        typeof v === 'object' && v
          ? [v.a, v.b, v.c, v.d, v.e, v.f]
          : (a as unknown as number[]).slice(0, 6).map(Number);
    },
    getTransform: () => ({ a: m[0], b: m[1], c: m[2], d: m[3], e: m[4], f: m[5] }),
    beginPath: () => {
      path = NO_BOUNDS();
    },
    closePath: () => {},
    moveTo: (x: number, y: number) => grow(path, x, y),
    lineTo: (x: number, y: number) => grow(path, x, y),
    rect: (x: number, y: number, w: number, h: number) => quad(path, x, y, x + w, y + h),
    fill: () => add(path),
    // Judge-pilot fix 1 (0.16.0): a stroked path (only a bent text's outline pass drawn from its glyph outlines,
    // warp-core.ts `drawOutline`, `WARP_OUTLINE_ON`, strokes one) reaches past its points as stroked text does. Before,
    // the call threw inside the warp painter, which then bounded that run's outline flat, and the picture cut it.
    stroke: () => add(path, strokePad()),
    clip: () => {
      const p = { ...path };
      clip = clip
        ? {
            x0: Math.max(p.x0, clip.x0),
            y0: Math.max(p.y0, clip.y0),
            x1: Math.min(p.x1, clip.x1),
            y1: Math.min(p.y1, clip.y1),
          }
        : p;
    },
    fillRect: (x: number, y: number, w: number, h: number) => {
      const b = NO_BOUNDS();
      quad(b, x, y, x + w, y + h);
      add(b);
    },
    fillText: text(false),
    strokeText: text(true),
    measureText: (s: string) => measured(String(s)),
    createLinearGradient: (...a: never[]) =>
      (measure.createLinearGradient as (...x: never[]) => unknown)(...a),
    createRadialGradient: (...a: never[]) =>
      (measure.createRadialGradient as (...x: never[]) => unknown)(...a),
  };
  // A call it does not know (a picture drawn, a pattern, pixels read) is undefined: calling it throws, and the
  // bounds are not known.
  const ctx = Object.assign(state, handlers, canvas ? { canvas } : {}) as unknown as Ctx2D;
  try {
    paint(ctx);
  } catch {
    unknown = true;
  } finally {
    TEXT_STATE.forEach((k, i) => {
      if (k in r && r[k] !== saved[i]) r[k] = saved[i];
    });
  }
  if (unknown) return undefined;
  if (!(out.x1 > out.x0) || !(out.y1 > out.y0)) return null;
  const x0 = Math.max(canvas ? 0 : -Infinity, Math.floor(out.x0 - AA_PX));
  const y0 = Math.max(canvas ? 0 : -Infinity, Math.floor(out.y0 - AA_PX));
  const x1 = Math.min(canvas?.width ?? Infinity, Math.ceil(out.x1 + AA_PX));
  const y1 = Math.min(canvas?.height ?? Infinity, Math.ceil(out.y1 + AA_PX));
  return x1 > x0 && y1 > y0 ? { x0, y0, x1, y1 } : null;
}

/** An object's picture (the sprite cache's 'warp' kind: only the warp painter asks for pictures). */
type WarpPicture = { image: CanvasImageSource; bytes: number; close?(): void };

/** What a plan's object draws, keyed (`WARP_PAINTER.picture`): memoised by the plan (one per layout and object). */
const drawnKeys = new WeakMap<PaintPlan, string>();
const NOT_DRAWN = new Set(['id', 'origin', 'locked', 'lock']);

function drawnKey(o: TextObject, plan: PaintPlan, env: FontEnv): string {
  const hit = drawnKeys.get(plan);
  if (hit !== undefined) return hit;
  const fields: Record<string, unknown> = {};
  for (const [k, v] of Object.entries(o)) if (!NOT_DRAWN.has(k)) fields[k] = v;
  const fonts = [...new Set([...plan.glyphs, ...plan.bullets].map((g) => g.font))].sort();
  const d = digest(canonicalJson({ o: fields, fonts, gen: env.generation }));
  drawnKeys.set(plan, d);
  return d;
}

/** Whether a copy onto `ctx` draws what painting onto it does (no shadow, filter or blend mode of its own). */
function copyHolds(ctx: Ctx2D): boolean {
  const c = ctx as Ctx2D & { filter?: unknown };
  if (typeof c.filter === 'string' && c.filter !== 'none' && c.filter !== '') return false;
  const op: unknown = ctx.globalCompositeOperation;
  if (typeof op === 'string' && op !== 'source-over') return false;
  return !(Number(ctx.shadowBlur) > 0) && !Number(ctx.shadowOffsetX) && !Number(ctx.shadowOffsetY);
}

/** The runs of a plan noted on `ctx` with a zero width (draws nothing): what a coverage probe reads. */
function noteRuns(ctx: Ctx2D, plan: PaintPlan): void {
  ctx.save();
  try {
    for (const g of [...plan.glyphs, ...plan.bullets]) {
      ctx.font = g.font;
      ctx.fillText(g.text, g.x, g.y, 0);
    }
  } finally {
    ctx.restore();
  }
}

/** Pictures made by `drawPictured` so far on this thread, and the last one's rect on its canvas (tests). */
let picturesMade = 0;
/** Pictures made that the sprite cache would not keep and that were left open (test mode's counters, C2 track M). */
let refusedOpen = 0;
/** Transient pictures (`TransientPictures`) made and closed on this thread (test mode's counters, C2 track M). */
const transientCounts = { made: 0, closed: 0 };

/**
 * C2 track M (spec-M §3.3b, `LIVE_BENT_PICTURES_ON`): a picture the sprite cache does not keep (`set` refused during a
 * raster) is closed right after its one copy instead of waiting for the garbage collector. Set by the output's asset
 * worker from its switch; off everywhere else (as 0.14.0).
 */
let closeRefused = false;
export function setCloseRefusedPictures(on: boolean): void {
  closeRefused = on;
}

/** Test mode's counters (C2 track M, `AssetDetail.warp`). */
export function warpPictureCounts(): {
  made: number;
  refusedOpen: number;
  transientMade: number;
  transientClosed: number;
} {
  return {
    made: picturesMade,
    refusedOpen,
    transientMade: transientCounts.made,
    transientClosed: transientCounts.closed,
  };
}
let lastRect: Bounds | undefined;
export function warpPicturesMade(): number {
  return picturesMade;
}
export function lastWarpPicture(): Bounds | undefined {
  return lastRect;
}

function pictureOf(
  ctx: Ctx2D,
  o: TextObject,
  plan: PaintPlan,
  env: FontEnv,
  scale: number,
  paint: (c: Ctx2D) => void,
  variant: string,
): boolean {
  const early = aheadOf(ctx);
  if (typeof OffscreenCanvas !== 'function') return early;
  if (!early && !copyHolds(ctx)) return false;
  const t = ctx.getTransform();
  // Keyed under the transform's sub-pixel phase and placed from its whole-pixel origin, so a draw on a canvas moved
  // by whole pixels (an output's tight sprite, the prepare step's frame) finds the same picture.
  const ox = Math.floor(t.e);
  const oy = Math.floor(t.f);
  if (!Number.isFinite(ox) || !Number.isFinite(oy)) return early;
  // The glyph painters' generation (judge-40 check gochk-2): a picture one registered painter made never serves another
  // (a test or the fx-combos harness registers one a switch setting; an outlined slant text is pictured too, and the
  // outline painter, C3 X2b, takes its line box from the glyphs' boxes). One painter a realm in a build: one value.
  const base = `${drawnKey(o, plan, env)}${variant}|p${glyphPaintersGeneration()}|${scale}|${t.a} ${t.b} ${t.c} ${t.d} ${t.e - ox} ${t.f - oy}`;
  // The bounds (relative to the whole-pixel origin) are the costly part of a key: memoised by what fixes them.
  let b = boundsMemo.get(base);
  const keyOf = (r: Bounds) => `${base}|${r.x0} ${r.y0} ${r.x1 - r.x0} ${r.y1 - r.y0}`;
  const holder = transientHolder;
  let pic = b
    ? (holder?.get(keyOf(b)) ?? (spriteCache.get('warp', keyOf(b)) as WarpPicture | undefined))
    : undefined;
  /** A picture made here that nothing keeps: closed after its copy (`closeRefused`). */
  let once: WarpPicture | undefined;
  if (!pic) {
    // A draw that finds no picture draws directly (what it cost before, the GO's draw included) and marks the
    // object; the picture is made ahead (`picturesAhead`) or by the object's next draw.
    if (!early && !spriteCache.marked('warp', base)) {
      spriteCache.mark('warp', base);
      return false;
    }
    // A draw that must be done now never makes one (`drawWithoutMakingPictures`).
    if (!early && !makeInline) return false;
    if (b === undefined) {
      b =
        paintedBounds(ctx, { a: t.a, b: t.b, c: t.c, d: t.d, e: t.e - ox, f: t.f - oy }, undefined, paint) ??
        null;
      if (boundsMemo.size >= 256) boundsMemo.delete(boundsMemo.keys().next().value!);
      boundsMemo.set(base, b);
    }
    if (!b) return early;
    const W = b.x1 - b.x0;
    const H = b.y1 - b.y0;
    const bytes = W * H * 4;
    if (W * H > WARP_PICTURE.pixels) return early;
    // Made ahead for a job's holder: within the holder's caps, the shared cache untouched (C2 track M).
    const toHolder = early && holder !== undefined;
    if (toHolder) {
      if (!holder.room(bytes)) return early;
    } else {
      if (!spriteCache.room(bytes)) return early;
      if (!spriteCache.fitKind('warp', bytes, WARP_PICTURE.share * spriteCache.budgetBytes)) return early;
    }
    const c = new OffscreenCanvas(W, H);
    // Software-backed, as the outputs' surface and the effect sprites: copied by the CPU.
    const s = c.getContext('2d', { willReadFrequently: true });
    if (!s) return early;
    s.setTransform(t.a, t.b, t.c, t.d, t.e - ox - b.x0, t.f - oy - b.y0);
    paint(s as unknown as Ctx2D);
    // Kept as a bitmap (no canvas behind it to snapshot at each copy), closed when the cache lets it go.
    const taken: ImageBitmap | undefined = c.transferToImageBitmap?.();
    const image = taken ?? c;
    // Its canvas let go of now (deepen round 2, d2-MEM): it would keep its backing until the heap collects it.
    if (taken) {
      c.width = 0;
      c.height = 0;
    }
    pic = { image, bytes, ...('close' in image ? { close: () => image.close() } : {}) };
    picturesMade++;
    lastRect = { x0: ox + b.x0, y0: oy + b.y0, x1: ox + b.x1, y1: oy + b.y1 };
    noteHeavyDraw(W, H);
    if (toHolder) {
      // Not kept (a closed holder): closed at once (nothing is drawn on an ahead context).
      if (!holder.put(keyOf(b), pic)) pic.close?.();
    } else if (spriteCache.set('warp', keyOf(b), pic)) collected?.push(keyOf(b));
    else if (closeRefused) once = pic;
    else refusedOpen++;
  }
  if (early || !b) {
    once?.close?.();
    return true;
  }
  try {
    noteRuns(ctx, plan);
    ctx.save();
    ctx.setTransform(1, 0, 0, 1, 0, 0);
    ctx.globalAlpha = 1;
    ctx.drawImage(pic.image, ox + b.x0, oy + b.y0);
    ctx.restore();
  } finally {
    once?.close?.();
  }
  return true;
}

/** Bounds by what fixes them (`pictureOf`): at most 256. */
const boundsMemo = new Map<string, Bounds | null>();

/**
 * Draws `o` (laid out as `plan`, painted by `paint` onto the context it is given) through its picture (see the header),
 * true when done: copied, or on a context of `picturesAhead`, made. False: the caller paints it directly, and the draw
 * is counted as heavy (`noteHeavyDraw`, at `scale` device px a logical px within the context). `variant` (the painter's
 * `GlyphPainter.variant`, C3 X2b) joins the picture's key: a picture drawn in slices never serves an outline draw.
 * Never throws.
 */
export function drawPictured(
  ctx: Ctx2D,
  o: TextObject,
  plan: PaintPlan,
  env: FontEnv,
  scale: number,
  paint: (c: Ctx2D) => void,
  variant = '',
): boolean {
  let done: boolean;
  try {
    done = pictureOf(ctx, o, plan, env, scale, paint, variant);
  } catch {
    done = aheadOf(ctx);
  }
  if (!done) {
    // Drawn directly, it costs what making its picture does: health rates the draw so.
    const t = ctx.getTransform?.();
    const s = (t ? Math.hypot(t.a, t.b) : 1) * scale;
    if (Number.isFinite(s) && s > 0) noteHeavyDraw(o.box.w * s, o.box.h * s);
  }
  return done;
}

/** Reaches by what fixes them (`paintedReach`): at most 256. */
const reaches = new Map<string, Bounds | null | undefined>();

/**
 * Where `o` (laid out as `plan`) paints at scale 1 under no transform, logical px (`paintedBounds` of `paint`, no
 * canvas): what an output's tight sprite and the B2 split reach for it (sprite.ts). Memoised by what the object draws
 * (each job's slide is a copy), so a slide's draws after the first bound nothing again.
 */
export function paintedReach(
  measure: Ctx2D,
  o: TextObject,
  plan: PaintPlan,
  env: FontEnv,
  paint: (c: Ctx2D) => void,
): Bounds | null | undefined {
  const k = drawnKey(o, plan, env);
  if (reaches.has(k)) return reaches.get(k);
  const b = paintedBounds(measure, { a: 1, b: 0, c: 0, d: 1, e: 0, f: 0 }, undefined, paint);
  if (reaches.size >= 256) reaches.delete(reaches.keys().next().value!);
  reaches.set(k, b);
  return b;
}
