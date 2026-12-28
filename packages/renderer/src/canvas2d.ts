import {
  type Compositor,
  type FrameInputs,
  type GpuAssistCounts,
  opaqueFrom,
  opaqueLive,
  sceneVideoPresent,
} from './compositor.ts';
import {
  MASK_ELLIPSE,
  MASK_ROUND,
  PLANE_FLOATS,
  PLANE_MASK,
  PLANE_OPACITY,
  PLANE_RADII,
  PLANE_UV,
  planeForward,
} from './scene.ts';
import {
  LAYERS,
  type LayerStack,
  SRC_BITMAP,
  SRC_EMPTY,
  SRC_SCENE,
  SRC_VIDEO,
  type Stack,
  type StackContent,
  drawnPx,
  fitRect,
} from './stacks.ts';
import { type PartSet, PS_SIZE, drawParts } from './parts.ts';
import { FxPainter } from './transition-2d.ts';
import { type GpuFence, LEAD_MAX_MS } from './gpu-fence.ts';
import { isStandInKey } from './picture-contract.ts';
import type { GpuUpload } from './gpu-upload.ts';

/**
 * Most rounded-rect mask paths kept. A layer holds at most three contents (live, armed, queued), so this
 * covers every scene the five layers can hold plus the one being offered.
 */
const MASK_CACHE = 16;

/** close-016 leak: memory bitmaps kept waiting for a GPU copy (a layer holds at most a few of them). */
const PENDING_COPIES = 8;

/**
 * How far (device px) a turned video is first drawn past each edge of its visible rect. Chromium never
 * anti-aliases a VideoFrame's edges, so a turned plane's edges are cut by an anti-aliased fill instead, and
 * the pixels that fill half covers need video under them: this enlarged first draw puts the edge texels
 * there, under the exact draw.
 */
const BLEED = 1.5;

/** A rounded-rect mask in a plane's frame units (corner radii rx, ry), as a fill path. */
type RoundMask = { rx: number; ry: number; path: Path2D };

/**
 * Bilinear, low, as the WebGPU sampler (gpu.ts: linear min/mag filter, no mips): a scaled picture is as sharp on
 * Canvas 2D as on WebGPU, set explicitly rather than left to the browser's default (which it equals, so a 1:1 draw is
 * unchanged). Context state is lost when a canvas is resized: these canvases never are (a new size makes a new
 * compositor). Never 'high', never nearest.
 */
function bilinear(c: OffscreenCanvasRenderingContext2D): void {
  c.imageSmoothingEnabled = true;
  c.imageSmoothingQuality = 'low';
}

/**
 * Canvas 2D fallback compositor, used when WebGPU is unavailable (headless tests, odd machines, software
 * adapters). It draws the same bitmaps and video frames with the same crossfade maths: the pair is mixed
 * in a scratch canvas with additive blending of premultiplied colour (exact mix), then composited over.
 * A tight sprite (design/27 §7.3) is drawn at its offset, and a crossfade of two sprites mixes only the
 * rect they cover. A full-frame opaque bitmap at full weight is drawn over the last frame ('source-over': it covers
 * every pixel at alpha 1, and Chromium gives a 'copy' draw an extra full-canvas pass, O48) and nothing under it is drawn,
 * the clear included (`opaqueFrom`).
 *
 * A scene stack (SRC_SCENE, design/27 §7.2, scene.ts) draws its base, then, while its slot holds a frame
 * of the stack's generation, the video through its plane, then its over. The video is drawn with
 * `setTransform` to the plane's forward affine (the frame's unit square to device px, rotation and flips
 * included) and the 9-argument `drawImage` of its visible part: the plane's UV rect cut to the picture, so
 * a crop's padding stays empty and the image's own edges are the frame's. An upright plane with a rect
 * mask needs nothing more; its edges snap to whole pixels, as Chromium draws every upright image.
 *
 * Chromium anti-aliases neither a 2D clip on an OffscreenCanvas nor a VideoFrame's edges (both measured),
 * so masks and turned edges are cut with fills, which are anti-aliased: the video is drawn into the mask
 * canvas within its pixel bounds, kept where the visible rect (turned planes) and the mask path (ellipse,
 * rounded rect) cover it ('destination-in'), and that rect is copied to the target. Mask paths and the
 * extra canvases are made when the scene is offered (`prepare`), never per frame.
 *
 * A scene is several draws, so it is composed at full alpha before it is weighted: in the scene canvas
 * during a crossfade (then mixed like any source), or in the scratch canvas when it fades alone.
 *
 * An in-place fade (`LayerStack.incoming`, a slide's late parts) is mixed like a crossfade: the live copy is the
 * outgoing side, the fresh copy the incoming one, at `refadeWeight`.
 */
