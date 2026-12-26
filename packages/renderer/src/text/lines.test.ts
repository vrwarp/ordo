import { officeAscent } from '@ordo/domain/officeAscent.ts';
import { describe, expect, it } from 'vitest';
import { DEFAULT_LYRIC_STYLE, type TextObject, type TextPara, type TextStyle } from '@ordo/domain';
import { LEGACY_FONT_ENV } from './fonts.ts';
import { itemize } from './itemize.ts';
import { layoutBox } from './lines.ts';
import { setFitSwitches } from './fitSwitches.ts';
import { FIT_SLACK_PX } from './office.ts';
import { clampTextObject, drawRichText, layoutRich } from './rich.ts';
import { prepare } from './segments.ts';
import { recordingCtx, testMeasurer } from './test-util.ts';
import type { BulletSpec, RichLayout } from './types.ts';

/*
 * Lines, alignment, bullets, anchor and insets (design/27 §6 steps 6, 8 and 9) with the deterministic
 * measurer: 20 px text, every character 10 px wide.
 */

const WHITE = { r: 255, g: 255, b: 255, a: 1 };

function obj(text: string, style: Partial<TextStyle> = {}, extra: Partial<TextObject> = {}): TextObject {
  return clampTextObject({
    id: 't',
    type: 'text',
    box: { x: 0, y: 0, w: 200, h: 100, rotation: 0 },
    text,
    style: {
      ...DEFAULT_LYRIC_STYLE,
      padding: 0,
      fontSizePx: 20,
      lineHeight: 1,
      align: 'left',
      valign: 'top',
      lang: 'en',
      ...style,
    },
    opacity: 1,
    ...extra,
  });
}

const bullet = (text: string): BulletSpec => ({
  text,
  family: 'Inter',
  fallbacks: [],
  weight: 400,
  italic: false,
  sizePct: 1,
  color: WHITE,
  lang: '',
  run: -1,
});

/**
 * `layoutBox` over itemize and prepare, with right-to-left paragraphs forced (`rtl[i]`: the paragraph and
 * every piece at level 1, what bidi.ts gives an all-RTL paragraph) and bullets given directly.
 */
function layout(o: TextObject, opts: { rtl?: boolean[]; bullets?: (BulletSpec | null)[] } = {}): RichLayout {
  const prepared = prepare(itemize(o));
  opts.rtl?.forEach((r, i) => {
    const pp = prepared[i];
    if (!r || !pp) return;
    pp.bidi = { level: 1, levels: null };
    for (const p of pp.pieces) p.level = 1;
  });
  return layoutBox(testMeasurer({ em: 0.5 }), o, prepared, opts.bullets ?? [], LEGACY_FONT_ENV);
}

const box = (w: number, h = 100) => ({ box: { x: 0, y: 0, w, h, rotation: 0 } });
const segTexts = (o: TextObject, l: RichLayout, i: number) =>
  l.lines[i]!.segs.map((s) => [o.text.slice(s.start, s.end), s.x]);

describe('justify and distribute', () => {
  it('spreads the free width over the inter-piece spaces of every line but the last', () => {
    const o = obj('aaa bbb ccc ddd', {}, { ...box(75), paras: [{ align: 'justify' }] });
    const l = layout(o);
    expect(l.lines[0]).toMatchObject({ x: 0, w: 75, extraPerSpace: 5 });
    expect(segTexts(o, l, 0)).toEqual([
      ['aaa ', 0],
      ['bbb ', 45],
    ]);
    expect(l.lines[1]).toMatchObject({ x: 0, w: 70, extraPerSpace: 0 });
    const d = layout(obj('aaa bbb ccc ddd', {}, { ...box(75), paras: [{ align: 'distribute' }] }));
    expect(d.lines[1]).toMatchObject({ w: 75, extraPerSpace: 5 });
  });

  it('counts every whitespace unit, never the hanging ones, and leaves single-word lines alone', () => {
    const o = obj('aa  bb cc dd', {}, { ...box(85), paras: [{ align: 'justify' }] });
    const l = layout(o);
    expect(l.lines[0]!.extraPerSpace).toBe(12.5);
    expect(segTexts(o, l, 0)).toEqual([
      ['aa  ', 0],
      ['bb ', 65],
    ]);
    const one = layout(obj('abcdefgh ij', {}, { ...box(85), paras: [{ align: 'distribute' }] }));
    expect(one.lines[0]).toMatchObject({ x: 0, extraPerSpace: 0 });
  });

  it("justifies every box paragraph with style.justify, and a paragraph's own align wins", () => {
    const o = obj(
      'aaa bbb ccc\naaa bbb ccc',
      { justify: true },
      { ...box(75), paras: [null, { align: 'right' }] },
    );
    const l = layout(o);
    expect(l.lines[0]!.extraPerSpace).toBe(5);
    expect(l.lines[2]).toMatchObject({ x: 5, extraPerSpace: 0 });
  });
});

