import {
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