export class Canvas2DCompositor implements Compositor {
  readonly kind = '2d' as const;
  private ctx: OffscreenCanvasRenderingContext2D;
  private scratch: OffscreenCanvas;
  private sctx: OffscreenCanvasRenderingContext2D;
  private rect = new Float32Array(4);
  /** The rect a crossfade mixes: x0, y0, x1, y1 (device px). */
  private mix = new Float64Array(4);
  private clearStyle = '';
  private clearKey = -1;
  private pixelStyle = '';
  private pixelKey = -1;
  /** Composes one scene at full alpha for a crossfade; made with the first scene offered. */
  private sceneCanvas: OffscreenCanvas | null = null;
  private scenectx: OffscreenCanvasRenderingContext2D | null = null;
  /** Holds a masked video while its mask is applied; made with the first masked scene offered. */
  private maskCanvas: OffscreenCanvas | null = null;
  private maskctx: OffscreenCanvasRenderingContext2D | null = null;
  /** The unit ellipse (frame units), made with the first elliptical mask. */
  private ellipse: Path2D | null = null;
  private rounds: RoundMask[] = [];
  /** The forward affine of the plane being drawn (setTransform arguments). */
  private fwd = new Float64Array(6);
  /** The layers of the last frame: which masks are still held when the cache is full. */
  private held: LayerStack<ImageBitmap>[] | null = null;
  /** The frame's moving parts (design/36), drawn over their slide as a scene's over is. */
  private moving: FrameInputs['moving'];
  private partsAt = 0;
  private readonly partState = new Float64Array(PS_SIZE);
  private readonly fxPainter = new FxPainter();
  private fxLive: Stack<ImageBitmap> | null = null;
  private fxOut: Stack<ImageBitmap> | null = null;
  private fxFrame: FrameInputs | null = null;
  private readonly fxSide = (
    ctx: OffscreenCanvasRenderingContext2D,
    isNew: boolean,
    alpha: number,
    moved: boolean,
  ): void => {
    /* @hot */
    this.mixSource(ctx, (isNew ? this.fxLive : this.fxOut)!, this.fxFrame!, alpha, moved);
  };
  /** close-016 leak: GPU back-pressure (gpu-fence.ts) and GPU copies of arriving pictures (gpu-upload.ts). */
  private readonly assist: GpuAssist;
  /** Memory bitmaps that arrived while the uploader was busy, oldest first (`copyPending`). */
  private readonly pending: ImageBitmap[] = [];
  /**
   * close-016 leak check: each GPU copy the layers may hold (`copies[i]`) and the memory bitmap it was made from
   * (`originals[i]`), kept until the copy is let go (closed: width 0, `sweep`). A GPU copy dies with the GPU process
   * (measured: after `Browser.crashGpuProcess` a Canvas 2D window holding only copies stayed black through two GOs);
   * the memory bitmap does not, so a lost GPU puts it back (`restoreOriginals`), as 0.15.0 held it.
   */
  private readonly copies: ImageBitmap[] = [];
  private readonly originals: ImageBitmap[] = [];
  /** The GPU was lost: no more copies (the uploader's context is gone); memory bitmaps are held as they came. */
  private gpuGone = false;
  /**
   * close-016 r12: how far ahead of the frame's time its crossfades are drawn: the fence's measured GPU lag (at most
   * LEAD_MAX_MS; LEAD_MAX_MS until one is measured), so a frame shows the weight of the time it reaches the screen. 0
   * without a fence (0.15.0).
   */
  private lead = 0;
  /**
   * Per layer: the running fade last drawn (its start time) and the time it was drawn for. The lead changes between two
   * frames of one fade (LEAD_MAX_MS before anything is measured, then a fast GPU's few ms), and a fade never goes back
   * for it (`forward`).
   */
  private readonly fadeOf = new Float64Array(LAYERS.length).fill(Number.NaN);
  private readonly fadeAt = new Float64Array(LAYERS.length);

  readonly canvas: OffscreenCanvas;
  readonly width: number;
  readonly height: number;

  /** See Compositor.sampleFrame. */
  async sampleFrame(frame: VideoFrame): Promise<readonly number[] | null> {
    const ctx = new OffscreenCanvas(1, 1).getContext('2d', { willReadFrequently: true });
    if (!ctx) return null;
    ctx.drawImage(frame, 0, 0, 1, 1);
    return [...ctx.getImageData(0, 0, 1, 1).data.subarray(0, 3)];
  }

  constructor(canvas: OffscreenCanvas, width: number, height: number, assist: GpuAssist = NO_ASSIST) {
    this.canvas = canvas;
    this.width = width;
    this.height = height;
    const ctx = canvas.getContext('2d', { alpha: false, desynchronized: true });
    if (!ctx) throw new Error('2D context unavailable');
    bilinear(ctx);
    this.ctx = ctx;
    this.scratch = new OffscreenCanvas(width, height);
    const s = this.scratch.getContext('2d');
    if (!s) throw new Error('2D scratch context unavailable');
    bilinear(s);
    this.sctx = s;
    this.assist = assist;
  }

  gpuBusy(): boolean {
    /* @hot */
    const f = this.assist.fence;
    const side = this.assist.side;
    // Both polled: a signalled sync is let go at once.
    const a = f?.busy() === true;
    const b = side?.busy() === true;
    return a || b;
  }

  /**
   * close-016 r12: poll the fences on a frame the engine does not draw (the canvas already shows it), so a frame's GPU
   * time (`GpuFence.lagMs`) is measured between idle redraws too, before a GO. Holds nothing (no held count); returns
   * whether the GPU still runs the last marked frame.
   */
  gpuPoll(): boolean {
    /* @hot */
    // Both polled: a signalled sync is let go at once.
    const a = this.assist.fence?.running() === true;
    const b = this.assist.side?.running() === true;
    return a || b;
  }

  /**
   * close-016 r12: how far ahead of its time the next frame's crossfades are drawn (`lead`): the fence's measured GPU
   * lag of fade frames, at most LEAD_MAX_MS; LEAD_MAX_MS until one is measured; 0 without a live fence (0.15.0). The
   * compositor golden asks it to draw the frame that reaches the screen at a given time (golden/compositor-page.ts).
   */
  fadeLeadMs(): number {
    /* @hot */
    const fence = this.assist.fence;
    // The lag is that of frames that draw a flip or a fade (`GpuFence.fadeLagMs`): an idle redraw's is far shorter.
    if (fence?.alive !== true) return 0;
    return fence.fadeMeasured === false ? LEAD_MAX_MS : Math.min(fence.fadeLagMs, LEAD_MAX_MS);
  }

