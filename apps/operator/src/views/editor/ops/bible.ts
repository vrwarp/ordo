import type { BibleVerse, DeckLook, Presentation, Slide } from '@ordo/domain';
import { BIBLE_BOOKS, findBook } from '@ordo/domain';
import { layoutSlide } from './layouts.ts';

/** Bible passages as slides (design/31 W12): filled by what fits, broken at verse ends first. Pure. */

/** The quote layout's box and size (ops/layouts.ts), less its padding: what a slide of a passage holds. */
export const QUOTE = { width: 1550, lines: 7, sizePx: 72 };

/** One piece of a slide's words: a verse or a part of one. `n`: its number, shown where it begins. */
type Piece = { chapter: number; verse: number; n?: number; text: string };
export type Measure = (text: string) => number;

/** The lines `text` takes at `width`. */
export function lineCount(text: string, width: number, measure: Measure): number {
  let lines = 0;
  for (const para of text.split('\n')) {
    let line = '';
    lines++;
    for (const w of para.split(' ')) {
      const next = line ? `${line} ${w}` : w;
      if (line && measure(next) > width) {
        lines++;
        line = w;
      } else line = next;
    }
  }
  return lines;
}

const pieceWords = (p: Piece, numbers: boolean) =>
  `${numbers && p.n !== undefined ? `${p.n} ` : ''}${p.text}`;
/** Poetry goes on its own line; prose runs on. */
const joint = (a: string, b: string) => (a.includes('\n') || b.includes('\n') ? '\n' : ' ');

function wordsOf(pieces: readonly Piece[], numbers: boolean): string {
  let t = '';
  pieces.forEach((p, i) => {
    t += (i ? joint(pieces[i - 1]!.text, p.text) : '') + pieceWords(p, numbers);
  });
  return t;
}

