import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { Compositor, FrameInputs } from './compositor.ts';
import { RenderEngine } from './engine.ts';
import {
  GpuCompositor,
  U_OVER_A,
  U_P,
  U_RECT_A,
  U_RECT_B,
  UPLOAD_BUDGET_BYTES,
  UPLOAD_BUDGET_MS,
  pipelineSources,
} from './gpu.ts';
import { perfAlarms, perfBudgets } from './health.ts';
import { PLANE_FLOATS, PLANE_OPACITY } from './scene.ts';
import { FIT_CONTAIN, LAYERS, LAYER_INDEX, LayerStack, SRC_BITMAP, SRC_SCENE, SRC_VIDEO } from './stacks.ts';

/**
 * M7 on the WebGPU compositor (design/27 §7.3), against a fake device that records queue copies with their
 * origins and sizes, scissor rects and pipelines: tight sprites (a sub-rect copy at the sprite's offset,
 * the uniform rect, the scissor of single and crossfaded draws), the opaque replace path (and the layers it
 * hides), strip uploads within the per-frame byte and time budget (the flip waits, the previous content
 * stays, nothing is torn), the engine's same-frame upload of a due flip (held to the time budget alone,
 * so late content up to 2560x1440 flips on the frame it arrives), device loss, and the `uploadMs`
 * telemetry. The pixels are checked in a browser by the compositor golden.
 */

const W = 64;
const H = 36;
const SLIDE = LAYER_INDEX.slide;
const BG = LAYER_INDEX.background;

type Tex = { label: string; destroy(): void; createView(): { tex: Tex } };
type Copy = {
  bitmap: string;
  texture: string;
  src: [number, number];
  dst: [number, number];
  size: [number, number];
};

class FakeDevice {
  copies: Copy[] = [];
  log: string[] = [];
  /** Per draw: pipeline label and the scissor in effect. */
  draws: { pipe: string; scissor: number[] }[] = [];
  uniform = new Float32Array(0);
  private pipe = '';
  private scissor: number[] = [];
  readonly queue = {
    writeBuffer: (_b: unknown, _o: number, data: Float32Array) => {
      this.uniform = new Float32Array(data);
    },
    submit: () => {
      this.log.push('submit');
    },
    copyExternalImageToTexture: (
      src: { source: { name: string }; origin?: { x: number; y: number } },
      dst: { texture: Tex; origin?: { x: number; y: number } },
      size: ArrayLike<number>,
    ) => {
      const c: Copy = {
        bitmap: src.source.name,
        texture: dst.texture.label,
        src: [src.origin?.x ?? 0, src.origin?.y ?? 0],
        dst: [dst.origin?.x ?? 0, dst.origin?.y ?? 0],
        size: [size[0]!, size[1]!],
      };
      this.copies.push(c);
      this.log.push(`copy:${c.bitmap}`);
    },
  };
  createSampler = () => ({});
  createBuffer = () => ({ destroy: () => undefined });
  createShaderModule = () => ({});
  createRenderPipelineAsync = async (d: { label: string }) => ({
    label: d.label,
    getBindGroupLayout: () => ({}),
  });
  createTexture = (d: { label: string }): Tex => {
    const t: Tex = { label: d.label, destroy: () => undefined, createView: () => ({ tex: t }) };
    return t;
  };
  createBindGroup = () => ({});
  importExternalTexture = () => ({});
  createCommandEncoder = () => ({
    copyTextureToTexture: (
      src: { texture: Tex; origin?: { x: number; y: number } },
      dst: { texture: Tex; origin?: { x: number; y: number } },
      size: ArrayLike<number>,
    ) => {
      this.log.push(
        `gpucopy:${src.texture.label}->${dst.texture.label}@${dst.origin?.x ?? 0},${dst.origin?.y ?? 0}:${size[0]}x${size[1]}`,
      );
    },
    beginRenderPass: () => ({
      setPipeline: (p: { label: string }) => {
        this.pipe = p.label;
      },
      setBindGroup: () => undefined,
      setScissorRect: (x: number, y: number, w: number, h: number) => {
        this.scissor = [x, y, w, h];
      },
      draw: () => {
        this.draws.push({ pipe: this.pipe, scissor: this.scissor });
      },
      end: () => undefined,
    }),
    finish: () => ({}),
  });
  destroy = () => undefined;
}

const context = {
  getCurrentTexture: () => ({ createView: () => ({}) }),
  unconfigure: () => undefined,
} as unknown as GPUCanvasContext;

async function gpu(budget: { bytes?: number; ms?: number } = { bytes: 0, ms: 0 }, dev = new FakeDevice()) {
  const c = new GpuCompositor(
    dev as unknown as GPUDevice,
    context,
    'rgba8unorm',
    W,
    H,
    LAYERS.length,
    budget,
  );
  await c.compile();
  return { c, dev };
}

const bitmap = (name: string, w = W, h = H) =>
  ({ name, width: w, height: h, close: () => undefined }) as unknown as ImageBitmap;

