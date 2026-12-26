/**
 * A GDI device context that draws into a `Display`: the state WMF and EMF records share (mapping, pen, brush, font,
 * text and clip), the shapes, text and bitmaps, and the raster operations a picture is built of. An operation whose
 * result depends on what is under it is drawn only where it is one of the idioms programs use for transparency
 * (`Gdi.xor`, `Gdi.bitmap`); any other refuses the file.
 */
import { symbolFontCode, isSymbolFont } from '@ordo/domain/bullets.ts';
import {
  apply,
  BLACK,
  type Bitmap,
  type Clip,
  clipTo,
  type Color,
  type Display,
  IDENTITY,
  type Matrix,
  mul,
  n1,
  type Paint,
  Path,
  type Pixels,
  type Rect,
  rectPath,
  type Rule,
  scaleOf,
  type Stroke,
  type TextOp,
  WHITE,
} from './display.ts';
import { crop, isMask, masked } from './dib.ts';
import { METAFILE_LIMITS, unsupported } from './limits.ts';

export type Pen = {
  style: number;
  width: number;
  color: Color;
  /** An `ExtCreatePen` geometric pen: its ends and dashes scale with it. */
  geometric?: boolean;
  /** `PS_USERSTYLE` lengths. */
  user?: number[];
};
export type Brush =
  | { kind: 'solid'; color: Color }
  | { kind: 'null' }
  | { kind: 'hatch'; style: number; color: Color }
  | { kind: 'pattern'; image: Pixels };
export type Font = {
  height: number;
  width: number;
  escapement: number;
  orientation: number;
  weight: number;
  italic: boolean;
  underline: boolean;
  strike: boolean;
  charset: number;
  pitch: number;
  face: string;
};
export type GdiObject =
  | { t: 'pen'; pen: Pen }
  | { t: 'brush'; brush: Brush }
  | { t: 'font'; font: Font }
  | { t: 'palette'; colors: Color[] }
  | { t: 'region'; rects: Rect[] }
  | { t: 'other' };

const DEFAULT_FONT: Font = {
  height: 12,
  width: 0,
  escapement: 0,
  orientation: 0,
  weight: 400,
  italic: false,
  underline: false,
  strike: false,
  charset: 0,
  pitch: 0x20,
  face: 'Arial',
};

type State = {
  mode: number;
  winOrg: [number, number];
  winExt: [number, number];
  viewOrg: [number, number];
  viewExt: [number, number];
  world: Matrix;
  pen: Pen;
  brush: Brush;
  font: Font;
  palette: Color[];
  text: Color;
  back: Color;
  opaque: boolean;
  rule: Rule;
  rop: number;
  align: number;
  extra: number;
  justify: number;
  pos: [number, number];
  clip: Clip | undefined;
  /** What `SetMetaRgn` fixed: every later clip is inside it. */
  meta: Clip | undefined;
  miter: number;
  clockwise: boolean;
};

/** The device a metafile was made on, for the mapping modes in physical units. */
export type Device = {
  /** Device pixels to the picture's units. */
  toView: Matrix;
  /** Pixels a millimetre, across and down. */
  perMm: [number, number];
  /** A Windows metafile has no device: its window is the whole picture. */
  window?: { w: number; h: number };
};

/** `SetROP2` modes: what a pen or brush does to what is under it. */
export const ROP = { black: 1, not: 6, xor: 7, and: 9, nop: 11, copy: 13, or: 15, white: 16 } as const;
/** The ternary raster operations without a source, as `SetROP2` modes. */
const PATTERN_ROPS = new Map<number, number>([
  [0x00f00021, ROP.copy],
  [0x00000042, ROP.black],
  [0x00ff0062, ROP.white],
  [0x005a0049, ROP.xor],
  [0x00a000c9, ROP.and],
  [0x00fa0089, ROP.or],
  [0x00550009, ROP.not],
  [0x00aa0029, ROP.nop],
]);
export const SRC = {
  copy: 0x00cc0020,
  and: 0x008800c6,
  paint: 0x00ee0086,
  invert: 0x00660046,
  /** The pattern where the source is black, or where it is white; what is under it elsewhere. */
  patternAtBlack: 0x00b8074a,
  patternAtWhite: 0x00e20746,
} as const;

const same = (a: Color, b: Color) => a.r === b.r && a.g === b.g && a.b === b.b;

/** What of a drawing waits for the rest of its idiom. */
type Pending =
  | { k: 'fill'; d: string; color: Color; pattern?: Pixels; clip: Clip | undefined; rule: Rule }
  | { k: 'xor'; image: Pixels; at: string; mask?: Pixels }
  | { k: 'and'; mask: Pixels; at: string; m: Matrix; clip: Clip | undefined };

/** Combining marks, scripts whose letters join, stack or run right to left, and direction marks. */
const COMPLEX: readonly (readonly [number, number])[] = [
  [0x300, 0x36f],
  [0x590, 0x8ff],
  [0x900, 0x109f],
  [0x1780, 0x17ff],
  [0x200e, 0x200f],
  [0x202a, 0x202e],
  [0xfb1d, 0xfdff],
  [0xfe70, 0xfeff],
];
/** Whether a text is drawn otherwise than one character after the other. */
export function complexText(text: string): boolean {
  for (let i = 0; i < text.length; i++) {
    const c = text.charCodeAt(i);
    if (c >= 0x300 && COMPLEX.some(([a, b]) => c >= a && c <= b)) return true;
  }
  return false;
}

