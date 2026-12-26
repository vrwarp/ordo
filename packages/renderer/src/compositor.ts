import type { MovingParts, PartSet } from './parts.ts';
import { drawnPx, type LayerStack, SRC_BITMAP, type Stack, type StackContent } from './stacks.ts';

/**
 * The video frame each slot presents this frame (chosen by the engine's FrameRing, frame-ring.ts, which owns
 * and closes them). `version[slot]` bumps whenever the presented frame changes.
 */
export type VideoFrames = {
  frames: (VideoFrame | null)[];
  version: Int32Array;
  /**
   * The link's slot generation each held frame was loaded under (-1 none; design/27 §7.2). A scene stack
   * shows its video only while `gen[slot] === stack.videoGen`, so a slot reloaded with another clip never
   * shows up in a slide that still holds the old generation (its poster shows instead).
   */
  gen: Int32Array;
};

/** Per-frame inputs the compositor reads. Pre-allocated by the engine and mutated in place. */
export type FrameInputs = {
  /** The moving parts of the slides held, and their clicks (design/36). */
  moving?: MovingParts;
  layers: LayerStack<ImageBitmap>[];
  video: VideoFrames;
  now: number;
  /** Premultiplied, opaque clear colour 0..1. */
  clear: Float32Array;
  /** RGB 0..255 of the test pixel, or r < 0 for none. */
  testPixel: Int32Array;
  /**
   * close-016 r12: this frame flips a layer or the cue marker (drawn whatever the GPU's state, owner 2026-12-23T02:38Z):
   * a Canvas 2D compositor fences it in place of an older frame still running (`GpuFence.mark` renew).
   */
  flipFrame?: boolean;
};

/** A compositor draws the two stacks of every layer, back to front, over the clear colour. */
/** close-016 leak: bitmaps a Canvas 2D compositor's GPU assist made and closed itself (test-mode accounting). */
export type GpuAssistCounts = { copies: number; crops: number };

