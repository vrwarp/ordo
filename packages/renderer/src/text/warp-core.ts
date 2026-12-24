import type { TextObject } from '@ordo/domain';
import type { clampWarp } from '../clamp/warp.ts';
import type { Ctx2D } from '../ctx.ts';
import { arcAt, type WarpArc, type WarpArcs, warpAreaArcs, warpArcs } from '../geom/textwarp-core.ts';
import type {
  GlyphPainter,
  GlyphPass,
  PaintPlan,
  PLAIN_PAINTER,
  PlannedGlyphs,
  PlannedRect,
  paintPlan,
  RectPass,
} from './paint.ts';
import type { FontEnv, RichLayout } from './types.ts';
import { mappedContours, WARP_OUTLINE } from './warp-outline.ts';

/*
 * The self-contained core of the WordArt warp painter (track H, C1 headroom): its body has no runtime import outside
 * the warp core set (this file, `geom/textwarp-core.ts`, `geom/textwarps.gen.ts`; `import type` only otherwise), so
 * the operator's page and worker builds make the same `warpcore` chunk (apps/operator/vite.config.ts). The host's
 * plain painter, plan and warp clamp come in through `makeWarpPainter`; the glue `text/warp.ts` makes WARP_PAINTER.
 *
 * The WordArt warp painter (B3, spec-b3-wordart §2): a text object with a `warp` drawn bent along its preset's shape
 * (the 40 presets of `geom/textwarp.ts`), on Canvas 2D, with no glyph outlines: each glyph run is cut into graphemes,
 * and each grapheme is drawn as vertical slices, each slice under the affine that maps its strip of the flat layout
 * onto the warp, clipped to that strip. Every face the canvas has works (fallbacks, uploaded faces), and the passes
 * (shadow, glow, outline, fill, bullets, decorations) are `paint.ts`'s, unchanged.
 *
 * This module is loaded lazily (`registerGlyphPainterLoader`, the renderer's index, while `WORDART_ON`): it and the
 * 17 kB geometry table stay out of every first load. It registers itself when imported; the painter applies only
 * while WordArt is on, so with the switch off a stored warp draws flat on every path (and the picture key leaves the
 * warp out, `@ordo/domain` `drawnPart`).
 *
 * The mapping (logical px; the box's origin is `o.box.x, o.box.y`): the warp's arcs at the box (`warpArcs`); the
 * visible layout lines dealt to its text areas (`dealAreas`: line i of L to area min(K-1, floor(i·K/L)), one line to
 * area 0); each area's block from its lines' ink (top of the highest glyph to the bottom of the lowest), each line
 * stretched across the whole width (u = (x − ink left) / ink width).
 * - Envelope and affine modes (two arcs an area, top and bottom): P(u, v) = (1 − v)·top(u) + v·bottom(u), v the
 *   fraction of the block's height. An affine area (two parallel, equal lines) is exact with one matrix per run.
 * - Path mode (Arch Up, Arch Down, Circle, Button: one arc an area): each grapheme's baseline sits on the arc at its
 *   u, turned by the arc's tangent; the font size is kept; a later line of the area sits below by its line advance.
 *   With the outline path (C3 X2, `opts.outline`) every point of a glyph's outline is mapped along the arc instead
 *   (its x to the arc's u, its height above the baseline along the arc's normal there), so a glyph bends with it.
 *
 * Bounds (untrusted decks, §6): `WARP_LIMITS` per object (graphemes, slices a pass, runs). Past them the painter
 * draws coarser (one affine a grapheme, then one a run). A degenerate or non-finite matrix skips its slice. The
 * painter never throws: a run that fails is drawn plain.
 *
 * Right-to-left and joining scripts are drawn one affine a word, so their shaping holds. A bent object is drawn through
 * a picture of its own (`pictured`, text/pictures.ts), made ahead on the outputs; the picture has a finite reach of its
 * own (`paintedBounds`). Limit (a named item): the outputs' tight sprites still give a warped text the whole frame
 * (`sprite.ts` `textHooked`).
 */

/**
 * Slice width in device px, and most slices a grapheme (a glyph stretched across a wide warp can be hundreds of px
 * drawn; the object's slices stay bounded by `WARP_LIMITS.slices` whatever this allows one glyph).
 */
export const WARP_SLICE_PX = 6;
export const WARP_SLICES_PER_GLYPH = 512;

/** Per object: most graphemes drawn warped one by one, most slices a pass, most runs. */
export const WARP_LIMITS = { graphemes: 2_000, slices: 8_192, runs: 500 } as const;

/** Overlap of neighbouring slices, device px, so seams do not show. */
const SEAM_PX = 0.5;
/** A matrix whose determinant is below this (in logical px²) is degenerate: its slice is skipped. */
const MIN_DET = 1e-9;

/** A 2-D point. */
export type Pt = { x: number; y: number };
/** An affine matrix as `ctx.transform(a, b, c, d, e, f)` takes it. */
export type Affine = [number, number, number, number, number, number];

/** The ink of one visible layout line: its block (an area's) and its own left and width. */
type LineInk = { area: number; left: number; width: number; baseline: number; top: number; bottom: number };
/** An area's block: the top of its highest ink and the bottom of its lowest, and its first baseline. */
type AreaBlock = { top: number; bottom: number; baseline: number };

/** What the painter knows of one object laid out: the warp, the lines' ink (measured at the first draw). */
type WarpPlan = {
  o: TextObject;
  plan: PaintPlan;
  arcs: WarpArcs;
  /** Layout line index -> its rank among the visible lines. */
  ranks: Map<number, number>;
  graphemes: number;
  runs: number;
  ink?: { lines: Map<number, LineInk>; areas: AreaBlock[] };
  /** C3 X2 (`WARP_OUTLINE_ON`, the painter's): glyph outlines where the font environment has them, and the line-box rule. */
  outline: boolean;
  /** The font environment the layout was made in (its glyph outlines), when the caller gave it. */
  env?: FontEnv;
  /** 0.16.0 BT1 (`WARP_SPACING_ON`, the painter's): each run's ink measured at its own letter spacing. */
  spacing?: boolean;
  /**
   * Judge-40 D (`EVEN_BENT_OUTLINE_ON`, the painter's): the outline passes ('outline', 'glowOutline') of an affine or
   * envelope run stroke each grapheme's glyph outline mapped as its fill is, in the box's own space (`drawOutline`), so
   * the outline is of the set width all round; the fill keeps its calls.
   */
  even?: boolean;
  /**
   * 0.16.0 BT3 (B3a-c2 experiments; the glue passes none): the line box of a run drawn from outlines, 'exact' (the
   * outlines' box, C3 X2), 'raster' (the rows Skia fills, `rasterLineBox`) or 'half' (the exact box grown by half a
   * device px each way, the pixel-centre convention) or 'inner' (the rows wholly inside the exact box).
   */
  lineBox?: 'exact' | 'raster' | 'half' | 'inner';
  /**
   * 0.16.0 BT2 (`WARP_BOX_ON`): the Boxed look's box once measured (`warpedBox`), by device scale (its mask is read at
   * that scale, review editor-6); null when nothing maps.
   */
  boxes?: Map<number, PaintPlan['box'] | null>;
};

/** A painter's plans and the plan of each run and rectangle it draws (one pair per painter: `makeWarpPainter`). */
type PlanMaps = {
  plans: WeakMap<PaintPlan, WarpPlan | null>;
  owners: WeakMap<PlannedGlyphs | PlannedRect, WarpPlan>;
};

/** The area of each of `lines` visible lines, given `areas` text areas (spec §2.2 "Area dealing"). */
export function dealAreas(lines: number, areas: number): number[] {
  const k = Math.max(1, Math.floor(areas) || 1);
  const n = Math.max(0, Math.floor(lines) || 0);
  const out: number[] = [];
  for (let i = 0; i < n; i++) out.push(Math.min(k - 1, Math.floor((i * k) / n)));
  return out;
}

/**
 * The point at the fraction `u` of the way along an arc, as `arcAt`, but continued straight past its ends: below 0
 * along its first segment, above 1 along its last, at the arc's own scale (a fraction of its length). The ink of a line
 * runs from its first glyph's ink to its last's, while a run is drawn by its advance, which can reach past the last
 * ink (the side bearing of a final 'g'); a clamp at the end would squeeze that run's affine onto the arc's last point.
 */
