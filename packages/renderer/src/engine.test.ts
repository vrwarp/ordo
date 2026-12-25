import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { Compositor, FrameInputs } from './compositor.ts';
import { GPU_LOSS_FRESH_CANVAS_ON, RenderEngine } from './engine.ts';
import { MOTION_TEST_RGB } from './messages.ts';

/**
 * The engine's compositor selection: WebGPU first, Canvas 2D on failure, and the slow retry of WebGPU
 * on a fresh canvas (review item 27). Canvas 2D runs on a stub OffscreenCanvas whose 2D context accepts
 * every call.
 */

function fakeCtx(): CanvasRenderingContext2D {
  const target: Record<string | symbol, unknown> = {};
  return new Proxy(target, {
    get: (t, k) => (k in t ? t[k] : () => undefined),
    set: (t, k, v) => {
      t[k] = v;
      return true;
    },
  }) as unknown as CanvasRenderingContext2D;
}

class FakeCanvas {
  public width: number;
  public height: number;
  constructor(width = 1920, height = 1080) {
    this.width = width;
    this.height = height;
  }
  getContext(): unknown {
    return fakeCtx();
  }
}

class FakeGpu implements Compositor {
  readonly kind = 'webgpu' as const;
  readonly width = 1920;
  readonly height = 1080;
  draws = 0;
  destroyed = false;
  sampleFrame?: (frame: VideoFrame) => Promise<readonly number[] | null>;
  draw(_f: FrameInputs): void {
    this.draws++;
  }
  destroy(): void {
    this.destroyed = true;
  }
}

const BLACK = { r: 0, g: 0, b: 0, a: 1 };

function makeEngine(gpuResults: (FakeGpu | Error)[], gpuRetryMs = 1000, freshCanvasOnLoss?: boolean) {
  const timers: { fn: () => void; ms: number }[] = [];
  const events: string[] = [];
  const canvases: FakeCanvas[] = [];
  let created = 0;
  const lost: ((reason: string) => void)[] = [];
  const engine = new RenderEngine(
    {
      canvas: new FakeCanvas() as unknown as OffscreenCanvas,
      width: 1920,
      height: 1080,
      testPixel: false,
      clear: BLACK,
      clockOffset: 0,
      gpuRetryMs,
      ...(freshCanvasOnLoss !== undefined ? { freshCanvasOnLoss } : {}),
    },
    {
      raf: () => 0,
      wallNow: () => Date.now(),
      onRestored: (k) => events.push(`restored:${k}`),
      onSnapshot: (b) => {
        events.push('snapshot');
        b.close();
      },
      requestCanvas: async () => {
        const c = new FakeCanvas();
        canvases.push(c);
        events.push('needCanvas');
        return c as unknown as OffscreenCanvas;
      },
      canvasUnused: () => events.push('canvasUnused'),
      createGpu: async (init) => {
        const r = gpuResults[Math.min(created++, gpuResults.length - 1)]!;
        if (r instanceof Error) throw r;
        init.onContext?.(); // as gpu.ts: the canvas is bound to WebGPU now
        lost.push(init.onLost);
        return r;
      },
      setTimeout: (fn, ms) => {
        timers.push({ fn, ms });
        return 0;
      },
    },
  );
  const fire = async () => {
    const t = timers.shift();
    if (!t) throw new Error('no timer scheduled');
    t.fn();
    await new Promise((r) => setTimeout(r, 0));
    await new Promise((r) => setTimeout(r, 0));
    return t.ms;
  };
  /** The browser loses the device of the WebGPU compositor made last (`GPUDevice.lost`). */
  const lose = (reason: string) => lost[lost.length - 1]!(reason);
  return { engine, timers, events, canvases, fire, lose, created: () => created };
}

