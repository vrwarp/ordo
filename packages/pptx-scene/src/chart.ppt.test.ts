import { describe, expect, it } from 'vitest';
import { dateText } from './chart.ts';
import { parseDeck } from './index.ts';
import type { ChartElement } from './ir.ts';
import { buildDeck, CHART_CONTENT_TYPE, chartFrame, NS_A, NS_R, withPart } from './test-util.ts';

/*
 * Charts read as PowerPoint draws them (`CHART_PPT_ON`, `ParseOptions.chartPpt`): every flat kind, solids, and what the
 * chart's style gives the parts that set nothing. Synthetic parts only.
 */
const EMU = 914_400;
const NS_C = 'http://schemas.openxmlformats.org/drawingml/2006/chart';
const NS_MC = 'http://schemas.openxmlformats.org/markup-compatibility/2006';
const v = (n: string, val: string | number) => `<c:${n} val="${val}"/>`;
const cache = (vals: (string | number)[], fmt = 'General') =>
  `<c:numRef><c:f>S!$A$1</c:f><c:numCache><c:formatCode>${fmt}</c:formatCode><c:ptCount val="${vals.length}"/>` +
  `${vals.map((x, i) => `<c:pt idx="${i}"><c:v>${x}</c:v></c:pt>`).join('')}</c:numCache></c:numRef>`;
const ser = (i: number, inner: string) => `<c:ser>${v('idx', i)}${v('order', i)}${inner}</c:ser>`;
const vals = (i: number, xs: number[], extra = '') => ser(i, `${extra}<c:val>${cache(xs)}</c:val>`);
const ax = (kind: string, id: number, pos: string, extra = '') =>
  `<c:${kind}>${v('axId', id)}<c:scaling>${v('orientation', 'minMax')}</c:scaling>${v('delete', 0)}${v('axPos', pos)}${extra}${v('crossAx', 3 - id)}</c:${kind}>`;
const catVal = ax('catAx', 1, 'b') + ax('valAx', 2, 'l', '<c:majorGridlines/>');
const part = (plot: string, o: { style?: number; chart?: string; tail?: string } = {}) =>
  `<c:chartSpace xmlns:c="${NS_C}" xmlns:a="${NS_A}" xmlns:r="${NS_R}" xmlns:mc="${NS_MC}">` +
  (o.style
    ? `<mc:AlternateContent><mc:Fallback>${v('style', o.style)}</mc:Fallback></mc:AlternateContent>`
    : '') +
  `<c:chart>${o.chart ?? ''}<c:plotArea><c:layout/>${plot}</c:plotArea>${o.tail ?? ''}</c:chart></c:chartSpace>`;
function read(xml: string, chartPpt?: boolean) {
  const parts = buildDeck({
    slides: [
      {
        rels: [{ id: 'rId3', type: 'chart', target: '../charts/chart1.xml' }],
        shapes: chartFrame({ id: 4, x: 0, y: 0, cx: 8 * EMU, cy: 5 * EMU, rId: 'rId3' }),
      },
    ],
  });
  const opts = { charts: true, ...(chartPpt === undefined ? {} : { chartPpt }) };
  return parseDeck(withPart(parts, 'ppt/charts/chart1.xml', xml, CHART_CONTENT_TYPE), opts).slides[0]!
    .elements[0]!;
}
const data = (xml: string) => {
  const e = read(xml);
  expect(e.kind).toBe('chart');
  return (e as ChartElement).data;
};

