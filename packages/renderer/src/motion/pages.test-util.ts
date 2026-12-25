import { createRequire } from 'node:module';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import type { Page } from '@playwright/test';
import { findChromium } from '../../../../tools/find-chromium.ts';

/**
 * Headless Chromium with a software WebGL and pages that hold one of the `*.page.test-util.ts` here, for the browser
 * tests of the generated backgrounds. Only they load it.
 */

const here = dirname(fileURLToPath(import.meta.url));
export const ROOT = resolve(here, '../../../..');

type Esbuild = { build(o: Record<string, unknown>): Promise<{ outputFiles: { text: string }[] }> };

/** esbuild is not a dependency of this package; vite (apps/output) depends on it, so resolve it through vite. */
async function loadEsbuild(): Promise<Esbuild> {
  const fromOutput = createRequire(join(ROOT, 'apps/output/package.json'));
  return (await import(createRequire(fromOutput.resolve('vite')).resolve('esbuild'))) as Esbuild;
}

const executablePath = await findChromium();
export const canOpenPages = !!executablePath;

export async function openPages(
  file = 'scenes.page.test-util.ts',
): Promise<{ page(): Promise<Page>; close(): Promise<void> }> {
  const built = await (await loadEsbuild()).build({
    entryPoints: [join(here, file)],
    bundle: true,
    write: false,
    format: 'iife',
    target: 'es2022',
    absWorkingDir: ROOT,
    logLevel: 'silent',
  });
  const { chromium } = await import('@playwright/test');
  const browser = await chromium.launch({
    headless: true,
    executablePath,
    args: ['--use-angle=swiftshader', '--enable-unsafe-swiftshader', '--ignore-gpu-blocklist'],
  });
  return {
    async page() {
      const page = await browser.newPage();
      await page.setContent('<!doctype html><html><body></body></html>');
      await page.addScriptTag({ content: built.outputFiles[0]!.text });
      return page;
    },
    close: () => browser.close(),
  };
}
