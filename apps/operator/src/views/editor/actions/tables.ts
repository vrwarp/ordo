/** Tables: moving between cells, fills, borders, rows and columns. */
import {
  cellTextObject,
  deleteCol,
  deleteRow,
  insertCol,
  insertRow,
  placeCells,
  type Rgba,
  setCellFill,
  TABLE_LIMITS,
  type SlideObject,
  setCell,
  type TableData,
  type TableFill,
  type TableLineStyle,
} from '@ordo/domain';
import {
  currentSlide,
  selectCell,
  selectCellRange,
  setTextRange,
  startInlineEditing,
  stopInlineEditing,
  useEditor,
} from '../editorStore.ts';
import {
  type BorderTarget,
  canMergeCells,
  canMoveCol,
  canMoveRow,
  canSplitCell,
  cellsInRange,
  distributeCols,
  distributeRows,
  mergeCells,
  moveCol,
  moveRow,
  normalizeRange,
  parseTableClipboard,
  pasteMatrixIntoTable,
  rangeOfCells,
  resizeColDivider,
  resizeRowDivider,
  setCellsPaint,
  setTableBorders,
  splitCell,
  splitCellInto,
  type TableRange,
  targetCellIndices,
  sizeWords,
  toggleBandedRows,
  toggleHeaderRow,
} from '../ops/index.ts';
import { TABLE_TAB_ROW_ON } from '../editorTools018.ts';
import { cellsByPlace, fitTable } from '../tableFit.ts';
import { toast } from '../../../state/toasts.ts';
import { onObject } from './target.ts';
import { typeText } from './text.ts';

// ---- A (tables): moving between a table's cells ---------------------------------------------------------

/**
 * The cell after cell `i` (before it, `back`) in reading order: `TableData.cells` order, which is where the
 * cells sit row by row (`placeCells`), cells past the grid skipped. Undefined past the last (first) cell.
 */
export function nextCell(
  t: Pick<TableData, 'rows' | 'cols' | 'cells'>,
  i: number,
  back: boolean,
): number | undefined {
  const { anchors } = placeCells(t);
  for (let k = back ? i - 1 : i + 1; k >= 0 && k < anchors.length; k += back ? -1 : 1)
    if (anchors[k]) return k;
  return undefined;
}

/**
 * Tab (Shift+Tab, `back`) from cell `cell` of table `objectId` on the open slide: the next (previous) cell.
 * Tab in the last cell adds a row under the last one (`insertRow`, the last row's look, one undo step) when
 * `grow`, and goes to its first cell, as PowerPoint does. The cell to select, or undefined (no such table, the
 * first cell with Shift+Tab, a locked table, or a row past `TABLE_LIMITS`).
 */
export function tabCell(objectId: string, cell: number, back: boolean, grow = true): number | undefined {
  const o = currentSlide()?.objects.find((x) => x.id === objectId);
  if (o?.type !== 'shape' || !o.table) return undefined;
  const n = nextCell(o.table, cell, back);
  if (n !== undefined || back || !grow || o.locked) return n;
  const { R } = placeCells(o.table);
  let made: number | undefined;
  onObject(objectId, (x) => {
    if (x.type !== 'shape' || !x.table) return x;
    const y = insertRow(x, R, R - 1);
    if (y === x || !y.table) return x;
    const p = placeCells(y.table);
    const first = p.slots[R * p.C];
    made = first !== undefined && first >= 0 ? first : undefined;
    return y;
  });
  return made;
}

/**
 * The cell beside `cell` as drawn, for an arrow key (a right-to-left table draws its first column on the
 * right), past a merged cell's whole span; undefined at the table's edge.
 */
export function cellBeside(
  t: Pick<TableData, 'rows' | 'cols' | 'cells' | 'rtl'>,
  cell: number,
  key: string,
): number | undefined {
  const { R, C, anchors, slots } = placeCells(t);
  const a = anchors[cell];
  if (!a) return undefined;
  const drawnDc = key === 'ArrowLeft' ? -1 : key === 'ArrowRight' ? 1 : 0;
  const dc = t.rtl ? -drawnDc : drawnDc;
  const dr = key === 'ArrowUp' ? -1 : key === 'ArrowDown' ? 1 : 0;
  if (!dc && !dr) return undefined;
  const row = dr < 0 ? a.row - 1 : dr > 0 ? a.row + a.rows : a.row;
  const col = dc < 0 ? a.col - 1 : dc > 0 ? a.col + a.cols : a.col;
  if (row < 0 || row >= R || col < 0 || col >= C) return undefined;
  const k = slots[row * C + col];
  return k !== undefined && k >= 0 ? k : undefined;
}

