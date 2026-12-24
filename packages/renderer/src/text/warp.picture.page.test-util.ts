import { DEFAULT_LYRIC_STYLE, type TextObject, type TextWarpPreset } from '@ordo/domain';
import { richTextReach } from '../sprite.ts';
import { spriteCache } from '../spritecache.ts';
import { installFontEnv, LEGACY_FONT_ENV } from './fonts.ts';
import { drawRichText } from './rich.ts';
import { drawWithoutMakingPictures, lastWarpPicture, warpPicturesMade } from './pictures.ts';
import { outlineFace } from './sfnt/glyf.ts';
import type { FontEnv } from './types.ts';
import { makeWarpPainter, registerWarpPainter } from './warp.ts';

/**
 * Browser side of warp.picture.browser.test.ts: each case draws one warped text object on fresh canvases through the
 * renderer's rich-text path: the first draw paints it directly (and marks it), the second makes its picture
 * (`WARP_PAINTER.picture`) and copies it, the third copies it; then, every mark forgotten, it is drawn directly on a
 * canvas the size of the picture under the picture's own translation (what painting the picture is). Reports whether
 * a picture was made, the first draw's ink outside the picture's rect, and the largest differences (premultiplied
 * channels, 0-255) of the second and third draws, inside the rect, from that direct draw, and of the second from the
 * first: the pixels where they differ by more than a quarter of full scale.
 */

export type PictureCase = {
  readonly preset: TextWarpPreset;
  readonly text: string;
  readonly sizePx: number;
  /** Box on the canvas (logical px = device px at scale 1, or scaled by `scale`). */
  readonly box: { x: number; y: number; w: number; h: number; rotation?: number };
  readonly scale: number;
  readonly canvas: { w: number; h: number };
  /** Outline, shadow, glow and a gradient fill. */
  readonly effects?: boolean;
  /** The outline's width (with `effects`, default 3; without, an outline alone when given). */
  readonly outlineWidth?: number;
  /** Letter spacing (px) of the whole text. */
  readonly spacing?: number;
};

export type PictureResult = {
  readonly made: number;
  /** Pixels of the first draw with ink outside the picture's rect. */
  readonly cut: number;
  readonly inked: number;
  /** Largest premultiplied channel difference, second and third draws against the direct draw of the picture. */
  readonly second: number;
  readonly third: number;
  /** Pixels where the second draw differs from the first by more than 64 (premultiplied). */
  readonly moved: number;
  /** Pictures made by a draw on a canvas moved by whole pixels (37, 11) after the third: 0, the picture is found. */
  readonly shifted: number;
  /** Pixels of the first draw with ink outside the object's reach (`richTextReach`, at the draw's scale). */
  readonly outsideReach: number;
  /** Whether the reach is finite (not the whole frame). */
  readonly finite: boolean;
};

function textObject(c: PictureCase): TextObject {
  return {
    id: 'warp-picture',
    type: 'text',
    box: { rotation: 0, ...c.box },
    text: c.text,
    style: {
      ...DEFAULT_LYRIC_STYLE,
      fontFamily: 'Liberation Sans',
      fontWeight: 400,
      fontSizePx: c.sizePx,
      color: { r: 240, g: 200, b: 40, a: 1 },
      align: 'center',
      valign: 'middle',
      lineHeight: 1,
      padding: 0,
      insets: { l: 0, t: 0, r: 0, b: 0 },
      wrap: false,
      ...(c.spacing ? { letterSpacing: c.spacing } : {}),
      ...(c.effects
        ? {
            outline: { width: c.outlineWidth ?? 3, color: { r: 20, g: 20, b: 90, a: 1 } },
            shadow: { dx: 9, dy: 12, blur: 14, color: { r: 0, g: 0, b: 0, a: 0.7 } },
            glow: { radius: 10, color: { r: 255, g: 80, b: 80, a: 0.6 } },
            paint: {
              kind: 'linear' as const,
              angle: 30,
              stops: [
                { at: 0, color: { r: 255, g: 0, b: 0, a: 1 } },
                { at: 1, color: { r: 0, g: 0, b: 255, a: 1 } },
              ],
            },
          }
        : c.outlineWidth !== undefined
          ? { outline: { width: c.outlineWidth, color: { r: 20, g: 20, b: 90, a: 1 } }, shadow: undefined }
          : { outline: undefined, shadow: undefined }),
    },
    opacity: 1,
    warp: { preset: c.preset },
  } as TextObject;
}

