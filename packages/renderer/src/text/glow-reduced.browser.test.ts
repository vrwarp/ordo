import { existsSync, readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { beforeAll, describe, expect, it } from 'vitest';
import { findChromium } from '../../../../tools/find-chromium.ts';
import type { GlowReducedCase, GlowReducedResult } from './glow-reduced.page.test-util.ts';

/*
 * Judge-40 check gochk-2 (GLOW_REDUCED_BLUR_ON, default on): the glow cast around an outlined letter (judge-40 B) is
 * blurred at 1/2 or 1/4 of the device resolution and enlarged (text/glowBlur.ts), so it costs less to draw. Measured in
 * headless Chromium, each case drawn with the switch injected off (the glow blurred at full resolution, as before) and
 * on: the enlargement is drawn (and no stroke is blurred at full resolution) where a glow's blur is 20 device px or
 * more, and the glow looks the same (`TOLERANCE`, over a dark and a white background: no blockiness, no shift, no halo
 * change); a glow cast from fills alone, or a small glow, draws the same pixels on and off. Flat, Slant Up, Inflate,
 * Arch Up, Wave; densities 1, 2 and 4; the device-pixel painter (table cells), a turned box, a translucent text. Skipped when no Chromium or no Liberation Sans is found (CI has both).
 */

const here = dirname(fileURLToPath(import.meta.url));
const root = resolve(here, '../../../..');
const FONT = '/usr/share/fonts/truetype/liberation/LiberationSans-Regular.ttf';
/**
 * How far the reduced glow may differ from the full-resolution one (0-255 a channel, composited on a dark and a white
 * background): measured 0.9 to 2.4 mean, 6 to 12 p99, 7 to 16 p999, 9 to 21 at most, alpha within 1.3 %, no shift at
 * a quarter px, for the cases here (headless Chromium); a blur reduced to below 10 px (1/2) or 16 px (1/4) measured
 * 12 to 21 p99 in the bench (scratchpad), past it. The p99 and p999 bounds are the worst cases measured, with no
 * headroom: measured on Playwright 1.63.0's Chromium 158.0.8127.36 (with the layout placed per translation: mean
 * 0.46-1.96, p99 3-12, p999 3-15, max 5-20; the p99 of 12 is 'flat r10 d2 o4 device px'). A browser update that
 * moves a case past them is a change of the blur to look at (Skia's blur, the enlargement's filter), not a bound to
 * raise.
 */
const TOLERANCE = { mean: 2.5, p99: 12, p999: 16, max: 24, alpha: 0.02, shift: 0.5 } as const;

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
const base = { w: 700, h: 260, text: 'Amazing grace\nhow sweet', sizePx: 64 } as const;
/** Reduced: the glow's blur (radius x scale) is 20 device px or more, and it is cast around an outline. */
const reduced: Record<string, GlowReducedCase> = {
  'flat r10 d2 o8': { ...base, scale: 2, outline: 8, glow: 10 },
  'flat r10 d2 o2': { ...base, scale: 2, outline: 2, glow: 10 },
  'flat r10 d2 o8 translucent': { ...base, scale: 2, outline: 8, outlineAlpha: 0.85, glow: 10 },
  'flat r20 d2 o8': { ...base, scale: 2, outline: 8, glow: 20 },
  'flat r20 d1 o4': { ...base, scale: 1, outline: 4, glow: 20 },
  'flat r16 d4 o4 (1/4)': { ...base, w: 400, h: 160, text: 'Grace', scale: 4, outline: 4, glow: 16 },
  'textSlantUp r10 d2 o8': { ...base, preset: 'textSlantUp', scale: 2, outline: 8, glow: 10 },
  'textInflate r10 d2 o4': { ...base, preset: 'textInflate', scale: 2, outline: 4, glow: 10 },
  'textArchUp r10 d2 o4': { ...base, preset: 'textArchUp', scale: 2, outline: 4, glow: 10 },
  'textWave1 r10 d2 o4': { ...base, preset: 'textWave1', scale: 2, outline: 4, glow: 10 },
  'flat r10 d2 o4 device px': { ...base, scale: 2, outline: 4, glow: 10, devicePixels: true },
  'flat r10 d2 o4 turned': { ...base, scale: 2, outline: 4, glow: 10, rotation: 12 },
  'flat r10 d2 o4 translucent text': { ...base, scale: 2, outline: 4, glow: 10, opacity: 0.6 },
};
/** Not reduced: the same pixels on and off. */
const same: Record<string, GlowReducedCase> = {
  'flat r10 d2 glow only': { ...base, scale: 2, outline: 0, glow: 10 },
  'textInflate r10 d2 glow only': { ...base, preset: 'textInflate', scale: 2, outline: 0, glow: 10 },
  'flat r10 d1 o8 (blur 10)': { ...base, scale: 1, outline: 8, glow: 10 },
  'flat r8 d2 o2 (blur 16)': { ...base, scale: 2, outline: 2, glow: 8 },
  'flat no glow o8': { ...base, scale: 2, outline: 8, glow: 0 },
};
const cases = { ...reduced, ...same };

let results: Record<string, GlowReducedResult>;

describe.skipIf(!executablePath || !existsSync(FONT))('judge-40 check gochk-2: the reduced glow blur', () => {
  beforeAll(async () => {
    const esbuild = await loadEsbuild();
    const built = await esbuild.build({
      entryPoints: [join(here, 'glow-reduced.page.test-util.ts')],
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
              __glowReduced: (f: string, c: GlowReducedCase[]) => Promise<GlowReducedResult[]>;
            }
          ).__glowReduced(font, cs),
        [readFileSync(FONT).toString('base64'), Object.values(cases)] as const,
      );
      expect(errors).toEqual([]);
      results = Object.fromEntries(Object.keys(cases).map((k, i) => [k, out[i]!]));
      for (const [k, r] of Object.entries(results))
        console.log(
          `gochk-2 ${k}: mean ${r.mean} p99 ${r.p99} p999 ${r.p999} max ${r.max} alpha ${r.alphaRatio} shift ${r.shift} ` +
            `drawImage ${r.onDrawImages} blurred strokes on ${r.onShadowStrokes} off ${r.offShadowStrokes}`,
        );
    } finally {
      await browser.close();
    }
  }, 240_000);

  it('switch on: a glow cast around an outline is blurred reduced and enlarged, not blurred at full resolution', () => {
    for (const k of Object.keys(reduced)) {
      const r = results[k]!;
      expect(r.offShadowStrokes, k).toBeGreaterThan(0);
      expect(r.onShadowStrokes, k).toBe(0);
      expect(r.onDrawImages, k).toBeGreaterThan(0);
      expect(r.digestOn, k).not.toBe(r.digestOff);
    }
  });

  it('switch on: the reduced glow looks as the full-resolution one (no blockiness, shift or halo change)', () => {
    for (const k of Object.keys(reduced)) {
      const r = results[k]!;
      expect(r.mean, k).toBeLessThanOrEqual(TOLERANCE.mean);
      expect(r.p99, k).toBeLessThanOrEqual(TOLERANCE.p99);
      expect(r.p999, k).toBeLessThanOrEqual(TOLERANCE.p999);
      expect(r.max, k).toBeLessThanOrEqual(TOLERANCE.max);
      expect(Math.abs(r.alphaRatio - 1), k).toBeLessThanOrEqual(TOLERANCE.alpha);
      expect(r.shift, k).toBeLessThanOrEqual(TOLERANCE.shift);
    }
  });

  it('a glow cast from fills alone, a glow blurred less than 20 device px, and a text without a glow: the same pixels', () => {
    for (const k of Object.keys(same)) {
      const r = results[k]!;
      expect(r.digestOn, k).toBe(r.digestOff);
      expect(r.onDrawImages, k).toBe(0);
    }
  });
});
