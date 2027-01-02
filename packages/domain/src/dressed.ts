import type { Presentation, ShapeObject, Slide, SlideObject, TextObject } from './schemas.ts';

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
/** What PowerPoint and Google Slides store on a layout in place of the number: an import keeps it on its slides. */
const FILE_NUMBER = '‹#›';

/** A layout's empty place for a picture; the picture that fills it is an ordinary one. */
export const isPictureFrame = (o: SlideObject): o is ShapeObject =>
  o.type === 'shape' && o.origin?.role === 'picture';

/**
 * Something a ready-made layout draws: a step's number, a line, the shade under a title. The slide stores it as its own,
 * so that a build without that layout shows it too, and `origin.shapeId` says which step or point it is of.
 */
export const isLayoutPart = (o: SlideObject): boolean =>
  o.origin?.src === 'ordo' && o.origin.role === 'deco' && !o.origin.ph;

/** Whether part `o` stands beside nothing: its step or point (without one: the whole layout) has no words yet. */
function bare(s: Slide, o: SlideObject): boolean {
  const k = o.origin?.shapeId;
  let boxes = 0;
  for (const x of s.objects) {
    if (x.type !== 'text' || x.origin?.src !== 'ordo' || !x.origin.ph) continue;
    if (k !== undefined && /\D(\d+)$/.exec(x.origin.ph)?.[1] !== String(k)) continue;
    if (x.text.trim()) return false;
    boxes++;
  }
  return boxes > 0;
}
/** What only an editor shows whole: an empty picture place, what an empty box asks for, and a part beside no words. */
const forEditors =
  (s: Slide) =>
  (o: SlideObject): boolean =>
    isPictureFrame(o) || (o.type === 'text' && o.prompt !== undefined) || (isLayoutPart(o) && bare(s, o));

/**
 * A slide without what only an editor shows: its empty picture places, what its empty text boxes ask for, and what its
 * layout draws for words that are not written.
 */
