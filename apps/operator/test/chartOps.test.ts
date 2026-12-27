/**
 * Track K's pure chart ops (spec-K D6): a new chart of each gallery kind with sample data, the data grid's round trip
 * (categories x series), the type switch keeping the data, the elements (title, legend, data labels), paste from a
 * spreadsheet (TSV or CSV) at a cell with the grid's hard bounds, adding and removing rows and series, and the
 * progress-to-goal preset recognised by shape. Every result is a valid stored chart. Red first.
 */
import { ChartData, ShapeObject } from '@ordo/domain';
import { CHART_DRAW_COST, chartDrawCost, chartShapeCost } from '@ordo/domain/chartCost.ts';
import { describe, expect, it } from 'vitest';
import {
  addCategory,
  addSeries,
  CHART_GRID,
  CHART_KINDS,
  chartElements,
  chartKindOf,
  gridOf,
  newChart,
  numberOf,
  parsePaste,
  pasteGrid,
  progressDrops,
  removeCategory,
  removeSeries,
  withoutCategory,
  withoutSeries,
  withElements,
  withGrid,
  withKind,
} from '../src/views/editor/ops/chart.ts';

const colours = { fill: { r: 230, g: 160, b: 0, a: 1 }, ink: { r: 255, g: 255, b: 255, a: 1 } };
const valid = (d: ChartData) =>
  expect(ChartData.safeParse(d).success, JSON.stringify(ChartData.safeParse(d).error?.issues?.[0])).toBe(
    true,
  );

describe('a new chart (track K)', () => {
  it('makes each gallery kind with sample data, a valid shape over a legacy rect', () => {
    for (const kind of CHART_KINDS) {
      const o = newChart(kind, colours, 'Inter');
      expect(ShapeObject.safeParse(o).success, kind).toBe(true);
      expect(o).toMatchObject({ type: 'shape', shape: 'rect' });
      expect(o.fill).toBeUndefined();
      valid(o.chart!);
      expect(chartKindOf(o.chart!), kind).toBe(kind);
      const g = gridOf(o.chart!);
      expect(g.series.length).toBeGreaterThan(0);
    }
    const col = newChart('column', colours, 'Inter').chart!;
    expect(gridOf(col)).toMatchObject({ categories: ['First', 'Second', 'Third'] });
    expect(col.fills[col.groups[0]!.series[0]!.fill!]!.color).toEqual(colours.fill);
    // Projection-legible text: at least 32 pt (64 px) titles, 36 px labels and more.
    expect(Math.min(...col.texts.map((t) => t.fontSizePx))).toBeGreaterThanOrEqual(36);
  });

  it('progress to goal: Goal 100,000 and Raised 40,000 as one horizontal bar over another, big value label', () => {
    const d = newChart('progress', colours, 'Inter').chart!;
    expect(gridOf(d).series.map((s) => [s.name, s.values])).toEqual([
      ['Goal', [100_000]],
      ['Raised', [40_000]],
    ]);
    expect(d.groups[0]).toMatchObject({ kind: 'bar', dir: 'bar', overlap: 100 });
    const raised = d.groups[0]!.series[1]!;
    expect(raised.labels?.show).toEqual(['value']);
    expect(d.texts[raised.labels!.text!]!.fontSizePx).toBeGreaterThanOrEqual(72);
    expect(d.axes?.find((a) => a.kind === 'val')).toMatchObject({ min: 0, max: 100_000, hidden: true });
  });
});