  /**
   * close-016 r12: a layer of the frame fades (a crossfade or an in-place fade): the frame is marked as a fade frame
   * (`GpuFence.fadeLagMs`). Pictures are copied whatever fades (`adopt`): one drawn as it came stays in Chromium's
   * image cache after it is closed (the leak the copies avoid; holding copies back during fades and GPU frames put arm N
   * 1080 at 800-810 MB, r12 E1/E2).
   */
  private fadesRunning(layers: readonly LayerStack<ImageBitmap>[]): boolean {
    /* @hot */
    for (let i = 0; i < layers.length; i++) {
      const ls = layers[i]!;
      if (ls.fading || ls.refading) return true;
    }
    return false;
  }

  /**
   * close-016 leak: fence the work another canvas of this thread queued to make `b` (a picture scaled on receipt,
   * prescale.ts): new frames wait for it as for the last frame, so that canvas's queue cannot grow behind the frames.
   */
  fenceOn(b: ImageBitmap): void {
    this.assist.side?.mark(b);
  }

  gpuCounts(): GpuAssistCounts {
    return {
      copies: this.assist.upload?.made ?? 0,
      crops: (this.assist.fence?.crops ?? 0) + (this.assist.side?.crops ?? 0),
    };
  }

  adopt(c: StackContent<ImageBitmap>, later = false): void {
    const u = this.assist.upload;
    if (!u || this.gpuGone) return;
    // close-016 r14: only a picture of the uploader's size is copied (`GpuUpload.fits`: its canvas is never resized, a
    // resize waits on the GPU process); any other is held as it came (0.15.0), never queued for later.
    // close-016 hold: `later` (another content's flip is due on the next frame, the engine's `flipComing`): the copy
    // waits in the queue (`copyPending`). A copy uploads the whole picture on the render worker, which waits there while
    // the GPU is busy (measured: 4.6-8.9 ms at 1920x1080 on 2 pinned CPUs; about 28 ms in CI's S7d failure, the armed
    // stand-in of the next cue arriving just after the live stand-in's flip), so the flip's frame missed its vsync.
    // PR 76 nightly (arm L hook): a B1 stand-in is queued, never copied on arrival. A copy uploads the whole bitmap on
    // the render worker, which waits there while the GPU is busy (44-46 ms each at 1920x1080 on 2 pinned CPUs, one after
    // another), and the stand-in is what a GO's give-up waits for: its held report must not wait for uploads. Most are
    // let go within a GO or two (the next stand-in takes the slot, the cue's slide comes) and are then never copied.
    // Nor is it copied on its own flip's frame (`copyPending`): a later frame copies it while a layer still holds it.
    const urgent = isStandInKey(c.key);
    if (c.bitmap && u.fits(c.bitmap)) {
      const g = !later && !urgent && u.ready() ? u.copy(c.bitmap) : null;
      if (g) {
        this.keep(g, c.bitmap);
        c.bitmap = g;
      } else this.later(c.bitmap);
    }
    if (c.over && u.fits(c.over)) {
      const g = !later && u.ready() ? u.copy(c.over) : null;
      if (g) {
        this.keep(g, c.over);
        c.over = g;
      } else this.later(c.over);
    }
  }

  /** A GPU copy made of `original`: the memory bitmap is kept until the copy is let go (`sweep`). */
  private keep(copy: ImageBitmap, original: ImageBitmap): void {
    this.copies.push(copy);
    this.originals.push(original);
  }

  /** Close the memory bitmap of every GPU copy let go since (closed: width 0). Allocation free. */
  private sweep(): void {
    /* @hot */
    const cs = this.copies;
    const os = this.originals;
    for (let i = cs.length - 1; i >= 0; i--) {
      if (cs[i]!.width !== 0) continue;
      os[i]!.close();
      const last = cs.length - 1;
      cs[i] = cs[last]!;
      os[i] = os[last]!;
      cs.pop();
      os.pop();
    }
  }

  /**
   * close-016 leak check: the GPU was lost (the uploader's context with it), and every GPU copy with it. Put each
   * copy's memory bitmap back wherever the layers hold the copy, close the copies, and (`gone`) copy no more: the
   * window then holds memory bitmaps, as 0.15.0. Returns whether anything held changed (the frame on the screen is
   * redrawn).
   */
  private restoreOriginals(layers: readonly LayerStack<ImageBitmap>[], gone = true): boolean {
    if (gone) this.gpuGone = true;
    this.pending.length = 0;
    const cs = this.copies;
    const os = this.originals;
    let changed = false;
    for (let i = 0; i < cs.length; i++) {
      const copy = cs[i]!;
      const orig = os[i]!;
      if (copy.width === 0) {
        orig.close();
        continue;
      }
      let n = 0;
      for (const ls of layers) n += ls.swapBitmap(copy, orig);
      copy.close();
      if (n > 0) changed = true;
      else orig.close();
    }
    cs.length = 0;
    os.length = 0;
    return changed;
  }

  /** close-016 leak check, test mode: memory bitmaps kept behind GPU copies still held (counted as held). */
  keptOriginals(): number {
    this.sweep();
    return this.originals.length;
  }

  /** A memory bitmap to copy once the uploader is ready (the newest PENDING_COPIES; older ones stay as they came). */
  private later(b: ImageBitmap): void {
    const q = this.pending;
    if (q.length >= PENDING_COPIES) q.shift();
    q.push(b);
  }

