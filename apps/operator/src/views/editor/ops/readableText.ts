import {
  dressing,
  isLayoutPart,
  type Presentation,
  type Rgba,
  type Slide,
  type SlideObject,
  type TextObject,
} from '@ordo/domain';
import { CARD_OUTLINE, CARD_SHADOW } from '../../../lib/textValues.ts';
import { textContrast } from '../../../lib/contrast.ts';
import { type EditorTools018, tools018Of } from '../editorTools018.ts';
import { contrastRatio } from '../../../components/colorMath.ts';
import { insertBackground, insertGround } from './insertBackground.ts';
import { autoInk, autoRole, type InkRole } from '../../../lib/autoInk.ts';
import {
  accentOf,
  DEFAULT_LOOK,
  deckThemeOf,
  isAccentBox,
  isTitleBox,
  lookOf,
  newSlideLook,
  themeLook,
} from './deckLook.ts';
import { inkRole } from './themeLinks.ts';
import { userLockOf } from './userLock.ts';

/*
 * Words in the deck's own colours stay readable when the slide's background changes (design/31 §4.8c): in the same
 * step they take a near white or near black where the theme's colour could not be read, and the theme's again where it
 * can. Never words in a colour someone chose, words of an imported slide, words with a box of their own or on a shape,
 * and nothing over a picture, whose brightness is not one colour: there help is offered (`offerReadable`).
 */

type Inks = Record<InkRole, Rgba>;
type LockTools = Pick<EditorTools018, 'objectLock'>;
const same = (a: Rgba, b: Rgba) => a.r === b.r && a.g === b.g && a.b === b.b;

/** What was brought along from a file and is not in a layout of this deck. */
const imported = (s: Slide, o: SlideObject) => !!o.origin && o.origin.src !== 'ordo' && !s.layout;

/** Whether something under the middle of `o`, other than the slide's background, backs it. */
export function onSomething(s: Slide, o: SlideObject): boolean {
  const [x, y] = [o.box.x + o.box.w / 2, o.box.y + o.box.h / 2];
  for (const q of s.objects) {
    if (q.id === o.id) return false;
    if (q.origin?.role === 'bg' || q.origin?.role === 'picture' || q.type === 'text') continue;
    if (x < q.box.x || y < q.box.y || x > q.box.x + q.box.w || y > q.box.y + q.box.h) continue;
    if (
      q.type === 'image' ||
      q.gradient ||
      q.table ||
      q.chart ||
      q.decor ||
      (q.fill?.a ?? 0) * q.opacity >= 0.5
    )
      return true;
  }
  return false;
}

/** The text colours of the theme of slide `s`, by their names in its file: what its body colour may be swapped for. */
const standIns = (p: Presentation, s: Slide): Rgba[] => {
  const c = p.meta.look ? undefined : deckThemeOf(p, s)?.colors;
  return c ? [c.dk1, c.dk2, c.lt1, c.lt2] : [];
};

/**
 * The colour of new words at `spot` of slide `s` (its middle): the theme's for body text; where that could not be read on what is
 * there, the theme's dark or light text colour that can; else near white or near black. Linked to the body colour either
 * way, for that again on another background (`readableSlide`) or in another theme (`followTheme`).
 */
export function newInk(p: Presentation, s: Slide, spot?: { x: number; y: number }): Rgba {
  const { body } = newSlideLook(p, s);
  const bg = insertGround(p, s, spot);
  if (bg.kind === 'media') return { r: 255, g: 255, b: 255, a: 1 };
  const on = bg.kind === 'solid' ? [bg.color] : bg.stops;
  const reads = (c: Rgba) => on.every((x) => contrastRatio(c, x) >= 4.5);
  const { r, g, b, a } = [body, ...standIns(p, s)].find(reads) ?? autoInk('body', on);
  return { r, g, b, a, theme: 'body' };
}