/** Code pages of `LOGFONT.lfCharSet`. */
const CHARSETS: Record<number, string> = {
  0: 'windows-1252',
  1: 'windows-1252',
  77: 'macintosh',
  128: 'shift_jis',
  129: 'euc-kr',
  134: 'gbk',
  136: 'big5',
  161: 'windows-1253',
  162: 'windows-1254',
  163: 'windows-1258',
  177: 'windows-1255',
  178: 'windows-1256',
  186: 'windows-1257',
  204: 'windows-1251',
  222: 'windows-874',
  238: 'windows-1250',
  255: 'windows-1252',
};
const DOUBLE_BYTE = new Set([128, 129, 134, 136]);

export class Gdi {
  readonly out: Display;
  s: State;
  readonly objects = new Map<number, GdiObject>();
  private readonly saved: State[] = [];
  private readonly dev: Device;
  /** The path `BeginPath` opened, and the finished one. */
  private open: Path | undefined;
  private path: Path | undefined;
  private pending: Pending | undefined;
  /** EMF+ draws instead: the records only keep the state. */
  mute = false;

  constructor(out: Display, dev: Device) {
    this.out = out;
    this.dev = dev;
    this.s = {
      mode: dev.window ? 8 : 1,
      winOrg: [0, 0],
      winExt: dev.window ? [dev.window.w, dev.window.h] : [1, 1],
      viewOrg: [0, 0],
      viewExt: dev.window ? [dev.window.w, dev.window.h] : [1, 1],
      world: IDENTITY,
      pen: { style: 0, width: 0, color: BLACK },
      brush: { kind: 'solid', color: WHITE },
      font: DEFAULT_FONT,
      palette: [],
      text: BLACK,
      back: WHITE,
      opaque: true,
      rule: 'evenodd',
      rop: ROP.copy,
      align: 0,
      extra: 0,
      justify: 0,
      pos: [0, 0],
      clip: undefined,
      meta: undefined,
      miter: 10,
      clockwise: false,
    };
  }

  // ── State ─────────────────────────────────────────────────────────────────────────────────────────────

  save(): void {
    if (this.saved.length >= METAFILE_LIMITS.saves) unsupported('limit:saves');
    this.saved.push({ ...this.s });
  }
  /** Back to a saved state: -1 the last, a positive number the one of that place. */
  restore(n: number): void {
    const at = n < 0 ? this.saved.length + n : n - 1;
    const s = this.saved[at];
    if (!s) return; // GDI fails the call and keeps the state
    this.s = s;
    this.saved.length = at;
  }
  color(v: number): Color {
    const kind = v >>> 24;
    // An index into the palette; the low byte's colours otherwise (`PALETTERGB` names the nearest one).
    if (kind === 1) return this.s.palette[v & 0xffff] ?? unsupported('palette');
    return { r: v & 255, g: (v >>> 8) & 255, b: (v >>> 16) & 255 };
  }

  /** Logical (page) units to device pixels. */
  private page(): Matrix {
    const s = this.s;
    let sx = 1;
    let sy = 1;
    const mm = (k: number): void => {
      sx = this.dev.perMm[0] * k;
      sy = -this.dev.perMm[1] * k;
    };
    switch (s.mode) {
      case 1:
        break;
      case 2:
        mm(0.1);
        break;
      case 3:
        mm(0.01);
        break;
      case 4:
        mm(0.254);
        break;
      case 5:
        mm(0.0254);
        break;
      case 6:
        mm(25.4 / 1440);
        break;
      case 7:
      case 8: {
        if (!s.winExt[0] || !s.winExt[1]) unsupported('window');
        sx = s.viewExt[0] / s.winExt[0];
        sy = s.viewExt[1] / s.winExt[1];
        if (s.mode === 7 && !this.dev.window) {
          // The smaller scale both ways.
          const k = Math.min(Math.abs(sx), Math.abs(sy));
          sx = Math.sign(sx) * k;
          sy = Math.sign(sy) * k;
        }
        break;
      }
      default:
        unsupported(`mapmode:${s.mode}`);
    }
    return [sx, 0, 0, sy, s.viewOrg[0] - s.winOrg[0] * sx, s.viewOrg[1] - s.winOrg[1] * sy];
  }
  private matrix(): Matrix {
    return mul(this.dev.toView, mul(this.page(), this.s.world));
  }
  /** A logical point in the picture. */
  pt(x: number, y: number): [number, number] {
    return apply(this.matrix(), x, y);
  }

  // ── Objects ───────────────────────────────────────────────────────────────────────────────────────────

