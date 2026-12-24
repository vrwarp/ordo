import { existsSync, readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { TEXT_WARPS, type TextWarpPreset } from '@ordo/domain';
import { beforeAll, describe, expect, it } from 'vitest';
import { findChromium } from '../../../../tools/find-chromium.ts';
import { warpArcs } from '../geom/textwarp.ts';
import type { PictureCase, PictureResult, VariantResult } from './warp.picture.page.test-util.ts';

/*
 * WordArt pictures (deepen round 2, `text/warp.ts` "Pictures"): every one of the 40 warps, plain and with an outline,
 * a shadow, a glow and a gradient fill, at 1920 and 3840, upright and turned, and a box partly off the canvas, drawn in
 * headless Chromium: directly, through the picture the second draw makes, from it again, and directly on a canvas the
 * size of the picture under its translation. The property the finite reach must hold (`paintedBounds`): not one pixel
 * the direct draw inks lies outside the picture, and the copies are, pixel for pixel, the direct draw of the picture.
 * Skipped when no Chromium or no Liberation Sans is found (CI has both).
 *
 * Measured: Skia's anti-aliased clips are not invariant under a whole-pixel translation of the canvas (drawn directly
 * at another place, a slice seam can open or close a pixel), so a copy can differ from the direct draw at the
 * object's place by a few seam pixels (at most 52 of 300k inked here). `SEAM_SHARE` bounds that share.
 */

const here = dirname(fileURLToPath(import.meta.url));
const root = resolve(here, '../../../..');
const FONT = '/usr/share/fonts/truetype/liberation/LiberationSans-Regular.ttf';
/** The share of inked pixels a copy may differ in from the direct draw at its place by more than a quarter (seams). */
const SEAM_SHARE = 0.001;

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
const names = [...TEXT_WARPS].sort() as TextWarpPreset[];
const cases: { name: string; c: PictureCase }[] = [];
for (const preset of names)
  for (const effects of [false, true])
    for (const scale of [1, 2]) {
      const rotation = effects && scale === 1 ? 12 : 0;
      cases.push({
        name: `${preset}${effects ? ' effects' : ''} @${scale}${rotation ? ' turned' : ''}`,
        c: {
          preset,
          text: 'WordArt Agy',
          sizePx: 64,
          box: { x: 60, y: 50, w: 560, h: 220, rotation },
          scale,
          canvas: { w: 700 * scale, h: 340 * scale },
          effects,
        },
      });
    }
// A box partly off the canvas: the picture is cut to the canvas as the draw is.
for (const preset of ['textWave1', 'textArchUp', 'textInflate'] as TextWarpPreset[])
  cases.push({
    name: `${preset} past the edge`,
    c: {
      preset,
      text: 'WordArt Agy',
      sizePx: 64,
      box: { x: -120, y: -40, w: 560, h: 220 },
      scale: 1,
      canvas: { w: 500, h: 240 },
      effects: true,
    },
  });

let results: Map<string, PictureResult>;
/** C3 X2b (spec-X test 9): a picture drawn in slices never serves a draw from outlines. */
const variantCase: PictureCase = {
  preset: 'textWave1',
  text: 'WordArt Agy',
  sizePx: 64,
  box: { x: 60, y: 50, w: 560, h: 220 },
  scale: 1,
  canvas: { w: 700, h: 340 },
  effects: true,
};
let variantResult: VariantResult;
/**
 * Judge-pilot fix 1 (0.16.0, fx-combos p12 / bt3-inflate-outline): glyphs drawn from their outlines (`WARP_OUTLINE_ON`
 * injected) with a thick outline alone (8 px, a stroked path; no shadow or glow, whose blur would cover it), an envelope, a wave
 * and a path, at 1920 and 3840.
 */
const outlineCases: { name: string; c: PictureCase }[] = [];
for (const preset of ['textWave1', 'textInflate', 'textArchUp'] as TextWarpPreset[])
  for (const scale of [1, 2])
    outlineCases.push({
      name: `${preset} outlines, 8 px outline @${scale}`,
      c: {
        preset,
        text: 'WordArt Agy',
        sizePx: 64,
        box: { x: 60, y: 50, w: 560, h: 220 },
        scale,
        canvas: { w: 700 * scale, h: 340 * scale },
        outlineWidth: 8,
      },
    });
// Judge-pilot fix 1, p12: letter spacing (+12 px). Chromium's `letterSpacing` reads '' after a `save()` while it still
// measures with it, so a draw that read it back took the spaced glyphs for ligatures and drew them in slices, which the
// picture's bounds (whose context reads it back) did not hold.
for (const preset of ['textWave1', 'textInflate'] as TextWarpPreset[])
  for (const scale of [1, 2])
    outlineCases.push({
      name: `${preset} outlines, 8 px outline, +12 spacing @${scale}`,
      c: {
        preset,
        text: 'WordArt Agy',
        sizePx: 64,
        box: { x: 60, y: 50, w: 560, h: 220 },
        scale,
        canvas: { w: 700 * scale, h: 340 * scale },
        outlineWidth: 8,
        spacing: 12,
      },
    });
let outlineResults: Map<string, PictureResult>;

describe.skipIf(!executablePath || !existsSync(FONT))('WordArt drawn through its picture', () => {
  beforeAll(async () => {
    const esbuild = await loadEsbuild();
    const built = await esbuild.build({
      entryPoints: [join(here, 'warp.picture.page.test-util.ts')],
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
      const out = await page.evaluate(
        ([font, cs]) =>
          (
            window as unknown as {
              __warpPictures: (f: string, c: PictureCase[]) => Promise<PictureResult[]>;
            }
          ).__warpPictures(font, cs),
        [readFileSync(FONT).toString('base64'), cases.map((x) => x.c)] as const,
      );
      variantResult = await page.evaluate(
        ([font, c]) =>
          (
            window as unknown as { __warpVariant: (f: string, c: PictureCase) => Promise<VariantResult> }
          ).__warpVariant(font, c),
        [readFileSync(FONT).toString('base64'), variantCase] as const,
      );
      const outlined = await page.evaluate(
        ([font, cs]) =>
          (
            window as unknown as {
              __warpOutlinePictures: (f: string, c: PictureCase[]) => Promise<PictureResult[]>;
            }
          ).__warpOutlinePictures(font, cs),
        [readFileSync(FONT).toString('base64'), outlineCases.map((x) => x.c)] as const,
      );
      expect(errors).toEqual([]);
      results = new Map(cases.map((x, i) => [x.name, out[i]!]));
      outlineResults = new Map(outlineCases.map((x, i) => [x.name, outlined[i]!]));
    } finally {
      await browser.close();
    }
  }, 180_000);

  it('makes a picture for every bent warp (an affine one draws as plain text does) and copies it after', () => {
    for (const { name, c } of cases) {
      const affine = warpArcs(c.preset, c.box.w, c.box.h)?.mode === 'affine';
      expect(results.get(name)!.made, name).toBe(affine ? 0 : 1);
      // A canvas moved by whole pixels (a tight sprite, the prepare step's context) finds the same picture.
      expect(results.get(name)!.shifted, name).toBe(0);
    }
  });

  it('never cuts ink: every pixel the direct draw inks lies in the picture and in the object reach (all 40 warps, effects, turned, cut)', () => {
    for (const { name } of cases) {
      const r = results.get(name)!;
      expect(r.inked, name).toBeGreaterThan(0);
      expect(r.cut, name).toBe(0);
      // The object's reach (an output's tight sprite, the B2 split) holds its ink too: finite, not the whole frame.
      expect(r.finite, name).toBe(true);
      expect(r.outsideReach, name).toBe(0);
    }
  });

  it('copies the direct draw of the picture exactly, and the direct draw at its place but for a few seam pixels', () => {
    let share = 0;
    for (const { name } of cases) {
      const r = results.get(name)!;
      expect(r.second, name).toBe(0);
      expect(r.third, name).toBe(0);
      share = Math.max(share, r.moved / r.inked);
      expect(r.moved / r.inked, name).toBeLessThanOrEqual(SEAM_SHARE);
    }
    console.log(`warp pictures: largest share of seam pixels moved ${share.toFixed(5)}`);
  });

  it('C3 X2b: a picture drawn in slices is never copied for a draw from outlines (the painter variant in the key)', () => {
    const r = variantResult;
    console.log(`C3 X2b picture variant: ${JSON.stringify(r)}`);
    // The two ways of drawing do differ (else this proves nothing).
    expect(r.slicedVsOutlined).toBeGreaterThan(100);
    expect(r.madeSliced).toBe(1);
    // Once the outlines settle, the object has a picture of its own, and what is drawn is the outline draw.
    expect(r.madeOutlined).toBe(1);
    expect(r.lastVsOutlined / r.inked).toBeLessThanOrEqual(SEAM_SHARE);
  });

  it('judge-pilot fix 1: drawn from glyph outlines, a thick bent outline is never cut by the picture or the reach', () => {
    for (const { name } of outlineCases) {
      const r = outlineResults.get(name)!;
      console.log(`outline picture ${name}: ${JSON.stringify(r)}`);
      expect(r.made, name).toBe(1);
      expect(r.inked, name).toBeGreaterThan(0);
      expect(r.cut, name).toBe(0);
      expect(r.finite, name).toBe(true);
      expect(r.outsideReach, name).toBe(0);
      expect(r.second, name).toBe(0);
      expect(r.moved / r.inked, name).toBeLessThanOrEqual(SEAM_SHARE);
    }
  });
});
