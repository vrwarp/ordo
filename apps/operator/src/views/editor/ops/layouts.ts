import {
  type Box,
  type DeckLayout,
  type DeckLook,
  dressedSlide,
  EVERY_LAYOUT,
  newId,
  NUMBER_MARK,
  NUMBER_ROLE,
  type Presentation,
  type ShapeObject,
  type Slide,
  type SlideObject,
  type TextObject,
  type TextPara,
  type TextStyle,
} from '@ordo/domain';
import { type EditorTools018, tools018Of } from '../editorTools018.ts';
import { backdrop, isTitleBox, lookOf, plainBackdrop } from './deckLook.ts';
import { userLockOf } from './userLock.ts';

type LockTools = Pick<EditorTools018, 'objectLock'>;

/**
 * Slide layouts (design/31 W3): each a pure function returning ordinary objects in the deck's look, their text
 * boxes marked as placeholders (`origin.ph`) as an imported deck's are, so 'Apply to similar boxes' and the deck
 * look work on them. The slide remembers which layout it was made with (`Slide.layout`). A deck starts with these;
 * once its layouts are edited it keeps its own (`meta.layouts`, W13).
 */
export type LayoutId = 'title' | 'points' | 'section' | 'quote' | 'picture' | 'columns' | 'blank';

export const LAYOUTS: readonly { id: LayoutId; name: string }[] = [
  { id: 'title', name: 'Title' },
  { id: 'points', name: 'Title and points' },
  { id: 'section', name: 'Section' },
  { id: 'quote', name: 'Quote or scripture' },
  { id: 'picture', name: 'Picture with caption' },
  { id: 'columns', name: 'Two columns' },
  { id: 'blank', name: 'Blank' },
];

export type LayoutText = {
  title?: string;
  subtitle?: string;
  body?: string;
  right?: string;
  caption?: string;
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

/** A slide of layout `id` in `look`, with `words` where given. */
export function layoutSlide(id: LayoutId, look: DeckLook, words: LayoutText = {}): Slide {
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
      const frame: ShapeObject = {
        id: newId(),
        type: 'shape',
        shape: 'rect',
        box: box(260, 90, 1400, 740),
        stroke: { width: 3, color: { ...look.body, a: 0.35 } },
        fill: { ...look.body, a: 0.08 },
        opacity: 1,
        radius: 12,
        origin: { src: 'ordo', role: 'picture' },
      };
      objects.push(frame);
      t('body:caption', box(260, 860, 1400, 130), words.caption ?? '', { fontSizePx: 50, align: 'center' });
      break;
    }
    case 'columns':
      t('title', box(110, 80, 1700, 170), words.title ?? '', { fontSizePx: 88, valign: 'middle' });
      t('body:left', box(110, 280, 830, 720), words.body ?? '', { fontSizePx: 54 }, BULLET);
      t('body:right', box(980, 280, 830, 720), words.right ?? '', { fontSizePx: 54 }, BULLET);
      break;
    case 'blank':
      break;
  }
  return { id: newId(), objects, layout: id };
}

/** The layouts a new slide can take: the deck's own, or the ready-made ones. */
export function deckLayouts(p: Presentation): readonly { id: string; name: string }[] {
  return p.meta.layouts?.filter((l) => l.id !== EVERY_LAYOUT) ?? LAYOUTS;
}

const WORDS: Record<string, keyof LayoutText> = {
  title: 'title',
  subTitle: 'subtitle',
  body: 'body',
  'body:quote': 'body',
  'body:left': 'body',
  'body:right': 'right',
  'body:ref': 'caption',
  'body:caption': 'caption',
};

/** A slide of the deck's layout `id`, with `words` where given. */
export function slideOf(p: Presentation, id: string, words: LayoutText = {}): Slide {
  const own = p.meta.layouts?.find((l) => l.id === id);
  if (!own) return layoutSlide(LAYOUTS.find((l) => l.id === id)?.id ?? 'blank', lookOf(p), words);
  const from = own.slide;
  return {
    id: newId(),
    objects: from.objects
      .filter((o, i) => !!o.origin?.ph || o.origin?.role === 'picture' || (i === 0 && !!plainBackdrop(from)))
      .map((o) => {
        const id = newId();
        if (o.type !== 'text') return { ...o, id };
        const { runs: _r, paras, ...rest } = o;
        const text = words[WORDS[o.origin?.ph ?? ''] ?? 'title'] ?? '';
        const para = paras?.[0];
        return { ...rest, id, text, ...(para ? { paras: text.split('\n').map(() => para) } : {}) };
      }),
    ...(from.backgroundMediaId ? { backgroundMediaId: from.backgroundMediaId } : {}),
    ...(from.clearBackground ? { clearBackground: true } : {}),
    layout: id,
  };
}