  select(o: GdiObject | undefined): void {
    if (!o) {
      unsupported('object');
      return;
    }
    if (o.t === 'pen') this.s.pen = o.pen;
    else if (o.t === 'brush') this.s.brush = o.brush;
    else if (o.t === 'font') this.s.font = o.font;
    else if (o.t === 'palette') this.s.palette = o.colors;
    else if (o.t === 'region') this.clipRegion(o.rects, 5);
  }
  stock(n: number): void {
    const grey = (v: number): Brush => ({ kind: 'solid', color: { r: v, g: v, b: v } });
    const pen = (color: Color, style = 0): Pen => ({ style, width: 0, color });
    const s = this.s;
    switch (n) {
      case 0:
        s.brush = grey(255);
        break;
      case 1:
        s.brush = grey(192);
        break;
      case 2:
        s.brush = grey(128);
        break;
      case 3:
        s.brush = grey(64);
        break;
      case 4:
        s.brush = grey(0);
        break;
      case 5:
        s.brush = { kind: 'null' };
        break;
      case 6:
        s.pen = pen(WHITE);
        break;
      case 7:
        s.pen = pen(BLACK);
        break;
      case 8:
        s.pen = pen(BLACK, 5);
        break;
      case 10:
      case 11:
      case 16:
        s.font = { ...DEFAULT_FONT, face: 'Courier New', pitch: 0x31 };
        break;
      case 12:
      case 13:
      case 14:
      case 17:
        s.font = DEFAULT_FONT;
        break;
      case 15:
        break;
      case 18:
        s.brush = grey(255);
        break;
      case 19:
        s.pen = pen(BLACK);
        break;
      default:
        unsupported('stock');
    }
  }

  // ── Clips ─────────────────────────────────────────────────────────────────────────────────────────────

  /** The area of a logical rectangle: upright when the mapping keeps it so. */
  private area(x0: number, y0: number, x1: number, y1: number): { d: string; rect?: Rect } {
    return areaOf(this.matrix(), x0, y0, x1, y1);
  }
  clipRect(x0: number, y0: number, x1: number, y1: number): void {
    const a = this.area(x0, y0, x1, y1);
    this.s.clip = clipTo(this.s.clip ?? this.s.meta, a.d, 'nonzero', a.rect);
  }
  excludeRect(x0: number, y0: number, x1: number, y1: number): void {
    const a = this.area(x0, y0, x1, y1);
    this.s.clip = clipTo(this.s.clip ?? this.s.meta, everything() + a.d, 'evenodd');
  }
  offsetClip(dx: number, dy: number): void {
    if (dx || dy) if (this.s.clip) unsupported('offsetclip');
  }
  metaClip(): void {
    this.s.meta = this.s.clip ?? this.s.meta;
    this.s.clip = undefined;
  }
  /** A region of device rectangles (`dev`: a region is not in logical units), or none (`rects` undefined: no clip). */
  clipRegion(rects: readonly Rect[] | undefined, mode: number): void {
    if (!rects) {
      if (mode !== 5) unsupported('region');
      this.s.clip = undefined;
      return;
    }
    const m = this.dev.window ? this.matrix() : this.dev.toView;
    this.out.budget.spend('points', rects.length * 4);
    let d = '';
    let rect: Rect | undefined;
    for (const r of rects) {
      const a = areaOf(m, r[0], r[1], r[2], r[3]);
      d += a.d;
      if (rects.length === 1) rect = a.rect;
    }
    if (!rects.length) rect = [0, 0, 0, 0];
    this.clipArea(d || rectPath([0, 0, 0, 0]), 'nonzero', mode, rect);
  }
  private clipArea(d: string, rule: Rule, mode: number, rect?: Rect): void {
    const s = this.s;
    if (mode === 5) s.clip = clipTo(s.meta, d, rule, rect);
    else if (mode === 1) s.clip = clipTo(s.clip ?? s.meta, d, rule, rect);
    else if (mode === 4 && rule === 'nonzero' && rect)
      s.clip = clipTo(s.clip ?? s.meta, everything() + d, 'evenodd');
    else unsupported(`region:${mode}`);
  }

  // ── Paths and shapes ──────────────────────────────────────────────────────────────────────────────────

  newPath(): Path {
    return new Path(this.out.budget);
  }
  beginPath(): void {
    this.open = this.newPath();
    this.path = undefined;
  }
  endPath(): void {
    this.path = this.open;
    this.open = undefined;
  }
  abortPath(): void {
    this.open = this.path = undefined;
  }
  closeFigure(): void {
    this.open?.close();
  }
  paintPath(fill: boolean, stroke: boolean): void {
    const p = this.path;
    this.path = undefined;
    if (!p || p.empty) return;
    this.paint(p.d, fill, stroke, this.s.rule);
  }
  clipPath(mode: number): void {
    const p = this.path;
    this.path = undefined;
    if (p) this.clipArea(p.empty ? rectPath([0, 0, 0, 0]) : p.d, this.s.rule, mode);
  }
  get inPath(): boolean {
    return this.open !== undefined;
  }

