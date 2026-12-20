/**
 * Track K (review finding K-chart-draw-unbudgeted-on-GO-turn): a slide's charts drawn in one synchronous turn are held
 * to `CHART_SLIDE_COST` together, in z-order: a chart that would take the slide past it draws its legacy rect (the
 * drawn copy without `chart`), as a chart past its own `CHART_DRAW_COST` does. A slide within it, and every slide with
 * charts off, keeps its objects as they are (the same array).
 */
import type { ChartData, ShapeObject, SlideObject } from '@ordo/domain';
import { CHART_SLIDE_COST, chartDrawCost } from '@ordo/domain/chartCost.ts';
import { describe, expect, it } from 'vitest';
import { withinDrawBudget } from '../geombudget.ts';

const data = (points: number): ChartData => ({
  unit: 2,
  groups: [{ kind: 'bar', dir: 'col', series: [{ values: Array(points).fill(1), fill: 0 }] }],
  fills: [{ color: { r: 200, g: 0, b: 0, a: 1 } }],
  lines: [],
  texts: [{ fontFamily: 'Inter', fontSizePx: 36, color: { r: 0, g: 0, b: 0, a: 1 } }],
});
const chart = (id: string, points: number): ShapeObject => ({
  id,
  type: 'shape',
  box: { x: 0, y: 0, w: 600, h: 400, rotation: 0 },
  shape: 'rect',
  opacity: 1,
  radius: 0,
  chart: data(points),
});

describe("a slide's charts within one drawing turn", () => {
  it('keeps charts within CHART_SLIDE_COST and draws the next ones past it as their legacy rect', () => {
    const each = 1_000;
    const objects: SlideObject[] = [chart('a', each), chart('b', each), chart('c', each), chart('d', 40)];
    expect(chartDrawCost(data(each)) * 2).toBeLessThanOrEqual(CHART_SLIDE_COST);
    const drawn = withinDrawBudget(objects, true);
    expect(drawn[0]).toBe(objects[0]);
    expect(drawn[1]).toBe(objects[1]);
    // The third would take the slide past it: its legacy rect; the small fourth still fits.
    expect(drawn[2]).not.toHaveProperty('chart');
    expect(drawn[2]).toMatchObject({ id: 'c', type: 'shape', shape: 'rect' });
    expect(drawn[3]).toBe(objects[3]);
    // Stable: the same copy each draw (memos keyed by object stay warm).
    expect(withinDrawBudget(objects, true)[2]).toBe(drawn[2]);
  });

  it('leaves a slide within the budget, and any slide with charts off, as it is', () => {
    const small: SlideObject[] = [chart('a', 100), chart('b', 100)];
    expect(withinDrawBudget(small, true)).toBe(small);
    const big: SlideObject[] = [chart('a', 1_000), chart('b', 1_000), chart('c', 1_000)];
    expect(withinDrawBudget(big, false)).toBe(big);
  });

  it('0.16.0 ET6: counts a chart drawn with its shadow at 2x (CHART_SHADOW_WEIGHT) while PROGRESS_LOOK_ON', () => {
    const dark = { dx: 0, dy: 4, blur: 12, color: { r: 0, g: 0, b: 0, a: 0.6 } };
    const shadowed = (id: string, points: number): ShapeObject => ({ ...chart(id, points), shadow: dark });
    // 500 + 2 x 500 = 1,500 fits; the third (600 more) would take the slide past 2,048: its legacy rect.
    const objects: SlideObject[] = [chart('a', 500), shadowed('b', 500), chart('c', 600)];
    const drawn = withinDrawBudget(objects, true, true);
    expect(drawn[1]).toBe(objects[1]);
    expect(drawn[2]).not.toHaveProperty('chart');
    // The look off: the shadow is not drawn and costs nothing more; all three (1,600) fit.
    expect(withinDrawBudget(objects, true, false)).toBe(objects);
    // A shadowed chart past half its own cost draws its legacy rect anyway and costs nothing here.
    const big: SlideObject[] = [shadowed('x', 900), chart('y', 1_000), chart('z', 1_000)];
    expect(withinDrawBudget(big, true, true)).toBe(big);
  });
});
