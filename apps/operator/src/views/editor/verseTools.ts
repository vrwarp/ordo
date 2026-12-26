import { type Presentation, type Slide, type TextObject, translationLabel, verseSpan } from '@ordo/domain';
import { fontString } from '@ordo/renderer';
import { create } from 'zustand';
import { toast } from '../../state/toasts.ts';
import { chosenTranslation, lookUp, useBible } from './bibleText.ts';
import { change, selectObject, selectSlide, startInlineEditing, useEditor } from './editorStore.ts';
import { overQuoted } from './ops/bible.ts';
import { pasteSlides } from './ops/clipboard.ts';
import { deckThemeOf, inThemeOf } from './ops/deckLook.ts';
import {
  askFor,
  mainRun,
  type MeasureFor,
  passageSlides,
  plainPattern,
  readingBox,
  readingOf,
  rejoinReading,
  splitPoint,
  splitReading,
  styled,
  translated,
  type VersePattern,
  versePatterns,
  type Verses,
  versesIn,
} from './ops/verses.ts';
import { findSlide, getSlide } from './ops.ts';

/** What the Bible verse tools of Decks do to the open deck, and what they show before it is done (design/33). */

/** Slides not in the deck yet, dashed after `after` in the list; the one at `at` is on the canvas. */
export type DraftSlides = { after: string | undefined; slides: Slide[]; at: number };
/** `hover`: the open slide as a pointed-at button would leave it. */
export const useVerses = create<{ draft?: DraftSlides; hover?: Slide }>(() => ({}));
export const showDraft = (draft: DraftSlides | undefined) => useVerses.setState({ draft });
export const showHover = (hover: Slide | undefined) => {
  if (useVerses.getState().hover !== hover) useVerses.setState({ hover });
};

let ctx: CanvasRenderingContext2D | null | undefined;
/** Widths of words in the font of a box, by its main run. */
export const measureFor: MeasureFor = (o) => {
  const run = mainRun(o);
  const {
    fontFamily = o.style.fontFamily,
    fontWeight = o.style.fontWeight,
    fontStyle = o.style.fontStyle,
  } = run;
  const style = { ...o.style, fontFamily, fontWeight, fontStyle };
  const px = o.style.fontSizePx * (run.sizeScale ?? 1);
  const upper = o.style.transform === 'uppercase' || run.caps === 'all';
  const extra = run.letterSpacing ?? o.style.letterSpacing;
  const font = fontString(style, 1, px);
  return (t) => {
    ctx ??= document.createElement('canvas').getContext('2d');
    if (!ctx) return t.length * px * 0.5;
    ctx.font = font;
    return ctx.measureText(upper ? t.toUpperCase() : t).width + t.length * extra;
  };
};

export const now = () => new Date().toISOString();

/** The look a passage takes when nobody has chosen: the nearest scripture slide before `slideId`, else the first. */
export function usualPattern(p: Presentation, slideId: string | undefined): VersePattern {
  const all = versePatterns(p);
  const here = p.sections.flatMap((s) => s.slides).findIndex((s) => s.id === slideId) + 1;
  const near = all.filter((x) => x.number <= here).pop() ?? all[0];
  return near?.pattern ?? plainPattern(inThemeOf(p, getSlide(p, slideId)));
}

/** `made` in the theme of the slides they go after, when the look was the deck's own. */
export function inTheme(p: Presentation, slideId: string | undefined, made: Slide[]): Slide[] {
  const theme = deckThemeOf(p, getSlide(p, slideId))?.id;
  return theme ? made.map((s) => (s.theme || s.layout ? s : { ...s, theme })) : made;
}

/** Slides for `v` after `slideId`, as the offer on a box makes them. */
export function slidesFor(p: Presentation, slideId: string | undefined, v: Verses): Slide[] {
  const opts = { numbers: v.verses.length > 1, now: now() };
  return inTheme(p, slideId, passageSlides(v, usualPattern(p, slideId), measureFor, opts)?.slides ?? []);
}

/** Says so when the deck now quotes more of a licensed translation than publishers allow without asking. */
export function sayOverQuoted(): void {
  const p = useEditor.getState().draft;
  const over = p && overQuoted(p);
  if (over)
    toast(
      `This deck now quotes ${over}. That is past what publishers usually allow without asking them.`,
      'warn',
      12_000,
    );
}

/** `slides` after the open one, the one at `at` opened; `also` changes the deck in the same undo step. */
export function addVerseSlides(
  slides: readonly Slide[],
  at = 0,
  also: (p: Presentation) => Presentation = (p) => p,
): boolean {
  let ids: string[] = [];
  let full = false;
  change((p) => {
    const r = pasteSlides(p, useEditor.getState().slideId, slides);
    full = !!r.full;
    ids = r.ids;
    return ids.length ? also(r.p) : p;
  });
  if (full) toast('This section is full. Add the slides to another section.', 'warn');
  const open = ids[at] ?? ids[0];
  // Refused by a lock: the draft does not have them.
  if (!open || !findSlide(useEditor.getState().draft!, open)) return false;
  selectSlide(open);
  sayOverQuoted();
  return true;
}