  /** Points of straight lines, or of curves when `bezier`, as one figure. */
  poly(
    pts: readonly (readonly [number, number])[],
    o: { close?: boolean; bezier?: boolean; from?: boolean },
  ): void {
    if (!pts.length) return;
    const m = this.matrix();
    const p = this.open ?? this.newPath();
    const at = (i: number) => apply(m, pts[i]![0], pts[i]![1]);
    let i = 0;
    if (o.from) {
      if (!p.cur || this.open === undefined) p.move(this.here());
    } else p.move(at(i++));
    if (o.bezier) for (; i + 2 < pts.length; i += 3) p.curve(at(i), at(i + 1), at(i + 2));
    else for (; i < pts.length; i++) p.line(at(i));
    if (o.close) p.close();
    if (o.from) this.s.pos = [...pts[pts.length - 1]!] as [number, number];
    if (!this.open && !o.close) this.paint(p.d, false, true, this.s.rule);
    else if (!this.open) this.paint(p.d, true, true, this.s.rule);
  }
  /** Several figures painted as one. */
  polys(list: readonly (readonly (readonly [number, number])[])[], close: boolean): void {
    const m = this.matrix();
    const p = this.open ?? this.newPath();
    for (const pts of list) {
      pts.forEach((q, i) => {
        if (i) p.line(apply(m, q[0], q[1]));
        else p.move(apply(m, q[0], q[1]));
      });
      if (close) p.close();
    }
    if (!this.open && !p.empty) this.paint(p.d, close, true, this.s.rule);
  }
  private here(): [number, number] {
    return this.pt(this.s.pos[0], this.s.pos[1]);
  }
  moveTo(x: number, y: number): void {
    this.s.pos = [x, y];
    if (this.open) this.open.move(this.pt(x, y));
  }
  lineTo(x: number, y: number): void {
    this.poly([[x, y]], { from: true });
  }
  rect(x0: number, y0: number, x1: number, y1: number): void {
    this.poly(
      [
        [x0, y0],
        [x1, y0],
        [x1, y1],
        [x0, y1],
      ],
      { close: true },
    );
  }

  /**
   * The curve of an ellipse in `x0..x1`, `y0..y1` from the ray through (ax, ay) to the one through (bx, by); `full`
   * without them. `kind`: an arc alone, joined to the current point, a pie or a chord.
   */
  arc(
    box: readonly [number, number, number, number],
    ray: readonly [number, number, number, number] | undefined,
    kind: 'full' | 'arc' | 'arcTo' | 'pie' | 'chord',
  ): void {
    const cx = (box[0] + box[2]) / 2;
    const cy = (box[1] + box[3]) / 2;
    const rx = Math.abs(box[2] - box[0]) / 2;
    const ry = Math.abs(box[3] - box[1]) / 2;
    if (!(rx > 0 && ry > 0)) return;
    // Counterclockwise as seen, unless the file says otherwise: angles grow clockwise on a page whose y grows down.
    const page = this.page();
    const flip = page[0] * page[3] < 0;
    let a = 0;
    let sweep = -2 * Math.PI;
    if (ray) {
      a = Math.atan2((ray[1] - cy) / ry, (ray[0] - cx) / rx);
      const b = Math.atan2((ray[3] - cy) / ry, (ray[2] - cx) / rx);
      sweep = b - a;
      const down = this.s.clockwise !== flip;
      if (down) while (sweep <= 1e-9) sweep += 2 * Math.PI;
      else while (sweep >= -1e-9) sweep -= 2 * Math.PI;
    }
    this.arcSweep(cx, cy, rx, ry, a, sweep, kind);
  }
  arcSweep(
    cx: number,
    cy: number,
    rx: number,
    ry: number,
    a: number,
    sweep: number,
    kind: 'full' | 'arc' | 'arcTo' | 'pie' | 'chord',
  ): void {
    const m = this.matrix();
    const p = this.open ?? this.newPath();
    const joined = kind === 'arcTo';
    if (joined && (!p.cur || !this.open)) p.move(this.here());
    if (kind === 'pie') p.move(apply(m, cx, cy));
    ellipse(p, m, cx, cy, rx, ry, a, sweep, joined || kind === 'pie');
    if (kind === 'full' || kind === 'pie' || kind === 'chord') p.close();
    if (joined) this.s.pos = [cx + rx * Math.cos(a + sweep), cy + ry * Math.sin(a + sweep)];
    if (!this.open) this.paint(p.d, kind !== 'arc' && !joined, true, this.s.rule);
  }
  roundRect(x0: number, y0: number, x1: number, y1: number, w: number, h: number): void {
    const m = this.matrix();
    const [l, r] = x0 < x1 ? [x0, x1] : [x1, x0];
    const [t, b] = y0 < y1 ? [y0, y1] : [y1, y0];
    const rx = Math.min(Math.abs(w) / 2, (r - l) / 2);
    const ry = Math.min(Math.abs(h) / 2, (b - t) / 2);
    if (!(rx > 0 && ry > 0)) {
      this.rect(l, t, r, b);
      return;
    }
    const p = this.open ?? this.newPath();
    const q = Math.PI / 2;
    ellipse(p, m, r - rx, t + ry, rx, ry, -q, q, false);
    ellipse(p, m, r - rx, b - ry, rx, ry, 0, q, true);
    ellipse(p, m, l + rx, b - ry, rx, ry, q, q, true);
    ellipse(p, m, l + rx, t + ry, rx, ry, 2 * q, q, true);
    p.close();
    if (!this.open) this.paint(p.d, true, true, this.s.rule);
  }
  /** `PatBlt`: the brush over a rectangle with a raster operation, no outline. */
  patBlt(x: number, y: number, w: number, h: number, rop: number): void {
    const mode = PATTERN_ROPS.get(rop) ?? unsupported(`rop:0x${rop.toString(16)}`);
    this.fill(this.area(x, y, x + w, y + h).d, 'nonzero', this.s.brush, mode);
  }
  fillRegion(rects: readonly Rect[], brush: Brush | undefined): void {
    if (!brush) {
      unsupported('object');
      return;
    }
    this.out.budget.spend('points', rects.length * 4);
    const m = this.dev.window ? this.matrix() : this.dev.toView;
    const d = rects.map((r) => areaOf(m, r[0], r[1], r[2], r[3]).d).join('');
    if (d) this.fill(d, 'nonzero', brush, this.s.rop);
  }

