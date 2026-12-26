import type { ChartData } from '@ordo/domain';
import { CHART_PPT_ON, pptChart } from '@ordo/domain/chartPpt.ts';
import { CHART_DRAW_COST, CHART_SHADOW_WEIGHT, chartDrawCost } from '@ordo/domain/chartCost.ts';
import { chartDrawable } from './layout.ts';

/**
 * Whether the drawer draws this chart live: a chart it lays out (`chartDrawable`) within one draw turn's cost
 * (`CHART_DRAW_COST`, points and data labels: review finding K-chart-draw-unbudgeted-on-GO-turn). Past it the shape
 * draws its legacy rect, and the converter leaves such a chart to LibreOffice's picture. Kept out of the chart core
 * set (`core.test.ts`), which imports nothing outside itself.
 */
export function chartLive(d: ChartData, shadowed = false): boolean {
  // 0.16.0 ET6: drawn with its shape's shadow, it counts `CHART_SHADOW_WEIGHT` times (domain `chartShapeCost`).
  return (
    chartDrawable(d, CHART_PPT_ON && pptChart(d)) &&
    chartDrawCost(d) * (shadowed ? CHART_SHADOW_WEIGHT : 1) <= CHART_DRAW_COST
  );
}
