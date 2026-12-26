/**
 * Charts at PowerPoint's own measures (docs/design/27, "Charts as PowerPoint draws them"). While on:
 * - the drawer lays charts out by `@ordo/renderer` `chart/ppt.ts` (margins, tick marks, axis labels, legend keys,
 *   markers, titles as measured on PowerPoint for the web's pictures) and draws area, stacked line, scatter, bubble
 *   and radar charts too; gradients and the chart style's shadow are drawn;
 * - the converter reads those kinds and the chart style's defaults (`@ordo/pptx-scene` `chart.ts`), so its version
 *   gains `VERSION_BIT_CHART_PPT`;
 * - the picture key (`prerender.ts` `drawnPart`) adds `chartPpt: 1` to a chart laid out this way.
 * A chart with every axis hidden and neither title nor legend (ordo's progress bar) is laid out as before, always.
 * Off: the layout and the kinds of before.
 */
export const CHART_PPT_ON = true;

type ChartLike = {
  groups?: readonly { kind?: unknown }[] | undefined;
  axes?: readonly { hidden?: boolean | undefined }[] | undefined;
  title?: unknown;
  legend?: unknown;
};

/** Whether `d` is laid out at PowerPoint's measures: every chart but a bare bar chart (the progress bar). */
export function pptChart(d: ChartLike | undefined | null): boolean {
  if (!d || !Array.isArray(d.groups)) return false;
  const bare =
    !d.title &&
    !d.legend &&
    Array.isArray(d.axes) &&
    d.axes.length > 0 &&
    d.axes.every((a) => a?.hidden === true) &&
    d.groups.every((g) => g?.kind === 'bar');
  return !bare;
}