describe('the data grid', () => {
  it('round-trips and keeps series colours; a new series takes the next colour', () => {
    const d = newChart('column', colours, 'Inter').chart!;
    const g = gridOf(d);
    expect(gridOf(withGrid(d, g))).toEqual(g);
    const more = addSeries(addCategory(g));
    expect(more.categories).toHaveLength(4);
    expect(more.series).toHaveLength(2);
    const e = withGrid(d, more);
    valid(e);
    expect(e.groups[0]!.series[0]!.fill).toBe(d.groups[0]!.series[0]!.fill);
    expect(e.groups[0]!.series[1]!.fill).not.toBe(e.groups[0]!.series[0]!.fill);
    expect(gridOf(e)).toEqual(more);
  });

  it('removes rows and series but never the last one', () => {
    const g = gridOf(newChart('column', colours, 'Inter').chart!);
    expect(removeCategory(g, 1).categories).toEqual(['First', 'Third']);
    let one = g;
    for (let i = 0; i < 5; i++) one = removeCategory(one, 0);
    expect(one.categories).toHaveLength(1);
    expect(removeSeries(g, 0).series).toHaveLength(1);
  });

  it('keeps the hard bounds: categories, series, label length, value size', () => {
    let g = gridOf(newChart('column', colours, 'Inter').chart!);
    for (let i = 0; i < 100; i++) g = addSeries(addCategory(g));
    expect(g.categories).toHaveLength(CHART_GRID.categories);
    expect(g.series).toHaveLength(CHART_GRID.series);
    const d = withGrid(newChart('column', colours, 'Inter').chart!, {
      categories: ['x'.repeat(500)],
      series: [{ name: 'y'.repeat(500), values: [1e300] }],
    });
    valid(d);
    expect(d.categories![0]!.length).toBe(CHART_GRID.label);
    expect(Math.abs(d.groups[0]!.series[0]!.values[0]!)).toBeLessThanOrEqual(CHART_GRID.value);
  });

  it('reads numbers the way people type them; anything else is a blank', () => {
    expect(numberOf('1,234.5')).toBe(1234.5);
    expect(numberOf(' $40,000 ')).toBe(40_000);
    expect(numberOf('12%')).toBe(12);
    expect(numberOf('-7')).toBe(-7);
    expect(numberOf('(5)')).toBe(-5);
    expect(numberOf('')).toBeNull();
    expect(numberOf('abc')).toBeNull();
    expect(numberOf('1e999')).toBeNull();
  });
});

describe('paste from a spreadsheet', () => {
  it('reads tab- and comma-separated text, quotes included', () => {
    expect(parsePaste('Month\tGiving\nJan\t5\nFeb\t7\n')).toEqual([
      ['Month', 'Giving'],
      ['Jan', '5'],
      ['Feb', '7'],
    ]);
    expect(parsePaste('a,"b, c",3\r\nd,e,4')).toEqual([
      ['a', 'b, c', '3'],
      ['d', 'e', '4'],
    ]);
    expect(parsePaste(`${'x\t'.repeat(500)}\n`.repeat(1000)).length).toBeLessThanOrEqual(200);
  });

  it('pastes a whole table at the corner: header row = series, first column = categories', () => {
    const g = gridOf(newChart('column', colours, 'Inter').chart!);
    const r = pasteGrid(g, { row: 0, col: 0 }, parsePaste('Month\tAdults\tChildren\nJan\t5\t2\nFeb\t7\t3'));
    expect(r.cut).toBe(false);
    expect(r.grid).toEqual({
      categories: ['Jan', 'Feb'],
      series: [
        { name: 'Adults', values: [5, 7] },
        { name: 'Children', values: [2, 3] },
      ],
    });
  });

  it('pastes values at a cell, growing the grid within its bounds, and says when it cut', () => {
    const g = gridOf(newChart('column', colours, 'Inter').chart!);
    const r = pasteGrid(g, { row: 2, col: 1 }, parsePaste('9\n8\n7'));
    expect(r.grid.series[0]!.values).toEqual([4, 9, 8, 7]);
    expect(r.grid.categories).toHaveLength(4);
    const big = Array.from({ length: 40 }, (_, i) => Array.from({ length: 20 }, () => String(i)));
    const cut = pasteGrid(g, { row: 1, col: 1 }, big);
    expect(cut.cut).toBe(true);
    expect(cut.grid.categories).toHaveLength(CHART_GRID.categories);
    expect(cut.grid.series).toHaveLength(CHART_GRID.series);
  });
});

