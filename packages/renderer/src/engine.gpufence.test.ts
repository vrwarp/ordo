import { describe, expect, it } from 'vitest';
import type { Compositor, FrameInputs } from './compositor.ts';
import type { GpuInit } from './gpu.ts';
import { IDLE_REDRAW_MS, RenderEngine } from './engine.ts';
import { LAYER_INDEX, SRC_BITMAP, type StackContent } from './stacks.ts';

/**
 * close-016 leak: GPU back-pressure. A compositor that says its GPU is still running the last drawn frame
 * (`Compositor.gpuBusy`, Canvas 2D: gpu-fence.ts) gets no new frame: the canvas keeps the frame it shows; the layers
 * tick (a flip due is made and shows with the next drawn frame). Never past the owner's floor (IDLE_REDRAW_MS, O54) and
 * never a new compositor's first frame. Without the hook (0.15.0, a compositor with no fence) every due frame is drawn:
 * engine.idle.test.ts.
 */

const W = 64;
const H = 36;
const SLIDE = LAYER_INDEX.slide;
// The engine draws no new frame while its compositor's GPU is busy (`Compositor.gpuBusy`), polled after the layers
// tick; the frame clock and the flip ring see the frame as on the screen (the canvas keeps the last drawn one).
const FRAME_MS = 16;

class Busy implements Compositor {
  readonly kind = 'webgpu' as const;
  readonly width = W;
  readonly height = H;
  draws = 0;
  busy = false;
  asked = 0;
  adopted: string[] = [];
  /** close-016 leak check: what `copyPending` answers next (true once: a lost GPU put the memory bitmaps back). */
  restored = false;
  draw(_f: FrameInputs): void {
    this.draws++;
  }
  drainUploads(f: FrameInputs): void {
    for (const ls of f.layers) for (const s of [...ls.stacks, ls.queued, ls.incoming]) s.ready = true;
  }
  gpuBusy(): boolean {
    this.asked++;
    return this.busy;
  }
  adopt(c: StackContent<ImageBitmap>): void {
    this.adopted.push(c.key);
  }
  copyPending(_f: FrameInputs): boolean {
    const r = this.restored;
    this.restored = false;
    return r;
  }
  destroy(): void {}
}

const bitmap = (name: string) =>
  ({ name, width: W, height: H, close: () => undefined }) as unknown as ImageBitmap;

async function engine() {
  const clock = { now: 0 };
  const made: Busy[] = [];
  let pending: ((ts: number) => void) | null = null;
  let ts = 0;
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
      wallNow: () => clock.now,
      createGpu: async (_init: GpuInit) => {
        const c = new Busy();
        made.push(c);
        return c;
      },
      setTimeout: () => 0,
    },
  );
  await e.start();
  e.setSnapshot(0, W, H);
  const frames = (n = 1) => {
    for (let i = 0; i < n; i++) {
      clock.now += FRAME_MS;
      const cb = pending;
      pending = null;
      cb?.((ts += FRAME_MS));
    }
  };
  return { e, frames, c: () => made.at(-1)!, clock };
}

describe('RenderEngine: no new frame while the GPU still runs the last one (close-016 leak)', () => {
  it('draws no frame while the GPU is busy (the layers tick) and draws the frame once the GPU has caught up', async () => {
    const { e, frames, c, clock } = await engine();
    e.offer(SLIDE, { key: 'A', kind: SRC_BITMAP, bitmap: bitmap('A') });
    e.flip(SLIDE, 'A', 0, 0);
    frames(2);
    expect(e.layers[SLIDE]!.liveStack.key).toBe('A');
    const drawn = c().draws;
    const skipped = e.framesSkipped;
    c().busy = true;
    e.offer(SLIDE, { key: 'B', kind: SRC_BITMAP, bitmap: bitmap('B') });
    e.flip(SLIDE, 'B', clock.now, 0);
    frames(3);
    // Nothing drawn; the flip is made on time (it shows with the next drawn frame); the canvas stays on the screen.
    expect(c().draws).toBe(drawn);
    expect(e.layers[SLIDE]!.liveStack.key).toBe('B');
    expect(e.framesGpuHeld).toBeGreaterThanOrEqual(2);
    expect(e.framesSkipped - skipped).toBe(3);
    c().busy = false;
    frames();
    expect(c().draws).toBe(drawn + 1);
  });

  it('never holds a frame past IDLE_REDRAW_MS since the last drawn one (the owner floor, O54)', async () => {
    const { frames, c } = await engine();
    frames();
    const drawn = c().draws;
    c().busy = true;
    frames(Math.ceil(IDLE_REDRAW_MS / FRAME_MS) * 4);
    expect(c().draws - drawn).toBe(4);
  });

  it("never holds a new compositor's first frame", async () => {
    const { frames, c } = await engine();
    c().busy = true;
    frames();
    expect(c().draws).toBe(1);
    expect(c().asked).toBe(0);
  });

  it('draws the frame again at once when a lost GPU put the memory bitmaps back (close-016 leak check)', async () => {
    const { e, frames, c } = await engine();
    e.offer(SLIDE, { key: 'A', kind: SRC_BITMAP, bitmap: bitmap('A') });
    e.flip(SLIDE, 'A', 0, 0);
    frames(3);
    const drawn = c().draws;
    // Nothing changed: the frame on the screen is not drawn again (before the owner floor).
    frames(2);
    expect(c().draws).toBe(drawn);
    c().restored = true;
    frames();
    expect(c().draws).toBe(drawn + 1);
    frames();
    expect(c().draws).toBe(drawn + 1);
  });

  it('hands content from the asset worker to the compositor to adopt (Compositor.adopt)', async () => {
    const { e, c } = await engine();
    const content: StackContent<ImageBitmap> = { key: 'P', kind: SRC_BITMAP, bitmap: bitmap('P') };
    e.adopt(content);
    expect(c().adopted).toEqual(['P']);
  });
});
