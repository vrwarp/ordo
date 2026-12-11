import { afterEach, describe, expect, it, vi } from 'vitest';
import type { Compositor, FrameInputs } from './compositor.ts';
import type { GpuInit } from './gpu.ts';
import { type FrameGuard, IDLE_REDRAW_MS, RenderEngine } from './engine.ts';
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

async function engine(
  testPixel = false,
  onSnapshot?: (b: ImageBitmap, cue: number) => void,
  goGuard?: FrameGuard,
) {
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
      ...(onSnapshot ? { onSnapshot } : {}),
      createGpu: async (init: GpuInit) => {
        lost = init.onLost;
        const c = new Counter();
        made.push(c);
        return c;
      },
      setTimeout: () => 0,
      ...(goGuard ? { goGuard } : {}),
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

  /**
   * GateFix14 (gate epoch 14, sw2-seams A): with the GO counter's guard (O46), every frame with a flip pending took a
   * checkpoint and was drawn, also before the flip's time, though it showed what the canvas showed. On a 1920x1080
   * Canvas 2D window that draw made the next rAF callback start 10-15 ms after its frame time, so the frame due to
   * flip ran more than a frame after the GO's time: a late flip, about one run in four.
   */
  const guard = (): FrameGuard => ({ apply: () => false, stamp: () => undefined, changed: () => false });

  it('does not draw the frames before a pending flip is due, with the GO guard; the frame due flips and draws (GateFix14)', async () => {
    const { e, frames, c, clock } = await engine(false, undefined, guard());
    e.offer(SLIDE, { key: 'A', kind: SRC_BITMAP, bitmap: bitmap('A') });
    e.flip(SLIDE, 'A', 0, 0);
    frames(2);
    e.offer(SLIDE, { key: 'B', kind: SRC_BITMAP, bitmap: bitmap('B') });
    frames();
    const drawn = c().draws;
    // The GO's time is four frames ahead (a GO sent with its lead): due on the fourth frame from now.
    e.flip(SLIDE, 'B', clock.now + 4 * FRAME_MS, 0);
    const ls = e.layers[SLIDE]!;
    frames(3);
    expect(ls.flipPending).toBe(true);
    expect(ls.liveStack.key).toBe('A');
    expect(c().draws, 'no draw while the flip waits for its time').toBe(drawn);
    frames();
    expect(ls.liveStack.key).toBe('B');
    expect(c().draws, 'the frame that flips is drawn').toBe(drawn + 1);
    expect(ls.lateFlips).toBe(0);
  });

  it('lets a bitmap go at once between frames that wait for a flip with the GO guard (their checkpoint is committed) (GateFix14)', async () => {
    const { e, frames, clock } = await engine(false, undefined, guard());
    e.offer(SLIDE, { key: 'A', kind: SRC_BITMAP, bitmap: bitmap('A') });
    e.flip(SLIDE, 'A', 0, 0);
    frames(2);
    e.offer(SLIDE, { key: 'B', kind: SRC_BITMAP, bitmap: bitmap('B') });
    frames();
    e.flip(SLIDE, 'B', clock.now + 4 * FRAME_MS, 0);
    frames();
    // A second copy of the live key A (a duplicate arm) is dropped by the layer: its bitmap is closed now, not kept
    // for a checkpoint that no frame commits (the next checkpoint would forget it).
    let closed = 0;
    const dup = { name: 'A2', width: W, height: H, close: () => void closed++ } as unknown as ImageBitmap;
    e.offer(SLIDE, { key: 'A', kind: SRC_BITMAP, bitmap: dup });
    expect(closed).toBe(1);
    frames(3);
    expect(e.layers[SLIDE]!.liveStack.key).toBe('B');
    expect(closed).toBe(1);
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

/**
 * GateFix11: the hold's frame copy (a `createImageBitmap` of the whole canvas, painted twice on the main thread) is
 * taken only when the frame shows something the last copy does not, unless the copies also feed the program view.
 * The idle floor redrew an unchanged 3840x2160 frame four times a second and copied it every 500 ms; on SwiftShader
 * (two pinned CPUs) that queued minutes of GPU-process work a screenshot and a context's close then waited behind
 * (gate epoch 11, arm Q2).
 */
describe('RenderEngine: an unchanged frame is copied once (GateFix11)', () => {
  afterEach(() => {
    vi.unstubAllGlobals();
  });

  /** Run frames for `ms` of the frame clock, letting each copy settle (its promise) before the next frame. */
  const run = async (frames: (n?: number) => void, ms: number) => {
    for (let t = 0; t < ms; t += FRAME_MS) {
      frames();
      await new Promise((r) => setTimeout(r, 0));
    }
  };

  const setup = async () => {
    vi.stubGlobal('createImageBitmap', async () => ({ close: () => undefined }));
    const snaps: number[] = [];
    const r = await engine(false, (b, cue) => {
      snaps.push(cue);
      b.close();
    });
    return { ...r, snaps };
  };

  it('takes no new copy of an idle floor redraw when the copies are for the hold only', async () => {
    const { e, frames, c, clock, snaps } = await setup();
    e.setSnapshot(100, W, H, true);
    e.offer(SLIDE, { key: 'A', kind: SRC_BITMAP, bitmap: bitmap('A') });
    e.flip(SLIDE, 'A', 0, 0, 3);
    // Past the WebGPU compositor's settle time (SNAP_SETTLE_MS): A is copied.
    await run(frames, 1500);
    expect(snaps.length).toBeGreaterThan(0);
    const copies = snaps.length;
    const drawn = c().draws;
    // Three seconds idle: the floor draws A again about every 250 ms, and the hold already holds it.
    await run(frames, 3000);
    expect(c().draws - drawn).toBeGreaterThanOrEqual(10);
    expect(snaps.length, 'copies of the unchanged frame').toBe(copies);
    // A new slide is copied.
    e.offer(SLIDE, { key: 'B', kind: SRC_BITMAP, bitmap: bitmap('B') });
    e.flip(SLIDE, 'B', clock.now, 0, 4);
    await run(frames, 500);
    expect(snaps.length - copies, 'copies after the cut to B').toBeGreaterThanOrEqual(1);
    const afterCut = snaps.length;
    await run(frames, 3000);
    expect(snaps.length, 'copies of B unchanged').toBe(afterCut);
  });

  it('copies the frame that ends a crossfade, not only frames within it', async () => {
    vi.stubGlobal('createImageBitmap', async () => ({ close: () => undefined }));
    const copies: { at: number; cue: number }[] = [];
    const { e, frames, clock } = await engine(false, (b, cue) => {
      copies.push({ at: clock.now, cue });
      b.close();
    });
    // A copy on every changed frame (a period of one frame): the last frame within the fade is copied too.
    e.setSnapshot(FRAME_MS, W, H, true);
    e.offer(SLIDE, { key: 'A', kind: SRC_BITMAP, bitmap: bitmap('A'), cueIndex: 3 });
    e.flip(SLIDE, 'A', 0, 0, 3);
    await run(frames, 1500);
    e.offer(SLIDE, { key: 'B', kind: SRC_BITMAP, bitmap: bitmap('B'), cueIndex: 4 });
    await run(frames, FRAME_MS);
    e.flip(SLIDE, 'B', clock.now + FRAME_MS, 300, 4);
    const ls = e.layers[SLIDE]!;
    let ended = Number.NaN;
    for (let i = 0; i < 60 && Number.isNaN(ended); i++) {
      const fading = ls.fading;
      await run(frames, FRAME_MS);
      if (fading && !ls.fading) ended = clock.now;
    }
    expect(ended, 'the crossfade ended').not.toBeNaN();
    // Copies were taken within the fade, and the hold's last copy shows B at full weight.
    expect(copies.filter((x) => x.at < ended).length).toBeGreaterThan(1);
    await run(frames, 1000);
    const last = copies.at(-1)!;
    expect(last.at, 'the last copy is of the frame that ends the fade or later').toBeGreaterThanOrEqual(
      ended,
    );
    expect(last.cue).toBe(4);
  });

  it('keeps copying on every period while the copies feed the program view', async () => {
    const { e, frames, c, snaps } = await setup();
    e.setSnapshot(100, W, H, false);
    e.offer(SLIDE, { key: 'A', kind: SRC_BITMAP, bitmap: bitmap('A') });
    e.flip(SLIDE, 'A', 0, 0, 3);
    await run(frames, 1500);
    const copies = snaps.length;
    const drawn = c().draws;
    await run(frames, 3000);
    // A copy on each drawn frame at least 100 ms after the last copy: every floor draw.
    expect(snaps.length - copies).toBe(c().draws - drawn);
    expect(snaps.length - copies).toBeGreaterThanOrEqual(10);
  });

  it('copies the unchanged frame again after the copies switch from the program view back to the hold', async () => {
    const { e, frames, snaps } = await setup();
    e.setSnapshot(100, W, H, true);
    e.offer(SLIDE, { key: 'A', kind: SRC_BITMAP, bitmap: bitmap('A') });
    e.flip(SLIDE, 'A', 0, 0, 3);
    await run(frames, 1500);
    const copies = snaps.length;
    await run(frames, 1000);
    expect(snaps.length).toBe(copies);
    // A period change (the program view opened or closed) takes one fresh copy, then none while nothing changes.
    e.setSnapshot(100, W, H, true);
    await run(frames, 1000);
    expect(snaps.length - copies).toBe(1);
  });
});
