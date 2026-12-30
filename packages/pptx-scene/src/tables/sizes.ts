import type { Emu, Para, TableCell, TextBody } from '../ir.ts';
import { clamp, EMU_PER_MM100, MAX_EMU, mm100Emu, TABLE_LIMITS } from './units.ts';

/*
 * How tall rows and how wide columns get for their text, in ordo and in LibreOffice.
 */

/**
 * The cells' bodies as the measure lays them out (`TABLE_LIMITS`): each cell's text cut at `cellText`
 * characters, the table's at `tableText` (a cell past it measured as its empty end mark), so the measure,
 * linear in the text, stays bounded however many cells a table has. Paragraphs within the bounds are shared.
 */
export function measuredBodies(bodies: readonly TextBody[]): TextBody[] {
  let left = TABLE_LIMITS.tableText;
  return bodies.map((b) => {
    let room = Math.min(left, TABLE_LIMITS.cellText);
    const paras: Para[] = [];
    for (const p of b.paras) {
      if (room <= 0) break;
      let n = 0;
      for (const r of p.runs) n += r.kind === 'break' ? 1 : r.text.length;
      if (n <= room) {
        paras.push(p);
        room -= n;
        continue;
      }
      const runs: Para['runs'] = [];
      for (const r of p.runs) {
        if (room <= 0) break;
        if (r.kind === 'break') {
          runs.push(r);
          room -= 1;
        } else {
          runs.push(r.text.length <= room ? r : { ...r, text: r.text.slice(0, room) });
          room -= r.text.length;
        }
      }
      paras.push({ ...p, runs });
      room = 0;
    }
    const used = Math.min(left, TABLE_LIMITS.cellText) - Math.max(0, room);
    left -= used;
    if (paras.length === b.paras.length && paras.every((p, i) => p === b.paras[i])) return b;
    const first = b.paras[0];
    return { ...b, paras: paras.length ? paras : first ? [{ ...first, runs: [] }] : [] };
  });
}

/**
 * Row heights from the stored ones (`a:tr h`) and each cell's need (`tall`, EMU, margins included): a row
 * is as tall as its tallest single-row cell; a merge's extra height goes to its last row.
 */
export function growRows(
  stored: readonly Emu[],
  cells: readonly TableCell[],
  tall: readonly number[],
): Emu[] {
  const rows = [...stored];
  cells.forEach((c, i) => {
    if (c.rows === 1) rows[c.row] = Math.max(rows[c.row]!, tall[i]!);
  });
  cells.forEach((c, i) => {
    if (c.rows === 1) return;
    let h = 0;
    for (let y = c.row; y < c.row + c.rows; y++) h += rows[y]!;
    if (tall[i]! > h) rows[c.row + c.rows - 1]! += tall[i]! - h;
  });
  return rows.map((h) => clamp(h, 0, MAX_EMU));
}

/**
 * A cell's minimum width as LibreOffice gives it (`Cell::getMinimumWidth`): its left and right text
 * distances and 1 mm, in 1/100 mm, as EMU.
 */
function loMinWidth(c: TableCell): Emu {
  return (mm100Emu(c.text.insets.l) + mm100Emu(c.text.insets.r) + 100) * EMU_PER_MM100;
}

/**
 * Where a merge's minimum (`min`, along columns or rows) is checked, as LibreOffice 24.2's
 * `TableLayouter` checks it (`LayoutTableWidth`, `LayoutTableHeight`): at its last column or row `end`,
 * less the ones it spans before that. The subtraction loop, `for (nM = n - span + 1; nM > 0 && nM < n;
 * ++nM)`, ends at once when the merge starts at the first column or row: such a merge's whole minimum
 * falls on its last one. `sizes` before `end` are final.
 */
function loMergeNeed(min: number, start: number, end: number, sizes: readonly number[]): number {
  let m = min;
  for (let k = start; k > 0 && k < end; k++) m -= sizes[k]!;
  return m;
}

/**
 * Column widths as LibreOffice 24.2 lays out an imported table (svx `TableLayouter::LayoutTableWidth`, not
 * fitted to the frame): every column at least as wide as the widest minimum of its single-column cells
 * (`loMinWidth`); then, from the second column on, each merge that ends at a column at least its minimum
 * less the columns it spans before (`loMergeNeed`: nothing is subtracted when it starts at the first
 * column). The table grows to the right. ordo's own drawing keeps the grid's widths.
 */
export function loColumns(cols: readonly Emu[], cells: readonly TableCell[]): Emu[] {
  const out = [...cols];
  for (const c of cells) if (c.cols === 1) out[c.col] = Math.max(out[c.col]!, loMinWidth(c));
  for (let x = 1; x < out.length; x++)
    for (const c of cells)
      if (c.cols > 1 && c.col + c.cols - 1 === x)
        out[x] = Math.max(out[x]!, loMergeNeed(loMinWidth(c), c.col, x, out));
  return out.map((w) => clamp(w, 0, MAX_EMU));
}

/**
 * Row heights as LibreOffice 24.2 lays out an imported table (svx `TableLayouter::LayoutTableHeight`, not
 * fitted): a row as tall as its stored height (`a:tr h`) or its tallest single-row cell (`tall`, EMU,
 * margins included); then, from the second row on, each merge that ends at a row at least its need less
 * the rows it spans before (`loMergeNeed`): a merge from the first row puts its whole height on its last
 * row, where `growRows` gives the last row only the merge's shortfall over all the rows it spans.
 */
export function loGrowRows(
  stored: readonly Emu[],
  cells: readonly TableCell[],
  tall: readonly number[],
): Emu[] {
  const rows = [...stored];
  cells.forEach((c, i) => {
    if (c.rows === 1) rows[c.row] = Math.max(rows[c.row]!, tall[i]!);
  });
  for (let y = 1; y < rows.length; y++)
    cells.forEach((c, i) => {
      if (c.rows > 1 && c.row + c.rows - 1 === y)
        rows[y] = Math.max(rows[y]!, loMergeNeed(tall[i]!, c.row, y, rows));
    });
  return rows.map((h) => clamp(h, 0, MAX_EMU));
}
