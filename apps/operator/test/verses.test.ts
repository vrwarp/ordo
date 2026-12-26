import { readFileSync } from 'node:fs';
import {
  type BibleVerse,
  passageLabel,
  type Presentation,
  readTypedRef,
  scriptureOf,
  type Slide,
  type TextObject,
  verseSpan,
  webProtestantVerses,
  type WebProtestantText,
} from '@ordo/domain';
import fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import { cloneSlide } from '../src/views/editor/ops.ts';
import {
  plainPattern,
  type MeasureFor,
  passageSlides,
  readingBox,
  readingOf,
  readingPlan,
  rejoinReading,
  respread,
  splitPoint,
  splitReading,
  translated,
  verseBack,
  verseInBox,
  verseOn,
  type VersePattern,
  versePattern,
  versePatterns,
  type Verses,
} from '../src/views/editor/ops/verses.ts';

const bible = JSON.parse(
  readFileSync(new URL('../../hub/assets/bible/web-protestant.json', import.meta.url), 'utf8'),
) as WebProtestantText;
const measure: MeasureFor = (o) => (t) => t.length * o.style.fontSizePx * 0.46;
const now = '2026-12-25T00:00:00Z';
const lookUp = (ref: string, translation = 'web-protestant'): Verses => {
  const { parts } = readTypedRef(ref)!;
  return {
    translation,
    book: parts[0]!.book.name,
    provider: 'ordo',
    verses: webProtestantVerses(bible, parts),
  };
};
const empty = { id: 'd', meta: {}, sections: [{ id: 's', slides: [] }] } as unknown as Presentation;
const opts = { numbers: true, now };
const made = (ref: string, o: { want?: number; by?: 'words' | 'paragraphs' } = {}, pattern?: VersePattern) =>
  passageSlides(lookUp(ref), pattern ?? plainPattern(empty), measure, { ...opts, ...o })!;
const deckOf = (slides: Slide[]) =>
  ({ ...empty, sections: [{ id: 's', label: '', short: '', slides }] }) as Presentation;
