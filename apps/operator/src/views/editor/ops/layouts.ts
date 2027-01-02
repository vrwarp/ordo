import {
  backgroundOf,
  type Box,
  DECK_LAYOUTS_MAX,
  type DeckLayout,
  type DeckLook,
  dressedSlide,
  dressing,
  EVERY_LAYOUT,
  type ImageObject,
  isLayoutPart,
  isPictureFrame,
  layoutArt,
  newId,
  NUMBER_MARK,
  NUMBER_ROLE,
  type Presentation,
  type Rgba,
  PROMPT_MAX,
  type ShapeObject,
  type Slide,
  type SlideObject,
  type TextObject,
  type TextPara,
  type TextRun,
  type TextStyle,
} from '@ordo/domain';
import { type EditorTools018, tools018Of } from '../editorTools018.ts';
import {
  accentOf,
  backdrop,
  DEFAULT_LOOK,
  deckThemeOf,
  isTitleBox,
  newSlideLook,
  plainBackdrop,
  withItsBackground,
} from './deckLook.ts';
import { newInk, readableSlide } from './readableText.ts';
import { canAdd } from './slides.ts';
import { editText } from './text.ts';
import { userLockOf } from './userLock.ts';
import { autoRole } from '../../../lib/autoInk.ts';

type LockTools = Pick<EditorTools018, 'objectLock'>;

/**
 * Slide layouts (design/31 W3): each a pure function returning ordinary objects in the deck's look, their text
 * boxes marked as placeholders (`origin.ph`) as an imported deck's are, so 'Apply to similar boxes' and the deck
 * look work on them. The slide remembers which layout it was made with (`Slide.layout`). A deck starts with these;
 * once its layouts are edited it keeps its own (`meta.layouts`, W13).
 */
export type LayoutId =
  | 'title'
  | 'points'
  | 'section'
  | 'quote'
  | 'picture'
  | 'photoText'
  | 'photo'
  | 'columns'
  | 'number'
  | 'steps'
  | 'timeline'
  | 'blank';

export const LAYOUTS: readonly { id: LayoutId; name: string }[] = [
  { id: 'title', name: 'Title' },
  { id: 'points', name: 'Title and points' },
  { id: 'section', name: 'Section' },
  { id: 'quote', name: 'Quote or scripture' },
  { id: 'picture', name: 'Image with caption' },
  { id: 'photoText', name: 'Image with text' },
  { id: 'photo', name: 'Full-screen image' },
  { id: 'columns', name: 'Two columns' },
  { id: 'number', name: 'Big number' },
  { id: 'steps', name: 'Steps' },
  { id: 'timeline', name: 'Timeline' },
  { id: 'blank', name: 'Blank' },
];

export type LayoutText = {
  title?: string;
  subtitle?: string;
  body?: string;
  right?: string;
  caption?: string;
  /** The steps, or what happened at each point of a timeline. */
  items?: readonly string[];
  /** The dates of a timeline. */
  when?: readonly string[];
};

const box = (x: number, y: number, w: number, h: number): Box => ({ x, y, w, h, rotation: 0 });

const BULLET: TextPara = { bullet: { char: '•' }, indentPx: 54, firstLinePx: -54, spaceBeforePx: 14 };

function text(
  look: DeckLook,
  ph: string,
  b: Box,
  words: string,
  style: Partial<TextStyle>,
  para?: TextPara,
): TextObject {
  const title = /^title/.test(ph);
  return {
    id: newId(),
    type: 'text',
    box: b,
    text: words,
    style: {
      fontFamily: title ? look.titleFont : look.bodyFont,
      fontWeight: title ? 700 : 400,
      fontStyle: 'normal',
      fontSizePx: 56,
      color: title ? look.title : look.body,
      align: 'left',
      valign: 'top',
      lineHeight: 1.2,
      letterSpacing: 0,
      padding: 10,
      transform: 'none',
      autofit: 'shrink',
      ...style,
    },
    opacity: 1,
    ...(para ? { paras: words.split('\n').map(() => para) } : {}),
    origin: { src: 'ordo', ph },
  };
}

/** An empty place for a picture (`isPictureFrame`). */
export const pictureFrame = (look: DeckLook, at: Box): ShapeObject => ({
  id: newId(),
  type: 'shape',
  shape: 'rect',
  box: at,
  stroke: { width: 3, color: { ...look.body, a: 0.35 } },
  fill: { ...look.body, a: 0.08 },
  opacity: 1,
  radius: 12,
  origin: { src: 'ordo', role: 'picture' },
});

const WHITE: Rgba = { r: 255, g: 255, b: 255, a: 1 };
/** What is behind a full-screen picture: white words are read on it before the picture is there. */
const BEHIND: Rgba = { r: 20, g: 22, b: 28, a: 1 };
/** Dark from the slide's middle down: words at the bottom of a picture are read on it. */
const SHADE: NonNullable<ShapeObject['gradient']> = {
  kind: 'linear',
  angle: 90,
  stops: [0, 0.35, 0.62, 1].map((at, i) => ({
    at,
    color: { r: 0, g: 0, b: 0, a: [0, 0.42, 0.72, 0.86][i]! },
  })),
};
const SOFT: TextStyle['shadow'] = { dx: 0, dy: 2, blur: 18, color: { r: 0, g: 0, b: 0, a: 0.6 } };

/** A shape the layout draws (`isLayoutPart`), of its step or point `k`. */
const part = (at: Box, fill: Rgba, k?: number, more: Partial<ShapeObject> = {}): ShapeObject => ({
  id: newId(),
  type: 'shape',
  shape: 'rect',
  box: at,
  fill,
  opacity: 1,
  radius: 0,
  ...more,
  origin: { src: 'ordo', role: 'deco', ...(k ? { shapeId: k } : {}) },
});

/** A slide of layout `id` in `look`, with `words` where given; its numbers and lines in `accent`. */
export function layoutSlide(
  id: LayoutId,
  look: DeckLook,
  words: LayoutText = {},
  accent: Rgba = accentOf(look),
): Slide {
  const objects: Slide['objects'] = [backdrop(look.background)];
  const t = (ph: string, b: Box, w: string, s: Partial<TextStyle>, para?: TextPara) =>
    objects.push(text(look, ph, b, w, s, para));
  switch (id) {
    case 'title':
      t('title', box(140, 330, 1640, 260), words.title ?? '', {
        fontSizePx: 128,
        align: 'center',
        valign: 'bottom',
      });
      t('subTitle', box(240, 610, 1440, 160), words.subtitle ?? '', { fontSizePx: 60, align: 'center' });
      break;
    case 'points':
      t('title', box(110, 80, 1700, 170), words.title ?? '', { fontSizePx: 88, valign: 'middle' });
      t('body', box(110, 280, 1700, 720), words.body ?? '', { fontSizePx: 60 }, BULLET);
      break;
    case 'section':
      t('title', box(140, 380, 1640, 320), words.title ?? '', {
        fontSizePx: 120,
        align: 'center',
        valign: 'middle',
      });
      break;
    case 'quote':
      t('body:quote', box(170, 140, 1580, 680), words.body ?? '', {
        fontSizePx: 72,
        align: 'center',
        valign: 'middle',
      });
      t('body:ref', box(170, 850, 1580, 110), words.caption ?? '', {
        fontSizePx: 48,
        fontStyle: 'italic',
        align: 'center',
        valign: 'middle',
      });
      break;
    case 'picture': {
      objects.push(pictureFrame(look, box(260, 90, 1400, 740)));
      t('body:caption', box(260, 860, 1400, 130), words.caption ?? '', { fontSizePx: 50, align: 'center' });
      break;
    }
    case 'columns':
      t('title', box(110, 80, 1700, 170), words.title ?? '', { fontSizePx: 88, valign: 'middle' });
      t('body:left', box(110, 280, 830, 720), words.body ?? '', { fontSizePx: 54 }, BULLET);
      t('body:right', box(980, 280, 830, 720), words.right ?? '', { fontSizePx: 54 }, BULLET);
      break;
    case 'photoText':
      objects.push({ ...pictureFrame(look, box(1010, 0, 910, 1080)), radius: 0 });
      t('title', box(110, 110, 810, 340), words.title ?? '', { fontSizePx: 88, valign: 'bottom' });
      t('body:text', box(110, 500, 810, 450), words.body ?? '', { fontSizePx: 54, lineHeight: 1.3 });
      break;
    case 'photo':
      objects[0] = backdrop(BEHIND);
      objects.push(
        { ...pictureFrame({ ...look, body: WHITE }, box(0, 0, 1920, 1080)), radius: 0 },
        part(box(0, 400, 1920, 680), { r: 0, g: 0, b: 0, a: 0.6 }, undefined, { gradient: SHADE }),
      );
      t('title', box(110, 660, 1700, 230), words.title ?? '', {
        fontSizePx: 116,
        valign: 'bottom',
        color: WHITE,
        shadow: SOFT,
      });
      t('subTitle', box(110, 890, 1700, 110), words.subtitle ?? '', {
        fontSizePx: 52,
        color: WHITE,
        shadow: SOFT,
      });
      break;
    case 'number':
      objects.push(part(box(150, 690, 180, 10), accent));
      t('title:number', box(140, 150, 1640, 510), words.title ?? '', {
        fontSizePx: 400,
        valign: 'bottom',
        lineHeight: 1,
        color: accent,
      });
      t('body:caption', box(140, 730, 1640, 230), words.caption ?? '', { fontSizePx: 68 });
      break;
    case 'steps':
      t('title', box(110, 80, 1700, 170), words.title ?? '', { fontSizePx: 88, valign: 'middle' });
      for (const k of [1, 2, 3]) {
        const x = 110 + (k - 1) * 580;
        const { origin: _o, ...n } = text(look, 'title', box(x, 320, 540, 230), `${k}`, {
          fontSizePx: 200,
          valign: 'bottom',
          lineHeight: 1,
          color: accent,
        });
        objects.push(
          { ...n, origin: { src: 'ordo', role: 'deco', shapeId: k } },
          part(box(x + 10, 570, 520, 6), accent, k),
        );
        t(`body:step${k}`, box(x, 610, 540, 380), words.items?.[k - 1] ?? '', {
          fontSizePx: 60,
          lineHeight: 1.25,
        });
      }
      break;
    case 'timeline':
      t('title', box(110, 80, 1700, 170), words.title ?? '', { fontSizePx: 88, valign: 'middle' });
      for (const k of [1, 2, 3, 4]) {
        const x = 110 + (k - 1) * 435;
        // To the next point; the last goes on to the edge.
        objects.push(
          part(box(x + 10, 557, k < 4 ? 435 : 1920 - x - 10, 6), { ...look.body, a: 0.35 }, k),
          part(box(x + 10, 540, 40, 40), accent, k, { shape: 'ellipse' }),
        );
        t(`body:when${k}`, box(x, 390, 395, 130), words.when?.[k - 1] ?? '', {
          fontFamily: look.titleFont,
          fontWeight: 700,
          fontSizePx: 68,
          valign: 'bottom',
          color: accent,
        });
        t(`body:what${k}`, box(x, 612, 395, 370), words.items?.[k - 1] ?? '', {
          fontSizePx: 52,
          lineHeight: 1.25,
        });
      }
      break;
    case 'blank':
      break;
  }
  return { id: newId(), objects, layout: id };
}

