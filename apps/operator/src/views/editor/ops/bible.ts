import type { BibleVerse, Presentation } from '@ordo/domain';
import { BIBLE_BOOKS, findBook, translationLabel, WEB_PROTESTANT } from '@ordo/domain';

/** Pasted Bible words, and how much of a translation a deck quotes (design/31 W12, design/33). Pure. */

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
  const count = (translation: string, book: string, verse: string) => {
    add(all, translation, `${book} ${verse}`);
    add(books, `${translation}|${book}`, verse);
  };
  for (const s of p.sections.flatMap((x) => x.slides)) {
    const boxes = s.objects.flatMap((o) => (o.type === 'text' && o.passage ? [o.passage] : []));
    for (const b of boxes) {
      // The World English Bible is in the public domain.
      if (b.translation === WEB_PROTESTANT) continue;
      for (const m of b.marks) if (m.verse) count(b.translation, b.book, `${m.chapter}:${m.verse}`);
    }
    const r = s.scripture?.ref;
    if (!r || boxes.length || s.scripture?.follows) continue;
    const to = Math.min(r.verseTo ?? r.verseFrom, r.verseFrom + 200);
    for (let v = r.verseFrom; v <= to; v++) count(r.translation, r.book, `${r.chapter}:${v}`);
  }
  for (const [t, v] of all)
    if (v.size > QUOTE_LIMIT) return `more than ${QUOTE_LIMIT} verses of the ${translationLabel(t)}`;
  for (const [k, v] of books) {
    const [t, name] = k.split('|') as [string, string];
    const b = BIBLE_BOOKS.find((x) => x.name === name) ?? findBook(name);
    if (b && v.size * 2 > b.verses) return `more than half of ${name} in the ${translationLabel(t)}`;
  }
  return undefined;
}
