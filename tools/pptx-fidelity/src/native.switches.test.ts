import { describe, expect, it } from 'vitest';
import { bundlePage, switchPlugins } from './native.ts';

/**
 * 0.16.0 HD-2 / HD-6 (`--table-vert`): a fidelity run can draw with `TABLE_VERT_ON` on without touching the product
 * constant. The page is bundled with the switch module replaced; a plain run bundles exactly as before.
 */
describe('switchPlugins / bundlePage', () => {
  it('asks for no plugin when no switch is on', () => {
    expect(switchPlugins()).toEqual([]);
    expect(switchPlugins({ tableVert: false })).toEqual([]);
  });

  it('bundles the page with TABLE_VERT_ON on only when asked', async () => {
    // esbuild may rename the constant (`TABLE_VERT_ON2`) when another module's name collides.
    const values = (js: string) =>
      new Set([...js.matchAll(/TABLE_VERT_ON\d* = (true|false)/g)].map((m) => m[1]));
    expect(values(await bundlePage())).toEqual(new Set(['false']));
    expect(values(await bundlePage({ tableVert: true }))).toEqual(new Set(['true']));
  }, 120_000);
});
