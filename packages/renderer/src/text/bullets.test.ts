import { describe, expect, it } from 'vitest';
import {
  DEFAULT_LYRIC_STYLE,
  LOOK_LOWER_THIRD,
  LOOK_STAGE,
  readableText,
  type TextObject,
  type TextStyle,
} from '@ordo/domain';
import { lyricTextFor } from '../text2d.ts';
import { paraBullets } from './bullets.ts';
import { LEGACY_FONT_ENV } from './fonts.ts';
import { itemize } from './itemize.ts';
import { clampTextObject, drawRichText, layoutRich } from './rich.ts';
import { recordingCtx, testMeasurer } from './test-util.ts';

const red = { r: 255, g: 0, b: 0, a: 1 };
const blue = { r: 0, g: 0, b: 255, a: 1 };

/** A rich text object at 20 px in a 400x300 box at the origin, through the clamp as drawers see it. */
function obj(text: string, extra: Partial<TextObject> = {}, style: Partial<TextStyle> = {}): TextObject {
  return clampTextObject({
    id: 't',
    type: 'text',
    box: { x: 0, y: 0, w: 400, h: 300, rotation: 0 },
    text,
    style: {
      ...DEFAULT_LYRIC_STYLE,
      padding: 0,
      fontSizePx: 20,
      fontWeight: 400,
      lineHeight: 1,
      align: 'left',
      ...style,
    },
    opacity: 1,
    ...extra,
  });
}

const verse = (startAt: number) => ({ bullet: { auto: 'arabicParenBoth', startAt } });

describe('bullets of an imported text (`pptText`)', () => {
  const spec = (bullet: object, style: Partial<TextStyle>) => {
    const o = obj(
      'Word',
      { paras: [{ bullet: bullet as never }] },
      { fontFamily: 'Calibri', fontWeight: 700, fallbackFonts: ['Carlito', 'Liberation Sans'], ...style },
    );
    return paraBullets(o, itemize(o))[0]!;
  };

  it("draws a character with its own font's stand-in and in regular weight beside bold words", () => {
    const b = { char: '•', fontFamily: 'Arial' };
    expect(spec(b, { pptText: true })).toMatchObject({
      family: 'Arial',
      fallbacks: ['Liberation Sans', 'Carlito'],
      weight: 400,
    });
    expect(spec(b, {})).toMatchObject({ fallbacks: ['Carlito', 'Liberation Sans'], weight: 700 });
  });

  it('leaves a number, and a character of the text font, as heavy as the words', () => {
    expect(spec({ auto: 'arabicPeriod' }, { pptText: true }).weight).toBe(700);
    expect(spec({ char: '•' }, { pptText: true }).weight).toBe(700);
  });
});

describe("an imported text's room, as PowerPoint measures it (`TEXT_PPT_ON`)", () => {
  const lay = (o: TextObject) => layoutRich(testMeasurer(), o, LEGACY_FONT_ENV);
  const office = { lineModel: 'office', pptText: true } as const;

  it("draws raised text at two thirds of its size; ordo's own text keeps 0.58", () => {
    const at = (style: Partial<TextStyle>) =>
      lay(obj('17 For', { runs: [{ start: 0, end: 2, baseline: 0.3 }] }, style)).lines[0]!.segs[0]!.sizePx;
    expect(at(office)).toBeCloseTo((20 * 2) / 3, 9);
    expect(at({ lineModel: 'office' })).toBeCloseTo(20 * 0.58, 9);
    expect(at({})).toBeCloseTo(20 * 0.58, 9);
  });

  it("draws small capitals as capitals at 80 %, in a line as tall as the run's own size", () => {
    const o = obj('the Lord', { runs: [{ start: 4, end: 8, caps: 'small', underline: true }] }, office);
    const l = lay(o);
    expect(l.lines[0]!.segs.map((s) => [o.text.slice(s.start, s.end), s.sizePx])).toEqual([
      ['the ', 20],
      ['L', 20],
      ['ord', 16],
    ]);
    const all = obj('ord', { runs: [{ start: 0, end: 3, caps: 'small' }] }, office);
    expect(lay(all).lines[0]!.height).toBeCloseTo(lay(obj('ord', {}, office)).lines[0]!.height, 9);
    const ctx = recordingCtx();
    drawRichText(ctx, o, 1, LEGACY_FONT_ENV);
    const drawn = JSON.stringify(ctx.ops);
    expect(drawn).toMatch(/"L".*"ORD"/s);
    expect(drawn).not.toContain('small-caps');
  });

  it("makes a shrinking box's lines as tall as their own letters", () => {
    const heights = (style: Partial<TextStyle>) =>
      lay(
        obj(
          'big\nsmall',
          { runs: [{ start: 4, end: 9, sizeScale: 0.5 }], paras: [null, { soft: true }] },
          style,
        ),
      ).lines.map((l) => l.height);
    const [big, small] = heights({ ...office, autofit: 'shrink' });
    expect(small).toBeCloseTo(big! / 2, 9);
    const [a, b] = heights({ lineModel: 'office', autofit: 'shrink' });
    expect(b).toBeCloseTo(a!, 9);
  });

  it('starts the words after a blank bullet wider than its hanging indent, and draws nothing for it', () => {
    const start = (char: string, hang: number, style: Partial<TextStyle>) => {
      const paras = [{ bullet: { char }, indentPx: hang, firstLinePx: -hang }];
      return lay(obj('Word', { paras: paras as never }, style)).lines[0]!.x;
    };
    // A bullet is 10 px wide here, at 20 px: past the 4 px indent, within the 30 px one.
    expect(start(' ', 4, office)).toBeCloseTo(start('-', 4, office), 9);
    expect(start(' ', 4, office)).toBeGreaterThan(4);
    expect(start(' ', 30, office)).toBeCloseTo(30, 9);
    expect(start(' ', 4, {})).toBeCloseTo(0, 9); // no bullet: the first line hangs
  });
});

