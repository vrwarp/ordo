import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { Canvas2DCompositor } from './canvas2d.ts';
import type { FrameInputs } from './compositor.ts';
import type { GpuUpload } from './gpu-upload.ts';
import { LAYERS, LAYER_INDEX, LayerStack, SRC_BITMAP } from './stacks.ts';

/**
 * close-016 hold (PR 76 CI, prerender-arms S7d "hold 190.5 ms ... 187.3 vs 183.3 ms FAIL"): a GPU copy of an arriving
 * picture (gpu-upload.ts) uploads it on the render worker, which waits there while the GPU is busy (4.6-8.9 ms per
 * 1920x1080 picture measured on 2 pinned CPUs, about 28 ms in the CI failure). Right after a cue's stand-in flips the
 * link arms the next cue, whose stand-in and picture arrive within the flip's frame: copied on arrival they kept the
 * render worker from the flip's vsync, and the stand-in reached the screen 36 ms after its flip was asked for. Now a
 * picture arriving while a flip of other content is due waits in the copy queue, and `copyPending` copies only what a
 * due flip shows until no flip is due. The uploader and the contexts are recorders.
 */

const SLIDE = LAYER_INDEX.slide;
const W = 1920;
const H = 1080;
type Tagged = ImageBitmap & { tag: string };
const bitmap = (tag: string, w = W, h = H) =>
  ({ tag, width: w, height: h, close: () => undefined }) as unknown as Tagged;

let copied: string[];

function uploader(): GpuUpload {
  return {
    ready: () => true,
    fits: (b) => b.width === W && b.height === H,
    copy: (b) => {
      copied.push((b as Tagged).tag);
      return bitmap(`${(b as Tagged).tag}@gpu`);
    },
    get made() {
      return copied.length;
    },
    lost: () => false,
  };
}

function recorder(): Record<string, unknown> {
  const state: Record<string, unknown> = { globalAlpha: 1, globalCompositeOperation: 'source-over' };
  return new Proxy(state, {
    get: (t, k) => {
      if (typeof k !== 'string') return undefined;
      if (k in t) return t[k];
      return () => undefined;
    },
    set: (t, k, v) => {
      if (typeof k !== 'string') return false;
      t[k] = v;
      return true;
    },
  });
}

function compositor(): Canvas2DCompositor {
  const ctx = recorder();
  return new Canvas2DCompositor({ getContext: () => ctx } as unknown as OffscreenCanvas, W, H, {
    fence: null,
    upload: uploader(),
    side: null,
  });
}

function inputs(): FrameInputs {
  return {
    layers: LAYERS.map(() => new LayerStack<ImageBitmap>()),
    video: { frames: [null, null, null, null], version: new Int32Array(4), gen: new Int32Array(4).fill(-1) },
    now: 0,
    clear: new Float32Array([0, 0, 0, 1]),
    testPixel: new Int32Array([-1, 0, 0]),
  };
}

beforeEach(() => {
  copied = [];
  vi.stubGlobal(
    'OffscreenCanvas',
    class {
      getContext() {
        return recorder();
      }
    },
  );
});
afterEach(() => {
  vi.unstubAllGlobals();
});

describe('Canvas 2D GPU copies wait while a flip is due (close-016 hold)', () => {
  it('copies an arriving picture at once when no flip is due (as before)', () => {
    const c = compositor();
    const content = { key: 'P', kind: SRC_BITMAP, bitmap: bitmap('p') };
    c.adopt(content);
    expect(copied).toEqual(['p']);
    expect((content.bitmap as Tagged).tag).toBe('p@gpu');
  });

  it('does not copy a picture that arrives while another flip is due; copies it on the first frame with none due', () => {
    const c = compositor();
    const f = inputs();
    const ls = f.layers[SLIDE]!;
    // The live cue's stand-in: in the slot, its flip asked for (due now).
    const si = bitmap('standin');
    ls.putStandIn({ key: 'si:A', kind: SRC_BITMAP, bitmap: si }, 9);
    ls.flipStandIn(0);
    // The next cue's armed picture arrives within the flip's frame.
    const next = { key: 'pic:B', kind: SRC_BITMAP, bitmap: bitmap('next') as ImageBitmap };
    c.adopt(next, true);
    expect(copied, 'no upload on arrival while the flip is due').toEqual([]);
    expect((next.bitmap as Tagged).tag).toBe('next');
    ls.offer(next);
    // The flip's frame: the queued picture is not copied before it.
    c.copyPending(f, true);
    expect(copied, 'no upload before the flip frame').toEqual([]);
    ls.tick(0, 16);
    expect(ls.liveStack.key).toBe('si:A');
    // A frame with no flip due: the queued picture is copied and put in its place.
    c.copyPending(f, false);
    expect(copied).toEqual(['next']);
    expect((ls.armedStack.bitmap as Tagged).tag).toBe('next@gpu');
  });

  it('copies, while a flip is due, the picture that flip shows (its frame draws it anyway)', () => {
    const c = compositor();
    const f = inputs();
    const ls = f.layers[SLIDE]!;
    const pic = { key: 'pic:A', kind: SRC_BITMAP, bitmap: bitmap('own') as ImageBitmap };
    // It arrived while an earlier flip was due (queued), then its own flip was asked for.
    c.adopt(pic, true);
    ls.offer(pic);
    ls.requestFlip('pic:A', 0, 0, 0);
    c.copyPending(f, true);
    expect(copied).toEqual(['own']);
    expect((ls.armedStack.bitmap as Tagged).tag).toBe('own@gpu');
  });

  it("copies a stand-in whose own flip is due on that flip's frame", () => {
    const c = compositor();
    const f = inputs();
    const ls = f.layers[SLIDE]!;
    const si = { key: 'si:A', kind: SRC_BITMAP, bitmap: bitmap('si') as ImageBitmap };
    c.adopt(si, true);
    ls.putStandIn(si, 9);
    ls.flipStandIn(0);
    c.copyPending(f, true);
    expect(copied).toEqual(['si']);
    expect((ls.standIn.bitmap as Tagged).tag).toBe('si@gpu');
  });
});
