import type { BibleRef, BibleVerse } from './bibleRef.ts';

/**
 * The World English Bible, Protestant edition, that comes with ordo (design/33 §6): the hub and the demo answer from
 * the same file (apps/hub/assets/bible). It is `web-protestant` everywhere but on screen, where it is "WEB-P"
 * (typed "webp" too): the picture format of that name is all over ordo.
 */
export const WEB_PROTESTANT = 'web-protestant';
export const WEB_PROTESTANT_NAME = 'World English Bible, Protestant edition';

export type WebProtestantText = {
  name: string;
  source: string;
  date: string;
  /** Verses by book id, chapter and verse; empty where this Bible has no words for a number others count. */
  books: Record<string, string[][]>;
  /** The verses that begin a paragraph, by book id and chapter; negative: goes on from a quotation inside one. */
  paragraphs: Record<string, Record<string, number[]>>;
};

/** The verses of `parts`. */
export function webProtestantVerses(t: WebProtestantText, parts: readonly BibleRef[]): BibleVerse[] {
  const out: BibleVerse[] = [];
  for (const r of parts)
    for (let c = r.chapter; c <= r.endChapter; c++) {
      const all = t.books[r.book.id]?.[c - 1] ?? [];
      const from = c === r.chapter ? (r.verse ?? 1) : 1;
      const to = c === r.endChapter ? Math.min(r.endVerse ?? all.length, all.length) : all.length;
      for (let v = from; v <= to; v++) if (all[v - 1]) out.push({ chapter: c, verse: v, text: all[v - 1]! });
    }
  return withParagraphs(t, parts[0]?.book.id ?? '', out);
}

/** `verses`, of any translation, with the paragraph starts of this one: the services' plain text marks none. */
export function withParagraphs(t: WebProtestantText, bookId: string, verses: BibleVerse[]): BibleVerse[] {
  const p = t.paragraphs[bookId] ?? {};
  return verses.map((v) => {
    const starts = p[v.chapter];
    const para = v.verse === 1 || starts?.includes(v.verse) ? 2 : starts?.includes(-v.verse) ? 1 : undefined;
    return para ? { ...v, para } : v;
  });
}
