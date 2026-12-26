import { describe, expect, it } from 'vitest';
import type { ChartData } from './index.ts';
import { CHART_SHADOW_WEIGHT, CHART_SOLID_WEIGHT, chartDrawCost } from './chartCost.ts';

const chart = (kind: 'bar' | 'line', extra: Partial<ChartData> = {}): ChartData => ({
  unit: 2,
  groups: [{ kind, series: [{ values: [1, 2, 3, 4] }] }],
  fills: [],
  lines: [],
  texts: [],
  ...extra,
});

describe('what a solid or shadowed chart costs to draw', () => {
  it('counts the faces of a 3-D chart and the shadow copies of its style, for the marks that have them', () => {
    const effect = { dx: 0, dy: 1, blur: 3, color: { r: 0, g: 0, b: 0, a: 0.35 } };
    expect(chartDrawCost(chart('bar'))).toBe(4);
    expect(chartDrawCost(chart('bar', { effect }))).toBe(4 * CHART_SHADOW_WEIGHT);
    expect(chartDrawCost(chart('line', { effect }))).toBe(4);
    expect(chartDrawCost(chart('bar', { view: { rotX: 15, rotY: 20 } }))).toBe(4 * CHART_SOLID_WEIGHT);
  });
});