const readyMade = (id: string | undefined) => LAYOUTS.find((l) => l.id === id)?.id;

/** Whether the deck brought layouts along from its file. */
const fromFile = (p: Pick<Presentation, 'meta'>): boolean =>
  !!p.meta.themes?.length || !!p.meta.layouts?.some((l) => l.theme);

/** The layouts of no theme of the deck's file: those of a deck made here. */
export const BASIC = '';
/** The layouts that go together: those of a theme (`id` is its id), or `BASIC`. */
export type LayoutGroup = { id: string; name: string };

const themed = (p: Pick<Presentation, 'meta'>, id: string | undefined): string | undefined =>
  id && p.meta.themes?.some((t) => t.id === id) ? id : undefined;
const isBasic = (p: Pick<Presentation, 'meta'>, l: DeckLayout) =>
  l.id !== EVERY_LAYOUT && !themed(p, l.theme);
/** A slide of a ready-made layout, or of one of no theme. */
const onBasic = (p: Pick<Presentation, 'meta'>, s: Slide) => {
  if (!s.layout || themed(p, s.theme)) return false;
  const own = p.meta.layouts?.find((l) => l.id === s.layout);
  return own ? isBasic(p, own) : !!readyMade(s.layout);
};

/** The groups of layouts to choose from; none in a deck with no themes of its own, whose layouts are one list. */
export function layoutGroups(p: Presentation): LayoutGroup[] {
  if (!p.meta.themes?.length) return [];
  // A file often calls all of its themes "Office Theme".
  const taken = new Set<string>();
  const out = p.meta.themes.map((t) => {
    const base = t.name.trim() || 'Theme';
    let name = base;
    for (let n = 2; taken.has(name); n++) name = `${base} ${n}`;
    taken.add(name);
    return { id: t.id, name };
  });
  const basic =
    p.meta.layouts?.some((l) => isBasic(p, l)) ||
    p.sections.some((sec) => sec.slides.some((s) => onBasic(p, s)));
  return basic ? [...out, { id: BASIC, name: 'Basic layouts' }] : out;
}

/** The group slide `s` is in: its theme, else its layout's, else the first. */
export function layoutGroupOf(p: Presentation, s: Slide | undefined): string {
  const own = deckThemeOf(p, s);
  if (own) return own.id;
  return s && onBasic(p, s) ? BASIC : (p.meta.themes?.[0]?.id ?? BASIC);
}

/** A layout's name to show: Google Slides writes its own into a file as "TITLE_AND_BODY". */
export function layoutLabel(l: Pick<DeckLayout, 'name' | 'theme'>): string {
  if (!l.theme || !/^(TITLE|BLANK|OBJECT|[A-Z][A-Z\d]*(_[A-Z\d]+)+)$/.test(l.name)) return l.name;
  const words = l.name.toLowerCase().replaceAll('_', ' ');
  return words[0]!.toUpperCase() + words.slice(1);
}

/** The layouts a new slide can take: those of group `group` where the deck has themes, or the ready-made ones. */
export function deckLayouts(p: Presentation, group?: string): readonly { id: string; name: string }[] {
  const own = p.meta.layouts?.filter((l) => l.id !== EVERY_LAYOUT);
  if (!p.meta.themes?.length) return own ?? LAYOUTS;
  const g = themed(p, group) ?? (group === BASIC ? BASIC : p.meta.themes[0]!.id);
  const of = own?.filter((l) => (g === BASIC ? isBasic(p, l) : l.theme === g));
  return of?.length ? of.map((l) => ({ id: l.id, name: layoutLabel(l) })) : LAYOUTS;
}

type BoxKind = 'title' | 'subtitle' | 'body' | 'other';
const phType = (ph: string | undefined) => (ph ?? '').split(':')[0]!;
function boxKind(o: SlideObject): BoxKind {
  if (isTitleBox(o)) return 'title';
  const type = phType(o.origin?.ph);
  return type === 'subTitle' ? 'subtitle' : /^(body|obj)$/.test(type) ? 'body' : 'other';
}
/** A date, footer or slide number: words of the page and not of the talk. */
const isFooter = (o: SlideObject) => /^(dt|ftr|hdr|sldNum)$/.test(phType(o.origin?.ph));

/** The layout for a slide after `s`: the same again, else the one for a title and points. */
export function nextLayout(p: Presentation, s: Slide | undefined): string {
  if (s?.layout && (p.meta.layouts?.some((l) => l.id === s.layout) || readyMade(s.layout))) return s.layout;
  const of = deckLayouts(p, layoutGroupOf(p, s));
  if (of === LAYOUTS || of.some((l) => l.id === 'points')) return 'points';
  let best = of[0]?.id ?? 'blank';
  let most = 0;
  for (const { id } of of) {
    const objects = p.meta.layouts?.find((l) => l.id === id)?.slide.objects;
    const boxes = objects?.filter((o) => !!o.origin?.ph && !isFooter(o)) ?? [];
    const rest = boxes.filter((o) => !isTitleBox(o));
    const size = rest[0] ? rest[0].box.w * rest[0].box.h : 0;
    if (rest.length !== 1 || boxes.length !== 2 || boxKind(rest[0]!) !== 'body') continue;
    if (objects!.some(isPictureFrame) || size <= most) continue;
    best = id;
    most = size;
    // The first that a talk's points fit in: a file lists its usual layouts first.
    if (size > 0.3 * 1920 * 1080) break;
  }
  return best;
}

const WORDS: Record<string, Exclude<keyof LayoutText, 'items' | 'when'>> = {
  title: 'title',
  subTitle: 'subtitle',
  body: 'body',
  'body:quote': 'body',
  'body:left': 'body',
  'body:right': 'right',
  'body:text': 'body',
  'body:ref': 'caption',
  'body:caption': 'caption',
};

/** Which of the given words each box of a layout takes; a file's boxes by their kind, and the bodies in order. */
function wordsFor(objects: readonly SlideObject[], words: LayoutText): Map<SlideObject, string> {
  const out = new Map<SlideObject, string>();
  const named = new Set(objects.map((o) => WORDS[o.origin?.ph ?? '']));
  // Those a box asks for by its name are not given to another one.
  const bodies = (['body', 'right'] as const).filter((k) => !named.has(k));
  for (const o of objects) {
    if (o.type !== 'text' || !o.origin?.ph) continue;
    const at = /^body:(step|what|when)(\d)$/.exec(o.origin.ph);
    if (at && o.origin.src === 'ordo') {
      out.set(o, (at[1] === 'when' ? words.when : words.items)?.[Number(at[2]) - 1] ?? '');
      continue;
    }
    const kind = boxKind(o);
    const of = WORDS[o.origin.ph] ?? (kind === 'body' ? bodies.shift() : kind === 'other' ? undefined : kind);
    out.set(o, (of && words[of]) ?? '');
  }
  return out;
}