describe('RenderEngine.testMotionFrame', () => {
  beforeEach(() => {
    vi.stubGlobal('OffscreenCanvas', FakeCanvas);
  });
  const frame = {} as VideoFrame;
  const with_ = async (sample?: FakeGpu['sampleFrame']) => {
    const gpu = new FakeGpu();
    gpu.sampleFrame = sample;
    const m = makeEngine([gpu, new FakeGpu()]);
    await m.engine.start();
    return m;
  };

  it('takes the frame only when the compositor draws its colour', async () => {
    const [r, g, b] = MOTION_TEST_RGB as [number, number, number];
    expect(await (await with_(async () => [r + 2, g - 3, b])).engine.testMotionFrame(frame)).toBe(true);
    // Black (another GPU's memory), refused, thrown, or a compositor that cannot tell.
    expect(await (await with_(async () => [0, 0, 0])).engine.testMotionFrame(frame)).toBe(false);
    expect(await (await with_(async () => null)).engine.testMotionFrame(frame)).toBe(false);
    expect(await (await with_(() => Promise.reject(new Error('x')))).engine.testMotionFrame(frame)).toBe(
      false,
    );
    expect(await (await with_()).engine.testMotionFrame(frame)).toBe(false);
  });

  it('says to ask again when the device went meanwhile, or there is none', async () => {
    let answer!: (rgb: readonly number[]) => void;
    const m = await with_(
      () =>
        new Promise((ok) => {
          answer = ok;
        }),
    );
    const asked = m.engine.testMotionFrame(frame);
    m.lose('test');
    answer(MOTION_TEST_RGB);
    expect(await asked).toBeNull();
    expect(await m.engine.testMotionFrame(frame)).toBeNull();
  });
});

