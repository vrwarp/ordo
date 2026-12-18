import { glyphPainterRegistered, registerGlyphPainterLoader } from '@ordo/renderer/text/painterLoaders.ts';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { bentOps, job, type ThumbHarness, thumbHarness, wordArtSlide } from './thumbWordArt.test-util.ts';

/**
 * B3 WordArt on a desktop's thumbnails: a thumbnail and its key never pair a flat drawing with the bent worker's
 * kept picture. The outputs' prepare step bounds its wait for the painter (PAINTER_WAIT_MS), so a slow load can land
 * while the thumbnail drawn flat is still being encoded; the worker must say `flat` from the painters as they were
 * when it drew, or the page keeps the flat picture under the key of a bent one for the rest of the session.
 * (A file of its own: the painter must not be registered yet.)
 */
describe('desktop thumbnail worker: a painter that lands after the draw', () => {
  let h: ThumbHarness;
  beforeAll(async () => {
    h = await thumbHarness(() => import('../src/workers/thumbBent.worker.ts'));
    h.send({ t: 'init', finePointer: true });
  });
  afterAll(() => {
    vi.unstubAllGlobals();
    vi.useRealTimers();
  });

  it('a load slower than the wait: drawn flat and marked flat, even though the painter registered before the answer', async () => {
    let release!: () => void;
    const gate = new Promise<void>((r) => {
      release = r;
    });
    let landed!: () => void;
    const registered = new Promise<void>((r) => {
      landed = r;
    });
    registerGlyphPainterLoader('warp', async () => {
      await gate;
      await import('@ordo/renderer/text/warp.ts');
      landed();
    });
    // The painter lands while the flat drawing is encoded (after the draw, before the answer).
    const Canvas = globalThis.OffscreenCanvas as unknown as new (
      w: number,
      h: number,
    ) => {
      convertToBlob(): Promise<unknown>;
    };
    class Late extends Canvas {
      override async convertToBlob(): Promise<unknown> {
        release();
        // The painter registers before the answer, whatever its import costs (a module's first transform under a
        // busy suite took longer than a fixed pause, and the next request, past the wait, then drew flat).
        await registered;
        return super.convertToBlob();
      }
    }
    vi.stubGlobal('OffscreenCanvas', Late);
    const { ops, out } = await h.render(job(wordArtSlide()), 5_000);
    expect(bentOps(ops)).toBe(0);
    expect(out.flat).toBe(true);
    expect(glyphPainterRegistered('warp')).toBe(true);
    // The next request draws it bent, and that one is kept.
    const again = await h.render(job(wordArtSlide()), 5_000);
    expect(bentOps(again.ops)).toBeGreaterThan(0);
    expect(again.out.flat).toBeUndefined();
  }, 15_000);
});
