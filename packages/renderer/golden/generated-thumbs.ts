/**
 * Draws the thumbnails of the generated backgrounds (design/31) for the operator: one sheet of every scene's still in
 * the list's order for the picker, and one of every layer's options in the catalogue's order for the mixer. Run it
 * after a change of `src/motion` that changes a still, the list or the catalogue, for all sheets or those named.
 * `src/motion/scenes.browser.test.ts` fails when a scene's thumbnail no longer shows it.
 *
 *   pnpm --filter @ordo/renderer thumbs:generated [scenes light shade ...]
 */
import { writeFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { join, resolve } from 'node:path';
import { chromium } from '@playwright/test';
import { findChromium } from '../../../tools/find-chromium.ts';
import { MOTION_CATALOG, type MotionLayer } from '../src/motion/catalog.ts';
import type { drawOptions } from '../src/motion/options.page.test-util.ts';
import type { drawSheet } from '../src/motion/scenes.page.test-util.ts';

const root = resolve(import.meta.dirname, '../../..');
const fromOutput = createRequire(join(root, 'apps/output/package.json'));
const esbuild = (await import(createRequire(fromOutput.resolve('vite')).resolve('esbuild'))) as {
  build(o: Record<string, unknown>): Promise<{ outputFiles: { text: string }[] }>;
};
const built = await esbuild.build({
  entryPoints: [join(root, 'packages/renderer/src/motion/scenes.page.test-util.ts')],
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
  /** One page a sheet, so that they are drawn side by side. The blends and the ways a symbol appears are lists of names. */
  const draw = async (name: string) => {
    const page = await browser.newPage();
    await page.setContent('<!doctype html><html><body></body></html>');
    await page.addScriptTag({ content: built.outputFiles[0]!.text });
    type Page = { __drawSheet: typeof drawSheet; __drawOptions: typeof drawOptions };
    const url = await page.evaluate(
      (n) =>
        n === 'scenes'
          ? (window as unknown as Page).__drawSheet(0.75)
          : (window as unknown as Page).__drawOptions(n as MotionLayer, 0.72),
      name,
    );
    const file = join(root, `apps/operator/src/assets/generated-${name}.webp`);
    const bytes = Buffer.from(url.slice(url.indexOf(',') + 1), 'base64');
    writeFileSync(file, bytes);
    console.log(`${file}: ${(bytes.length / 1024).toFixed(0)} KB`);
    await page.close();
  };
  const all = ['scenes', ...Object.keys(MOTION_CATALOG).filter((l) => l !== 'blend' && l !== 'symbolStyle')];
  const named = process.argv.slice(2).filter((a) => a !== '--');
  const unknown = named.filter((n) => !all.includes(n));
  if (unknown.length) throw new Error(`no such sheet: ${unknown.join(', ')} (${all.join(', ')})`);
  await Promise.all((named.length ? named : all).map(draw));
} finally {
  await browser.close();
}