describe('type switch and elements', () => {
  it('switching type keeps every series, category and value', () => {
    const d = withGrid(newChart('column', colours, 'Inter').chart!, {
      categories: ['a', 'b'],
      series: [
        { name: 'S1', values: [1, 2] },
        { name: 'S2', values: [3, null] },
      ],
    });
    for (const kind of CHART_KINDS) {
      const e = withKind(d, kind, colours);
      valid(e);
      expect(chartKindOf(e), kind).toBe(kind === 'progress' ? 'progress' : kind);
      if (kind !== 'progress') expect(gridOf(e)).toEqual(gridOf(d));
      expect(gridOf(withKind(e, 'column', colours))).toEqual(kind === 'progress' ? gridOf(e) : gridOf(d));
    }
  });

  it('says when Progress would show less than the chart holds: more than one category or two series', () => {
    const chart = (categories: string[], names: string[]) =>
      withGrid(newChart('column', colours, 'Inter').chart!, {
        categories,
        series: names.map((name) => ({ name, values: categories.map(() => 1) })),
      });
    expect(progressDrops(chart(['a', 'b'], ['S1']))).toBe(true);
    expect(progressDrops(chart(['a'], ['S1', 'S2', 'S3']))).toBe(true);
    expect(progressDrops(chart(['a'], ['S1', 'S2']))).toBe(false);
    expect(progressDrops(newChart('progress', colours, 'Inter').chart!)).toBe(false);
  });

  it('turns the title, legend and data labels on and off', () => {
    const d = newChart('column', colours, 'Inter').chart!;
    const all = withElements(d, { title: true, legend: true, labels: true });
    expect(chartElements(all)).toEqual({ title: true, legend: true, labels: true });
    valid(all);
    const none = withElements(all, { title: false, legend: false, labels: false });
    expect(chartElements(none)).toEqual({ title: false, legend: false, labels: false });
    expect(none.title).toBeUndefined();
    expect(none.legend).toBeUndefined();
    // A title turned on again starts from the placeholder words (no stored field keeps the old ones).
    expect(withElements(none, { title: true }).title?.text).toBe('Chart title');
  });
});

describe('a chart larger than the grid (an imported one): nothing stored is lost', () => {
  /** As the converter may store it: 30 categories x 10 series, long names, a value past the grid's typing bound. */
  const imported = (): ChartData => {
    const base = newChart('column', colours, 'Inter').chart!;
    const categories = Array.from({ length: 30 }, (_, i) =>
      i === 3 ? `c${'x'.repeat(99)}` : `Cat ${i + 1}`,
    );
    const series = Array.from({ length: 10 }, (_, s) => ({
      name: s === 1 ? `n${'y'.repeat(99)}` : `S${s + 1}`,
      values: categories.map((_, j) => (s === 2 && j === 5 ? 5e12 : s * 100 + j)),
      fill: s % base.fills.length,
    }));
    const d: ChartData = { ...base, categories, groups: [{ ...base.groups[0]!, series }] };
    valid(d);
    return d;
  };

  it('the grid shows every category, series, label and value as stored', () => {
    const d = imported();
    const g = gridOf(d);
    expect(g.categories).toEqual(d.categories);
    expect(g.series.map((s) => s.name)).toEqual(d.groups[0]!.series.map((s) => s.name));
    expect(g.series.map((s) => s.values)).toEqual(d.groups[0]!.series.map((s) => s.values));
  });

  it('one cell edited keeps every other category, series, long label and large value', () => {
    const d = imported();
    const g = gridOf(d);
    g.series[0]!.values[0] = 42;
    const e = withGrid(d, g);
    valid(e);
    expect(e.categories).toEqual(d.categories);
    expect(e.groups[0]!.series).toHaveLength(10);
    expect(e.groups[0]!.series.map((s) => s.name)).toEqual(d.groups[0]!.series.map((s) => s.name));
    expect(e.groups[0]!.series[2]!.values[5]).toBe(5e12);
    expect(e.groups[0]!.series[0]!.values[0]).toBe(42);
    expect(e.groups[0]!.series.slice(1).map((s) => s.values)).toEqual(
      d.groups[0]!.series.slice(1).map((s) => s.values),
    );
    // A row removed keeps the long label and the large value that move up with the rows after it.
    const r = withGrid(d, removeCategory(gridOf(d), 0));
    expect(r.categories).toEqual(d.categories!.slice(1));
    expect(r.groups[0]!.series[2]!.values[4]).toBe(5e12);
    // What is typed is still bounded: a new long label and a new huge value.
    const t = gridOf(d);
    t.categories[0] = 'z'.repeat(500);
    t.series[0]!.values[1] = 1e300;
    const te = withGrid(d, t);
    expect(te.categories![0]!.length).toBeLessThanOrEqual(100);
    expect(Math.abs(te.groups[0]!.series[0]!.values[1]!)).toBeLessThanOrEqual(CHART_GRID.value);
    expect(te.categories!.slice(1)).toEqual(d.categories!.slice(1));
  });

  it('a type switch keeps every category, series, label and value', () => {
    const d = imported();
    for (const kind of ['bar', 'line', 'pie', 'column'] as const) {
      const e = withKind(d, kind, colours);
      valid(e);
      expect(e.categories, kind).toEqual(d.categories);
      expect(
        e.groups[0]!.series.map((s) => [s.name, s.values]),
        kind,
      ).toEqual(d.groups[0]!.series.map((s) => [s.name, s.values]));
      expect(gridOf(e), kind).toEqual(gridOf(d));
    }
  });

  it('a paste at a cell keeps the rows and series past the grid', () => {
    const d = imported();
    const r = pasteGrid(gridOf(d), { row: 1, col: 1 }, parsePaste('1\t2\n3\t4'));
    expect(r.cut).toBe(false);
    expect(r.grid.categories).toEqual(d.categories);
    expect(r.grid.series).toHaveLength(10);
    expect(r.grid.series[2]!.values[5]).toBe(5e12);
    expect(gridOf(withGrid(d, r.grid)).series[9]).toEqual(gridOf(d).series[9]);
  });
});

