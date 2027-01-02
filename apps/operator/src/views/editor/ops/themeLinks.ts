import {
  dressedSlide,
  type DeckLook,
  type Presentation,
  type Rgba,
  type Slide,
  type SlideObject,
  type TextObject,
  type ThemeColor,
} from '@ordo/domain';
import { contrastRatio } from '../../../components/colorMath.ts';
import { autoInk, autoRole } from '../../../lib/autoInk.ts';
import { LOOK_PRESETS, plainBackdrop, themeOfLook, under } from './deckLook.ts';
import { layoutArtOf } from './insertBackground.ts';

/*
 * Colours linked to the deck's theme (`Rgba.theme`, design/31 §4.8d). Each keeps its value, which is what is drawn; when
 * the deck gets another theme it becomes that theme's colour of the same name, or, where what could be read before could
 * not be read now, another colour of that theme that can. Pure.
 */

const same = (a: Rgba, b: Rgba) => a.r === b.r && a.g === b.g && a.b === b.b;
export type Palette = Partial<Record<ThemeColor, Rgba>> & Pick<DeckLook, 'title' | 'body' | 'background'>;
const ACCENTS = ['accent1', 'accent2', 'accent3', 'accent4', 'accent5', 'accent6'] as const;

/**
 * The colours of look `look` by name: those of the theme it was taken from, one of the deck's or a ready-made one, which
 * has only some: its background and words are then the light and dark ones, as PowerPoint uses them. A look of someone's
 * own has no accents.
 */
export function paletteOf(p: Presentation, look: DeckLook, s?: Slide): Palette {
  const { title, body, background } = look;
  const theme = themeOfLook(p, look, s);
  if (theme) {
    const { folHlink: _f, ...colors } = theme.colors;
    return { ...colors, title, body, background };
  }
  const accents =
    LOOK_PRESETS.find(
      ({ look: l }) => same(l.title, title) && same(l.body, body) && same(l.background, background),
    )?.accents ?? [];
  return {
    title,
    body,
    background,
    lt1: background,
    dk1: body,
    lt2: background,
    dk2: title,
    ...(accents[0] ? { hlink: accents[0] } : {}),
    ...Object.fromEntries(accents.slice(0, ACCENTS.length).map((c, i) => [ACCENTS[i]!, c])),
  };
}

/** Colour `c` linked to the theme colour of `palette` it is, the accents first; itself where it is none. */
export function linked(c: Rgba, palette: Palette): Rgba {
  const names: readonly ThemeColor[] = [
    ...ACCENTS,
    'title',
    'body',
    'background',
    'dk1',
    'lt1',
    'dk2',
    'lt2',
  ];
  const theme = names.find((n) => palette[n] && same(palette[n], c));
  return theme ? { ...c, theme } : c;
}

const isLinked = (v: object): v is Rgba & { theme: ThemeColor } =>
  'theme' in v && typeof v.theme === 'string' && 'r' in v && 'g' in v && 'b' in v;

/** `v` with every linked colour in it through `fn`; `v` itself when none changed. */
function mapLinked<T>(v: T, fn: (c: Rgba & { theme: ThemeColor }) => Rgba): T {
  if (!v || typeof v !== 'object') return v;
  if (isLinked(v)) return fn(v) as T;
  let changed = false;
  const next = (x: unknown) => {
    const to = mapLinked(x, fn);
    if (to !== x) changed = true;
    return to;
  };
  const out = Array.isArray(v)
    ? v.map(next)
    : Object.fromEntries(Object.entries(v).map(([k, x]) => [k, next(x)]));
  return changed ? (out as T) : v;
}

/** `c` as `palette` has it, as see-through as it was; itself where that theme has no colour of its name. */
function inPalette(c: Rgba & { theme: ThemeColor }, palette: Palette): Rgba {
  const to = palette[c.theme];
  return !to || same(to, c) ? c : { r: to.r, g: to.g, b: to.b, a: c.a, theme: c.theme };
}

