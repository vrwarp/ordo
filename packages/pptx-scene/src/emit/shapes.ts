import { bound, boxOf, clampBox, type EmitCtx, legacyColor, ordo, shape } from '../emit-ctx.ts';
import type { Rgba as OrdoRgba, ShapeGeom, ShapeObject, SlideObject } from '@ordo/domain';
import type { Affine, RectEmu, ShapeElement } from '../ir.ts';
import { apply, decompose, lenPx } from '../frame.ts';
import {
  dashOf,
  endsOf,
  gradientOf,
  mergedPaths,
  pictureFillPlacement,
  presetRoute,
  shapePiece,
  type ShapePiece,
} from '../geom.ts';
import { cornerRadius, geomOf, joinsOf, shadowPx, strokeWidth } from './look.ts';
import { look3dOf } from '../three3d.ts';
import type { Emitted } from './types.ts';
import { pictureObject } from './pictures.ts';
import { textObject } from '../emit-text.ts';
import { boundsOf, unionBox } from '../classify.ts';
import { CMD_CLOSE, CMD_CUBIC, CMD_LINE, CMD_MOVE, CMD_QUAD } from '@ordo/renderer/geom/ops.ts';

/*
 * Shapes, lines and connectors.
 */

/**
 * Custom geometry is drawn as its legacy rect only when its paths fill at least this share of the box: a
 * rect over a thin silhouette or swoosh is further from it than nothing (M6 draws the paths).
 */
export const MIN_RECT_COVERAGE = 0.5;

/**
 * The M6 fields of a shape object (design/27 §3.1): its geometry, gradient, dash, arrowheads, flips and
 * effects. The legacy fields beside them stay what an older build draws.
 */
function styleShape(ctx: EmitCtx, o: ShapeObject, e: ShapeElement, geom: ShapeGeom | undefined): void {
  if (geom) o.geom = geom;
  const mirrored = decompose(e.xf).flipH;
  const gradient = gradientOf(e.fill, o.box.rotation, ctx.log, undefined, mirrored, {
    h: e.ownFlipH,
    v: e.ownFlipV,
  });
  if (gradient && o.fill) o.gradient = gradient;
  if ((o.geom || o.gradient) && mirrored) o.flipH = true;
  if (o.stroke && e.line) {
    const dash = dashOf(e.line, ctx.log);
    if (dash) o.dash = dash;
    joinsOf(o, e.line);
    const ends = endsOf(e.line);
    if (ends) o.ends = ends;
  }
  if (e.shadow) o.shadow = shadowPx(ctx, e.shadow);
  if (e.glow) o.glow = { radius: bound(lenPx(ctx.frame, e.glow.radius), 0, 500), color: ordo(e.glow.color) };
  if (e.softEdge) o.softEdge = bound(lenPx(ctx.frame, e.softEdge), 0, 500);
  // M9 (`three-model`): the shape's 3-D.
  const look3d = look3dOf(ctx, e.look3d, o.box);
  if (look3d) o.look3d = look3d;
}

/**
 * Whether a custom geometry fills too little of its box for a legacy rect (design/27 §3.2 legacy values: what
 * an older build, a phone's editor and every drawer past the slide's drawing budget draw). A built one
 * (`built`: its paths are stored) is rated by the even-odd area of its built paths (`CustomPaths.ink`), and
 * one whose share cannot be worked out (past the renderer's nesting bounds) counts as thin: its legacy is a
 * line, never a box of its fill over line art. One past the converter's bounds (no paths stored) keeps the
 * rule of its read points (`ShapeElement.coverage`): thin only when that is known and below
 * MIN_RECT_COVERAGE, else its rect, so nothing drawn as a rect before is left undrawn.
 */
function thinCustom(e: ShapeElement, built: boolean): boolean {
  if (built) return !(e.custom?.ink !== undefined && e.custom.ink >= MIN_RECT_COVERAGE);
  return e.coverage !== undefined && e.coverage < MIN_RECT_COVERAGE;
}

/** Straight lines: one `line` object from the start (0, 0) of the unit square to its end (1, 1). */
const STRAIGHT: ReadonlySet<string> = new Set(['line', 'straightConnector1']);

/** Connector presets drawn as their route (`routeObject`). */
const isRoute = (geom: string) => /^(bent|curved)Connector[2-5]$/.test(geom);

/** Presets drawn as an ellipse, and as a rect with fully rounded ends. */
const ELLIPTIC = new Set([
  'ellipse',
  'flowChartConnector',
  'flowChartOr',
  'flowChartSummingJunction',
  'pie',
  'chord',
  'teardrop',
  'cloud',
  'smileyFace',
]);

const ROUNDED = new Set(['roundRect', 'flowChartAlternateProcess']);