  // ── Painting ──────────────────────────────────────────────────────────────────────────────────────────

  private paint(d: string, fill: boolean, stroke: boolean, rule: Rule): void {
    if (this.mute) return;
    const s = this.s;
    const line = stroke ? this.stroke() : undefined;
    // One element for a shape and its outline.
    if (fill && line && s.rop === ROP.copy && s.brush.kind === 'solid' && !this.pending) {
      this.out.add({ k: 'path', d, rule, fill: s.brush.color, stroke: line, ...this.clipped() });
      return;
    }
    if (fill) this.fill(d, rule, s.brush, s.rop);
    if (!line || s.rop === ROP.nop) return;
    this.settle();
    if (s.rop === ROP.black) line.paint = BLACK;
    else if (s.rop === ROP.white) line.paint = WHITE;
    else if (s.rop === ROP.and && same(line.paint, WHITE)) return;
    else if (s.rop === ROP.or && same(line.paint, BLACK)) return;
    else if (
      s.rop !== ROP.copy &&
      !(s.rop === ROP.and && same(line.paint, BLACK)) &&
      !(s.rop === ROP.or && same(line.paint, WHITE))
    )
      unsupported(`rop2:${s.rop}`);
    this.out.add({ k: 'path', d, rule: 'nonzero', stroke: line, ...this.clipped() });
  }
  private clipped(): { clip?: Clip } {
    const c = this.s.clip ?? this.s.meta;
    return c ? { clip: c } : {};
  }

  private fill(d: string, rule: Rule, brush: Brush, rop: number): void {
    if (this.mute || rop === ROP.nop) return;
    if (brush.kind === 'null' && rop !== ROP.black && rop !== ROP.white) return;
    const p = this.pending;
    if (p?.k === 'fill') {
      if (!this.sameShape(p.d, d) || p.clip !== this.s.clip) {
        unsupported('rop2:xor');
        return;
      }
      if (!p.pattern && rop === ROP.and && brush.kind === 'pattern' && isMask(brush.image)) {
        p.pattern = brush.image;
        return;
      }
      if (p.pattern && rop === ROP.xor && brush.kind === 'solid' && same(brush.color, p.color)) {
        // The colour, then a mask, then the colour again: the colour where the mask is black.
        this.pending = undefined;
        this.fillWith(d, p.rule, this.tile(masked(p.color, p.pattern, 0)));
        return;
      }
      unsupported('rop2:xor');
      return;
    }
    this.settle();
    let paint: Paint | undefined;
    if (rop === ROP.black) paint = BLACK;
    else if (rop === ROP.white) paint = WHITE;
    else if (rop === ROP.xor && brush.kind === 'solid') {
      if (same(brush.color, BLACK)) return;
      this.pending = { k: 'fill', d, color: brush.color, clip: this.s.clip, rule };
      return;
    } else if (rop === ROP.and || rop === ROP.or) {
      // Black keeps nothing and white everything of what is under it (`or`: the other way round).
      const [on, value] = rop === ROP.and ? ([0, BLACK] as const) : ([255, WHITE] as const);
      if (brush.kind === 'solid') {
        if (same(brush.color, value)) paint = value;
        else if (same(brush.color, value === BLACK ? WHITE : BLACK)) return;
      } else if (brush.kind === 'pattern' && isMask(brush.image))
        paint = this.tile(masked(value, brush.image, on));
      if (!paint) {
        unsupported(`rop2:${rop}`);
        return;
      }
    } else if (rop !== ROP.copy) {
      unsupported(`rop2:${rop}`);
      return;
    } else if (brush.kind === 'solid') paint = brush.color;
    else if (brush.kind === 'pattern') paint = this.tile(brush.image);
    else if (brush.kind === 'hatch')
      paint = {
        def: this.out.def({
          kind: 'hatch',
          style: brush.style,
          color: brush.color,
          px: this.out.px,
          ...(this.s.opaque ? { back: this.s.back } : {}),
        }),
      };
    if (paint) this.fillWith(d, rule, paint);
  }
  /** One path, or two rectangles a logical unit apart: `Rectangle` leaves out the last row and column a polygon has. */
  private sameShape(a: string, b: string): boolean {
    if (a === b) return true;
    const [p, q] = [boxOf(a), boxOf(b)];
    const m = this.matrix();
    const near = 1.1 * Math.max(Math.abs(m[0]) + Math.abs(m[2]), Math.abs(m[1]) + Math.abs(m[3])) + 0.2;
    return !!p && !!q && p.every((v, i) => Math.abs(v - q[i]!) <= near);
  }
  private fillWith(d: string, rule: Rule, fill: Paint): void {
    this.out.add({ k: 'path', d, rule, fill, ...this.clipped() });
  }
  private tile(image: Pixels): Paint {
    const px = this.out.px;
    return {
      def: this.out.def({
        kind: 'tile',
        image: this.out.image(image),
        w: image.w,
        h: image.h,
        m: [px, 0, 0, px, 0, 0],
      }),
    };
  }

