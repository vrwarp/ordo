/**
 * close-016 leak: GPU back-pressure for the Canvas 2D compositor.
 *
 * A Canvas 2D context that the browser draws on the GPU only queues the work: `draw` returns at once and the GPU
 * process runs it later. Nothing in Canvas 2D says when the GPU is done, and Chromium keeps a transferred canvas's
 * animation frames coming at the display rate whatever the GPU's backlog (measured: a worker drawing a 1920x1080
 * frame on every animation frame under SwiftShader on two CPUs had queued 21-24 s of GPU work after 10 s, its
 * `getImageData` waiting that long; GPU process memory grew without bound, ~330 MB/min, because every queued draw
 * keeps the textures and staging buffers it uses until it has run). The GPU process frees those only once the work
 * that holds them has run, so a compositor that draws faster than its GPU completes grows without bound (arm N).
 *
 * The fence: after a drawn frame, a 1x1 crop of the canvas (`createImageBitmap`, a GPU copy ordered after the frame's
 * draws) is uploaded into a WebGL2 texture on a 1x1 canvas of its own and a `fenceSync` is inserted after it. Until
 * that sync is signalled (polled with `getSyncParameter`, which never blocks), the GPU has not finished the frame,
 * and `busy()` says so: the engine then keeps the frame it shows and draws the next one when the GPU has caught up.
 * At most one frame's work is ever queued ahead of the GPU. Without WebGL2 (or after any failure, or a context loss)
 * there is no fence: `busy()` is false and every frame is drawn as before. A fence never waits longer than
 * FENCE_GIVE_UP_MS: past it the frame is drawn anyway (a fence that never signals must not freeze the screen).
 *
 * GPU_FENCE_ON: shipped on. Off (`EngineOptions.gpuFence` false, or the switch): no fence is made, as 0.15.0.
 */
export const GPU_FENCE_ON = true;

/** A fence not signalled after this long no longer holds frames back (ms of the worker's clock). */
export const FENCE_GIVE_UP_MS = 1000;

/**
 * close-016 r12: the most a frame is drawn ahead of its own time for the GPU's lag (`GpuFence.lagMs`, used by the
 * Canvas 2D compositor for crossfade weights): the engine's floor (IDLE_REDRAW_MS).
 */
export const LEAD_MAX_MS = 250;

/** close-016 r12: a signal seen this soon after the previous poll (or the mark) measures the frame's GPU time. */
const LAG_POLL_MS = 50;

/** What the fence needs of WebGL2 (a subset of `WebGL2RenderingContext`, so tests can stand one in). */
export type FenceGl = {
  readonly TEXTURE_2D: number;
  readonly RGBA: number;
  readonly UNSIGNED_BYTE: number;
  readonly SYNC_GPU_COMMANDS_COMPLETE: number;
  readonly SYNC_STATUS: number;
  readonly SIGNALED: number;
  createTexture(): unknown;
  bindTexture(target: number, t: unknown): void;
  texImage2D(
    target: number,
    level: number,
    internal: number,
    format: number,
    type: number,
    src: unknown,
  ): void;
  fenceSync(cond: number, flags: number): unknown;
  getSyncParameter(sync: unknown, pname: number): unknown;
  deleteSync(sync: unknown): void;
  flush(): void;
  isContextLost(): boolean;
};

export type FenceDeps = {
  /** A 1x1 crop of the canvas just drawn, or of `src` (`createImageBitmap(src ?? canvas, 0, 0, 1, 1)`). */
  crop(src?: ImageBitmap): Promise<{ close(): void }>;
  gl: FenceGl;
  now(): number;
};

export class GpuFence {
  private sync: unknown = null;
  /** A crop is on its way (the fence is set when it arrives). */
  private cropping = false;
  /** The oldest unsignalled mark (FENCE_GIVE_UP_MS counts from it). */
  private since = 0;
  /** close-016 r12: the newest mark, and the last poll that found the GPU busy (`lagMs`). */
  private markedAt = 0;
  private polledAt = Number.NEGATIVE_INFINITY;
  /** close-016 r12: crops on their way that a renewed mark replaced (dropped when they arrive). */
  private skip = 0;
  private dead = false;
  /** Frames held back so far; fences given up on so far. */
  held = 0;
  gaveUp = 0;
  /** 1x1 crops taken (each an ImageBitmap made and closed here; the bitmap counters of test mode see them). */
  crops = 0;
  /**
   * close-016 r12: how long the GPU last took to run a marked frame (mark to signal, ms), measured only when the
   * signal was seen by frame-by-frame polls (an idle fence polled late measures nothing); 0 before any. A frame drawn
   * now reaches the screen about this much later.
   */
  lagMs = 0;
  /**
   * close-016 r12: whether `lagMs` has been measured. Until it has, a frame is taken to reach the screen LEAD_MAX_MS
   * later (the Canvas 2D compositor's lead): a window's first GO can come before any frame's GPU time was seen.
   */
  measured = false;
  /**
   * close-016 r12: `lagMs` and `measured` for frames marked as drawing a flip or a fade (`mark`'s `fade`), the frames a
   * crossfade's lead is for. Such a frame runs far longer on the GPU than an idle redraw (new pictures, two sources
   * mixed; r12 diag, SwiftShader on two CPUs: idle 17-56 ms, flip and fade frames 120-295 ms): led by the idle lag, a
   * fade from black's flip frame was drawn near-black and stayed up for its whole GPU time after the cue was reported.
   */
  fadeLagMs = 0;
  fadeMeasured = false;
  /** close-016 r12: whether the frame fenced now (the newest mark) draws a flip or a fade. */
  private markedFade = false;

