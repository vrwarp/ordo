import type { Rgba } from '@ordo/domain';
import { Canvas2DCompositor, type GpuAssist } from './canvas2d.ts';
import {
  type Compositor,
  type FrameInputs,
  type GpuAssistCounts,
  MAX_VIDEO_SLOTS,
  type VideoFrames,
} from './compositor.ts';
import { FrameRing } from './frame-ring.ts';
import { GPU_FENCE_ON, type GpuFence, makeGpuFence } from './gpu-fence.ts';
import { GPU_UPLOAD_ON, type GpuUpload, makeGpuUpload, uploadSize } from './gpu-upload.ts';
import { type GpuInit, createGpuCompositor } from './gpu.ts';
import type { RenderTelemetry } from './health.ts';
import { type HeldKeys, MOTION_TEST_RGB } from './messages.ts';
import { MovingParts, type PartSet, partsMoving } from './parts.ts';
import { LAYERS, LAYER_INDEX, LayerStack, type StackContent } from './stacks.ts';
import { FrameClock, flipDue } from './timing.ts';
import { validFx } from './transition-fx.ts';

/**
 * The render worker's engine: two stacks per layer, the frame loop, flips against hub time, telemetry,
 * snapshots and device-loss recovery. The compositor (WebGPU, or Canvas 2D when WebGPU is unavailable)
 * only draws what the stacks hold.
 */

export type EngineHost = {
  raf: (cb: (ts: number) => void) => number;
  /** Wall clock in ms (Date.now-like, sub-ms where possible). */
  wallNow: () => number;
  onHeld?: (layers: HeldKeys[]) => void;
  /**
   * A downscaled copy of the frame just drawn, with the slide cue it shows (-1 none). The main thread
   * keeps its own copy of it as the hold image (a bitmap from this worker dies with the worker).
   */
  onSnapshot?: (bitmap: ImageBitmap, cue: number) => void;
  onLost?: (reason: string) => void;
  onRestored?: (kind: 'webgpu' | '2d') => void;
  /**
   * A fresh canvas from the main thread (needed to switch between WebGPU and Canvas 2D, since a canvas
   * keeps its first context kind). The main thread shows it only once `onRestored` (or the ready result)
   * says the engine draws on it; `canvasUnused` tells it the canvas was not adopted.
   */
  requestCanvas?: () => Promise<OffscreenCanvas>;
  canvasUnused?: () => void;
  /** Override of the WebGPU compositor factory (tests). */
  createGpu?: (init: GpuInit) => Promise<Compositor>;
  /** Override of the adapter probe that finds software adapters (tests); see `isFallbackAdapter`. */
  probeAdapter?: () => Promise<unknown>;
  setTimeout?: (fn: () => void, ms: number) => unknown;
  /**
   * O46 (Q167): the GO counter's frame guard (`CueFlips.goGuard`); absent when the window shares no memory with its
   * workers (the render worker then learns of a GO only from its `goSeen` message, between frames).
   */
  goGuard?: FrameGuard;
};

/** O46 (Q167): what the engine asks of the GO counter at a frame (`CueFlips.goGuard`). */
export type FrameGuard = {
  /** Apply the newest GO the counter shows (drop an older cue's pending flips); true when there was one. */
  apply(): boolean;
  /** The frame's stamp (monoNow), taken after the draw and before `changed`. */
  stamp(): void;
  /** Whether a GO arrived since the last `apply` (its counter write has begun). */
  changed(): boolean;
};

/** O46: at most this many times is one frame taken back and drawn again for GOs that arrive during its draws. */
export const GUARD_REDRAWS = 3;

export type EngineOptions = {
  canvas: OffscreenCanvas;
  width: number;
  height: number;
  testPixel: boolean;
  forceCanvas2d?: boolean;
  /**
   * Use WebGPU even on a software adapter (`isFallbackAdapter`, SwiftShader), which otherwise gets Canvas 2D
   * (design/27 §7.2). For tests that exercise the WebGPU compositor in headless Chromium.
   */
  allowFallbackAdapter?: boolean;
  clear: Rgba;
  clockOffset: number;
  /**
   * After a fallback to Canvas 2D, try WebGPU again after this long (doubling up to GPU_RETRY_MAX_MS);
   * 0 disables the retry. Default 60 s.
   */
  gpuRetryMs?: number;
  /** A lost WebGPU device is rebuilt on a fresh canvas (`GPU_LOSS_FRESH_CANVAS_ON`, the default). */
  freshCanvasOnLoss?: boolean;
  /** A Canvas 2D context the browser lost holds the main thread's copy until it is drawn again (`CANVAS2D_LOSS_HOLD_ON`). */
  holdOn2dLoss?: boolean;
  /** WebGPU upload budget per frame (GpuInit; defaults in gpu.ts), for the venue measurements. */
  uploadBudgetBytes?: number;
  uploadBudgetMs?: number;
  /** close-016 leak: Canvas 2D holds new frames while the GPU runs the last one (`GPU_FENCE_ON`, the default). */
  gpuFence?: boolean;
  /** close-016 leak: Canvas 2D holds arriving pictures as GPU copies (`GPU_UPLOAD_ON`, the default). */
  gpuUpload?: boolean;
};

/**
 * close-016 leak: the GPU fence and uploader a Canvas 2D compositor on `canvas` gets (each null when its switch is off,
 * or where the browser has no WebGL2 on an OffscreenCanvas). `make` is injected by tests.
 */
export function gpuAssistFor(
  canvas: OffscreenCanvas,
  opts: { gpuFence?: boolean; gpuUpload?: boolean; width?: number; height?: number },
  make: { fence(c: OffscreenCanvas): GpuFence | null; upload(w: number, h: number): GpuUpload | null } = {
    fence: makeGpuFence,
    upload: makeGpuUpload,
  },
): GpuAssist {
  const fenced = opts.gpuFence ?? GPU_FENCE_ON;
  // close-016 r14: the uploader is made at the size the window's full pictures arrive at, for good (`uploadSize`).
  return {
    fence: fenced ? make.fence(canvas) : null,
    upload:
      (opts.gpuUpload ?? GPU_UPLOAD_ON)
        ? make.upload(...uploadSize(opts.width ?? canvas.width, opts.height ?? canvas.height))
        : null,
    side: fenced ? make.fence(canvas) : null,
  };
}

export const GPU_RETRY_MAX_MS = 15 * 60_000;
/**
 * d/svc deepen1 (0.16.0, chaos-output 8b): a lost WebGPU device is rebuilt on a fresh canvas. 0.15.0 rebuilt it on
 * the canvas it had: after a GPU process crash (`Browser.crashGpuProcess`) the transferred canvas's frames reached the
 * screen no more and the render worker's rAF stopped, so the window said `restored` and stayed black once the hold
 * came down (measured: presented frames frozen, the screen black from the hold's time limit on). On: the rebuild asks
 * the main thread for a fresh canvas first (`requestCanvas`, as the switch to Canvas 2D does). A compile-time constant
 * read as an injected default (`EngineOptions.freshCanvasOnLoss`) and tested both ways; a test never edits it.
 */
