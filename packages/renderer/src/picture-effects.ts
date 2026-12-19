import type { Box, ImageCrop, Reflection, Shadow, ShapeGeom } from '@ordo/domain';

import type { Ctx2D } from './ctx.ts';
import { digest } from './digest.ts';
import {
  BLUR_MAX_PIXELS,
  BLUR_MAX_REDUCTION,
  EFFECT_MAX_PIXELS,
  STACK_BLUR_SIGMA,
  countEffectWork,
  drawEffected,
  type EffectSource,
  isOpaque,
  shadowSkipOn,
  softEdgeFastOn,
} from './effects.ts';
import { geomPending } from './geom/stored.ts';
import {
  type PictureFit,
  type PictureShape,
  type PictureSource,
  type PictureTarget,
  paintInnerShadow,
  paintPicture,
  pictureSilhouette,
} from './picture.ts';
import { placeBox } from './shape.ts';
import { spriteCache } from './spritecache.ts';

/*
 * A picture's shadow and soft edge (design/27 §3.1 `ImageObject.shadow`, `softEdge`; design/20 "ProPresenter"):
 * drawn through the shapes' effects path (`effects.ts` `drawEffected`), so a picture and a shape with the same
 * fields look the same: the shadow is the picture's alpha blurred by σ = blur/√6 (LibreOffice's stack blur, by
 * a Canvas shadow: no `ctx.filter`, so WebKit blurs it too), in its colour and offset; the soft edge multiplies
 * the picture by its silhouette (its mask, else its box; round corners are a 'roundRect' mask here,
 * `roundCornerMask`, the geometry a shape with that radius draws) eroded by `softEdge` and blurred by it.
 * Both are made at a reduced resolution, cached in the sprite cache (`spritecache.ts`, kind 'effect') by what
 * is drawn and the device transform, and counted in the slide's effect budget (`geombudget.ts`, `geom/cost.ts`
 * `effectArea`).
 *
 * A prepared picture (`picture.ts` `pictureTarget`, the outputs' asset worker) already holds its soft edge (the
 * `SOFT_EDGE_STEP` post step) and its cut: its shadow is a layer drawn under the prepared bitmap, which is
 * copied 1:1 over it (into the composite sprite, or onto the canvas for a picture past the composite size). A
 * picture drawn from its source (the thumbnails, the editor, a picture past 16 MP) is drawn into the effect
 * sprite itself, cut to its silhouette by an anti-aliased fill (`EffectSource.isolated`), its round corners
 * kept, and feathered there.
 *
 * B5 Part B (`PICTURE_FX_ON`): a prepared picture holds its inner shadow too (`INNER_SHADOW_STEP`); one drawn from
 * its source gets it here, cast inside its silhouette after it is cut and before the soft edge. A reflection is a
 * layer of its own drawn between the shadow and the picture, PowerPoint's order (`drawReflection`): the picture mirrored about the
 * box's bottom edge, `dist` below it, its alpha a ramp over the box's height, blurred by a reduced resolution, cached
 * in the sprite cache (kind 'effect'). When the picture has no other effect, the caller draws the picture itself
 * over it (`drawPictureEffected` answers false), as it draws one without effects.
 */

/**
 * Which part of a reflected picture's layers a draw makes (deepen round 2, d2-MEM: `effect-warm.ts` makes a picture's
 * layers ahead, a part a turn): 'shadow' its shadow's layer alone, 'reflection' its reflection alone, undefined all
 * of it (every draw but a warmer's). A part drawn is cached as the whole draw caches it, and nothing else is drawn.
 */
export type PictureEffectPart = 'shadow' | 'reflection';
let effectPart: PictureEffectPart | undefined;

/** Run `fn` (a warmer's draw of one picture) making only `part` of a reflected picture's layers. */
export function withPictureEffectPart<T>(part: PictureEffectPart, fn: () => T): T {
  const was = effectPart;
  effectPart = part;
  try {
    return fn();
  } finally {
    effectPart = was;
  }
}

/** Ids of the pictures drawn with effects (each decoded bitmap or source object), for the cache keys. */
const sources = new WeakMap<object, number>();
let nextSource = 1;

function sourceId(img: PictureSource): number {
  if (typeof img !== 'object' || img === null) return 0;
  let id = sources.get(img);
  if (id === undefined) {
    id = nextSource++;
    sources.set(img, id);
  }
  return id;
}

/** A 2D affine's six numbers. */
type Affine = { a: number; b: number; c: number; d: number; e: number; f: number };

