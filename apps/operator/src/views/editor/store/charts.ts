import type { Presentation } from '@ordo/domain';

/*
 * What follows an edit in the charts of a deck (ops/chartTheme.ts), which is loaded with the chart tools, or once a deck
 * with a chart is open: a deck without one never needs it.
 */

type Follow = (was: Presentation, next: Presentation) => Presentation;
let follow: Follow | undefined;
export function setChartFollow(fn: Follow): void {
  follow = fn;
}

const hasChart = (p: Presentation) =>
  p.sections.some((sec) => sec.slides.some((s) => s.objects.some((o) => o.type === 'shape' && !!o.chart)));

/** Loads it where `p` has a chart. */
export function chartsReady(p: Presentation | undefined): void {
  if (p && !follow && hasChart(p)) void import('../ops/chartTheme.ts').catch(() => undefined);
}

export function followCharts(was: Presentation, next: Presentation): Presentation {
  if (follow) return follow(was, next);
  chartsReady(next);
  return next;
}