  /**
   * close-016 leak: copy one memory bitmap that arrived while the uploader was busy, if it is ready, and put the copy
   * in its place wherever the layers hold it (the memory bitmap kept behind it, `keep`). A bitmap no layer holds any
   * more (closed, replaced, scaled) is dropped. Called by the engine once a frame, outside the frame's checkpoint; it
   * first closes the memory bitmaps of copies let go (`sweep`), and on a lost GPU puts the memory bitmaps back
   * (`restoreOriginals`). Returns true when the frame on the screen must be drawn again (a lost GPU).
   * close-016 hold: `flipComing` (a flip is due on this frame or the next): only a bitmap that flip shows is copied (its
   * frame draws it anyway); the others wait in the queue for a frame with no flip due, so no upload delays a flip.
   * PR 76 nightly (arm L hook, lost GOs at 702f8ae6 on both hubs): nothing is copied on the frame a stand-in flips
   * (`LayerStack.flipShowsBitmap` is false while its flip is pending). Not the cue's own picture: it came 11 ms after
   * the give-up asked for the stand-in's flip, its upload held that frame 30 to 45 ms on CI's runner, past the next GO
   * 170 ms after the first, and the GO guard took the whole frame back, so neither was ever drawn. Nor the stand-in:
   * one that no earlier frame copied is drawn as it came and copied on a later frame. That is no gain in time (drawing
   * it uploads it too: 10 to 36 ms in the draw on 2 pinned CPUs, as its copy took), only one upload on that frame, not
   * two.
   * S7e: nor is a stand-in copied while it waits in its slot for a GO that has come (`LayerStack.standInAwaitsSlide`).
   * The cue's own slide is on its way, mostly 20 to 90 ms after a new window's first send on 2 pinned CPUs, and takes
   * the stand-in's place unseen; the copy held the render worker 62 to 81 ms (the uploader's first), so the slide was
   * shown at 102 to 188 ms (nightly S7e, 7 of 46 runs on the LibreOffice hub over 183.3 ms).
   */
  copyPending(f: FrameInputs, flipComing = false): boolean {
    /* @hot */
    const u = this.assist.upload;
    if (!u || this.gpuGone) return false;
    if (u.lost()) return this.restoreOriginals(f.layers);
    this.sweep();
    const q = this.pending;
    if (q.length === 0 || !u.ready()) return false;
    let i = 0;
    while (i < q.length) {
      const b = q[i]!;
      let held = false;
      let shown = false;
      let awaits = false;
      if (b.width !== 0)
        for (const ls of f.layers) {
          if (ls.holdsBitmap(b)) held = true;
          if (ls.standInAwaitsSlide(b)) awaits = true;
          if (flipComing && ls.flipShowsBitmap(b)) shown = true;
        }
      if (awaits || (held && flipComing && !shown)) {
        i++;
        continue;
      }
      for (let k = i; k < q.length - 1; k++) q[k] = q[k + 1]!;
      q.pop();
      if (!held) continue;
      const g = u.copy(b);
      if (!g) return false;
      for (const ls of f.layers) ls.swapBitmap(b, g);
      this.keep(g, b);
      return false;
    }
    return false;
  }

  /** Whether `b` is a memory bitmap still queued for its GPU copy (`later`, `copyPending`). Allocation free. */
  copyWaits(b: ImageBitmap): boolean {
    /* @hot */
    const u = this.assist.upload;
    if (!u || this.gpuGone) return false;
    const q = this.pending;
    for (let i = 0; i < q.length; i++) if (q[i] === b) return b.width !== 0;
    return false;
  }

  /**
   * close-016 leak check: before another compositor takes the layers (Canvas 2D to WebGPU, `retryGpu`): put the memory
   * bitmaps back where the layers hold their GPU copies (closed), so the new compositor holds what survives a GPU loss.
   */
  giveBack(f: FrameInputs): void {
    if (this.copies.length > 0) this.restoreOriginals(f.layers, false);
  }

  /**
   * The offer handler (design/27 §7.2): the engine calls it with every content offered to a layer, before
   * the layer takes it, and with the stacks it holds when the compositor is created. A scene's mask path
   * and the canvases it is drawn through are made here, so drawing it allocates nothing.
   */
  prepare(_layer: number, c: StackContent<ImageBitmap>): void {
    const p = c.plane;
    if (c.kind !== SRC_SCENE || !p || p.length !== PLANE_FLOATS) return;
    this.sceneTarget();
    const kind = p[PLANE_MASK]!;
    // The inverse of an upright affine is upright.
    if (kind === MASK_ELLIPSE || kind === MASK_ROUND || !upright(p[0]!, p[1]!, p[2]!, p[3]!))
      this.maskTarget();
    if (kind === MASK_ELLIPSE) this.ellipseMask();
    else if (kind === MASK_ROUND) {
      const rx = p[PLANE_RADII]!;
      const ry = p[PLANE_RADII + 1]!;
      if (!this.findRound(rx, ry)) this.makeRound(rx, ry);
    }
  }