function inputs(gated = true): FrameInputs {
  return {
    layers: LAYERS.map(() => {
      const ls = new LayerStack<ImageBitmap>();
      ls.gated = gated;
      return ls;
    }),
    video: { frames: [null, null, null, null], version: new Int32Array(4), gen: new Int32Array(4).fill(-1) },
    now: 0,
    clear: new Float32Array([0, 0, 0, 1]),
    testPixel: new Int32Array([-1, 0, 0]),
  };
}

/** One engine frame without the engine: tick, upload what a due flip waits for, draw with its uploads. */
function frame(c: GpuCompositor, f: FrameInputs, now: number): void {
  f.now = now;
  for (const ls of f.layers) ls.tick(now, 16);
  if (c.uploadDue(f, now, 16)) for (const ls of f.layers) if (ls.flipPending) ls.tick(now, 16);
  c.drainUploads(f, false);
  c.draw(f);
  c.drainUploads(f, true);
}

beforeEach(() => {
  vi.stubGlobal('GPUTextureUsage', { COPY_SRC: 1, COPY_DST: 2, TEXTURE_BINDING: 4, RENDER_ATTACHMENT: 16 });
  vi.stubGlobal('GPUBufferUsage', { COPY_DST: 8, UNIFORM: 64 });
  vi.stubGlobal(
    'OffscreenCanvas',
    class {
      getContext() {
        return { fillStyle: '', fillRect: () => undefined };
      }
    },
  );
  vi.stubGlobal(
    'VideoFrame',
    class {
      readonly name = 'placeholder';
      close() {}
    },
  );
});
afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

describe('WebGPU tight sprites', () => {
  it('copies a sprite into its layer texture at its offset and draws it within its rect only', async () => {
    const { c, dev } = await gpu();
    const f = inputs();
    f.layers[SLIDE]!.offer({ key: 'S', kind: SRC_BITMAP, bitmap: bitmap('band', 40, 10), x: 12, y: 20 });
    f.layers[SLIDE]!.requestFlip('S', 0, 0, 0);
    frame(c, f, 0);
    expect(dev.copies).toEqual([
      { bitmap: 'band', texture: 'layer1-stack1', src: [0, 0], dst: [12, 20], size: [40, 10] },
    ]);
    expect(dev.draws).toEqual([{ pipe: 'single-t', scissor: [12, 20, 40, 10] }]);
    expect([...dev.uniform.slice(SLIDE * 64 + U_RECT_A, SLIDE * 64 + U_RECT_A + 4)]).toEqual([
      12, 20, 40, 10,
    ]);
  });

  it('cuts a sprite that reaches past the frame to the frame, in the copy and the scissor', async () => {
    const { c, dev } = await gpu();
    const f = inputs();
    f.layers[SLIDE]!.offer({ key: 'S', kind: SRC_BITMAP, bitmap: bitmap('wide', 40, 30), x: 50, y: 20 });
    f.layers[SLIDE]!.requestFlip('S', 0, 0, 0);
    frame(c, f, 0);
    expect(dev.copies[0]).toMatchObject({ dst: [50, 20], size: [14, 16] });
    expect(dev.draws[0]!.scissor).toEqual([50, 20, 14, 16]);
  });

  it('scissors a crossfade to the union of a full-frame layer and a sprite', async () => {
    const { c, dev } = await gpu();
    const f = inputs();
    const ls = f.layers[SLIDE]!;
    ls.offer({ key: 'A', kind: SRC_BITMAP, bitmap: bitmap('a', 20, 6), x: 4, y: 2 });
    ls.requestFlip('A', 0, 0, 0);
    frame(c, f, 0);
    ls.offer({ key: 'B', kind: SRC_BITMAP, bitmap: bitmap('b', 30, 8), x: 30, y: 26 });
    frame(c, f, 16);
    ls.requestFlip('B', 32, 1000, 32);
    dev.draws.length = 0;
    frame(c, f, 500);
    expect(ls.fading).toBe(true);
    expect(dev.draws).toEqual([{ pipe: 'pair-tt', scissor: [4, 2, 56, 32] }]);
    expect([...dev.uniform.slice(SLIDE * 64 + U_RECT_A, SLIDE * 64 + U_RECT_A + 4)]).toEqual([4, 2, 20, 6]);
    expect([...dev.uniform.slice(SLIDE * 64 + U_RECT_B, SLIDE * 64 + U_RECT_B + 4)]).toEqual([30, 26, 30, 8]);
    // A full-frame layer crossfading with the sprite covers the frame.
    ls.offer({ key: 'C', kind: SRC_BITMAP, bitmap: bitmap('c') });
    frame(c, f, 1100);
    frame(c, f, 1116);
    ls.requestFlip('C', 1200, 1000, 1200);
    dev.draws.length = 0;
    frame(c, f, 1500);
    expect(dev.draws).toEqual([{ pipe: 'pair-tt', scissor: [0, 0, W, H] }]);
  });

  it('writes a scene over its own rect and uploads base and over at their offsets', async () => {
    const { c, dev } = await gpu();
    const f = inputs();
    const plane = new Float32Array(PLANE_FLOATS);
    plane[PLANE_OPACITY] = 1;
    const s = {
      key: 'S',
      kind: SRC_SCENE,
      bitmap: bitmap('base', 50, 30),
      x: 2,
      y: 3,
      over: bitmap('over', 20, 8),
      overX: 30,
      overY: 25,
      plane,
      videoSlot: 2,
      videoGen: 1,
    };
    c.prepare(SLIDE, s);
    f.layers[SLIDE]!.offer(s);
    f.layers[SLIDE]!.requestFlip('S', 0, 0, 0);
    frame(c, f, 0);
    expect(dev.copies.map((x) => [x.bitmap, x.texture, x.dst, x.size])).toEqual([
      ['base', 'layer1-stack1', [2, 3], [50, 30]],
      ['over', 'layer1-over1', [30, 25], [20, 8]],
    ]);
    expect([...dev.uniform.slice(SLIDE * 64 + U_OVER_A, SLIDE * 64 + U_OVER_A + 4)]).toEqual([30, 25, 20, 8]);
    // Base and over (no video frame): the scissor covers both.
    expect(dev.draws[0]).toEqual({ pipe: 'single-v', scissor: [2, 3, 50, 30] });
  });

  it('scissors a contained video to its fitted rect', async () => {
    const { c, dev } = await gpu();
    const f = inputs();
    f.video.frames[2] = {
      displayWidth: 32,
      displayHeight: 32,
      close: () => undefined,
    } as unknown as VideoFrame;
    f.layers[LAYER_INDEX.media]!.offer({ key: 'V', kind: SRC_VIDEO, videoSlot: 2, fit: FIT_CONTAIN });
    f.layers[LAYER_INDEX.media]!.requestFlip('V', 0, 0, 0);
    frame(c, f, 0);
    expect(dev.draws).toEqual([{ pipe: 'single-e', scissor: [14, 0, 36, 36] }]);
  });
});

