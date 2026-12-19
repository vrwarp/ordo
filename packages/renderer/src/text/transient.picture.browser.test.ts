import { existsSync, readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { findChromium } from '../../../../tools/find-chromium.ts';
import type { TransientResult } from './transient.picture.page.test-util.ts';

/*
 * C2 track M (M-12): a B2 composite of three bent titles at 3840, GOne to as the output draws it, copies its pictures
 * from the job's holder (`TransientPictures`) pixel for pixel as it copies them from the shared sprite cache: the
 * holder changes where a picture is kept, never what is drawn. Skipped when no Chromium or no Liberation Sans is found
 * (CI has both).
 */

const here = dirname(fileURLToPath(import.meta.url));
const root = resolve(here, '../../../..');
const FONT = '/usr/share/fonts/truetype/liberation/LiberationSans-Regular.ttf';

type Esbuild = { build(o: Record<string, unknown>): Promise<{ outputFiles: { text: string }[] }> };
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

describe.skipIf(!executablePath || !existsSync(FONT))(
  'a composite GO copying transient pictures (C2 track M, M-12)',
  () => {
    it('draws byte for byte what the cached-picture draw does; the holder held all three, the cache none', async () => {
      const esbuild = await loadEsbuild();
      const built = await esbuild.build({
        entryPoints: [join(here, 'transient.picture.page.test-util.ts')],
        bundle: true,
        write: false,
        format: 'iife',
        target: 'es2022',
        absWorkingDir: root,
        logLevel: 'silent',
      });
      const { chromium } = await import('@playwright/test');
      const browser = await chromium.launch({ headless: true, executablePath });
      try {
        const page = await browser.newPage();
        const errors: string[] = [];
        page.on('pageerror', (e) => errors.push(e.message));
        await page.setContent('<!doctype html><html><body></body></html>');
        await page.addScriptTag({ content: built.outputFiles[0]!.text });
        const r = await page.evaluate(
          (font) =>
            (
              window as unknown as { __transientPictures: (f: string) => Promise<TransientResult> }
            ).__transientPictures(font),
          readFileSync(FONT).toString('base64'),
        );
        expect(errors).toEqual([]);
        expect(r.madeCache).toBe(3);
        expect(r.madeHolder).toBe(3);
        expect(r.held).toBe(3);
        expect(r.cachedAfterHolder).toBe(0);
        expect(r.inked).toBeGreaterThan(100_000);
        expect(r.differ).toBe(0);
      } finally {
        await browser.close();
      }
    }, 180_000);
  },
);
