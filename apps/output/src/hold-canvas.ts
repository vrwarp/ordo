/**
 * d/svc deepen1 (0.16.0, chaos-output 8b): the hold canvas is CPU-backed. The hold is the main thread's copy of the
 * last frame, shown while the render worker or its GPU device is gone. 0.15.0 asked a plain opaque 2D context, which
 * Chromium backs with the GPU: a GPU process crash lost its pixels (contextlost, a blank canvas) just as the hold went
 * up over the lost WebGPU canvas, and the screen went black. On: the context is asked with `willReadFrequently` (as
 * the asset worker's shared surface and the stand-in canvas are), so the copy lives in this process's memory. A
 * compile-time constant read as an injected default and tested both ways; a test never edits it.
 */
export const HOLD_CPU_CANVAS_ON = true;

/** The hold canvas's opaque 2D context. */
export function holdContext(
  canvas: HTMLCanvasElement,
  on: boolean = HOLD_CPU_CANVAS_ON,
): CanvasRenderingContext2D | null {
  return canvas.getContext('2d', on ? { alpha: false, willReadFrequently: true } : { alpha: false });
}
