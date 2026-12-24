import { placeCells, TABLE_LIMITS, type TableData } from '@ordo/domain';
import { canRowCol, deleteSelection, deleteTableLines, type RowColOp } from './actions.ts';
import { selectObjects } from './editorStore.ts';
import { canMergeCells, canSplitCell, normalizeRange, type TableRange } from './ops/table.ts';
import { LONG_PRESS_MS, TOUCH_SLOP } from '../../components/sortableMath.ts';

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

// ---- row and column handles (0.18 ET2, `TABLE_HANDLES_ON`) ------------------------------------------------

/** A column's letter: A..Z, then AA, AB, ... (spreadsheet style). */
export function columnLetter(i: number): string {
  let n = Math.max(0, Math.floor(i)) + 1;
  let out = '';
  while (n > 0) {
    const r = (n - 1) % 26;
    out = String.fromCharCode(65 + r) + out;
    n = Math.floor((n - 1) / 26);
  }
  return out;
}

/** A touch target's least size (design/15 "Touch"). */
const TOUCH_PX = 44;

/**
 * Where a row's (column's) handle sits along the table edge for the band `a0..a1` (px): with a mouse the band less
 * 2 px each side (at least 12 px); under a finger (`touch`) at least 44 px, centred on the band, so a short row's
 * handle overlaps its neighbours' rather than being a sliver (deepen 1).
 */
export function handleBand(a0: number, a1: number, touch: boolean): { start: number; size: number } {
  const lo = Math.min(a0, a1);
  const hi = Math.max(a0, a1);
  const inset = { start: lo + 2, size: Math.max(12, hi - lo - 4) };
  if (!touch || inset.size >= TOUCH_PX) return inset;
  return { start: (lo + hi) / 2 - TOUCH_PX / 2, size: TOUCH_PX };
}

/**
 * A finger on a row's (column's) handle (deepen 1, ET2): within `TOUCH_SLOP` it waits (lifted, it was a tap and the
 * handle's menu opens); moved past it after the long press (`LONG_PRESS_MS`, as a list's drag handle) it reorders;
 * moved past it sooner it was a swipe, and does nothing.
 */
export function handleTouchDrag(elapsedMs: number, distance: number): 'wait' | 'drag' | 'cancel' {
  if (!(distance > TOUCH_SLOP)) return 'wait';
  return elapsedMs >= LONG_PRESS_MS ? 'drag' : 'cancel';
}

/** A grip (handle) press as the table overlay holds it while the pointer is down. */
export type GripPress = {
  axis: 'row' | 'col';
  startClient: number;
  moved: boolean;
  /** A finger's press point and time; `swiped`: it moved before the long press. */
  touch?: boolean;
  press?: { x: number; y: number; at: number };
  swiped?: boolean;
};

/**
 * A pointer move over a pressed grip at `now` (ms) and client point (`x`, `y`): 'wait' (not a drag yet), 'swipe' (a
 * finger moved before the long press: no reorder and no menu) or 'reorder' (moved past the 5 px drag threshold
 * along the grip's axis, or already dragging). The long press and the swipe are the handles' (`handles`) only.
 */
export function gripMove(
  d: GripPress,
  handles: boolean,
  now: number,
  x: number,
  y: number,
): 'wait' | 'swipe' | 'reorder' {
  if (d.moved) return 'reorder';
  // Off (`TABLE_HANDLES_ON` false), a finger moves as in 0.15.0: past 5 px it reorders at once (ed2-3).
  if (handles && d.touch) {
    if (d.swiped || !d.press) return 'wait';
    const how = handleTouchDrag(now - d.press.at, Math.hypot(x - d.press.x, y - d.press.y));
    if (how === 'wait') return 'wait';
    if (how === 'cancel') return 'swipe';
  }
  return Math.abs((d.axis === 'col' ? x : y) - d.startClient) < 5 ? 'wait' : 'reorder';
}

export type HandleEntry =
  | { kind: 'insert'; op: TableInsert['op']; label: string; cell: number; enabled: boolean }
  | { kind: 'delete'; entry: TableDelete }
  | { kind: 'distribute'; axis: 'row' | 'col'; range: TableRange; label: string };

/**
 * The menu of a row's (or column's) handle over the rows (columns) `from..to`: insert before / after, delete,
 * and distribute when 2+ are selected. The insert anchors are the first and last row's (column's) cells.
 */
export function handleCommands(
  t: Pick<TableData, 'rows' | 'cols' | 'cells' | 'rtl'>,
  axis: 'row' | 'col',
  from: number,
  to: number,
): HandleEntry[] {
  const p = placeCells(t);
  const a = Math.min(from, to);
  const b = Math.max(from, to);
  const range =
    axis === 'row'
      ? normalizeRange(t, { r0: a, c0: 0, r1: b, c1: p.C - 1 })
      : normalizeRange(t, { r0: 0, c0: a, r1: p.R - 1, c1: b });
  const slot = (r: number, c: number) => Math.max(0, p.slots[r * p.C + c] ?? 0);
  const first = axis === 'row' ? slot(range.r0, 0) : slot(0, range.c0);
  const last = axis === 'row' ? slot(range.r1, 0) : slot(0, range.c1);
  // Left and right are as drawn (`rowCol` takes drawn ops): a right-to-left table draws its last column leftmost.
  const leftCell = axis === 'col' && t.rtl ? last : first;
  const rightCell = axis === 'col' && t.rtl ? first : last;
  const n = axis === 'row' ? range.r1 - range.r0 + 1 : range.c1 - range.c0 + 1;
  const total = axis === 'row' ? p.R : p.C;
  const out: HandleEntry[] =
    axis === 'row'
      ? [
          {
            kind: 'insert',
            op: 'rowAbove',
            label: 'Insert above',
            cell: first,
            enabled: canRowCol(t, 'rowAbove', first),
          },
          {
            kind: 'insert',
            op: 'rowBelow',
            label: 'Insert below',
            cell: last,
            enabled: canRowCol(t, 'rowBelow', last),
          },
        ]
      : [
          {
            kind: 'insert',
            op: 'colLeft',
            label: 'Insert left',
            cell: leftCell,
            enabled: canRowCol(t, 'colLeft', leftCell),
          },
          {
            kind: 'insert',
            op: 'colRight',
            label: 'Insert right',
            cell: rightCell,
            enabled: canRowCol(t, 'colRight', rightCell),
          },
        ];
  out.push({
    kind: 'delete',
    entry: {
      kind: axis,
      label:
        axis === 'row'
          ? n > 1
            ? `Delete ${n} rows`
            : 'Delete row'
          : n > 1
            ? `Delete ${n} columns`
            : 'Delete column',
      enabled: total - n >= 1,
      lines: axis === 'row' ? [range.r0, range.r1] : [range.c0, range.c1],
    },
  });
  if (n >= 2)
    out.push({
      kind: 'distribute',
      axis,
      range,
      label: axis === 'row' ? 'Distribute rows' : 'Distribute columns',
    });
  return out;
}
