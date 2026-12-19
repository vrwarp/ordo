import type { ChartData } from '@ordo/domain';
import { describe, expect, it } from 'vitest';
import { CHART_DRAW_COST } from '@ordo/domain/chartCost.ts';
import { CHART_DRAW_MAX, chartDrawable, layoutChart, type Mark } from './layout.ts';
import { chartLive } from './live.ts';

const white = { r: 255, g: 255, b: 255, a: 1 };
const fills = [
  { color: { r: 200, g: 0, b: 0, a: 1 } },
  { color: { r: 0, g: 120, b: 200, a: 1 } },
  { color: { r: 0, g: 160, b: 60, a: 1 } },
];
const base = (groups: ChartData['groups'], extra: Partial<ChartData> = {}): ChartData => ({
  unit: 2,
  categories: ['A', 'B', 'C'],
  groups,
  fills,
  lines: [{ width: 4, color: white }],
  texts: [{ fontFamily: 'Inter', fontSizePx: 20, color: white }],
  ...extra,
});
/** 0.5 em a character. */
const measure = (text: string, style: number) => text.length * 10 * (style + 1);
const rects = (m: Mark[]) =>
  m.filter((x): x is Extract<Mark, { k: 'rect' }> => x.k === 'rect' && x.role === 'data');
const texts = (m: Mark[]) => m.filter((x): x is Extract<Mark, { k: 'text' }> => x.k === 'text');