  private readonly d: FenceDeps;

  constructor(d: FenceDeps) {
    this.d = d;
    const gl = d.gl;
    gl.bindTexture(gl.TEXTURE_2D, gl.createTexture());
  }

  /** Whether the GPU is still running the last marked frame (never blocks); the engine holds this frame back. */
  busy(): boolean {
    /* @hot */
    if (!this.running()) return false;
    this.held++;
    return true;
  }

  /**
   * close-016 r12: whether the GPU is still running the last marked frame, as `busy`, for a poll that holds no frame
   * back (a frame not drawn because the canvas shows it, a GPU copy waiting for the GPU): `held` is not counted. Never
   * blocks; never true past FENCE_GIVE_UP_MS (that gives the fence up, as `busy`).
   */
  running(): boolean {
    /* @hot */
    if (this.dead || (!this.cropping && this.sync === null)) return false;
    const gl = this.d.gl;
    // close-016 r12: a lost context (a GPU process crash) never signals its sync: the GPU that ran the frame is gone, so
    // nothing is held from now on (before, frames were held until FENCE_GIVE_UP_MS after the crash).
    if (gl.isContextLost()) {
      this.fail();
      return false;
    }
    const now = this.d.now();
    if (this.sync !== null) {
      let st: unknown;
      try {
        st = gl.getSyncParameter(this.sync, gl.SYNC_STATUS);
      } catch {
        this.fail();
        return false;
      }
      if (st === gl.SIGNALED) {
        gl.deleteSync(this.sync);
        this.sync = null;
        if (now - Math.max(this.polledAt, this.markedAt) <= LAG_POLL_MS) {
          this.lagMs = now - this.markedAt;
          this.measured = true;
          if (this.markedFade) {
            this.fadeLagMs = this.lagMs;
            this.fadeMeasured = true;
          }
        }
        return false;
      }
    }
    if (now - this.since > FENCE_GIVE_UP_MS) {
      this.gaveUp++;
      this.clear();
      return false;
    }
    this.polledAt = now;
    return true;
  }

  /**
   * After a frame is drawn: fence the GPU work queued so far for it. With `src` (a bitmap another canvas of this thread
   * drew, e.g. a picture scaled on receipt): fence that canvas's work instead. While an earlier frame is still fenced a
   * mark adds nothing, unless `renew` (close-016 r12: a frame that flips, drawn whatever the GPU's state): the fence
   * then follows this frame in place of the older one (the GPU runs them in order), so the next frames wait for it and
   * at most one frame's work is queued ahead of the GPU, as before. FENCE_GIVE_UP_MS still counts from the oldest mark.
   * `fade`: the frame draws a flip or a fade (its GPU time is measured as `fadeLagMs` too).
   */
  mark(src?: ImageBitmap, renew = false, fade = false): void {
    /* @hot */
    if (this.dead) return;
    const now = this.d.now();
    if (this.cropping || this.sync !== null) {
      if (!renew) return;
      if (this.sync !== null) {
        try {
          this.d.gl.deleteSync(this.sync);
        } catch {
          // a lost context has no syncs left
        }
        this.sync = null;
      }
      if (this.cropping) this.skip++;
    } else this.since = now;
    this.cropping = true;
    this.markedAt = now;
    this.markedFade = fade;
    let p: Promise<{ close(): void }>;
    try {
      p = this.d.crop(src);
      this.crops++;
    } catch {
      this.fail();
      return;
    }
    p.then(this.onCrop, this.onCropFailed);
  }

  /** The crop arrived: upload it and set the sync after it (bound once: `mark` allocates no closure). */
  private readonly onCrop = (b: { close(): void }): void => {
    if (this.skip > 0) {
      // replaced by a renewed mark (crops of one canvas arrive in order)
      this.skip--;
      b.close();
      return;
    }
    if (!this.cropping || this.dead) {
      b.close();
      return;
    }
    this.cropping = false;
    const gl = this.d.gl;
    if (gl.isContextLost()) {
      b.close();
      this.fail();
      return;
    }
    try {
      gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, b);
      this.sync = gl.fenceSync(gl.SYNC_GPU_COMMANDS_COMPLETE, 0);
      gl.flush();
    } catch {
      this.fail();
    } finally {
      b.close();
    }
  };

  private readonly onCropFailed = (): void => {
    this.fail();
  };

  private clear(): void {
    if (this.sync !== null) {
      try {
        this.d.gl.deleteSync(this.sync);
      } catch {
        // a lost context has no syncs left
      }
    }
    this.sync = null;
    this.cropping = false;
  }

  /** Any failure ends the fence for good: frames are drawn as without one. */
  private fail(): void {
    this.clear();
    this.dead = true;
  }

  get alive(): boolean {
    return !this.dead;
  }
}

/** A fence for `canvas` on this thread, or null where WebGL2 on an OffscreenCanvas is not available. */
export function makeGpuFence(
  canvas: OffscreenCanvas,
  now: () => number = () => performance.now(),
): GpuFence | null {
  try {
    if (typeof OffscreenCanvas !== 'function' || typeof createImageBitmap !== 'function') return null;
    const gl = new OffscreenCanvas(1, 1).getContext('webgl2', {
      alpha: true,
      antialias: false,
      depth: false,
      stencil: false,
      preserveDrawingBuffer: false,
    }) as unknown as FenceGl | null;
    if (!gl) return null;
    return new GpuFence({ gl, now, crop: (src) => createImageBitmap(src ?? canvas, 0, 0, 1, 1) });
  } catch {
    return null;
  }
}
