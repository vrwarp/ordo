import { DEFAULT_LYRIC_STYLE, type TextObject, type TextWarpPreset } from '@ordo/domain';
import { clearWarpMemo } from '../geom/textwarp.ts';
import { LEGACY_FONT_ENV } from './fonts.ts';
import * as paintModule from './paint.ts';
import { measurerFor } from './measure.ts';
import { clampTextObject, layoutRich } from './rich.ts';
import { outlineFace } from './sfnt/glyf.ts';
import type { FontEnv } from './types.ts';
import { makeWarpPainter, registerWarpPainter } from './warp.ts';

/**
 * Browser side of glow-reduced.browser.test.ts (judge-40 check gochk-2, GLOW_REDUCED_BLUR_ON): each case is drawn
 * twice through the renderer's rich-text path in Liberation Sans on a transparent OffscreenCanvas, the reduced glow
 * switch injected off (the glow blurred at full resolution, as before) and on, and the two compared. The switch is
 * injected through paint.ts's setter (`setGlowReducedBlur`); absent (before it exists) both draws are the build's.
 * A bent case registers a warp painter with the even outline on (EVEN_BENT_OUTLINE_ON) and the glyph outlines read.
 */

export type GlowReducedCase = {
  readonly preset?: TextWarpPreset;
  readonly w: number;
  readonly h: number;
  readonly text: string;
  readonly sizePx: number;
  /** Device px a logical px. */
  readonly scale: number;
  /** The outline's width (logical px); 0 for none. */
  readonly outline: number;
  readonly outlineAlpha?: number;
  /** The glow's radius (logical px). */
  readonly glow: number;
  /** Drawn with the device-pixel painter (table cells, `PaintHooks.devicePixels`). */
  readonly devicePixels?: boolean;
  /** Drawn through the warp painter's picture where it asks for one (the outputs' path), not directly. */
  readonly pictured?: boolean;
  /** Turned (degrees), as a rotated box. */
  readonly rotation?: number;
  /** The text's opacity. */
  readonly opacity?: number;
};

export type GlowReducedResult = {
  readonly digestOff: string;
  readonly digestOn: string;
  /**
   * The two draws composited over a dark and a white background, the largest channel difference a pixel, over the
   * pixels either draw touches: mean, 99th and 99.9th percentile and largest (0-255), the worse background's.
   */
  readonly mean: number;
  readonly p99: number;
  readonly p999: number;
  readonly max: number;
  /** The on draw's alpha summed over the off draw's. */
  readonly alphaRatio: number;
  /** The move (device px, quarter px steps up to 1) along x or y that best matches the on draw to the off draw. */
  readonly shift: number;
  /** Calls on the target, switch on: drawImage (the enlargement), and strokes made with a shadow (a full-res blur). */
  readonly onDrawImages: number;
  readonly onShadowStrokes: number;
  readonly offShadowStrokes: number;
};

export const MARGIN = 60;

function textObject(c: GlowReducedCase): TextObject {
  return clampTextObject({
    id: 'glow-reduced',
    type: 'text',
    box: { x: MARGIN, y: MARGIN, w: c.w, h: c.h, rotation: c.rotation ?? 0 },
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
      outline:
        c.outline > 0
          ? { width: c.outline, color: { r: 220, g: 20, b: 20, a: c.outlineAlpha ?? 1 } }
          : undefined,
      shadow: undefined,
      ...(c.glow > 0 ? { glow: { radius: c.glow, color: { r: 255, g: 210, b: 0, a: 0.8 } } } : {}),
    },
    opacity: c.opacity ?? 1,
    ...(c.preset ? { warp: { preset: c.preset } } : {}),
  } as TextObject);
}

let outlineEnv: FontEnv = LEGACY_FONT_ENV;

type Setter = (on: boolean) => () => void;
const setReduced = (paintModule as unknown as { setGlowReducedBlur?: Setter }).setGlowReducedBlur;

function fnv(px: Uint8ClampedArray): string {
  let h = 0x811c9dc5;
  for (let i = 0; i < px.length; i++) h = Math.imul(h ^ px[i]!, 0x01000193) >>> 0;
  return h.toString(16);
}

type Drawn = { px: Uint8ClampedArray; drawImages: number; shadowStrokes: number };

function drawOnce(c: GlowReducedCase, on: boolean): Drawn {
  const restore = setReduced?.(on);
  const off = c.preset
    ? registerWarpPainter(true, makeWarpPainter({ evenOutline: true } as never))
    : undefined;
  try {
    const W = Math.ceil((c.w + 2 * MARGIN) * c.scale);
    const H = Math.ceil((c.h + 2 * MARGIN) * c.scale);
    const ctx = new OffscreenCanvas(W, H).getContext('2d', { willReadFrequently: true })!;
    let drawImages = 0;
    let shadowStrokes = 0;
    // Spies on the instance (the prototype's methods still draw; the context stays a real one).
    const proto = OffscreenCanvasRenderingContext2D.prototype;
    const spy = ctx as unknown as Record<string, unknown>;
    spy.drawImage = function (this: OffscreenCanvasRenderingContext2D, ...a: unknown[]) {
      drawImages++;
      return (proto.drawImage as (...x: unknown[]) => void).apply(this, a);
    };
    for (const name of ['stroke', 'strokeText'] as const)
      spy[name] = function (this: OffscreenCanvasRenderingContext2D, ...a: unknown[]) {
        if (this.shadowBlur > 0) shadowStrokes++;
        return (proto[name] as (...x: unknown[]) => void).apply(this, a);
      };
    clearWarpMemo();
    const o = textObject(c);
    const l = layoutRich(measurerFor(ctx), o, outlineEnv);
    paintModule.paintRich(ctx, o, l, c.scale, outlineEnv, {
      pictures: c.pictured === true,
      ...(c.devicePixels ? { devicePixels: true } : {}),
    });
    return { px: ctx.getImageData(0, 0, W, H).data, drawImages, shadowStrokes };
  } finally {
    off?.();
    restore?.();
  }
}

