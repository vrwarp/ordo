/** How the slide fits its pane. */
import { LOGICAL_HEIGHT, LOGICAL_WIDTH } from '@ordo/domain';
import { useCallback, useEffect, useRef, useState } from 'react';

/** A pane (px) the longest floating bar, a table cell's, may not fit in one row of with every word written out. */
export const NARROW_PANE = 920;
/** What a selected table has outside its box (TableCanvasOverlay.tsx): the column rail above, "+ Add row" below. */
export const TABLE_RAILS = { top: 16, bottom: 26 };

/**
 * The canvas's size in its pane (CSS px), its scale (CSS px per logical px) and its density (device px per logical
 * px): the slide fitted in the pane less its margins, times the zoom. Undefined before the pane is measured: the
 * canvas mounts no object node until then, so none is cached at a guessed size. It started from a 984 x 580 guess
 * and its ResizeObserver's report came a frame or more later: every node was cached twice at the open, the second
 * time within `CACHE_SETTLE_MS` of the first, which `nodeInBurst` reads as a burst, so the nodes were drawn live
 * until they rested (PR 69's CI: e2e/editor-whole.spec.ts (F), 3 of the slide's 13 nodes cached).
 */
export function canvasFit(
  pane: { w: number; h: number } | undefined,
  coarse: boolean,
  zoom: 'fit' | number | undefined,
  dpr: number,
): { w: number; h: number; scale: number; density: number } | undefined {
  if (!pane) return undefined;
  // Under a finger the slide keeps all the size it can: a smaller table's cells go under its handles.
  const margin = coarse ? 24 : 64;
  const fitScale = Math.min((pane.w - margin) / LOGICAL_WIDTH, (pane.h - margin) / LOGICAL_HEIGHT);
  const zoomMul = zoom && zoom !== 'fit' ? zoom : 1;
  const w = Math.max(160, LOGICAL_WIDTH * fitScale * zoomMul);
  const h = Math.max(90, LOGICAL_HEIGHT * fitScale * zoomMul);
  const scale = w / LOGICAL_WIDTH;
  return { w, h, scale, density: scale * dpr };
}

/**
 * The work area: how far the canvas goes past the slide on each side (whole CSS px), to the pane's edges, so that
 * objects and handles off the slide are drawn and take the pointer.
 */
export function workArea(
  pane: { w: number; h: number },
  size: { w: number; h: number },
  /** The least it reaches: what a slide larger than its pane has round it, scrolled to. */
  least = 0,
): { x: number; y: number } {
  return {
    x: Math.max(least, Math.floor((pane.w - size.w) / 2)),
    y: Math.max(least, Math.floor((pane.h - size.h) / 2)),
  };
}

/** What the canvas lays itself out for until its pane is measured (no object node is mounted meanwhile). */
export const PANE_BEFORE_MEASURE = { w: 984, h: 580 };

/**
 * An element's size, kept by a ResizeObserver from when it mounts (a callback ref): read when it changes, not
 * on every render of its parent (#24's floating bar was measured by a layout effect with no dependencies, a
 * layout read on every render, the caret's blink included).
 */
export function useMeasuredSize(initial: { w: number; h: number }) {
  const [size, setSize] = useState(initial);
  const ro = useRef<ResizeObserver | null>(null);
  const ref = useCallback((el: HTMLElement | null) => {
    ro.current?.disconnect();
    ro.current = null;
    if (!el) return;
    const read = () => {
      const w = el.offsetWidth;
      const h = el.offsetHeight;
      setSize((s) => (s.w === w && s.h === h ? s : { w, h }));
    };
    read();
    if (typeof ResizeObserver === 'undefined') return;
    ro.current = new ResizeObserver(read);
    ro.current.observe(el);
  }, []);
  useEffect(() => () => ro.current?.disconnect(), []);
  return [ref, size] as const;
}