describe('right-to-left paragraphs', () => {
  it('run from the right: the last line of a justified paragraph ends at the right edge', () => {
    const o = obj('aaa bbb ccc', {}, { ...box(75), paras: [{ align: 'justify' }] });
    const l = layout(o, { rtl: [true] });
    // Visual order: the second word on the left. Its trailing space hangs out on the left.
    expect(segTexts(o, l, 0)).toEqual([
      ['bbb ', -10],
      ['aaa ', 35],
    ]);
    expect(l.lines[0]).toMatchObject({ x: 0, w: 75 });
    expect(l.lines[1]).toMatchObject({ x: 45, w: 30 });
  });

  it('hang trailing whitespace on the visual left and keep align visual', () => {
    const right = obj('aaa bbb ccc', { align: 'right' }, box(75));
    const r = layout(right, { rtl: [true] });
    expect(r.lines[0]).toMatchObject({ x: 5, w: 70 });
    expect(segTexts(right, r, 0)).toEqual([
      ['bbb ', -5],
      ['aaa ', 35],
    ]);
    const left = layout(obj('aaa bbb ccc', { align: 'left' }, box(75)), { rtl: [true] });
    expect(left.lines[1]!.x).toBe(0);
  });
});

describe('bullets', () => {
  it('hang in the negative indent; following lines start at the margin', () => {
    const o = obj('aaa bbb ccc', {}, { ...box(115), paras: [{ indentPx: 40, firstLinePx: -40 }] });
    const l = layout(o, { bullets: [bullet('•')] });
    expect(l.lines.map((x) => x.x)).toEqual([40, 40]);
    expect(l.lines[0]!.bullet).toMatchObject({ text: '•', x: 0, sizePx: 20 });
    expect(l.lines[1]!.bullet).toBeUndefined();
    expect(l.ink.x).toBe(0);
  });

  it('push the text along when wider than the hanging indent', () => {
    const o = obj('aaa bbb', {}, { ...box(200), paras: [{ indentPx: 20, firstLinePx: -20 }] });
    const l = layout(o, { bullets: [bullet('(17)')] });
    expect(l.lines[0]!.x).toBe(40);
    expect(l.lines[0]!.bullet!.x).toBe(0);
  });

  it('move with centred text and sit on the right in a right-to-left paragraph', () => {
    const c = layout(obj('ab', { align: 'center' }), { bullets: [bullet('•')] });
    expect(c.lines[0]!.x).toBe(95);
    expect(c.lines[0]!.bullet!.x).toBe(85);
    const o = obj('ccc', { align: 'right' }, { paras: [{ indentPx: 40, firstLinePx: -40 }] });
    const r = layout(o, { rtl: [true], bullets: [bullet('•')] });
    expect(r.lines[0]!.x).toBe(130);
    expect(r.lines[0]!.bullet!.x).toBe(190);
    expect(r.ink.x + r.ink.w).toBe(200);
  });

  it('are sized from the paragraph main size and never drawn on soft or empty paragraphs', () => {
    const o = obj('a\n\nb\nc', {}, { paras: [null, null, null, { soft: true }] });
    const l = layout(o, {
      bullets: [bullet('•'), bullet('•'), { ...bullet('–'), sizePct: 0.5 }, bullet('•')],
    });
    expect(l.lines.map((x) => x.bullet?.text ?? null)).toEqual(['•', null, '–', null]);
    expect(l.lines[2]!.bullet!.sizePx).toBe(10);
    expect(l.lines[2]!.x).toBe(5);
  });

  it('are drawn on an empty first line when a soft line of the paragraph has text', () => {
    const o = obj('\nabc\n\nd', {}, { paras: [null, { soft: true }, null, null] });
    const l = layout(o, { bullets: [bullet('1.'), null, null, bullet('2.')] });
    expect(l.lines.map((x) => x.bullet?.text ?? null)).toEqual(['1.', null, null, '2.']);
  });

  it('come from the domain labels end to end: an empty paragraph gets none and does not count', () => {
    const num = { bullet: { auto: 'arabicPeriod' } };
    const o = obj('a\n\nb\n\nc', {}, { paras: [num, num, num, num, { ...num, soft: true }] });
    const l = layoutRich(testMeasurer({ em: 0.5 }), o, LEGACY_FONT_ENV);
    expect(l.lines.map((x) => x.bullet?.text ?? null)).toEqual(['1.', null, '2.', '3.', null]);
  });
});