/** Which theme colour `c` is in box `o`. */
function roleOf(o: SlideObject, c: Rgba, inks: Inks): InkRole | undefined {
  const auto = inkRole(c);
  if (auto) return auto;
  // Another colour of the theme was chosen.
  if (c.theme) return undefined;
  const order: InkRole[] = isTitleBox(o) ? ['title', 'body'] : ['body', 'title'];
  if (isAccentBox(o) || isLayoutPart(o)) order.unshift('accent');
  return order.find((r) => same(inks[r], c));
}

/** A deck made here that stores no look is in the plain one: what its few slides look like may be someone's choice. */
const fromFile = (p: Presentation) =>
  p.sections.some((sec) => sec.slides.some((s) => s.objects.some((o) => imported(s, o))));

/** The deck's colours on slide `s`; `background`: the one they are made for, where that is known and not guessed. */
const inksOf = (p: Presentation, s: Slide): Inks & { background?: Rgba } => {
  const theme = p.meta.look ? undefined : deckThemeOf(p, s);
  const known = theme ? themeLook(theme) : (p.meta.look ?? (fromFile(p) ? undefined : DEFAULT_LOOK));
  const look = known ?? lookOf(p);
  return {
    title: look.title,
    body: look.body,
    accent: accentOf(look, p),
    ...(known ? { background: known.background } : {}),
  };
};

/** The words of `s` in the deck's own colours, which a background may hide; the rest is someone's choice. */
function themed(
  p: Presentation,
  s: Slide,
  inks: Inks = inksOf(p, s),
  tools: LockTools = tools018Of(),
): TextObject[] {
  // What its layout draws may lie under the words as well (a light panel on a dark background).
  const { art } = dressing(p, s);
  return s.objects.filter(
    (o): o is TextObject =>
      o.type === 'text' &&
      !o.locked &&
      userLockOf(o, tools) !== 'all' &&
      !imported(s, o) &&
      !o.style.paint &&
      !o.style.fill &&
      !!roleOf(o, o.style.color, inks) &&
      !onSomething(s, o) &&
      !onSomething({ ...s, objects: [...art, o] }, o),
  );
}

/** Slide `s` with its words in the deck's own colours read on its background; `s` itself over a picture. */
export function readableSlide(p: Presentation, s: Slide, tools: LockTools = tools018Of()): Slide {
  const bg = insertBackground(p, s);
  if (bg.kind === 'media') return s;
  const on = bg.kind === 'solid' ? [bg.color] : bg.stops;
  if (!on.length) return s;
  const inks = inksOf(p, s);
  const home = bg.kind === 'solid' && !!inks.background && same(bg.color, inks.background);
  const stand = standIns(p, s);
  const words = new Set<SlideObject>(themed(p, s, inks, tools));
  let changed = false;
  const objects = s.objects.map((o): SlideObject => {
    /** `c` as it is now to be; `reads`: whether the theme's own can be read here. */
    const next = (c: Rgba, reads: (own: Rgba) => boolean): Rgba => {
      const role = roleOf(o, c, inks);
      if (!role) return c;
      const own = home || reads(inks[role]) ? inks[role] : undefined;
      const to = own ?? (c.theme ? stand.find(reads) : undefined) ?? autoInk(role, on);
      if (same(to, c)) return c;
      return { r: to.r, g: to.g, b: to.b, a: c.a, ...(c.theme ? { theme: c.theme } : {}) };
    };
    if (
      o.type === 'shape' &&
      isLayoutPart(o) &&
      o.fill &&
      !o.gradient &&
      !o.locked &&
      userLockOf(o, tools) !== 'all'
    ) {
      const fill = next(o.fill, (c) => textContrast(PLAIN(c), bg).ok);
      if (fill === o.fill) return o;
      changed = true;
      return { ...o, fill };
    }
    if (o.type !== 'text' || !words.has(o)) return o;
    const was = o.style.color;
    const style = plain(o.style);
    const reads = (c: Rgba) => textContrast({ ...style, color: c }, bg).ok;
    const color = next(was, reads);
    if (color === was && style === o.style) return o;
    changed = true;
    const runs = o.runs?.map((r) => (r.color && same(r.color, was) ? { ...r, color } : r));
    return { ...o, style: { ...style, color }, ...(runs ? { runs } : {}) };
  });
  return changed ? { ...s, objects } : s;
}
/** A style without what `onPicture` put on it: that goes with the picture. */
function plain(s: TextObject['style']): TextObject['style'] {
  if (!autoRole(s.color) || !s.shadow || JSON.stringify(s.shadow) !== JSON.stringify(CARD_SHADOW)) return s;
  const { shadow: _s, outline, ...rest } = s;
  return outline && JSON.stringify(outline) !== JSON.stringify(CARD_OUTLINE) ? { ...rest, outline } : rest;
}

