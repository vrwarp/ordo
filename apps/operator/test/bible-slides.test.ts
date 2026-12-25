import type { Presentation } from '@ordo/domain';
import { describe, expect, it } from 'vitest';
import { overQuoted, pastedVerses } from '../src/views/editor/ops/bible.ts';

describe('pasted words and quoting limits', () => {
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
    const deck = (slides: unknown[]) => ({ meta: {}, sections: [{ slides }] }) as unknown as Presentation;
    expect(overQuoted(deck([slide('John', 3, 1, 36), slide('John', 3, 1, 36)]))).toBeUndefined();
    expect(overQuoted(deck([slide('Jude', 1, 1, 13)]))).toMatch(/half of Jude/);
    expect(overQuoted(deck([1, 2, 3, 4, 5].map((c) => slide('Psalm', c, 1, 101))))).toMatch(/500 verses/);
    const box = (translation: string, n: number) => ({
      id: 'x',
      objects: [
        {
          type: 'text',
          passage: {
            translation,
            book: 'Jude',
            marks: Array.from({ length: n }, (_, i) => ({ chapter: 1, verse: i + 1 })),
          },
        },
      ],
    });
    // Verses in boxes count too, those of the Bible that is in the public domain never.
    expect(overQuoted(deck([box('ESV', 13)]))).toMatch(/half of Jude in the ESV/);
    expect(overQuoted(deck([box('ESV', 12)]))).toBeUndefined();
    expect(overQuoted(deck([box('web-protestant', 25)]))).toBeUndefined();
  });
});