describe('WebGPU opaque layers', () => {
  it('writes an opaque full-frame layer without blending and draws nothing under it', async () => {
    const { c, dev } = await gpu();
    const f = inputs();
    const show = (l: number, key: string, b: ImageBitmap, opaque = false) => {
      f.layers[l]!.offer({ key, kind: SRC_BITMAP, bitmap: b, opaque });
      f.layers[l]!.requestFlip(key, 0, 0, 0);
    };
    show(BG, 'bg', bitmap('bg'));
    show(SLIDE, 'photo', bitmap('photo'), true);
    show(LAYER_INDEX.props, 'p', bitmap('clock', 10, 5));
    frame(c, f, 0);
    // The background under the opaque slide layer is not drawn.
    expect(dev.draws.map((d) => d.pipe)).toEqual(['replace-t', 'single-t']);
    // Fading, the opaque layer blends again and the layers under it show.
    f.layers[SLIDE]!.offer({ key: 'next', kind: SRC_BITMAP, bitmap: bitmap('next'), opaque: true });
    frame(c, f, 16);
    f.layers[SLIDE]!.requestFlip('next', 32, 300, 32);
    dev.draws.length = 0;
    frame(c, f, 100);
    expect(dev.draws.map((d) => d.pipe)).toEqual(['single-t', 'pair-tt', 'single-t']);
  });

  it('takes the flag only for a full-frame bitmap at 0, 0', () => {
    const ls = new LayerStack<ImageBitmap>();
    ls.offer({ key: 'a', kind: SRC_BITMAP, bitmap: bitmap('a', 10, 10), x: 3, y: 0, opaque: true });
    expect(ls.armedStack.opaque).toBe(false);
    ls.offer({ key: 'b', kind: SRC_VIDEO, videoSlot: 1, opaque: true });
    expect(ls.armedStack.opaque).toBe(false);
    ls.offer({ key: 'c', kind: SRC_BITMAP, bitmap: bitmap('c'), opaque: true, x: -4, y: Number.NaN });
    expect([ls.armedStack.opaque, ls.armedStack.x, ls.armedStack.y]).toEqual([true, 0, 0]);
  });
});

