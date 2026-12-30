import type { Presentation } from '@ordo/domain';
import { getSlide } from '../ops.ts';
import { type EditorState, useEditor } from './state.ts';

/*
 * The chart whose data grid is open (part of the editor's store, editorStore.ts).
 */

/** Is `id` a chart on slide `slideId` of `p`? */
function chartOn(p: Presentation | undefined, slideId: string | undefined, id: string): boolean {
  const o = p ? getSlide(p, slideId)?.objects.find((x) => x.id === id) : undefined;
  return o?.type === 'shape' && !!o.chart;
}

/**
 * ux-5: closes the chart data grid when its chart is no longer on the slide shown (a slide change, an undo of the
 * insert, a delete). Closed for good: a redo or going back to the slide does not reopen it. With none open (always,
 * with charts off) it writes nothing.
 */
export function closeStaleChartGrid(): void {
  const s = useEditor.getState();
  const g = s.chartGrid;
  if (g && (g.slideId !== s.slideId || !chartOn(s.draft, s.slideId, g.id)))
    useEditor.setState({ chartGrid: undefined });
}

/** ux-5: open the data grid of chart `id` on the slide shown (one at a time); nothing when it is not a chart there. */
export function openChartGrid(id: string | undefined): void {
  const s = useEditor.getState();
  if (id === undefined || !s.slideId || !chartOn(s.draft, s.slideId, id)) {
    if (s.chartGrid) useEditor.setState({ chartGrid: undefined });
    return;
  }
  useEditor.setState({ chartGrid: { slideId: s.slideId, id } });
}

/** ux-5: close the chart data grid (Done, Escape, leaving the editor). */
export function closeChartGrid(): void {
  if (useEditor.getState().chartGrid) useEditor.setState({ chartGrid: undefined });
}

/** ux-5: the id of the chart whose data grid is open on the slide shown, if any. */
export function chartGridOpen(s: EditorState = useEditor.getState()): string | undefined {
  const g = s.chartGrid;
  return g && g.slideId === s.slideId && chartOn(s.draft, s.slideId, g.id) ? g.id : undefined;
}