/**
 * Box `o`, in one of the deck's own colours, made readable on a picture with the colours `samples` under it: dark or light
 * where one of them reads on nearly all of it, else light with the outline and shadow that read anywhere.
 */
export function onPicture(p: Presentation, s: Slide, o: TextObject, samples: readonly Rgba[]): TextObject {
  const role = roleOf(o, o.style.color, inksOf(p, s));
  if (!role) return o;
  const was = o.style.color;
  const base = plain(o.style);
  const [light, dark] = [
    autoInk(role, [{ r: 0, g: 0, b: 0, a: 1 }]),
    autoInk(role, [{ r: 255, g: 255, b: 255, a: 1 }]),
  ];
  const reads = (color: Rgba) => textContrast({ ...base, color }, MEDIA, samples).ok;
  const style = reads(dark)
    ? { ...base, color: dark }
    : { ...base, color: light, shadow: CARD_SHADOW, ...(reads(light) ? {} : { outline: CARD_OUTLINE }) };
  const runs = o.runs?.map((r) => (r.color && same(r.color, was) ? { ...r, color: style.color } : r));
  return { ...o, style, ...(runs ? { runs } : {}) };
}

/** A line or a dot is read as large words are. */
const PLAIN = (color: Rgba) => ({ color, fontSizePx: 60 }) as TextObject['style'];

/** The slides of `next` that are not those of `was`, and its layouts, through `fn`. */
function changedSlides(was: Presentation, next: Presentation, fn: (s: Slide) => Slide): Presentation {
  if (was === next) return next;
  const old = new Set<Slide>([
    ...was.sections.flatMap((x) => x.slides),
    ...(was.meta.layouts ?? []).map((l) => l.slide),
  ]);
  const one = (s: Slide) => (old.has(s) ? s : fn(s));
  const layouts = next.meta.layouts?.map((l) => {
    const slide = one(l.slide);
    return slide === l.slide ? l : { ...l, slide };
  });
  return {
    ...next,
    ...(layouts?.some((l, i) => l !== next.meta.layouts![i]) ? { meta: { ...next.meta, layouts } } : {}),
    sections: next.sections.map((sec) => {
      const slides = sec.slides.map(one);
      return slides.some((s, i) => s !== sec.slides[i]) ? { ...sec, slides } : sec;
    }),
  };
}

/** A change of backgrounds, with the words of the slides and layouts it changed kept readable. */
export const readably =
  (fn: (p: Presentation) => Presentation) =>
  (p: Presentation): Presentation => {
    const next = fn(p);
    return p.kind === 'song' ? next : changedSlides(p, next, (s) => readableSlide(next, s));
  };

/** The words of slide `s`, and the boxes still to be filled in, that a picture behind them may hide: those in the deck's own colours with nothing to hold them. */
export const atRisk = (p: Presentation, s: Slide): TextObject[] =>
  p.kind === 'song'
    ? []
    : themed(p, s).filter(
        (o) => (!!o.text.trim() || !!o.origin?.ph) && textContrast(o.style, MEDIA).ratio === undefined,
      );
const MEDIA = { kind: 'media' } as const;