/**
 * The canvas's keys on the selected table (EditorView's window handler, where the slide has the keys; design/15
 * "Table editing"): Enter edits the selected cell (the first one when none is), its caret at the end of its
 * text; with a cell selected (not edited), Tab and Shift+Tab select the next or previous cell in reading order
 * and the arrow keys the cell beside it as drawn (at an edge the cell stays selected); past the last or first
 * cell, and with the whole table selected, Tab is not the table's, so focus leaves the canvas (a row is added
 * only while a cell is being edited, SlideCanvas's text field). Escape goes from a cell back to the whole
 * table; Delete and Backspace empty the selected cell's text (the table stays: Delete with the whole table
 * selected deletes it, as for any object). Whether the key was one.
 */
export function tableKey(
  e: { key: string; shiftKey: boolean },
  o: SlideObject,
  readOnly: boolean,
  opts: { tabRow?: boolean } = {},
): boolean {
  if (o.type !== 'shape' || !o.table) return false;
  const st = useEditor.getState();
  const cell = st.objectId === o.id ? st.cell : undefined;
  const cellRange = st.objectId === o.id ? st.cellRange : undefined;
  const first = nextCell(o.table, -1, false) ?? 0;
  switch (e.key) {
    case 'ArrowLeft':
    case 'ArrowRight':
    case 'ArrowUp':
    case 'ArrowDown': {
      if (cell === undefined) return false;
      if (e.shiftKey) {
        const cur = cellRange ?? rangeOfCells(o.table, cell);
        if (!cur) return true;
        const p = placeCells(o.table);
        const anchor = p.anchors[cell];
        if (!anchor) return true;
        const drawnDc = e.key === 'ArrowLeft' ? -1 : e.key === 'ArrowRight' ? 1 : 0;
        const dc = o.table.rtl ? -drawnDc : drawnDc;
        const dr = e.key === 'ArrowUp' ? -1 : e.key === 'ArrowDown' ? 1 : 0;
        const next: TableRange = { ...cur };
        if (dr < 0) {
          if (next.r1 > anchor.row + anchor.rows - 1) next.r1 = Math.max(anchor.row, next.r1 - 1);
          else next.r0 = Math.max(0, next.r0 - 1);
        } else if (dr > 0) {
          if (next.r0 < anchor.row) next.r0 = Math.min(anchor.row, next.r0 + 1);
          else next.r1 = Math.min(p.R - 1, next.r1 + 1);
        }
        if (dc < 0) {
          if (next.c1 > anchor.col + anchor.cols - 1) next.c1 = Math.max(anchor.col, next.c1 - 1);
          else next.c0 = Math.max(0, next.c0 - 1);
        } else if (dc > 0) {
          if (next.c0 < anchor.col) next.c0 = Math.min(anchor.col, next.c0 + 1);
          else next.c1 = Math.min(p.C - 1, next.c1 + 1);
        }
        selectCellRange(o.id, cell, normalizeRange(o.table, next));
        return true;
      }
      const next = cellBeside(o.table, cell, e.key);
      if (next !== undefined) selectCell(o.id, next);
      return true;
    }
    case 'Enter': {
      if (readOnly || o.locked) return false;
      const at = cell ?? first;
      const len = cellTextObject(o, at)?.text.length ?? 0;
      selectCell(o.id, at);
      startInlineEditing(o.id, { start: len, end: len, caret: len }, at);
      return true;
    }
    case 'Tab': {
      if (cell === undefined) return false;
      // 0.18 ET3 (`TABLE_TAB_ROW_ON`): Tab in the last cell adds a row (one undo step) and selects its first cell,
      // as it does while typing; Shift+Tab, a range, a locked or read-only table keep 0.15.0 (focus moves on).
      const grow = (opts.tabRow ?? TABLE_TAB_ROW_ON) && !e.shiftKey && !cellRange && !readOnly && !o.locked;
      const next = grow ? tabCell(o.id, cell, false, true) : nextCell(o.table, cell, e.shiftKey);
      if (next === undefined) return false;
      selectCell(o.id, next);
      return true;
    }
    case 'Escape':
      if (cell === undefined && !cellRange) return false;
      stopInlineEditing();
      selectCell(o.id, undefined);
      return true;
    case 'Delete':
    case 'Backspace':
      if (cell === undefined && !cellRange) return false;
      if (!readOnly) {
        if (cellRange) {
          const targets = cellsInRange(o.table, normalizeRange(o.table, cellRange));
          onObject(o.id, (x) => {
            if (x.type !== 'shape' || !x.table) return x;
            let cur = x;
            for (const idx of targets) {
              const view = cellTextObject(cur, idx);
              if (view?.text) cur = setCell(cur, idx, { text: '', style: view.style });
            }
            return cur === x ? x : fitTable(x, cur);
          });
        } else if (cell !== undefined) {
          typeText({ objectId: o.id, cell }, '', 0);
        }
      }
      setTextRange({ start: 0, end: 0 });
      return true;
    default:
      return false;
  }
}