  private stroke(): Stroke | undefined {
    const { pen, miter } = this.s;
    const style = pen.style & 15;
    if (style === 5) return undefined;
    const wide = pen.width * scaleOf(this.matrix());
    const width = Math.max(wide, this.out.px);
    const out: Stroke = { paint: pen.color, width, cap: 'round', join: 'round' };
    if (pen.geometric) {
      const cap = pen.style & 0xf00;
      const join = pen.style & 0xf000;
      out.cap = cap === 0x100 ? 'square' : cap === 0x200 ? 'butt' : 'round';
      out.join = join === 0x1000 ? 'bevel' : join === 0x2000 ? 'miter' : 'round';
      if (out.join === 'miter') out.miter = miter;
    }
    if (style === 0 || style === 6) return out;
    if (style > 8) unsupported('pen');
    if (style === 7) {
      const k = pen.geometric ? scaleOf(this.matrix()) : this.out.px;
      const user = (pen.user ?? []).map((v) => v * k);
      if (user.some((v) => v > 0)) out.dash = user.map((v) => Math.max(v, this.out.px / 4));
      return out;
    }
    if (pen.geometric) {
      out.dash = [[], [3, 1], [1, 1], [3, 1, 1, 1], [3, 1, 1, 1, 1, 1], [], [], [], [1, 1]][style]!.map(
        (v) => v * width,
      );
      return out;
    }
    // A plain pen wider than a pixel is drawn whole, whatever its style.
    if (wide > this.out.px * 1.5) return out;
    out.cap = 'butt';
    out.dash = [[], [18, 6], [3, 3], [9, 6, 3, 6], [9, 3, 3, 3, 3, 3], [], [], [], [1, 1]][style]!.map(
      (v) => v * this.out.px,
    );
    return out;
  }

  // ── Bitmaps ───────────────────────────────────────────────────────────────────────────────────────────

  /**
   * A bitmap (its part `src`, from the top left) over a logical rectangle. Beside a plain copy, the ways programs draw
   * one with holes: a mask that keeps what is under it (`and`) then the picture over it (`paint` or `invert`), and the
   * picture, the mask, the picture again (`invert`, `and`, `invert`).
   */
  bitmap(
    b: Bitmap,
    src: readonly [number, number, number, number] | undefined,
    to: readonly [number, number, number, number],
    rop: number,
    o: { alpha?: number; key?: Color; device?: boolean } = {},
  ): void {
    if (this.mute) return;
    if (this.open) unsupported('path:image');
    let [x, y, w, h] = to;
    if (!w || !h) return;
    const base = o.device ? mul(this.dev.toView, [1, 0, 0, 1, ...this.toDevice(x, y)]) : this.matrix();
    if (o.device) x = y = 0;
    const m = mul(base, [w, 0, 0, h, x, y]);
    const at = m.map((v) => v.toFixed(1)).join(' ');
    if (!('rgba' in b)) {
      if (rop !== SRC.copy || o.key) unsupported('image:file');
      if (src && (src[0] || src[1] || src[2] !== b.w || src[3] !== b.h)) unsupported('image:source');
      this.settle();
      this.place(b, m, o.alpha);
      return;
    }
    // A negative width or height mirrors the picture; the matrix already does.
    const p = src ? crop(b, src[0], src[1], src[2], src[3]) : b;
    if (o.key) {
      const k = o.key;
      const rgba = p.rgba.slice();
      for (let i = 0; i < rgba.length; i += 4)
        if (rgba[i] === k.r && rgba[i + 1] === k.g && rgba[i + 2] === k.b) rgba[i + 3] = 0;
      this.settle();
      this.place({ ...p, rgba, alpha: true }, m, o.alpha);
      return;
    }
    const was = this.pending;
    if (rop === SRC.copy) {
      this.settle();
      this.place(p, m, o.alpha);
    } else if (rop === SRC.and && isMask(p)) {
      if (was?.k === 'xor' && was.at === at && !was.mask) was.mask = p;
      else {
        this.settle();
        this.pending = { k: 'and', mask: p, at, m, clip: this.s.clip ?? this.s.meta };
      }
    } else if ((rop === SRC.paint || rop === SRC.invert) && was?.k === 'and' && was.at === at) {
      this.pending = undefined;
      this.place(masked(p, was.mask, 0), m);
    } else if (rop === SRC.invert && was?.k === 'xor' && was.at === at && was.mask) {
      this.pending = undefined;
      this.place(masked(p, was.mask, 0), m);
    } else if (rop === SRC.invert) {
      this.settle();
      this.pending = { k: 'xor', image: p, at };
    } else if (rop === SRC.paint && isMask(p)) {
      this.settle();
      this.place(masked(WHITE, p, 255), m);
    } else if ((rop === SRC.patternAtBlack || rop === SRC.patternAtWhite) && isMask(p)) {
      const brush = this.s.brush;
      if (brush.kind !== 'solid') unsupported('rop:brush');
      else {
        this.settle();
        this.place(masked(brush.color, p, rop === SRC.patternAtBlack ? 0 : 255), m);
      }
    } else unsupported(`rop:0x${rop.toString(16)}`);
  }
  private toDevice(x: number, y: number): [number, number] {
    return apply(mul(this.page(), this.s.world), x, y);
  }
  private place(b: Bitmap, m: Matrix, alpha?: number): void {
    this.out.add({
      k: 'image',
      image: this.out.image(b),
      m,
      ...(alpha !== undefined && alpha < 1 ? { alpha } : {}),
      ...this.clipped(),
    });
  }

