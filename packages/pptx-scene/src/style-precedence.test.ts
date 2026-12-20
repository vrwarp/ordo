/**
 * 0.16.0 N1 (pptweb findings): a placeholder's fill, outline and effects when its own element carries a `p:style`:
 * own `spPr`, then own style, then the inherited (layout, master) `spPr`. So a slide title with only a `p:style` draws
 * its style's box over a master title whose `spPr` says `a:noFill` and `a:ln/a:noFill`, as PowerPoint and LibreOffice
 * draw edge-cases#95. A style only on the layout keeps 0.15.0's order (every `spPr` first, then the nearest style):
 * the corpus has no such deck to show PowerPoint's rule, and LibreOffice 24 draws the master's noFill there too.
 * Off (`ParseOptions.ownStyleFirst: false`): 0.15.0's order for every shape.
 */
import { describe, expect, it } from 'vitest';
import { type ParseOptions, parseDeck } from './index.ts';
import type { ShapeElement } from './ir.ts';
import { body, buildDeck, type DeckSpec, para, run, scheme, solid, sp, themeXml } from './test-util.ts';

/** Office's matrix with an outer shadow on effect style 2 (the test theme's are all empty). */
const FMT =
  '<a:fmtScheme name="Office"><a:fillStyleLst><a:solidFill><a:schemeClr val="phClr"/></a:solidFill>' +
  '<a:solidFill><a:schemeClr val="phClr"><a:lumMod val="50000"/></a:schemeClr></a:solidFill>' +
  '<a:solidFill><a:schemeClr val="phClr"/></a:solidFill></a:fillStyleLst>' +
  '<a:lnStyleLst><a:ln w="6350"><a:solidFill><a:schemeClr val="phClr"/></a:solidFill></a:ln>' +
  '<a:ln w="12700"><a:solidFill><a:schemeClr val="phClr"/></a:solidFill></a:ln>' +
  '<a:ln w="38100"><a:solidFill><a:schemeClr val="phClr"/></a:solidFill></a:ln></a:lnStyleLst>' +
  '<a:effectStyleLst><a:effectStyle><a:effectLst/></a:effectStyle><a:effectStyle><a:effectLst>' +
  '<a:outerShdw blurRad="40000" dist="23000" dir="5400000"><a:srgbClr val="000000"><a:alpha val="35000"/></a:srgbClr></a:outerShdw>' +
  '</a:effectLst></a:effectStyle><a:effectStyle><a:effectLst/></a:effectStyle></a:effectStyleLst>' +
  '<a:bgFillStyleLst><a:solidFill><a:schemeClr val="phClr"/></a:solidFill>' +
  '<a:solidFill><a:schemeClr val="phClr"/></a:solidFill><a:solidFill><a:schemeClr val="phClr"/></a:solidFill></a:bgFillStyleLst></a:fmtScheme>';

/** The style edge-cases#95's slide titles carry: an accent1 box, a thick lt1 outline and a shadow. */
const STYLE =
  `<p:style><a:lnRef idx="3">${scheme('lt1')}</a:lnRef><a:fillRef idx="1">${scheme('accent1')}</a:fillRef>` +
  `<a:effectRef idx="2">${scheme('accent1')}</a:effectRef><a:fontRef idx="minor">${scheme('lt1')}</a:fontRef></p:style>`;

/** A master title that draws nothing: `a:noFill`, `a:ln/a:noFill` and an empty effect list. */
const MASTER_TITLE = sp({
  id: 2,
  ph: 'type="title"',
  x: 457_200,
  y: 274_638,
  cx: 8_229_600,
  cy: 1_143_000,
  fill: '<a:noFill/>',
  ln: '<a:ln><a:noFill/></a:ln><a:effectLst/>',
  txBody: body(para('')),
});

const TEXT = body(para(run('Title')));