export function arcAtBeyond(arc: WarpArc, u: number): Pt {
  if (u >= 0 && u <= 1) return arcAt(arc, u);
  const n = arc.len.length;
  if (!(n >= 2) || !(arc.total > 0) || !Number.isFinite(u)) return arcAt(arc, u);
  const xy = arc.xy;
  // The end's own segment (the first or last of non-zero length) gives the way on.
  let i = u < 0 ? 0 : n - 1;
  const step = u < 0 ? 1 : -1;
  let j = i + step;
  while (j >= 0 && j < n && arc.len[j] === arc.len[i]) j += step;
  if (j < 0 || j >= n) return arcAt(arc, u);
  const seg = Math.abs(arc.len[j]! - arc.len[i]!);
  const dx = (xy[2 * i]! - xy[2 * j]!) / seg;
  const dy = (xy[2 * i + 1]! - xy[2 * j + 1]!) / seg;
  const past = (u < 0 ? -u : u - 1) * arc.total;
  i = u < 0 ? 0 : n - 1;
  return { x: xy[2 * i]! + dx * past, y: xy[2 * i + 1]! + dy * past };
}

/** P(u, v) between a top and a bottom arc (box-local), plus the box origin; u past 0 or 1 continues the arcs straight. */
export function envelopePoint(
  top: WarpArc,
  bottom: WarpArc,
  u: number,
  v: number,
  ox: number,
  oy: number,
): Pt {
  const a = arcAtBeyond(top, u);
  const b = arcAtBeyond(bottom, u);
  return { x: (1 - v) * a.x + v * b.x + ox, y: (1 - v) * a.y + v * b.y + oy };
}

/**
 * The affine that maps the flat points (x0, y0), (x1, y0), (x0, y1) to `t0`, `t1`, `t2`; undefined when it is
 * degenerate or not finite.
 */
export function sliceAffine(
  x0: number,
  x1: number,
  y0: number,
  y1: number,
  t0: Pt,
  t1: Pt,
  t2: Pt,
): Affine | undefined {
  const dx = x1 - x0;
  const dy = y1 - y0;
  if (!(Math.abs(dx) > 1e-12) || !(Math.abs(dy) > 1e-12)) return undefined;
  const a = (t1.x - t0.x) / dx;
  const b = (t1.y - t0.y) / dx;
  const c = (t2.x - t0.x) / dy;
  const d = (t2.y - t0.y) / dy;
  const e = t0.x - a * x0 - c * y0;
  const f = t0.y - b * x0 - d * y0;
  const m: Affine = [a, b, c, d, e, f];
  if (!m.every(Number.isFinite) || !(Math.abs(a * d - b * c) > MIN_DET)) return undefined;
  return m;
}

/** The graphemes of a string (`Intl.Segmenter` where there is one, else code points). */
function graphemes(text: string): string[] {
  const S = (Intl as unknown as { Segmenter?: typeof Intl.Segmenter }).Segmenter;
  if (S) return Array.from(new S(undefined, { granularity: 'grapheme' }).segment(text), (s) => s.segment);
  return Array.from(text);
}

/** Right-to-left and joining scripts are drawn one affine a word (shaping would break per grapheme). */
/** A word with the spaces after it (a no-break space parts words too: each is turned on its own). */
const WORD = /[^\s\u00a0]+[\s\u00a0]*|[\s\u00a0]+/gu;
const JOINING = /[֐-ࣿיִ-﷿ﹰ-﻿܀-ݏ᠀-᢯฀-໿ऀ-෿]/;

/** The px size in a CSS font string, else 16. */
function fontPx(font: string): number {
  const m = /(\d+(?:\.\d+)?)px/.exec(font);
  const v = m ? Number(m[1]) : Number.NaN;
  return Number.isFinite(v) && v > 0 ? v : 16;
}

/** The warp plan of a paint plan (memoised by the plan, which `paintPlan` memoises by layout and object). */
function warpPlanOf(
  o: TextObject,
  plan: PaintPlan,
  { plans, owners }: PlanMaps,
  outline: boolean,
  env: FontEnv | undefined,
  spacing = false,
  lineBox: WarpPlan['lineBox'] = 'exact',
): WarpPlan | null {
  const hit = plans.get(plan);
  if (hit && env) hit.env = env;
  if (hit !== undefined) return hit;
  const w = o.warp;
  const arcs = w ? warpArcs(w.preset, o.box.w, o.box.h, w.adj) : undefined;
  if (!arcs?.arcs.length) {
    plans.set(plan, null);
    return null;
  }
  const visible = new Set<number>();
  let n = 0;
  for (const g of [...plan.glyphs, ...plan.bullets]) {
    visible.add(g.line);
    n += g.text.length;
  }
  const order = [...visible].sort((a, b) => a - b);
  const ranks = new Map<number, number>();
  for (const [i, line] of order.entries()) ranks.set(line, i);
  const wp: WarpPlan = {
    o,
    plan,
    arcs,
    ranks,
    graphemes: n,
    runs: plan.glyphs.length + plan.bullets.length,
    outline,
    ...(env ? { env } : {}),
    ...(spacing ? { spacing } : {}),
    ...(lineBox !== 'exact' ? { lineBox } : {}),
  };
  for (const g of plan.glyphs) owners.set(g, wp);
  for (const g of plan.bullets) owners.set(g, wp);
  for (const r of plan.highlights) owners.set(r, wp);
  for (const r of plan.decorations) owners.set(r, wp);
  for (const r of plan.lineMask?.straps ?? []) owners.set(r, wp);
  plans.set(plan, wp);
  return wp;
}

/**
 * C3 X2: the ascent and descent (px above and below the baseline) of a run's glyph outlines, when every grapheme of it
 * that draws ink has one; undefined otherwise (the canvas's ink is used).
 */
function outlineInk(wp: WarpPlan, g: PlannedGlyphs, px: number): { asc: number; desc: number } | undefined {
  const env = wp.env;
  if (!env?.outlineFor) return undefined;
  let top = -Infinity;
  let bottom = Infinity;
  for (const t of graphemes(g.text)) {
    if (!t.trim()) continue;
    const cps = Array.from(t);
    if (cps.length !== 1) return undefined;
    const hit = env.outlineFor(g.font, cps[0]!.codePointAt(0)!);
    const glyph = hit?.face.outline(hit.gid);
    if (!hit || !glyph) return undefined;
    if (!glyph.contours.length) continue;
    const k = px / hit.face.upm;
    top = Math.max(top, glyph.bbox[3] * k);
    bottom = Math.min(bottom, glyph.bbox[1] * k);
  }
  return Number.isFinite(top) && Number.isFinite(bottom) && top > bottom
    ? { asc: top, desc: -bottom }
    : undefined;
}

/**
 * 0.16.0 BT3 (B3a-c2 candidate 1): a run's ascent and descent (logical px) as Skia fills its glyph outlines, from their
 * exact extent: a device row is covered when its centre lies inside the ink (point sampling at pixel centres, the 0.5
 * coverage rule of a horizontal edge). `base` is the baseline's device y and `scale` device px a logical px. Inputs that
 * are not finite, or ink that covers no row centre, give the exact box back.
 */
export function rasterLineBox(
  asc: number,
  desc: number,
  base: number,
  scale: number,
): { asc: number; desc: number } {
  if (!Number.isFinite(asc + desc + base) || !(scale > 0)) return { asc, desc };
  const first = Math.ceil(base - asc * scale - 0.5);
  const last = Math.floor(base + desc * scale - 0.5);
  if (last < first) return { asc, desc };
  return { asc: (base - first) / scale, desc: (last + 1 - base) / scale };
}

