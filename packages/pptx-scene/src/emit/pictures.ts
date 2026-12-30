import type { ImageObject, ShapeGeom } from '@ordo/domain';
import type { Affine, CustomPaths, Insets, PictureFill } from '../ir.ts';
import {
  bound,
  type Box,
  BOX_FACTOR,
  CANVAS_H,
  CANVAS_W,
  clampBox,
  type EmitCtx,
  MAX_COORD,
} from '../emit-ctx.ts';
import { boxPx, decompose, multiply } from '../frame.ts';
import { cornerRadius, geomOf } from './look.ts';
import { transformedPaths } from '../geom.ts';
import { bakeOf, type PictureBake } from '../bake.ts';
import { extensionOf, METAFILE_EXTENSIONS } from '../picture.ts';

/*
 * Pictures: where they lie, how they are cropped and what is baked into them.
 */

/** An image object with the crop of design/27 §3.1 (now `ImageObject.crop` in `@ordo/domain`). */
export type CroppedImage = ImageObject;

/** Geometries the rectangle's mirrors and half turns leave as they are (at any adjust values). */
const SYMMETRIC: ReadonlySet<string> = new Set(['rect', 'roundRect', 'ellipse']);

function isIdentity(t: Affine): boolean {
  const near = (a: number, b: number) => Math.abs(a - b) < 1e-9;
  return near(t[0], 1) && near(t[1], 0) && near(t[2], 0) && near(t[3], 1) && near(t[4], 0) && near(t[5], 0);
}

/**
 * Where a picture lands in its shape's unit square and what of it shows: `a:fillRect` places the (cropped)
 * picture inside the box and the box clips it, so the visible part becomes the placement and the crop
 * grows by what the clip removes. Undefined when nothing of it shows.
 */
export function placePicture(
  p: PictureFill,
): { rect: [number, number, number, number]; crop?: Insets } | undefined {
  const c = p.crop ?? { l: 0, t: 0, r: 0, b: 0 };
  const f = p.fillRect ?? { l: 0, t: 0, r: 0, b: 0 };
  const axis = (cl: number, cr: number, fl: number, fr: number) => {
    const span = 1 - fl - fr; // the picture's share of the box
    const used = 1 - cl - cr; // the source's share used
    if (!(span > 1e-9) || !(used > 1e-9)) return undefined;
    const lo = Math.max(0, fl);
    const hi = Math.min(1, 1 - fr);
    if (!(hi > lo)) return undefined;
    const u = (x: number) => cl + ((x - fl) / span) * used;
    // Where the box does not clip, the source crop stays exactly as written.
    return { lo, hi, cl: lo === fl ? cl : u(lo), cr: hi === 1 - fr ? cr : 1 - u(hi) };
  };
  const x = axis(c.l, c.r, f.l, f.r);
  const y = axis(c.t, c.b, f.t, f.b);
  if (!x || !y) return undefined;
  const crop = { l: x.cl, t: y.cl, r: x.cr, b: y.cr };
  const any =
    Math.abs(crop.l) > 1e-9 || Math.abs(crop.t) > 1e-9 || Math.abs(crop.r) > 1e-9 || Math.abs(crop.b) > 1e-9;
  return { rect: [x.lo, y.lo, x.hi, y.hi], ...(any ? { crop } : {}) };
}

