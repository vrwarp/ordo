import { type Glow, type Shadow, rgbaCss } from '@ordo/domain';
import { SHADOW_SKIP_OPAQUE_ON, SOFT_EDGE_FAST_ON } from '@ordo/domain/fx016.ts';

import type { Ctx2D } from './ctx.ts';
import type { Bounds } from './geom/bounds.ts';
import { SPRITE_CACHE_BYTES, spriteCache } from './spritecache.ts';

export type { Bounds } from './geom/bounds.ts';

/*
 * Shape effects (design/27 §7.5 "effect sprite cache", §15 M6): an outer shadow, a glow and a soft edge, drawn
 * as LibreOffice draws them (drawinglayer ShadowPrimitive2D, GlowPrimitive2D and SoftEdgePrimitive2D with
 * `ProcessAndBlurAlphaMask`, whose blur is a stack blur: a triangular kernel of radius r, whose standard
 * deviation is r/√6):
 * - shadow: the shape's alpha blurred by the shadow's `blur` (σ = blur/√6), in its colour, offset by dx, dy;
 * - glow: the shape's silhouette grown by radius/2, blurred by radius/2, in the glow's colour and alpha;
 * - soft edge: the shape's alpha times its silhouette shrunk by `softEdge` and blurred by it.
 * They stack as in LibreOffice: shadow under glow under the shape, each at the object's opacity.
 *
 * Each blurred layer is the silhouette drawn into a canvas, blurred by a Canvas shadow of a copy drawn outside
 * the canvas (only the shadow lands; every engine anti-aliases and blurs it, unlike `ctx.filter`, which Safari
 * lacks). A blur is smooth, so its layer is made at a reduced resolution (as LibreOffice computes its blurs
 * within 250,000 px and 1,000 px a side): 1/k of the device size with k = σ/2 (σ in device px, k between 1
 * and BLUR_MAX_REDUCTION, more for a layer past BLUR_MAX_PIXELS), enlarged with smoothing onto the canvas,
 * over which the shape is drawn as vectors. A soft-edged shape is drawn into a sprite of its device bounds
 * and its alpha multiplied by the eroded silhouette, blurred and reduced the same way (a mask past
 * BLUR_MAX_PIXELS too). Making a full-slide shadow at 4K blurs a few hundred thousand pixels instead of eight
 * million.
 *
 * The reduced layers are cached by the caller's key and the device transform in the renderer's sprite cache
 * (`spritecache.ts`, kind 'effect': one LRU of `EFFECT_CACHE_BYTES` for every kind of sprite, M9; a layer is
 * at most 4 MB): a master decoration with a shadow is drawn on every slide of a deck, and a slide is drawn
 * again for every look and refresh. A shape and its layers are composed into one full-resolution
 * sprite (cached, copied 1:1) up to EFFECT_COMPOSITE_BYTES, and past it until it thrashes the cache
 * (`drawEffected`). With no OffscreenCanvas (Node) or a sprite past
 * EFFECT_MAX_PIXELS nothing is drawn here: the caller draws the shape without its effects.
 *
 * The layers are made over what the shape draws (`EffectSource.bounds`, `geom/bounds.ts` `drawnBounds`: its
 * geometry's points, past its box included, grown by its outline's reach), grown by each effect's reach and
 * cut to the canvas and that reach (`region`): the area the slide's effect budget sizes them by
 * (`geom/cost.ts` `effectArea`), the same in the converter.
 */

/** Device pixels of one effect sprite at most (the 16 MP of a prepared picture). */
export const EFFECT_MAX_PIXELS = 16_000_000;
/**
 * Bytes of cached sprites (design/27 §7.5: 64 MiB): the sprite cache's budget at least, which a large frame
 * raises (`spritecache.ts`), shared by the effect sprites with every other kind.
 */
export const EFFECT_CACHE_BYTES = SPRITE_CACHE_BYTES;
/** σ of a stack blur of radius r, over r (a triangular kernel's √(r²/6)). */
export const STACK_BLUR_SIGMA = 1 / Math.sqrt(6);
/** The largest resolution reduction of a blurred layer (its σ is kept at 2 px or more). */
export const BLUR_MAX_REDUCTION = 8;
/** Pixels of one reduced blur layer at most (LibreOffice: 250,000). */
export const BLUR_MAX_PIXELS = 1_000_000;

/** What the effect sprites draw of a shape, in box space under `transform`. */
export interface EffectSource {
  /** Box space → device px (the caller's transform, its scale, the box's rotation and flips). */
  readonly transform: DOMMatrix;
  /** Device px per logical px, for blur sizes (Canvas shadows are not transformed). */
  readonly scale: number;
  /** What the shape covers in box space, strokes and markers included. */
  readonly bounds: Bounds;
  /** Draws the shape at full alpha (fills, strokes, markers) under the context's transform. */
  readonly draw: (c: Ctx2D) => void;
  /** The union of the filled paths (non-zero rule), for the glow's and the soft edge's silhouette. */
  readonly fill?: Path2D;
  /** The stroked paths and the line width (box units), for the silhouette of the outline. */
  readonly strokes?: readonly Path2D[];
  readonly lineWidth: number;
  /** The outline's joins and caps (Canvas's; default miter and butt), for its silhouette. */
  readonly join?: CanvasLineJoin;
  readonly cap?: CanvasLineCap;
  readonly shadow?: Shadow;
  readonly glow?: Glow;
  /** Logical px. */
  readonly softEdge?: number;
  /** Cache key of everything drawn but the transform; undefined: not cached. */
  readonly key?: string;
  /**
   * `draw` cuts what its canvas holds (a picture cut to its mask or round corners by a 'destination-in'
   * fill, anti-aliased where a clip is not): it is always drawn alone into a sprite of its own, never onto a
   * canvas holding its layers or onto the caller's (pictures, `picture-effects.ts`).
   */
  readonly isolated?: boolean;
  /**
   * The object's 3-D look resolved for this transform (M9 plan decision 6; drawn by three-rim's face, rim and
   * walls inside the composite): a type only until then, so a shape with one draws flat, as today.
   */
  readonly look3d?: Look3dPlan;
  /**
   * Draw the shadow and glow layers only, not the shape over them (a picture's shadow under its reflection,
   * `picture-effects.ts`: the picture is drawn over both after it). A soft edge shapes the layers (a feathered
   * shape's shadow is feathered) and is not drawn itself.
   */
  readonly layersOnly?: boolean;
  /**
   * 0.16.0 FX1 (`SHADOW_SKIP_OPAQUE_ON`): a device rect (the canvas's px, before the whole-px offset is taken out) the
   * shape covers with fully opaque pixels and draws over its layers at full opacity: its shadow and glow layers are not
   * drawn there (clipped to the layer less this rect inset by `OPAQUE_INSET_PX`), which changes no pixel. Set by
   * `picture-effects.ts` only while the switch is on.
   */
  readonly opaque?: Bounds;
  /**
   * 0.16.0 FX3 (`SOFT_EDGE_FAST_ON`): the cache key of what `draw` draws (an isolated picture cut to its mask) without
   * its soft edge or layers, so a soft edge of another size reuses the cut body (`body`) and only its mask is made
   * again. Set by `picture-effects.ts` only while the switch is on.
   */
  readonly bodyKey?: string;
}