describe('WebGPU strip uploads', () => {
  const ROWS = 9;
  const budget = { bytes: ROWS * W * 4, ms: 0 };

  it('uploads a full frame in strips within the frame budget; the flip waits and the previous picture stays', async () => {
    const { c, dev } = await gpu(budget);
    const f = inputs();
    const ls = f.layers[SLIDE]!;
    ls.offer({ key: 'A', kind: SRC_BITMAP, bitmap: bitmap('A') });
    ls.requestFlip('A', 0, 0, 0);
    for (let i = 0; i < 4; i++) frame(c, f, i * 16);
    expect(ls.liveStack.key).toBe('A');
    dev.copies.length = 0;
    dev.draws.length = 0;
    // B is offered for a flip at 100 (asked at 50, so a later flip counts as late): it is uploaded 9 rows a
    // frame, into the armed texture only.
    ls.offer({ key: 'B', kind: SRC_BITMAP, bitmap: bitmap('B') });
    ls.requestFlip('B', 100, 0, 50);
    const shown: string[] = [];
    for (let i = 0; i < 6; i++) {
      frame(c, f, 100 + i * 16);
      shown.push(ls.liveStack.key);
    }
    expect(dev.copies.map((x) => [x.texture, x.src[1], x.dst[1], x.size[1]])).toEqual([
      ['layer1-stack0', 0, 0, 9],
      ['layer1-stack0', 9, 9, 9],
      ['layer1-stack0', 18, 18, 9],
      ['layer1-stack0', 27, 27, 9],
    ]);
    // Three frames of the old picture (A's texture, untouched), then B once its last strip is in.
    expect(shown).toEqual(['A', 'A', 'A', 'B', 'B', 'B']);
    expect(ls.lateFlips).toBe(1);
    expect(dev.draws.every((d) => d.pipe === 'single-t')).toBe(true);
  });

  it('flips on time when the content fits the frame budget (a small sprite due now)', async () => {
    const { c, dev } = await gpu(budget);
    const f = inputs();
    const ls = f.layers[SLIDE]!;
    ls.offer({ key: 'S', kind: SRC_BITMAP, bitmap: bitmap('S', 20, 8), x: 1, y: 1 });
    ls.requestFlip('S', 0, 0, 0);
    frame(c, f, 0);
    expect(ls.liveStack.key).toBe('S');
    expect(ls.lateFlips).toBe(0);
    expect(dev.log).toEqual(['copy:S', 'submit']);
  });

  it('stops issuing strips once the frame spent its upload time', async () => {
    const { c, dev } = await gpu({ bytes: 0, ms: 4 });
    let t = 0;
    vi.spyOn(performance, 'now').mockImplementation(() => t);
    const f = inputs();
    const ls = f.layers[SLIDE]!;
    // Two layers armed at once: the first copy takes 5 ms of the frame, so the second waits a frame.
    const real = dev.queue.copyExternalImageToTexture;
    dev.queue.copyExternalImageToTexture = (...a: Parameters<typeof real>) => {
      t += 5;
      real(...a);
    };
    ls.offer({ key: 'A', kind: SRC_BITMAP, bitmap: bitmap('A') });
    f.layers[LAYER_INDEX.lowerThird]!.offer({ key: 'L', kind: SRC_BITMAP, bitmap: bitmap('L') });
    c.drainUploads(f, false);
    c.drainUploads(f, true);
    expect(dev.copies.map((x) => x.bitmap)).toEqual(['A']);
    c.drainUploads(f, false);
    c.drainUploads(f, true);
    expect(dev.copies.map((x) => x.bitmap)).toEqual(['A', 'L']);
    expect(c.uploadMs()).toBe(5);
  });

  it('uploads a refresh of the live copy whole before the draw (never a torn picture)', async () => {
    const { c, dev } = await gpu(budget);
    const f = inputs();
    const ls = f.layers[SLIDE]!;
    ls.offer({ key: 'A', kind: SRC_BITMAP, bitmap: bitmap('A') });
    ls.requestFlip('A', 0, 0, 0);
    for (let i = 0; i < 4; i++) frame(c, f, i * 16);
    dev.copies.length = 0;
    dev.log.length = 0;
    ls.offer({ key: 'A', kind: SRC_BITMAP, bitmap: bitmap('A2'), refresh: true });
    frame(c, f, 100);
    expect(dev.log).toEqual(['copy:A2', 'submit']);
    expect(dev.copies[0]!.size).toEqual([W, H]);
  });

  it('flips late full-frame content on the frame it arrives up to 2560x1440 (a due flip spends the time budget)', async () => {
    // A GO to a cue that was not armed: the flip is due before its content arrives (GO_LEAD_MS is short).
    expect([UPLOAD_BUDGET_BYTES, UPLOAD_BUDGET_MS]).toEqual([8 * 1024 * 1024, 4]);
    let t = 0;
    vi.spyOn(performance, 'now').mockImplementation(() => t);
    // A copy's CPU cost: 2 ms per full 1080p frame's bytes (what venue machines measure, design/14).
    const MS_PER_BYTE = 2 / (1920 * 1080 * 4);
    const late: Record<string, { frames: number; copies: number; uploadMs: number }> = {};
    for (const [w, h] of [
      [1280, 720],
      [1920, 1080],
      [1920, 1200],
      [2560, 1440],
      [3840, 2160],
    ] as const) {
      const dev = new FakeDevice();
      const real = dev.queue.copyExternalImageToTexture;
      dev.queue.copyExternalImageToTexture = (...a: Parameters<typeof real>) => {
        const size = a[2] as ArrayLike<number>;
        t += size[0]! * size[1]! * 4 * MS_PER_BYTE;
        real(...a);
      };
      const c = new GpuCompositor(dev as unknown as GPUDevice, context, 'rgba8unorm', w, h, LAYERS.length);
      await c.compile();
      const f = inputs();
      const ls = f.layers[SLIDE]!;
      ls.requestFlip('late', 0, 0, 0);
      frame(c, f, 16);
      ls.offer({ key: 'late', kind: SRC_BITMAP, bitmap: bitmap('late', w, h) });
      let frames = 0;
      while (ls.liveStack.key !== 'late' && frames < 10) frame(c, f, 32 + 16 * frames++);
      // Every row copied once, in order, into the armed texture.
      let row = 0;
      for (const x of dev.copies) {
        expect([x.texture, x.src[1], x.dst[1], x.size[0]]).toEqual(['layer1-stack1', row, row, w]);
        row += x.size[1];
      }
      expect(row).toBe(h);
      late[`${w}x${h}`] = {
        frames,
        copies: dev.copies.length,
        uploadMs: Math.round(c.uploadMs() * 100) / 100,
      };
    }
    // The frame it arrives up to 2560x1440: a strip of the byte budget that times the copies, then the rest
    // in one go (0.8 MB at 1920x1200, 6.4 MB at 2560x1440). 4K in two frames, each within the 4 ms.
    expect(late).toEqual({
      '1280x720': { frames: 1, copies: 1, uploadMs: 0.89 },
      '1920x1080': { frames: 1, copies: 1, uploadMs: 2 },
      '1920x1200': { frames: 1, copies: 2, uploadMs: 2.22 },
      '2560x1440': { frames: 1, copies: 2, uploadMs: 3.56 },
      '3840x2160': { frames: 2, copies: 4, uploadMs: 4 },
    });
  });

  it('copies a due flip within what is left of the time budget, and not at all once it is spent', async () => {
    let t = 0;
    vi.spyOn(performance, 'now').mockImplementation(() => t);
    // 1 ms per 9 rows of W: a 36-row frame costs 4 ms; budget strips of 9 rows, 3 ms of time.
    const { c, dev } = await gpu({ bytes: 9 * W * 4, ms: 3 });
    const real = dev.queue.copyExternalImageToTexture;
    dev.queue.copyExternalImageToTexture = (...a: Parameters<typeof real>) => {
      t += (a[2] as ArrayLike<number>)[1]! / 9;
      real(...a);
    };
    const f = inputs();
    const ls = f.layers[SLIDE]!;
    ls.requestFlip('B', 0, 0, 0);
    frame(c, f, 0);
    ls.offer({ key: 'B', kind: SRC_BITMAP, bitmap: bitmap('B') });
    frame(c, f, 16);
    // One 9-row strip (1 ms) times the copies; 2 ms are left, 18 rows; the last 9 wait for the next frame.
    expect(dev.copies.map((x) => [x.src[1], x.size[1]])).toEqual([
      [0, 9],
      [9, 18],
    ]);
    expect(ls.liveStack.key).not.toBe('B');
    frame(c, f, 32);
    expect(dev.copies.map((x) => [x.src[1], x.size[1]]).slice(2)).toEqual([[27, 9]]);
    expect(ls.liveStack.key).toBe('B');
    expect(c.uploadMs()).toBe(3);
  });

  it('keeps whole uploads apart from strips; a slow strip frame ages out and the upload alarm clears', async () => {
    let t = 1000;
    vi.spyOn(performance, 'now').mockImplementation(() => t);
    const { c, dev } = await gpu({ bytes: 9 * W * 4, ms: 0 });
    // CPU cost of a copy: a whole frame 9 ms, a strip of 9 rows `strip` ms.
    let strip = 1;
    const real = dev.queue.copyExternalImageToTexture;
    dev.queue.copyExternalImageToTexture = (...a: Parameters<typeof real>) => {
      t += (a[2] as ArrayLike<number>)[1] === H ? 9 : strip;
      real(...a);
    };
    const f = inputs();
    const ls = f.layers[SLIDE]!;
    const b4k = perfBudgets(3840, 2160);
    ls.offer({ key: 'A', kind: SRC_BITMAP, bitmap: bitmap('A') });
    ls.requestFlip('A', 0, 0, 0);
    for (let i = 0; i < 5; i++) frame(c, f, i * 16);
    expect(ls.liveStack.key).toBe('A');
    expect(c.uploadMs()).toBe(1);
    // A refresh of the live slide (its image arrived late) is uploaded whole: reported apart, no alarm.
    ls.offer({ key: 'A', kind: SRC_BITMAP, bitmap: bitmap('A2'), refresh: true });
    frame(c, f, 200);
    expect(c.uploadMs()).toBe(1);
    expect(c.wholeUploads()).toEqual({ count: 1, maxMs: 9 });
    expect(perfAlarms(b4k, { uploadMs: c.uploadMs() })).toEqual([]);
    // Slow strips raise it; a minute without uploads lets it clear (a time window, not 128 frames).
    strip = 5;
    ls.offer({ key: 'B', kind: SRC_BITMAP, bitmap: bitmap('B') });
    ls.requestFlip('B', 300, 0, 300);
    for (let i = 0; i < 5; i++) frame(c, f, 300 + i * 16);
    expect(ls.liveStack.key).toBe('B');
    expect(c.uploadMs()).toBe(5);
    expect(perfAlarms(b4k, { uploadMs: c.uploadMs() })).toEqual(['upload']);
    t += 61_000;
    for (let i = 0; i < 100; i++) frame(c, f, 62_000 + i * 16);
    expect(c.uploadMs()).toBe(0);
    expect(perfAlarms(b4k, { uploadMs: c.uploadMs() })).toEqual([]);
    expect(c.wholeUploads()).toEqual({ count: 1, maxMs: 0 });
  });

  it('prefers the content a pending flip waits for over other armed content', async () => {
    const { c, dev } = await gpu({ bytes: W * H * 4, ms: 0 });
    const f = inputs();
    f.layers[BG]!.offer({ key: 'later', kind: SRC_BITMAP, bitmap: bitmap('later') });
    f.layers[SLIDE]!.offer({ key: 'soon', kind: SRC_BITMAP, bitmap: bitmap('soon') });
    f.layers[SLIDE]!.requestFlip('soon', 1000, 0, 0);
    c.drainUploads(f, false);
    c.drainUploads(f, true);
    expect(dev.copies.map((x) => x.bitmap)).toEqual(['soon']);
  });
});

