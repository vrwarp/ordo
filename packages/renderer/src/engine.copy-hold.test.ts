import { describe, expect, it } from 'vitest';
import type { Compositor, FrameInputs } from './compositor.ts';
import type { GpuInit } from './gpu.ts';
import { RenderEngine } from './engine.ts';
import { LAYER_INDEX, SRC_BITMAP, type StackContent } from './stacks.ts';

/**
 * close-016 hold (PR 76 CI, prerender-arms S7d: the stand-in on screen 36 ms after its flip was asked for, 187.3 vs
 * 183.3 ms): the engine tells its compositor when a flip is due on the next frame, so the GPU copy of content that flip
 * does not show is not made on arrival (`Compositor.adopt` `later`) nor before the flip's frame (`copyPending`
 * `flipComing`): the render worker reaches the flip's vsync without waiting on a picture's upload. Content the due flip
 * shows, and everything while no flip is due, is copied as before (canvas2d.copy-hold.test.ts: what the Canvas 2D
 * compositor does with it).
 */

const W = 64;
const H = 36;
const SLIDE = LAYER_INDEX.slide;
const FRAME_MS = 16;

class Recorder implements Compositor {
  readonly kind = '2d' as const;
  readonly width = W;
  readonly height = H;
  /** Per adopt: the key and whether the copy was asked to wait. */
  adopted: [string, boolean][] = [];
  /** Per frame: whether a flip was due when the queued copies were asked for. */
  copyCalls: boolean[] = [];
  /** Keys whose bitmaps still wait for their GPU copy (`copyWaits`). */
  waiting = new Set<string>();
  copyWaits(b: ImageBitmap): boolean {
    return this.waiting.has((b as unknown as { name: string }).name);
  }
  draw(_f: FrameInputs): void {}
  adopt(c: StackContent<ImageBitmap>, later?: boolean): void {
    this.adopted.push([c.key, later === true]);
  }
  copyPending(_f: FrameInputs, flipComing?: boolean): boolean {
    this.copyCalls.push(flipComing === true);
    return false;
  }
  destroy(): void {}
}

const bitmap = (name: string) =>
  ({ name, width: W, height: H, close: () => undefined }) as unknown as ImageBitmap;
const content = (key: string): StackContent<ImageBitmap> => ({ key, kind: SRC_BITMAP, bitmap: bitmap(key) });

async function engine() {
  const clock = { now: 1000 };
  let made: Recorder | null = null;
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
        made = new Recorder();
        return made;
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
  return { e, frames, c: () => made!, clock };
}

describe('RenderEngine: no GPU copy of other content while a flip is due (close-016 hold)', () => {
  it('copies arriving content at once while no flip is due', async () => {
    const { e, c, frames } = await engine();
    e.adopt(content('A'));
    frames(2);
    expect(c().adopted).toEqual([['A', false]]);
    expect(c().copyCalls.every((x) => !x)).toBe(true);
  });

  it("holds the next cue's copies while the live stand-in's flip is due, and lets them go once it is drawn", async () => {
    const { e, c, frames } = await engine();
    e.offer(SLIDE, content('old'));
    e.flip(SLIDE, 'old', 0, 0, 1);
    frames(2);
    // The live cue's stand-in arrives (no flip due: copied at once), then its flip is asked for (the give-up).
    const si = content('si:9');
    e.adopt(si);
    expect(e.offerStandIn(SLIDE, si, 9)).toBe(true);
    e.flipStandIn(SLIDE, 0);
    // The next cue is armed at that flip: its stand-in and picture arrive before the flip's frame.
    e.adopt(content('si:10'));
    e.adopt(content('pic:10'));
    expect(c().adopted).toEqual([
      ['si:9', false],
      ['si:10', true],
      ['pic:10', true],
    ]);
    const before = c().copyCalls.length;
    frames();
    expect(e.layers[SLIDE]!.liveStack.key, 'the stand-in flipped on the next frame').toBe('si:9');
    expect(c().copyCalls[before], 'the flip frame copies only what the flip shows').toBe(true);
    frames();
    expect(c().copyCalls.at(-1), 'the frame after the flip copies the held ones').toBe(false);
  });

  it("copies the due flip's own content at once", async () => {
    const { e, c } = await engine();
    e.flip(SLIDE, 'B', 0, 0, 2);
    e.adopt(content('B'));
    e.adopt(content('C'));
    expect(c().adopted).toEqual([
      ['B', false],
      ['C', true],
    ]);
  });

  it('does not hold copies for a flip due later than the next frame (a scheduled GO)', async () => {
    const { e, c, clock } = await engine();
    e.offer(SLIDE, content('B'));
    e.flip(SLIDE, 'B', clock.now + 500, 0, 2);
    e.adopt(content('C'));
    expect(c().adopted).toEqual([['C', false]]);
  });
});

describe("RenderEngine: the stand-in's frame does not wait for its cue's picture (PR 76 nightly, arm L hook)", () => {
  async function standInDue() {
    const x = await engine();
    const { e, frames } = x;
    e.offer(SLIDE, content('old'));
    e.flip(SLIDE, 'old', 0, 0, 1);
    frames(2);
    const si = content('si:9');
    e.adopt(si);
    expect(e.offerStandIn(SLIDE, si, 9)).toBe(true);
    e.flipStandIn(SLIDE, 0);
    // The cue's picture arrives before the stand-in's frame, and its flip is asked for at once.
    const pic = content('pic:9');
    e.adopt(pic);
    e.offer(SLIDE, pic);
    e.flip(SLIDE, 'pic:9', 0, 300, 9);
    return x;
  }

  it('holds the picture one frame while it waits for its GPU copy: the stand-in is shown first', async () => {
    const { e, c, frames } = await standInDue();
    expect(c().adopted.at(-1)).toEqual(['pic:9', true]);
    c().waiting.add('pic:9');
    frames();
    const ls = e.layers[SLIDE]!;
    expect(ls.liveStack.key, "the stand-in's frame shows the stand-in").toBe('si:9');
    expect(ls.flipPending, 'the picture flips on a later frame').toBe(true);
    c().waiting.delete('pic:9'); // copied before the next frame (`copyPending`)
    frames();
    expect(ls.liveStack.key).toBe('pic:9');
    expect(ls.fading, 'over a stand-in that was shown: a fade, as for a picture that comes later').toBe(true);
  });

  it('flips a picture that needs no copy on the stand-in frame, as a cut (GateFix16)', async () => {
    const { e, frames } = await standInDue();
    frames();
    const ls = e.layers[SLIDE]!;
    expect(ls.liveStack.key).toBe('pic:9');
    expect(ls.fading).toBe(false);
  });
});
