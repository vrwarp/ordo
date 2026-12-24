import { GLOW_REDUCED_BLUR_ON } from '@ordo/domain/fx016.ts';
import type { Ctx2D } from '../ctx.ts';
import { type Bounds, paintedBounds } from './pictures.ts';

/*
 * The glow's blur drawn at a reduced resolution (judge-40 check gochk-2, `GLOW_REDUCED_BLUR_ON`, default on). The glow
 * pass (paint.ts `paintEffects`) casts its glyphs with `shadowBlur`: the fill and, judge-40 B, each outlined run's
 * stroke at the outline's width. Chromium's CPU canvas blurs each call's shadow at the device's resolution, and a
 * stroked cast is most of a glowing outlined text's draw (a slanted one in a 1680 x 600 box at density 2: about
 * 75 ms). On, `castReducedGlow` draws the same calls' shadows alone (each call's own, composited as before) into a
 * scratch canvas at 1/k of the device resolution, blurred there by shadowBlur / k, and enlarges them onto the context
 * with smoothing; paint.ts then draws the calls themselves over them without a shadow.
 *
 * - **Which casts**: those that stroke (an outlined run's 'glowOutline'). A cast of fills alone costs about what the
 *   enlargement does (Chromium's CPU blur of a fill and the bilinear enlargement both take a few ns a device px), so
 *   it is blurred at full resolution as before.
 * - **k** (`glowReduction`): 4 or 2 where the reduced blur is still `GLOW_REDUCED.minBlur4` / `minBlur` px; a smaller
 *   glow keeps the full resolution (k 1). shadowBlur / k matched the full-resolution glow best of the reduced blurs tried
 *   (Skia's blur steps by whole box widths, so no finer value helps).
 * - **Where**: each call of the cast bounded on the device (`paintedBounds` parts, under the transform without its
 *   translation), grown by its blur's reach (the bounds pass's 1.5 shadowBlur and a px) and a px each side, memoised
 *   per plan and transform without its translation (`glowLayoutKey`); placed under the draw's translation, cut to the
 *   canvas, on the reduced grid (`placeGlowLayout`), so a pan or a moved box runs no bounds pass again.
 *   The scratch covers their bounds and a reduced px of margin; the enlargement draws only their union (disjoint
 *   rects, each clipped to itself and sampled a reduced px past its edges, so no seam), at the same device place.
 * - **The device pass's geometry**: the scratch context carries its reduction (`REDUCED_BY`): the warp painter cuts
 *   and maps there as on the device (and finds the device pass's memoised glyph outlines), and strokes a glyph
 *   outline through every k-th point (the blur hides the difference).
 * - **Scratch**: one canvas a realm and kind (CPU for a CPU target: `willReadFrequently` as the target's), grown,
 *   never shrunk, past `GLOW_REDUCED.maxPixels` not made (full resolution then).
 * - **When not** (full resolution, as before): the switch off, a cast without a stroke, a small glow, no OffscreenCanvas
 *   (node), a context that is not a real 2D context (a bounds pass, a recorder), a filter or blend mode set, a
 *   non-finite transform, bounds not found.
 */

/**
 * The reduced blur's floor (reduced px of shadowBlur) at 1/2 and at 1/4, and the scratch canvas's pixels at most. Measured
 * against the full-resolution glow (glow-reduced.browser.test.ts): 10 px at 1/2 (a radius-10 glow at density 2) and
 * 16 px at 1/4 keep it within the test's tolerance; 8 px at 1/2 or 5 at 1/4 did not (p99 12 to 21 levels).
 */
export const GLOW_REDUCED = { minBlur: 10, minBlur4: 16, maxPixels: 4 * 1024 * 1024 } as const;

/**
 * The reduction of a scratch context, read by the warp painter (`text/warp-core.ts`, which imports nothing outside its
 * core set, reads it by the same global symbol).
 */
export const REDUCED_BY: unique symbol = Symbol.for('ordo.glowReducedBy') as never;

let on = GLOW_REDUCED_BLUR_ON;

/** Whether the glow's blur is drawn at a reduced resolution in this realm. */
export function glowReducedBlur(): boolean {
  return on;
}

/** Inject the switch (tests, the fx-combos harness); returns the restore of the value before. */
export function setGlowReducedBlur(value: boolean): () => void {
  const before = on;
  on = value;
  return () => {
    on = before;
  };
}

