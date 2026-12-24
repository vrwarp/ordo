import {
  DEFAULT_FONT,
  type DeckLook,
  newId,
  NUMBER_ROLE,
  type Presentation,
  type Rgba,
  type ShapeObject,
  type Slide,
  type SlideObject,
  type TextObject,
  type TextRun,
} from '@ordo/domain';
import { contrastRatio } from '../pickDeckColour.ts';

/**
 * The deck look (design/31 W3): fonts, colours and background changed in one place. Pure. A box follows the look
 * when it is a placeholder (`origin.ph`: a layout's box, or an imported PowerPoint or Google Slides one) and still
 * has the old look's value in that field, so what someone restyled by hand keeps its own choice.
 */

const same = (a: Rgba | undefined, b: Rgba | undefined) =>
  !!a && !!b && a.r === b.r && a.g === b.g && a.b === b.b && a.a === b.a;

export const isTitleBox = (o: SlideObject): boolean => /^(title|ctrTitle)/i.test(o.origin?.ph ?? '');
const isBodyBox = (o: SlideObject): boolean =>
  (!!o.origin?.ph && !isTitleBox(o)) || o.origin?.role === NUMBER_ROLE;

/** Whether `o` is the slide's plain background, which Decks changes as a colour and never as a thing on the slide. */
export const isBackdrop = (s: Slide | undefined, o: SlideObject): boolean =>
  !!s && s.objects[0]?.id === o.id && !!plainBackdrop(s);

/** The solid backdrop a look owns: the unlocked, plain `role: 'bg'` rectangle at the bottom of a slide. */
export function plainBackdrop(s: Slide): (ShapeObject & { fill: Rgba }) | undefined {
  const o = s.objects[0];
  if (o?.type !== 'shape' || o.origin?.role !== 'bg' || o.locked || o.gradient || !o.fill) return undefined;
  return o as ShapeObject & { fill: Rgba };
}

export function backdrop(fill: Rgba): ShapeObject {
  return {
    id: newId(),
    type: 'shape',
    shape: 'rect',
    box: { x: 0, y: 0, w: 1920, h: 1080, rotation: 0 },
    fill,
    opacity: 1,
    radius: 0,
    origin: { src: 'ordo', role: 'bg' },
  };
}

export const DEFAULT_LOOK: DeckLook = {
  titleFont: DEFAULT_FONT,
  bodyFont: DEFAULT_FONT,
  title: { r: 23, g: 37, b: 63, a: 1 },
  body: { r: 51, g: 60, b: 77, a: 1 },
  background: { r: 255, g: 255, b: 255, a: 1 },
};

/** Ready-made colours; the fonts stay the deck's. */
export const LOOK_PRESETS: readonly {
  name: string;
  look: Pick<DeckLook, 'title' | 'body' | 'background'>;
}[] = [
  { name: 'Paper', look: DEFAULT_LOOK },
  {
    name: 'Night',
    look: {
      title: { r: 255, g: 255, b: 255, a: 1 },
      body: { r: 214, g: 221, b: 232, a: 1 },
      background: { r: 17, g: 24, b: 39, a: 1 },
    },
  },
  {
    name: 'Forest',
    look: {
      title: { r: 253, g: 230, b: 168, a: 1 },
      body: { r: 240, g: 246, b: 240, a: 1 },
      background: { r: 20, g: 61, b: 48, a: 1 },
    },
  },
  {
    name: 'Warm',
    look: {
      title: { r: 154, g: 52, b: 18, a: 1 },
      body: { r: 68, g: 52, b: 44, a: 1 },
      background: { r: 255, g: 247, b: 237, a: 1 },
    },
  },
  {
    name: 'Ocean',
    look: {
      title: { r: 255, g: 255, b: 255, a: 1 },
      body: { r: 219, g: 234, b: 254, a: 1 },
      background: { r: 30, g: 64, b: 175, a: 1 },
    },
  },
];

/** The values, the most used first; the same by their JSON. */
function byUse<T>(values: readonly T[]): T[] {
  const n = new Map<string, { v: T; n: number }>();
  for (const v of values) {
    const k = JSON.stringify(v);
    const e = n.get(k) ?? { v, n: 0 };
    e.n++;
    n.set(k, e);
  }
  return [...n.values()].sort((a, b) => b.n - a.n).map((e) => e.v);
}
const usual = <T>(values: readonly T[]): T | undefined => byUse(values)[0];

/** What a box's words look like: its first run's font and colour where that run covers the first line. */
function shown(o: TextObject): { font: string; color: Rgba } {
  const nl = o.text.indexOf('\n');
  const end = nl < 0 ? o.text.length : nl;
  const r = o.runs?.find((x) => x.start === 0 && x.end >= end && end > 0);
  return { font: r?.fontFamily ?? o.style.fontFamily, color: r?.color ?? o.style.color };
}