/** `x` · `y` (apply `y` first). */
function times(x: Affine, y: Affine): Affine {
  return {
    a: x.a * y.a + x.c * y.b,
    b: x.b * y.a + x.d * y.b,
    c: x.a * y.c + x.c * y.d,
    d: x.b * y.c + x.d * y.d,
    e: x.a * y.e + x.c * y.f + x.e,
    f: x.b * y.e + x.d * y.f + x.f,
  };
}

function inverse(m: Affine): Affine | undefined {
  const det = m.a * m.d - m.b * m.c;
  if (!(Math.abs(det) > 1e-12) || !Number.isFinite(det)) return undefined;
  return {
    a: m.d / det,
    b: -m.b / det,
    c: -m.c / det,
    d: m.a / det,
    e: (m.c * m.f - m.d * m.e) / det,
    f: (m.b * m.e - m.a * m.f) / det,
  };
}

/** `m` with a near-identity linear part and near-whole offsets made exact (a 1:1 copy stays one). */
function snapped(m: Affine): Affine {
  const near = (v: number, to: number) => Math.abs(v - to) < 1e-9;
  if (!(near(m.a, 1) && near(m.d, 1) && near(m.b, 0) && near(m.c, 0))) return m;
  const whole = (v: number) => (Math.abs(v - Math.round(v)) < 1e-6 ? Math.round(v) : v);
  return { a: 1, b: 0, c: 0, d: 1, e: whole(m.e), f: whole(m.f) };
}

/**
 * Draws a picture with its effects (`hasPictureEffects`) through `drawEffected`, at `opacity`; false when it
 * could not (no OffscreenCanvas or getTransform, a sprite past `EFFECT_MAX_PIXELS`, a degenerate transform):
 * the caller then draws the picture without them. `shape` is clamped (`pictureShape`; round corners as its
 * mask, `roundCornerMask`), `box` and `crop` too; `prepared` is the target `img` was prepared for
 * (`preparePicture`: it holds the soft edge, cut, mirrored and turned), else `img` is the source.
 */
