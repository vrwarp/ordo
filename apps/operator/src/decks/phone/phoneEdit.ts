import {
  cellTextObject,
  type ImageCrop,
  type ImageObject,
  isPictureFrame,
  type Presentation,
  type Slide,
  type SlideObject,
} from '@ordo/domain';
import { moveSlide } from '../../views/editor/ops.ts';
import { userLockOf } from '../../views/editor/ops/userLock.ts';

/* What the phone's deck editor works on (design/28 §17.3), apart from its pages. */

/** Something on a slide a phone can change: words, a cell of a table, a picture, or an empty place for one. */
export type Part = {
  key: string;
  id: string;
  kind: 'text' | 'cell' | 'picture' | 'place';
  cell?: number;
  /** Its words, or what the picture is called. */
  label: string;
  /** Not to be changed: locked on a computer, or art of an imported file. */
  locked: boolean;
};

const oneLine = (s: string) => s.replace(/\s+/g, ' ').trim();
/** A picture over the whole slide is its background: that is a computer's to change. */
const covers = (o: SlideObject) =>
  o.box.x <= 1 && o.box.y <= 1 && o.box.x + o.box.w >= 1919 && o.box.y + o.box.h >= 1079;

/** The parts of a slide from top to bottom, as they are read. */
export function partsOf(slide: Slide): Part[] {
  const out: (Part & { y: number; x: number })[] = [];
  for (const o of slide.objects) {
    const at = { id: o.id, y: o.box.y, x: o.box.x, locked: !!o.locked || userLockOf(o) === 'all' };
    if (o.type === 'text') out.push({ ...at, key: o.id, kind: 'text', label: oneLine(o.text) });
    else if (o.type === 'image') {
      if (o.origin?.role === 'bg' || (at.locked && covers(o))) continue;
      // A video's picture is the video's.
      out.push({
        ...at,
        locked: at.locked || !!o.play,
        key: o.id,
        kind: 'picture',
        label: oneLine(o.alt ?? ''),
      });
    } else if (o.type === 'shape' && !o.table && isPictureFrame(o))
      out.push({ ...at, key: o.id, kind: 'place', label: '' });
    else if (o.type === 'shape' && o.table)
      o.table.cells.forEach((_, cell) => {
        const text = cellTextObject(o, cell)?.text;
        if (text?.trim())
          out.push({ ...at, key: `${o.id}#${cell}`, kind: 'cell', cell, label: oneLine(text) });
      });
  }
  return out
    .map((p, i) => ({ p, i }))
    .sort((a, b) => a.p.y - b.p.y || a.p.x - b.p.x || a.i - b.i)
    .map(({ p: { x: _x, y: _y, ...p } }) => p);
}

export const slidesOf = (p: Presentation): Slide[] => p.sections.flatMap((s) => s.slides);

/** Slide `id` one place earlier (-1) or later (1), over the end of its section too; `p` itself at either end. */
export function shiftSlide(p: Presentation, id: string, dir: -1 | 1): Presentation {
  const si = p.sections.findIndex((s) => s.slides.some((x) => x.id === id));
  if (si < 0) return p;
  const at = p.sections[si]!.slides.findIndex((x) => x.id === id);
  if (p.sections[si]!.slides[at + dir]) return moveSlide(p, id, p.sections[si]!.id, at + dir);
  const beside = p.sections[si + dir];
  return beside ? moveSlide(p, id, beside.id, dir > 0 ? 0 : beside.slides.length) : p;
}

// ---- a photo in its frame ----

type Keep = { l: number; t: number; w: number; h: number };
/** The part of the picture that shows, as shares of it. */
export const shownPart = (c: ImageCrop | undefined): Keep => ({
  l: c?.l ?? 0,
  t: c?.t ?? 0,
  w: 1 - (c?.l ?? 0) - (c?.r ?? 0),
  h: 1 - (c?.t ?? 0) - (c?.b ?? 0),
});
const clamp = (v: number, lo: number, hi: number) => Math.min(hi, Math.max(lo, v));
/** The smallest part of a picture a phone shows: closer than this it is only pixels. */
const CLOSEST = 0.1;

/** The picture moved inside its frame by a share of the frame's width and height; never past its own edge. */
export function panCrop(c: ImageCrop | undefined, dx: number, dy: number): ImageCrop {
  const k = shownPart(c);
  const l = clamp(k.l - dx * k.w, 0, Math.max(0, 1 - k.w));
  const t = clamp(k.t - dy * k.h, 0, Math.max(0, 1 - k.h));
  return { l, t, r: 1 - k.w - l, b: 1 - k.h - t };
}

/** The picture `by` times as large about the middle of its frame; the frame stays full. */
export function zoomCrop(c: ImageCrop | undefined, by: number): ImageCrop {
  const k = shownPart(c);
  const f = clamp(1 / by, CLOSEST / Math.min(k.w, k.h), 1 / Math.max(k.w, k.h));
  const w = k.w * f;
  const h = k.h * f;
  const l = clamp(k.l + (k.w - w) / 2, 0, 1 - w);
  const t = clamp(k.t + (k.h - h) / 2, 0, 1 - h);
  return { l, t, r: 1 - w - l, b: 1 - h - t };
}

/** A quarter turn of the picture; its place on the slide stays as wide and as high as it is. */
export function quarterTurn(o: ImageObject, dir: -1 | 1): ImageObject['box'] {
  const { x, y, w, h } = o.box;
  const rotation = ((((o.box.rotation ?? 0) + dir * 90) % 360) + 360) % 360;
  return { x: x + (w - h) / 2, y: y + (h - w) / 2, w: h, h: w, rotation };
}
