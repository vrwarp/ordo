/** The canvas its jobs share, used in one draw turn at a time. */
import type { GlyphCoverage } from '@ordo/renderer';
import { coverage } from './fonts.ts';

let canvas: OffscreenCanvas | null = null;
let ctx: OffscreenCanvasRenderingContext2D | null = null;
/**
 * The shared canvas's one-turn rule (O1): `canvas` is used only inside a draw turn (`drawTurn`, the
 * 'draw' slice of `run`), and a draw turn ends with nothing left on it (taken, or shrunk to 1x1 to measure), so no
 * other job's draw can land on a half-drawn picture between two turns. A breach is counted (`done.canvasOutsideTurn`;
 * expected never), not thrown: the picture it makes may still be whole.
 */
let drawTurn = false;
export let canvasOutsideTurn = 0;

/** Run `fn` as the draw turn of the shared canvas, checking that it leaves no picture on it. */
export function inDrawTurn<T>(fn: () => T): T {
  drawTurn = true;
  try {
    return fn();
  } finally {
    drawTurn = false;
    if (canvas && !fresh && canvas.width * canvas.height > 1) noteOutsideTurn();
  }
}

function noteOutsideTurn(): void {
  if (canvasOutsideTurn++ === 0) console.error('[ordo asset] the shared canvas was used outside a draw turn');
}
/** The surface was just taken (`take`): it is transparent, and needs no clear before the next draw. */
let fresh = false;

/** d/svc 5: the scratch context the chart warmers measure text on (CPU-backed, never the shared surface). */
let chartScratchCtx: OffscreenCanvasRenderingContext2D | null | undefined;
export const chartScratch = () =>
  (chartScratchCtx ??= new OffscreenCanvas(1, 1).getContext('2d', { willReadFrequently: true }));

/**
 * The surface's context, to measure text with before the surface is sized: the layouts it memoises are
 * reused by the draw, which runs on the same context. The surface is 1x1 meanwhile: after a transfer, the
 * first use of a context allocates and clears a new backing of the canvas's size (9 ms at 4K, measured by
 * bench/sprites.ts), which a sprite must not pay for the whole frame.
 */
function measuring(): OffscreenCanvasRenderingContext2D {
  if (!drawTurn) noteOutsideTurn();
  if (!canvas) {
    // A software-backed surface: bitmaps from an accelerated canvas live in this worker's GPU context
    // and turn black on screen the moment this worker dies (found by the chaos e2e). CPU-backed bitmaps
    // belong to whoever holds them, so the render worker keeps its picture through an asset restart.
    canvas = new OffscreenCanvas(1, 1);
    ctx = canvas.getContext('2d', { willReadFrequently: true });
    if (ctx) coverage.instrument(ctx);
    fresh = true;
  }
  if (!ctx) throw new Error('2D context unavailable in the asset worker');
  return ctx;
}

/** `measuring()` with the surface shrunk to 1x1 first (between draws). */
export function measure(): OffscreenCanvasRenderingContext2D {
  const c = measuring();
  if (canvas!.width !== 1 || canvas!.height !== 1) {
    canvas!.width = 1;
    canvas!.height = 1;
    fresh = true;
  }
  return c;
}

/**
 * The surface at `w` x `h` (the frame, or a tight sprite's rect), clear and untransformed. Resizing clears
 * it; so does a transfer (`take`). A surface whose picture was just taken is transparent already, and
 * clearing it again cost 0.2 ms at 1080p and 1.1 ms at 4K (Chromium 153, software), so it is not cleared.
 */
export function surface(w: number, h: number): OffscreenCanvasRenderingContext2D {
  const c = measuring();
  if (canvas!.width !== w || canvas!.height !== h) {
    canvas!.width = w;
    canvas!.height = h;
    fresh = true;
  }
  c.setTransform(1, 0, 0, 1, 0, 0);
  if (!fresh) c.clearRect(0, 0, w, h);
  fresh = false;
  return c;
}

/** The surface's picture; the surface is left transparent for the next draw. */
export function take(): ImageBitmap {
  const b = canvas!.transferToImageBitmap();
  fresh = true;
  return b;
}

/**
 * A job's synchronous draw, from measuring its reach to the picture taken (the draw calls are rastered by
 * `transferToImageBitmap`): its time on the worker's thread, which health reports as `rasterMs`
 * (design/27 §13), and the text it drew, for `coverage`.
 */
export type DrawTiming = { ms: number; text: ReturnType<GlyphCoverage['end']> | null };

export function timed<T>(d: DrawTiming, fn: () => T): T {
  const t = performance.now();
  coverage.begin();
  try {
    return fn();
  } finally {
    d.text = coverage.end();
    d.ms += performance.now() - t;
  }
}