// ---- A (tables): fills, rows and columns -----------------------------------------------------------

/** The undo key of a drag that changes `what` on a table's cell, cell range or whole. */
const cellsKey = (objectId: string, cell: number | undefined, range: TableRange | undefined, what: string) =>
  `cells:${objectId}:${range ? `${range.r0},${range.c0},${range.r1},${range.c1}` : (cell ?? 'all')}:${what}`;

function isTableFill(v: Rgba | TableFill): v is TableFill {
  return 'color' in v;
}

/**
 * 'Cell fill' (the table bar and panel): cell `cell` (or `range`) of table `objectId` filled with a solid
 * colour (`Rgba`), a solid/gradient `TableFill`, or no fill (`null`); with no cell or range selected, every
 * cell. One undo step (a drag in the colour square is one too); none when every target cell already has that fill.
 */
export function fillCells(
  objectId: string,
  cell: number | undefined,
  paint: Rgba | TableFill | null,
  range?: TableRange,
): void {
  const st = useEditor.getState();
  const activeRange = range ?? (st.objectId === objectId ? st.cellRange : undefined);
  onObject(
    objectId,
    (o) => {
      if (o.type !== 'shape' || !o.table) return o;
      const t = o.table;
      const which = targetCellIndices(t, cell, activeRange);
      if (!paint) return setCellsPaint(o, which, null);
      if (isTableFill(paint)) return setCellsPaint(o, which, paint);
      const has = (i: number) => {
        const k = t.cells[i]?.fill;
        const f = k === undefined ? undefined : t.fills?.[k];
        return !!f && !f.gradient && JSON.stringify(f.color) === JSON.stringify(paint);
      };
      return which.every(has) ? o : setCellFill(o, which, paint);
    },
    cellsKey(objectId, cell, activeRange, 'fill'),
  );
}

/** Merge the selected cell range into one spanned cell and select the resulting cell. */
export function mergeTableCells(objectId: string, range: TableRange): number | undefined {
  let mergedIdx: number | undefined;
  onObject(objectId, (o) => {
    if (o.type !== 'shape' || !o.table || !canMergeCells(o.table, range)) return o;
    const norm = normalizeRange(o.table, range);
    const next = mergeCells(o, norm);
    if (next === o || !next.table) return o;
    const p = placeCells(next.table);
    const k = p.slots[norm.r0 * p.C + norm.c0];
    mergedIdx = k !== undefined && k >= 0 ? k : undefined;
    return fitTable(o, next);
  });
  if (mergedIdx !== undefined) selectCell(objectId, mergedIdx);
  return mergedIdx;
}

/** Split a merged cell back into 1×1 cells and select the split range. */
export function splitTableCell(objectId: string, cell: number): TableRange | undefined {
  let splitRange: TableRange | undefined;
  let topLeftCell: number | undefined;
  onObject(objectId, (o) => {
    if (o.type !== 'shape' || !o.table || !canSplitCell(o.table, cell)) return o;
    const a = placeCells(o.table).anchors[cell]!;
    const next = splitCell(o, cell);
    if (next === o || !next.table) return o;
    splitRange = { r0: a.row, c0: a.col, r1: a.row + a.rows - 1, c1: a.col + a.cols - 1 };
    const p = placeCells(next.table);
    const k = p.slots[a.row * p.C + a.col];
    topLeftCell = k !== undefined && k >= 0 ? k : undefined;
    return fitTable(o, next);
  });
  if (splitRange && topLeftCell !== undefined) selectCellRange(objectId, topLeftCell, splitRange);
  return splitRange;
}