/** Box `id` of slide `slideId` emptied, or taken off when no layout put it there. */
export function withoutWords(p: Presentation, slideId: string, id: string): Presentation {
  const sections = p.sections.map((sec) =>
    sec.slides.some((s) => s.id === slideId)
      ? {
          ...sec,
          slides: sec.slides.map((s) =>
            s.id !== slideId
              ? s
              : {
                  ...s,
                  objects: s.objects.flatMap((o) => {
                    if (o.id !== id || o.type !== 'text') return [o];
                    if (!o.origin?.ph) return [];
                    const { runs: _r, passage: _p, ...rest } = o;
                    return [{ ...rest, text: '' }];
                  }),
                },
          ),
        }
      : sec,
  );
  return { ...p, sections };
}

/** The verse of a box as a slide of its own, after this one. */
export function boxToSlide(o: TextObject): void {
  const { draft, slideId } = useEditor.getState();
  const v = versesIn(o);
  if (!draft || !slideId || !v) return;
  addVerseSlides(slidesFor(draft, slideId, v), 0, (p) => withoutWords(p, slideId, o.id));
}

/** The verse box `o` in `translation`; the whole reading when it is part of one. */
export async function retranslate(o: TextObject, translation: string): Promise<boolean> {
  const { slideId, draft } = useEditor.getState();
  const reading = draft && readingOf(draft, slideId);
  const passage = o.passage && {
    ...o.passage,
    ...(o.passage.reading && reading
      ? { marks: reading.slides.flatMap((s) => readingBox(s)!.passage.marks) }
      : {}),
  };
  const ref = passage && askFor(passage);
  if (!slideId || !ref) return false;
  const v = await lookUp(translation, ref);
  let said: { lost: boolean; changed: boolean } | undefined;
  change((p) => {
    const r = translated(p, slideId, o.id, v, now(), measureFor);
    said = r;
    return r?.p ?? p;
  });
  const label = translationLabel(translation);
  if (said?.changed)
    toast(
      `Changed to the ${label}. Your own changes to the words were replaced. Undo brings them back.`,
      'info',
      9000,
    );
  else if (said?.lost)
    toast(
      `Changed to the ${label}. Some formatting had no matching words. Undo brings it back.`,
      'info',
      9000,
    );
  sayOverQuoted();
  return true;
}

/** `s` as a button would leave the open slide, the words that come or go (from `from` on, or `verses`) faded. */
export function faded(s: Slide, going: (chapter: number, verse: number) => boolean, from = Infinity): Slide {
  const box = readingBox(s);
  if (!box) return s;
  const { color } = { color: mainRun(box).color ?? box.style.color };
  const pale = { color: { ...color, a: color.a * 0.35 } };
  let runs = box.runs ?? [];
  box.passage.marks.forEach((m, i) => {
    const span = verseSpan(box.passage, i);
    const start = going(m.chapter, m.verse) ? m.at : Math.max(m.at, from);
    if (start < span.end) runs = styled(runs, { ...pale, start, end: span.end });
  });
  return { ...s, objects: s.objects.map((o) => (o.id === box.id ? { ...box, runs } : o)) };
}

// ---- Keys in the words -------------------------------------------------------------------------------------

/** What the offer on the box being typed in does; undefined without one. */
export type OfferKeys = { objectId: string; text: string; take(): void; slide(): void; dismiss(): void };
let offer: OfferKeys | undefined;
export const setOfferKeys = (k: OfferKeys | undefined) => {
  offer = k;
};
/** Escape: the offer goes, and comes back when the words change. True when there was one. */
export function dismissOffer(): boolean {
  if (!offer) return false;
  offer.dismiss();
  return true;
}

/** The words after the cursor to a slide of their own. */
export function splitHere(o: TextObject, caret: number): boolean {
  const { slideId } = useEditor.getState();
  const at = splitPoint(o, caret);
  if (!slideId || at === undefined) return false;
  change((p) => splitReading(p, slideId, at));
  const p = useEditor.getState().draft!;
  const r = readingOf(p, slideId);
  const next = r?.slides[r.at + 1];
  if (next) openIn(next, 0);
  return true;
}

/** Opens slide `s` with the cursor at `at` in its verses. */
function openIn(s: Slide, at: number): void {
  selectSlide(s.id);
  const id = readingBox(s)?.id;
  if (!id) return;
  selectObject(id);
  startInlineEditing(id, { start: at, end: at, caret: at });
}

/** Backspace before the first word: the slide's words go back to the one before. */
export function rejoinHere(): boolean {
  const { draft, slideId } = useEditor.getState();
  const r = draft && slideId ? rejoinReading(draft, slideId) : undefined;
  if (!r) return false;
  change(() => r.p);
  const s = getSlide(useEditor.getState().draft!, r.slideId);
  if (s && useEditor.getState().draft !== draft) openIn(s, r.caret);
  return true;
}

/** The verse tools' keys in a box: true when `e` was one. */
export function verseKey(
  e: { key: string; ctrlKey: boolean; metaKey: boolean; shiftKey: boolean; altKey: boolean },
  o: TextObject,
  start: number,
  end: number,
): boolean {
  if (e.altKey || e.shiftKey) return false;
  const mod = e.ctrlKey || e.metaKey;
  const mine = offer?.objectId === o.id && offer.text === o.text ? offer : undefined;
  if (e.key === 'Tab' && !mod && mine) {
    mine.take();
    return true;
  }
  if (e.key === 'Enter' && mod) {
    if (mine) mine.slide();
    else return splitHere(o, end);
    return true;
  }
  return e.key === 'Backspace' && !mod && !start && !end && !!o.passage?.reading && rejoinHere();
}

export const currentTranslation = () => chosenTranslation(useBible.getState());