describe('charts read as PowerPoint draws them (CHART_PPT_ON)', () => {
  const area = `<c:areaChart>${v('grouping', 'stacked')}${vals(0, [1, 2])}${vals(1, [2, 1])}</c:areaChart>${catVal}`;
  const xy = (kind: string, extra = '') =>
    `<c:${kind}>${ser(0, `<c:xVal>${cache([0.7, 1.8])}</c:xVal><c:yVal>${cache([2, 3])}</c:yVal>${extra}`)}</c:${kind}>` +
    // Either axis may come first; where it stands says which it is.
    ax('valAx', 2, 'l') +
    ax('valAx', 1, 'b');

  it('reads areas, stacked lines, scatters, bubbles and radars', () => {
    expect(data(part(area)).groups[0]).toMatchObject({ kind: 'area', grouping: 'stacked' });
    const line = `<c:lineChart>${v('grouping', 'percentStacked')}${vals(0, [1, 2])}</c:lineChart>${catVal}`;
    expect(data(part(line)).groups[0]).toMatchObject({ kind: 'line', grouping: 'percent' });
    const sc = data(part(xy('scatterChart')));
    expect(sc.groups[0]!.series[0]).toMatchObject({ x: [0.7, 1.8], values: [2, 3] });
    expect(sc.axes!.map((a) => a.dim).sort()).toEqual(['x', 'y']);
    expect(sc.axes!.find((a) => a.dim === 'x')!.pos).toBe('b');
    const bub = data(part(xy('bubbleChart', `<c:bubbleSize>${cache([4, 9])}</c:bubbleSize>`)));
    expect(bub.groups[0]!.series[0]!.size).toEqual([4, 9]);
    const radar = (s: string) =>
      data(part(`<c:radarChart>${v('radarStyle', s)}${vals(0, [1, 2, 3])}</c:radarChart>${catVal}`));
    expect(radar('filled').groups[0]!.series[0]!.fill).toBeDefined();
    expect(radar('marker').groups[0]!.series[0]!.marker?.symbol).toBe('diamond');
    expect(radar('standard').groups[0]!.series[0]!.marker).toBeUndefined();
  });

  it('reads bars and lines on one pair of axes, and leaves a second pair and a stock chart to the art', () => {
    const both = `<c:barChart>${v('barDir', 'col')}${vals(0, [1, 2])}</c:barChart><c:lineChart>${vals(1, [2, 1])}</c:lineChart>`;
    const d = data(part(both + catVal));
    expect(d.groups.map((g) => g.kind)).toEqual(['bar', 'line']);
    expect(read(part(both + catVal + ax('valAx', 2, 'r'))).kind).toBe('residual');
    expect(read(part(`<c:stockChart>${vals(0, [1])}</c:stockChart>${catVal}`)).kind).toBe('residual');
    expect(read(part(`<c:surface3DChart>${vals(0, [1])}</c:surface3DChart>${catVal}`)).kind).toBe('residual');
  });

  it("gives the axes PowerPoint's line and ticks when the file sets none", () => {
    const d = data(part(`<c:barChart>${v('barDir', 'col')}${vals(0, [1, 2])}</c:barChart>${catVal}`));
    for (const a of d.axes!) {
      expect(d.lines[a.line!]!.color).toMatchObject({ r: 134, g: 134, b: 134 });
      expect(a.majorTick).toBe('cross');
    }
    expect(d.lines[d.axes![1]!.grid!]!.color).toMatchObject({ r: 134, g: 134, b: 134 });
  });

  it("colours by the chart's style: an accent each, or one accent's shades", () => {
    const bars = `<c:barChart>${v('barDir', 'col')}${[0, 1, 2].map((i) => vals(i, [1])).join('')}</c:barChart>${catVal}`;
    const colours = (style?: number) => {
      const d = data(part(bars, style ? { style } : {}));
      return d.groups[0]!.series.map((s) => d.fills[s.fill!]!.color);
    };
    const [a, b, c] = colours();
    expect(new Set([a, b, c].map((x) => JSON.stringify(x))).size).toBe(3);
    // Style 3: the first accent, dark to light.
    const light = colours(3).map((x) => x.r + x.g + x.b);
    expect(light[0]).toBeLessThan(light[1]!);
    expect(light[1]).toBeLessThan(light[2]!);
  });

  it('writes days as dates, evenly spaced as categories, unevenly on their own days', () => {
    expect(dateText('37261', 'm/d/yy')).toBe('1/5/02');
    expect(dateText('37261', 'dddd, mmmm dd, yyyy')).toBe('Saturday, January 05, 2002');
    expect(dateText('37261', '0.00')).toBeUndefined();
    expect(dateText('x', 'm/d/yy')).toBeUndefined();
    const line = (days: number[], extra = '') =>
      part(
        `<c:lineChart>${ser(0, `<c:cat>${cache(days, 'm/d/yy')}</c:cat><c:val>${cache(days.map((_, i) => i))}</c:val>`)}</c:lineChart>` +
          ax('dateAx', 1, 'b', `<c:numFmt formatCode="m/d/yy" sourceLinked="1"/>${extra}`) +
          ax('valAx', 2, 'l'),
      );
    const even = data(line([37261, 37262, 37263]));
    expect(even.categories).toEqual(['1/5/02', '1/6/02', '1/7/02']);
    expect(even.axes![0]!.days).toBeUndefined();
    const odd = data(line([25204, 25205, 25215, 25254]));
    expect(odd.axes![0]!.days).toEqual([0, 1, 11, 50]);
    expect(odd.axes![0]!.dayTicks![0]).toEqual([0, '1/1/69']);
    const own = data(line([25204, 25205, 25254], v('majorUnit', 1) + v('majorTimeUnit', 'months')));
    expect(own.axes![0]!.dayTicks).toEqual([
      [0, '1/1/69'],
      [31, '2/1/69'],
    ]);
    // Out of order: LibreOffice's.
    expect(read(line([5, 3, 9])).kind).toBe('residual');
  });

  it('reads the camera of a solid chart; cylinders stay with the art', () => {
    const view = `<c:view3D>${v('rotX', 25)}${v('rotY', 40)}${v('rAngAx', 0)}${v('perspective', 60)}</c:view3D>`;
    const bars = (shape = '') =>
      part(
        `<c:bar3DChart>${v('barDir', 'col')}${v('grouping', 'standard')}${vals(0, [1, 2])}${v('gapDepth', 80)}${shape}</c:bar3DChart>${catVal}`,
        { chart: view },
      );
    const d = data(bars());
    expect(d.view).toMatchObject({ rotX: 25, rotY: 40, persp: 60 });
    expect(d.groups[0]).toMatchObject({ kind: 'bar', grouping: 'standard', gapDepth: 80 });
    expect(d.effect).toBeUndefined();
    expect(read(bars(v('shape', 'cylinder'))).kind).toBe('residual');
    const ribbon = data(part(`<c:line3DChart>${vals(0, [1, 2])}</c:line3DChart>${catVal}`));
    expect(ribbon.groups[0]!.series[0]!.fill).toBeDefined();
    const pie = data(part(`<c:pie3DChart>${vals(0, [1, 2])}</c:pie3DChart>`));
    expect(pie.view).toMatchObject({ rotX: 30, rotY: 0 });
  });

  it('follows a layout given from the edges, and an axis title', () => {
    const at = (t: string, x: number) =>
      `<c:layout><c:manualLayout>${t}${v('xMode', 'edge')}${v('yMode', 'edge')}${v('x', x)}${v('y', 0.1)}${v('w', 0.5)}${v('h', 0.6)}</c:manualLayout></c:layout>`;
    const title = `<c:title><c:tx><c:rich><a:bodyPr/><a:p><a:r><a:t>Giving</a:t></a:r></a:p></c:rich></c:tx></c:title>`;
    const xml = part(
      `<c:barChart>${v('barDir', 'col')}${vals(0, [1, 2])}</c:barChart>${ax('catAx', 1, 'b')}${ax('valAx', 2, 'l', title)}`,
      { tail: `<c:legend>${v('legendPos', 'r')}${at('', 0.8)}</c:legend>` },
    ).replace('<c:layout/>', at(v('layoutTarget', 'inner'), 0.2));
    const d = data(xml);
    expect(d.plot!.at).toEqual({ x: 0.2, y: 0.1, w: 0.5, h: 0.6, inner: true });
    expect(d.legend!.at).toMatchObject({ x: 0.8, y: 0.1 });
    expect(d.axes!.find((a) => a.kind === 'val')!.title?.text).toBe('Giving');
    expect((read(xml) as ChartElement).approx ?? []).not.toContain('chart:layout');
  });

  it('off: only the four kinds of before, with none of it', () => {
    expect(read(part(area), false).kind).toBe('residual');
    const e = read(part(`<c:barChart>${v('barDir', 'col')}${vals(0, [1])}</c:barChart>${catVal}`), false);
    const d = (e as ChartElement).data;
    expect(d.axes!.every((a) => a.line === undefined && a.majorTick === undefined)).toBe(true);
    expect(d.effect).toBeUndefined();
  });
});
