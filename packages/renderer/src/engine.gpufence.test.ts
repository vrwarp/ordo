import { describe, expect, it } from 'vitest';
import type { Compositor, FrameInputs } from './compositor.ts';
import type { GpuInit } from './gpu.ts';
import { IDLE_REDRAW_MS, RenderEngine } from './engine.ts';
import { LAYER_INDEX, SRC_BITMAP, type StackContent } from './stacks.ts';

/**
 * close-016 leak: GPU back-pressure. A compositor that says its GPU is still running the last drawn frame
 * (`Compositor.gpuBusy`, Canvas 2D: gpu-fence.ts) gets no new frame that flips nothing: the canvas keeps the frame it
 * shows; the layers tick. A frame that flips a cue is drawn at once (owner 2026-12-23T02:38Z "Draw GO frames at once").
 * Never past the owner's floor (IDLE_REDRAW_MS, O54) and never a new compositor's first frame. Without the hook (0.15.0, a compositor with no fence) every due frame is drawn:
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
  /** Per draw: whether the engine said the frame flips (`FrameInputs.flipFrame`, the fence renewed on it). */
  flipFrames: boolean[] = [];
  busy = false;
  asked = 0;
  adopted: string[] = [];
  /** close-016 leak check: what `copyPending` answers next (true once: a lost GPU put the memory bitmaps back). */
  restored = false;
  draw(f: FrameInputs): void {
    this.draws++;
    this.flipFrames.push(f.flipFrame === true);
  }
  drainUploads(f: FrameInputs): void {
    for (const ls of f.layers) for (const s of [...ls.stacks, ls.queued, ls.incoming]) s.ready = true;
  }
  gpuBusy(): boolean {
    this.asked++;
    return this.busy;
  }
  /** close-016 r12: polls of the GPU on frames that are not drawn (`Compositor.gpuPoll`). */
  polled = 0;
  gpuPoll(): boolean {
    this.polled++;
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
  // Owner 2026-12-23T02:38Z "Draw GO frames at once" (owner-answers.md): a frame that flips a cue is drawn at once even
  // while the GPU still runs the last one (0.15.0's GO-to-screen time); the fence keeps holding the frames that flip
  // nothing (a running crossfade's next frames, idle redraws). Replaces the leak stage's "nothing drawn ... the flip is
  // made on time (it shows with the next drawn frame)", which the owner's answer overrules.
  it('draws a frame that flips a cue at once while the GPU is busy, and holds the crossfade frames after it', async () => {
    const { e, frames, c, clock } = await engine();
    e.offer(SLIDE, { key: 'A', kind: SRC_BITMAP, bitmap: bitmap('A') });
    e.flip(SLIDE, 'A', 0, 0, 0);
    frames(2);
    expect(e.layers[SLIDE]!.liveStack.key).toBe('A');
    const drawn = c().draws;
    const asked = c().asked;
    c().busy = true;
    e.offer(SLIDE, { key: 'B', kind: SRC_BITMAP, bitmap: bitmap('B') });
    // (the armed content uploads on a frame that shows nothing new: the test compositor marks it ready there)
    frames();
    expect(c().draws).toBe(drawn);
    e.flip(SLIDE, 'B', clock.now, 200, 1);
    frames();
    // The flip's frame: drawn at once (the fence is not even asked), the cue marker with it.
    expect(c().draws, 'the frame that flips is drawn while the GPU is busy').toBe(drawn + 1);
    expect(e.layers[SLIDE]!.liveStack.key).toBe('B');
    expect(e.telemetry().slideCue).toBe(1);
    expect(e.framesGpuHeld).toBe(0);
    expect(c().asked).toBe(asked);
    expect(c().flipFrames.at(-1), 'the flip frame is marked as one (its fence renewed)').toBe(true);
    // The crossfade's next frames flip nothing: they wait for the GPU as before.
    const skipped = e.framesSkipped;
    frames(3);
    expect(c().draws, 'a crossfade frame after the flip waits for the GPU').toBe(drawn + 1);
    expect(e.framesGpuHeld).toBe(3);
    expect(e.framesSkipped - skipped).toBe(3);
    c().busy = false;
    frames();
    expect(c().draws).toBe(drawn + 2);
    expect(c().flipFrames.at(-1), 'a crossfade frame is not a flip frame').toBe(false);
  });

  it('draws every flip at once while the GPU stays busy: no flip is ever made on a held frame', async () => {
    const { e, frames, c, clock } = await engine();
    e.offer(SLIDE, { key: 'A', kind: SRC_BITMAP, bitmap: bitmap('A') });
    e.flip(SLIDE, 'A', 0, 0, 0);
    frames(2);
    c().busy = true;
    for (let k = 1; k <= 4; k++) {
      const key = `K${k}`;
      e.offer(SLIDE, { key, kind: SRC_BITMAP, bitmap: bitmap(key) });
      // (the armed content uploads on a frame that shows nothing new: the test compositor marks it ready there)
      frames();
      const before = c().draws;
      e.flip(SLIDE, key, clock.now, 0, k);
      frames();
      expect(e.layers[SLIDE]!.liveStack.key).toBe(key);
      expect(c().draws, `flip ${k} drawn on its own frame`).toBe(before + 1);
      // Nothing changes after it: not drawn again (the canvas shows it), not held either.
      frames(2);
      expect(c().draws).toBe(before + 1);
    }
    expect(e.framesGpuHeld).toBe(0);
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

  // close-016 r12: a frame that shows what the canvas already shows is not drawn, but the GPU is still polled on it, so
  // the fence sees its last frame done within a frame of it (its GPU time, `GpuFence.lagMs`, is then known before a GO:
  // the GO's frame is drawn for the time it reaches the screen). Measured: with polls only on held frames the lag was
  // never measured on a window whose frames take 200+ ms on its GPU (r12 diag, lag 0 on every frame).
  it('polls the GPU on every frame it does not draw because the canvas already shows it', async () => {
    const { e, frames, c } = await engine();
    e.offer(SLIDE, { key: 'A', kind: SRC_BITMAP, bitmap: bitmap('A') });
    e.flip(SLIDE, 'A', 0, 0);
    frames(3);
    const drawn = c().draws;
    const polled = c().polled;
    frames(4);
    expect(c().draws).toBe(drawn);
    expect(c().polled - polled, 'one poll a skipped frame').toBe(4);
    expect(c().asked, 'a poll holds nothing (not a held frame)').toBe(0);
    expect(e.framesGpuHeld).toBe(0);
  });

  it('hands content from the asset worker to the compositor to adopt (Compositor.adopt)', async () => {
    const { e, c } = await engine();
    const content: StackContent<ImageBitmap> = { key: 'P', kind: SRC_BITMAP, bitmap: bitmap('P') };
    e.adopt(content);
    expect(c().adopted).toEqual(['P']);
  });
});
