/**
 * Glyph outlines mapped through a warp (C3 X2b, B3a-c1; `WARP_OUTLINE_ON`): a TrueType glyph's quadratic contours
 * (`sfnt/glyf.ts`), placed at a grapheme's flat position and size, cut into short pieces and each point mapped by the
 * warp, so the filled glyph follows the bend exactly and its outline, stroked in the box's own space, keeps one width
 * and has no seams (the sliced drawing stretches and cuts a stroke, `warp.ts`).
 *
 * Bounds (the font is untrusted, as is the deck): each curve or line is cut into at most `WARP_OUTLINE.piecesPerCurve`
 * pieces, a glyph is refused past `WARP_OUTLINE.pointsPerGlyph` mapped points, and the caller gives a budget of points
 * per run (`WARP_OUTLINE.pointsPerObject` shared by the object's runs). A refused or non-finite glyph is drawn in
 * slices by the caller. Pure: numbers in, numbers out.
 */
import type { GlyphOutline } from './sfnt/glyf.ts';

export const WARP_OUTLINE = {
  /** Device px a mapped piece spans at most (the warp bends between points; a slice is 6). */
  stepPx: 4,
  /** Pieces one quadratic curve or line is cut into, at most. */
  piecesPerCurve: 64,
  /** Mapped points of one glyph, at most. */
  pointsPerGlyph: 16_384,
  /** Mapped points of one object's draw (shared by its runs), at most. */
  pointsPerObject: 65_536,
  /** The most a glyph's advance may differ from the canvas's advance of the grapheme (ligatures, shaping). */
  advanceTol: 0.02,
} as const;

type Pt = { x: number; y: number };

/**
 * A glyph's contours placed and mapped: each contour a flat list x0, y0, x1, y1, ... of mapped points (closed by the
 * caller). The glyph's font units become flat logical px by `k` (px per unit) from the pen at (`x0`, `baseline`), y
 * up; `at` maps a flat point through the warp; `scale` is device px per logical px. Undefined past `budget` points or
 * when any point is not finite.
 */
export function mappedContours(
  g: GlyphOutline,
  k: number,
  x0: number,
  baseline: number,
  at: (x: number, y: number) => Pt,
  scale: number,
  budget: number,
): number[][] | undefined {
  const most = Math.min(budget, WARP_OUTLINE.pointsPerGlyph);
  if (!(k > 0) || !Number.isFinite(k + x0 + baseline) || !(scale > 0)) return undefined;
  const fx = (u: number) => x0 + u * k;
  const fy = (v: number) => baseline - v * k;
  const out: number[][] = [];
  let used = 0;
  for (const c of g.contours) {
    const n = c.x.length;
    if (n < 2) continue;
    // Flat points; a contour's implied on-curve points between two off-curve ones made explicit.
    const px: number[] = [];
    const py: number[] = [];
    const on: boolean[] = [];
    for (let i = 0; i < n; i++) {
      const j = (i + 1) % n;
      px.push(fx(c.x[i]!));
      py.push(fy(c.y[i]!));
      on.push(c.on[i]!);
      if (!c.on[i] && !c.on[j]) {
        px.push(fx((c.x[i]! + c.x[j]!) / 2));
        py.push(fy((c.y[i]! + c.y[j]!) / 2));
        on.push(true);
      }
    }
    const m = px.length;
    const s = on.indexOf(true);
    if (s < 0) continue;
    const pts: number[] = [];
    const put = (x: number, y: number): boolean => {
      const p = at(x, y);
      if (!Number.isFinite(p.x) || !Number.isFinite(p.y) || ++used > most) return false;
      pts.push(p.x, p.y);
      return true;
    };
    const dev = (ax: number, ay: number, bx: number, by: number) => {
      const a = at(ax, ay);
      const b = at(bx, by);
      return Math.hypot(b.x - a.x, b.y - a.y) * scale;
    };
    const pieces = (len: number) =>
      Number.isFinite(len)
        ? Math.max(1, Math.min(WARP_OUTLINE.piecesPerCurve, Math.ceil(len / WARP_OUTLINE.stepPx)))
        : 1;
    if (!put(px[s]!, py[s]!)) return undefined;
    let i = s;
    for (let steps = 0; steps < m; ) {
      const j = (i + 1) % m;
      if (on[j]) {
        const ax = px[i]!;
        const ay = py[i]!;
        const bx = px[j]!;
        const by = py[j]!;
        const q = pieces(dev(ax, ay, bx, by));
        for (let t = 1; t <= q; t++)
          if (!put(ax + ((bx - ax) * t) / q, ay + ((by - ay) * t) / q)) return undefined;
        i = j;
        steps += 1;
      } else {
        const e = (j + 1) % m;
        const ax = px[i]!;
        const ay = py[i]!;
        const cx = px[j]!;
        const cy = py[j]!;
        const bx = px[e]!;
        const by = py[e]!;
        const q = pieces(dev(ax, ay, cx, cy) + dev(cx, cy, bx, by));
        for (let t = 1; t <= q; t++) {
          const u = t / q;
          const w = 1 - u;
          if (!put(w * w * ax + 2 * w * u * cx + u * u * bx, w * w * ay + 2 * w * u * cy + u * u * by))
            return undefined;
        }
        i = e;
        steps += 2;
      }
    }
    out.push(pts);
  }
  return out;
}