const worst = (c: Rgba, on: readonly Rgba[]) => Math.min(...on.map((bg) => contrastRatio(c, bg)));

/** Slide `s`, or the slide of a layout, as it is shown. */
function shown(p: Presentation, s: Slide): Slide {
  const layout = p.meta.layouts?.find((l) => l.slide.id === s.id);
  if (!layout) return dressedSlide(p, s);
  const { art, at } = layoutArtOf(p, layout);
  return art.length ? { ...s, objects: [...s.objects.slice(0, at), ...art, ...s.objects.slice(at)] } : s;
}

const eachSlide = (p: Presentation, fn: (s: Slide) => Slide): Presentation => {
  const each = (slides: Slide[]) => {
    const next = slides.map(fn);
    return next.some((s, i) => s !== slides[i]) ? next : slides;
  };
  const layouts = p.meta.layouts?.map((l) => {
    const slide = fn(l.slide);
    return slide === l.slide ? l : { ...l, slide };
  });
  const sections = p.sections.map((sec) => {
    const slides = each(sec.slides);
    return slides === sec.slides ? sec : { ...sec, slides };
  });
  const moved = layouts?.some((l, i) => l !== p.meta.layouts![i]);
  if (!moved && sections.every((x, i) => x === p.sections[i])) return p;
  return { ...p, sections, ...(moved ? { meta: { ...p.meta, layouts: layouts! } } : {}) };
};

/** The deck with the plain backgrounds that are an accent or the like in look `to`: what its words are then set on. */
export function withBackdrops(p: Presentation, to: DeckLook): Presentation {
  const palette = paletteOf(p, to);
  return eachSlide(p, (s) => {
    const own = plainBackdrop(s);
    if (!own?.fill.theme || own.fill.theme === 'background') return s;
    const fill = mapLinked(own.fill, (c) => inPalette(c, palette));
    return fill === own.fill ? s : { ...s, objects: [{ ...own, fill }, ...s.objects.slice(1)] };
  });
}

/**
 * `now`, the deck `was` in its new look `to`, with every linked colour that look's. Charts have rules of their own
 * (`chartsInTheme`).
 */