export const GPU_LOSS_FRESH_CANVAS_ON = true;
/**
 * chaos-output "a GPU process crash under a Canvas 2D window" (docs/handoff-canvas2d-gpu-crash.md): a Canvas 2D context
 * lost with the GPU process (`contextlost` on the canvas) tells the main thread `onLost` at once, so it shows its copy
 * of the last frame (the hold) over the lost canvas, and `onRestored('2d')` once the restored context is drawn again.
 * Before, nothing was told: the window showed the lost canvas, black, from the loss until the browser's restore (about
 * 0.5 s) and the new GPU process's first frames of it (measured 0.8-2.6 s after the crash on two pinned CPUs, about
 * 2.9 s on a slow CI runner). A compile-time constant read as an injected default (`EngineOptions.holdOn2dLoss`) and
 * tested both ways; a test never edits it.
 *
 * While the hold covers the canvas nothing is drawn on it and no copy of it is taken: the new GPU process starts cold
 * (on SwiftShader its threads ran flat out for 1.5 s on two free CPUs, 4-5 s on two loaded ones, redrawing every page
 * of the browser), a frame drawn then waits behind that, and what it adds (1080p draws, copies, their read-backs) makes
 * the wait longer for every window. So the context is drawn again CANVAS2D_RESUME_MS after the browser restored it; a
 * flip (a GO) meanwhile is drawn as soon as the context is back, as a GO frame always is. After CANVAS2D_RESUME_FRAMES
 * drawn frames `onRestored` is told, and the main thread uncovers the canvas on the copy of that frame.
 */
export const CANVAS2D_LOSS_HOLD_ON = true;
export const CANVAS2D_RESUME_MS = 3000;
export const CANVAS2D_RESUME_FRAMES = 2;

/** Snapshots (the hold image and the program view) are never taken more often than this. */
export const SNAP_MIN_MS = 140;
/** A new or rebuilt compositor is not copied before it has drawn this long. */
export const SNAP_SETTLE_MS = 1000;
/**
 * GateFix9: a frame that would show exactly what the last drawn frame showed is not drawn again (the canvas keeps
 * it), but at least one frame is drawn every this many ms of the frame clock (O54: 250 ms, the owner's floor). Every
 * frame used to be drawn: an unchanged 1920x1080 frame sixty times a second, which on a software GPU (SwiftShader)
 * held two CPUs and queued work that a reloaded page then waited about 40 s behind.
 */
export const IDLE_REDRAW_MS = 250;

/** Whether a WebGPU adapter is a software fallback (`GPUAdapterInfo.isFallbackAdapter`, or the older flag). */
export function isFallbackAdapter(adapter: unknown): boolean {
  if (!adapter || typeof adapter !== 'object') return false;
  const a = adapter as { isFallbackAdapter?: unknown; info?: { isFallbackAdapter?: unknown } };
  return a.info?.isFallbackAdapter === true || a.isFallbackAdapter === true;
}

/** The adapter createGpuCompositor would get, or null without WebGPU. Never binds a canvas. */
async function probeAdapter(): Promise<GPUAdapter | null> {
  const gpu = (globalThis.navigator as (Navigator & { gpu?: GPU }) | undefined)?.gpu;
  if (!gpu) return null;
  try {
    return await gpu.requestAdapter({ powerPreference: 'high-performance' });
  } catch {
    return null;
  }
}

export class RenderEngine {
  readonly layers: LayerStack<ImageBitmap>[] = LAYERS.map(
    () => new LayerStack<ImageBitmap>((b) => b.close()),
  );
  readonly video: VideoFrames = {
    frames: Array.from({ length: MAX_VIDEO_SLOTS }, () => null),
    version: new Int32Array(MAX_VIDEO_SLOTS),
    gen: new Int32Array(MAX_VIDEO_SLOTS).fill(-1),
  };
  /** The two newest frames of each slot; presents one per slot into `video` before each draw. */
  readonly videoRing = new FrameRing(this.video);
  /** What comes, goes or moves on the slides held (design/36), and where each is among its clicks. */
  readonly moving = new MovingParts((s) => this.dropParts(s));
  readonly clock = new FrameClock(600);
  private compositor: Compositor | null = null;
  private inputs: FrameInputs;
  private offset = 0;
  private running = false;
  private rebuilding = false;
  private gpuContextUsed = false;
  /** CANVAS2D_LOSS_HOLD_ON: the Canvas 2D context is lost (`onLost` told, `onRestored` not yet). */
  private canvas2dLost = false;
  /** The frame time (`hubNow`) the browser restored the lost context at; -1 while it is lost or none was. */
  private canvas2dRestoredAt = -1;
  /** The restored context is drawn again (CANVAS2D_RESUME_MS passed, or a flip): each frame is drawn, and counted. */
  private canvas2dResumed = false;
  private canvas2dDrawn = 0;
  /** Canvas 2D context losses so far, and their count when the copy on its way was asked (`onSnapDone`). */
  private losses2d = 0;
  private snapLosses = 0;
  private gpuDisabled?: string;
  private lossTimes: number[] = [];
  private gpuRetryDelay = 0;
  private gpuRetrying = false;
  gpuLost = 0;
  /** WebGPU retries after a Canvas 2D fallback (attempted / succeeded), for diagnostics. */
  gpuRetries = 0;
  longTasks = 0;
  /**
   * Frames drawn (the last statement of `drawFrame`): a frame skipped (no compositor while rebuilding, a draw that
   * threw) leaves it unchanged, so the B1 flip ring can mark a flip whose frame was never drawn (`RingRecord.drawn`).
   */
  framesDrawn = 0;
  /**
   * GateFix9: frames not drawn because they would show what the last drawn frame shows (`showsDrawn`). The canvas
   * shows that frame, so the B1 flip ring counts them as drawn.
   */
  framesSkipped = 0;
  /**
   * close-016 leak: frames not drawn because the GPU was still running the last drawn one (`Compositor.gpuBusy`). The
   * canvas shows the last drawn frame; the layers ticked. Counted in `framesSkipped` too (the canvas is on the screen).
   */
  framesGpuHeld = 0;
  /** close-016 leak: `gpuAssistCounts` of compositors already replaced. */
  private readonly gpuCountsGone: GpuAssistCounts = { copies: 0, crops: 0 };
  error?: string;
  kind: 'webgpu' | '2d' | 'none' = 'none';
  // Test pixel marker: the slide cue to show when the slide layer itself draws nothing.
  private markerPending = false;
  private markerCue = -1;
  private markerAt = 0;
  private markerLive = -1;
  /** Hub time of the frame that first drew `markerLive` (e2e: the outputs' flip skew). */
  private markerFlipAt = 0;
  /** O46: the cue marker at the frame's checkpoint (`checkpointIfFlips`). */
  private cpMarkerPending = false;
  private cpMarkerLive = -1;
  private cpMarkerFlipAt = 0;
  /** O46: frames taken back and drawn again because a GO arrived during their draw (`guardFrame`). */
  guardRedraws = 0;
  // GateFix9: what the last drawn frame showed (`showsDrawn`, `remember`).
  private drawnBy: Compositor | null = null;
  private drawnAt = Number.NEGATIVE_INFINITY;
  private readonly drawnLive = new Int8Array(LAYERS.length);
  private readonly drawnVersion = new Float64Array(LAYERS.length);
  /** Whether the last drawn frame was within a fade of the layer (its end shows the content at full weight). */
  private readonly drawnFade = new Uint8Array(LAYERS.length);
  /** Owner 2026-12-23T02:38Z: each layer's flip count (`LayerStack.flips`) and the cue marker at the last drawn frame. */
  private readonly drawnFlips = new Float64Array(LAYERS.length);
  private drawnMarker = -1;
  private drawnMoving = false;
  private drawnParts = -1;
  private readonly drawnVideo = new Int32Array(MAX_VIDEO_SLOTS);
  private readonly drawnGen = new Int32Array(MAX_VIDEO_SLOTS);
  private readonly drawnClear = new Float32Array(4);
  private readonly drawnPixel = new Int32Array(3);
  // Snapshots
  private snapEvery = 1000;
  private snapLast = 0;
  private snapBusy = false;
  /** The slide cue shown in the frame being copied. */
  private snapCue = -1;
  /**
   * No snapshot before this (hub ms): a compositor just created or rebuilt is not copied for its first
   * SNAP_SETTLE_MS (a failing GPU presents garbage, white, before it reports the device lost).
   */
  private snapNotBefore = 0;
  /** Flips counted at the last snapshot: a settled flip takes a fresh one at once (the hold stays current). */
  private snapFlips = 0;
  /**
   * GateFix11: copies only of a frame that shows something the last copy does not (the copies feed the hold only, not
   * the program view, whose 10 fps track needs a fresh paint on every period).
   */
  private snapChangedOnly = false;
  /** GateFix11: drawn frames that showed something the frame drawn before them did not (a floor redraw does not count). */
  private shownSeq = 0;
  /** GateFix11: `shownSeq` at the last copy taken (-1: none, or the copy was dropped). */
  private snapSeq = -1;
  private snapOpts: ImageBitmapOptions = { resizeWidth: 640, resizeHeight: 360, resizeQuality: 'low' };
  private readonly onSnapDone = (b: ImageBitmap) => {
    this.snapBusy = false;
    if (this.rebuilding || !this.compositor || this.canvas2dLost || this.snapLosses !== this.losses2d) {
      // Copied from a canvas whose device was lost meanwhile: its pixels are not the picture (white). So is a copy of a
      // Canvas 2D canvas lost while it was taken, or whose restored context is not on the screen yet (`canvas2dLost`).
      this.snapSeq = -1;
      b.close();
      return;
    }
    if (this.host.onSnapshot) this.host.onSnapshot(b, this.snapCue);
    else b.close();
  };
  private readonly onSnapFail = () => {
    this.snapBusy = false;
    this.snapEvery = 0; // the canvas cannot be copied on this platform; stop trying
  };
  private readonly frame = (ts: number) => this.onFrame(ts);
  /** Flip times of the layers waiting for an upload this frame (`tickLayers`). */
  private readonly waitingAt = new Float64Array(LAYERS.length);