/** A verse too long for one slide, in parts that each fit: at a sentence or clause end, else between words. */
function partsOf(v: Piece, fits: (p: Piece) => boolean): Piece[] {
  const out: Piece[] = [];
  let rest: Piece = v;
  while (!fits(rest)) {
    const ends = [...rest.text.matchAll(/\s+/g)].map((m) => m.index);
    const fit = ends.filter((i) => fits({ ...rest, text: rest.text.slice(0, i) }));
    if (!fit.length) break;
    const far = fit[fit.length - 1]!;
    const good = (re: RegExp) => fit.filter((i) => i > far * 0.45 && re.test(rest.text.slice(0, i))).pop();
    const at = good(/[.!?]["”’')]*$/) ?? good(/[;:,—]["”’')]*$/) ?? far;
    out.push({ ...rest, text: rest.text.slice(0, at) });
    rest = { ...rest, n: undefined, text: rest.text.slice(at).trimStart() };
  }
  out.push(rest);
  return out;
}

/** The verses shared out over slides. Two chapters never share one, so that each slide's reference is plain. */
export function splitVerses(
  verses: readonly BibleVerse[],
  opts: { numbers: boolean; measure: Measure; width?: number; lines?: number },
): Piece[][] {
  const width = opts.width ?? QUOTE.width;
  const max = opts.lines ?? QUOTE.lines;
  const fit = (ps: readonly Piece[]) => lineCount(wordsOf(ps, opts.numbers), width, opts.measure) <= max;
  const out: Piece[][] = [];
  let cur: Piece[] = [];
  const flush = () => {
    if (cur.length) out.push(cur);
    cur = [];
  };
  for (const v of verses) {
    const piece: Piece = { chapter: v.chapter, verse: v.verse, n: v.verse || undefined, text: v.text };
    if (cur.length && (cur[0]!.chapter !== v.chapter || !fit([...cur, piece]))) flush();
    if (fit([...cur, piece])) {
      cur.push(piece);
      continue;
    }
    const parts = partsOf(piece, (p) => fit([p]));
    for (const p of parts.slice(0, -1)) out.push([p]);
    cur = [parts[parts.length - 1]!];
  }
  flush();
  return out;
}

export type PassageForSlides = {
  translation: string;
  /** The book's name; empty for pasted words with no reference. */
  book: string;
  verses: readonly BibleVerse[];
  provider: string;
};

/** Slides of a passage in `look`, each naming its own verses and the translation. */
export function passageSlides(
  p: PassageForSlides,
  look: DeckLook,
  opts: { numbers: boolean; measure: Measure; fetchedAt: string },
): Slide[] {
  return splitVerses(p.verses, opts).map((pieces) => {
    const first = pieces[0]!;
    const last = pieces[pieces.length - 1]!;
    const range = `${first.chapter}:${first.verse}${last.verse > first.verse ? `–${last.verse}` : ''}`;
    const where = p.book && first.verse ? `${p.book} ${range}` : p.book;
    const caption = [where, p.translation && `(${p.translation})`].filter(Boolean).join(' ');
    const text = wordsOf(pieces, opts.numbers);
    const slide = layoutSlide('quote', look, { body: text, caption });
    const runs: { start: number; end: number; sizeScale: number; baseline: number }[] = [];
    if (opts.numbers) {
      let at = 0;
      pieces.forEach((x, i) => {
        if (i) at += 1;
        if (x.n !== undefined)
          runs.push({ start: at, end: at + String(x.n).length, sizeScale: 0.6, baseline: 0.3 });
        at += pieceWords(x, true).length;
      });
    }
    return {
      ...slide,
      objects: slide.objects.map((o) =>
        o.type === 'text' && o.origin?.ph === 'body:quote' && runs.length ? { ...o, runs } : o,
      ),
      ...(p.book && first.verse
        ? {
            scripture: {
              ref: {
                translation: p.translation,
                book: p.book,
                chapter: first.chapter,
                verseFrom: first.verse,
                ...(last.verse > first.verse ? { verseTo: last.verse } : {}),
              },
              text,
              fetchedAt: opts.fetchedAt,
              provider: p.provider,
            },
          }
        : {}),
    };
  });
}

/** Pasted words as verses: "[16]", or "16 " at a line's start, begin one; otherwise each sentence is a unit. */
export function pastedVerses(text: string, chapter = 0, verse = 0): BibleVerse[] {
  const clean = text.replace(/\r\n?/g, '\n').trim();
  if (!clean) return [];
  if (chapter && verse && !/\d/.test(clean)) return [{ chapter, verse, text: clean }];
  // The numbers that count up from the first verse; any other number is part of the words.
  let next = verse;
  const marked = [...clean.matchAll(/(?:^|\s)\[?(\d{1,3})\]?\s+(?=\S)/g)].filter((m) => {
    if (Number(m[1]) !== next) return false;
    next++;
    return true;
  });
  if (chapter && verse && marked[0]?.index === 0)
    return marked.map((m, i) => ({
      chapter,
      verse: Number(m[1]),
      text: clean.slice(m.index + m[0].length, marked[i + 1]?.index ?? clean.length).trim(),
    }));
  if (chapter && verse) return [{ chapter, verse, text: clean }];
  return clean
    .split(/(?<=[.!?]["”’')]*)\s+/)
    .filter(Boolean)
    .map((t) => ({ chapter, verse: 0, text: t }));
}

/** Decks past this many verses of one translation, or half of a book, need the publisher's leave. */
export const QUOTE_LIMIT = 500;

/** What the deck quotes past the publishers' usual limit, in words; undefined within it. */
export function overQuoted(p: Pick<Presentation, 'sections'>): string | undefined {
  const all = new Map<string, Set<string>>();
  const books = new Map<string, Set<string>>();
  const add = (m: Map<string, Set<string>>, k: string, v: string) => {
    const s = m.get(k) ?? new Set<string>();
    s.add(v);
    m.set(k, s);
  };
  for (const s of p.sections.flatMap((x) => x.slides)) {
    const r = s.scripture?.ref;
    if (!r) continue;
    const to = Math.min(r.verseTo ?? r.verseFrom, r.verseFrom + 200);
    for (let v = r.verseFrom; v <= to; v++) {
      add(all, r.translation, `${r.book} ${r.chapter}:${v}`);
      add(books, `${r.translation}|${r.book}`, `${r.chapter}:${v}`);
    }
  }
  for (const [t, v] of all) if (v.size > QUOTE_LIMIT) return `more than ${QUOTE_LIMIT} verses of the ${t}`;
  for (const [k, v] of books) {
    const [t, name] = k.split('|') as [string, string];
    const b = BIBLE_BOOKS.find((x) => x.name === name) ?? findBook(name);
    if (b && v.size * 2 > b.verses) return `more than half of ${name} in the ${t}`;
  }
  return undefined;
}
