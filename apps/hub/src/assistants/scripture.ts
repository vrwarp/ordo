/**
 * Verses for an assistant (design/51 §2.5). The ESV's terms forbid AI to process its words, and API.Bible's forbid
 * sending copyrighted ones to a model. ordo knows which verses a box holds, so the same verses are answered in the World
 * English Bible, Protestant edition, which is in the public domain and lies on the hub, with a line that says so.
 *
 * Only for reading. What comes out of here must never be saved: the slide keeps the translation its author chose.
 */
import {
  type BibleRef,
  findBook,
  passageBox,
  passageRef,
  type Presentation,
  type Slide,
  type SlideObject,
  translationLabel,
  WEB_PROTESTANT,
  webProtestantVerses,
} from '@ordo/domain';
import { webProtestant } from '../webProtestant.ts';

type Verse = { chapter: number; verse: number };

/** The verses in the open translation, with the notice; where they are not known or not in it, the reference alone. */
function inWebP(book: string, verses: readonly Verse[], from: string): string {
  const named = findBook(book);
  const known = verses.filter((v) => v.chapter > 0 && v.verse > 0);
  const seen = new Set<string>();
  const words = known.flatMap((v) => {
    const key = `${v.chapter}:${v.verse}`;
    if (!named || seen.has(key)) return [];
    seen.add(key);
    const ref: BibleRef = {
      book: named,
      chapter: v.chapter,
      endChapter: v.chapter,
      verse: v.verse,
      endVerse: v.verse,
    };
    return webProtestantVerses(webProtestant(), [ref]).map((x) => `${x.verse} ${x.text}`);
  });
  const ref = passageRef(book, known) || book;
  const licensed = translationLabel(from) || 'another translation';
  return words.length && known.length === verses.length
    ? `${words.join(' ')} — ${ref} (WEB-P) [Notice: the slide shows the ${licensed}. Its license does not allow use with AI, so the WEB-P is given here instead. The slide is unchanged.]`
    : `[${ref}, ${licensed}: its license does not allow use with AI, and ordo could not find these verses in the WEB-P. The slide is unchanged.]`;
}

/** Without the words of a licensed Bible in one box. All of the box goes: words around the verses may belong to them. */
function openObject(o: SlideObject): SlideObject {
  if (o.type !== 'text' || !o.passage || o.passage.translation === WEB_PROTESTANT) return o;
  const { passage, runs: _r, paras: _p, ...rest } = o;
  return { ...rest, text: inWebP(passage.book, passage.marks, passage.translation) };
}

/** A slide from before boxes knew their verses (design/33 §8) says it of the whole slide: then every box of it goes. */
function openOld(s: Slide): SlideObject[] | undefined {
  const sc = s.scripture?.ref;
  if (!sc || sc.translation === WEB_PROTESTANT || passageBox(s)) return undefined;
  const last = Math.min(sc.verseTo ?? sc.verseFrom, sc.verseFrom + 200);
  const verses = Array.from({ length: last - sc.verseFrom + 1 }, (_, i) => ({
    chapter: sc.chapter,
    verse: sc.verseFrom + i,
  }));
  let said = false;
  return s.objects.map((o) => {
    if (o.type !== 'text') return o;
    const { runs: _r, paras: _p, ...rest } = o;
    const text = said ? '' : inWebP(sc.book, verses, sc.translation);
    said = true;
    return { ...rest, text };
  });
}

function openSlide(s: Slide): Slide {
  const { scripture: _s, imported: _i, notes: _n, ...rest } = s;
  return { ...rest, objects: openOld(s) ?? s.objects.map(openObject) };
}

/** The presentation as an assistant may read it: no licensed verses, and no speaker notes. */
export const forAssistant = (p: Presentation): Presentation => ({
  ...p,
  sections: p.sections.map(({ chart, ...s }) => {
    const swapped = s.slides.some((x) => openOld(x) || x.objects.some((o) => openObject(o) !== o));
    // A chart keeps the words as they were when its chords were placed, so it goes with them.
    return { ...s, slides: s.slides.map(openSlide), ...(chart && !swapped ? { chart } : {}) };
  }),
});