  private opts: EngineOptions;
  private host: EngineHost;
  constructor(opts: EngineOptions, host: EngineHost) {
    this.opts = opts;
    this.host = host;
    this.offset = opts.clockOffset;
    this.inputs = {
      layers: this.layers,
      moving: this.moving,
      video: this.video,
      now: 0,
      clear: new Float32Array(4),
      testPixel: new Int32Array([opts.testPixel ? 0 : -1, 0, 0]),
      flipFrame: false,
    };
    this.setClear(opts.clear);
  }

  get width(): number {
    return this.opts.width;
  }
  get height(): number {
    return this.opts.height;
  }

  /** Create the compositor (WebGPU first) and start the frame loop. */
  async start(): Promise<{ kind: 'webgpu' | '2d'; note?: string }> {
    const r = await this.createCompositor();
    this.running = true;
    this.host.raf(this.frame);
    this.scheduleGpuRetry();
    return r;
  }

  /** Whether WebGPU is worth trying again: fell back to 2D without being told to stay there. */
  private gpuRetryWanted(): boolean {
    return (
      this.running &&
      this.kind === '2d' &&
      !this.opts.forceCanvas2d &&
      !this.gpuDisabled &&
      !this.rebuilding &&
      !this.gpuRetrying &&
      (this.opts.gpuRetryMs ?? 60_000) > 0 &&
      !!this.host.requestCanvas
    );
  }

  private scheduleGpuRetry(): void {
    if (!this.gpuRetryWanted()) return;
    const base = this.opts.gpuRetryMs ?? 60_000;
    this.gpuRetryDelay = this.gpuRetryDelay ? Math.min(GPU_RETRY_MAX_MS, this.gpuRetryDelay * 2) : base;
    (this.host.setTimeout ?? setTimeout)(() => void this.retryGpu(), this.gpuRetryDelay);
  }

  /**
   * A software adapter (`isFallbackAdapter`, SwiftShader) is treated as no WebGPU (design/27 §7.2): it runs
   * the WebGPU pipelines on the CPU, and in headless Chromium its device is lost several times right after
   * start (design/14). Probed before the canvas is bound, so Canvas 2D keeps the canvas; the slow retry
   * probes again. `allowFallbackAdapter` (`?renderer=webgpu`) uses it anyway.
   */
  private async refuseFallbackAdapter(): Promise<void> {
    if (this.opts.allowFallbackAdapter) return;
    const adapter = await (this.host.probeAdapter ?? probeAdapter)();
    if (isFallbackAdapter(adapter)) throw new Error('the adapter is a software fallback (isFallbackAdapter)');
  }

