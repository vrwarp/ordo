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
 * Judge-40 theme D (EVEN_BENT_OUTLINE_ON): the outline of bent text is of the set width all round and follows each
 * letter. Before, affine presets (Slant) and the sliced envelope painter (Inflate, Wave) stroked the text under the
 * warp's non-uniform transform, which scaled the line width (fx-combos p22, p32: about 5x thicker sideways). Measured:
 * the red pixels' distance to the nearest fill pixel (none past the width + REACH_SLACK), the pixels within the width
 * - 1 px of the fill left uncovered (an outline cut), and that the fill does not move.
 * Skipped when no Chromium or no Liberation Sans is found (CI has both).
 */

const here = dirname(fileURLToPath(import.meta.url));
const root = resolve(here, '../../../..');
const FONT = '/usr/share/fonts/truetype/liberation/LiberationSans-Regular.ttf';
/** The outlined text's glow at the edge of its ink, at least this share of the bare text's at the edge of its own. */
const GLOW_SHARE = 0.9;
/** How far past the set width an outline pixel may lie from the fill (its anti-aliased edge; the page's `REACH_SLACK`). */
const REACH_SLACK = 1.5;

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

// Judge-40 D: the outline of bent text on affine (Slant Up) and envelope (Inflate, Wave) presets; Arch Up (a path: each
// letter turned, never stretched) as the control.
// Smaller text in the same box than the glow cases: stretched further across it (about 3.5x), as lyrics on a wide slant.
const EVEN = ['textSlantUp', 'textInflate', 'textWave1'] as const;
const small = { ...base, h: 160, sizePx: 32 } as const;
for (const preset of [...EVEN, 'textArchUp'] as const) {
  for (const w of [2, 8])
    for (const on of [true, false])
      cases[`${preset} outline ${w} ${on}`] = { ...small, preset, outline: w, glow: false, sw: { even: on } };
  // An invisible outline: the fill alone shows, which must not move.
  for (const on of [true, false])
    cases[`${preset} hidden outline ${on}`] = {
      ...small,
      preset,
      outline: 8,
      outlineAlpha: 0,
      glow: false,
      sw: { even: on },
    };
  // No glyph outlines read yet (the first draw, or a face without TrueType outlines): drawn as before.
  for (const on of [true, false])
    cases[`${preset} outline 2 ${on} legacy`] = {
      ...small,
      preset,
      outline: 2,
      glow: false,
      sw: { even: on },
      env: 'legacy',
    };
}
// With WARP_OUTLINE_ON (glyphs drawn from their outlines): the affine preset too.
cases['textSlantUp outline 2 true outlines'] = {
  ...small,
  preset: 'textSlantUp',
  outline: 2,
  glow: false,
  sw: { even: true, outline: true },
};
// Both fixes: the glow cast from the even outline.
cases['textSlantUp glow 8 true even'] = {
  ...base,
  preset: 'textSlantUp',
  outline: 8,
  glow: true,
  sw: { glowOutline: true, even: true },
};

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

    describe('D: an even outline of the set width on bent text (EVEN_BENT_OUTLINE_ON)', () => {
      const show = (k: string) => {
        const x = r(k);
        return `thick ${x.thick}/${x.redPx} p99 ${x.reachP99} gaps ${x.gaps} runs h ${x.runs.h} v ${x.runs.v}`;
      };

      it('switch on: no outline pixel lies further than the set width (+1.5 px) from the letter, none is cut', () => {
        for (const p of EVEN)
          for (const w of [2, 8]) {
            const k = `${p} outline ${w} true`;
            console.log(`D ${p} ${w}: on ${show(k)}; off ${show(`${p} outline ${w} false`)}`);
            expect(r(k).redPx, k).toBeGreaterThan(500);
            expect(r(k).thick, k).toBe(0);
            expect(r(k).reachP99, k).toBeLessThanOrEqual(w + REACH_SLACK);
            expect(r(k).gaps, k).toBe(0);
          }
      });

      it('switch on with WARP_OUTLINE_ON: the affine preset too', () => {
        const k = 'textSlantUp outline 2 true outlines';
        console.log(`D outlines ${show(k)}`);
        expect(r(k).thick, k).toBe(0);
        expect(r(k).gaps, k).toBe(0);
      });

      it('red check: switch off, the slant and envelope outlines reach far past the set width (0.16.0)', () => {
        for (const p of EVEN) expect(r(`${p} outline 2 false`).thick, p).toBeGreaterThan(100);
      });

      it('the fill does not move: an invisible outline draws the same pixels on and off', () => {
        for (const p of [...EVEN, 'textArchUp'])
          expect(r(`${p} hidden outline true`).digest, p).toBe(r(`${p} hidden outline false`).digest);
      });

      it('a path preset (Arch Up: each letter turned, not stretched) and a draw without glyph outlines are as before', () => {
        for (const w of [2, 8])
          expect(r(`textArchUp outline ${w} true`).digest).toBe(r(`textArchUp outline ${w} false`).digest);
        for (const p of [...EVEN, 'textArchUp'])
          expect(r(`${p} outline 2 true legacy`).digest, p).toBe(r(`${p} outline 2 false legacy`).digest);
      });

      it('with both fixes the glow surrounds the even outline', () => {
        const x = r('textSlantUp glow 8 true even');
        console.log(
          `D+B slant glow 8: glow at the edge ${x.glowRing}, bare ${r('textSlantUp glow bare').glowRing}`,
        );
        expect(x.glowRing).toBeGreaterThanOrEqual(GLOW_SHARE * r('textSlantUp glow bare').glowRing);
      });
    });
  },
);
