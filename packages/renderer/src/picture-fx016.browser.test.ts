import { createRequire } from 'node:module';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { findChromium } from '../../../tools/find-chromium.ts';
import type { Fx1Result } from './picture-fx016.page.test-util.ts';

/*
 * 0.16.0 FX1 (`SHADOW_SKIP_OPAQUE_ON`, injected): a picture's shadow is not drawn under its own opaque pixels. A
 * full-frame and an inset opaque picture with a shadow, prepared as the outputs prepare it, at 1x and 2x: the frames with
 * the switch on and off are byte-identical and the layer draws are clipped (on only); a picture with transparent
 * pixels, a translucent one, a masked one and a soft-edged one are never clipped.
 */

const here = dirname(fileURLToPath(import.meta.url));
const root = resolve(here, '../../..');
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

async function page<T>(run: string): Promise<T> {
  const esbuild = await loadEsbuild();
  const built = await esbuild.build({
    entryPoints: [join(here, 'picture-fx016.page.test-util.ts')],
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
    const p = await browser.newPage();
    const errors: string[] = [];
    p.on('pageerror', (e) => errors.push(e.message));
    await p.setContent('<!doctype html><html><body></body></html>');
    await p.addScriptTag({ content: built.outputFiles[0]!.text });
    const out = await p.evaluate((fn) => (window as unknown as Record<string, () => unknown>)[fn]!(), run);
    expect(errors).toEqual([]);
    return out as T;
  } finally {
    await browser.close();
  }
}

describe.skipIf(!executablePath)('FX1: a picture’s shadow skipped under its opaque pixels', () => {
  it('draws the same frames, clipping only opaque, untouched pictures', async () => {
    const results = await page<Fx1Result[]>('__fx1');
    for (const r of results) console.log(`FX1 ${r.name}: ${JSON.stringify(r)}`);
    const by = Object.fromEntries(results.map((r) => [r.name, r]));
    for (const n of ['full frame 1x', 'full frame 2x', 'inset 1x', 'inset 2x']) {
      expect(by[n]!.same, `${n}: ${by[n]!.differing} bytes differ`).toBe(true);
      expect(by[n]!.skipsOn, n).toBeGreaterThan(0);
      expect(by[n]!.skipsOff, n).toBe(0);
    }
    for (const n of ['transparent pixels', 'half opacity', 'ellipse mask', 'soft edge']) {
      expect(by[n]!.skipsOn, n).toBe(0);
      expect(by[n]!.same, n).toBe(true);
    }
  }, 120_000);
});