/**
 * Review finding ux-7 (design-editor-tools P9 and §3.6): a new chart's text is projection-legible. Every text style a
 * new chart (and a type switch) holds is at least 32 pt, 64 px on the 1920 canvas (P9, the editor's pt for callouts
 * and the progress bar's label), so its data labels are past §3.6's 48 px default; the title stays the largest
 * but for the progress value. The cost caps are untouched: text size is no draw unit (domain chartCost.ts), and the
 * largest grid an editor chart can hold stays 384 units with labels on. Red first: axes 36 px, labels 44 px.
 */
describe('chart text defaults (ux-7)', () => {
  const MIN_PX = 64;
  it('every kind and every type switch: all text at least 32 pt (64 px), labels past 48 px', () => {
    for (const kind of CHART_KINDS) {
      const d = newChart(kind, colours, 'Inter').chart!;
      for (const t of d.texts) expect(t.fontSizePx, kind).toBeGreaterThanOrEqual(MIN_PX);
      for (const to of CHART_KINDS)
        for (const t of withKind(d, to, colours).texts)
          expect(t.fontSizePx, `${kind}->${to}`).toBeGreaterThanOrEqual(MIN_PX);
      const labelled = withElements(d, { labels: true });
      const g = labelled.groups[0]!;
      const style = g.labels?.text ?? g.series.find((s) => s.labels)?.labels?.text ?? 1;
      expect(labelled.texts[style]!.fontSizePx, kind).toBeGreaterThanOrEqual(48);
    }
    const col = newChart('column', colours, 'Inter').chart!;
    expect(col.texts[2]!.fontSizePx).toBeGreaterThan(col.texts[0]!.fontSizePx);
  });
  it('keeps the cost caps: the largest editor grid with labels on stays within 384 units', () => {
    let d = newChart('column', colours, 'Inter').chart!;
    const grid = {
      categories: Array.from({ length: CHART_GRID.categories }, (_, i) => `C${i}`),
      series: Array.from({ length: CHART_GRID.series }, (_, j) => ({
        name: `S${j}`,
        values: Array.from({ length: CHART_GRID.categories }, (_, i) => i + j),
      })),
    };
    d = withElements(withGrid(d, grid), { labels: true });
    expect(chartDrawCost(d)).toBe(384);
    expect(chartDrawCost(d)).toBeLessThanOrEqual(CHART_DRAW_COST);
    // 0.16.0 ET6: with a shadow it counts double (768), still within one chart's cost: drawn, never its legacy rect.
    const shadow = { dx: 0, dy: 8, blur: 24, color: { r: 0, g: 0, b: 0, a: 0.5 } };
    expect(chartShapeCost({ chart: d, shadow }, true)).toBe(768);
    expect(chartShapeCost({ chart: d, shadow }, true)).toBeLessThanOrEqual(CHART_DRAW_COST);
  });
});

/*
 * Close fix round 1 (review findings correct-K-*): a chart the editor did not make as progress is never taken as one,
 * a progress chart that stops being progress-shaped gets a bar chart's axes back, and removing a row moves each
 * series' per-point overrides with their points. Red first.
 */
