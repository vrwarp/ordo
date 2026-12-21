/**
 * N7 (d) (`CHART_LINE_STYLE_ON`, `@ordo/domain` fx016.ts, injected as `ParseOptions.chartLineStyle`): a line series
 * without its own line width is drawn at its chart style's width, as PowerPoint and LibreOffice draw it: the theme's
 * subtle line (`a:lnStyleLst`'s first, 0.75 pt in Office's themes) times 3 for styles 1-8 (the default style 2: the
 * 2.25 pt read before), 5 for 9-24 and 33-48, 7 for 25-32 (LibreOffice `oox` `objectformatter.cxx`
 * `spLinearSeriesLines`). PowerPoint for the web draws edge-cases#53/3 and #54/4 (style 18, no `a:ln`) about 5 px wide
 * at 960 px a 720 pt slide: 3.75 pt. Off: 2.25 pt for every style, as before. Synthetic parts only.
 */
import { CHART_LINE_STYLE_ON } from '@ordo/domain/fx016.ts';
import { describe, expect, it } from 'vitest';
import { parseDeck } from './index.ts';
import type { ChartElement } from './ir.ts';
import { buildDeck, CHART_CONTENT_TYPE, chartFrame, NS_A, NS_R, themeXml, withPart } from './test-util.ts';
import {
  converterVersion,
  VERSION_BIT_CHART_LINE_STYLE,
  VERSION_BIT_SHEETS,
  VERSION_BIT_TABLE_VERT,
} from './version.ts';

const EMU = 914_400;
const NS_C = 'http://schemas.openxmlformats.org/drawingml/2006/chart';
const NS_MC = 'http://schemas.openxmlformats.org/markup-compatibility/2006';
const NS_C14 = 'http://schemas.microsoft.com/office/drawing/2007/8/2/chart';

const lnStyles = (subtle: number) =>
  '<a:fmtScheme name="T"><a:fillStyleLst><a:solidFill><a:schemeClr val="phClr"/></a:solidFill>' +
  '<a:solidFill><a:schemeClr val="phClr"/></a:solidFill><a:solidFill><a:schemeClr val="phClr"/></a:solidFill></a:fillStyleLst>' +
  `<a:lnStyleLst><a:ln w="${subtle}"><a:solidFill><a:schemeClr val="phClr"/></a:solidFill></a:ln>` +
  '<a:ln w="25400"><a:solidFill><a:schemeClr val="phClr"/></a:solidFill></a:ln>' +
  '<a:ln w="38100"><a:solidFill><a:schemeClr val="phClr"/></a:solidFill></a:ln></a:lnStyleLst>' +
  '<a:effectStyleLst><a:effectStyle><a:effectLst/></a:effectStyle><a:effectStyle><a:effectLst/></a:effectStyle>' +
  '<a:effectStyle><a:effectLst/></a:effectStyle></a:effectStyleLst><a:bgFillStyleLst><a:solidFill><a:schemeClr val="phClr"/></a:solidFill>' +
  '<a:solidFill><a:schemeClr val="phClr"/></a:solidFill><a:solidFill><a:schemeClr val="phClr"/></a:solidFill></a:bgFillStyleLst></a:fmtScheme>';

/** The chart style as Office writes it: c14:style 100+n in the Choice, c:style n in the Fallback. */
const officeStyle = (n: number) =>
  `<mc:AlternateContent xmlns:mc="${NS_MC}"><mc:Choice Requires="c14" xmlns:c14="${NS_C14}"><c14:style val="${100 + n}"/></mc:Choice>` +
  `<mc:Fallback><c:style val="${n}"/></mc:Fallback></mc:AlternateContent>`;