/** The lines' and areas' ink, measured once with the context (fonts in logical px; transforms do not matter). */
function inkOf(ctx: Ctx2D, wp: WarpPlan): NonNullable<WarpPlan['ink']> {
  if (wp.ink) return wp.ink;
  const deal = dealAreas(wp.ranks.size, wp.arcs.areas);
  type Acc = { top: number; bottom: number; left: number; right: number; baseline: number };
  const acc = new Map<number, Acc>();
  const prev = ctx.font;
  const runs = [...wp.plan.glyphs, ...wp.plan.bullets];
  // BT1: each run at its own spacing (0.15.0 measured every run at whatever the context held at the first draw). Set
  // outright and undone by restore: a context's `letterSpacing` does not always read back what it measures with
  // (Chromium 158 read '' while measuring at 12 px in a probe), so it is never read here.
  const spaced = !!wp.spacing && runs.some((g) => g.spacing !== 0);
  if (spaced) ctx.save();
  try {
    for (const g of runs) {
      ctx.font = g.font;
      if (spaced) setSpacing(ctx, g.spacing);
      const m = ctx.measureText(g.text);
      const px = fontPx(g.font);
      // C3 X2: with the outline path on, a run drawn wholly from outlines takes its height from the glyphs' own boxes
      // (the ink the outlines draw), not the canvas's rounded ink.
      let own = wp.outline ? outlineInk(wp, g, px) : undefined;
      // BT3 experiments: the line box as the device rows are filled (the context's transform at this first draw).
      if (own && wp.lineBox) {
        const t = ctx.getTransform?.();
        const sc = t ? Math.hypot(t.c, t.d) : 1;
        if (wp.lineBox === 'half') own = { asc: own.asc + 0.5 / sc, desc: own.desc + 0.5 / sc };
        else if (wp.lineBox === 'inner') {
          const base = t ? t.b * g.x + t.d * g.y + t.f : 0;
          const first = Math.ceil(base - own.asc * sc);
          const last = Math.floor(base + own.desc * sc);
          if (t && last > first) own = { asc: (base - first) / sc, desc: (last - base) / sc };
        } else if (t) own = rasterLineBox(own.asc, own.desc, t.b * g.x + t.d * g.y + t.f, sc);
      }
      const asc = own
        ? own.asc
        : Number.isFinite(m.actualBoundingBoxAscent)
          ? m.actualBoundingBoxAscent
          : 0.8 * px;
      const desc = own
        ? own.desc
        : Number.isFinite(m.actualBoundingBoxDescent)
          ? m.actualBoundingBoxDescent
          : 0.2 * px;
      const l = Number.isFinite(m.actualBoundingBoxLeft) ? m.actualBoundingBoxLeft : 0;
      // BT1: the canvas adds the spacing after the last grapheme too (text/measure.ts); where the ink right edge is the
      // advance (no ink box), that trailing spacing is not ink and is taken off.
      const r = Number.isFinite(m.actualBoundingBoxRight)
        ? m.actualBoundingBoxRight
        : m.width - (spaced ? g.spacing : 0);
      const a = acc.get(g.line) ?? {
        top: Infinity,
        bottom: -Infinity,
        left: Infinity,
        right: -Infinity,
        baseline: g.y,
      };
      a.top = Math.min(a.top, g.y - asc);
      a.bottom = Math.max(a.bottom, g.y + desc);
      a.left = Math.min(a.left, g.x - l);
      a.right = Math.max(a.right, g.x + (Number.isFinite(r) ? r : 0));
      a.baseline = Math.min(a.baseline, g.y);
      acc.set(g.line, a);
    }
  } finally {
    if (spaced) ctx.restore();
    else ctx.font = prev;
  }
  const lines = new Map<number, LineInk>();
  const areas: AreaBlock[] = [];
  for (const [line, rank] of wp.ranks) {
    const a = acc.get(line);
    if (!a) continue;
    const area = deal[rank] ?? 0;
    lines.set(line, {
      area,
      left: a.left,
      width: a.right - a.left,
      baseline: a.baseline,
      top: a.top,
      bottom: a.bottom,
    });
    const b = areas[area];
    if (!b) areas[area] = { top: a.top, bottom: a.bottom, baseline: a.baseline };
    else {
      b.top = Math.min(b.top, a.top);
      b.bottom = Math.max(b.bottom, a.bottom);
      b.baseline = Math.min(b.baseline, a.baseline);
    }
  }
  wp.ink = { lines, areas };
  return wp.ink;
}

/** The warp's mapping of one line: flat (x, y) to the warped point, and whether it follows a path. */
type LineMap = { at(x: number, y: number): Pt; path: WarpArc | undefined; line: LineInk; block: AreaBlock };

function lineMap(ctx: Ctx2D, wp: WarpPlan, line: number): LineMap | undefined {
  const ink = inkOf(ctx, wp);
  const li = ink.lines.get(line);
  if (!li) return undefined;
  const block = ink.areas[li.area];
  if (!block) return undefined;
  const arcs = warpAreaArcs(wp.arcs.arcs, li.area);
  const ox = wp.o.box.x;
  const oy = wp.o.box.y;
  const width = li.width > 1e-9 ? li.width : 0;
  const uOf = (x: number) => (width ? (x - li.left) / width : 0.5);
  if (arcs.length === 1) {
    const arc = arcs[0]!;
    const d = arc.total > 0 ? Math.min(0.01, 1 / arc.total) : 0.01;
    return {
      path: arc,
      line: li,
      block,
      at(x, y) {
        const u = uOf(x);
        const p = arcAtBeyond(arc, u);
        const q0 = arcAtBeyond(arc, u - d);
        const q1 = arcAtBeyond(arc, u + d);
        let tx = q1.x - q0.x;
        let ty = q1.y - q0.y;
        const len = Math.hypot(tx, ty) || 1;
        tx /= len;
        ty /= len;
        const n = y - block.baseline;
        // The normal points to the right of the way along (down on a left-to-right line).
        return { x: p.x - ty * n + ox, y: p.y + tx * n + oy };
      },
    };
  }
  if (arcs.length < 2) return undefined;
  const top = arcs[0]!;
  const bottom = arcs[1]!;
  const h = block.bottom - block.top;
  return {
    path: undefined,
    line: li,
    block,
    at(x, y) {
      const v = h > 1e-9 ? (y - block.top) / h : 0.5;
      return envelopePoint(top, bottom, uOf(x), v, ox, oy);
    },
  };
}

/**
 * The device px per logical px of the context's transform (along x). A glow's reduced scratch canvas (judge-40 check
 * gochk-2, `GLOW_REDUCED_BLUR_ON`, text/glowBlur.ts `REDUCED_BY`, read by its global symbol: this chunk imports nothing
 * outside its core set) counts at the device's scale, so the cast cuts and maps as the device pass does.
 */
function deviceScale(ctx: Ctx2D): number {
  const m = ctx.getTransform?.();
  const k = (ctx as unknown as Record<symbol, unknown>)[Symbol.for('ordo.glowReducedBy')];
  const s = (m ? Math.hypot(m.a, m.b) : 1) * (typeof k === 'number' && k > 0 ? k : 1);
  return Number.isFinite(s) && s > 0 ? s : 1;
}

/**
 * Whether a pass strokes its glyphs: 'outline', 'castOutline' (the outline that casts the shadow, stroke.ts), and
 * 'glowOutline' (judge-40 B, `GLOW_AROUND_OUTLINE_ON`: an outlined run stroked at its outline's width in the glow pass).
 * paint.ts `strokedPass`, which this chunk does not import.
 */
function stroked(pass: GlyphPass): boolean {
  return pass === 'outline' || pass === 'castOutline' || pass === 'glowOutline';
}

/** Draws one string at (x, y) as the pass does: stroked in 'outline', 'castOutline' and 'glowOutline', filled in every other. */
function put(ctx: Ctx2D, text: string, x: number, y: number, pass: GlyphPass): void {
  if (stroked(pass)) ctx.strokeText(text, x, y);
  else ctx.fillText(text, x, y);
}

/**
 * The rows a line's strips are fitted on: the line's own ink (the area's block when it has none). A strip's affine is
 * exact only along a parallelogram; fitted on the line's band rather than the whole area's, a lower line of a
 * several-line area keeps its seams closed where the envelope turns.
 */
function bandOf(map: LineMap): { top: number; bottom: number } {
  const { top, bottom } = map.line;
  return Number.isFinite(top) && Number.isFinite(bottom) && bottom - top > 1e-6 ? { top, bottom } : map.block;
}

/**
 * The affine of the flat strip [x0, x1] of a line's band (`bandOf`) (envelope and affine modes): the one that fits the strip's
 * four mapped corners best, centred on their mean, its sides the means of the opposite sides. An affine envelope (a
 * parallelogram) is mapped exactly; elsewhere the error is split between the strip's two ends instead of all put on
 * its far side (a strip mapped by three corners overshoots its fourth by the whole turn of the envelope across it).
 */
function stripAffine(map: LineMap, x0: number, x1: number): Affine | undefined {
  const { top, bottom } = bandOf(map);
  const p00 = map.at(x0, top);
  const p10 = map.at(x1, top);
  const p01 = map.at(x0, bottom);
  const p11 = map.at(x1, bottom);
  const ex = { x: (p10.x - p00.x + p11.x - p01.x) / 2, y: (p10.y - p00.y + p11.y - p01.y) / 2 };
  const ey = { x: (p01.x - p00.x + p11.x - p10.x) / 2, y: (p01.y - p00.y + p11.y - p10.y) / 2 };
  const t0 = {
    x: (p00.x + p10.x + p01.x + p11.x) / 4 - ex.x / 2 - ey.x / 2,
    y: (p00.y + p10.y + p01.y + p11.y) / 4 - ex.y / 2 - ey.y / 2,
  };
  return sliceAffine(
    x0,
    x1,
    top,
    bottom,
    t0,
    { x: t0.x + ex.x, y: t0.y + ex.y },
    { x: t0.x + ey.x, y: t0.y + ey.y },
  );
}