let softFast = SOFT_EDGE_FAST_ON;
let bodyDraws = 0;

/** FX3: whether a soft-edged isolated draw reuses its cut body across soft edge sizes (default `SOFT_EDGE_FAST_ON`). */
export function softEdgeFastOn(): boolean {
  return softFast;
}

/** FX3: inject the switch (tests and benches); returns the undo. */
export function useSoftEdgeFast(on: boolean): () => void {
  const prev = softFast;
  softFast = on;
  return () => {
    softFast = prev;
  };
}

/** FX3: how many times a soft-edged isolated shape (a picture) was drawn and cut so far (tests). */
export function softBodyDraws(): number {
  return bodyDraws;
}

/** FX1: device px the opaque rect is inset by before the layers are clipped out of it (its anti-aliased edge). */
export const OPAQUE_INSET_PX = 1;

let skipOpaque = SHADOW_SKIP_OPAQUE_ON;
let opaqueSkips = 0;
const opaqueImages = new WeakSet<object>();

/** FX1: whether a picture's layers skip its opaque pixels (default `SHADOW_SKIP_OPAQUE_ON`). */
export function shadowSkipOn(): boolean {
  return skipOpaque;
}

/** FX1: inject the switch (tests and benches); returns the undo. */
export function useShadowSkip(on: boolean): () => void {
  const prev = skipOpaque;
  skipOpaque = on;
  return () => {
    skipOpaque = prev;
  };
}

/** FX1: layer draws clipped out of an opaque rect so far (tests). */
export function opaqueSkipCount(): number {
  return opaqueSkips;
}

/** FX1: an image every pixel of which is fully opaque (a prepared bitmap scanned once when it was made). */
export function markOpaque(img: object): void {
  opaqueImages.add(img);
}

/** FX1: whether `img` was marked fully opaque (`markOpaque`). */
export function isOpaque(img: unknown): boolean {
  return !!img && typeof img === 'object' && opaqueImages.has(img);
}

/** FX1: clip `c` (identity-like: px of its own, `ox`, `oy` the device origin of its px) to `layer` less the opaque rect. */
function clipOpaque(
  c: {
    beginPath(): void;
    rect(x: number, y: number, w: number, h: number): void;
    clip(r: CanvasFillRule): void;
  },
  layer: { x: number; y: number; w: number; h: number },
  opaque: Bounds,
  ox: number,
  oy: number,
): boolean {
  const x0 = opaque.x0 + OPAQUE_INSET_PX - ox;
  const y0 = opaque.y0 + OPAQUE_INSET_PX - oy;
  const x1 = opaque.x1 - OPAQUE_INSET_PX - ox;
  const y1 = opaque.y1 - OPAQUE_INSET_PX - oy;
  if (!(x1 > x0 && y1 > y0)) return false;
  c.beginPath();
  c.rect(layer.x, layer.y, layer.w, layer.h);
  c.rect(x0, y0, x1 - x0, y1 - y0);
  c.clip('evenodd');
  opaqueSkips++;
  return true;
}

/**
 * A 3-D look resolved once per object and device transform (design/27 M9 3-D, three-rim): what the effect
 * composite draws in place of the flat shape. `key` names it for the sprite cache; the rest is three-rim's.
 */
export interface Look3dPlan {
  readonly key: string;
}

/** A sprite and where it goes: device px x, y, size w x h (it may be smaller: it is enlarged to that). */
type Sprite = { canvas: OffscreenCanvas; x: number; y: number; w: number; h: number; bytes: number };

/**
 * Keys of large composites made once, and of those made again after the cache let them go (the slide holds
 * more of them than the cache: they would be rebuilt on every raster), which are drawn layered from then on.
 */
const composed = new Set<string>();
const thrashed = new Set<string>();
/** Keys remembered in `composed` and `thrashed` at most (both are cleared past it). */
const KEYS_MAX = 4_096;

/** Forget every cached effect sprite (tests, a cold measurement, memory pressure). */
export function clearEffectCache(): void {
  spriteCache.clear('effect');
  composed.clear();
  thrashed.clear();
}

/** Bytes the effect sprites hold in the sprite cache. */
export function effectCacheBytes(): number {
  return spriteCache.bytes('effect');
}

function cached(key: string | undefined): Sprite | undefined {
  return spriteCache.get('effect', key) as Sprite | undefined;
}

/** Keeps a sprite (at most half the cache: `SpriteCache.set`), the least recently used ones evicted. */
function remember(key: string | undefined, s: Sprite): void {
  spriteCache.set('effect', key, s);
}

/**
 * Device pixels of the effect canvases made so far (composites and bodies at full resolution, `full`; blur
 * layers and masks at their reduced one, `reduced`): what a draw that had to make its effect sprites cost
 * besides copying them (health's raster estimate reads the difference over a job, `effectWork`).
 */
const work = { full: 0, reduced: 0 };

/** The effect canvases made so far, device pixels (`work`): take the difference across one draw. */
export function effectWork(): { readonly full: number; readonly reduced: number } {
  return { full: work.full, reduced: work.reduced };
}

/**
 * Device pixels another drawer drew at a cost like an effect canvas made at full resolution (the WordArt painter's
 * picture made, or a bent text drawn directly: `text/warp.ts`): counted with the effect canvases, so health's estimate
 * rates such a draw as heavy by its content, as it rates one that makes its effect sprites.
 */
export function noteHeavyDraw(w: number, h: number): void {
  if (w > 0 && h > 0) work.full += w * h;
}

/** Counts a layer made outside this module (a picture's reflection or inner shadow, `picture*.ts`), in px. */
export function countEffectWork(px: number, reduced: boolean): void {
  if (reduced) work.reduced += px;
  else work.full += px;
}