describe('emergency breaks', () => {
  const lineTexts = (o: TextObject, l: RichLayout) =>
    l.lines.map((line) => line.segs.map((s) => o.text.slice(s.start, s.end)).join(''));

  it('hang the trailing whitespace of a cut word on its last line', () => {
    // The rest of the cut word ('aa' and four spaces) is carried unmeasured until it may fit a line: its
    // whitespace hangs there as it does on any line, and never starts the next one.
    const o = obj('aaaaaaaaaa    bb', {}, box(40));
    const l = layout(o);
    expect(lineTexts(o, l)).toEqual(['aaaa', 'aaaa', 'aa    ', 'bb']);
    expect(l.lines.map((x) => [x.x, x.w])).toEqual([
      [0, 40],
      [0, 40],
      [0, 20],
      [0, 20],
    ]);
    // Right-aligned, the hanging whitespace stays out of the line's width.
    const r = obj('aaaaaaaaaa    bb', { align: 'right' }, box(40));
    expect(layout(r).lines[2]).toMatchObject({ x: 20, w: 20 });
  });

  it('hang the whitespace after a single cluster wider than the line', () => {
    const o = obj('aaaaaW   bb', {}, box(40));
    const wide = layoutBox(
      testMeasurer({ advance: (ch, px) => (ch === 'W' ? 3 * px : px / 2) }),
      o,
      prepare(itemize(o)),
      [],
      LEGACY_FONT_ENV,
    );
    expect(lineTexts(o, wide)).toEqual(['aaaa', 'a', 'W   ', 'bb']);
  });

  it('cut a word the same way whatever its trailing whitespace', () => {
    for (const n of [1, 2, 5, 40]) {
      const o = obj(`${'a'.repeat(23)}${' '.repeat(n)}bb`, {}, box(50));
      expect(lineTexts(o, layout(o))).toEqual([
        'aaaaa',
        'aaaaa',
        'aaaaa',
        'aaaaa',
        `aaa${' '.repeat(n)}`,
        'bb',
      ]);
    }
  });
});

describe('wrap: false', () => {
  it('never breaks and grows from the alignment', () => {
    const left = layout(obj('aaa bbb ccc', { wrap: false, align: 'left' }, box(60)));
    expect(left.lines).toHaveLength(1);
    expect(left.lines[0]).toMatchObject({ x: 0, w: 110 });
    expect(left.overflow).toBe(true);
    const right = layout(obj('aaa bbb ccc', { wrap: false, align: 'right' }, box(60)));
    expect(right.lines[0]!.x).toBe(-50);
  });
});

describe('anchor and insets', () => {
  const placed = (style: Partial<TextStyle>) =>
    layout(
      obj(
        'ab',
        { insets: { l: 10, t: 5, r: 30, b: 15 }, ...style },
        { box: { x: 100, y: 50, w: 200, h: 100, rotation: 0 } },
      ),
    );

  it('places the text in the box less its insets', () => {
    expect(placed({ valign: 'top' }).lines[0]).toMatchObject({ top: 55, x: 110 });
    expect(placed({ valign: 'middle' }).lines[0]!.top).toBe(85);
    expect(placed({ valign: 'bottom' }).lines[0]!.top).toBe(115);
    expect(placed({ align: 'right' }).lines[0]!.x).toBe(250);
    expect(placed({}).ink).toEqual({ x: 110, y: 55, w: 20, h: 20, rotation: 0 });
  });

  it('wraps at the inner width and overflows the inner height (with 0.5 mm of slack)', () => {
    const o = (h: number) =>
      obj('aaa bbb ccc ddd eee', { insets: { l: 0, t: 0, r: 160, b: 0 } }, box(200, h));
    expect(layout(o(100)).lines).toHaveLength(5);
    expect(layout(o(100)).overflow).toBe(false);
    expect(layout(o(100 - FIT_SLACK_PX + 0.01)).overflow).toBe(false);
    expect(layout(o(98 - FIT_SLACK_PX)).overflow).toBe(true);
    const mid = layout(obj('a\nb\nc\nd\ne\nf', { valign: 'middle' }, box(200, 100)));
    expect(mid.lines[0]!.top).toBe(-10);
    expect(mid.overflow).toBe(true);
  });
});

