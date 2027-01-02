import type { ShapeObject } from '@ordo/domain';
import { shapeGeometry } from '@ordo/renderer/shape.ts';
import { CLOSED_TOLERANCE } from '@ordo/renderer/geom/draw.ts';
import { arrowFor, openRun } from '@ordo/renderer/geom/ends.ts';
import {
  ARROW_MIN_BASE,
  type ArrowSize,
  FACTOR,
  OPEN_LENGTH,
  OPEN_WIDTH,
} from '@ordo/renderer/geom/markers.ts';
import { anchorPoints, type HandleSizes } from './shapeHandles.ts';

/*
 * The canvas handles of a line (a legacy line, a connector, any shape with an open outline): one beside the line
 * that sets its width, and one beside each arrowhead that sets its size (small, medium or large each way, as the panel
 * has them): away from the line is wider, back from the tip is longer. The handles stand off the line, so the line itself can still be grabbed, and slide
 * along it until they are clear of the resize anchors and of each other; one with no room is left out (the
 * panel's Outline fields cover it). Pure; box-local logical px, before the box's rotation and flips.
 */

type EndSide = 'head' | 'tail';

export interface LineHandle {
  readonly kind: 'width' | EndSide;
  readonly x: number;
  readonly y: number;
  /** Unit vector away from the line: outwards is thicker, or a wider head. */
  readonly out: { readonly x: number; readonly y: number };
  /** Unit vector back from the tip along the line: that way is a longer head. */
  readonly back: { readonly x: number; readonly y: number };
}

export const LINE_WIDTH_MIN = 1;
export const LINE_WIDTH_MAX = 200;
/** The least an arrowhead handle moves on screen for one size (a thin line's sizes are 2 or 3 px apart). */
const STEP_PX = 12;
const SIZES: readonly ArrowSize[] = ['sm', 'med', 'lg'];

/** The line handles of `o` at `scale` (screen px per logical px), clear of `taken` (its other handles). */
export function lineHandles(
  o: ShapeObject,
  scale: number,
  sizes: HandleSizes,
  taken: readonly { x: number; y: number }[] = [],
  /** Whether the shape has a resize box round it (a line has its ends instead, `lineCurve.ts`). */
  boxed = true,
): LineHandle[] {
  const { w, h } = o.box;
  if (!o.stroke || !(w >= 0 && h >= 0 && w + h > 0 && Number.isFinite(w + h) && scale > 0)) return [];
  const built = shapeGeometry(o);
  const tol = CLOSED_TOLERANCE * Math.max(built.w, built.h);
  let run: ReturnType<typeof openRun>;
  for (const p of built.paths) if (p.stroke) run ??= openRun(p, tol);
  if (!run) return [];
  const line = run;
  const width = o.stroke.width;
  const anchorReach = (sizes.hit + sizes.anchor) / 2 / scale;
  const hit = sizes.hit / scale;
  const anchors = boxed ? anchorPoints(w, h) : [];
  const placed = [...taken];
  const out: LineHandle[] = [];
  const clear = (x: number, y: number) =>
    anchors.every((a) => Math.max(Math.abs(a.x - x), Math.abs(a.y - y)) >= anchorReach) &&
    placed.every((a) => Math.max(Math.abs(a.x - x), Math.abs(a.y - y)) >= hit);
  /** The first clear place from `from` to `to` along the line (lengths from its start), `off` beside it. */
  const place = (kind: LineHandle['kind'], from: number, to: number, off: number) => {
    const dir = kind === 'head' ? 1 : -1;
    const step = Math.max(2 / scale, Math.abs(to - from) / 200);
    for (let d = 0; d <= Math.abs(to - from); d += step) {
      const p = line.at(from + Math.sign(to - from) * d);
      const n = { x: p.dy, y: -p.dx };
      const x = p.x + n.x * off;
      const y = p.y + n.y * off;
      if (!clear(x, y)) continue;
      const hd = { kind, x, y, out: n, back: { x: p.dx * dir, y: p.dy * dir } };
      placed.push(hd);
      out.push(hd);
      return;
    }
  };
  const gap = hit / 2 + 2 / scale;
  for (const side of ['tail', 'head'] as const) {
    const end = o.ends?.[side];
    const a = arrowFor(end?.type, end?.w, end?.len, width);
    if (!a) continue;
    const back = Math.min(a.length, line.length / 2);
    const off = a.width / 2 + gap;
    if (side === 'tail') place(side, line.length - back, line.length / 2, off);
    else place(side, back, line.length / 2, off);
  }
  place('width', line.length * 0.35, line.length * 0.1, width / 2 + gap);
  if (!out.some((x) => x.kind === 'width'))
    place('width', line.length * 0.35, line.length * 0.9, width / 2 + gap);
  return out;
}

/** The size whose factor is nearest `cur`'s moved by `by` box px, `base` px to a unit of the factors. */
function stepped(
  f: Readonly<Record<ArrowSize, number>>,
  cur: ArrowSize,
  by: number,
  base: number,
): ArrowSize {
  const want = f[cur] + by / base;
  return SIZES.reduce((best, s) => (Math.abs(f[s] - want) < Math.abs(f[best] - want) ? s : best), cur);
}

/** `o` as it was when the drag of `hd` began, with the handle moved by `dx`, `dy` (box-local px) since. */
export function dragLineHandle(
  o: ShapeObject,
  hd: LineHandle,
  dx: number,
  dy: number,
  scale: number,
): ShapeObject {
  if (!o.stroke || o.locked || !Number.isFinite(dx + dy)) return o;
  const out = dx * hd.out.x + dy * hd.out.y;
  if (hd.kind === 'width') {
    const width = Math.min(LINE_WIDTH_MAX, Math.max(LINE_WIDTH_MIN, Math.round(o.stroke.width + out * 2)));
    return { ...o, stroke: { ...o.stroke, width } };
  }
  const end = o.ends?.[hd.kind];
  if (!end) return o;
  const open = end.type === 'arrow';
  const base = Math.max(o.stroke.width, ARROW_MIN_BASE, STEP_PX / scale);
  const back = dx * hd.back.x + dy * hd.back.y;
  const w = stepped(open ? OPEN_WIDTH : FACTOR, end.w ?? 'med', out * 2, base * 2);
  const len = stepped(open ? OPEN_LENGTH : FACTOR, end.len ?? 'med', back, base);
  return { ...o, ends: { ...o.ends, [hd.kind]: { ...end, w, len } } };
}

/** What a line handle does, as its tooltip says it. */
export const LINE_HANDLE_TITLE: Readonly<Record<LineHandle['kind'], string>> = {
  width: 'Drag to change line width',
  head: 'Drag to change start arrowhead size',
  tail: 'Drag to change end arrowhead size',
};
