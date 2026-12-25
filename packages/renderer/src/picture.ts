import {
  type Box,
  type ImageCrop,
  LOGICAL_HEIGHT,
  LOGICAL_WIDTH,
  PICTURE_FX_ON,
  type Reflection,
  type Shadow,
  type ShapeGeom,
  rgbaCss,
} from '@ordo/domain';

import { type PictureAdjust, adjustPixels } from './picture-adjust.ts';
import {
  CLAMP,
  clampAdjust,
  clampBox,
  clampCrop,
  clampGeom,
  clampReflection,
  clampShadow,
  num,
} from './clamp.ts';
import type { Ctx2D } from './ctx.ts';
import { digest } from './digest.ts';
import {
  BLUR_MAX_REDUCTION,
  STACK_BLUR_SIGMA,
  countEffectWork,
  markOpaque,
  multiplySoftMask,
  pictureSoftMask,
  shadowSkipOn,
} from './effects.ts';
import { GEOM_CLIP_RULE, geomFillPath2D } from './geom/draw.ts';
import { geomPending, storedGeometry } from './geom/stored.ts';

/**
 * Pictures prepared at their displayed device size (design/27 §7.1 "Decode target").
 *
 * Drawing a picture at any size other than its bitmap's makes Chromium's rasterizer resample it on every
 * draw, and a picture that kept an embedded colour profile is converted to sRGB on every draw as well: a
 * full-slide photo costs 4-5 ms at 1920 and 17-23 ms at 3840 that way (46 ms with a profile), against
 * 0.7 and 2.7 ms for a 1:1 copy. So the decoders (the output's asset worker, the fidelity harness) resample
 * the visible part of each picture once into an sRGB bitmap covering the box's device rectangle in whole
 * pixels, upscaling included, and the drawers copy it 1:1 there. Only the part of the box on the canvas
 * (the logical 1920x1080 frame at the drawing scale) is prepared, so a prepared bitmap is never larger
 * than the output, however far a picture overflows the slide.
 *
 * The bitmap is the device size even where that enlarges the source (a small tile stretched over the
 * slide), not min(native, device): enlarging on every draw is what costs the 4-5 ms per full-slide picture
 * above. The decoders bound the bytes per cue instead and draw the source when a prepared bitmap would not
 * fit (`apps/output` pictures.ts).
 *
 * Inside the bitmap the picture keeps its exact sub-pixel position and size, so it lands where the source
 * path puts it. Rounding the box to whole pixels (as LibreOffice's `DrawTransformedBitmapEx` does, after
 * quantising positions to 1/100 mm) was measured too: moving pictures by up to half a pixel lowered 141 of
 * the 924 slides of worship shard 0 against LibreOffice, by up to 0.024 SSIM, against 24 slides by at
 * most 0.005 with the exact position.
 *
 * A rotated picture and one with round corners keep being drawn from the source through the transform and
 * the clip path (`drawImageFit`).
 *
 * A picture's soft edge (`ImageObject.softEdge`) is part of what is prepared too: a post step of its own
 * (`SOFT_EDGE_STEP`, after the registered ones) multiplies the finished pixels by the picture's silhouette
 * eroded and blurred as a shape's soft edge is (`effects.ts` `pictureSoftMask`), so a feathered picture is copied
 * 1:1 and prepared in bands like any other. Its shadow is not: it is an effect layer drawn under the picture
 * (`picture-effects.ts`), so the same prepared bitmap serves the picture with and without one.
 *
 * A picture's mask and flips (design/27 §3.1 `ImageObject.mask`, `flipH`, `flipV`) are part of what is
 * prepared: the bitmap holds the picture mirrored about the box's centre and cut to the mask's filled paths
 * (their union, `geomFillPath2D`) by an anti-aliased fill, not a clip (a 2D clip on an OffscreenCanvas is not
 * anti-aliased in Chromium), so a masked picture is copied 1:1 like any other, rotated ones included (their
 * bitmap covers the turned box's bounds; a slide of four large turned photos in masks drew in 297 ms at 4K
 * from the source, each through a frame-sized sprite). The mask is evaluated at the logical box (a resized
 * picture keeps its corners) and scaled to the device box.
 *
 * The pipeline's seams (M9; design/27 M9 render-seams), each empty until a track registers into it, so with
 * none registered every picture is prepared and drawn exactly as before:
 * - source steps (`registerPictureSource`): a picture that is not a canvas image (`PictureSource`: a
 *   `VectorPicture`, the metafiles' vector player) is drawn by the step that accepts it wherever a canvas
 *   image is drawn with `drawImage`, at the device size it lands at, so it stays sharp;
 * - target extensions (`registerPictureTarget`): what else a target's pixels depend on (the 3-D look of a
 *   front-camera picture) widens its key, and an extension may refuse to prepare a picture (it is then drawn
 *   from its source);
 * - post steps (`registerPicturePost`): after a target is painted and cut to its mask, before the bitmap is
 *   taken, in a step of their own (the rim of a front-camera picture).
 */

export type PictureFit = 'contain' | 'cover' | 'stretch';

/**
 * A picture a canvas cannot draw by itself (M9 vector pictures): the source step that accepts it draws it
 * (`registerPictureSource`). Its own size is `width` x `height`; `bytes` is what it holds, for the decoders'
 * budgets; `close` releases it, as an ImageBitmap's does.
 */
export interface VectorPicture {
  readonly kind: 'vector';
  readonly width: number;
  readonly height: number;
  readonly bytes: number;
  close(): void;
}

/** What a decoder hands the drawers: a canvas image (a bitmap, an image, a video frame) or a vector picture. */
export type PictureSource = CanvasImageSource | VectorPicture;

/** Whether a picture is a vector picture (a source step draws it), not a canvas image. */
export function isVectorPicture(img: unknown): img is VectorPicture {
  return typeof img === 'object' && img !== null && (img as { kind?: unknown }).kind === 'vector';
}

/**
 * Draws pictures a canvas cannot: the rectangle (sx, sy, sw, sh) of `src` (its own pixels) onto the
 * rectangle (dx, dy, dw, dh) of `ctx` under its transform and state, as the 9-argument `drawImage` would.
 */
export interface PictureSourceStep {
  readonly name: string;
  accepts(src: PictureSource): boolean;
  draw(
    ctx: Ctx2D,
    src: PictureSource,
    sx: number,
    sy: number,
    sw: number,
    sh: number,
    dx: number,
    dy: number,
    dw: number,
    dh: number,
  ): void;
}

/**
 * Widens a target with what else its pixels depend on: a key part (appended to the target's key, so the
 * decoders cache it apart) and data for the post steps (`PictureTarget.ext[name]`); `false` refuses to
 * prepare the picture (it is drawn from its source); undefined adds nothing.
 */
export interface PictureTargetExtension {
  readonly name: string;
  extend(o: PictureDraw, t: Readonly<PictureTarget>): { key: string; data?: unknown } | false | undefined;
}

/**
 * Changes a prepared picture's pixels after they are painted and cut to the mask, before the bitmap is taken
 * (`ctx` is the bitmap's canvas, untransformed, its state saved around the call).
 */
export interface PicturePostStep {
  readonly name: string;
  applies(t: PictureTarget): boolean;
  run(ctx: Ctx2D, t: PictureTarget, src: PictureSource): void;
  /**
   * The step in bands (optional), for a target prepared in bands: makes what every band needs (in a step of
   * its own) and returns what draws one band of whole rows, `y` to `y + rows` (`ctx` clipped to them, its
   * state saved around each call), called once per band in steps of their own; the bands must give the
   * pixels `run` gives. Undefined: nothing to do. Without it the step runs whole, in one step.
   */
  bands?(
    ctx: Ctx2D,
    t: PictureTarget,
    src: PictureSource,
  ): ((ctx: Ctx2D, y: number, rows: number) => void) | undefined;
}

