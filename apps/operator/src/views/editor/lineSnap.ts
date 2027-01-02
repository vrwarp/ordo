import type { SlideObject } from '@ordo/domain';
import { hasOwnPoints, type Pt, toSlide } from './lineCurve.ts';

/*
 * Where a line's end takes hold, as in Google Slides: the middle of each side and the corners of what is on the slide.
 * Near one of them the end jumps to it, so an arrow meets a box exactly. (It is not tied to it: a box moved later
 * leaves the line where it is.) Slide px.
 */

/** How near the end has to come on screen. */
export const SNAP_PX = 10;
/** Of a slide's very many objects, the first ones. */
const MOST = 400;
/** A side this much of the slide's own: a background, whose edges are the slide's. */
const COVERS = 0.95;

export function snapPoints(objects: readonly SlideObject[], exceptId?: string): Pt[] {
  const out: Pt[] = [];
  for (const o of objects.slice(0, MOST)) {
    const { w, h } = o.box;
    if (o.id === exceptId || !(w > 0 && h > 0) || (w >= 1920 * COVERS && h >= 1080 * COVERS)) continue;
    if (o.type === 'shape' && hasOwnPoints(o)) continue;
    for (const x of [0, w / 2, w])
      for (const y of [0, h / 2, h]) if (x !== w / 2 || y !== h / 2) out.push(toSlide(o, { x, y }));
  }
  return out;
}

/** The point nearest `p`, within `SNAP_PX` on screen at `scale`. */
export function snapTo(points: readonly Pt[], p: Pt, scale: number): Pt | undefined {
  let best: Pt | undefined;
  let least = SNAP_PX / scale;
  for (const q of points) {
    const d = Math.hypot(q.x - p.x, q.y - p.y);
    if (d <= least) {
      best = q;
      least = d;
    }
  }
  return best;
}
