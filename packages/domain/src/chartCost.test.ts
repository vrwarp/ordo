/**
 * Track K (review finding K-chart-draw-unbudgeted-on-GO-turn): what a chart costs to draw in one synchronous turn,
 * shared by the drawer (`@ordo/renderer` `chartDrawable`, the slide's chart budget) and the converter (`readChart`
 * leaves a chart past it to LibreOffice's picture, as 0.14.0 drew every chart). Measured at 3840 on 2 CPUs in
 * Chromium (warm canvas): about 10-12 ms per 1,024 units (a bar or a slice, or a data label, is one unit).
 */
import { describe, expect, it } from 'vitest';
import type { ChartData } from './schemas.ts';
import {
  CHART_DRAW_COST,
  CHART_SHADOW_WEIGHT,
  CHART_SLIDE_COST,
  chartDrawCost,
  chartShapeCost,
  chartShadowed,
} from './chartCost.ts';

const chart = (series: number, points: number, labels: boolean, perPoint = false): ChartData =>
  ({
    unit: 2,
    groups: [
      {
        kind: 'bar',
        ...(labels ? { labels: { show: ['value'] } } : {}),
        series: Array.from({ length: series }, () => ({
          values: Array(points).fill(1),
          ...(perPoint ? { points: [[0, { labels: { show: ['value'] } }]] } : {}),
        })),
      },
    ],
    fills: [],
    lines: [],
    texts: [{ fontFamily: 'Inter', fontSizePx: 36, color: { r: 0, g: 0, b: 0, a: 1 } }],
  }) as ChartData;

describe('chartDrawCost', () => {
  it('counts each point and each data label drawn', () => {
    expect(chartDrawCost(chart(2, 10, false))).toBe(20);
    expect(chartDrawCost(chart(2, 10, true))).toBe(40);
    // A label of one point only (c:dLbl).
    expect(chartDrawCost(chart(2, 10, false, true))).toBe(22);
  });

  it("keeps every chart the editor's grid makes (24 x 8, labels on) well inside the bound", () => {
    expect(chartDrawCost(chart(8, 24, true))).toBeLessThanOrEqual(CHART_DRAW_COST / 2);
  });

  it('puts a chart at the converter caps (2,048 cells, labels on) past the bound', () => {
    expect(chartDrawCost(chart(32, 64, true))).toBeGreaterThan(CHART_DRAW_COST);
    expect(chartDrawCost(chart(4, 512, false))).toBeGreaterThan(CHART_DRAW_COST);
    expect(CHART_SLIDE_COST).toBeGreaterThanOrEqual(CHART_DRAW_COST);
  });

  it('never throws on a malformed chart and is finite', () => {
    for (const bad of [{}, { groups: 5 }, { groups: [{ series: [{ values: 'x' }] }] }, null])
      expect(Number.isFinite(chartDrawCost(bad as never))).toBe(true);
  });
});

describe("0.16.0 ET6: a chart drawn with its shape's shadow counts double (chartShapeCost)", () => {
  const dark = { dx: 0, dy: 4, blur: 12, color: { r: 0, g: 0, b: 0, a: 0.6 } };
  const d = chart(2, 10, true);
  it('counts a shadowed chart at CHART_SHADOW_WEIGHT (2x) while PROGRESS_LOOK_ON', () => {
    expect(CHART_SHADOW_WEIGHT).toBe(2);
    expect(chartShapeCost({ chart: d, shadow: dark })).toBe(2 * chartDrawCost(d));
    expect(chartShapeCost({ chart: d, shadow: dark }, true)).toBe(80);
  });
  it('counts it once without a shadow, with a transparent or null shadow, or with the look off', () => {
    expect(chartShapeCost({ chart: d })).toBe(40);
    expect(chartShapeCost({ chart: d, shadow: null })).toBe(40);
    expect(chartShapeCost({ chart: d, shadow: { ...dark, color: { ...dark.color, a: 0 } } })).toBe(40);
    expect(chartShapeCost({ chart: d, shadow: dark }, false)).toBe(40);
    expect(chartShadowed({ shadow: dark }, false)).toBe(false);
    expect(chartShadowed({ shadow: dark }, true)).toBe(true);
  });
  it('never throws on a malformed shape', () => {
    for (const bad of [{}, { chart: null, shadow: 5 }, { shadow: { color: null } }])
      expect(Number.isFinite(chartShapeCost(bad as never, true))).toBe(true);
  });
});
