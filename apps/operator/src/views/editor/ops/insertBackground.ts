import {
  type DeckLayout,
  dressing,
  EVERY_LAYOUT,
  LOGICAL_HEIGHT,
  LOGICAL_WIDTH,
  type Presentation,
  type Rgba,
  type Slide,
  type SlideObject,
} from '@ordo/domain';
import type { InsertBackground } from '../../../lib/contrast.ts';
import { slideBackground } from './slides.ts';

const BLACK: Rgba = { r: 0, g: 0, b: 0, a: 1 };
const covers = (o: SlideObject) =>
  o.box.x <= 0 && o.box.y <= 0 && o.box.x + o.box.w >= LOGICAL_WIDTH && o.box.y + o.box.h >= LOGICAL_HEIGHT;

/**
 * The slide's background as the colour rule sees it: a picture or video (its background media, a slide drawn
 * from an imported picture, or a picture covering the slide) is 'media'; a background shape (role 'bg', or a
 * filled shape covering the slide at the bottom) is its colour or gradient; otherwise the editor's black.
 */
export function insertBackground(p: Presentation, s: Slide): InsertBackground {
  if (slideBackground(p, s) || s.imported?.imageMediaId) return { kind: 'media' };
  const objects = Array.isArray(s.objects) ? s.objects.slice(0, 1000) : [];
  if (objects.some((o) => o.type === 'image' && covers(o))) return { kind: 'media' };
  const bg = objects.find(
    (o) => o.type === 'shape' && (o.origin?.role === 'bg' || covers(o)) && !!(o.fill || o.gradient),
  );
  if (bg?.type === 'shape') {
    if (bg.gradient?.stops.length) return { kind: 'gradient', stops: bg.gradient.stops.map((x) => x.color) };
    if (bg.fill) return { kind: 'solid', color: bg.fill };
  }
  return { kind: 'solid', color: BLACK };
}

/** A layout as its slides show it: with what is on every slide. */
export function layoutArtOf(p: Pick<Presentation, 'meta'>, l: DeckLayout): ReturnType<typeof dressing> {
  const every = p.meta.layouts?.find((x) => x.id === EVERY_LAYOUT);
  if (!every || l.id === EVERY_LAYOUT || l.plain) return { art: [], at: 0 };
  const { layout: _own, ...bare } = l.slide;
  return dressing({ meta: { ...p.meta, layouts: [every] } }, bare, 1);
}

/**
 * What a new object lands on, at `spot` of slide `s` (its middle): the topmost fill the design has there (a panel its layout
 * draws over the background; on an open layout, what is drawn on it), else the slide's background. What someone put on
 * the slide itself is left out: the new object is moved off it as often as not.
 */
export function insertGround(
  p: Presentation,
  s: Slide,
  spot: { x: number; y: number } = { x: LOGICAL_WIDTH / 2, y: LOGICAL_HEIGHT / 2 },
): InsertBackground {
  const layout = p.meta?.layouts?.find((l) => l.slide.id === s.id);
  const { art, at } = layout ? layoutArtOf(p, layout) : dressing(p, s);
  const over = s.objects.slice(at).filter((o) => layout || covers(o));
  const { x, y } = spot;
  for (const o of [...art, ...over].reverse()) {
    const b = o.box;
    if (x < b.x || y < b.y || x > b.x + b.w || y > b.y + b.h) continue;
    if (o.type === 'image' && covers(o)) return { kind: 'media' };
    if (o.type !== 'shape' || o.table || o.chart || o.opacity < 0.9) continue;
    if (o.gradient?.stops.length) return { kind: 'gradient', stops: o.gradient.stops.map((g) => g.color) };
    if ((o.fill?.a ?? 0) >= 0.9) return { kind: 'solid', color: o.fill! };
  }
  return insertBackground(p, s);
}
