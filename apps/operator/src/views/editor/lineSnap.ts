import type { Presentation, ShapeObject, SlideObject } from '@ordo/domain';
import {
  curvePoints,
  drawnLine,
  fromSlide,
  hasOwnPoints,
  lineEnds,
  moveCurvePoint,
  type Pt,
  toSlide,
  withCurve,
} from './lineCurve.ts';
import { userLockOf } from './ops/userLock.ts';

/*
 * Where a line's end takes hold, as in Google Slides: the middle of each side and the corners of what is on the slide.
 * Near one of them the end jumps to it, so an arrow meets a box exactly, and while it is there it goes where that place
 * goes (`followLines`). Nothing is stored for it, so the lines of an imported file follow too, and a line is let go by
 * moving its end away. Slide px.
 */

/** How near the end has to come on screen. */
export const SNAP_PX = 10;
/** Of a slide's very many objects, the first ones. */
const MOST = 400;
/** A side this much of the slide's own: a background, whose edges are the slide's. */
const COVERS = 0.95;

/** The places of `o` a line's end takes hold of: none of a line, a background or a thing of no size. */
function places(o: SlideObject): Pt[] {
  const { w, h } = o.box;
  if (!(w > 0 && h > 0) || (w >= 1920 * COVERS && h >= 1080 * COVERS)) return [];
  if (o.type === 'shape' && hasOwnPoints(o)) return [];
  const out: Pt[] = [];
  // Of the box as it lies, whichever way the picture in it is flipped.
  for (const x of [0, w / 2, w])
    for (const y of [0, h / 2, h])
      if (x !== w / 2 || y !== h / 2) out.push(toSlide({ box: o.box }, { x, y }));
  return out;
}

export function snapPoints(objects: readonly SlideObject[], exceptId?: string): Pt[] {
  return objects.slice(0, MOST).flatMap((o) => (o.id === exceptId ? [] : places(o)));
}

/** The point nearest `p`, within `SNAP_PX` on screen at `scale`. */
export function snapTo(points: readonly Pt[], p: Pt, scale: number): Pt | undefined {
  let best: Pt | undefined;
  let least = SNAP_PX / scale;
  for (const q of points) {
    const d = Math.hypot(q.x - p.x, q.y - p.y);
    // Of two in the same place, the first.
    if (d < least || (!best && d === least)) {
      best = q;
      least = d;
    }
  }
  return best;
}

/** An end this near a place is on it: what the rounding of a stored line and box leaves between them. */
const ON_PX = 1;
const near = (a: Pt, b: Pt, px = ON_PX) => Math.hypot(a.x - b.x, a.y - b.y) <= px;
const sameBox = (a: SlideObject, b: SlideObject) =>
  a.box === b.box ||
  (a.box.x === b.box.x &&
    a.box.y === b.box.y &&
    a.box.w === b.box.w &&
    a.box.h === b.box.h &&
    (a.box.rotation ?? 0) === (b.box.rotation ?? 0));

/** `o` with its ends at `a` and `b`. */
function withEnds(o: ShapeObject, from: readonly [Pt, Pt], a: Pt, b: Pt): ShapeObject {
  const dx = a.x - from[0].x;
  const dy = a.y - from[0].y;
  // Both went the same way: the whole line does, as it is.
  if (near({ x: dx, y: dy }, { x: b.x - from[1].x, y: b.y - from[1].y }, 0.01))
    return { ...o, box: { ...o.box, x: o.box.x + dx, y: o.box.y + dy } };
  const drawn = drawnLine(o, a, b);
  if (drawn) return drawn;
  // A curve of its own points: what lies between its ends stays.
  let out = o;
  for (const [end, to] of [
    [0, a],
    [1, b],
  ] as const) {
    const pts = curvePoints(out);
    if (!pts) return o;
    const i = end ? pts.length - 1 : 0;
    if (!near(toSlide(out, pts[i]!), to, 0.01))
      out = withCurve(out, moveCurvePoint(pts, i, fromSlide(out, to)));
  }
  return out;
}

/**
 * `after`, a slide's objects as an edit of `before` left them, with the lines whose ends were on something it moved,
 * turned or resized gone along with it. A line the same edit changed is as it made it, a locked one stays, and so does
 * an end that is also on something that stayed.
 */
export function followLines(
  before: readonly SlideObject[],
  after: readonly SlideObject[],
): readonly SlideObject[] {
  if (before === after) return after;
  const was = new Map(before.slice(0, MOST).map((o) => [o.id, o]));
  const moved: { from: Pt[]; to: Pt[] }[] = [];
  const stayed: SlideObject[] = [];
  for (const o of after) {
    const w = was.get(o.id);
    if (!w) continue;
    if (sameBox(w, o)) stayed.push(o);
    else {
      const [from, to] = [places(w), places(o)];
      if (from.length && from.length === to.length) moved.push({ from, to });
    }
  }
  if (!moved.length) return after;
  let held: Pt[] | undefined;
  const goes = (p: Pt): Pt | undefined => {
    for (const m of moved) {
      const i = m.from.findIndex((q) => near(p, q));
      if (i < 0) continue;
      held ??= stayed.flatMap(places);
      return held.some((q) => near(p, q)) ? undefined : m.to[i];
    }
    return undefined;
  };
  let changed = false;
  const out = after.map((o) => {
    const w = was.get(o.id);
    if (o.type !== 'shape' || w?.type !== 'shape' || o.locked || userLockOf(o)) return o;
    if (w !== o && !(sameBox(w, o) && w.geom === o.geom && w.flipH === o.flipH && w.flipV === o.flipV))
      return o;
    const pts = lineEnds(o) ?? curvePoints(o);
    if (!pts) return o;
    const from = [toSlide(o, pts[0]!), toSlide(o, pts[pts.length - 1]!)] as const;
    const [a, b] = [goes(from[0]), goes(from[1])];
    if (!a && !b) return o;
    changed = true;
    return withEnds(o, from, a ?? from[0], b ?? from[1]);
  });
  return changed ? out : after;
}

/** `followLines` on every slide the edit from `was` to `next` changed. */
export function followLinesIn(was: Presentation, next: Presentation): Presentation {
  if (was === next) return next;
  const before = new Map(was.sections.flatMap((sec) => sec.slides).map((s) => [s.id, s.objects]));
  let changed = false;
  const sections = next.sections.map((sec) => {
    let mine = false;
    const slides = sec.slides.map((s) => {
      const old = before.get(s.id);
      if (!old || old === s.objects) return s;
      const objects = followLines(old, s.objects);
      if (objects === s.objects) return s;
      mine = true;
      return { ...s, objects: [...objects] };
    });
    if (!mine) return sec;
    changed = true;
    return { ...sec, slides };
  });
  return changed ? { ...next, sections } : next;
}