describe("the 'ordo' line model", () => {
  it('reads lineSpacing as a multiple of single spacing (1.2F) and lineSpacingPx as the pitch', () => {
    const o = obj(
      'a\nb\nc\nd',
      { lineHeight: 1.5 },
      { paras: [null, { lineSpacing: 1 }, { lineSpacingPx: 50 }, { lineSpacing: 2 }] },
    );
    const l = layout(o);
    expect(l.lines.map((x) => x.height)).toEqual([30, 24, 50, 48]);
    for (const line of l.lines) expect(line.baseline - line.top).toBeCloseTo((line.height - 20) / 2 + 16, 9);
  });

  it('draws space before and after paragraphs between them only', () => {
    const o = obj(
      'a\nb',
      {},
      {
        paras: [
          { spaceBeforePx: 40, spaceAfterPx: 7 },
          { spaceBeforePx: 3, spaceAfterPx: 40 },
        ],
      },
    );
    expect(layout(o).lines.map((x) => x.top)).toEqual([0, 30]);
  });
});

describe('soft paragraphs', () => {
  it('continue their paragraph: its alignment, indent and spacing, no space between them', () => {
    const o = obj(
      'aaa\nbbb\nccc',
      {},
      {
        paras: [
          { align: 'right', spaceAfterPx: 10, indentPx: 20, firstLinePx: 30 },
          { soft: true },
          { spaceBeforePx: 5 },
        ],
      },
    );
    const l = layout(o);
    expect(l.lines.map((x) => [x.top, x.x])).toEqual([
      [0, 170],
      [20, 170],
      [55, 0],
    ]);
    const left = layout(obj('aaa\nbbb', {}, { paras: [{ indentPx: 20, firstLinePx: 30 }, { soft: true }] }));
    expect(left.lines.map((x) => x.x)).toEqual([50, 20]);
  });
});

describe('a word just wider than its line in an imported text (`pptText`, PowerPoint for the web, measured)', () => {
  // The word is 100 px wide.
  const lines = (w: number, pptText: boolean) => {
    const o = obj('ab wwwwwwwwww cd', { lineModel: 'office', ...(pptText ? { pptText } : {}) }, box(w));
    return layout(o).lines.map((l) => l.segs.map((s) => o.text.slice(s.start, s.end)).join(''));
  };

  it('stays whole up to 2% past the line, and is cut past that', () => {
    expect(lines(98.2, true)).toEqual(['ab ', 'wwwwwwwwww ', 'cd']);
    expect(lines(97.8, true)).toEqual(['ab ', 'wwwwwwwww', 'w cd']);
  });

  it('is cut at once in any other text', () => {
    expect(lines(98.2, false)).toEqual(['ab ', 'wwwwwwwww', 'w cd']);
  });
});

describe('line spacing of an imported text (`pptText`, PowerPoint for the web, measured)', () => {
  const lay = (lineHeight: number, pptText: boolean, valign: 'top' | 'bottom' = 'top') =>
    layout(
      obj(
        'aa\nbb\ncc',
        { fontFamily: 'Calibri', lineModel: 'office', lineHeight, valign, ...(pptText ? { pptText } : {}) },
        box(400, 600),
      ),
    );
  const at = (l: ReturnType<typeof lay>) => l.lines.map((x) => x.baseline / 20);

  it('over 100 %: half the added space above the first line of the box, all of it above the others', () => {
    const [a, b, c] = at(lay(1.44, true)) as [number, number, number];
    expect(a).toBeCloseTo(officeAscent('Calibri') + 0.12, 6);
    expect(b - a).toBeCloseTo(1.44, 6);
    expect(c - b).toBeCloseTo(1.44, 6);
    // The text is shorter by that half, so at the bottom of its box it stands where it did.
    const low = lay(1.44, true, 'bottom').lines[2]!;
    expect(low.top + low.height).toBeCloseTo(600, 6);
  });

  it('under 100 %: off the top, down to three quarters of the line above the baseline', () => {
    expect(at(lay(1.08, true))[0]).toBeCloseTo(officeAscent('Calibri') - 0.12, 6);
    expect(at(lay(0.84, true))[0]).toBeCloseTo(0.75 * 0.84, 6);
  });

  it("is LibreOffice's in any other text", () => {
    expect(at(lay(1.44, false))[0]).toBeCloseTo(1.24, 6);
  });
});

