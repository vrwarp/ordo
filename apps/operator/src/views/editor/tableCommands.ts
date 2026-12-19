import { placeCells, TABLE_LIMITS, type TableData } from '@ordo/domain';
import { canRowCol, deleteSelection, deleteTableLines, type RowColOp } from './actions.ts';
import { selectObjects } from './editorStore.ts';
import { canMergeCells, canSplitCell, normalizeRange, type TableRange } from './ops/table.ts';

/*
 * 0.18 ET1 (`TABLE_MENUS_ON`): one model of a table's commands, shared by the floating bar, the right-click menu,
 * the row/column handles (ET2) and the panel (ET4): one Insert list, one Delete list, and Merge / Unmerge /
 * Distribute only when they apply. Pure: the callers run the existing actions.
 */

export type TableInsert = {
  op: Extract<RowColOp, 'rowAbove' | 'rowBelow' | 'colLeft' | 'colRight'>;
  label: string;
  enabled: boolean;
};
export type TableDelete = {
  kind: 'row' | 'col' | 'table';
  label: string;
  enabled: boolean;
  /** The rows (or columns) it deletes, first to last, in the table's stored order. */
  lines?: [number, number];
};
export type TableCommands = {
  insert: TableInsert[];
  remove: TableDelete[];
  /** The range Merge joins: 2+ cells selected. */
  merge?: TableRange;
  /** The merged cell Unmerge splits back into its own cells. */
  unmerge?: number;
  /** Distribute rows: the selection spans 2+ rows (the whole table counts every row). */
  distributeRows?: TableRange | 'table';
  /** Distribute columns: the selection spans 2+ columns. */
  distributeCols?: TableRange | 'table';
};

const INSERTS: [TableInsert['op'], string][] = [
  ['rowAbove', 'Row above'],
  ['rowBelow', 'Row below'],
  ['colLeft', 'Column left'],
  ['colRight', 'Column right'],
];

/**
 * The commands for table `t` with `cell` selected (none: the whole table) or `cellRange` (2+ cells). Left and
 * right are as drawn (an RTL table's actions mirror them, `rowCol`).
 */
export function tableCommands(
  t: Pick<TableData, 'rows' | 'cols' | 'cells'>,
  cell: number | undefined,
  cellRange: TableRange | undefined,
): TableCommands {
  const { R, C, anchors } = placeCells(t);
  const range = cellRange ? normalizeRange(t, cellRange) : undefined;
  const a = cell === undefined ? undefined : anchors[cell];
  // The rows and columns the selection covers.
  const rows: [number, number] | undefined = range
    ? [range.r0, range.r1]
    : a
      ? [a.row, a.row + a.rows - 1]
      : undefined;
  const cols: [number, number] | undefined = range
    ? [range.c0, range.c1]
    : a
      ? [a.col, a.col + a.cols - 1]
      : undefined;
  const insert = INSERTS.map(([op, label]) => ({ op, label, enabled: canRowCol(t, op, cell) }));
  const nRows = rows ? rows[1] - rows[0] + 1 : 0;
  const nCols = cols ? cols[1] - cols[0] + 1 : 0;
  const remove: TableDelete[] = [
    {
      kind: 'row',
      label: nRows > 1 ? `Delete ${nRows} rows` : 'Delete row',
      enabled: !!rows && R - nRows >= 1,
      lines: rows,
    },
    {
      kind: 'col',
      label: nCols > 1 ? `Delete ${nCols} columns` : 'Delete column',
      enabled: !!cols && C - nCols >= 1,
      lines: cols,
    },
    { kind: 'table', label: 'Delete table', enabled: true },
  ];
  const out: TableCommands = { insert, remove };
  if (range && canMergeCells(t, range)) out.merge = range;
  if (!out.merge && cell !== undefined && canSplitCell(t, cell)) out.unmerge = cell;
  const whole = cell === undefined && !range;
  if (whole ? R >= 2 : nRows >= 2) out.distributeRows = whole ? 'table' : range;
  if (whole ? C >= 2 : nCols >= 2) out.distributeCols = whole ? 'table' : range;
  // A merged cell alone spans its own rows: distributing them is still distributing within it.
  if (!whole && !range) {
    if (out.distributeRows) delete out.distributeRows;
    if (out.distributeCols) delete out.distributeCols;
  }
  return out;
}

/** Whether a table may grow by a row (Tab in the last cell, the + edge button). */
export function canAddRow(t: Pick<TableData, 'rows' | 'cols'>): boolean {
  return t.rows.length + 1 <= TABLE_LIMITS.rows && (t.rows.length + 1) * t.cols.length <= TABLE_LIMITS.grid;
}

/** Run one Delete entry of the model: the table object, or its rows / columns (one undo step). */
export function runTableDelete(o: { id: string }, d: TableDelete): void {
  if (!d.enabled) return;
  if (d.kind === 'table') {
    selectObjects([o.id], o.id);
    deleteSelection();
    return;
  }
  if (d.lines) deleteTableLines(o.id, d.kind, d.lines[0], d.lines[1]);
}