/** The affine of a grapheme centred at `xc` and `w` wide on a path: its baseline on the arc, turned with it. */
function pathAffine(map: LineMap, xc: number, w: number, y: number): Affine | undefined {
  const half = Math.max(w / 2, 1e-3);
  const t0 = map.at(xc - half, y);
  const t1 = map.at(xc + half, y);
  // The frame at the centre: the tangent from the chord, the normal at a right angle to it.
  const c = map.at(xc, y);
  const tx = t1.x - t0.x;
  const ty = t1.y - t0.y;
  const len = Math.hypot(tx, ty);
  if (!(len > 1e-9)) return undefined;
  const ux = tx / len;
  const uy = ty / len;
  // Glyph-local (gx, gy) around (xc, y) -> c + gx·u + gy·n, n = (-uy, ux).
  const m: Affine = [ux, uy, -uy, ux, c.x - ux * xc + uy * y, c.y - uy * xc - ux * y];
  return m.every(Number.isFinite) ? m : undefined;
}

function applyAffine(ctx: Ctx2D, m: Affine): void {
  ctx.transform(m[0], m[1], m[2], m[3], m[4], m[5]);
}

/**
 * A right-to-left or joining run drawn one affine a word (shaping holds inside a word; a grapheme drawn alone would
 * lose its joins): each word with its following spaces, placed where the whole run puts it (from the run's right end
 * for a right-to-left run, whose first word is its rightmost), turned with a path or mapped by its strip.
 */
function drawWords(
  ctx: Ctx2D,
  g: PlannedGlyphs,
  pass: GlyphPass,
  map: LineMap,
  full: number,
  raw = false,
): void {
  const rtl = g.dir === 'rtl';
  for (const w of g.text.matchAll(WORD)) {
    const text = w[0];
    const end = (w.index ?? 0) + text.length;
    const width = ctx.measureText(text).width;
    const through = ctx.measureText(g.text.slice(0, end)).width;
    const x0 = rtl ? g.x + full - through : g.x + through - width;
    if (!(width > 0) || !text.trim()) continue;
    const m = map.path ? pathAffine(map, x0 + width / 2, width, g.y) : stripAffine(map, x0, x0 + width);
    if (!m) continue;
    ctx.save();
    unhinted(ctx, raw);
    applyAffine(ctx, m);
    put(ctx, text, x0, g.y, pass);
    ctx.restore();
  }
}

/**
 * How many slices the flat strip [x0, x1] of a line takes at `scale` device px a logical px (before the bounds): one
 * every `WARP_SLICE_PX` of its drawn width, the longer of its top and bottom edges' chords (a line stretched across
 * the warp is wider drawn than laid out: a short word in a wide box is stretched many times, and slices cut by its
 * laid-out width would leave steps at their seams).
 */
function slicesFor(map: LineMap, x0: number, x1: number, scale: number): number {
  const { top, bottom } = bandOf(map);
  const a = map.at(x0, top);
  const b = map.at(x1, top);
  const c = map.at(x0, bottom);
  const d = map.at(x1, bottom);
  const wide = Math.max(Math.hypot(b.x - a.x, b.y - a.y), Math.hypot(d.x - c.x, d.y - c.y));
  const n = Math.ceil((wide * scale) / WARP_SLICE_PX);
  return Number.isFinite(n) ? n : 1;
}

/**
 * Slice economy: how far (device px) a slice's one affine may miss the warp. A grapheme is cut into as few slices as
 * keep every slice within it (`sliceAffines`, up to the width rule's count, `slicesFor`): where the warp is locally
 * affine one slice draws it, with no clip. Below a quarter of a pixel the drawings are alike to the eye and to the
 * antialiasing, and neighbouring slices meet within half a pixel (less than their overlap, `SEAM_PX`).
 */
export const WARP_AFFINE_TOL_PX = 0.25;
/** Points per edge at which a slice's affine is checked against the warp (`affineMiss`): its quarters. */
const AFFINE_SAMPLES = 4;

/** How far `m` maps the flat strip [x0, x1]'s top and bottom edges from the warp, at most, over their quarters. */
function affineMiss(map: LineMap, x0: number, x1: number, m: Affine): number {
  const { top, bottom } = bandOf(map);
  let worst = 0;
  for (let i = 0; i <= AFFINE_SAMPLES; i++) {
    const x = x0 + ((x1 - x0) * i) / AFFINE_SAMPLES;
    for (const y of [top, bottom]) {
      const p = map.at(x, y);
      const d = Math.hypot(m[0] * x + m[2] * y + m[4] - p.x, m[1] * x + m[3] * y + m[5] - p.y);
      if (!(d <= worst)) worst = Number.isFinite(d) ? d : Number.POSITIVE_INFINITY;
    }
  }
  return worst;
}

/**
 * The slices' affines of the flat strip [x0, x1] at `scale`: the fewest whose every affine misses the warp by at most
 * `WARP_AFFINE_TOL_PX` (`affineMiss`), at most `most` (the width rule's count, which it takes when no fewer hold).
 * One slice is tried first; else the count its miss suggests (a bend's miss falls as the square of the slice count),
 * doubled until every slice holds.
 */
function sliceAffines(
  map: LineMap,
  x0: number,
  x1: number,
  scale: number,
  most: number,
): (Affine | undefined)[] {
  const tol = WARP_AFFINE_TOL_PX / scale;
  const at = (n: number, s: number) => x0 + ((x1 - x0) * s) / n;
  const one = stripAffine(map, x0, x1);
  const miss1 = one ? affineMiss(map, x0, x1, one) : Number.POSITIVE_INFINITY;
  if (miss1 <= tol || most <= 1) return [one];
  let n = Number.isFinite(miss1) ? Math.max(2, Math.ceil(Math.sqrt(miss1 / tol))) : most;
  for (; n < most; n *= 2) {
    const ms: (Affine | undefined)[] = [];
    let holds = true;
    for (let s = 0; s < n && holds; s++) {
      const m = stripAffine(map, at(n, s), at(n, s + 1));
      holds = !!m && affineMiss(map, at(n, s), at(n, s + 1), m) <= tol;
      ms.push(m);
    }
    if (holds) return ms;
  }
  const ms: (Affine | undefined)[] = [];
  for (let s = 0; s < most; s++) ms.push(stripAffine(map, at(most, s), at(most, s + 1)));
  return ms;
}

/** A grapheme of a run as its passes draw it at one scale (`cutsOf`). */
type Cut = {
  text: string;
  x0: number;
  x1: number;
  /** Its one affine (the shadow and glow passes; a single slice). */
  one: Affine | undefined;
  /** Its slices' affines (the fill, outline and bullet passes); computed at its first sliced pass. */
  slices?: (Affine | undefined)[];
};
/**
 * The graphemes of an envelope run cut once per scale and font (the per-layout affine cache): every pass of a draw,
 * and every later draw of the same layout at the same scale, reuses them. Keyed by the run (memoised with its plan).
 */
const cutCache = new WeakMap<PlannedGlyphs, Map<string, Cut[]>>();

/** The run's graphemes, placed as the run draws them (its measured widths stretched to its advance), cut at `scale`. */
function cutsOf(
  ctx: Ctx2D,
  g: PlannedGlyphs,
  map: LineMap,
  full: number,
  scale: number,
  spaced = false,
): Cut[] {
  // BT1: keyed by the run's spacing too (the passes set it from the run: a run drawn again under another spacing would
  // reuse stale cuts). The plan's value, not the context's, which does not always read back (`inkOf`).
  // Keyed by the context's text rendering too (belt and braces: every caller measures under its caller's setting,
  // never the unhinted one, `unhinted`), so cuts measured under one setting are never read under another.
  const key = `${scale} ${ctx.font} ${renderingOf(ctx)}${spaced ? ` ${g.spacing}` : ''}`;
  let byScale = cutCache.get(g);
  const hit = byScale?.get(key);
  if (hit) return hit;
  const parts = graphemes(g.text);
  const widths = parts.map((p) => ctx.measureText(p).width);
  const sum = widths.reduce((a, b) => a + b, 0);
  const k = sum > 0 && Number.isFinite(full) && full > 0 ? full / sum : 1;
  const out: Cut[] = [];
  let x = g.x;
  for (let i = 0; i < parts.length; i++) {
    const w = (widths[i] ?? 0) * k;
    const x0 = x;
    const x1 = x + w;
    x = x1;
    const text = parts[i]!;
    if (!(w > 0) || !text.trim()) continue;
    out.push({ text, x0, x1, one: map.path ? undefined : stripAffine(map, x0, x1) });
  }
  if (!byScale) cutCache.set(g, (byScale = new Map()));
  // A few scales a run (the outputs' and a thumbnail's): the oldest goes first.
  if (byScale.size >= 4) byScale.delete(byScale.keys().next().value!);
  byScale.set(key, out);
  return out;
}

