import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { canOpenPages, openPages } from '../motion/pages.test-util.ts';
import { ALL_COUNTDOWNS } from './list.ts';
import type { CountdownCheck, checkCountdowns } from './sheet.page.test-util.ts';

/**
 * Every countdown of the gallery (design/38), drawn in headless Chromium by the painters the screens use: its
 * numerals stand still while they count, the picture under them has none, and the ending is a picture of its own.
 */

/** Pages at a time, each with its share of the list. */
const PAGES = 2;

describe.skipIf(!canOpenPages)('the countdowns in headless Chromium', () => {
  let rows: CountdownCheck[] = [];
  let closeAll = async () => {};

  beforeAll(async () => {
    const { page, close } = await openPages('../countdown/sheet.page.test-util.ts');
    closeAll = close;
    type Run = { __checkCountdowns: typeof checkCountdowns };
    const ids = ALL_COUNTDOWNS.map((c) => c.id);
    const run = async (k: number) =>
      (await page()).evaluate(
        (share) => (window as unknown as Run).__checkCountdowns(share),
        ids.filter((_, i) => i % PAGES === k),
      );
    rows = (await Promise.all(Array.from({ length: PAGES }, (_, k) => run(k)))).flat();
    // Not a bound on the drawing: it is done by the CPU, and CI's slower machines take 200 s where others take 90.
  }, 400_000);
  afterAll(() => closeAll());

  it('draws every one, with its numerals', () => {
    expect(rows.map((r) => r.id).sort()).toEqual(ALL_COUNTDOWNS.map((c) => c.id).sort());
    expect(rows.filter((r) => r.numerals < 0.01)).toEqual([]);
  });

  it('leaves no numeral in the picture that has none', () => {
    expect(rows.filter((r) => r.left > 0)).toEqual([]);
  });

  it('does not move its numerals while it counts', () => {
    // Within a second, and from one second to the next where the minutes are: only a picture may drift a little.
    expect(rows.filter((r) => r.moved > 0.025 || r.shifted > 0.02)).toEqual([]);
  });

  it('is the same picture on a screen of any size', () => {
    expect(rows.filter((r) => r.resized > 0.25)).toEqual([]);
  });

  it('has an ending of its own', () => {
    expect(rows.filter((r) => r.ends < 0.01)).toEqual([]);
  });
});
