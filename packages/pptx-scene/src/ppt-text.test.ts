/**
 * PowerPoint's baselines and paragraph gaps (`PPT_TEXT_ON`, `GAP_OF_LINE_ON`): an imported text box is marked
 * `TextStyle.pptText`, and a percentage gap is a share of the line (1.2 × the largest size), not of the size. Not
 * in the harness's LibreOffice policy (`loCompat`) and never in a table's cells. Synthetic decks only.
 */
import { Slide, type TextObject } from '@ordo/domain';
import { describe, expect, it } from 'vitest';
import { convertDeck, type EmitOptions, emitSlides, parseDeck } from './index.ts';
import { body, buildDeck, run, sp, tableFrame } from './test-util.ts';

const IN = 914_400;
const gap = (side: string, how: string) =>
  `<a:p><a:pPr><a:spc${side}>${how}</a:spc${side}></a:pPr>${run('Words', 'sz="4000"')}</a:p>`;

function text(paras: string, opts: EmitOptions = {}): TextObject {
  const shapes = sp({ id: 2, x: IN, y: IN, cx: 6 * IN, cy: 2 * IN, txBody: body(paras) });
  const [s] = emitSlides(parseDeck(buildDeck({ slides: [{ shapes }] })), opts).slides;
  expect(Slide.parse(s!.slide)).toEqual(s!.slide);
  return s!.slide.objects.find((o): o is TextObject => o.type === 'text')!;
}
const PCT = '<a:spcPct val="20000"/>';
const paraOf = (t: TextObject) => t.paras?.[0] ?? {};

describe("an imported text box has PowerPoint's baselines and gaps", () => {
  it('is marked pptText, unless switched off or drawn as LibreOffice does', () => {
    const p = gap('Bef', PCT);
    expect(text(p).style.pptText).toBe(true);
    expect(text(p, { pptText: false }).style).not.toHaveProperty('pptText');
    expect(text(p, { loCompat: true }).style).not.toHaveProperty('pptText');
  });

  it('takes a percentage gap from the line, before and after a paragraph', () => {
    for (const [side, field] of [
      ['Bef', 'spaceBeforePx'],
      ['Aft', 'spaceAfterPx'],
    ] as const) {
      const p = gap(side, PCT);
      const t = text(p);
      expect(paraOf(t)[field]).toBeCloseTo(0.2 * 1.2 * t.style.fontSizePx, 3);
      const old = 0.2 * t.style.fontSizePx;
      expect(paraOf(text(p, { gapOfLine: false }))[field]).toBeCloseTo(old, 3);
      expect(paraOf(text(p, { loCompat: true }))[field]).toBeCloseTo(old, 3);
    }
  });

  it('leaves a gap in points as it is', () => {
    const p = gap('Bef', '<a:spcPts val="1000"/>');
    expect(paraOf(text(p))).toEqual(paraOf(text(p, { gapOfLine: false })));
  });

  it("changes nothing in a table, whose cells are fitted to LibreOffice's rows", () => {
    const cell = `<a:tc><a:txBody>${body(gap('Bef', PCT) + gap('Bef', PCT)).replace(/^<p:txBody>|<\/p:txBody>$/g, '')}</a:txBody><a:tcPr/></a:tc>`;
    const shapes = tableFrame({ id: 7, x: IN, y: IN, cols: [4 * IN], rows: [{ h: 2 * IN, cells: [cell] }] });
    const of = (o: EmitOptions) =>
      convertDeck(buildDeck({ slides: [{ shapes }] }), o).slides[0]!.slide.objects.map(
        ({ id: _, ...rest }) => rest,
      );
    const on = of({});
    expect(JSON.stringify(on)).toContain('Words');
    expect(on).toEqual(of({ pptText: false, gapOfLine: false }));
  });
});

describe('a shrunk text box', () => {
  const shrunk = (how: string, opts: EmitOptions = {}) => {
    const shapes = sp({
      id: 2,
      x: IN,
      y: IN,
      cx: 6 * IN,
      cy: 2 * IN,
      txBody: body(gap('Bef', how)).replace(
        '<a:bodyPr/>',
        '<a:bodyPr><a:normAutofit fontScale="85000" lnSpcReduction="20000"/></a:bodyPr>',
      ),
    });
    const [s] = emitSlides(parseDeck(buildDeck({ slides: [{ shapes }] })), opts).slides;
    return s!.slide.objects.find((o): o is TextObject => o.type === 'text')!;
  };

  it("carries the size of the file's point, by which PowerPoint rounds the shrunk sizes", () => {
    const t = shrunk(PCT);
    expect(t.style.fitScale).toMatchObject({ font: 0.85, spacing: 0.8 });
    expect(t.style.fitScale!.ptPx).toBeCloseTo(t.style.fontSizePx / 40, 6);
    expect(shrunk(PCT, { pptText: false }).style.fitScale).toEqual({ font: 0.85, spacing: 0.8 });
  });

  it('takes a percentage gap of the shrunk line, and a gap in points whole', () => {
    const t = shrunk(PCT);
    expect(paraOf(t).spaceBeforePx).toBeCloseTo(0.2 * 1.2 * 0.85 * t.style.fontSizePx, 3);
    expect(paraOf(shrunk('<a:spcPts val="1000"/>')).spaceBeforePx).toBeCloseTo(t.style.fontSizePx / 4, 3);
  });
});

describe('a link in an imported text', () => {
  const link = (more = '', ext = '') =>
    `<a:r><a:rPr lang="en-US"${more}><a:solidFill><a:srgbClr val="FF0000"/></a:solidFill><a:hlinkClick r:id="rId9">${ext}</a:hlinkClick></a:rPr><a:t>site</a:t></a:r>`;
  const KEEPS =
    '<a:extLst><a:ext uri="{A12FA001-AC4F-418D-AE19-62706E023703}"><ahyp:hlinkClr xmlns:ahyp="http://schemas.microsoft.com/office/drawing/2018/hyperlinkcolor" val="tx"/></a:ext></a:extLst>';
  const runOf = (r: string, opts: EmitOptions = {}) => {
    const t = text(`<a:p>${run('Our own words, and ')}${r}</a:p>`, opts);
    return t.runs?.find((x) => t.text.slice(x.start, x.end) === 'site');
  };

  it("is drawn in the theme's link colour, underlined, whatever its own colour", () => {
    expect(runOf(link())).toMatchObject({ color: { r: 5, g: 99, b: 193, a: 1 }, underline: true });
    expect(runOf(link('', KEEPS))).toMatchObject({ color: { r: 255, g: 0, b: 0, a: 1 } });
    expect(runOf(link('', KEEPS))).not.toHaveProperty('underline');
  });

  it('keeps its own look with the switch off or drawn as LibreOffice does', () => {
    for (const opts of [{ pptText: false }, { loCompat: true }]) {
      expect(runOf(link(), opts)).toMatchObject({ color: { r: 255, g: 0, b: 0, a: 1 } });
      expect(runOf(link(), opts)).not.toHaveProperty('underline');
    }
  });

  it("is drawn so in a table's cell", () => {
    const cell = `<a:tc><a:txBody><a:bodyPr/><a:p>${link()}</a:p></a:txBody><a:tcPr/></a:tc>`;
    const shapes = tableFrame({ id: 2, x: IN, y: IN, cols: [3 * IN], rows: [{ h: IN, cells: [cell] }] });
    const [s] = emitSlides(parseDeck(buildDeck({ slides: [{ shapes }] }))).slides;
    expect(JSON.stringify(s!.slide)).toMatch(/"underline":true/);
  });
});
