import type { ChartData, ShapeObject } from '@ordo/domain';
import { m9Chart } from '@ordo/domain/m9.test-util.ts';
import { describe, expect, it } from 'vitest';
import { drawShapeObject, shapeDrawerReach } from '../shape.ts';
import { traceCtx } from '../trace.test-util.ts';
import { drawChart } from './index.ts';

const white = { r: 255, g: 255, b: 255, a: 1 };
const data: ChartData = {
  unit: 2,
  categories: ['A', 'B', 'C'],
  groups: [
    {
      kind: 'bar',
      dir: 'col',
      series: [{ name: 'Giving', values: [3, 5, 2], fill: 0, labels: { show: ['value'] } }],
    },
  ],
  axes: [
    { dim: 'x', kind: 'cat', pos: 'b' },
    { dim: 'y', kind: 'val', pos: 'l', grid: 0 },
  ],
  title: { text: 'Giving', style: 0 },
  legend: { pos: 'b', text: 0 },
  fills: [{ color: { r: 200, g: 0, b: 0, a: 1 } }],
  lines: [{ width: 2, color: { r: 128, g: 128, b: 128, a: 1 } }],
  texts: [{ fontFamily: 'Inter', fontSizePx: 36, color: white }],
};
const shape = (chart: ChartData | undefined, extra: Partial<ShapeObject> = {}): ShapeObject => ({
  id: 'c',
  type: 'shape',
  box: { x: 100, y: 50, w: 1200, h: 700, rotation: 0 },
  shape: 'rect',
  opacity: 1,
  radius: 0,
  ...(chart ? { chart } : {}),
  ...extra,
});
const calls = (ctx: ReturnType<typeof traceCtx>, name: string) =>
  ctx.trace.filter((e) => e[0] === 'call' && e[1] === name);

describe('the chart drawer (track K)', () => {
  it('draws the bars in their fill, the gridlines, the title, legend, axis and data labels', () => {
    const ctx = traceCtx(1920, 1080);
    expect(drawChart(ctx, shape(data), 1)).toBe(true);
    const texts = calls(ctx, 'fillText').map((e) => e[2]);
    expect(texts).toEqual(expect.arrayContaining(['Giving', 'A', 'B', 'C', '3', '5', '2']));
    expect(
      ctx.trace.some((e) => e[0] === 'set' && e[1] === 'fillStyle' && String(e[2]).includes('200')),
    ).toBe(true);
    expect(calls(ctx, 'stroke').length).toBeGreaterThan(0);
    // Every save is restored.
    expect(calls(ctx, 'save').length).toBe(calls(ctx, 'restore').length);
  });

  it('is registered with the shape dispatch: a chart shape no longer draws its legacy rect', () => {
    const ctx = traceCtx(1920, 1080);
    expect(drawShapeObject(ctx, shape(data, { fill: { r: 1, g: 2, b: 3, a: 1 } }), 0.5)).toBe(true);
    expect(calls(ctx, 'fillText').length).toBeGreaterThan(0);
    expect(shapeDrawerReach(ctx, shape(data))).toMatchObject({ w: expect.any(Number) });
  });

  it('draws the M9 fixture chart and a pie', () => {
    expect(drawChart(traceCtx(1920, 1080), shape(m9Chart()), 1)).toBe(true);
    const pie: ChartData = {
      ...data,
      groups: [{ kind: 'doughnut', hole: 50, series: [{ values: [1, 2, 3] }] }],
    };
    const ctx = traceCtx(1920, 1080);
    expect(drawChart(ctx, shape(pie), 1)).toBe(true);
    expect(calls(ctx, 'arc').length).toBe(6);
  });

  it('turns with the box and scales to the device', () => {
    const ctx = traceCtx(960, 540);
    drawChart(ctx, shape(data, { box: { x: 0, y: 0, w: 800, h: 600, rotation: 30 } }), 0.5);
    expect(calls(ctx, 'rotate')[0]?.[2]).toBeCloseTo(Math.PI / 6, 6);
    expect(calls(ctx, 'scale')[0]?.slice(2)).toEqual([0.5, 0.5]);
  });

  it('leaves what it does not draw to the legacy rect (false, nothing drawn)', () => {
    const ctx = traceCtx(1920, 1080);
    const scatter: ChartData = { ...data, groups: [{ kind: 'scatter', series: [{ values: [1] }] }] };
    expect(drawChart(ctx, shape(scatter), 1)).toBe(false);
    expect(drawChart(ctx, shape(undefined), 1)).toBe(false);
    // Past one draw turn's cost (review finding K-chart-draw-unbudgeted-on-GO-turn): 2,048 points with labels.
    const dense: ChartData = {
      ...data,
      groups: [
        {
          kind: 'bar',
          labels: { show: ['value'] },
          series: Array.from({ length: 32 }, () => ({ values: Array(64).fill(1), fill: 0 })),
        },
      ],
    };
    expect(drawChart(ctx, shape(dense), 1)).toBe(false);
    expect(ctx.trace.filter((e) => e[0] === 'call')).toEqual([]);
    expect(shapeDrawerReach(ctx, shape(scatter))).toBeUndefined();
    expect(shapeDrawerReach(ctx, shape(dense))).toBeUndefined();
  });

  it('draws nothing at opacity 0, and never throws on hostile sizes', () => {
    const ctx = traceCtx(1920, 1080);
    expect(drawChart(ctx, shape(data, { opacity: 0 }), 1)).toBe(true);
    expect(calls(ctx, 'fillText')).toEqual([]);
    for (const box of [
      { x: 0, y: 0, w: 0, h: 0, rotation: 0 },
      { x: -1e5, y: 1e5, w: 1e5, h: 1, rotation: 36_000 },
    ])
      expect(() => drawChart(traceCtx(100, 100), shape(data, { box }), 8)).not.toThrow();
  });
});

