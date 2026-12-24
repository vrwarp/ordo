import {
  type Box,
  type DeckLook,
  newId,
  type Presentation,
  type ShapeObject,
  type Slide,
  type TextObject,
  type TextPara,
  type TextStyle,
} from '@ordo/domain';
import { backdrop, isTitleBox, lookOf, plainBackdrop } from './deckLook.ts';

/**
 * Slide layouts (design/31 W3): each a pure function returning ordinary objects in the deck's look, their text
 * boxes marked as placeholders (`origin.ph`) as an imported deck's are, so 'Apply to similar boxes' and the deck
 * look work on them. Nothing about a layout is stored on the slide.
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
  return { id: newId(), objects };
}

/** A new slide of layout `id` right after `afterSlideId` (the end of the last section without one). */
export function addLayoutSlide(
  p: Presentation,
  id: LayoutId,
  afterSlideId?: string,
): { p: Presentation; id: string } {
  const slide = layoutSlide(id, lookOf(p));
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
 */
export function relayoutSlide(s: Slide, id: LayoutId, look: DeckLook): Slide {
  const placeholder = (o: Slide['objects'][number]): o is TextObject =>
    o.type === 'text' && !o.locked && !!o.origin?.ph;
  const back = plainBackdrop(s);
  const pool = s.objects.filter(placeholder).filter((o) => o.text.trim());
  const kept = s.objects.filter((o) => o !== back && !placeholder(o) && o.origin?.role !== 'picture');
  const made = layoutSlide(id, look).objects.slice(1);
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
    const to = boxes[lastBody];
    if (isTitleBox(o) || to?.type !== 'text') return true;
    boxes[lastBody] = to.text ? joined(to, o) : into(o, to);
    return false;
  });
  return { ...s, objects: [...(back ? [back] : []), ...kept, ...rest, ...boxes] };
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
