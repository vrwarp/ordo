import { DEFAULT_LYRIC_STYLE, type TextObject, type TextWarpPreset } from '@ordo/domain';
import { clearWarpMemo } from '../geom/textwarp.ts';
import { LEGACY_FONT_ENV } from './fonts.ts';
import * as paintModule from './paint.ts';
import { drawRichText } from './rich.ts';
import { outlineFace } from './sfnt/glyf.ts';
import type { FontEnv } from './types.ts';
import { makeWarpPainter, registerWarpPainter } from './warp.ts';

/**
 * Browser side of outline-fx.browser.test.ts (0.16.0 judge-40 themes B and D: the glow around an outlined letter, and
 * an even outline on bent text). Each case is drawn through the renderer's rich-text path (a warp painter made with the
 * injected switches registered for a bent case) in Liberation Sans on a transparent OffscreenCanvas with `MARGIN` px
 * around the box: near-white letters, a red outline of the case's width, a yellow glow of radius 10 (alpha 0.8). The
 * switches are injected, never edited: the glow switch through paint.ts's setter (`setGlowAroundOutline`), the warp
 * painter's through `makeWarpPainter(opts)`.
 */

export type OutlineFxCase = {
  /** No warp: flat text. */
  readonly preset?: TextWarpPreset;
  readonly w: number;
  readonly h: number;
  readonly text: string;
  readonly sizePx: number;
  /** The outline's width (logical px); 0 for none. */
  readonly outline: number;
  /** The outline's alpha (1 by default): 0 draws an invisible outline, so only its fill and glow show. */
  readonly outlineAlpha?: number;
  readonly glow: boolean;
  /**
   * The injected switches: `glowOutline` (GLOW_AROUND_OUTLINE_ON), `even` (EVEN_BENT_OUTLINE_ON) and `outline`
   * (WARP_OUTLINE_ON, glyphs drawn from their outlines).
   */
  readonly sw: { glowOutline?: boolean; even?: boolean; outline?: boolean };
  /** The font environment: Liberation Sans's glyph outlines in ('outlines', the default) or none read ('legacy'). */
  readonly env?: 'outlines' | 'legacy';
};

export type OutlineFxResult = {
  /** FNV-1a of the RGBA bytes of the whole drawing. */
  readonly digest: string;
  /** Glow pixels (alpha >= `GLOW_ALPHA`) more than 1 px outside what the same text draws without its glow. */
  readonly glowOutside: number;
  /**
   * The glow's mean alpha just outside that ink: over the pixels more than 1 px and at most `RING_PX` px from it (the
   * glow at the edge of what it surrounds, whatever the letters' counters an outline closes).
   */
  readonly glowRing: number;
  /** Red (outline) pixels further than the outline's width + `REACH_SLACK` px from every pixel the fill touches. */
  readonly thick: number;
  /** The 99th percentile of a red pixel's distance to the nearest pixel the fill touches (px, capped at `DIST_CAP`). */
  readonly reachP99: number;
  /**
   * Pixels within the outline's width - 1 px of the fill that the outline leaves uncovered (alpha < 64): an outline
   * cut or missing there.
   */
  readonly gaps: number;
  /** Median and 90th percentile of horizontal and vertical red run lengths (the judge-40 stroke.py metric). */
  readonly runs: { h: [number, number]; v: [number, number] };
  readonly redPx: number;
};

export const MARGIN = 60;
export const GLOW_ALPHA = 40;
export const REACH_SLACK = 1.5;
export const RING_PX = 4;
const DIST_CAP = 30;

type Part = 'all' | 'noGlow' | 'fill';

function textObject(c: OutlineFxCase, part: Part): TextObject {
  const outline =
    c.outline > 0 && part !== 'fill'
      ? { width: c.outline, color: { r: 220, g: 20, b: 20, a: c.outlineAlpha ?? 1 } }
      : undefined;
  return {
    id: 'outline-fx',
    type: 'text',
    box: { x: MARGIN, y: MARGIN, w: c.w, h: c.h, rotation: 0 },
    text: c.text,
    style: {
      ...DEFAULT_LYRIC_STYLE,
      fontFamily: 'Liberation Sans',
      fontWeight: 400,
      fontSizePx: c.sizePx,
      color: { r: 250, g: 250, b: 250, a: 1 },
      align: 'center',
      valign: 'middle',
      lineHeight: 1,
      padding: 0,
      insets: { l: 10, t: 10, r: 10, b: 10 },
      wrap: false,
      outline,
      shadow: undefined,
      ...(c.glow && part === 'all' ? { glow: { radius: 10, color: { r: 255, g: 210, b: 0, a: 0.8 } } } : {}),
    },
    opacity: 1,
    ...(c.preset ? { warp: { preset: c.preset } } : {}),
  } as TextObject;
}