function sprite(w: number, h: number, reduced = false): OffscreenCanvasRenderingContext2D | undefined {
  if (typeof OffscreenCanvas === 'undefined') return undefined;
  const c = new OffscreenCanvas(w, h);
  if (reduced) work.reduced += w * h;
  else work.full += w * h;
  return c.getContext('2d', { willReadFrequently: true }) ?? undefined;
}

/** A 2D affine (a DOMMatrix's six numbers). */
type Affine = Pick<DOMMatrix, 'a' | 'b' | 'c' | 'd' | 'e' | 'f'>;

/** The device bounds of a box-space rectangle under `m`. */
function deviceBounds(m: Affine, b: Bounds): Bounds {
  const xs: number[] = [];
  const ys: number[] = [];
  for (const [x, y] of [
    [b.x0, b.y0],
    [b.x1, b.y0],
    [b.x0, b.y1],
    [b.x1, b.y1],
  ] as const) {
    xs.push(m.a * x + m.c * y + m.e);
    ys.push(m.b * x + m.d * y + m.f);
  }
  return { x0: Math.min(...xs), y0: Math.min(...ys), x1: Math.max(...xs), y1: Math.max(...ys) };
}

/** Draws `img` blurred by a Canvas shadow only (the image itself lands outside `c`): σ device px, `color`. */
function shadowOnly(
  c: OffscreenCanvasRenderingContext2D,
  img: OffscreenCanvas,
  color: string,
  sigma: number,
): void {
  const far = img.width + c.canvas.width + 64;
  c.save();
  c.setTransform(1, 0, 0, 1, 0, 0);
  c.shadowColor = color;
  c.shadowBlur = Math.max(0, 2 * sigma);
  c.shadowOffsetX = far;
  c.shadowOffsetY = 0;
  c.drawImage(img, -far, 0);
  c.restore();
}

/** The silhouette of the shape in `c` (opaque), grown by `grow` box units. */
function silhouette(c: OffscreenCanvasRenderingContext2D, src: EffectSource, grow: number): void {
  c.fillStyle = '#000';
  c.strokeStyle = '#000';
  c.lineJoin = 'round';
  c.lineCap = 'round';
  if (src.fill) {
    c.fill(src.fill, 'nonzero');
    if (grow > 0) {
      c.lineWidth = 2 * grow;
      c.stroke(src.fill);
    }
  }
  if (src.strokes?.length && src.lineWidth > 0) {
    // The outline as drawn (its joins and caps), grown round.
    c.lineJoin = grow > 0 ? 'round' : (src.join ?? 'miter');
    c.lineCap = grow > 0 ? 'round' : (src.cap ?? 'butt');
    c.miterLimit = 8;
    c.lineWidth = src.lineWidth + 2 * grow;
    for (const p of src.strokes) c.stroke(p);
  }
}

/**
 * The soft edge's mask in `c`: the silhouette shrunk by `e` box units. An outline at least 2e wide is kept
 * thinner (its outer edge moves in by e); else the fill shrinks by what is left of e past the outline.
 */
function eroded(
  c: OffscreenCanvasRenderingContext2D,
  src: Pick<EffectSource, 'fill' | 'strokes' | 'lineWidth' | 'join' | 'cap'>,
  e: number,
): void {
  c.fillStyle = '#000';
  c.strokeStyle = '#000';
  c.lineJoin = 'round';
  c.lineCap = 'round';
  const stroked = !!src.strokes?.length && src.lineWidth > 0;
  if (stroked && src.lineWidth / 2 >= e) {
    if (src.fill) c.fill(src.fill, 'nonzero');
    if (src.lineWidth - 2 * e > 0) {
      c.lineJoin = src.join ?? 'miter';
      c.lineCap = src.cap ?? 'butt';
      c.miterLimit = 8;
      c.lineWidth = src.lineWidth - 2 * e;
      for (const p of src.strokes!) c.stroke(p);
    }
    return;
  }
  if (!src.fill) return;
  c.fill(src.fill, 'nonzero');
  const rest = e - (stroked ? src.lineWidth / 2 : 0);
  c.globalCompositeOperation = 'destination-out';
  c.lineWidth = 2 * rest;
  c.stroke(src.fill);
  c.globalCompositeOperation = 'source-over';
}

/**
 * Integer device rect cut to the canvas (keeping `reach` past its edges), or undefined when empty. The
 * canvas's origin lies at (-ox, -oy) of `b`'s space (`drawEffected` takes whole device px out of the
 * transform).
 */
function region(b: Bounds, cw: number, ch: number, reach: number, ox = 0, oy = 0) {
  let { x0, y0, x1, y1 } = b;
  if (cw > 0 && ch > 0) {
    x0 = Math.max(x0, -reach - ox);
    y0 = Math.max(y0, -reach - oy);
    x1 = Math.min(x1, cw + reach - ox);
    y1 = Math.min(y1, ch + reach - oy);
  }
  const X = Math.floor(x0);
  const Y = Math.floor(y0);
  const W = Math.ceil(x1) - X;
  const H = Math.ceil(y1) - Y;
  return W >= 1 && H >= 1 && Number.isFinite(W + H) ? { X, Y, W, H } : undefined;
}

/**
 * A blurred layer: `paint` draws the silhouette (under the transform given) into a sprite of the device rect
 * `r` at 1/k resolution, blurred by σ device px in `color`; the silhouette is moved by (dx, dy) device px.
 */
function blurLayer(
  m: Affine,
  r: { X: number; Y: number; W: number; H: number },
  sigma: number,
  dx: number,
  dy: number,
  color: string,
  paint: (c: OffscreenCanvasRenderingContext2D) => void,
): Sprite | undefined {
  let k = Math.min(BLUR_MAX_REDUCTION, Math.max(1, sigma / 2));
  k = Math.max(k, Math.sqrt((r.W * r.H) / BLUR_MAX_PIXELS));
  const w = Math.max(1, Math.ceil(r.W / k));
  const h = Math.max(1, Math.ceil(r.H / k));
  const a = sprite(w, h, true);
  const b = sprite(w, h, true);
  if (!a || !b) return undefined;
  a.setTransform(m.a / k, m.b / k, m.c / k, m.d / k, (m.e + dx - r.X) / k, (m.f + dy - r.Y) / k);
  paint(a);
  shadowOnly(b, a.canvas, color, sigma / k);
  return { canvas: b.canvas, x: r.X, y: r.Y, w: w * k, h: h * k, bytes: w * h * 4 };
}

