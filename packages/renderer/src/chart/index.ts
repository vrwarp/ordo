import { registerShapeDrawer } from '../shape.ts';
import { drawChart } from './draw.ts';
import { chartReach } from './reach.ts';

/*
 * The chart drawer (track K, `ShapeObject.chart`): layout (`layout.ts`), numbers (`format.ts`) and drawing
 * (`draw.ts`). Importing this module registers the drawer with the shape dispatch (`shape.ts` `registerShapeDrawer`);
 * every renderer host registers its loader while `CHART_ON` (`loader.ts`), so a page or worker loads it the first
 * time a slide holds a chart (`loadShapeDrawers`), and until then a chart draws its legacy rect, as 0.14.0 does.
 */

export { drawChart } from './draw.ts';
export { formatValue, niceScale } from './format.ts';
export { CHART_DRAW_MAX, chartDrawable, layoutChart, type Mark } from './layout.ts';
export { chartLive } from './live.ts';
export { chartReach } from './reach.ts';

registerShapeDrawer('chart', (ctx, o, scale) => drawChart(ctx, o, scale), chartReach);