describe('paraBullets', () => {
  it('numbers verses from startAt, skipping empty and soft paragraphs', () => {
    const o = obj('For God\n\nso loved\nthe world', {
      paras: [verse(16), verse(16), verse(16), { soft: true }],
    });
    const b = paraBullets(o, itemize(o));
    expect(b.map((x) => x?.text ?? null)).toEqual(['(16)', null, '(17)', null]);
  });

  it("uses the bullet's own font, colour and size, else the first run's", () => {
    const o = obj(
      'one\ntwo\nthree',
      {
        runs: [
          { start: 0, end: 3, fontFamily: 'Georgia', color: red, fontWeight: 700, fontStyle: 'italic' },
          { start: 4, end: 7, color: blue },
        ],
        paras: [
          { bullet: { char: '•' } },
          { bullet: { char: '–', fontFamily: 'Arial', color: red, sizePct: 0.5 } },
          // Mapped at import or not, a symbol-font bullet is drawn in the text's font.
          { bullet: { char: '\u{a7}', fontFamily: 'Wingdings' } },
        ],
      },
      { color: { r: 1, g: 2, b: 3, a: 1 } },
    );
    const [a, b, c] = paraBullets(o, itemize(o));
    expect(a).toEqual({
      text: '•',
      family: 'Georgia',
      fallbacks: [],
      weight: 700,
      italic: true,
      sizePct: 1,
      color: red,
      lang: '',
      run: 0,
    });
    expect(b).toMatchObject({
      text: '–',
      family: 'Arial',
      color: red,
      sizePct: 0.5,
      weight: 400,
      italic: false,
    });
    expect(c).toMatchObject({ text: '\u{25aa}', family: 'Inter', color: { r: 1, g: 2, b: 3, a: 1 } });
  });
});

describe('bullets in the layout', () => {
  it('sit on the first line of their paragraph at sizePct × the main size, in their font', () => {
    const o = obj(`${'aaaa '.repeat(12)}\nb`, {
      paras: [
        {
          indentPx: 40,
          firstLinePx: -40,
          bullet: { auto: 'arabicPeriod', sizePct: 0.5, fontFamily: 'Arial' },
        },
        { bullet: { auto: 'arabicPeriod' } },
      ],
    });
    const l = layoutRich(testMeasurer({ em: 0.5 }), o, LEGACY_FONT_ENV);
    const withBullet = l.lines.filter((line) => line.bullet);
    expect(withBullet.map((line) => [line.para, line.bullet!.text])).toEqual([
      [0, '1.'],
      [1, '2.'],
    ]);
    expect(l.lines.filter((line) => line.para === 0).length).toBeGreaterThan(1);
    const first = withBullet[0]!.bullet!;
    expect(first.sizePx).toBe(10);
    expect(first.font).toContain('"Arial"');
    expect(first.font).toContain(' 10px ');
  });

  it('draws what readableText writes', () => {
    const o = obj('For God so loved the world\nthat he gave\n\nFor God did not send', {
      paras: [verse(16), { soft: true }, verse(16), verse(16)],
    });
    const ctx = recordingCtx(0.5);
    const l = drawRichText(ctx, o, 1, LEGACY_FONT_ENV);
    const drawn = ctx.ops.filter((op) => op.op === 'fillText').map((op) => op.args[0]);
    expect(drawn).toContain('(16)');
    expect(drawn).toContain('(17)');
    const lines = readableText(o).split('\n');
    for (const line of l.lines)
      if (line.bullet) expect(lines[line.para]!.startsWith(line.bullet.text)).toBe(true);
    expect(l.lines.filter((line) => line.bullet)).toHaveLength(2);
  });
});

describe('bands', () => {
  it('lyric-only and next-slide bands read the numbers as text', () => {
    const o = obj('For God so loved the world\nFor God did not send', { paras: [verse(16), verse(16)] });
    const slide = { id: 's', objects: [o], lyricObjectId: o.id };
    const want = '(16)\u{a0}For God so loved the world\n(17)\u{a0}For God did not send';
    expect(lyricTextFor(slide, LOOK_LOWER_THIRD, true)).toBe(want);
    expect(lyricTextFor(slide, LOOK_STAGE, true)).toBe(want);
  });
});
