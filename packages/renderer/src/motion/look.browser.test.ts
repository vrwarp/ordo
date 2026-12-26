import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import type { GeneratedSpec } from '@ordo/domain';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { checkAny, checkOld, flicker, pathOfTheMoon } from './look.page.test-util.ts';
import { canOpenPages, openPages, ROOT } from './pages.test-util.ts';

/**
 * How light is drawn (design/32 "The light"), in headless Chromium: whatever is mixed, white words read on it; a
 * light does not grow bright and dark by itself; and a recipe of version 1 or 2 still looks as it did, for the songs that
 * hold one beside its still.
 */

const PAGES = 2;
/** So many mixes with no taste at all. */
const MIXES = 40;

type Run = {
  __checkOld: typeof checkOld;
  __checkAny: typeof checkAny;
  __pathOfTheMoon: typeof pathOfTheMoon;
  __flicker: typeof flicker;
};

describe.skipIf(!canOpenPages)('the light of the generated backgrounds in headless Chromium', () => {
  let open: Awaited<ReturnType<typeof openPages>>;
  beforeAll(async () => {
    open = await openPages('look.page.test-util.ts');
  }, 60_000);
  afterAll(() => open?.close());

  const old = async (look: 'look1' | 'look2', moments: number[]) => {
    const file = (type: string) => readFileSync(join(ROOT, `packages/renderer/golden/${look}.${type}`));
    const specs = JSON.parse(file('json').toString()) as GeneratedSpec[];
    const sheet = `data:image/webp;base64,${file('webp').toString('base64')}`;
    const off = await (await open.page()).evaluate(
      ([l, s, m]) => (window as unknown as Run).__checkOld(l, s, m),
      [specs, sheet, moments] as const,
    );
    console.log(`${look}: off by ${Math.max(...off).toFixed(2)} levels at most`);
    expect(off).toHaveLength(specs.length * moments.length);
    expect(off.map((d, i) => [i, d]).filter(([, d]) => d! > 3)).toEqual([]);
  };

  it(
    'leaves recipes of version 1 as they were (golden/look1.webp is never drawn anew)',
    () => old('look1', [0]),
    120_000,
  );

  // Drawn by 0.25.0: the stills, and the same pictures 40 s later.
  it(
    'leaves recipes of version 2 as they were, moving too (golden/look2.webp is never drawn anew)',
    () => old('look2', [0, 40_000]),
    120_000,
  );

  it('lets white words be read whatever is mixed, where the recipe says they stand', async () => {
    const run = async (from: number) =>
      (await open.page()).evaluate(([f, s, n]) => (window as unknown as Run).__checkAny(f!, s!, n!), [
        from,
        PAGES,
        MIXES,
      ] as const);
    const rows = (await Promise.all(Array.from({ length: PAGES }, (_, i) => run(i)))).flat();
    console.log(
      `white words over ${rows.length} mixes: ${Math.min(...rows.map((r) => r.words.two)).toFixed(2)}:1 at least, ` +
        `four lines ${Math.min(...rows.map((r) => r.words.four)).toFixed(2)}:1`,
    );
    expect(rows).toHaveLength(MIXES);
    expect(rows.filter((r) => r.words.two < 4.5 || r.words.four < 3)).toEqual([]);
  }, 240_000);

  it("keeps the moon's path on the water steady", async () => {
    const light = await (await open.page()).evaluate(() => (window as unknown as Run).__pathOfTheMoon(40));
    // The most it changes within five seconds. In 0.18.0 all glints changed at the same moment: 5 and more.
    const most = Math.max(...light.flatMap((l, i) => light.slice(i, i + 11).map((m) => Math.abs(m - l))));
    console.log(
      `the moon's path: ${most.toFixed(1)} of 100 at most in 5 s, from ${Math.min(...light).toFixed(0)}`,
    );
    expect(Math.min(...light)).toBeGreaterThan(15);
    expect(most).toBeLessThan(3);
  }, 120_000);

  it('passes along a city without a flicker', async () => {
    const dots = await (await open.page()).evaluate(() => (window as unknown as Run).__flicker(24));
    console.log(`the city on its hill: ${dots.toFixed(1)} dots of a picture flicker`);
    // With hard edges: 4.
    expect(dots).toBeLessThan(0.5);
  }, 120_000);
});