function drawOnce(
  c: PictureCase,
  at?: { x: number; y: number; w: number; h: number },
  env: FontEnv = LEGACY_FONT_ENV,
): { w: number; data: Uint8ClampedArray } {
  const w = at?.w ?? c.canvas.w;
  const h = at?.h ?? c.canvas.h;
  const canvas = new OffscreenCanvas(w, h);
  const ctx = canvas.getContext('2d', { willReadFrequently: true })!;
  if (at) ctx.translate(-at.x, -at.y);
  drawRichText(ctx, textObject(c), c.scale, env);
  return { w, data: ctx.getImageData(0, 0, w, h).data };
}

/** The premultiplied channels of pixel `i` (index of its red byte). */
function pm(d: Uint8ClampedArray, i: number): [number, number, number, number] {
  const a = d[i + 3]!;
  return [(d[i]! * a) / 255, (d[i + 1]! * a) / 255, (d[i + 2]! * a) / 255, a];
}

function run(c: PictureCase, env: FontEnv = LEGACY_FONT_ENV): PictureResult {
  spriteCache.clear('warp');
  const made0 = warpPicturesMade();
  const first = drawOnce(c, undefined, env);
  const second = drawOnce(c, undefined, env);
  const third = drawOnce(c, undefined, env);
  const made = warpPicturesMade() - made0;
  const r = made ? lastWarpPicture()! : { x0: 0, y0: 0, x1: c.canvas.w, y1: c.canvas.h };
  const made3 = warpPicturesMade();
  drawOnce(c, { x: 37, y: 11, w: c.canvas.w - 37, h: c.canvas.h - 11 }, env);
  const shifted = warpPicturesMade() - made3;
  spriteCache.clear('warp');
  const own = drawOnce(c, { x: r.x0, y: r.y0, w: r.x1 - r.x0, h: r.y1 - r.y0 }, env);
  const reach = richTextReach(new OffscreenCanvas(1, 1).getContext('2d')!, textObject(c));
  const k = c.scale;
  const rr = reach
    ? {
        x0: Math.floor(reach.x * k),
        y0: Math.floor(reach.y * k),
        x1: Math.ceil((reach.x + reach.w) * k),
        y1: Math.ceil((reach.y + reach.h) * k),
      }
    : { x0: -Infinity, y0: -Infinity, x1: Infinity, y1: Infinity };
  let outsideReach = 0;
  let cut = 0;
  let inked = 0;
  let worst2 = 0;
  let worst3 = 0;
  let moved = 0;
  const W = c.canvas.w;
  for (let i = 0; i < first.data.length; i += 4) {
    const x = (i / 4) % W;
    const y = Math.floor(i / 4 / W);
    const inside = x >= r.x0 && x < r.x1 && y >= r.y0 && y < r.y1;
    const f = pm(first.data, i);
    const s2 = pm(second.data, i);
    if (f[3] > 0) {
      inked++;
      if (!inside) cut++;
      if (x < rr.x0 || x >= rr.x1 || y < rr.y0 || y >= rr.y1) outsideReach++;
    }
    if (Math.max(...f.map((v, k) => Math.abs(v - s2[k]!))) > 64) moved++;
    if (!inside) continue;
    const j = ((y - r.y0) * own.w + (x - r.x0)) * 4;
    const o = pm(own.data, j);
    const s3 = pm(third.data, i);
    for (let k = 0; k < 4; k++) {
      worst2 = Math.max(worst2, Math.abs(o[k]! - s2[k]!));
      worst3 = Math.max(worst3, Math.abs(o[k]! - s3[k]!));
    }
  }
  const round = (v: number) => Math.round(v * 100) / 100;
  return {
    made,
    cut,
    inked,
    second: round(worst2),
    third: round(worst3),
    moved,
    shifted,
    outsideReach,
    finite: !!reach,
  };
}

async function pictures(fontBase64: string, cases: PictureCase[]): Promise<PictureResult[]> {
  const bytes = Uint8Array.from(atob(fontBase64), (ch) => ch.charCodeAt(0));
  const face = new FontFace('Liberation Sans', bytes.buffer);
  await face.load();
  document.fonts.add(face);
  return cases.map((c) => run(c));
}

/**
 * Judge-pilot fix 1 (0.16.0): `pictures` with the glyph outline painter (`makeWarpPainter({ outline: true })`, C3 X2,
 * `WARP_OUTLINE_ON`) in a font environment whose Liberation Sans outlines are in (installed, so the reach is bounded in
 * it too): the bent outline pass is a stroked path, which the picture's rect and the reach must hold.
 */
