/** Tables on the canvas: their layout (from the table kit, loaded with the first table), and presses on their cells. */
import type { Box, ShapeObject, SlideObject, TextObject } from '@ordo/domain';
import type * as TableKit from '@ordo/renderer/table/index.ts';
import { doublePress } from '../doublePress.ts';
import {
  currentSlide,
  selectCell,
  selectCellRange,
  setTextRange,
  startInlineEditing,
  type TextTarget,
  useEditor,
} from '../editorStore.ts';
import { tabCell } from '../actions.ts';
import { isLocked } from '../ops/group.ts';
import { rangeOfCells } from '../ops/table.ts';
import { markTableKitLoaded } from '../tableKitState.ts';
import { imageListeners } from './images.ts';
import { getMeasureCtx } from './text.ts';

// ---- tables: the cell editing kit (design/15 "Table editing") ----
/**
 * The renderer's table module (its drawer, layout and cell edit views), the one `loadShapeDrawers` loads for a
 * table: loaded with the first table the canvas shows, so the editor's own chunk holds no table code. Until it
 * is, a table is drawn as its legacy shape and selected as a whole.
 */
let tableKit: typeof TableKit | undefined;
let tableKitLoading: Promise<void> | undefined;
/** A press on the selected table made before the kit arrived: its cell is selected once the kit has loaded. */
let pressBeforeKit: { objectId: string; x: number; y: number } | undefined;
export function loadTableKit(): Promise<void> {
  if (tableKit) return Promise.resolve();
  tableKitLoading ??= import('@ordo/renderer/table/index.ts').then(
    (m) => {
      tableKit = m;
      markTableKitLoaded();
      const p = pressBeforeKit;
      pressBeforeKit = undefined;
      const st = useEditor.getState();
      const o = p && currentSlide()?.objects.find((x) => x.id === p.objectId);
      // Only while that table is still selected alone, with no cell chosen since.
      if (p && o && st.objectId === p.objectId && st.objectIds.length === 1 && st.cell === undefined) {
        const cell = cellAt(o, p.x, p.y);
        if (cell >= 0) selectCell(o.id, cell);
      }
      for (const l of imageListeners) l();
    },
    () => {
      tableKitLoading = undefined;
    },
  );
  return tableKitLoading;
}

/** Every press on the page, on the canvas or elsewhere: a double-click is two on the canvas in a row. */
export const canvasPresses = doublePress();

/**
 * A press on table `o`, selected alone, at slide point (x, y): selects the cell under it. Before the table kit
 * has loaded, the press is kept and its cell selected when the kit arrives (the press is never lost). Returns
 * the kit's load (resolved at once when it is there).
 */
export function pressTable(o: SlideObject, x: number, y: number, shift = false): Promise<void> {
  if (!tableKit) {
    pressBeforeKit = { objectId: o.id, x, y };
    return loadTableKit();
  }
  const st = useEditor.getState();
  const cell = cellAt(o, x, y);
  if (cell >= 0 && shift && isTable(o) && st.objectId === o.id && st.cell !== undefined) {
    const r = rangeOfCells(o.table, st.cell, cell);
    if (r) {
      selectCellRange(o.id, st.cell, r);
      return Promise.resolve();
    }
  }
  if (cell >= 0 && !(st.inlineEditingId === o.id && st.inlineEditingCell === cell)) selectCell(o.id, cell);
  return Promise.resolve();
}

/** A shape drawn as a table (`ShapeObject.table`). */
export function isTable(o: SlideObject | undefined): o is ShapeObject & Required<Pick<ShapeObject, 'table'>> {
  return o?.type === 'shape' && !!o.table;
}

/** The layout the table's drawer makes of `o` (undefined until the table kit is loaded). */
export function tableLayoutOf(o: SlideObject): TableKit.TableLayout | undefined {
  if (!isTable(o) || !tableKit) return undefined;
  try {
    return tableKit.tableEditLayout(getMeasureCtx(), o);
  } catch {
    return undefined;
  }
}

/**
 * The height an object is drawn at: a table's rows grow with their text (`TableLayout.height`), so its node's
 * hit area, cache rect and Transformer use that; every other object its box's.
 */
