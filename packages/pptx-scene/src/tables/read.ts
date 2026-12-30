import type { SlideCtx } from '../context.ts';
import { child, num, path, type XNode } from '../xml.ts';
import type { Affine, ElementBase, Emu, Fill, ResidualElement, TableCell, TableElement } from '../ir.ts';
import {
  type Anchor,
  clamp,
  emu,
  EMU_PER_MM100,
  MAX_GRID_SCAN,
  mm100Emu,
  paints,
  TABLE_LIMITS,
} from './units.ts';
import { partFill, partRegions, partsOf, styleBackground, tableStyleOf, textStyleOf } from './styles.ts';
import { EdgeLines, lineOf, merge, readStroke, type Stroke, strokeOf } from './borders.ts';
import { readFill } from '../color.ts';
import { type Block, Measure } from './measure.ts';
import { cellText } from './cells.ts';
import { growRows, loColumns, loGrowRows, measuredBodies } from './sizes.ts';
import { loBlockTop, loImported, type LoLines, loSizePt } from './office-lines.ts';
import { lenPx } from '../frame.ts';
import { clean } from '../log.ts';
import { gridObjects } from './grid.ts';
import { readShadow } from '../text.ts';

const on = (v: string | undefined) => v === '1' || v === 'true';

/** What the walk knows when it reaches a table. */
export interface TableReadOptions {
  /**
   * A text shape that grows to its text (its own `a:spAutoFit`, with text) comes before the table on the
   * slide: LibreOffice then sizes the table's rows with font-independent line spacing (`LoLines`).
   */
  afterAutogrow?: boolean;
}

/**
 * A table from its graphic frame: a `TableElement`, or a `ResidualElement` ('table') when it is too large
 * or holds what ordo does not draw. `place(cx, cy)` is the affine of a box of that size at the frame's
 * position (the walk's group mapping applied).
 */
