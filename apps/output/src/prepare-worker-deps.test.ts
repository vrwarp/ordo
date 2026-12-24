import { isOpaque, useShadowSkip } from '@ordo/renderer/effects.ts';
import { type PictureTarget, pictureTarget } from '@ordo/renderer/picture.ts';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { createDecoder } from './decode.ts';
import { prepareWorkerDeps } from './prepare-worker-deps.ts';

/*
 * FX1's opaque read (`SHADOW_SKIP_OPAQUE_ON`, picture.ts `preparePictureSteps`) on the two paths a large target is
 * prepared on. The asset thread reads the finished pixels once and marks the bitmap (a WeakSet of that thread). The
 * prepare worker (prepare.worker.ts) transfers its bitmap to the asset thread, where the mark does not follow it
 * (the 'prepared' message carries no opaque flag), so its read (about 40 ms at 3840 on 2 CPUs) bought nothing: the
 * worker does not make it (owner 2026-12-24: no pixel change; carrying the flag across is a follow-up).
 */

/** Pixel reads of more than one pixel (`settle`'s 1 px flushes are not the scan), every canvas. */
const reads: { w: number; h: number }[] = [];

class FakeCanvas {
  width: number;
  height: number;
  constructor(w: number, h: number) {
    this.width = w;
    this.height = h;
  }
  getContext() {
    const props: Record<string | symbol, unknown> = {};
    return new Proxy(props, {
      get(t, k) {
        if (k === 'getImageData')
          return (_x: number, _y: number, w: number, h: number) => {
            if (w * h > 1) reads.push({ w, h });
            return { data: new Uint8ClampedArray(w * h * 4).fill(255), width: w, height: h };
          };
        if (k in t) return t[k];
        return () => undefined;
      },
      set(t, k, v) {
        t[k] = v;
        return true;
      },
    });
  }
  transferToImageBitmap() {
    return { width: this.width, height: this.height, close() {} };
  }
}

beforeAll(() => vi.stubGlobal('OffscreenCanvas', FakeCanvas));
afterAll(() => vi.unstubAllGlobals());

/** A decoded "file": the size of a 24 MP photo. */
const cib = (async () => ({ width: 6000, height: 4000, close() {} })) as never;
const blob = new Blob([new Uint8Array(16)]);

/** A full 3840 x 2160 frame of the photo (a target that goes to the prepare worker). */
function target(): PictureTarget {
  return pictureTarget(
    { box: { x: 0, y: 0, w: 1920, h: 1080, rotation: 0 }, fit: 'cover', radius: 0 } as never,
    2,
  )!;
}

function run(g: Iterator<void, ImageBitmap | undefined, void>): ImageBitmap | undefined {
  for (;;) {
    const r = g.next();
    if (r.done) return r.value;
  }
}

describe('FX1 opaque read on the prepare worker and the asset thread', () => {
  it('the prepare worker’s bands never read the picture’s pixels for the opaque check (switch on)', async () => {
    const on = useShadowSkip(true);
    try {
      const t = target();
      expect(t.w * t.h).toBe(3840 * 2160);
      const deps = prepareWorkerDeps({ createImageBitmap: cib });
      const src = await deps.decode(blob, t);
      reads.length = 0;
      const bmp = run(deps.steps(src, t));
      expect(bmp).toMatchObject({ width: 3840, height: 2160 });
      expect(reads).toEqual([]);
      expect(isOpaque(bmp)).toBe(false);
      // A source the worker did not decode (no decoder of its own): no read either.
      reads.length = 0;
      run(deps.steps({ width: 6000, height: 4000, close() {} } as never, t));
      expect(reads).toEqual([]);
    } finally {
      on();
    }
  });

  it('the asset thread’s bands still read them, once, and mark the bitmap opaque', async () => {
    const on = useShadowSkip(true);
    try {
      const t = target();
      const d = createDecoder({ read: async () => ({ blob, source: 'opfs' }), createImageBitmap: cib });
      const src = await d.decode('h', { targets: [t] });
      reads.length = 0;
      const bmp = run(d.prepareSteps!(src, t));
      expect(reads.reduce((n, r) => n + r.w * r.h, 0)).toBe(t.w * t.h);
      expect(isOpaque(bmp)).toBe(true);
    } finally {
      on();
    }
  });
});
