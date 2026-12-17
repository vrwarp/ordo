/**
 * Track K's pure chart ops (spec-K D6): a new chart of each gallery kind with sample data, the data grid's round trip
 * (categories x series), the type switch keeping the data, the elements (title, legend, data labels), paste from a
 * spreadsheet (TSV or CSV) at a cell with the grid's hard bounds, adding and removing rows and series, and the
 * progress-to-goal preset recognised by shape. Every result is a valid stored chart. Red first.
 */
import { ChartData, ShapeObject } from '@ordo/domain';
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
  removeCategory,
  removeSeries,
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
