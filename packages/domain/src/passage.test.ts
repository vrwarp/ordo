import fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import { newLabels, passageLabel, passageRef, scriptureOf, verseSpan } from './passage.ts';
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
  it('a verse whose number still stands keeps it while any letter of it is left', () => {
    const at17 = o.passage!.marks[1]!.at;
    const at18 = o.passage!.marks[2]!.at;
    // From inside its first word to inside its last: the halves that meet are its own.
    const joined = replaceText(o, at17 + 4, at18 - 3, '');
    expect(joined.text).toBe('16 For God so loved. 17 Fm. 18 He who believes.');
    expect(said(joined)).toEqual(['16:For God so loved.', '17:Fm.', '18:He who believes.']);
    // To the end of the passage, and from its first letter to inside its last word.
    expect(said(replaceText(o, at18 + 4, o.text.length, ''))![2]).toBe('18:H');
    expect(said(replaceText(o, at17 + 3, at18 - 3, ''))![1]).toBe('17:m.');
    // Into the next verse: what is left joins the verse whose number stands; the other goes with its number.
    expect(said(replaceText(o, at17 + 4, o.text.length - 3, ''))).toEqual([
      '16:For God so loved.',
      '17:Fes.',
    ]);
    // Nothing but its number left: no verse.
    expect(said(replaceText(o, at17 + 3, at18 - 1, ''))).toEqual([
      '16:For God so loved. 17',
      '18:He who believes.',
    ]);
  });
  it('after any edits every mark stands before its own verse', () => {
    // Each verse is written in a letter of its own that no edit types, so its words are told apart however they join.
    const own = (v: number) => 'ABCDE'[v - 1]!;
    const verses = [1, 2, 3, 4, 5].map((v): [number, string] => [
      v,
      Array(6).fill(own(v).repeat(2)).join(' '),
    ]);
    const edit = fc.tuple(fc.nat(200), fc.nat(40), fc.constantFrom('', 'x', ' new words ', '\n'));
    fc.assert(
      fc.property(fc.array(edit, { maxLength: 12 }), (edits) => {
        let t = box(verses, ' tail', 1);
        for (const [from, len, ins] of edits) {
          const a = Math.min(from, t.text.length);
          const b = Math.min(a + len, t.text.length);
          const had = new Set(t.passage!.marks.map((m) => m.verse));
          // The words the edit does not touch.
          const whole = [...t.text.matchAll(/\S+/g)]
            .filter((w) => w.index + w[0].length <= a || w.index >= b)
            .map((w) => w[0]);
          t = replaceText(t, a, b, ins);
          const p = t.passage;
          const marked = new Set(p?.marks.map((m) => m.verse));
          for (const v of had) {
            const left = t.text.includes(own(v));
            // One word left keeps the verse, and any letter left does while its number stands.
            if (whole.some((w) => w.includes(own(v)))) expect(marked).toContain(v);
            if (left && t.text.includes(String(v))) expect(marked).toContain(v);
          }
          if (!p) return;
          expect(p.end).toBeLessThanOrEqual(t.text.length);
          p.marks.forEach((m, i) => {
            const s = verseSpan(p, i);
            expect(s.end).toBeGreaterThanOrEqual(s.start);
            // Every letter of the verse stands after its own mark and before the next.
            const letters = [...t.text.matchAll(new RegExp(own(m.verse), 'g'))].map((x) => x.index);
            for (const at of letters) expect(at >= s.start && at < s.end).toBe(true);
            if (m.digits) expect(t.text.slice(m.at, m.at + m.digits)).toBe(String(m.verse));
          });
        }
      }),
      { numRuns: 400 },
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
  it('WEB-P is only what people read', () => {
    expect(
      passageLabel({ book: 'John', marks: box([[16, 'x']]).passage!.marks, translation: 'web-protestant' }),
    ).toBe('John 3:16 (WEB-P)');
    expect(newLabels('— John 3:16 (WEBP)')).toBe('— John 3:16 (WEB-P)');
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
