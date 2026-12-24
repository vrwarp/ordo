import type { Ctx2D } from './ctx.ts';

/*
 * A picture's brightness and contrast (`ImageObject.adjust`). Every channel goes through one straight line,
 * out = m * (in - 0.5) + 0.5 + brightness, drawn with blend modes: WebKit has no `ctx.filter`, and reading the pixels
 * back would cost a full-frame picture tens of milliseconds more. A colour burn and a dodge stretch what the line
 * cuts off at black and white; a flat grey over it squeezes the rest.
 */

export type PictureAdjust = { brightness: number; contrast: number };

/** The line's ends: the input that gives black and white (`a`, `b`), and what black and white give (`lo`, `hi`). */
export function adjustLine(v: PictureAdjust): { a: number; b: number; lo: number; hi: number } {
  const m = v.contrast >= 0 ? 1 + 3 * v.contrast : 1 + v.contrast;
  const c = 0.5 - 0.5 * m + v.brightness;
  const cut = (x: number) => Math.min(1, Math.max(0, x));
  return { a: m ? cut(-c / m) : 0, b: m ? cut((1 - c) / m) : 1, lo: cut(c), hi: cut(m + c) };
}

const grey = (v: number, alpha = 1) => `rgba(${v * 255}, ${v * 255}, ${v * 255}, ${alpha})`;

function blend(c: Ctx2D, w: number, h: number, v: PictureAdjust): void {
  const { a, b, lo, hi } = adjustLine(v);
  const fill = (op: GlobalCompositeOperation, style: string) => {
    c.globalCompositeOperation = op;
    c.fillStyle = style;
    c.fillRect(0, 0, w, h);
  };
  if (hi - lo < 0.002) {
    fill('source-over', grey((lo + hi) / 2));
    return;
  }
  if (a > 0) fill('color-burn', grey(1 - a));
  const top = (b - a) / (1 - a);
  if (top < 1) fill('color-dodge', grey(1 - top));
  const over = 1 - (hi - lo);
  if (over > 0.002) fill('source-over', grey(lo / over, over));
}

/** Adjusts rows `y` to `y + rows` of `into`, `width` px wide, keeping their transparency. */
export function adjustPixels(into: Ctx2D, width: number, y: number, rows: number, v: PictureAdjust): void {
  if (typeof OffscreenCanvas === 'undefined' || !('canvas' in into)) return;
  const layer = new OffscreenCanvas(width, rows).getContext('2d', { willReadFrequently: true });
  const src = into.canvas as OffscreenCanvas;
  if (!layer) return;
  layer.drawImage(src, 0, -y);
  blend(layer, width, rows, v);
  layer.globalCompositeOperation = 'destination-in';
  layer.drawImage(src, 0, -y);
  into.save();
  into.setTransform(1, 0, 0, 1, 0, 0);
  into.clearRect(0, y, width, rows);
  into.drawImage(layer.canvas, 0, y);
  into.restore();
}

/** The most pixels an adjusted copy of a source holds: past them the copy is smaller than the source. */
const MAX_COPY_PIXELS = 4_000_000;
const copies = new WeakMap<object, { key: string; canvas: OffscreenCanvas }>();

/**
 * A picture drawn from its source (the editor's canvas, a turned picture), adjusted: a copy kept as long as the source
 * is. A still picture only: a playing clip's frames are drawn as they are.
 */
export function adjustedSource<T extends object>(img: T, w: number, h: number, v: PictureAdjust): T {
  if (typeof OffscreenCanvas === 'undefined' || !(w >= 1 && h >= 1) || 'videoWidth' in img) return img;
  const key = `${v.brightness} ${v.contrast}`;
  const hit = copies.get(img);
  if (hit?.key === key) return hit.canvas as unknown as T;
  const k = Math.min(1, Math.sqrt(MAX_COPY_PIXELS / (w * h)));
  const cw = Math.max(1, Math.round(w * k));
  const ch = Math.max(1, Math.round(h * k));
  const canvas = new OffscreenCanvas(cw, ch);
  const c = canvas.getContext('2d', { willReadFrequently: true });
  if (!c) return img;
  c.imageSmoothingQuality = 'medium';
  c.drawImage(img as unknown as CanvasImageSource, 0, 0, cw, ch);
  adjustPixels(c, cw, 0, ch, v);
  copies.set(img, { key, canvas });
  return canvas as unknown as T;
}