export function drawnHeight(o: SlideObject): number {
  const l = tableLayoutOf(o);
  return l ? Math.max(o.box.h, l.height) : o.box.h;
}

/** The box an object is drawn in (a table's grown height): what the floating bar and the tools avoid. */
export function drawnBox(o: SlideObject): Box {
  return isTable(o) ? { ...o.box, h: drawnHeight(o) } : o.box;
}

/** A table's cell under slide point (x, y), or -1 (no table kit yet, or outside the cells). */
export function cellAt(o: SlideObject, x: number, y: number): number {
  const l = tableLayoutOf(o);
  return l && isTable(o) && tableKit ? tableKit.cellAtPoint(o, l, x, y) : -1;
}

/** Where a table's selected cell is drawn, in slide px: the floating bar keeps clear of it. */
export function cellBoxOf(o: SlideObject, cell: number | undefined): Box | undefined {
  const l = cell === undefined ? undefined : tableLayoutOf(o);
  return l && isTable(o) && cell !== undefined ? tableKit?.cellRect(o, l, cell) : undefined;
}

/**
 * What the canvas edits for a target: a text object itself, or a table cell's edit view (its drawn text in slide
 * coordinates, `cellEditView`) with the cell's rect as the frame the pointer edits in.
 */
type EditTarget = { view: TextObject; target: TextTarget; frame: Box; locked: boolean };
export function editTargetOf(
  objects: readonly SlideObject[],
  objectId: string | undefined,
  cell: number | undefined,
): EditTarget | undefined {
  const o = objectId ? objects.find((x) => x.id === objectId) : undefined;
  if (!o) return undefined;
  if (cell === undefined)
    return o.type === 'text'
      ? { view: o, target: { objectId: o.id }, frame: o.box, locked: isLocked(o) }
      : undefined;
  const l = tableLayoutOf(o);
  if (!l || !isTable(o) || !tableKit) return undefined;
  const view = tableKit.cellEditView(o, l, cell);
  const frame = tableKit.cellRect(o, l, cell);
  return view && frame ? { view, target: { objectId: o.id, cell }, frame, locked: isLocked(o) } : undefined;
}

/**
 * A table's box after a Transformer resize of its node (`node`: its position, the pivot at the box's centre,
 * and its scale): its width scaled, its height set from the drawn height `drawnH` scaled (a height drag sets
 * `box.h`; a drag of the width alone keeps it), unrotated in the editor (tables do not turn there; a stored
 * turn stays).
 */
export function tableBoxAfterTransform(
  o: Pick<SlideObject, 'box'>,
  drawnH: number,
  node: { x: number; y: number; scaleX: number; scaleY: number },
): Box {
  const b = o.box;
  const w = Math.max(8, Math.round(b.w * Math.abs(node.scaleX)));
  const h = Math.abs(node.scaleY - 1) < 1e-6 ? b.h : Math.max(8, Math.round(drawnH * Math.abs(node.scaleY)));
  return {
    x: Math.round(node.x - (b.w / 2) * node.scaleX),
    y: Math.round(node.y - (b.h / 2) * node.scaleY),
    w,
    h,
    rotation: b.rotation ?? 0,
  };
}

/**
 * Tab (Shift+Tab, `back`) from a table's cell: the next (previous) cell is selected, and edited on the canvas
 * with its whole text selected when the cell being left was; past the last cell a new row is added when `grow`
 * (`tabCell`). The keys stay in the backing field.
 */
export function moveToCell(at: TextTarget, back: boolean, grow: boolean): void {
  if (at.cell === undefined) return;
  const st = useEditor.getState();
  const next = tabCell(at.objectId, at.cell, back, grow);
  if (next === undefined) return;
  const editing = st.inlineEditingId === at.objectId && st.inlineEditingCell === at.cell;
  selectCell(at.objectId, next);
  const table = currentSlide()?.objects.find((o) => o.id === at.objectId);
  const len = isTable(table) ? (table.table.cells[next]?.text?.length ?? 0) : 0;
  const range = { start: 0, end: len, caret: len };
  setTextRange(range);
  if (editing) startInlineEditing(at.objectId, range, next);
}