/** Apply border styling to targeted edges of `range` (or whole table); changes of one target coalesce. */
export function applyTableBorders(
  objectId: string,
  range: TableRange | undefined,
  target: BorderTarget,
  style: TableLineStyle | null,
): void {
  onObject(
    objectId,
    (o) => (o.type === 'shape' && o.table ? setTableBorders(o, range, target, style) : o),
    cellsKey(objectId, undefined, range, `border:${target}`),
  );
}

/** Resize internal column divider `edgeIndex` by `deltaPx` slide pixels. */
export function resizeTableCol(objectId: string, edgeIndex: number, deltaPx: number): void {
  onObject(objectId, (o) => {
    if (o.type !== 'shape' || !o.table) return o;
    const next = resizeColDivider(o, edgeIndex, deltaPx);
    return next === o ? o : fitTable(o, next);
  });
}

/** Resize internal row divider `edgeIndex` by `deltaPx` slide pixels. */
export function resizeTableRow(objectId: string, edgeIndex: number, deltaPx: number): void {
  onObject(objectId, (o) => {
    if (o.type !== 'shape' || !o.table) return o;
    const next = resizeRowDivider(o, edgeIndex, deltaPx);
    return next === o ? o : fitTable(o, next);
  });
}

/** Equalize column widths across `range` (or the whole table). */
/**
 * 0.18 ET1: delete the rows (or columns) `from..to` of a table in one undo step (Delete ▾ over a range), never the
 * last one; the cell where they were is selected after.
 */
export function deleteTableLines(objectId: string, axis: 'row' | 'col', from: number, to: number): void {
  onObject(objectId, (o) => {
    if (o.type !== 'shape' || !o.table) return o;
    let y: SlideObject = o;
    for (let i = Math.max(from, to); i >= Math.min(from, to); i--) {
      if (y.type !== 'shape' || !y.table) break;
      const n = axis === 'row' ? y.table.rows.length : y.table.cols.length;
      if (n <= 1) break;
      y = axis === 'row' ? deleteRow(y, i) : deleteCol(y, i);
    }
    return y === o ? o : fitTable(o, y);
  });
  selectCell(objectId, undefined);
}

/** 0.18 ET4: "Split cell…" with counts (`splitCellInto`), one undo step; the top-left new cell selected. */
export function splitTableCellInto(objectId: string, cell: number, rows: number, cols: number): void {
  let changed = false;
  onObject(objectId, (o) => {
    if (o.type !== 'shape' || !o.table) return o;
    const next = splitCellInto(o, cell, rows, cols);
    if (next === o) return o;
    changed = true;
    return fitTable(o, next);
  });
  if (changed) selectCell(objectId, cell);
}

export function distributeTableCols(objectId: string, range?: TableRange): void {
  onObject(objectId, (o) => {
    if (o.type !== 'shape' || !o.table) return o;
    const next = distributeCols(o, range);
    return next === o ? o : fitTable(o, next);
  });
}

/** Equalize row heights across `range` (or the whole table). */
export function distributeTableRows(objectId: string, range?: TableRange): void {
  onObject(objectId, (o) => {
    if (o.type !== 'shape' || !o.table) return o;
    const next = distributeRows(o, range);
    return next === o ? o : fitTable(o, next);
  });
}

/** Reorder row `from` to index `to` and keep the moved row selected. */
export function moveTableRow(objectId: string, from: number, to: number): boolean {
  let moved = false;
  let nextRange: TableRange | undefined;
  let anchor: number | undefined;
  onObject(objectId, (o) => {
    if (o.type !== 'shape' || !o.table || !canMoveRow(o.table, from, to)) return o;
    const next = moveRow(o, from, to);
    if (next === o || !next.table) return o;
    moved = true;
    const p = placeCells(next.table);
    nextRange = { r0: to, c0: 0, r1: to, c1: p.C - 1 };
    const k = p.slots[to * p.C];
    anchor = k !== undefined && k >= 0 ? k : 0;
    return next;
  });
  if (moved && nextRange && anchor !== undefined) selectCellRange(objectId, anchor, nextRange);
  return moved;
}

