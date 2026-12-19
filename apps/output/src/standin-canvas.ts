import type { DrawingSwitches } from '@ordo/renderer';

/**
 * d/svc item 3 (0.16.0 track SS): the B1/G stand-in is drawn on a CPU-backed canvas. 0.15.0 asked its own canvas
 * for a plain `getContext('2d')`, which Chromium backs with the GPU (an accelerated OffscreenCanvas): its
 * FinalizeFrame waited 10-24 ms wall on the GPU for 1-2 ms CPU, and CI's 191.7 ms asset-thread stall began at the
 * stand-in's jobend beat (pr69). The shared surface is CPU-backed already (`willReadFrequently`: an accelerated
 * canvas's bitmaps live in the worker's GPU context and turn black when the worker dies). On: the stand-in's
 * context is asked the same way; the transfer (`transferToImageBitmap`) is unchanged. A compile-time constant read
 * as an injected default and tested both ways; a test never edits it. Per window, `?standin=gpu` keeps 0.15.0's
 * context (switches.ts). The canvas is made once per worker, so the choice is made at the first stand-in.
 */
export const STANDIN_CPU_CANVAS_ON = true;

/** The options the stand-in's `getContext('2d', …)` is asked with: undefined is 0.15.0's plain context. */
export function standInContextOptions(
  drawing: Pick<DrawingSwitches, 'standin'>,
  on: boolean = STANDIN_CPU_CANVAS_ON,
): CanvasRenderingContext2DSettings | undefined {
  return on && drawing.standin !== 'gpu' ? { willReadFrequently: true } : undefined;
}

/** The stand-in canvas's 2D context, asked with `standInContextOptions`. */
export function standInContext(
  canvas: OffscreenCanvas,
  drawing: Pick<DrawingSwitches, 'standin'>,
  on: boolean = STANDIN_CPU_CANVAS_ON,
): OffscreenCanvasRenderingContext2D | null {
  return canvas.getContext('2d', standInContextOptions(drawing, on));
}