describe('empty paragraphs at the end of a shrinking imported text (`pptText`, PowerPoint for the web, measured)', () => {
  const lay = (text: string, pptText: boolean, valign: 'top' | 'bottom' = 'top') =>
    layout(
      obj(
        text,
        { lineModel: 'office', autofit: 'shrink', valign, ...(pptText ? { pptText } : {}) },
        box(200, 60),
      ),
    );

  it('never shrink it, and still count where it is anchored', () => {
    const plain = lay('aa\nbb', true);
    const l = lay('aa\nbb\n\n', true);
    expect([l.fontScale, l.overflow]).toEqual([1, false]);
    expect(l.lines.slice(0, 2).map((x) => x.top)).toEqual(plain.lines.map((x) => x.top));
    expect(l.lines).toHaveLength(4);
    // Anchored at the bottom, the empty lines are what stands there.
    const low = lay('aa\nbb\n\n', true, 'bottom');
    expect(low.lines[3]!.top + low.lines[3]!.height).toBeCloseTo(60, 6);
    expect(low.fontScale).toBe(1);
  });

  it('count when nothing else is in the text or when words follow them, and in any other text', () => {
    expect(lay('aa\n\n\nbb', true).fontScale).toBeLessThan(1);
    expect(lay('\n\n\n\n', true).fontScale).toBeLessThan(1);
    expect(lay('aa\nbb\n\n', false).fontScale).toBeLessThan(1);
  });
});

describe('trailing whitespace of an imported text (`pptText`, PowerPoint for the web, measured)', () => {
  it('hangs outside the alignment at the end of a paragraph and before an a:br, as at a wrap', () => {
    const style = { align: 'center', pptText: true, lineModel: 'office' } as const;
    const l = layout(obj('ab \nab \nab', style, { ...box(100), paras: [null, { soft: true }] }));
    expect(l.lines).toHaveLength(3);
    // To the thousandth: the letters are kept apart by a spacing of a hundred-thousandth (`NO_JOINS`).
    for (const x of l.lines) {
      expect(x.x).toBeCloseTo(40, 3);
      expect(x.w).toBeCloseTo(20, 3);
    }
  });
});

describe("an imported text at PowerPoint's stored shrink scale (`fitScale.ptPx`)", () => {
  // A 10 in wide slide: a point is 8/3 px. 24 pt text at 85 % is 20.4 pt, which PowerPoint draws at 20.
  const pt = 8 / 3;
  const at = (fitScale: { font: number; spacing: number; ptPx?: number }) =>
    layout(
      obj(
        'ab\nab',
        {
          fontSizePx: 24 * pt,
          lineHeight: 1.2,
          lineModel: 'office',
          pptText: true,
          autofit: 'shrink',
          fitHold: true,
          fitScale,
        },
        { ...box(1000), paras: [null, { spaceBeforePx: 12 * pt }] },
      ),
    );

  it("rounds sizes to the file's own points and leaves the gaps between paragraphs alone", () => {
    const l = at({ font: 0.85, spacing: 0.8, ptPx: pt });
    expect(l.lines[0]!.segs[0]!.sizePx).toBeCloseTo(20 * pt, 6);
    const pitch = (1.2 - 0.2 * 1.2) * 20 * pt;
    expect(l.lines[1]!.top - l.lines[0]!.top).toBeCloseTo(pitch + 12 * pt, 6);
  });

  it('is drawn as before without `ptPx`', () => {
    const l = at({ font: 0.85, spacing: 0.8 });
    expect(l.lines[0]!.segs[0]!.sizePx).toBe(54);
    expect(l.lines[1]!.top - l.lines[0]!.top).toBeCloseTo((1.2 - 0.2 * 1.2) * 54 + 0.8 * 12 * pt, 6);
  });
});