/** Reorder column `from` to index `to` and keep the moved column selected. */
export function moveTableCol(objectId: string, from: number, to: number): boolean {
  let moved = false;
  let nextRange: TableRange | undefined;
  let anchor: number | undefined;
  onObject(objectId, (o) => {
    if (o.type !== 'shape' || !o.table || !canMoveCol(o.table, from, to)) return o;
    const next = moveCol(o, from, to);
    if (next === o || !next.table) return o;
    moved = true;
    const p = placeCells(next.table);
    nextRange = { r0: 0, c0: to, r1: p.R - 1, c1: to };
    const k = p.slots[to];
    anchor = k !== undefined && k >= 0 ? k : 0;
    return next;
  });
  if (moved && nextRange && anchor !== undefined) selectCellRange(objectId, anchor, nextRange);
  return moved;
}

/** Toggle starter header row styling on row 0. */
export function setTableHeaderRow(objectId: string, on: boolean): void {
  onObject(objectId, (o) => {
    if (o.type !== 'shape' || !o.table) return o;
    const next = toggleHeaderRow(o, on);
    return next === o ? o : fitTable(o, next);
  });
}

/** Toggle starter alternating row bands across body rows. */
export function setTableBandedRows(objectId: string, on: boolean): void {
  onObject(objectId, (o) => (o.type === 'shape' && o.table ? toggleBandedRows(o, on) : o));
}

/**
 * Paste tabular clipboard data (TSV or HTML `<table>`) into table `objectId` starting at `cell`,
 * auto-growing rows/columns as needed in a single undo step and surfacing a toast. Returns true if pasted.
 */
export function pasteTableFromClipboard(
  objectId: string,
  cell: number | undefined,
  html: string,
  plain: string,
): boolean {
  const matrix = parseTableClipboard(html, plain);
  if (!matrix) return false;
  const startCell = cell ?? 0;
  let pastedRange: TableRange | undefined;
  let rowsAdded = 0;
  let colsAdded = 0;
  let anchorCell: number | undefined;
  onObject(objectId, (o) => {
    if (o.type !== 'shape' || !o.table) return o;
    const res = pasteMatrixIntoTable(o, startCell, matrix);
    if (!res) return o;
    pastedRange = res.range;
    rowsAdded = res.rowsAdded;
    colsAdded = res.colsAdded;
    const p = placeCells(res.object.table!);
    const k = p.slots[res.range.r0 * p.C + res.range.c0];
    anchorCell = k !== undefined && k >= 0 ? k : startCell;
    return fitTable(o, res.object);
  });
  if (!pastedRange || anchorCell === undefined) return false;
  selectCellRange(objectId, anchorCell, pastedRange);
  const extra: string[] = [];
  if (rowsAdded > 0) extra.push(`${rowsAdded} ${rowsAdded === 1 ? 'row' : 'rows'} added`);
  if (colsAdded > 0) extra.push(`${colsAdded} ${colsAdded === 1 ? 'column' : 'columns'} added`);
  const suffix = extra.length ? ` · ${extra.join(', ')}` : '';
  toast(`Pasted ${sizeWords(matrix.length, Math.max(...matrix.map((r) => r.length)))}${suffix}.`, 'ok');
  return true;
}

/** The table bar's and panel's 'Rows & columns' ops. */
export type RowColOp = 'rowAbove' | 'rowBelow' | 'colLeft' | 'colRight' | 'deleteRow' | 'deleteCol';

/** The rows and columns menu, in its order, with what each says. */
export const ROW_COL_OPS: readonly [RowColOp, string][] = [
  ['rowAbove', 'Insert row above'],
  ['rowBelow', 'Insert row below'],
  ['colLeft', 'Insert column left'],
  ['colRight', 'Insert column right'],
  ['deleteRow', 'Delete row'],
  ['deleteCol', 'Delete column'],
];

/**
 * Whether `op` can be made on table `t` from cell `cell` (none: the whole table): a row or column added within
 * `TABLE_LIMITS` (rows, columns, grid slots); a row or column deleted from a selected cell, never the last one.
 */
