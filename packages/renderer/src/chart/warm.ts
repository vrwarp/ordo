import type { ShapeObject, Slide } from '@ordo/domain';
import { drawableContent } from '../content.ts';
import type { Ctx2D } from '../ctx.ts';
import { withinDrawBudget } from '../geombudget.ts';

/**
 * d/svc item 5a (0.16.0 track SS): a chart's layout made ahead of the GO's draw turn. bench:goturn's "both caps" case at
 * 3840 (two 1,024-unit charts over four effect pictures) stepped its draw turn at p95 58 ms against the 50 ms step;
 * the charts are laid out and painted inside it. On: each chart on the slide is laid out in a warm step of its own (the
 * asset worker runs them after the picture-effect warmers, `pictureEffectWarmers`), memoised by its clamped data, its
 * box and the font environment's generation (`draw.ts`), so the draw turn only paints the same marks: the same pixels.
 * Off: laid out in the draw turn (0.15.0). A compile-time constant read as an injected default and tested both ways; a
 * test never edits it. Per window, `?charts=inturn` turns it off (`setChartsAhead`, the asset worker's drawing switches).
 */
export const CHARTS_AHEAD_ON = true;

let ahead = CHARTS_AHEAD_ON;

/** Whether chart layouts are memoised and made ahead in this realm (the window's `?charts=inturn` turns it off). */
export function chartsAheadOn(): boolean {
  return ahead;
}

/** Set by the asset worker's drawing switches (`?charts=inturn`: false). */
export function setChartsAhead(on: boolean): void {
  ahead = on;
}

/** Lays one chart out into the memo (the chart chunk's `warmChart`, registered when it loads). */
type Warm = (o: ShapeObject, ctx: () => Ctx2D | null) => void;
let warm: Warm | undefined;

/** The chart chunk registers its `warmChart` when it loads (index.ts); until then no chart is warmed. */
export function registerChartWarm(w: Warm): void {
  warm = w;
}

/**
 * The steps laying out `rawSlide`'s charts ahead, one a chart, in the draw's order (the objects `drawableContent`
 * gives, within the draw budget: the very objects, so the memo is the one the draw reads). `ctx` gives a scratch
 * context to measure text on. Off (`on`, default `chartsAheadOn()`), or before the chart chunk loaded: none.
 */
export function chartWarmers(
  rawSlide: Slide,
  _scale: number,
  ctx: () => Ctx2D | null,
  on: boolean = chartsAheadOn(),
): (() => void)[] {
  if (!on || !warm) return [];
  const w = warm;
  const out: (() => void)[] = [];
  for (const o of withinDrawBudget(drawableContent(rawSlide).objects))
    if (o.type === 'shape' && o.chart !== undefined) out.push(() => w(o, ctx));
  return out;
}