  draw(f: FrameInputs): void {
    /* @hot */
    this.held = f.layers;
    this.moving = f.moving;
    const fence = this.assist.fence;
    // close-016 r12: a lag not measured yet (a fresh window's first GO) is taken as the most the lead goes.
    this.lead = this.fadeLeadMs();
    this.partsAt = this.forward(f.now, this.partsAt);
    const ctx = this.ctx;
    ctx.globalAlpha = 1;
    ctx.globalCompositeOperation = 'source-over';
    const ck = ((f.clear[0]! * 255) << 16) | ((f.clear[1]! * 255) << 8) | (f.clear[2]! * 255);
    if (ck !== this.clearKey) {
      // Only on a look change.
      this.clearKey = ck;
      this.clearStyle = rgbString(f.clear[0]! * 255, f.clear[1]! * 255, f.clear[2]! * 255);
    }
    const n = f.layers.length;
    const first = opaqueFrom(f.layers, n, this.width, this.height);
    if (n > 0 && opaqueLive(f.layers[first]!, this.width, this.height)) {
      // Opaque and covering the frame: it replaces the clear and every layer under it. Drawn 'source-over', not
      // 'copy' (O48): Chromium's 2D canvas gives a 'copy' draw an extra full-canvas pass (it clears the whole canvas
      // first), every frame (under SwiftShader at 3840 it doubled the GPU process's work); every pixel of an opaque bitmap
      // that covers this alpha: false canvas is written either way.
      const top = f.layers[first]!.liveStack;
      const b = top.bitmap!;
      // Covers the frame (opaqueLive): whole px, never short of it (the rest would keep the last frame).
      ctx.drawImage(b, 0, 0, drawnPx(b.width, top.scale), drawnPx(b.height, top.scale));
      const set = this.partsOf(top);
      if (set) this.overlay(ctx, set, top);
      for (let i = first + 1; i < n; i++) this.drawLayer(f.layers[i]!, i, f);
    } else {
      ctx.fillStyle = this.clearStyle;
      ctx.fillRect(0, 0, this.width, this.height);
      for (let i = 0; i < n; i++) this.drawLayer(f.layers[i]!, i, f);
    }
    if (f.testPixel[0]! >= 0) {
      const pk = (f.testPixel[0]! << 16) | (f.testPixel[1]! << 8) | f.testPixel[2]!;
      if (pk !== this.pixelKey) {
        this.pixelKey = pk;
        this.pixelStyle = rgbString(f.testPixel[0]!, f.testPixel[1]!, f.testPixel[2]!);
      }
      ctx.globalAlpha = 1;
      ctx.fillStyle = this.pixelStyle;
      ctx.fillRect(0, 0, 1, 1);
    }
    // close-016 leak: fence the frame's GPU work (the engine draws no new frame until it has run). A frame that flips
    // (drawn whatever the GPU's state, close-016 r12) is fenced in place of an older frame still running; a frame that
    // flips or draws a fade is marked as such (its GPU time leads the fades, `GpuFence.fadeLagMs`).
    if (fence) {
      const flip = f.flipFrame === true;
      fence.mark(undefined, flip, flip || this.fadesRunning(f.layers));
    }
  }

  /**
   * The time what moves is drawn for: `now` and the lead, never before `last`, the time it was drawn for on the frame
   * before. A first fade is drawn LEAD_MAX_MS ahead; a fast GPU's lag, measured a frame later, took it back to its start:
   * the new slide showed nearly whole, vanished, then faded in. Held until the time catches up, at most LEAD_MAX_MS
   * (further ahead, the clock itself was set back).
   */
  private forward(now: number, last: number): number {
    /* @hot */
    const at = now + this.lead;
    return last > at && last <= now + LEAD_MAX_MS ? last : at;
  }

  private drawLayer(ls: LayerStack<ImageBitmap>, i: number, f: FrameInputs): void {
    /* @hot */
    // An in-place fade (late parts, design/14 "Late units"): the fresh copy fades in over the live one, mixed
    // like a crossfade's two sides.
    const inPlace = ls.refading && !ls.fading && this.hasSource(ls.incoming, f);
    const live = inPlace ? ls.incoming : ls.liveStack;
    const out = inPlace ? ls.liveStack : ls.armedStack;
    const liveOn = this.hasSource(live, f);
    const outOn = (inPlace || ls.fading) && this.hasSource(out, f);
    if (!liveOn && !outOn) return;
    let at = f.now + this.lead;
    if (inPlace || ls.fading) {
      const start = inPlace ? ls.refadeStart : ls.fadeStart;
      if (this.fadeOf[i] === start) at = this.forward(f.now, this.fadeAt[i]!);
      this.fadeOf[i] = start;
      this.fadeAt[i] = at;
    }
    const w = inPlace ? ls.refadeWeight(at) : ls.weight(at);
    const ctx = this.ctx;
    if (ls.fading && ls.fadeFx !== 0) {
      this.drawFx(ls, f, at);
      ctx.globalAlpha = 1;
      return;
    }
    if (liveOn && outOn) {
      // Mixed in the scratch, within the rect the two sources cover (two sprites: their union).
      const m = this.mix;
      m[0] = this.width;
      m[1] = this.height;
      m[2] = 0;
      m[3] = 0;
      this.coverOf(out);
      this.coverOf(live);
      const x0 = Math.max(0, Math.floor(m[0]!));
      const y0 = Math.max(0, Math.floor(m[1]!));
      const x1 = Math.min(this.width, Math.ceil(m[2]!));
      const y1 = Math.min(this.height, Math.ceil(m[3]!));
      if (!(x1 > x0 && y1 > y0)) return;
      const s = this.sctx;
      s.globalCompositeOperation = 'source-over';
      s.clearRect(x0, y0, x1 - x0, y1 - y0);
      this.mixSource(s, out, f, 1 - w);
      s.globalCompositeOperation = 'lighter';
      this.mixSource(s, live, f, w);
      ctx.globalAlpha = 1;
      if (x0 === 0 && y0 === 0 && x1 === this.width && y1 === this.height) ctx.drawImage(this.scratch, 0, 0);
      else ctx.drawImage(this.scratch, x0, y0, x1 - x0, y1 - y0, x0, y0, x1 - x0, y1 - y0);
      return;
    }
    const one = liveOn ? live : out;
    const a = liveOn ? w : 1 - w;
    if (a < 1 && this.layered(one, f)) {
      // A scene fading alone: composed at full alpha first, so its parts do not show through each other.
      const s = this.sctx;
      s.globalCompositeOperation = 'source-over';
      s.globalAlpha = 1;
      s.clearRect(0, 0, this.width, this.height);
      this.drawSource(s, one, f);
      ctx.globalAlpha = a;
      ctx.drawImage(this.scratch, 0, 0);
    } else {
      ctx.globalAlpha = a;
      this.drawSource(ctx, one, f);
    }
    ctx.globalAlpha = 1;
  }

