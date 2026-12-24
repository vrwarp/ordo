import type { ChartGrid } from './ops/chart.ts';
import { createFrameWriter } from './lockedWrite.ts';

/**
 * ed1 EP-2 (`GRID_BATCH_ON`; read from `EDIT_LAYER_ON` before close-016 ed2-rebuild): the chart grid's store writes
 * while typing, batched to one per frame. A keystroke builds on the grid not yet written (`base`), so two cells typed in one frame both land; the last write's undo key is the
 * one the frame writes under. The cell's own input shows the typed text at once (the grid's `text` state).
 */
export function createGridBatch(
  write: (g: ChartGrid, key: string | undefined) => void,
  opts: { schedule?: (fn: () => void) => () => void } = {},
) {
  let pending: { g: ChartGrid; key: string | undefined } | undefined;
  const w = createFrameWriter<{ g: ChartGrid; key: string | undefined }>(
    (p) => {
      pending = undefined;
      write(p.g, p.key);
    },
    {
      schedule: opts.schedule,
      // Review editor-8: a write the live lock dropped is never the base of a later keystroke.
      onDrop: () => {
        pending = undefined;
      },
    },
  );
  return {
    /** The grid a keystroke edits: the pending one, else the stored one. */
    base: (stored: ChartGrid): ChartGrid => pending?.g ?? stored,
    push(g: ChartGrid, key: string | undefined) {
      pending = { g, key };
      w.push(pending);
    },
    flush: () => w.flush(),
    cancel() {
      pending = undefined;
      w.cancel();
    },
    dispose() {
      pending = undefined;
      w.dispose();
    },
  };
}
