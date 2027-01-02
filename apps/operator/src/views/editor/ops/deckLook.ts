import {
  DEFAULT_FONT,
  type DeckColors,
  type DeckLook,
  type DeckTheme,
  dressedSlide,
  FULL_PICTURE,
  hexToRgba,
  isLayoutPart,
  isPictureFrame,
  newId,
  NUMBER_ROLE,
  type Presentation,
  type Rgba,
  type ShapeObject,
  type ThemeColor,
  type Slide,
  type SlideObject,
  type TextObject,
  type TextRun,
} from '@ordo/domain';
import { autoRole } from '../../../lib/autoInk.ts';
import { type ColorSwatch, contrastRatio } from '../../../components/colorMath.ts';
import { followTheme, withBackdrops } from './themeLinks.ts';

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

type LookColours = Pick<DeckLook, 'title' | 'body' | 'background'>;
export type LookPreset = {
  name: string;
  look: LookColours & Partial<Pick<DeckLook, 'titleFont' | 'bodyFont'>>;
  /** Colours that go with it, offered in the colour picker. */
  accents: readonly Rgba[];
};

const preset = (
  name: string,
  [title, body, background]: readonly [string, string, string],
  accents: string,
  fonts: Partial<Pick<DeckLook, 'titleFont' | 'bodyFont'>> = {},
): LookPreset => ({
  name,
  look: {
    title: hexToRgba(title),
    body: hexToRgba(body),
    background: hexToRgba(background),
    ...fonts,
  },
  accents: accents.split(' ').map((x) => hexToRgba(x)),
});
const BOOK = { titleFont: 'Caladea', bodyFont: 'Carlito' };

/** Ready-made themes. One without fonts leaves the deck's; the others name only fonts that come with the hub. */
export const LOOK_PRESETS: readonly LookPreset[] = [
  preset('Paper', ['#17253f', '#333c4d', '#ffffff'], '#1d4ed8 #c2410c #15803d #a16207 #7e22ce #0f766e'),
  preset('Night', ['#ffffff', '#d6dde8', '#111827'], '#60a5fa #fbbf24 #34d399 #f87171 #c084fc #22d3ee'),
  preset('Forest', ['#fde6a8', '#f0f6f0', '#143d30'], '#e9c46a #86efac #f4a261 #7dd3c0 #f9b4ab #a7c957'),
  preset('Warm', ['#9a3412', '#44342c', '#fff7ed'], '#c2410c #a16207 #be123c #4d7c0f #86198f #0f766e'),
  preset('Ocean', ['#ffffff', '#dbeafe', '#1e40af'], '#fde68a #93c5fd #6ee7b7 #fdba74 #f9a8d4 #67e8f9'),
  preset('Sky', ['#0c4a6e', '#1e3a4c', '#e6f2fb'], '#0369a1 #b45309 #0f766e #be123c #6d28d9 #3f6212'),
  preset('Stone', ['#292524', '#44403c', '#e7e5e4'], '#9a3412 #3f6212 #155e75 #86198f #92400e #1e40af'),
  preset('Olive', ['#4b5320', '#3a3d2c', '#f4f3e8'], '#5f6f1f #a14a16 #8a6500 #2f6f62 #8c2f39 #4a5a8a'),
  preset('Black', ['#ffffff', '#e5e5e5', '#000000'], '#facc15 #38bdf8 #4ade80 #fb923c #f472b6 #a78bfa'),
  preset(
    'Advent',
    ['#f3e3b3', '#ece6f5', '#2e1a47'],
    '#e8c468 #c4a7e7 #f2a7c3 #8ecae6 #a3d9a5 #f4a261',
    BOOK,
  ),
  preset(
    'Easter',
    ['#7a4b00', '#44403c', '#fffbea'],
    '#a16207 #4d7c0f #a21caf #0369a1 #be185d #0f766e',
    BOOK,
  ),
  preset(
    'Candlelight',
    ['#ffcf8a', '#f5e9dc', '#1c1410'],
    '#f59e0b #e07a5f #d4a373 #a3b18a #8ecae6 #e5989b',
    BOOK,
  ),
  preset('Wine', ['#ffffff', '#f7e1e4', '#5c1226'], '#f2cc8f #f4acb7 #a3d9c9 #ffb385 #cdb4db #9ad1f5', BOOK),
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
  // What a layout sets in white on a picture, or in the accent colour, is not what the deck's words look like.
  const slides = p.sections.flatMap((s) => s.slides).filter((s) => s.layout !== FULL_PICTURE);
  const texts = slides.flatMap((s) =>
    s.objects.filter((o): o is TextObject => o.type === 'text' && !isAccentBox(o)),
  );
  const titles = texts.filter(isTitleBox).map(shown);
  const bodies = texts.filter(isBodyBox).map(shown);
  const inks = (of: typeof titles) => of.map((x) => x.color).filter((c) => !autoRole(c));
  return {
    titleFont: usual(titles.map((x) => x.font)) ?? DEFAULT_LOOK.titleFont,
    bodyFont: usual(bodies.map((x) => x.font)) ?? DEFAULT_LOOK.bodyFont,
    title: usual(inks(titles)) ?? DEFAULT_LOOK.title,
    body: usual(inks(bodies)) ?? DEFAULT_LOOK.body,
    background: usual(slides.flatMap((s) => plainBackdrop(s)?.fill ?? [])) ?? DEFAULT_LOOK.background,
  };
}