describe('a bullet hung out of its box, in an imported text', () => {
  it('starts at the edge, and the words after it a full indent on', () => {
    const lay = (pptText: boolean) =>
      layout(
        obj(
          'ab',
          { lineModel: 'office', ...(pptText ? { pptText } : {}) },
          { ...box(1000), paras: [{ firstLinePx: -40 }] },
        ),
        { bullets: [bullet('-')] },
      ).lines[0]!.x;
    expect(lay(true)).toBe(40);
    expect(lay(false)).toBe(10);
  });
});

describe('trailing whitespace and line ends (LibreOffice 24.2, measured)', () => {
  it('aligns the whitespace at the end of a paragraph or before an a:br, and hangs it at a wrap', () => {
    // 'ab ' centred in 100: the space is text (30 wide), so the line starts at 35, not 40.
    const centred = layout(obj('ab \nab', { align: 'center' }, box(100)));
    expect(centred.lines.map((x) => [x.x, x.w])).toEqual([
      [35, 30],
      [40, 20],
    ]);
    const right = layout(
      obj('ab  \nab ', { align: 'right' }, { ...box(100), paras: [null, { soft: true }] }),
    );
    expect(right.lines.map((x) => [x.x, x.w])).toEqual([
      [60, 40],
      [70, 30],
    ]);
    // At a wrap the space hangs: 'aaa ' then 'bbb', both 30 wide, centred.
    const wrapped = layout(obj('aaa bbb', { align: 'center' }, box(55)));
    expect(wrapped.lines.map((x) => [x.x, x.w])).toEqual([
      [12.5, 30],
      [12.5, 30],
    ]);
    // A right-to-left paragraph's aligned whitespace sits at its visual left, inside the line.
    const o = obj('ab ', { align: 'right' }, box(100));
    const rtl = layout(o, { rtl: [true] });
    expect(rtl.lines[0]).toMatchObject({ x: 70, w: 30 });
    expect(segTexts(o, rtl, 0)).toEqual([['ab ', 70]]);
  });

  it("makes the empty line after a trailing a:br as tall as its end mark, not the paragraph's size", () => {
    // 20 px text; the last '\n' (the a:br before the empty last line) carries a 10 px end mark.
    const o = obj(
      'ab\n',
      {},
      { paras: [null, { soft: true }], runs: [{ start: 2, end: 3, sizeScale: 0.5 }] },
    );
    const l = layout(o);
    expect(l.lines.map((x) => x.height)).toEqual([20, 10]);
    // Without a smaller end mark it is a full line.
    expect(layout(obj('ab\n', {}, { paras: [null, { soft: true }] })).lines.map((x) => x.height)).toEqual([
      20, 20,
    ]);
  });

  describe('in the office model, the empty line a trailing a:br makes is single spaced', () => {
    // 20 px text: single spacing is 24 px. LibreOffice 24.2 (40 pt Liberation Sans, measured): the trailing
    // line is 96 px at 80 %, 90 %, 100 % and 150 %, and 80 px at an exact 40 pt.
    const office = (text: string, paras: (TextPara | null)[], style: Partial<TextStyle> = {}) =>
      obj(text, { lineModel: 'office', lineHeight: 1.2, ...style }, { paras });
    /** Line heights, rounded to a millionth of a px. */
    const heights = (o: TextObject) => layout(o).lines.map((x) => Math.round(x.height * 1e6) / 1e6);

    it('whatever the proportional spacing, while exact spacing still applies', () => {
      expect(heights(office('ab\n', [{ lineSpacing: 0.9 }, { soft: true }]))).toEqual([21.6, 24]);
      expect(heights(office('ab\n', [{ lineSpacing: 0.8 }, { soft: true }]))).toEqual([19.2, 24]);
      expect(heights(office('ab\n', [{ lineSpacing: 1.5 }, { soft: true }]))).toEqual([36, 24]);
      expect(heights(office('ab\n', [{ lineSpacingPx: 40 }, { soft: true }]))).toEqual([40, 40]);
      expect(heights(office('ab\n', [{ lineSpacingPx: 16 }, { soft: true }]))).toEqual([16, 16]);
      // The box's spacing, for paragraphs without their own, is proportional spacing too.
      expect(heights(office('ab\n', [null, { soft: true }], { lineHeight: 0.9 * 1.2 }))[1]).toBe(24);
      // Single spacing puts the baseline F below the line's top.
      const l = layout(office('ab\n', [{ lineSpacing: 1.5 }, { soft: true }]));
      expect(l.lines[1]!.baseline - l.lines[1]!.top).toBe(20);
    });

    it('before another paragraph too, and the autofit spacing scale leaves it alone', () => {
      const paras = [{ lineSpacing: 0.9 }, { soft: true }, { lineSpacing: 0.9 }];
      expect(heights(office('ab\n\ncd', paras))).toEqual([21.6, 24, 21.6]);
      const p15 = [{ lineSpacing: 1.5 }, { soft: true }, { lineSpacing: 1.5 }];
      expect(heights(office('ab\n\ncd', p15))).toEqual([36, 24, 36]);
      // LibreOffice's spacing scale (the search's) shrinks proportional and exact spacing, not single
      // spacing: in 41 px the 21.6 + 24 px of the text do not fit, 0.9 x 21.6 + 24 do (0.5 mm of slack).
      // (LibreOffice's k as measured: the 0.16.0 fit floor injected off.)
      const shrink = { lineModel: 'office' as const, lineHeight: 1.2, autofit: 'shrink' as const };
      const paras9 = [{ lineSpacing: 0.9 }, { soft: true }];
      const restore = setFitSwitches({ fitFloor: false });
      try {
        const search = layout(obj('ab\n', shrink, { paras: paras9, ...box(200, 41) }));
        expect(search.spacingScale).toBe(0.9);
        expect(search.lines[0]!.height).toBeCloseTo(21.6 * 0.9, 9);
        expect(search.lines[1]!.height).toBe(24);
      } finally {
        restore();
      }
      // With the floor (on, the default) k never takes the 90 % line below 90 %: the font shrinks instead.
      const floored = layout(obj('ab\n', shrink, { paras: paras9, ...box(200, 41) }));
      const F = floored.lines[0]!.segs[0]!.sizePx;
      expect(floored.lines[0]!.height).toBeCloseTo(1.2 * F * 0.9, 9);
      expect(floored.lines[1]!.height).toBeCloseTo(1.2 * F, 9);
    });

    it("at PowerPoint's stored scale, its lnSpcReduction is subtracted from every line's proportion", () => {
      // OOXML normAutofit/@lnSpcReduction: 90 % less 20 % is 70 %, and single spacing (the trailing line)
      // is 80 %. Exact spacing is scaled.
      const fit = { autofit: 'shrink' as const, fitScale: { font: 1, spacing: 0.8 } };
      const k = layout(office('ab\n', [{ lineSpacing: 0.9 }, { soft: true }], fit));
      expect(k.spacingScale).toBe(0.8);
      expect(k.lines[0]!.height).toBeCloseTo(24 * 0.7, 9);
      expect(k.lines[1]!.height).toBeCloseTo(24 * 0.8, 9);
      expect(heights(office('ab\n', [{ lineSpacingPx: 40 }, { soft: true }], fit))).toEqual([32, 32]);
    });

    it('but an empty line between two a:br and an empty paragraph keep the paragraph spacing', () => {
      const p9 = { lineSpacing: 0.9 };
      expect(heights(office('ab\n\ncd', [p9, { soft: true }, { soft: true }]))).toEqual([21.6, 21.6, 21.6]);
      expect(heights(office('ab\n\ncd', [p9, p9, p9]))).toEqual([21.6, 21.6, 21.6]);
      // Two trailing a:br: the first empty line is a middle one, the last a trailing one.
      expect(heights(office('ab\n\n', [p9, { soft: true }, { soft: true }]))).toEqual([21.6, 21.6, 24]);
      // The 'ordo' line model is unchanged: p × 1.2F on every line.
      const ordo = obj('ab\n', { lineHeight: 1.2 }, { paras: [p9, { soft: true }] });
      expect(heights(ordo)).toEqual([21.6, 21.6]);
    });
  });
});

