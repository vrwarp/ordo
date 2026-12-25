import type { SlideObject } from '@ordo/domain';
import { type PointerEvent as ReactPointerEvent, useLayoutEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { Icon } from '../../components/Icons.tsx';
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
  docked,
}: {
  slideId: string | undefined;
  objects: readonly SlideObject[];
  readOnly: boolean;
  /** 0.18 ET5 (`CHART_DOCK_ON`): the grid is in the editor's dock (`ChartDataDockHost`), not over the page. */
  docked?: boolean;
}) {
  const openFor = useEditor(chartGridOpen);
  const o = openFor ? objects.find((x) => x.id === openFor) : undefined;
  if (docked) return null;
  if (!slideId || !o || o.type !== 'shape' || !o.chart || typeof document === 'undefined') return null;
  return createPortal(
    <ChartDataGrid slideId={slideId} o={o} readOnly={readOnly || !!o.locked} onClose={closeChartGrid} />,
    document.body,
  );
}

// ---- 0.18 ET5 (`CHART_DOCK_ON`): the data grid docked above the speaker notes ----------------------------------

const LS_DOCK_H = 'ordo.editor.chartDockH';
const LS_DOCK_COLLAPSED = 'ordo.editor.chartDockCollapsed';
/** The dock's smallest height (px) and its largest share of the editor's centre column. */
export const CHART_DOCK_MIN = 120;
export const CHART_DOCK_MAX_SHARE = 0.6;
export const CHART_DOCK_DEFAULT = 240;

type Store = Pick<Storage, 'getItem' | 'setItem'> | undefined;
const storage = (): Store => {
  try {
    return typeof localStorage === 'undefined' ? undefined : localStorage;
  } catch {
    return undefined;
  }
};

/** The dock height clamped to 120 px .. 60% of the centre column (`column` px; unknown: no upper clamp but 2000). */
export function clampDockHeight(h: number, column?: number): number {
  const max =
    column && column > 0 ? Math.max(CHART_DOCK_MIN, Math.floor(column * CHART_DOCK_MAX_SHARE)) : 2000;
  if (!Number.isFinite(h)) return CHART_DOCK_DEFAULT;
  return Math.max(CHART_DOCK_MIN, Math.min(max, Math.round(h)));
}

/** The remembered dock height and collapsed state (per viewer, localStorage; private mode: the defaults). */
export function readDockState(s: Store = storage()): { height: number; collapsed: boolean } {
  try {
    const raw = s?.getItem(LS_DOCK_H);
    const h = raw === null || raw === undefined ? Number.NaN : Number(raw);
    return {
      height: Number.isFinite(h) ? clampDockHeight(h) : CHART_DOCK_DEFAULT,
      collapsed: s?.getItem(LS_DOCK_COLLAPSED) === '1',
    };
  } catch {
    return { height: CHART_DOCK_DEFAULT, collapsed: false };
  }
}

export function writeDockState(next: { height?: number; collapsed?: boolean }, s: Store = storage()): void {
  try {
    if (next.height !== undefined) s?.setItem(LS_DOCK_H, String(next.height));
    if (next.collapsed !== undefined) s?.setItem(LS_DOCK_COLLAPSED, next.collapsed ? '1' : '0');
  } catch {
    /* private mode, full storage */
  }
}

/**
 * The docked data grid (`CHART_DOCK_ON`): in the editor's centre column between the canvas and the speaker notes, so
 * the canvas pane shrinks and the slide refits above it (the chart stays visible). A header bar collapses it to one
 * line; its top edge resizes it (120 px .. 60% of the column), both remembered per viewer. On a phone (or a narrow
 * window) a bottom sheet (`sheet`).
 */