describe('RenderEngine with strip uploads', () => {
  function engine(make: () => Promise<Compositor>) {
    let pending: ((ts: number) => void) | null = null;
    let now = 0;
    let lost: ((reason: string) => void) | undefined;
    const e = new RenderEngine(
      {
        canvas: {} as OffscreenCanvas,
        width: W,
        height: H,
        testPixel: false,
        clear: { r: 0, g: 0, b: 0, a: 1 },
        clockOffset: 0,
        gpuRetryMs: 0,
      },
      {
        raf: (cb) => {
          pending = cb;
          return 1;
        },
        wallNow: () => now,
        createGpu: async (init) => {
          lost = init.onLost;
          return make();
        },
        setTimeout: () => 0,
      },
    );
    const frame = (t: number) => {
      now = t;
      const cb = pending;
      pending = null;
      cb?.(t);
    };
    return { e, frame, lose: (r: string) => lost?.(r) };
  }

  it('flips the layers of one GO together while one of them is still uploading', async () => {
    const { c, dev } = await gpu({ bytes: 9 * W * 4, ms: 0 });
    const { e, frame } = engine(async () => c);
    await e.start();
    // A new background and a new slide, both full-frame, offered just before one GO: 4 + 4 strips.
    e.offer(BG, { key: 'bg2', kind: SRC_BITMAP, bitmap: bitmap('bg2') });
    e.offer(SLIDE, { key: 'sl2', kind: SRC_BITMAP, bitmap: bitmap('sl2') });
    e.flip(BG, 'bg2', 100, 0);
    e.flip(SLIDE, 'sl2', 100, 0);
    const at: Record<string, number> = {};
    for (let i = 0; i < 12; i++) {
      frame(100 + i * 16);
      for (const [k, l] of [
        ['bg2', BG],
        ['sl2', SLIDE],
      ] as const)
        if (e.layers[l]!.liveStack.key === k && at[k] === undefined) at[k] = i;
    }
    expect(dev.copies.filter((x) => x.bitmap === 'bg2')).toHaveLength(4);
    // Both on the frame the last strip is in (never the new background with the old slide).
    expect(at.bg2).toBeGreaterThan(0);
    expect(at.bg2).toBe(at.sl2);
    // A flip at another time is not held by them: props uploaded already, a slide still uploading.
    e.offer(LAYER_INDEX.props, { key: 'p', kind: SRC_BITMAP, bitmap: bitmap('p', 4, 4), x: 2, y: 2 });
    frame(900);
    e.offer(SLIDE, { key: 'sl3', kind: SRC_BITMAP, bitmap: bitmap('sl3') });
    e.flip(SLIDE, 'sl3', 1000, 0);
    e.flip(LAYER_INDEX.props, 'p', 1001, 0);
    frame(1010);
    expect(e.layers[LAYER_INDEX.props]!.liveStack.key).toBe('p');
    expect(e.layers[SLIDE]!.liveStack.key).toBe('sl2');
  });

  it('gates flips on uploads, re-uploads after a device loss, and reports uploadMs', async () => {
    const first = await gpu({ bytes: 9 * W * 4, ms: 0 });
    const second = await gpu({ bytes: 9 * W * 4, ms: 0 });
    const made = [first.c, second.c];
    const { e, frame, lose } = engine(async () => made.shift()!);
    await e.start();
    expect(e.layers[SLIDE]!.gated).toBe(true);
    e.offer(SLIDE, { key: 'A', kind: SRC_BITMAP, bitmap: bitmap('A') });
    e.flip(SLIDE, 'A', 0, 0);
    for (let i = 0; i < 4; i++) frame(i * 16);
    expect(e.layers[SLIDE]!.liveStack.key).toBe('A');
    e.offer(SLIDE, { key: 'B', kind: SRC_BITMAP, bitmap: bitmap('B') });
    expect(e.telemetry().uploadMs).toBeGreaterThanOrEqual(0);
    lose('test');
    await vi.waitFor(() => expect(made.length).toBe(0), { timeout: 3000 });
    await vi.waitFor(() => expect(e.kind).toBe('webgpu'), { timeout: 3000 });
    // After the rebuild the armed B is not ready until it is uploaded again; the live A is uploaded whole
    // before the first draw.
    expect(e.layers[SLIDE]!.armedStack.ready).toBe(false);
    frame(1000);
    expect(second.dev.copies[0]).toMatchObject({ bitmap: 'A', size: [W, H] });
    expect(second.dev.copies.slice(1).map((x) => [x.bitmap, x.size[1]])).toEqual([['B', 9]]);
    for (let i = 1; i < 4; i++) frame(1000 + i * 16);
    expect(e.layers[SLIDE]!.armedStack.ready).toBe(true);
  });
});