let outlineEnv: FontEnv = LEGACY_FONT_ENV;

type Setter = (on: boolean) => () => void;
/** The glow switch's setter (paint.ts); absent before it exists, when the draw is the build's. */
const setGlow = (paintModule as unknown as { setGlowAroundOutline?: Setter }).setGlowAroundOutline;

function pixels(c: OutlineFxCase, part: Part) {
  const W = c.w + 2 * MARGIN;
  const H = c.h + 2 * MARGIN;
  const canvas = new OffscreenCanvas(W, H);
  const ctx = canvas.getContext('2d', { willReadFrequently: true })!;
  clearWarpMemo();
  drawRichText(ctx, textObject(c, part), 1, c.env === 'legacy' ? LEGACY_FONT_ENV : outlineEnv);
  return { W, H, px: ctx.getImageData(0, 0, W, H).data };
}

function fnv(px: Uint8ClampedArray): string {
  let h = 0x811c9dc5;
  for (let i = 0; i < px.length; i++) h = Math.imul(h ^ px[i]!, 0x01000193) >>> 0;
  return h.toString(16);
}

function runLengths(mask: Uint8Array, W: number, H: number, vertical: boolean): [number, number] {
  const out: number[] = [];
  const [outer, inner] = vertical ? [W, H] : [H, W];
  for (let a = 0; a < outer; a++) {
    let n = 0;
    for (let b = 0; b <= inner; b++) {
      const on = b < inner && mask[vertical ? b * W + a : a * W + b] === 1;
      if (on) n++;
      else if (n) {
        out.push(n);
        n = 0;
      }
    }
  }
  if (!out.length) return [0, 0];
  out.sort((x, y) => x - y);
  const q = (p: number) => out[Math.min(out.length - 1, Math.floor(p * out.length))]!;
  return [q(0.5), q(0.9)];
}