export function emitShape(ctx: EmitCtx, e: ShapeElement, out: SlideObject[], texts: Emitted[]): void {
  const box = boxOf(ctx, e.xf);
  if (e.fill.kind === 'picture') {
    // A shape's picture fill is never mirrored, and is drawn square to the nearest quarter turn of the shape
    // (`geom.ts` `pictureFillPlacement`, LibreOffice's drawing, verified with probe decks); the picture is
    // clipped to the shape's geometry as it lies in that box.
    const fit = pictureFillPlacement(e.xf);
    const shape = boxOf(ctx, e.xf);
    const img = pictureObject(ctx, fit.xf, e.fill.picture, e.geom, e.adj, e.custom, {
      t: fit.t,
      w: shape.w,
      h: shape.h,
    });
    if (img) out.push(img);
  }
  const fill = e.fill.kind === 'picture' ? undefined : legacyColor(e.fill);
  const stroke = e.line ? legacyColor(e.line.fill) : undefined;
  // PowerPoint casts a shape's shadow on its text only when the shape itself shows nothing.
  const visible = e.fill.kind === 'picture' || fill !== undefined || stroke !== undefined;
  const geom = geomOf(e);
  const thin = e.geom === 'custom' && thinCustom(e, geom !== undefined);
  if (STRAIGHT.has(e.geom) || isRoute(e.geom)) {
    if (stroke && e.line) {
      const width = strokeWidth(ctx, e.line.width);
      const o = isRoute(e.geom)
        ? routeObject(ctx, e, width, stroke)
        : lineObject(ctx, e.xf, [0, 0], [1, 1], width, stroke);
      if (o) {
        const dash = dashOf(e.line, ctx.log);
        if (dash) o.dash = dash;
        joinsOf(o, e.line);
        const ends = endsOf(e.line);
        if (ends) o.ends = ends;
        if (e.shadow) o.shadow = shadowPx(ctx, e.shadow);
        if (e.glow)
          o.glow = { radius: bound(lenPx(ctx.frame, e.glow.radius), 0, 500), color: ordo(e.glow.color) };
        out.push(o);
      }
    }
  } else if (e.geom === 'custom' && !geom && thin) {
    if (fill || stroke) ctx.log('custom geometry that fills little of its box is not drawn');
  } else if (fill || stroke) {
    // A thin custom geometry's legacy is a line (its midline outline at most): a rect over a swoosh, or a
    // black box over line art with hundreds of holes, is further from it than nothing.
    const kind = geom && thin ? 'line' : ELLIPTIC.has(e.geom) ? 'ellipse' : 'rect';
    const o = shape(ctx, box, kind, fill);
    if (stroke && e.line) o.stroke = { width: strokeWidth(ctx, e.line.width), color: stroke };
    if (ROUNDED.has(e.geom)) o.radius = cornerRadius(box, e.adj);
    else if (e.geom === 'flowChartTerminator') o.radius = Math.min(box.w, box.h) / 2;
    styleShape(ctx, o, e, geom);
    const approx = (e.reasons ?? []).filter(
      (r) => r !== 'vert' && r !== 'warp' && r !== 'numCol' && r !== 'pattFill' && r !== 'shear',
    );
    if (approx.length) ctx.log(`${approx.join(', ')} drawn as ${kind}`);
    if (e.fill.kind === 'pattern') ctx.log('a pattern fill is drawn as its blended color');
    out.push(o);
  }
  if (e.text) {
    const t = textObject(ctx, e, visible);
    if (t) {
      out.push(t);
      texts.push({ o: t, e, area: box.w * box.h });
    }
  }
}

/**
 * A run of z-adjacent shapes of one look as one object (M6, `classify.ts` `shapeRuns`, only on a slide over
 * the object budget): each shape's paths in z-order, its rotation and flips in their points, in the union of
 * their boxes (unrotated), with their common fill and line. Drawn path by path as the shapes are, it looks as
 * they do. Its legacy shape is a line, as a thin custom geometry's is: an older build draws no filled union
 * rectangle, only the line's midline when the shapes have an outline. A run whose geometry cannot be read
 * again is emitted shape by shape.
 */
export function emitMerged(ctx: EmitCtx, run: ShapeElement[], out: SlideObject[], texts: Emitted[]): void {
  const f = ctx.frame;
  const list: { xf: Affine; piece: ShapePiece }[] = [];
  let box: RectEmu | undefined;
  for (const e of run) {
    const piece = shapePiece(e, f.s);
    if (!piece) {
      for (const each of run) emitShape(ctx, each, out, texts);
      return;
    }
    list.push({ xf: e.xf, piece });
    box = box ? unionBox(box, boundsOf(e)) : boundsOf(e);
  }
  const first = run[0];
  if (!first || !box) return;
  const o = shape(
    ctx,
    { x: f.x0 + box.x * f.s, y: f.y0 + box.y * f.s, w: box.cx * f.s, h: box.cy * f.s, rotation: 0 },
    'line',
    legacyColor(first.fill),
  );
  const stroke = first.line ? legacyColor(first.line.fill) : undefined;
  if (first.line && stroke) {
    o.stroke = { width: strokeWidth(ctx, first.line.width), color: stroke };
    const dash = dashOf(first.line, ctx.log);
    if (dash) o.dash = dash;
    joinsOf(o, first.line);
  }
  o.geom = { paths: mergedPaths(list, box, f.s) };
  out.push(o);
}

