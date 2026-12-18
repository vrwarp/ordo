import { CHART_ON } from '@ordo/domain/charts.ts';
import { registerShapeDrawerLoader } from '../shape.ts';

/**
 * Register the chart drawer's loader (`chart/index.ts`, imported the first time a slide holds a chart) while charts
 * are on (`on`, default `CHART_ON`); off, nothing is registered and a chart shape draws its legacy rect, as 0.14.0.
 * Called by every renderer host: the renderer's index (outputs, stage, thumbnails, editor) and the bake (`bake.ts`,
 * the bake and prerender workers). Returns its unregistration.
 */
export function registerChartLoader(on: boolean = CHART_ON): () => void {
  return on ? registerShapeDrawerLoader('chart', () => import('./index.ts')) : () => undefined;
}