/**
 * Bytes of a composite sprite (a shape with its layers at full resolution) always composed: a smaller one is
 * composed once, cached and copied 1:1. A larger one (up to half the cache) is composed and cached too until
 * the cache lets it go and it is needed again: a slide holding more of them than the cache (three large
 * shadowed panels at 4K, 24 MB each) would rebuild them on every raster, so such a shape is drawn layered
 * from then on (its reduced layers cached and enlarged, the shape drawn over them).
 */
export const EFFECT_COMPOSITE_BYTES = 8 * 1024 * 1024;

/**
 * Draws a shape with its effects on `ctx` (whose transform the source's `transform` already is), at `opacity`.
 * - A shape whose device bounds and layers fit EFFECT_COMPOSITE_BYTES (or one below full opacity, drawn as a
 *   group) is composed into one sprite: its reduced layers enlarged into it, the shape over them (a soft
 *   edge cut by its mask); the sprite is cached (up to half the cache) and copied 1:1. A larger one is
 *   composed and cached the same way until the cache lets its sprite go and it is drawn again (`thrashed`).
 * - From then on it draws its reduced layers (each at most BLUR_MAX_PIXELS, cached on its own: a few MB)
 *   enlarged onto `ctx`, then the shape as vectors, or, soft-edged, through a sprite of its device bounds cut
 *   by its reduced mask (the sprite made each time, the mask cached as the layers are; the slide's effect
 *   budget, `geom/cost.ts` `EFFECT_COST`, bounds how much of it there is).
 * False when it could not (no OffscreenCanvas, a sprite past EFFECT_MAX_PIXELS, a non-finite transform):
 * the caller then draws the shape without its effects.
 *
 * The layers and sprites are made, keyed and cached with the transform's whole device px taken out (`ox`,
 * `oy`), which are put back where they are drawn: the same shape at another whole-pixel offset (a slide's
 * tight sprite of another rect, design/27 §7.3 M7) draws from the same cached layers. Only a cut at the
 * canvas's edge depends on the offset, and changes the key with it.
 */