/**
 * Whether the flat strip [x0, x1] of a line's band, grown by `pad` above and below, lies wholly outside the context's
 * canvas once warped and transformed (a conservative test: its four mapped corners' box, grown by the mapped pad).
 */
function offCanvas(ctx: Ctx2D, map: LineMap, x0: number, x1: number, pad: number): boolean {
  const c = (ctx as { canvas?: { width?: number; height?: number } }).canvas;
  const cw = c?.width;
  const ch = c?.height;
  const t = ctx.getTransform?.();
  if (!t || !(typeof cw === 'number' && cw > 0) || !(typeof ch === 'number' && ch > 0)) return false;
  const { top, bottom } = bandOf(map);
  let minX = Infinity;
  let minY = Infinity;
  let maxX = -Infinity;
  let maxY = -Infinity;
  for (const [x, y] of [
    [x0, top - pad],
    [x1, top - pad],
    [x0, bottom + pad],
    [x1, bottom + pad],
    [(x0 + x1) / 2, top - pad],
    [(x0 + x1) / 2, bottom + pad],
  ] as const) {
    const p = map.at(x, y);
    const dx = t.a * p.x + t.c * p.y + t.e;
    const dy = t.b * p.x + t.d * p.y + t.f;
    if (!Number.isFinite(dx) || !Number.isFinite(dy)) return false;
    minX = Math.min(minX, dx);
    maxX = Math.max(maxX, dx);
    minY = Math.min(minY, dy);
    maxY = Math.max(maxY, dy);
  }
  // A margin of the strip's own size: the bend between its corners never reaches further than that.
  const m = Math.max(maxX - minX, maxY - minY);
  return maxX + m < 0 || minX - m > cw || maxY + m < 0 || minY - m > ch;
}

/**
 * Judge-40 D on a hinting machine (CI run 51530483735): a grapheme of an envelope run is drawn in slices, each under its
 * own stretch, while its even outline (and with `WARP_OUTLINE_ON` its fill) is its glyph outline mapped point by point.
 * Chromium hints fillText from the machine's fontconfig (the Ubuntu default asks for slight hinting): the hinted
 * letter's edges moved up to a pixel past the unhinted outline's and stretched with the slice, so a 2 px outline was
 * cut there. Drawn with `textRendering = 'geometricPrecision'` (no hinting in Chromium), the slices follow the glyph
 * outline whatever the machine asks; where the context has no such property (another browser, a test double), as before.
 * Each grapheme is placed at its own measured place, so its advance is never read back from the unhinted draw: set
 * only around the raster of a slice or word (inside its own `save()`, the `restore()` after it puts it back), never
 * while the run is measured (its width, its cuts `cutsOf`, a glyph's advance check `glyphContours`). Chromium's
 * measureText follows `textRendering` on some versions (CI's Chromium 153; this machine's 158 does not): measured
 * under it, an envelope's letters moved and its cuts, cached by run, depended on whether `warpedBox` (hinted) or the
 * draw cut it first (golden wordart Deflate, Wave1). A run drawn whole (an affine preset, a coarse run) keeps its
 * hinting, its graphemes placed by the canvas.
 */
function unhinted(ctx: Ctx2D, on: boolean): void {
  if (on && 'textRendering' in ctx) (ctx as { textRendering: string }).textRendering = 'geometricPrecision';
}

/** The context's text rendering, '' where it has none (`cutsOf`'s key). */
function renderingOf(ctx: Ctx2D): string {
  return 'textRendering' in ctx ? String((ctx as { textRendering: unknown }).textRendering) : '';
}

/** One run drawn warped (see the module comment), or false when it cannot be (the caller draws it plain). */
function drawRun(ctx: Ctx2D, g: PlannedGlyphs, pass: GlyphPass, wp: WarpPlan): boolean {
  const map = lineMap(ctx, wp, g.line);
  if (!map) return false;
  const coarse = wp.graphemes > WARP_LIMITS.graphemes || wp.runs > WARP_LIMITS.runs;
  // An affine area is exact with one matrix a run (and costs what plain text costs).
  const whole = coarse || wp.arcs.mode === 'affine';
  // CI run 51530483735: a grapheme drawn in slices (an envelope) is drawn unhinted, as its glyph outline is mapped;
  // measured under the caller's setting (`unhinted`).
  const raw = !whole && !map.path;
  const full = ctx.measureText(g.text).width;
  if (!whole && (g.dir === 'rtl' || JOINING.test(g.text))) {
    drawWords(ctx, g, pass, map, full, raw);
    return true;
  }
  // Judge-40 D: an outline pass strokes the glyph outlines in the box's space (an even width), where they are at hand.
  const evenStroke = !!wp.even && stroked(pass) && !map.path && !!wp.env?.outlineFor;
  if (whole) {
    const m = map.path
      ? pathAffine(map, g.x + full / 2, full, g.y)
      : stripAffine(map, g.x, g.x + Math.max(full, 1e-3));
    if (!m) return true;
    if (evenStroke && g.dir !== 'rtl' && !JOINING.test(g.text)) {
      evenWhole(ctx, g, m, pass, wp);
      return true;
    }
    ctx.save();
    applyAffine(ctx, m);
    put(ctx, g.text, g.x, g.y, pass);
    ctx.restore();
    return true;
  }
  const scale = deviceScale(ctx);
  // Slices only for the passes that show the bend sharply; a blurred shadow or glow takes one affine a grapheme (the
  // glow's outline cast too, 'glowOutline': a slice's clip would cut its blur).
  const sliced = !map.path && (pass === 'fill' || pass === 'outline' || pass === 'bullet');
  const budget = Math.max(1, Math.floor(WARP_LIMITS.slices / Math.max(1, wp.graphemes)));
  const eps = SEAM_PX / scale;
  const { top, bottom } = bandOf(map);
  const pad = (bottom - top) * 0.5 + 2;
  // C3 X2b: the run's share of the object's mapped outline points (`WARP_OUTLINE.pointsPerObject`).
  // Judge-40 D: with only the even outline on, the outline passes alone (the fill keeps its slices).
  const outlines =
    (wp.outline && wp.env?.outlineFor && pass !== 'bullet') || evenStroke
      ? { left: Math.floor(WARP_OUTLINE.pointsPerObject / Math.max(1, wp.runs)) }
      : undefined;
  for (const c of cutsOf(ctx, g, map, full, scale, wp.spacing)) {
    const { text, x0, x1 } = c;
    if (map.path) {
      // C3 X2 deepen: on a path (Arch, Circle, Button) every outline point is mapped along it, so a glyph bends with
      // the path as LibreOffice draws it, instead of standing on it as one turned piece.
      if (outlines && drawOutline(ctx, c, g, map, pass, scale, wp, outlines)) continue;
      const m = pathAffine(map, (x0 + x1) / 2, x1 - x0, g.y);
      if (!m) continue;
      ctx.save();
      applyAffine(ctx, m);
      put(ctx, text, x0, g.y, pass);
      ctx.restore();
      continue;
    }
    // A grapheme wholly off the canvas draws nothing: its slices are not cut (a huge box past the frame).
    if (sliced && offCanvas(ctx, map, x0, x1, pad)) continue;
    // C3 X2b: its glyph's outline mapped point by point, where the font environment has it; else its slices.
    if (outlines && drawOutline(ctx, c, g, map, pass, scale, wp, outlines)) continue;
    const ms = sliced
      ? (c.slices ??= sliceAffines(
          map,
          x0,
          x1,
          scale,
          Math.max(1, Math.min(WARP_SLICES_PER_GLYPH, budget, slicesFor(map, x0, x1, scale))),
        ))
      : [c.one];
    const n = ms.length;
    const w = x1 - x0;
    for (let s = 0; s < n; s++) {
      const m = ms[s];
      if (!m) continue;
      const sx0 = x0 + (w * s) / n;
      const sx1 = x0 + (w * (s + 1)) / n;
      ctx.save();
      // Judge-40 check gochk-4: the glow's cast of an outline stroked in slices (whose overlaps a translucent outline
      // shows) takes the outline's colour at the glow's alpha: the blur is the glow's colour (`shadowColor`), and the
      // body under the outline no longer shows its seams in a second colour.
      if (pass === 'glowOutline' && g.outline?.glow) ctx.strokeStyle = g.outline.glow;
      unhinted(ctx, raw);
      applyAffine(ctx, m);
      if (n > 1) {
        ctx.beginPath();
        ctx.rect(
          sx0 - (s ? eps : pad),
          top - pad,
          sx1 - sx0 + (s ? eps : pad) + (s < n - 1 ? eps : pad),
          bottom - top + 2 * pad,
        );
        ctx.clip();
      }
      put(ctx, text, x0, g.y, pass);
      ctx.restore();
    }
  }
  return true;
}