export interface Compositor {
  readonly kind: 'webgpu' | '2d';
  readonly width: number;
  readonly height: number;
  draw(f: FrameInputs): void;
  /**
   * Upload the content of stacks that changed since their last upload, outside `draw` (design/27 §7.3).
   * `all` false: only what the next `draw` samples (each layer's live stack, and its outgoing stack while
   * fading); true: every stack, the armed ones too. The engine calls it with false before each draw and
   * with true after the draw's submit. Compositors that draw bitmaps directly (Canvas 2D) have none.
   */
  drainUploads?(f: FrameInputs, all: boolean): void;
  /**
   * Upload, within the frame's time budget (the byte budget, which spreads armed content over frames, does
   * not hold a flip that is due), the armed content of every flip due on this frame that is not ready
   * (design/27 §7.3), right after the layers tick: content whose copies end within the budget then flips on
   * time (the engine ticks those layers again), larger content keeps the previous picture and flips once
   * its last rows are in. Returns true when it made any stack ready. A compositor without uploads has none.
   */
  uploadDue?(f: FrameInputs, now: number, frameMs: number): boolean;
  /**
   * close-016 leak: whether the GPU is still running the last drawn frame (Canvas 2D: gpu-fence.ts). The engine draws
   * no new frame while it is (the canvas keeps the last one), never past IDLE_REDRAW_MS. None: every due frame is drawn.
   */
  gpuBusy?(): boolean;
  /**
   * close-016 r12: poll the GPU on a frame the engine does not draw (the canvas already shows it), holding nothing, so
   * the GPU time of the last drawn frame is known before the next GO (Canvas 2D: `GpuFence.lagMs`). Returns whether the
   * GPU still runs it (as `gpuBusy`, counting no held frame). None: nothing.
   */
  gpuPoll?(): boolean;
  /**
   * close-016 leak: content from the asset worker, as this compositor wants it held: Canvas 2D replaces its memory
   * bitmaps with GPU copies (gpu-upload.ts), closing the originals. None: the content is held as it came.
   * close-016 hold: `later` (a flip of other content is due on the next frame): the copy is not made now but once no
   * flip waits (`copyPending`), so the render worker reaches the flip's frame without waiting on the upload.
   */
  adopt?(c: StackContent<ImageBitmap>, later?: boolean): void;
  /**
   * close-016 leak: copy one picture that arrived while the uploader was busy (Canvas 2D; once a frame). True when the
   * frame on the screen must be drawn again (close-016 leak check: a lost GPU put the memory bitmaps back).
   * close-016 hold: `flipComing` (a flip is due on this frame or the next): only a picture that flip shows is copied.
   * S7e: a stand-in waiting in its slot for a GO that has come is not copied (the cue's own slide is on its way).
   */
  copyPending?(f: FrameInputs, flipComing?: boolean): boolean;
  /**
   * PR 76 nightly (arm L hook): whether `b` still waits for its GPU copy (`copyPending` would upload it before the
   * frame that first shows it). The engine holds a real flip of such content off the frame its stand-in flips on.
   * None: nothing waits.
   */
  copyWaits?(b: ImageBitmap): boolean;
  /**
   * close-016 leak check: before another compositor takes the layers, put back the memory bitmaps of the GPU copies
   * they hold (Canvas 2D), so what the layers hold survives a GPU loss under the next compositor too.
   */
  giveBack?(f: FrameInputs): void;
  /** close-016 leak check, test mode: memory bitmaps this compositor keeps behind GPU copies (held, not in stacks). */
  keptOriginals?(): number;
  /** close-016 leak: fence the work another canvas of the thread queued to make `b` (Canvas 2D; prescale). */
  fenceOn?(b: ImageBitmap): void;
  /** close-016 leak, test mode: the GPU copies made (`adopt`) and the fence's crops taken so far. */
  gpuCounts?(): GpuAssistCounts;
  /** Forget uploaded textures (after a rebuild everything is re-uploaded from the stacks' bitmaps). */
  /** The slide layer will draw parts: what that needs is made now, not in a flip. */
  prepareParts?(): void;
  /** A content's parts are gone. */
  dropParts?(s: PartSet): void;
  destroy(): void;
  /**
   * Called by the engine with every content offered to `layer`, before the layer stack takes it, and with
   * every stack the layers hold once the compositor is created or rebuilt: the place to allocate what the
   * content needs (WebGPU: a scene's `over` textures, design/27 §7.2), never on a flip or in `draw`.
   */
  prepare?(layer: number, c: StackContent<ImageBitmap>): void;
  /**
   * GPU memory the compositor holds for layer content (layer textures plus scene over textures), in bytes,
   * reported as health `gpuMB` (design/27 §13). Canvas 2D holds none.
   */
  gpuBytes?(): number;
  /**
   * The longest time one frame spent uploading in strips within its budget over the last minute
   * (`UploadMeter.max`: ms of the render worker's CPU time in the copies, not GPU time), reported as
   * telemetry `uploadMs`. Whole uploads made by design are apart (`wholeUploads`).
   */
  uploadMs?(): number;
  /**
   * Frames that uploaded content on screen whole by design (a `refresh` of the live copy, recovery after a
   * device loss), since the compositor was created, and the longest of the last minute in ms.
   */
  wholeUploads?(): { count: number; maxMs: number };
  /**
   * The colour (0-255 each) in the middle of `frame` as this compositor would draw it, or null when it cannot draw
   * it. The motion worker's test frame goes through here before any of its pictures is shown (design/32 "Screens"):
   * a frame the GPU cannot take would fail the whole draw, the words with it.
   */
  sampleFrame?(frame: VideoFrame): Promise<readonly number[] | null>;
}

/**
 * Where a frame's drawing starts (design/27 §7.1 opaque-first): the top-most of the first `n` layers whose
 * live content is a full-frame opaque bitmap (`Stack.opaque`) shown at full weight (not fading). It hides
 * every layer under it and the clear colour, so a compositor draws from it, without blending; 0 when there
 * is none.
 */
export function opaqueFrom(
  layers: LayerStack<ImageBitmap>[],
  n: number,
  width: number,
  height: number,
): number {
  /* @hot */
  for (let l = n - 1; l > 0; l--) if (opaqueLive(layers[l]!, width, height)) return l;
  return 0;
}

/** Whether a layer shows a full-frame opaque bitmap at full weight this frame (see `opaqueFrom`). */
export function opaqueLive(ls: LayerStack<ImageBitmap>, width: number, height: number): boolean {
  /* @hot */
  // A crossfade, or an in-place fade of late parts, blends two copies.
  if (ls.fading || ls.refading) return false;
  const s = ls.stacks[ls.live]!;
  const b = s.bitmap;
  return (
    s.kind === SRC_BITMAP &&
    s.opaque &&
    b !== null &&
    s.x === 0 &&
    s.y === 0 &&
    drawnPx(b.width, s.scale) >= width &&
    drawnPx(b.height, s.scale) >= height
  );
}

/** Uploading frames an UploadMeter keeps of each kind. */
const UPLOAD_FRAMES = 128;

/** The upload time of recent frames with their times: the longest within a time window. */
class FrameTimes {
  private readonly ms = new Float32Array(UPLOAD_FRAMES);
  private readonly at = new Float64Array(UPLOAD_FRAMES).fill(Number.NEGATIVE_INFINITY);
  private next = 0;

