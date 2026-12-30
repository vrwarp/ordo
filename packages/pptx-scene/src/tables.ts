/*
 * Tables (design/27 §15 M6 "Tables", §15 M9 "Table object", §11 "Mapping"; design/20 "Tables"): an `a:tbl`
 * in a `p:graphicFrame` is read into a `TableElement`, which the emitter writes as one `ShapeObject.table`
 * (M9 `tables-conv`, `emit-table.ts` `emitTableObject`), or, without the table object (`EmitOptions.m9Writes`
 * without 'table', the kill switch, and the harness's A/B), as the M6 group this module emits: one editable
 * `TextObject` per cell over locked grid shapes, all in one group (`emitTable`).
 *
 * Reading (`readTable`):
 * - **Grid.** Column widths from `a:tblGrid`, rows from `a:tr h`. One `a:tc` per grid column; `gridSpan`
 *   and `rowSpan` merge, the cells they cover (`hMerge`, `vMerge`) are not drawn. Spans are cut at the grid
 *   and where they would reach a slot an earlier cell covers, as the stored table places its cells
 *   (`@ordo/domain` `placeCells`), and cells are kept row-major. Within `TABLE_LIMITS` (the table object's
 *   bounds: 256 rows, 64 columns, 4,096 slots): a larger table keeps its first rows and columns, noted. No
 *   cell cap: a table is one object of the slide's budget (M6's `MAX_TABLE_CELLS`, `budget.ts`, holds only
 *   without the table object). A table with vertical cell text stays residual (LibreOffice draws it into the
 *   art) until the vertical text engine lays cells out (`writing-engine`).
 * - **Style.** `a:tableStyleId` names a style of `ppt/tableStyles.xml`, else one of PowerPoint's built-in
 *   styles (`tablestyles.ts`, LibreOffice's table); `a:tblPr/a:tableStyle` is an inline one; a table that
 *   names none has no style, whatever the deck's default (`a:tblStyleLst def`), as LibreOffice draws it. Its parts
 *   apply to a cell in `CT_TableStyle` order, a later part overriding what an earlier one set: whole table,
 *   row bands (`bandRow`: band1H for the first body row, then alternating; not the first or last row when
 *   those are on), column bands (`bandCol`, likewise), last column, first column, last row, first row (each
 *   when its `a:tblPr` flag is on), then the corner cells. A part's fill (`a:fill`, `a:fillRef`) colours the
 *   cell; its text style (`a:tcTxStyle`: `b`, `i`, a colour, `a:font` or `a:fontRef` typefaces) sits in the
 *   cell text's chain after the cell's own list style and before the presentation's `defaultTextStyle`.
 * - **Lines.** Each part's lines apply to the edges of its region (`left`, `right`, `top`, `bottom`: the
 *   region's outline; `insideH`, `insideV`: the edges inside it); the whole table's outline is the table's.
 *   A cell's own `a:lnL`/`a:lnR`/`a:lnT`/`a:lnB` override them property by property (width, fill, dash, as
 *   LibreOffice merges them). Where two cells give a shared edge different lines the wider wins, the upper
 *   or left one on a tie, and a line beats none (LibreOffice's `TableLayouter` rule). Edges inside a merge
 *   have no line. Diagonals (`a:lnTlToBr`, `a:lnBlToTr`, a part's `tl2br`, `tr2bl`) are kept per cell
 *   (`TableCell.diag`): the table object draws them, the M6 group does not (noted).
 * - **Cells.** The fill is the style's, else the cell's own (`a:tcPr` fill, `a:noFill` included); the
 *   table's own fill (`a:tblPr`), else the style's `a:tblBg`, is behind every cell. Text through the usual
 *   chain (`text.ts`), with the cell's margins as insets (`marL`, `marR` 91,440 and `marT`, `marB` 45,720
 *   EMU by default), its `anchor`, wrapped (the M6 group's cells shrink to fit; the table object's never do:
 *   their rows grow).
 * - **Rows grow** (design/27 §15 M6): a row is as tall as its stored `h` or as its tallest cell's text plus
 *   the cell's margins, as LibreOffice and PowerPoint draw it, whichever is more; a merge's extra height
 *   goes to its last row, and an empty cell is one line of its end mark. The deck's rows are kept too
 *   (`TableElement.storedRows`). Text is
 *   measured in the office line model (design/27 §6 step 7) with the advances and pair kerning of the faces
 *   the fonts would draw it with (`ParseOptions.fontFace`: the run's family, its metric substitute, the
 *   script fallbacks, ordo's default face, then the caller's face for the character's script,
 *   `FaceSource.script`), breaking where the renderer breaks (`@ordo/renderer` text/breaks.ts
 *   `breakOpportunities` with the office rules: UAX#14 with Korean words kept whole, and LibreOffice's breaks
 *   after a hyphen before a digit, before a bracket after a quote and before a '%' after a letter, and
 *   LibreOffice's i#17155 slash rule: a slash glued to its word by whitespace up to 64 units before it),
 *   each paragraph spaced by the face that draws its script (`Measure`). A family with no face is measured with conservative estimated widths (noted).
 *   The rows are also sized as LibreOffice 24.2 sizes them (`TableElement.lo`, `LoLines`, `loSizePt`), and
 *   its layouter's column minimums and merge rules apply (`loColumns`, `loGrowRows`): the table object stores
 *   that form on every hub (`emit-table.ts`), the M6 group draws it under the harness's LibreOffice policy.
 *
 * Emission of the M6 group (`emitTable`): locked `ShapeObject`s with role 'grid' (the background as one
 * rect; the cell fills, neighbouring cells of a row with the same fill as one rect, one object per fill; the
 * lines, joined while they look the same and each stretched over the lines it meets so corners close, one
 * object per look, by direction too when there are several: `gridObjects`), then each cell as a `TextObject`
 * with role 'cell' (an empty cell as an empty one, to type into). All of them share the table's
 * `origin.group`. The fills and lines are geometries of sub-paths (`ShapeGeom.paths`: a fill's rects, a
 * look's open lines, stroked with flat caps as separate line objects were), so a chart table of 60 cells
 * costs the slide's object budget its cells and a few grid objects, not one per run. Fills are solid (a
 * gradient's first stop), lines solid (dashes noted). An older build, which strips `geom`, draws a fill's
 * object as the bounding box of its runs and a line look as the table's outline in that line, the cells'
 * text over them. With `TableEmitCtx.lo` (the harness only) the columns, the rows, the cells' sizes and the
 * text's placement are LibreOffice's (`TableElement.lo`).
 *
 * Bounded: `TABLE_LIMITS` rows, columns and slots are read and their text measured within its character
 * bounds (`measuredBodies`: the measure is linear in the text), `MAX_GRID_SCAN` children of the grid and
 * the table are looked at, `MAX_STYLE_SCAN` styles of `ppt/tableStyles.xml`; deck strings only reach notes
 * cleaned.
 */

export { TABLE_LIMITS, CELL_MARGINS } from './tables/units.ts';
export { type TableReadOptions, readTable } from './tables/read.ts';
export { loColumns, loGrowRows } from './tables/sizes.ts';
export {
  type FillRun,
  fillRuns,
  GRID_LINES_PER_PATH,
  GRID_RECTS_PER_PATH,
  type GridObject,
  gridObjects,
} from './tables/grid.ts';
export { type LoLines, loSizePt, loAscent, loBlockTop, loLineHeight } from './tables/office-lines.ts';
export { type Block, Measure } from './tables/measure.ts';
export { type TableEmitCtx, emitTable, atLoSizes, asLibreOffice } from './tables/emit.ts';