const sourceSteps: PictureSourceStep[] = [];
const targetExtensions: PictureTargetExtension[] = [];
const postSteps: PicturePostStep[] = [];

/** Add `x` to `list` (one per name: a later one replaces it); returns its removal. */
function register<T extends { readonly name: string }>(list: T[], x: T): () => void {
  const at = list.findIndex((y) => y.name === x.name);
  if (at >= 0) list[at] = x;
  else list.push(x);
  return () => {
    const i = list.indexOf(x);
    if (i >= 0) list.splice(i, 1);
  };
}

/** Register a source step (the vector player); returns its unregistration. */
export function registerPictureSource(step: PictureSourceStep): () => void {
  return register(sourceSteps, step);
}

/** Register a target extension (the 3-D look of a picture); returns its unregistration. */
export function registerPictureTarget(ext: PictureTargetExtension): () => void {
  return register(targetExtensions, ext);
}

/** Register a post step (the rim of a front-camera picture); returns its unregistration. */
export function registerPicturePost(step: PicturePostStep): () => void {
  return register(postSteps, step);
}

/** Whether a target extension or post step is registered (a picture's 3-D look may then reach past its box). */
export function pictureLooksRegistered(): boolean {
  return targetExtensions.length > 0 || postSteps.length > 0;
}

/**
 * `ctx.drawImage(img, sx, sy, sw, sh, dx, dy, dw, dh)` for any picture: a canvas image directly, a vector
 * picture through the source step that accepts it (nothing when none does).
 */
export function drawPictureSource(
  ctx: Ctx2D,
  img: PictureSource,
  sx: number,
  sy: number,
  sw: number,
  sh: number,
  dx: number,
  dy: number,
  dw: number,
  dh: number,
): void {
  if (!isVectorPicture(img)) {
    ctx.drawImage(img, sx, sy, sw, sh, dx, dy, dw, dh);
    return;
  }
  for (const step of sourceSteps)
    if (step.accepts(img)) {
      step.draw(ctx, img, sx, sy, sw, sh, dx, dy, dw, dh);
      return;
    }
}

/**
 * How a picture is cut and mirrored in its box, and its effects (design/27 §3.1 `ImageObject.mask`, `flipH`,
 * `flipV`, `shadow`, `softEdge`): mirrored about the box's centre before the box's rotation, mask included; a
 * soft edge and a shadow as a shape's (`effects.ts`, `picture-effects.ts`).
 */
export type PictureShape = {
  mask?: ShapeGeom;
  flipH?: boolean;
  flipV?: boolean;
  shadow?: Shadow;
  softEdge?: number;
  /** Brightness and contrast (`ImageObject.adjust`), part of its prepared pixels. */
  adjust?: PictureAdjust;
  /** B5 Part B (`PICTURE_FX_ON`): a shadow cast inside the picture's silhouette, part of its prepared pixels. */
  innerShadow?: Shadow;
  /** B5 Part B (`PICTURE_FX_ON`): a mirror copy below the box, a layer under the picture (`picture-effects.ts`). */
  reflection?: Reflection;
};

/** What a picture's pixels depend on besides its source: an `ImageObject`, or a frame-filling picture. */
export type PictureDraw = { box: Box; fit: PictureFit; crop?: ImageCrop; radius?: number } & PictureShape;

/**
 * The device pixels a picture is prepared for and copied to: the box's device rectangle widened to whole
 * pixels and cut to the canvas (`x`, `y` and the size `w` x `h`), the box relative to them (an overflowing
 * box starts left of or above them), and the fit and crop the pixels are made with.
 */
export type PictureTarget = {
  x: number;
  y: number;
  w: number;
  h: number;
  fit: PictureFit;
  /** The clamped crop (`clampCrop`); undefined when it cuts nothing. */
  crop?: ImageCrop;
  /** The box in the bitmap's pixels: its exact device position less (x, y), and its device size. */
  bx: number;
  by: number;
  bw: number;
  bh: number;
  /**
   * Identifies the prepared pixels for one source: size, offset of the box in them, fit and crop, not the
   * whole-pixel position (the same box moved by whole pixels, inside the canvas, shares them). Decoders key
   * their caches by the file and this.
   */
  key: string;
  /** The clamped mask and flips (absent when there are none), with the logical box size the mask is built at. */
  shape?: PictureShape & { w: number; h: number };
  /**
   * A masked picture's rotation in degrees about the box's centre (bx, by, bw, bh stay the unturned box): the
   * bitmap covers the turned box's bounds and holds the picture turned and cut to its mask.
   */
  rotation?: number;
  /** What the target extensions added (`PictureTargetExtension`), by their names; absent when none did. */
  ext?: Readonly<Record<string, unknown>>;
};

/** Clamped masks and their key digests, by the stored mask object (a slide's pictures are asked for often). */
const masks = new WeakMap<object, { mask: ShapeGeom | undefined; key: string }>();

function maskOf(v: unknown): { mask: ShapeGeom | undefined; key: string } {
  if (!v || typeof v !== 'object') return { mask: undefined, key: '' };
  let hit = masks.get(v);
  if (!hit) {
    const mask = clampGeom(v);
    hit = { mask, key: mask ? digest(JSON.stringify(mask)) : '' };
    masks.set(v, hit);
    if (mask) masks.set(mask, hit);
  }
  return hit;
}

/**
 * The clamped mask, flips, shadow and soft edge of a picture, or undefined when it has none. Its reflection and
 * inner shadow (B5 Part B) only while `fx` (default `PICTURE_FX_ON`): off, the stored fields are not drawn
 * anywhere, as the picture key leaves them out (`@ordo/domain` `drawnPart`), so a picture baked with them never
 * pairs with a plain live draw.
 */
export function pictureShape(o: PictureShape, fx: boolean = PICTURE_FX_ON): PictureShape | undefined {
  const mask = maskOf(o.mask).mask;
  const flipH = o.flipH === true;
  const flipV = o.flipV === true;
  const shadow = o.shadow && typeof o.shadow === 'object' ? clampShadow(o.shadow) : undefined;
  const softEdge = num(o.softEdge, 0, CLAMP.maxEffectPx, 0);
  const innerShadow =
    fx && o.innerShadow && typeof o.innerShadow === 'object' ? clampShadow(o.innerShadow) : undefined;
  const reflection = fx && o.reflection !== undefined ? clampReflection(o.reflection) : undefined;
  const adjust = clampAdjust(o.adjust);
  if (!adjust && !mask && !flipH && !flipV && !shadow && !(softEdge > 0) && !innerShadow && !reflection)
    return undefined;
  const out: PictureShape = {};
  if (mask) out.mask = mask;
  if (flipH) out.flipH = true;
  if (flipV) out.flipV = true;
  if (shadow) out.shadow = shadow;
  if (softEdge > 0) out.softEdge = softEdge;
  if (innerShadow) out.innerShadow = innerShadow;
  if (reflection) out.reflection = reflection;
  if (adjust) out.adjust = adjust;
  return out;
}