export function ChartDataDockHost({
  slideId,
  objects,
  readOnly,
  sheet,
}: {
  slideId: string | undefined;
  objects: readonly SlideObject[];
  readOnly: boolean;
  sheet?: boolean;
}) {
  const openFor = useEditor(chartGridOpen);
  const [state, setState] = useState(readDockState);
  const dockRef = useRef<HTMLDivElement | null>(null);
  const o = openFor ? objects.find((x) => x.id === openFor) : undefined;
  const shown = !!slideId && !!o && o.type === 'shape' && !!o.chart;
  // Deepen 1: the bottom sheet floats over the bottom of the centre column; the column is padded by the part of it
  // the sheet covers, so the canvas pane shrinks and the slide refits above it (the chart is never under the sheet).
  // Its size changes (a drag, collapsed, a rotation) reach `pad` through the observer.
  useLayoutEffect(() => {
    const el = dockRef.current;
    const column = el?.parentElement;
    if (!sheet || !shown || !el || !column) return;
    const pad = () => {
      const cover = column.getBoundingClientRect().bottom - el.getBoundingClientRect().top;
      const px = `${Math.max(0, Math.ceil(cover))}px`;
      if (column.style.paddingBottom !== px) column.style.paddingBottom = px;
    };
    column.style.paddingBottom = '';
    pad();
    const ro = typeof ResizeObserver === 'undefined' ? undefined : new ResizeObserver(pad);
    ro?.observe(el);
    ro?.observe(column);
    window.addEventListener('resize', pad);
    return () => {
      ro?.disconnect();
      window.removeEventListener('resize', pad);
      column.style.paddingBottom = '';
    };
  }, [sheet, shown]);
  if (!shown || !slideId || !o || o.type !== 'shape') return null;
  const collapse = (collapsed: boolean) => {
    setState((s) => ({ ...s, collapsed }));
    writeDockState({ collapsed });
  };
  const onResizeStart = (e: ReactPointerEvent<HTMLDivElement>) => {
    e.preventDefault();
    const startY = e.clientY;
    const startH = state.height;
    // The sheet's column is the window (it floats over the whole bottom); the dock's, the editor's centre column.
    const column = sheet
      ? window.innerHeight
      : (e.currentTarget.closest('.stagewrap') as HTMLElement | null)?.getBoundingClientRect().height;
    let frame = 0;
    let want = startH;
    const move = (ev: PointerEvent) => {
      want = clampDockHeight(startH + (startY - ev.clientY), column);
      if (frame) return;
      frame = requestAnimationFrame(() => {
        frame = 0;
        setState((s) => ({ ...s, height: want }));
      });
    };
    const up = () => {
      window.removeEventListener('pointermove', move);
      window.removeEventListener('pointerup', up);
      if (frame) cancelAnimationFrame(frame);
      setState((s) => ({ ...s, height: want }));
      writeDockState({ height: want });
    };
    window.addEventListener('pointermove', move);
    window.addEventListener('pointerup', up);
  };
  return (
    <div
      ref={dockRef}
      className={`chart-dock${state.collapsed ? ' collapsed' : ''}${sheet ? ' sheet' : ''}`}
      style={state.collapsed ? undefined : { height: state.height }}
      data-chart-dock=""
    >
      {!state.collapsed && (
        <div
          className="chart-dock-resize"
          role="separator"
          aria-orientation="horizontal"
          aria-label="Resize chart data"
          onPointerDown={onResizeStart}
        />
      )}
      <button
        type="button"
        className="chart-dock-toggle small ghost"
        aria-expanded={!state.collapsed}
        aria-label={state.collapsed ? 'Show chart data' : 'Hide chart data'}
        onClick={() => collapse(!state.collapsed)}
      >
        {state.collapsed && 'Chart data '}
        <Icon name={state.collapsed ? 'arrowUp' : 'chevronDown'} size={12} />
      </button>
      {!state.collapsed && (
        <ChartDataGrid
          slideId={slideId}
          o={o}
          readOnly={readOnly || !!o.locked}
          onClose={closeChartGrid}
          docked
        />
      )}
    </div>
  );
}
