/** Tables. */
import { z } from 'zod';
import { Gradient, LineDash, Rgba, length } from './primitives.ts';
import { TextPara, TextRun, TextStyle } from './text.ts';

/** A palette index below `n` (tables, charts, decorations: `palette.ts`). */
export const ix = (n: number) =>
  z
    .number()
    .int()
    .min(0)
    .max(n - 1);

/*
 * A table drawn and edited by ordo (design/27 M9, `ShapeObject.table`, origin.role 'table'). Cells sit
 * row-major, each at the next grid slot no earlier cell covers (as in OOXML and HTML); a span is cut where it
 * would reach a covered slot or the grid's edge, and cells past the grid are dropped. Indices refer to the
 * table's own palettes (`styles`, `runStyles`, `fills`, `lineStyles`), whose entries hold only what differs
 * from `base`. An older build strips `table` and draws the shape's legacy fields: a rect filled with the
 * table's background (decision 4 of M9: no legacy group is written).
 */
export const TABLE_LIMITS = {
  rows: 256,
  cols: 64,
  /** Grid slots, rows × columns. */
  grid: 4_096,
  /** Characters of one cell's text (the render clamp's per-cell bound) and of all the table's cells. */
  cellText: 10_000,
  tableText: 60_000,
  cellRuns: 2_000,
  tableRuns: 8_000,
  cellParas: 1_000,
  tableParas: 8_000,
  cellStyles: 64,
  runStyles: 256,
  fills: 64,
  lineStyles: 32,
  /** Edge segments, `h` and `v` each. */
  edges: 8_192,
} as const;

/** A row or column edge index (0 .. rows), or a column or row index of a segment's ends. */
const edge = z.number().int().min(0).max(TABLE_LIMITS.rows);

/** A cell's text box style, sparse over `TableData.base`: an absent field is the base's. */
export const CellStyle = z.object({
  fontFamily: z.string().max(300).optional(),
  fontWeight: z.number().int().min(1).max(1000).optional(),
  fontSizePx: z.number().min(1).max(1_000).optional(),
  color: Rgba.optional(),
  /** a:tcPr marL, marT, marR, marB. */
  insets: z.object({ l: length, t: length, r: length, b: length }).optional(),
  lang: z.string().max(35).optional(),
  fallbackFonts: z.array(z.string().max(300)).max(8).optional(),
  fontStyle: z.enum(['normal', 'italic']).catch('normal').optional(),
  align: z.enum(['left', 'center', 'right', 'justify']).catch('left').optional(),
  /** a:tcPr anchor */
  valign: z.enum(['top', 'middle', 'bottom']).catch('top').optional(),
  direction: z.enum(['auto', 'ltr', 'rtl']).catch('auto').optional(),
  /** a:tcPr vert: drawn by the vertical text engine. */
  vert: z.enum(['horz', 'vert', 'vert270', 'eaVert']).catch('horz').optional(),
});
export type CellStyle = z.infer<typeof CellStyle>;

/** A run's formatting without its range: what `TextRun` holds besides start and end. */
export const TableRunStyle = TextRun.omit({ start: true, end: true });
export type TableRunStyle = z.infer<typeof TableRunStyle>;

/** [start, end, runStyle] over the cell's text (UTF-16 offsets), sorted and not overlapping, as `TextRun`. */
export const TableRun = z.tuple([
  z.number().int().min(0).max(TABLE_LIMITS.cellText),
  z.number().int().min(0).max(TABLE_LIMITS.cellText),
  ix(TABLE_LIMITS.runStyles),
]);
export type TableRun = z.infer<typeof TableRun>;

/** A fill: `color` is the solid colour, or a gradient's first stop. */
export const TableFill = z.object({ color: Rgba, gradient: Gradient.optional() });
export type TableFill = z.infer<typeof TableFill>;

export const TableLineStyle = z.object({
  width: length,
  color: Rgba,
  dash: LineDash.catch('solid').optional(),
});
export type TableLineStyle = z.infer<typeof TableLineStyle>;

/** A drawn cell. */
export const TableCell = z.object({
  /** Absent: an empty cell. */
  text: z.string().max(TABLE_LIMITS.cellText).optional(),
  runs: z.array(TableRun).max(TABLE_LIMITS.cellRuns).optional(),
  /** As `TextObject.paras`: paras[i] styles text.split('\n')[i]. */
  paras: z.array(TextPara.nullable()).max(TABLE_LIMITS.cellParas).optional(),
  /** Into `styles`; absent: the base alone. */
  style: ix(TABLE_LIMITS.cellStyles).optional(),
  /** Into `fills`; absent: no fill. */
  fill: ix(TABLE_LIMITS.fills).optional(),
  colSpan: z.number().int().min(1).max(TABLE_LIMITS.cols).optional(),
  rowSpan: z.number().int().min(1).max(TABLE_LIMITS.rows).optional(),
  /** a:lnTlToBr (down) and a:lnBlToTr (up), into `lineStyles`. */
  diag: z
    .object({ down: ix(TABLE_LIMITS.lineStyles).optional(), up: ix(TABLE_LIMITS.lineStyles).optional() })
    .optional(),
});
export type TableCell = z.infer<typeof TableCell>;

export const TableData = z.object({
  /** Column widths, drawn scaled to box.w. */
  cols: z.array(length).min(1).max(TABLE_LIMITS.cols),
  /** Minimum row heights (a:tr h), drawn scaled by box.h ÷ their sum. */
  rows: z.array(length).min(1).max(TABLE_LIMITS.rows),
  cells: z.array(TableCell).max(TABLE_LIMITS.grid),
  /** The cells' text box style: the office line model, wrapping, no autofit. */
  base: TextStyle,
  styles: z.array(CellStyle).max(TABLE_LIMITS.cellStyles).optional(),
  runStyles: z.array(TableRunStyle).max(TABLE_LIMITS.runStyles).optional(),
  fills: z.array(TableFill).max(TABLE_LIMITS.fills).optional(),
  lineStyles: z.array(TableLineStyle).max(TABLE_LIMITS.lineStyles).optional(),
  /** Horizontal edge segments: [row edge 0..rows, from column, to column (exclusive), line style]. */
  h: z
    .array(z.tuple([edge, edge, edge, ix(TABLE_LIMITS.lineStyles)]))
    .max(TABLE_LIMITS.edges)
    .optional(),
  /** Vertical edge segments: [column edge 0..cols, from row, to row (exclusive), line style]. */
  v: z
    .array(z.tuple([edge, edge, edge, ix(TABLE_LIMITS.lineStyles)]))
    .max(TABLE_LIMITS.edges)
    .optional(),
  /** a:tblPr's fill, else the table style's tblBg, into `fills`. */
  background: ix(TABLE_LIMITS.fills).optional(),
  /** a:tblPr rtl: column 0 on the right. */
  rtl: z.boolean().optional(),
  /** fixed: rows as stored, never grown (the fidelity harness's LibreOffice rows). */
  rowRule: z.enum(['grow', 'fixed']).catch('grow').optional(),
});
export type TableData = z.infer<typeof TableData>;
