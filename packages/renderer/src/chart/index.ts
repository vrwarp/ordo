import { rgbaCss, type ShapeObject } from '@ordo/domain';
import { CHART_PPT_ON, goalLabelled, pptChart } from '@ordo/domain/chartPpt.ts';
import { CHART_LOOK_ON } from '@ordo/domain/fx016.ts';
import { PROGRESS_LOOK_ON } from '@ordo/domain/progressLook.ts';
import { num } from '../clamp.ts';
import type { Ctx2D } from '../ctx.ts';
import { DASH_PATTERNS } from '../geom/outline.ts';
import { gradientStyle } from '../geom/paint.ts';
import { registerShapeDrawer } from '../shape.ts';
import { currentFontEnv } from '../text/fonts.ts';
import { type ChartHost, type ChartLayouts, drawChartWith, warmChartWith } from './draw.ts';
import { chartLive } from './live.ts';
import { chartReach } from './reach.ts';
import { chartsAheadOn, registerChartWarm } from './warm.ts';

/*
 * The chart drawer (track K, `ShapeObject.chart`): layout (`layout.ts`), numbers (`format.ts`) and drawing
 * (`draw.ts`). Importing this module registers the drawer with the shape dispatch (`shape.ts` `registerShapeDrawer`);
 * every renderer host registers its loader while `CHART_ON` (`loader.ts`), so a page or worker loads it the first
 * time a slide holds a chart (`loadShapeDrawers`), and until then a chart draws its legacy rect, as 0.14.0 does.
 */

export { formatValue, niceScale } from './format.ts';
export { CHART_DRAW_MAX, chartDrawable, layoutChart, type Mark } from './layout.ts';
export { chartLive } from './live.ts';
export { chartReach } from './reach.ts';

/** The drawer's host (`draw.ts` `ChartHost`): this chunk's readers, dash patterns and `chartLive`. */
const LAYOUTS: ChartLayouts = new WeakMap();
const HOST: ChartHost = {
  rgbaCss,
  num,
  dash: DASH_PATTERNS,
  live: chartLive,
  shadow: PROGRESS_LOOK_ON,
  // N7: the layout as PowerPoint draws it (bar order, axis headroom and unit, line legend keys).
  look: CHART_LOOK_ON,
  ...(CHART_PPT_ON
    ? {
        ppt: pptChart,
        goal: goalLabelled,
        // `circle` keeps a radial gradient a plain style, placed at the mark's corner.
        gradient: (ctx, g, x, y, w, h) =>
          gradientStyle(ctx, g, w, h, 0, { x0: x, y0: y }) as string | CanvasGradient,
      }
    : {}),
  // d/svc 5a (`CHARTS_AHEAD_ON`, warm.ts): the memo only while on (`?charts=inturn` off: 0.15.0's layout per draw).
  layouts: () => (chartsAheadOn() ? LAYOUTS : undefined),
};

/**
 * Draws a clamped chart shape; false (nothing drawn) when ordo does not draw this chart, and the shape draws its
 * legacy rect. The drawer is in the chart core (`draw.ts`, one copy shared by the page and worker builds); this glue
 * gives it the renderer's readers and the installed font environment.
 */
export function drawChart(ctx: Ctx2D, o: ShapeObject, scale: number, env = currentFontEnv()): boolean {
  return drawChartWith(HOST, ctx, o, scale, env);
}

registerShapeDrawer(
  'chart',
  (ctx, o, scale) => drawChart(ctx, o, scale),
  (ctx, o) => chartReach(ctx, o),
);

/**
 * d/svc 5a: lay chart shape `o` out ahead into the drawer's memo, measuring on `ctx()` (a scratch context); nothing
 * while `CHARTS_AHEAD_ON` is off. `o` must be the object the draw will draw (warm.ts `chartWarmers` gives those).
 */
export function warmChart(o: ShapeObject, ctx: () => Ctx2D | null, env = currentFontEnv()): void {
  if (!chartsAheadOn() || !o.chart) return;
  const c = ctx();
  if (c) warmChartWith(HOST, c, o, env);
}

registerChartWarm((o, ctx) => warmChart(o, ctx));