/** The reduction of a glow blurred by `blur` device px (shadowBlur): 4 or 2, or 1 (full resolution). */
export function glowReduction(blur: number): 1 | 2 | 4 {
  if (blur / 4 >= GLOW_REDUCED.minBlur4) return 4;
  return blur / 2 >= GLOW_REDUCED.minBlur ? 2 : 1;
}

/** Whether `ctx` is a real 2D context (not a bounds pass or a recorder): only one draws an enlarged canvas. */
function realContext(ctx: Ctx2D): boolean {
  return (
    (typeof CanvasRenderingContext2D !== 'undefined' && ctx instanceof CanvasRenderingContext2D) ||
    (typeof OffscreenCanvasRenderingContext2D !== 'undefined' &&
      ctx instanceof OffscreenCanvasRenderingContext2D)
  );
}

type Scratch = { ctx: OffscreenCanvasRenderingContext2D; w: number; h: number };
const scratches = new Map<boolean, Scratch>();

/** The realm's scratch canvas of a kind, at least w x h (grown, never shrunk); undefined past the cap. */
function scratchOf(cpu: boolean, w: number, h: number): OffscreenCanvasRenderingContext2D | undefined {
  let s = scratches.get(cpu);
  if (!s || s.w < w || s.h < h) {
    const W = Math.max(w, s?.w ?? 0);
    const H = Math.max(h, s?.h ?? 0);
    if (W * H > GLOW_REDUCED.maxPixels) return undefined;
    const c = new OffscreenCanvas(W, H).getContext('2d', cpu ? { willReadFrequently: true } : {});
    if (!c) return undefined;
    s = { ctx: c, w: W, h: H };
    scratches.set(cpu, s);
  }
  return s.ctx;
}

/**
 * Disjoint rects covering the union of `rs` (whole device px): horizontal bands, each the merged x intervals of the
 * rects spanning it, equal bands joined.
 */
export function coverOf(rs: readonly Bounds[]): Bounds[] {
  const ys = [...new Set(rs.flatMap((r) => [r.y0, r.y1]))].sort((a, b) => a - b);
  const out: Bounds[] = [];
  let open: Bounds[] = [];
  let openKey = '';
  for (let j = 0; j + 1 < ys.length; j++) {
    const y0 = ys[j]!;
    const y1 = ys[j + 1]!;
    const iv = rs
      .filter((r) => r.y0 <= y0 && r.y1 >= y1)
      .map((r) => [r.x0, r.x1] as [number, number])
      .sort((a, b) => a[0] - b[0]);
    const merged: [number, number][] = [];
    for (const [a, b] of iv) {
      const last = merged[merged.length - 1];
      if (last && a <= last[1]) last[1] = Math.max(last[1], b);
      else merged.push([a, b]);
    }
    const key = merged.map((m) => m.join(',')).join(';');
    if (key === openKey) {
      for (const o of open) o.y1 = y1;
      continue;
    }
    out.push(...open);
    open = merged.map(([a, b]) => ({ x0: a, y0, x1: b, y1 }));
    openKey = key;
  }
  out.push(...open);
  return out;
}

/** Where a glow cast lands: the scratch's device origin and reduced size, and the device rects its shadows cover. */
type Layout = { ox: number; oy: number; w: number; h: number; cover: Bounds[] };

/**
 * A cast's layout found once for every translation (`glowLayoutBase`): each call's rect grown by its blur's reach and a
 * px each side (whole px, at no translation, not cut to any canvas), at reduction `k`, and their layout uncut.
 */
export type GlowLayoutBase = { k: number; grown: Bounds[]; whole: Layout };

/** A plan's glow layout: the base by the transform without its translation, and its last placement. */
const layouts = new WeakMap<
  object,
  { key: string; base: GlowLayoutBase | null | undefined; at?: string; l?: Layout | null }
>();

/**
 * The memo key of a cast's layout (`castReducedGlow`): the device transform without its translation, the blur and the
 * reduction. A draw under a moved transform (a pan, a moved box) finds the layout again (`placeGlowLayout`).
 */
export function glowLayoutKey(
  t: { a: number; b: number; c: number; d: number; e: number; f: number },
  blur: number,
  k: number,
): string {
  return `${t.a},${t.b},${t.c},${t.d}|${blur}|${k}`;
}