  /** What waited for more of its idiom is drawn as it stands, or refuses the file. */
  settle(): void {
    const p = this.pending;
    if (!p) return;
    this.pending = undefined;
    if (p.k !== 'and') {
      unsupported(p.k === 'fill' ? 'rop2:xor' : 'rop:invert');
      return;
    }
    this.out.add({
      k: 'image',
      image: this.out.image(masked(BLACK, p.mask, 0)),
      m: p.m,
      ...(p.clip ? { clip: p.clip } : {}),
    });
  }

  // ── Text ──────────────────────────────────────────────────────────────────────────────────────────────

  /** The characters of single-byte text in the font's code page, with each one's bytes. */
  decode(b: Uint8Array): { text: string; bytes: number[] } {
    const { charset, face } = this.s.font;
    if (charset === 2 || isSymbolFont(face)) {
      return {
        text: String.fromCharCode(...b.subarray(0, 8192)),
        bytes: Array(Math.min(b.length, 8192)).fill(1),
      };
    }
    const label = CHARSETS[charset] ?? unsupported(`charset:${charset}`);
    const dec = new TextDecoder(label);
    if (!DOUBLE_BYTE.has(charset)) return { text: dec.decode(b), bytes: Array(b.length).fill(1) };
    let text = '';
    const bytes: number[] = [];
    for (let i = 0; i < b.length; ) {
      const n =
        b[i]! >= 0x81 && i + 1 < b.length && !(charset === 128 && b[i]! >= 0xa0 && b[i]! <= 0xdf) ? 2 : 1;
      const c = dec.decode(b.subarray(i, i + n));
      for (let k = 0; k < c.length; k++) bytes.push(k ? 0 : n);
      text += c;
      i += n;
    }
    return { text, bytes };
  }

  /** `ExtTextOut`: `dx` holds each UTF-16 unit's advance in logical units. */
  text(
    x: number,
    y: number,
    text: string,
    o: {
      dx?: number[];
      rect?: readonly [number, number, number, number];
      opaque?: boolean;
      clipped?: boolean;
    },
  ): void {
    const s = this.s;
    this.out.budget.spend('chars', text.length + 1);
    if (this.open) {
      if (text) unsupported('path:text');
      return;
    }
    const r = o.rect;
    if (o.opaque && r && !this.mute) {
      this.settle();
      this.fillWith(this.area(r[0], r[1], r[2], r[3]).d, 'nonzero', s.back);
    }
    const update = (s.align & 1) !== 0;
    if (update) [x, y] = s.pos;
    if (!text.length) return;
    if (update && !o.dx) unsupported('text:position');
    const family = s.font.face;
    let chars = text;
    if (s.font.charset === 2 || isSymbolFont(family)) {
      chars = '';
      for (const c of text) {
        const code = c.codePointAt(0)! & 0xff;
        const u = code <= 0x20 ? ' ' : symbolFontCode(family, code, { arrows: true });
        if (u?.length !== 1) {
          unsupported('text:symbol');
          return;
        }
        chars += u;
      }
    }
    if (complexText(chars) || (s.align & 0x100) !== 0) unsupported('text:complex');
    const page = this.page();
    const kx = Math.abs(page[0]);
    const ky = Math.abs(page[3]);
    let xs: number[] | undefined;
    let end = 0;
    if (o.dx) {
      xs = [0];
      for (let i = 0; i < chars.length; i++) xs.push((end += (o.dx[i] ?? 0) * kx));
    }
    const { font } = s;
    if (update) {
      const a = (font.escapement / 1800) * Math.PI;
      const w = kx ? end / kx : 0;
      s.pos = [x + w * Math.cos(a), y - w * Math.sin(a) * Math.sign(page[0] * page[3])];
    }
    if (this.mute) return;
    // The page's own mirroring turns no text; a world transform does, as seen on the page.
    const f = (v: number) => (v < 0 ? -1 : 1);
    const fx = f(page[0]);
    const fy = f(page[3]);
    const w = s.world;
    const seen: Matrix = [w[0], w[1] * fx * fy, w[2] * fx * fy, w[3], 0, 0];
    const at = this.toDevice(x, y);
    const a = (font.escapement / 1800) * Math.PI;
    // `lfOrientation` is not read: Windows turns text by its escapement alone unless a program asks otherwise.
    const turn: Matrix = [Math.cos(a), -Math.sin(a), Math.sin(a), Math.cos(a), 0, 0];
    // At the origin the text's own units are device pixels; `toView` then scales them.
    const local = mul([1, 0, 0, 1, at[0], at[1]], mul(seen, turn));
    const m = mul(this.dev.toView, local);
    const height = font.height === 0 ? 12 : font.height;
    let clip = s.clip ?? s.meta;
    if (o.clipped && r) {
      const c = this.area(r[0], r[1], r[2], r[3]);
      clip = clipTo(clip, c.d, 'nonzero', c.rect);
    }
    const across = s.align & 6;
    const down = s.align & 24;
    const op: TextOp = {
      k: 'text',
      m,
      text: chars,
      family,
      generic:
        (font.pitch & 0xf0) === 0x10
          ? 'serif'
          : (font.pitch & 0xf0) === 0x30 || (font.pitch & 3) === 1
            ? 'mono'
            : 'sans',
      size: Math.abs(height) * ky,
      bold: font.weight >= 600,
      italic: font.italic,
      h: across === 6 ? 'middle' : across === 2 ? 'end' : 'start',
      v: down === 24 ? 'base' : down === 8 ? 'bottom' : 'top',
      color: s.text,
    };
    if (height > 0) op.cell = true;
    if (xs) op.xs = xs;
    else {
      if (s.extra) op.spacing = s.extra * kx;
      if (s.justify) op.wordSpacing = s.justify * kx;
    }
    if (font.width) op.width = Math.abs(font.width) * kx;
    if (font.underline) op.underline = true;
    if (font.strike) op.strike = true;
    if (s.opaque && !(o.opaque && r)) op.back = s.back;
    if (clip) op.clip = clip;
    if (s.rop === ROP.nop) return;
    this.settle();
    this.out.add(op);
  }
}

