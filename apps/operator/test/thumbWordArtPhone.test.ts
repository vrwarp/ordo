import { readFileSync } from 'node:fs';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { bentOps, job, type ThumbHarness, thumbHarness, wordArtSlide } from './thumbWordArt.test-util.ts';

/**
 * B3 WordArt on a phone's thumbnails: the phone's thumbnail worker (`workers/thumb.worker.ts`, the one the compact
 * precache holds: pageSets.ts COMPACT_WORKERS) never registers the warp painter's loader, so it never loads the
 * 40-preset table (COMPACT_FORBIDDEN textwarps.gen.ts; the bundle report checks the built files) and draws a warped
 * text flat. That is its final look there, so it is not marked `flat` (the page keeps it).
 */
describe('phone thumbnail worker: WordArt stays flat', () => {
  let h: ThumbHarness;
  beforeAll(async () => {
    h = await thumbHarness(() => import('../src/workers/thumb.worker.ts'));
  });
  afterAll(() => {
    vi.unstubAllGlobals();
    vi.useRealTimers();
  });

  it('draws a warped text flat and keeps it', async () => {
    const { ops, out } = await h.render(job(wordArtSlide()));
    expect(bentOps(ops)).toBe(0);
    expect(ops).toContain('fillText');
    expect(out.flat).toBeUndefined();
  });

  it('its source never names the warp painter or its loader', () => {
    const src = readFileSync(new URL('../src/workers/thumb.worker.ts', import.meta.url), 'utf8');
    expect(src).not.toMatch(/warpLoader|registerWordArtLoader|text\/warp\.ts|textwarps/);
  });
});