describe('logical layout', () => {
  it('breaks and places lines identically at any output scale', () => {
    const o = obj('For God so loved the world that he gave', { align: 'center', wrap: true }, box(150));
    const draws = [0.5, 1, 2, 4].map((scale) => {
      const ctx = recordingCtx(0.5);
      drawRichText(ctx, o, scale, LEGACY_FONT_ENV);
      return ctx.ops.filter((op) => op.op === 'fillText').map((op) => [op.args, op.font]);
    });
    expect(draws[0]!.length).toBeGreaterThan(3);
    for (const d of draws) expect(d).toEqual(draws[0]);
  });
});

describe("PowerPoint's stored lnSpcReduction", () => {
  // 15 single-spaced 20 px paragraphs (24 px each, 360 px) in a 300 px box: PowerPoint stored 100 % font and
  // a 20 % line spacing reduction, which it draws as 80 % spacing (19.2 px each, 288 px), so it fits there.
  const text = Array.from({ length: 15 }, (_, i) => `line ${i}`).join('\n');
  const style = {
    lineModel: 'office' as const,
    lineHeight: 1.2,
    autofit: 'shrink' as const,
    fitScale: { font: 1, spacing: 0.8 },
  };

  it('keeps the stored scale for single-spaced text, subtracting the reduction from single spacing', () => {
    const l = layout(obj(text, style, box(400, 300)));
    expect([l.fontScale, l.spacingScale, l.overflow]).toEqual([1, 0.8, false]);
    for (const line of l.lines) expect(line.height).toBeCloseTo(19.2, 9);
    expect(l.lines[14]!.top - l.lines[0]!.top).toBeCloseTo(14 * 19.2, 6);
  });

  it('subtracts it from proportional spacing (90 % less 20 % is 70 %), while the search multiplies', () => {
    const paras = Array.from({ length: 15 }, () => ({ lineSpacing: 0.9 }));
    const l = layout(obj(text, style, { paras, ...box(400, 300) }));
    expect([l.fontScale, l.spacingScale]).toEqual([1, 0.8]);
    for (const line of l.lines) expect(line.height).toBeCloseTo(24 * 0.7, 9);
    // Without a stored scale the same box is fitted by LibreOffice's search, whose spacing scale k
    // multiplies (0.9 x k) and leaves single spacing alone.
    const { fitScale: _, ...searched } = style;
    const s = layout(obj(text, searched, { paras, ...box(400, 300) }));
    const F = s.lines[0]!.segs[0]!.sizePx;
    expect(s.lines[0]!.height).toBeCloseTo(1.2 * F * 0.9 * s.spacingScale, 9);
  });

  it('is not applied when the stored scale no longer fits: the search runs from full size', () => {
    const l = layout(obj(`${text}\nmore\nmore\nmore`, style, box(400, 300)));
    expect(l.fontScale).toBeLessThan(1);
    expect(l.overflow).toBe(false);
  });
});

