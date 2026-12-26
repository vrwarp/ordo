import type { Box, Presentation, Slide, SlideObject } from '@ordo/domain';
import { updateObject, updateSlide } from '../../views/editor/ops.ts';
import {
  groupBox,
  groupMembers,
  keepsAspect,
  reorderObjects,
  transformGroup,
} from '../../views/editor/ops/group.ts';
import { userLockOf } from '../../views/editor/ops/userLock.ts';
import { type Guides, snapBox } from '../../views/editor/snapping.ts';

/* What moves on the "Boxes" page of a phone (design/28 §17.9), apart from the page. */

/** What is chosen, moved and resized as one: a box, or a group whole. */
export type Unit = {
  id: string;
  ids: string[];
  box: Box;
  /** What it is called by: its topmost object. */
  of: SlideObject;
  /** It keeps its shape when it is resized. */
  keeps: boolean;
};
type Point = { x: number; y: number };

const SMALLEST = 40;
const covers = (b: Box) => b.x <= 1 && b.y <= 1 && b.x + b.w >= 1919 && b.y + b.h >= 1079;

/** The boxes of a slide that can be moved, the topmost first. Never its background, nor what is locked. */
export function unitsOf(slide: Slide): Unit[] {
  const out: Unit[] = [];
  const seen = new Set<string>();
  for (const o of [...slide.objects].reverse()) {
    if (seen.has(o.id)) continue;
    const ids = groupMembers(slide, o.id);
    for (const id of ids) seen.add(id);
    const all = slide.objects.filter((x) => ids.includes(x.id));
    if (all.some((x) => x.locked || userLockOf(x) || x.origin?.role === 'bg')) continue;
    if (all.length === 1 && o.type !== 'text' && covers(o.box)) continue;
    const box = all.length > 1 ? groupBox(all)! : o.box;
    out.push({ id: o.id, ids, box, of: o, keeps: all.some((x) => x.type === 'image' || keepsAspect(x)) });
  }
  return out;
}

const turn = (p: Point, deg: number): Point => {
  const a = (deg * Math.PI) / 180;
  return { x: p.x * Math.cos(a) - p.y * Math.sin(a), y: p.x * Math.sin(a) + p.y * Math.cos(a) };
};
const middle = (b: Box): Point => ({ x: b.x + b.w / 2, y: b.y + b.h / 2 });

function holds(b: Box, p: Point): boolean {
  const c = middle(b);
  const d = turn({ x: p.x - c.x, y: p.y - c.y }, -(b.rotation ?? 0));
  return Math.abs(d.x) <= b.w / 2 && Math.abs(d.y) <= b.h / 2;
}

/** What a tap chooses: the topmost box there, or the one below the chosen one when that is there too. */
export function tapped(units: readonly Unit[], p: Point, chosen: string | undefined): string | undefined {
  const there = units.filter((u) => holds(u.box, p));
  const at = there.findIndex((u) => u.id === chosen);
  return there[(at + 1) % (there.length || 1)]?.id;
}

const NONE: Guides = { x: [], y: [] };

/** A box moved by (dx, dy), held at a line within `near`. A turned one is not held: its edges are not where it is drawn. */
export function moved(
  b: Box,
  dx: number,
  dy: number,
  others: Box[],
  near: number,
): { box: Box; guides: Guides } {
  const to = { ...b, x: Math.round(b.x + dx), y: Math.round(b.y + dy) };
  if (b.rotation) return { box: to, guides: NONE };
  const s = snapBox(to, others, near);
  return { box: { ...to, x: s.x, y: s.y }, guides: s.guides };
}

/** A box whose lower right corner went by (dx, dy) as it is drawn; its upper left corner stays where it is. */
export function resized(
  b: Box,
  dx: number,
  dy: number,
  keeps: boolean,
  others: Box[] = [],
  near = 0,
): { box: Box; guides: Guides } {
  const by = turn({ x: dx, y: dy }, -(b.rotation ?? 0));
  let w = b.w + by.x;
  let h = b.h + by.y;
  let guides = NONE;
  if (!b.rotation && near) {
    const s = snapBox({ x: b.x + w, y: b.y + h, w: 0, h: 0, rotation: 0 }, others, near);
    guides = keeps ? { x: s.guides.x, y: [] } : s.guides;
    w = s.x - b.x;
    if (!keeps) h = s.y - b.y;
  }
  if (keeps) {
    // The way the finger went furthest decides, unless a line holds the side.
    const k = guides.x.length ? w / b.w : Math.max(w / b.w, h / b.h);
    const least = SMALLEST / Math.min(b.w, b.h);
    w = b.w * Math.max(k, Math.min(1, least));
    h = b.h * Math.max(k, Math.min(1, least));
  }
  w = Math.round(Math.max(w, Math.min(SMALLEST, b.w)));
  h = Math.round(Math.max(h, Math.min(SMALLEST, b.h)));
  if (!b.rotation) return { box: { ...b, w, h }, guides };
  // Turned about its middle: the middle moves so that the corner stays.
  const c = middle(b);
  const shift = turn({ x: (w - b.w) / 2, y: (h - b.h) / 2 }, b.rotation);
  return { box: { ...b, x: c.x + shift.x - w / 2, y: c.y + shift.y - h / 2, w, h }, guides };
}

/** The slide with a unit in the box it was given. */
export function placed(p: Presentation, slideId: string, u: Unit, to: Box): Presentation {
  if (u.ids.length > 1) return transformGroup(p, slideId, u.ids, u.box, to);
  return updateObject(p, slideId, u.id, (o) => ({ ...o, box: { ...o.box, ...to } }));
}

/** A unit over everything, or under everything but the slide's background. */
export function stacked(p: Presentation, slideId: string, u: Unit, end: 'front' | 'back'): Presentation {
  const q = reorderObjects(p, slideId, u.ids, end);
  if (end === 'front') return q;
  const back = (o: SlideObject) => o.origin?.role === 'bg';
  return updateSlide(q, slideId, (s) =>
    s.objects.some(back)
      ? { ...s, objects: [...s.objects.filter(back), ...s.objects.filter((o) => !back(o))] }
      : s,
  );
}