/** What a layout's placeholder asks for on a slide: the words it has there. */
const promptOf = (o: TextObject): string | undefined =>
  o.text.trim().slice(0, PROMPT_MAX) || o.prompt || undefined;

/** `o` asking for `prompt`; for the usual words without one. */
function asking(o: TextObject, prompt: string | undefined): TextObject {
  const { prompt: _was, ...rest } = o;
  return prompt ? { ...rest, prompt } : rest;
}

/** Slide `s` with its empty boxes asking for `prompts`, as `layoutSlide` takes words. */
export function withAsks(s: Slide, prompts: LayoutText): Slide {
  const of = wordsFor(s.objects, prompts);
  return {
    ...s,
    objects: s.objects.map((o) => (o.type === 'text' && !o.text && of.get(o) ? asking(o, of.get(o)) : o)),
  };
}

/** What a new slide takes of a layout as its own: the boxes to fill in, the background, and nothing drawn for it. */
function ownOf(l: DeckLayout): SlideObject[] {
  const { objects } = l.slide;
  if (!l.theme) {
    const under = backgroundOf(l.slide);
    return objects.filter(
      (o) => !!o.origin?.ph || o.origin?.role === 'picture' || isLayoutPart(o) || under.includes(o),
    );
  }
  // Also a full-slide shape at the very bottom, which `layoutArt` leaves out as a background.
  const art = new Set(layoutArt(l.slide));
  return objects.filter((o) => !art.has(o));
}

/** The look of a slide in group `group`. */
const lookIn = (p: Presentation, group: string | undefined) => {
  const theme = themed(p, group);
  return newSlideLook(p, theme ? { id: '', objects: [], theme } : undefined);
};

/** A slide of the deck's layout `id`, with `words` where given; a ready-made one in the look of group `group`. */
export function slideOf(p: Presentation, id: string, words: LayoutText = {}, group?: string): Slide {
  const own = p.meta.layouts?.find((l) => l.id === id);
  const theme = themed(p, own?.theme) ?? themed(p, group);
  if (!own) {
    const look = lookIn(p, theme);
    return {
      ...layoutSlide(readyMade(id) ?? 'blank', look, words, accentOf(look, p)),
      ...(theme ? { theme } : {}),
    };
  }
  const from = own.slide;
  const given = wordsFor(from.objects, words);
  return {
    id: newId(),
    objects: ownOf(own).map((o): SlideObject => {
      const id = newId();
      if (o.type !== 'text' || !o.origin?.ph) return { ...o, id };
      const { runs: _r, paras, ...rest } = o;
      const text = given.get(o) ?? '';
      const para = paras?.[0];
      const { fitScale: _f, fitHold: _h, ...style } = o.style;
      const made: TextObject = {
        ...rest,
        id,
        text,
        // Its prompt was made to fit there, not what is typed here.
        style: o.text ? style : o.style,
        ...(para ? { paras: text.split('\n').map(() => para) } : {}),
      };
      return asking(made, promptOf(o));
    }),
    ...(from.backgroundMediaId ? { backgroundMediaId: from.backgroundMediaId } : {}),
    ...(from.clearBackground ? { clearBackground: true } : {}),
    ...(from.backgroundFromNext ? { backgroundFromNext: true as const } : {}),
    layout: id,
    ...(theme ? { theme } : {}),
  };
}

const PROMPT: Record<BoxKind, string> = {
  title: 'Add a title',
  subtitle: 'Add a subtitle',
  body: 'Add words',
  other: 'Add words',
};

const PROMPT_OF: Record<string, string> = {
  'title:number': '100',
  ...Object.fromEntries([1, 2, 3, 4].map((k) => [`body:when${k}`, 'Date'])),
};

/** The mark of a picture place: a small landscape in the middle of its box. */
function pictureMark(b: Box): ShapeObject[] {
  const h = Math.min(170, b.w * 0.4, b.h * 0.45);
  const w = h * 1.4;
  const x = b.x + (b.w - w) / 2;
  const y = b.y + (b.h - h) / 2;
  const fill = { r: 255, g: 255, b: 255, a: 0.95 };
  const part = (shape: 'rect' | 'ellipse', at: Box, preset?: string): ShapeObject => ({
    id: newId(),
    type: 'shape',
    shape,
    box: at,
    fill,
    opacity: 1,
    radius: 0,
    ...(preset ? { geom: { preset } } : {}),
  });
  return [
    part('ellipse', box(x + w * 0.68, y, h * 0.26, h * 0.26)),
    part('rect', box(x, y + h * 0.2, w * 0.66, h * 0.8), 'triangle'),
    part('rect', box(x + w * 0.42, y + h * 0.48, w * 0.58, h * 0.52), 'triangle'),
  ];
}

/** A picture place as a tile shows it. */
function markedFrame(o: ShapeObject): ShapeObject[] {
  const { gradient: _g, stroke: _s, ...rest } = o;
  return [{ ...rest, fill: { r: 128, g: 134, b: 145, a: 0.75 }, opacity: 1 }, ...pictureMark(o.box)];
}
/** The objects of a tile, named by their place in the list, so the same layout is the same picture each time. */
const asTile = (s: Slide, objects: SlideObject[]): Slide => ({
  ...s,
  id: 'tile',
  objects: objects.map((o, i) => ({ ...o, id: `tile:${i}` })),
});

/**
 * `s` with its empty places made visible, for a small picture of a layout: never for a slide on a screen.
 */
export function withPrompts(s: Slide): Slide {
  const objects = s.objects.flatMap((o): SlideObject[] => {
    if (isPictureFrame(o)) return markedFrame(o);
    if (o.type !== 'text' || !o.origin?.ph) return [o];
    const edge: ShapeObject = {
      id: newId(),
      type: 'shape',
      shape: 'rect',
      box: o.box,
      stroke: { width: 5, color: { ...o.style.color, a: 0.45 } },
      opacity: 1,
      radius: 0,
    };
    if (o.text) return [edge, o];
    const { fitScale: _f, fitHold: _h, ...style } = o.style;
    return [
      edge,
      {
        ...o,
        text: o.prompt ?? PROMPT_OF[o.origin.ph] ?? PROMPT[boxKind(o)],
        style: {
          ...style,
          // Large enough to read on a tile; a small box shrinks it again.
          fontSizePx: Math.max(style.fontSizePx, isTitleBox(o) ? 110 : 84),
          autofit: 'shrink',
        },
        paras: o.paras?.slice(0, 1),
      },
    ];
  });
  return asTile(s, objects);
}

/** `slideOf` as it is shown, with the layout's logo and number: for a tile. */
export function layoutTile(p: Presentation, id: string, words?: LayoutText, group?: string): Slide {
  if (!fromFile(p)) {
    const s = dressedSlide(p, slideOf(p, id, words));
    return asTile(
      s,
      s.objects.flatMap((o): SlideObject[] => {
        if (isPictureFrame(o)) return markedFrame(o);
        // What a layout asks for says more than sample words, and a box of its own has none.
        if (o.type === 'text' && o.origin?.ph && (o.prompt || !o.text))
          return [{ ...o, text: o.prompt ?? 'Words' }];
        return [o];
      }),
    );
  }
  return withPrompts(dressedSlide(p, slideOf(p, id, {}, group)));
}

const boxesOf = (s: Slide) =>
  s.objects
    .flatMap((o) => (o.origin?.ph ? [`${o.origin.src} ${o.origin.ph}`] : []))
    .sort()
    .join();

/**
 * The deck with layouts of its own to edit, its slides matched to the layout they were made with. Layouts from a file
 * get "Every slide" beside them, and show it: it is empty until now, so nothing changes yet. Their names are then to be
 * edited, and so in plain words. "Every slide" is on the background of `open`'s theme.
 */