const DARK: Rgba = { r: 17, g: 17, b: 17, a: 1 };

/** `look` on the first background its words can be read on: its own, one of `others`, then white or near black. */
function readable(look: DeckLook, least: number, others: readonly Rgba[]): DeckLook {
  const reads = (c: Rgba, bg: Rgba) => contrastRatio(c, bg) >= least;
  if (reads(look.title, look.background) && reads(look.body, look.background)) return look;
  const all = [look.background, ...others, DEFAULT_LOOK.background, DARK];
  const background =
    all.find((bg) => reads(look.title, bg) && reads(look.body, bg)) ??
    all.find((bg) => reads(look.body, bg)) ??
    look.background;
  return { ...look, background, title: reads(look.title, background) ? look.title : look.body };
}

/** A theme of the deck's file as a look: its own, on a background its words can be read on. */
export const themeLook = (t: DeckTheme): DeckLook =>
  readable(t.look, 3, [t.colors.lt1, t.colors.dk1, t.colors.lt2, t.colors.dk2]);

/** The theme of the deck's file that slide `s`, or the layout it was made with (or is), belongs to. */
export function deckThemeOf(p: Presentation, s: Slide | undefined): DeckTheme | undefined {
  if (!s || !p.meta.themes?.length) return undefined;
  const id = s.theme ?? p.meta.layouts?.find((l) => l.id === s.layout || l.slide.id === s.id)?.theme;
  return id ? p.meta.themes.find((t) => t.id === id) : undefined;
}

/**
 * The look for a new slide after `after`: the one chosen for every slide (`meta.look`), else that of the slide's own
 * theme, else the deck's; always on a background its words can be read on. An imported deck's light words are often
 * on its photographs, which are no colour, while its few plain slides are white: the look is guessed from both.
 * A chosen look is kept unless the words would all but vanish.
 */
export function newSlideLook(p: Presentation, after?: Slide): DeckLook {
  const theme = p.meta.look ? undefined : deckThemeOf(p, after);
  if (theme) return themeLook(theme);
  const plain = byUse(p.sections.flatMap((s) => s.slides.flatMap((x) => plainBackdrop(x)?.fill ?? [])));
  return readable(lookOf(p), p.meta.look ? 1.5 : 3, plain);
}

/** The deck as a new slide after `after` sees it, for what makes slides in the deck's look. */
export const inThemeOf = (p: Presentation, after: Slide | undefined): Presentation =>
  !p.meta.look && deckThemeOf(p, after) ? { ...p, meta: { ...p.meta, look: newSlideLook(p, after) } } : p;

const sameColours = (a: LookColours, b: LookColours) =>
  same(a.title, b.title) && same(a.body, b.body) && same(a.background, b.background);
export const sameLook = (a: DeckLook, b: DeckLook): boolean =>
  sameColours(a, b) && a.titleFont === b.titleFont && a.bodyFont === b.bodyFont;