export function readTable(
  ctx: SlideCtx,
  frame: XNode,
  base: ElementBase,
  place: (cx: number, cy: number) => Affine,
  opts: TableReadOptions = {},
): TableElement | ResidualElement {
  const residual = (why: string, reason = 'table'): ResidualElement => {
    ctx.log(why);
    return { ...base, kind: 'residual', what: 'table', support: 'residual', reasons: [reason] };
  };
  const tbl = path(frame, 'a:graphic', 'a:graphicData', 'a:tbl');
  if (!tbl) return residual('a table without its grid is drawn by LibreOffice');
  const cols: number[] = [];
  const grid = child(tbl, 'a:tblGrid')?.children ?? [];
  for (let i = 0; i < grid.length && i < MAX_GRID_SCAN; i++)
    if (grid[i]!.name === 'a:gridCol') cols.push(emu(grid[i]!.attrs.w, 0));
  const trs: XNode[] = [];
  for (let i = 0; i < tbl.children.length && i < MAX_GRID_SCAN; i++)
    if (tbl.children[i]!.name === 'a:tr') trs.push(tbl.children[i]!);
  if (!cols.length || !trs.length) return residual('a table without rows or columns is drawn by LibreOffice');
  // TABLE_LIMITS (M9): the first 64 columns, the first 256 rows, and of those the rows within 4,096 slots.
  const readCols = cols.length;
  const readRows = trs.length;
  if (cols.length > TABLE_LIMITS.cols) cols.length = TABLE_LIMITS.cols;
  const fit = Math.min(TABLE_LIMITS.rows, Math.floor(TABLE_LIMITS.grid / cols.length));
  if (trs.length > fit) trs.length = fit;
  if (cols.length < readCols || trs.length < readRows)
    ctx.log(
      `a table of ${readRows} rows and ${readCols} columns is cut to its first ${trs.length} rows and ${cols.length} columns`,
    );
  const N = cols.length;
  const M = trs.length;

  // Cells: one a:tc per grid column; a merge covers the cells its spans reach. As the stored table places
  // them (`@ordo/domain` `placeCells`): a span is cut where it would reach a slot an earlier cell covers.
  const cover: (number | undefined)[][] = Array.from({ length: M }, () => new Array(N).fill(undefined));
  const anchors: Anchor[] = [];
  for (let r = 0; r < M; r++) {
    let c = 0;
    const tcs = trs[r]!.children;
    for (let i = 0; i < tcs.length && i < MAX_GRID_SCAN && c < N; i++) {
      const tc = tcs[i]!;
      if (tc.name !== 'a:tc') continue;
      const col = c++;
      if (on(tc.attrs.hMerge) || on(tc.attrs.vMerge) || cover[r]![col] !== undefined) continue;
      let cs = clamp(Math.floor(num(tc.attrs.gridSpan) ?? 1), 1, N - col);
      for (let x = 1; x < cs; x++)
        if (cover[r]![col + x] !== undefined) {
          cs = x;
          break;
        }
      let rs = clamp(Math.floor(num(tc.attrs.rowSpan) ?? 1), 1, M - r);
      for (let y = 1; y < rs; y++)
        if (cover[r + y]!.slice(col, col + cs).some((v) => v !== undefined)) {
          rs = y;
          break;
        }
      const k = anchors.length;
      anchors.push({ row: r, col, rows: rs, cols: cs, tc });
      for (let y = r; y < r + rs; y++) for (let x = col; x < col + cs; x++) cover[y]![x] = k;
    }
  }
  // Grid cells no a:tc names (a short row, a merge's covered slot never claimed) are empty cells of their
  // own. Cells are kept row-major (top-left corner order), the order the stored table places them in.
  for (let r = 0; r < M; r++)
    for (let c = 0; c < N; c++)
      if (cover[r]![c] === undefined) {
        cover[r]![c] = anchors.length;
        anchors.push({ row: r, col: c, rows: 1, cols: 1, tc: undefined });
      }
  const order = anchors
    .map((_, k) => k)
    .sort((p, q) => anchors[p]!.row - anchors[q]!.row || anchors[p]!.col - anchors[q]!.col);
  const renumber = new Array<number>(anchors.length);
  order.forEach((k, at) => {
    renumber[k] = at;
  });
  anchors.splice(0, anchors.length, ...order.map((k) => anchors[k]!));
  for (const row of cover) for (let c = 0; c < N; c++) row[c] = renumber[row[c]!];

  const tcPrOf = (a: Anchor) => child(a.tc, 'a:tcPr');
  // Vertical cell text (rule V, sub-wave 1c): LibreOffice 24.2 draws `eaVert` cells exactly as `horz` ones
  // (probe deck A: the same glyph positions within 0.1 pt, none turned), so a table with them is the table
  // object, each such cell keeping its `vert` (`TableCell.vert`) for a later vertical text engine; today's
  // renderer draws it horizontally (`cellIsVertical`). Every other kind keeps LibreOffice's art until that
  // engine (owner question Q1c-5): `vert` and `vert270` are LibreOffice's vertical writing (drawn
  // horizontally they would replace its art on a hub with it by text turned the wrong way); `wordArtVert`,
  // `wordArtVertRtl` and `mongolianVert` are drawn horizontally by LibreOffice too but are in no measured deck.
  for (const a of anchors) {
    const vert = tcPrOf(a)?.attrs.vert;
    // 0.16.0 HD-2: with `tableVert`, `vert`, `vert270` and `mongolianVert` cells are drawn turned by the renderer.
    const turned =
      ctx.tableVert === true && (vert === 'vert' || vert === 'vert270' || vert === 'mongolianVert');
    if (vert !== undefined && vert !== 'horz' && vert !== 'eaVert' && !turned)
      return residual('a table with vertical cell text is drawn by LibreOffice', 'vert');
  }

  const tblPr = child(tbl, 'a:tblPr');
  const flags = {
    firstRow: on(tblPr?.attrs.firstRow),
    lastRow: on(tblPr?.attrs.lastRow),
    firstCol: on(tblPr?.attrs.firstCol),
    lastCol: on(tblPr?.attrs.lastCol),
    bandRow: on(tblPr?.attrs.bandRow),
    bandCol: on(tblPr?.attrs.bandCol),
  };
  const style = tableStyleOf(ctx, tblPr);
  const part = (name: string) => child(style, `a:${name}`);
  const parts = (a: Anchor) => partsOf(a, M, N, flags).map(part);

  // Lines: the style's parts by region, then the cells' own. Diagonals (`tl2br`, `tr2bl` of a part, a cell's
  // `a:lnTlToBr`, `a:lnBlToTr`) are kept per cell, merged as the sides are (M9: the table object draws them).
  const lines = new EdgeLines(M, N);
  const regions = partRegions(M, N, flags);
  for (const [name, r0, r1, c0, c1] of regions) {
    const p = part(name);
    const bdr = path(p, 'a:tcStyle', 'a:tcBdr');
    if (!bdr) continue;
    for (const side of bdr.children) {
      const kind = side.name.slice(2);
      if (kind === 'tl2br' || kind === 'tr2bl') continue; // per cell, below
      const s = strokeOf(ctx, side);
      if (s) lines.region(kind, s, r0, r1, c0, c1);
    }
  }
  for (const a of anchors) {
    const pr = tcPrOf(a);
    if (!pr) continue;
    for (const [name, side] of [
      ['a:lnL', 'left'],
      ['a:lnR', 'right'],
      ['a:lnT', 'top'],
      ['a:lnB', 'bottom'],
    ] as const) {
      const ln = child(pr, name);
      if (ln) lines.cell(a, side, readStroke(ln, ctx.color));
    }
  }
  const tableLines = lines.resolve(cover);
  /** A cell's diagonals: its parts' (in order), then its own, merged property by property. */
  const diagonals = (a: Anchor, ps: (XNode | undefined)[]): TableCell['diag'] => {
    let down: Stroke | undefined;
    let up: Stroke | undefined;
    for (const p of ps) {
      const bdr = path(p, 'a:tcStyle', 'a:tcBdr');
      const tl = child(bdr, 'a:tl2br');
      const tr = child(bdr, 'a:tr2bl');
      if (tl) down = merge(down, strokeOf(ctx, tl));
      if (tr) up = merge(up, strokeOf(ctx, tr));
    }
    const pr = tcPrOf(a);
    const own = (name: string) => {
      const ln = child(pr, name);
      return ln ? readStroke(ln, ctx.color) : undefined;
    };
    down = merge(down, own('a:lnTlToBr'));
    up = merge(up, own('a:lnBlToTr'));
    const d = lineOf(down);
    const u = lineOf(up);
    return d || u ? { ...(d ? { down: d } : {}), ...(u ? { up: u } : {}) } : undefined;
  };

  // Fills and text.
  const background = readFill(tblPr, ctx.color) ?? styleBackground(ctx, child(style, 'a:tblBg'));
  const measure = new Measure(ctx.frame, ctx.fontFace);
  const rtl = on(tblPr?.attrs.rtl);
  const cells: TableCell[] = [];
  for (const a of anchors) {
    const ps = parts(a);
    let fill: Fill | undefined;
    for (const p of ps) fill = partFill(ctx, p) ?? fill;
    const pr = tcPrOf(a);
    fill = readFill(pr, ctx.color) ?? fill;
    if (fill?.kind === 'picture' || fill?.kind === 'group') {
      ctx.log('a table cell filled with an image is drawn without it');
      fill = { kind: 'none' };
    }
    const diag = diagonals(a, ps);
    // Only `eaVert` reaches here (rule V, above), and with `tableVert` (0.16.0 HD-2) `vert`, `vert270` and
    // `mongolianVert`; the stored cell keeps it (`emit-table.ts` `vertOf`).
    const v = pr?.attrs.vert;
    const vert =
      v === 'eaVert' || (ctx.tableVert === true && (v === 'vert' || v === 'vert270' || v === 'mongolianVert'))
        ? v
        : undefined;
    cells.push({
      row: a.row,
      col: a.col,
      rows: a.rows,
      cols: a.cols,
      fill: fill ?? { kind: 'none' },
      text: cellText(ctx, base, a.tc, pr, textStyleOf(ctx, ps), rtl),
      ...(diag ? { diag } : {}),
      ...(vert ? { vert } : {}),
    });
  }

  // Rows grow to their text: LibreOffice's way first (`loRows`, with the deck's own line spacing, in
  // LibreOffice's columns), then ordo's, the lines spaced by their font's line height as LibreOffice draws
  // them and PowerPoint sizes rows. An empty cell is one line of its end mark.
  const stored = trs.map((tr) => emu(tr.attrs.h, 0));
  // LibreOffice's columns from the deck's widths in its whole 1/100 mm (400 px, 7055.56, is 7055), widened.
  const loCols = loColumns(cols.map(loImported), cells);
  const textWidth = (c: TableCell, widths: readonly Emu[] = cols) => {
    let w = 0;
    for (let x = c.col; x < c.col + c.cols; x++) w += widths[x]!;
    return lenPx(ctx.frame, Math.max(0, w - c.text.insets.l - c.text.insets.r));
  };
  const loLines: LoLines = opts.afterAutogrow ? 'independent' : 'font';
  // The text measured: each cell's within `TABLE_LIMITS.cellText`, the table's within `tableText` (later
  // cells as their empty end mark, as the stored table's bounds empty them). LibreOffice's model only: with
  // its 1/4 em at each East Asian/other boundary (`asian-gaps.ts`, rule G, `gaps`), never in the stored text
  // or ordo's own model of its drawing (`spaced`).
  const measured = measuredBodies(cells.map((c) => c.text));
  const lo = cells.map((c, i) =>
    measure.loLayout(measured[i]!, textWidth(c, loCols), loLines, { gaps: true }),
  );
  // LibreOffice's row: the text and its extra 1/100 mm (`Cell::getMinimumHeight`), then the margins.
  // 0.16.0 HD-2 (`tableVert`): a turned cell's text runs along its row, so its height across the column is no demand on
  // the row: the row keeps the deck's height (PowerPoint writes the row it grew for the turned text into `a:tr h`).
  const turned = cells.map((c) => c.vert === 'vert' || c.vert === 'vert270' || c.vert === 'mongolianVert');
  const loTall = lo.map(
    (l, i) =>
      ((turned[i] ? 0 : l.height + 1) +
        mm100Emu(cells[i]!.text.insets.t) +
        mm100Emu(cells[i]!.text.insets.b)) *
      EMU_PER_MM100,
  );
  for (const c of cells) measure.spaceByFont(c.text);
  const spaced = measuredBodies(cells.map((c) => c.text));
  const drawn = cells.map((c, i) => measure.layout(spaced[i]!, textWidth(c)));
  const withInsets = (b: Block, i: number) =>
    (turned[i] ? 0 : b.height / ctx.frame.s) + cells[i]!.text.insets.t + cells[i]!.text.insets.b;
  const tall = drawn.map(withInsets);
  // As the harness's LibreOffice policy draws the cells: at LibreOffice's sizes (`loSizePt`).
  const loDrawn = cells.map((c, i) => measure.layout(spaced[i]!, textWidth(c, loCols), loSizePt));
  const loTallDrawn = loDrawn.map(withInsets);
  const rows = growRows(stored, cells, tall);
  // LibreOffice's rows from the deck's heights in its whole 1/100 mm (a:tr h 635000 EMU, 1763.89, is 1763).
  const loRows = loGrowRows(stored.map(loImported), cells, loTall);
  if (measure.missing.size)
    ctx.log(
      `table text measured with estimated widths (no font for ${[...measure.missing]
        .slice(0, 3)
        .map((f) => clean(f, 60))
        .join(', ')})`,
    );

  const W = cols.reduce((s, w) => s + w, 0);
  const H = rows.reduce((s, h) => s + h, 0);
  const loW = loCols.reduce((s, w) => s + w, 0);
  const loH = loRows.reduce((s, h) => s + h, 0);
  // Where LibreOffice's row is shorter than the text as drawn, the text runs into the cell's margins; and
  // its lines sit at the face's ascent, where ordo's office model puts them a size below the line's top.
  // LibreOffice anchors the drawn block (`drawn`) in the cell's inner height, but never centred above its top
  // margin: a block taller than the cell starts at the margin and runs out at the bottom (`loBlockTop`). Under
  // font-independent spacing a 16 pt Carlito line is 677/100 mm measured and 690 drawn: the Moral Character
  // deck's 120 centred lines sit at the margin plus the face's ascent (the floor of that, every line), not
  // 6/100 mm above it; the Depression deck's 145 lines fit this on 140 (centring the measured height: 58).
  const spill = cells.map((c, i) => {
    let h = 0;
    for (let y = c.row; y < c.row + c.rows; y++) h += loRows[y]!;
    return Math.max(0, Math.round(loTallDrawn[i]! - h));
  });
  const lift = cells.map((c, i) => {
    const ours = loDrawn[i]!;
    const theirs = lo[i]!.drawn;
    const n = Math.min(ours.baselines.length, theirs.baselines.length);
    // HD-2: a turned cell's lines are laid along its row by the drawer, not at these baselines.
    if (!n || turned[i]) return 0;
    const at = (h: number) => (c.text.anchor === 'top' ? 0 : c.text.anchor === 'bottom' ? h : h / 2);
    // LibreOffice's block from the inner top (1/100 mm): anchored, at least 0.
    let rowsH = 0;
    for (let y = c.row; y < c.row + c.rows; y++) rowsH += loRows[y]!;
    const inner = rowsH / EMU_PER_MM100 - mm100Emu(c.text.insets.t) - mm100Emu(c.text.insets.b);
    const top = loBlockTop(inner, theirs.height, c.text.anchor);
    let d = 0;
    for (let k = 0; k < n; k++)
      d +=
        (ours.baselines[k]! - at(ours.height)) / ctx.frame.s -
        (theirs.baselines[k]! + top - at(inner)) * EMU_PER_MM100;
    return Math.round(d / n);
  });
  const gridded = gridObjects(cells, tableLines);
  const objects =
    (background && paints(background) ? 1 : 0) + gridded.fills.length + gridded.lines.length + cells.length;
  // The table's own outer shadow (sub-wave 1c): read, noted, not emitted or drawn (`TableElement.shadow`).
  const shadow = readShadow(child(child(tblPr, 'a:effectLst'), 'a:outerShdw'), ctx.color);
  if (shadow) ctx.log("a table's shadow is not drawn");
  return {
    ...base,
    kind: 'table',
    xf: place(W, H),
    cols,
    rows,
    ...(background && paints(background) ? { background } : {}),
    cells,
    lines: tableLines,
    objects,
    ...(rtl ? { rtl: true } : {}),
    storedRows: stored,
    ...(shadow ? { shadow } : {}),
    ...(loRows.some((h, r) => h !== rows[r]) ||
    loCols.some((w, c) => w !== cols[c]) ||
    spill.some((v) => v > 0) ||
    lift.some((v) => v !== 0) ||
    cells.some((c) =>
      c.text.paras.some((p) => p.runs.some((r) => loSizePt(r.style.sizePt) !== r.style.sizePt)),
    )
      ? { lo: { cols: loCols, rows: loRows, xf: place(loW, loH), spill, lift, lines: loLines } }
      : {}),
  };
}