export function drawEffected(ctx: Ctx2D, src: EffectSource, opacity: number): boolean {
  if (typeof OffscreenCanvas === 'undefined') return false;
  const t = src.transform;
  if (![t.a, t.b, t.c, t.d, t.e, t.f].every(Number.isFinite)) return false;
  const ox = Math.floor(t.e);
  const oy = Math.floor(t.f);
  const m: Affine = { a: t.a, b: t.b, c: t.c, d: t.d, e: t.e - ox, f: t.f - oy };
  const s = Number.isFinite(src.scale) && src.scale > 0 ? src.scale : 1;
  const content = deviceBounds(m, src.bounds);
  const canvas = ctx.canvas as { width?: number; height?: number } | undefined;
  const cw = canvas?.width ?? 0;
  const ch = canvas?.height ?? 0;

  // The device rects of the layers and of the shape, and the one the final sprite covers.
  const sh = src.shadow && src.shadow.color.a > 0 ? src.shadow : undefined;
  const shadowSigma = sh ? sh.blur * STACK_BLUR_SIGMA * s : 0;
  const shadowReach = 3 * shadowSigma + 2;
  const sdx = sh ? sh.dx * s : 0;
  const sdy = sh ? sh.dy * s : 0;
  const gl = src.glow && src.glow.radius > 0 && src.glow.color.a > 0 ? src.glow : undefined;
  const glowSigma = gl ? (gl.radius / 2) * STACK_BLUR_SIGMA * s : 0;
  const glowReach = gl ? (gl.radius / 2) * s + 3 * glowSigma + 2 : 0;
  const all: Bounds = { ...content };
  if (sh) {
    all.x0 = Math.min(all.x0, content.x0 + sdx - shadowReach);
    all.y0 = Math.min(all.y0, content.y0 + sdy - shadowReach);
    all.x1 = Math.max(all.x1, content.x1 + sdx + shadowReach);
    all.y1 = Math.max(all.y1, content.y1 + sdy + shadowReach);
  }
  if (gl) {
    all.x0 = Math.min(all.x0, content.x0 - glowReach);
    all.y0 = Math.min(all.y0, content.y0 - glowReach);
    all.x1 = Math.max(all.x1, content.x1 + glowReach);
    all.y1 = Math.max(all.y1, content.y1 + glowReach);
  }
  // What blurs onto the canvas from just outside it is kept: a layer is cut at its own reach past the edges.
  const r = region(
    all,
    cw,
    ch,
    Math.max(shadowReach + Math.max(Math.abs(sdx), Math.abs(sdy)), glowReach),
    ox,
    oy,
  );
  if (!r) return true;
  if (r.W * r.H > EFFECT_MAX_PIXELS) return false;
  const key =
    src.key === undefined
      ? undefined
      : `${src.key}|${m.a} ${m.b} ${m.c} ${m.d} ${m.e} ${m.f}|${r.X} ${r.Y} ${r.W} ${r.H}`;
  const tagged = (tag: string) => (key === undefined ? undefined : `${key}|${tag}`);
  const soft = !!src.softEdge && src.softEdge > 0;
  // An isolated draw (a picture) is feathered over its sprite grown by the soft edge's reach: where the canvas
  // cuts the sprite, the picture goes on and must not fade (a shape's sprite keeps its cut, as before).
  const softPad = soft && src.isolated ? 3 * (src.softEdge ?? 0) * STACK_BLUR_SIGMA * s + 2 : 0;
  const shadowOf = () =>
    sh
      ? blurLayer(m, r, shadowSigma, sdx, sdy, rgbaCss(sh.color), (c) => {
          src.draw(c);
          if (soft) softened(c, src, m, s, undefined, undefined, softPad);
        })
      : undefined;
  const glowOf = () =>
    gl
      ? blurLayer(m, r, glowSigma, 0, 0, rgbaCss(gl.color), (c) => silhouette(c, src, gl.radius / 2))
      : undefined;
  const bytes = r.W * r.H * 4;

  const layersOnly = src.layersOnly === true;
  const allKey = tagged(layersOnly ? 'layers' : 'all');
  let out = cached(allKey);
  let compose = !!out || bytes <= EFFECT_COMPOSITE_BYTES || opacity < 1;
  if (!compose && allKey !== undefined && bytes <= EFFECT_CACHE_BYTES / 2 && !thrashed.has(allKey)) {
    if (composed.has(allKey)) {
      if (thrashed.size >= KEYS_MAX) thrashed.clear();
      thrashed.add(allKey);
    } else {
      if (composed.size >= KEYS_MAX) composed.clear();
      composed.add(allKey);
      compose = true;
    }
  }
  if (compose) {
    if (!out) {
      const f = sprite(r.W, r.H);
      if (!f) return false;
      // Bilinear, as the layered path enlarges them: the layers are blurs ('medium' differs by 2 levels at
      // most and costs a third more at 4K).
      f.imageSmoothingEnabled = true;
      f.imageSmoothingQuality = 'low';
      const place = (layer: Sprite) => {
        // FX1: not under the shape's opaque pixels, which the sprite holds over the layers (never for `layersOnly`:
        // the caller draws the shape later, maybe at another alpha).
        const cut = src.opaque !== undefined && !layersOnly;
        if (cut) f.save();
        const dx = layer.x - r.X;
        const dy = layer.y - r.Y;
        if (cut) clipOpaque(f, { x: dx, y: dy, w: layer.w, h: layer.h }, src.opaque!, ox + r.X, oy + r.Y);
        f.drawImage(layer.canvas, dx, dy, layer.w, layer.h);
        if (cut) f.restore();
      };
      if (sh) {
        const layer = shadowOf();
        if (!layer) return false;
        place(layer);
      }
      if (gl) {
        const layer = glowOf();
        if (!layer) return false;
        place(layer);
      }
      if (!layersOnly && !body(f, src, m, s, r, soft, !!(sh || gl), tagged('softmask'), softPad))
        return false;
      out = { canvas: f.canvas, x: r.X, y: r.Y, w: r.W, h: r.H, bytes };
      remember(allKey, out);
    }
    ctx.save();
    ctx.setTransform(1, 0, 0, 1, 0, 0);
    ctx.globalAlpha *= opacity;
    ctx.drawImage(out.canvas, out.x + ox, out.y + oy);
    ctx.restore();
    return true;
  }

  // Large: the reduced layers, each cached on its own, enlarged onto the canvas; the shape over them.
  const layer = (tag: string, make: () => Sprite | undefined): Sprite | undefined => {
    const hit = cached(tagged(tag));
    if (hit) return hit;
    const made = make();
    if (made) remember(tagged(tag), made);
    return made;
  };
  const shadowLayer = sh ? layer('shadow', shadowOf) : undefined;
  const glowLayer = gl ? layer('glow', glowOf) : undefined;
  if ((sh && !shadowLayer) || (gl && !glowLayer)) return false;
  // A soft-edged shape: drawn into a sprite of its device rect (empty: no copy of it is needed) and cut by its
  // mask, which is cached as the layers are (an eroded, blurred silhouette made each raster cost about a
  // shadow's layer five times over at 4K).
  let softBody: OffscreenCanvasRenderingContext2D | undefined;
  if (!layersOnly && (soft || src.isolated)) {
    softBody = sprite(r.W, r.H);
    if (!softBody) return false;
    softBody.setTransform(m.a, m.b, m.c, m.d, m.e - r.X, m.f - r.Y);
    src.draw(softBody);
    if (soft) softened(softBody, src, m, s, r, tagged('softmask'), softPad);
  }
  ctx.save();
  ctx.setTransform(1, 0, 0, 1, 0, 0);
  ctx.globalAlpha *= opacity;
  // Bilinear: the layers are blurs, and 'low' enlarges them a third faster than 'medium' at 4K.
  ctx.imageSmoothingEnabled = true;
  ctx.imageSmoothingQuality = 'low';
  // FX1: the enlarged layers (about 8 MP at 3840) not under the shape's opaque pixels, which are drawn over them, only
  // where those cover them wholly: the shape drawn here at full alpha, source over (a fading slide's alpha shows the
  // layer through it).
  const skip =
    src.opaque !== undefined &&
    !layersOnly &&
    ctx.globalAlpha === 1 &&
    (ctx.globalCompositeOperation ?? 'source-over') === 'source-over';
  for (const l of [shadowLayer, glowLayer]) {
    if (!l) continue;
    if (skip) {
      ctx.save();
      clipOpaque(ctx, { x: l.x + ox, y: l.y + oy, w: l.w, h: l.h }, src.opaque!, 0, 0);
    }
    ctx.drawImage(l.canvas, l.x + ox, l.y + oy, l.w, l.h);
    if (skip) ctx.restore();
  }
  if (softBody) ctx.drawImage(softBody.canvas, r.X + ox, r.Y + oy);
  else if (!layersOnly) {
    ctx.setTransform(t.a, t.b, t.c, t.d, t.e, t.f);
    src.draw(ctx);
  }
  ctx.restore();
  return true;
}

/**
 * The shape drawn into `c`, a sprite of the device rect `r`: soft-edged, cut by its mask. `layered`: `c` holds
 * layers already (the soft edge must not cut them).
 */
function body(
  c: OffscreenCanvasRenderingContext2D,
  src: EffectSource,
  m: Affine,
  s: number,
  r: { X: number; Y: number; W: number; H: number },
  soft: boolean,
  layered: boolean,
  maskKey?: string,
  pad = 0,
): boolean {
  // FX3: a soft-edged isolated draw (a picture) keeps its cut body under `bodyKey`, the transform and the rect, and copies
  // it 1:1 into an empty sprite: the same pixels as drawing it there, without drawing and cutting the picture again
  // when only its soft edge's size changed.
  const kept =
    soft && src.isolated && src.bodyKey !== undefined
      ? `${src.bodyKey}|${m.a} ${m.b} ${m.c} ${m.d} ${m.e} ${m.f}|${r.X} ${r.Y} ${r.W} ${r.H}|body`
      : undefined;
  const drawBody = (into: OffscreenCanvasRenderingContext2D): boolean => {
    if (kept !== undefined) {
      let hit = cached(kept);
      if (!hit) {
        const a = sprite(r.W, r.H);
        if (!a) return false;
        a.setTransform(m.a, m.b, m.c, m.d, m.e - r.X, m.f - r.Y);
        src.draw(a);
        bodyDraws++;
        hit = { canvas: a.canvas, x: 0, y: 0, w: r.W, h: r.H, bytes: r.W * r.H * 4 };
        remember(kept, hit);
      }
      into.save();
      into.setTransform(1, 0, 0, 1, 0, 0);
      into.drawImage(hit.canvas, 0, 0);
      into.restore();
      return true;
    }
    into.save();
    into.setTransform(m.a, m.b, m.c, m.d, m.e - r.X, m.f - r.Y);
    src.draw(into);
    into.restore();
    if (soft && src.isolated) bodyDraws++;
    return true;
  };
  if ((!soft && !src.isolated) || !layered) {
    // Alone in the sprite: drawn and, soft-edged, cut in place (a copy of a 4K sprite costs about 17 ms cold).
    if (!drawBody(c)) return false;
    if (soft) {
      c.save();
      c.setTransform(m.a, m.b, m.c, m.d, m.e - r.X, m.f - r.Y);
      softened(c, src, m, s, r, maskKey, pad);
      c.restore();
    }
    return true;
  }
  // The soft edge multiplies what the sprite holds (and an isolated draw cuts it): drawn alone first, as the
  // sprite has layers in it.
  const alone = sprite(r.W, r.H);
  if (!alone || !drawBody(alone)) return false;
  alone.setTransform(m.a, m.b, m.c, m.d, m.e - r.X, m.f - r.Y);
  if (soft) softened(alone, src, m, s, r, maskKey, pad);
  c.save();
  c.setTransform(1, 0, 0, 1, 0, 0);
  c.drawImage(alone.canvas, 0, 0);
  c.restore();
  return true;
}