describe('progress is the editor-made shape only; rows keep their own point overrides', () => {
  const red = { r: 255, g: 0, b: 0, a: 1 };
  const bullet = (): ChartData => ({
    unit: 2,
    categories: ['2026'],
    groups: [
      {
        kind: 'bar',
        dir: 'bar',
        grouping: 'clustered',
        overlap: 100,
        gap: 50,
        series: [
          { name: 'Target', values: [100], fill: 0 },
          { name: 'Actual', values: [80], fill: 1 },
        ],
      },
    ],
    axes: [
      { dim: 'x', kind: 'cat', pos: 'l' },
      { dim: 'y', kind: 'val', pos: 'b', grid: 0 },
    ],
    fills: [{ color: red }, { color: { r: 0, g: 0, b: 255, a: 1 } }],
    lines: [{ width: 2, color: red }],
    texts: [{ fontFamily: 'Inter', fontSizePx: 24, color: red }],
  });

  it('an imported horizontal bar of two overlapped series and one category (a bullet chart) is a bar, not progress', () => {
    const d = bullet();
    valid(d);
    expect(chartKindOf(d)).toBe('bar');
    const e = withGrid(d, {
      categories: ['2026'],
      series: [gridOf(d).series[0]!, { name: 'Actual', values: [120] }],
    });
    valid(e);
    // The axes are kept as imported: visible, with no scale pinned to the target.
    expect(e.axes).toEqual(d.axes);
    expect(chartKindOf(e)).toBe('bar');
  });

  it('the editor-made progress chart is still progress, and its scale follows the goal', () => {
    const d = newChart('progress', colours, 'Inter').chart!;
    expect(chartKindOf(d)).toBe('progress');
    const g = gridOf(d);
    const e = withGrid(d, { ...g, series: [{ ...g.series[0]!, values: [200_000] }, g.series[1]!] });
    expect(chartKindOf(e)).toBe('progress');
    expect(e.axes?.[1]).toMatchObject({ hidden: true, min: 0, max: 200_000 });
  });

  it('a row added to a progress chart makes it a bar chart with visible axes and no pinned scale', () => {
    const d = newChart('progress', colours, 'Inter').chart!;
    const e = withGrid(d, addCategory(gridOf(d)));
    const g = gridOf(e);
    const f = withGrid(e, { ...g, series: g.series.map((s) => ({ ...s, values: [s.values[0]!, 150_000] })) });
    for (const x of [e, f]) {
      valid(x);
      expect(chartKindOf(x)).toBe('bar');
      expect(x.axes?.some((a) => a.hidden)).toBe(false);
      expect(x.axes?.some((a) => a.max !== undefined)).toBe(false);
    }
    expect(gridOf(f).series[1]!.values).toEqual([40_000, 150_000]);
  });

  it('a series added to a progress chart also gives it a bar chart’s axes', () => {
    const d = newChart('progress', colours, 'Inter').chart!;
    const e = withGrid(d, addSeries(gridOf(d)));
    valid(e);
    expect(chartKindOf(e)).toBe('bar');
    expect(e.axes?.some((a) => a.hidden || a.max !== undefined)).toBe(false);
  });

  it('removing a row moves each later point override down with its point (a pie with its own slice colours)', () => {
    const fills = [0, 1, 2, 3].map((i) => ({ color: { r: i * 60, g: 0, b: 0, a: 1 } }));
    const d: ChartData = {
      unit: 2,
      categories: ['A', 'B', 'C', 'D'],
      groups: [
        {
          kind: 'pie',
          series: [
            {
              name: 'S',
              values: [1, 2, 3, 4],
              points: [
                [0, { fill: 0 }],
                [1, { fill: 1 }],
                [2, { fill: 2, labels: { show: ['value'] } }],
                [3, { fill: 3 }],
              ],
            },
          ],
        },
      ],
      fills,
      lines: [],
      texts: [{ fontFamily: 'Inter', fontSizePx: 24, color: fills[0]!.color }],
    };
    valid(d);
    const e = withoutCategory(d, 1);
    valid(e);
    expect(e.categories).toEqual(['A', 'C', 'D']);
    expect(e.groups[0]!.series[0]!.values).toEqual([1, 3, 4]);
    expect(e.groups[0]!.series[0]!.points).toEqual([
      [0, { fill: 0 }],
      [1, { fill: 2, labels: { show: ['value'] } }],
      [2, { fill: 3 }],
    ]);
    // A row out of range, or the only one, changes nothing.
    expect(withoutCategory(d, 9)).toBe(d);
  });
});

