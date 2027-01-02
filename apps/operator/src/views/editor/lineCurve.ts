import type { ShapeGeom, ShapeObject } from '@ordo/domain';
import { shapeGeometry } from '@ordo/renderer/shape.ts';
import { CMD_CUBIC, CMD_LINE, CMD_MOVE } from '@ordo/renderer/geom/ops.ts';

/*
 * A line worked by its own points, with no resize box round it. A straight line, an arrow or an elbow connector
 * has its two ends (`lineEnds`, `moveLineEnd`). A curve has all its points: a curved connector, or a stored path that is one open run of cubic pieces. Its
 * points are a flat list, `[end, control, control, point, control, control, … end]`: every third is a point the
 * line goes through, and the two between shape the piece. The first edit of a curved connector stores it as a
 * path (`ShapeGeom.paths`, which every build draws); its box is fitted to the curve after each edit, the points
 * staying where they are on the slide. Pure; points are box-local logical px, before the box's rotation and flips.
 */

export interface Pt {
  readonly x: number;
  readonly y: number;
}

/** The most pieces a curve is edited (and grows to) by its points. */
export const MAX_PIECES = 12;
const CURVED = /^curvedConnector[2-5]$/;

/** Whether stored paths are one open curve: a start, then cubic pieces only. */
export function isCurveGeom(g: ShapeGeom | undefined): boolean {
  return (
    !!g &&
    !g.ref &&
    !g.preset &&
    g.paths?.length === 1 &&
    /^\s*M[\d\s,.eE+-]+C[\d\s,.eE+C-]+$/.test(g.paths[0]!.d)
  );
}

/**
 * The points of a curve, or undefined for an object that is not one (or is filled, or has too many pieces). A curved
 * connector may have a fill kept from the shape it was, which it does not draw.
 */
export function curvePoints(o: ShapeObject): Pt[] | undefined {
  const { w, h } = o.box;
  if (!o.stroke || !(w > 0 && h > 0 && Number.isFinite(w + h))) return undefined;
  if (!(o.geom?.preset ? CURVED.test(o.geom.preset) : isCurveGeom(o.geom) && !o.fill && !o.gradient))
    return undefined;
  const { paths } = shapeGeometry(o);
  const path = paths[0];
  if (paths.length !== 1 || !path?.stroke) return undefined;
  const [first, ...rest] = path.cmds;
  if (first !== CMD_MOVE || !rest.length || rest.length > MAX_PIECES || rest.some((c) => c !== CMD_CUBIC))
    return undefined;
  const out: Pt[] = [];
  for (let i = 0; i + 1 < path.pts.length; i += 2) out.push({ x: path.pts[i]!, y: path.pts[i + 1]! });
  return out.length === rest.length * 3 + 1 ? out : undefined;
}

const at1 = (a: number, b: number, c: number, d: number, t: number) => {
  const u = 1 - t;
  return u * u * u * a + 3 * u * u * t * b + 3 * u * t * t * c + t * t * t * d;
};

/** The least and greatest value of one axis of a cubic piece. */
function extent(a: number, b: number, c: number, d: number): [number, number] {
  const vals = [a, d];
  // The derivative's roots: qa t² + qb t + qc.
  const qa = -a + 3 * b - 3 * c + d;
  const qb = 2 * (a - 2 * b + c);
  const qc = b - a;
  const roots: number[] = [];
  if (Math.abs(qa) < 1e-9) {
    if (Math.abs(qb) > 1e-9) roots.push(-qc / qb);
  } else {
    const disc = qb * qb - 4 * qa * qc;
    if (disc >= 0) for (const s of [1, -1]) roots.push((-qb + s * Math.sqrt(disc)) / (2 * qa));
  }
  for (const t of roots) if (t > 0 && t < 1) vals.push(at1(a, b, c, d, t));
  return [Math.min(...vals), Math.max(...vals)];
}

const tenth = (v: number) => Math.round(v * 10) / 10;
const num = (v: number) => String(Math.round(v * 100) / 100);