async function outlinePictures(fontBase64: string, cases: PictureCase[]): Promise<PictureResult[]> {
  const bytes = Uint8Array.from(atob(fontBase64), (ch) => ch.charCodeAt(0));
  const face = new FontFace('Liberation Sans', bytes.buffer);
  await face.load();
  document.fonts.add(face);
  const glyphs = outlineFace(bytes)!;
  const env: FontEnv = {
    ...LEGACY_FONT_ENV,
    outlines: () => Promise.resolve(),
    outlinesSettled: () => true,
    outlineFor: (font, cp) => {
      const gid = font.includes('"Liberation Sans"') ? glyphs.glyphId(cp) : 0;
      return gid ? { face: glyphs, gid } : undefined;
    },
  };
  const off = registerWarpPainter(true, makeWarpPainter({ outline: true }));
  installFontEnv(env);
  try {
    return cases.map((c) => run(c, env));
  } finally {
    installFontEnv(LEGACY_FONT_ENV);
    off();
    spriteCache.clear('warp');
  }
}

/**
 * C3 X2b (spec-X test 9): what the outline painter's picture key (`GlyphPainter.variant`) keeps apart. The object is
 * drawn with `makeWarpPainter({ outline: true })` in an environment whose glyph outlines are not settled yet (drawn in
 * slices): three draws make and copy its picture. Then its outlines settle, and it is drawn twice more (the second of
 * which would copy a picture). Reported: pictures made before and after the outlines settled, and the pixels (premultiplied
 * difference above a quarter) by which the last draw differs from a direct outline draw, and the direct sliced draw
 * from the direct outline draw (that the two ways do differ).
 */
export type VariantResult = {
  readonly madeSliced: number;
  readonly madeOutlined: number;
  readonly lastVsOutlined: number;
  readonly slicedVsOutlined: number;
  readonly inked: number;
};

function differ(a: Uint8ClampedArray, b: Uint8ClampedArray): number {
  let n = 0;
  for (let i = 0; i < a.length; i += 4) {
    const p = pm(a, i);
    const q = pm(b, i);
    if (Math.max(...p.map((v, k) => Math.abs(v - q[k]!))) > 64) n++;
  }
  return n;
}

async function variant(fontBase64: string, c: PictureCase): Promise<VariantResult> {
  const bytes = Uint8Array.from(atob(fontBase64), (ch) => ch.charCodeAt(0));
  const face = new FontFace('Liberation Sans', bytes.buffer);
  await face.load();
  document.fonts.add(face);
  const glyphs = outlineFace(bytes)!;
  let settled = false;
  const env: FontEnv = {
    ...LEGACY_FONT_ENV,
    outlines: () => Promise.resolve(),
    outlinesSettled: () => settled,
    outlineFor: (font, cp) => {
      const gid = settled && font.includes('"Liberation Sans"') ? glyphs.glyphId(cp) : 0;
      return gid ? { face: glyphs, gid } : undefined;
    },
  };
  const off = registerWarpPainter(true, makeWarpPainter({ outline: true }));
  try {
    spriteCache.clear('warp');
    const direct = () => {
      spriteCache.clear('warp');
      return drawWithoutMakingPictures(() => drawOnce(c, undefined, env));
    };
    const sliced = direct();
    const m0 = warpPicturesMade();
    for (let i = 0; i < 3; i++) drawOnce(c, undefined, env);
    const madeSliced = warpPicturesMade() - m0;
    settled = true;
    const m1 = warpPicturesMade();
    drawOnce(c, undefined, env);
    const last = drawOnce(c, undefined, env);
    const madeOutlined = warpPicturesMade() - m1;
    const outlined = direct();
    let inked = 0;
    for (let i = 3; i < outlined.data.length; i += 4) if (outlined.data[i]! > 0) inked++;
    return {
      madeSliced,
      madeOutlined,
      lastVsOutlined: differ(last.data, outlined.data),
      slicedVsOutlined: differ(sliced.data, outlined.data),
      inked,
    };
  } finally {
    off();
    spriteCache.clear('warp');
  }
}

(window as unknown as { __warpPictures: typeof pictures }).__warpPictures = pictures;
(window as unknown as { __warpVariant: typeof variant }).__warpVariant = variant;
(window as unknown as { __warpOutlinePictures: typeof outlinePictures }).__warpOutlinePictures =
  outlinePictures;