  /** The moving parts of a stack's slide; null when nothing on it moves. */
  private partsOf(s: Stack<ImageBitmap>): PartSet | null {
    /* @hot */
    const mv = this.moving;
    return mv && mv.size > 0 && s.key !== '' ? mv.get(s.key) : null;
  }

  private overlay(ctx: OffscreenCanvasRenderingContext2D, set: PartSet, s: Stack<ImageBitmap>): void {
    /* @hot */
    drawParts(
      ctx,
      set.parts,
      this.moving!.at(s.cueIndex),
      this.partsAt,
      this.width,
      this.height,
      this.partState,
    );
  }

  /**
   * One slide giving way to the next by a style (transition-fx.ts), each side drawn where the style has it. The
   * layers below stay as they are: a side is never erased, only not drawn.
   */
  private drawFx(ls: LayerStack<ImageBitmap>, f: FrameInputs, at: number): void {
    /* @hot */
    this.fxLive = ls.liveStack;
    this.fxOut = ls.armedStack;
    this.fxFrame = f;
    this.fxPainter.draw(
      this.ctx,
      this.sctx,
      ls.fadeFx,
      ls.progress(at),
      this.width,
      this.height,
      this.hasSource(ls.armedStack, f),
      this.hasSource(ls.liveStack, f),
      this.fxSide,
    );
    this.fxFrame = null;
  }

  /** Grow the crossfade's rect by what a stack covers: a bitmap its sprite rect, anything else the frame. */
  private coverOf(s: Stack<ImageBitmap>): void {
    /* @hot */
    const m = this.mix;
    let x0 = 0;
    let y0 = 0;
    let x1 = this.width;
    let y1 = this.height;
    if (s.kind === SRC_BITMAP && !this.partsOf(s)) {
      const b = s.bitmap;
      if (!b) return;
      x0 = s.x;
      y0 = s.y;
      x1 = s.x + drawnPx(b.width, s.scale);
      y1 = s.y + drawnPx(b.height, s.scale);
    }
    if (x0 < m[0]!) m[0] = x0;
    if (y0 < m[1]!) m[1] = y0;
    if (x1 > m[2]!) m[2] = x1;
    if (y1 > m[3]!) m[3] = y1;
  }

  /** Draw a stack into the crossfade's scratch at `alpha`, with the scratch's current blend mode. */
  private mixSource(
    s: OffscreenCanvasRenderingContext2D,
    st: Stack<ImageBitmap>,
    f: FrameInputs,
    alpha: number,
    /** `s` is moved or clipped: a video sets its own transform, so it is drawn on a frame of its own first. */
    moved = false,
  ): void {
    /* @hot */
    if ((moved && st.kind === SRC_SCENE) || this.layered(st, f)) {
      const sc = this.scenectx ?? this.sceneTarget();
      sc.globalCompositeOperation = 'source-over';
      sc.globalAlpha = 1;
      sc.clearRect(0, 0, this.width, this.height);
      this.drawSource(sc, st, f);
      s.globalAlpha = alpha;
      s.drawImage(this.sceneCanvas!, 0, 0);
      return;
    }
    s.globalAlpha = alpha;
    this.drawSource(s, st, f);
  }

  private hasSource(s: Stack<ImageBitmap>, f: FrameInputs): boolean {
    /* @hot */
    if (s.kind === SRC_EMPTY) return false;
    if (s.kind === SRC_BITMAP) return s.bitmap !== null;
    if (s.kind === SRC_SCENE) return s.bitmap !== null || s.over !== null || sceneVideoPresent(s, f.video);
    return s.videoSlot >= 0 && f.video.frames[s.videoSlot] != null;
  }

  /** Whether a stack is more than one draw (a scene with two of base, video and over). */
  private layered(s: Stack<ImageBitmap>, f: FrameInputs): boolean {
    /* @hot */
    if (this.partsOf(s)) return true;
    if (s.kind !== SRC_SCENE) return false;
    let n = 0;
    if (s.bitmap) n++;
    if (s.over) n++;
    if (n < 2 && sceneVideoPresent(s, f.video) && s.plane[PLANE_OPACITY]! > 0) n++;
    return n > 1;
  }

  private drawSource(ctx: OffscreenCanvasRenderingContext2D, s: Stack<ImageBitmap>, f: FrameInputs): void {
    /* @hot */
    this.drawPicture(ctx, s, f);
    const set = this.partsOf(s);
    if (set) this.overlay(ctx, set, s);
  }

