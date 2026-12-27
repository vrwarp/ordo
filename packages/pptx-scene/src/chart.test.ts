import { ChartData, type ShapeObject } from '@ordo/domain';
import { describe, expect, it } from 'vitest';
import { CHART_READ_LIMITS } from './chart.ts';
import { ALL_M9_FIELDS } from './emit-ctx.ts';
import { convertDeck, parseDeck } from './index.ts';
import type { ChartElement } from './ir.ts';
import { buildDeck, CHART_CONTENT_TYPE, chartFrame, chartXml, NS_A, NS_R, withPart } from './test-util.ts';

/*
 * Track K (spec-K D5): a chart frame read from its chart part's cache (`readChart`) into `ShapeObject.chart` over the
 * legacy chart-area rect (`emitChart`), while charts are on (`ParseOptions.charts`, default `CHART_ON`, injected here
 * both ways) and the import writes 'chart'. A chart it cannot read stays residual, as every chart did in 0.14.0.
 */
const EMU = 914_400;
const NS_C = 'http://schemas.openxmlformats.org/drawingml/2006/chart';

function deckOf(xml: string, rId = 'rId3') {
  const parts = buildDeck({
    slides: [
      {
        rels: [{ id: rId, type: 'chart', target: '../charts/chart1.xml' }],
        shapes: chartFrame({ id: 4, x: 2 * EMU, y: EMU, cx: 8 * EMU, cy: 5 * EMU, rId }),
      },
    ],
  });
  return withPart(parts, 'ppt/charts/chart1.xml', xml, CHART_CONTENT_TYPE);
}
const element = (xml: string, charts = true, chartPpt?: boolean) =>
  parseDeck(deckOf(xml), { charts, ...(chartPpt === undefined ? {} : { chartPpt }) }).slides[0]!.elements[0]!;
const chartOf = (xml: string, charts = true, m9Writes = ALL_M9_FIELDS) =>
  convertDeck(deckOf(xml), { charts, m9Writes }).slides[0]!.slide.objects.find(
    (o): o is ShapeObject => o.type === 'shape' && !!o.chart,
  );

const pts = (vals: (string | number)[]) =>
  `<c:ptCount val="${vals.length}"/>${vals.map((v, i) => `<c:pt idx="${i}"><c:v>${v}</c:v></c:pt>`).join('')}`;
const ser = (o: {
  name?: string;
  cats?: string[];
  vals: number[];
  color?: string;
  extra?: string;
  idx?: number;
}) =>
  `<c:ser><c:idx val="${o.idx ?? 0}"/><c:order val="${o.idx ?? 0}"/>` +
  (o.name
    ? `<c:tx><c:strRef><c:f>S!$B$1</c:f><c:strCache>${pts([o.name])}</c:strCache></c:strRef></c:tx>`
    : '') +
  (o.color ? `<c:spPr><a:solidFill><a:srgbClr val="${o.color}"/></a:solidFill></c:spPr>` : '') +
  (o.extra ?? '') +
  (o.cats
    ? `<c:cat><c:strRef><c:f>S!$A$2</c:f><c:strCache>${pts(o.cats)}</c:strCache></c:strRef></c:cat>`
    : '') +
  `<c:val><c:numRef><c:f>S!$B$2</c:f><c:numCache><c:formatCode>#,##0</c:formatCode>${pts(o.vals)}</c:numCache></c:numRef></c:val></c:ser>`;
const space = (plot: string, chart = '', txPr = '') =>
  `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\n<c:chartSpace xmlns:c="${NS_C}" xmlns:a="${NS_A}" xmlns:r="${NS_R}">` +
  `<c:chart>${chart}<c:plotArea><c:layout/>${plot}</c:plotArea><c:plotVisOnly val="1"/></c:chart>${txPr}</c:chartSpace>`;