function compare(c: GlowReducedCase): GlowReducedResult {
  // Twice each way: the first draw of a bent text reads its glyph outlines (the second draws from them).
  drawOnce(c, false);
  const a = drawOnce(c, false);
  drawOnce(c, true);
  const b = drawOnce(c, true);
  const n = a.px.length / 4;
  const diffs: number[] = [];
  let sa = 0;
  let sb = 0;
  let worstMean = 0;
  let worst: number[] = [];
  for (const bg of [
    [30, 30, 45],
    [255, 255, 255],
  ]) {
    diffs.length = 0;
    for (let i = 0; i < n; i++) {
      const aa = a.px[i * 4 + 3]!;
      const ba = b.px[i * 4 + 3]!;
      if (!aa && !ba) continue;
      let d = 0;
      for (let ch = 0; ch < 3; ch++) {
        const va = (a.px[i * 4 + ch]! * aa + bg[ch]! * (255 - aa)) / 255;
        const vb = (b.px[i * 4 + ch]! * ba + bg[ch]! * (255 - ba)) / 255;
        d = Math.max(d, Math.abs(va - vb));
      }
      diffs.push(d);
    }
    const mean = diffs.reduce((s, d) => s + d, 0) / Math.max(1, diffs.length);
    if (mean >= worstMean) {
      worstMean = mean;
      worst = [...diffs].sort((x, y) => x - y);
    }
  }
  // The shift: the vertical and the horizontal move (quarter px steps up to 1 px, bilinear) that best matches the on
  // draw's alpha to the off draw's; 0 when none matches better than none.
  const W = Math.ceil((c.w + 2 * MARGIN) * c.scale);
  const H = n / W;
  const alphaAt = (px: Uint8ClampedArray, x: number, y: number) =>
    x < 0 || y < 0 || x >= W || y >= H ? 0 : px[(y * W + x) * 4 + 3]!;
  const err = (dx: number, dy: number) => {
    let e = 0;
    const ix = Math.floor(dx);
    const iy = Math.floor(dy);
    const fx = dx - ix;
    const fy = dy - iy;
    for (let y = 0; y < H; y++)
      for (let x = 0; x < W; x++) {
        const v =
          dx !== 0
            ? (1 - fx) * alphaAt(b.px, x + ix, y) + fx * alphaAt(b.px, x + ix + 1, y)
            : (1 - fy) * alphaAt(b.px, x, y + iy) + fy * alphaAt(b.px, x, y + iy + 1);
        e += Math.abs(v - a.px[(y * W + x) * 4 + 3]!);
      }
    return e;
  };
  let shift = 0;
  for (const axis of ['x', 'y'] as const) {
    let best = err(0, 0);
    let at = 0;
    for (const s of [-1, -0.75, -0.5, -0.25, 0.25, 0.5, 0.75, 1]) {
      const e = axis === 'x' ? err(s, 0) : err(0, s);
      if (e < best) {
        best = e;
        at = s;
      }
    }
    shift = Math.max(shift, Math.abs(at));
  }
  for (let i = 0; i < n; i++) {
    sa += a.px[i * 4 + 3]!;
    sb += b.px[i * 4 + 3]!;
  }
  const at = (q: number) => worst[Math.min(worst.length - 1, Math.floor(q * worst.length))] ?? 0;
  const r2 = (v: number) => Math.round(v * 100) / 100;
  return {
    digestOff: fnv(a.px),
    digestOn: fnv(b.px),
    mean: r2(worstMean),
    p99: r2(at(0.99)),
    p999: r2(at(0.999)),
    max: r2(worst[worst.length - 1] ?? 0),
    alphaRatio: Math.round((sb / Math.max(1, sa)) * 10000) / 10000,
    shift,
    onDrawImages: b.drawImages,
    onShadowStrokes: b.shadowStrokes,
    offShadowStrokes: a.shadowStrokes,
  };
}

async function run(fontBase64: string, cases: GlowReducedCase[]): Promise<GlowReducedResult[]> {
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
  return cases.map(compare);
}

/** Debugging: the case's two drawings (off, on) as RGBA bytes in base64, with their size. */
async function pictures(
  fontBase64: string,
  c: GlowReducedCase,
): Promise<{ w: number; h: number; off: string; on: string }> {
  await run(fontBase64, []);
  const b64 = (px: Uint8ClampedArray) => {
    let s = '';
    for (let i = 0; i < px.length; i += 0x8000) s += String.fromCharCode(...px.subarray(i, i + 0x8000));
    return btoa(s);
  };
  drawOnce(c, false);
  const off = drawOnce(c, false).px;
  drawOnce(c, true);
  const on = drawOnce(c, true).px;
  return {
    w: Math.ceil((c.w + 2 * MARGIN) * c.scale),
    h: Math.ceil((c.h + 2 * MARGIN) * c.scale),
    off: b64(off),
    on: b64(on),
  };
}

const w = window as unknown as { __glowReduced: typeof run; __glowReducedPictures: typeof pictures };
w.__glowReduced = run;
w.__glowReducedPictures = pictures;
