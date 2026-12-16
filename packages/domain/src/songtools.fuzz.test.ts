/**
 * Fuzzing of the B4 song tools' pure parts (plan §6 "B4 songs (S)" deepen, correctness; design/25 "Fuzzing"):
 * random, also malformed, texts and paragraph styles (nulls, holes, wrong lengths, soft and hidden anywhere) and
 * random presentations must never make the reveal rules, the band or Convert to song throw, and Convert to song
 * must never lose, repeat or change a slide, nor leave an arrangement, a hidden slide or a per-service section
 * override pointing at nothing.
 */
import fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import { firstText } from './cues.ts';
import { DEFAULT_LYRIC_STYLE } from './defaults.ts';
import { readableText } from './readable.ts';
import {
  hasHiddenParas,
  hiddenParas,
  MAX_REVEAL_STEPS,
  revealedObject,
  revealedText,
  revealGroups,
  withRevealStep,
} from './reveal.ts';
import type { Presentation, Slide, TextObject, TextPara } from './schemas.ts';
import {
  BAND_TEXT_MAX,
  bandParts,
  convertToSlides,
  convertToSong,
  sectionPlan,
  TRANSLATION_ROLE,
} from './songops.ts';

const box = (x: number, y: number) => ({ x, y, w: 800, h: 400, rotation: 0 });

/** Lines biased towards what the rules branch on: blanks, section labels, words. */
const lineArb = fc.oneof(
  { weight: 3, arbitrary: fc.string({ maxLength: 12 }) },
  { weight: 2, arbitrary: fc.constantFrom('', ' ', '\t') },
  { weight: 2, arbitrary: fc.constantFrom('Chorus', 'Verse 1', 'Verse 2', 'Bridge', '[Tag]', 'V1', 'Words') },
);
const textArb = fc.array(lineArb, { minLength: 1, maxLength: 12 }).map((l) => l.join('\n'));

/** A paragraph style entry as stored data can hold it, malformed included. */
const paraArb: fc.Arbitrary<TextPara | null | undefined> = fc.oneof(
  fc.constant(null),
  fc.constant(undefined),
  fc.record(
    {
      hidden: fc.boolean(),
      soft: fc.boolean(),
      align: fc.constantFrom('left', 'center', 'right'),
    },
    { requiredKeys: [] },
  ) as fc.Arbitrary<TextPara>,
);
const parasArb = fc.option(fc.array(paraArb, { maxLength: 16 }), { nil: undefined });

const textObj = (id: string, t: string, paras: unknown, extra: Partial<TextObject> = {}): TextObject => ({
  id,
  type: 'text',
  box: box(0, 0),
  text: t,
  style: { ...DEFAULT_LYRIC_STYLE },
  opacity: 1,
  ...(paras === undefined ? {} : { paras: paras as TextObject['paras'] }),
  ...extra,
});

const objArb = fc.record({ text: textArb, paras: parasArb });

describe('the reveal rules (fuzz)', () => {
  it('never throw; the steps cover every paragraph once, in order, within the cap', () => {
    fc.assert(
      fc.property(objArb, ({ text, paras }) => {
        const o = textObj('t', text, paras);
        const groups = revealGroups(o);
        const n = text.split('\n').length;
        expect(groups.flat()).toEqual([...Array(n).keys()]);
        expect(groups.length).toBeGreaterThanOrEqual(1);
        expect(groups.length).toBeLessThanOrEqual(MAX_REVEAL_STEPS);
        expect(hiddenParas(o).length).toBe(Array.isArray(paras) ? paras.length : 0);
        expect(typeof hasHiddenParas(o)).toBe('boolean');
      }),
      { numRuns: 400 },
    );
  });

  it('each step shows its own and the earlier steps lines, the band of a step its lines only', () => {
    fc.assert(
      fc.property(objArb, fc.integer({ min: -2, max: 20 }), ({ text, paras }, k) => {
        const o = textObj('t', text, paras);
        const groups = revealGroups(o);
        const step = withRevealStep(o, groups, k);
        // Text and runs are never touched; only the paragraph styles.
        expect(step.text).toBe(o.text);
        expect(step.runs).toBe(o.runs);
        const hidden = hiddenParas(step);
        const shownSteps = Math.max(0, k) + 1;
        groups.forEach((g, gi) => {
          for (const i of g) expect(hidden[i] ?? false).toBe(gi >= shownSteps);
        });
        // The band reads the text the screen draws, without the hidden lines.
        const lines = readableText(step).split('\n');
        expect(revealedText(step)).toBe(lines.filter((_, i) => !hidden[i]).join('\n'));
        const obj = revealedObject(step);
        expect(obj.text.split('\n').length).toBe(
          hasHiddenParas(step) ? hidden.filter((h) => !h).length || 1 : lines.length,
        );
        // The last step is the whole text again.
        expect(hasHiddenParas(withRevealStep(step, groups, groups.length - 1))).toBe(false);
      }),
      { numRuns: 400 },
    );
  });
});

