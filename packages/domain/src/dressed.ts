import type { Presentation, ShapeObject, Slide, SlideObject } from './schemas.ts';

/*
 * A deck's layouts on its slides (design/31 W13). A slide stores only what is its own; what its layout and the
 * layout `every` hold is put under it when it is drawn, so changing a logo changes no slide.
 */

/** The layout whose objects every slide shows. */
export const EVERY_LAYOUT = 'every';
/** What a slide-number box holds in place of the number. */
export const NUMBER_MARK = '#';
/** `origin.role` of a slide-number box. */
export const NUMBER_ROLE = 'slideNumber';

/** A layout's empty place for a picture; the picture that fills it is an ordinary one. */
export const isPictureFrame = (o: SlideObject): o is ShapeObject =>
  o.type === 'shape' && o.origin?.role === 'picture';

/** A slide without its empty picture places: only an editor shows them. */
export function withoutFrames(s: Slide): Slide {
  return s.objects.some(isPictureFrame) ? { ...s, objects: s.objects.filter((o) => !isPictureFrame(o)) } : s;
}

/** A full-slide shape or picture: what a layout's things are drawn over, not under. */
function backs(o: SlideObject): boolean {
  if (o.origin?.role === 'bg') return true;
  const b = o.box;
  return o.type !== 'text' && !b.rotation && b.x <= 2 && b.y <= 2 && b.x + b.w >= 1918 && b.y + b.h >= 1078;
}

/**
 * The background objects at the bottom of a slide: one shape, or from a PowerPoint file also the picture or gradient on
 * it. A new slide takes its layout's as its own, so they are never drawn as the layout's.
 */
export function backgroundOf(s: Pick<Slide, 'objects'>): SlideObject[] {
  const n = s.objects.findIndex((o) => o.origin?.role !== 'bg');
  return n < 0 ? s.objects : s.objects.slice(0, n);
}

/** What a layout adds to its slides: all but its boxes to fill in and its background. */
export function layoutArt(s: Slide): SlideObject[] {
  const under = backgroundOf(s).length;
  return s.objects.filter(
    (o, i) => !o.origin?.ph && o.origin?.role !== 'picture' && i >= under && !(i === 0 && backs(o)),
  );
}

function numbered(o: SlideObject, n: number): SlideObject {
  if (o.type !== 'text' || o.origin?.role !== NUMBER_ROLE) return o;
  const at = o.text.indexOf(NUMBER_MARK);
  if (at < 0) return o;
  const by = String(n).length - NUMBER_MARK.length;
  const move = (i: number) => (i > at ? i + by : i);
  return {
    ...o,
    text: o.text.slice(0, at) + n + o.text.slice(at + NUMBER_MARK.length),
    ...(o.runs ? { runs: o.runs.map((r) => ({ ...r, start: move(r.start), end: move(r.end) })) } : {}),
  };
}

/** What the deck's layouts put on slide `s`, the `n`th of the show, and how many of its own objects lie under it. */
export function dressing(
  p: Pick<Presentation, 'meta'>,
  s: Slide,
  n: number,
): { art: SlideObject[]; at: number } {
  const layouts = p.meta.layouts;
  // A slide the hub keeps as a file is drawn from that file.
  if (!layouts?.length || s.prerender) return { art: [], at: 0 };
  const own = layouts.find((l) => l.id === s.layout);
  const every = own?.plain ? undefined : layouts.find((l) => l.id === EVERY_LAYOUT);
  const art = [
    ...(every ? layoutArt(every.slide) : []),
    ...(own && own !== every ? layoutArt(own.slide) : []),
  ].map((o) => ({ ...numbered(o, n), id: `layout:${o.id}` }));
  let at = 0;
  while (at < s.objects.length && backs(s.objects[at]!)) at++;
  return { art, at };
}

type Made = { layouts: unknown; n: number; slide: Slide };
const made = new WeakMap<Slide, Made>();

function dress(p: Pick<Presentation, 'meta'>, s: Slide, n: number): Slide {
  const layouts = p.meta.layouts;
  if (!layouts?.length) return s;
  const hit = made.get(s);
  if (hit && hit.layouts === layouts && hit.n === n) return hit.slide;
  const { art, at } = dressing(p, s, n);
  const slide = art.length
    ? { ...s, objects: [...s.objects.slice(0, at), ...art, ...s.objects.slice(at)] }
    : s;
  made.set(s, { layouts, n, slide });
  return slide;
}

const decks = new WeakMap<object, Presentation>();

/** The deck with every slide as it is shown; the deck itself when its layouts add nothing. */
export function dressedDeck<P extends Pick<Presentation, 'meta' | 'sections'>>(p: P): P {
  if (!p.meta?.layouts?.length) return p;
  const hit = decks.get(p);
  if (hit) return hit as unknown as P;
  let n = 0;
  const out = {
    ...p,
    sections: p.sections.map((sec) => ({
      ...sec,
      slides: sec.slides.map((s) => dress(p, s, s.hidden ? n + 1 : ++n)),
    })),
  };
  decks.set(p, out as unknown as Presentation);
  return out;
}

/** The number slide `id` shows. */
export function slideNumber(p: Pick<Presentation, 'sections'>, id: string): number {
  let n = 0;
  for (const s of p.sections.flatMap((x) => x.slides)) {
    if (s.id === id) return n + 1;
    if (!s.hidden) n++;
  }
  return 1;
}

/** One slide as it is shown. */
export function dressedSlide(p: Pick<Presentation, 'meta' | 'sections'>, s: Slide): Slide {
  return p.meta?.layouts?.length ? dress(p, s, slideNumber(p, s.id)) : s;
}

/** What a screen is given of a deck: its slides as they are shown, without what only its editors need. */
export function shownDeck(p: Presentation): Presentation {
  const frames = p.sections.some((sec) => sec.slides.some((s) => s.objects.some(isPictureFrame)));
  if (!p.meta.layouts && !p.meta.themes && !p.meta.guides && !frames) return p;
  const { layouts: _l, themes: _t, guides: _g, ...meta } = p.meta;
  const { sections } = dressedDeck(p);
  return {
    ...p,
    meta,
    sections: frames ? sections.map((sec) => ({ ...sec, slides: sec.slides.map(withoutFrames) })) : sections,
  };
}