describe('RenderEngine compositor selection', () => {
  beforeEach(() => {
    vi.stubGlobal('OffscreenCanvas', FakeCanvas);
  });
  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it('uses WebGPU when it is available and schedules no retry', async () => {
    const gpu = new FakeGpu();
    const { engine, timers } = makeEngine([gpu]);
    const r = await engine.start();
    expect(r.kind).toBe('webgpu');
    expect(engine.kind).toBe('webgpu');
    expect(timers).toHaveLength(0);
  });

  it('falls back to Canvas 2D and comes back to WebGPU on a fresh canvas when it works again', async () => {
    const gpu = new FakeGpu();
    const { engine, timers, events, canvases, fire } = makeEngine([
      new Error('no adapter'),
      new Error('still none'),
      gpu,
    ]);
    const r = await engine.start();
    expect(r.kind).toBe('2d');
    expect(r.note).toContain('no adapter');
    expect(engine.telemetry().error).toContain('no adapter');
    // One retry timer at the base delay.
    expect(timers.map((t) => t.ms)).toEqual([1000]);

    // First retry fails: the canvas is handed back, Canvas 2D keeps drawing, the delay doubles.
    await fire();
    expect(engine.kind).toBe('2d');
    expect(engine.gpuRetries).toBe(1);
    expect(events).toEqual(['needCanvas', 'canvasUnused']);
    expect(engine.telemetry().error).toContain('still none');
    expect(timers.map((t) => t.ms)).toEqual([2000]);

    // Second retry succeeds: one frame drawn into the new compositor before the swap, then restored.
    await fire();
    expect(engine.kind).toBe('webgpu');
    expect(gpu.draws).toBe(1);
    expect(events.slice(2)).toEqual(['needCanvas', 'restored:webgpu']);
    expect(engine.telemetry().error).toBeUndefined();
    expect(engine.telemetry().compositor).toBe('webgpu');
    expect(canvases).toHaveLength(2);
    expect(timers).toHaveLength(0);
  });

  it('a retry whose first WebGPU draw throws leaves Canvas 2D flipping (stacks not left gated)', async () => {
    // A compositor that uploads (drainUploads: the engine gates flips on its uploads) and fails to draw.
    class ThrowingGpu extends FakeGpu {
      override draw(_f: FrameInputs): void {
        throw new Error('device hung');
      }
      drainUploads(_f: FrameInputs, _all: boolean): void {}
    }
    const failed = new ThrowingGpu();
    const { engine, events, fire } = makeEngine([new Error('no adapter'), failed]);
    expect((await engine.start()).kind).toBe('2d');
    engine.setSnapshot(0, 640, 360);
    await fire();
    expect(engine.kind).toBe('2d');
    expect(failed.destroyed).toBe(true);
    expect(events).toEqual(['needCanvas', 'canvasUnused']);
    expect(engine.telemetry().error).toContain('device hung');
    const slide = engine.layers[1]!;
    expect(slide.gated).toBe(false);
    // A GO to a picture still flips on Canvas 2D.
    const bitmap = { width: 1920, height: 1080, close() {} } as unknown as ImageBitmap;
    engine.offer(1, { key: 'sl|cue2', kind: 1, bitmap });
    expect(slide.armedStack.ready).toBe(true);
    engine.flip(1, 'sl|cue2', engine.hubNow() - 1, 0);
    (engine as unknown as { onFrame(ts: number): void }).onFrame(16);
    expect(slide.liveStack.key).toBe('sl|cue2');
    expect(slide.flipPending).toBe(false);
  });

  it('a device lost three times in a minute: rebuilt twice, then Canvas 2D for the session on a fresh canvas, its picture kept and flipping', async () => {
    // ADR 0013's fallback, which an e2e WebGPU window meets when the GPU process cannot make its canvas's swap buffer
    // (SwiftShader without the GL switches, chromiumargs.ts `webgpuLaunch`): every device is lost at its first present,
    // as "A valid external Instance reference no longer exists." or "Device was destroyed.".
    // A rebuilt compositor is copied for the main thread (the snapshot that uncovers the screen).
    vi.stubGlobal('createImageBitmap', async () => ({ close() {} }));
    const gpus = [new FakeGpu(), new FakeGpu(), new FakeGpu(), new FakeGpu()];
    // 0.15.0's rebuild on the same canvas (GPU_LOSS_FRESH_CANVAS_ON off); the switch on is the test after this one.
    const { engine, timers, events, canvases, lose, created } = makeEngine(gpus, 1000, false);
    expect((await engine.start()).kind).toBe('webgpu');
    const frame = () => (engine as unknown as { onFrame(ts: number): void }).onFrame(16);
    const bitmap = (): ImageBitmap => ({ width: 1920, height: 1080, close() {} }) as unknown as ImageBitmap;
    const slide = engine.layers[1]!;
    engine.offer(1, { key: 'sl|cue1', kind: 1, bitmap: bitmap() });
    engine.flip(1, 'sl|cue1', engine.hubNow() - 1, 0);
    frame();
    expect(slide.liveStack.key).toBe('sl|cue1');
    const why = 'A valid external Instance reference no longer exists.';
    for (let n = 1; n <= 2; n++) {
      lose(why);
      await vi.waitFor(() => expect(events.filter((e) => e === 'restored:webgpu')).toHaveLength(n));
      expect(engine.kind).toBe('webgpu');
      expect(gpus[n - 1]!.destroyed).toBe(true);
    }
    lose(why);
    await vi.waitFor(() => expect(events.at(-1)).toBe('restored:2d'));
    expect(gpus[2]!.destroyed).toBe(true);
    expect(created()).toBe(3); // no fourth WebGPU compositor
    expect(engine.kind).toBe('2d');
    expect(engine.gpuLost).toBe(3);
    // The canvas the device was bound to cannot give a 2D context: a fresh one.
    expect(events.filter((e) => e !== 'snapshot')).toEqual([
      'restored:webgpu',
      'restored:webgpu',
      'needCanvas',
      'restored:2d',
    ]);
    expect(canvases).toHaveLength(1);
    const t = engine.telemetry();
    expect(t.compositor).toBe('2d');
    expect(t.error).toBe(`WebGPU device lost 3 times in a minute (${why}); using Canvas 2D`);
    // Kept for the session: no slow retry of WebGPU.
    expect(timers).toHaveLength(0);
    // What was on screen is still live, and the next GO flips on Canvas 2D.
    expect(slide.liveStack.key).toBe('sl|cue1');
    expect(slide.gated).toBe(false);
    engine.offer(1, { key: 'sl|cue2', kind: 1, bitmap: bitmap() });
    expect(slide.armedStack.ready).toBe(true);
    engine.flip(1, 'sl|cue2', engine.hubNow() - 1, 0);
    frame();
    expect(slide.liveStack.key).toBe('sl|cue2');
  });

  it('d/svc deepen1 (GPU_LOSS_FRESH_CANVAS_ON): a lost device is rebuilt on a fresh canvas, asked before the new device', async () => {
    // After a GPU process crash (chaos-output 8b) the transferred canvas's frames reach the screen no more and the
    // worker's rAF stops: a device rebuilt on it reported restored while the window stayed black. A fresh canvas from
    // the main thread (adopted on `restored`) shows the rebuilt compositor's frames.
    vi.stubGlobal('createImageBitmap', async () => ({ close() {} }));
    expect(GPU_LOSS_FRESH_CANVAS_ON).toBe(true);
    const gpus = [new FakeGpu(), new FakeGpu(), new FakeGpu(), new FakeGpu()];
    const { engine, events, canvases, lose, created } = makeEngine(gpus);
    expect((await engine.start()).kind).toBe('webgpu');
    const why = 'A valid external Instance reference no longer exists.';
    lose(why);
    await vi.waitFor(() => expect(events.filter((e) => e === 'restored:webgpu')).toHaveLength(1));
    expect(events.filter((e) => e !== 'snapshot')).toEqual(['needCanvas', 'restored:webgpu']);
    expect(canvases).toHaveLength(1);
    expect(created()).toBe(2);
    expect(gpus[0]!.destroyed).toBe(true);
    // The rebuilt compositor draws on the fresh canvas.
    expect((engine as unknown as { opts: { canvas: unknown } }).opts.canvas).toBe(canvases[0]);
    // A second loss: a fresh canvas again; the third goes to Canvas 2D on one more fresh canvas (one per rebuild).
    lose(why);
    await vi.waitFor(() => expect(events.filter((e) => e === 'restored:webgpu')).toHaveLength(2));
    lose(why);
    await vi.waitFor(() => expect(events.at(-1)).toBe('restored:2d'));
    expect(events.filter((e) => e !== 'snapshot')).toEqual([
      'needCanvas',
      'restored:webgpu',
      'needCanvas',
      'restored:webgpu',
      'needCanvas',
      'restored:2d',
    ]);
    expect(canvases).toHaveLength(3);
    expect(engine.kind).toBe('2d');
  });

  it('GPU_LOSS_FRESH_CANVAS_ON off: the device is rebuilt on the same canvas (0.15.0)', async () => {
    const { engine, events, canvases, lose } = makeEngine([new FakeGpu(), new FakeGpu()], 1000, false);
    expect((await engine.start()).kind).toBe('webgpu');
    lose('test');
    await vi.waitFor(() => expect(events.filter((e) => e === 'restored:webgpu')).toHaveLength(1));
    expect(events.filter((e) => e !== 'snapshot')).toEqual(['restored:webgpu']);
    expect(canvases).toHaveLength(0);
  });
  it('never retries when Canvas 2D was forced or the retry is disabled', async () => {
    const a = makeEngine([new Error('x')], 0);
    expect((await a.engine.start()).kind).toBe('2d');
    expect(a.timers).toHaveLength(0);
  });

  it('copies the first Canvas 2D frame at once; a WebGPU frame only once it has settled (review F2)', async () => {
    vi.stubGlobal('createImageBitmap', async () => ({ close() {} }));
    const frame = (e: RenderEngine) => (e as unknown as { onFrame(ts: number): void }).onFrame(16);
    const flush = () => new Promise((r) => setTimeout(r, 0));
    const twoD = makeEngine([new Error('no gpu')]);
    expect((await twoD.engine.start()).kind).toBe('2d');
    twoD.engine.setSnapshot(100, 640, 360);
    frame(twoD.engine);
    await flush();
    expect(twoD.events).toContain('snapshot');
    const gpu = makeEngine([new FakeGpu()]);
    expect((await gpu.engine.start()).kind).toBe('webgpu');
    gpu.engine.setSnapshot(100, 640, 360);
    frame(gpu.engine);
    frame(gpu.engine);
    await flush();
    expect(gpu.events).not.toContain('snapshot');
  });

  it('counts rAF stalls as the worker long-task measure', async () => {
    const { engine } = makeEngine([new FakeGpu()]);
    await engine.start();
    let t = 0;
    for (let i = 0; i < 40; i++) engine.clock.tick((t += 16.667));
    engine.clock.tick((t += 200));
    expect(engine.telemetry().longTasks).toBe(1);
  });
});
