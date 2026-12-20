import { existsSync, readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import type { TextWarpPreset } from '@ordo/domain';
import { beforeAll, describe, expect, it } from 'vitest';
import { findChromium } from '../../../../tools/find-chromium.ts';
import type { OutlineFxCase, OutlineFxResult } from './outline-fx.page.test-util.ts';

/*
 * 0.16.0 judge-40 theme B (GLOW_AROUND_OUTLINE_ON): the glow of an outlined text surrounds the outlined letter, as
 * PowerPoint draws it. Before, the glow was cast from the glyph fill alone, so an outline of width w covered it: at
 * 8 px a radius-10 glow was gone (fx-combos p05, p10, p18). Measured in headless Chromium: the glow's mean alpha just
 * outside the ink the same text draws without its glow (the ring 1 to RING_PX px out), against the same for the text
 * without an outline (its glow around the bare letters); and the glow pixels (alpha >= GLOW_ALPHA) outside that ink.
 * Flat and bent (Inflate envelope, Wave, Arch Up path, Slant Up affine; and drawn from glyph outlines,
 * WARP_OUTLINE_ON), outlines of 2 and 8 px.
 * Skipped when no Chromium or no Liberation Sans is found (CI has both).
 */

const here = dirname(fileURLToPath(import.meta.url));
const root = resolve(here, '../../../..');
const FONT = '/usr/share/fonts/truetype/liberation/LiberationSans-Regular.ttf';
/** The outlined text's glow at the edge of its ink, at least this share of the bare text's at the edge of its own. */
const GLOW_SHARE = 0.9;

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
const BENDS: (TextWarpPreset | undefined)[] = [
  undefined,
  'textInflate',
  'textWave1',
  'textArchUp',
  'textSlantUp',
];
const nameOf = (p: TextWarpPreset | undefined) => p ?? 'flat';
const base = { w: 600, h: 200, text: 'WordArt Ag', sizePx: 64 } as const;
const cases: Record<string, OutlineFxCase> = {};
for (const preset of BENDS) {
  const n = nameOf(preset);
  cases[`${n} glow bare`] = { ...base, preset, outline: 0, glow: true, sw: {} };
  cases[`${n} glow bare off`] = { ...base, preset, outline: 0, glow: true, sw: { glowOutline: false } };
  for (const w of [2, 8])
    for (const on of [true, false])
      cases[`${n} glow ${w} ${on}`] = { ...base, preset, outline: w, glow: true, sw: { glowOutline: on } };
}
// Drawn from glyph outlines (WARP_OUTLINE_ON): the glow pass casts the mapped outline path.
for (const preset of ['textInflate', 'textArchUp'] as const) {
  cases[`${preset} glow bare outlines`] = { ...base, preset, outline: 0, glow: true, sw: { outline: true } };
  cases[`${preset} glow 8 true outlines`] = {
    ...base,
    preset,
    outline: 8,
    glow: true,
    sw: { glowOutline: true, outline: true },
  };
}

let results: Record<string, OutlineFxResult>;
const r = (k: string) => results[k]!;

describe.skipIf(!executablePath || !existsSync(FONT))(
  '0.16.0 outlined text effects (judge-40 B and D)',
  () => {
    beforeAll(async () => {
      const esbuild = await loadEsbuild();
      const built = await esbuild.build({
        entryPoints: [join(here, 'outline-fx.page.test-util.ts')],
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
                __outlineFx: (f: string, c: OutlineFxCase[]) => Promise<OutlineFxResult[]>;
              }
            ).__outlineFx(font, cs),
          [readFileSync(FONT).toString('base64'), Object.values(cases)] as const,
        );
        expect(errors).toEqual([]);
        results = Object.fromEntries(Object.keys(cases).map((k, i) => [k, out[i]!]));
      } finally {
        await browser.close();
      }
    }, 180_000);

    describe('B: the glow surrounds the outlined letter (GLOW_AROUND_OUTLINE_ON)', () => {
      it('switch on: an outlined text glows at the edge of its outline as the bare text glows at the edge of its letters', () => {
        for (const p of BENDS) {
          const n = nameOf(p);
          const bare = r(`${n} glow bare`);
          expect(bare.glowRing, `${n} bare glow`).toBeGreaterThan(40);
          for (const w of [2, 8]) {
            const on = r(`${n} glow ${w} true`);
            const off = r(`${n} glow ${w} false`);
            console.log(
              `B ${n} outline ${w}: glow at the edge on ${on.glowRing}, off ${off.glowRing}, bare ${bare.glowRing}; ` +
                `glow px outside on ${on.glowOutside}, off ${off.glowOutside}, bare ${bare.glowOutside}`,
            );
            expect(on.glowRing, `${n} outline ${w}`).toBeGreaterThanOrEqual(GLOW_SHARE * bare.glowRing);
            expect(on.glowOutside, `${n} outline ${w}`).toBeGreaterThan(0.5 * bare.glowOutside);
          }
        }
      });

      it('switch on, drawn from glyph outlines (WARP_OUTLINE_ON): the same', () => {
        for (const p of ['textInflate', 'textArchUp']) {
          const bare = r(`${p} glow bare outlines`);
          const on = r(`${p} glow 8 true outlines`);
          console.log(`B ${p} outlines, outline 8: glow at the edge ${on.glowRing}, bare ${bare.glowRing}`);
          expect(on.glowRing, p).toBeGreaterThanOrEqual(GLOW_SHARE * bare.glowRing);
        }
      });

      it('red check: switch off, an 8 px outline hides the glow (0.15.0 and 0.16.0 before the fix)', () => {
        for (const p of BENDS) {
          const n = nameOf(p);
          expect(r(`${n} glow 8 false`).glowOutside, n).toBeLessThan(0.1 * r(`${n} glow bare`).glowOutside);
          expect(r(`${n} glow 8 false`).glowRing, n).toBeLessThan(0.5 * r(`${n} glow bare`).glowRing);
        }
      });

      it('text without an outline draws the same pixels with the switch on and off', () => {
        for (const p of BENDS) {
          const n = nameOf(p);
          expect(r(`${n} glow bare`).digest, n).toBe(r(`${n} glow bare off`).digest);
        }
      });
    });
  },
);
