/**
 * Draws the thumbnails of the countdown timers (design/38) for the operator's gallery: one sheet, in the list's order,
 * each timer some way into five minutes. Run it after a change of `src/countdown` that changes how one looks, or of the
 * list.
 *
 *   pnpm --filter @ordo/renderer thumbs:countdown
 */
import { writeFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { join, resolve } from 'node:path';
import { chromium } from '@playwright/test';
import { findChromium } from '../../../tools/find-chromium.ts';
import type { drawCountdownSheet } from '../src/countdown/sheet.page.test-util.ts';

const root = resolve(import.meta.dirname, '../../..');
const fromOutput = createRequire(join(root, 'apps/output/package.json'));
const esbuild = (await import(createRequire(fromOutput.resolve('vite')).resolve('esbuild'))) as {
  build(o: Record<string, unknown>): Promise<{ outputFiles: { text: string }[] }>;
};
const built = await esbuild.build({
  entryPoints: [join(root, 'packages/renderer/src/countdown/sheet.page.test-util.ts')],
  bundle: true,
  write: false,
  format: 'iife',
  target: 'es2022',
});
const executablePath = await findChromium({ system: true });
const browser = await chromium.launch({
  ...(executablePath ? { executablePath } : {}),
  args: ['--use-angle=swiftshader', '--enable-unsafe-swiftshader', '--ignore-gpu-blocklist'],
});
try {
  const page = await browser.newPage();
  await page.setContent('<!doctype html><html><body></body></html>');
  await page.addScriptTag({ content: built.outputFiles[0]!.text });
  const url = await page.evaluate(() =>
    (window as unknown as { __drawCountdownSheet: typeof drawCountdownSheet }).__drawCountdownSheet(0.8),
  );
  const file = join(root, 'apps/operator/src/assets/countdown-timers.webp');
  const bytes = Buffer.from(url.slice(url.indexOf(',') + 1), 'base64');
  writeFileSync(file, bytes);
  console.log(`${file}: ${(bytes.length / 1024).toFixed(0)} KB`);
} finally {
  await browser.close();
}
