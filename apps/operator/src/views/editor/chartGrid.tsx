import type { SlideObject } from '@ordo/domain';
import { createPortal } from 'react-dom';
import { chartGridOpen, closeChartGrid, useEditor } from './editorStore.ts';
import { ChartDataGrid } from './editorParts.tsx';

/*
 * Track K's data grid host (spec-K D6), in the editor chunk: the grid itself (ChartTools.tsx) loads the first time a
 * chart's grid opens (editorParts.tsx; deepen 2, BND). Which chart's grid is open is editor session state (editorStore
 * `chartGrid`, review finding ux-5): closed on a slide change, when its chart leaves the slide, when the editor is
 * left; never reopened by a redo or a return.
 */

export { chartGridOpen, closeChartGrid, openChartGrid } from './editorStore.ts';

/**
 * The editor's host of the data grid: the chart whose grid is open, while it is on the slide shown; closes itself
 * when that chart is gone (another slide, deleted).
 */
export function ChartDataHost({
  slideId,
  objects,
  readOnly,
}: {
  slideId: string | undefined;
  objects: readonly SlideObject[];
  readOnly: boolean;
}) {
  const openFor = useEditor(chartGridOpen);
  const o = openFor ? objects.find((x) => x.id === openFor) : undefined;
  if (!slideId || !o || o.type !== 'shape' || !o.chart || typeof document === 'undefined') return null;
  return createPortal(
    <ChartDataGrid slideId={slideId} o={o} readOnly={readOnly || !!o.locked} onClose={closeChartGrid} />,
    document.body,
  );
}
