/**
 * The combination harness's picture comparisons (spec-fx H1; page.ts reduces each host's picture to 320 x 180 RGBA,
 * premultiplied over black). Pure, so they are tested on their own (metrics.test.ts).
 *
 * - `differing`: the FLAG metric: pixels whose largest channel difference passes a level, at 320 x 180. A pair is
 *   flagged past a share of them (run.ts LEVEL and SHARE; unchanged).
 * - `scaleAware`: columns beside the flag, never a flag of their own. The thumbnail host draws its text AT 320 px, the
 *   others draw it larger and are reduced to 320, so small text differs pixel by pixel between them however right
 *   both are. These look past that: the two pictures reduced further by COARSE (2 x 2 of the 320 px pixels, 160 x 90),
 *   where a glyph's rasterisation averages out and a missing, cut, moved or recoloured part does not; and the ink's
 *   extent (the box of pixels with alpha past INK_ALPHA) at 320 x 180, which a cut or a move shifts and rasterisation
 *   moves by a pixel at most.
 */

export type Box = { x0: number; y0: number; x1: number; y1: number };

/** The further reduction of the scale-aware comparison (each coarse pixel the mean of COARSE x COARSE). */
export const COARSE = 2;
/** A reduced pixel is ink when its alpha passes this (of 255). */
export const INK_ALPHA = 32;

/** `a` (w x h RGBA) reduced by `f`: each output pixel the mean of the f x f block it covers (edges: what is there). */
export function coarsen(a: Float32Array, w: number, h: number, f: number): Float32Array {
  const cw = Math.ceil(w / f);
  const ch = Math.ceil(h / f);
  const out = new Float32Array(cw * ch * 4);
  const n = new Float32Array(cw * ch);
  for (let y = 0; y < h; y++)
    for (let x = 0; x < w; x++) {
      const t = Math.floor(y / f) * cw + Math.floor(x / f);
      for (let k = 0; k < 4; k++) out[t * 4 + k] = out[t * 4 + k]! + a[(y * w + x) * 4 + k]!;
      n[t] = n[t]! + 1;
    }
  for (let t = 0; t < cw * ch; t++)
    for (let k = 0; k < 4; k++) out[t * 4 + k] = out[t * 4 + k]! / (n[t] || 1);
  return out;
}

/** Pixels (of `n`) whose largest channel difference is past `level`, and the largest difference. */
export function differing(
  a: Float32Array,
  b: Float32Array,
  n: number,
  level: number,
): { count: number; max: number } {
  let count = 0;
  let max = 0;
  for (let t = 0; t < n; t++) {
    let m = 0;
    for (let k = 0; k < 4; k++) m = Math.max(m, Math.abs(a[t * 4 + k]! - b[t * 4 + k]!));
    if (m > max) max = m;
    if (m > level) count++;
  }
  return { count, max };
}

/** The box (x1, y1 exclusive) of the pixels of `a` whose alpha passes INK_ALPHA; undefined when there are none. */
export function inkBox(a: Float32Array, w: number, h: number): Box | undefined {
  let x0 = w;
  let y0 = h;
  let x1 = -1;
  let y1 = -1;
  for (let y = 0; y < h; y++)
    for (let x = 0; x < w; x++)
      if (a[(y * w + x) * 4 + 3]! > INK_ALPHA) {
        if (x < x0) x0 = x;
        if (x > x1) x1 = x;
        if (y < y0) y0 = y;
        if (y > y1) y1 = y;
      }
  return x1 < 0 ? undefined : { x0, y0, x1: x1 + 1, y1: y1 + 1 };
}

/** The largest move of an edge between two ink boxes, px; 0 for two empty pictures, null when only one has ink. */
export function inkBoxDelta(a: Box | undefined, b: Box | undefined): number | null {
  if (!a || !b) return a || b ? null : 0;
  return Math.max(Math.abs(a.x0 - b.x0), Math.abs(a.y0 - b.y0), Math.abs(a.x1 - b.x1), Math.abs(a.y1 - b.y1));
}

/** The scale-aware columns of a pair of w x h pictures (see the module's comment); `level` as the flag's. */
export function scaleAware(
  a: Float32Array,
  b: Float32Array,
  w: number,
  h: number,
  level: number,
): { coarseDifferingPx: number; coarseTotal: number; coarseMaxLevel: number; inkBoxDeltaPx: number | null } {
  const ca = coarsen(a, w, h, COARSE);
  const cb = coarsen(b, w, h, COARSE);
  const total = Math.ceil(w / COARSE) * Math.ceil(h / COARSE);
  const d = differing(ca, cb, total, level);
  return {
    coarseDifferingPx: d.count,
    coarseTotal: total,
    coarseMaxLevel: Math.round(d.max),
    inkBoxDeltaPx: inkBoxDelta(inkBox(a, w, h), inkBox(b, w, h)),
  };
}