export function drawPictureEffected(
  ctx: Ctx2D,
  img: PictureSource,
  box: Box,
  scale: number,
  fit: PictureFit,
  opacity: number,
  crop: ImageCrop | undefined,
  shape: PictureShape,
  prepared?: PictureTarget,
): boolean {
  if (typeof OffscreenCanvas === 'undefined' || typeof ctx.getTransform !== 'function') return false;
  const w = box.w;
  const h = box.h;
  if (!(w > 0 && h > 0)) return true;
  const mask = shape.mask;
  const shadow: Shadow | undefined = shape.shadow && shape.shadow.color.a > 0 ? shape.shadow : undefined;
  // A prepared bitmap holds the soft edge and the inner shadow already.
  const softEdge = prepared ? 0 : (shape.softEdge ?? 0);
  const inner =
    !prepared && shape.innerShadow && shape.innerShadow.color.a > 0 ? shape.innerShadow : undefined;
  const reflection = shape.reflection;
  if (!shadow && !(softEdge > 0) && !inner && !reflection) return false;
  // The caller's transform: a prepared bitmap is copied at the target's origin under it, as the plain copy
  // is (`drawImageFit`); the asset worker's tight sprites draw under a translation to the sprite's origin.
  const t0 = ctx.getTransform();
  const outer: Affine = { a: t0.a, b: t0.b, c: t0.c, d: t0.d, e: t0.e, f: t0.f };
  ctx.save();
  // Box space under the flips, as a shape's (`drawGeomShape`): the picture and its silhouette are drawn
  // unmirrored and the transform mirrors them.
  placeBox(ctx, box, scale, shape.flipH === true, shape.flipV === true);
  const t = ctx.getTransform();
  const m: Affine = { a: t.a, b: t.b, c: t.c, d: t.d, e: t.e, f: t.f };
  const inv = inverse(m);
  if (!inv) {
    ctx.restore();
    return false;
  }
  const device = Math.sqrt(Math.abs(m.a * m.d - m.b * m.c));
  let silhouette: Path2D | undefined;
  let made = false;
  const fill = () => {
    if (!made) {
      silhouette = pictureSilhouette(w, h, mask);
      made = true;
    }
    return silhouette;
  };
  const draw = prepared
    ? (c: Ctx2D) => {
        // The bitmap lies at the target's whole px under the caller's transform (`outer`): `c`'s transform
        // maps box space, so the caller's space maps to `c` through it after the inverse of `ctx`'s
        // (box space to the device) and the caller's own (its space to the device).
        const k = c.getTransform();
        const d = snapped(times(times({ a: k.a, b: k.b, c: k.c, d: k.d, e: k.e, f: k.f }, inv), outer));
        c.setTransform(d.a, d.b, d.c, d.d, d.e, d.f);
        c.drawImage(img as CanvasImageSource, prepared.x, prepared.y);
      }
    : (c: Ctx2D, mirror?: Affine) => {
        // Laid out in the box (a 'cover' picture overflows it), then cut to the silhouette by an anti-aliased
        // fill: `c` holds nothing else (`isolated`). `mirror`: `c` draws the picture mirrored (its reflection),
        // and maps a device offset of the picture as seen to one of its mirror image.
        paintPicture(c, img, 0, 0, w, h, fit, crop);
        const p = fill();
        if (!p) return;
        c.globalCompositeOperation = 'destination-in';
        c.fillStyle = '#000';
        c.fill(p, 'nonzero');
        c.globalCompositeOperation = 'source-over';
        if (!inner) return;
        // The inner shadow over the cut picture, on a layer of `c`'s whole canvas under its transform.
        const k = c.getTransform();
        const cv = c.canvas as { width?: number; height?: number } | undefined;
        const kd = Math.sqrt(Math.abs(k.a * k.d - k.b * k.c));
        paintInnerShadow(
          c,
          cv?.width ?? 0,
          0,
          cv?.height ?? 0,
          (l, top) => {
            l.translate(0, -top);
            l.transform(k.a, k.b, k.c, k.d, k.e, k.f);
          },
          p,
          w,
          h,
          // A Canvas shadow's offset is in device px, which no transform mirrors: in the reflection the shadow
          // falls from the mirrored side, as in the mirrored picture as seen (a prepared bitmap holds it so).
          mirror
            ? {
                ...inner,
                dx: mirror.a * inner.dx + mirror.c * inner.dy,
                dy: mirror.b * inner.dx + mirror.d * inner.dy,
              }
            : inner,
          kd,
        );
      };
  const key = effectKey(img, w, h, fit, crop, shape, prepared, softEdge);
  // FX3 (`SOFT_EDGE_FAST_ON`): what `draw` draws from the source (the cut picture, its inner shadow) without the soft
  // edge or the shadow, so a soft edge of another size reuses it (`effects.ts` `body`).
  const bodyKey =
    !prepared && softEdge > 0 && softEdgeFastOn()
      ? effectKey(img, w, h, fit, crop, { ...shape, shadow: undefined }, undefined, 0)
      : undefined;
  const source = (extra: Partial<EffectSource>): EffectSource => ({
    transform: t,
    scale: device,
    bounds: { x0: 0, y0: 0, x1: w, y1: h },
    draw,
    get fill() {
      return fill();
    },
    lineWidth: 0,
    // A prepared bitmap is copied as it is (onto the caller's canvas past the composite size); a source is cut.
    isolated: !prepared,
    ...(softEdge > 0 ? { softEdge } : {}),
    ...(key !== undefined ? { key } : {}),
    ...(bodyKey !== undefined ? { bodyKey: `${bodyKey}|cut` } : {}),
    ...extra,
  });
  if (reflection) {
    // PowerPoint's order: the shadow, then the reflection, then the picture. The shadow's layer alone first (its
    // soft edge kept: `layersOnly`); then the reflection, in box space without the flips (it hangs below the box
    // as seen), the picture drawn mirrored as it is; then the picture over both. Below full opacity the three are
    // drawn each at it, not as one group: a shadow under a translucent reflected picture shows through it a little
    // more than under one without a reflection.
    if (
      effectPart !== 'reflection' &&
      shadow &&
      !drawEffected(ctx, source({ shadow, layersOnly: true }), opacity)
    ) {
      ctx.restore();
      return false;
    }
    if (effectPart === 'shadow') {
      ctx.restore();
      return true;
    }
    ctx.save();
    ctx.setTransform(outer.a, outer.b, outer.c, outer.d, outer.e, outer.f);
    placeBox(ctx, box, scale, false, false);
    const u = ctx.getTransform();
    ctx.restore();
    const flips: Affine = {
      a: shape.flipH ? -1 : 1,
      b: 0,
      c: 0,
      d: shape.flipV ? -1 : 1,
      e: shape.flipH ? w : 0,
      f: shape.flipV ? h : 0,
    };
    const ul: Affine = { a: u.a, b: u.b, c: u.c, d: u.d, e: 0, f: 0 };
    const back = inverse(ul);
    // A device vector of the picture as seen, as its mirror image (about the box's bottom edge) has it.
    const mirror = back ? times(times(ul, { a: 1, b: 0, c: 0, d: -1, e: 0, f: 0 }), back) : undefined;
    drawReflection(
      ctx,
      { a: u.a, b: u.b, c: u.c, d: u.d, e: u.e, f: u.f },
      flips,
      w,
      h,
      reflection,
      device,
      opacity,
      (c) => draw(c, mirror),
      key === undefined ? undefined : `${key}|refl${JSON.stringify(reflection)}`,
    );
    if (effectPart === 'reflection') {
      ctx.restore();
      return true;
    }
    if (!(softEdge > 0) && !inner) {
      ctx.restore();
      // The picture itself is the caller's to draw, over its reflection.
      return false;
    }
    // The picture alone (its soft edge, its inner shadow) under a key of its own: never the composite with its shadow.
    const drawn = drawEffected(ctx, source(key === undefined ? {} : { key: `${key}|over` }), opacity);
    ctx.restore();
    return drawn;
  }
  const drawn = drawEffected(ctx, source(shadow ? { shadow, ...opaqueOf() } : {}), opacity);
  ctx.restore();
  return drawn;

  /**
   * FX1 (`SHADOW_SKIP_OPAQUE_ON`): the device rect a prepared bitmap scanned fully opaque covers (`markOpaque`), drawn
   * at full opacity under an axis-aligned transform with positive scales; nothing otherwise (a source picture, a
   * turned or mirrored copy, a translucent one), so its shadow is drawn whole as before.
   */
  function opaqueOf(): { opaque?: EffectSource['opaque'] } {
    if (!prepared || !shadowSkipOn() || opacity !== 1 || !isOpaque(img)) return {};
    if (outer.b !== 0 || outer.c !== 0 || !(outer.a > 0) || !(outer.d > 0)) return {};
    const iw = (img as { width?: number }).width ?? 0;
    const ih = (img as { height?: number }).height ?? 0;
    if (!(iw > 0 && ih > 0)) return {};
    return {
      opaque: {
        x0: outer.a * prepared.x + outer.e,
        y0: outer.d * prepared.y + outer.f,
        x1: outer.a * (prepared.x + iw) + outer.e,
        y1: outer.d * (prepared.y + ih) + outer.f,
      },
    };
  }
}

