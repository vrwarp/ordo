import { SRC_BITMAP, type StackContent, compositeScale, drawnPx } from './stacks.ts';

/** A bitmap the scaler reads and the receiver closes (an ImageBitmap; fakes in the unit tests). */
export type ScaledBitmap = { readonly width: number; readonly height: number; close(): void };

/** Draw `b` stretched to `w` x `h` and return the result as a new bitmap (`b` is left open). */
export type Scaler<B extends ScaledBitmap> = (b: B, w: number, h: number) => B;

/**
 * O28 (Q158; replaces Q106 and Q110.c for the upscale): a B1 picture or stand-in narrower than the window (a 1920
 * bitmap on a 3840 window, `StackContent.scale` above 1) is scaled to its drawn size ONCE, when the render worker
 * receives it, and offered at scale 1, so no compositor stretches it on every frame of its fade and while it shows
 * (on Canvas 2D a 2x bilinear `drawImage` of the whole frame each frame: whole frames late at 3840 on 2 CPUs, arms J
 * and K). The drawn size is `drawnPx` of the stated scale, the rect both compositors drew it at before. The received
 * bitmap is closed as soon as the scaled one is made, so a held picture costs one window-sized bitmap (about 33 MB at
 * 3840x2160), counted in the Q114 budget (arm N at 3840).
 *
 * The output's size is fixed for a page's life (Q105.a, `?res=`): a new size is a new page and a new render worker,
 * which receives every picture again and scales it for that size. Content at scale 1, of another kind, or without a
 * bitmap is returned as it is. The scaler may throw (a canvas that cannot be made): the content is then offered as it
 * came, at its stated scale (the compositors still upscale it, as before O28), never dropped.
 */
export function prescaleContent<B extends ScaledBitmap>(
  c: StackContent<B>,
  scaler: Scaler<B>,
): StackContent<B> {
  const b = c.bitmap;
  const s = compositeScale(c.scale);
  if (c.kind !== SRC_BITMAP || !b || s === 1) return c;
  let scaled: B;
  try {
    scaled = scaler(b, drawnPx(b.width, s), drawnPx(b.height, s));
  } catch {
    return c;
  }
  b.close();
  const { scale: _drop, ...rest } = c;
  return { ...rest, bitmap: scaled };
}

/** The 2D context calls a scaler makes (an OffscreenCanvasRenderingContext2D; a recording fake in the unit tests). */
type ScaleContext = {
  imageSmoothingEnabled: boolean;
  imageSmoothingQuality: ImageSmoothingQuality;
  globalAlpha: number;
  globalCompositeOperation: GlobalCompositeOperation;
  drawImage(b: unknown, x: number, y: number, w: number, h: number): void;
};

/** The canvas a scaler draws on (an OffscreenCanvas; a fake in the unit tests). */
export type ScaleCanvas<B> = {
  width: number;
  height: number;
  getContext(kind: '2d'): unknown;
  transferToImageBitmap(): B;
};

/**
 * A scaler on one reused canvas: the bitmap is drawn stretched with the compositors' smoothing (bilinear, 'low', as
 * canvas2d.ts `bilinear` and the WebGPU linear sampler), so the scaled picture looks as the per-frame upscale did;
 * `transferToImageBitmap` hands the pixels over and leaves the canvas blank (transparent) for the next one, so the draw
 * needs no clear. Never 'high', never
 * nearest.
 */
export function canvasScaler<B extends ScaledBitmap>(
  make: (w: number, h: number) => ScaleCanvas<B>,
): Scaler<B> {
  let canvas: ScaleCanvas<B> | null = null;
  return (b, w, h) => {
    if (!canvas) canvas = make(w, h);
    if (canvas.width !== w || canvas.height !== h) {
      canvas.width = w;
      canvas.height = h;
    }
    const ctx = canvas.getContext('2d') as ScaleContext | null;
    if (!ctx) throw new Error('2D context unavailable');
    // Set on every call: a canvas resize resets the context's state.
    ctx.imageSmoothingEnabled = true;
    ctx.imageSmoothingQuality = 'low';
    ctx.globalAlpha = 1;
    ctx.globalCompositeOperation = 'source-over';
    ctx.drawImage(b, 0, 0, w, h);
    return canvas.transferToImageBitmap();
  };
}
