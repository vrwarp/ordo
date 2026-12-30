import type { Fill, Line, TableLine } from '../ir.ts';
import { child, type XNode } from '../xml.ts';
import { type ColorCtx, readFill } from '../color.ts';
import { type Anchor, DEFAULT_LINE, emu, paints } from './units.ts';
import type { SlideCtx } from '../context.ts';
import { styleLine } from '../theme.ts';

/*
 * The lines of a table's edges: what its style and its cells give each, merged.
 */

/** A line as an `a:ln` sets it: only what it writes, merged property by property. */
export interface Stroke {
  width?: number;
  fill?: Fill;
  dash?: string;
}

export function readStroke(ln: XNode, color: ColorCtx): Stroke {
  const out: Stroke = {};
  if (ln.attrs.w !== undefined) out.width = emu(ln.attrs.w, DEFAULT_LINE);
  const fill = readFill(ln, color);
  if (fill) out.fill = fill;
  const dash = child(ln, 'a:prstDash')?.attrs.val;
  if (dash) out.dash = dash.slice(0, 20);
  return out;
}

/** A style part's line (`a:ln`, or `a:lnRef` into the theme's lines with its colour), or undefined. */
export function strokeOf(ctx: SlideCtx, side: XNode): Stroke | undefined {
  const ln = child(side, 'a:ln');
  if (ln) return readStroke(ln, ctx.color);
  const ref = styleLine(ctx.theme, child(side, 'a:lnRef'), ctx.color);
  return ref ? readStroke(ref.ln, ref.ctx) : undefined;
}

export const merge = (a: Stroke | undefined, b: Stroke | undefined): Stroke | undefined =>
  !b ? a : !a ? b : { ...a, ...b };

/** The line a stroke draws, or undefined when it draws none (no fill, `a:noFill`, zero width). */
export function lineOf(s: Stroke | undefined): Line | undefined {
  if (!s?.fill || !paints(s.fill)) return undefined;
  const width = s.width ?? DEFAULT_LINE;
  if (!(width > 0)) return undefined;
  return { width, fill: s.fill, ...(s.dash && s.dash !== 'solid' ? { dash: s.dash } : {}) };
}

/** The strokes of a grid's edges: `h[i][c]` along row edge i under column c, `v[j][r]` along column edge j. */
export class EdgeLines {
  readonly h: (Stroke | undefined)[][];
  readonly v: (Stroke | undefined)[][];
  /** The cells' own strokes: `[upper or left cell's, lower or right cell's]` per edge. */
  readonly hc: [Stroke | undefined, Stroke | undefined][][];
  readonly vc: [Stroke | undefined, Stroke | undefined][][];
  readonly M: number;
  readonly N: number;

  constructor(M: number, N: number) {
    this.M = M;
    this.N = N;
    const grid = <T>(a: number, b: number, f: () => T) =>
      Array.from({ length: a }, () => Array.from({ length: b }, f));
    this.h = grid(M + 1, N, () => undefined);
    this.v = grid(N + 1, M, () => undefined);
    this.hc = grid(M + 1, N, () => [undefined, undefined]);
    this.vc = grid(N + 1, M, () => [undefined, undefined]);
  }

  /** A style part's line on its region [r0, r1) × [c0, c1). */
  region(kind: string, s: Stroke, r0: number, r1: number, c0: number, c1: number): void {
    const hs = (i: number) => {
      for (let c = c0; c < c1; c++) this.h[i]![c] = merge(this.h[i]![c], s);
    };
    const vs = (j: number) => {
      for (let r = r0; r < r1; r++) this.v[j]![r] = merge(this.v[j]![r], s);
    };
    if (kind === 'top') hs(r0);
    else if (kind === 'bottom') hs(r1);
    else if (kind === 'left') vs(c0);
    else if (kind === 'right') vs(c1);
    else if (kind === 'insideH') for (let i = r0 + 1; i < r1; i++) hs(i);
    else if (kind === 'insideV') for (let j = c0 + 1; j < c1; j++) vs(j);
  }

  /** A cell's own line on one side of its (merged) box. */
  cell(a: Anchor, side: 'left' | 'right' | 'top' | 'bottom', s: Stroke): void {
    if (side === 'top' || side === 'bottom') {
      const i = side === 'top' ? a.row : a.row + a.rows;
      const at = side === 'top' ? 1 : 0;
      for (let c = a.col; c < a.col + a.cols; c++) this.hc[i]![c]![at] = merge(this.hc[i]![c]![at], s);
    } else {
      const j = side === 'left' ? a.col : a.col + a.cols;
      const at = side === 'left' ? 1 : 0;
      for (let r = a.row; r < a.row + a.rows; r++) this.vc[j]![r]![at] = merge(this.vc[j]![r]![at], s);
    }
  }

  /** The lines drawn: inside merges none; elsewhere the cells' and the style's (see the module header). */
  resolve(cover: readonly (number | undefined)[][]): TableLine[] {
    const pick = (
      style: Stroke | undefined,
      own: [Stroke | undefined, Stroke | undefined],
      sides: boolean[],
    ) => {
      if (!own[0] && !own[1]) return lineOf(style);
      // Each side's version, the upper or left one first; the wider wins, a tie keeps the first.
      let best: Line | undefined;
      let bestW = -1;
      for (let k = 0; k < 2; k++) {
        if (!sides[k]) continue;
        const l = lineOf(merge(style, own[k]));
        const w = l ? l.width : 0;
        if (w > bestW) {
          best = l;
          bestW = w;
        }
      }
      return best;
    };
    const out: TableLine[] = [];
    const join = (dir: 'h' | 'v', at: number, list: (Line | undefined)[]) => {
      let start = 0;
      let key = '';
      for (let k = 0; k <= list.length; k++) {
        const l = list[k];
        const kk = l ? JSON.stringify(l) : '';
        if (k === list.length || kk !== key) {
          if (key) out.push({ dir, at, from: start, to: k, line: list[start]! });
          start = k;
          key = kk;
        }
      }
    };
    for (let i = 0; i <= this.M; i++) {
      const row: (Line | undefined)[] = [];
      for (let c = 0; c < this.N; c++) {
        const above = i > 0 ? cover[i - 1]![c] : undefined;
        const below = i < this.M ? cover[i]![c] : undefined;
        if (above !== undefined && above === below)
          row.push(undefined); // inside a merge
        else row.push(pick(this.h[i]![c], this.hc[i]![c]!, [above !== undefined, below !== undefined]));
      }
      join('h', i, row);
    }
    for (let j = 0; j <= this.N; j++) {
      const col: (Line | undefined)[] = [];
      for (let r = 0; r < this.M; r++) {
        const left = j > 0 ? cover[r]![j - 1] : undefined;
        const right = j < this.N ? cover[r]![j] : undefined;
        if (left !== undefined && left === right) col.push(undefined);
        else col.push(pick(this.v[j]![r], this.vc[j]![r]!, [left !== undefined, right !== undefined]));
      }
      join('v', j, col);
    }
    return out;
  }
}
