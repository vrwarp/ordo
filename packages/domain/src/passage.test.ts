import fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import { passageLabel, passageRef, scriptureOf, verseSpan } from './passage.ts';
import { type Passage, Slide, TextObject } from './schemas.ts';
import { editText, joinText, replaceText } from './textEdit.ts';

const box = (verses: [number, string][], tail = '', chapter = 3): TextObject => {
  let text = '';
  const marks = verses.map(([verse, t]) => {
    if (text) text += ' ';
    const at = text.length;
    text += `${verse} ${t}`;
    return { at, digits: String(verse).length, chapter, verse };
  });
  return {
    id: 'o',
    type: 'text',
    box: { x: 0, y: 0, w: 10, h: 10, rotation: 0 },
    text: text + tail,
    style: {} as TextObject['style'],
    opacity: 1,
    passage: {
      id: 'p',
      translation: 'ESV',
      book: 'John',
      provider: 'esv.org',
      fetchedAt: '',
      end: text.length,
      marks,
    },
  };
};
const said = (o: { text: string; passage?: Passage }) =>
  o.passage?.marks.map((m, i) => {
    const s = verseSpan(o.passage!, i);
    return `${m.verse}:${o.text.slice(s.start, s.end).trim()}`;
  });

describe('verse marks', () => {
  const o = box([
    [16, 'For God so loved.'],
    [17, 'For God sent him.'],
    [18, 'He who believes.'],
  ]);
  it('move with typing before, inside and after their verses', () => {
    expect(said(editText(o, `Well. ${o.text}`, 6))).toEqual(said(o));
    expect(said(editText(o, o.text.replace('so loved', 'so greatly loved')))![0]).toBe(
      '16:For God so greatly loved.',
    );
    const more = editText(o, `${o.text} Amen`, o.text.length + 5);
    expect(said(more)![2]).toBe('18:He who believes. Amen');
  });
  it('words after the passage are not the last verse’s', () => {
    const t = box([[16, 'For God.']], '\n— John 3:16 (ESV)');
    const e = editText(t, `${t.text}!`, t.text.length + 1);
    expect(said(e)).toEqual(['16:For God.']);
    expect(e.text.slice(e.passage!.end)).toBe('\n— John 3:16 (ESV)!');
  });
  it('go with their verse, and the passage with the last of them', () => {
    const at17 = o.passage!.marks[1]!.at;
    const at18 = o.passage!.marks[2]!.at;
    expect(said(replaceText(o, at17, at18, ''))).toEqual(['16:For God so loved.', '18:He who believes.']);
    expect(replaceText(o, 0, o.text.length, 'Something else').passage).toBeUndefined();
    expect(replaceText(o, 0, o.text.length, '')).not.toHaveProperty('passage');
    // One word left keeps the verse; a number half deleted is no longer its number.
    expect(said(replaceText(o, at18 + 6, o.text.length, ''))![2]).toBe('18:He');
    expect(replaceText(o, 0, 1, '').passage!.marks[0]!.digits).toBe(0);
  });
  it('a verse cut in two and joined again is one verse', () => {
    const at = o.text.indexOf('sent');
    const a = replaceText(o, at - 1, o.text.length, '');
    const b = replaceText(o, 0, at, '');
    expect(passageLabel(a.passage!)).toBe('John 3:16–17 (ESV)');
    expect(passageLabel(b.passage!)).toBe('John 3:17–18 (ESV)');
    const j = joinText(a, b);
    expect(j.passage!.marks.map((m) => m.verse)).toEqual([16, 17, 18]);
    expect(replaceText(j, a.text.length, a.text.length + 1, ' ').passage!.marks).toEqual(o.passage!.marks);
  });
  it('after any edits every mark stands before its own verse', () => {
    // Verses of one made-up word each, so that what a mark stands before can be told.
    const verses = Array.from({ length: 5 }, (_, i): [number, string] => [
      i + 1,
      `${`w${'abcde'[i]} `.repeat(6)}`.trim(),
    ]);
    // What is typed has none of the letters of those words, or a cut could make one of them out of it.
    const edit = fc.tuple(fc.nat(200), fc.nat(40), fc.constantFrom('', 'x', ' so it is ', '\n'));
    fc.assert(
      fc.property(fc.array(edit, { maxLength: 12 }), (edits) => {
        let t = box(verses, ' tail', 1);
        for (const [from, len, ins] of edits) {
          const a = Math.min(from, t.text.length);
          t = replaceText(t, a, Math.min(a + len, t.text.length), ins);
          const p = t.passage;
          if (!p) return;
          expect(p.end).toBeLessThanOrEqual(t.text.length);
          // Only verses that still have a mark: one cut inside its first and its last word is gone, and what is left of the
          // two can spell its word again (`w` and `e`), in the words of the verse before.
          const kept = new RegExp(`w[${p.marks.map((m) => 'abcde'[m.verse - 1]).join('')}]`);
          p.marks.forEach((m, i) => {
            const s = verseSpan(p, i);
            expect(s.end).toBeGreaterThanOrEqual(s.start);
            const own = `w${'abcde'[m.verse - 1]}`;
            const others = kept.exec(t.text.slice(s.start, s.end));
            if (others) expect(others[0]).toBe(own);
            if (m.digits) expect(t.text.slice(m.at, m.at + m.digits)).toBe(String(m.verse));
          });
        }
      }),
      {
        numRuns: 400,
        examples: [
          [
            [
              [83, 15, ''],
              [44, 22, ''],
              [0, 1, ''],
              [45, 10, ''],
            ],
          ],
        ],
      },
    );
  });
  it('are kept by the schema, and dropped when damaged', () => {
    const style = { fontFamily: 'Inter', fontWeight: 400, fontSizePx: 60, color: { r: 0, g: 0, b: 0, a: 1 } };
    const parsed = TextObject.safeParse({ ...o, style });
    if (parsed.success) expect(parsed.data.passage).toEqual(o.passage);
    const bad = TextObject.safeParse({ ...o, style, passage: { id: 1 } });
    if (bad.success) expect(bad.data.passage).toBeUndefined();
    expect(parsed.success && bad.success).toBe(true);
  });
});

