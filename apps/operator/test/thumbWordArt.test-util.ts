import type { Slide } from '@ordo/domain';
import { slideOf, textBox } from '@ordo/renderer/frame.test-util.ts';
import { RecPath } from '@ordo/renderer/geom/path2d.test-util.ts';
import { vi } from 'vitest';
import type { ThumbIn, ThumbJob, ThumbOut } from '../src/workers/thumb.worker.ts';

/**
 * A thumbnail worker driven in node (B3 WordArt thumbnails): a fake scope and an OffscreenCanvas whose context
 * records the calls that tell a bent text from a flat one (`transform` and `clip`: the warp painter's envelope
 * slices; the plain painter makes neither for a text that is not rotated; `image:bent`, a copy of a picture holding
 * them: the text drawn through its picture, made ahead) and every `fillText`.
 */
export type ThumbHarness = {
  /** `timeoutMs`: how long to wait for the answer (default vitest's `waitFor`, 1 s). */
  render(
    job: ThumbJob,
    timeoutMs?: number,
  ): Promise<{ ops: string[]; out: Extract<ThumbOut, { t: 'done' }>; ms: number }>;
  send(m: ThumbIn): void;
};

function fakeCtx(ops: string[], canvas: unknown) {
  const state: Record<string | symbol, unknown> = {
    font: '10px x',
    letterSpacing: '0px',
    globalAlpha: 1,
    canvas,
  };
  return new Proxy(state, {
    get(t, k) {
      if (k === 'measureText')
        return (s: string) => ({
          width: s.length * 10,
          actualBoundingBoxAscent: 8,
          actualBoundingBoxDescent: 2,
          fontBoundingBoxAscent: 9,
          fontBoundingBoxDescent: 3,
        });
      if (k === 'getImageData') return () => ({ data: new Uint8ClampedArray(4) });
      if (k === 'getTransform') return () => ({ a: 1, b: 0, c: 0, d: 1, e: 0, f: 0 });
      if (k in t) return t[k];
      return (...args: unknown[]) => {
        if (k === 'transform' || k === 'clip' || k === 'fillText') ops.push(String(k));
        else if (k === 'drawImage') ops.push(`image:${(args[0] as { tag?: string }).tag ?? ''}`);
      };
    },
    set(t, k, v) {
      t[k] = v;
      return true;
    },
    has: () => true,
  });
}

class FakeOffscreenCanvas {
  ops: string[] = [];
  private ctx = fakeCtx(this.ops, this);
  width: number;
  height: number;
  constructor(width: number, height: number) {
    this.width = width;
    this.height = height;
  }
  getContext() {
    return this.ctx;
  }
  transferToImageBitmap() {
    // A picture of a bent text (WordArt drawn through its picture, made ahead) says so when it is copied.
    const bent = this.ops.some((o) => o === 'transform' || o === 'clip');
    return { tag: bent ? 'bent' : 'unit', width: this.width, height: this.height, close() {} };
  }
  async convertToBlob(): Promise<{ ops: string[] }> {
    return { ops: this.ops };
  }
}

/** Stub the worker's globals, import the worker entry `load` imports, and drive it. */
export async function thumbHarness(load: () => Promise<unknown>): Promise<ThumbHarness> {
  const scope: { postMessage: (m: ThumbOut) => void; onmessage: ((ev: { data: ThumbIn }) => void) | null } = {
    postMessage: () => undefined,
    onmessage: null,
  };
  const done = new Map<number, Extract<ThumbOut, { t: 'done' }>>();
  vi.useFakeTimers({ toFake: ['setInterval'] });
  vi.stubGlobal('self', scope);
  vi.stubGlobal('OffscreenCanvas', FakeOffscreenCanvas);
  vi.stubGlobal('Path2D', RecPath);
  vi.stubGlobal('fetch', async () => ({ ok: false }));
  scope.postMessage = (m) => {
    if (m.t === 'done') done.set(m.id, m);
  };
  await load();
  let nextId = 1;
  return {
    send: (m) => scope.onmessage!({ data: m }),
    async render(job, timeoutMs) {
      const id = nextId++;
      const t0 = performance.now();
      scope.onmessage!({ data: { t: 'render', id, job } });
      await vi.waitFor(
        () => {
          if (!done.has(id)) throw new Error('not done');
        },
        timeoutMs === undefined ? undefined : { timeout: timeoutMs },
      );
      const ms = performance.now() - t0;
      const out = done.get(id)!;
      if (!out.blob) throw new Error(out.error ?? 'no blob');
      return { ops: (out.blob as unknown as { ops: string[] }).ops, out, ms };
    },
  };
}

/** The e2e fixture's WordArt (e2e/pptxdecks.ts `wordArtDeck`: `textTriangle`, one line), as the converter stores it. */
export function wordArtSlide(): Slide {
  return slideOf([
    { ...textBox('wa', 'HHHHHH', 64, 144, 1152, 432), warp: { preset: 'textTriangle' } },
  ]) as unknown as Slide;
}

/** The same text, not warped. */
export function plainSlide(): Slide {
  return slideOf([textBox('wa', 'HHHHHH', 64, 144, 1152, 432)]) as unknown as Slide;
}

export const job = (slide: Slide): ThumbJob => ({
  slide,
  isSong: false,
  images: {},
  width: 640,
  height: 360,
});

/** The ops that only a bent text makes. */
export const bentOps = (ops: string[]) =>
  ops.filter((o) => o === 'transform' || o === 'clip' || o === 'image:bent').length;