describe('imported charts of other kinds (CHART_PPT_ON)', () => {
  const base = newChart('column', colours, 'Inter').chart!;
  const combo: ChartData = {
    ...base,
    categories: ['A', 'B'],
    groups: [
      { kind: 'bar', dir: 'col', series: [{ name: 'Bars', values: [1, 2] }] },
      { kind: 'line', series: [{ name: 'Line', values: [3, 4], line: 0 }] },
    ],
  };
  const xy: ChartData = {
    ...base,
    categories: undefined,
    groups: [
      {
        kind: 'bubble',
        series: [
          { name: 'One', x: [0.7, 1.8, 2.6], values: [1, 2, 3], size: [10, 4, 8] },
          { name: 'Two', x: [0.7, 1.8, 2.6], values: [4, 5, 6], size: [1, 2, 3] },
        ],
      },
    ],
  };

  it('bars and a line on the same axes share one grid, and each series stays in its own group', () => {
    const g = gridOf(combo);
    expect(g.series.map((s) => s.name)).toEqual(['Bars', 'Line']);
    g.series[1]!.values[0] = 9;
    const next = withGrid(combo, g);
    valid(next);
    expect(next.groups.map((x) => [x.kind, x.series[0]!.values])).toEqual([
      ['bar', [1, 2]],
      ['line', [9, 4]],
    ]);
    expect(withGrid(combo, addSeries(g)).groups.map((x) => x.series.length)).toEqual([1, 2]);
    // Its last series gone, a group goes with it; the other keeps its look.
    const bars = withoutSeries(combo, 1);
    valid(bars);
    expect(bars.groups.map((x) => x.kind)).toEqual(['bar']);
    expect(withoutSeries(combo, 0).groups.map((x) => [x.kind, x.series[0]!.name])).toEqual([
      ['line', 'Line'],
    ]);
    // Another kind keeps every series.
    expect(withKind(combo, 'column', colours).groups[0]!.series.map((s) => s.values)).toEqual([
      [1, 2],
      [3, 4],
    ]);
  });

  it("a bubble chart's rows are its x values; sizes stay with their rows", () => {
    const g = gridOf(xy);
    expect(g.categories).toEqual(['0.7', '1.8', '2.6']);
    expect(withGrid(xy, g)).toEqual(xy);
    g.categories[1] = '2';
    const moved = withGrid(xy, g);
    valid(moved);
    expect(moved.groups[0]!.series.map((s) => s.x)).toEqual([
      [0.7, 2, 2.6],
      [0.7, 2, 2.6],
    ]);
    const less = withoutCategory(xy, 1);
    valid(less);
    expect(less.groups[0]!.series[0]).toMatchObject({ x: [0.7, 2.6], values: [1, 3], size: [10, 8] });
    const more = withGrid(xy, addCategory(gridOf(xy)));
    valid(more);
    expect(more.groups[0]!.series[0]!.size).toEqual([10, 4, 8, 8]);
    const bars = withKind(xy, 'column', colours);
    valid(bars);
    expect(bars.categories).toEqual(['0.7', '1.8', '2.6']);
    expect(bars.groups[0]!.series[0]).not.toHaveProperty('x');
  });

  it('a chart in three dimensions is drawn flat by choosing a type; dates keep their days until edited', () => {
    const solid: ChartData = { ...base, view: { rotX: 15, rotY: 20 } };
    expect(chartKindOf(solid)).toBeUndefined();
    expect(withKind(solid, 'column', colours).view).toBeUndefined();
    const dated: ChartData = {
      ...base,
      categories: ['1/1/69', '1/5/69'],
      groups: [{ kind: 'line', series: [{ name: 'S', values: [1, 2] }] }],
      axes: [{ dim: 'x', kind: 'cat', pos: 'b', days: [0, 4], dayTicks: [[0, '1/1/69']] }],
    };
    const g = gridOf(dated);
    g.series[0]!.values[0] = 5;
    expect(withGrid(dated, g).axes![0]!.days).toEqual([0, 4]);
    g.categories[1] = 'Easter';
    expect(withGrid(dated, g).axes![0]).toEqual({ dim: 'x', kind: 'cat', pos: 'b' });
  });
});
