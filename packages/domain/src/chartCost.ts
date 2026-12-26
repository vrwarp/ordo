import { PROGRESS_LOOK_ON } from './progressLook.ts';
import type { ChartData } from './schemas.ts';

/*
 * Track K (review finding K-chart-draw-unbudgeted-on-GO-turn): what a chart costs to draw in one synchronous turn. A
 * chart has no prepare step and no unit, so a hurried GO draws it in full inside its one draw turn: its bars, slices
 * and line points and its data labels (one `fillText` each) are the work. Measured at 3840 in Chromium on 2 CPUs
 * (taskset -c 0,1, warm canvas): about 10-12 ms per 1,024 units; a chart at the converter's caps (2,048 cells with
 * value and category labels) took 35-40 ms alone, several such charts on one slide far past the 50 ms step.
 *
 * So the drawer draws a chart only within `CHART_DRAW_COST`, and a slide's charts together only within
 * `CHART_SLIDE_COST` (in z-order; a chart past it draws its legacy rect), and the converter leaves a chart past either
 * to LibreOffice's picture (one drawImage), as 0.14.0 drew every chart. Every chart the editor's grid can make (24
 * categories x 8 series, labels on: 384) is well inside.
 */

/** Units one chart may cost to be drawn live (about 10-12 ms at 3840 on 2 CPUs). */
export const CHART_DRAW_COST = 1_024;
/** Units a slide's charts may cost together (about 20-25 ms at 3840 on 2 CPUs). */
export const CHART_SLIDE_COST = 2_048;

type Labels = { show?: unknown } | null | undefined;
const shows = (l: Labels): boolean => !!l && Array.isArray(l.show) && l.show.length > 0;

/**
 * A chart's drawing cost: each point (a bar, a slice, a line or area vertex) and each data label drawn is one unit.
 * A point drawn as a solid (`ChartData.view`) is three faces, two of them painted twice: `CHART_SOLID_WEIGHT`. A bar or
 * bubble with its chart style's shadow (`ChartData.effect`) is drawn with a blurred copy: `CHART_SHADOW_WEIGHT`.
 * Pure, bounded by the schema's own limits, never throws.
 */
export function chartDrawCost(d: ChartData | undefined): number {
  const groups = d && Array.isArray(d.groups) ? d.groups : [];
  let cost = 0;
  for (const g of groups) {
    const each = d?.view
      ? CHART_SOLID_WEIGHT
      : d?.effect && (g?.kind === 'bar' || g?.kind === 'bubble')
        ? CHART_SHADOW_WEIGHT
        : 1;
    const series = g && Array.isArray(g.series) ? g.series : [];
    for (const s of series) {
      const n = s && Array.isArray(s.values) ? s.values.length : 0;
      cost += n * each;
      if (shows(s.labels ?? g.labels)) cost += n;
      else if (Array.isArray(s.points)) for (const p of s.points) if (shows(p?.[1]?.labels)) cost++;
    }
  }
  return cost;
}

/**
 * 0.16.0 ET6 (`PROGRESS_LOOK_ON`): a chart drawn with its shape's own shadow costs this many times its marks (the
 * canvas draws each mark's blurred shadow copy too, about the work of the mark again).
 */
export const CHART_SHADOW_WEIGHT = 2;
/** A solid's three faces and the shade over two of them, over a flat mark. */
export const CHART_SOLID_WEIGHT = 4;

type Shadowish = { color?: { a?: unknown } | null } | null | undefined;

/** Whether the drawer draws this chart shape's own shadow: the look on and a shadow of some alpha (`chart/draw.ts`). */
export function chartShadowed(o: { shadow?: Shadowish }, look: boolean = PROGRESS_LOOK_ON): boolean {
  const a = look ? o?.shadow?.color?.a : undefined;
  return typeof a === 'number' && a > 0;
}

/**
 * A chart shape's drawing cost (`chartDrawCost` of its data), times `CHART_SHADOW_WEIGHT` when it is drawn with its
 * shadow (`chartShadowed`). Pure, never throws.
 */
export function chartShapeCost(
  o: { chart?: ChartData | null; shadow?: Shadowish },
  look: boolean = PROGRESS_LOOK_ON,
): number {
  const c = chartDrawCost(o?.chart ?? undefined);
  return chartShadowed(o, look) ? c * CHART_SHADOW_WEIGHT : c;
}
