import { bound, boxOf, type EmitCtx, legacyColor, shape, writes } from '../emit-ctx.ts';
import type { Element, PictureElement } from '../ir.ts';
import type { SlideObject } from '@ordo/domain';
import type { Emitted } from './types.ts';
import { pictureObject } from './pictures.ts';
import { emitTableOf } from '../emit-table.ts';
import { emitChart } from '../chart.ts';
import { emitShape } from './shapes.ts';
import { BAKED_EFFECTS } from '../picture.ts';
import { look3dOf } from '../three3d.ts';
import { cornerRadius, geomOf, joinsOf, reflectionPx, shadowPx, strokeWidth } from './look.ts';
import { decompose, lenPx } from '../frame.ts';
import { dashOf } from '../geom.ts';

/*
 * An element of a slide as objects.
 */

/** The placeholder media id of a metafile's object until it is converted (`EmittedSlide.metafiles`). */
export const METAFILE_MEDIA = 'pptxmedia:metafile';

export function emitElement(ctx: EmitCtx, e: Element, out: SlideObject[], texts: Emitted[]): void {
  if (e.kind === 'residual') {
    if (e.picture) {
      // A metafile: the object it becomes once converted, set aside (its part stays out of `EmitResult.media`).
      const object = pictureObject(
        { ...ctx, media: new Map(), mediaId: () => METAFILE_MEDIA, bake: undefined },
        e.xf,
        e.picture,
        e.geom,
        e.adj,
      );
      if (object) ctx.metafiles?.push({ part: e.picture.part, object, at: out.length });
      return;
    }
    ctx.log(`${e.what} drawn by LibreOffice as an image`);
    return;
  }
  if (e.kind === 'picture') {
    emitPicture(ctx, e, out);
    return;
  }
  if (e.kind === 'table') {
    emitTableOf(ctx, e, out);
    return;
  }
  if (e.kind === 'chart') {
    emitChart(ctx, e, out);
    return;
  }
  emitShape(ctx, e, out, texts);
}

function emitPicture(ctx: EmitCtx, e: PictureElement, out: SlideObject[]): void {
  if (e.reasons?.some((r) => r.startsWith('mask:')))
    ctx.log(`an image clipped to ${e.geom} is drawn as a rectangle`);
  if (e.picture.effects?.some((name) => !BAKED_EFFECTS.has(name)))
    ctx.log('an image is drawn without some of its effects');
  const img = pictureObject(ctx, e.xf, e.picture, e.geom, e.adj, e.custom);
  if (img) {
    // M9 (`three-model`): the picture's 3-D.
    const look3d = look3dOf(ctx, e.look3d, img.box);
    if (look3d) img.look3d = look3d;
    // B5 Part B: its inner shadow and reflection, each only when the import writes it; the harness's LibreOffice
    // policy draws neither (`EmitOptions.loCompat`, compat rule `pictureFxLo`).
    if (e.innerShadow && writes(ctx, 'picInnerShadow') && !ctx.lo)
      img.innerShadow = shadowPx(ctx, e.innerShadow);
    if (e.reflection && writes(ctx, 'picReflection') && !ctx.lo)
      img.reflection = reflectionPx(ctx, e.reflection);
    // C3 X1: its outer shadow and soft edge, each only when the import writes it; under the LibreOffice policy too
    // (LibreOffice draws both).
    if (e.shadow && writes(ctx, 'picShadow')) img.shadow = shadowPx(ctx, e.shadow);
    if (e.softEdge && writes(ctx, 'picSoftEdge')) img.softEdge = bound(lenPx(ctx.frame, e.softEdge), 0, 500);
    out.push(img);
  }
  const stroke = e.line ? legacyColor(e.line.fill) : undefined;
  if (e.line && stroke) {
    // The outline: a stroke-only shape above the picture, along the same geometry (M6).
    const box = boxOf(ctx, e.xf);
    const kind = e.geom === 'ellipse' ? 'ellipse' : 'rect';
    const o = shape(ctx, box, kind, undefined);
    o.stroke = { width: strokeWidth(ctx, e.line.width), color: stroke };
    if (e.geom === 'roundRect') o.radius = cornerRadius(box, e.adj);
    const geom = geomOf(e);
    if (geom) o.geom = geom;
    if (geom && decompose(e.xf).flipH) o.flipH = true;
    const dash = dashOf(e.line, ctx.log);
    if (dash) o.dash = dash;
    joinsOf(o, e.line);
    out.push(o);
  }
}