function deck(o: { slide?: string; layout?: string; master?: string }): DeckSpec {
  return {
    theme: themeXml({ fmtScheme: FMT }),
    master: { shapes: o.master ?? MASTER_TITLE },
    layouts: [{ shapes: o.layout ?? sp({ id: 2, ph: 'type="title"', txBody: body(para('')) }) }],
    // A shape that is no placeholder with the same style: what the style draws on its own.
    slides: [
      {
        shapes:
          (o.slide ?? sp({ id: 2, ph: 'type="title"', style: STYLE, txBody: TEXT })) +
          sp({ id: 3, x: 0, y: 0, cx: 914_400, cy: 914_400, style: STYLE }),
      },
    ],
  };
}

function shapes(spec: DeckSpec, opts: ParseOptions = {}): [ShapeElement, ShapeElement] {
  const s = parseDeck(buildDeck(spec), opts).slides[0]!;
  expect(s.error).toBeUndefined();
  const [ph, ref] = s.elements as ShapeElement[];
  expect(ph?.kind).toBe('shape');
  expect(ref?.kind).toBe('shape');
  return [ph!, ref!];
}

describe("N1: a placeholder's own p:style against inherited spPr", () => {
  it("the slide's own style beats the master's noFill, ln noFill and empty effect list (switch on, the default)", () => {
    const [ph, ref] = shapes(deck({}));
    expect(ref.fill.kind).toBe('solid');
    expect(ref.line?.width).toBe(38_100);
    expect(ref.shadow).toBeDefined();
    expect(ph.fill).toEqual(ref.fill);
    expect(ph.line).toEqual(ref.line);
    expect(ph.shadow).toEqual(ref.shadow);
  });

  it('is the default: an explicit ownStyleFirst true gives the same', () => {
    expect(shapes(deck({}), { ownStyleFirst: true })).toEqual(shapes(deck({})));
  });

  it('switch off: 0.15.0, the master noFill wins (no box, no outline, no shadow)', () => {
    const [ph] = shapes(deck({}), { ownStyleFirst: false });
    expect(ph.fill).toEqual({ kind: 'none' });
    expect(ph.line).toBeUndefined();
    expect(ph.shadow).toBeUndefined();
  });

  it("the slide's own spPr still beats its own style (fill, outline colour, effects), both ways", () => {
    const own = sp({
      id: 2,
      ph: 'type="title"',
      fill: solid('FF0000'),
      ln: `<a:ln w="12700">${solid('00FF00')}</a:ln><a:effectLst/>`,
      style: STYLE,
      txBody: TEXT,
    });
    for (const ownStyleFirst of [true, false]) {
      const [ph] = shapes(deck({ slide: own }), { ownStyleFirst });
      expect(ph.fill).toMatchObject({ kind: 'solid', color: { r: 255, g: 0, b: 0 } });
      expect(ph.line).toMatchObject({
        width: 12_700,
        fill: { kind: 'solid', color: { r: 0, g: 255, b: 0 } },
      });
      expect(ph.shadow).toBeUndefined();
    }
  });

  it("an own a:ln that sets only a width keeps it, and takes its colour from the own style's line", () => {
    const own = sp({ id: 2, ph: 'type="title"', ln: '<a:ln w="25400"/>', style: STYLE, txBody: TEXT });
    const [ph, ref] = shapes(deck({ slide: own }));
    expect(ph.line).toEqual({ ...ref.line, width: 25_400 });
  });

  it("only the layout has the style: 0.15.0's order both ways, the master's noFill first", () => {
    const layoutStyled = sp({ id: 2, ph: 'type="title"', style: STYLE, txBody: body(para('')) });
    const plain = sp({ id: 2, ph: 'type="title"', txBody: TEXT });
    for (const ownStyleFirst of [true, false]) {
      const [ph] = shapes(deck({ slide: plain, layout: layoutStyled }), { ownStyleFirst });
      expect(ph.fill).toEqual({ kind: 'none' });
      expect(ph.line).toBeUndefined();
      expect(ph.shadow).toBeUndefined();
    }
    // With nothing inherited in the way, the layout's style still draws (as 0.15.0 drew it).
    const masterPlain = sp({
      id: 2,
      ph: 'type="title"',
      x: 457_200,
      y: 274_638,
      cx: 8_229_600,
      cy: 1_143_000,
    });
    for (const ownStyleFirst of [true, false]) {
      const [ph, ref] = shapes(deck({ slide: plain, layout: layoutStyled, master: masterPlain }), {
        ownStyleFirst,
      });
      expect(ph.fill).toEqual(ref.fill);
      expect(ph.line).toEqual(ref.line);
    }
    // The layout's own spPr fill beats the layout's style, both ways.
    const layoutFilled = sp({
      id: 2,
      ph: 'type="title"',
      fill: solid('0000FF'),
      style: STYLE,
      txBody: body(para('')),
    });
    for (const ownStyleFirst of [true, false]) {
      const [p] = shapes(deck({ slide: plain, layout: layoutFilled }), { ownStyleFirst });
      expect(p.fill).toMatchObject({ kind: 'solid', color: { r: 0, g: 0, b: 255 } });
    }
  });

  it("the slide's own style beats the layout's style", () => {
    const layoutStyled = sp({
      id: 2,
      ph: 'type="title"',
      style: STYLE.replace(scheme('accent1'), scheme('accent2')),
      txBody: body(para('')),
    });
    const [ph, ref] = shapes(deck({ layout: layoutStyled }));
    expect(ph.fill).toEqual(ref.fill);
  });

  it("a slide spPr fill beats the layout's style, both ways", () => {
    const layoutStyled = sp({ id: 2, ph: 'type="title"', style: STYLE, txBody: body(para('')) });
    const own = sp({ id: 2, ph: 'type="title"', fill: solid('FF0000'), txBody: TEXT });
    for (const ownStyleFirst of [true, false]) {
      const [ph] = shapes(deck({ slide: own, layout: layoutStyled }), { ownStyleFirst });
      expect(ph.fill).toMatchObject({ kind: 'solid', color: { r: 255, g: 0, b: 0 } });
    }
  });

  it("a style's idx 0 reference sets nothing at its level: the walk goes on to the inherited spPr, both ways", () => {
    const none =
      `<p:style><a:lnRef idx="0">${scheme('accent1')}</a:lnRef><a:fillRef idx="0">${scheme('accent1')}</a:fillRef>` +
      `<a:effectRef idx="0">${scheme('accent1')}</a:effectRef><a:fontRef idx="minor"/></p:style>`;
    const masterDrawn = sp({
      id: 2,
      ph: 'type="title"',
      fill: solid('FF0000'),
      ln: `<a:ln w="12700">${solid('00FF00')}</a:ln>`,
      txBody: body(para('')),
    });
    const own = sp({ id: 2, ph: 'type="title"', style: none, txBody: TEXT });
    for (const ownStyleFirst of [true, false]) {
      const [ph] = shapes(deck({ slide: own, master: masterDrawn }), { ownStyleFirst });
      expect(ph.fill).toMatchObject({ kind: 'solid', color: { r: 255, g: 0, b: 0 } });
      expect(ph.line).toMatchObject({ width: 12_700 });
    }
  });

  it('a style only on the master, or a shape that is no placeholder, reads the same both ways', () => {
    const masterStyled = sp({
      id: 2,
      ph: 'type="title"',
      x: 457_200,
      y: 274_638,
      cx: 8_229_600,
      cy: 1_143_000,
      style: STYLE,
      txBody: body(para('')),
    });
    const plain = sp({ id: 2, ph: 'type="title"', txBody: TEXT });
    expect(shapes(deck({ slide: plain, master: masterStyled }), { ownStyleFirst: false })).toEqual(
      shapes(deck({ slide: plain, master: masterStyled }), { ownStyleFirst: true }),
    );
    const [, refOn] = shapes(deck({}), { ownStyleFirst: true });
    const [, refOff] = shapes(deck({}), { ownStyleFirst: false });
    expect(refOn).toEqual(refOff);
  });
});
