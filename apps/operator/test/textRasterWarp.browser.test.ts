import { existsSync, readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { beforeAll, describe, expect, it } from 'vitest';
import { findChromium } from '../../../tools/find-chromium.ts';
import type { RasterCase, RasterResult } from './textRasterWarp.page.test-util.ts';

/*
 * 0.16.0 BT2 acceptance in the editor (deepen round 1): the editor's text raster (textRaster.ts, SlideCanvas.tsx
 * `textCanvas`) holds everything the renderer draws for a bent text, the Boxed look's box included (`WARP_BOX_ON`
 * injected through `makeWarpPainter({ box })`), at screen densities 1 and 2. Before, the raster reached only
 * `TEXT_MARGIN` (80 px) past the object box, so a box grown to the warped ink was cut there (the fx-combos harness's
 * editor-host flags on Boxed x bend). Flat text keeps the 80 px margins. Headless Chromium (tools/find-chromium.ts),
 * Liberation Sans: skipped when either is missing, a failure under CI.
 */

const here = dirname(fileURLToPath(import.meta.url));
const root = resolve(here, '../../..');
const FONT = '/usr/share/fonts/truetype/liberation/LiberationSans-Regular.ttf';

type Esbuild = { build(o: Record<string, unknown>): Promise<{ outputFiles: { text: string }[] }> };
async function loadEsbuild(): Promise<Esbuild> {
  const name = 'esbuild';
  try {
    return (await import(name)) as Esbuild;
  } catch {
    const fromOperator = createRequire(join(root, 'apps/operator/package.json'));
    return (await import(createRequire(fromOperator.resolve('vite')).resolve(name))) as Esbuild;
  }
}

const executablePath = await findChromium();
// The harness's bt2-arch-rounded case (1600 x 185 box, 96 px) and its envelope twin, plus a circle (a path warp whose
// box is far larger than the object box) and flat Boxed text.
const base = { w: 1600, h: 185, sizePx: 96 } as const;
const cases: Record<string, RasterCase> = {};
for (const screen of [1, 2]) {
  for (const preset of ['textArchUp', 'textInflate', 'textCircle'] as const) {
    cases[`${preset} boxed on @${screen}`] = { ...base, preset, boxed: 16, screen, sw: { box: true } };
    cases[`${preset} boxed off @${screen}`] = { ...base, preset, boxed: 16, screen, sw: { box: false } };
    cases[`${preset} plain @${screen}`] = { ...base, preset, screen, sw: { box: true } };
    cases[`${preset} plain off @${screen}`] = { ...base, preset, screen, sw: { box: false } };
  }
  cases[`flat boxed @${screen}`] = { ...base, boxed: 16, screen, sw: { box: true } };
  cases[`flat boxed off @${screen}`] = { ...base, boxed: 16, screen, sw: { box: false } };
}

let results: Record<string, RasterResult>;

describe.skipIf(!executablePath || !existsSync(FONT))('editor text raster: bent text is never cut', () => {
  beforeAll(async () => {
    const esbuild = await loadEsbuild();
    const built = await esbuild.build({
      entryPoints: [join(here, 'textRasterWarp.page.test-util.ts')],
      bundle: true,
      write: false,
      format: 'iife',
      target: 'es2022',
      absWorkingDir: root,
      logLevel: 'silent',
    });
    const { chromium } = await import('@playwright/test');
    const browser = await chromium.launch({ headless: true, executablePath });
    results = {};
    try {
      // A fresh page per switch setting: a bent text's picture is kept by what the object draws (the build's switches),
      // not by the injected painter, so a page draws each object with one setting only.
      for (const on of [true, false]) {
        const keys = Object.keys(cases).filter((k) => cases[k]!.sw.box === on);
        const page = await browser.newPage();
        const errors: string[] = [];
        page.on('pageerror', (e) => errors.push(e.message));
        await page.setContent('<!doctype html><html><body></body></html>');
        await page.addScriptTag({ content: built.outputFiles[0]!.text });
        const out = await page.evaluate(
          ([font, cs]) =>
            (
              window as unknown as { __raster: (f: string, c: RasterCase[]) => Promise<RasterResult[]> }
            ).__raster(font, cs),
          [readFileSync(FONT).toString('base64'), keys.map((k) => cases[k]!)] as const,
        );
        expect(errors).toEqual([]);
        keys.forEach((k, i) => {
          results[k] = out[i]!;
        });
        await page.close();
      }
    } finally {
      await browser.close();
    }
  }, 180_000);

  it('holds every pixel the renderer draws, bent or flat, Boxed or not, at densities 1 and 2', () => {
    const lost = Object.fromEntries(Object.entries(results).map(([k, r]) => [k, r.lost]));
    for (const [k, r] of Object.entries(results)) {
      console.log(`raster ${k}: ink ${r.ink} lost ${r.lost} margins ${JSON.stringify(r.margins)}`);
      expect(r.ink, k).toBeGreaterThan(1000);
    }
    expect(lost).toEqual(Object.fromEntries(Object.keys(results).map((k) => [k, 0])));
  });

  it('keeps the 80 px margins for flat text', () => {
    for (const screen of [1, 2])
      for (const k of [`flat boxed @${screen}`, `flat boxed off @${screen}`])
        expect(results[k]!.margins, k).toEqual({ l: 80, t: 80, r: 80, b: 80 });
  });
});