  push(ms: number, now: number): void {
    /* @hot */
    this.ms[this.next] = ms;
    this.at[this.next] = now;
    this.next = (this.next + 1) % UPLOAD_FRAMES;
  }

  /** The longest of the frames kept that are at most `windowMs` old, 0.01 ms resolution. */
  max(now: number, windowMs: number): number {
    let m = 0;
    for (let i = 0; i < this.ms.length; i++)
      if (now - this.at[i]! <= windowMs && this.ms[i]! > m) m = this.ms[i]!;
    return Math.round(m * 100) / 100;
  }
}

/**
 * The CPU time a compositor spends uploading per frame (design/27 §13 `uploadMs`): the drain before the
 * draw and the one after its submit are one frame. Two kinds of frames are kept apart:
 * - budgeted frames (strips of armed content, within the per-frame budget): `max()` is the longest of
 *   those in the last WINDOW_MS (at most FRAMES of them), the figure the health `upload` alarm checks;
 * - whole frames, where content on screen was uploaded at once by design (`whole`: a `refresh` of the
 *   live copy, everything on screen after a device loss or a new compositor): counted, with the longest
 *   in the window (`wholeUploads()`), and never in `max()`, so one deliberate large copy cannot raise or
 *   hold the alarm.
 */
export class UploadMeter {
  static readonly FRAMES = UPLOAD_FRAMES;
  /** Frames older than this no longer count toward `max()` (a minute of the service). */
  static readonly WINDOW_MS = 60_000;
  private readonly budgeted = new FrameTimes();
  private readonly wholeTimes = new FrameTimes();
  private acc = 0;
  private t0 = 0;
  private running = false;
  /** Frames that uploaded content on screen whole, since the compositor was created. */
  wholeFrames = 0;
  /** Copies (or upload work) in this frame so far. */
  work = 0;
  /** Of which copies of content on screen made whole by design (not budgeted). */
  whole = 0;

  begin(): void {
    /* @hot */
    this.acc = 0;
    this.work = 0;
    this.whole = 0;
    this.resume();
  }

  resume(): void {
    /* @hot */
    this.t0 = performance.now();
    this.running = true;
  }

  pause(): void {
    /* @hot */
    if (this.running) this.acc += performance.now() - this.t0;
    this.running = false;
  }

  /** Upload time of this frame so far, ms. */
  elapsed(): number {
    /* @hot */
    return this.running ? this.acc + performance.now() - this.t0 : this.acc;
  }

  /** Close the frame: it counts when it uploaded anything (`work`), as a whole frame when `whole`. */
  end(): void {
    /* @hot */
    this.pause();
    if (this.work > 0) {
      const now = performance.now();
      if (this.whole > 0) {
        this.wholeFrames++;
        this.wholeTimes.push(this.acc, now);
      } else this.budgeted.push(this.acc, now);
    }
    this.acc = 0;
    this.work = 0;
    this.whole = 0;
  }

  /** The longest budgeted upload frame of the last WINDOW_MS, ms (0 when none). */
  max(now = performance.now()): number {
    return this.budgeted.max(now, UploadMeter.WINDOW_MS);
  }

  /** Whole uploads (by design): how many frames since the start, and the longest of the last WINDOW_MS. */
  wholeUploads(now = performance.now()): { count: number; maxMs: number } {
    return { count: this.wholeFrames, maxMs: this.wholeTimes.max(now, UploadMeter.WINDOW_MS) };
  }
}

/**
 * The slots whose frames a layer may draw: 0-3 are the host's media elements (two for backgrounds, two for media
 * videos), then the MOTION_SLOTS of the motion worker (generated backgrounds, design/32).
 */
export const MOTION_SLOT_FIRST = 4;
export const MOTION_SLOTS = 3;
export const MAX_VIDEO_SLOTS = MOTION_SLOT_FIRST + MOTION_SLOTS;

/**
 * Whether a scene stack draws its video this frame (design/27 §7.2): its slot holds a frame loaded under
 * the stack's generation. A stack without a known generation (videoGen < 0) never shows a frame, so a
 * reused slot cannot show another clip in the slide; its poster in the base shows instead.
 */
export function sceneVideoPresent(s: Stack<unknown>, v: VideoFrames): boolean {
  /* @hot */
  const slot = s.videoSlot;
  return (
    slot >= 0 &&
    slot < MAX_VIDEO_SLOTS &&
    s.videoGen >= 0 &&
    v.frames[slot] != null &&
    v.gen[slot] === s.videoGen
  );
}
