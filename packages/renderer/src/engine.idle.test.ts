import { describe, expect, it } from 'vitest';
import type { Compositor, FrameInputs } from './compositor.ts';
import type { GpuInit } from './gpu.ts';
import { IDLE_REDRAW_MS, RenderEngine } from './engine.ts';
import { LAYER_INDEX, SRC_BITMAP } from './stacks.ts';

/**
 * GateFix9: a frame that would show exactly what the last drawn frame shows is not drawn again; the canvas keeps it.
 * Every frame used to be drawn, an unchanged 1920x1080 frame sixty times a second: on a software GPU (SwiftShader, two
 * pinned CPUs) that held both CPUs and queued work a reloaded output page then waited about 40 s behind (gate epoch 9,
 * arm M's reload step). What a compositor draws is the layers' live stacks (crossfades and in-place fades weighted by
 * the time), the video frames, the clear colour and the test pixel: a change of any of them, a running fade, a new
 * compositor, or IDLE_REDRAW_MS since the last drawn frame draws the frame.
 */

const W = 64;
const H = 36;
const SLIDE = LAYER_INDEX.slide;
const FRAME_MS = 16;

/** A compositor that counts its draws and its uploads of armed content (after the submit). */
class Counter implements Compositor {
  readonly kind = 'webgpu' as const;
  readonly width = W;
  readonly height = H;
  draws = 0;
  armedUploads = 0;
  /** The test pixel each draw saw. */
  readonly pixels: string[] = [];
  draw(f: FrameInputs): void {
    this.draws++;
    this.pixels.push(Array.from(f.testPixel).join(','));
  }
  /** Every stack is uploaded at once (what it holds is ready to flip). */
  drainUploads(f: FrameInputs, all: boolean): void {
    if (all) this.armedUploads++;
    for (const ls of f.layers) for (const s of [...ls.stacks, ls.queued, ls.incoming]) s.ready = true;
  }
  destroy(): void {}
}

const bitmap = (name: string) => {
  const b = { name, width: W, height: H, close: () => undefined };
  return b as unknown as ImageBitmap;
};

type FakeFrame = { timestamp: number; close(): void };
const vframe = (mediaMs: number): VideoFrame =>
  ({ timestamp: mediaMs * 1000, close: () => undefined }) as unknown as FakeFrame as unknown as VideoFrame;

async function engine(testPixel = false) {
  const clock = { now: 0 };
  const made: Counter[] = [];
  let lost: ((reason: string) => void) | null = null;
  let pending: ((ts: number) => void) | null = null;
  let ts = 0;
  const e = new RenderEngine(
    {
      canvas: {} as OffscreenCanvas,
      width: W,
      height: H,
      testPixel,
      clear: { r: 0, g: 0, b: 0, a: 1 },
      clockOffset: 0,
      gpuRetryMs: 0,
    },
    {
      raf: (cb) => {
        pending = cb;
        return 1;
      },
      wallNow: () => clock.now,
      createGpu: async (init: GpuInit) => {
        lost = init.onLost;
        const c = new Counter();
        made.push(c);
        return c;
      },
      setTimeout: () => 0,
    },
  );
  await e.start();
  // No snapshots (createImageBitmap): this file counts draws only.
  e.setSnapshot(0, W, H);
  /** Run `n` rAF frames, FRAME_MS apart on both clocks. */
  const frames = (n = 1) => {
    for (let i = 0; i < n; i++) {
      clock.now += FRAME_MS;
      const cb = pending;
      pending = null;
      cb?.((ts += FRAME_MS));
    }
  };
  /** The compositor drawing now (the newest made). */
  const c = () => made.at(-1)!;
  return { e, frames, c, clock, lose: () => lost?.('test') };
}

/** Frames that fit in IDLE_REDRAW_MS without reaching it (the floor never draws within them). */
const QUIET = Math.floor((IDLE_REDRAW_MS - 1) / FRAME_MS) - 1;