export function withLayouts(p: Presentation, open?: Slide): Presentation {
  const has = p.meta.layouts;
  if (has?.some((l) => l.id === EVERY_LAYOUT)) return p;
  const look = newSlideLook(p, open);
  const every: DeckLayout = {
    id: EVERY_LAYOUT,
    name: 'Every slide',
    slide: { id: newId(), objects: [backdrop(look.background)] },
  };
  const ready = () =>
    LAYOUTS.map((l) => ({ id: l.id, name: l.name, slide: layoutSlide(l.id, look, {}, accentOf(look, p)) }));
  if (has?.length) {
    const basic = p.sections.some((sec) => sec.slides.some((s) => onBasic(p, s)));
    const add = basic && !has.some((l) => isBasic(p, l)) ? ready() : [];
    const own = has.map(({ plain, ...l }) => ({
      ...l,
      name: layoutLabel(l),
      ...(plain && !l.theme ? { plain } : {}),
    }));
    const room = DECK_LAYOUTS_MAX - has.length;
    if (room < 1) return p;
    return {
      ...p,
      meta: { ...p.meta, layouts: [every, ...own, ...(add.length < room ? add : [])] },
    };
  }
  const layouts: DeckLayout[] = [every, ...ready()];
  const by = new Map(layouts.slice(1).map((l) => [boxesOf(l.slide), l.id]));
  return {
    ...p,
    meta: { ...p.meta, layouts },
    sections: p.sections.map((sec) => ({
      ...sec,
      slides: sec.slides.map((s) => {
        const boxes = boxesOf(s);
        const id = s.layout ?? (boxes ? by.get(boxes) : undefined);
        return id && id !== s.layout ? { ...s, layout: id } : s;
      }),
    })),
  };
}

/** The layout whose slide `slideId` is: the one open on the canvas. */
export const openLayout = (
  p: Presentation | undefined,
  slideId: string | undefined,
): DeckLayout | undefined => (slideId ? p?.meta.layouts?.find((l) => l.slide.id === slideId) : undefined);

export function updateLayout(p: Presentation, id: string, fn: (l: DeckLayout) => DeckLayout): Presentation {
  if (!p.meta.layouts) return p;
  return { ...p, meta: { ...p.meta, layouts: p.meta.layouts.map((l) => (l.id === id ? fn(l) : l)) } };
}

/** A copy of layout `id` right after it (of a blank one in group `group` for "Every slide"); none past the most. */
export function addLayout(
  p: Presentation,
  id: string,
  group?: string,
): { p: Presentation; slideId?: string } {
  const layouts = p.meta.layouts ?? [];
  // A longer list would not be read again at all.
  if (layouts.length >= DECK_LAYOUTS_MAX) return { p };
  const from = layouts.find((l) => l.id === id && id !== EVERY_LAYOUT);
  const theme = from ? from.theme : themed(p, group);
  const every = layouts.find((l) => l.id === EVERY_LAYOUT);
  const blank = () => {
    const s = layoutSlide('blank', lookIn(p, group));
    // One of a theme of the file begins in that theme.
    return every && !theme ? onBackgroundOf(s, every.slide) : s;
  };
  const slide = from
    ? { ...from.slide, id: newId(), objects: from.slide.objects.map((o) => ({ ...o, id: newId() })) }
    : blank();
  const made: DeckLayout = {
    id: newId(),
    name: from ? `${from.name} copy`.slice(0, 200) : 'New layout',
    slide,
    ...(from?.plain ? { plain: true } : {}),
    ...(theme ? { theme } : {}),
  };
  const last = theme ? layouts.findLastIndex((l) => l.theme === theme) : -1;
  const at = from ? layouts.indexOf(from) + 1 : last < 0 ? layouts.length : last + 1;
  return {
    p: { ...p, meta: { ...p.meta, layouts: [...layouts.slice(0, at), made, ...layouts.slice(at)] } },
    slideId: slide.id,
  };
}

export const removeLayout = (p: Presentation, id: string): Presentation => ({
  ...p,
  meta: { ...p.meta, layouts: p.meta.layouts?.filter((l) => l.id !== id || id === EVERY_LAYOUT) },
});

const isNumber = (o: Slide['objects'][number]) => o.origin?.role === NUMBER_ROLE;

/** A placeholder's name of its own on a layout, of the type of `like`: what its boxes on the slides are known by. */
function ownPh(like: string, taken: ReadonlySet<string | undefined>): string {
  const type = phType(like) || 'body';
  let ph: string;
  do ph = `${type}:${newId().slice(-7).toLowerCase()}`;
  while (taken.has(ph));
  return ph;
}

/** In `origin.role` of a fixed box: the placeholder it was, to be that one again when it is turned back. */
const WAS = 'was ';
const wasPh = (o: TextObject) =>
  o.origin?.role?.startsWith(WAS) ? o.origin.role.slice(WAS.length) : undefined;

/** A text box of a layout that can be filled in on each slide, or is: any but the slide's number. */
export const canFillIn = (o: SlideObject | undefined): o is TextObject => o?.type === 'text' && !isNumber(o);
export const isPlaceholder = (o: SlideObject): boolean => o.type === 'text' && !!o.origin?.ph;

/** Layout `id` with its text box `objectId` through `fn`. */
function updateBox(
  p: Presentation,
  id: string,
  objectId: string,
  fn: (o: TextObject, all: readonly SlideObject[]) => TextObject,
): Presentation {
  return updateLayout(p, id, (l) => {
    const { objects } = l.slide;
    const next = objects.map((o) => (o.id === objectId && canFillIn(o) ? fn(o, objects) : o));
    return next.some((o, i) => o !== objects[i]) ? { ...l, slide: { ...l.slide, objects: next } } : l;
  });
}

/**
 * Text box `objectId` of layout `id` as a placeholder, its words then the prompt, or as fixed text again. The slides keep
 * their boxes and words either way: a new slide, or one put in the layout again, has what the layout has then.
 */
export function setPlaceholder(p: Presentation, id: string, objectId: string, on: boolean): Presentation {
  return updateBox(p, id, objectId, (o, all) => {
    const { ph, role, ...origin } = o.origin ?? { src: 'ordo' };
    if (on === !!ph || (on && id === EVERY_LAYOUT)) return o;
    if (!on) {
      const was = `${WAS}${ph}`;
      const { prompt: _p, ...rest } = o;
      return {
        ...rest,
        text: o.text || (o.prompt ?? ''),
        origin: { ...origin, role: was.length > 20 ? 'text' : was },
      };
    }
    const taken = new Set(all.map((x) => x.origin?.ph));
    const was = wasPh(o);
    return {
      ...o,
      origin: { ...origin, src: 'ordo', ph: was && !taken.has(was) ? was : ownPh('body', taken) },
    };
  });
}

/** What placeholder `objectId` of layout `id` asks for; nothing: the usual words. */
export const setPrompt = (p: Presentation, id: string, objectId: string, prompt: string): Presentation =>
  updateBox(p, id, objectId, (o) => asking(editText(o, prompt), undefined));

/** Layout `id` with an empty placeholder in its middle, a step further down where there is one already. */
export function addPlaceholder(p: Presentation, id: string): { p: Presentation; id?: string } {
  const l = p.meta.layouts?.find((x) => x.id === id);
  if (!l || id === EVERY_LAYOUT) return { p };
  const { objects } = l.slide;
  const at = box(560, 440, 800, 200);
  while (at.y < 880 && objects.some((o) => o.box.x === at.x && o.box.y === at.y)) {
    at.x += 40;
    at.y += 40;
  }
  const ph = ownPh('body', new Set(objects.map((o) => o.origin?.ph)));
  const o = text(lookIn(p, l.theme), ph, at, '', { fontSizePx: 54, color: newInk(p, l.slide) });
  if (canAdd(l.slide, [o])) return { p };
  return {
    p: updateLayout(p, id, (x) => ({ ...x, slide: { ...x.slide, objects: [...objects, o] } })),
    id: o.id,
  };
}

/** `now` with a name of its own for each placeholder copied or pasted onto it since `was` beside one it is a copy of. */
function withOwnNames(was: Slide, now: Slide): Slide {
  const had = new Set(was.objects.map((o) => o.id));
  const taken = new Set(now.objects.flatMap((o) => (had.has(o.id) && o.origin?.ph ? [o.origin.ph] : [])));
  let changed = false;
  const objects = now.objects.map((o): SlideObject => {
    const ph = o.type === 'text' && !had.has(o.id) ? o.origin?.ph : undefined;
    if (!ph) return o;
    const own = taken.has(ph) ? ownPh(ph, taken) : ph;
    taken.add(own);
    if (own === ph) return o;
    changed = true;
    return { ...o, origin: { ...o.origin!, ph: own } };
  });
  return changed ? { ...now, objects } : now;
}

/** Whether every slide shows its number. */
export const hasNumbers = (p: Presentation): boolean =>
  !!p.meta.layouts?.find((l) => l.id === EVERY_LAYOUT)?.slide.objects.some(isNumber);