  private drawPicture(ctx: OffscreenCanvasRenderingContext2D, s: Stack<ImageBitmap>, f: FrameInputs): void {
    /* @hot */
    // Bitmaps are drawn at their offset (a full-frame bitmap at 0, 0; a tight sprite where it was drawn), 1:1 or
    // upscaled by their composite scale (a B1 picture decoded at 1920 on a wider window, `Stack.scale`).
    if (s.kind === SRC_BITMAP) {
      const b = s.bitmap;
      if (b) ctx.drawImage(b, s.x, s.y, drawnPx(b.width, s.scale), drawnPx(b.height, s.scale));
      return;
    }
    if (s.kind === SRC_SCENE) {
      const b = s.bitmap;
      if (b) ctx.drawImage(b, s.x, s.y, b.width, b.height);
      if (sceneVideoPresent(s, f.video)) this.drawPlane(ctx, s.plane, f.video.frames[s.videoSlot]!);
      const o = s.over;
      if (o) ctx.drawImage(o, s.overX, s.overY, o.width, o.height);
      return;
    }
    if (s.kind === SRC_VIDEO) {
      const fr = f.video.frames[s.videoSlot];
      if (!fr) return;
      fitRect(fr.displayWidth, fr.displayHeight, this.width, this.height, s.fit, this.rect);
      ctx.drawImage(fr, this.rect[0]!, this.rect[1]!, this.rect[2]!, this.rect[3]!);
    }
  }

  /**
   * The video of a scene through its plane, at the context's alpha times the plane's opacity, in the
   * context's blend mode. In frame units (the forward affine is the transform) the frame's [0, 1] square
   * maps to UV [u0, u1] x [v0, v1], so the visible part is the UV rect cut to 0..1, drawn from that part of
   * the frame's pixels at the same share of the unit square. Outside it (a crop's padding) nothing is drawn.
   */
  private drawPlane(ctx: OffscreenCanvasRenderingContext2D, plane: Float32Array, fr: VideoFrame): void {
    /* @hot */
    const opacity = plane[PLANE_OPACITY]!;
    if (!(opacity > 0)) return;
    const tw = fr.displayWidth;
    const th = fr.displayHeight;
    if (!(tw > 0 && th > 0)) return;
    const u0 = plane[PLANE_UV]!;
    const v0 = plane[PLANE_UV + 1]!;
    const su = plane[PLANE_UV + 2]! - u0;
    const sv = plane[PLANE_UV + 3]! - v0;
    if (!(su > 0 && sv > 0)) return;
    const ua = Math.max(u0, 0);
    const ub = Math.min(u0 + su, 1);
    const va = Math.max(v0, 0);
    const vb = Math.min(v0 + sv, 1);
    if (!(ub > ua && vb > va)) return;
    if (!planeForward(plane, this.fwd)) return;
    // The visible rect in frame units.
    const x0 = (ua - u0) / su;
    const y0 = (va - v0) / sv;
    const dw = (ub - ua) / su;
    const dh = (vb - va) / sv;
    const kind = plane[PLANE_MASK]!;
    let mask: Path2D | null = null;
    if (kind === MASK_ELLIPSE) mask = this.ellipse ?? this.ellipseMask();
    else if (kind === MASK_ROUND) {
      const rx = plane[PLANE_RADII]!;
      const ry = plane[PLANE_RADII + 1]!;
      // Made by prepare(); made here only for a scene offered without it.
      mask = this.findRound(rx, ry) ?? this.makeRound(rx, ry);
    }
    const m = this.fwd;
    const a = m[0]!;
    const b = m[1]!;
    const c = m[2]!;
    const d = m[3]!;
    const up = upright(a, b, c, d);
    const sx = ua * tw;
    const sy = va * th;
    const sw = (ub - ua) * tw;
    const sh = (vb - va) * th;
    if (!mask && up) {
      ctx.save();
      ctx.setTransform(a, b, c, d, m[4]!, m[5]!);
      ctx.globalAlpha *= opacity;
      ctx.drawImage(fr, sx, sy, sw, sh, x0, y0, dw, dh);
      ctx.restore();
      return;
    }
    // The visible rect's device bounds in whole pixels, with a margin for the anti-aliased edge.
    const ax = a * dw;
    const ay = b * dw;
    const bx = c * dh;
    const by = d * dh;
    const ox = a * x0 + c * y0 + m[4]!;
    const oy = b * x0 + d * y0 + m[5]!;
    const left = Math.max(0, Math.floor(ox + Math.min(ax, 0) + Math.min(bx, 0)) - 2);
    const top = Math.max(0, Math.floor(oy + Math.min(ay, 0) + Math.min(by, 0)) - 2);
    const right = Math.min(this.width, Math.ceil(ox + Math.max(ax, 0) + Math.max(bx, 0)) + 2);
    const bottom = Math.min(this.height, Math.ceil(oy + Math.max(ay, 0) + Math.max(by, 0)) + 2);
    if (!(right > left && bottom > top)) return;
    const w = right - left;
    const h = bottom - top;
    const mc = this.maskctx ?? this.maskTarget();
    mc.save();
    mc.beginPath();
    mc.rect(left, top, w, h);
    mc.clip(); // whole pixels: exact without anti-aliasing; bounds 'destination-in' below
    mc.clearRect(left, top, w, h);
    mc.setTransform(a, b, c, d, m[4]!, m[5]!);
    if (!up) {
      const ex = BLEED / Math.hypot(a, b);
      const ey = BLEED / Math.hypot(c, d);
      mc.drawImage(fr, sx, sy, sw, sh, x0 - ex, y0 - ey, dw + 2 * ex, dh + 2 * ey);
    }
    mc.drawImage(fr, sx, sy, sw, sh, x0, y0, dw, dh);
    mc.globalCompositeOperation = 'destination-in';
    if (!up) mc.fillRect(x0, y0, dw, dh);
    if (mask) mc.fill(mask);
    mc.restore();
    const alpha = ctx.globalAlpha;
    ctx.globalAlpha = alpha * opacity;
    ctx.drawImage(this.maskCanvas!, left, top, w, h, left, top, w, h);
    ctx.globalAlpha = alpha;
  }