  /**
   * Try WebGPU again on a fresh canvas while Canvas 2D keeps drawing (review item 27). The first frame
   * is drawn into the new compositor before the swap, so the main thread can show the new canvas
   * without a blank frame; on failure the 2D compositor is untouched and the canvas is given back.
   */
  private async retryGpu(): Promise<void> {
    if (!this.gpuRetryWanted()) return;
    this.gpuRetrying = true;
    this.gpuRetries++;
    let canvas: OffscreenCanvas | undefined;
    let gpu: Compositor | undefined;
    let adopted = false;
    try {
      await this.refuseFallbackAdapter();
      canvas = await this.host.requestCanvas!();
      gpu = await (this.host.createGpu ?? createGpuCompositor)({
        canvas,
        width: this.opts.width,
        height: this.opts.height,
        layerCount: LAYERS.length,
        onLost: (reason) => void this.deviceLost(reason),
        onError: (message) => {
          this.error = `GPU: ${message}`;
        },
        uploadBudgetBytes: this.opts.uploadBudgetBytes,
        uploadBudgetMs: this.opts.uploadBudgetMs,
      });
      if (!this.running || this.rebuilding) {
        const unused = gpu;
        gpu = undefined;
        unused.destroy();
        this.host.canvasUnused?.();
        return;
      }
      // Synchronous from here to the swap: the 2D frame loop never sees the stacks gated for WebGPU, unless
      // the first draw throws (the catch gives them back to the compositor still drawing).
      // close-016 leak check: the layers go to WebGPU holding memory bitmaps, not Canvas 2D's GPU copies.
      this.compositor?.giveBack?.(this.inputs);
      adopted = true;
      this.adoptStacks(gpu);
      this.prepareHeld(gpu);
      this.drawFrame(gpu);
      const old = this.compositor;
      this.retireCounts(old);
      this.compositor = gpu;
      gpu = undefined;
      this.opts.canvas = canvas;
      this.gpuContextUsed = true;
      this.kind = 'webgpu';
      this.error = undefined;
      this.gpuRetryDelay = 0;
      try {
        old?.destroy();
      } catch {
        /* gone */
      }
      this.host.onRestored?.('webgpu');
    } catch (err) {
      // The stacks were gated for the new compositor (not ready until it uploads them): Canvas 2D, which
      // keeps drawing, never uploads, so give them back to it or no flip to a bitmap would ever happen.
      if (adopted && this.compositor) this.adoptStacks(this.compositor);
      if (gpu) {
        try {
          gpu.destroy();
        } catch {
          /* gone */
        }
      }
      if (canvas) this.host.canvasUnused?.();
      this.error = `WebGPU still unavailable, using Canvas 2D: ${(err as Error).message}`;
      this.gpuRetrying = false;
      this.scheduleGpuRetry();
      return;
    } finally {
      this.gpuRetrying = false;
    }
  }

  private async createCompositor(): Promise<{ kind: 'webgpu' | '2d'; note?: string }> {
    let note: string | undefined;
    if (!this.opts.forceCanvas2d && !this.gpuDisabled) {
      try {
        await this.refuseFallbackAdapter();
        this.compositor = await (this.host.createGpu ?? createGpuCompositor)({
          canvas: this.opts.canvas,
          width: this.opts.width,
          height: this.opts.height,
          layerCount: LAYERS.length,
          onContext: () => {
            this.gpuContextUsed = true;
          },
          onLost: (reason) => void this.deviceLost(reason),
          onError: (message) => {
            this.error = `GPU: ${message}`;
          },
          uploadBudgetBytes: this.opts.uploadBudgetBytes,
          uploadBudgetMs: this.opts.uploadBudgetMs,
        });
        this.kind = 'webgpu';
        this.error = undefined;
        this.adoptStacks(this.compositor);
        this.prepareHeld(this.compositor);
        return { kind: 'webgpu' };
      } catch (err) {
        note = `WebGPU unavailable, using Canvas 2D: ${(err as Error).message}`;
      }
    } else if (this.gpuDisabled) note = this.gpuDisabled;
    if (this.gpuContextUsed) {
      // A canvas bound to WebGPU cannot give a 2D context: ask the main thread for a fresh one.
      if (!this.host.requestCanvas) throw new Error('cannot switch to Canvas 2D without a fresh canvas');
      this.opts.canvas = await this.host.requestCanvas();
      this.gpuContextUsed = false;
    }
    this.retireCounts(this.compositor);
    this.compositor = new Canvas2DCompositor(
      this.opts.canvas,
      this.opts.width,
      this.opts.height,
      gpuAssistFor(this.opts.canvas, this.opts),
    );
    // GateFix9: a 2D context the browser restored after a loss starts blank; the next frame draws it (`showsDrawn`).
    const canvas = this.opts.canvas;
    const hold = this.opts.holdOn2dLoss ?? CANVAS2D_LOSS_HOLD_ON;
    canvas.addEventListener?.('contextrestored', () => {
      this.drawnBy = null;
      if (this.opts.canvas !== canvas || !this.canvas2dLost) return;
      this.canvas2dRestoredAt = this.hubNow();
      this.canvas2dResumed = false;
      this.canvas2dDrawn = 0;
    });
    // CANVAS2D_LOSS_HOLD_ON: the main thread's hold covers the lost canvas. Only the canvas drawn on counts (one given
    // up before may still report).
    if (hold)
      canvas.addEventListener?.('contextlost', () => {
        if (this.opts.canvas !== canvas || this.kind !== '2d') return;
        this.canvas2dRestoredAt = -1;
        this.canvas2dResumed = false;
        this.losses2d++;
        if (this.canvas2dLost) return;
        this.canvas2dLost = true;
        this.gpuLost++;
        this.host.onLost?.('the Canvas 2D context was lost');
      });
    this.kind = '2d';
    if (note) this.error = note;
    this.adoptStacks(this.compositor);
    this.prepareHeld(this.compositor);
    return { kind: '2d', note };
  }

  /**
   * A new or rebuilt compositor uploads every held stack again; one that uploads (WebGPU) gates flips on
   * its uploads (`LayerStack.gated`, design/27 §7.3), so held content that is not on screen becomes ready
   * only once it is uploaded again. What is on screen is uploaded before the first draw.
   */
  private adoptStacks(c: Compositor): void {
    const gated = typeof c.drainUploads === 'function';
    for (const ls of this.layers) ls.resetUploads(gated);
  }

  /**
   * Hand a new or rebuilt compositor every stack the layers hold (`Compositor.prepare`), so what it
   * allocates per content (a scene's over textures) exists before the re-upload, as after an offer.
   */
  private prepareHeld(c: Compositor): void {
    if (this.moving.size > 0) c.prepareParts?.();
    if (!c.prepare) return;
    for (let l = 0; l < this.layers.length; l++) {
      const ls = this.layers[l]!;
      for (const s of ls.stacks) if (s.key !== '') c.prepare(l, s);
      if (ls.hasQueued && ls.queued.key !== '') c.prepare(l, ls.queued);
      // An in-place fade's copy (a late parts refresh): its compositor makes what it draws it with.
      if (ls.hasIncoming) c.prepare(l, { ...ls.incoming, refresh: true, refreshFadeMs: ls.refadeMs });
    }
  }