const axes =
  '<c:catAx><c:axId val="1"/><c:scaling><c:orientation val="minMax"/></c:scaling><c:delete val="0"/><c:axPos val="b"/><c:crossAx val="2"/></c:catAx>' +
  '<c:valAx><c:axId val="2"/><c:scaling><c:orientation val="minMax"/><c:max val="10"/><c:min val="0"/></c:scaling><c:delete val="0"/><c:axPos val="l"/><c:majorGridlines/><c:numFmt formatCode="0" sourceLinked="0"/><c:crossAx val="1"/></c:valAx>';

describe('readChart (track K)', () => {
  it('reads the fixture column chart: categories, values, colour, gap; native', () => {
    const e = element(chartXml([3, 5, 2], 'C00000')) as ChartElement;
    expect(e.kind).toBe('chart');
    expect(e.support).toBe('native');
    expect(e.part).toBe('ppt/charts/chart1.xml');
    expect(e.data.categories).toEqual(['A', 'B', 'C']);
    const g = e.data.groups[0]!;
    expect(g).toMatchObject({ kind: 'bar', dir: 'col', grouping: 'clustered', gap: 80 });
    expect(g.series[0]!.values).toEqual([3, 5, 2]);
    expect(e.data.fills[g.series[0]!.fill!]!.color).toEqual({ r: 192, g: 0, b: 0, a: 1 });
    // Both axes deleted in the fixture.
    expect(e.data.axes?.every((a) => a.hidden)).toBe(true);
    expect(e.cells).toBe(3);
  });

  it('reads series names, two series, stacking, a title, a legend, data labels and the value axis', () => {
    const plot =
      `<c:barChart><c:barDir val="bar"/><c:grouping val="stacked"/><c:varyColors val="0"/>` +
      ser({ name: 'Adults', cats: ['Jan', 'Feb'], vals: [4, 6], color: '1F77B4' }) +
      ser({ idx: 1, name: 'Children', cats: ['Jan', 'Feb'], vals: [2, 3] }) +
      `<c:dLbls><c:showLegendKey val="0"/><c:showVal val="1"/><c:showCatName val="0"/><c:showSerName val="0"/><c:showPercent val="0"/></c:dLbls>` +
      `<c:overlap val="100"/><c:axId val="1"/><c:axId val="2"/></c:barChart>${axes}`;
    const title =
      '<c:title><c:tx><c:rich><a:bodyPr/><a:p><a:r><a:rPr sz="2400" b="1"/><a:t>Attendance</a:t></a:r></a:p></c:rich></c:tx><c:overlay val="0"/></c:title><c:autoTitleDeleted val="0"/>';
    const e = element(
      space(plot, title).replace('</c:plotArea>', '</c:plotArea><c:legend><c:legendPos val="b"/></c:legend>'),
    ) as ChartElement;
    const g = e.data.groups[0]!;
    expect(g).toMatchObject({ kind: 'bar', dir: 'bar', grouping: 'stacked', overlap: 100 });
    expect(g.series.map((s) => s.name)).toEqual(['Adults', 'Children']);
    expect(g.labels?.show).toEqual(['value']);
    // The second series takes the theme's second accent (PowerPoint's default cycle).
    expect(e.data.fills[g.series[1]!.fill!]!.color).toEqual({ r: 0xed, g: 0x7d, b: 0x31, a: 1 });
    expect(e.data.title?.text).toBe('Attendance');
    expect(e.data.texts[e.data.title!.style]!.fontWeight).toBe(700);
    // 24 pt at 2 px a point.
    expect(e.data.texts[e.data.title!.style]!.fontSizePx).toBeCloseTo(48, 3);
    expect(e.data.legend).toMatchObject({ pos: 'b' });
    const val = e.data.axes!.find((a) => a.kind === 'val')!;
    expect(val).toMatchObject({ min: 0, max: 10 });
    expect(val.hidden).toBeUndefined();
    expect(val.grid).toBeDefined();
    expect(e.data.fmts![val.fmt!]).toBe('0');
  });

  it('reads a pie with its point colours and a doughnut hole; a line with markers', () => {
    const dpt =
      '<c:dPt><c:idx val="1"/><c:spPr><a:solidFill><a:srgbClr val="00FF00"/></a:solidFill></c:spPr></c:dPt>';
    const pie = element(
      space(
        `<c:pieChart><c:varyColors val="1"/>${ser({ cats: ['x', 'y', 'z'], vals: [1, 2, 3], extra: dpt })}<c:firstSliceAng val="90"/></c:pieChart>`,
      ),
    ) as ChartElement;
    const pg = pie.data.groups[0]!;
    expect(pg).toMatchObject({ kind: 'pie', vary: true, firstAngle: 90 });
    const own = pg.series[0]!.points!.find((p) => p[0] === 1)![1].fill!;
    expect(pie.data.fills[own]!.color).toEqual({ r: 0, g: 255, b: 0, a: 1 });
    const ring = element(
      space(
        `<c:doughnutChart><c:varyColors val="1"/>${ser({ vals: [1, 3] })}<c:holeSize val="60"/></c:doughnutChart>`,
      ),
    ) as ChartElement;
    expect(ring.data.groups[0]).toMatchObject({ kind: 'doughnut', hole: 60 });
    const line = element(
      space(
        `<c:lineChart><c:grouping val="standard"/>${ser({ cats: ['a', 'b'], vals: [1, 2], extra: '<c:marker><c:symbol val="circle"/><c:size val="7"/></c:marker>' })}<c:marker val="1"/><c:axId val="1"/><c:axId val="2"/></c:lineChart>${axes}`,
      ),
    ) as ChartElement;
    const ls = line.data.groups[0]!.series[0]!;
    expect(line.data.groups[0]!.kind).toBe('line');
    expect(ls.marker).toMatchObject({ symbol: 'circle', size: 7 });
    expect(line.data.lines[ls.line!]!.width).toBeGreaterThan(0);
  });

  it('writes one chart shape over the legacy chart-area rect, origin role chart, not locked', () => {
    const o = chartOf(chartXml())!;
    expect(o).toMatchObject({
      type: 'shape',
      shape: 'rect',
      origin: { src: 'pptx', role: 'chart', shapeId: 4 },
    });
    expect(o.locked).toBeUndefined();
    // 2 in, 1 in, 8 x 5 in at 144 px an inch.
    expect(o.box).toMatchObject({ x: 288, y: 144, w: 1152, h: 720 });
    expect(o.chart!.groups[0]!.series[0]!.values).toEqual([3, 5, 2]);
    // What is stored is valid for the schema (an invalid chart would be dropped by `.catch` on storage).
    expect(ChartData.safeParse(o.chart).success).toBe(true);
  });

  it('off: a chart frame stays residual and nothing is written, as 0.14.0', () => {
    expect(element(chartXml(), false).kind).toBe('residual');
    expect(chartOf(chartXml(), false)).toBeUndefined();
    // Without 'chart' in the import's fields too.
    const fields = new Set([...ALL_M9_FIELDS].filter((f) => f !== 'chart'));
    expect(chartOf(chartXml(), true, fields)).toBeUndefined();
    expect(
      parseDeck(deckOf(chartXml()), { charts: true, m9Writes: fields }).slides[0]!.elements[0]!.kind,
    ).toBe('residual');
  });

  it('leaves what it cannot read to the art: no cache, a missing or broken part; and 3-D, scatter, combos with CHART_PPT_ON off', () => {
    const bar = `<c:barChart><c:barDir val="col"/>${ser({ vals: [1] })}</c:barChart>`;
    for (const xml of [
      space(`<c:bar3DChart><c:barDir val="col"/>${ser({ vals: [1] })}</c:bar3DChart>`),
      space(`<c:scatterChart>${ser({ vals: [1] })}</c:scatterChart>`),
      space(bar + `<c:lineChart>${ser({ vals: [1] })}</c:lineChart>`),
      space(
        '<c:barChart><c:barDir val="col"/><c:ser><c:idx val="0"/><c:val><c:numRef><c:f>S!$B$2</c:f></c:numRef></c:val></c:ser></c:barChart>',
      ),
      space(bar).replace('<c:plotArea>', '<c:view3D/><c:plotArea>'),
      '<c:chartSpace',
      space('<c:barChart><c:barDir val="col"/></c:barChart>'),
    ])
      expect(element(xml, true, false).kind, xml.slice(-160)).toBe('residual');
    for (const xml of [
      space(
        '<c:barChart><c:barDir val="col"/><c:ser><c:idx val="0"/><c:val><c:numRef><c:f>S!$B$2</c:f></c:numRef></c:val></c:ser></c:barChart>',
      ),
      '<c:chartSpace',
      space('<c:barChart><c:barDir val="col"/></c:barChart>'),
    ])
      expect(element(xml).kind, xml.slice(-160)).toBe('residual');
    // A frame whose relationship names no part.
    const parts = buildDeck({
      slides: [{ shapes: chartFrame({ id: 4, x: 0, y: 0, cx: EMU, cy: EMU, rId: 'rId9' }) }],
    });
    expect(parseDeck(parts, { charts: true }).slides[0]!.elements[0]!.kind).toBe('residual');
  });

  it('bounds hostile caches: series, points, labels, sizes', () => {
    const many = Array.from({ length: CHART_READ_LIMITS.series + 5 }, (_, i) =>
      ser({ idx: i, vals: [1, 2] }),
    ).join('');
    const e = element(space(`<c:barChart><c:barDir val="col"/>${many}</c:barChart>`)) as ChartElement;
    expect(e.kind).toBe('chart');
    expect(e.data.groups[0]!.series.length).toBe(CHART_READ_LIMITS.series);
    const long = element(
      space(
        `<c:barChart><c:barDir val="col"/>${ser({ vals: Array(CHART_READ_LIMITS.points + 50).fill(1), cats: ['x'.repeat(400)] })}</c:barChart>`,
      ),
    ) as ChartElement;
    expect(long.data.groups[0]!.series[0]!.values.length).toBe(CHART_READ_LIMITS.points);
    expect(long.data.categories![0]!.length).toBeLessThanOrEqual(255);
    const wild = element(
      space(
        `<c:barChart><c:barDir val="col"/>${ser({ vals: [1e308 * 10, -5] as number[] }).replace('<c:v>Infinity</c:v>', '<c:v>1e999</c:v>')}<c:gapWidth val="99999"/><c:overlap val="-999"/></c:barChart>`,
        '',
        '<c:txPr><a:bodyPr/><a:p><a:pPr><a:defRPr sz="999999"/></a:pPr></a:p></c:txPr>',
      ),
    ) as ChartElement;
    expect(wild.kind).toBe('chart');
    const g = wild.data.groups[0]!;
    expect(g.gap).toBeLessThanOrEqual(500);
    expect(g.overlap).toBeGreaterThanOrEqual(-100);
    expect(g.series[0]!.values[0]).toBeNull();
    expect(wild.data.texts[0]!.fontSizePx).toBeLessThanOrEqual(1000);
  });
});