/** The number of each slide in its corner, or gone from there. */
export function setNumbers(p: Presentation, on: boolean, open?: Slide): Presentation {
  if (on === hasNumbers(p)) return p;
  const look = newSlideLook(p, open);
  const has = withLayouts(p, open);
  const one = !on
    ? has
    : (has.meta.layouts ?? []).reduce(
        (q, l) =>
          l.id !== EVERY_LAYOUT && l.slide.objects.some(isNumber)
            ? updateLayout(q, l.id, (x) => ({
                ...x,
                slide: { ...x.slide, objects: x.slide.objects.filter((o) => !isNumber(o)) },
              }))
            : q,
        has,
      );
  return updateLayout(one, EVERY_LAYOUT, (l) => {
    const objects = l.slide.objects.filter((o) => !isNumber(o));
    if (on) {
      // One number on a slide: this one, in place of those a file's layouts have.
      const { origin: _o, ...o } = text(look, 'body', box(1720, 990, 150, 60), NUMBER_MARK, {
        fontSizePx: 32,
        align: 'right',
        valign: 'middle',
      });
      objects.push({ ...o, origin: { src: 'ordo', role: NUMBER_ROLE } });
    }
    return { ...l, slide: { ...l.slide, objects } };
  });
}

const equal = (a: unknown, b: unknown) => JSON.stringify(a) === JSON.stringify(b);

/** Whether two slides show the same background, whatever their objects are called. */
export function sameBackground(a: Slide, b: Slide, shared?: string): boolean {
  const [pa, pb] = [plainBackdrop(a), plainBackdrop(b)];
  const of = (s: Slide) =>
    backgroundOf(s).map(({ id: _i, origin: _o, locked: _l, alt: _a, ...o }) =>
      Object.entries(o).sort(([x], [y]) => (x < y ? -1 : 1)),
    );
  const media = (s: Slide) =>
    s.backgroundMediaId === undefined && s.backgroundFromNext
      ? 'next'
      : `is ${s.backgroundMediaId ?? (s.clearBackground ? '' : (shared ?? ''))}`;
  if (media(a) !== media(b)) return false;
  const [oa, ob] = [of(a), of(b)];
  return pa && pb && oa.length === 1 && ob.length === 1 ? equal(pa.fill, pb.fill) : equal(oa, ob);
}

const FULL = 0.98;
/** Whether slide `now`, laid out anew from `was`, has artwork of its own over the background it was given. */
export function hidesBackground(was: Slide, now: Slide, shared?: string): boolean {
  if (sameBackground(was, now, shared)) return false;
  return now.objects.slice(backgroundOf(now).length).some((o) => {
    const { x, y, w, h, rotation } = o.box;
    const whole = !rotation && x <= 20 && y <= 20 && x + w >= 1920 * FULL && y + h >= 1080 * FULL;
    const solid = o.type === 'image' || (o.type === 'shape' && (!!o.gradient || (o.fill?.a ?? 0) >= 0.9));
    return whole && solid && o.opacity >= 0.9;
  });
}

/** `s` on the background of `from`. */
export function onBackgroundOf(s: Slide, from: Slide): Slide {
  const {
    backgroundMediaId: _m,
    backgroundBefore: _b,
    clearBackground: _c,
    backgroundFromNext: _n,
    ...rest
  } = s;
  return {
    ...rest,
    objects: [
      ...backgroundOf(from).map((o) => ({ ...o, id: newId() })),
      ...s.objects.slice(backgroundOf(s).length),
    ],
    ...(from.backgroundMediaId ? { backgroundMediaId: from.backgroundMediaId } : {}),
    ...(from.clearBackground ? { clearBackground: true } : {}),
    ...(from.backgroundFromNext ? { backgroundFromNext: true as const } : {}),
  };
}

/**
 * `own` on the background `now` has, where it still had that of `was`; one of its own stays. A user lock does not hold
 * it, as it does not hold it from the Background controls.
 */
function followBackground(own: Slide, was: Slide, now: Slide): Slide {
  if (sameBackground(was, now) || !sameBackground(own, was)) return own;
  const [back, to] = [plainBackdrop(own), plainBackdrop(now)];
  // A plain colour changes in the slide's own object; a gradient, a picture or several objects change whole.
  const plain = back && to && backgroundOf(own).length === 1 && backgroundOf(now).length === 1;
  if (!plain || own.backgroundMediaId !== now.backgroundMediaId) return onBackgroundOf(own, now);
  return { ...own, objects: [{ ...back, fill: to.fill }, ...own.objects.slice(1)] };
}

const drawnIn = (o: SlideObject): Rgba | undefined =>
  o.type === 'text' ? o.style.color : o.type === 'shape' ? o.fill : undefined;

/**
 * `s` with what changed between two versions of its layout, wherever it still had the earlier value. A user-locked
 * placeholder or picture place (follow-up 0.17.0, OBJECT_LOCK_ON) is skipped, as a `locked` one is: it stays as it
 * is. The background is the slide's and follows the layout's (`followBackground`).
 */
function follow(own: Slide, was: Slide, now: Slide, tools: LockTools): Slide {
  const s = followBackground(own, was, now);
  let changed = false;
  const objects = s.objects.map((o) => {
    if (isPictureFrame(o) && !o.locked && !userLockOf(o, tools)) {
      const a = was.objects.find((x) => isPictureFrame(x) && equal(x.box, o.box));
      const b = a && now.objects.find((x) => x.id === a.id && isPictureFrame(x));
      if (!b || equal(b.box, o.box)) return o;
      changed = true;
      return { ...o, box: b.box };
    }
    if (isLayoutPart(o) && !o.locked && !userLockOf(o, tools)) {
      const a = was.objects.find((x) => isLayoutPart(x) && lookKey(x) === lookKey(o));
      const b = a && now.objects.find((x) => x.id === a.id);
      if (!b || a === b) return o;
      let to = { ...b, id: o.id } as SlideObject;
      if ([a, b].some((x) => autoRole(drawnIn(x)))) {
        if (to.type === 'text' && o.type === 'text')
          to = { ...to, style: { ...to.style, color: o.style.color } };
        else if (to.type === 'shape' && o.type === 'shape' && o.fill) to = { ...to, fill: o.fill };
      }
      if (lookKey(to) === lookKey(o)) return o;
      changed = true;
      return to;
    }
    const ph = o.origin?.ph;
    if (o.type !== 'text' || o.locked || !ph || o.origin?.src !== 'ordo' || userLockOf(o, tools)) return o;
    const find = (x: Slide) =>
      x.objects.find((y): y is TextObject => y.type === 'text' && y.origin?.ph === ph);
    const a = find(was);
    const b = find(now);
    if (!a || !b || a === b) return o;
    const [pr, pn] = [promptOf(a), promptOf(b)];
    const asks = pr !== pn && o.prompt === pr;
    if (asks) changed = true;
    const next = asks ? asking({ ...o, style: { ...o.style } }, pn) : { ...o, style: { ...o.style } };
    let any = false;
    if (!equal(a.box, b.box) && equal(o.box, a.box)) {
      next.box = b.box;
      any = true;
    }
    for (const k of new Set([...Object.keys(a.style), ...Object.keys(b.style)]) as Set<keyof TextStyle>) {
      if (k === 'fitScale' || equal(a.style[k], b.style[k]) || !equal(o.style[k], a.style[k])) continue;
      // What the layout's words took to be read on its background is not for a slide on one of its own (`painted`).
      if (k === 'color' && (autoRole(a.style.color) || autoRole(b.style.color))) continue;
      (next.style as Record<string, unknown>)[k] = b.style[k];
      any = true;
    }
    const [pa, pb] = [a.paras?.[0] ?? null, b.paras?.[0] ?? null];
    if (!equal(pa, pb)) {
      const paras = o.text.split('\n').map((_, k) => {
        const own = o.paras?.[k] ?? null;
        if (!equal(own, pa)) return own;
        any = true;
        return pb;
      });
      next.paras = paras;
    }
    if (!any) return asks ? next : o;
    // Another size or box fits the words anew.
    delete next.style.fitScale;
    changed = true;
    return next;
  });
  return changed ? { ...s, objects } : s;
}

/**
 * `now`, its words in the deck's own colours readable where its background is another than that of `was`: it followed its
 * layout's. What a user lock holds stays, as it does for all that follows.
 */
function painted(p: Presentation, was: Slide, now: Slide, tools: LockTools): Slide {
  if (now === was || sameBackground(was, now)) return now;
  const s = readableSlide(p, now, tools);
  if (s === now) return now;
  return {
    ...s,
    objects: s.objects.map((o, i) => (userLockOf(now.objects[i]!, tools) ? now.objects[i]! : o)),
  };
}

/** The background of "Every slide" before and after an edit of it; undefined when it is as it was. */
function newBackground(prev: Presentation, next: Presentation): [Slide, Slide] | undefined {
  // A theme puts every slide and layout on its background itself, and leaves those it means to leave.
  if (prev.meta.look !== next.meta.look) return undefined;
  const [was, now] = [prev, next].map((p) => p.meta.layouts?.find((l) => l.id === EVERY_LAYOUT)?.slide);
  return was && now && was !== now && !sameBackground(was, now) ? [was, now] : undefined;
}

/**
 * `next` with its slides following the layouts edited since `prev`; what someone changed by hand stays, and so does
 * what a user lock holds (follow-up 0.17.0; with OBJECT_LOCK_ON off, main's result). A background is each layout's and
 * slide's own, so a new one on "Every slide" goes to the layouts that show what is on it and were on the earlier one,
 * from them to their slides, and to the slides that have no layout.
 */