/** Whether a picture's effects draw anything: a shadow or inner shadow with some alpha, a soft edge, a reflection. */
export function hasPictureEffects(s: PictureShape | undefined): boolean {
  return (
    !!s &&
    ((!!s.shadow && num(s.shadow.color?.a, 0, 1, 0) > 0) ||
      num(s.softEdge, 0, CLAMP.maxEffectPx, 0) > 0 ||
      (!!s.innerShadow && num(s.innerShadow.color?.a, 0, 1, 0) > 0) ||
      !!s.reflection)
  );
}

const roundMasks = new Map<string, ShapeGeom>();
/** The legacy copies (`legacyCopy` 'effects') of round-cornered pictures that had effects: prepared as their originals. */
const roundKept = new WeakSet<object>();

/**
 * Marks `copy`, a picture's copy without its shadow and soft edge (`geombudget.ts` `legacyCopy` 'effects'), as keeping
 * its original's round-corner mask: a picture with effects and round corners is prepared, cut to its corners
 * (`roundCornerMask`), and its copy past the effect budget is prepared as the very same bitmap (a shadow is no part
 * of the target) instead of drawn from the source through a clip.
 */
export function keepRoundMask(copy: object): void {
  roundKept.add(copy);
}

/**
 * The mask a picture with effects is cut to when it has round corners and no mask: the 'roundRect' preset
 * with the corner `radius` (capped at half the shorter side), the very geometry a shape with that radius
 * draws (`geom/built.ts` `legacyGeometry`). So its soft edge erodes its round corners, its shadow follows
 * them, it is prepared (anti-aliased, 1:1, in bands) and a ProPresenter shape and picture with the same
 * corner look alike. Undefined for anything else: a picture without effects keeps its clip.
 */
export function roundCornerMask(
  radius: number | undefined,
  w: number,
  h: number,
  s: PictureShape | undefined,
): ShapeGeom | undefined {
  if (!s || s.mask || !hasPictureEffects(s)) return undefined;
  return roundMaskOf(radius, w, h);
}

/** The 'roundRect' mask of `radius` in a `w` x `h` box (`roundCornerMask`), undefined for square corners. */
function roundMaskOf(radius: number | undefined, w: number, h: number): ShapeGeom | undefined {
  const ss = Math.min(w, h);
  const r = num(radius, 0, CLAMP.maxRadius, 0);
  if (!(r > 0 && ss > 0)) return undefined;
  const adj = Math.round((Math.min(r, ss / 2) / ss) * 100_000);
  const key = String(adj);
  let mask = roundMasks.get(key);
  if (!mask) {
    mask = { preset: 'roundRect', adj: [['adj', adj]] };
    if (roundMasks.size >= 256) roundMasks.clear();
    roundMasks.set(key, mask);
  }
  return mask;
}

/**
 * The key part of a picture's mask and flips; a mask whose geometry file is not read yet is told apart, so
 * the picture prepared with its fallback is not taken for the one cut to the file's paths.
 */
function shapeKey(s: PictureShape): string {
  const mask = s.mask ? `m${maskOf(s.mask).key}${geomPending(s.mask) ? '?' : ''}` : '';
  return ` ${s.flipH ? 'h' : ''}${s.flipV ? 'v' : ''}${mask}`;
}

/** The largest picture prepared (16 MP, design/27 §7.1); a larger box is drawn from the source as before. */
export const MAX_PREPARED_PIXELS = 16_000_000;

/** The fit `drawImageFit` applies for a value: 'stretch', 'contain', else 'cover'. */
export function pictureFit(fit: unknown): PictureFit {
  return fit === 'stretch' || fit === 'contain' ? fit : 'cover';
}

/**
 * The device pixels a picture is prepared for at `scale` (device px per logical px): undefined for a rotated
 * box, round corners (a clip path), an empty box, one entirely off the canvas or one over
 * `MAX_PREPARED_PIXELS`. Those are drawn from the source as before. A masked picture is prepared with round
 * corners (the mask replaces them) and rotated (the bitmap covers the turned box's bounds). Edges within
 * 1e-6 px of a pixel boundary are taken as on it, so float noise never widens a box by a pixel.
 *
 * The registered target extensions see every picture, effects or not; then a soft edge is added to what the
 * target says (its key and `shape.softEdge`: `SOFT_EDGE_STEP` feathers the finished pixels). A shadow is not
 * part of the target (it is drawn under the picture), so a shadowed picture shares its prepared bitmap.
 */
export function pictureTarget(
  o: PictureDraw,
  scale: number,
  fx: boolean = PICTURE_FX_ON,
): PictureTarget | undefined {
  if (!(Number.isFinite(scale) && scale > 0)) return undefined;
  const box = clampBox(o.box);
  let effected = pictureShape(o, fx);
  // Round corners with effects are cut as a mask is (`roundCornerMask`), so such a picture is prepared too; so is
  // its copy without them (`keepRoundMask`).
  const round =
    roundCornerMask(o.radius, box.w, box.h, effected) ??
    (roundKept.has(o) && !effected?.mask ? roundMaskOf(o.radius, box.w, box.h) : undefined);
  if (round) effected = { ...effected, mask: maskOf(round).mask ?? round };
  const softEdge = effected?.softEdge ?? 0;
  const inner = effected?.innerShadow && effected.innerShadow.color.a > 0 ? effected.innerShadow : undefined;
  const shape =
    effected && (effected.mask || effected.flipH || effected.flipV) ? cutAndMirror(effected) : undefined;
  // A rotated picture is prepared only with a mask, which cuts it (anti-aliased) wherever the box turns.
  if (box.rotation && !shape?.mask) return undefined;
  if (!shape?.mask && num(o.radius, 0, CLAMP.maxRadius, 0) > 0) return undefined;
  const snap = (v: number) => (Math.abs(v - Math.round(v)) < 1e-6 ? Math.round(v) : v);
  const x0 = snap(box.x * scale);
  const y0 = snap(box.y * scale);
  const x1 = snap((box.x + box.w) * scale);
  const y1 = snap((box.y + box.h) * scale);
  // The device rect the picture covers: the box's, or the bounds of the turned box.
  let ax0 = x0;
  let ay0 = y0;
  let ax1 = x1;
  let ay1 = y1;
  if (box.rotation) {
    const th = (box.rotation * Math.PI) / 180;
    const hw = ((x1 - x0) * Math.abs(Math.cos(th)) + (y1 - y0) * Math.abs(Math.sin(th))) / 2;
    const hh = ((x1 - x0) * Math.abs(Math.sin(th)) + (y1 - y0) * Math.abs(Math.cos(th))) / 2;
    const cx = (x0 + x1) / 2;
    const cy = (y0 + y1) / 2;
    ax0 = cx - hw;
    ay0 = cy - hh;
    ax1 = cx + hw;
    ay1 = cy + hh;
  }
  // The canvas: the logical frame at this scale, in whole pixels.
  const cw = Math.ceil(snap(LOGICAL_WIDTH * scale));
  const ch = Math.ceil(snap(LOGICAL_HEIGHT * scale));
  const x = Math.max(0, Math.floor(ax0));
  const y = Math.max(0, Math.floor(ay0));
  const w = Math.min(cw, Math.ceil(ax1)) - x;
  const h = Math.min(ch, Math.ceil(ay1)) - y;
  if (!(w >= 1 && h >= 1 && x1 > x0 && y1 > y0) || w * h > MAX_PREPARED_PIXELS) return undefined;
  const bx = x0 - x;
  const by = y0 - y;
  const bw = x1 - x0;
  const bh = y1 - y0;
  const fit = pictureFit(o.fit);
  const crop = clampCrop(o.crop);
  const turn = box.rotation ? ` r${box.rotation}` : '';
  const key = `${w}x${h} ${bx} ${by} ${bw} ${bh} ${fit}${crop ? ` ${crop.l} ${crop.t} ${crop.r} ${crop.b}` : ''}${turn}${shape ? shapeKey(shape) : ''}`;
  const t: PictureTarget = { x, y, w, h, fit, bx, by, bw, bh, key };
  if (crop) t.crop = crop;
  if (shape) t.shape = { ...shape, w: box.w, h: box.h };
  if (box.rotation) t.rotation = box.rotation;
  const out = targetExtensions.length ? extended(o, t) : t;
  // The effects after the extensions: an inner shadow is cast inside what they made (`INNER_SHADOW_STEP`), then a
  // soft edge feathers it all (`SOFT_EDGE_STEP`). A reflection is no part of the target: a layer under it.
  const adjust = effected?.adjust;
  if (!out || !(softEdge > 0 || inner || adjust)) return out;
  return {
    ...out,
    key: `${out.key}${adjust ? ` a${adjust.brightness} ${adjust.contrast}` : ''}${inner ? ` i${digest(JSON.stringify(inner))}` : ''}${softEdge > 0 ? ` e${softEdge}` : ''}`,
    shape: {
      ...(out.shape ?? { w: box.w, h: box.h }),
      ...(adjust ? { adjust } : {}),
      ...(inner ? { innerShadow: inner } : {}),
      ...(softEdge > 0 ? { softEdge } : {}),
    },
  };
}