/**
 * Multiplies the alpha of what `c` holds (the shape, drawn under its transform) by the soft edge's mask: the
 * silhouette shrunk by `softEdge` and blurred by it, made at a reduced resolution. `r` is the device rect `c`
 * covers (undefined: `c` is a reduced blur sprite, whose own transform maps box space). With `maskKey` the
 * reduced mask is cached under it (a body sprite of `r` under `m`: what the key names). `pad`: the mask is
 * made over `c` grown by that many device px on every side, so a silhouette going on past `c`'s edge is not
 * faded there (pictures; 0 for shapes).
 */
function softened(
  c: OffscreenCanvasRenderingContext2D,
  src: Pick<EffectSource, 'softEdge' | 'fill' | 'strokes' | 'lineWidth' | 'join' | 'cap'>,
  m: Affine,
  s: number,
  r?: { X: number; Y: number; W: number; H: number },
  maskKey?: string,
  pad = 0,
): void {
  const mask = softMask(c, src, m, s, r, maskKey, pad);
  if (mask) multiplySoftMask(c, mask);
}

/**
 * A soft edge's mask, made at a reduced resolution, and where it goes on the canvas it was made for (device
 * px of that canvas, untransformed): `softened`'s mask, kept apart so a prepared picture multiplies by it in
 * bands (`picture.ts` `SOFT_EDGE_STEP`).
 */
export type SoftMask = { readonly canvas: OffscreenCanvas; x: number; y: number; w: number; h: number };

/** `softened`'s mask for `c` (see there), cached under `maskKey`; undefined when it cannot be made. */
function softMask(
  c: OffscreenCanvasRenderingContext2D,
  src: Pick<EffectSource, 'softEdge' | 'fill' | 'strokes' | 'lineWidth' | 'join' | 'cap'>,
  m: Affine,
  s: number,
  r?: { X: number; Y: number; W: number; H: number },
  maskKey?: string,
  pad = 0,
): SoftMask | undefined {
  const e = src.softEdge ?? 0;
  if (!(e > 0)) return undefined;
  const t = c.getTransform();
  // The device px per sprite px of `c`: 1 for the body, k for a reduced layer.
  const k = r ? 1 : Math.hypot(m.a, m.b) / Math.max(1e-12, Math.hypot(t.a, t.b));
  // The mask covers `c` grown by `pad` device px on every side (0 for a shape's sprite).
  const P = Math.max(0, Math.ceil(pad / k));
  const W = c.canvas.width + 2 * P;
  const H = c.canvas.height + 2 * P;
  const sigma = (e * STACK_BLUR_SIGMA * s) / k;
  // Reduced as a blur layer is: by σ/2 (at most BLUR_MAX_REDUCTION), and more for a mask past BLUR_MAX_PIXELS
  // (a 1 px soft edge on a full-slide shape at 4K made four 8 MP canvases).
  let q = Math.min(BLUR_MAX_REDUCTION, Math.max(1, sigma / 2));
  q = Math.max(q, Math.sqrt((W * H) / BLUR_MAX_PIXELS));
  const w = Math.max(1, Math.ceil(W / q));
  const h = Math.max(1, Math.ceil(H / q));
  let made = cached(maskKey);
  if (!made || made.canvas.width !== w || made.canvas.height !== h) {
    const mask = sprite(w, h, true);
    const blurred = sprite(w, h, true);
    if (!mask || !blurred) return undefined;
    mask.setTransform(t.a / q, t.b / q, t.c / q, t.d / q, (t.e + P) / q, (t.f + P) / q);
    eroded(mask, src, e);
    shadowOnly(blurred, mask.canvas, '#000', sigma / q);
    made = { canvas: blurred.canvas, x: 0, y: 0, w, h, bytes: w * h * 4 };
    remember(maskKey, made);
  }
  return { canvas: made.canvas, x: -P, y: -P, w: w * q, h: h * q };
}

/**
 * Multiplies the alpha of what `c` holds by `mask` (`SoftMask`), enlarged with smoothing; under a clip of
 * whole rows only those rows change, as the whole multiply changes them.
 */
export function multiplySoftMask(c: OffscreenCanvasRenderingContext2D, mask: SoftMask): void {
  c.save();
  c.setTransform(1, 0, 0, 1, 0, 0);
  c.globalCompositeOperation = 'destination-in';
  c.imageSmoothingEnabled = true;
  c.imageSmoothingQuality = 'low';
  c.drawImage(mask.canvas, mask.x, mask.y, mask.w, mask.h);
  c.restore();
}

/**
 * The soft edge of a picture prepared at full resolution (`picture.ts` `SOFT_EDGE_STEP`): the mask to multiply
 * `c` by (`multiplySoftMask`): `fill` (the picture's silhouette in box space, under `c`'s transform) eroded by
 * `e` box units and blurred by e·STACK_BLUR_SIGMA·s device px, as a shape's soft edge is (`softened`); `s` is
 * device px per box unit. The mask is made over `c` grown by the blur's reach, so a silhouette going on past
 * `c`'s edge (a picture the canvas cuts) is not faded there. Undefined when there is nothing to do or no
 * canvas to make it on.
 */