describe('readChart says when it cut a cache (review finding correct-K-readChart-silent-truncation-native)', () => {
  it('a series past CHART_READ_LIMITS.points is read approx with a reason, never native', () => {
    const vals = Array.from({ length: 600 }, (_, i) => i + 1);
    const e = element(
      space(
        `<c:lineChart><c:grouping val="standard"/>${ser({ vals, cats: vals.map(String) })}</c:lineChart>${axes}`,
      ),
    ) as ChartElement;
    expect(e.kind).toBe('chart');
    expect(e.data.groups[0]!.series[0]!.values.length).toBe(CHART_READ_LIMITS.points);
    expect(e.support).toBe('approx');
    expect(e.reasons).toContain('chart:cut');
  });

  it('series past CHART_READ_LIMITS.series are read approx with a reason', () => {
    const many = Array.from({ length: CHART_READ_LIMITS.series + 1 }, (_, i) =>
      ser({ idx: i, vals: [1] }),
    ).join('');
    const e = element(space(`<c:barChart><c:barDir val="col"/>${many}</c:barChart>${axes}`)) as ChartElement;
    expect(e.kind).toBe('chart');
    expect(e.data.groups[0]!.series.length).toBe(CHART_READ_LIMITS.series);
    expect(e.support).toBe('approx');
    expect(e.reasons).toContain('chart:cut');
  });

  it('a chart read whole stays native', () => {
    const many = Array.from({ length: CHART_READ_LIMITS.series }, (_, i) => ser({ idx: i, vals: [1] })).join(
      '',
    );
    const e = element(space(`<c:barChart><c:barDir val="col"/>${many}</c:barChart>${axes}`)) as ChartElement;
    expect(e.support).toBe('native');
    const vals = Array.from({ length: CHART_READ_LIMITS.points }, (_, i) => i + 1);
    const l = element(
      space(
        `<c:lineChart><c:grouping val="standard"/>${ser({ vals, cats: vals.map(String) })}</c:lineChart>${axes}`,
      ),
    ) as ChartElement;
    expect(l.support).toBe('native');
  });
});