describe('WebGPU in-place fade of late parts (design/14 "Late units", r2b units-live)', () => {
  it('uploads the fresh copy into the fade texture, mixes it over the live copy, then copies it on the GPU', async () => {
    const { c, dev } = await gpu({ bytes: 1e9, ms: 1e9 });
    const f = inputs();
    const ls = f.layers[SLIDE]!;
    ls.offer({ key: 'A', kind: SRC_BITMAP, bitmap: bitmap('a1', 40, 10), x: 4, y: 20 });
    ls.requestFlip('A', 0, 0, 0);
    for (let i = 0; i < 2; i++) frame(c, f, i * 16);
    const before = c.gpuBytes();
    dev.copies.length = 0;
    dev.log.length = 0;
    dev.draws.length = 0;
    const refresh = {
      key: 'A',
      kind: SRC_BITMAP,
      bitmap: bitmap('a2', 40, 12),
      x: 4,
      y: 18,
      refresh: true,
      refreshFadeMs: 300,
    };
    c.prepare(SLIDE, refresh);
    ls.offer(refresh);
    expect(c.gpuBytes() - before).toBe(W * H * 4);
    // Uploaded after the frame (strips), into the fade texture: the live copy stays drawn meanwhile.
    frame(c, f, 100);
    expect(dev.copies).toEqual([
      { bitmap: 'a2', texture: 'layer1-fade', src: [0, 0], dst: [4, 18], size: [40, 12] },
    ]);
    expect(dev.draws.at(-1)).toEqual({ pipe: 'single-t', scissor: [4, 20, 40, 10] });
    // Next frame: the fade starts; both copies in one pass over their union.
    frame(c, f, 116);
    frame(c, f, 266);
    expect(dev.draws.at(-1)).toEqual({ pipe: 'pair-tt', scissor: [4, 18, 40, 12] });
    expect(dev.uniform[SLIDE * 64 + 8]).toBe(0.5);
    // At its end the live texture gets the fresh copy by a GPU copy, not a second upload.
    dev.log.length = 0;
    frame(c, f, 420);
    expect(dev.log.filter((x) => x.startsWith('copy:'))).toEqual([]);
    expect(dev.log).toContain('gpucopy:layer1-fade->layer1-stack1@4,18:40x12');
    expect(dev.draws.at(-1)).toEqual({ pipe: 'single-t', scissor: [4, 18, 40, 12] });
  });

  it('a GO in the middle of an in-place fade ends it and flips at once (the armed cue is ready)', async () => {
    const { c, dev } = await gpu({ bytes: 1e9, ms: 1e9 });
    const f = inputs();
    const ls = f.layers[SLIDE]!;
    ls.offer({ key: 'A', kind: SRC_BITMAP, bitmap: bitmap('a1', 40, 10), x: 4, y: 20 });
    ls.requestFlip('A', 0, 0, 0);
    frame(c, f, 0);
    ls.offer({ key: 'B', kind: SRC_BITMAP, bitmap: bitmap('b', 20, 10), x: 30, y: 2 });
    frame(c, f, 16);
    expect(ls.armedStack.ready).toBe(true);
    const refresh = {
      key: 'A',
      kind: SRC_BITMAP,
      bitmap: bitmap('a2', 40, 10),
      x: 4,
      y: 20,
      refresh: true,
      refreshFadeMs: 300,
    };
    c.prepare(SLIDE, refresh);
    ls.offer(refresh);
    frame(c, f, 32);
    frame(c, f, 48);
    expect(ls.refading).toBe(true);
    dev.log.length = 0;
    ls.requestFlip('B', 100, 300, 90);
    frame(c, f, 100);
    expect(ls.liveStack.key).toBe('B');
    expect(ls.lateFlips).toBe(0);
    // The armed content was not touched; the leaving copy is the fresh one, copied on the GPU, not uploaded.
    expect(dev.log.filter((x) => x.startsWith('copy:'))).toEqual([]);
    expect(dev.log.some((x) => x.startsWith('gpucopy:layer1-fade->'))).toBe(true);
    expect(dev.draws.at(-1)!.pipe).toBe('pair-tt');
  });
});