export function pictureSoftMask(
  c: OffscreenCanvasRenderingContext2D,
  fill: Path2D,
  e: number,
  s: number,
): SoftMask | undefined {
  if (!(e > 0) || !(s > 0) || !Number.isFinite(e * s)) return undefined;
  const sigma = e * STACK_BLUR_SIGMA * s;
  const whole = { X: 0, Y: 0, W: c.canvas.width, H: c.canvas.height };
  const t = c.getTransform();
  return softMask(c, { softEdge: e, fill, lineWidth: 0 }, t, s, whole, undefined, 3 * sigma + 2);
}

// ── In steps (effect units) ──────────────────────────────────────────────────────────────────────────────

/** Device pixels of one banded step at most (an enlarge, a copy or a soft edge's multiply over rows). */
export const EFFECT_STEP_PIXELS = 1 << 21;

/** What `effectSteps` makes: the composite's device rect on the canvas and its steps. */
export interface EffectSteps {
  /** The composite's device rect on a canvas of the given size (whole px; it may reach past the canvas). */
  readonly x: number;
  readonly y: number;
  readonly w: number;
  readonly h: number;
  /** The steps in order: each one call, a blur, or a band of rows of an enlarge, a multiply or a copy. */
  readonly steps: readonly (() => void)[];
  /** The composite once every step ran (at full alpha; the caller copies it at the object's opacity). */
  result(): OffscreenCanvas | undefined;
}

/** Bands of whole rows of a `w` x `h` canvas, each within `EFFECT_STEP_PIXELS`. */
function bandsOf(w: number, h: number): [number, number][] {
  const rows = Math.max(1, Math.floor(EFFECT_STEP_PIXELS / Math.max(1, w)));
  const out: [number, number][] = [];
  for (let y = 0; y < h; y += rows) out.push([y, Math.min(rows, h - y)]);
  return out;
}

/**
 * Draws what `c` recorded: Chromium draws a 2D context's calls when its canvas is read, copied or transferred, so
 * an `effectSteps` step ends with it and its time is its own, not a later step's (else the copy that ends an
 * effect unit paid for a full-frame body and its soft edge's multiply at once: 102 ms at 4K, bench '(bounded, M6
 * finish)'). One pixel read back from a CPU-backed canvas (`willReadFrequently`), as `picture.ts` `settle` does.
 */
function settle(c: OffscreenCanvasRenderingContext2D | null | undefined): void {
  try {
    c?.getImageData(0, 0, 1, 1);
  } catch {
    // Nothing to read back (a lost context): the step just ends.
  }
}

/** Runs `fn` on `c` with a clip of rows y..y+n (device px, whole rows): only those rows change. */
function inRows(c: OffscreenCanvasRenderingContext2D, y: number, n: number, fn: () => void): void {
  c.save();
  c.setTransform(1, 0, 0, 1, 0, 0);
  c.beginPath();
  c.rect(0, y, c.canvas.width, n);
  c.clip();
  fn();
  c.restore();
}

/** `drawEffected`'s layout of a shape's layers (transform, blurs, offsets) and its composite's rect `r`. */
function effectLayout(
  src: Pick<EffectSource, 'transform' | 'scale' | 'bounds' | 'shadow' | 'glow'>,
  cw: number,
  ch: number,
) {
  const t = src.transform;
  if (![t.a, t.b, t.c, t.d, t.e, t.f].every(Number.isFinite)) return undefined;
  const ox = Math.floor(t.e);
  const oy = Math.floor(t.f);
  const m: Affine = { a: t.a, b: t.b, c: t.c, d: t.d, e: t.e - ox, f: t.f - oy };
  const s = Number.isFinite(src.scale) && src.scale > 0 ? src.scale : 1;
  const content = deviceBounds(m, src.bounds);
  const sh = src.shadow && src.shadow.color.a > 0 ? src.shadow : undefined;
  const shadowSigma = sh ? sh.blur * STACK_BLUR_SIGMA * s : 0;
  const shadowReach = 3 * shadowSigma + 2;
  const sdx = sh ? sh.dx * s : 0;
  const sdy = sh ? sh.dy * s : 0;
  const gl = src.glow && src.glow.radius > 0 && src.glow.color.a > 0 ? src.glow : undefined;
  const glowSigma = gl ? (gl.radius / 2) * STACK_BLUR_SIGMA * s : 0;
  const glowReach = gl ? (gl.radius / 2) * s + 3 * glowSigma + 2 : 0;
  const all: Bounds = { ...content };
  if (sh) {
    all.x0 = Math.min(all.x0, content.x0 + sdx - shadowReach);
    all.y0 = Math.min(all.y0, content.y0 + sdy - shadowReach);
    all.x1 = Math.max(all.x1, content.x1 + sdx + shadowReach);
    all.y1 = Math.max(all.y1, content.y1 + sdy + shadowReach);
  }
  if (gl) {
    all.x0 = Math.min(all.x0, content.x0 - glowReach);
    all.y0 = Math.min(all.y0, content.y0 - glowReach);
    all.x1 = Math.max(all.x1, content.x1 + glowReach);
    all.y1 = Math.max(all.y1, content.y1 + glowReach);
  }
  const r = region(
    all,
    cw,
    ch,
    Math.max(shadowReach + Math.max(Math.abs(sdx), Math.abs(sdy)), glowReach),
    ox,
    oy,
  );
  return { m, ox, oy, s, sh, shadowSigma, sdx, sdy, gl, glowSigma, r };
}

/**
 * The device rect of the composite `drawEffected` makes of a shape and its layers on a `cw` x `ch` canvas (its
 * reach past the canvas kept, as it is cut there), whole px: what an effect unit holds (`effectSteps`). Undefined
 * for a transform that is not finite or a composite past `EFFECT_MAX_PIXELS` (drawn without its effects); null
 * when nothing lands on the canvas. Plain arithmetic: no canvas needed.
 */
export function effectRect(
  src: Pick<EffectSource, 'transform' | 'scale' | 'bounds' | 'shadow' | 'glow'>,
  cw: number,
  ch: number,
): { x: number; y: number; w: number; h: number } | null | undefined {
  const at = effectLayout(src, cw, ch);
  if (!at) return undefined;
  if (!at.r) return null;
  if (at.r.W * at.r.H > EFFECT_MAX_PIXELS) return undefined;
  return { x: at.r.X + at.ox, y: at.r.Y + at.oy, w: at.r.W, h: at.r.H };
}

