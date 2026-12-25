import { canonicalJson } from './palette.ts';
import { REFIT_HELD_ON, STORED_FIT_HOLD_ON } from './pptxWeb016.ts';
import type { Presentation, Slide, SlideObject, TextObject, TextStyle } from './schemas.ts';

/*
 * 0.16.0 N4 (`STORED_FIT_HOLD_ON`, design/27 §11 "Unedited imported boxes"): an imported shrink-to-fit box carries
 * `TextStyle.fitHold` until it is edited. The renderer draws a marked box at PowerPoint's stored scale even when its
 * text overflows there; an edit that can move its lines (its text, a run's face, size or spacing, its paragraph
 * styles, its box's width or height, a box style field other than the paint-only ones) drops the mark, so the
 * engine fits it again as an edited box is fitted. Moving, turning, recolouring or re-anchoring the box keeps it. A
 * copy of an unedited box keeps it too, as PowerPoint keeps the stored scale on a duplicate: a box new to its slide
 * (a duplicated slide's, a pasted one) keeps the mark only when a marked box of the state before lays out as it does.
 * Otherwise the mark is never given: an existing box without it before the edit (a style taken from another box) or
 * a new box no marked box matches leaves without it. Pure: the editor calls it on every change, the live text fix on
 * its edit.
 */

/** Box style fields that never move a line: a box differing only in these keeps its mark. */
const PAINT_ONLY_STYLE: ReadonlySet<string> = new Set<keyof TextStyle>([
  'color',
  'outline',
  'shadow',
  'fill',
  'glow',
  'underline',
  'paint',
  'lineMask',
  'align',
  'valign',
  'justify',
  'fitHold',
]);

/** Run fields that never move a line. */
const PAINT_ONLY_RUN: ReadonlySet<string> = new Set([
  'color',
  'outline',
  'shadow',
  'highlight',
  'underline',
  'strike',
]);

/** Object fields compared on their own (`box`, `style`, `runs`) or never moving a line. */
const OBJECT_SKIP: ReadonlySet<string> = new Set([
  'id',
  'box',
  'style',
  'runs',
  'opacity',
  'name',
  'locked',
  'lock',
]);

function without(o: object, skip: ReadonlySet<string>): Record<string, unknown> {
  const out: Record<string, unknown> = {};
  for (const [k, v] of Object.entries(o)) if (!skip.has(k) && v !== undefined) out[k] = v;
  return out;
}

/** What of a text object can move its lines: everything but its place, turn and paint. */
function layoutOf(o: TextObject): string {
  return canonicalJson({
    w: o.box.w,
    h: o.box.h,
    style: without(o.style, PAINT_ONLY_STYLE),
    // A run that only paints (a colour, a highlight) moves no line: it is left out, so recolouring a word that had
    // no run before keeps the mark.
    runs: (o.runs ?? []).map((r) => without(r, PAINT_ONLY_RUN)).filter((r) => Object.keys(r).length > 2),
    rest: without(o, OBJECT_SKIP),
  });
}

/** `o` without its mark (itself when it has none). */
export function withoutFitHold<T extends SlideObject>(o: T): T {
  if (o.type !== 'text' || o.style.fitHold === undefined) return o;
  const { fitHold: _, ...style } = o.style;
  return { ...o, style } as T;
}

/**
 * `next` with its mark only if `prev` had it and nothing that can move `next`'s lines changed (see above). `next`
 * itself when that holds or it has no mark.
 */
export function releaseFitHold(prev: SlideObject | undefined, next: TextObject): TextObject {
  if (next.style.fitHold === undefined) return next;
  if (prev?.type === 'text' && prev.style.fitHold === true && next.style.fitHold === true)
    if (prev === next || layoutOf(prev) === layoutOf(next)) return next;
  return withoutFitHold(next);
}

/**
 * The layouts of the marked boxes of `prev`, built when first asked: what a new box must match to keep its mark (a
 * copy of an unedited box).
 */
function heldLayouts(prev: Presentation): () => ReadonlySet<string> {
  let set: Set<string> | undefined;
  return () => {
    if (!set) {
      set = new Set();
      for (const sec of prev.sections)
        for (const sl of sec.slides)
          for (const o of sl.objects) if (o.type === 'text' && o.style.fitHold === true) set.add(layoutOf(o));
    }
    return set;
  };
}

function releaseSlide(prev: Slide | undefined, next: Slide, held: () => ReadonlySet<string>): Slide {
  if (prev === next) return next;
  let objects: SlideObject[] | undefined;
  let byId: Map<string, SlideObject> | undefined;
  next.objects.forEach((o, i) => {
    if (o.type !== 'text' || o.style.fitHold === undefined) return;
    byId ??= new Map((prev?.objects ?? []).map((p) => [p.id, p]));
    const before = byId.get(o.id);
    // A box new to its slide: a copy of an unedited box (the same layout, marked) keeps the mark.
    if (before === undefined && o.style.fitHold === true && held().has(layoutOf(o))) return;
    const r = releaseFitHold(before, o);
    if (r === o) return;
    objects ??= [...next.objects];
    objects[i] = r;
  });
  return objects ? { ...next, objects } : next;
}

/**
 * `next` (an edit of `prev`) with the mark dropped from every box the edit changed as above. Slides are matched by
 * id, objects by id within their slide (a box new to its slide by its layout among `prev`'s marked boxes); unchanged sections and slides are skipped by identity, so a keystroke costs
 * the slides it touched. `next` itself when nothing is dropped; with the switch off (`on` false) always `next`.
 */
export function releaseFitHolds(
  prev: Presentation,
  next: Presentation,
  on = STORED_FIT_HOLD_ON,
): Presentation {
  if (!on || prev === next) return next;
  let slidesById: Map<string, Slide> | undefined;
  let sections: Presentation['sections'] | undefined;
  const held = heldLayouts(prev);
  next.sections.forEach((sec, si) => {
    if (prev.sections[si] === sec) return;
    let slides: Slide[] | undefined;
    sec.slides.forEach((sl, i) => {
      if (prev.sections[si]?.slides[i] === sl) return;
      if (!slidesById) {
        slidesById = new Map();
        for (const s of prev.sections) for (const x of s.slides) slidesById.set(x.id, x);
      }
      const r = releaseSlide(slidesById.get(sl.id), sl, held);
      if (r === sl) return;
      slides ??= [...sec.slides];
      slides[i] = r;
    });
    if (!slides) return;
    sections ??= [...next.sections];
    sections[si] = { ...sec, slides };
  });
  return sections ? { ...next, sections } : next;
}

/**
 * Whether the editor's 'Re-fit text' changes `style` (operator `ops/text.ts` `refitText`): a stored scale, or, with
 * `REFIT_HELD_ON`, a shrink-to-fit box's import mark (an unedited imported box storing no scale, drawn at full size).
 */
export function canRefit(style: TextStyle, refitHeld = REFIT_HELD_ON): boolean {
  return style.fitScale !== undefined || (refitHeld && style.autofit === 'shrink' && style.fitHold === true);
}