describe('a passage’s reference', () => {
  const m = (...v: [number, number][]) => v.map(([chapter, verse]) => ({ chapter, verse }));
  it.each([
    [m([3, 16]), 'John 3:16'],
    [m([3, 16], [3, 17], [3, 18]), 'John 3:16–18'],
    [m([3, 16], [3, 18], [4, 1]), 'John 3:16, 18, 4:1'],
    [m([0, 0]), 'John'],
  ])('%#', (marks, said) => expect(passageRef('John', marks)).toBe(said));
  it('WEBP is only what people read', () => {
    expect(
      passageLabel({ book: 'John', marks: box([[16, 'x']]).passage!.marks, translation: 'web-protestant' }),
    ).toBe('John 3:16 (WEBP)');
  });
});

describe('scriptureOf', () => {
  const scripture = {
    ref: { translation: 'ESV', book: 'John', chapter: 3, verseFrom: 16, verseTo: 17 },
    text: 'old words',
    fetchedAt: '',
    provider: '',
  };
  it('is what was looked up, or with `follows` the words as they are now', () => {
    const o = box([[16, 'Mended words.']], '\ntail');
    const s = { objects: [o] } as unknown as Slide;
    expect(scriptureOf(s)).toBeUndefined();
    expect(scriptureOf({ ...s, scripture })).toEqual({ ref: 'John 3:16-17', text: 'old words' });
    const follows = { ...scripture, follows: true };
    expect(scriptureOf({ ...s, scripture: follows })).toEqual({ ref: 'John 3:16', text: '16 Mended words.' });
    expect(scriptureOf({ objects: [], scripture: follows })).toBeUndefined();
    expect(Slide.parse({ id: 'aaaaaaaaaa', scripture: follows }).scripture!.follows).toBe(true);
  });
});
