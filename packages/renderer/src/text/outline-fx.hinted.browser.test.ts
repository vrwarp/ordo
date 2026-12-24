import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { findChromium } from '../../../../tools/find-chromium.ts';
import type { OutlineFxCase, OutlineFxResult } from './outline-fx.page.test-util.ts';

/*
 * Judge-40 D (EVEN_BENT_OUTLINE_ON) on a machine whose fontconfig asks for hinting (CI run 51530483735: the Ubuntu
 * runner's default, hintslight; this computer's is unhinted). The even outline of an envelope run (Inflate, Wave) is
 * stroked from the font's own glyph outlines, but its fill was drawn with fillText, which Chromium hints from the
 * machine's fontconfig: the hinted letter's top moved up to a pixel past the unhinted outline's, so a 2 px outline was
 * cut there (4 pixels by the letter left uncovered, outline-fx.browser.test.ts's `gaps`). The same cases as there, in
 * two Chromiums launched on this machine's fontconfig with hinting set to none and to slight (`FONTCONFIG_FILE`): the
 * outline bounds of outline-fx.browser.test.ts hold in both, and the fill does not move with the switch.
 * Skipped when no Chromium, no Liberation Sans or no fontconfig is found (CI has all three).
 */

const here = dirname(fileURLToPath(import.meta.url));
const root = resolve(here, '../../../..');
const FONT = '/usr/share/fonts/truetype/liberation/LiberationSans-Regular.ttf';
const FONTS_CONF = process.env.FONTCONFIG_FILE || '/etc/fonts/fonts.conf';
/** As outline-fx.browser.test.ts: how far past the set width an outline pixel may lie from the fill. */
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
const EVEN = ['textSlantUp', 'textInflate', 'textWave1'] as const;
const small = { w: 600, h: 160, text: 'WordArt Ag', sizePx: 32 } as const;
const cases: Record<string, OutlineFxCase> = {
  // Flat text: whether the browser took the hinting asked for (its fillText pixels differ).
  flat: { ...small, outline: 0, glow: false, sw: {} },
};
for (const preset of EVEN) {
  for (const w of [2, 8])
    cases[`${preset} outline ${w} true`] = { ...small, preset, outline: w, glow: false, sw: { even: true } };
  for (const on of [true, false])
    cases[`${preset} hidden outline ${on}`] = {
      ...small,
      preset,
      outline: 8,
      outlineAlpha: 0,
      glow: false,
      sw: { even: on },
    };
}

const HINTS = ['hintnone', 'hintslight'] as const;
type Hint = (typeof HINTS)[number];
const runs = !!executablePath && existsSync(FONT) && existsSync(FONTS_CONF);
const dir = runs ? mkdtempSync(join(tmpdir(), 'ordo-outline-hinted-')) : '';
const results = {} as Record<Hint, Record<string, OutlineFxResult>>;

describe.skipIf(!runs)(
  'judge-40 D: the even outline on bent text whatever hinting fontconfig asks for',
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
      for (const hint of HINTS) {
        const conf = join(dir, `${hint}.conf`);
        writeFileSync(
          conf,
          `<?xml version="1.0"?><!DOCTYPE fontconfig SYSTEM "fonts.dtd"><fontconfig>
<include ignore_missing="yes">${FONTS_CONF}</include>
<match target="font"><edit name="hinting" mode="assign"><bool>${hint !== 'hintnone'}</bool></edit>
<edit name="hintstyle" mode="assign"><const>${hint}</const></edit></match></fontconfig>`,
        );
        const browser = await chromium.launch({
          headless: true,
          executablePath,
          env: { ...process.env, FONTCONFIG_FILE: conf },
        });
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
          results[hint] = Object.fromEntries(Object.keys(cases).map((k, i) => [k, out[i]!]));
        } finally {
          await browser.close();
        }
      }
    }, 180_000);

    afterAll(() => {
      if (dir) rmSync(dir, { recursive: true, force: true });
    });

    it('the browsers took the hinting asked for (flat text draws other pixels)', () => {
      expect(results.hintslight.flat!.digest).not.toBe(results.hintnone.flat!.digest);
    });

    for (const hint of HINTS)
      it(`${hint}: no outline pixel lies further than the set width (+1.5 px) from the letter, none is cut`, () => {
        for (const p of EVEN)
          for (const w of [2, 8]) {
            const k = `${p} outline ${w} true`;
            const x = results[hint][k]!;
            console.log(`${hint} D ${p} ${w}: thick ${x.thick}/${x.redPx} p99 ${x.reachP99} gaps ${x.gaps}`);
            expect(x.redPx, k).toBeGreaterThan(500);
            expect(x.thick, k).toBe(0);
            expect(x.reachP99, k).toBeLessThanOrEqual(w + REACH_SLACK);
            expect(x.gaps, k).toBe(0);
          }
      });

    for (const hint of HINTS)
      it(`${hint}: the fill does not move: an invisible outline draws the same pixels on and off`, () => {
        for (const p of EVEN)
          expect(results[hint][`${p} hidden outline true`]!.digest, p).toBe(
            results[hint][`${p} hidden outline false`]!.digest,
          );
      });
  },
);