/**
 * Judge-40 check gochk-2: an affine run's mapped glyph outlines (`evenWhole`), by run, with what they were mapped
 * under: the glow's cast and the outline pass of one draw map them once, and the next draws of the same plan (a draw
 * that finds no picture of it, the editor's raster, the picture's bounds pass) not again.
 */
const evenRuns = new WeakMap<PlannedGlyphs, { key: string; cs: number[][][] }>();

/**
 * Judge-40 D (`EVEN_BENT_OUTLINE_ON`): an outline pass of a run drawn under one affine `m` (an affine preset, or a run
 * past the bounds), each grapheme's glyph outline mapped through `m` and stroked in the box's own space at the run's
 * line width (`drawOutline`), so the width is the set one all round (`strokeText` under `m` scales it with the slant
 * and the stretch). Each grapheme at its place in the run as `fillText` draws it (the width of the run's text through
 * it less its own, kerning and letter spacing included), so the outline lies where the fill is. The mapped outlines are
 * kept for the run's next pass and draw (`evenRuns`, judge-40 check gochk-2: the glow's cast and the outline pass map
 * them once). When one grapheme has no outline to draw (none at hand yet, a cluster, the points' budget spent:
 * `glyphContours`) the run is stroked under `m` as before.
 */
function evenWhole(ctx: Ctx2D, g: PlannedGlyphs, m: Affine, pass: GlyphPass, wp: WarpPlan): void {
  const scale = deviceScale(ctx) * Math.max(Math.hypot(m[0], m[1]), Math.hypot(m[2], m[3]), 1e-6);
  const left = Math.floor(WARP_OUTLINE.pointsPerObject / Math.max(1, wp.runs));
  const key = `${m.join(',')}|${scale}|${left}|${ctx.font}|${spacingOf(ctx, g)}`;
  let hit = evenRuns.get(g);
  if (hit?.key !== key) {
    const cs = evenContours(ctx, g, m, wp, scale, left);
    if (!cs) {
      ctx.save();
      applyAffine(ctx, m);
      put(ctx, g.text, g.x, g.y, pass);
      ctx.restore();
      return;
    }
    hit = { key, cs };
    evenRuns.set(g, hit);
  }
  // One path a grapheme: a slanted run's own bounds are tall (a glow's blur over them costs more than over its letters').
  for (const cs of hit.cs) putContours(ctx, cs, pass, { left: Number.POSITIVE_INFINITY });
}

/**
 * Every grapheme's glyph outline of run `g`, mapped through `m`, within `left` points; undefined when one has none to
 * draw (all or none, so a run whose outlines are not read yet draws 0.16.0's calls).
 */
function evenContours(
  ctx: Ctx2D,
  g: PlannedGlyphs,
  m: Affine,
  wp: WarpPlan,
  scale: number,
  left: number,
): number[][][] | undefined {
  const at = (x: number, y: number): Pt => ({ x: m[0] * x + m[2] * y + m[4], y: m[1] * x + m[3] * y + m[5] });
  const all: number[][][] = [];
  let before = '';
  for (const part of graphemes(g.text)) {
    before += part;
    if (!part.trim()) continue;
    // Where the run's fillText puts it: the run's text through it, less its own advance (the kerning with the
    // grapheme before it included, which a measure of the text before it alone leaves out).
    const x0 = g.x + ctx.measureText(before).width - ctx.measureText(part).width;
    const cs = glyphContours(ctx, part, x0, g, wp, scale, left, at);
    if (!cs) return undefined;
    for (const pts of cs) if (pts.length >= 4) left -= pts.length / 2;
    all.push(cs);
  }
  return all;
}

/**
 * C3 X2b: one grapheme drawn from its glyph's outline, every point mapped through the warp (`mappedContours`), filled
 * (nonzero) or, in the 'outline' and 'glowOutline' passes, stroked in the box's own space at the run's line width. True when drawn; false
 * (the caller draws its slices) when it is not a single code point, the environment has no outline for it, the glyph's
 * advance differs from the canvas's (less its letter spacing) by more than `WARP_OUTLINE.advanceTol` (a ligature or
 * shaping the canvas did), or
 * its points pass the run's budget (`budget`, spent as drawn).
 */
function drawOutline(
  ctx: Ctx2D,
  c: Cut,
  g: PlannedGlyphs,
  map: LineMap,
  pass: GlyphPass,
  scale: number,
  wp: WarpPlan,
  budget: { left: number },
): boolean {
  const cs = glyphContours(ctx, c.text, c.x0, g, wp, scale, budget.left, (x, y) => map.at(x, y));
  if (!cs) return false;
  putContours(ctx, cs, pass, budget);
  return true;
}

/**
 * The glyph outline of grapheme `text` of run `g` at `x0`, its points mapped by `at` (`mappedContours`), within `left`
 * points; undefined when it is not a single code point, the environment has no outline for it, or the glyph's advance
 * differs from the canvas's (`drawOutline`).
 */
function glyphContours(
  ctx: Ctx2D,
  text: string,
  x0: number,
  g: PlannedGlyphs,
  wp: WarpPlan,
  scale: number,
  left: number,
  at: (x: number, y: number) => Pt,
): number[][] | undefined {
  const cps = Array.from(text);
  if (cps.length !== 1) return undefined;
  const hit = wp.env?.outlineFor?.(g.font, cps[0]!.codePointAt(0)!);
  if (!hit) return undefined;
  const k = fontPx(g.font) / hit.face.upm;
  const adv = hit.face.advance(hit.gid);
  // The canvas adds its letter spacing after the grapheme (text/measure.ts): the glyph's own advance is the rest.
  // The run's own spacing, which the context was given (paint.ts `TextState.text`, `setSpacing`), not read back:
  // Chromium's `letterSpacing` reads '' after a `save()` while it still measures with it (judge-pilot fix 1, p12: every
  // spaced grapheme was refused and drawn in slices on a real context, but drawn from its outline on the picture's
  // bounding one, which reads it back, so the picture cut the slices' stretched outline).
  const w = ctx.measureText(text).width - spacingOf(ctx, g);
  if (adv === undefined || !(w > 0) || !(Math.abs(adv * k - w) <= WARP_OUTLINE.advanceTol * w))
    return undefined;
  const glyph = hit.face.outline(hit.gid);
  if (!glyph) return undefined;
  return mappedContours(glyph, k, x0, g.y, at, scale, left);
}

/** Mapped contours as one path, stroked in the outline passes and filled in every other; their points off `budget`. */
function putContours(ctx: Ctx2D, cs: number[][], pass: GlyphPass, budget: { left: number }): void {
  // A glow's reduced scratch (judge-40 check gochk-2, text/glowBlur.ts `REDUCED_BY`): every k-th point of a contour
  // of at least 3k points, which its blur hides.
  const red = (ctx as unknown as Record<symbol, unknown>)[Symbol.for('ordo.glowReducedBy')];
  const k = typeof red === 'number' && red > 1 ? Math.floor(red) : 1;
  ctx.beginPath();
  for (const pts of cs) {
    if (pts.length < 4) continue;
    budget.left -= pts.length / 2;
    ctx.moveTo(pts[0]!, pts[1]!);
    const step = pts.length >= 6 * k ? 2 * k : 2;
    for (let i = step; i < pts.length; i += step) ctx.lineTo(pts[i]!, pts[i + 1]!);
    ctx.closePath();
  }
  if (stroked(pass)) ctx.stroke();
  else ctx.fill();
}

/** The letter spacing (px) the context measures `g` with (`setLetterSpacing`, the run's), 0 where it has none. */
function spacingOf(ctx: Ctx2D, g: PlannedGlyphs): number {
  return 'letterSpacing' in ctx && Number.isFinite(g.spacing) ? g.spacing : 0;
}

/** Points sampled along each edge of a grapheme's ink box when bounding the warped ink (`warpedBox`), besides its ends. */
const BOX_SAMPLES = 4;

/**
 * 0.16.0 BT2: the box of the Boxed look on bent text, PowerPoint's: behind the bent text, covering its whole extent,
 * itself not bent. The rectangle bounding every grapheme's ink box (its own measured ink, placed where the run draws it)
 * mapped through the warp: on a path, under the grapheme's own turned affine; elsewhere its edges sampled through the
 * mapping. Grown by the insets the flat box (`paintPlan`) was grown by, its radius and colour kept. Undefined when
 * nothing maps. Memoised on the warp plan, by device scale.
 */
