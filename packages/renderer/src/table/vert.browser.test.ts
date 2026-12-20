import { createRequire } from 'node:module';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { findChromium } from '../../../../tools/find-chromium.ts';
import type { VertInk } from './vert.page.test-util.ts';

/**
 * 0.16.0 HD-2 in headless Chromium: a turned table cell's glyphs run DOWN the cell for `vert` (the line's start at the
 * top) and UP for `vert270` (its start at the bottom), the line running along the cell's height, where a plain cell's
 * runs across. TABLE_VERT_ON is bundled on for the page only (the product constant is untouched). Skipped without
 * Chromium.
 */
const here = dirname(fileURLToPath(import.meta.url));
const root = resolve(here, '../../../..');

type Esbuild = {
  build(o: Record<string, unknown>): Promise<{ outputFiles: { text: string }[] }>;
};
async function loadEsbuild(): Promise<Esbuild> {
  const name = 'esbuild';
  try {
    return (await import(name)) as Esbuild;
  } catch {
    const fromOutput = createRequire(join(root, 'apps/output/package.json'));
    return (await import(createRequire(fromOutput.resolve('vite')).resolve(name))) as Esbuild;
  }
}

const executablePath = await findChromium();

describe.skipIf(!executablePath)('turned table cells in headless Chromium (HD-2)', () => {
  it('vert runs top to bottom, vert270 bottom to top, both along the cell', async () => {
    const esbuild = await loadEsbuild();
    const built = await esbuild.build({
      entryPoints: [join(here, 'vert.page.test-util.ts')],
      bundle: true,
      write: false,
      format: 'iife',
      target: 'es2022',
      absWorkingDir: root,
      logLevel: 'silent',
      plugins: [
        {
          name: 'table-vert-on',
          setup(b: {
            onResolve(o: { filter: RegExp }, f: (a: { path: string }) => unknown): void;
            onLoad(o: { filter: RegExp; namespace: string }, f: () => unknown): void;
          }) {
            b.onResolve({ filter: /tableVert(\.ts)?$/ }, (a) => ({ path: a.path, namespace: 'vert-on' }));
            b.onLoad({ filter: /.*/, namespace: 'vert-on' }, () => ({
              contents: 'export const TABLE_VERT_ON = true;',
              loader: 'ts',
            }));
          },
        },
      ],
    });
    const { chromium } = await import('@playwright/test');
    const browser = await chromium.launch({ headless: true, executablePath });
    let ink: VertInk[];
    try {
      const page = await browser.newPage();
      const errors: string[] = [];
      page.on('pageerror', (e) => errors.push(e.message));
      await page.setContent('<!doctype html><html><body></body></html>');
      await page.addScriptTag({ content: built.outputFiles[0]!.text });
      ink = await page.evaluate(() => (window as unknown as { __vert: () => VertInk[] }).__vert());
      expect(errors).toEqual([]);
    } finally {
      await browser.close();
    }
    console.log(JSON.stringify(ink));
    const [flat, down, up] = ink as [VertInk, VertInk, VertInk];
    // A plain cell's line runs across (and wraps in 100 px); turned, the one line runs along the 300 px cell.
    expect(down.inkH).toBeGreaterThan(2 * down.inkW);
    expect(up.inkH).toBeGreaterThan(2 * up.inkW);
    expect(down.inkH).toBeGreaterThan(flat.inkH);
    // The heavy blocks start the line: at the top for vert, at the bottom for vert270.
    expect(down.centroidDy).toBeLessThan(-20);
    expect(up.centroidDy).toBeGreaterThan(20);
  }, 120_000);
});