/** A picture's mask and flips alone (what cuts and mirrors its pixels), without its effects. */
function cutAndMirror(s: PictureShape): PictureShape {
  const out: PictureShape = {};
  if (s.mask) out.mask = s.mask;
  if (s.flipH) out.flipH = true;
  if (s.flipV) out.flipV = true;
  return out;
}

/**
 * The silhouette of a picture in its box (logical px, 0..w x 0..h, before its flips): the union of its
 * mask's filled paths (nonzero), else the box with its round corners (`radius`, the canvas's `roundRect`
 * clamp: at most half the shorter side), else the box. What its soft edge erodes and an isolated draw cuts it
 * to (`picture-effects.ts`). Undefined where there is no Path2D (Node).
 */
export function pictureSilhouette(
  w: number,
  h: number,
  mask: ShapeGeom | undefined,
  radius = 0,
): Path2D | undefined {
  if (typeof Path2D === 'undefined') return undefined;
  if (mask) {
    const built = storedGeometry(mask, w, h);
    if (built) return geomFillPath2D(built);
  }
  const p = new Path2D();
  const r = Math.min(Math.max(0, Number.isFinite(radius) ? radius : 0), w / 2, h / 2);
  if (r > 0 && typeof (p as { roundRect?: unknown }).roundRect === 'function') p.roundRect(0, 0, w, h, r);
  else if (r > 0) {
    p.moveTo(r, 0);
    p.arcTo(w, 0, w, h, r);
    p.arcTo(w, h, 0, h, r);
    p.arcTo(0, h, 0, 0, r);
    p.arcTo(0, 0, w, 0, r);
    p.closePath();
  } else p.rect(0, 0, w, h);
  return p;
}

/**
 * A prepared picture's soft edge (design/27 §3.1 `ImageObject.softEdge`; the brief of picture effects in
 * design/20 "ProPresenter"): the finished pixels, turned and mirrored as the target says, multiplied by the
 * picture's silhouette (its mask, else its box) eroded by the soft edge and blurred by it, as a shape's soft
 * edge is (`effects.ts` `pictureSoftMask`: Canvas shadows, no `ctx.filter`, so WebKit feathers too). Runs
 * after the registered post steps. In bands for a target prepared in bands: the mask (at most a megapixel,
 * reduced) in a step of its own, then the multiply one band of rows a step (at 4K a full-frame multiply was
 * 50-90 ms as one task on a loaded 4-core container), the same pixels as one multiply.
 */
export const SOFT_EDGE_STEP: PicturePostStep = {
  name: 'softEdge',
  applies: (t) => (t.shape?.softEdge ?? 0) > 0,
  run(ctx, t) {
    softEdgeBands(ctx, t)?.(ctx, 0, t.h);
  },
  bands: (ctx, t) => softEdgeBands(ctx, t),
};

/** `SOFT_EDGE_STEP`'s mask, made for `ctx` (the prepared canvas), and what multiplies a band of it by it. */
function softEdgeBands(
  ctx: Ctx2D,
  t: PictureTarget,
): ((ctx: Ctx2D, y: number, rows: number) => void) | undefined {
  const sh = t.shape;
  const e = sh?.softEdge ?? 0;
  if (!sh || !(e > 0) || !(t.bw > 0 && t.bh > 0)) return undefined;
  if (!('canvas' in ctx) || typeof OffscreenCanvas === 'undefined') return undefined;
  const c = ctx as OffscreenCanvasRenderingContext2D;
  const lw = sh.w > 0 ? sh.w : t.bw;
  const lh = sh.h > 0 ? sh.h : t.bh;
  c.save();
  if (t.rotation) {
    const cx = t.bx + t.bw / 2;
    const cy = t.by + t.bh / 2;
    c.translate(cx, cy);
    c.rotate((t.rotation * Math.PI) / 180);
    c.translate(-cx, -cy);
  }
  placeShape(c, t.bx, t.by, t.bw, t.bh, sh);
  const fill = pictureSilhouette(lw, lh, sh.mask);
  const mask = fill ? pictureSoftMask(c, fill, e, t.bw / lw) : undefined;
  c.restore();
  return mask ? (into) => multiplySoftMask(into as OffscreenCanvasRenderingContext2D, mask) : undefined;
}

/** A prepared picture's brightness and contrast (`picture-adjust.ts`), before its effects; whole rows a band. */
export const ADJUST_STEP: PicturePostStep = {
  name: 'adjust',
  applies: (t) => !!t.shape?.adjust,
  run(ctx, t) {
    if (t.shape?.adjust) adjustPixels(ctx, t.w, 0, t.h, t.shape.adjust);
  },
  bands: (_ctx, t) => {
    const a = t.shape?.adjust;
    return a ? (into, y, rows) => adjustPixels(into, t.w, y, rows, a) : undefined;
  },
};

/**
 * A prepared picture's inner shadow (B5 Part B, `ImageObject.innerShadow`, PowerPoint's `a:innerShdw`): the
 * shadow a frame around the picture's silhouette (its mask, else its box) casts inside it, offset by (dx, dy) and
 * blurred by σ = blur/√6 (a Canvas shadow: no `ctx.filter`), painted 'source-atop' over the finished pixels before
 * the soft edge. One band of rows a step for a target prepared in bands, each band on a layer of its own rows (on
 * the reduced grid `paintInnerShadow` keeps, so the bands give the one-step bitmap byte for byte).
 */
export const INNER_SHADOW_STEP: PicturePostStep = {
  name: 'innerShadow',
  applies: (t) => !!t.shape?.innerShadow && t.shape.innerShadow.color.a > 0,
  run(ctx, t) {
    innerShadowBands(ctx, t)?.(ctx, 0, t.h);
  },
  bands: (ctx, t) => innerShadowBands(ctx, t),
};