describe('readChart within one draw turn (review finding K-chart-draw-unbudgeted-on-GO-turn)', () => {
  const bars = (series: number, points: number, labels = false) =>
    space(
      `<c:barChart><c:barDir val="col"/><c:grouping val="clustered"/>${Array.from(
        { length: series },
        (_, i) => ser({ idx: i, vals: Array.from({ length: points }, (_, j) => j + 1) }),
      ).join('')}${labels ? '<c:dLbls><c:showVal val="1"/></c:dLbls>' : ''}</c:barChart>${axes}`,
    );

  it('leaves a chart past CHART_DRAW_COST to the art (one picture), as 0.14.0 drew every chart', () => {
    // 16 series x 64 points with value labels: 2,048 units, inside the read caps (1,024 cells).
    expect(element(bars(16, 64, true)).kind).toBe('residual');
    expect(element(bars(4, 512)).kind).toBe('residual');
    // Within it: read natively.
    expect(element(bars(8, 64, true)).kind).toBe('chart');
  });

  it("keeps a slide's charts within CHART_SLIDE_COST together, in z-order; the rest stay the art", () => {
    const n = 4;
    const parts = buildDeck({
      slides: [
        {
          rels: Array.from({ length: n }, (_, i) => ({
            id: `rId${i + 3}`,
            type: 'chart',
            target: `../charts/chart${i + 1}.xml`,
          })),
          shapes: Array.from({ length: n }, (_, i) =>
            chartFrame({ id: 4 + i, x: i * EMU, y: EMU, cx: EMU, cy: EMU, rId: `rId${i + 3}` }),
          ).join(''),
        },
      ],
    });
    // Each 8 x 64 with labels: 1,024 units; two fit the slide's 2,048, the third and fourth do not.
    for (let i = 0; i < n; i++)
      withPart(parts, `ppt/charts/chart${i + 1}.xml`, bars(8, 64, true), CHART_CONTENT_TYPE);
    const kinds = parseDeck(parts, { charts: true }).slides[0]!.elements.map((e) => e.kind);
    expect(kinds).toEqual(['chart', 'chart', 'residual', 'residual']);
    // Read again: the budget is the slide's, not the package's.
    expect(parseDeck(parts, { charts: true }).slides[0]!.elements.map((e) => e.kind)).toEqual(kinds);
  });
});
