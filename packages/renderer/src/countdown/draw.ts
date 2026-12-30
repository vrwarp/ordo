import { GLYPHS } from './glyphs.ts';

/**
 * What the scenes of the countdown timers share (design/38): repeatable chance, colours, and the numerals. A scene
 * draws in a space of 1920 x 1080, whatever size its picture has.
 */

export type Ctx = OffscreenCanvasRenderingContext2D;
export type Point = [number, number];
/** A numeral, 0.71 high and `w` wide: outlines (`p`), one line round its corners (`lines`), or dots. */
export type Glyph = {
  w: number;
  p?: readonly Point[][];
  lines?: readonly (readonly [Point[], boolean])[];
  dots?: readonly Point[];
  path?: Path2D;
};
export type GlyphSet = Readonly<Record<string, Glyph>>;
export type Random = () => number;

export const W = 1920;
export const H = 1080;

export const rng =
  (a: number): Random =>
  () => {
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
export const mix = (...n: number[]): number =>
  n.reduce((h, v) => Math.imul(h ^ (v | 0), 0x9e3779b1) ^ (h >>> 13), 0x51ed270b);
export const clamp = (x: number, a = 0, b = 1): number => Math.max(a, Math.min(b, x));
export const ease = (x: number): number => {
  x = clamp(x);
  return x * x * (3 - 2 * x);
};
export const lerp = (a: number, b: number, t: number): number => a + (b - a) * t;
/** Goes a little past the end and comes back. */
export const backOut = (x: number): number => {
  x = clamp(x) - 1;
  return 1 + 2.3 * x * x * x + 1.3 * x * x;
};
export const shuffled = <T>(list: T[], r: Random): T[] => {
  for (let i = list.length - 1; i > 0; i--) {
    const j = Math.floor(r() * (i + 1));
    [list[i], list[j]] = [list[j]!, list[i]!];
  }
  return list;
};

export const rgb = (h: string): [number, number, number] => [
  parseInt(h.slice(1, 3), 16),
  parseInt(h.slice(3, 5), 16),
  parseInt(h.slice(5, 7), 16),
];
export const blend = (a: string, b: string, t: number, al = 1): string => {
  const B = rgb(b);
  return `rgba(${rgb(a).map((v, i) => Math.round(lerp(v, B[i]!, clamp(t))))},${al})`;
};

let onSheet: ((c: OffscreenCanvas) => void) | undefined;
/** Hears of every picture a scene makes for itself, for a host that has to give their memory back at once (design/46). */
export const watchSheets = (fn: typeof onSheet): void => {
  onSheet = fn;
};
export const sheet = (w = W, h = H): OffscreenCanvas => {
  const c = new OffscreenCanvas(w, h);
  onSheet?.(c);
  return c;
};
export const ctx = (c: OffscreenCanvas): Ctx => {
  const g = c.getContext('2d');
  if (!g) throw new Error('no 2D canvas');
  return g;
};

/**
 * The places of the numerals for a whole run, chosen once from its length: an hour that runs out leaves 0:, it does
 * not move the rest, so nothing ever moves while it counts.
 */
export type Slot = { x: number; w: number };
export type Layout = { slots: Slot[]; width: number; hours: 0 | 1 | 2 };
export function countdownLayout(totalSec: number, cell: number, colon: number): Layout {
  const hours = totalSec >= 36000 ? 2 : totalSec >= 3600 ? 1 : 0;
  let x = 0;
  const slots = [...['mm:ss', 'h:mm:ss', 'hh:mm:ss'][hours]!].map((c) => {
    const s = { x, w: c === ':' ? colon : cell };
    x += s.w;
    return s;
  });
  return { slots, width: x, hours };
}
export function countdownDigits(sec: number, hours: number): string {
  const p = (n: number) => String(n).padStart(2, '0');
  const m = Math.floor(sec / 60);
  return hours
    ? `${String(Math.floor(m / 60)).padStart(hours, '0')}:${p(m % 60)}:${p(sec % 60)}`
    : `${p(m)}:${p(sec % 60)}`;
}

const B64 = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/';
/** The outlines of a stored glyph (`GLYPHS`). */
export function outlines(text: string): Point[][] {
  return text.split(' ').map((line) => {
    const out: Point[] = [];
    const at = [0, 0];
    let axis = 0;
    let v = 0;
    let shift = 0;
    for (const ch of line) {
      const d = B64.indexOf(ch);
      v |= (d & 31) << shift;
      shift += 5;
      if (d & 32) continue;
      at[axis] = at[axis]! + (v & 1 ? -(v >>> 1) : v >>> 1);
      if (axis) out.push([at[0]! / 1e4, at[1]! / 1e4]);
      axis ^= 1;
      v = shift = 0;
    }
    return out;
  });
}
const faces = new Map<string, GlyphSet>();
export function faceOf(name: string): GlyphSet {
  let f = faces.get(name);
  if (!f) {
    f = Object.fromEntries(
      Object.entries(GLYPHS[name]!).map(([ch, [w, p]]) => [ch, { w, p: outlines(p) } satisfies Glyph]),
    );
    faces.set(name, f);
  }
  return f;
}

/** The outline as a path; with `amt` as a hand would trace it, pushed about by slow waves but never out of place. */
export function outline(glyph: Glyph, r?: Random, amt = 0): Path2D {
  if (!r && glyph.path) return glyph.path;
  const [a, b, c, d] = r ? [r() * 9, r() * 9, r() * 9, r() * 9] : [0, 0, 0, 0];
  const path = new Path2D();
  for (const pts of glyph.p ?? []) {
    pts.forEach(([x, y], i) => {
      const X = x + amt * (Math.sin(y * 13 + a!) + 0.6 * Math.sin(x * 29 + y * 17 + b!));
      const Y = y + amt * (Math.sin(x * 15 + c!) + 0.6 * Math.sin(y * 31 + x * 11 + d!));
      if (i) path.lineTo(X, Y);
      else path.moveTo(X, Y);
    });
    path.closePath();
  }
  if (!r) glyph.path = path;
  return path;
}

/** Numerals as a single line with round corners, in the box the outlines use. */
export const LINES: GlyphSet = (() => {
  const six: Point[] = [
    [0.42, -0.7],
    [0.04, -0.7],
    [0.04, 0],
    [0.46, 0],
    [0.46, -0.41],
    [0.04, -0.41],
  ];
  const line = (...lines: [Point[], boolean][]): Glyph => ({ w: 0.5, lines });
  // biome-ignore format: a table
  return {
    0: line([[[0.04, -0.7], [0.46, -0.7], [0.46, 0], [0.04, 0]], true]),
    1: line([[[0.1, -0.55], [0.27, -0.7], [0.27, 0]], false]),
    2: line([[[0.05, -0.53], [0.05, -0.7], [0.46, -0.7], [0.46, -0.4], [0.05, 0], [0.48, 0]], false]),
    3: line([[[0.05, -0.7], [0.46, -0.7], [0.46, -0.37], [0.17, -0.37]], false], [[[0.17, -0.37], [0.46, -0.37], [0.46, 0], [0.04, 0]], false]),
    4: line([[[0.37, 0], [0.37, -0.7], [0.02, -0.2], [0.49, -0.2]], false]),
    5: line([[[0.44, -0.7], [0.08, -0.7], [0.08, -0.41], [0.46, -0.41], [0.46, 0], [0.04, 0]], false]),
    6: line([six, false]),
    7: line([[[0.04, -0.7], [0.47, -0.7], [0.47, -0.58], [0.19, 0]], false]),
    8: line([[[0.06, -0.7], [0.44, -0.7], [0.44, -0.37], [0.06, -0.37]], true], [[[0.04, -0.37], [0.46, -0.37], [0.46, 0], [0.04, 0]], true]),
    9: line([six.map(([x, y]): Point => [0.5 - x, -0.7 - y]), false]),
    ':': { w: 0.1, dots: [[0.05, -0.52], [0.05, -0.18]] },
  };
})();

/** The way of a line round its corners: the last corner of a closed one is rounded too. */
export function rounded(g: Ctx, pts: readonly Point[], r0: number, closed = false): void {
  const at = (i: number) => pts[i % pts.length]!;
  g.beginPath();
  // No corner may use more than half of the shorter side beside it, or a sharp one would tie itself in a knot.
  const fit = (a: Point, b: Point, c: Point) => {
    const u = [a[0] - b[0], a[1] - b[1]] as const;
    const v = [c[0] - b[0], c[1] - b[1]] as const;
    const lu = Math.hypot(...u);
    const lv = Math.hypot(...v);
    const w = Math.acos(clamp((u[0] * v[0] + u[1] * v[1]) / (lu * lv || 1), -1, 1));
    return Math.min(r0, (w < 1.1 ? 0.12 : 0.49) * Math.min(lu, lv) * Math.tan(w / 2));
  };
  if (closed) {
    g.moveTo((at(0)[0] + at(1)[0]) / 2, (at(0)[1] + at(1)[1]) / 2);
    for (let i = 1; i <= pts.length; i++) g.arcTo(...at(i), ...at(i + 1), fit(at(i - 1), at(i), at(i + 1)));
    g.closePath();
    return;
  }
  g.moveTo(...at(0));
  for (let i = 1; i < pts.length - 1; i++) g.arcTo(...at(i), ...at(i + 1), fit(at(i - 1), at(i), at(i + 1)));
  g.lineTo(...at(pts.length - 1));
}
export function drawLine(g: Ctx, glyph: Glyph, r: number): void {
  for (const [x, y] of glyph.dots ?? []) {
    g.beginPath();
    g.arc(x, y, g.lineWidth * 0.75, 0, 7);
    g.fill();
  }
  for (const [p, closed] of glyph.lines ?? []) {
    rounded(g, p, r, closed);
    g.stroke();
  }
}
