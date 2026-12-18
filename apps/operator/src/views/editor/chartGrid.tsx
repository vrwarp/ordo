import type { SlideObject } from '@ordo/domain';
import { createPortal } from 'react-dom';
import { create } from 'zustand';
import { ChartDataGrid } from './editorParts.tsx';

/*
 * Track K's data grid host and its open state (spec-K D6), in the editor chunk: the grid itself (ChartTools.tsx) loads
 * the first time a chart's grid opens (editorParts.tsx; deepen 2, BND).
 */

/** Which chart's data grid is open (one at a time), by object id. */
export const useChartGrid = create<{ openFor: string | undefined }>(() => ({ openFor: undefined }));
export function openChartGrid(id: string | undefined): void {
  useChartGrid.setState({ openFor: id });
}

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
  const openFor = useChartGrid((s) => s.openFor);
  const o = openFor ? objects.find((x) => x.id === openFor) : undefined;
  if (!slideId || !o || o.type !== 'shape' || !o.chart || typeof document === 'undefined') return null;
  return createPortal(
    <ChartDataGrid
      slideId={slideId}
      o={o}
      readOnly={readOnly || !!o.locked}
      onClose={() => openChartGrid(undefined)}
    />,
    document.body,
  );
}