/** The layout of whole-px device rects `rs` on the reduced grid from their corner: the scratch and the cover. */
function layoutOfRects(rs0: readonly Bounds[], k: number): Layout {
  const X0 = Math.min(...rs0.map((r) => r.x0));
  const Y0 = Math.min(...rs0.map((r) => r.y0));
  // On the reduced grid (whole reduced px from the origin): every rect samples the scratch alike.
  const snap = (v: number, o: number, up: boolean) =>
    o + (up ? Math.ceil((v - o) / k) : Math.floor((v - o) / k)) * k;
  const rs = rs0.map((r) => ({
    x0: snap(r.x0, X0, false),
    y0: snap(r.y0, Y0, false),
    x1: snap(r.x1, X0, true),
    y1: snap(r.y1, Y0, true),
  }));
  const X1 = Math.max(...rs.map((r) => r.x1));
  const Y1 = Math.max(...rs.map((r) => r.y1));
  // A reduced px of margin all round, which each rect's enlargement samples past its edges.
  return { ox: X0 - k, oy: Y0 - k, w: (X1 - X0) / k + 2, h: (Y1 - Y0) / k + 2, cover: coverOf(rs) };
}

/**
 * A cast's layout at no translation from its calls' rects (`paintedBounds` parts under the transform without its
 * translation): each grown by the blur's reach (the bounds pass's 1.5 shadowBlur and a px) and a px each side, so that
 * moved by the whole part of any translation it still holds the rect moved by the whole translation. Null: no call.
 */
export function glowLayoutBase(parts: readonly Bounds[], blur: number, k: number): GlowLayoutBase | null {
  const reach = Math.ceil(1.5 * blur) + 1;
  const grown: Bounds[] = [];
  for (const p of parts) {
    const r = {
      x0: Math.floor(p.x0 - reach) - 1,
      y0: Math.floor(p.y0 - reach) - 1,
      x1: Math.ceil(p.x1 + reach) + 1,
      y1: Math.ceil(p.y1 + reach) + 1,
    };
    if (r.x1 > r.x0 && r.y1 > r.y0 && [r.x0, r.y0, r.x1, r.y1].every(Number.isFinite)) grown.push(r);
  }
  return grown.length ? { k, grown, whole: layoutOfRects(grown, k) } : null;
}

/**
 * A base layout placed under the translation (e, f) on a canvas of `canvas`'s size: moved by its whole px, the
 * layout found once when it lies inside the canvas, else its rects moved, cut to the canvas and laid out again (each
 * cover rect cut to the canvas). Null when no shadow reaches the canvas.
 */
export function placeGlowLayout(
  base: GlowLayoutBase,
  e: number,
  f: number,
  canvas: { width: number; height: number },
): Layout | null {
  const dx = Math.floor(e);
  const dy = Math.floor(f);
  const W = canvas.width;
  const H = canvas.height;
  const w = base.whole;
  if (w.cover.every((r) => r.x0 + dx >= 0 && r.y0 + dy >= 0 && r.x1 + dx <= W && r.y1 + dy <= H))
    return {
      ox: w.ox + dx,
      oy: w.oy + dy,
      w: w.w,
      h: w.h,
      cover: w.cover.map((r) => ({ x0: r.x0 + dx, y0: r.y0 + dy, x1: r.x1 + dx, y1: r.y1 + dy })),
    };
  const cut: Bounds[] = [];
  for (const r of base.grown) {
    const c = {
      x0: Math.max(0, r.x0 + dx),
      y0: Math.max(0, r.y0 + dy),
      x1: Math.min(W, r.x1 + dx),
      y1: Math.min(H, r.y1 + dy),
    };
    if (c.x1 > c.x0 && c.y1 > c.y0) cut.push(c);
  }
  if (!cut.length) return null;
  const l = layoutOfRects(cut, base.k);
  l.cover = l.cover.map((r) => ({ x0: r.x0, y0: r.y0, x1: Math.min(W, r.x1), y1: Math.min(H, r.y1) }));
  return l;
}

/**
 * The base layout of `cast` under the device transform `t` without its translation (shadowBlur `blur`, reduction `k`):
 * its calls' rects from a bounds pass, not cut to any canvas. Undefined when a call is not known.
 */
function baseOf(
  ctx: Ctx2D,
  t: DOMMatrix,
  blur: number,
  k: number,
  cast: (c: Ctx2D, scratch: boolean) => void,
): GlowLayoutBase | null | undefined {
  const parts: Bounds[] = [];
  const b = paintedBounds(
    ctx,
    { a: t.a, b: t.b, c: t.c, d: t.d, e: 0, f: 0 },
    undefined,
    (c) => {
      c.shadowBlur = blur;
      cast(c, false);
    },
    parts,
  );
  if (!b) return b;
  return glowLayoutBase(parts, blur, k);
}