export function pictureObject(
  ctx: EmitCtx,
  xf: Affine,
  p: PictureFill,
  geom = 'rect',
  adj?: [string, number][],
  custom?: CustomPaths,
  maskIn?: { t: Affine; w: number; h: number },
): CroppedImage | undefined {
  // M6: a tiled fill becomes one picture of the whole box, the tiles baked into it (`bake.ts`): its stretch
  // rectangle does not apply and its crop is the tile's. Without the picture's size it is drawn stretched.
  const bake = pictureBake(ctx, xf, p);
  if (p.tile) p = { ...p, crop: undefined, fillRect: undefined };
  const placed = placePicture(ctx.crop ? p : { ...p, crop: undefined });
  if (!placed) return undefined;
  const [x0, y0, x1, y1] = placed.rect;
  const m = multiply(xf, [x1 - x0, 0, 0, y1 - y0, x0, y0]);
  let box = boxPx(ctx.frame, m);
  // A mirrored picture: `flipH` about the box's centre (the box's rotation carries a vertical flip).
  const flipH = decompose(m).flipH;
  let crop = ctx.crop ? placed.crop : undefined;
  if (outsideClamp(box)) {
    if (box.rotation === 0 && geom === 'rect' && ctx.crop) {
      // The crop names the source's sides; a mirrored box cuts its left side from the source's right.
      const cut = cutToClamp(box, flipH ? mirrorX(crop) : crop);
      if (!cut) return undefined;
      box = cut.box;
      crop = flipH ? mirrorX(cut.crop) : cut.crop;
    } else ctx.log('an image reaching far past the slide is drawn squeezed into the render bounds');
  }
  box = clampBox(box);
  const o: CroppedImage = {
    id: ctx.newId(),
    type: 'image',
    box,
    mediaId: bake && ctx.bake ? ctx.bake(p.part, bake) : mediaOf(ctx, p.part),
    fit: 'stretch',
    opacity: bound(p.alpha ?? 1, 0, 1),
    radius: 0,
  };
  // The mask (M6: any geometry, mirrored and clipped in its box), with the legacy `radius` an older build
  // draws beside it (design/27 §3.2).
  if (geom === 'roundRect') o.radius = cornerRadius(box, adj);
  else if (geom === 'ellipse') o.radius = bound(Math.min(box.w, box.h) / 2, 0, MAX_COORD);
  if (flipH) o.flipH = true;
  let mask: ShapeGeom | undefined =
    geom === 'ellipse' ? { preset: 'ellipse' } : geomOf({ geom, adj, custom });
  if (mask && maskIn && !SYMMETRIC.has(geom) && !isIdentity(maskIn.t)) {
    const paths = transformedPaths(mask, maskIn.w, maskIn.h, maskIn.t, box.w, box.h);
    mask = paths ? { paths } : undefined;
  }
  if (mask) {
    o.mask = mask;
    if (x0 !== 0 || y0 !== 0 || x1 !== 1 || y1 !== 1)
      ctx.log('a clipped image with a fill rectangle is clipped in its own box');
  }
  if (crop) {
    const c = (v: number) => bound(v, -1, 1);
    o.crop = { l: c(crop.l), t: c(crop.t), r: c(crop.r), b: c(crop.b) };
  } else if (!ctx.crop && p.crop) ctx.log('a cropped image is drawn uncropped');
  return o;
}

/** A crop with its left and right shares swapped (the crop of a mirrored picture seen from its box). */
function mirrorX(c: Insets | undefined): Insets | undefined {
  return c && { l: c.r, t: c.t, r: c.l, b: c.b };
}

/** Whether a box reaches past the render clamp's bounds (±2× the canvas), where it would be squeezed. */
function outsideClamp(b: Box): boolean {
  const W = BOX_FACTOR * CANVAS_W;
  const H = BOX_FACTOR * CANVAS_H;
  return b.x < -W || b.y < -H || b.x + b.w > W || b.y + b.h > H;
}

/**
 * An unrotated picture box cut to the render clamp's bounds, the part cut off folded into its crop (shares
 * of the source, `ImageObject.crop`). Undefined when nothing of it is left inside.
 */
export function cutToClamp(box: Box, crop: Insets | undefined): { box: Box; crop?: Insets } | undefined {
  const W = BOX_FACTOR * CANVAS_W;
  const H = BOX_FACTOR * CANVAS_H;
  const c = crop ?? { l: 0, t: 0, r: 0, b: 0 };
  const axis = (at: number, len: number, lo: number, hi: number, cl: number, cr: number) => {
    const a = Math.max(at, lo);
    const b = Math.min(at + len, hi);
    if (!(len > 0) || !(b > a)) return undefined;
    const used = 1 - cl - cr; // the source's share the box shows
    return { at: a, len: b - a, cl: cl + ((a - at) / len) * used, cr: cr + ((at + len - b) / len) * used };
  };
  const x = axis(box.x, box.w, -W, W, c.l, c.r);
  const y = axis(box.y, box.h, -H, H, c.t, c.b);
  if (!x || !y) return undefined;
  const out = { l: x.cl, t: y.cl, r: x.cr, b: y.cr };
  const any = [out.l, out.t, out.r, out.b].some((v) => Math.abs(v) > 1e-9);
  return { box: { x: x.at, y: y.at, w: x.len, h: y.len, rotation: 0 }, ...(any ? { crop: out } : {}) };
}

/**
 * The bake of a picture used in the unit square of `xf` (M6, `bake.ts`): its colour effects, and its tile grid
 * when it is a tiled fill whose size is known (over the whole box). None for a metafile LibreOffice converts (as the
 * deck draws it) or when the emitter keeps no bakes.
 */
function pictureBake(ctx: EmitCtx, xf: Affine, p: PictureFill): PictureBake | undefined {
  // 0.16.0 N6 (`EmitOptions.svgBlip`): an SVG is never decoded where bakes are made (the hub): drawn as it is.
  const ext = extensionOf(p.part);
  if (!ctx.bake || (METAFILE_EXTENSIONS.has(ext) && !p.metafile) || (ctx.svgBlip === true && ext === 'svg'))
    return undefined;
  const d = decompose(xf);
  return bakeOf(p, { w: d.w, h: d.h });
}

export function mediaOf(ctx: EmitCtx, part: string): string {
  let id = ctx.media.get(part);
  if (id === undefined) {
    id = ctx.mediaId(part);
    ctx.media.set(part, id);
  }
  return id;
}
