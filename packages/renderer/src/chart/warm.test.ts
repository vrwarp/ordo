import type { ChartData, ShapeObject, Slide } from '@ordo/domain';
import { describe, expect, it } from 'vitest';
import { drawableContent } from '../content.ts';
import { traceCtx } from '../trace.test-util.ts';
import { chartLayoutCount } from './draw.ts';
import { drawChart, warmChart } from './index.ts';
import { CHARTS_AHEAD_ON, chartWarmers, chartsAheadOn, setChartsAhead } from './warm.ts';

/*
 * d/svc item 5a (0.16.0 SS, `CHARTS_AHEAD_ON`): a chart's layout is made ahead of the GO's draw turn, in a warm step
 * of its own (as `pictureEffectWarmers` makes effect layers), memoised by the clamped chart data, its box and the font
 * environment's generation; the draw turn then only paints, the same marks. Off (or `?charts=inturn`): laid out in
 * the draw turn (0.15.0).
 */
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
const slideOf = (...objects: ShapeObject[]): Slide => ({ id: 's', objects }) as unknown as Slide;
const env = (generation: number) => ({ font: () => '36px Inter', generation });

describe('charts laid out ahead (CHARTS_AHEAD_ON)', () => {
  it('is on in this build', () => {
    expect(CHARTS_AHEAD_ON).toBe(true);
    expect(chartsAheadOn()).toBe(true);
  });

  it('one warm step per chart; after them the draw lays out none of them, and paints the same calls', () => {
    const a = shape(data);
    const b = shape({ ...data, title: { text: 'Other', style: 0 } }, { id: 'd' });
    const slide = slideOf(a, b);
    const steps = chartWarmers(slide, 1, () => traceCtx(10, 10), true);
    expect(steps).toHaveLength(2);
    const before = chartLayoutCount.n;
    for (const s of steps) s();
    expect(chartLayoutCount.n - before).toBe(2);
    const warmDraw = traceCtx(1920, 1080);
    const n0 = chartLayoutCount.n;
    // The draw draws the slide's drawable objects (raster.ts), the ones the warmers laid out.
    for (const o of drawableContent(slide).objects) drawChart(warmDraw, o as ShapeObject, 1);
    expect(chartLayoutCount.n - n0, 'the draw turn lays out nothing warmed').toBe(0);
    // Same calls as a draw laid out in its turn (off).
    setChartsAhead(false);
    try {
      const cold = traceCtx(1920, 1080);
      for (const o of slideOf(
        shape(data),
        shape({ ...data, title: { text: 'Other', style: 0 } }, { id: 'd' }),
      ).objects)
        drawChart(cold, o as ShapeObject, 1);
      // The measuring calls (font set, measureText) ran on the scratch context ahead; every painting call is the same.
      const paints = (t: typeof cold.trace) =>
        t.filter((e) => !(e[0] === 'call' && e[1] === 'measureText') && !(e[0] === 'set' && e[1] === 'font'));
      expect(paints(warmDraw.trace)).toEqual(paints(cold.trace));
      expect(paints(warmDraw.trace).length).toBeGreaterThan(50);
    } finally {
      setChartsAhead(true);
    }
  });

  it('off: no warm steps, and every draw lays out', () => {
    expect(chartWarmers(slideOf(shape(data)), 1, () => traceCtx(10, 10), false)).toEqual([]);
    setChartsAhead(false);
    try {
      const o = shape(data);
      warmChart(o, () => traceCtx(10, 10));
      const n0 = chartLayoutCount.n;
      drawChart(traceCtx(1920, 1080), o, 1);
      expect(chartLayoutCount.n - n0).toBe(1);
    } finally {
      setChartsAhead(true);
    }
  });

  it('a font generation change, a new size or new data misses the memo', () => {
    const o = shape(data);
    warmChart(o, () => traceCtx(10, 10), env(1));
    let n0 = chartLayoutCount.n;
    drawChart(traceCtx(1920, 1080), o, 1, env(1));
    expect(chartLayoutCount.n - n0).toBe(0);
    n0 = chartLayoutCount.n;
    drawChart(traceCtx(1920, 1080), o, 1, env(2));
    expect(chartLayoutCount.n - n0, 'a face loaded since').toBe(1);
    n0 = chartLayoutCount.n;
    drawChart(traceCtx(1920, 1080), { ...o, box: { ...o.box, w: 900 } }, 1, env(2));
    expect(chartLayoutCount.n - n0, 'another size').toBe(1);
    n0 = chartLayoutCount.n;
    drawChart(traceCtx(1920, 1080), { ...o, chart: { ...data, categories: ['X', 'Y', 'Z'] } }, 1, env(2));
    expect(chartLayoutCount.n - n0, 'edited data').toBe(1);
  });
});
