import { registerGlyphPainterLoader } from '@ordo/renderer/text/painterLoaders.ts';
import { registerWordArtLoader } from '@ordo/renderer/text/warpLoader.ts';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import {
  bentOps,
  job,
  plainSlide,
  type ThumbHarness,
  thumbHarness,
  wordArtSlide,
} from './thumbWordArt.test-util.ts';

/**
 * B3 WordArt on a desktop's thumbnails (owner, 2026-12-15: "bent on desktop now"): the desktop thumbnail worker
 * (`workers/thumbBent.worker.ts`) registers the warp painter's loader, so a warped text is drawn bent, as the
 * outputs draw it. The painter is loaded the first time a slide holds one; a load that fails never blocks the
 * thumbnail: it is drawn flat and marked `flat`, so the page shows it but does not keep it (services/thumbs.ts), and
 * the next request tries the load again. The phone's worker stays flat (thumbWordArtPhone.test.ts).
 */
describe('desktop thumbnail worker: WordArt drawn bent', () => {
  let h: ThumbHarness;
  beforeAll(async () => {
    h = await thumbHarness(() => import('../src/workers/thumbBent.worker.ts'));
    h.send({ t: 'init', finePointer: true });
  });
  afterAll(() => {
    vi.unstubAllGlobals();
    vi.useRealTimers();
  });

  it('a failed painter load draws the text flat at once, marked flat (not kept)', async () => {
    const off = registerGlyphPainterLoader('warp', async () => {
      throw new Error('stale chunk');
    });
    try {
      const { ops, out, ms } = await h.render(job(wordArtSlide()));
      expect(bentOps(ops)).toBe(0);
      expect(ops).toContain('fillText');
      expect(out.flat).toBe(true);
      expect(ms).toBeLessThan(2000);
    } finally {
      off();
      // What the worker entry registered (the failing loader replaced it).
      registerWordArtLoader(true);
    }
  });

  it('the next request loads the painter and draws the text bent, not marked flat', async () => {
    const { ops, out } = await h.render(job(wordArtSlide()));
    expect(bentOps(ops)).toBeGreaterThan(0);
    expect(out.flat).toBeUndefined();
  });

  it('a slide without a warp is drawn as before and never marked flat', async () => {
    const { ops, out } = await h.render(job(plainSlide()));
    expect(bentOps(ops)).toBe(0);
    expect(ops).toContain('fillText');
    expect(out.flat).toBeUndefined();
  });
});
