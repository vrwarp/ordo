import { DEFAULT_LYRIC_STYLE, TEXT_WARPS, type TextObject } from '@ordo/domain';
import { budgetMs } from '@ordo/domain/timing.test-util.ts';
import fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import { clampWarp } from '../clamp/warp.ts';
import { traceCtx } from '../trace.test-util.ts';
import { LEGACY_FONT_ENV } from './fonts.ts';
import { paintRich } from './paint.ts';
import { clampTextObject, layoutRich } from './rich.ts';
import { testMeasurer } from './test-util.ts';
import { WARP_LIMITS, WARP_PAINTER } from './warp.ts';

/*
 * The WordArt warp painter on hostile input (B3, spec-b3-wordart §6 "Fuzz"; a warp comes from a deck, which is
 * untrusted): every one of the 40 presets with random adjust pairs (its own names, others and junk; NaN, infinities,
 * the schema's ±21,600,000 and far past it), boxes (0, tiny, huge, NaN, negative, turned), texts (Latin, right-to-left,
 * joining, emoji, combining marks, many lines, long), sizes, line heights, letter spacing, outline, shadow and glow,
 * and draw scales, through the renderer's own clamp, layout and paint with a recording context. Nothing throws; every
 * number the painter hands the context is finite; the calls stay within WARP_LIMITS (bounded work: the slices of a
 * pass, the passes of an object); each property runs well under its time budget.
 */

const value = fc.oneof(
  fc.double(),
  fc.integer({ min: -21_600_000, max: 21_600_000 }),
  fc.constantFrom(
    Number.NaN,
    Number.POSITIVE_INFINITY,
    Number.NEGATIVE_INFINITY,
    1e300,
    -1e300,
    21_600_000,
    -21_600_000,
    21_600_001,
    0,
    -1,
    100_000,
  ),
);
const adjName = fc.oneof(
  fc.constantFrom('adj', 'adj1', 'adj2', '__proto__', 'constructor', 'x'.repeat(16)),
  fc.string({ maxLength: 20 }),
);
const adj = fc.option(fc.array(fc.tuple(adjName, value), { maxLength: 6 }), { nil: undefined });
const side = fc.oneof(
  fc.double({ min: 0, max: 4_000, noNaN: true }),
  fc.constantFrom(0, 1e-9, 1, -5, 1e9, Number.NaN, Number.POSITIVE_INFINITY, 2e4),
);
const box = fc.record({
  x: fc.oneof(fc.double({ min: -4_000, max: 4_000, noNaN: true }), fc.constantFrom(Number.NaN, 1e12)),
  y: fc.oneof(fc.double({ min: -4_000, max: 4_000, noNaN: true }), fc.constantFrom(Number.NaN, -1e12)),
  w: side,
  h: side,
  rotation: fc.oneof(fc.double({ min: -720, max: 720, noNaN: true }), fc.constantFrom(Number.NaN, 90, 180)),
});
const text = fc.oneof(
  fc.constantFrom(
    '',
    ' ',
    '\n\n\n',
    'WordArt Ag',
    'שלום עולם',
    'سلام عليكم يا أصدقاء',
    'नमस्ते दुनिया',
    '👩‍👩‍👧 é́ ﬁ',
    'a\nb\nc\nd\ne\nf\ng',
    'Grace and peace',
    'Alleluia '.repeat(300),
  ),
  fc.string({ maxLength: 60 }),
  fc.string({ unit: 'grapheme', maxLength: 40 }),
);
const style = fc.record({
  fontSizePx: fc.oneof(fc.double({ min: 0, max: 600, noNaN: true }), fc.constantFrom(Number.NaN, 1e6, 0.01)),
  lineHeight: fc.oneof(fc.double({ min: 0, max: 5, noNaN: true }), fc.constantFrom(Number.NaN, 100)),
  letterSpacing: fc.oneof(fc.double({ min: -50, max: 200, noNaN: true }), fc.constantFrom(Number.NaN)),
  outline: fc.boolean(),
  shadow: fc.boolean(),
  wrap: fc.boolean(),
});
const scale = fc.oneof(fc.double({ min: 0.01, max: 8, noNaN: true }), fc.constantFrom(Number.NaN, 0, 1e6));

function objectOf(
  preset: string,
  a: [string, number][] | undefined,
  b: TextObject['box'],
  t: string,
  s: {
    fontSizePx: number;
    lineHeight: number;
    letterSpacing: number;
    outline: boolean;
    shadow: boolean;
    wrap: boolean;
  },
): TextObject {
  return clampTextObject({
    id: 'fuzz',
    type: 'text',
    box: b,
    text: t,
    style: {
      ...DEFAULT_LYRIC_STYLE,
      fontFamily: 'Golden',
      fontSizePx: s.fontSizePx,
      lineHeight: s.lineHeight,
      letterSpacing: s.letterSpacing,
      wrap: s.wrap,
      outline: s.outline ? { width: 6, color: { r: 0, g: 0, b: 0, a: 1 } } : undefined,
      shadow: s.shadow ? { dx: 3, dy: 4, blur: 10, color: { r: 0, g: 0, b: 0, a: 0.5 } } : undefined,
    },
    opacity: 1,
    // A deck's warp as the importer could hand it on: the drawing clamp is what stands between it and the painter.
    warp: clampWarp({ preset, ...(a ? { adj: a } : {}) }),
  } as TextObject);
}