function draw(c: OutlineFxCase): OutlineFxResult {
  const offGlow = setGlow?.(c.sw.glowOutline ?? true);
  const off = c.preset
    ? registerWarpPainter(
        true,
        makeWarpPainter({ outline: c.sw.outline ?? false, evenOutline: c.sw.even ?? true } as never),
      )
    : undefined;
  try {
    const all = pixels(c, 'all');
    const { W, H } = all;
    const noGlow = pixels(c, 'noGlow');
    const fill = pixels(c, 'fill');
    const n = W * H;
    // Glow outside the ink the text draws without it (grown by 1 px for its anti-aliased edge).
    const ink = new Uint8Array(n);
    for (let i = 0; i < n; i++) if (noGlow.px[i * 4 + 3]! > 0) ink[i] = 1;
    let glowOutside = 0;
    for (let y = 0; y < H; y++)
      for (let x = 0; x < W; x++) {
        if (all.px[(y * W + x) * 4 + 3]! < GLOW_ALPHA) continue;
        let near = false;
        for (let dy = -1; dy <= 1 && !near; dy++)
          for (let dx = -1; dx <= 1 && !near; dx++) {
            const xx = x + dx;
            const yy = y + dy;
            if (xx >= 0 && yy >= 0 && xx < W && yy < H && ink[yy * W + xx]) near = true;
          }
        if (!near) glowOutside++;
      }
    // The glow at the edge: its mean alpha over the ring (1, RING_PX] px outside the ink.
    let ringSum = 0;
    let ringN = 0;
    for (let y = 0; y < H; y++)
      for (let x = 0; x < W; x++) {
        if (ink[y * W + x]) continue;
        let d = Number.POSITIVE_INFINITY;
        for (let dy = -RING_PX; dy <= RING_PX; dy++) {
          const yy = y + dy;
          if (yy < 0 || yy >= H) continue;
          for (let dx = -RING_PX; dx <= RING_PX; dx++) {
            const xx = x + dx;
            if (xx >= 0 && xx < W && ink[yy * W + xx]) d = Math.min(d, Math.hypot(dx, dy));
          }
        }
        if (d > 1 && d <= RING_PX) {
          ringSum += all.px[(y * W + x) * 4 + 3]!;
          ringN++;
        }
      }
    // The outline: red pixels of the drawing without the glow, measured from the fill alone.
    const fillMask = new Uint8Array(n);
    for (let i = 0; i < n; i++) if (fill.px[i * 4 + 3]! > 128) fillMask[i] = 1;
    // Any pixel the fill touches: a letter's sharp tip (an apex, a serif) may hold no pixel over half covered, and an
    // outline's distance is measured from the letter's edge.
    const touched = new Uint8Array(n);
    for (let i = 0; i < n; i++) if (fill.px[i * 4 + 3]! > 0) touched[i] = 1;
    const red = new Uint8Array(n);
    let redPx = 0;
    for (let i = 0; i < n; i++) {
      const r = noGlow.px[i * 4]!;
      const g = noGlow.px[i * 4 + 1]!;
      const b = noGlow.px[i * 4 + 2]!;
      if (noGlow.px[i * 4 + 3]! > 128 && r > 110 && g < 0.45 * r && b < 0.45 * r) {
        red[i] = 1;
        redPx++;
      }
    }
    const nearest = (x: number, y: number, cap: number, mask = fillMask): number => {
      let best = Number.POSITIVE_INFINITY;
      const R = Math.ceil(cap);
      for (let dy = -R; dy <= R; dy++) {
        const yy = y + dy;
        if (yy < 0 || yy >= H) continue;
        for (let dx = -R; dx <= R; dx++) {
          const xx = x + dx;
          if (xx < 0 || xx >= W || !mask[yy * W + xx]) continue;
          const d = Math.hypot(dx, dy);
          if (d < best) best = d;
        }
      }
      return best;
    };
    const reach = c.outline + REACH_SLACK;
    let thick = 0;
    const dists: number[] = [];
    for (let y = 0; y < H; y++)
      for (let x = 0; x < W; x++) {
        if (!red[y * W + x]) continue;
        const d = Math.min(nearest(x, y, DIST_CAP, touched), DIST_CAP);
        dists.push(d);
        if (d > reach) thick++;
      }
    dists.sort((a, b) => a - b);
    const reachP99 = dists.length ? dists[Math.min(dists.length - 1, Math.floor(0.99 * dists.length))]! : 0;
    let gaps = 0;
    const inside = c.outline - 1;
    if (inside >= 1)
      for (let y = 0; y < H; y++)
        for (let x = 0; x < W; x++) {
          const i = y * W + x;
          if (fillMask[i] || noGlow.px[i * 4 + 3]! >= 64) continue;
          if (nearest(x, y, inside) <= inside) gaps++;
        }
    return {
      digest: fnv(all.px),
      glowOutside,
      glowRing: ringN ? Math.round((ringSum / ringN) * 10) / 10 : 0,
      thick,
      reachP99: Math.round(reachP99 * 100) / 100,
      gaps,
      runs: { h: runLengths(red, W, H, false), v: runLengths(red, W, H, true) },
      redPx,
    };
  } finally {
    off?.();
    offGlow?.();
  }
}

async function run(fontBase64: string, cases: OutlineFxCase[]): Promise<OutlineFxResult[]> {
  const bytes = Uint8Array.from(atob(fontBase64), (ch) => ch.charCodeAt(0));
  const face = new FontFace('Liberation Sans', bytes.buffer);
  await face.load();
  document.fonts.add(face);
  const glyphs = outlineFace(bytes)!;
  outlineEnv = {
    ...LEGACY_FONT_ENV,
    outlines: () => Promise.resolve(),
    outlinesSettled: () => true,
    outlineFor: (font, cp) => {
      const gid = font.includes('"Liberation Sans"') ? glyphs.glyphId(cp) : 0;
      return gid ? { face: glyphs, gid } : undefined;
    },
  };
  return cases.map(draw);
}

(window as unknown as { __outlineFx: typeof run }).__outlineFx = run;