  /**
   * device.lost: rebuild the device and pipelines and re-upload every held bitmap; flips keep being
   * scheduled meanwhile. A device that keeps getting lost (3 times in a minute) is abandoned for the
   * Canvas 2D compositor so the screen stays up.
   */
  private async deviceLost(reason: string): Promise<void> {
    if (this.rebuilding) return;
    this.rebuilding = true;
    this.gpuLost++;
    const now = this.host.wallNow();
    this.lossTimes = this.lossTimes.filter((t) => now - t < 60_000);
    this.lossTimes.push(now);
    if (this.lossTimes.length >= 3)
      this.gpuDisabled = `WebGPU device lost ${this.lossTimes.length} times in a minute (${reason}); using Canvas 2D`;
    this.host.onLost?.(reason);
    const old = this.compositor;
    this.retireCounts(old);
    this.compositor = null;
    try {
      old?.destroy();
    } catch {
      /* lost already */
    }
    for (let attempt = 0; attempt < 20; attempt++) {
      try {
        await new Promise((r) => setTimeout(r, attempt === 0 ? 50 : 500));
        // d/svc deepen1: after a GPU process crash the canvas the device drew on shows nothing again (its frames no
        // longer reach the screen and this worker's rAF stops): rebuild on a fresh one from the main thread, which
        // the main thread puts on screen on `restored` (host.ts `adoptCanvas`). Asked once per loss.
        if (
          attempt === 0 &&
          (this.opts.freshCanvasOnLoss ?? GPU_LOSS_FRESH_CANVAS_ON) &&
          this.host.requestCanvas &&
          this.gpuContextUsed
        ) {
          this.opts.canvas = await this.host.requestCanvas();
          this.gpuContextUsed = false;
        }
        const r = await this.createCompositor(); // re-uploads every held stack (adoptStacks)
        this.snapEvery = this.snapEvery || 1000;
        // The rebuilt compositor is copied once it has drawn for SNAP_SETTLE_MS: the main thread
        // uncovers the screen on that copy.
        this.snapLast = 0;
        this.snapNotBefore = 0;
        this.rebuilding = false;
        this.host.onRestored?.(r.kind);
        this.scheduleGpuRetry();
        return;
      } catch (err) {
        this.error = `GPU rebuild failed: ${(err as Error).message}`;
        if (attempt >= 2) this.gpuDisabled = this.error;
      }
    }
    this.rebuilding = false;
  }

  hubNow(): number {
    return this.host.wallNow() + this.offset;
  }

  /**
   * d/svc 4c (`FLIP_TIMER_ON`, apps/output flip-timer.ts): whether some layer's flip or stand-in is due now by the flip
   * rule (`flipDue`: `now + frame/2 >= at`), read by the render worker's frame timer when a rAF is withheld.
   */
  flipDueNow(): boolean {
    const now = this.hubNow();
    const frameMs = this.clock.frameMs;
    for (const l of this.layers)
      if (
        (l.flipPending && flipDue(now, l.flipAt, frameMs)) ||
        (l.standInPending && flipDue(now, l.standInAt, frameMs))
      )
        return true;
    return false;
  }

  setClockOffset(offset: number): void {
    this.offset = offset;
  }

  setClear(c: Rgba): void {
    const a = c.a ?? 1;
    // Opaque output: premultiply over black.
    this.inputs.clear[0] = (c.r / 255) * a;
    this.inputs.clear[1] = (c.g / 255) * a;
    this.inputs.clear[2] = (c.b / 255) * a;
    this.inputs.clear[3] = 1;
  }

  /**
   * close-016 leak: content from the asset worker as the compositor wants it held (`Compositor.adopt`: Canvas 2D makes
   * its pictures GPU images, closing the memory bitmaps), before it is scaled or offered.
   */
  adopt(c: StackContent<ImageBitmap>): void {
    // close-016 hold: content that no flip due on the next frame shows is copied after that flip's frame (`Compositor.adopt`).
    let later = this.flipComing();
    if (later) for (const l of this.layers) if (l.flipShowsKey(c.key)) later = false;
    this.compositor?.adopt?.(c, later);
  }

  /**
   * close-016 hold: whether a flip (a layer's or a stand-in's) is due on the next frame. Upload work for other content
   * waits while one is (`adopt`, `copyPending`): the flip's frame is drawn on its vsync, not after a picture's upload.
   */
  private flipComing(): boolean {
    /* @hot */
    const now = this.hubNow();
    const frameMs = this.clock.frameMs;
    for (let i = 0; i < this.layers.length; i++) if (this.layers[i]!.flipComing(now, frameMs)) return true;
    return false;
  }

  /** close-016 leak: fence the GPU work that made `b` on another canvas of this thread (`Compositor.fenceOn`). */
  fenceOn(b: ImageBitmap): void {
    this.compositor?.fenceOn?.(b);
  }

  /**
   * close-016 leak, test mode: the GPU copies and fence crops of every compositor this engine made (bitmaps made and
   * closed by the GPU assist, beside the stacks' own).
   */
  private retireCounts(c: Compositor | null): void {
    const n = c?.gpuCounts?.();
    if (!n) return;
    this.gpuCountsGone.copies += n.copies;
    this.gpuCountsGone.crops += n.crops;
  }

  /** close-016 leak check, test mode: memory bitmaps the compositor keeps behind its GPU copies (held). */
  keptOriginals(): number {
    return this.compositor?.keptOriginals?.() ?? 0;
  }

  gpuAssistCounts(): GpuAssistCounts {
    const c = this.compositor?.gpuCounts?.() ?? { copies: 0, crops: 0 };
    return { copies: this.gpuCountsGone.copies + c.copies, crops: this.gpuCountsGone.crops + c.crops };
  }

  offer(layer: number, c: StackContent<ImageBitmap>): void {
    const ls = this.layers[layer];
    if (!ls) {
      if (c.bitmap) c.bitmap.close();
      if (c.over) c.over.close();
      return;
    }
    if (c.parts) {
      this.compositor?.prepareParts?.();
      this.moving.put(c.key, c.parts);
      delete c.parts;
    }
    // A fresh copy of a slide whose parts are up takes its place at once: mixed, both copies' parts would show.
    if (c.refreshFadeMs !== undefined && this.moving.get(c.key)) delete c.refreshFadeMs;
    this.compositor?.prepare?.(layer, c);
    ls.offer(c);
  }

  /** B1: keep a stand-in bitmap in the layer's stand-in slot for `cue` (contract D3; who may own it is CueFlips'). */
  offerStandIn(layer: number, c: StackContent<ImageBitmap>, cue: number): boolean {
    const ls = this.layers[layer];
    if (!ls) {
      if (c.bitmap) c.bitmap.close();
      if (c.over) c.over.close();
      return false;
    }
    return ls.putStandIn(c, cue);
  }

  /** Close content that no layer keeps (its bitmaps). */
  close(c: StackContent<ImageBitmap>): void {
    for (const p of c.parts ?? []) p.bitmap.close();
    c.bitmap?.close();
    c.over?.close();
  }

  /** B1: flip the layer's stand-in slot into its live stack at hub time `at` (`LayerStack.flipStandIn`). */
  flipStandIn(layer: number, at: number): void {
    this.layers[layer]?.flipStandIn(at);
  }

  private dropParts(s: PartSet): void {
    this.compositor?.dropParts?.(s);
    for (const p of s.parts) p.bitmap.close();
  }

  /** The clicks made on a cue's slide, the last at hub ms `at` (`BuildAt`). */
  step(cue: number, n: number, at: number): void {
    this.moving.step(cue, n, at);
  }