/**
 * The draw calls a pass can make at most: its slices (WARP_LIMITS.slices among its graphemes), or past the limits one a
 * run (what plain text costs, and the text is bounded by the clamp's 10,000 characters).
 */
const perPass = (runs: number) => Math.max(WARP_LIMITS.slices, runs);
/** Passes that draw glyphs: shadow, glow, outline, fill (bullets and decorations count within them). */
const PASSES = 4;

function paintChecked(o: TextObject, sc: number): void {
  const ctx = traceCtx();
  const l = layoutRich(testMeasurer(), o, LEGACY_FONT_ENV);
  const plan = WARP_PAINTER.plan!(o, l);
  const runs = plan.glyphs.length + plan.bullets.length;
  paintRich(ctx, o, l, sc, LEGACY_FONT_ENV, { painter: WARP_PAINTER });
  let draws = 0;
  // Every non-finite number, with its call (one assertion below: an `expect` a number costs more than the drawing).
  const bad: string[] = [];
  for (const e of ctx.trace) {
    const op = e[1];
    if (op === 'fillText' || op === 'strokeText') draws++;
    if (
      op === 'transform' ||
      op === 'setTransform' ||
      op === 'fillText' ||
      op === 'strokeText' ||
      op === 'rect' ||
      op === 'moveTo' ||
      op === 'lineTo'
    )
      for (let i = 2; i < e.length; i++) {
        const v = e[i];
        if (typeof v === 'number' && !Number.isFinite(v)) bad.push(`${String(op)} ${JSON.stringify(e)}`);
      }
  }
  expect(bad).toEqual([]);
  expect(draws).toBeLessThanOrEqual(PASSES * perPass(runs));
}

const within = (run: () => void, ms: number): void => {
  const t0 = performance.now();
  run();
  expect(performance.now() - t0).toBeLessThan(budgetMs(ms));
};

describe('warp painter fuzz', () => {
  it('draws any of the 40 presets with hostile adjust values, boxes, texts and styles: no throw, finite, bounded', () => {
    within(
      () =>
        fc.assert(
          fc.property(
            fc.constantFrom(...TEXT_WARPS),
            adj,
            box,
            text,
            style,
            scale,
            (preset, a, b, t, s, sc) => {
              const o = objectOf(preset, a as [string, number][] | undefined, b, t, s);
              expect(() => paintChecked(o, sc)).not.toThrow();
            },
          ),
          { numRuns: 300 },
        ),
      20_000,
    );
  });

  it('every preset at its adjust limits and past them, at a huge box and a zero one', () => {
    within(() => {
      for (const preset of TEXT_WARPS)
        for (const v of [-21_600_000, 21_600_000, Number.NaN, 1e300])
          for (const b of [
            { x: 0, y: 0, w: 1920, h: 1080, rotation: 0 },
            { x: 0, y: 0, w: 2e4, h: 2e4, rotation: 30 },
            { x: 0, y: 0, w: 0, h: 0, rotation: 0 },
          ]) {
            const o = objectOf(
              preset,
              [
                ['adj', v],
                ['adj1', v],
                ['adj2', -v],
              ],
              b,
              'WordArt Ag\nسلام عليكم\nनमस्ते',
              { fontSizePx: 96, lineHeight: 1.1, letterSpacing: 0, outline: true, shadow: true, wrap: true },
            );
            expect(() => paintChecked(o, 2), `${preset} ${v} ${JSON.stringify(b)}`).not.toThrow();
          }
    }, 20_000);
  });

  it('a text past every bound draws coarser and within the call bound', () => {
    within(() => {
      // Wide glyphs (each would take the most slices) just under and far past the grapheme limit, one run a line.
      for (const t of ['W'.repeat(WARP_LIMITS.graphemes - 1), 'W'.repeat(9_000), 'W'.repeat(400)])
        for (const preset of ['textWave1', 'textInflate', 'textArchUp'] as const) {
          const o = objectOf(preset, undefined, { x: 0, y: 0, w: 1920, h: 1080, rotation: 0 }, t, {
            fontSizePx: 40,
            lineHeight: 1,
            letterSpacing: 0,
            outline: true,
            shadow: true,
            wrap: true,
          });
          expect(() => paintChecked(o, 4), `${preset} ${t.length}`).not.toThrow();
        }
      for (const preset of ['textWave1', 'textArchUp', 'textPlain', 'textCircle'] as const) {
        const o = objectOf(
          preset,
          undefined,
          { x: 0, y: 0, w: 1920, h: 1080, rotation: 0 },
          'Ag '.repeat(3_000),
          {
            fontSizePx: 8,
            lineHeight: 1,
            letterSpacing: 0,
            outline: true,
            shadow: true,
            wrap: true,
          },
        );
        expect(() => paintChecked(o, 4), preset).not.toThrow();
      }
    }, 20_000);
  });
});