/** The theme colours a picker offers, in the order PowerPoint has them, with their names for a screen reader. */
const COLOUR_NAMES: readonly (readonly [keyof DeckColors & ThemeColor, string])[] = [
  ['lt1', 'Theme light 1'],
  ['dk1', 'Theme dark 1'],
  ['lt2', 'Theme light 2'],
  ['dk2', 'Theme dark 2'],
  ['accent1', 'Theme accent 1'],
  ['accent2', 'Theme accent 2'],
  ['accent3', 'Theme accent 3'],
  ['accent4', 'Theme accent 4'],
  ['accent5', 'Theme accent 5'],
  ['accent6', 'Theme accent 6'],
  ['hlink', 'Theme link'],
];

/** Each is linked to the theme: what is painted with it follows the deck to another one. */
function named(list: readonly (readonly [string, Rgba, ThemeColor])[]): ColorSwatch[] {
  const out: ColorSwatch[] = [];
  for (const [name, { r, g, b, a }, theme] of list) {
    const color = { r, g, b, a, theme };
    if (!out.some((x) => same(x.color, color))) out.push({ color, name });
  }
  return out;
}

/** A look's colours with the accents that go with it. */
export const lookColors = (look: LookColours, accents: readonly Rgba[] = []): ColorSwatch[] =>
  named([
    ['Theme background', look.background, 'background'],
    ['Theme title', look.title, 'title'],
    ['Theme words', look.body, 'body'],
    ...accents
      .slice(0, 6)
      .map((c, i) => [`Theme accent ${i + 1}`, c, `accent${i + 1}` as ThemeColor] as const),
  ]);

/**
 * The colour a layout sets a number or a date in: the first accent of the theme `look` was taken from that can be read on
 * its background, else the colour of its titles.
 */
export function accentOf(look: DeckLook, p?: Pick<Presentation, 'meta'>): Rgba {
  const t = p?.meta.themes?.find((x) => sameColours(themeLook(x), look))?.colors;
  const accents = t
    ? [t.accent1, t.accent2, t.accent3, t.accent4, t.accent5, t.accent6]
    : (LOOK_PRESETS.find((x) => sameColours(x.look, look))?.accents ?? []);
  return accents.find((c) => contrastRatio(c, look.background) >= 3) ?? look.title;
}
/** The boxes a layout sets in the accent colour. */
export const isAccentBox = (o: SlideObject): boolean =>
  o.origin?.src === 'ordo' && /^(title:number|body:when\d)$/.test(o.origin.ph ?? '');

/** The theme of the deck's file that look `look` was taken from. */
export function themeOfLook(p: Presentation, look: DeckLook, s?: Slide): DeckTheme | undefined {
  const mine = deckThemeOf(p, s);
  const all = [...(mine ? [mine] : []), ...(p.meta.themes ?? [])];
  return all.find((t) => sameLook(themeLook(t), look)) ?? all.find((t) => sameColours(themeLook(t), look));
}

/** The colours of the theme that look `look` was taken from, one of the deck's or a ready-made one; else its own. */
export function colorsOfLook(p: Presentation, look: DeckLook, s?: Slide): ColorSwatch[] {
  const theme = themeOfLook(p, look, s);
  if (theme) return named(COLOUR_NAMES.map(([k, name]) => [name, theme.colors[k], k]));
  return lookColors(look, LOOK_PRESETS.find((x) => sameColours(x.look, look))?.accents);
}

/** The theme colours on slide `s`; none for a deck that names no theme and is in no ready-made one. */
export function themeColors(p: Presentation, s: Slide | undefined): ColorSwatch[] {
  if (p.meta.look) return colorsOfLook(p, p.meta.look, s);
  const theme = deckThemeOf(p, s);
  if (theme) return named(COLOUR_NAMES.map(([k, name]) => [name, theme.colors[k], k]));
  const look = lookOf(p);
  return LOOK_PRESETS.some((x) => sameColours(x.look, look)) ? colorsOfLook(p, look) : [];
}

/** `o` with its fonts and colours, and those of its runs, through `font` and `color`. */
function restyle(o: TextObject, font: (f: string) => string, color: (c: Rgba) => Rgba): TextObject {
  let changed = false;
  const next = <T>(v: T, fn: (v: T) => T): T => {
    const to = fn(v);
    if (to !== v) changed = true;
    return to;
  };
  // One linked to the theme goes its own way (`followTheme`).
  const own = color;
  color = (c) => (c.theme ? c : own(c));
  const style = {
    ...o.style,
    fontFamily: next(o.style.fontFamily, font),
    color: next(o.style.color, color),
  };
  const runs = o.runs?.map(
    (r): TextRun => ({
      ...r,
      ...(r.fontFamily !== undefined ? { fontFamily: next(r.fontFamily, font) } : {}),
      ...(r.color !== undefined ? { color: next(r.color, color) } : {}),
    }),
  );
  return changed ? { ...o, style, ...(runs ? { runs } : {}) } : o;
}