describe('0.18 ET6: a chart shape draws its own shadow (PROGRESS_LOOK_ON)', async () => {
  const { drawChartWith } = await import('./draw.ts');
  const { chartReach } = await import('./reach.ts');
  const { rgbaCss } = await import('@ordo/domain');
  const { num } = await import('../clamp.ts');
  const { DASH_PATTERNS } = await import('../geom/outline.ts');
  const { chartLive } = await import('./live.ts');
  const { currentFontEnv } = await import('../text/fonts.ts');
  const host = (shadow: boolean) => ({ rgbaCss, num, dash: DASH_PATTERNS, live: chartLive, shadow });
  const dark = { dx: 0, dy: 4, blur: 12, color: { r: 0, g: 0, b: 0, a: 0.6 } };
  const sets = (ctx: ReturnType<typeof traceCtx>, name: string) =>
    ctx.trace.filter((e) => e[0] === 'set' && e[1] === name).map((e) => e[2]);
  it('sets the shadow (scaled) only with the switch and a shadow, inside save/restore', () => {
    const on = traceCtx();
    drawChartWith(host(true), on, shape(data, { shadow: dark }), 2, currentFontEnv());
    expect(sets(on, 'shadowBlur')).toEqual([24]);
    expect(sets(on, 'shadowOffsetY')).toEqual([8]);
    const firstSet = on.trace.findIndex((e) => e[0] === 'set' && e[1] === 'shadowBlur');
    const lastRestore = on.trace.map((e) => e[1]).lastIndexOf('restore');
    expect(on.trace.findIndex((e) => e[1] === 'save')).toBeLessThan(firstSet);
    expect(lastRestore).toBeGreaterThan(firstSet);
    for (const [sw, o] of [
      [false, shape(data, { shadow: dark })],
      [true, shape(data)],
    ] as const) {
      const ctx = traceCtx();
      drawChartWith(host(sw), ctx, o, 2, currentFontEnv());
      expect(sets(ctx, 'shadowBlur')).toEqual([]);
    }
  });
  it('off: the very calls of a chart without a shadow', () => {
    const a = traceCtx();
    const b = traceCtx();
    drawChartWith(host(false), a, shape(data, { shadow: dark }), 1, currentFontEnv());
    drawChartWith(host(false), b, shape(data), 1, currentFontEnv());
    expect(a.trace).toEqual(b.trace);
  });
  it('counts a shadowed chart at 2x its cost: past half of CHART_DRAW_COST it draws its legacy rect (0.16.0 ET6)', async () => {
    const { CHART_DRAW_COST } = await import('@ordo/domain/chartCost.ts');
    const half = (n: number): ChartData => ({
      ...data,
      categories: undefined,
      groups: [{ kind: 'bar', dir: 'col', series: [{ values: Array(n).fill(1), fill: 0 }] }],
    });
    const fits = half(CHART_DRAW_COST / 2);
    const over = half(CHART_DRAW_COST / 2 + 1);
    expect(drawChartWith(host(true), traceCtx(), shape(fits, { shadow: dark }), 1, currentFontEnv())).toBe(
      true,
    );
    expect(drawChartWith(host(true), traceCtx(), shape(over, { shadow: dark }), 1, currentFontEnv())).toBe(
      false,
    );
    // Without a shadow, or with the look off, the same chart is within its own cost and drawn.
    expect(drawChartWith(host(true), traceCtx(), shape(over), 1, currentFontEnv())).toBe(true);
    expect(drawChartWith(host(false), traceCtx(), shape(over, { shadow: dark }), 1, currentFontEnv())).toBe(
      true,
    );
  });
  it("a turned chart casts its shadow on the slide's axes (device px, as every drawer and the screens do)", () => {
    for (const rotation of [0, 90, 180, 33]) {
      const ctx = traceCtx();
      const o = shape(data, {
        shadow: { ...dark, dx: 6, dy: 4 },
        box: { x: 100, y: 50, w: 1200, h: 700, rotation },
      });
      drawChartWith(host(true), ctx, o, 2, currentFontEnv());
      expect([sets(ctx, 'shadowOffsetX'), sets(ctx, 'shadowOffsetY')]).toEqual([[12], [8]]);
    }
  });
  it('the reach grows by the shadow with the switch', () => {
    const o = shape(data, { shadow: dark });
    const off = chartReach(traceCtx(), o, false)!;
    const on = chartReach(traceCtx(), o, true)!;
    expect(on.w - off.w).toBeCloseTo(2 * (4 + 18), 6);
  });
});
