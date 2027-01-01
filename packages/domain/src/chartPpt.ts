/**
 * Charts at PowerPoint's own measures (docs/design/27, "Charts as PowerPoint draws them"). While on:
 * - the drawer lays charts out by `@ordo/renderer` `chart/ppt.ts` (margins, tick marks, axis labels, legend keys,
 *   markers, titles as measured on PowerPoint for the web's pictures) and draws area, stacked line, scatter, bubble
 *   and radar charts too; gradients and the chart style's shadow are drawn;
 * - the converter reads those kinds and the chart style's defaults (`@ordo/pptx-scene` `chart.ts`), so its version
 *   gains `LATER_BIT_CHART_PPT`;
 * - the picture key (`prerender.ts` `drawnPart`) adds `chartPpt: 1` to a chart laid out this way.
 * A chart with every axis hidden and neither title nor legend (ordo's progress bar) is laid out as before, always; one
 * whose label says its goal (`goalLabelled`) is not, so that the label is the same with a title and without.
 * Off: the layout and the kinds of before.
 */
export const CHART_PPT_ON = true;

type ChartLike = {
  groups?: readonly { kind?: unknown }[] | undefined;
  axes?: readonly { hidden?: boolean | undefined }[] | undefined;
  title?: unknown;
  legend?: unknown;
};

type GoalLike = {
  kind?: unknown;
  dir?: unknown;
  overlap?: unknown;
  series?: readonly { labels?: { show?: unknown; sep?: unknown } | undefined }[] | undefined;
};

/** What joins the amount and the goal in a progress chart's label ("$40,000 of $100,000"). */
export const GOAL_LABEL_SEP = ' of ';

/**
 * Whether `d` is ordo's own progress chart with the goal in its label: one bar over another, both axes hidden, the
 * upper bar's label "value of category". PowerPoint always writes a category before a value, and so does the drawer
 * (`chart/ppt.ts`), which would say "$100,000 of $40,000"; this label keeps the order it is stored in, and its picture
 * key says so (`chartGoal`).
 */
export function goalLabelled(d: ChartLike | undefined | null): boolean {
  const g = Array.isArray(d?.groups) && d.groups.length === 1 ? (d.groups[0] as GoalLike) : undefined;
  if (g?.kind !== 'bar' || g.dir !== 'bar' || g.overlap !== 100 || g.series?.length !== 2) return false;
  if (d?.axes?.length !== 2 || !d.axes.every((a) => a?.hidden === true)) return false;
  const l = g.series[1]?.labels;
  return (
    l?.sep === GOAL_LABEL_SEP && Array.isArray(l.show) && l.show[0] === 'value' && l.show[1] === 'category'
  );
}

/** Whether `d` is laid out at PowerPoint's measures: every chart but a bare bar chart (the progress bar). */
export function pptChart(d: ChartLike | undefined | null): boolean {
  if (!d || !Array.isArray(d.groups)) return false;
  if (goalLabelled(d)) return true;
  const bare =
    !d.title &&
    !d.legend &&
    Array.isArray(d.axes) &&
    d.axes.length > 0 &&
    d.axes.every((a) => a?.hidden === true) &&
    d.groups.every((g) => g?.kind === 'bar');
  return !bare;
}
