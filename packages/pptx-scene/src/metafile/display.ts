/**
 * What a metafile draws, independent of its format: the list its reader (`wmf.ts`, `emf.ts`, `emfplus.ts`) fills
 * and `svg.ts` writes out. Coordinates are the picture's own: 0..w by 0..h, the longer side `VIEW`.
 */
import { type Budget, METAFILE_LIMITS, unsupported } from './limits.ts';

/** The longer side of the picture in its own units: a tenth of one is under a tenth of a 4K pixel. */
export const VIEW = 4096;

/** x' = a·x + c·y + e, y' = b·x + d·y + f. */
export type Matrix = readonly [a: number, b: number, c: number, d: number, e: number, f: number];
export const IDENTITY: Matrix = [1, 0, 0, 1, 0, 0];

/** `m` after `n`: first `n`, then `m`. */
export function mul(m: Matrix, n: Matrix): Matrix {
  return [
    m[0] * n[0] + m[2] * n[1],
    m[1] * n[0] + m[3] * n[1],
    m[0] * n[2] + m[2] * n[3],
    m[1] * n[2] + m[3] * n[3],
    m[0] * n[4] + m[2] * n[5] + m[4],
    m[1] * n[4] + m[3] * n[5] + m[5],
  ];
}
export function apply(m: Matrix, x: number, y: number): [number, number] {
  return [m[0] * x + m[2] * y + m[4], m[1] * x + m[3] * y + m[5]];
}
/** How much lengths grow, on average over directions. */
export function scaleOf(m: Matrix): number {
  return Math.sqrt(Math.abs(m[0] * m[3] - m[1] * m[2]));
}

export type Color = { r: number; g: number; b: number; a?: number };
export const BLACK: Color = { r: 0, g: 0, b: 0 };
export const WHITE: Color = { r: 255, g: 255, b: 255 };

/** A paint server, by its place in `Display.defs`. */
export type Def =
  | { kind: 'hatch'; style: number; color: Color; back?: Color; px: number }
  | { kind: 'tile'; image: number; w: number; h: number; m: Matrix }
  | {
      kind: 'linear';
      from: [number, number];
      to: [number, number];
      stops: [number, Color][];
      reflect?: boolean;
    };
export type Paint = Color | { def: number };

export type Stroke = {
  paint: Color;
  width: number;
  cap: 'butt' | 'round' | 'square';
  join: 'miter' | 'round' | 'bevel';
  miter?: number;
  /** In picture units. */
  dash?: number[];
  dashOffset?: number;
};

export type Rect = [x0: number, y0: number, x1: number, y1: number];
/** A clip: its area inside its parent's. */
export type Clip = { d: string; rule: Rule; parent?: Clip; depth: number; rect?: Rect };
export type Rule = 'evenodd' | 'nonzero';

/** Straight pixels, or a JPEG or PNG the metafile holds as it is. */
export type Pixels = { w: number; h: number; rgba: Uint8Array; alpha: boolean };
export type Encoded = { w: number; h: number; file: Uint8Array; mime: 'image/png' | 'image/jpeg' };
export type Bitmap = Pixels | Encoded;

export type TextOp = {
  k: 'text';
  /** The text's own space (x along the line, y down, picture units) to the picture; the origin is the reference point. */
  m: Matrix;
  text: string;
  /** Where each character starts and the last ends (one more than there are characters), when the file says. */
  xs?: number[];
  /** Extra width after each character without `xs`, and after each space. */
  spacing?: number;
  wordSpacing?: number;
  family: string;
  /** Where the family is not known: what kind of face it is. */
  generic: 'serif' | 'mono' | 'sans';
  /** The em, or the cell (ascent and descent) when `cell`. */
  size: number;
  cell?: boolean;
  /** The average width of a character the face is stretched to; absent: as designed. */
  width?: number;
  bold: boolean;
  italic: boolean;
  underline?: boolean;
  strike?: boolean;
  h: 'start' | 'middle' | 'end';
  v: 'top' | 'base' | 'bottom';
  color: Color;
  back?: Color;
  clip?: Clip;
};
export type Op =
  | { k: 'path'; d: string; rule: Rule; fill?: Paint; stroke?: Stroke; clip?: Clip }
  /** `m` places the unit square. */
  | { k: 'image'; image: number; m: Matrix; alpha?: number; clip?: Clip }
  | TextOp;