function innerShadowBands(
  _ctx: Ctx2D,
  t: PictureTarget,
): ((ctx: Ctx2D, y: number, rows: number) => void) | undefined {
  const sh = t.shape;
  const inner = sh?.innerShadow;
  if (!sh || !inner || !(t.bw > 0 && t.bh > 0)) return undefined;
  const lw = sh.w > 0 ? sh.w : t.bw;
  const lh = sh.h > 0 ? sh.h : t.bh;
  const fill = pictureSilhouette(lw, lh, sh.mask);
  if (!fill) return undefined;
  // Box space on a layer whose row 0 is the target's row `top`: turned about the box's centre, then the flips.
  const place = (c: Ctx2D, top: number) => {
    c.translate(0, -top);
    if (t.rotation) {
      const cx = t.bx + t.bw / 2;
      const cy = t.by + t.bh / 2;
      c.translate(cx, cy);
      c.rotate((t.rotation * Math.PI) / 180);
      c.translate(-cx, -cy);
    }
    placeShape(c, t.bx, t.by, t.bw, t.bh, sh);
  };
  return (into, y, rows) => paintInnerShadow(into, t.w, y, rows, place, fill, lw, lh, inner, t.bw / lw);
}

/**
 * Paints `sh` inside `fill` (box space, `lw` x `lh`) atop what `into` holds (the picture alone, cut to its
 * silhouette), over its device rows y..y+rows of `width` px. `place(c, top)` maps box space onto a layer whose row 0
 * is `into`'s row `top`; `device` is device px per logical px. Nothing without OffscreenCanvas.
 *
 * A frame around the silhouette casts the shadow on a layer reduced k = ⌊σ/2⌋ times (1 below σ = 4 device px, at
 * most `BLUR_MAX_REDUCTION`, as `effects.ts` blurs a shadow's layer) and enlarged bilinear: its rows lie on one grid
 * of k-row steps from `into`'s row 0, with two rows past the band each way, so a band draws the rows the whole would
 * (a 4K full-frame band on a full-resolution layer blurred 3σ of rows past the band each time: a masked picture's 16
 * bands took 21-24 ms each). The frame is drawn off the layer and only its shadow lands on it (shifted back by the
 * shadow's offset), and 'source-atop' keeps it to the picture's pixels.
 */
export function paintInnerShadow(
  into: Ctx2D,
  width: number,
  y: number,
  rows: number,
  place: (c: Ctx2D, top: number) => void,
  fill: Path2D,
  lw: number,
  lh: number,
  sh: Shadow,
  device: number,
): void {
  if (typeof OffscreenCanvas === 'undefined' || !(sh.color.a > 0) || !(width >= 1 && rows >= 1)) return;
  const pad = Math.abs(sh.dx) + Math.abs(sh.dy) + 3 * sh.blur + 8;
  const frame = new Path2D();
  frame.rect(-pad, -pad, lw + 2 * pad, lh + 2 * pad);
  frame.addPath(fill);
  const sigma = sh.blur * STACK_BLUR_SIGMA * device;
  const k = Math.max(1, Math.min(BLUR_MAX_REDUCTION, Math.floor(sigma / 2)));
  const r0 = Math.floor(y / k) - 2;
  const r1 = Math.ceil((y + rows) / k) + 2;
  const top = r0 * k;
  const rw = Math.ceil(width / k) + 2;
  const rh = r1 - r0;
  // CPU-backed, as `into` (a prepared target, an effect sprite) and every effect sprite (`effects.ts`): a GPU-backed
  // layer drawn into a CPU-backed canvas is read back from the GPU process, its blur run there first (on a software
  // GPU, SwiftShader, 300-750 ms for one editor update of a full-slide picture).
  const layer = new OffscreenCanvas(rw, rh).getContext('2d', { willReadFrequently: true });
  if (!layer) return;
  countEffectWork(rw * rh, k > 1);
  layer.save();
  layer.scale(1 / k, 1 / k);
  place(layer, top);
  const m = layer.getTransform();
  // The frame's right edge on the layer: shifted left past it, the frame lies off the layer.
  let right = Number.NEGATIVE_INFINITY;
  for (const [fx, fy] of [
    [-pad, -pad],
    [lw + pad, -pad],
    [-pad, lh + pad],
    [lw + pad, lh + pad],
  ] as const)
    right = Math.max(right, m.a * fx + m.c * fy + m.e);
  const shift = Math.ceil(Math.max(0, right)) + 1;
  if (!Number.isFinite(shift)) {
    layer.restore();
    return;
  }
  layer.setTransform(m.a, m.b, m.c, m.d, m.e - shift, m.f);
  layer.shadowColor = rgbaCss(sh.color);
  // A Canvas shadow's blur is 2σ and its offset is in the layer's px (neither transformed).
  layer.shadowBlur = (2 * sigma) / k;
  layer.shadowOffsetX = (sh.dx * device) / k + shift;
  layer.shadowOffsetY = (sh.dy * device) / k;
  layer.fillStyle = '#000';
  layer.fill(frame, 'evenodd');
  layer.restore();
  into.save();
  into.setTransform(1, 0, 0, 1, 0, 0);
  into.globalCompositeOperation = 'source-atop';
  into.imageSmoothingEnabled = true;
  into.imageSmoothingQuality = 'low';
  into.drawImage(layer.canvas, 0, top, rw * k, rh * k);
  into.restore();
}

/** `t` with what the registered target extensions add, or undefined when one refuses it. */
function extended(o: PictureDraw, t: PictureTarget): PictureTarget | undefined {
  let key = t.key;
  let ext: Record<string, unknown> | undefined;
  for (const e of targetExtensions) {
    const r = e.extend(o, t);
    if (r === false) return undefined;
    if (!r) continue;
    key += ` ${e.name}:${r.key}`;
    if (r.data !== undefined) (ext ??= {})[e.name] = r.data;
  }
  return key === t.key && !ext ? t : { ...t, key, ...(ext ? { ext } : {}) };
}

/**
 * Maps a picture's box (0..w, 0..h, the logical box) onto device px (bx, by, bw, bh) of `ctx`, mirrored about
 * the box's centre as `shape` says.
 */
function placeShape(
  ctx: Ctx2D,
  bx: number,
  by: number,
  bw: number,
  bh: number,
  shape: PictureShape & { w: number; h: number },
): void {
  ctx.translate(bx + bw / 2, by + bh / 2);
  ctx.scale(shape.flipH ? -1 : 1, shape.flipV ? -1 : 1);
  ctx.translate(-bw / 2, -bh / 2);
  if (shape.w > 0 && shape.h > 0) ctx.scale(bw / shape.w, bh / shape.h);
}

/**
 * Paints a picture as `paintPicture` does, mirrored and cut to its mask as `shape` says (box: device px
 * bx, by, bw, bh; the mask built at the logical box `shape.w` x `shape.h`). The cut is a 'destination-in'
 * fill of the mask, so `ctx` must hold nothing else under the picture (a sprite or a prepared bitmap).
 * `from`: `img` holds only part of the picture (`PictureFrom`, a crop-aware decode).
 */
export function paintShapedPicture(
  ctx: Ctx2D,
  img: PictureSource,
  bx: number,
  by: number,
  bw: number,
  bh: number,
  fit: PictureFit,
  c: ImageCrop | undefined,
  shape: PictureShape & { w: number; h: number },
  from?: PictureFrom,
  cut = true,
): void {
  ctx.save();
  placeShape(ctx, bx, by, bw, bh, shape);
  const lw = shape.w > 0 ? shape.w : bw;
  const lh = shape.h > 0 ? shape.h : bh;
  if (from) paintPictureFrom(ctx, img, from, 0, 0, lw, lh, fit, c);
  else paintPicture(ctx, img, 0, 0, lw, lh, fit, c);
  if (cut) cutToMask(ctx, lw, lh, shape);
  ctx.restore();
}