type ReflectionSprite = {
  canvas: OffscreenCanvas;
  x: number;
  y: number;
  w: number;
  h: number;
  bytes: number;
};

/**
 * Draws a picture's reflection on `ctx` (B5 Part B): `u` maps box space (unflipped) to `ctx`'s device px, `flips`
 * mirrors the picture in its box as drawn, `draw` paints the picture in box space at full alpha. The picture is
 * mirrored about the box's bottom edge and moved `dist` down; its alpha is a linear ramp from `stA` at `stPos` to
 * `endA` at `endPos` of the box's height (none past it); it is made at a resolution reduced by about its blur's σ
 * (at most `BLUR_MAX_REDUCTION`, and `BLUR_MAX_PIXELS` a layer) and enlarged bilinear, which blurs it, and is
 * cached by `key` and the transform. Nothing past `EFFECT_MAX_PIXELS` or off the canvas.
 */
function drawReflection(
  ctx: Ctx2D,
  u: Affine,
  flips: Affine,
  w: number,
  h: number,
  r: Reflection,
  device: number,
  opacity: number,
  draw: (c: Ctx2D) => void,
  key: string | undefined,
): void {
  const top = h + r.dist;
  const bottom = top + r.endPos * h;
  const sigma = r.blur * STACK_BLUR_SIGMA * device;
  const reach = 3 * sigma + 2;
  const ox = Math.floor(u.e);
  const oy = Math.floor(u.f);
  const m: Affine = { ...u, e: u.e - ox, f: u.f - oy };
  // Device bounds of the reflection's rect, grown by the blur's reach and cut to the canvas.
  const pts = [
    [0, top],
    [w, top],
    [0, bottom],
    [w, bottom],
  ].map(([x, y]) => [m.a * x! + m.c * y! + m.e, m.b * x! + m.d * y! + m.f]);
  const cv = ctx.canvas as { width?: number; height?: number } | undefined;
  const cw = cv?.width ?? 0;
  const ch = cv?.height ?? 0;
  const X = Math.floor(Math.max(-ox, Math.min(...pts.map((p) => p[0]!)) - reach));
  const Y = Math.floor(Math.max(-oy, Math.min(...pts.map((p) => p[1]!)) - reach));
  const X1 = Math.ceil(Math.min(cw - ox, Math.max(...pts.map((p) => p[0]!)) + reach));
  const Y1 = Math.ceil(Math.min(ch - oy, Math.max(...pts.map((p) => p[1]!)) + reach));
  const W = X1 - X;
  const H = Y1 - Y;
  if (!(W >= 1 && H >= 1) || W * H > EFFECT_MAX_PIXELS || ![X, Y, W, H].every(Number.isFinite)) return;
  const full =
    key === undefined ? undefined : `${key}|${m.a} ${m.b} ${m.c} ${m.d} ${m.e} ${m.f}|${X} ${Y} ${W} ${H}`;
  let out = spriteCache.get('effect', full) as ReflectionSprite | undefined;
  if (!out) {
    let k = Math.max(1, Math.min(BLUR_MAX_REDUCTION, Math.round(sigma)));
    while (k < BLUR_MAX_REDUCTION && Math.ceil(W / k) * Math.ceil(H / k) > BLUR_MAX_PIXELS) k++;
    const rw = Math.ceil(W / k);
    const rh = Math.ceil(H / k);
    if (rw * rh > BLUR_MAX_PIXELS) return;
    // CPU-backed, as every effect sprite (`effects.ts`) and the canvases it is drawn into (a sprite, an effect unit,
    // a prepared picture, a thumbnail): a GPU-backed layer drawn into a CPU-backed canvas is read back from the GPU
    // process, every draw of it run there first (PR 69's CI: 300-750 ms on a software GPU, SwiftShader).
    const c = new OffscreenCanvas(rw, rh).getContext('2d', { willReadFrequently: true });
    if (!c) return;
    countEffectWork(rw * rh, true);
    c.imageSmoothingEnabled = true;
    c.imageSmoothingQuality = 'low';
    // Layer px = (device - (X, Y)) / k; the box mirrored about y = (h + top) / 2 maps 0..h onto top + h..top.
    const base = times({ a: 1 / k, b: 0, c: 0, d: 1 / k, e: -X / k, f: -Y / k }, m);
    const mirror = times(base, times({ a: 1, b: 0, c: 0, d: -1, e: 0, f: h + top }, flips));
    c.save();
    c.setTransform(mirror.a, mirror.b, mirror.c, mirror.d, mirror.e, mirror.f);
    draw(c);
    c.restore();
    // The alpha ramp, in box space: 0 at the reflection's top (the picture's bottom edge), 1 a box height below.
    c.save();
    c.setTransform(base.a, base.b, base.c, base.d, base.e, base.f);
    const g = c.createLinearGradient(0, top, 0, top + h);
    const stPos = Math.min(r.stPos, r.endPos);
    g.addColorStop(0, `rgba(0,0,0,${r.stA})`);
    g.addColorStop(stPos, `rgba(0,0,0,${r.stA})`);
    g.addColorStop(r.endPos, `rgba(0,0,0,${r.endA})`);
    if (r.endPos < 1) {
      g.addColorStop(Math.min(1, r.endPos + 1e-4), 'rgba(0,0,0,0)');
      g.addColorStop(1, 'rgba(0,0,0,0)');
    }
    c.globalCompositeOperation = 'destination-in';
    c.fillStyle = g;
    c.fillRect(-w, top - h, 3 * w, 3 * h);
    c.restore();
    out = { canvas: c.canvas, x: X, y: Y, w: W, h: H, bytes: rw * rh * 4 };
    spriteCache.set('effect', full, out);
  }
  ctx.save();
  ctx.setTransform(1, 0, 0, 1, 0, 0);
  ctx.globalAlpha *= opacity;
  ctx.imageSmoothingEnabled = true;
  ctx.imageSmoothingQuality = 'low';
  ctx.drawImage(out.canvas, out.x + ox, out.y + oy, out.w, out.h);
  ctx.restore();
}

/**
 * The effect cache key of a picture drawn with effects: what is drawn (the picture's own object, the box size,
 * fit, crop, mask, flips, shadow and soft edge) but not where (`drawEffected` adds the device transform).
 * Undefined, not cached, while the mask waits for its geometry file.
 */
function effectKey(
  img: PictureSource,
  w: number,
  h: number,
  fit: PictureFit,
  crop: ImageCrop | undefined,
  shape: PictureShape,
  prepared: PictureTarget | undefined,
  softEdge: number,
): string | undefined {
  if (shape.mask && geomPending(shape.mask as ShapeGeom)) return undefined;
  try {
    const what = JSON.stringify([
      w,
      h,
      fit,
      crop ?? null,
      shape.mask ?? null,
      shape.flipH === true,
      shape.flipV === true,
      shape.shadow ?? null,
      softEdge,
      prepared ? null : (shape.innerShadow ?? null),
      prepared ? prepared.key : null,
    ]);
    return `pic${sourceId(img)}|${digest(what)}`;
  } catch {
    return undefined;
  }
}