function warpedBox(
  ctx: Ctx2D,
  wp: WarpPlan,
  flat: NonNullable<PaintPlan['box']>,
  l: RichLayout,
): PaintPlan['box'] | undefined {
  const scale = deviceScale(ctx);
  // Review editor-6: by scale, so a draw at another scale (a thumbnail first) never sets a later draw's box.
  const memo = wp.boxes?.get(scale);
  if (memo !== undefined) return memo ?? undefined;
  wp.boxes ??= new Map();
  // A few scales an object draws at (the outputs', a thumbnail's, the editor's): the oldest goes first.
  if (wp.boxes.size >= 4) wp.boxes.delete(wp.boxes.keys().next().value!);
  let x0 = Number.POSITIVE_INFINITY;
  let y0 = Number.POSITIVE_INFINITY;
  let x1 = Number.NEGATIVE_INFINITY;
  let y1 = Number.NEGATIVE_INFINITY;
  const grow = (p: Pt) => {
    if (!Number.isFinite(p.x) || !Number.isFinite(p.y)) return;
    x0 = Math.min(x0, p.x);
    y0 = Math.min(y0, p.y);
    x1 = Math.max(x1, p.x);
    y1 = Math.max(y1, p.y);
  };
  /** The flat rect [left, right] x [top, bottom] of a line's band, its edges sampled through the mapping. */
  const sample = (map: LineMap, left: number, right: number, top: number, bottom: number) => {
    for (let i = 0; i <= BOX_SAMPLES; i++) {
      const f = i / BOX_SAMPLES;
      grow(map.at(left + (right - left) * f, top));
      grow(map.at(left + (right - left) * f, bottom));
      grow(map.at(left, top + (bottom - top) * f));
      grow(map.at(right, top + (bottom - top) * f));
    }
  };
  ctx.save();
  try {
    for (const g of wp.plan.glyphs) {
      if (!g.text.trim()) continue;
      const map = lineMap(ctx, wp, g.line);
      if (!map) continue;
      ctx.font = g.font;
      setSpacing(ctx, g.spacing);
      const full = ctx.measureText(g.text).width;
      for (const c of cutsOf(ctx, g, map, full, scale, wp.spacing)) {
        // The grapheme's own ink, scaled as the run stretches its advance (`cutsOf`).
        const m = ctx.measureText(c.text);
        const k = m.width > 0 ? (c.x1 - c.x0) / m.width : 1;
        const bl = Number.isFinite(m.actualBoundingBoxLeft) ? m.actualBoundingBoxLeft : 0;
        const br = Number.isFinite(m.actualBoundingBoxRight) ? m.actualBoundingBoxRight : m.width;
        const left = c.x0 - bl * k;
        const right = c.x0 + br * k;
        const top =
          g.y -
          (Number.isFinite(m.actualBoundingBoxAscent) ? m.actualBoundingBoxAscent : 0.8 * fontPx(g.font));
        const bottom = g.y + (Number.isFinite(m.actualBoundingBoxDescent) ? m.actualBoundingBoxDescent : 0);
        if (map.path) {
          const a = pathAffine(map, (c.x0 + c.x1) / 2, c.x1 - c.x0, g.y);
          if (!a) continue;
          for (const [x, y] of [
            [left, top],
            [right, top],
            [left, bottom],
            [right, bottom],
          ] as const)
            grow({ x: a[0] * x + a[2] * y + a[4], y: a[1] * x + a[3] * y + a[5] });
          // Judge-pilot fix 2: drawn from its outline (`drawOutline`, C3 X2), a grapheme on a path is mapped point by
          // point along it (stretched with the arc, its ends turning with it), not stood on it as one turned piece, and
          // reaches past that piece's corners (an Arch's first and last letters by tens of px): its edges are sampled
          // through the mapping too (its ink box as placed both ways: scaled with the cut, and at the font's own size
          // from the cut's start, as `drawOutline` places the glyph), so the mask below covers it. Only with the outline
          // path (`wp.outline`; off, the turned piece's corners alone, as before).
          if (!wp.outline || !wp.env?.outlineFor) continue;
          sample(map, Math.min(left, c.x0 - bl), Math.max(right, c.x0 + br), top, bottom);
          continue;
        }
        sample(map, left, right, top, bottom);
      }
    }
  } finally {
    ctx.restore();
  }
  if (!(x1 > x0) || !(y1 > y0)) {
    wp.boxes.set(scale, null);
    return undefined;
  }
  // Where a canvas can be made, the glyphs' own ink: the fill pass drawn into a mask over the sampled region (grown by
  // `BOX_PAD`), at the context's scale (at most `BOX_MASK_PX` pixels), its covered pixels' bounds. A grapheme's ink box
  // reaches past its ink where the bend turns across it (Inflate's bottom by 5 px at the probe's size).
  const inked = maskBounds(
    wp,
    { x0: x0 - BOX_PAD, y0: y0 - BOX_PAD, x1: x1 + BOX_PAD, y1: y1 + BOX_PAD },
    scale,
  );
  if (inked) ({ x0, y0, x1, y1 } = inked);
  // The insets the flat box took (paint.ts `paintPlan`: the layout's ink grown by them).
  const ink = l.ink;
  const ins = {
    l: ink.x - flat.x,
    t: ink.y - flat.y,
    r: flat.x + flat.w - (ink.x + ink.w),
    b: flat.y + flat.h - (ink.y + ink.h),
  };
  const box = {
    x: x0 - ins.l,
    y: y0 - ins.t,
    w: x1 - x0 + ins.l + ins.r,
    h: y1 - y0 + ins.t + ins.b,
    radius: flat.radius,
    color: flat.color,
  };
  wp.boxes.set(scale, box);
  return box;
}

/** Logical px the mask of `maskBounds` reaches past the sampled region, and its most pixels. */
const BOX_PAD = 8;
const BOX_MASK_PX = 4_000_000;

/**
 * BT2: the bounds (logical px) of the fill pass of `wp`'s glyphs drawn into an alpha mask over `r` at `scale` device px
 * a logical px (less where the mask would pass `BOX_MASK_PX`); undefined where no canvas can be made (node) or nothing
 * was drawn.
 */
function maskBounds(
  wp: WarpPlan,
  r: { x0: number; y0: number; x1: number; y1: number },
  scale: number,
): { x0: number; y0: number; x1: number; y1: number } | undefined {
  if (typeof OffscreenCanvas === 'undefined') return undefined;
  const s = Math.min(scale, Math.sqrt(BOX_MASK_PX / Math.max(1, (r.x1 - r.x0) * (r.y1 - r.y0))));
  const W = Math.ceil((r.x1 - r.x0) * s);
  const H = Math.ceil((r.y1 - r.y0) * s);
  if (!(s > 0) || !(W > 0) || !(H > 0)) return undefined;
  const c = new OffscreenCanvas(W, H).getContext('2d', { willReadFrequently: true });
  if (!c) return undefined;
  const m = c as unknown as Ctx2D;
  m.setTransform(s, 0, 0, s, -r.x0 * s, -r.y0 * s);
  m.textBaseline = 'alphabetic';
  m.textAlign = 'left';
  m.fillStyle = '#000';
  for (const g of wp.plan.glyphs) {
    m.save();
    m.font = g.font;
    setSpacing(m, g.spacing);
    drawRun(m, g, 'fill', wp);
    m.restore();
  }
  const k = alphaBounds(c.getImageData(0, 0, W, H).data, W, H);
  if (!k) return undefined;
  return { x0: r.x0 + k.x0 / s, y0: r.y0 + k.y0 / s, x1: r.x0 + k.x1 / s, y1: r.y0 + k.y1 / s };
}

/**
 * The bounds (px; x1, y1 exclusive) of the pixels of a W x H RGBA buffer whose alpha is above 0, or undefined when
 * there are none. The same bounds as reading every pixel, without reading most of them (0.16.0 deepen 2: the whole-mask
 * loop was about half a Boxed bent text's first draw): the first and last rows with ink from either end, then each row
 * between them read only from its ends inward, up to the leftmost and rightmost ink found so far.
 */