/**
 * The 'destination-in' fill of a picture's mask (its filled paths' union at the logical box `lw` x `lh`),
 * in box space as `placeShape` maps it: what `paintShapedPicture` cuts with. Chromium anti-aliases this fill
 * differently under a clip, so a prepared bitmap is cut once, unclipped, as the source path cuts its sprite.
 */
function cutToMask(ctx: Ctx2D, lw: number, lh: number, shape: PictureShape): void {
  const built = shape.mask ? storedGeometry(shape.mask, lw, lh) : undefined;
  if (!built) return;
  ctx.globalCompositeOperation = 'destination-in';
  ctx.fillStyle = '#000';
  ctx.fill(geomFillPath2D(built), GEOM_CLIP_RULE);
}

/** Bitmaps `preparePicture` made: the key of the target each was made for, and its source's size. */
const prepared = new WeakMap<object, { key: string; w: number; h: number }>();

/** The target key a bitmap was prepared for (`preparePicture`), else undefined: a source. */
export function preparedKey(img: PictureSource): string | undefined {
  return typeof img === 'object' && img !== null ? prepared.get(img)?.key : undefined;
}

/** A picture's own pixel size (an image's, a bitmap's, a video's or a vector picture's), 0 when it has none. */
function ownSize(img: PictureSource): [number, number] {
  return [
    (img as { width?: number }).width || (img as HTMLVideoElement).videoWidth || 0,
    (img as { height?: number }).height || (img as HTMLVideoElement).videoHeight || 0,
  ];
}

/**
 * The size a picture is fitted with, as `paintPicture` fits it from its source: for a bitmap
 * `preparePicture` made, which holds only what one box shows at that box's device size, the size of the
 * source it was made from; for any other picture its own. What the video plane fits a clip of unknown size
 * with (the poster's size, design/27 §7.2), whichever of the two the image lookup hands back. Raw numbers:
 * 0 (or whatever the image says) when it has none; callers clamp.
 */
export function sourceSize(img: PictureSource): [number, number] {
  const p = typeof img === 'object' && img !== null ? prepared.get(img) : undefined;
  return p ? [p.w, p.h] : ownSize(img);
}

/**
 * Where a decoded bitmap's pixels lie in the picture it was decoded from (design/27 §7.5 crop-aware decode):
 * the bitmap holds the rectangle (`x`, `y`, `w`, `h`) of an `iw` x `ih` picture, all in the picture's own
 * pixels, resampled to the bitmap's size. A decoder that decodes only the visible crop of a large photo at
 * about its displayed size (a JPEG at 1/8 to 4/8 of its size, `apps/output` decode.ts) hands this on, and the
 * picture is laid out as if the whole picture had been decoded: crop shares, fit and the source's size refer
 * to the picture, not the bitmap.
 */
export type PictureFrom = { iw: number; ih: number; x: number; y: number; w: number; h: number };

/**
 * Device pixels a preparation draws per step (`preparePictureSteps`): 512 Ki-pixels, so a full 1080p target is
 * four steps and a 4K one sixteen. Measured in headless Chromium 153 (software canvas, a loaded 4-core container): a
 * 24 MP photo prepared for a full 4K frame took 70-150 ms as one task, and 14-50 ms per quarter. The B1 slice cap
 * (Q128 a, O1): with 2 Mi-pixels a full 1080p target was one step, named by a labelled run on 2 CPUs
 * as the asset worker's long prepare slice ('picture-first', up to 62.5 ms); at 512 Ki-pixels no picture slice was a
 * job's longest over 24.7 ms (B1 AB2 measurement, ADR 0017). Bands are the one pass byte for byte, masked,
 * mirrored and cropped pictures included (asset.lanes.browser.test.ts), so the pixels are those of before.
 */
export const PREPARE_STEP_PIXELS = 1 << 19;

/**
 * Device pixels a step of a TURNED picture (`rotation`): 2 Mi-pixels, the bands of before the slice cap. Chromium
 * anti-aliases a turned picture's own edge differently under a band's clip (a few levels on a few edge pixels), so
 * smaller bands would move its pixels, and those of every picture made with it.
 */
export const TURNED_STEP_PIXELS = 1 << 21;

/**
 * Resample the part of `src` that `t` shows into a new sRGB bitmap of exactly `t.w` x `t.h` (colour profile
 * applied once), laid out and clipped as `drawImageFit` lays the source out in the box: transparent where
 * the fit or a negative crop share leaves the box uncovered, edge pixels the box covers in part blended as
 * the source path blends them. Undefined when no 2D context can be had; the caller then draws the source.
 * `from`: `src` holds only part of the picture, or holds it at another size (`PictureFrom`).
 *
 * Smoothing is 'medium' (bilinear, mipmapped when reducing), the closest Chromium has to LibreOffice's bitmap
 * scaling (bilinear when enlarging, area-averaging when reducing): over the sermon decks and worship shard 0
 * it scored higher than 'high' on 58 slides and lower on 3 (by at most 0.0007), and above 'low' in the mean.
 * The canvas is CPU-backed (`willReadFrequently`) like the asset worker's surface, so drawing the bitmap
 * there never reads a texture back.
 */
export function preparePicture(
  src: PictureSource,
  t: PictureTarget,
  from?: PictureFrom,
): ImageBitmap | undefined {
  const steps = preparePictureSteps(src, t, from, Number.POSITIVE_INFINITY);
  for (;;) {
    const r = steps.next();
    if (r.done) return r.value;
  }
}

/** FX1: whether every pixel of rows `y` to `y + h` of the canvas behind `ctx` is fully opaque (one read of them). */
function allOpaque(ctx: OffscreenCanvasRenderingContext2D, y: number, w: number, h: number): boolean {
  try {
    const d = ctx.getImageData(0, y, w, h).data;
    for (let i = 3; i < d.length; i += 4) if (d[i] !== 255) return false;
    return true;
  } catch {
    return false;
  }
}

/**
 * `preparePicture` in steps: each `next()` draws one band of at most `stepPixels` device pixels (whole rows)
 * and the last one also takes the bitmap, so the asset worker's raster lanes can let a props job run between
 * two bands of a large picture (design/27 §7.5). The bands are clipped at whole rows, and a masked picture is
 * cut by its mask once, in a step of its own after the last band and without a clip (Chromium anti-aliases
 * the cut differently under one), so the bitmap is the one `preparePicture` makes, byte for byte
 * (`asset.lanes.browser.test.ts`). Abandoning the generator drops the canvas. `opaqueScan` false: FX1's opaque read
 * is not made (no pixel changes: the bitmap is the same, only not marked opaque).
 */