  /** Whether something on the live slide, or on one still leaving, moves at `now`. */
  private partsMove(now: number): boolean {
    /* @hot */
    const mv = this.moving;
    if (mv.size === 0) return false;
    const ls = this.layers[LAYER_INDEX.slide]!;
    for (let i = 0; i < 2; i++) {
      if (i !== ls.live && !ls.fading) continue;
      const s = ls.stacks[i]!;
      const set = s.key === '' ? null : mv.get(s.key);
      if (set && partsMoving(set.parts, mv.at(s.cueIndex), now)) return true;
    }
    return false;
  }

  flip(layer: number, key: string, at: number, fadeMs: number, cueIndex?: number, fx = 0): void {
    const ls = this.layers[layer];
    if (!ls) return;
    ls.requestFlip(key, at, fadeMs, this.hubNow(), validFx(fx));
    if (layer === LAYER_INDEX.slide && cueIndex !== undefined) {
      this.markerPending = true;
      this.markerCue = cueIndex;
      this.markerAt = at;
    }
  }

  /**
   * A frame of a slot (`vframe`), tagged with the slot generation it was loaded under and, while its element
   * plays, the hub time of media time 0 (`startedAt`, NaN: none) and the clip length when it loops: the
   * slot keeps its two newest frames and presents the one due (frame-ring.ts). `null` clears the slot
   * (`vclear`). The engine owns the frame from here and closes it.
   */
  setVideoFrame(slot: number, frame: VideoFrame | null, gen = -1, startedAt = Number.NaN, loopMs = 0): void {
    if (frame) this.videoRing.push(slot, frame, gen, startedAt, loopMs, this.hubNow(), this.clock.frameMs);
    else this.videoRing.clear(slot);
  }

  /**
   * Whether the compositor draws the motion worker's test frame as it is (`MOTION_TEST_RGB`); null when there is no
   * compositor to ask (starting, or rebuilding after a device loss). The frame stays the caller's.
   */
  async testMotionFrame(frame: VideoFrame): Promise<boolean | null> {
    const c = this.compositor;
    if (!c) return null;
    const got = await c.sampleFrame?.(frame).catch(() => null);
    if (this.compositor !== c) return null;
    return !!got && MOTION_TEST_RGB.every((v, i) => Math.abs(v - (got[i] ?? -1)) <= 16);
  }

  /**
   * The copies' period and size. `changedOnly` (GateFix11): a frame is copied only when it shows something the last
   * copy does not (an idle floor redraw is not copied again); the next drawn frame is copied in any case.
   */
  setSnapshot(everyMs: number, width: number, height: number, changedOnly = false): void {
    this.snapEvery = everyMs;
    this.snapChangedOnly = changedOnly;
    this.snapSeq = -1;
    this.snapOpts = { resizeWidth: width, resizeHeight: height, resizeQuality: 'low' };
  }

  heldKeys(): HeldKeys[] {
    return this.layers.map((l) => l.heldKeys());
  }

  /** Report held keys if any layer changed (called from a timer, not from the frame loop). */
  flushHeld(): void {
    let dirty = false;
    for (const l of this.layers) if (l.dirty) dirty = true;
    if (!dirty) return;
    for (const l of this.layers) l.dirty = false;
    this.host.onHeld?.(this.heldKeys());
  }

  telemetry(): RenderTelemetry {
    let late = 0;
    for (const l of this.layers) late += l.lateFlips;
    const gpuBytes = this.compositor?.gpuBytes?.();
    const uploadMs = this.compositor?.uploadMs?.();
    const whole = this.compositor?.wholeUploads?.();
    return {
      presented: this.clock.presented,
      missed: this.clock.missed,
      lateFlips: late,
      // Long tasks in a worker are not observable; rAF stalls (gaps of 50 ms or more) are the measure.
      longTasks: this.longTasks + this.clock.stalls,
      gpuLost: this.gpuLost,
      fps: this.clock.fps(),
      frameMs: this.clock.frameMs,
      compositor: this.kind,
      error: this.error,
      slideCue: this.markerLive,
      slideFlipAt: this.markerFlipAt,
      ...(gpuBytes !== undefined ? { gpuMB: Math.round(gpuBytes / 1e5) / 10 } : {}),
      ...(uploadMs !== undefined ? { uploadMs } : {}),
      ...(whole?.count ? { wholeUploads: whole } : {}),
    };
  }

  /** Stop the frame loop and close the video frames held. */
  stop(): void {
    this.running = false;
    this.videoRing.release();
  }