export function canRowCol(
  t: Pick<TableData, 'rows' | 'cols' | 'cells'>,
  op: RowColOp,
  cell?: number,
): boolean {
  const { R, C, anchors } = placeCells(t);
  if (!R || !C) return false;
  switch (op) {
    case 'rowAbove':
    case 'rowBelow':
      return R + 1 <= TABLE_LIMITS.rows && (R + 1) * C <= TABLE_LIMITS.grid;
    case 'colLeft':
    case 'colRight':
      return C + 1 <= TABLE_LIMITS.cols && R * (C + 1) <= TABLE_LIMITS.grid;
    case 'deleteRow':
      return cell !== undefined && !!anchors[cell] && R > 1;
    case 'deleteCol':
      return cell !== undefined && !!anchors[cell] && C > 1;
  }
}

/**
 * 'Rows & columns' on table `objectId` (design/15 "Table editing"): from cell `cell` (its first row and column;
 * a merged cell's span grows over an inserted line), or without one at the table's top, bottom, left or right
 * edge. Left and right are as drawn: a right-to-left table draws its first column on the right, so there
 * 'Insert column left' adds the column after the cell's last one. One undo step (`insertRow`, `deleteRow`,
 * `insertCol`, `deleteCol`: a new line copies the look of the one beside it). The cell to select afterwards
 * (the same cell where it moved, its neighbour when its line was deleted), or undefined when nothing changed
 * or no cell was selected.
 */
export function rowCol(objectId: string, drawnOp: RowColOp, cell?: number): number | undefined {
  const o = currentSlide()?.objects.find((x) => x.id === objectId);
  if (o?.type !== 'shape' || !o.table || o.locked || !canRowCol(o.table, drawnOp, cell)) return undefined;
  const op: RowColOp = !o.table.rtl
    ? drawnOp
    : drawnOp === 'colLeft'
      ? 'colRight'
      : drawnOp === 'colRight'
        ? 'colLeft'
        : drawnOp;
  const { R, C, anchors } = placeCells(o.table);
  const a = cell === undefined ? undefined : anchors[cell];
  let next: number | undefined;
  onObject(objectId, (x) => {
    if (x.type !== 'shape' || !x.table) return x;
    let y = x;
    let at: { row: number; col: number } | undefined = a && { row: a.row, col: a.col };
    // The line added or deleted, for the cells' places across it (tableFit.ts `cellsByPlace`).
    let line: [axis: 'row' | 'col', at: number, added: boolean] = ['row', 0, true];
    if (op === 'rowAbove') {
      line = ['row', a ? a.row : 0, true];
      y = a ? insertRow(x, a.row, a.row) : insertRow(x, 0, 0);
      if (at) at.row++;
    } else if (op === 'rowBelow') {
      line = ['row', a ? a.row + a.rows : R, true];
      y = a ? insertRow(x, a.row + a.rows, a.row + a.rows - 1) : insertRow(x, R, R - 1);
    } else if (op === 'colLeft') {
      line = ['col', a ? a.col : 0, true];
      y = a ? insertCol(x, a.col, a.col) : insertCol(x, 0, 0);
      if (at) at.col++;
    } else if (op === 'colRight') {
      line = ['col', a ? a.col + a.cols : C, true];
      y = a ? insertCol(x, a.col + a.cols, a.col + a.cols - 1) : insertCol(x, C, C - 1);
    } else if (op === 'deleteRow' && a) {
      line = ['row', a.row, false];
      y = deleteRow(x, a.row);
      at = { row: Math.min(a.row, R - 2), col: a.col };
    } else if (op === 'deleteCol' && a) {
      line = ['col', a.col, false];
      y = deleteCol(x, a.col);
      at = { row: a.row, col: Math.min(a.col, C - 2) };
    }
    if (y === x || !y.table) return x;
    if (at) {
      const p = placeCells(y.table);
      const k = p.slots[at.row * p.C + at.col];
      next = k !== undefined && k >= 0 ? k : undefined;
    }
    // Columns rescaled to the table's width (keepWidth) wrap text more, and a merged cell over a deleted row
    // loses that row: a fixed-row table's rows grow by what its text falls short more (tableFit.ts), each
    // cell paired with itself by its place.
    return fitTable(x, y, cellsByPlace(x.table, y.table, ...line));
  });
  return next;
}