export function* preparePictureSteps(
  src: PictureSource,
  t: PictureTarget,
  from?: PictureFrom,
  stepPixels = t.rotation ? TURNED_STEP_PIXELS : PREPARE_STEP_PIXELS,
  opaqueScan = true,
): Generator<void, ImageBitmap | undefined, void> {
  if (typeof OffscreenCanvas === 'undefined') return undefined;
  const canvas = new OffscreenCanvas(t.w, t.h);
  const ctx = canvas.getContext('2d', { willReadFrequently: true, colorSpace: 'srgb' });
  if (!ctx) return undefined;
  ctx.imageSmoothingEnabled = true;
  ctx.imageSmoothingQuality = 'medium';
  const rows = Math.max(1, Math.floor(stepPixels / t.w));
  if (rows >= t.h) paintTarget(ctx, src, t, from);
  else {
    for (let y = 0; y < t.h; y += rows) {
      if (y > 0) yield settle(ctx);
      ctx.save();
      paintTarget(ctx, src, t, from, { y, rows: Math.min(rows, t.h - y) });
      ctx.restore();
    }
    if (t.shape?.mask) {
      yield settle(ctx);
      ctx.save();
      paintTarget(ctx, src, t, from, 'cut');
      ctx.restore();
    }
  }
  // Post steps (none registered by default), then the soft edge, over the finished pixels: in a step of their
  // own, or for a target drawn in bands each in steps of its own (one band a step where it has bands).
  const post = postSteps.length ? postSteps.filter((p) => p.applies(t)) : [];
  if (ADJUST_STEP.applies(t)) post.push(ADJUST_STEP);
  if (INNER_SHADOW_STEP.applies(t)) post.push(INNER_SHADOW_STEP);
  if (SOFT_EDGE_STEP.applies(t)) post.push(SOFT_EDGE_STEP);
  if (post.length && rows >= t.h) {
    yield settle(ctx);
    for (const p of post) {
      ctx.save();
      p.run(ctx, t, src);
      ctx.restore();
    }
  } else {
    // Prepared in bands: each post step in a step of its own, one with bands one band a step.
    for (const p of post) {
      yield settle(ctx);
      if (!p.bands) {
        ctx.save();
        p.run(ctx, t, src);
        ctx.restore();
        continue;
      }
      ctx.save();
      const band = p.bands(ctx, t, src);
      ctx.restore();
      if (!band) continue;
      for (let y = 0; y < t.h; y += rows) {
        yield settle(ctx);
        const n = Math.min(rows, t.h - y);
        ctx.save();
        ctx.beginPath();
        ctx.rect(0, y, t.w, n);
        ctx.clip();
        band(ctx, y, n);
        ctx.restore();
      }
    }
  }
  // FX1 (`SHADOW_SKIP_OPAQUE_ON`): the finished pixels read once, here, for whether every one is opaque (a shadow is not
  // part of a target, so every unmasked, unturned target is read while the switch is on); a shadow is then not drawn
  // under the bitmap (`effects.ts` `EffectSource.opaque`). Never read per draw. A target drawn in bands is read a band
  // a step (deepen 2: one read of a 3840 target took about 40 ms, p95 56, on 2 CPUs, past the slice cap), up to the
  // first band with a pixel short of opaque. `opaqueScan` false: not read at all (the prepare worker, whose bitmap is
  // transferred to the asset thread, where the mark, a WeakSet entry of this thread, does not follow it).
  let opaque = opaqueScan && shadowSkipOn() && !t.shape?.mask && !t.rotation;
  if (opaque && rows >= t.h) opaque = allOpaque(ctx, 0, t.w, t.h);
  else if (opaque) {
    for (let y = 0; y < t.h && opaque; y += rows) {
      yield settle(ctx);
      opaque = allOpaque(ctx, y, t.w, Math.min(rows, t.h - y));
    }
  }
  const bmp = canvas.transferToImageBitmap();
  if (opaque) markOpaque(bmp);
  // The canvas let go of now (deepen round 2, d2-MEM): a transferred canvas keeps its backing until the worker's heap
  // collects it, 33 MB at 3840 (the prepare worker, whose heap rarely collects, held several). The bitmap keeps its pixels.
  canvas.width = 0;
  canvas.height = 0;
  const [w, h] = from ? [from.iw, from.ih] : ownSize(src);

  /**
   * Makes the canvas draw what was recorded on it, before a step ends: Chromium records 2D calls and draws them
   * when something reads the pixels, so without it a band recorded cheaply (a soft edge's small mask enlarged
   * over the picture) is drawn in a later step, and the last step (`transferToImageBitmap`) paid for every band
   * at once (a full-frame feather at 4K: 60-120 ms). Reading one pixel back is a copy of four bytes on this
   * CPU-backed canvas (`willReadFrequently`).
   */
  function settle(ctx: OffscreenCanvasRenderingContext2D): void {
    try {
      ctx.getImageData(0, 0, 1, 1);
    } catch {
      // Nothing to read back (a lost context): the step just ends.
    }
  }
  prepared.set(bmp, { key: t.key, w, h });
  return bmp;
}

/**
 * One step of a preparation: the picture clipped to its box (a masked one is not: its mask's cut is its edge),
 * then drawn as the target says: turned with its box and cut to its mask, mirrored, or as it is. `step` is
 * the whole of it (absent), one band of `rows` rows from `y` (clipped to it; a masked picture is not cut
 * yet), or `cut`: a masked picture's cut alone, over the bands drawn.
 */
function paintTarget(
  ctx: Ctx2D,
  src: PictureSource,
  t: PictureTarget,
  from?: PictureFrom,
  step?: { y: number; rows: number } | 'cut',
): void {
  const masked = !!t.shape?.mask;
  if (!masked) {
    ctx.beginPath();
    ctx.rect(t.bx, t.by, t.bw, t.bh);
    ctx.clip();
  }
  if (step && step !== 'cut') {
    ctx.beginPath();
    ctx.rect(0, step.y, t.w, step.rows);
    ctx.clip();
  }
  if (t.shape && masked && t.rotation) {
    const cx = t.bx + t.bw / 2;
    const cy = t.by + t.bh / 2;
    ctx.translate(cx, cy);
    ctx.rotate((t.rotation * Math.PI) / 180);
    ctx.translate(-cx, -cy);
  }
  if (t.shape && step === 'cut') {
    placeShape(ctx, t.bx, t.by, t.bw, t.bh, t.shape);
    cutToMask(ctx, t.shape.w > 0 ? t.shape.w : t.bw, t.shape.h > 0 ? t.shape.h : t.bh, t.shape);
  } else if (t.shape)
    paintShapedPicture(ctx, src, t.bx, t.by, t.bw, t.bh, t.fit, t.crop, t.shape, from, !step || !masked);
  else if (from) paintPictureFrom(ctx, src, from, t.bx, t.by, t.bw, t.bh, t.fit, t.crop);
  else paintPicture(ctx, src, t.bx, t.by, t.bw, t.bh, t.fit, t.crop);
}

/**
 * How `paintPicture` lays a picture of `iw` x `ih` out in the device rectangle (bx, by, bw, bh): the cropped
 * rect in picture pixels (`sx`, `sy`, `sw`, `sh`; it reaches past the picture where a share is negative),
 * where it lands (`dx`, `dy`, `dw`, `dh`), device pixels per picture pixel (`kx`, `ky`) and the part of the
 * picture drawn (`x0`..`x1`, `y0`..`y1`). Undefined when the crop leaves nothing.
 */
export type PictureLayout = {
  sx: number;
  sy: number;
  sw: number;
  sh: number;
  dx: number;
  dy: number;
  dw: number;
  dh: number;
  kx: number;
  ky: number;
  x0: number;
  y0: number;
  x1: number;
  y1: number;
};

