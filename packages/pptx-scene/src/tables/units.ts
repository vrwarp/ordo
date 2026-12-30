import { num, type XNode } from '../xml.ts';
import type { Fill } from '../ir.ts';

/*
 * What a table is read within, the lengths its parts share, and a cell as read.
 */

/**
 * What a table is read with at most (M9, `tables-conv`): the stored table object's bounds (`@ordo/domain`
 * `TABLE_LIMITS`, which `tables.test.ts` checks these against; the domain's zod schemas are not imported at
 * run time here). A table past `rows` or `cols` keeps its first rows or columns, one past `grid` slots its
 * first rows that fit, each noted; nothing else caps a table (M6's `MAX_TABLE_CELLS` is gone: a table is one
 * object of the slide's budget). `cellText` and `tableText` bound the characters the measure lays out.
 */
export const TABLE_LIMITS = {
  rows: 256,
  cols: 64,
  grid: 4_096,
  cellText: 10_000,
  tableText: 60_000,
} as const;

/** Children of `a:tblGrid` and of `a:tbl` (and of one `a:tr`) looked at. */
export const MAX_GRID_SCAN = 1_000;

/** A cell's default margins in EMU (`a:tcPr` marL, marR, marT, marB). */
export const CELL_MARGINS = { l: 91_440, r: 91_440, t: 45_720, b: 45_720 } as const;

/** A border line's width when its `a:ln` sets none: 1 pt. */
export const DEFAULT_LINE = 12_700;

/** Bound of EMU lengths (a slide side, design/27 §12). */
export const MAX_EMU = 51_206_400;

/** EMU per 1/100 mm, LibreOffice's unit. */
export const EMU_PER_MM100 = 360;

export const mm100Emu = (v: number) => Math.round(v / EMU_PER_MM100);

export const clamp = (v: number, lo: number, hi: number) =>
  Number.isFinite(v) ? Math.min(hi, Math.max(lo, v)) : Math.min(hi, Math.max(lo, 0));

export const emu = (v: string | undefined, dflt: number) => clamp(num(v) ?? dflt, 0, MAX_EMU);

/** A cell as read, before its geometry is final. */
export interface Anchor {
  row: number;
  col: number;
  rows: number;
  cols: number;
  tc: XNode | undefined;
}

/** Whether a fill paints anything (picture and group fills of cells are left out when read). */
export function paints(f: Fill): boolean {
  return f.kind === 'solid' || f.kind === 'gradient' || f.kind === 'pattern';
}
