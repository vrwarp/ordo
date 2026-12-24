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
 * 65-100 ms on the main thread for the GPU process on SwiftShader, seconds on a loaded machine). A read is GPU process
 * time all the same, and a GO's flip that meets one comes late (units-live "a GO to a slide not prepared" failed 5 of 5
 * with a read at every new cue, 1 of 5 without the backup, as before it). So a cue's picture is read once, and only
 * after the hold has shown that cue for HOLD_BACKUP_SETTLE_MS (its fade is over, and GOs in quick succession read
 * nothing); a hold lost before that is painted from the cue before it (`keptCue` says which), black with none.
 */
export const HOLD_BACKUP_ON = true;

/** A cue's copy is read once the hold has shown that cue this long. */
export const HOLD_BACKUP_SETTLE_MS = 1000;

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

type Pending = { frame: HoldFrame; width: number; height: number; cue: number; since: number };

/** The hold's picture as bytes of this process: what a lost hold canvas is painted from again. */
export class HoldBackup<S extends HoldSource = ImageBitmap> {
  private pixels: HoldPixels | null = null;
  private cue = -1;
  /** The newest copy of a cue not read yet, and since when the hold shows that cue. */
  private pending: Pending | null = null;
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
   * A copy was painted on the hold canvas (`cue` its slide cue, `now` in ms). Nothing is read here: the newest copy of
   * a cue whose picture is not kept waits for `flush`. The bitmap may be closed right after the call (the frame made of
   * it keeps the picture).
   */
  keep(b: S, cue: number, now: number): void {
    const { width, height } = b;
    const p = this.pixels;
    if (p && cue === this.cue && p.width === width && p.height === height) {
      // The hold shows the kept cue (again): nothing to read.
      this.drop();
      return;
    }
    if (width <= 0 || height <= 0) return;
    let frame: HoldFrame;
    try {
      frame = this.frameOf(b);
    } catch {
      return; // no VideoFrame here, or a detached bitmap: the picture kept before stays
    }
    const w = this.pending;
    const since = w && w.cue === cue && w.width === width && w.height === height ? w.since : now;
    this.drop();
    this.pending = { frame, width, height, cue, since };
  }

  /** Called often (`now` in ms): read the waiting copy once the hold has shown its cue for HOLD_BACKUP_SETTLE_MS. */
  flush(now: number): void {
    const w = this.pending;
    if (!w || this.busy || now - w.since < HOLD_BACKUP_SETTLE_MS) return;
    this.pending = null;
    const data = new Uint8ClampedArray(w.width * w.height * 4);
    const gen = this.gen;
    this.busy = true;
    const done = (ok: boolean): void => {
      this.busy = false;
      close(w.frame);
      if (!ok || gen !== this.gen || !holdBytesOk(data)) return;
      this.pixels = { data, width: w.width, height: w.height };
      this.cue = w.cue;
    };
    w.frame.copyTo(data, { format: 'RGBA' }).then(
      () => done(true),
      () => done(false),
    );
  }

  /**
   * The hold canvas lost its context: a read on its way is not kept and the waiting copy is let go (the GPU they are
   * on is gone).
   */
  lost(): void {
    this.gen++;
    this.drop();
  }

  private drop(): void {
    if (this.pending) close(this.pending.frame);
    this.pending = null;
  }
}

function close(frame: HoldFrame): void {
  try {
    frame.close();
  } catch {
    // closed already
  }
}