  private findRound(rx: number, ry: number): Path2D | null {
    /* @hot */
    const r = this.rounds;
    for (let i = 0; i < r.length; i++) if (r[i]!.rx === rx && r[i]!.ry === ry) return r[i]!.path;
    return null;
  }

  /**
   * A rounded-rect mask path in frame units, kept until the cache is full and no stack uses it. Its straight
   * sides are pushed a frame's size outward (a cross with rounded inner corners): inside the frame it is the
   * rounded rect, and only its corners cut the video. The frame's edges are the visible rect's, so they are
   * cut once, not twice (two anti-aliased cuts on one edge would multiply their coverage).
   */
  private makeRound(rx: number, ry: number): Path2D {
    const p = new Path2D();
    const q = Math.PI / 2;
    p.moveTo(rx, 0);
    p.lineTo(rx, -1);
    p.lineTo(1 - rx, -1);
    p.lineTo(1 - rx, 0);
    p.ellipse(1 - rx, ry, rx, ry, 0, -q, 0);
    p.lineTo(2, ry);
    p.lineTo(2, 1 - ry);
    p.lineTo(1, 1 - ry);
    p.ellipse(1 - rx, 1 - ry, rx, ry, 0, 0, q);
    p.lineTo(1 - rx, 2);
    p.lineTo(rx, 2);
    p.lineTo(rx, 1);
    p.ellipse(rx, 1 - ry, rx, ry, 0, q, 2 * q);
    p.lineTo(-1, 1 - ry);
    p.lineTo(-1, ry);
    p.lineTo(0, ry);
    p.ellipse(rx, ry, rx, ry, 0, 2 * q, 3 * q);
    p.closePath();
    if (this.rounds.length >= MASK_CACHE) {
      let drop = 0;
      for (let i = 0; i < this.rounds.length; i++)
        if (!this.roundHeld(this.rounds[i]!)) {
          drop = i;
          break;
        }
      this.rounds.splice(drop, 1);
    }
    this.rounds.push({ rx, ry, path: p });
    return p;
  }

  private roundHeld(m: RoundMask): boolean {
    for (const ls of this.held ?? []) {
      const stacks = ls.hasQueued ? [ls.stacks[0], ls.stacks[1], ls.queued] : ls.stacks;
      for (const s of stacks)
        if (
          s.kind === SRC_SCENE &&
          s.plane[PLANE_MASK] === MASK_ROUND &&
          s.plane[PLANE_RADII] === m.rx &&
          s.plane[PLANE_RADII + 1] === m.ry
        )
          return true;
    }
    return false;
  }

  private ellipseMask(): Path2D {
    if (!this.ellipse) {
      this.ellipse = new Path2D();
      this.ellipse.ellipse(0.5, 0.5, 0.5, 0.5, 0, 0, 2 * Math.PI);
    }
    return this.ellipse;
  }

  /** The canvas a scene is composed in during a crossfade (frame-sized, made once). */
  private sceneTarget(): OffscreenCanvasRenderingContext2D {
    if (!this.scenectx) {
      this.sceneCanvas = new OffscreenCanvas(this.width, this.height);
      const c = this.sceneCanvas.getContext('2d');
      if (!c) throw new Error('2D scene context unavailable');
      bilinear(c);
      this.scenectx = c;
    }
    return this.scenectx;
  }

  /** The canvas a masked video is drawn in before its mask is applied (frame-sized, made once). */
  private maskTarget(): OffscreenCanvasRenderingContext2D {
    if (!this.maskctx) {
      this.maskCanvas = new OffscreenCanvas(this.width, this.height);
      const c = this.maskCanvas.getContext('2d');
      if (!c) throw new Error('2D mask context unavailable');
      bilinear(c);
      this.maskctx = c;
    }
    return this.maskctx;
  }

  destroy(): void {
    // Bitmaps belong to the stacks; the memory bitmaps kept behind GPU copies are this compositor's (a copy the stacks
    // still hold stays as it is: `giveBack` runs first where the layers go on to another compositor).
    for (const o of this.originals) o.close();
    this.copies.length = 0;
    this.originals.length = 0;
  }
}

/**
 * close-016 leak: what a Canvas 2D compositor has of the GPU beyond its context: the fence that holds new frames while
 * the GPU still runs the last one, and the uploader that makes arriving pictures GPU images. Both null: 0.15.0.
 */
export type GpuAssist = {
  readonly fence: GpuFence | null;
  readonly upload: GpuUpload | null;
  /** The fence of the work other canvases of the thread queue for the compositor (`fenceOn`); null without. */
  readonly side?: GpuFence | null;
};

export const NO_ASSIST: GpuAssist = { fence: null, upload: null, side: null };

/** Whether the 2x2 part of an affine keeps rects upright (no turn, or a quarter turn; flips allowed). */
function upright(a: number, b: number, c: number, d: number): boolean {
  /* @hot */
  const aa = Math.abs(a);
  const ab = Math.abs(b);
  const ac = Math.abs(c);
  const ad = Math.abs(d);
  return (ab * 1e6 < aa && ac * 1e6 < ad) || (aa * 1e6 < ab && ad * 1e6 < ac);
}

function rgbString(r: number, g: number, b: number): string {
  return 'rgb(' + Math.round(r) + ',' + Math.round(g) + ',' + Math.round(b) + ')';
}