const slideArb = (n: number) =>
  fc
    .record({
      title: fc.option(lineArb, { nil: undefined }),
      lyric: objArb,
      tr: fc.option(objArb, { nil: undefined }),
      lyricId: fc.constantFrom('l', 'none', undefined),
      hidden: fc.boolean(),
    })
    .map(({ title, lyric, tr, lyricId, hidden }): Slide => {
      const objects: TextObject[] = [];
      if (title !== undefined) objects.push(textObj('t', title, undefined, { box: box(0, 0) }));
      objects.push(textObj('l', lyric.text, lyric.paras, { box: box(0, 400) }));
      if (tr)
        objects.push(
          textObj('r', tr.text, tr.paras, {
            box: box(900, 400),
            origin: { role: TRANSLATION_ROLE } as never,
          }),
        );
      return {
        id: `s${n}`,
        objects,
        ...(lyricId ? { lyricObjectId: lyricId } : {}),
        ...(hidden ? { hidden: true } : {}),
      } as Slide;
    });

const presArb = fc
  .array(fc.integer({ min: 0, max: 5 }), { minLength: 1, maxLength: 5 })
  .chain((sizes) => {
    let k = 0;
    const secs = sizes.map((size, si) =>
      fc.array(fc.constant(0), { minLength: size, maxLength: size }).chain((xs) =>
        fc.tuple(...xs.map(() => slideArb(++k))).map((slides) => ({
          id: `sec${si}`,
          label: `S${si}`,
          short: `S${si}`,
          slides: slides as Slide[],
        })),
      ),
    );
    return fc.tuple(
      fc.tuple(...secs),
      fc.array(fc.array(fc.integer({ min: 0, max: 5 }), { maxLength: 6 }), { maxLength: 3 }),
    );
  })
  .map(
    ([sections, arrs]): Presentation =>
      ({
        id: 'p',
        rev: 1,
        title: 'Deck',
        kind: 'slides',
        meta: { tags: [] },
        sections,
        // Arrangements may name a section twice, or one that does not exist.
        arrangements: arrs.map((ix, i) => ({
          id: `a${i}`,
          name: `A${i}`,
          sectionIds: ix.map((x) => (x < sections.length ? sections[x]!.id : 'gone')),
        })),
      }) as unknown as Presentation,
  );

const slideIds = (p: Presentation) => p.sections.flatMap((s) => s.slides.map((x) => x.id));