/** `o` drawn through `pts` (points in its own box): its box fitted to the curve, the curve where it was. */
export function withCurve(o: ShapeObject, pts: readonly Pt[]): ShapeObject {
  if (o.locked || pts.length < 4 || pts.some((p) => !Number.isFinite(p.x + p.y))) return o;
  let [x0, y0, x1, y1] = [Infinity, Infinity, -Infinity, -Infinity];
  for (let i = 0; i + 3 < pts.length; i += 3) {
    const [a, b, c, d] = [pts[i]!, pts[i + 1]!, pts[i + 2]!, pts[i + 3]!];
    const [lx, hx] = extent(a.x, b.x, c.x, d.x);
    const [ly, hy] = extent(a.y, b.y, c.y, d.y);
    x0 = Math.min(x0, lx);
    x1 = Math.max(x1, hx);
    y0 = Math.min(y0, ly);
    y1 = Math.max(y1, hy);
  }
  // A box has a width and a height (one of nothing draws nothing): a straight run keeps a sliver of each.
  const w = Math.max(1, x1 - x0);
  const h = Math.max(1, y1 - y0);
  // The new middle, on the slide through the old flips and turn, which stay as they are.
  const { x: cx, y: cy } = toSlide(o, { x: x0 + w / 2, y: y0 + h / 2 });
  const p = (i: number) => `${num(pts[i]!.x - x0)} ${num(pts[i]!.y - y0)}`;
  let d = `M${p(0)}`;
  for (let i = 1; i + 2 < pts.length; i += 3) d += ` C${p(i)} ${p(i + 1)} ${p(i + 2)}`;
  const { fill: _f, gradient: _g, ...rest } = o;
  return {
    ...rest,
    box: { ...o.box, x: cx - w / 2, y: cy - h / 2, w, h },
    geom: { paths: [{ d, w, h, fill: 'none' }] },
  };
}

const sub = (a: Pt, b: Pt): Pt => ({ x: a.x - b.x, y: a.y - b.y });
const add = (a: Pt, b: Pt, k = 1): Pt => ({ x: a.x + b.x * k, y: a.y + b.y * k });
const len = (a: Pt) => Math.hypot(a.x, a.y);

/**
 * Point `i` moved to `to`. A point of the line takes its two controls along. A control turns the one across its
 * point with it (keeping that one's length) where the line runs smoothly through the point, so it stays smooth.
 */
export function moveCurvePoint(pts: readonly Pt[], i: number, to: Pt): Pt[] {
  const out = pts.slice();
  const was = pts[i];
  if (!was) return out;
  out[i] = to;
  if (i % 3 === 0) {
    const by = sub(to, was);
    for (const j of [i - 1, i + 1]) if (pts[j]) out[j] = add(pts[j]!, by);
    return out;
  }
  const joint = i % 3 === 1 ? i - 1 : i + 1;
  const across = i % 3 === 1 ? i - 2 : i + 2;
  const mid = pts[joint]!;
  const other = pts[across];
  if (!other) return out;
  const a = sub(was, mid);
  const b = sub(other, mid);
  const now = sub(to, mid);
  const smooth = a.x * b.x + a.y * b.y <= -0.995 * len(a) * len(b) && len(a) > 0 && len(b) > 0;
  if (smooth && len(now) > 0) out[across] = add(mid, now, -len(b) / len(now));
  return out;
}

/** A point added in the middle of piece `k`, the curve as it was (the new point is `3 * (k + 1)`). */
export function addCurvePoint(pts: readonly Pt[], k: number): Pt[] {
  const [a, b, c, d] = pts.slice(3 * k, 3 * k + 4);
  if (!a || !b || !c || !d || (pts.length - 1) / 3 >= MAX_PIECES) return pts.slice();
  const mid = (p: Pt, q: Pt): Pt => ({ x: (p.x + q.x) / 2, y: (p.y + q.y) / 2 });
  const [ab, bc, cd] = [mid(a, b), mid(b, c), mid(c, d)];
  const [abc, bcd] = [mid(ab, bc), mid(bc, cd)];
  return [...pts.slice(0, 3 * k + 1), ab, abc, mid(abc, bcd), bcd, cd, ...pts.slice(3 * k + 3)];
}

/** Point `i` taken off and its two pieces joined (the ends stay): the undoing of `addCurvePoint`. */
export function removeCurvePoint(pts: readonly Pt[], i: number): Pt[] {
  if (i % 3 !== 0 || i <= 0 || i >= pts.length - 1) return pts.slice();
  const a = pts[i - 3]!;
  const d = pts[i + 3]!;
  const before = len(sub(pts[i]!, a)) || 1;
  const after = len(sub(d, pts[i]!)) || 1;
  const out = pts.slice();
  out[i - 2] = add(a, sub(pts[i - 2]!, a), (before + after) / before);
  out[i + 2] = add(d, sub(pts[i + 2]!, d), (before + after) / after);
  out.splice(i - 1, 3);
  return out;
}

/** The middle of each piece: where a point can be added. */
export function pieceMiddles(pts: readonly Pt[]): Pt[] {
  const out: Pt[] = [];
  for (let i = 0; i + 3 < pts.length; i += 3) {
    const [a, b, c, d] = [pts[i]!, pts[i + 1]!, pts[i + 2]!, pts[i + 3]!];
    out.push({ x: at1(a.x, b.x, c.x, d.x, 0.5), y: at1(a.y, b.y, c.y, d.y, 0.5) });
  }
  return out;
}