/**
 * Draw the shadows of a glow cast at a reduced resolution onto `ctx` (its current transform, alpha and clip): `cast`
 * draws the glow pass's calls on the context it is given (state, paint and glyphs; `scratch` true on the reduced
 * canvas, whose transform is the device's scaled by 1/k), its shadow set by this function. The calls' own pixels are
 * not drawn: the caller draws them over the shadows without a shadow. False when it could not (the caller then draws
 * the glow at full resolution as before); true when the shadows are drawn (or reach nothing on the canvas). `memo`
 * keys the cast's layout (the plan); `color` is the shadow colour, `blur` the full-resolution shadowBlur.
 */
export function castReducedGlow(
  ctx: Ctx2D,
  blur: number,
  color: string,
  memo: object,
  cast: (c: Ctx2D, scratch: boolean) => void,
): boolean {
  if (!on || typeof OffscreenCanvas === 'undefined' || !realContext(ctx)) return false;
  const k = glowReduction(blur);
  if (k === 1) return false;
  const c0 = ctx as Ctx2D & { filter?: unknown };
  if (typeof c0.filter === 'string' && c0.filter !== 'none' && c0.filter !== '') return false;
  if (ctx.globalCompositeOperation !== 'source-over') return false;
  const t = ctx.getTransform();
  if (![t.a, t.b, t.c, t.d, t.e, t.f].every(Number.isFinite)) return false;
  const canvas = ctx.canvas as { width: number; height: number };
  // The layout by the transform without its translation (found once for a pan or a move), placed under this one.
  const key = glowLayoutKey(t, blur, k);
  let hit = layouts.get(memo);
  if (hit?.key !== key) {
    hit = { key, base: baseOf(ctx, t, blur, k, cast) };
    layouts.set(memo, hit);
  }
  if (hit.base === undefined) return false;
  if (hit.base === null) return true;
  const at = `${t.e},${t.f}|${canvas.width}x${canvas.height}`;
  if (hit.at !== at || hit.l === undefined) {
    hit.at = at;
    hit.l = placeGlowLayout(hit.base, t.e, t.f, canvas);
  }
  const l = hit.l;
  if (l === null) return true;
  const attrs = (
    ctx as { getContextAttributes?: () => { willReadFrequently?: boolean } }
  ).getContextAttributes?.();
  const s = scratchOf(attrs?.willReadFrequently !== false, l.w, l.h);
  if (!s) return false;
  // The calls are drawn far to the left of the scratch and their shadows alone moved back onto it.
  const far = s.canvas.width + Math.ceil(blur / k) * 2 + 64;
  (s as unknown as Record<symbol, number>)[REDUCED_BY] = k;
  s.save();
  try {
    s.setTransform(1, 0, 0, 1, 0, 0);
    s.clearRect(0, 0, l.w, l.h);
    s.globalAlpha = 1;
    s.globalCompositeOperation = 'source-over';
    s.setTransform(t.a / k, t.b / k, t.c / k, t.d / k, (t.e - l.ox) / k - far, (t.f - l.oy) / k);
    s.shadowColor = color;
    s.shadowBlur = blur / k;
    s.shadowOffsetX = far;
    s.shadowOffsetY = 0;
    cast(s, true);
  } finally {
    s.restore();
  }
  ctx.save();
  try {
    ctx.setTransform(1, 0, 0, 1, 0, 0);
    ctx.shadowColor = 'transparent';
    ctx.shadowBlur = 0;
    ctx.shadowOffsetX = 0;
    ctx.shadowOffsetY = 0;
    ctx.imageSmoothingEnabled = true;
    ctx.imageSmoothingQuality = 'low';
    for (const r of l.cover) {
      ctx.save();
      ctx.beginPath();
      ctx.rect(r.x0, r.y0, r.x1 - r.x0, r.y1 - r.y0);
      ctx.clip();
      const sw = (r.x1 - r.x0) / k + 2;
      const sh = (r.y1 - r.y0) / k + 2;
      ctx.drawImage(
        s.canvas,
        (r.x0 - l.ox) / k - 1,
        (r.y0 - l.oy) / k - 1,
        sw,
        sh,
        r.x0 - k,
        r.y0 - k,
        sw * k,
        sh * k,
      );
      ctx.restore();
    }
  } finally {
    ctx.restore();
  }
  return true;
}