const slidesOf = (p: Presentation) => p.sections[0]!.slides;
const refs = (slides: readonly Slide[]) =>
  slides.map((s) => passageLabel(readingBox(s)!.passage).replace(/^.*?(\d+:.*) \(.*$/, '$1'));
const words = (slides: readonly Slide[]) =>
  slides
    .map((s) => readingBox(s)!.text)
    .join(' ')
    .replace(/\s+/g, ' ');
const texts = (s: Slide) => s.objects.filter((o): o is TextObject => o.type === 'text');
const bold = (p: Presentation, i: number, w: string): Presentation => ({
  ...p,
  sections: p.sections.map((sec) => ({
    ...sec,
    slides: sec.slides.map((s, k) => ({
      ...s,
      objects: s.objects.map((o) => {
        if (k !== i || o.type !== 'text' || !o.passage) return o;
        const start = o.text.indexOf(w);
        expect(start).toBeGreaterThanOrEqual(0);
        const run = { start, end: start + w.length, fontWeight: 700 };
        return { ...o, runs: [...(o.runs ?? []), run].sort((a, b) => a.start - b.start) };
      }),
    })),
  })),
});
const boldWords = (slides: readonly Slide[]) =>
  slides.flatMap((s) =>
    texts(s).flatMap((o) =>
      (o.runs ?? []).filter((r) => r.fontWeight === 700).map((r) => o.text.slice(r.start, r.end)),
    ),
  );

describe('a passage over slides (design/33 §7)', () => {
  it('shares the words evenly between verses, or by paragraph', () => {
    const even = made('luke 1 26-38', { want: 4 });
    expect(refs(even.slides)).toEqual(['1:26–28', '1:29–31', '1:32–35', '1:36–38']);
    expect(even.differs).toBe(true);
    // The box of the scripture slide the spec's journey uses.
    const p = plainPattern(empty);
    const band: VersePattern = {
      ...p,
      slide: {
        ...p.slide,
        objects: p.slide.objects.map((o) =>
          o.id === p.box && o.type === 'text'
            ? {
                ...o,
                box: { ...o.box, w: 1190, h: 900 },
                style: { ...o.style, fontSizePx: 70, lineHeight: 1.3 },
              }
            : o,
        ),
      },
    };
    const paras = made('luke 1 26-38', { want: 4, by: 'paragraphs' }, band);
    expect(refs(paras.slides)).toEqual(['1:26–28', '1:29–33', '1:34–37', '1:38']);
    expect(refs(made('psalm 23', { want: 3 }).slides)).toEqual(['23:1–3', '23:4', '23:5–6']);
  });
  it('breaks first where verses are skipped, and never shares a slide between chapters', () => {
    expect(refs(made('heb 11:8-10, 17-19', { want: 2 }).slides)).toEqual(['11:8–10', '11:17–19']);
    expect(refs(made('heb 11:8,17', { want: 1 }).slides)).toEqual(['11:8, 17']);
    expect(refs(made('Gen 1:31-2:2', { want: 1 }).slides)).toEqual(['1:31', '2:1–2']);
  });
  it('each slide names its verses, with its numbers raised, and is what the lower third says', () => {
    const [s] = made('john 3 16-18', { want: 3 }).slides;
    const [body, ref] = texts(s!);
    expect(ref!.text).toBe('John 3:16 (WEB-P)');
    expect(body!.runs!.map((r) => [body!.text.slice(r.start, r.end), r.baseline])).toEqual([['16', 0.3]]);
    expect(scriptureOf(s!)).toEqual({ ref: 'John 3:16', text: body!.text });
    expect(s!.scripture!.ref.translation).toBe('web-protestant');
  });
  it('slides made when it was "(WEBP)" are still a look to copy, and their reference is still theirs', () => {
    const [s] = made('john 3 16', { want: 1 }).slides;
    const old = {
      ...s!,
      objects: s!.objects.map((o) =>
        o.type === 'text' ? { ...o, text: o.text.replace('(WEB-P)', '(WEBP)') } : o,
      ),
    };
    expect(texts(old)[1]!.text).toBe('John 3:16 (WEBP)');
    expect(versePattern(old)?.ref).toBe(texts(old)[1]!.id);
    expect(texts(made('john 3 17', { want: 1 }, versePattern(old)!).slides[0]!)[1]!.text).toBe(
      'John 3:17 (WEB-P)',
    );
  });
  it('a verse too long for a slide goes on, at a sentence or clause end, its number once', () => {
    const p = plainPattern(empty);
    const small: VersePattern = {
      ...p,
      slide: {
        ...p.slide,
        objects: p.slide.objects.map((o) => (o.id === p.box ? { ...o, box: { ...o.box, h: 300 } } : o)),
      },
    };
    const { slides } = made('Esther 8:9', {}, small);
    expect(slides.length).toBeGreaterThan(1);
    expect(words(slides)).toBe(`9 ${lookUp('Esther 8:9').verses[0]!.text}`);
    expect(slides.map((s) => readingBox(s)!.passage.marks[0]!.digits)).toEqual(
      slides.map((_, i) => (i ? 0 : 1)),
    );
    expect(readingBox(slides[0]!)!.text).toMatch(/[.;:,]$/);
  });
  it('plans the longest chapter with no long wait', () => {
    const t = performance.now();
    const { slides } = made('Psalm 119');
    expect(slides.length).toBeGreaterThan(20);
    expect(performance.now() - t).toBeLessThan(3000);
  });
});

describe('the look of a passage', () => {
  const text = (id: string, t: string, more: Partial<TextObject> = {}) =>
    ({
      id,
      type: 'text',
      box: { x: 0, y: 0, w: 1200, h: 800, rotation: 0 },
      text: t,
      style: { fontSizePx: 64, lineHeight: 1.2, padding: 0, fitScale: { font: 0.5, spacing: 1 } },
      opacity: 1,
      ...more,
    }) as TextObject;
  const long = 'Finally, brothers, whatever things are true, whatever things are honorable.';
  it('is found on an imported slide with a verse and its reference', () => {
    const s = {
      id: 'x',
      notes: 'mine',
      objects: [
        text('w', long, { runs: [{ start: 0, end: long.length, color: { r: 9, g: 9, b: 9, a: 1 } }] }),
        text('r', 'Philippians 4:8 NIV'),
      ],
    } as Slide;
    const pattern = versePattern(s)!;
    expect(pattern).toMatchObject({ box: 'w', ref: 'r' });
    const { slides } = made('psalm 23', { want: 2 }, pattern);
    expect(texts(slides[0]!).map((o) => o.text.slice(0, 14))).toEqual(
      ['1 The LORD is m', 'Psalm 23:1–4 ('].map((t) => t.slice(0, 14)),
    );
    expect(slides[0]!.notes).toBeUndefined();
    const body = readingBox(slides[0]!)!;
    // The words' own colour, and shrinking from full size rather than from what the old words needed.
    expect(body.runs!.every((r) => r.color?.r === 9)).toBe(true);
    expect(body.style.fitScale).toBeUndefined();
    expect(body.style.autofit).toBe('shrink');
  });
  it('is not a slide of points, nor one that mentions a verse', () => {
    expect(
      versePattern({ id: 'x', objects: [text('w', long), text('r', 'see Romans 8:28')] } as Slide),
    ).toBeUndefined();
    // A line of a point with a reference just typed in the box under it.
    const line = text('w', long, { box: { x: 0, y: 0, w: 1600, h: 90, rotation: 0 } });
    expect(versePattern({ id: 'x', objects: [line, text('r', 'john 3 16')] } as Slide)).toBeUndefined();
    const points = text('w', long, { paras: [{ bullet: { char: '•' } }] });
    expect(versePattern({ id: 'x', objects: [points, text('r', 'John 3:16')] } as Slide)).toBeUndefined();
  });
  it('offers one slide of each reading', () => {
    const p = deckOf([...made('psalm 23', { want: 3 }).slides, ...made('john 3 16').slides]);
    expect(versePatterns(p).map((x) => x.number)).toEqual([1, 4]);
  });
});

describe('a verse in a box', () => {
  const o = {
    id: 'b',
    type: 'text',
    box: { x: 0, y: 0, w: 800, h: 600, rotation: 0 },
    text: 'john 3 16',
    style: { fontSizePx: 56, lineHeight: 1.2, padding: 0 },
    opacity: 1,
    runs: [{ start: 0, end: 9, fontStyle: 'italic' }],
    paras: [{ bullet: { char: '•' }, indentPx: 50, align: 'center' }],
  } as TextObject;
  it('takes the box’s look, without a number for one verse, its reference beneath', () => {
    const v = verseInBox(o, lookUp('john 3 16'), now);
    expect(v.text).toMatch(/^For God so loved .* life\.\n— John 3:16 \(WEB-P\)$/);
    expect(v.runs).toEqual(
      [{ start: 0, end: v.text.length, fontStyle: 'italic' }]
        .map((r) => expect.objectContaining({ fontStyle: r.fontStyle }))
        .concat(v.runs!.slice(1)),
    );
    expect(v.paras!.every((p) => p?.align === 'center' && !p.bullet && !p.indentPx)).toBe(true);
    expect(verseInBox(o, lookUp('heb 11:8,17'), now).text).toMatch(
      /^8 By faith.* 17 By faith.*\n— Hebrews 11:8, 17 \(WEB-P\)$/,
    );
    expect(readingBox({ id: 'x', objects: [v] })).toBeUndefined();
  });
  it('changes its translation: formatting stays on the same words, and says what went', () => {
    const v = verseInBox(o, lookUp('john 3 16'), now);
    const at = v.text.indexOf('loved');
    const b = { ...v, runs: [{ start: at, end: at + 5, fontWeight: 700 }] };
    const p = deckOf([{ id: 'x', objects: [b] }]);
    const other = lookUp('john 3 16', 'ESV');
    const swap = (words: string) => ({
      ...other,
      verses: [{ ...other.verses[0]!, text: words }],
    });
    const kept = translated(p, 'x', 'b', swap('God loved us.'), now, measure)!;
    const k = texts(slidesOf(kept.p)[0]!)[0]!;
    expect(k.text).toBe('God loved us.\n— John 3:16 (ESV)');
    expect(boldWords(slidesOf(kept.p))).toEqual(['loved']);
    expect(kept).toMatchObject({ lost: false, changed: false });
    expect(translated(p, 'x', 'b', swap('Other words.'), now, measure)!.lost).toBe(true);
    const mended = deckOf([{ id: 'x', objects: [{ ...b, text: b.text.replace('God', 'Gxd') }] }]);
    expect(translated(mended, 'x', 'b', other, now, measure)!.changed).toBe(true);
  });
});

describe('fixing the split', () => {
  const p = bold(deckOf(made('luke 1 26-38', { want: 4 }).slides), 2, 'Holy Spirit');
  const ids = slidesOf(p).map((s) => s.id);
  it('moves verses on and back, the references and formatting following', () => {
    const a = verseBack(p, ids[2]!);
    expect(refs(slidesOf(a))).toEqual(['1:26–28', '1:29–31', '1:32–36', '1:37–38']);
    const b = verseBack(a, ids[2]!);
    expect(refs(slidesOf(b))).toEqual(['1:26–28', '1:29–31', '1:32–37', '1:38']);
    expect(texts(slidesOf(b)[2]!)[1]!.text).toBe('Luke 1:32–37 (WEB-P)');
    expect(boldWords(slidesOf(b))).toEqual(['Holy Spirit']);
    expect(refs(slidesOf(verseOn(verseOn(b, ids[2]!), ids[2]!)))).toEqual(refs(slidesOf(p)));
    // Slides that did not change are the same objects.
    expect(slidesOf(b)[0]).toBe(slidesOf(p)[0]);
  });
  it('the last verse of the last slide makes a slide, and a slide left with no verse goes', () => {
    const a = verseOn(p, ids[3]!);
    expect(refs(slidesOf(a)).slice(3)).toEqual(['1:36–37', '1:38']);
    const notes = deckOf(slidesOf(verseOn(a, ids[3]!)).map((s, i) => ({ ...s, notes: `n${i}` })));
    const back = verseBack(notes, ids[3]!);
    expect(refs(slidesOf(back)).slice(3)).toEqual(['1:36–37', '1:38']);
    const one = verseOn(p, ids[1]!);
    expect(one).not.toBe(p);
    const six = respread(p, ids[0]!, 13, measure);
    const noted = deckOf(slidesOf(six).map((s, i) => ({ ...s, notes: `n${i}` })));
    expect(slidesOf(verseBack(noted, ids[0]!)).map((s) => s.notes)).toEqual(
      noted.sections[0]!.slides.map((s) => s.notes).filter((n) => n !== 'n1'),
    );
  });
  it('splits inside a verse, at the start of a word, and joins again', () => {
    const box = readingBox(slidesOf(p)[0]!)!;
    const at = splitPoint(box, box.text.indexOf('named Nazareth') + 3)!;
    expect(box.text.slice(at)).toMatch(/^named Nazareth/);
    const cut = splitReading(p, ids[0]!, at);
    expect(slidesOf(cut)).toHaveLength(5);
    expect(refs(slidesOf(cut)).slice(0, 2)).toEqual(['1:26', '1:26–28']);
    const j = rejoinReading(cut, slidesOf(cut)[1]!.id)!;
    expect(refs(slidesOf(j.p))).toEqual(refs(slidesOf(p)));
    expect(words(slidesOf(j.p))).toBe(words(slidesOf(p)));
    expect(readingBox(slidesOf(j.p)[0]!)!.text.slice(j.caret).trimStart()).toMatch(/^named Nazareth/);
    expect(rejoinReading(p, ids[0]!)).toBeUndefined();
    // Not between a number and its verse, and not at either end.
    const m = box.passage.marks[1]!;
    expect(splitPoint(box, m.at + 3)).toBe(m.at);
    expect(splitPoint(box, 0)).toBeUndefined();
    expect(splitPoint(box, box.text.length)).toBeUndefined();
  });
  it('spread over any number of slides and joined again, it has the same words, verses and bold', () => {
    const all = words(slidesOf(p));
    const marks = (q: Presentation) =>
      slidesOf(q)
        .flatMap((s) => readingBox(s)!.passage.marks.map((m) => m.verse))
        .filter((v, i, a) => v !== a[i - 1]);
    fc.assert(
      fc.property(
        fc.array(fc.tuple(fc.integer({ min: 1, max: 13 }), fc.boolean()), { maxLength: 6 }),
        (steps) => {
          let q = p;
          for (const [n, para] of steps) {
            q = respread(q, slidesOf(q)[0]!.id, n, measure, para ? 'paragraphs' : 'words');
            expect(words(slidesOf(q))).toBe(all);
            expect(marks(q)).toEqual(Array.from({ length: 13 }, (_, i) => 26 + i));
            expect(boldWords(slidesOf(q)).join(' ')).toBe('Holy Spirit');
            for (const s of slidesOf(q)) {
              const b = readingBox(s)!;
              b.passage.marks.forEach((m, i) => {
                if (m.digits) expect(b.text.slice(m.at).startsWith(`${m.verse} `)).toBe(true);
                expect(verseSpan(b.passage, i).end).toBeLessThanOrEqual(b.text.length);
              });
            }
          }
        },
      ),
      { numRuns: 25 },
    );
  });
  it('keeps words somebody added after the passage', () => {
    const q = deckOf(
      slidesOf(p).map((s, i) =>
        i
          ? s
          : {
              ...s,
              objects: s.objects.map((o) =>
                o.type === 'text' && o.passage ? { ...o, text: `${o.text} Selah.` } : o,
              ),
            },
      ),
    );
    expect(words(slidesOf(respread(q, ids[0]!, 3, measure)))).toContain('Selah.');
  });
  it('a copied slide is another reading; copied together they stay one', () => {
    const [s] = slidesOf(p);
    const q = deckOf([s!, cloneSlide(s!), ...slidesOf(p).slice(1)]);
    expect(readingOf(q, s!.id)!.slides).toHaveLength(1);
    const m = new Map<string, string>();
    const two = deckOf(slidesOf(p).map((x) => cloneSlide(x, m)));
    expect(readingOf(two, slidesOf(two)[1]!.id)).toMatchObject({ from: 0, at: 1 });
    expect(readingOf(two, slidesOf(two)[1]!.id)!.slides).toHaveLength(4);
  });
  it('a reading changes translation as a whole', () => {
    const v = lookUp('luke 1 26-38', 'ESV');
    const verses = v.verses.map((x): BibleVerse => ({ ...x, text: x.text.replace('behold', 'look') }));
    const t = translated(p, ids[1]!, readingBox(slidesOf(p)[1]!)!.id, { ...v, verses }, now, measure)!;
    expect(slidesOf(t.p)).toHaveLength(4);
    expect(texts(slidesOf(t.p)[0]!)[1]!.text).toBe('Luke 1:26–28 (ESV)');
    expect(boldWords(slidesOf(t.p))).toEqual(['Holy Spirit']);
    expect(t).toMatchObject({ lost: false, changed: false });
    const r = readingOf(t.p, ids[1]!)!;
    expect(readingPlan(r, measure).most).toBe(13);
  });
});
