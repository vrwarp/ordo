import { createRequire } from 'node:module';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import type { CaseResult } from './effect-warm.page.test-util.ts';
import { findChromium } from '../../../tools/find-chromium.ts';

/**
 * Headless check of picture effects made ahead (d2-MEM item 3, `effect-warm.ts`): bundles
 * effect-warm.page.test-util.ts, runs it in headless Chromium and expects every check to hold: with the steps run, the
 * draw makes no effect layer and draws the very pixels of a draw without them (full frame and a tight sprite, at 1920
 * and 3840, flipped, turned, translucent, reflected); off, no step. Skipped when no Chromium is found.
 */

const here = dirname(fileURLToPath(import.meta.url));
const root = resolve(here, '../../..');

type Esbuild = {
  build(o: Record<string, unknown>): Promise<{ outputFiles: { text: string }[] }>;
};

/** esbuild is not a dependency of this package; vite (apps/output) depends on it, so resolve it through vite. */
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

describe.skipIf(!executablePath)('picture effects made ahead in headless Chromium', () => {
  it('a draw after the steps makes no layer and draws the same pixels', async () => {
    const esbuild = await loadEsbuild();
    const built = await esbuild.build({
      entryPoints: [join(here, 'effect-warm.page.test-util.ts')],
      bundle: true,
      write: false,
      format: 'iife',
      target: 'es2022',
      absWorkingDir: root,
      logLevel: 'silent',
    });
    const { chromium } = await import('@playwright/test');
    const browser = await chromium.launch({ headless: true, executablePath });
    let results: CaseResult[];
    try {
      const page = await browser.newPage();
      const errors: string[] = [];
      page.on('pageerror', (e) => errors.push(e.message));
      await page.setContent('<!doctype html><html><body></body></html>');
      await page.addScriptTag({ content: built.outputFiles[0]!.text });
      type Run = { __effectWarm: () => CaseResult[] };
      results = await page.evaluate(() => (window as unknown as Run).__effectWarm());
      expect(errors).toEqual([]);
    } finally {
      await browser.close();
    }
    expect(results.length).toBe(10);
    const failed = results.flatMap((r) =>
      r.checks.filter((c) => !c.ok).map((c) => `${r.name}: ${c.what} (${c.detail})`),
    );
    expect(failed).toEqual([]);
  }, 120_000);
});
