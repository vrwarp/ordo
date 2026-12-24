import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { MOTION_CATALOG, type MotionFamilies } from './catalog.ts';
import type { checkOptions } from './options.page.test-util.ts';
import { canOpenPages, openPages } from './pages.test-util.ts';

/**
 * Every option the mixer offers (catalog.ts), drawn small in headless Chromium: its shaders compile, there is
 * something to see, and words can be read on it.
 */

/** Pages at a time, each with its share of the options. */
const PAGES = 3;

describe.skipIf(!canOpenPages)('the options of the mixer in headless Chromium', () => {
  let checks: ReturnType<typeof checkOptions>[] = [];
  let closeAll = async () => {};

  beforeAll(async () => {
    const { page, close } = await openPages();
    closeAll = close;
    type Run = { __checkOptions: typeof checkOptions };
    const run = async (from: number) =>
      (await page()).evaluate(
        ([f, n]) => (window as unknown as Run).__checkOptions(f as number, n as number),
        [from, PAGES] as const,
      );
    checks = await Promise.all(Array.from({ length: PAGES }, (_, i) => run(i)));
  }, 360_000);
  afterAll(() => closeAll());

  it('draws every one, light enough to see and dark enough for words', () => {
    const listed = Object.values(MOTION_CATALOG as Record<string, MotionFamilies>).flatMap((families) =>
      families.flatMap(([, list]) => list),
    );
    expect(checks.flatMap((c) => c.bad)).toEqual([]);
    expect(checks.reduce((n, c) => n + c.drawn, 0)).toBe(listed.length);
  });
});
