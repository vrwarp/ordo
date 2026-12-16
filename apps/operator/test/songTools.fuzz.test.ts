/**
 * Fuzzing of the B4 song tools in the editor (plan §6 "B4 songs (S)" deepen, correctness): Split reveal, Show all
 * lines, the translation mark and Re-flow lyrics on random, also malformed, slides never throw and never lose a
 * slide id. Split reveal keeps every slide and adds only fresh ids; Re-flow keeps each section's first slide and
 * every non-blank line of its words, in order.
 */
import {
  DEFAULT_LYRIC_STYLE,
  hiddenParas,
  type Presentation,
  type Slide,
  type TextObject,
  type TextPara,
} from '@ordo/domain';
import fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import { lyricObject } from '../src/views/editor/ops.ts';
import { reflowSong, setTranslationBox, showAllLines, splitReveal } from '../src/views/editor/ops/song.ts';

const box = (y: number) => ({ x: 0, y, w: 800, h: 300, rotation: 0 });
const lineArb = fc.oneof(
  { weight: 3, arbitrary: fc.string({ maxLength: 10 }) },
  { weight: 2, arbitrary: fc.constantFrom('', ' ') },
  { weight: 1, arbitrary: fc.constantFrom('Chorus', 'Verse 1') },
);
const textArb = fc.array(lineArb, { minLength: 1, maxLength: 10 }).map((l) => l.join('\n'));
const paraArb: fc.Arbitrary<TextPara | null> = fc.oneof(
  fc.constant(null),
  fc.record(
    { hidden: fc.boolean(), soft: fc.boolean(), bold: fc.boolean() },
    { requiredKeys: [] },
  ) as fc.Arbitrary<TextPara>,
);
const objArb = fc.record({
  text: textArb,
  paras: fc.option(fc.array(paraArb, { maxLength: 12 }), { nil: undefined }),
  origin: fc.option(fc.constantFrom('body', 'text', 'translation'), { nil: undefined }),
});

const textObj = (
  id: string,
  o: { text: string; paras?: (TextPara | null)[]; origin?: string },
  y: number,
): TextObject => ({
  id,
  type: 'text',
  box: box(y),
  text: o.text,
  style: { ...DEFAULT_LYRIC_STYLE },
  opacity: 1,
  ...(o.paras ? { paras: o.paras as TextObject['paras'] } : {}),
  ...(o.origin ? { origin: { role: o.origin } as never } : {}),
});

const slideArb = fc.record({
  objs: fc.array(objArb, { minLength: 0, maxLength: 3 }),
  lyricId: fc.constantFrom('o0', 'o1', 'gone', undefined),
  notes: fc.constantFrom(undefined, 'note'),
});

const presArb = fc
  .tuple(
    fc.array(fc.array(slideArb, { maxLength: 5 }), { minLength: 1, maxLength: 3 }),
    fc.constantFrom<Presentation['kind']>('song', 'slides'),
  )
  .map(([secs, kind]): Presentation => {
    let k = 0;
    return {
      id: 'p',
      rev: 1,
      title: 'Song',
      kind,
      meta: { tags: [] },
      sections: secs.map((sl, si) => ({
        id: `sec${si}`,
        label: `S${si}`,
        short: `S${si}`,
        slides: sl.map(
          ({ objs, lyricId, notes }) =>
            ({
              id: `s${++k}`,
              objects: objs.map((o, i) => textObj(`o${i}`, o, i * 300)),
              ...(lyricId ? { lyricObjectId: lyricId } : {}),
              ...(notes ? { notes } : {}),
            }) as Slide,
        ),
      })),
      arrangements: [],
    } as unknown as Presentation;
  });

const ids = (p: Presentation) => p.sections.flatMap((s) => s.slides.map((x) => x.id));
const all = (p: Presentation) => p.sections.flatMap((s) => s.slides);
const words = (t: string) => t.split('\n').filter((l) => l.trim());

describe('the song tools in the editor (fuzz)', () => {
  it('Split reveal never throws, keeps every slide and adds only fresh ids right after the slide', () => {
    fc.assert(
      fc.property(presArb, fc.nat(), fc.constantFrom('o0', 'o1', undefined), (p, at, objectId) => {
        const list = ids(p);
        if (!list.length) return;
        const target = list[at % list.length]!;
        const { p: out, ids: made } = splitReveal(p, target, objectId);
        const after = ids(out);
        expect(after.filter((x) => !made.includes(x))).toEqual(list);
        expect(new Set(after).size).toBe(after.length);
        const i = after.indexOf(target);
        expect(after.slice(i + 1, i + 1 + made.length)).toEqual(made);
        // Every step keeps the objects of the slide, ids and order included.
        const src = all(p).find((s) => s.id === target)!;
        for (const id of [target, ...made]) {
          const s = all(out).find((x) => x.id === id)!;
          expect(s.objects.map((o) => o.id)).toEqual(src.objects.map((o) => o.id));
          expect(s.objects.map((o) => (o.type === 'text' ? o.text : ''))).toEqual(
            src.objects.map((o) => (o.type === 'text' ? o.text : '')),
          );
        }
        // Show all lines on each step leaves no hidden paragraph and keeps the slides.
        let q = out;
        for (const id of [target, ...made]) q = showAllLines(q, id);
        expect(ids(q)).toEqual(after);
        for (const id of [target, ...made])
          for (const o of all(q).find((x) => x.id === id)!.objects)
            if (o.type === 'text') expect(hiddenParas(o).some(Boolean)).toBe(false);
      }),
      { numRuns: 300 },
    );
  });

  it('the translation mark never throws nor changes a slide id, and never marks the lyric box', () => {
    fc.assert(
      fc.property(
        presArb,
        fc.nat(),
        fc.constantFrom('o0', 'o1', 'o2', 'gone', undefined),
        (p, at, objectId) => {
          const list = ids(p);
          if (!list.length) return;
          const target = list[at % list.length]!;
          const out = setTranslationBox(p, target, objectId);
          expect(ids(out)).toEqual(list);
          const s = all(out).find((x) => x.id === target)!;
          const lyric = lyricObject(s);
          if (out !== p) expect(lyric?.origin?.role).not.toBe('translation');
        },
      ),
      { numRuns: 300 },
    );
  });

  it('Re-flow never throws, keeps each section first slide and every line of its words in order', () => {
    fc.assert(
      fc.property(presArb, fc.integer({ min: -1, max: 14 }), (p, n) => {
        const { p: out, skipped } = reflowSong(p, n);
        expect(skipped).toBeGreaterThanOrEqual(0);
        expect(out.sections.map((s) => s.id)).toEqual(p.sections.map((s) => s.id));
        const before = new Set(ids(p));
        for (const [si, sec] of p.sections.entries()) {
          const got = out.sections[si]!;
          if (!sec.slides.length) {
            expect(got.slides).toEqual([]);
            continue;
          }
          expect(got.slides[0]!.id).toBe(sec.slides[0]!.id);
          // A slide id either was there or is new; one that was there is never moved to another section.
          for (const s of got.slides)
            if (before.has(s.id)) expect(sec.slides.some((x) => x.id === s.id)).toBe(true);
          if (got.slides === sec.slides) continue;
          const lyr = (s: Slide) => lyricObject(s)?.text ?? '';
          expect(got.slides.flatMap((s) => words(lyr(s)))).toEqual(sec.slides.flatMap((s) => words(lyr(s))));
        }
      }),
      { numRuns: 300 },
    );
  });
});
