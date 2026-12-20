import { existsSync, readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { beforeAll, describe, expect, it } from 'vitest';
import { findChromium } from '../../../../tools/find-chromium.ts';
import { WARP_SIZE } from '../../../../tools/geom-gen/src/golden/warps.ts';
import { hullOf } from '../../../../tools/geom-gen/src/golden/warps-score.ts';
import { warpArcs } from '../geom/textwarp.ts';
import type { Fx016Case, Fx016Result } from './warp.fx016.page.test-util.ts';

/*
 * 0.16.0 BT1 (letter spacing on bent text, `WARP_SPACING_ON`) and BT2 (the Boxed look on bent text, `WARP_BOX_ON`) in
 * headless Chromium, both switches injected through `makeWarpPainter({ spacing, box })`: "WordArt Ag" in Liberation
 * Sans at the probe's size on Inflate (envelope) and Arch Up (path).
 * BT1: +12 px spacing widens the gaps between letters, -6 px narrows them, the line still spans the same bend extent
 * (no shrink from the spacing after the last letter), and spacing 0 draws the same pixels with the switch on and off.
 * BT2: no text pixel lies outside the box, the box is behind the text, and the box is no larger than the warped ink
 * plus the insets plus 1 px.
 */

const here = dirname(fileURLToPath(import.meta.url));
const root = resolve(here, '../../../..');
const FONT = '/usr/share/fonts/truetype/liberation/LiberationSans-Regular.ttf';
const SIZE_PX = (WARP_SIZE / 100) * (144 / 72);
/** A line's height in Liberation Sans (ascender of 'd' and descender of 'g', about 0.94 em) and the probe tolerance. */
const LINE_REACH = Math.ceil(0.94 * SIZE_PX) + 2;
const INSET = 10;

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
const PRESETS = ['textInflate', 'textArchUp'] as const;
const base = { w: 600, h: 240, text: 'WordArt Ag', sizePx: SIZE_PX } as const;
const cases: Record<string, Fx016Case> = {};
for (const preset of PRESETS) {
  for (const spacing of [0, 12, -6])
    for (const on of [false, true])
      cases[`${preset} ${spacing} ${on}`] = { ...base, preset, spacing, sw: { spacing: on } };
  cases[`${preset} run ${true}`] = { ...base, preset, run: [0, 7, 12], sw: { spacing: true } };
  cases[`${preset} run ${false}`] = { ...base, preset, run: [0, 7, 12], sw: { spacing: false } };
  for (const on of [false, true])
    cases[`${preset} boxed ${on}`] = { ...base, preset, boxed: 0, sw: { box: on } };
  // Judge-pilot fix 2 (fx-combos bt2-arch-rounded): the glyphs drawn from their outlines (`WARP_OUTLINE_ON` injected).
  cases[`${preset} boxed outlines`] = { ...base, preset, boxed: 0, sw: { box: true, outline: true } };
  // Review editor-6: a thumbnail's draw (1/6) first, then the 1:1 draw, by one painter.
  cases[`${preset} boxed after thumbnail`] = { ...base, preset, boxed: 0, sw: { box: true }, firstAt: 1 / 6 };
}
cases['flat boxed true'] = { ...base, preset: 'textPlain', flat: true, boxed: 0, sw: { box: true } };
cases['flat boxed false'] = { ...base, preset: 'textPlain', flat: true, boxed: 0, sw: { box: false } };

let results: Record<string, Fx016Result>;
const r = (k: string) => results[k]!;

describe.skipIf(!executablePath || !existsSync(FONT))(
  '0.16.0 bent text: letter spacing and the Boxed look',
  () => {
    beforeAll(async () => {
      const esbuild = await loadEsbuild();
      const built = await esbuild.build({
        entryPoints: [join(here, 'warp.fx016.page.test-util.ts')],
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
            (window as unknown as { __fx016: (f: string, c: Fx016Case[]) => Promise<Fx016Result[]> }).__fx016(
              font,
              cs,
            ),
          [readFileSync(FONT).toString('base64'), Object.values(cases)] as const,
        );
        expect(errors).toEqual([]);
        results = Object.fromEntries(Object.keys(cases).map((k, i) => [k, out[i]!]));
      } finally {
        await browser.close();
      }
    }, 120_000);

    describe('BT1 letter spacing', () => {
      it('spacing 0 draws the same pixels with the switch on and off', () => {
        for (const p of PRESETS) expect(r(`${p} 0 true`).digest, p).toBe(r(`${p} 0 false`).digest);
      });

      it('+12 widens the gaps between letters, -6 narrows them (switch on)', () => {
        for (const p of PRESETS) {
          const g = (s: number) => r(`${p} ${s} true`).gaps;
          console.log(`BT1 ${p} gap columns at -6/0/+12: ${g(-6)} ${g(0)} ${g(12)}`);
          expect(g(12), p).toBeGreaterThan(g(0));
          expect(g(-6), p).toBeLessThan(g(0));
        }
      });

      // Envelope (Inflate): the line is stretched across the bend, so its ends are the bend's whatever the spacing. Path
      // (Arch Up): the letters keep their size and stand on the arc at their u, so a letter at an end turns with the arc
      // there and its corner reaches a little further out as the spacing changes; there the rule is that a wider-spaced
      // line does not shrink (the spacing after its last letter is not ink) and stays within a line's height of the arc's
      // hull.
      const spans = (p: (typeof PRESETS)[number], key: string) => {
        const a = r(key).ink!;
        const b = r(`${p} 0 true`).ink!;
        if (p === 'textInflate') {
          expect(Math.abs(a[0] - b[0]), `${key} left`).toBeLessThanOrEqual(2);
          expect(Math.abs(a[2] - b[2]), `${key} right`).toBeLessThanOrEqual(2);
          return;
        }
        // Wider spacing: the line does not shrink (negative spacing gives the letters more of the arc, so they sit
        // further in from its ends: narrower ink is right there).
        if (!key.includes(' -')) expect(a[2] - a[0], `${key} width`).toBeGreaterThanOrEqual(b[2] - b[0] - 2);
        const h = hullOf(warpArcs(p, base.w, base.h)!.arcs);
        const out = Math.max(h[0]! - a[0], h[1]! - a[1], a[2] - h[2]!, a[3] - h[3]!);
        expect(out, `${key} ink ${a} hull ${h.map(Math.round)}`).toBeLessThanOrEqual(LINE_REACH);
      };

      it('the spaced line still spans the bend (switch on)', () => {
        for (const p of PRESETS)
          for (const s of [12, -6]) {
            console.log(
              `BT1 ${p} ${s}: ink ${r(`${p} ${s} true`).ink} vs ${r(`${p} 0 true`).ink}; off ${r(`${p} ${s} false`).ink}`,
            );
            spans(p, `${p} ${s} true`);
          }
      });

      it('a run of its own spacing spans the bend as the whole line does (switch on)', () => {
        for (const p of PRESETS) {
          console.log(
            `BT1 ${p} run: ink ${r(`${p} run true`).ink} vs ${r(`${p} 0 true`).ink}; off ${r(`${p} run false`).ink}`,
          );
          spans(p, `${p} run true`);
        }
      });

      it('red check: with the switch off a run of its own spacing does not span an envelope (0.15.0)', () => {
        const a = r('textInflate run false').ink!;
        const b = r('textInflate 0 false').ink!;
        expect(Math.abs(a[2] - b[2])).toBeGreaterThan(2);
      });
    });

    describe('BT2 the Boxed look', () => {
      it('switch on: no text pixel lies outside the box, and the text is drawn over it', () => {
        for (const p of PRESETS) {
          const x = r(`${p} boxed true`);
          console.log(
            `BT2 ${p}: text outside box on ${x.textOutsideBox}, off ${r(`${p} boxed false`).textOutsideBox}`,
          );
          expect(x.textOutsideBox, p).toBe(0);
          expect(x.textNotOnTop, p).toBe(0);
        }
      });

      it('switch on: the box is no larger than the warped ink plus the insets plus 1 px', () => {
        for (const p of PRESETS) {
          const x = r(`${p} boxed true`);
          const ink = x.ink!;
          const box = x.boxInk!;
          expect(ink[0] - box[0], `${p} left`).toBeLessThanOrEqual(INSET + 1);
          expect(ink[1] - box[1], `${p} top`).toBeLessThanOrEqual(INSET + 1);
          expect(box[2] - ink[2], `${p} right`).toBeLessThanOrEqual(INSET + 1);
          expect(box[3] - ink[3], `${p} bottom`).toBeLessThanOrEqual(INSET + 1);
        }
      });

      it('judge-pilot fix 2: drawn from glyph outlines, no text pixel lies outside the box and the box stays tight', () => {
        for (const p of PRESETS) {
          const x = r(`${p} boxed outlines`);
          const ink = x.ink!;
          const box = x.boxInk!;
          console.log(`BT2 outlines ${p}: text outside box ${x.textOutsideBox}, ink ${ink}, box ${box}`);
          expect(x.textOutsideBox, p).toBe(0);
          expect(x.textNotOnTop, p).toBe(0);
          expect(ink[0] - box[0], `${p} left`).toBeLessThanOrEqual(INSET + 1);
          expect(ink[1] - box[1], `${p} top`).toBeLessThanOrEqual(INSET + 1);
          expect(box[2] - ink[2], `${p} right`).toBeLessThanOrEqual(INSET + 1);
          expect(box[3] - ink[3], `${p} bottom`).toBeLessThanOrEqual(INSET + 1);
        }
      });

      it('flat text keeps its box with the switch on', () => {
        expect(r('flat boxed true').digest).toBe(r('flat boxed false').digest);
      });

      it('a draw at another scale first (a thumbnail) leaves the 1:1 picture as a 1:1 draw alone makes it (review editor-6)', () => {
        // The box is measured from a mask at the draw's device scale and memoised on the warp plan by that scale, so a
        // thumbnail drawn first never hands a 1080p or 4K draw its coarser box. Pictures off: only the painter's memo
        // is shared between the two draws.
        for (const p of PRESETS) {
          const m = r(`${p} boxed after thumbnail`).memo!;
          // The thumbnail's draw reached the bent box path: its hook returned a box, and its pixels are not the flat
          // ink's box (a painter without the hook) at the same scale and canvas size.
          expect(m.boxes.first, p).not.toBeNull();
          expect(m.first, p).not.toBe(m.flatFirst);
          // The box measured at 1/6 is not the 1:1 one, so a memo shared across scales would show in the 1:1 draw.
          expect(m.boxes.first, p).toBe(m.boxes.freshFirst);
          expect(m.boxes.fresh, p).not.toBeNull();
          expect(m.boxes.first, p).not.toBe(m.boxes.fresh);
          // The 1:1 draw after the thumbnail's: a fresh 1:1 draw's box and pixels.
          expect(m.boxes.after, p).toBe(m.boxes.fresh);
          expect(m.after, p).toBe(m.fresh);
          expect(m.first, p).toBe(m.freshFirst);
        }
      });
    });
  },
);