export function alphaBounds(
  px: ArrayLike<number>,
  W: number,
  H: number,
): { x0: number; y0: number; x1: number; y1: number } | undefined {
  const inked = (y: number) => {
    for (let i = y * W * 4 + 3, end = (y + 1) * W * 4; i < end; i += 4) if (px[i]! > 0) return true;
    return false;
  };
  let top = 0;
  while (top < H && !inked(top)) top++;
  if (top === H) return undefined;
  let bottom = H - 1;
  while (bottom > top && !inked(bottom)) bottom--;
  let left = W;
  let right = -1;
  for (let y = top; y <= bottom; y++) {
    const row = y * W * 4 + 3;
    for (let x = 0; x < left; x++)
      if (px[row + x * 4]! > 0) {
        left = x;
        break;
      }
    for (let x = W - 1; x > right; x--)
      if (px[row + x * 4]! > 0) {
        right = x;
        break;
      }
  }
  return { x0: left, y0: top, x1: right + 1, y1: bottom + 1 };
}

/** Sets the context's letter spacing (ctx.ts `setLetterSpacing`, kept here: the warp core imports no host module). */
function setSpacing(ctx: Ctx2D, px: number): void {
  const c = ctx as Ctx2D & { letterSpacing?: string };
  if ('letterSpacing' in c) c.letterSpacing = `${px}px`;
}

/** A rectangle of a line as the polygon of its top and bottom edges mapped through the warp. */
function drawRect(ctx: Ctx2D, r: PlannedRect, wp: WarpPlan): boolean {
  const map = lineMap(ctx, wp, r.line);
  if (!map) return false;
  if (!(r.w > 0) || !(r.h > 0)) return true;
  const scale = deviceScale(ctx);
  const steps = Math.max(1, Math.min(256, Math.ceil((r.w * scale) / WARP_SLICE_PX)));
  const pts: Pt[] = [];
  for (let i = 0; i <= steps; i++) pts.push(map.at(r.x + (r.w * i) / steps, r.y));
  for (let i = steps; i >= 0; i--) pts.push(map.at(r.x + (r.w * i) / steps, r.y + r.h));
  if (!pts.every((p) => Number.isFinite(p.x) && Number.isFinite(p.y))) return true;
  ctx.beginPath();
  ctx.moveTo(pts[0]!.x, pts[0]!.y);
  for (let i = 1; i < pts.length; i++) ctx.lineTo(pts[i]!.x, pts[i]!.y);
  ctx.closePath();
  ctx.fill();
  return true;
}

/**
 * What the painter takes from its host chunk (track H, C1 headroom): the plain painter's plan and passes and the warp
 * clamp. Passed in by the glue (`text/warp.ts`) so this module imports nothing at run time outside the warp core.
 */
export type WarpHost = {
  readonly paintPlan: typeof paintPlan;
  readonly PLAIN_PAINTER: typeof PLAIN_PAINTER;
  readonly clampWarp: typeof clampWarp;
};

/**
 * A warp glyph painter (kind 'warp') on its host's plain painter, plan and clamp. `opts.outline` (C3 X2; the glue
 * passes `WARP_OUTLINE_ON`, tests inject both ways): glyphs are drawn from their mapped outlines where the font
 * environment has them (`drawOutline`), and their fonts' outlines are read once a warped object is planned (never
 * waited for). Off: exactly 0.14.0's sliced painter. `opts.spacing` (0.16.0 BT1, the glue passes `WARP_SPACING_ON`):
 * each run's ink is measured at its own letter spacing and its cuts are keyed by spacing; off, 0.15.0's calls.
 * `opts.box` (0.16.0 BT2, the glue passes `WARP_BOX_ON`): the Boxed look's box bounds the warped ink (`warpedBox`, the
 * painter's `box` hook); off, the flat ink's box of 0.15.0. `opts.evenOutline` (judge-40 D, the glue passes
 * `EVEN_BENT_OUTLINE_ON`): the outline passes of an affine or envelope run stroke the glyph outlines in the box's space
 * at an even width (`drawOutline`, `evenWhole`), read for an outlined bent text as it is planned; off, 0.16.0's
 * `strokeText` under the warp's transform.
 */
export function makeWarpPainter(
  host: WarpHost,
  opts: {
    outline?: boolean;
    spacing?: boolean;
    box?: boolean;
    evenOutline?: boolean;
    lineBox?: 'exact' | 'raster' | 'half' | 'inner';
  } = {},
): GlyphPainter {
  const { paintPlan, PLAIN_PAINTER, clampWarp } = host;
  const outline = opts.outline ?? false;
  const spacing = opts.spacing ?? false;
  const boxed = opts.box ?? false;
  const even = opts.evenOutline ?? false;
  /** Judge-40 D: whether `wp`'s object strokes its outline from glyph outlines with only the even outline on. */
  const evenOf = (wp: WarpPlan | null | undefined, plan: PaintPlan): boolean =>
    even && !!wp && wp.arcs.mode !== 'path' && [...plan.glyphs, ...plan.bullets].some((g) => g.outline);
  const maps: PlanMaps = { plans: new WeakMap(), owners: new WeakMap() };
  const fontsOf = (plan: PaintPlan) =>
    [...new Set([...plan.glyphs, ...plan.bullets].map((g) => g.font))].sort();
  return {
    kind: 'warp',
    plan(o: TextObject, l: RichLayout, env?: FontEnv): PaintPlan {
      const plan = paintPlan(o, l);
      try {
        const wp = warpPlanOf(o, plan, maps, outline, env, spacing, opts.lineBox);
        if (wp && even) wp.even = true;
        // C3 X2b: the fonts' outlines are read in the background; a draw before they are in draws slices. Judge-40 D:
        // an outlined affine or envelope text's too (its outline is stroked from them; before, as in 0.16.0).
        if (wp && env?.outlines && ((outline && wp.arcs.mode !== 'affine') || evenOf(wp, plan)))
          for (const f of fontsOf(plan))
            if (!env.outlinesSettled?.(f)) void env.outlines(f).catch(() => undefined);
      } catch {
        maps.plans.set(plan, null);
      }
      return plan;
    },
    glyphs(ctx, g, pass) {
      const wp = maps.owners.get(g);
      let done = false;
      if (wp) {
        ctx.save();
        try {
          done = drawRun(ctx, g, pass, wp);
        } catch {
          done = false;
        } finally {
          ctx.restore();
        }
      }
      if (!done) PLAIN_PAINTER.glyphs(ctx, g, pass);
    },
    rect(ctx, r, pass: RectPass) {
      const wp = maps.owners.get(r);
      let done = false;
      if (wp) {
        ctx.save();
        try {
          done = drawRect(ctx, r, wp);
        } catch {
          done = false;
        } finally {
          ctx.restore();
        }
      }
      if (!done) PLAIN_PAINTER.rect(ctx, r, pass);
    },
    ...(boxed
      ? {
          box(ctx: Ctx2D, _o: TextObject, plan: PaintPlan, l: RichLayout): PaintPlan['box'] | undefined {
            // BT2: a bent object's box bounds its warped ink; an affine one's too (a slant moves the text off its
            // flat box). Never throws: a failure keeps the flat box.
            const wp = maps.plans.get(plan);
            if (!wp || !plan.box) return undefined;
            try {
              return warpedBox(ctx, wp, plan.box, l);
            } catch {
              return undefined;
            }
          },
        }
      : {}),
    pictured(plan) {
      // Only a bent object: an affine one costs what plain text costs (text/pictures.ts). Judge-40 check gochk-2: but
      // an affine one whose outline is stroked from glyph outlines (`evenWhole`; a glow cast around it blurs a stroke a
      // grapheme) costs what a bent one does: pictured too, keyed by the outlines read (`variant`).
      const wp = maps.plans.get(plan);
      if (!wp) return false;
      return wp.arcs.mode !== 'affine' || (evenOf(wp, plan) && !!wp.env?.outlineFor);
    },
    ...(outline || even
      ? {
          variant(plan: PaintPlan): string {
            // Which of the object's fonts had their outlines settled: a picture made before one settled (drawn in
            // slices for it) is never copied for a draw after (drawn from outlines). Judge-40 D: an object that
            // strokes its outline from them with only the even outline on, too ('' for any other: its key is kept).
            const wp = maps.plans.get(plan);
            const env = wp?.env;
            if (!wp || !env?.outlinesSettled || !(outline || evenOf(wp, plan))) return '';
            return `|o${fontsOf(plan)
              .map((f) => (env.outlinesSettled!(f) ? '1' : '0'))
              .join('')}`;
          },
        }
      : {}),
    warm(o) {
      // The warp's geometry (`warpArcs`, memoised by preset, box and adjust values): the draw finds it built. The first
      // build in a worker also compiles the geometry evaluator (about 2 ms in node), off the GO's path.
      const w = clampWarp(o.warp);
      const b = o.box;
      if (w && b && typeof b.w === 'number' && typeof b.h === 'number') warpArcs(w.preset, b.w, b.h, w.adj);
    },
  };
}
