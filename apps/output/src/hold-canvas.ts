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

/**
 * chaos-output "a GPU process crash under a Canvas 2D window" (docs/handoff-canvas2d-gpu-crash.md): the hold's picture
 * is kept a second time, as plain bytes of this process, and painted on a fresh hold canvas when the hold canvas loses
 * its context. Measured (Chromium 153, SwiftShader): a GPU process crash loses the `willReadFrequently` hold canvas too
 * (`contextlost` 15-60 ms after the crash; the browser restores it, blank, about 0.5 s later: what it holds is a drawing
 * of the render worker's copy, which lives on the GPU), so a hold raised for that crash showed a blank canvas: black
 * over a Canvas 2D window, and the first frames of a WebGPU window's hold. A canvas made after the loss keeps the bytes
 * put on it. A compile-time constant read as an injected default and tested both ways; a test never edits it.
 *
 * The bytes are read off the GPU without waiting on it (`VideoFrame.copyTo`; `getImageData` on the hold canvas waited
 * 65-100 ms on the main thread for the GPU process on SwiftShader, seconds on a loaded machine), one read at a time,
 * and only when due (each read is GPU process time): a new cue's copy HOLD_BACKUP_CUE_MS after the last read at the
 * earliest, its next copy as long after that (the first may be of a fade under way), then every HOLD_BACKUP_MIN_MS.
 */
export const HOLD_BACKUP_ON = true;

/** A new cue's copy is read this long after the last read at the earliest, and once more this long after it. */
export const HOLD_BACKUP_CUE_MS = 500;
/** While the hold shows one cue, its copy is read again this often. */
export const HOLD_BACKUP_MIN_MS = 2000;

/** The kept picture: RGBA bytes, opaque. */
export type HoldPixels = {
  readonly data: Uint8ClampedArray;
  readonly width: number;
  readonly height: number;
};

/** What reads a copy's bytes without blocking (a `VideoFrame` of the bitmap). */
export type HoldFrame = {
  copyTo(dest: Uint8ClampedArray, options: { format: 'RGBA' }): Promise<unknown>;
  close(): void;
};
type HoldSource = { readonly width: number; readonly height: number };

/** A `VideoFrame` of the copy; throws where the browser has none (then nothing is kept: a lost hold shows black). */
function videoFrameOf(b: HoldSource): HoldFrame {
  return new VideoFrame(b as ImageBitmap, { timestamp: 0 }) as unknown as HoldFrame;
}

/**
 * Whether bytes read off the GPU are a picture: an opaque frame's alpha is 255 everywhere, and a read that a dying GPU
 * answered is zeros. Sampled (16 pixels across the frame), not scanned.
 */
export function holdBytesOk(data: Uint8ClampedArray): boolean {
  const pixels = data.length >> 2;
  if (pixels === 0) return false;
  const step = Math.max(1, Math.floor(pixels / 16));
  for (let i = 0; i < pixels; i += step) if (data[i * 4 + 3] !== 255) return false;
  return true;
}

/** The hold's picture as bytes of this process: what a lost hold canvas is painted from again. */
export class HoldBackup<S extends HoldSource = ImageBitmap> {
  private pixels: HoldPixels | null = null;
  private cue = -1;
  /** When the last read was asked (ms). */
  private at = Number.NEGATIVE_INFINITY;
  /** The kept picture is its cue's first read: the next copy of that cue is read after HOLD_BACKUP_CUE_MS. */
  private first = false;
  private busy = false;
  /** Moves on at a loss: a read asked before it answers for a GPU that is gone. */
  private gen = 0;
  private readonly frameOf: (b: S) => HoldFrame;
  constructor(frameOf: (b: S) => HoldFrame = videoFrameOf) {
    this.frameOf = frameOf;
  }

  /** The kept picture (null: none yet). */
  get kept(): HoldPixels | null {
    return this.pixels;
  }
  /** The slide cue of the kept picture (-1 none). */
  get keptCue(): number {
    return this.pixels ? this.cue : -1;
  }

  /**
   * A copy was painted on the hold canvas (`cue` its slide cue, `now` in ms): read its bytes when due. The bitmap may
   * be closed right after the call (the frame made of it keeps the picture).
   */
  keep(b: S, cue: number, now: number): void {
    if (this.busy) return;
    const p = this.pixels;
    const fresh = !p || cue !== this.cue || p.width !== b.width || p.height !== b.height;
    if (now - this.at < (fresh || this.first ? HOLD_BACKUP_CUE_MS : HOLD_BACKUP_MIN_MS)) return;
    const { width, height } = b;
    if (width <= 0 || height <= 0) return;
    let frame: HoldFrame;
    try {
      frame = this.frameOf(b);
    } catch {
      return; // no VideoFrame here, or a detached bitmap: the copy kept before stays
    }
    const data = new Uint8ClampedArray(width * height * 4);
    const gen = this.gen;
    this.busy = true;
    this.at = now;
    const done = (ok: boolean): void => {
      this.busy = false;
      try {
        frame.close();
      } catch {
        // closed already
      }
      if (!ok || gen !== this.gen || !holdBytesOk(data)) return;
      this.pixels = { data, width, height };
      this.cue = cue;
      this.first = fresh;
    };
    frame.copyTo(data, { format: 'RGBA' }).then(
      () => done(true),
      () => done(false),
    );
  }

  /**
   * The hold canvas lost its context (`now` in ms): a read on its way is not kept (the GPU it asked is gone), and the
   * kept cue's next read waits HOLD_BACKUP_MIN_MS from now (the new GPU process starts cold; the kept picture is good).
   */
  lost(now: number): void {
    this.gen++;
    if (!this.pixels) return;
    this.at = now;
    this.first = false;
  }
}