export function followLayouts(
  prev: Presentation,
  next: Presentation,
  tools: LockTools = tools018Of(),
): Presentation {
  if (!prev.meta.layouts || prev.meta.layouts === next.meta.layouts) return next;
  const back = newBackground(prev, next);
  const layouts = (next.meta.layouts ?? []).map((l) => {
    const was = prev.meta.layouts!.find((x) => x.id === l.id);
    const named = was && was.slide !== l.slide ? withOwnNames(was.slide, l.slide) : l.slide;
    const follows = !!back && l.id !== EVERY_LAYOUT && !l.plain;
    const slide = follows ? painted(next, named, followBackground(named, ...back), tools) : named;
    return slide === l.slide ? l : { ...l, slide };
  });
  const edited = new Map<string, [Slide, Slide]>();
  for (const l of layouts) {
    const was = prev.meta.layouts.find((x) => x.id === l.id);
    if (was && was.slide !== l.slide && l.id !== EVERY_LAYOUT) edited.set(l.id, [was.slide, l.slide]);
  }
  if (!edited.size && !back) return next;
  const own = layouts.some((l, i) => l !== next.meta.layouts![i]);
  const known = new Set(layouts.map((l) => l.id));
  /** A slide of no layout shows what is on every slide too; one drawn from a file or a page picture has no background to change. */
  const loose = (s: Slide) => !(s.layout && known.has(s.layout)) && !s.prerender && !s.imported?.imageMediaId;
  return {
    ...next,
    meta: own ? { ...next.meta, layouts } : next.meta,
    sections: next.sections.map((sec) => {
      const slides = sec.slides.map((s) => {
        const e = s.layout ? edited.get(s.layout) : undefined;
        const to = e ? follow(s, e[0], e[1], tools) : back && loose(s) ? followBackground(s, ...back) : s;
        return painted(next, s, to, tools);
      });
      return slides.some((s, i) => s !== sec.slides[i]) ? { ...sec, slides } : sec;
    }),
  };
}

/** The slide a new section of a deck begins with, after its last one: in its look, by the Section layout where it has one. */
export function sectionSlide(p: Presentation): Slide {
  const last = p.sections.flatMap((s) => s.slides).at(-1);
  const group = layoutGroupOf(p, last);
  const of = deckLayouts(p, group);
  const own = of.find((l) => l.id === 'section') ?? of.find((l) => /\bsection\b/i.test(l.name));
  return slideOf(p, own?.id ?? nextLayout(p, last), {}, group);
}

/** A new slide of layout `id` right after `afterSlideId` (the end of the last section without one). */
export function addLayoutSlide(
  p: Presentation,
  id: string,
  afterSlideId?: string,
  group?: string,
): { p: Presentation; id: string } {
  const after = p.sections.flatMap((s) => s.slides).find((x) => x.id === afterSlideId);
  const slide = slideOf(p, id, {}, group ?? layoutGroupOf(p, after));
  const at = p.sections.findIndex((s) => s.slides.some((x) => x.id === afterSlideId));
  const si = at < 0 ? p.sections.length - 1 : at;
  if (si < 0)
    return {
      p: { ...p, sections: [{ id: newId(), label: 'Slides', short: 'S', slides: [slide] }] },
      id: slide.id,
    };
  return {
    p: {
      ...p,
      sections: p.sections.map((s, k) => {
        if (k !== si) return s;
        const i = s.slides.findIndex((x) => x.id === afterSlideId);
        const slides = [...s.slides];
        slides.splice(i < 0 ? slides.length : i + 1, 0, slide);
        return { ...s, slides };
      }),
    },
    id: slide.id,
  };
}

const placeholder = (o: SlideObject): o is TextObject =>
  o.type === 'text' && !o.locked && !!o.origin?.ph && !isFooter(o);

/**
 * Slide `s` in layout `id` ("Layout"): the words of its placeholder boxes go to the new layout's boxes, titles to
 * titles and the rest in order; a second column joins the first where there is one body left, and a list is shared out
 * over steps or points. A picture goes from one picture place to another. What the old layout drew goes. Whatever has no
 * box to go to stays where it was, and so does everything that is not a placeholder. Nothing with words is dropped.
 *
 * Follow-up 0.17.0 (OBJECT_LOCK_ON; owner decision "locks vs main's slide layouts"): the layout applies and skips the
 * user-locked objects, as it skips `locked` placeholders: they stay exactly where and as they are (a locked picture
 * box too), and a Lock keeps its place in the stack among the others (`pinned`). The plain backdrop is the slide's
 * background and changes with the layout's, as the Background controls change it. Off: main's result.
 */
export function relayoutSlide(
  s: Slide,
  id: string,
  p: Presentation,
  group?: string,
  tools: LockTools = tools018Of(),
): Slide {
  if (fromFile(p)) return relayoutOfFile(s, id, p, group ?? layoutGroupOf(p, s), tools);
  const own = plainBackdrop(s);
  const held = (o: Slide['objects'][number]) => o !== own && !!userLockOf(o, tools);
  const movable = (o: SlideObject): o is TextObject => placeholder(o) && !held(o);
  const to = slideOf(p, id);
  const toBack = plainBackdrop(to);
  const made = to.objects.filter((o) => o !== toBack);
  const old = slideOf(p, s.layout ?? id);
  const slots = made.filter(
    (o): o is TextObject => o.type === 'text' && /^body:(step|what)\d$/.test(phOf(o)),
  );
  const words = s.objects.filter(movable).filter((o) => o.text.trim());
  const pool = made.some((o) => /^body:when/.test(phOf(o))) ? words : datesIn(words);

  // A picture in a picture place, of this layout or of one it had before.
  const places = [old, ...READY_PLACES()].flatMap((x) => x.objects.filter(isPictureFrame));
  const pictures = s.objects.filter(
    (o): o is ImageObject =>
      o.type === 'image' && !o.locked && !held(o) && places.some((f) => equal(f.box, o.box)),
  );
  const moved = new Map<SlideObject, ImageObject>();
  for (const f of made.filter(isPictureFrame)) {
    const x = pictures.shift();
    if (x) moved.set(f, x);
  }
  const gone = new Set<SlideObject>(moved.values());
  const kept = s.objects.filter(
    (o) =>
      o !== own &&
      !movable(o) &&
      !gone.has(o) &&
      (!(isPictureFrame(o) || (isLayoutPart(o) && !o.locked)) || held(o)),
  );
  // A background the slide took from its layout is changed with it; one chosen for the slide stays.
  const was = plainBackdrop(old);
  const back = own && toBack && was && equal(own.fill, was.fill) ? { ...own, fill: toBack.fill } : own;
  // Words still over a full-screen picture keep the look they are read by there.
  const over = kept.some((o) => o.type === 'image' && o.box.w >= 1918 && o.box.h >= 1078);
  const had = (x: TextObject) =>
    over
      ? undefined
      : old.objects.find((o): o is TextObject => o.type === 'text' && !!phOf(o) && phOf(o) === phOf(x));

  const goes = new Map<SlideObject, TextObject>();
  const take = (o: SlideObject, like: (x: TextObject) => boolean) => {
    const at = goes.has(o) ? -1 : pool.findIndex(like);
    if (at >= 0) goes.set(o, pool.splice(at, 1)[0]!);
  };
  const texts = made.filter((o): o is TextObject => o.type === 'text' && !!phOf(o));
  for (const o of texts) take(o, (x) => phOf(x) === phOf(o));
  if (slots.length) {
    const list = pool.filter((x) => !isTitleBox(x));
    const empty = slots.filter((o) => !goes.has(o));
    const lines = list.length === 1 && empty.length > 1 ? linesOf(list[0]!) : [];
    if (lines.length > 1) {
      pool.splice(pool.indexOf(list[0]!), 1);
      pool.push(...lines);
    }
    for (const o of empty) take(o, (x) => !isTitleBox(x));
    for (const o of texts) take(o, (x) => isTitleBox(x) && isTitleBox(o));
  } else for (const o of texts) take(o, (x) => isTitleBox(x) === isTitleBox(o));

  let lastBody = -1;
  const boxes = made.map((o, i): SlideObject => {
    const image = moved.get(o);
    if (image && isPictureFrame(o)) return pictureInto(image, o);
    if (o.type !== 'text' || !phOf(o)) return o;
    if (!isTitleBox(o)) lastBody = i;
    const x = goes.get(o);
    return x ? into(x, o, had(x)) : o;
  });
  const rest = pool.filter((o) => {
    const last = boxes[lastBody];
    if (isTitleBox(o) || last?.type !== 'text') return true;
    boxes[lastBody] = last.text ? joined(last, o) : into(o, last, had(o));
    return false;
  });
  const objects = [...(back ? [back] : []), ...kept, ...rest, ...boxes];
  return { ...s, layout: id, objects: pinned(s.objects, objects, tools) };
}

