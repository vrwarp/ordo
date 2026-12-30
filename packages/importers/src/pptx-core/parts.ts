import {
  type ImageObject,
  newId,
  type Presentation,
  type Section,
  type ShapeObject,
  type Slide,
  type SlideObject,
} from '@ordo/domain';
import { MEDIA_PREFIX, type SectionInfo } from '@ordo/pptx-scene';
import type { Draft } from './types.ts';
import { logSafe } from '../pptx-report.ts';

/*
 * Smaller parts of putting a presentation together.
 */

/**
 * The import log's line for a deck PowerPoint plays by itself, over and over (every shown slide timed), on both paths. It is
 * a deck like any other here, with its times; a loop is made of it in a playlist (design/37).
 */
export const LOOP_IMPORT_NOTE =
  'PowerPoint plays this deck as a loop. To do the same, add it to a playlist and choose Play as a loop.';

const WHITE = { r: 255, g: 255, b: 255, a: 1 };

/** Slides of a presentation with something nothing draws (`Slide.pptx.missing`). */
export function missingSlides(p: Presentation): number {
  let n = 0;
  for (const sec of p.sections) for (const sl of sec.slides) if (sl.pptx?.missing?.length) n++;
  return n;
}

/** The placeholder ids a batch's slides use. */
export function usedPlaceholders(slides: readonly Slide[]): Set<string> {
  const used = new Set<string>();
  for (const s of slides) {
    if (s.backgroundMediaId?.startsWith(MEDIA_PREFIX)) used.add(s.backgroundMediaId);
    for (const o of s.objects)
      if (o.type === 'image' && o.mediaId.startsWith(MEDIA_PREFIX)) used.add(o.mediaId);
  }
  return used;
}

/**
 * `o` marked as a PowerPoint import's (`origin`, design/27 §3.1), unless the converter marked it already. A
 * slide set to show its PowerPoint picture draws that picture and only the objects without an origin, the
 * ones the operator added in ordo (`slideContent`, design/27 §5).
 */
export function imported<T extends SlideObject>(o: T): T {
  return o.origin ? o : { ...o, origin: { src: 'pptx' } };
}

/** A background picture with alpha as PowerPoint draws it: on a white rect over the slide area. */
export function backgroundOnWhite(
  mediaId: string,
  rect: { x: number; y: number; w: number; h: number },
): [ShapeObject, ImageObject] {
  const box = { x: rect.x, y: rect.y, w: rect.w, h: rect.h, rotation: 0 };
  const origin = { src: 'pptx', role: 'bg' };
  return [
    { id: newId(), type: 'shape', box, shape: 'rect', fill: WHITE, opacity: 1, radius: 0, origin },
    {
      id: newId(),
      type: 'image',
      box: { ...box },
      mediaId,
      fit: 'stretch',
      opacity: 1,
      radius: 0,
      origin: { ...origin },
    },
  ];
}

/**
 * Sections in slide order: each run of consecutive slides of one `p14:section` is an ordo section under its
 * name; slides in none are 'Slides'. Without sections, one 'Slides' section. Empty sections are left out.
 */
export function sectionsOf(drafts: readonly Draft[], info: readonly SectionInfo[]): Section[] {
  const of = new Map<number, number>();
  info.forEach((s, i) => {
    for (const idx of s.slides) if (!of.has(idx)) of.set(idx, i);
  });
  const out: Section[] = [];
  let cur: number | undefined | null = null;
  for (const d of drafts) {
    const s = of.get(d.ref.index);
    if (s !== cur || !out.length) {
      const label = s === undefined ? 'Slides' : logSafe(info[s]!.name, 60) || 'Slides';
      out.push({ id: newId(), label, short: '', slides: [] });
      cur = s;
    }
    out[out.length - 1]!.slides.push(d.slide);
  }
  return out;
}

/** Whether PowerPoint plays the show as a loop by itself: it loops, and every shown slide has a time. */
export function isLoop(drafts: readonly Draft[], loops: boolean): boolean {
  if (!loops) return false;
  const shown = drafts.filter((d) => !d.ref.hidden);
  return shown.length > 0 && shown.every((d) => (d.slide.durationMs ?? 0) > 0);
}

/** "Slide 5", "Slides 5 and 6", "Slides 2, 4 and 5", "Slides 2, 4, 5, 7, 9 and 12 others" (at most five numbers are named). */
export function slideList(numbers: readonly number[]): { text: string; plural: boolean } {
  const n = numbers.length;
  if (n === 1) return { text: `Slide ${numbers[0]}`, plural: false };
  if (n <= 5)
    return { text: `Slides ${numbers.slice(0, -1).join(', ')} and ${numbers[n - 1]}`, plural: true };
  return { text: `Slides ${numbers.slice(0, 5).join(', ')} and ${n - 5} others`, plural: true };
}

/**
 * The words of W9 and W10 (design/29 section 3; owner question OQ-XC2): a slide whose XML is past the bounds (`detail`), a slide
 * whose design is (`design`), and a slide cut at the shape or object cap (`shapes`). One table of strings.
 */
export function cutLine(kind: 'detail' | 'design' | 'shapes', numbers: readonly number[]): string {
  const { text, plural } = slideList(numbers);
  const save = 'In PowerPoint, save the artwork as an image and import again.';
  if (kind === 'detail')
    return `${text} ${plural ? 'have' : 'has'} too much drawing detail for ordo to read, so only ${plural ? 'their' : 'its'} text was imported. ${save}`;
  if (kind === 'design')
    return `${text} ${plural ? 'use' : 'uses'} a design with too much drawing detail for ordo to read, so the design's artwork was left out. ${save}`;
  return `${text} ${plural ? 'have' : 'has'} more shapes than ordo keeps on one slide, so the topmost shapes were left out.`;
}

/** The families the slides' text asks for, in first-use order. */
export function fontFamilies(slides: readonly Slide[]): string[] {
  const out = new Set<string>();
  for (const s of slides) for (const o of s.objects) if (o.type === 'text') out.add(o.style.fontFamily);
  return [...out];
}