const series = (ln = '') =>
  `<c:ser><c:idx val="0"/><c:order val="0"/><c:tx><c:strRef><c:f>S!$B$1</c:f><c:strCache><c:ptCount val="1"/><c:pt idx="0"><c:v>S</c:v></c:pt></c:strCache></c:strRef></c:tx>` +
  `${ln ? `<c:spPr>${ln}</c:spPr>` : ''}<c:marker><c:symbol val="none"/></c:marker>` +
  '<c:val><c:numRef><c:f>S!$B$2</c:f><c:numCache><c:formatCode>General</c:formatCode><c:ptCount val="2"/>' +
  '<c:pt idx="0"><c:v>1</c:v></c:pt><c:pt idx="1"><c:v>3</c:v></c:pt></c:numCache></c:numRef></c:val></c:ser>';
const axes =
  '<c:catAx><c:axId val="1"/><c:scaling><c:orientation val="minMax"/></c:scaling><c:delete val="0"/><c:axPos val="b"/><c:crossAx val="2"/></c:catAx>' +
  '<c:valAx><c:axId val="2"/><c:scaling><c:orientation val="minMax"/></c:scaling><c:delete val="0"/><c:axPos val="l"/><c:crossAx val="1"/></c:valAx>';
const chartPart = (style: string, ser: string, kind = 'lineChart') =>
  `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\n<c:chartSpace xmlns:c="${NS_C}" xmlns:a="${NS_A}" xmlns:r="${NS_R}">` +
  `${style}<c:chart><c:plotArea><c:layout/><c:${kind}>${kind === 'barChart' ? '<c:barDir val="col"/>' : ''}<c:grouping val="${kind === 'barChart' ? 'clustered' : 'standard'}"/>${ser}<c:axId val="1"/><c:axId val="2"/></c:${kind}>${axes}</c:plotArea></c:chart></c:chartSpace>`;

function read(o: {
  style?: string;
  ser?: string;
  subtle?: number;
  kind?: string;
  on?: boolean;
}): ChartElement {
  const parts = buildDeck({
    theme: themeXml({ fmtScheme: lnStyles(o.subtle ?? 9525) }),
    slides: [
      {
        rels: [{ id: 'rId3', type: 'chart', target: '../charts/chart1.xml' }],
        shapes: chartFrame({ id: 4, x: 2 * EMU, y: EMU, cx: 8 * EMU, cy: 5 * EMU, rId: 'rId3' }),
      },
    ],
  });
  const deck = withPart(
    parts,
    'ppt/charts/chart1.xml',
    chartPart(o.style ?? '', o.ser ?? series(), o.kind),
    CHART_CONTENT_TYPE,
  );
  const opts = { charts: true, ...(o.on === undefined ? {} : { chartLineStyle: o.on }) };
  return parseDeck(deck, opts).slides[0]!.elements[0] as ChartElement;
}
/** The width of the first series' line in points. */
const widthPt = (e: ChartElement) => {
  const s = e.data.groups[0]!.series[0]!;
  return e.data.lines[s.line!]!.width / e.data.unit;
};