/** A number of the picture: to a tenth, short. Coordinates no picture has refuse the file. */
export function n1(v: number): string {
  if (!(Math.abs(v) < 1e7)) unsupported('range');
  const r = Math.round(v * 10) / 10;
  return r === 0 ? '0' : String(r);
}

/** A path under construction, in picture coordinates. */
export class Path {
  readonly parts: string[] = [];
  private readonly budget: Budget;
  /** The current point. */
  cur: [number, number] | undefined;
  start: [number, number] | undefined;
  closed = true;
  constructor(budget: Budget) {
    this.budget = budget;
  }
  get empty(): boolean {
    return this.parts.length === 0;
  }
  move(p: readonly [number, number]): void {
    this.budget.spend('points');
    this.parts.push(`M${n1(p[0])} ${n1(p[1])}`);
    this.cur = this.start = [p[0], p[1]];
    this.closed = false;
  }
  line(p: readonly [number, number]): void {
    if (!this.cur) {
      this.move(p);
      return;
    }
    this.budget.spend('points');
    this.parts.push(`L${n1(p[0])} ${n1(p[1])}`);
    this.cur = [p[0], p[1]];
    this.closed = false;
  }
  curve(a: readonly [number, number], b: readonly [number, number], c: readonly [number, number]): void {
    if (!this.cur) this.move(a);
    this.budget.spend('points', 3);
    this.parts.push(`C${n1(a[0])} ${n1(a[1])} ${n1(b[0])} ${n1(b[1])} ${n1(c[0])} ${n1(c[1])}`);
    this.cur = [c[0], c[1]];
    this.closed = false;
  }
  close(): void {
    if (this.closed || this.empty) return;
    this.parts.push('Z');
    this.cur = this.start;
    this.closed = true;
  }
  get d(): string {
    return this.parts.join('');
  }
}

export function rectPath(r: Rect): string {
  return `M${n1(r[0])} ${n1(r[1])}H${n1(r[2])}V${n1(r[3])}H${n1(r[0])}Z`;
}

export class Display {
  /** The picture's size in its own units, and what a pixel of the device it was made for is. */
  readonly w: number;
  readonly h: number;
  readonly px: number;
  readonly budget: Budget;
  readonly ops: Op[] = [];
  readonly defs: Def[] = [];
  readonly images: Bitmap[] = [];

  constructor(w: number, h: number, px: number, budget: Budget) {
    if (!(w > 0 && h > 0) || !Number.isFinite(w / h) || w / h > 1000 || h / w > 1000) unsupported('size');
    const k = VIEW / Math.max(w, h);
    this.w = w * k;
    this.h = h * k;
    // A device far finer or coarser than a screen: its pixel is no measure of a hairline or a pattern.
    this.px = Math.min(VIEW / 100, Math.max(VIEW / 1600, px * k));
    this.budget = budget;
  }
  add(op: Op): void {
    this.budget.spend('ops');
    this.ops.push(op);
  }
  image(b: Bitmap): number {
    this.budget.spend('images');
    this.images.push(b);
    return this.images.length - 1;
  }
  def(d: Def): number {
    this.budget.spend('ops');
    this.defs.push(d);
    return this.defs.length - 1;
  }
}

/** The clip `d` inside `parent`. Two upright rectangles make one, so a file that narrows its clip per word stays flat. */
export function clipTo(parent: Clip | undefined, d: string, rule: Rule, rect?: Rect): Clip {
  if (rect && parent?.rect) {
    const p = parent.rect;
    const r: Rect = [
      Math.max(rect[0], p[0]),
      Math.max(rect[1], p[1]),
      Math.min(rect[2], p[2]),
      Math.min(rect[3], p[3]),
    ];
    if (r[2] <= r[0] || r[3] <= r[1]) r[2] = r[0] = r[3] = r[1] = 0;
    return {
      d: rectPath(r),
      rule: 'nonzero',
      depth: parent.depth,
      rect: r,
      ...(parent.parent ? { parent: parent.parent } : {}),
    };
  }
  const depth = (parent?.depth ?? 0) + 1;
  if (depth > METAFILE_LIMITS.clipDepth) unsupported('limit:clips');
  return { d, rule, depth, ...(parent ? { parent } : {}), ...(rect ? { rect } : {}) };
}
