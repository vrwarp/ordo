import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { checkLoops, LoopCheck } from './loop.page.test-util.ts';
import { canOpenPages, openPages } from './pages.test-util.ts';
import { MOTION_SCENES } from './scenes.ts';

/** The generated backgrounds as videos that go round (engine.ts `loop`), every one of the list, in headless Chromium. */
describe.skipIf(!canOpenPages)('a generated background that goes round', () => {
  let rows: LoopCheck[] = [];
  let closeAll = async () => {};
  beforeAll(async () => {
    // A browser each: the pages of one wait for each other at the graphics driver.
    const both = await Promise.all([0, 1].map(() => openPages('loop.page.test-util.ts')));
    closeAll = async () => void (await Promise.all(both.map((b) => b.close())));
    const half = async (from: number) =>
      (await both[from]!.page()).evaluate(
        (n) => (window as unknown as { __checkLoops: typeof checkLoops }).__checkLoops(n, 2),
        from,
      );
    rows = (await Promise.all([half(0), half(1)])).flat();
  }, 180_000);
  afterAll(() => closeAll());

  it('begins as the still', () => {
    expect(rows).toHaveLength(MOTION_SCENES.length + 2);
    expect(rows.filter((r) => r.still > 0)).toEqual([]);
  });
  it('has no seam: the step over it is like any other', () => {
    expect(rows.filter((r) => r.seam > r.step * 1.1 + 0.02)).toEqual([]);
  });
  it('moves', () => {
    expect(rows.filter((r) => r.moved < r.step)).toEqual([]);
  });
});