export function followTheme(was: Presentation, now: Presentation, to: DeckLook): Presentation {
  const palette = paletteOf(was, to);
  const before = new Map(
    [...(was.meta.layouts ?? []).map((l) => l.slide), ...was.sections.flatMap((x) => x.slides)].map((s) => [
      s.id,
      s,
    ]),
  );
  const color = (c: Rgba & { theme: ThemeColor }) => inPalette(c, palette);
  const { title, body, background, dk1, dk2, lt1, lt2 } = palette;
  const inks = [body, title, dk1, dk2, lt1, lt2, background];
  const paints = [...ACCENTS.map((a) => palette[a]), ...inks];

  /** The one of `others` that reads on `on`, for a colour that read before and, as `c`, no longer does. */
  const kept = (
    c: Rgba,
    from: Rgba,
    on: readonly Rgba[] | undefined,
    onBefore: readonly Rgba[] | undefined,
    others: readonly (Rgba | undefined)[],
  ): Rgba => {
    // Over a picture nothing is known: what was there stays.
    if (!on || !onBefore) return from;
    const least = c.theme === 'body' ? 4.5 : 3;
    if (worst(c, on) >= least || worst(from, onBefore) < 3) return c;
    const next =
      others.find((x) => x && worst(x, on) >= least) ?? autoInk(c.theme === 'title' ? 'title' : 'body', on);
    return { r: next.r, g: next.g, b: next.b, a: c.a, ...(c.theme ? { theme: c.theme } : {}) };
  };

  const paint = (s: Slide): Slide => {
    const old = before.get(s.id);
    if (!old) return s;
    const wasShown = shown(was, old);
    const first = mapObjects(s, (o) => {
      if (o.locked || o.type === 'text' || (o.type === 'shape' && o.chart)) return o;
      return mapLinked(o, color);
    });
    const ground = shown(now, first);
    const shapes = mapObjects(first, (o) => {
      if (o.type !== 'shape' || o.locked || o.chart || o.origin?.role === 'bg') return o;
      const from = old.objects.find((x) => x.id === o.id);
      if (from?.type !== 'shape') return o;
      const on = () => [under(now, ground, o), under(was, wasShown, from)] as const;
      if (o.fill?.theme && from.fill) {
        const fill = kept(o.fill, from.fill, ...onKnown(on(), o.fill, from.fill), paints);
        return same(fill, o.fill) ? o : { ...o, fill };
      }
      if (!o.fill && o.stroke?.color.theme && from.stroke) {
        const c = kept(o.stroke.color, from.stroke.color, ...on(), paints);
        return same(c, o.stroke.color) ? o : { ...o, stroke: { ...o.stroke, color: c } };
      }
      return o;
    });
    // Words last: what they lie on has its colours now.
    const after = shown(now, shapes);
    return mapObjects(shapes, (o) => {
      if (o.type !== 'text' || o.locked) return o;
      const from = old.objects.find((x) => x.id === o.id);
      if (from?.type !== 'text') return mapLinked(o, color);
      const { color: ink, ...look } = o.style;
      const style = mapLinked(look, color);
      const back = (t: Pick<TextObject['style'], 'fill'>) =>
        t.fill && t.fill.color.a >= 0.9 ? [t.fill.color] : undefined;
      const on = back(style) ?? under(now, after, o);
      const onBefore = back(from.style) ?? under(was, wasShown, from);
      const moved = JSON.stringify(on) !== JSON.stringify(onBefore);
      const words = (c: Rgba): Rgba => {
        if (c.theme) return kept(color(c as Rgba & { theme: ThemeColor }), c, on, onBefore, inks);
        // A colour of its own stays, unless what is under it took another one that hides it.
        return moved ? kept(c, c, on, onBefore, inks) : c;
      };
      const next = words(ink);
      let changed = next !== ink || style !== look;
      const runs = o.runs?.map((r) => {
        const bare = mapLinked({ ...r, color: undefined }, color);
        const c = r.color && words(r.color);
        if (c === r.color && JSON.stringify(bare) === JSON.stringify({ ...r, color: undefined })) return r;
        changed = true;
        return { ...bare, ...(c ? { color: c } : {}) };
      });
      const rest = mapLinked({ paras: o.paras }, color);
      if (rest.paras !== o.paras) changed = true;
      if (!changed) return o;
      return {
        ...o,
        ...(rest.paras ? { paras: rest.paras } : {}),
        style: { ...style, color: next },
        ...(runs ? { runs } : {}),
      };
    });
  };
  // The layouts first: what they draw lies under the words of the slides.
  const layouts = now.meta.layouts?.map((l) => ({ ...l, slide: paint(l.slide) }));
  if (layouts) now = { ...now, meta: { ...now.meta, layouts } };
  return {
    ...now,
    sections: now.sections.map((sec) => {
      const slides = sec.slides.map(paint);
      return slides.some((s, i) => s !== sec.slides[i]) ? { ...sec, slides } : sec;
    }),
  };
}

/** Over a picture a fill needs nothing to be seen on: it takes the new colour. */
const onKnown = (
  [on, before]: readonly [Rgba[] | undefined, Rgba[] | undefined],
  c: Rgba,
  from: Rgba,
): readonly [Rgba[], Rgba[]] => (on && before ? [on, before] : [[c], [from]]);

function mapObjects(s: Slide, fn: (o: SlideObject) => SlideObject): Slide {
  const objects = s.objects.map(fn);
  return objects.some((o, i) => o !== s.objects[i]) ? { ...s, objects } : s;
}

/** The theme's title or body colour that `c` is linked to, or that it stands in for. */
export const inkRole = (c: Rgba) => (c.theme === 'title' || c.theme === 'body' ? c.theme : autoRole(c));