describe('the band (fuzz)', () => {
  it('never throws; its object reads as its text, and firstText is a string', () => {
    fc.assert(
      fc.property(presArb, (p) => {
        for (const s of p.sections.flatMap((x) => x.slides)) {
          const b = bandParts(s);
          if (!b) continue;
          expect(typeof b.text).toBe('string');
          if (b.object) expect(readableText(b.object)).toBe(b.text);
          // firstText (cue labels, the stage) is never changed by the band.
          expect(typeof firstText(s)).toBe('string');
        }
      }),
      { numRuns: 300 },
    );
  });

  it('never shows a hidden line: every band line is a shown line of the lyric or its translation, in order', () => {
    // Each line is unique (L<i> in the lyric, T<i> in the translation), so a hidden one in the band is seen.
    const marked = (tag: string) =>
      fc
        .array(fc.boolean(), { minLength: 1, maxLength: 12 })
        .map((hidden) => ({ lines: hidden.map((_, i) => `${tag}${i}`), hidden }));
    fc.assert(
      fc.property(marked('L'), fc.option(marked('T'), { nil: undefined }), (ly, tr) => {
        const objects: TextObject[] = [
          textObj(
            'l',
            ly.lines.join('\n'),
            ly.hidden.map((h) => ({ hidden: h })),
            { box: box(0, 400) },
          ),
        ];
        if (tr)
          objects.push(
            textObj(
              'r',
              tr.lines.join('\n'),
              tr.hidden.map((h) => ({ hidden: h })),
              { box: box(900, 400), origin: { role: TRANSLATION_ROLE } as never },
            ),
          );
        const b = bandParts({ id: 's', objects } as Slide);
        const shown = [ly, ...(tr ? [tr] : [])].flatMap((x) => x.lines.filter((_, i) => !x.hidden[i]));
        if (!b) {
          // No band of its own: only when nothing is hidden and there is no translation (the lyric is drawn whole).
          expect(tr === undefined && !ly.hidden.some(Boolean)).toBe(true);
          return;
        }
        expect(b.text.split('\n').filter((l) => l)).toEqual(shown);
        if (b.object)
          expect(
            readableText(b.object)
              .split('\n')
              .filter((l) => l),
          ).toEqual(shown);
      }),
      { numRuns: 300 },
    );
  });

  it('stays within BAND_TEXT_MAX (a lyric far past it, with a line hidden)', () => {
    fc.assert(
      fc.property(fc.integer({ min: 1, max: 3 }), fc.integer({ min: 0, max: 9 }), (k, at) => {
        const lines = Array.from({ length: 10 }, (_, i) => `${i}`.repeat(Math.ceil((BAND_TEXT_MAX * k) / 9)));
        const b = bandParts({
          id: 's',
          objects: [
            textObj(
              'l',
              lines.join('\n'),
              lines.map((_, i) => ({ hidden: i === at })),
              { box: box(0, 0) },
            ),
          ],
        } as Slide);
        expect(b).toBeDefined();
        expect(b!.text.length).toBeLessThanOrEqual(BAND_TEXT_MAX);
        expect(b!.object).toBeUndefined();
      }),
      { numRuns: 20 },
    );
  });
});

describe('Convert to song (fuzz)', () => {
  it('never throws, never loses, repeats or changes a slide, and every arrangement still resolves', () => {
    fc.assert(
      fc.property(presArb, (p) => {
        let n = 0;
        const out = convertToSong(p, () => `new${++n}`);
        expect(out.kind).toBe('song');
        expect(slideIds(out)).toEqual(slideIds(p));
        // The slides are moved, never copied or changed.
        const before = new Map(p.sections.flatMap((s) => s.slides.map((x) => [x.id, x] as const)));
        for (const s of out.sections.flatMap((x) => x.slides)) expect(s).toBe(before.get(s.id));
        const ids = new Set(out.sections.map((s) => s.id));
        expect(ids.size).toBe(out.sections.length);
        // Every original section id stays (per-service overrides, hidden slides and arrangements keep resolving).
        for (const s of p.sections) expect(ids.has(s.id)).toBe(true);
        // Each original section's id comes first among its parts and holds its first slide.
        const plan = sectionPlan(p);
        for (const s of p.sections) {
          const kept = out.sections.find((x) => x.id === s.id)!;
          expect(kept.slides[0]?.id).toBe(s.slides[0]?.id);
          expect(plan.filter((x) => x.from === s.id).flatMap((x) => x.slideIds)).toEqual(
            s.slides.map((x) => x.id),
          );
        }
        // Arrangements: each original id expanded to its parts in order; ids that named nothing stay as they were.
        out.arrangements.forEach((a, i) => {
          const want = p.arrangements[i]!.sectionIds.flatMap((id) =>
            p.sections.some((s) => s.id === id)
              ? plan.filter((x) => x.from === id).map((x) => x.keepId ?? '*')
              : [id],
          );
          expect(a.sectionIds.length).toBe(want.length);
          a.sectionIds.forEach((id, j) => {
            if (want[j] === '*') expect(ids.has(id)).toBe(true);
            else expect(id).toBe(want[j]);
          });
        });
        // Back to slides keeps everything; converting a song again changes nothing.
        expect(slideIds(convertToSlides(out))).toEqual(slideIds(p));
        expect(convertToSong(out, () => 'x')).toBe(out);
      }),
      { numRuns: 300 },
    );
  });
});
