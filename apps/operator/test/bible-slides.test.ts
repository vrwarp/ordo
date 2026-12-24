import type { BibleVerse, Presentation } from '@ordo/domain';
import { describe, expect, it } from 'vitest';
import {
  lineCount,
  overQuoted,
  passageSlides,
  pastedVerses,
  splitVerses,
} from '../src/views/editor/ops/bible.ts';
import { DEFAULT_LOOK } from '../src/views/editor/ops/deckLook.ts';

const measure = (t: string) => t.length * 10;
const v = (verse: number, n: number, chapter = 3): BibleVerse => ({
  chapter,
  verse,
  text: `${'word '.repeat(n - 1)}end.`,
});
const opts = { numbers: true, measure, width: 200, lines: 4 };

describe('a passage over slides', () => {
  it('breaks at verse ends, keeps every word, and every slide fits', () => {
    const verses = [v(16, 9), v(17, 9), v(18, 6), v(1, 3, 4)];
    const s = splitVerses(verses, opts);
    expect(s.map((x) => x.map((p) => `${p.chapter}:${p.verse}`))).toEqual([
      ['3:16'],
      ['3:17'],
      ['3:18'],
      ['4:1'],
    ]);
    expect(s.flat().map((p) => p.text)).toEqual(verses.map((x) => x.text));
  });
  it('a verse longer than a slide goes on, at a sentence or clause end, its number once', () => {
    const text = `${'aaaa '.repeat(9)}bbbb; ${'cccc '.repeat(12)}dddd. ${'eeee '.repeat(8)}ffff.`;
    const s = splitVerses([{ chapter: 1, verse: 1, text }], opts);
    expect(s.length).toBeGreaterThan(1);
    expect(s[0]![0]!.text.endsWith(';')).toBe(true);
    expect(s.map((x) => x[0]!.n)).toEqual([1, ...s.slice(1).map(() => undefined)]);
    expect(
      s
        .flat()
        .map((p) => p.text)
        .join(' '),
    ).toBe(text);
    for (const x of s) expect(lineCount(x.map((p) => p.text).join(' '), 200, measure)).toBeLessThanOrEqual(4);
  });
  it('a word wider than the slide does not loop', () => {
    expect(
      splitVerses([{ chapter: 1, verse: 1, text: 'x'.repeat(500) }], { ...opts, lines: 0 }),
    ).toHaveLength(1);
  });
  it('names each slide’s own verses, raises the numbers, and keeps the reference', () => {
    const [s] = passageSlides(
      { translation: 'ESV', book: 'John', verses: [v(16, 3), v(17, 2)], provider: 'esv.org' },
      DEFAULT_LOOK,
      { numbers: true, measure, fetchedAt: 'now' },
    );
    const texts = s!.objects.flatMap((o) => (o.type === 'text' ? [o] : []));
    expect(texts[1]!.text).toBe('John 3:16–17 (ESV)');
    const body = texts[0]!;
    expect(body.runs!.map((r) => body.text.slice(r.start, r.end))).toEqual(['16', '17']);
    expect(s!.scripture!.ref).toEqual({
      translation: 'ESV',
      book: 'John',
      chapter: 3,
      verseFrom: 16,
      verseTo: 17,
    });
  });
  it('reads pasted words, with verse numbers or without', () => {
    expect(pastedVerses('16 One two. 17 Three 5 loaves.', 3, 16).map((x) => x.text)).toEqual([
      'One two.',
      'Three 5 loaves.',
    ]);
    expect(pastedVerses('[16] One two. [17] Three.', 3, 16).map((x) => x.verse)).toEqual([16, 17]);
    expect(pastedVerses('One. Two? “Three!” Four').map((x) => x.text)).toEqual([
      'One.',
      'Two?',
      '“Three!”',
      'Four',
    ]);
  });
  it('says when a deck quotes past the publishers’ limit', () => {
    const slide = (book: string, chapter: number, verseFrom: number, verseTo: number) => ({
      id: 'x',
      objects: [],
      scripture: {
        ref: { translation: 'ESV', book, chapter, verseFrom, verseTo },
        text: '',
        fetchedAt: '',
        provider: '',
      },
    });
    const deck = (slides: unknown[]) => ({ sections: [{ slides }] }) as unknown as Presentation;
    expect(overQuoted(deck([slide('John', 3, 1, 36), slide('John', 3, 1, 36)]))).toBeUndefined();
    expect(overQuoted(deck([slide('Jude', 1, 1, 13)]))).toMatch(/half of Jude/);
    expect(overQuoted(deck([1, 2, 3, 4, 5].map((c) => slide('Psalm', c, 1, 101))))).toMatch(/500 verses/);
  });
});