/**
 * `out` (a slide's objects anew) with every Lock (`'all'`) of `was` in its place in the stack: each other object kept
 * from `was` stays in the stretch between the Locks it was in, in `out`'s order, and a new one goes in the top
 * stretch. `out` itself when `was` holds no Lock (and always with OBJECT_LOCK_ON off).
 */
function pinned(was: readonly SlideObject[], out: SlideObject[], tools: LockTools): SlideObject[] {
  const pins = was.filter((o) => userLockOf(o, tools) === 'all').map((o) => o.id);
  if (!pins.length) return out;
  const pinSet = new Set(pins);
  const stretch = new Map<string, number>();
  let k = 0;
  for (const o of was) {
    if (pinSet.has(o.id)) k++;
    else if (!stretch.has(o.id)) stretch.set(o.id, k);
  }
  const buckets: SlideObject[][] = pins.map(() => []);
  buckets.push([]);
  const byId = new Map<string, SlideObject>();
  for (const o of out) {
    if (pinSet.has(o.id)) byId.set(o.id, o);
    else buckets[stretch.get(o.id) ?? pins.length]!.push(o);
  }
  return buckets.flatMap((b, i) => {
    const pin = i < pins.length ? byId.get(pins[i]!) : undefined;
    return pin ? [...b, pin] : b;
  });
}

const phOf = (o: SlideObject): string => o.origin?.ph ?? '';

let ready: Slide[] | undefined;
/** The ready-made layouts with a picture place. */
function READY_PLACES(): Slide[] {
  ready ??= LAYOUTS.map((l) => layoutSlide(l.id, DEFAULT_LOOK)).filter((x) => x.objects.some(isPictureFrame));
  return ready;
}

/** Part `[from, to)` of the words of `o`, which starts and ends at a line's edge, as a box of its own. */
function cut(o: TextObject, from: number, to: number): TextObject {
  const { paras, runs, ...rest } = o;
  const before = o.text.slice(0, from).split('\n').length - 1;
  const text = o.text.slice(from, to);
  const mine = runs?.flatMap((r) => {
    const [start, end] = [Math.max(r.start, from) - from, Math.min(r.end, to) - from];
    return start < end ? [{ ...r, start, end }] : [];
  });
  return {
    ...rest,
    id: from ? newId() : o.id,
    text,
    ...(paras ? { paras: paras.slice(before, before + text.split('\n').length) } : {}),
    ...(mine?.length ? { runs: mine } : {}),
  };
}

/** The lines of `o` with words, each a box of its own. */
function linesOf(o: TextObject): TextObject[] {
  let at = 0;
  return o.text.split('\n').flatMap((line) => {
    const from = at;
    at += line.length + 1;
    return line.trim() ? [cut(o, from, from + line.length)] : [];
  });
}

/** A timeline's boxes for a layout without dates: each date before what happened then, "1998: We moved here". */
function datesIn(words: readonly TextObject[]): TextObject[] {
  return words.flatMap((o) => {
    const at = /^body:(when|what)(\d)$/.exec(phOf(o));
    if (!at) return [o];
    const other = words.find((x) => phOf(x) === `body:${at[1] === 'when' ? 'what' : 'when'}${at[2]}`);
    if (at[1] === 'when') return other ? [] : [o];
    if (!other) return [o];
    const whole = joined({ ...other, style: o.style }, o, null, ': ');
    return [{ ...whole, id: o.id, ...(o.origin ? { origin: o.origin } : {}) }];
  });
}

/** What someone chooses for a box by hand, and so keeps in another layout; the rest is the layout's. */
const CHOSEN = [
  'fontFamily',
  'fontWeight',
  'fontStyle',
  'color',
  'transform',
  'letterSpacing',
  'outline',
  'shadow',
  'fill',
] as const satisfies readonly (keyof TextStyle)[];
const RUN_TAKES = ['fontFamily', 'fontWeight', 'fontStyle', 'color'] as const;

/** Whether every word is in some run. */
const covered = (o: TextObject): boolean =>
  (o.runs ?? []).reduce((n, r) => n + r.end - r.start, 0) >= o.text.replaceAll('\n', '').length;

/** `into` for a layout from a file: the box takes its style, but for what differs from the boxes `olds` it had. */
function dressedInto(was: TextObject, o: TextObject, olds: readonly TextObject[]): TextObject {
  const taken = (k: keyof TextStyle, v: unknown) => olds.some((x) => equal(x.style[k], v));
  const { fitScale: _f, fitHold: _h, ...style } = o.style;
  for (const k of CHOSEN) {
    if (taken(k, was.style[k])) continue;
    if (was.style[k] === undefined) delete (style as Partial<TextStyle>)[k];
    else (style as Record<string, unknown>)[k] = was.style[k];
  }
  /** Whether every word is given the same `k` by its run: then it is the box's and no word stands out by it. */
  const all = (k: (typeof RUN_TAKES)[number]) =>
    covered(was) && !!was.runs?.every((r) => equal(r[k], was.runs![0]![k]));
  // Runs over all the words may hold their size too: their largest is then the layout's.
  const sized = !!was.runs?.length && covered(was);
  const largest = sized ? Math.max(...was.runs!.map((r) => r.sizeScale ?? 1)) : 1;
  // In a box as large, at the same size, the words fit as they did in PowerPoint.
  const { fitScale, fitHold } = was.style;
  const [from, to] = [was.box, o.box];
  if (largest === 1 && was.style.fontSizePx === style.fontSizePx && from.w === to.w && from.h === to.h)
    Object.assign(style, fitScale && { fitScale }, fitHold && { fitHold });
  const runs = was.runs?.map((r) => {
    const next: Record<string, unknown> = { ...r };
    if (largest !== 1) {
      next.sizeScale = Math.max(0.01, (r.sizeScale ?? 1) / largest);
      if (next.sizeScale === 1) delete next.sizeScale;
    }
    for (const k of RUN_TAKES)
      if (r[k] !== undefined && taken(k, r[k]) && (equal(r[k], was.style[k]) || all(k))) next[k] = o.style[k];
    return next as TextRun;
  });
  const para = o.paras?.[0] ?? null;
  const paras = was.text.split('\n').map((_, i) => {
    const own = was.paras?.[i] ?? null;
    return olds.some((x) => equal(x.paras?.[0] ?? null, own)) ? para : own;
  });
  const { paras: _p, runs: _r, ...rest } = asking(was, o.prompt);
  return {
    ...rest,
    box: o.box,
    style,
    ...(runs ? { runs } : {}),
    ...(paras.some(Boolean) ? { paras } : {}),
    ...(o.origin ? { origin: o.origin } : {}),
  };
}

/** The picture of a picture place in another one: as it was cropped where the shape is the same, else filling it. */
function pictureInto(o: ImageObject, frame: ShapeObject): ImageObject {
  const shape = (b: Box) => b.w / Math.max(1, b.h);
  if (Math.abs(shape(o.box) / shape(frame.box) - 1) < 0.01) return { ...o, box: frame.box };
  const { crop: _c, ...rest } = o;
  return { ...rest, box: frame.box, fit: 'cover' };
}

/** What an object looks like, whatever it is called. */
const lookKey = ({ id: _i, origin: _o, locked: _l, alt: _a, ...o }: SlideObject): string =>
  JSON.stringify(Object.entries(o).sort(([x], [y]) => (x < y ? -1 : 1)));
/** How a shape is filled and outlined, wherever it is. */
const fillKey = (o: SlideObject): string =>
  o.type === 'shape' ? JSON.stringify([o.fill, o.gradient, o.stroke]) : '';

/**
 * `relayoutSlide` in a deck with layouts from a file. An imported slide holds copies of its layout's art ('deco') and
 * background: they go, since the new layout draws its own, unless the background was the slide's own choice. A
 * user-locked object above the background (follow-up 0.17.0, OBJECT_LOCK_ON) stays exactly where and as it is, art
 * and placeholders too, and a Lock keeps its place in the stack (`pinned`).
 */