describe('chart layout (track K)', () => {
  it('clustered columns: one bar a value, heights in proportion, inside the box', () => {
    const d = base([{ kind: 'bar', dir: 'col', series: [{ values: [1, 4, 2], fill: 0 }] }]);
    const m = layoutChart(d, 1000, 600, measure)!;
    const bars = rects(m);
    expect(bars).toHaveLength(3);
    expect(bars[1]!.h / bars[0]!.h).toBeCloseTo(4, 3);
    expect(bars.map((b) => b.fill)).toEqual([0, 0, 0]);
    for (const b of bars) {
      expect(b.x).toBeGreaterThanOrEqual(0);
      expect(b.x + b.w).toBeLessThanOrEqual(1000);
      expect(b.y).toBeGreaterThanOrEqual(0);
      expect(b.y + b.h).toBeLessThanOrEqual(600);
    }
    // Columns left to right in category order, sharing one baseline.
    expect(bars[0]!.x).toBeLessThan(bars[1]!.x);
    expect(bars[0]!.y + bars[0]!.h).toBeCloseTo(bars[2]!.y + bars[2]!.h, 6);
    // Category labels under the plot.
    expect(texts(m).map((t) => t.text)).toEqual(expect.arrayContaining(['A', 'B', 'C']));
  });

  it('horizontal bars put categories top to bottom and values along x', () => {
    const d = base([{ kind: 'bar', dir: 'bar', series: [{ values: [1, 4, 2], fill: 0 }] }]);
    const bars = rects(layoutChart(d, 1000, 600, measure)!);
    expect(bars[1]!.w / bars[0]!.w).toBeCloseTo(4, 3);
    expect(bars[0]!.y).toBeLessThan(bars[1]!.y);
  });

  it('two series side by side (clustered) or on top of each other (stacked, percent)', () => {
    const series = [
      { values: [1, 2, 3], fill: 0 },
      { values: [3, 2, 1], fill: 1 },
    ];
    const clustered = rects(layoutChart(base([{ kind: 'bar', dir: 'col', series }]), 900, 600, measure)!);
    expect(clustered).toHaveLength(6);
    expect(clustered[3]!.x).toBeGreaterThan(clustered[0]!.x);
    const stacked = rects(
      layoutChart(base([{ kind: 'bar', dir: 'col', grouping: 'stacked', series }]), 900, 600, measure)!,
    );
    // Category A: series 2 sits on series 1, same x.
    expect(stacked[3]!.x).toBeCloseTo(stacked[0]!.x, 6);
    expect(stacked[3]!.y + stacked[3]!.h).toBeCloseTo(stacked[0]!.y, 6);
    const percent = rects(
      layoutChart(base([{ kind: 'bar', dir: 'col', grouping: 'percent', series }]), 900, 600, measure)!,
    );
    // Every category's stack is the same height (100 %).
    const top = (i: number) => percent[i + 3]!.y;
    expect(top(0)).toBeCloseTo(top(1), 6);
    expect(top(1)).toBeCloseTo(top(2), 6);
  });

  it('overlap 100 draws a progress bar over its goal', () => {
    const d = base(
      [
        {
          kind: 'bar',
          dir: 'bar',
          overlap: 100,
          series: [
            { name: 'Goal', values: [100] },
            { name: 'Raised', values: [40], fill: 1 },
          ],
        },
      ],
      { categories: ['Fund'], axes: [{ dim: 'y', kind: 'val', pos: 'b', min: 0, max: 100, hidden: true }] },
    );
    const [goal, raised] = rects(layoutChart(d, 1000, 300, measure)!);
    expect(raised!.y).toBeCloseTo(goal!.y, 6);
    expect(raised!.w / goal!.w).toBeCloseTo(0.4, 3);
  });

  it('a pie: one slice a point, angles in proportion, colours varied by point', () => {
    const d = base([{ kind: 'pie', vary: true, series: [{ values: [1, 1, 2] }] }], {
      categories: ['x', 'y', 'z'],
    });
    const arcs = layoutChart(d, 800, 600, measure)!.filter((x) => x.k === 'arc') as Extract<
      Mark,
      { k: 'arc' }
    >[];
    expect(arcs).toHaveLength(3);
    const span = (a: (typeof arcs)[number]) => a.a1 - a.a0;
    expect(span(arcs[2]!)).toBeCloseTo(Math.PI, 6);
    expect(arcs[0]!.a0).toBeCloseTo(-Math.PI / 2, 6);
    expect(arcs.map((a) => a.fill)).toEqual([0, 1, 2]);
    expect(arcs[0]!.r0).toBe(0);
    const ring = base([{ kind: 'doughnut', hole: 50, series: [{ values: [1, 3] }] }]);
    const rarcs = layoutChart(ring, 800, 600, measure)!.filter((x) => x.k === 'arc') as typeof arcs;
    expect(rarcs[0]!.r0 / rarcs[0]!.r).toBeCloseTo(0.5, 6);
  });

  it('a line: one point a category, joined', () => {
    const d = base([{ kind: 'line', series: [{ values: [1, null, 3], line: 0 }] }]);
    const paths = layoutChart(d, 800, 600, measure)!.filter((x) => x.k === 'path' && x.role === 'data');
    // A blank point breaks the line ('gap'): two pieces of one point each are dropped, none drawn through it.
    expect(paths.length).toBeLessThanOrEqual(2);
    const full = base([{ kind: 'line', series: [{ values: [1, 2, 3], line: 0 }] }]);
    const p = layoutChart(full, 800, 600, measure)!.find(
      (x) => x.k === 'path' && x.role === 'data',
    ) as Extract<Mark, { k: 'path' }>;
    expect(p.pts).toHaveLength(3);
    expect(p.pts[0]![1]).toBeGreaterThan(p.pts[2]![1]);
  });

  it('title, legend and data labels where asked, none otherwise', () => {
    const plain = base([{ kind: 'bar', dir: 'col', series: [{ name: 'S', values: [1, 2, 3], fill: 0 }] }], {
      axes: [
        { dim: 'x', kind: 'cat', pos: 'b', hidden: true },
        { dim: 'y', kind: 'val', pos: 'l', hidden: true },
      ],
    });
    expect(texts(layoutChart(plain, 800, 600, measure)!)).toEqual([]);
    const all = {
      ...plain,
      title: { text: 'Giving', style: 0 },
      legend: { pos: 'b' as const, text: 0 },
      groups: [{ ...plain.groups[0]!, labels: { show: ['value' as const] } }],
    };
    const t = texts(layoutChart(all, 800, 600, measure)!).map((x) => x.text);
    expect(t).toEqual(expect.arrayContaining(['Giving', 'S', '1', '2', '3']));
  });

  it('refuses kinds it does not draw and work past its bound (the legacy rect draws)', () => {
    expect(chartDrawable(base([{ kind: 'scatter', series: [{ values: [1] }] }]))).toBe(false);
    expect(chartDrawable(base([{ kind: 'bar', series: [{ values: [1] }] }]))).toBe(true);
    const many = base([
      {
        kind: 'bar',
        series: Array.from({ length: 8 }, () => ({ values: Array(CHART_DRAW_MAX / 4).fill(1) })),
      },
    ]);
    expect(chartDrawable(many)).toBe(false);
    expect(layoutChart(many, 800, 600, measure)).toBeUndefined();
  });

  it('refuses a chart past its one-turn drawing cost: points and data labels (CHART_DRAW_COST)', () => {
    // At the converter's caps: 2,048 cells with labels took 35-40 ms alone at 3840 on 2 CPUs.
    const capped = base([
      {
        kind: 'bar',
        labels: { show: ['value', 'category'] },
        series: Array.from({ length: 32 }, () => ({ values: Array(64).fill(1) })),
      },
    ]);
    expect(chartDrawable(capped)).toBe(true);
    expect(chartLive(capped)).toBe(false);
    const at = base([
      { kind: 'bar', series: [{ values: Array(CHART_DRAW_COST / 2).fill(1) }], labels: { show: ['value'] } },
    ]);
    expect(chartLive(at)).toBe(true);
    const past = base([
      {
        kind: 'bar',
        series: [{ values: Array(CHART_DRAW_COST / 2 + 1).fill(1) }],
        labels: { show: ['value'] },
      },
    ]);
    expect(chartLive(past)).toBe(false);
    expect(chartLive(base([{ kind: 'scatter', series: [{ values: [1] }] }]))).toBe(false);
  });

  it('never throws and keeps every mark finite on odd data', () => {
    const odd: ChartData[] = [
      base([{ kind: 'bar', series: [{ values: [] }] }], { categories: [] }),
      base([{ kind: 'bar', series: [{ values: [0, 0, 0] }] }]),
      base([{ kind: 'pie', series: [{ values: [-1, 0, null] }] }]),
      base([{ kind: 'line', series: [{ values: [1e300, -1e300, 5] }] }]),
      base([{ kind: 'bar', grouping: 'percent', series: [{ values: [0, -2, 0] }] }]),
      base([{ kind: 'bar', series: [{ values: [1, 2], fill: 99 }] }], { fills: [] }),
    ];
    for (const d of odd)
      for (const [w, h] of [
        [800, 600],
        [0, 0],
        [3, 2],
      ] as const) {
        const m = layoutChart(d, w, h, measure) ?? [];
        for (const x of m)
          for (const v of Object.values(x))
            if (typeof v === 'number') expect(Number.isFinite(v), JSON.stringify(x)).toBe(true);
      }
  });
});