/**
 * The colours the words of `o` may lie on, on the slide `s` as it is shown: those of the shapes under the middle of its
 * box, down to one that surely covers it. Undefined over a picture, which has none that is known.
 */
export function under(
  p: Pick<Presentation, 'backgroundMediaId'>,
  s: Slide,
  o: Pick<SlideObject, 'id' | 'box'>,
): Rgba[] | undefined {
  if (s.imported?.imageMediaId) return undefined;
  const [x, y] = [o.box.x + o.box.w / 2, o.box.y + o.box.h / 2];
  const out: Rgba[] = [];
  const at = s.objects.findIndex((q) => q.id === o.id);
  for (const q of s.objects.slice(0, Math.max(0, at)).reverse()) {
    const b = q.box;
    const all = q.origin?.role === 'bg';
    if (!all && (x < b.x || y < b.y || x > b.x + b.w || y > b.y + b.h)) continue;
    if (q.type === 'image') return undefined;
    if (q.type !== 'shape' || q.opacity < 0.9) continue;
    if (q.gradient?.stops.length) out.push(...q.gradient.stops.map((g) => g.color));
    else if ((q.fill?.a ?? 0) >= 0.9) out.push(q.fill!);
    else continue;
    // A drawn outline may be a frame with nothing in its middle: what is under it counts too.
    if (all || !q.geom) return out;
  }
  return s.backgroundMediaId || p.backgroundMediaId ? undefined : [...out, { r: 0, g: 0, b: 0, a: 1 }];
}

/**
 * The colour of what the empty box `o` asks for: that of its words, or white or black where they could not be read. It is
 * paler than words are, unless it could then not be read. `s` is the slide as it is shown.
 */
export function promptColor(p: Pick<Presentation, 'backgroundMediaId'>, s: Slide, o: TextObject): Rgba {
  const on = under(p, s, o);
  const least = (c: Rgba) => (on ? Math.min(...on.map((bg) => contrastRatio(c, bg))) : 3);
  const [own, white, black] = [o.style.color, DEFAULT_LOOK.background, DARK];
  const c = least(own) >= 3 ? own : least(white) >= least(black) ? white : black;
  return { ...c, a: least(c) >= 8 ? 0.65 : 1 };
}

