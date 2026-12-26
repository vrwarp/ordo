import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { canOpenPages, openPages, ROOT } from './pages.test-util.ts';
import { MOTION_SCENES } from './scenes.ts';
import type { ArtistCheck, checkArtistControls, checkScenes, SceneCheck } from './scenes.page.test-util.ts';

/**
 * Every scene of the picker's list, drawn in headless Chromium by the engine the screens use (design/32): it draws,
 * it is dark enough for words, the same moment is the same picture whatever was drawn before, a minute later it has
 * moved, and its thumbnail shows it.
 */

/** Pages at a time, each with its share of the list. */
const PAGES = 2;

describe.skipIf(!canOpenPages)('the generated scenes in headless Chromium', () => {
  let rows: SceneCheck[] = [];
  let artist!: ArtistCheck;
  let closeAll = async () => {};

  beforeAll(async () => {
    const file = readFileSync(join(ROOT, 'apps/operator/src/assets/generated-scenes.webp'));
    const sheet = `data:image/webp;base64,${file.toString('base64')}`;
    const { page, close } = await openPages();
    closeAll = close;
    type Run = { __checkScenes: typeof checkScenes; __checkArtistControls: typeof checkArtistControls };
    const run = async (from: number) =>
      (await page()).evaluate(
        ([f, n, s]) => (window as unknown as Run).__checkScenes(f as number, n as number, s as string),
        [from, PAGES, sheet] as const,
      );
    const [sceneParts, artistRes] = await Promise.all([
      Promise.all(Array.from({ length: PAGES }, (_, i) => run(i))),
      (await page()).evaluate(() => (window as unknown as Run).__checkArtistControls()),
    ]);
    rows = sceneParts.flat();
    artist = artistRes;
  }, 180_000);
  afterAll(() => closeAll());

  it('draws every one', () => {
    expect(rows.map((r) => r.name).sort()).toEqual(MOTION_SCENES.map((s) => s.name).sort());
    expect(rows.filter((r) => r.state !== 'drawn')).toEqual([]);
  });

  it('is a picture, and dark enough for white words over it', () => {
    const mean = rows.map((r) => r.mean);
    console.log(
      `generated scenes: average luminance ${Math.min(...mean).toFixed(3)} to ${Math.max(...mean).toFixed(3)}, ` +
        `moved in a minute ${Math.min(...rows.map((r) => r.moved)).toFixed(2)} levels at least, ` +
        `thumbnails off by ${Math.max(...rows.map((r) => r.thumb)).toFixed(2)} levels at most`,
    );
    expect(rows.filter((r) => r.max < 0.1).map((r) => r.name)).toEqual([]);
    expect(rows.filter((r) => r.mean > 0.4).map((r) => `${r.name} ${r.mean}`)).toEqual([]);
  });

  it('lets white words be read on it, two lines and four, at any of three moments', () => {
    const least = (lines: 'two' | 'four') => Math.min(...rows.map((r) => r.words[lines])).toFixed(2);
    console.log(`white words over the scenes: ${least('two')}:1 at least, four lines ${least('four')}:1`);
    expect(rows.filter((r) => r.words.two < 4.5 || r.words.four < 3).map((r) => [r.name, r.words])).toEqual(
      [],
    );
  });

  it('is a function of its recipe and the time, and moves', () => {
    expect(rows.filter((r) => r.again > 0).map((r) => `${r.name} ${r.again}`)).toEqual([]);
    expect(rows.filter((r) => r.moved < 0.3).map((r) => `${r.name} ${r.moved}`)).toEqual([]);
  });

  it('is what its thumbnail shows (else: pnpm --filter @ordo/renderer thumbs:generated)', () => {
    expect(rows.filter((r) => r.thumb > 3).map((r) => `${r.name} ${r.thumb}`)).toEqual([]);
  });

  it('renders parchment light mode, split-tone accent, per-layer strength, scale, lyric zone and Swell', () => {
    // Parchment light mode keeps sRGB luminance high enough for dark lyrics across the frame.
    expect(artist.lightMinLum).toBeGreaterThan(0.7);
    expect(artist.lightMeanLum).toBeGreaterThan(0.8);
    expect(artist.accentDiff).toBeGreaterThan(0.5);
    expect(artist.amtDiff).toBeGreaterThan(1);
    expect(artist.scaleDiff).toBeGreaterThan(1);
    expect(artist.zoneDiff).toBeGreaterThan(0.5);
    expect(artist.swellBrighter).toBeGreaterThan(0.01);
  });
});