  private onFrame(ts: number): void {
    /* @hot */
    if (!this.running) return;
    this.host.raf(this.frame);
    const now = this.hubNow();
    const frameMs = this.clock.frameMs;
    this.inputs.now = now;
    if (this.moving.size > 0) this.moving.sweep(this.layers[LAYER_INDEX.slide]!);
    const g = this.host.goGuard;
    // O46 (Q167): every GO the link has received so far drops an older cue's pending flips before this frame flips.
    if (g) g.apply();
    // close-016 leak: a picture that arrived while the uploader was busy is copied to the GPU now if it is ready (one a
    // frame, outside the frame's checkpoint).
    // close-016 leak check: a lost GPU put the memory bitmaps back in place of its copies: the frame is drawn again.
    // close-016 hold: while a flip is due, only what that flip shows is copied (`Compositor.copyPending`).
    if (this.compositor?.copyPending?.(this.inputs, this.flipComing())) this.drawnBy = null;
    const cp = g !== undefined && this.checkpointIfFlips();
    this.tickFrame(now, frameMs);
    const c = this.compositor;
    if (!c) {
      // rebuilding after device loss; the main thread shows the last frame copy
      if (cp) this.commitLayers();
      return;
    }
    // GateFix14: a frame whose pending flip is not due yet shows what the canvas shows, so it is not drawn either (with
    // the GO guard's checkpoint taken: nothing flipped, so there is nothing to take back). Drawing it made the next rAF
    // callback start one draw later than its frame time, and the flip that frame was due to make came late.
    if (this.canvas2dLost) {
      // CANVAS2D_LOSS_HOLD_ON: the main thread's hold covers the canvas. Nothing is drawn on the lost context, nor on
      // the restored one before CANVAS2D_RESUME_MS (the new GPU process starts cold) unless a flip is to be shown; from
      // then every frame is drawn, until `onRestored`.
      if (
        !this.canvas2dResumed &&
        this.canvas2dRestoredAt >= 0 &&
        (now - this.canvas2dRestoredAt >= CANVAS2D_RESUME_MS || this.flipShown())
      )
        this.canvas2dResumed = true;
      if (!this.canvas2dResumed) {
        // As while a lost WebGPU device is rebuilt: the layers tick, the main thread shows the last frame copy.
        if (cp) this.commitLayers();
        this.clock.tick(ts);
        return;
      }
      this.drawnBy = null;
    }
    const same = c === this.drawnBy && this.showsDrawn();
    if (same && ts - this.drawnAt < IDLE_REDRAW_MS) {
      // GateFix9: the canvas already shows this frame. Armed content still uploads in strips (off-screen work).
      c.drainUploads?.(this.inputs, true);
      // close-016 r12: the GPU is polled all the same (its frame time is measured between idle redraws, `gpuPoll`).
      c.gpuPoll?.();
      if (cp) this.commitLayers();
      this.framesSkipped++;
      this.clock.tick(ts);
      return;
    }
    // close-016 leak: the GPU still runs the last drawn frame (or a picture scaled on receipt): a frame that flips nothing
    // (a running crossfade's next frame, an in-place fade, a video frame, an upload) is not drawn. The layers have ticked;
    // the frame drawn once the GPU has caught up shows them as they are then. Up to the owner's floor (IDLE_REDRAW_MS
    // since the last drawn frame), never on a new compositor's first frame. Measured (close-016 leak notes): without it a
    // Canvas 2D output on SwiftShader queued GPU work faster than it ran, 20+ s behind after 10 s, and the GPU process
    // grew with the queue (arm N 1080, 150-175 MB/min).
    // Owner 2026-12-23T02:38Z "Draw GO frames at once": a frame that flips a layer or the cue marker (`flipShown`) is
    // drawn now whatever the GPU's state (the fence is not even asked), as 0.15.0, so what the window reports live (the
    // layers' keys, the cue marker) is what its canvas was last drawn with: no flip is made on a held frame. One frame
    // per GO beyond the fence's one in flight; the crossfade frames after it wait as before (drawn at the GPU's pace,
    // each at the weight of its own time): drawing them every frame queued the whole fade behind the GPU (a 1080
    // crossfade 6.9-9.4 s behind after 1 s unfenced, gpu-assist.browser.test.ts), so its end showed seconds late.
    if (c === this.drawnBy && ts - this.drawnAt < IDLE_REDRAW_MS && !this.flipShown() && c.gpuBusy?.()) {
      // Nothing flipped on this frame (else it is drawn), so a GO that arrived meanwhile has nothing to take back.
      if (g) {
        g.stamp();
        if (g.changed()) g.apply();
      }
      if (cp) this.commitLayers();
      this.framesGpuHeld++;
      this.framesSkipped++;
      this.clock.tick(ts);
      return;
    }
    // GateFix11: a floor redraw of the frame drawn last shows nothing new (no new copy for the hold).
    if (!same) this.shownSeq++;
    this.inputs.flipFrame = this.flipShown();
    try {
      this.drawFrame(c);
      if (g) this.guardFrame(g, cp, c, now, frameMs);
    } catch (err) {
      if (cp) this.commitLayers();
      this.error = `draw failed: ${(err as Error).message}`; // alloc-ok (error path)
      return;
    }
    if (cp) this.commitLayers();
    this.remember(c, ts);
    this.clock.tick(ts);
    if (this.canvas2dResumed && ++this.canvas2dDrawn >= CANVAS2D_RESUME_FRAMES) {
      // The restored context's frames are on the screen: the main thread uncovers them on the copy taken now.
      this.canvas2dLost = false;
      this.canvas2dResumed = false;
      this.canvas2dRestoredAt = -1;
      this.snapLast = 0;
      this.host.onRestored?.('2d');
    }
    // Canvas 2D never presents garbage: its first frame can be copied at once (review F2).
    if (this.snapNotBefore === 0) this.snapNotBefore = this.kind === '2d' ? now : now + SNAP_SETTLE_MS;
    if (
      this.snapEvery > 0 &&
      !this.snapBusy &&
      now >= this.snapNotBefore &&
      (!this.snapChangedOnly || this.shownSeq !== this.snapSeq)
    ) {
      // A flip that has settled (no layer fading) is copied at once, else every snapEvery ms; never more
      // often than SNAP_MIN_MS. Rare path: an async GPU copy, not per-frame work.
      let flips = 0;
      let fading = this.drawnMoving;
      for (let i = 0; i < this.layers.length; i++) {
        const l = this.layers[i]!;
        flips += l.flips;
        if (l.fading || l.flipPending) fading = true;
      }
      const since = now - this.snapLast;
      const settled = flips !== this.snapFlips && !fading;
      if (since >= this.snapEvery || (settled && since >= SNAP_MIN_MS)) {
        this.snapLast = now;
        this.snapBusy = true;
        this.snapSeq = this.shownSeq;
        if (!fading) this.snapFlips = flips;
        const live = this.layers[LAYER_INDEX.slide]!.liveStack;
        this.snapCue = live.key !== '' ? live.cueIndex : this.markerLive;
        this.snapLosses = this.losses2d;
        createImageBitmap(this.opts.canvas, this.snapOpts).then(this.onSnapDone, this.onSnapFail);
      }
    }
  }

  /**
   * GateFix9: whether this frame would show exactly what the last drawn one shows (drawn by the same compositor), so
   * it need not be drawn. A compositor draws only the layers' live stacks (with the armed stack during a crossfade,
   * the incoming copy during an in-place fade, both weighted by the time), the video frames, the clear colour and the
   * test pixel (`FrameInputs`). Every content change of a stack takes a new `Stack.version`; a running fade, and the
   * first frame after a drawn one within a fade, are never unchanged. The caller still draws at least one frame every
   * IDLE_REDRAW_MS (`ts`, the frame clock).
   */
  private showsDrawn(): boolean {
    /* @hot */
    // One more frame after the last that moved: it has everything where it ends.
    if (this.drawnMoving || this.drawnParts !== this.moving.version || this.partsMove(this.inputs.now))
      return false;
    for (let i = 0; i < this.layers.length; i++) {
      const l = this.layers[i]!;
      if (l.fading || l.refading || this.drawnFade[i] === 1) return false;
      if (l.live !== this.drawnLive[i] || l.liveStack.version !== this.drawnVersion[i]) return false;
    }
    const v = this.video;
    for (let i = 0; i < MAX_VIDEO_SLOTS; i++)
      if (v.version[i] !== this.drawnVideo[i] || v.gen[i] !== this.drawnGen[i]) return false;
    const k = this.inputs.clear;
    for (let i = 0; i < 4; i++) if (k[i] !== this.drawnClear[i]) return false;
    const px = this.inputs.testPixel;
    for (let i = 0; i < 3; i++) if (px[i] !== this.drawnPixel[i]) return false;
    return true;
  }

  /**
   * Owner 2026-12-23T02:38Z: whether this frame shows a flip the last drawn frame does not (a layer flipped, its stand-in
   * included, or the cue marker moved): such a frame is drawn at once, never held for the GPU. A flip taken back by
   * the GO guard restores the count (`LayerStack.restore`), so it shows none.
   */
  private flipShown(): boolean {
    /* @hot */
    for (let i = 0; i < this.layers.length; i++)
      if (this.layers[i]!.flips !== this.drawnFlips[i]) return true;
    return this.markerLive !== this.drawnMarker;
  }