/** The deck's look: the stored one, else what most of its placeholder boxes and plain backgrounds use. */
export function lookOf(p: Presentation): DeckLook {
  if (p.meta.look) return p.meta.look;
  const slides = p.sections.flatMap((s) => s.slides);
  const texts = slides.flatMap((s) => s.objects.filter((o): o is TextObject => o.type === 'text'));
  const titles = texts.filter(isTitleBox).map(shown);
  const bodies = texts.filter(isBodyBox).map(shown);
  return {
    titleFont: usual(titles.map((x) => x.font)) ?? DEFAULT_LOOK.titleFont,
    bodyFont: usual(bodies.map((x) => x.font)) ?? DEFAULT_LOOK.bodyFont,
    title: usual(titles.map((x) => x.color)) ?? DEFAULT_LOOK.title,
    body: usual(bodies.map((x) => x.color)) ?? DEFAULT_LOOK.body,
    background: usual(slides.flatMap((s) => plainBackdrop(s)?.fill ?? [])) ?? DEFAULT_LOOK.background,
  };
}

const DARK: Rgba = { r: 17, g: 17, b: 17, a: 1 };

/**
 * The look for a new slide: the deck's, on a background its words can be read on. An imported deck's light words are
 * often on its photographs, which are no colour, while its few plain slides are white: the look is guessed from both.
 * A look someone chose (`meta.look`) is kept unless the words would all but vanish.
 */
export function newSlideLook(p: Presentation): DeckLook {
  const look = lookOf(p);
  const least = p.meta.look ? 1.5 : 3;
  const reads = (c: Rgba, bg: Rgba) => contrastRatio(c, bg) >= least;
  if (reads(look.title, look.background) && reads(look.body, look.background)) return look;
  const plain = byUse(p.sections.flatMap((s) => s.slides.flatMap((x) => plainBackdrop(x)?.fill ?? [])));
  const all = [look.background, ...plain, DEFAULT_LOOK.background, DARK];
  const background =
    all.find((bg) => reads(look.title, bg) && reads(look.body, bg)) ??
    all.find((bg) => reads(look.body, bg)) ??
    look.background;
  return { ...look, background, title: reads(look.title, background) ? look.title : look.body };
}

function restyle(
  o: TextObject,
  was: { font: string; color: Rgba },
  to: { font: string; color: Rgba },
): TextObject {
  const font = (f: string | undefined) => (f === was.font && was.font !== to.font ? to.font : f);
  const color = (c: Rgba | undefined) => (same(c, was.color) && !same(was.color, to.color) ? to.color : c);
  let changed = false;
  const style = { ...o.style };
  if (font(style.fontFamily) !== style.fontFamily) {
    style.fontFamily = to.font;
    changed = true;
  }
  if (color(style.color) !== style.color) {
    style.color = to.color;
    changed = true;
  }
  const runs = o.runs?.map((r): TextRun => {
    const f = font(r.fontFamily);
    const c = color(r.color);
    if (f === r.fontFamily && c === r.color) return r;
    changed = true;
    return { ...r, ...(f !== undefined ? { fontFamily: f } : {}), ...(c !== undefined ? { color: c } : {}) };
  });
  return changed ? { ...o, style, ...(runs ? { runs } : {}) } : o;
}

function dress(s: Slide, was: DeckLook, to: DeckLook): Slide {
  let changed = false;
  const objects = s.objects.map((o, i): SlideObject => {
    if (o.locked) return o;
    let next = o;
    if (i === 0 && plainBackdrop(s) && same(plainBackdrop(s)!.fill, was.background))
      next = same(was.background, to.background) ? o : ({ ...o, fill: to.background } as SlideObject);
    else if (o.type === 'text' && isTitleBox(o))
      next = restyle(o, { font: was.titleFont, color: was.title }, { font: to.titleFont, color: to.title });
    else if (o.type === 'text' && isBodyBox(o))
      next = restyle(o, { font: was.bodyFont, color: was.body }, { font: to.bodyFont, color: to.body });
    if (next !== o) changed = true;
    return next;
  });
  return changed ? { ...s, objects } : s;
}

/** The deck with look `to`; one undo step. */
export function applyDeckLook(p: Presentation, to: DeckLook): Presentation {
  const was = lookOf(p);
  return {
    ...p,
    meta: {
      ...p.meta,
      look: to,
      ...(p.meta.layouts
        ? { layouts: p.meta.layouts.map((l) => ({ ...l, slide: dress(l.slide, was, to) })) }
        : {}),
    },
    sections: p.sections.map((sec) => {
      const slides = sec.slides.map((s) => dress(s, was, to));
      return slides.some((s, i) => s !== sec.slides[i]) ? { ...sec, slides } : sec;
    }),
  };
}

/** A slide as its own deck shows it: the background it takes from that deck goes with it to another one. */
export function withItsBackground(s: Slide, deck: Pick<Presentation, 'backgroundMediaId'>): Slide {
  return s.backgroundMediaId || !deck.backgroundMediaId
    ? s
    : { ...s, backgroundMediaId: deck.backgroundMediaId };
}