/**
 * `drawEffected`'s composite of a shape and its layers (its compose path: the reduced shadow and glow
 * layers enlarged into a sprite of their device rect, the shape over them, cut by its soft edge's mask) made in
 * steps, so that no step is more than one draw call of the shape (`body`: its draw calls under box space, in
 * order, at full alpha: `shape.ts` `geomBodySteps`), one blur of a reduced layer (at most `BLUR_MAX_PIXELS`), or
 * one band of rows (`EFFECT_STEP_PIXELS`) of an enlarge, a copy or the soft edge's multiply (its mask made once,
 * `softMask`, then multiplied band by band, as a prepared picture's soft edge is, `picture.ts` `SOFT_EDGE_STEP`).
 * The very operations of the compose path, so the composite is its pixels (an effect unit, units.ts, copies it
 * 1:1 at the object's opacity). `cw` x `ch` is the canvas it will be copied onto (the frame), whose edges cut the
 * layers as `drawEffected` cuts them. `layersOnly`: the layers without the shape (no soft edge). Nothing cached.
 * Undefined where `drawEffected` would not draw either (no OffscreenCanvas, a non-finite transform, past
 * `EFFECT_MAX_PIXELS`); a rect of no size when nothing lands on the canvas.
 */
export function effectSteps(
  src: EffectSource,
  body: readonly ((c: Ctx2D) => void)[],
  cw: number,
  ch: number,
  layersOnly = false,
): EffectSteps | undefined {
  if (typeof OffscreenCanvas === 'undefined') return undefined;
  const at = effectLayout(src, cw, ch);
  if (!at) return undefined;
  const { m, ox, oy, s, sh, shadowSigma, sdx, sdy, gl, glowSigma, r } = at;
  if (!r) return { x: ox, y: oy, w: 0, h: 0, steps: [], result: () => undefined };
  if (r.W * r.H > EFFECT_MAX_PIXELS) return undefined;
  const soft = !layersOnly && !!src.softEdge && src.softEdge > 0;
  const softPad = soft && src.isolated ? 3 * (src.softEdge ?? 0) * STACK_BLUR_SIGMA * s + 2 : 0;
  const steps: (() => void)[] = [];
  let f: OffscreenCanvasRenderingContext2D | undefined;
  let failed = false;
  const toBox = (c: OffscreenCanvasRenderingContext2D, k = 1, dx = 0, dy = 0) =>
    c.setTransform(m.a / k, m.b / k, m.c / k, m.d / k, (m.e + dx - r.X) / k, (m.f + dy - r.Y) / k);
  steps.push(() => {
    f = sprite(r.W, r.H);
    if (!f) failed = true;
    else {
      f.imageSmoothingEnabled = true;
      f.imageSmoothingQuality = 'low';
    }
  });
  const bands = bandsOf(r.W, r.H);
  /** A reduced layer (`blurLayer`'s) made in steps: its silhouette painted by `paint`, then blurred. */
  const layer = (
    sigma: number,
    dx: number,
    dy: number,
    color: string,
    paint: ((c: OffscreenCanvasRenderingContext2D) => void)[],
  ) => {
    let k = Math.min(BLUR_MAX_REDUCTION, Math.max(1, sigma / 2));
    k = Math.max(k, Math.sqrt((r.W * r.H) / BLUR_MAX_PIXELS));
    const w = Math.max(1, Math.ceil(r.W / k));
    const h = Math.max(1, Math.ceil(r.H / k));
    let a: OffscreenCanvasRenderingContext2D | undefined;
    let made: Sprite | undefined;
    steps.push(() => {
      a = sprite(w, h, true);
      if (!a) failed = true;
      else toBox(a, k, dx, dy);
    });
    for (const p of paint)
      steps.push(() => {
        if (!a || failed) return;
        p(a);
        settle(a);
      });
    steps.push(() => {
      if (!a || failed) return;
      const b = sprite(w, h, true);
      if (!b) {
        failed = true;
        return;
      }
      shadowOnly(b, a.canvas, color, sigma / k);
      settle(b);
      made = { canvas: b.canvas, x: r.X, y: r.Y, w: w * k, h: h * k, bytes: w * h * 4 };
      a = undefined;
    });
    for (const [y, n] of bands)
      steps.push(() => {
        if (!f || !made || failed) return;
        const l = made;
        inRows(f, y, n, () => f!.drawImage(l.canvas, l.x - r.X, l.y - r.Y, l.w, l.h));
        settle(f);
      });
  };
  if (sh)
    layer(shadowSigma, sdx, sdy, rgbaCss(sh.color), [
      ...body.map((draw) => (c: OffscreenCanvasRenderingContext2D) => draw(c as unknown as Ctx2D)),
      ...(soft
        ? [(c: OffscreenCanvasRenderingContext2D) => softened(c, src, m, s, undefined, undefined, softPad)]
        : []),
    ]);
  if (gl) layer(glowSigma, 0, 0, rgbaCss(gl.color), [(c) => silhouette(c, src, gl.radius / 2)]);
  if (!layersOnly) {
    // The shape: over the layers in the sprite, or (soft-edged or isolated over layers) alone first, cut, then
    // copied over them, as `body` draws it.
    const alone = (soft || src.isolated) && !!(sh || gl);
    let target: OffscreenCanvasRenderingContext2D | undefined;
    steps.push(() => {
      if (failed) return;
      target = alone ? sprite(r.W, r.H) : f;
      if (!target) failed = true;
    });
    for (const draw of body)
      steps.push(() => {
        if (!target || failed) return;
        target.save();
        toBox(target);
        draw(target as unknown as Ctx2D);
        target.restore();
        settle(target);
      });
    if (soft) {
      let mask: SoftMask | undefined;
      steps.push(() => {
        if (!target || failed) return;
        target.save();
        toBox(target);
        mask = softMask(target, src, m, s, r, undefined, softPad);
        target.restore();
        settle(mask?.canvas.getContext('2d') as OffscreenCanvasRenderingContext2D | null | undefined);
      });
      for (const [y, n] of bands)
        steps.push(() => {
          if (!target || !mask || failed) return;
          inRows(target, y, n, () => multiplySoftMask(target!, mask!));
          settle(target);
        });
    }
    if (alone)
      for (const [y, n] of bands)
        steps.push(() => {
          if (!f || !target || failed) return;
          const from = target.canvas;
          inRows(f, y, n, () => f!.drawImage(from, 0, 0));
          settle(f);
        });
  }
  return {
    x: r.X + ox,
    y: r.Y + oy,
    w: r.W,
    h: r.H,
    steps,
    result: () => (failed ? undefined : f?.canvas),
  };
}