/** `slideOf` as it is shown, with the layout's logo and number: for a tile. */
export const layoutTile = (p: Presentation, id: string, words?: LayoutText): Slide =>
  dressedSlide(p, slideOf(p, id, words));

const boxesOf = (s: Slide) =>
  s.objects
    .flatMap((o) => (o.origin?.ph ? [`${o.origin.src} ${o.origin.ph}`] : []))
    .sort()
    .join();

/** The deck with layouts of its own to edit, its slides matched to the layout they were made with. */
export function withLayouts(p: Presentation): Presentation {
  if (p.meta.layouts?.length) return p;
  const look = lookOf(p);
  const layouts: DeckLayout[] = [
    { id: EVERY_LAYOUT, name: 'Every slide', slide: { id: newId(), objects: [backdrop(look.background)] } },
    ...LAYOUTS.map((l) => ({ id: l.id, name: l.name, slide: layoutSlide(l.id, look) })),
  ];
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

/** A copy of layout `id` right after it (of a blank one for "Every slide"). */
export function addLayout(p: Presentation, id: string): { p: Presentation; slideId: string } {
  const layouts = p.meta.layouts ?? [];
  const from = layouts.find((l) => l.id === id && id !== EVERY_LAYOUT);
  const slide = from
    ? { ...from.slide, id: newId(), objects: from.slide.objects.map((o) => ({ ...o, id: newId() })) }
    : layoutSlide('blank', lookOf(p));
  const made: DeckLayout = {
    id: newId(),
    name: from ? `${from.name} copy`.slice(0, 200) : 'New layout',
    slide,
    ...(from?.plain ? { plain: true } : {}),
  };
  const at = from ? layouts.indexOf(from) + 1 : layouts.length;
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

/** Whether every slide shows its number. */
export const hasNumbers = (p: Presentation): boolean =>
  !!p.meta.layouts?.find((l) => l.id === EVERY_LAYOUT)?.slide.objects.some(isNumber);

/** The number of each slide in its corner, or gone from there. */
export function setNumbers(p: Presentation, on: boolean): Presentation {
  if (on === hasNumbers(p)) return p;
  const look = lookOf(p);
  return updateLayout(withLayouts(p), EVERY_LAYOUT, (l) => {
    const objects = l.slide.objects.filter((o) => !isNumber(o));
    if (on) {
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

/**
 * `s` with what changed between two versions of its layout, wherever it still had the earlier value. A user-locked
 * placeholder (follow-up 0.17.0, OBJECT_LOCK_ON) is skipped, as a `locked` one is: it stays as it is. The plain
 * backdrop is the slide's background and follows the layout's, as the Background controls change it.
 */
function follow(s: Slide, was: Slide, now: Slide, tools: LockTools): Slide {
  let changed = false;
  const objects = s.objects.map((o, i) => {
    if (i === 0) {
      const own = plainBackdrop(s);
      const a = plainBackdrop(was);
      const b = plainBackdrop(now);
      if (own && a && b && !equal(a.fill, b.fill) && equal(own.fill, a.fill)) {
        changed = true;
        return { ...own, fill: b.fill };
      }
    }
    const ph = o.origin?.ph;
    if (o.type !== 'text' || o.locked || !ph || o.origin?.src !== 'ordo' || userLockOf(o, tools)) return o;
    const find = (x: Slide) =>
      x.objects.find((y): y is TextObject => y.type === 'text' && y.origin?.ph === ph);
    const a = find(was);
    const b = find(now);
    if (!a || !b || a === b) return o;
    const next: TextObject = { ...o, style: { ...o.style } };
    let any = false;
    if (!equal(a.box, b.box) && equal(o.box, a.box)) {
      next.box = b.box;
      any = true;
    }
    for (const k of new Set([...Object.keys(a.style), ...Object.keys(b.style)]) as Set<keyof TextStyle>) {
      if (k === 'fitScale' || equal(a.style[k], b.style[k]) || !equal(o.style[k], a.style[k])) continue;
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
    if (!any) return o;
    // Another size or box fits the words anew.
    delete next.style.fitScale;
    changed = true;
    return next;
  });
  const bg = was.backgroundMediaId !== now.backgroundMediaId && s.backgroundMediaId === was.backgroundMediaId;
  if (!changed && !bg) return s;
  const out: Slide = { ...s, objects };
  if (bg && now.backgroundMediaId) out.backgroundMediaId = now.backgroundMediaId;
  else if (bg) delete out.backgroundMediaId;
  return out;
}

/**
 * `next` with its slides following the layouts edited since `prev`; what someone changed by hand stays, and so does
 * what a user lock holds (follow-up 0.17.0; with OBJECT_LOCK_ON off, main's result).
 */
export function followLayouts(
  prev: Presentation,
  next: Presentation,
  tools: LockTools = tools018Of(),
): Presentation {
  if (!prev.meta.layouts || prev.meta.layouts === next.meta.layouts) return next;
  const edited = new Map<string, [Slide, Slide]>();
  for (const l of next.meta.layouts ?? []) {
    const was = prev.meta.layouts.find((x) => x.id === l.id);
    if (was && was.slide !== l.slide && l.id !== EVERY_LAYOUT) edited.set(l.id, [was.slide, l.slide]);
  }
  if (!edited.size) return next;
  return {
    ...next,
    sections: next.sections.map((sec) => {
      const slides = sec.slides.map((s) => {
        const e = s.layout ? edited.get(s.layout) : undefined;
        return e ? follow(s, e[0], e[1], tools) : s;
      });
      return slides.some((s, i) => s !== sec.slides[i]) ? { ...sec, slides } : sec;
    }),
  };
}

/** A new slide of layout `id` right after `afterSlideId` (the end of the last section without one). */
export function addLayoutSlide(
  p: Presentation,
  id: string,
  afterSlideId?: string,
): { p: Presentation; id: string } {
  const slide = slideOf(p, id);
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

/**
 * Slide `s` in layout `id` ("Layout"): the words of its placeholder boxes go to the new layout's boxes, titles to
 * titles and the rest in order; a second column joins the first where there is one body left. Whatever has no box to
 * go to stays where it was, and so does everything that is not a placeholder. Nothing with words is dropped.
 *
 * Follow-up 0.17.0 (OBJECT_LOCK_ON; owner decision "locks vs main's slide layouts"): the layout applies and skips the
 * user-locked objects, as it skips `locked` placeholders: they stay exactly where and as they are (a locked picture
 * box too), and a Lock keeps its place in the stack among the others (`pinned`). The plain backdrop is the slide's
 * background and changes with the layout's, as the Background controls change it. Off: main's result.
 */
export function relayoutSlide(s: Slide, id: string, p: Presentation, tools: LockTools = tools018Of()): Slide {
  const own = plainBackdrop(s);
  const held = (o: Slide['objects'][number]) => o !== own && !!userLockOf(o, tools);
  const placeholder = (o: Slide['objects'][number]): o is TextObject =>
    o.type === 'text' && !o.locked && !!o.origin?.ph && !held(o);
  const pool = s.objects.filter(placeholder).filter((o) => o.text.trim());
  const kept = s.objects.filter(
    (o) => o !== own && !placeholder(o) && (o.origin?.role !== 'picture' || held(o)),
  );
  const to = slideOf(p, id);
  const toBack = plainBackdrop(to);
  const made = to.objects.filter((o) => o !== toBack);
  // A background the slide took from its layout is changed with it; one chosen for the slide stays.
  const was = plainBackdrop(slideOf(p, s.layout ?? id));
  const back = own && toBack && was && equal(own.fill, was.fill) ? { ...own, fill: toBack.fill } : own;
  let lastBody = -1;
  const boxes = made.map((o, i) => {
    if (o.type !== 'text') return o;
    if (!isTitleBox(o)) lastBody = i;
    const at = pool.findIndex((x) => isTitleBox(x) === isTitleBox(o));
    if (at < 0) return o;
    const [was] = pool.splice(at, 1);
    return into(was!, o);
  });
  const rest = pool.filter((o) => {
    const last = boxes[lastBody];
    if (isTitleBox(o) || last?.type !== 'text') return true;
    boxes[lastBody] = last.text ? joined(last, o) : into(o, last);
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

/** The words of `was`, with their styling, in the place and size of the layout's box `o`. */
function into(was: TextObject, o: TextObject): TextObject {
  const { paras: _p, ...rest } = was;
  const lines = was.text.split('\n');
  const { fontSizePx, align, valign, autofit } = o.style;
  return {
    ...rest,
    box: o.box,
    style: { ...was.style, fontSizePx, align, valign, autofit },
    ...(o.paras ? { paras: was.paras ?? lines.map(() => BULLET) } : {}),
    ...(o.origin ? { origin: o.origin } : {}),
  };
}

function joined(a: TextObject, b: TextObject): TextObject {
  const from = a.text.length + 1;
  const lines = (o: TextObject) => o.text.split('\n');
  return {
    ...a,
    text: `${a.text}\n${b.text}`,
    ...(a.paras
      ? {
          paras: [
            ...lines(a).map((_, i) => a.paras?.[i] ?? BULLET),
            ...lines(b).map((_, i) => b.paras?.[i] ?? BULLET),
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