describe("PowerPoint's baselines (`TextStyle.pptText`)", () => {
  const office = { lineModel: 'office' as const, lineHeight: 1.2, fontFamily: 'Calibri' };
  const calibri = (1.2 * 0.952) / (0.952 + 0.269);
  const tops = (l: RichLayout) => l.lines.map((x) => [x.top, x.height]);
  const drops = (l: RichLayout) => l.lines.map((x) => x.baseline - x.top);
  const both = (text: string, style: Partial<TextStyle> = {}, extra: Partial<TextObject> = {}) =>
    [true, undefined].map((pptText) =>
      layout(obj(text, { ...office, ...style, ...(pptText ? { pptText } : {}) }, extra)),
    ) as [RichLayout, RichLayout];

  it("puts the baseline at the font's own share of the line; heights and line tops do not move", () => {
    const [on, off] = both('one\ntwo\n\nfour');
    expect(tops(on)).toEqual(tops(off));
    for (const d of drops(on)) expect(d).toBeCloseTo(20 * calibri, 9);
    for (const d of drops(off)) expect(d).toBe(20);
  });

  it('takes the font of the largest text on the line', () => {
    const runs = [{ start: 2, end: 4, fontFamily: 'Arial', sizeScale: 2 }];
    const [on] = both('ab CD', {}, { runs });
    expect(drops(on)[0]).toBeCloseTo((40 * 1.2 * 0.905) / (0.905 + 0.212), 9);
  });

  it('takes tight spacing off the top of the line, and exact spacing too', () => {
    const [tight] = both('one\ntwo', {}, { paras: [{ lineSpacing: 0.9 }, { lineSpacing: 0.9 }] });
    for (const x of tight.lines) {
      expect(x.height).toBeCloseTo(21.6, 9);
      expect(x.baseline - x.top).toBeCloseTo(20 * calibri - 2.4, 9);
    }
    const [exact] = both('one', {}, { paras: [{ lineSpacingPx: 30 }] });
    expect(drops(exact)[0]).toBeCloseTo(20 * calibri + 6, 9);
  });

  it("means nothing in ordo's own line model", () => {
    const [on, off] = both('one\ntwo', { lineModel: 'ordo', lineHeight: 1 });
    expect(on.lines).toEqual(off.lines);
  });
});
