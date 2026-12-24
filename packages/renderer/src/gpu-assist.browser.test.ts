import { createRequire } from 'node:module';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { findChromium } from '../../../tools/find-chromium.ts';
import type { CopyCase, FenceRun } from './gpu-assist.page.test-util.ts';

/**
 * close-016 leak in headless Chromium with the suite's GPU switches (SwiftShader, as e2e/chromiumargs.ts `GPU_ARGS`
 * under CHROMIUM_KEEP_GL_SWITCHES=1, the local e2e command): a GPU copy (gpu-upload.ts) draws the very pixels of its
 * memory bitmap (translucent ones included) at 1920, 3840 and an odd size; and a GPU canvas drawing a 1920x1080
 * crossfade as fast as it can, held by the fence (gpu-fence.ts), is never far ahead of its GPU (a one-pixel
 * `getImageData` after 3 s waits under a second; measured unfenced on this machine: many seconds, printed). Skipped
 * when no Chromium is found; a failure under CI (tools/find-chromium.ts).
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

/** e2e/chromiumargs.ts GPU_ARGS (WebGL and Canvas 2D on SwiftShader's GPU process). */
const GPU_ARGS = [
  '--enable-unsafe-webgpu',
  '--use-angle=swiftshader',
  '--use-vulkan=swiftshader',
  '--enable-features=Vulkan',
];

const executablePath = await findChromium();

async function onPage<T>(run: (page: import('@playwright/test').Page) => Promise<T>): Promise<T> {
  const esbuild = await loadEsbuild();
  const built = await esbuild.build({
    entryPoints: [join(here, 'gpu-assist.page.test-util.ts')],
    bundle: true,
    write: false,
    format: 'iife',
    target: 'es2022',
    absWorkingDir: root,
    logLevel: 'silent',
  });
  const { chromium } = await import('@playwright/test');
  const browser = await chromium.launch({
    headless: true,
    executablePath,
    args: GPU_ARGS,
    env: { ...process.env, CHROMIUM_KEEP_GL_SWITCHES: '1' },
  });
  try {
    const page = await browser.newPage();
    const errors: string[] = [];
    page.on('pageerror', (e) => errors.push(e.message));
    await page.setContent('<!doctype html><html><body></body></html>');
    await page.addScriptTag({ content: built.outputFiles[0]!.text });
    const out = await run(page);
    expect(errors).toEqual([]);
    return out;
  } finally {
    await browser.close();
  }
}

describe.skipIf(!executablePath)('the GPU assist of the Canvas 2D compositor in headless Chromium', () => {
  it('a GPU copy draws exactly the pixels of its memory bitmap', async () => {
    type Run = { __copies: () => Promise<CopyCase[]> };
    const cases = await onPage((p) => p.evaluate(() => (window as unknown as Run).__copies()));
    for (const c of cases)
      console.log(
        `gpu copy ${c.w}x${c.h}: made ${c.made}, ${c.differing} bytes differ (max ${c.maxDiff}, alpha ${c.alphaDiffering}, ` +
          `upside down ${c.flippedDiffering}), ${c.translucent} translucent px`,
      );
    for (const c of cases) {
      expect(c.made, `${c.w}x${c.h}: copied`).toBe(true);
      expect(c.translucent, `${c.w}x${c.h}: has translucent pixels`).toBeGreaterThan(0);
      expect(c.differing, `${c.w}x${c.h}: bytes that differ`).toBe(0);
    }
  }, 120_000);

  it('the fence keeps a GPU canvas drawn as fast as it can within a second of its GPU', async () => {
    type Run = { __fence: (ms: number, fenced: boolean) => Promise<FenceRun> };
    const fenced = await onPage((p) => p.evaluate(() => (window as unknown as Run).__fence(3000, true)));
    const bare = await onPage((p) => p.evaluate(() => (window as unknown as Run).__fence(1000, false)));
    console.log(
      `fence: fenced 3 s: ${fenced.drawn} drawn, ${fenced.held} turns held, behind ${fenced.behindMs.toFixed(0)} ms; ` +
        `unfenced 1 s: ${bare.drawn} drawn, behind ${bare.behindMs.toFixed(0)} ms (report only)`,
    );
    expect(fenced.made).toBe(true);
    expect(fenced.alive).toBe(true);
    expect(fenced.busyAfterMark).toBe(true);
    expect(fenced.drawn).toBeGreaterThan(5);
    expect(fenced.held).toBeGreaterThan(0);
    expect(fenced.behindMs).toBeLessThan(1000);
  }, 180_000);
});
