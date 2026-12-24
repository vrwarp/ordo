import { afterEach, describe, expect, it } from 'vitest';
import { makeGpuUpload, uploadSize } from './gpu-upload.ts';

/**
 * close-016 r14 (pptx-media "clips and sounds", Canvas 2D window never showing the motion-background slide): the
 * uploader's canvas is made once at the size the window's full pictures arrive at and is NEVER resized. Measured
 * (r14 notes): a resize of the uploader's WebGL canvas waits on the GPU process, 1.1-2.1 s per resize on the render
 * worker while a video plays on SwiftShader (texImage2D, draw, transferToImageBitmap: 0-5 ms each); past 3 s the
 * render worker missed its heartbeat and was restarted, again and again. A picture of any other size (a strip over a
 * video, a sprite) is declined and held as it came, as 0.15.0.
 *
 * The WebGL2 context here is a stand-in that records the calls; the real copy (pixels, sizes) is
 * gpu-assist.browser.test.ts.
 */

type Bm = { width: number; height: number; close(): void };
const bm = (width: number, height: number): Bm => ({ width, height, close: () => undefined });

class StubCanvas {
  static made: StubCanvas[] = [];
  resizes = 0;
  private w: number;
  private h: number;
  constructor(w: number, h: number) {
    this.w = w;
    this.h = h;
    StubCanvas.made.push(this);
  }
  get width(): number {
    return this.w;
  }
  set width(v: number) {
    this.resizes++;
    this.w = v;
  }
  get height(): number {
    return this.h;
  }
  set height(v: number) {
    this.resizes++;
    this.h = v;
  }
  getContext(): unknown {
    const base: Record<string, unknown> = {
      SIGNALED: 1,
      SYNC_STATUS: 2,
      getShaderParameter: () => true,
      getProgramParameter: () => true,
      getSyncParameter: () => 1,
      isContextLost: () => false,
      fenceSync: () => ({}),
    };
    return new Proxy(base, {
      get: (t, k) =>
        k in t ? t[k as string] : typeof k === 'string' && /^[A-Z_0-9]+$/.test(k) ? 0 : () => ({}),
    });
  }
  transferToImageBitmap(): Bm {
    return bm(this.w, this.h);
  }
}

const g = globalThis as { OffscreenCanvas?: unknown };
const had = g.OffscreenCanvas;
afterEach(() => {
  g.OffscreenCanvas = had;
  StubCanvas.made = [];
});

describe('GPU uploader canvas size (close-016 r14)', () => {
  it('copies pictures of its size, declines any other size, and never resizes its canvas', () => {
    g.OffscreenCanvas = StubCanvas;
    const u = makeGpuUpload(1280, 720);
    expect(u).not.toBeNull();
    const canvases = StubCanvas.made;
    expect(canvases.length).toBe(1);
    const copy1 = u!.copy(bm(1280, 720) as unknown as ImageBitmap);
    const strip = u!.copy(bm(813, 127) as unknown as ImageBitmap);
    const copy2 = u!.copy(bm(1280, 720) as unknown as ImageBitmap);
    expect(canvases[0]!.resizes, 'the uploader canvas is never resized (a resize waits on the GPU)').toBe(0);
    expect(copy1 && [copy1.width, copy1.height]).toEqual([1280, 720]);
    expect(strip, 'a strip over a video is held as it came').toBeNull();
    expect(copy2 && [copy2.width, copy2.height]).toEqual([1280, 720]);
    expect(u!.made).toBe(2);
    expect(u!.fits(bm(813, 127) as unknown as ImageBitmap)).toBe(false);
    expect(u!.fits(bm(1280, 720) as unknown as ImageBitmap)).toBe(true);
  });

  it('is sized for the pictures a window receives: its own size up to 1920 wide, 1920 wide beyond (O28 prescale)', () => {
    expect(uploadSize(1280, 720)).toEqual([1280, 720]);
    expect(uploadSize(1920, 1080)).toEqual([1920, 1080]);
    expect(uploadSize(3840, 2160)).toEqual([1920, 1080]);
    expect(uploadSize(2560, 1600)).toEqual([1920, 1200]);
  });
});