describe('WebGPU composite scale (B1: a 1920 picture on a wider window, Q110.c)', () => {
  const P = (u: Float32Array, l: number) => [...u.slice(l * 64 + U_P, l * 64 + U_P + 4)];

  it('uploads the bitmap at its own size and draws it over the scaled rect, the scale in the uniform', async () => {
    const { c, dev } = await gpu();
    const f = inputs();
    const ls = f.layers[SLIDE]!;
    ls.offer({ key: 'P', kind: SRC_BITMAP, bitmap: bitmap('pic', W / 2, H / 2), opaque: true, scale: 2 });
    ls.requestFlip('P', 0, 0, 0);
    frame(c, f, 0);
    expect(dev.copies).toEqual([
      { bitmap: 'pic', texture: 'layer1-stack1', src: [0, 0], dst: [0, 0], size: [W / 2, H / 2] },
    ]);
    expect([...dev.uniform.slice(SLIDE * 64 + U_RECT_A, SLIDE * 64 + U_RECT_A + 4)]).toEqual([0, 0, W, H]);
    expect(P(dev.uniform, SLIDE)).toEqual([1, 1, 2, 1]);
    // Opaque and covering the frame once scaled: the replace pipeline over the whole frame.
    expect(dev.draws).toEqual([{ pipe: 'replace-t', scissor: [0, 0, W, H] }]);
  });

  it('a crossfade carries each side its own scale (A outgoing, B incoming)', async () => {
    const { c, dev } = await gpu();
    const f = inputs();
    const ls = f.layers[SLIDE]!;
    ls.offer({ key: 'A', kind: SRC_BITMAP, bitmap: bitmap('a') });
    ls.requestFlip('A', 0, 0, 0);
    frame(c, f, 0);
    ls.offer({ key: 'B', kind: SRC_BITMAP, bitmap: bitmap('b', W / 2, H / 2), scale: 2 });
    frame(c, f, 16);
    ls.requestFlip('B', 32, 1000, 32);
    frame(c, f, 500);
    expect(ls.fading).toBe(true);
    expect(P(dev.uniform, SLIDE).slice(2)).toEqual([1, 2]);
    expect([...dev.uniform.slice(SLIDE * 64 + U_RECT_B, SLIDE * 64 + U_RECT_B + 4)]).toEqual([0, 0, W, H]);
  });

  it('the rect uniform is whole pixels at a fractional scale (drawnPx, as Canvas 2D draws it)', async () => {
    const { c, dev } = await gpu();
    const f = inputs();
    f.layers[SLIDE]!.offer({ key: 'P', kind: SRC_BITMAP, bitmap: bitmap('pic', 48, 27), scale: 49 / 48 });
    f.layers[SLIDE]!.requestFlip('P', 0, 0, 0);
    frame(c, f, 0);
    // 48 x 49/48 = 49 (a float product a hair short of it), 27 x 49/48 = 27.5625 -> 28.
    expect([...dev.uniform.slice(SLIDE * 64 + U_RECT_A, SLIDE * 64 + U_RECT_A + 4)]).toEqual([0, 0, 49, 28]);
  });

  it('scale 1 keeps the rect and the uniform of a 1:1 bitmap unchanged', async () => {
    const { c, dev } = await gpu();
    const f = inputs();
    f.layers[SLIDE]!.offer({ key: 'S', kind: SRC_BITMAP, bitmap: bitmap('band', 40, 10), x: 12, y: 20 });
    f.layers[SLIDE]!.requestFlip('S', 0, 0, 0);
    frame(c, f, 0);
    expect([...dev.uniform.slice(SLIDE * 64 + U_RECT_A, SLIDE * 64 + U_RECT_A + 4)]).toEqual([
      12, 20, 40, 10,
    ]);
    expect(P(dev.uniform, SLIDE)).toEqual([1, 1, 1, 1]);
  });

  it('a bitmap samples through bitmapUv (scaled, clamped to its texel centres); scenes keep frameUv', () => {
    const src = pipelineSources();
    const single = src[0]!;
    expect(single).toContain('fn bitmapUv(pos: vec2f, r: vec4f, sc: f32, t: texture_2d<f32>) -> vec2f');
    expect(single).toContain(
      'let p = clamp((pos - r.xy) / s, vec2f(0.5), max(size - vec2f(0.5), vec2f(0.5)));',
    );
    expect(single).toContain('bitmapUv(pos, r, sc, srcA)');
    expect(single).toContain('sample_srcA(pos.xy, u.rectA, u.p.z)');
    const pairs = src.filter((x) => x.includes('sample_srcB(pos.xy, u.rectB, u.p.w)'));
    expect(pairs).toHaveLength(9);
    const scene = src[2]!;
    expect(scene).toContain('frameUv(pos, srcA_base)');
  });

  it("the shader's bitmap point is the identity at scale 1 for every fragment centre inside the rect", () => {
    // The WGSL of bitmapUv, step for step: (r.xy + clamp((pos - r.xy) / s, 0.5, size - 0.5)) at s = 1.
    const uv = (pos: number, r0: number, rw: number, sc: number) => {
      const s = Math.max(sc, 1);
      const size = Math.max(rw / s, 1);
      return r0 + Math.min(Math.max((pos - r0) / s, 0.5), Math.max(size - 0.5, 0.5));
    };
    for (const [r0, rw] of [
      [0, 1920],
      [12, 40],
      [7, 1],
    ] as const)
      for (let x = r0 + 0.5; x < r0 + rw; x += 1) expect(uv(x, r0, rw, 1)).toBe(x);
    // At scale 2 the frame's edge pixels read the bitmap's edge texel centres, never past them.
    expect(uv(0.5, 0, 3840, 2)).toBe(0.5);
    expect(uv(3839.5, 0, 3840, 2)).toBe(1919.5);
    expect(uv(1920.5, 0, 3840, 2)).toBe(960.25);
  });
});