function lineObject(
  ctx: EmitCtx,
  xf: Affine,
  a: [number, number],
  b: [number, number],
  width: number,
  color: OrdoRgba,
): ShapeObject {
  const f = ctx.frame;
  const [x0, y0] = apply(xf, a[0], a[1]);
  const [x1, y1] = apply(xf, b[0], b[1]);
  const px0 = f.x0 + x0 * f.s;
  const py0 = f.y0 + y0 * f.s;
  const px1 = f.x0 + x1 * f.s;
  const py1 = f.y0 + y1 * f.s;
  const len = Math.hypot(px1 - px0, py1 - py0);
  const rot = len > 0 ? (Math.atan2(py1 - py0, px1 - px0) * 180) / Math.PI : 0;
  const cx = (px0 + px1) / 2;
  const cy = (py0 + py1) / 2;
  const o = shape(
    ctx,
    clampBox({ x: cx - len / 2, y: cy, w: len, h: 0, rotation: Math.abs(rot) < 1e-9 ? 0 : rot }),
    'line',
    undefined,
  );
  o.stroke = { width, color };
  return o;
}

/**
 * A bent or curved connector as one object (M6): its preset's route (through the connector's affine, its
 * ends glued to shapes already placed by the walk) as a path in a box whose midline runs from the route's
 * start to its end, so an older build, which draws `line` along the midline, draws the straight line between
 * the two ends.
 */
function routeObject(ctx: EmitCtx, e: ShapeElement, width: number, color: OrdoRgba): ShapeObject | undefined {
  const route = presetRoute(e.geom, e.adj, e.xf);
  if (!route?.length) return undefined;
  const f = ctx.frame;
  const pts = route.map((r) => r.pts.map((v, i) => (i % 2 === 0 ? f.x0 : f.y0) + v * f.s));
  const first = pts[0]!;
  const last = pts[pts.length - 1]!;
  if (first.length < 2 || last.length < 2) return undefined;
  const p0: [number, number] = [first[0]!, first[1]!];
  const p1: [number, number] = [last[last.length - 2]!, last[last.length - 1]!];
  const chord = Math.hypot(p1[0] - p0[0], p1[1] - p0[1]);
  const u: [number, number] = chord > 1e-9 ? [(p1[0] - p0[0]) / chord, (p1[1] - p0[1]) / chord] : [1, 0];
  const v: [number, number] = [-u[1], u[0]];
  let reach = 0;
  for (const list of pts)
    for (let i = 0; i < list.length; i += 2) {
      const b = (list[i]! - p0[0]) * v[0] + (list[i + 1]! - p0[1]) * v[1];
      reach = Math.max(reach, Math.abs(b));
    }
  const len = Math.max(chord, 1);
  const H = Math.max(2 * reach, 1);
  const n = (x: number) => fmtPx(x);
  const parts: string[] = [];
  route.forEach((r, k) => {
    const list = pts[k]!;
    let at = 0;
    for (const op of r.cmds) {
      const pairs = op === CMD_QUAD ? 2 : op === CMD_CUBIC ? 3 : op === CMD_CLOSE ? 0 : 1;
      let s =
        op === CMD_MOVE ? 'M' : op === CMD_LINE ? 'L' : op === CMD_QUAD ? 'Q' : op === CMD_CUBIC ? 'C' : 'Z';
      for (let j = 0; j < pairs; j++, at += 2) {
        const dx = list[at]! - p0[0];
        const dy = list[at + 1]! - p0[1];
        s += ` ${n(dx * u[0] + dy * u[1])} ${n(dx * v[0] + dy * v[1] + H / 2)}`;
      }
      parts.push(s);
    }
  });
  const rot = (Math.atan2(u[1], u[0]) * 180) / Math.PI;
  const cx = p0[0] + (u[0] * chord) / 2;
  const cy = p0[1] + (u[1] * chord) / 2;
  const o = shape(
    ctx,
    clampBox({ x: cx - len / 2, y: cy - H / 2, w: len, h: H, rotation: Math.abs(rot) < 1e-9 ? 0 : rot }),
    'line',
    undefined,
  );
  o.stroke = { width, color };
  o.geom = { paths: [{ d: parts.join(' '), w: len, h: H, fill: 'none' }] };
  return o;
}

/** A logical px coordinate with two decimals, never `-0`. */
function fmtPx(v: number): string {
  const r = Number(v.toFixed(2)) + 0;
  return Object.is(r, -0) ? '0' : String(r);
}
