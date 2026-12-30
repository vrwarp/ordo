import type { Fill, Line, TableCell, TableLine } from '../ir.ts';
import { paints } from './units.ts';
import { GEOM_LIMITS } from '@ordo/renderer/geom/ops.ts';
import { MAX_PATH_CHARS } from '../geom.ts';

/*
 * The M6 group's grid: its fills and lines as few objects of many sub-paths.
 */

/** A rect of cells of one fill (`fillRuns`). */
export interface FillRun {
  row: number;
  col: number;
  rows: number;
  cols: number;
  fill: Fill;
}

/** The cells' fills as rects: neighbours of a row with the same fill join; merges keep their own. */
export function fillRuns(cells: readonly TableCell[]): FillRun[] {
  const out: FillRun[] = [];
  let key = '';
  for (const c of cells) {
    if (!paints(c.fill)) {
      key = '';
      continue;
    }
    const k = JSON.stringify(c.fill);
    const last = out[out.length - 1];
    if (
      last &&
      c.rows === 1 &&
      last.rows === 1 &&
      last.row === c.row &&
      last.col + last.cols === c.col &&
      k === key
    )
      last.cols += c.cols;
    else out.push({ row: c.row, col: c.col, rows: c.rows, cols: c.cols, fill: c.fill });
    key = k;
  }
  return out;
}

/** Largest grid coordinate written (box-space px): far past any slide, so a sub-path stays within its bound. */
const GRID_COORD = 999_999;

/** Characters a written grid coordinate takes at most: a sign, six digits, the point and three decimals. */
const GRID_COORD_CHARS = 11;

/** A grid coordinate as written: at most three decimals, within ±`GRID_COORD`, never `-0`. */
export function gridNum(v: number): string {
  const r = Number((Number.isFinite(v) ? Math.min(GRID_COORD, Math.max(-GRID_COORD, v)) : 0).toFixed(3)) + 0;
  return String(r);
}

/**
 * Sub-paths one stored path holds, so it stays within `ShapeGeom`'s 4,096 points and 40,000 characters
 * whatever its coordinates: a line (`M x y L x y`, and the space before the next) is 2 points and at most
 * 8 + 4 coordinates' characters, a rect (`M x y L x y L x y L x y Z`) 5 points and 18 + 8.
 */
export const GRID_LINES_PER_PATH = Math.min(
  Math.floor(GEOM_LIMITS.points / 2),
  Math.floor(MAX_PATH_CHARS / (8 + 4 * GRID_COORD_CHARS)),
);

export const GRID_RECTS_PER_PATH = Math.min(
  Math.floor(GEOM_LIMITS.points / 5),
  Math.floor(MAX_PATH_CHARS / (18 + 8 * GRID_COORD_CHARS)),
);

/**
 * One grid object of a table: the runs it draws, as its stored paths (`ShapeGeom.paths`, at most
 * `GEOM_LIMITS.paths`), each holding sub-paths of runs; `cont` marks a path that goes on with the one
 * before it (one path cut in pieces, drawn as the one it was cut from).
 */
export interface GridObject<T> {
  paths: { runs: T[]; cont: boolean }[];
}

/**
 * Layers of runs as grid objects: each layer is one path chain cut every `per` runs, objects hold at most
 * `GEOM_LIMITS.paths` paths and a chain past that goes on in the next object (its first piece then starts
 * the object's chain).
 */
function packGrid<T>(layers: readonly T[][], per: number): GridObject<T>[] {
  const out: GridObject<T>[] = [];
  let cur: GridObject<T> | undefined;
  for (const layer of layers)
    for (let i = 0; i < layer.length; i += per) {
      if (!cur || cur.paths.length >= GEOM_LIMITS.paths) out.push((cur = { paths: [] }));
      cur.paths.push({ runs: layer.slice(i, i + per), cont: i > 0 && cur.paths.length > 0 });
    }
  return out;
}

/**
 * A table's locked grid objects (M6 fidelity round 2, `emitTable`; `readTable` counts them for the slide's
 * object budget):
 * - **Fills**: the cells' fill runs (`fillRuns`) of one fill as one object of rect sub-paths, filled
 *   together (one even-odd fill: runs of one fill that overlap, as spans of a malformed table can, go in a
 *   path of their own so neither cuts the other out). Ordered by the area of the runs' bounding box (in
 *   grid cells), largest first: an older build draws each as that box, the smaller ones over it.
 * - **Lines**: the line runs of one look (width, fill and dash) as one object of open sub-paths, stroked
 *   together; when the table's lines have more than one look, also by direction, horizontal ones first, so
 *   every vertical line is still drawn over the horizontal ones it crosses, as when each run was an object
 *   of its own. Ordered as their first run comes.
 * Each object holds at most `GEOM_LIMITS.paths` paths of `GRID_RECTS_PER_PATH` rects or
 * `GRID_LINES_PER_PATH` lines; a group past that goes on in another object.
 */
export function gridObjects(
  cells: readonly TableCell[],
  lines: readonly TableLine[],
): { fills: (GridObject<FillRun> & { fill: Fill })[]; lines: (GridObject<TableLine> & { line: Line })[] } {
  const fillGroups = new Map<string, { fill: Fill; layers: FillRun[][]; box: number[] }>();
  for (const run of fillRuns(cells)) {
    const k = JSON.stringify(run.fill);
    let g = fillGroups.get(k);
    if (!g)
      fillGroups.set(k, (g = { fill: run.fill, layers: [], box: [run.row, run.col, run.row, run.col] }));
    const b = g.box;
    b[0] = Math.min(b[0]!, run.row);
    b[1] = Math.min(b[1]!, run.col);
    b[2] = Math.max(b[2]!, run.row + run.rows);
    b[3] = Math.max(b[3]!, run.col + run.cols);
    const apart = (o: FillRun) =>
      o.row >= run.row + run.rows ||
      run.row >= o.row + o.rows ||
      o.col >= run.col + run.cols ||
      run.col >= o.col + o.cols;
    let layer = g.layers.find((l) => l.every(apart));
    if (!layer) g.layers.push((layer = []));
    layer.push(run);
  }
  const area = (b: number[]) => (b[2]! - b[0]!) * (b[3]! - b[1]!);
  const fills = [...fillGroups.values()]
    .sort((p, q) => area(q.box) - area(p.box))
    .flatMap((g) => packGrid(g.layers, GRID_RECTS_PER_PATH).map((o) => ({ ...o, fill: g.fill })));

  const looks = new Set(lines.map((l) => JSON.stringify(l.line)));
  const byDir = looks.size > 1;
  const lineGroups = new Map<string, { line: Line; runs: TableLine[] }>();
  for (const l of lines) {
    const k = `${byDir ? l.dir : ''}${JSON.stringify(l.line)}`;
    let g = lineGroups.get(k);
    if (!g) lineGroups.set(k, (g = { line: l.line, runs: [] }));
    g.runs.push(l);
  }
  // Horizontal runs come first in `lines` (`EdgeLines.resolve`), so by direction the horizontal groups do.
  const lineObjects = [...lineGroups.values()].flatMap((g) =>
    packGrid([g.runs], GRID_LINES_PER_PATH).map((o) => ({ ...o, line: g.line })),
  );
  return { fills, lines: lineObjects };
}