describe('N7 (d): a line series at its chart style width (CHART_LINE_STYLE_ON)', () => {
  it('is on by default (a fix)', () => {
    expect(CHART_LINE_STYLE_ON).toBe(true);
    expect(widthPt(read({ style: officeStyle(18) }))).toBeCloseTo(3.75, 9);
  });

  it('style 18 (Office writes it in the Fallback): 0.75 pt x 5 = 3.75 pt', () => {
    expect(widthPt(read({ style: officeStyle(18), on: true }))).toBeCloseTo(3.75, 9);
    expect(widthPt(read({ style: '<c:style val="18"/>', on: true }))).toBeCloseTo(3.75, 9);
  });

  it('the rows of the style table: 1-8 x3, 9-24 x5, 25-32 x7, 33-48 x5', () => {
    for (const [n, pt] of [
      [1, 2.25],
      [2, 2.25],
      [8, 2.25],
      [9, 3.75],
      [24, 3.75],
      [25, 5.25],
      [32, 5.25],
      [33, 3.75],
      [48, 3.75],
    ] as const)
      expect(widthPt(read({ style: officeStyle(n), on: true })), `style ${n}`).toBeCloseTo(pt, 9);
  });

  it('no style is style 2 (2.25 pt, as before); an odd style is too', () => {
    expect(widthPt(read({ on: true }))).toBeCloseTo(2.25, 9);
    expect(widthPt(read({ style: '<c:style val="99"/>', on: true }))).toBeCloseTo(2.25, 9);
    expect(widthPt(read({ style: '<c:style val="x"/>', on: true }))).toBeCloseTo(2.25, 9);
  });

  it("on a fixed 0.75 pt base, whatever the theme's subtle line (Office 2013 and later themes: 0.5 pt)", () => {
    // No PowerPoint picture shows the width scaling with the theme's line (every corpus chart deck's theme has a
    // 0.75 pt subtle line), so a modern theme keeps the default style's 2.25 pt of before.
    for (const subtle of [6350, 9525, 12700, 38100]) {
      expect(widthPt(read({ style: officeStyle(2), subtle, on: true })), `${subtle}`).toBeCloseTo(2.25, 9);
      expect(widthPt(read({ subtle, on: true })), `${subtle}`).toBeCloseTo(2.25, 9);
      expect(widthPt(read({ style: officeStyle(18), subtle, on: true })), `${subtle}`).toBeCloseTo(3.75, 9);
      expect(widthPt(read({ style: officeStyle(26), subtle, on: true })), `${subtle}`).toBeCloseTo(5.25, 9);
    }
  });

  it("a series' own width wins", () => {
    const ser = series('<a:ln w="12700"><a:solidFill><a:srgbClr val="FF0000"/></a:solidFill></a:ln>');
    expect(widthPt(read({ style: officeStyle(18), ser, on: true }))).toBeCloseTo(1, 9);
  });

  it('off: 2.25 pt whatever the style or theme, as before', () => {
    for (const style of [officeStyle(18), officeStyle(26), ''])
      for (const subtle of [6350, 9525])
        expect(widthPt(read({ style, subtle, on: false }))).toBeCloseTo(2.25, 9);
  });

  it('bars are not touched', () => {
    const on = read({ style: officeStyle(18), kind: 'barChart', on: true });
    const off = read({ style: officeStyle(18), kind: 'barChart', on: false });
    expect(on.data).toEqual(off.data);
  });
});

describe('N7 (d): the converter version bit', () => {
  const base = {
    wordart: true,
    songTools: true,
    pictureFx: true,
    pictureShadow: true,
    charts: true,
    tableVert: false,
    sheets: false,
  };
  it('off (or absent) keeps the version of before; on adds its own bit', () => {
    expect(converterVersion({ ...base, chartLineStyle: false })).toBe(converterVersion(base));
    expect(converterVersion({ ...base, chartLineStyle: true }) - converterVersion(base)).toBe(
      VERSION_BIT_CHART_LINE_STYLE,
    );
    expect(VERSION_BIT_CHART_LINE_STYLE).not.toBe(VERSION_BIT_TABLE_VERT);
    expect(VERSION_BIT_CHART_LINE_STYLE).not.toBe(VERSION_BIT_SHEETS);
  });

  it('takes a bit no other 0.16.0 track takes (the importer track holds 128 to 2048), so a merge cannot share it', () => {
    // The importer track's (d/imp) bits: own style first 128, placeholder text 256, background fill window 512,
    // symbol runs 1024, svg pictures 2048. Two switches on one bit would give two converters one version, and a
    // Re-import would never be offered between them (clientScene's version compare).
    for (const taken of [1, 2, 4, 8, 16, 32, 64, 128, 256, 512, 1024, 2048])
      expect(VERSION_BIT_CHART_LINE_STYLE, `bit ${taken}`).not.toBe(taken);
    expect(VERSION_BIT_CHART_LINE_STYLE).toBe(4096);
  });
});