/** Presets that run from one corner of their box to the other: a straight line, and the elbow connectors. */
const CORNERED = /^(line|straightConnector1|bentConnector[2-5])$/;
/** The height of a plain line's box (`newArrow`). */
const PLAIN_H = 20;
/** How near level or upright a dragged end makes a straight line before it is put so (screen px). */
const LEVEL_PX = 5;

/** The two ends of a straight line or an elbow connector (box-local), or undefined for any other object. */
export function lineEnds(o: ShapeObject): [Pt, Pt] | undefined {
  const { w, h } = o.box;
  // A line of a PowerPoint or Google Slides file has no height at all, or no width.
  if (!o.stroke || !(w >= 0 && h >= 0 && w + h > 0 && Number.isFinite(w + h))) return undefined;
  if (!o.geom)
    return o.shape === 'line'
      ? [
          { x: 0, y: h / 2 },
          { x: w, y: h / 2 },
        ]
      : undefined;
  return o.geom.preset && CORNERED.test(o.geom.preset)
    ? [
        { x: 0, y: 0 },
        { x: w, y: h },
      ]
    : undefined;
}

/** Whether an object is worked by its own points: it has no resize box and no rotation marker. */
export function hasOwnPoints(o: ShapeObject): boolean {
  return !!(lineEnds(o) ?? curvePoints(o));
}

/** `to`, held to the nearest 45 degrees from `from` at the same distance. */
export function held(from: Pt, to: Pt): Pt {
  const n = Math.hypot(to.x - from.x, to.y - from.y);
  const a = Math.round(Math.atan2(to.y - from.y, to.x - from.x) / (Math.PI / 4)) * (Math.PI / 4);
  return { x: from.x + n * Math.cos(a), y: from.y + n * Math.sin(a) };
}

/** A box-local point of `o` on the slide. */
export function toSlide(o: Pick<ShapeObject, 'box' | 'flipH' | 'flipV'>, p: Pt): Pt {
  const r = ((o.box.rotation ?? 0) * Math.PI) / 180;
  const x = (p.x - o.box.w / 2) * (o.flipH ? -1 : 1);
  const y = (p.y - o.box.h / 2) * (o.flipV ? -1 : 1);
  return {
    x: o.box.x + o.box.w / 2 + x * Math.cos(r) - y * Math.sin(r),
    y: o.box.y + o.box.h / 2 + x * Math.sin(r) + y * Math.cos(r),
  };
}

/** A place on the slide in `o`'s box (`toSlide` the other way). */
export function fromSlide(o: Pick<ShapeObject, 'box' | 'flipH' | 'flipV'>, p: Pt): Pt {
  const r = ((o.box.rotation ?? 0) * Math.PI) / 180;
  const dx = p.x - o.box.x - o.box.w / 2;
  const dy = p.y - o.box.y - o.box.h / 2;
  const x = dx * Math.cos(r) + dy * Math.sin(r);
  const y = -dx * Math.sin(r) + dy * Math.cos(r);
  return { x: (o.flipH ? -x : x) + o.box.w / 2, y: (o.flipV ? -y : y) + o.box.h / 2 };
}

/**
 * `o` with end `i` of its line moved to `to` (box-local), the other end where it is. A plain line is turned and
 * made as long as it has to be; one that runs corner to corner has its box stretched, and flipped when an end
 * passes the other, so an elbow keeps its corners square. A straight line nearly level or upright becomes so.
 */
export function moveLineEnd(
  o: ShapeObject,
  i: 0 | 1,
  to: Pt,
  scale: number,
  /** `steps` (Shift): the line stays at a multiple of 45 degrees. `exact`: it goes just there (`lineSnap.ts`). */
  how?: 'steps' | 'exact',
): ShapeObject {
  const ends = lineEnds(o);
  if (!ends || o.locked || !Number.isFinite(to.x + to.y)) return o;
  const fixed = toSlide(o, ends[1 - i]!);
  let moved = toSlide(o, to);
  if (how === 'steps') moved = held(fixed, moved);
  else if (how !== 'exact' && !o.geom?.preset?.startsWith('bent')) {
    if (Math.abs(moved.y - fixed.y) * scale < LEVEL_PX) moved = { x: moved.x, y: fixed.y };
    else if (Math.abs(moved.x - fixed.x) * scale < LEVEL_PX) moved = { x: fixed.x, y: moved.y };
  }
  return i === 0 ? between(o, moved, fixed) : between(o, fixed, moved);
}

/** Where a straight line or an elbow connector starts and ends on the slide; undefined for others. */
export function lineOnSlide(o: ShapeObject): [Pt, Pt] | undefined {
  const ends = lineEnds(o);
  return ends && [toSlide(o, ends[0]), toSlide(o, ends[1])];
}