export function pictureLayout(
  iw: number,
  ih: number,
  bx: number,
  by: number,
  bw: number,
  bh: number,
  fit: PictureFit,
  c: ImageCrop | undefined,
): PictureLayout | undefined {
  let sx = 0;
  let sy = 0;
  let sw = iw;
  let sh = ih;
  if (c) {
    sx = c.l * iw;
    sy = c.t * ih;
    sw = (1 - c.l - c.r) * iw;
    sh = (1 - c.t - c.b) * ih;
    if (!(sw > 0 && sh > 0)) return undefined;
  }
  let dw = bw;
  let dh = bh;
  if (fit !== 'stretch') {
    const s = fit === 'contain' ? Math.min(bw / sw, bh / sh) : Math.max(bw / sw, bh / sh);
    dw = sw * s;
    dh = sh * s;
  }
  const dx = bx + (bw - dw) / 2;
  const dy = by + (bh - dh) / 2;
  const x0 = Math.max(sx, 0);
  const y0 = Math.max(sy, 0);
  const x1 = Math.min(sx + sw, iw);
  const y1 = Math.min(sy + sh, ih);
  if (!(x1 > x0 && y1 > y0)) return undefined;
  return { sx, sy, sw, sh, dx, dy, dw, dh, kx: dw / sw, ky: dh / sh, x0, y0, x1, y1 };
}

/**
 * The part of an `iw` x `ih` picture that target `t` shows (in the picture's pixels: what lies inside the
 * box and on the canvas), and the device pixels per picture pixel it is shown at (`scale`, the larger of the
 * two axes). Undefined when nothing of it is visible. A mirrored picture shows the part mirrored about the
 * box's centre; a turned one (a masked picture, prepared over the turned box's bounds) is taken to show its
 * whole box.
 */
export function pictureRegion(
  t: PictureTarget,
  iw: number,
  ih: number,
): { x: number; y: number; w: number; h: number; scale: number } | undefined {
  if (!(iw > 0 && ih > 0)) return undefined;
  const l = pictureLayout(iw, ih, t.bx, t.by, t.bw, t.bh, t.fit, t.crop);
  if (!l || !(l.kx > 0 && l.ky > 0) || !Number.isFinite(l.kx) || !Number.isFinite(l.ky)) return undefined;
  // The device window: the box (the clip) on the target's canvas.
  let X0 = t.rotation ? t.bx : Math.max(t.bx, 0);
  let Y0 = t.rotation ? t.by : Math.max(t.by, 0);
  let X1 = t.rotation ? t.bx + t.bw : Math.min(t.bx + t.bw, t.w);
  let Y1 = t.rotation ? t.by + t.bh : Math.min(t.by + t.bh, t.h);
  // Mirrored, the window's part of the box comes from the other side of the picture.
  if (t.shape?.flipH) [X0, X1] = [2 * t.bx + t.bw - X1, 2 * t.bx + t.bw - X0];
  if (t.shape?.flipV) [Y0, Y1] = [2 * t.by + t.bh - Y1, 2 * t.by + t.bh - Y0];
  const x0 = Math.max(l.x0, l.sx + (X0 - l.dx) / l.kx);
  const y0 = Math.max(l.y0, l.sy + (Y0 - l.dy) / l.ky);
  const x1 = Math.min(l.x1, l.sx + (X1 - l.dx) / l.kx);
  const y1 = Math.min(l.y1, l.sy + (Y1 - l.dy) / l.ky);
  if (!(x1 > x0 && y1 > y0)) return undefined;
  return { x: x0, y: y0, w: x1 - x0, h: y1 - y0, scale: Math.max(l.kx, l.ky) };
}

/**
 * What a decoder needs to decode for `targets` of one `iw` x `ih` picture: the union of their regions
 * (`pictureRegion`, in the picture's pixels, not padded) and the largest scale any of them shows it at.
 * Undefined when none shows anything.
 */
export function decodePlan(
  targets: readonly PictureTarget[],
  iw: number,
  ih: number,
): { x: number; y: number; w: number; h: number; scale: number } | undefined {
  let x0 = Number.POSITIVE_INFINITY;
  let y0 = Number.POSITIVE_INFINITY;
  let x1 = Number.NEGATIVE_INFINITY;
  let y1 = Number.NEGATIVE_INFINITY;
  let scale = 0;
  for (const t of targets) {
    const r = pictureRegion(t, iw, ih);
    if (!r) continue;
    x0 = Math.min(x0, r.x);
    y0 = Math.min(y0, r.y);
    x1 = Math.max(x1, r.x + r.w);
    y1 = Math.max(y1, r.y + r.h);
    scale = Math.max(scale, r.scale);
  }
  if (!(x1 > x0 && y1 > y0 && scale > 0)) return undefined;
  return { x: x0, y: y0, w: x1 - x0, h: y1 - y0, scale };
}

/**
 * Draw `img` fitted into the device rectangle (bx, by, bw, bh) as `fit` and the clamped `crop` say,
 * without clipping: `cover` overflows the rectangle. `crop` first cuts a share of the picture from each
 * side (a negative share extends it with transparency); only the part of the cropped rect that lies on the
 * picture is drawn, with the 9-argument `drawImage`, and a crop that leaves nothing draws nothing.
 */
export function paintPicture(
  ctx: Ctx2D,
  img: PictureSource,
  bx: number,
  by: number,
  bw: number,
  bh: number,
  fit: PictureFit,
  c: ImageCrop | undefined,
): void {
  const iw = (img as { width: number }).width || (img as HTMLVideoElement).videoWidth || 1;
  const ih = (img as { height: number }).height || (img as HTMLVideoElement).videoHeight || 1;
  const l = pictureLayout(iw, ih, bx, by, bw, bh, fit, c);
  if (!l) return;
  if (!c) {
    if (isVectorPicture(img)) drawPictureSource(ctx, img, 0, 0, iw, ih, l.dx, l.dy, l.dw, l.dh);
    else ctx.drawImage(img, l.dx, l.dy, l.dw, l.dh);
    return;
  }
  // The part of the cropped rect that lies on the picture, and where it lands; the rest stays clear.
  drawPictureSource(
    ctx,
    img,
    l.x0,
    l.y0,
    l.x1 - l.x0,
    l.y1 - l.y0,
    l.dx + (l.x0 - l.sx) * l.kx,
    l.dy + (l.y0 - l.sy) * l.ky,
    (l.x1 - l.x0) * l.kx,
    (l.y1 - l.y0) * l.ky,
  );
}

/**
 * `paintPicture` of the picture `from` describes, drawn from `img`, which holds only its rectangle `from`
 * (at the bitmap's own size): the picture is laid out as `paintPicture` lays the whole picture out, and the
 * part of it the bitmap holds is drawn there. A decoder that cropped the picture keeps a margin around what
 * is visible, so the edges of what it drew stay outside the box.
 */
export function paintPictureFrom(
  ctx: Ctx2D,
  img: PictureSource,
  from: PictureFrom,
  bx: number,
  by: number,
  bw: number,
  bh: number,
  fit: PictureFit,
  c: ImageCrop | undefined,
): void {
  const l = pictureLayout(from.iw, from.ih, bx, by, bw, bh, fit, c);
  if (!l || !(from.w > 0 && from.h > 0)) return;
  const x0 = Math.max(l.x0, from.x);
  const y0 = Math.max(l.y0, from.y);
  const x1 = Math.min(l.x1, from.x + from.w);
  const y1 = Math.min(l.y1, from.y + from.h);
  if (!(x1 > x0 && y1 > y0)) return;
  const [iw, ih] = ownSize(img);
  const ux = iw / from.w;
  const uy = ih / from.h;
  drawPictureSource(
    ctx,
    img,
    (x0 - from.x) * ux,
    (y0 - from.y) * uy,
    (x1 - x0) * ux,
    (y1 - y0) * uy,
    l.dx + (x0 - l.sx) * l.kx,
    l.dy + (y0 - l.sy) * l.ky,
    (x1 - x0) * l.kx,
    (y1 - y0) * l.ky,
  );
}
