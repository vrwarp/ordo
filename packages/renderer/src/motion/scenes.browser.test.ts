import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { findChromium } from '../../../../tools/find-chromium.ts';
import { MOTION_SCENES } from './scenes.ts';
import type { checkScenes, SceneCheck } from './scenes.page.test-util.ts';

/**
 * Every scene of the picker's list, drawn in headless Chromium by the engine the screens use (design/31): it draws,
 * it is dark enough for words, the same moment is the same picture whatever was drawn before, a minute later it has
 * moved, and its thumbnail shows it.
 */

const here = dirname(fileURLToPath(import.meta.url));
const root = resolve(here, '../../../..');

type Esbuild = { build(o: Record<string, unknown>): Promise<{ outputFiles: { text: string }[] }> };

/** esbuild is not a dependency of this package; vite (apps/output) depends on it, so resolve it through vite. */
async function loadEsbuild(): Promise<Esbuild> {
  const fromOutput = createRequire(join(root, 'apps/output/package.json'));
  return (await import(createRequire(fromOutput.resolve('vite')).resolve('esbuild'))) as Esbuild;
}

const executablePath = await findChromium();
/** Pages at a time, each with its share of the list. */
const PAGES = 2;

describe.skipIf(!executablePath)('the generated scenes in headless Chromium', () => {
  let rows: SceneCheck[] = [];
  let closeAll = async () => {};

  beforeAll(async () => {
    const built = await (await loadEsbuild()).build({
      entryPoints: [join(here, 'scenes.page.test-util.ts')],
      bundle: true,
      write: false,
      format: 'iife',
      target: 'es2022',
      absWorkingDir: root,
      logLevel: 'silent',
    });
    const file = readFileSync(join(root, 'apps/operator/src/assets/generated-scenes.webp'));
    const sheet = `data:image/webp;base64,${file.toString('base64')}`;
    const { chromium } = await import('@playwright/test');
    const browser = await chromium.launch({
      headless: true,
      executablePath,
      args: ['--use-angle=swiftshader', '--enable-unsafe-swiftshader', '--ignore-gpu-blocklist'],
    });
    closeAll = () => browser.close();
    const run = async (from: number) => {
      const page = await browser.newPage();
      await page.setContent('<!doctype html><html><body></body></html>');
      await page.addScriptTag({ content: built.outputFiles[0]!.text });
      type Run = { __checkScenes: typeof checkScenes };
      return page.evaluate(
        ([f, n, s]) => (window as unknown as Run).__checkScenes(f as number, n as number, s as string),
        [from, PAGES, sheet] as const,
      );
    };
    rows = (await Promise.all(Array.from({ length: PAGES }, (_, i) => run(i)))).flat();
  }, 180_000);
  afterAll(() => closeAll());

  it('draws every one', () => {
    expect(rows.map((r) => r.name).sort()).toEqual(MOTION_SCENES.map((s) => s.name).sort());
    expect(rows.filter((r) => r.state !== 'drawn')).toEqual([]);
  });

  it('is a picture, and dark enough for white words over it', () => {
    const mean = rows.map((r) => r.mean);
    console.log(
      `generated scenes: average luminance ${Math.min(...mean).toFixed(3)} to ${Math.max(...mean).toFixed(3)}, ` +
        `moved in a minute ${Math.min(...rows.map((r) => r.moved)).toFixed(2)} levels at least, ` +
        `thumbnails off by ${Math.max(...rows.map((r) => r.thumb)).toFixed(2)} levels at most`,
    );
    expect(rows.filter((r) => r.max < 0.1).map((r) => r.name)).toEqual([]);
    expect(rows.filter((r) => r.mean > 0.4).map((r) => `${r.name} ${r.mean}`)).toEqual([]);
  });

  it('is a function of its recipe and the time, and moves', () => {
    expect(rows.filter((r) => r.again > 0).map((r) => `${r.name} ${r.again}`)).toEqual([]);
    expect(rows.filter((r) => r.moved < 0.3).map((r) => `${r.name} ${r.moved}`)).toEqual([]);
  });

  it('is what its thumbnail shows (else: pnpm --filter @ordo/renderer thumbs:generated)', () => {
    expect(rows.filter((r) => r.thumb > 4).map((r) => `${r.name} ${r.thumb}`)).toEqual([]);
  });
});