/** `to`, what the line `from` was changed into, from where that began to where it ended. Not a line: as it is. */
export function keepEnds(from: ShapeObject, to: ShapeObject): ShapeObject {
  const at = lineEnds(from) ?? curvePoints(from);
  if (!at) return to;
  const [a, b] = [toSlide(from, at[0]!), toSlide(from, at[at.length - 1]!)];
  // A plain line is turned to lie as it does, which is no turn of the connector it becomes; its box is a thin strip.
  const box = {
    ...to.box,
    h: to.geom ? to.box.h : from.geom ? PLAIN_H : to.box.h,
    rotation: from.geom ? to.box.rotation : 0,
  };
  return drawnLine({ ...to, box }, a, b) ?? to;
}

/** `o`, a line of two ends, made `length` long from its start, in its direction. */
export function withLength(o: ShapeObject, length: number): ShapeObject {
  const at = lineOnSlide(o);
  if (!at || !(length > 0) || !Number.isFinite(length)) return o;
  const [a, b] = at;
  const n = len(sub(b, a));
  const to = n > 0 ? { x: (b.x - a.x) / n, y: (b.y - a.y) / n } : { x: 1, y: 0 };
  return between(o, a, { x: a.x + to.x * length, y: a.y + to.y * length });
}

/** A new line, arrow or connector (straight, elbow or curved) from `a` to `b` on the slide; undefined for others. */
export function drawnLine(o: ShapeObject, a: Pt, b: Pt): ShapeObject | undefined {
  return lineEnds(o) || (o.geom?.preset && CURVED.test(o.geom.preset)) ? between(o, a, b) : undefined;
}

/** `o`, a line of two ends, from `a` to `b` on the slide. */
function between(o: ShapeObject, a: Pt, b: Pt): ShapeObject {
  const by = sub(b, a);
  const { flipH: _h, flipV: _v, ...rest } = o;
  const box = (w: number, h: number, rotation: number) => ({
    ...o.box,
    // To a tenth of a px, as a box is read in the panel.
    x: tenth((a.x + b.x) / 2 - w / 2),
    y: tenth((a.y + b.y) / 2 - h / 2),
    w: tenth(w),
    h: tenth(h),
    rotation,
  });
  if (!o.geom) {
    const angle = (Math.atan2(by.y, by.x) * 180) / Math.PI;
    return { ...rest, box: box(Math.max(1, len(by)), o.box.h, Math.round(angle * 100) / 100) };
  }
  const r = (-(o.box.rotation ?? 0) * Math.PI) / 180;
  const dx = by.x * Math.cos(r) - by.y * Math.sin(r);
  const dy = by.x * Math.sin(r) + by.y * Math.cos(r);
  return {
    ...rest,
    box: box(Math.max(1, Math.abs(dx)), Math.max(1, Math.abs(dy)), o.box.rotation ?? 0),
    ...(dx < 0 ? { flipH: true } : {}),
    ...(dy < 0 ? { flipV: true } : {}),
  };
}

/** How wide a line is to the pointer on screen, a mouse's or a finger's, when it is drawn thinner. */
const HIT_PX = 14;
const HIT_COARSE_PX = 36;
/** That width in slide px. */
export const lineHit = (o: ShapeObject, scale: number, coarse: boolean): number =>
  Math.max((o.stroke?.width ?? 0) + 4 / scale, (coarse ? HIT_COARSE_PX : HIT_PX) / scale);

/** The way a line runs (box-local, flips and all), for the pointer: a press beside it is not on it. False: no line. */
export function traceLine(
  ctx: Pick<CanvasPath, 'moveTo' | 'lineTo' | 'bezierCurveTo'>,
  o: ShapeObject,
): boolean {
  const { w, h } = o.box;
  const at = (x: number, y: number): [number, number] => [o.flipH ? w - x : x, o.flipV ? h - y : y];
  const curve = curvePoints(o);
  if (curve) {
    ctx.moveTo(...at(curve[0]!.x, curve[0]!.y));
    for (let i = 1; i + 2 < curve.length; i += 3) {
      const [a, b, c] = [curve[i]!, curve[i + 1]!, curve[i + 2]!];
      ctx.bezierCurveTo(...at(a.x, a.y), ...at(b.x, b.y), ...at(c.x, c.y));
    }
    return true;
  }
  const ends = lineEnds(o);
  if (!ends) return false;
  const path = o.geom?.preset?.startsWith('bent') && w > 0 && h > 0 ? shapeGeometry(o).paths[0] : undefined;
  if (path?.cmds.every((c) => c === CMD_MOVE || c === CMD_LINE)) {
    for (const [i, c] of path.cmds.entries()) {
      const p = at(path.pts[i * 2]!, path.pts[i * 2 + 1]!);
      if (c === CMD_MOVE) ctx.moveTo(...p);
      else ctx.lineTo(...p);
    }
    return true;
  }
  ctx.moveTo(...at(ends[0].x, ends[0].y));
  ctx.lineTo(...at(ends[1].x, ends[1].y));
  return true;
}