export function withoutFrames(s: Slide): Slide {
  const hidden = forEditors(s);
  if (!s.objects.some(hidden)) return s;
  const objects = s.objects.flatMap((o): SlideObject[] => {
    if (isPictureFrame(o) || (isLayoutPart(o) && bare(s, o))) return [];
    if (o.type !== 'text' || o.prompt === undefined) return [o];
    const { prompt: _p, ...rest } = o;
    return [rest];
  });
  return { ...s, objects };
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

/** The ready-made layout whose picture is the whole slide. */
export const FULL_PICTURE = 'photo';

/** What a layout adds to its slides: all but its boxes to fill in, its background and what its slides store themselves. */
export function layoutArt(s: Slide): SlideObject[] {
  const under = backgroundOf(s).length;
  return s.objects.filter(
    (o, i) =>
      !o.origin?.ph &&
      o.origin?.role !== 'picture' &&
      !isLayoutPart(o) &&
      i >= under &&
      !(i === 0 && backs(o)),
  );
}

/** Where a text box keeps its slide's number: `[start, end)` of its text. */
function numberIn(o: SlideObject): [number, number] | undefined {
  if (o.type !== 'text' || !o.text) return undefined;
  const role = o.origin?.role === NUMBER_ROLE;
  if (!role && o.origin?.src !== 'pptx') return undefined;
  const file = o.text.indexOf(FILE_NUMBER);
  if (file >= 0) return [file, file + FILE_NUMBER.length];
  if (!role) return undefined;
  const at = o.text.indexOf(NUMBER_MARK);
  if (at >= 0) return [at, at + NUMBER_MARK.length];
  // An imported number box holds the number it had in its file (`liveNumbers`).
  const had = /^\s*(\d{1,4})\s*$/.exec(o.text);
  if (!had) return undefined;
  const from = o.text.indexOf(had[1]!);
  return [from, from + had[1]!.length];
}

const counted = new WeakMap<SlideObject, { n: number; o: SlideObject }>();

/** `o` with slide number `n` in place of its mark; `o` itself when it keeps none. The same object for the same `n`. */
export function numbered(o: SlideObject, n: number): SlideObject {
  const hit = counted.get(o);
  if (hit?.n === n) return hit.o;
  const at = numberIn(o);
  if (!at || o.type !== 'text') return o;
  const [from, to] = at;
  const by = String(n).length - (to - from);
  // A run's edge inside the mark goes to the number's own.
  const start = (i: number) => (i >= to ? i + by : Math.min(i, from));
  const end = (i: number) => (i > from ? Math.max(i, to) + by : i);
  const out: TextObject = {
    ...o,
    text: o.text.slice(0, from) + n + o.text.slice(to),
    ...(o.runs
      ? { runs: oneEach(o.runs.map((r) => ({ ...r, start: start(r.start), end: end(r.end) }))) }
      : {}),
  };
  counted.set(o, { n, o: out });
  return out;
}

/** Runs that no longer overlap: where the mark was split between looks, the number has the first one's. */
function oneEach<R extends { start: number; end: number }>(runs: R[]): R[] {
  let last = 0;
  return runs.flatMap((r) => {
    const start = Math.max(r.start, last);
    if (start >= r.end) return [];
    last = r.end;
    return [start === r.start ? r : { ...r, start }];
  });
}

/** Where offset `i` of the text `o` shows as slide `n` is in its own text; at an edge of the mark when in the number. */
export function storedOffset(o: SlideObject, n: number, i: number): number {
  const at = numberIn(o);
  if (!at) return i;
  const [from, to] = at;
  const end = from + String(n).length;
  return i >= end ? i - end + to : i > from ? to : i;
}

/** `text`, typed over what `o` shows as slide `n`, as `o` keeps it: with its mark where the number was left alone. */
export function storedText(o: TextObject, n: number, text: string): string {
  const at = numberIn(o);
  const shown = numbered(o, n);
  if (!at || shown.type !== 'text') return text;
  if (text === shown.text) return o.text;
  const [from, to] = at;
  const mark = o.text.slice(from, to);
  const end = from + String(n).length;
  if (text.startsWith(shown.text.slice(0, end)) && !/^\d/.test(text.slice(end)))
    return text.slice(0, from) + mark + text.slice(end);
  const rest = shown.text.slice(from);
  const cut = text.length - rest.length;
  if (cut >= 0 && text.endsWith(rest) && !/\d$/.test(text.slice(0, cut)))
    return text.slice(0, cut) + mark + text.slice(cut + end - from);
  return text;
}

/** `after` a change of the text of `before`: words typed over a file's number are words, no longer the slide's number. */
export function withoutTypedNumber(before: TextObject, after: TextObject): TextObject {
  const { origin } = before;
  if (origin?.role !== NUMBER_ROLE || after.text === before.text || after.text.includes(NUMBER_MARK))
    return after;
  return { ...after, origin: { ...origin, role: origin.ph ? 'body' : 'text' } };
}

/** `s` with its number in its own boxes, without what its layout draws. */
export function slideWithNumber(p: Pick<Presentation, 'sections'>, s: Slide): Slide {
  if (!s.objects.some((o) => !!numberIn(o))) return s;
  const n = slideNumber(p, s.id);
  return { ...s, objects: s.objects.map((o) => numbered(o, n)) };
}

/** A slide kept as a ready-made picture shows the number that was stored in it when the picture was made. */
const hasNumber = (s: Slide): boolean => !s.prerender && s.objects.some((o) => !!numberIn(o));
const withNumbers = (s: Slide, n: number): Slide =>
  hasNumber(s) ? { ...s, objects: s.objects.map((o) => numbered(o, n)) } : s;

/**
 * The slides of an imported deck, their number boxes made to follow the slide's place: those that hold the number the
 * slide has here. A deck that counts otherwise (from 0, say) keeps what its file shows.
 */
export function liveNumbers<P extends Pick<Presentation, 'sections'>>(p: P): P {
  let n = 0;
  return {
    ...p,
    sections: p.sections.map((sec) => ({
      ...sec,
      slides: sec.slides.map((s) => {
        const now = String(++n);
        const box = (o: SlideObject): o is TextObject =>
          o.type === 'text' && /^sldNum(:|$)/.test(o.origin?.ph ?? '') && o.text.trim() === now;
        if (!s.objects.some(box)) return s;
        return {
          ...s,
          objects: s.objects.map((o) => (box(o) ? { ...o, origin: { ...o.origin!, role: NUMBER_ROLE } } : o)),
        };
      }),
    })),
  };
}

/** What the deck's layouts put on slide `s`, its `n`th (without `n`: the number's mark as it is stored), and how many of its own objects lie under it. */
export function dressing(
  p: Pick<Presentation, 'meta'>,
  s: Slide,
  n?: number,
): { art: SlideObject[]; at: number } {
  const layouts = p.meta.layouts;
  // A slide the hub keeps as a file is drawn from that file.
  if (!layouts?.length || s.prerender) return { art: [], at: 0 };
  const own = layouts.find((l) => l.id === s.layout);
  const every = own?.plain ? undefined : layouts.find((l) => l.id === EVERY_LAYOUT);
  const art = [
    ...(every ? layoutArt(every.slide) : []),
    ...(own && own !== every ? layoutArt(own.slide) : []),
  ].map((o) => ({ ...(n === undefined ? o : numbered(o, n)), id: `layout:${o.id}` }));
  // On ordo's full-screen image the picture is the slide: what is on every slide stays under it.
  const under = (o: SlideObject) => (own?.id === FULL_PICTURE ? o.origin?.role === 'bg' : backs(o));
  let at = 0;
  while (at < s.objects.length && under(s.objects[at]!)) at++;
  return { art, at };
}

/**
 * Whether the deck draws on `s` what the slide does not store: `more` when what is stored lacks it (a layout's objects,
 * a number still stored as its mark), `number` when it stores the number it had.
 */
export function drawsOver(p: Pick<Presentation, 'meta'>, s: Slide): 'more' | 'number' | undefined {
  const { prerender: _, ...own } = s;
  if (dressing(p, own).art.length) return 'more';
  const boxes = s.objects.filter((o) => !!numberIn(o)) as TextObject[];
  if (!boxes.length) return undefined;
  return boxes.some((o) => o.text.includes(FILE_NUMBER) || o.text.includes(NUMBER_MARK)) ? 'more' : 'number';
}

type Made = { layouts: unknown; n: number; slide: Slide };
const made = new WeakMap<Slide, Made>();

function dress(p: Pick<Presentation, 'meta'>, s: Slide, n: number): Slide {
  const layouts = p.meta.layouts;
  if (!layouts?.length && !hasNumber(s)) return s;
  const hit = made.get(s);
  if (hit && hit.layouts === layouts && hit.n === n) return hit.slide;
  const { art, at } = dressing(p, s, n);
  const own = withNumbers(s, n);
  const slide = art.length
    ? { ...own, objects: [...own.objects.slice(0, at), ...art, ...own.objects.slice(at)] }
    : own;
  made.set(s, { layouts, n, slide });
  return slide;
}

const decks = new WeakMap<object, Presentation>();

/** The deck with every slide as it is shown; the deck itself when nothing is added to any. */
export function dressedDeck<P extends Pick<Presentation, 'meta' | 'sections'>>(p: P): P {
  if (!p.meta?.layouts?.length && !p.sections.some((sec) => sec.slides.some(hasNumber))) return p;
  const hit = decks.get(p);
  if (hit) return hit as unknown as P;
  let n = 0;
  const out = {
    ...p,
    sections: p.sections.map((sec) => ({
      ...sec,
      slides: sec.slides.map((s) => dress(p, s, ++n)),
    })),
  };
  decks.set(p, out as unknown as Presentation);
  return out;
}

/** The number slide `id` shows: its place in the deck, hidden slides counted, as the slide list and both programs do. */
export function slideNumber(p: Pick<Presentation, 'sections'>, id: string): number {
  return Math.max(1, p.sections.flatMap((x) => x.slides).findIndex((s) => s.id === id) + 1);
}

/** One slide as it is shown. */
export function dressedSlide(p: Pick<Presentation, 'meta' | 'sections'>, s: Slide): Slide {
  return p.meta?.layouts?.length || hasNumber(s) ? dress(p, s, slideNumber(p, s.id)) : s;
}

/** What a screen is given of a deck: its slides as they are shown, without what only its editors need. */
export function shownDeck(p: Presentation): Presentation {
  const frames = p.sections.some((sec) => sec.slides.some((s) => s.objects.some(forEditors(s))));
  // Without layouts only a slide's own number is put in: that of a file's slide, or of one pasted from another deck.
  if (!p.meta.layouts && !p.meta.themes && !p.meta.guides && !frames) return dressedDeck(p);
  const { layouts: _l, themes: _t, guides: _g, ...meta } = p.meta;
  const { sections } = dressedDeck(p);
  return {
    ...p,
    meta,
    sections: frames ? sections.map((sec) => ({ ...sec, slides: sec.slides.map(withoutFrames) })) : sections,
  };
}