describe('RenderEngine: an unchanged frame is not drawn again (GateFix9)', () => {
  it('draws a cut, then leaves the canvas showing it while nothing changes', async () => {
    const { e, frames, c } = await engine();
    e.offer(SLIDE, { key: 'A', kind: SRC_BITMAP, bitmap: bitmap('A') });
    e.flip(SLIDE, 'A', 0, 0);
    // The first frame uploads A (the flip waits for it), the second flips to it.
    frames(2);
    expect(e.layers[SLIDE]!.liveStack.key).toBe('A');
    const drawn = c().draws;
    expect(drawn).toBe(2);
    frames(QUIET);
    expect(c().draws).toBe(drawn);
    expect(e.framesSkipped).toBe(QUIET);
    // The frame clock still counts every frame on the screen.
    expect(e.clock.presented).toBe(QUIET + 2);
  });

  it('draws at least one frame every IDLE_REDRAW_MS', async () => {
    const { frames, c } = await engine();
    frames();
    const drawn = c().draws;
    frames(Math.ceil(IDLE_REDRAW_MS / FRAME_MS) * 4);
    expect(c().draws - drawn).toBe(4);
  });

  it('draws an unchanged frame again once 250 ms of the frame clock passed, not before (O54)', async () => {
    // The owner's floor (Q175): an idle output draws at least once every 250 ms. Literal numbers, not the constant.
    expect(IDLE_REDRAW_MS).toBe(250);
    const { frames, c } = await engine();
    frames();
    const drawn = c().draws;
    // 15 frames, 240 ms after the last drawn frame: below the floor, nothing drawn.
    frames(15);
    expect(c().draws - drawn).toBe(0);
    // The 16th, 256 ms after it: drawn.
    frames();
    expect(c().draws - drawn).toBe(1);
    // 63 frames more (1008 ms): drawn again at 512, 768 and 1024 ms, three more draws.
    frames(63);
    expect(c().draws - drawn).toBe(4);
  });

  it('draws every frame of a crossfade, and the frame that ends it', async () => {
    const { e, frames, c, clock } = await engine();
    e.offer(SLIDE, { key: 'A', kind: SRC_BITMAP, bitmap: bitmap('A') });
    e.flip(SLIDE, 'A', 0, 0);
    frames(2);
    e.offer(SLIDE, { key: 'B', kind: SRC_BITMAP, bitmap: bitmap('B') });
    frames();
    e.flip(SLIDE, 'B', clock.now + FRAME_MS, 10 * FRAME_MS);
    const ls = e.layers[SLIDE]!;
    const seen: string[] = [];
    for (let i = 0; i < 20 && (seen.length === 0 || ls.fading); i++) {
      const before = c().draws;
      frames();
      seen.push(`${ls.fading ? 'fade' : 'still'}:${c().draws - before}`);
    }
    // Every frame of the fade is drawn, and so is the first frame after it (the incoming content at full weight).
    expect(seen.at(-1)).toBe('still:1');
    expect(seen.filter((x) => x === 'fade:1').length).toBeGreaterThanOrEqual(8);
    expect(seen.every((x) => x.endsWith(':1'))).toBe(true);
    const after = c().draws;
    frames(QUIET);
    expect(c().draws).toBe(after);
  });

  it('draws new content of the live key (a refresh in place)', async () => {
    const { e, frames, c } = await engine();
    e.offer(SLIDE, { key: 'A', kind: SRC_BITMAP, bitmap: bitmap('A') });
    e.flip(SLIDE, 'A', 0, 0);
    frames(3);
    const before = c().draws;
    e.offer(SLIDE, { key: 'A', kind: SRC_BITMAP, bitmap: bitmap('A2'), refresh: true });
    frames();
    expect(c().draws - before).toBe(1);
  });

  it('draws a new video frame of the same slot generation', async () => {
    const { e, frames, c } = await engine();
    // Paused: frames come without a clock and the newest shows at once.
    e.setVideoFrame(2, vframe(0), 1);
    frames(2);
    const before = c().draws;
    e.setVideoFrame(2, vframe(40), 1);
    frames();
    expect(c().draws - before).toBe(1);
    frames(QUIET);
    expect(c().draws - before).toBe(1);
  });

  it('draws a new clear colour', async () => {
    const { e, frames, c } = await engine();
    frames(2);
    const before = c().draws;
    e.setClear({ r: 10, g: 20, b: 30, a: 1 });
    frames();
    expect(c().draws - before).toBe(1);
  });

  it('draws a new test pixel (the cue marker of a slide layer that draws nothing)', async () => {
    const { e, frames, c, clock } = await engine(true);
    frames(2);
    const before = c().draws;
    e.flip(SLIDE, '', clock.now + FRAME_MS, 0, 7);
    frames(2);
    expect(c().pixels.at(-1)).toBe('7,0,255');
    expect(c().draws - before).toBe(1);
  });

  it('draws the first frame of a rebuilt compositor', async () => {
    const { frames, c, lose } = await engine();
    frames(2);
    const old = c();
    lose();
    await new Promise((r) => setTimeout(r, 120));
    expect(c()).not.toBe(old);
    frames();
    expect(c().draws).toBe(1);
  });

  it('draws the next frame after a Canvas 2D context is restored (the browser gives it back blank)', async () => {
    const listeners = new Map<string, () => void>();
    let fills = 0;
    const ctx = new Proxy(
      {},
      {
        get: (_t, k) => (k === 'fillRect' ? () => fills++ : () => undefined),
        set: () => true,
      },
    );
    const canvas = {
      getContext: () => ctx,
      addEventListener: (type: string, fn: () => void) => listeners.set(type, fn),
    };
    const g = globalThis as unknown as { OffscreenCanvas?: unknown };
    const had = g.OffscreenCanvas;
    g.OffscreenCanvas = class {
      getContext() {
        return ctx;
      }
    };
    try {
      let pending: ((ts: number) => void) | null = null;
      let ts = 0;
      const e = new RenderEngine(
        {
          canvas: canvas as unknown as OffscreenCanvas,
          width: W,
          height: H,
          testPixel: false,
          forceCanvas2d: true,
          clear: { r: 0, g: 0, b: 0, a: 1 },
          clockOffset: 0,
          gpuRetryMs: 0,
        },
        {
          raf: (cb) => {
            pending = cb;
            return 1;
          },
          wallNow: () => ts,
          setTimeout: () => 0,
        },
      );
      await e.start();
      e.setSnapshot(0, W, H);
      const frames = (n: number) => {
        for (let i = 0; i < n; i++) {
          const cb = pending;
          pending = null;
          cb?.((ts += FRAME_MS));
        }
      };
      frames(2);
      const before = fills;
      frames(3);
      expect(fills).toBe(before);
      listeners.get('contextrestored')?.();
      frames(1);
      // The clear colour is filled again: the frame was drawn.
      expect(fills).toBe(before + 1);
    } finally {
      g.OffscreenCanvas = had;
    }
  });

  it('keeps uploading armed content on a frame it does not draw', async () => {
    const { e, frames, c } = await engine();
    frames(2);
    const draws = c().draws;
    const uploads = c().armedUploads;
    e.offer(SLIDE, { key: 'B', kind: SRC_BITMAP, bitmap: bitmap('B') });
    frames(3);
    expect(c().draws).toBe(draws);
    expect(c().armedUploads - uploads).toBe(3);
  });
});