  /** GateFix9: what the frame just drawn shows (`showsDrawn`). */
  private remember(c: Compositor, ts: number): void {
    /* @hot */
    this.drawnBy = c;
    this.drawnAt = ts;
    for (let i = 0; i < this.layers.length; i++) {
      const l = this.layers[i]!;
      this.drawnLive[i] = l.live;
      this.drawnVersion[i] = l.liveStack.version;
      this.drawnFade[i] = l.fading || l.refading ? 1 : 0;
      this.drawnFlips[i] = l.flips;
    }
    this.drawnMarker = this.markerLive;
    this.drawnMoving = this.partsMove(this.inputs.now);
    this.drawnParts = this.moving.version;
    this.drawnVideo.set(this.video.version);
    this.drawnGen.set(this.video.gen);
    this.drawnClear.set(this.inputs.clear);
    this.drawnPixel.set(this.inputs.testPixel);
  }

  /** One frame's state step: the layers' flips and fades, uploads due, the cue marker, video frames, test pixel. */
  private tickFrame(now: number, frameMs: number): void {
    /* @hot */
    this.tickLayers(now, frameMs, false);
    // A flip held for its upload: what fits this frame's budget is uploaded now and flips on time.
    if (this.compositor?.uploadDue?.(this.inputs, now, frameMs)) this.tickLayers(now, frameMs, true);
    if (
      this.markerPending &&
      flipDue(now, this.markerAt, frameMs) &&
      !this.layers[LAYER_INDEX.slide]!.flipPending
    ) {
      this.markerPending = false;
      this.markerLive = this.markerCue;
      this.markerFlipAt = now;
    }
    this.videoRing.select(now, frameMs);
    if (this.opts.testPixel) this.updateTestPixel();
  }

  /**
   * O46 (Q167): a checkpoint of every layer (and the cue marker) when a flip may happen on this frame, so a frame that
   * drew an older cue's flip while a GO arrived can be taken back (`guardFrame`). False: nothing to flip.
   */
  private checkpointIfFlips(): boolean {
    /* @hot */
    let any = false;
    for (let i = 0; i < this.layers.length; i++) {
      const l = this.layers[i]!;
      if (l.flipPending || l.standInPending) any = true;
    }
    if (!any) return false;
    for (let i = 0; i < this.layers.length; i++) this.layers[i]!.checkpoint();
    this.cpMarkerPending = this.markerPending;
    this.cpMarkerLive = this.markerLive;
    this.cpMarkerFlipAt = this.markerFlipAt;
    return true;
  }

  private commitLayers(): void {
    /* @hot */
    for (let i = 0; i < this.layers.length; i++) this.layers[i]!.commit();
  }

  /**
   * O46 (Q167), after the draw: the frame is stamped (`stamp`), then the GO counter is read. A GO that arrived while
   * this frame flipped a layer takes the frame back: the layers return to their checkpoint, the GO drops the older
   * cue's pending flips, and the frame is ticked and drawn again, its other flips on the same frame (no flip waits).
   * Stamping before reading makes it exact: a GO the read misses is written, so stamped by the link, after the stamp.
   * A GO during a frame that flipped nothing is applied now, before the frame's presented cues are settled.
   */
  private guardFrame(g: FrameGuard, cp: boolean, c: Compositor, now: number, frameMs: number): void {
    /* @hot */
    for (let k = 0; ; k++) {
      g.stamp();
      if (!g.changed()) return;
      if (!cp || k >= GUARD_REDRAWS || !this.flippedSinceCheckpoint()) {
        g.apply();
        return;
      }
      for (let i = 0; i < this.layers.length; i++) this.layers[i]!.restore();
      this.markerPending = this.cpMarkerPending;
      this.markerLive = this.cpMarkerLive;
      this.markerFlipAt = this.cpMarkerFlipAt;
      g.apply();
      this.guardRedraws++;
      this.tickFrame(now, frameMs);
      this.drawFrame(c);
    }
  }

  private flippedSinceCheckpoint(): boolean {
    /* @hot */
    for (let i = 0; i < this.layers.length; i++) if (this.layers[i]!.flippedSinceCheckpoint()) return true;
    return false;
  }

  /**
   * Tick every layer (`pending`: only those with a flip pending). The layers of one cue flip together
   * (design/27 §7.3): flips due at the same hub time `at` (one GO) wait while any of them is still
   * uploading its content (`LayerStack.uploadWaiting`), so a new background never shows with the old slide
   * for the frames the other layer's strips take. Content that has not arrived does not hold the others
   * (it flips late on its own, as before strips).
   */
  private tickLayers(now: number, frameMs: number, pending: boolean): void {
    /* @hot */
    const waits = this.waitingAt;
    let n = 0;
    for (let i = 0; i < this.layers.length; i++) {
      const l = this.layers[i]!;
      if (l.uploadWaiting(now, frameMs)) waits[n++] = l.flipAt;
    }
    for (let i = 0; i < this.layers.length; i++) {
      const l = this.layers[i]!;
      if (pending && !l.flipPending && !l.standInPending) continue;
      let hold = false;
      let holdStandIn = false;
      for (let k = 0; k < n; k++) {
        if (waits[k] === l.flipAt) hold = true;
        if (waits[k] === l.standInAt) holdStandIn = true;
      }
      // PR 76 nightly (arm L hook): a real flip due on the frame its stand-in flips, whose content still waits for
      // its GPU copy, flips on the next frame: the stand-in's frame is drawn without that upload (`copyPending` leaves
      // it queued), so it ends before the next GO, and the picture flips over a stand-in that was shown.
      const behind = l.flipBehindStandIn(now, frameMs);
      if (behind !== null && !holdStandIn) {
        const c = this.compositor;
        if (c?.copyWaits !== undefined) {
          const b = behind.bitmap;
          const o = behind.over;
          if ((b != null && c.copyWaits(b)) || (o != null && c.copyWaits(o))) hold = true;
        }
      }
      // A stand-in flipped with layers still uploading (one B1 cue, one `at`) waits for them: one frame.
      l.tick(now, frameMs, hold && l.flipPending, holdStandIn && l.standInPending);
    }
  }

  /**
   * Draw one frame on `c`. Texture uploads stay out of `draw` (design/27 §7.3): what this frame samples is
   * uploaded just before it, the rest (content armed for a coming flip) after its submit, off the frame's
   * critical path, in strips within the compositor's per-frame budget.
   */
  private drawFrame(c: Compositor): void {
    /* @hot */
    c.drainUploads?.(this.inputs, false);
    c.draw(this.inputs);
    c.drainUploads?.(this.inputs, true);
    this.framesDrawn++;
  }

  private updateTestPixel(): void {
    /* @hot */
    const live = this.layers[LAYER_INDEX.slide]!.liveStack;
    // The displayed slide's cue; when this look draws nothing for the slide, the cue whose flip time
    // has passed (a held flip keeps the previous marker until it really flips).
    const cue = live.key !== '' ? live.cueIndex : this.markerLive;
    const px = this.inputs.testPixel;
    if (cue < 0) {
      px[0] = 0;
      px[1] = 0;
      px[2] = 0;
    } else {
      px[0] = cue & 255;
      px[1] = (cue >> 8) & 255;
      px[2] = 255;
    }
  }
}