/** A rectangle's area under a mapping, upright when it stays so. */
export function areaOf(
  m: Matrix,
  x0: number,
  y0: number,
  x1: number,
  y1: number,
): { d: string; rect?: Rect } {
  const a = apply(m, x0, y0);
  const c = apply(m, x1, y1);
  if (Math.abs(m[1]) + Math.abs(m[2]) < 1e-9 * (Math.abs(m[0]) + Math.abs(m[3]))) {
    const rect: Rect = [
      Math.min(a[0], c[0]),
      Math.min(a[1], c[1]),
      Math.max(a[0], c[0]),
      Math.max(a[1], c[1]),
    ];
    return { d: rectPath(rect), rect };
  }
  const b = apply(m, x1, y0);
  const d = apply(m, x0, y1);
  return { d: `${[a, b, c, d].map((q, i) => `${i ? 'L' : 'M'}${n1(q[0])} ${n1(q[1])}`).join('')}Z` };
}

/** The rectangle a path is, or undefined: four corners, each on two of the sides. */
function boxOf(d: string): Rect | undefined {
  const p = [...d.slice(0, 200).matchAll(/[ML](-?[\d.]+) (-?[\d.]+)/g)].map(
    (q) => [Number(q[1]), Number(q[2])] as const,
  );
  if (p.length !== 4 || !/^M[^MHVCQZ]*Z$/.test(d)) return undefined;
  const xs = p.map((q) => q[0]);
  const ys = p.map((q) => q[1]);
  const r: Rect = [Math.min(...xs), Math.min(...ys), Math.max(...xs), Math.max(...ys)];
  const sides = p.every(
    ([x, y], i) =>
      (x === r[0] || x === r[2]) &&
      (y === r[1] || y === r[3]) &&
      (x === p[(i + 1) % 4]![0]) !== (y === p[(i + 1) % 4]![1]),
  );
  return sides ? r : undefined;
}

/** A rectangle around any picture, for the area outside another. */
export function everything(): string {
  return 'M-99999-99999H99999V99999H-99999Z';
}

/** An arc of an ellipse as curves of at most a quarter turn; `joined`: a line leads to its start. */
export function ellipse(
  p: Path,
  m: Matrix,
  cx: number,
  cy: number,
  rx: number,
  ry: number,
  a: number,
  sweep: number,
  joined: boolean,
): void {
  if (!Number.isFinite(a) || !Number.isFinite(sweep)) unsupported('range');
  sweep = Math.max(-2 * Math.PI, Math.min(2 * Math.PI, sweep));
  const n = Math.max(1, Math.ceil(Math.abs(sweep) / (Math.PI / 2) - 1e-9));
  const step = sweep / n;
  const k = (4 / 3) * Math.tan(step / 4);
  const at = (c: number, s: number) => apply(m, cx + rx * c, cy + ry * s);
  const first = at(Math.cos(a), Math.sin(a));
  if (joined) p.line(first);
  else p.move(first);
  for (let i = 0; i < n; i++) {
    const t0 = a + i * step;
    const t1 = t0 + step;
    const [c0, s0, c1, s1] = [Math.cos(t0), Math.sin(t0), Math.cos(t1), Math.sin(t1)];
    p.curve(at(c0 - k * s0, s0 + k * c0), at(c1 + k * s1, s1 - k * c1), at(c1, s1));
  }
}
