import type { ChartData } from '@ordo/domain';
import { CHART_DRAW_COST, chartDrawCost } from '@ordo/domain/chartCost.ts';
import { chartDrawable } from './layout.ts';

/**
 * Whether the drawer draws this chart live: a chart it lays out (`chartDrawable`) within one draw turn's cost
 * (`CHART_DRAW_COST`, points and data labels: review finding K-chart-draw-unbudgeted-on-GO-turn). Past it the shape
 * draws its legacy rect, and the converter leaves such a chart to LibreOffice's picture. Kept out of the chart core
 * set (`core.test.ts`), which imports nothing outside itself.
 */
export function chartLive(d: ChartData): boolean {
  return chartDrawable(d) && chartDrawCost(d) <= CHART_DRAW_COST;
}
