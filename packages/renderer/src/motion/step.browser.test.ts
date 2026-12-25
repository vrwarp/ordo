import type { Page } from '@playwright/test';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { canOpenPages, openPages } from './pages.test-util.ts';
import type { checkSteps, mostAtDriver, mostHeld, refusal } from './step.page.test-util.ts';

/**
 * The small steps to a picture (engine.ts `step`), in headless Chromium: they come to the very picture `prepare` comes
 * to, never give the driver more than they may, and leave no more behind than the engine is to keep.
 */

type Run = {
  __checkSteps: typeof checkSteps;
  __mostAtDriver: typeof mostAtDriver;
  __mostHeld: typeof mostHeld;
  __refusal: typeof refusal;
};

describe.skipIf(!canOpenPages)('the steps to a generated scene in headless Chromium', () => {
  let page: Page;
  let closeAll = async () => {};

  beforeAll(async () => {
    const pages = await openPages('step.page.test-util.ts');
    closeAll = pages.close;
    page = await pages.page();
  }, 60_000);
  afterAll(() => closeAll());

  it('come to the same pixels as prepare, and leave the picture shown meanwhile as it is', async () => {
    const rows = await page.evaluate(() => (window as unknown as Run).__checkSteps());
    expect(rows).toHaveLength(10);
    expect(rows.filter((r) => r.steps === 'failed' || r.error || r.off || r.before)).toEqual([]);
    // Every program is started in one step and drawn with in another; the last step finds nothing left to do.
    expect(rows[0]!.steps).toBeGreaterThan(rows[0]!.held * 2);
  }, 180_000);

  it('never have more programs at the driver than they may, for all scenes together', async () => {
    const most = (n: number) => page.evaluate((k) => (window as unknown as Run).__mostAtDriver(k), n);
    expect([await most(1), await most(2), await most(4)]).toEqual([1, 2, 4]);
  }, 60_000);

  it('hold no more programs than the engine is to keep', async () => {
    const { held, back } = await page.evaluate(() => (window as unknown as Run).__mostHeld(12));
    expect(held).toBe(12);
    expect(back).toBeGreaterThan(1);
    // With room for all of them the first scene is still there.
    expect((await page.evaluate(() => (window as unknown as Run).__mostHeld(96))).back).toBe(1);
  }, 120_000);

  it('say when the driver refuses a program, once, and go on with other scenes', async () => {
    const { states, errors } = await page.evaluate(() => (window as unknown as Run).__refusal());
    expect(states).toEqual(['failed', 'failed', expect.any(Number)]);
    expect(errors).toEqual([expect.stringMatching(/^light\//)]);
  }, 60_000);
});
