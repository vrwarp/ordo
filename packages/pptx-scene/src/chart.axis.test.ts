/**
 * N7 check (`CHART_AXIS_READ_ON`, `@ordo/domain` fx016.ts, injected as `ParseOptions.chartAxisRead`): the converter
 * reads a value axis's own major unit (`c:majorUnit`) and where it crosses the category axis (`c:crosses`) into
 * `ChartAxis.major` / `crosses`, which the chart drawer lays out by (PowerPoint's
 * steps; a reversed category axis's value axis on the far side unless it crosses at the maximum). Off: neither is
 * read, as before. Synthetic parts only.
 */
import { CHART_AXIS_READ_ON } from '@ordo/domain/fx016.ts';
import { describe, expect, it } from 'vitest';
import { parseDeck } from './index.ts';
import type { ChartElement } from './ir.ts';
import { buildDeck, CHART_CONTENT_TYPE, chartFrame, NS_A, NS_R, withPart } from './test-util.ts';
import {
  converterVersion,
  VERSION_BIT_CHART_AXIS_READ,
  VERSION_BIT_CHART_LINE_STYLE,
  VERSION_BIT_SHEETS,
  VERSION_BIT_TABLE_VERT,
} from './version.ts';

const EMU = 914_400;
const NS_C = 'http://schemas.openxmlformats.org/drawingml/2006/chart';

const series =
  '<c:ser><c:idx val="0"/><c:order val="0"/><c:tx><c:v>S</c:v></c:tx>' +
  '<c:val><c:numLit><c:formatCode>General</c:formatCode><c:ptCount val="2"/>' +
  '<c:pt idx="0"><c:v>1</c:v></c:pt><c:pt idx="1"><c:v>3</c:v></c:pt></c:numLit></c:val></c:ser>';
const chartPart = (valExtra: string, catExtra = '') =>
  `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\n<c:chartSpace xmlns:c="${NS_C}" xmlns:a="${NS_A}" xmlns:r="${NS_R}">` +
  '<c:chart><c:plotArea><c:layout/><c:barChart><c:barDir val="bar"/><c:grouping val="clustered"/>' +
  `${series}<c:axId val="1"/><c:axId val="2"/></c:barChart>` +
  '<c:catAx><c:axId val="1"/><c:scaling><c:orientation val="maxMin"/></c:scaling><c:delete val="0"/><c:axPos val="l"/>' +
  `<c:crossAx val="2"/>${catExtra}</c:catAx>` +
  '<c:valAx><c:axId val="2"/><c:scaling><c:orientation val="minMax"/></c:scaling><c:delete val="0"/><c:axPos val="b"/>' +
  `<c:crossAx val="1"/>${valExtra}</c:valAx></c:plotArea></c:chart></c:chartSpace>`;

function read(valExtra: string, on?: boolean, catExtra = ''): ChartElement {
  const parts = buildDeck({
    slides: [
      {
        rels: [{ id: 'rId3', type: 'chart', target: '../charts/chart1.xml' }],
        shapes: chartFrame({ id: 4, x: 2 * EMU, y: EMU, cx: 8 * EMU, cy: 5 * EMU, rId: 'rId3' }),
      },
    ],
  });
  const deck = withPart(parts, 'ppt/charts/chart1.xml', chartPart(valExtra, catExtra), CHART_CONTENT_TYPE);
  // The switch by itself: `CHART_PPT_ON` reads more of an axis (`chart.ppt.test.ts`).
  const opts = { charts: true, chartPpt: false, ...(on === undefined ? {} : { chartAxisRead: on }) };
  return parseDeck(deck, opts).slides[0]!.elements[0] as ChartElement;
}
const valAxis = (e: ChartElement) => e.data.axes!.find((a) => a.kind === 'val')!;

describe("N7 check: a value axis's own unit and crossing (CHART_AXIS_READ_ON)", () => {
  it('is on by default (a fix)', () => {
    expect(CHART_AXIS_READ_ON).toBe(true);
    expect(
      valAxis(read('<c:crosses val="max"/><c:crossBetween val="between"/><c:majorUnit val="0.5"/>')).major,
    ).toBe(0.5);
  });

  it('reads c:majorUnit and c:crosses; c:crossesAt (a value the drawer does not lay out by) is not read', () => {
    const a = valAxis(
      read('<c:crosses val="max"/><c:crossBetween val="between"/><c:majorUnit val="0.5"/>', true),
    );
    expect(a.major).toBe(0.5);
    expect(a.crosses).toBe('max');
    const b = valAxis(read('<c:crossesAt val="2"/><c:majorUnit val="20"/>', true));
    expect(b.major).toBe(20);
    expect(b.crossesAt).toBeUndefined();
    expect(b.crosses).toBeUndefined();
    // autoZero, the default, is not written.
    expect(valAxis(read('<c:crosses val="autoZero"/>', true)).crosses).toBeUndefined();
  });

  it('a unit that is not a positive finite number, or a crossing it does not know, is not read', () => {
    for (const u of ['0', '-1', 'x', 'NaN', 'Infinity', '1e999'])
      expect(valAxis(read(`<c:majorUnit val="${u}"/>`, true)).major, u).toBeUndefined();
    expect(valAxis(read('<c:crosses val="middle"/>', true)).crosses).toBeUndefined();
  });

  it('off: neither is read, the axes as before', () => {
    const v = '<c:crosses val="max"/><c:crossBetween val="between"/><c:majorUnit val="0.5"/>';
    const off = read(v, false);
    expect(valAxis(off).major).toBeUndefined();
    expect(valAxis(off).crosses).toBeUndefined();
    expect(off.data).toEqual(read('', false).data);
    expect(off.data).toEqual(read('', true).data);
  });
});

describe('N7 check: the converter version bit of the axis read', () => {
  const base = {
    wordart: true,
    songTools: true,
    pictureFx: true,
    pictureShadow: true,
    charts: true,
    tableVert: false,
    sheets: false,
    chartLineStyle: true,
  };
  it('off (or absent) keeps the version; on adds its own bit, one no other switch takes', () => {
    expect(converterVersion({ ...base, chartAxisRead: false })).toBe(converterVersion(base));
    expect(converterVersion({ ...base, chartAxisRead: true }) - converterVersion(base)).toBe(
      VERSION_BIT_CHART_AXIS_READ,
    );
    for (const taken of [1, 2, 4, 8, 16, 32, 64, 128, 256, 512, 1024, 2048])
      expect(VERSION_BIT_CHART_AXIS_READ, `bit ${taken}`).not.toBe(taken);
    for (const other of [VERSION_BIT_TABLE_VERT, VERSION_BIT_SHEETS, VERSION_BIT_CHART_LINE_STYLE])
      expect(VERSION_BIT_CHART_AXIS_READ).not.toBe(other);
    expect(VERSION_BIT_CHART_AXIS_READ).toBe(8192);
  });
});
