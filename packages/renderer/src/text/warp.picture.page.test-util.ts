import { DEFAULT_LYRIC_STYLE, type TextObject, type TextWarpPreset } from '@ordo/domain';
import { richTextReach } from '../sprite.ts';
import { spriteCache } from '../spritecache.ts';
import { LEGACY_FONT_ENV } from './fonts.ts';
import { drawRichText } from './rich.ts';
import { lastWarpPicture, warpPicturesMade } from './pictures.ts';
import './warp.ts';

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
      ...(c.effects
        ? {
            outline: { width: 3, color: { r: 20, g: 20, b: 90, a: 1 } },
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
        : { outline: undefined, shadow: undefined }),
    },
    opacity: 1,
    warp: { preset: c.preset },
  } as TextObject;
}

function drawOnce(
  c: PictureCase,
  at?: { x: number; y: number; w: number; h: number },
): { w: number; data: Uint8ClampedArray } {
  const w = at?.w ?? c.canvas.w;
  const h = at?.h ?? c.canvas.h;
  const canvas = new OffscreenCanvas(w, h);
  const ctx = canvas.getContext('2d', { willReadFrequently: true })!;
  if (at) ctx.translate(-at.x, -at.y);
  drawRichText(ctx, textObject(c), c.scale, LEGACY_FONT_ENV);
  return { w, data: ctx.getImageData(0, 0, w, h).data };
}

/** The premultiplied channels of pixel `i` (index of its red byte). */
function pm(d: Uint8ClampedArray, i: number): [number, number, number, number] {
  const a = d[i + 3]!;
  return [(d[i]! * a) / 255, (d[i + 1]! * a) / 255, (d[i + 2]! * a) / 255, a];
}

function run(c: PictureCase): PictureResult {
  spriteCache.clear('warp');
  const made0 = warpPicturesMade();
  const first = drawOnce(c);
  const second = drawOnce(c);
  const third = drawOnce(c);
  const made = warpPicturesMade() - made0;
  const r = made ? lastWarpPicture()! : { x0: 0, y0: 0, x1: c.canvas.w, y1: c.canvas.h };
  const made3 = warpPicturesMade();
  drawOnce(c, { x: 37, y: 11, w: c.canvas.w - 37, h: c.canvas.h - 11 });
  const shifted = warpPicturesMade() - made3;
  spriteCache.clear('warp');
  const own = drawOnce(c, { x: r.x0, y: r.y0, w: r.x1 - r.x0, h: r.y1 - r.y0 });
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
  return cases.map(run);
}

(window as unknown as { __warpPictures: typeof pictures }).__warpPictures = pictures;