/** Slide `s` in look `to`, where it still has what one of `looks` gave it. */
function dress(p: Presentation, s: Slide, looks: readonly DeckLook[], to: DeckLook): Slide {
  const own = plainBackdrop(s);
  const back = !!own && looks.some((l) => same(own.fill, l.background)) && !same(own.fill, to.background);
  const fill = own?.fill.theme ? { ...to.background, theme: own.fill.theme } : to.background;
  const backed = back ? { ...s, objects: [{ ...own, fill }, ...s.objects.slice(1)] } : s;
  const seen = dressedSlide(p, backed);
  let changed = back;
  const accents = looks.map((l) => accentOf(l, p));
  const accent = accentOf(to, p);
  const now = plainBackdrop(backed)?.fill ?? to.background;
  /** What a layout drew in the old look, in the new one; the same strength. */
  const drawn = (c: Rgba): Rgba => {
    if (c.theme) return c;
    const like = (x: Rgba) => same({ ...x, a: c.a }, c);
    const own = autoRole(c);
    if (own)
      return contrastRatio(own === 'body' ? to.body : accent, now) >= 3
        ? { ...(own === 'body' ? to.body : accent), a: c.a }
        : c;
    const next = accents.some(like) ? accent : looks.some((l) => like(l.body)) ? to.body : c;
    return same({ ...next, a: c.a }, c) ? c : { ...next, a: c.a };
  };
  const objects = backed.objects.map((o): SlideObject => {
    if (isPictureFrame(o) && o.origin?.src === 'ordo' && !o.locked) {
      const [fill, line] = [o.fill && drawn(o.fill), o.stroke && drawn(o.stroke.color)];
      if (fill === o.fill && line === o.stroke?.color) return o;
      changed = true;
      return { ...o, ...(fill ? { fill } : {}), ...(line ? { stroke: { ...o.stroke!, color: line } } : {}) };
    }
    if (isLayoutPart(o) && !o.locked) {
      const next =
        o.type === 'text'
          ? restyle(o, (f) => (looks.some((l) => l.titleFont === f) ? to.titleFont : f), drawn)
          : o.type === 'shape' && o.fill && !o.gradient && drawn(o.fill) !== o.fill
            ? { ...o, fill: drawn(o.fill) }
            : o;
      if (next !== o) changed = true;
      return next;
    }
    if (o.locked || o.type !== 'text') return o;
    const title = isTitleBox(o);
    const box = title || isBodyBox(o);
    const pointed = isAccentBox(o);
    // Words that are no box of a layout change only where the new background would hide them.
    if (!box && !back) return o;
    const bold = title || pointed;
    const font = bold ? to.titleFont : to.bodyFont;
    const color = pointed ? accent : title ? to.title : to.body;
    const on = under(p, seen, o);
    // Words over a picture, or on another colour the new one cannot be read on, keep their colour.
    const reads = !!on?.every((bg) => same(bg, to.background) || contrastRatio(color, bg) >= 3);
    const hidden = (c: Rgba) =>
      back && !!on?.some((bg) => same(bg, to.background)) && on.every((bg) => contrastRatio(c, bg) < 3);
    const next = restyle(
      o,
      (f) => (box && looks.some((l) => (bold ? l.titleFont : l.bodyFont) === f) ? font : f),
      (c) => {
        const old = pointed ? accents : looks.map((l) => (title ? l.title : l.body));
        // What stood in for the theme's colour on a background of its own is the theme's again where it can be.
        if (autoRole(c)) return reads ? color : c;
        const follows = box && reads && old.some((x) => same(x, c));
        return (follows || hidden(c)) && !same(c, color) ? color : c;
      },
    );
    if (next !== o) changed = true;
    return next;
  });
  return changed ? { ...s, objects } : s;
}

/** The ready-made theme slide `s` is in by its own colours: one copied from a deck in another theme. */
function readyLookOf(s: Slide): DeckLook[] {
  const fill = plainBackdrop(s)?.fill;
  const words = s.objects.filter((o): o is TextObject => o.type === 'text' && !!o.origin?.ph);
  return LOOK_PRESETS.filter(
    ({ look }) =>
      same(fill, look.background) &&
      words.some((o) => same(o.style.color, isTitleBox(o) ? look.title : look.body)),
  ).map(({ look }) => ({ ...DEFAULT_LOOK, ...look }));
}

/**
 * The deck with look `to`; one undo step. Slides and layouts of a file change from their own theme's look, or from what
 * most of the deck looks like, or the ready-made one they came in; the themes themselves stay, to be chosen again.
 */
export function applyDeckLook(was: Presentation, look: DeckLook): Presentation {
  const to = plainLook(look);
  return followTheme(was, dressed(withBackdrops(was, to), to), to);
}

/** A look's colours are themselves: one picked from another theme's row is no longer that theme's. */
const plainLook = (l: DeckLook): DeckLook => {
  const bare = ({ theme: _t, ...c }: Rgba): Rgba => c;
  return { ...l, title: bare(l.title), body: bare(l.body), background: bare(l.background) };
};

/** The deck with its titles, words and plain backgrounds in look `to`, where they had the look before. */
function dressed(p: Presentation, to: DeckLook): Presentation {
  // New slides were made in the look that can be read, which may be another than the one stored.
  const was = [lookOf(p), newSlideLook(p)];
  const looks = (theme: string | undefined) => {
    const own = p.meta.look || !theme ? undefined : p.meta.themes?.find((t) => t.id === theme);
    return own ? [own.look, themeLook(own), ...was] : was;
  };
  return {
    ...p,
    meta: {
      ...p.meta,
      look: to,
      ...(p.meta.layouts
        ? { layouts: p.meta.layouts.map((l) => ({ ...l, slide: dress(p, l.slide, looks(l.theme), to) })) }
        : {}),
    },
    sections: p.sections.map((sec) => {
      const slides = sec.slides.map((s) =>
        dress(p, s, [...looks(deckThemeOf(p, s)?.id), ...readyLookOf(s)], to),
      );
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