function relayoutOfFile(s: Slide, id: string, p: Presentation, group: string, tools: LockTools): Slide {
  const to = slideOf(p, id, {}, group);
  const layouts = p.meta.layouts ?? [];
  const old = s.layout ? slideOf(p, s.layout, {}, layoutGroupOf(p, s)) : undefined;
  // An imported slide does not say which layout it had: any of its theme, else of the file.
  const ofTheme = layouts.filter((l) => l.theme && l.theme === s.theme);
  const of = s.layout
    ? layouts.filter((l) => l.id === s.layout)
    : ofTheme.length
      ? ofTheme
      : layouts.filter((l) => l.theme);
  const had = [...(old ? [old] : []), ...of.map((l) => l.slide)];
  const inherited = had.some((x) => sameBackground(s, x, p.backgroundMediaId));

  const all = layouts.flatMap((l) => layoutArt(l.slide));
  const drawn = new Set(all.flatMap((o) => (o.type === 'text' ? [o.text.trim()] : [])));
  const kinds = new Set(all.map(lookKey));
  const numbered = layouts.some((l) => l.id === id && layoutArt(l.slide).some(isNumber));
  /** Art of the layout it had, and the number the new one shows too. Words found in no layout may be someone's own. */
  const art = (o: SlideObject): boolean => {
    if (o.origin?.src !== 'pptx' && o.origin?.role !== 'deco') return false;
    const words = o.type === 'text' ? o.text.trim() : '';
    const n = /^(‹#›|\d{1,4})$/.test(words);
    if (phType(o.origin.ph) === 'sldNum') return n && numbered;
    if (placeholder(o)) return false;
    if (o.origin.role === 'deco') return !words || n || drawn.has(words);
    const from = o.origin.raster?.from;
    return (!!from && from !== 'slide') || kinds.has(lookKey(o));
  };

  const under = backgroundOf(s);
  const mine = s.objects.slice(under.length);
  const held = (o: SlideObject) => !!userLockOf(o, tools);
  const pool = mine.filter((o): o is TextObject => placeholder(o) && !held(o)).filter((o) => o.text.trim());
  const pictures = mine.filter(
    (o): o is ImageObject => o.type === 'image' && !o.locked && !!o.origin?.ph && !art(o) && !held(o),
  );
  const boxes = to.objects.slice(backgroundOf(to).length);

  const goes = new Map<SlideObject, SlideObject>();
  const texts = boxes.filter((o): o is TextObject => o.type === 'text' && !!o.origin?.ph);
  const alike: ((a: SlideObject, b: SlideObject) => boolean)[] = [
    (a, b) => a.origin?.ph === b.origin?.ph,
    (a, b) => boxKind(a) === boxKind(b),
    (a, b) => isTitleBox(a) === isTitleBox(b),
  ];
  const free = [...pool];
  for (const like of alike)
    for (const o of texts) {
      if (goes.has(o)) continue;
      const at = free.findIndex((x) => like(x, o));
      if (at >= 0) goes.set(o, free.splice(at, 1)[0]!);
    }
  for (const o of boxes.filter(isPictureFrame)) {
    const x = pictures.shift();
    if (x) goes.set(o, x);
  }
  const olds = had.flatMap((x) =>
    x.objects.filter((o): o is TextObject => o.type === 'text' && !!o.origin?.ph),
  );
  const oldsOf = (o: TextObject) => {
    const same = olds.filter((x) => boxKind(x) === boxKind(o));
    return same.length ? same : olds.filter((x) => isTitleBox(x) === isTitleBox(o));
  };
  const moved = new Map<SlideObject, Box>();
  const made = boxes.map((o): SlideObject => {
    const x = goes.get(o);
    if (x?.type === 'image' && isPictureFrame(o)) return pictureInto(x, o);
    if (x?.type !== 'text' || o.type !== 'text') return o;
    moved.set(x, o.box);
    return dressedInto(x, o, oldsOf(x));
  });
  // A second column joins the first where there is one body left, as `relayoutSlide` does.
  const rest = free.filter((o) => {
    const at = made.findLastIndex((x) => x.type === 'text' && boxKind(x) === 'body');
    const last = made[at];
    if (isTitleBox(o) || last?.type !== 'text' || last.text.length + o.text.length >= 20_000) return true;
    const box = boxes[at] as TextObject;
    made[at] = joined(last, dressedInto(o, box, oldsOf(o)), null);
    return false;
  });

  const placed = new Set<SlideObject>(goes.values());
  const gone = (o: SlideObject): boolean =>
    !held(o) && (placed.has(o) || placeholder(o) || isPictureFrame(o) || art(o));
  // One that its layout gave it is left to the new layout.
  const hadFills = new Set(had.flatMap((x) => x.objects.map(fillKey)));
  const kept = mine.flatMap((o): SlideObject[] => {
    if (gone(o)) return [];
    // The fill of a box of words, imported as a shape of its own: it goes with them.
    if (o.type === 'shape' && o.origin?.ph && !o.locked && !held(o))
      for (const [x, b] of moved)
        if (x.origin?.ph === o.origin.ph && x.origin.group === o.origin.group && equal(x.box, o.box))
          return hadFills.has(fillKey(o)) ? [] : [{ ...o, box: b }];
    return [o];
  });
  // Under everything: what the layout has at its very bottom.
  const n = made.findIndex((o) => !!o.origin?.ph || isPictureFrame(o));
  const first = made.slice(0, n < 0 ? made.length : n);
  const { theme: _t, ...own } = s;
  const out: Slide = {
    ...own,
    objects: pinned(s.objects, [...under, ...first, ...kept, ...rest, ...made.slice(first.length)], tools),
    layout: id,
    ...(to.theme ? { theme: to.theme } : {}),
  };
  return inherited ? onBackgroundOf(out, to) : out;
}

/** What a box takes of another layout with its words, where it still has what its own (`old`) gave it. */
const GIVEN = [
  'fontFamily',
  'fontWeight',
  'fontStyle',
  'color',
  'shadow',
  'lineHeight',
] as const satisfies readonly (keyof TextStyle)[];

/** The words of `was`, with their styling, in the place and size of the layout's box `o`. */
function into(was: TextObject, o: TextObject, old?: TextObject): TextObject {
  const { paras: _p, ...rest } = asking(was, o.prompt);
  const lines = was.text.split('\n');
  const { fontSizePx, align, valign, autofit } = o.style;
  const style: Record<string, unknown> = { ...was.style, fontSizePx, align, valign, autofit };
  if (old)
    for (const k of GIVEN)
      if (equal(was.style[k], old.style[k])) {
        if (o.style[k] === undefined) delete style[k];
        else style[k] = o.style[k];
      }
  return {
    ...rest,
    box: o.box,
    style: style as TextStyle,
    ...(o.paras ? { paras: was.paras ?? lines.map(() => BULLET) } : {}),
    ...(o.origin ? { origin: o.origin } : {}),
  };
}

/** `none`: what a paragraph with no style of its own is. */
function joined(a: TextObject, b: TextObject, none: TextPara | null = BULLET, by = '\n'): TextObject {
  const from = a.text.length + by.length;
  const lines = (o: TextObject) => o.text.split('\n');
  return {
    ...a,
    text: `${a.text}${by}${b.text}`,
    ...(a.paras || (b.paras && !none)
      ? {
          paras: [
            ...lines(a).map((_, i) => a.paras?.[i] ?? none),
            ...lines(b)
              .map((_, i) => b.paras?.[i] ?? none)
              .slice(by === '\n' ? 0 : 1),
          ],
        }
      : {}),
    ...(a.runs || b.runs
      ? {
          runs: [
            ...(a.runs ?? []),
            ...(b.runs ?? []).map((r) => ({ ...r, start: r.start + from, end: r.end + from })),
          ],
        }
      : {}),
  };
}

/** Slide `s` of `deck` as it looks there, for another deck: its background and what the deck's own layouts put on it. */
export function asItStands(
  s: Slide,
  deck: Pick<Presentation, 'meta' | 'sections' | 'backgroundMediaId'>,
): Slide {
  const { theme: _theme, ...own } = withItsBackground(s, deck);
  if (!deck.meta.layouts?.length) return own;
  const { layout: _of, ...rest } = own;
  const { art, at } = dressing(deck, s);
  return {
    ...rest,
    // Its number there is not its number here: its layout's box for it stays there, and a file's mark is kept as it is.
    objects: [
      ...s.objects.slice(0, at),
      ...art.filter((o) => o.origin?.role !== NUMBER_ROLE),
      ...s.objects.slice(at),
    ],
  };
}

/** The layouts copied slides need to be drawn in a deck without them: all but the ready-made ones every deck has. */
export function layoutsOf(p: Pick<Presentation, 'meta'>, slides: readonly Slide[]): DeckLayout[] {
  const used = new Set(slides.flatMap((s) => (s.layout && !readyMade(s.layout) ? [s.layout] : [])));
  const own = p.meta.layouts?.filter((l) => used.has(l.id)) ?? [];
  return own.length ? (p.meta.layouts ?? []).filter((l) => l.id === EVERY_LAYOUT || own.includes(l)) : [];
}

/** Slide `s` for deck `p`, copied along with `layouts`: as it stood where `p` does not have its layout. */
export function settled(p: Pick<Presentation, 'meta'>, s: Slide, layouts: readonly DeckLayout[]): Slide {
  if (!s.layout || readyMade(s.layout) || p.meta.layouts?.some((l) => l.id === s.layout)) return s;
  if (!layouts.some((l) => l.id === s.layout)) return s;
  return asItStands(s, { meta: { tags: [], layouts: [...layouts] }, sections: [] });
}
