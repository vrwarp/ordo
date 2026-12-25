import { describe, expect, it } from 'vitest';
import {
  BIBLE_BOOKS,
  bibleRefText,
  parseBibleRef,
  readTypedRef,
  readVerses,
  typedRefText,
} from './bibleRef.ts';

const say = (t: string) => {
  const r = parseBibleRef(t);
  return r && bibleRefText(r);
};

describe('Bible references', () => {
  it('has the 66 books and their 31,102 verses', () => {
    expect(BIBLE_BOOKS).toHaveLength(66);
    expect(BIBLE_BOOKS.reduce((n, b) => n + b.verses, 0)).toBe(31_102);
    expect(BIBLE_BOOKS.reduce((n, b) => n + b.chapters, 0)).toBe(1_189);
  });
  it.each([
    ['Jn 3:16-18', 'John 3:16–18'],
    ['john 3.16', 'John 3:16'],
    ['Psalm 23', 'Psalm 23'],
    ['Ps 1-2', 'Psalm 1–2'],
    ['1 cor 13:4–7', '1 Corinthians 13:4–7'],
    ['II Tim 3:16', '2 Timothy 3:16'],
    ['1jn 1:9', '1 John 1:9'],
    ['Gen 1:1-2:3', 'Genesis 1:1–2:3'],
    ['john 3 16', 'John 3:16'],
    ['luke 1 26-38', 'Luke 1:26–38'],
    ['1 john 1 9', '1 John 1:9'],
    ['Jude 3', 'Jude 1:3'],
    ['Jude 1', 'Jude 1'],
    ['Phil. 4:6-7', 'Philippians 4:6–7'],
    ['song of songs 2:4', 'Song of Solomon 2:4'],
  ])('%s', (typed, said) => expect(say(typed)).toBe(said));
  it.each(['', 'John', 'Jo 1:1', 'John 22', 'John 3:18-16', 'Hezekiah 1:1', 'John 3:16, 18', '3:16'])(
    'refuses "%s"',
    (typed) => expect(say(typed)).toBeUndefined(),
  );
});

describe('a reference as it is typed', () => {
  const names = ['ESV', 'NIrV', 'WEBP'];
  const typed = (t: string) => {
    const r = readTypedRef(t, names);
    return r && `${typedRefText(r.parts)}${r.translation ? ` ${r.translation}` : ''}`;
  };
  it.each([
    ['john 3 16', 'John 3:16'],
    [' heb 11:8-10, 17-19 ', 'Hebrews 11:8–10, 17–19'],
    ['heb 11:8,17', 'Hebrews 11:8, 17'],
    ['John 3:16; 4:2-3', 'John 3:16, 4:2–3'],
    ['john 3:16 esv', 'John 3:16 ESV'],
    ['ps 23 (nirv)', 'Psalm 23 NIrV'],
    ['john 3 16 webp', 'John 3:16 WEBP'],
  ])('%s', (t, said) => expect(typed(t)).toBe(said));
  it.each([
    'see Romans 8:28',
    'Romans 8:28 is good news',
    'john 3:16b',
    'john 3:16 kjv',
    'John 3:18, 16',
    'Psalm 23, 24',
    'John 3:16, ',
    'John 3:16, Mark 1:1',
    'we are 3 16',
  ])('"%s" is not one', (t) => expect(typed(t)).toBeUndefined());
});

describe('readVerses', () => {
  it('reads prose, poetry and a chapter change, leaving the words alone', () => {
    expect(readVerses('  [16] One  two.\n\n  [17] Three.', 3)).toEqual([
      { chapter: 3, verse: 16, text: 'One two.' },
      { chapter: 3, verse: 17, text: 'Three.' },
    ]);
    expect(readVerses('[1] Line one;\n    line two.\n\n[2] Next', 23)[0]!.text).toBe('Line one;\nline two.');
    expect(readVerses('[50] End. [1] Start. [2] More.', 3).map((v) => `${v.chapter}:${v.verse}`)).toEqual([
      '3:50',
      '4:1',
      '4:2',
    ]);
    expect(readVerses('No number', 1, 5)).toEqual([{ chapter: 1, verse: 5, text: 'No number' }]);
  });
});
