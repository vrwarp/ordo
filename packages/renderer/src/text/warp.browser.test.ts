import { existsSync, readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { TEXT_WARPS, type TextWarpPreset } from '@ordo/domain';
import { beforeAll, describe, expect, it } from 'vitest';
import { findChromium } from '../../../../tools/find-chromium.ts';
import { WARP_EXCEPTIONS } from '../../../../tools/geom-gen/src/golden/warp-exceptions.ts';
import {
  SPACING_PRESETS,
  spcPx,
  WARP_BOXES,
  WARP_SIZE,
  WARP_SPACINGS,
  WARP_TEXT,
} from '../../../../tools/geom-gen/src/golden/warps.ts';
import type { WarpSpacingBaseline } from '../../../../tools/geom-gen/src/golden/warps-run.ts';
import { hullOf, type WarpBaseline } from '../../../../tools/geom-gen/src/golden/warps-score.ts';
import { warpAreaArcs, warpArcs } from '../geom/textwarp.ts';
import type { ProbeCase, ProbeResult } from './warp.page.test-util.ts';

/*
 * The painter leg of the warp probe golden (B3 WordArt, spec-b3-wordart §7 test 10, deepen "measure against
 * warp-baseline.json"): "WordArt Ag" in Liberation Sans 40 pt (80 px at the probe's 144 dpi) drawn by the warp
 * painter in headless Chromium for each of the 40 warps at the probe's three boxes, its ink compared with the ECMA-376
 * hull of the warp (the arcs of `warpArcs`) and with LibreOffice's committed ink (tools/geom-gen golden
 * warp-baseline.json). Plus the three rules the draft left to measure: each line stretched across the whole width
 * (per-line stretch), a path warp's baseline on its path, and the lines dealt to the text areas. No LibreOffice is
 * needed. Skipped when no Chromium or no Liberation Sans is found (CI has both: find-chromium throws there).
 */

const here = dirname(fileURLToPath(import.meta.url));
const root = resolve(here, '../../../..');
const FONT = '/usr/share/fonts/truetype/liberation/LiberationSans-Regular.ttf';
/** The probe's size: `sz` in hundredths of a point at 144 dpi. */
const SIZE_PX = (WARP_SIZE / 100) * (144 / 72);
/** Liberation Sans' ascender of 'd' (1484 of 2048 units, above its cap height) at the probe's size. */
const ASC_PX = (1484 / 2048) * SIZE_PX;
/** Liberation Sans' x-height (1082 of 2048 units) at the probe's size. */
const XH_PX = (1082 / 2048) * SIZE_PX;
/** Liberation Sans' descender of 'g' (about 0.21 em) at the probe's size, rounded up. */
const DESC_PX = Math.ceil(0.212 * SIZE_PX);
/** The page's margin around the box (warp.page.test-util.ts `MARGIN`; that module runs only in the page). */
const MARGIN = 120;

const baseline = JSON.parse(
  readFileSync(join(root, 'tools/geom-gen/src/golden/warp-baseline.json'), 'utf8'),
) as WarpBaseline;
/** The probe's own tolerance and the painter's allowance beyond it (spec §7 test 10: tolerancePx + 6). */
const TOL = baseline.tolerancePx;
const LO_TOL = baseline.tolerancePx + 6;

/**
 * Warps outside LibreOffice's exceptions whose painter ink differs from LibreOffice's by more than `LO_TOL` at some
 * box, each with its largest measured difference (px, over the three boxes) and why. A row that no longer differs, or
 * a difference that grows, fails, so the list only shrinks. All of them keep their ink inside the ECMA-376 hull (checked
 * below); the recovery is conformance round B3a-c1 "outline warp" (owner OQ6 default).
 */
const BOTTOM_REACH =
  "LibreOffice's text reaches further toward the bottom path than the painter's where that path turns away from " +
  "the top one: the painter maps each line's ink box between the two paths (the rule that makes Plain Text fill " +
  "its box to the pixel, as LibreOffice's does), LibreOffice maps a taller box there. Which of the two PowerPoint " +
  'draws is measured in B3a-c1.';
const MEASURED: Readonly<Record<string, { px: number; why: string }>> = {
  textArchDownPour: { px: 17, why: `${BOTTOM_REACH} Here the left end of the bowl too (the W's foot).` },
  textInflate: { px: 11, why: BOTTOM_REACH },
  textInflateBottom: { px: 43, why: BOTTOM_REACH },
  textStop: { px: 30, why: BOTTOM_REACH },
  textWave1: { px: 14, why: BOTTOM_REACH },
  textWave2: { px: 22, why: BOTTOM_REACH },
};

/**
 * 0.16.0 BT1, LibreOffice's ink of `SPACING_PRESETS` with every run spaced (`a:rPr spc` +1200 and -600, warp-spacing-
 * baseline.json, `golden:warps --spc`). LibreOffice 24.2 draws fontwork (prstTxWarp) text WITHOUT its character
 * spacing: its pages at +1200 and -600 are byte-identical and every ink box is warp-baseline.json's (the same deck
 * without the warp honours the spacing). So the baseline is a reference for the line's EXTENT only (envelope presets
 * stretch the spaced line across the bend as LibreOffice stretches the unspaced one), not for the gaps; the gaps are
 * judged in warp.fx016.browser.test.ts.
 */
const spacingBaseline = JSON.parse(
  readFileSync(join(root, 'tools/geom-gen/src/golden/warp-spacing-baseline.json'), 'utf8'),
) as WarpSpacingBaseline;
/**
 * Presets whose spaced ink (painter with `WARP_SPACING_ON` injected) differs from LibreOffice's spaced ink by more than
 * `LO_TOL` at some box and spacing, with the largest measured difference (px). A row that no longer differs, or grows,
 * fails, so the table only shrinks. It starts at what was measured (deepen round 1); it is not MEASURED above.
 */
const SPACING_MEASURED: Readonly<Record<string, { px: number; why: string }>> = {
  // Unspaced these two are MEASURED rows at 11 and 14 px (BOTTOM_REACH); spaced, other letters sit where the bottom
  // path turns away (LibreOffice's reference is its unspaced line, see above).
  textInflate: { px: 14, why: `${BOTTOM_REACH} Spaced: +3 px over the unspaced row.` },
  textWave1: { px: 18, why: `${BOTTOM_REACH} Spaced: +4 px over the unspaced row.` },
};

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
const probeCases: ProbeCase[] = WARP_BOXES.flatMap((b) =>
  names.map((preset) => ({ preset, w: b.w, h: b.h, text: WARP_TEXT, sizePx: SIZE_PX })),
);
/** The rule cases: per-line stretch, area dealing. */
const ruleCases: Record<string, ProbeCase> = {
  plainTwoLines: { preset: 'textPlain', w: 360, h: 240, text: 'WordArt Ag\nAg', sizePx: SIZE_PX },
  waveTwoLines: { preset: 'textWave1', w: 600, h: 240, text: 'WordArt Ag\nAg', sizePx: SIZE_PX },
  buttonThree: { preset: 'textButton', w: 360, h: 360, text: 'ARCH\nLINE\nBOWL', sizePx: 48 },
  buttonPourThree: { preset: 'textButtonPour', w: 360, h: 360, text: 'ARCH\nLINE\nBOWL', sizePx: 48 },
  deflateInflateTwo: { preset: 'textDeflateInflate', w: 360, h: 240, text: 'WordArt\nAg', sizePx: SIZE_PX },
  deflateInflateOne: { preset: 'textDeflateInflate', w: 360, h: 240, text: 'WordArt Ag', sizePx: SIZE_PX },
};

/** C3 X2: the stroke case, one 'H' outlined 4 px with no fill on Wave 1, stretched across a wide box. */
const STROKE_PX = 4;
const strokeCase: ProbeCase = {
  preset: 'textWave1',
  w: 600,
  h: 240,
  text: 'H',
  sizePx: SIZE_PX,
  outlinePx: STROKE_PX,
  fillAlpha: 0,
  runs: true,
};

/** BT1: every spacing preset at every box at each LibreOffice spacing, in px. */
const spacingCases: (ProbeCase & { spc: number; box: string })[] = WARP_SPACINGS.flatMap((spc) =>
  WARP_BOXES.flatMap((b) =>
    SPACING_PRESETS.map((preset) => ({
      preset,
      w: b.w,
      h: b.h,
      text: WARP_TEXT,
      sizePx: SIZE_PX,
      spacing: spcPx(spc),
      spc,
      box: b.key,
    })),
  ),
);
let spaced: Map<string, ProbeResult>;
let results: Map<string, ProbeResult>;
/** C3 X2: the same cases drawn with the outline path on (`makeWarpPainter({ outline: true })`, injected). */
let outlined: Map<string, ProbeResult>;
let strokeSliced: ProbeResult;
let strokeOutlined: ProbeResult;
const keyOf = (c: ProbeCase) => `${c.w}x${c.h} ${c.preset}`;
const at = (box: string, preset: string): ProbeResult => results.get(`${box} ${preset}`)!;
const rule = (k: string): ProbeResult => results.get(`rule ${k}`)!;
type Box4 = [number, number, number, number];
const hullAt = (preset: string, w: number, h: number): Box4 => hullOf(warpArcs(preset, w, h)!.arcs) as Box4;
const areaHull = (preset: string, w: number, h: number, area: number): Box4 =>
  hullOf(warpAreaArcs(warpArcs(preset, w, h)!.arcs, area)) as Box4;
/** The largest edge difference of two boxes. */
const delta = (a: readonly number[], b: readonly number[]) =>
  Math.max(...a.map((v, i) => Math.abs(v - b[i]!)));
/** The ink of the rows of a result between y0 and y1 (box-relative), as x0, x1. */
function rowInk(r: ProbeResult, y0: number, y1: number): [number, number] | null {
  let l = Infinity;
  let rt = -Infinity;
  for (
    let y = Math.max(0, Math.floor(y0) + MARGIN);
    y < Math.min(r.rows.length, Math.ceil(y1) + MARGIN);
    y++
  ) {
    const row = r.rows[y];
    if (!row) continue;
    l = Math.min(l, row[0]);
    rt = Math.max(rt, row[1]);
  }
  return rt < l ? null : [l, rt];
}

describe.skipIf(!executablePath || !existsSync(FONT))(
  'the warp painter against the warp probe golden',
  () => {
    beforeAll(async () => {
      const esbuild = await loadEsbuild();
      const built = await esbuild.build({
        entryPoints: [join(here, 'warp.page.test-util.ts')],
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
        const all = [...probeCases, ...Object.values(ruleCases), strokeCase];
        const run = (outline: boolean) =>
          page.evaluate(
            ([font, cases, on]) =>
              (
                window as unknown as {
                  __warpProbe: (f: string, c: ProbeCase[], o: boolean) => Promise<ProbeResult[]>;
                }
              ).__warpProbe(font, cases, on),
            [readFileSync(FONT).toString('base64'), all, outline] as const,
          );
        const out = await run(false);
        const outOn = await run(true);
        // BT1: the spaced cases with WARP_SPACING_ON injected (objects of their own, so no picture of another draw).
        const outSpaced = await page.evaluate(
          ([font, cases]) =>
            (
              window as unknown as {
                __warpProbe: (
                  f: string,
                  c: ProbeCase[],
                  o: boolean,
                  l: undefined,
                  s: boolean,
                ) => Promise<ProbeResult[]>;
              }
            ).__warpProbe(font, cases, false, undefined, true),
          [readFileSync(FONT).toString('base64'), spacingCases] as const,
        );
        spaced = new Map(spacingCases.map((c, i) => [`${c.spc} ${c.box} ${c.preset}`, outSpaced[i]!]));
        expect(errors).toEqual([]);
        results = new Map();
        outlined = new Map();
        for (const [i, c] of probeCases.entries()) {
          results.set(keyOf(c), out[i]!);
          outlined.set(keyOf(c), outOn[i]!);
        }
        for (const [i, k] of Object.keys(ruleCases).entries()) {
          results.set(`rule ${k}`, out[probeCases.length + i]!);
          outlined.set(`rule ${k}`, outOn[probeCases.length + i]!);
        }
        strokeSliced = out[all.length - 1]!;
        strokeOutlined = outOn[all.length - 1]!;
      } finally {
        await browser.close();
      }
    }, 120_000);

    it('draws ink for every warp at every box', () => {
      for (const b of WARP_BOXES)
        for (const n of names) expect(at(b.key, n).ink, `${n} ${b.key}`).not.toBeNull();
    });

    it('Plain Text and the slants (one affine) fill their hull edge to edge, as LibreOffice does (per-line stretch)', () => {
      for (const b of WARP_BOXES)
        for (const n of ['textPlain', 'textSlantUp', 'textSlantDown']) {
          const ink = at(b.key, n).ink!;
          // The ends of the line are the ends of the box: the ink's left and right edges at the hull's.
          expect(Math.abs(ink[0] - 0), `${n} ${b.key} left ${ink[0]}`).toBeLessThanOrEqual(TOL);
          expect(Math.abs(ink[2] - b.w), `${n} ${b.key} right ${ink[2]}`).toBeLessThanOrEqual(TOL);
        }
      for (const b of WARP_BOXES) {
        const ink = at(b.key, 'textPlain').ink!;
        expect(delta(ink, [0, 0, b.w, b.h]), `textPlain ${b.key} ${ink}`).toBeLessThanOrEqual(TOL);
      }
    });

    it('keeps the ink of every two-arc warp inside its ECMA-376 hull within the probe tolerance', () => {
      for (const b of WARP_BOXES)
        for (const n of names) {
          const a = warpArcs(n, b.w, b.h)!;
          if (a.mode === 'path') continue;
          const ink = at(b.key, n).ink!;
          const hull = hullAt(n, b.w, b.h);
          // Rounded to a millionth: the hull's numbers carry the arithmetic of the arcs.
          const out =
            Math.round(
              Math.max(hull[0] - ink[0], hull[1] - ink[1], ink[2] - hull[2], ink[3] - hull[3]) * 1e6,
            ) / 1e6;
          expect(out, `${n} ${b.key}: ink ${ink} hull ${hull.map(Math.round)}`).toBeLessThanOrEqual(TOL);
        }
    });

    it('matches LibreOffice within tolerance + 6 px for the 35 warps LibreOffice draws as ECMA-376 does, but the measured ones', () => {
      const over: Record<string, number> = {};
      for (const n of names) {
        if (n in WARP_EXCEPTIONS) continue;
        let worst = 0;
        for (const b of WARP_BOXES)
          worst = Math.max(worst, delta(at(b.key, n).ink!, baseline.ink[b.key]![n]!));
        if (worst > LO_TOL) over[n] = worst;
      }
      expect(Object.keys(over).sort()).toEqual(Object.keys(MEASURED).sort());
      for (const [n, px] of Object.entries(over)) expect(px, n).toBeLessThanOrEqual(MEASURED[n]!.px);
    });

    it('BT1: spaced text (WARP_SPACING_ON) spans LibreOffice’s extent within tolerance + 6 px, but the measured ones', () => {
      const over: Record<string, number> = {};
      const all: Record<string, number> = {};
      for (const n of SPACING_PRESETS) {
        let worst = 0;
        for (const spc of WARP_SPACINGS)
          for (const b of WARP_BOXES) {
            const ink = spaced.get(`${spc} ${b.key} ${n}`)!.ink;
            expect(ink, `${n} ${b.key} spc ${spc}`).not.toBeNull();
            worst = Math.max(worst, delta(ink!, spacingBaseline.ink[spc]![b.key]![n]!));
          }
        all[n] = worst;
        if (worst > LO_TOL) over[n] = worst;
      }
      console.log(`BT1 spaced ink vs LibreOffice, worst px per preset: ${JSON.stringify(all)}`);
      expect(Object.keys(over).sort()).toEqual(Object.keys(SPACING_MEASURED).sort());
      for (const [n, px] of Object.entries(over)) expect(px, n).toBeLessThanOrEqual(SPACING_MEASURED[n]!.px);
    });

    it('puts a path warp’s baseline on its path: the letters stand a letter’s height outside Arch Up, Circle and Button', () => {
      for (const b of WARP_BOXES)
        for (const n of ['textArchUp', 'textButton', 'textCircle']) {
          const ink = at(b.key, n).ink!;
          const top = areaHull(n, b.w, b.h, 0)[1];
          // The highest ink is a letter's top standing on the path's highest point: an ascender's or a small letter's
          // height above it (no descender up there), not inside the path.
          expect(ink[1], `${n} ${b.key} top`).toBeGreaterThanOrEqual(top - ASC_PX - TOL);
          expect(ink[1], `${n} ${b.key} top`).toBeLessThanOrEqual(top - XH_PX + TOL);
        }
      // Arch Down: the text stands on the bowl; nothing at its lowest point hangs below the path by more than a descender.
      for (const b of WARP_BOXES) {
        const ink = at(b.key, 'textArchDown').ink!;
        const hull = hullAt('textArchDown', b.w, b.h);
        expect(ink[3], `textArchDown ${b.key} bottom`).toBeGreaterThanOrEqual(hull[3] - TOL);
        expect(ink[3], `textArchDown ${b.key} bottom`).toBeLessThanOrEqual(hull[3] + DESC_PX);
        expect(ink[1], `textArchDown ${b.key} top`).toBeGreaterThanOrEqual(hull[1] - ASC_PX - TOL);
      }
    });

    it('one line sits in the first area: Button’s and Button Pour’s ink is Arch Up’s and Arch Up Pour’s', () => {
      for (const b of WARP_BOXES) {
        expect(delta(at(b.key, 'textButton').ink!, at(b.key, 'textArchUp').ink!), b.key).toBeLessThanOrEqual(
          1,
        );
        expect(
          delta(at(b.key, 'textButtonPour').ink!, at(b.key, 'textArchUpPour').ink!),
          b.key,
        ).toBeLessThanOrEqual(1);
        // And a one-line Deflate-Inflate stays in its top area.
        const di = at(b.key, 'textDeflateInflate').ink!;
        expect(di[3], b.key).toBeLessThanOrEqual(areaHull('textDeflateInflate', b.w, b.h, 0)[3] + TOL);
      }
    });

    it('deals one line to each area: three lines on Button and Button Pour, two on Deflate-Inflate', () => {
      for (const k of ['buttonThree', 'buttonPourThree', 'deflateInflateTwo']) {
        const c = ruleCases[k]!;
        const r = rule(k);
        const areas = warpArcs(c.preset, c.w, c.h)!.areas;
        for (let i = 0; i < areas; i++) {
          const h = areaHull(c.preset, c.w, c.h, i);
          // Each area holds ink of its own line, well inside its band.
          const mid = (h[1] + h[3]) / 2;
          const band = Math.max(4, (h[3] - h[1]) / 4);
          expect(rowInk(r, mid - band, mid + band), `${k} area ${i} ${h.map(Math.round)}`).not.toBeNull();
        }
      }
      // A one-line Deflate-Inflate leaves its second area empty.
      const one = ruleCases.deflateInflateOne!;
      const h1 = areaHull(one.preset, one.w, one.h, 1);
      expect(rowInk(rule('deflateInflateOne'), (h1[1] + h1[3]) / 2, h1[3])).toBeNull();
    });

    // ── C3 X2 (B3a-c1): the outline path, injected on ─────────────────────────────────────────────────────────────
    // The measured rows' own ratchet (each at most its px) is the test above, which draws with the painter as shipped:
    // it judges the outline path the day WARP_OUTLINE_ON is turned on. Here: no new exception with outlines.
    it('C3 X2: with outlines, no warp differs from LibreOffice past tolerance + 6 px but the measured ones', () => {
      const over: Record<string, number> = {};
      const report: Record<string, [number, number]> = {};
      for (const n of names) {
        if (n in WARP_EXCEPTIONS) continue;
        let worst = 0;
        let before = 0;
        for (const b of WARP_BOXES) {
          worst = Math.max(worst, delta(outlined.get(`${b.key} ${n}`)!.ink!, baseline.ink[b.key]![n]!));
          before = Math.max(before, delta(at(b.key, n).ink!, baseline.ink[b.key]![n]!));
        }
        if (worst > LO_TOL) over[n] = worst;
        if (n in MEASURED) report[n] = [before, worst];
      }
      console.log(`C3 X2 measured rows, sliced vs outlined worst px: ${JSON.stringify(report)}`);
      for (const [n, px] of Object.entries(over))
        expect(n in MEASURED, `${n} differs by ${px} px with outlines`).toBe(true);
    });

    it('C3 X2: with outlines, the ink of every two-arc warp stays inside its hull and Plain Text fills its box', () => {
      for (const b of WARP_BOXES) {
        const plain = outlined.get(`${b.key} textPlain`)!.ink!;
        expect(delta(plain, [0, 0, b.w, b.h]), `textPlain ${b.key} ${plain}`).toBeLessThanOrEqual(TOL);
        for (const n of names) {
          if (warpArcs(n, b.w, b.h)!.mode === 'path') continue;
          const ink = outlined.get(`${b.key} ${n}`)!.ink!;
          const hull = hullAt(n, b.w, b.h);
          const out =
            Math.round(
              Math.max(hull[0] - ink[0], hull[1] - ink[1], ink[2] - hull[2], ink[3] - hull[3]) * 1e6,
            ) / 1e6;
          expect(out, `${n} ${b.key}: ink ${ink} hull ${hull.map(Math.round)}`).toBeLessThanOrEqual(TOL);
        }
      }
    });

    it('C3 X2 deepen: with outlines, a path warp’s glyphs bend along the path, standing on it as the turned glyphs do', () => {
      for (const b of WARP_BOXES) {
        for (const n of ['textArchUp', 'textButton', 'textCircle']) {
          const ink = outlined.get(`${b.key} ${n}`)!.ink!;
          const top = areaHull(n, b.w, b.h, 0)[1];
          expect(ink[1], `${n} ${b.key} top`).toBeGreaterThanOrEqual(top - ASC_PX - TOL);
          expect(ink[1], `${n} ${b.key} top`).toBeLessThanOrEqual(top - XH_PX + TOL);
        }
        const down = outlined.get(`${b.key} textArchDown`)!.ink!;
        const hull = hullAt('textArchDown', b.w, b.h);
        expect(down[3], `textArchDown ${b.key} bottom`).toBeGreaterThanOrEqual(hull[3] - TOL);
        expect(down[3], `textArchDown ${b.key} bottom`).toBeLessThanOrEqual(hull[3] + DESC_PX);
        // One line in the first area: Button's ink is Arch Up's.
        expect(
          delta(outlined.get(`${b.key} textButton`)!.ink!, outlined.get(`${b.key} textArchUp`)!.ink!),
          b.key,
        ).toBeLessThanOrEqual(1);
        // Bent, a glyph reaches at most a line's height (ascent and descent) from its path: no point runs away where
        // the path turns steeply (the ends of an arch, where a glyph's top spreads outward along the path's normal).
        for (const n of ['textArchUp', 'textArchDown', 'textCircle', 'textButton']) {
          const ink = outlined.get(`${b.key} ${n}`)!.ink!;
          const h = hullAt(n, b.w, b.h);
          const reach = ASC_PX + DESC_PX + TOL;
          const out = Math.max(h[0] - ink[0], h[1] - ink[1], ink[2] - h[2], ink[3] - h[3]);
          expect(out, `${n} ${b.key}: ink ${ink} hull ${h.map(Math.round)}`).toBeLessThanOrEqual(reach);
        }
      }
    });

    it("C3 X2: the outline stroke follows the warp at its width: a stretched 'H' stem's stroke is as wide at its top as at its bottom", () => {
      // The first ink run of a row: the stroke along the left stem's left edge.
      const firstRun = (r: ProbeResult, y: number): number => {
        const run = r.runs?.[Math.round(y) + MARGIN]?.[0];
        return run ? run[1] - run[0] : Number.NaN;
      };
      const ys = [0.3, 0.5, 0.7].map((f) => {
        const ink = strokeOutlined.ink!;
        return ink[1] + (ink[3] - ink[1]) * f;
      });
      const on = ys.map((y) => firstRun(strokeOutlined, y));
      const off = ys.map((y) => firstRun(strokeSliced, y));
      console.log(`C3 X2 stroke widths at 30/50/70 % (outlined vs sliced): ${on} vs ${off}`);
      // The text outline is stroked twice its width, half under the fill (text/paint.ts); plus a pixel of anti-aliasing.
      for (const w of on) expect(Math.abs(w - 2 * STROKE_PX), `${on}`).toBeLessThanOrEqual(2);
      expect(Math.max(...on) - Math.min(...on)).toBeLessThanOrEqual(1);
    });

    it('stretches each line across the whole width, a short line as the long one (per-line stretch)', () => {
      for (const k of ['plainTwoLines', 'waveTwoLines']) {
        const c = ruleCases[k]!;
        const r = rule(k);
        const top = rowInk(r, -40, c.h / 2 - 20);
        const bottom = rowInk(r, c.h / 2 + 20, c.h + 40);
        // 'WordArt Ag' is 407.5 px of ink at 80 px, 'Ag' 93.4 px.
        const stretch = { 'first line': c.w / 407.5, 'second line': c.w / 93.4 };
        for (const [what, ink] of [
          ['first line', top],
          ['second line', bottom],
        ] as const) {
          expect(ink, `${k} ${what}`).not.toBeNull();
          // The ink metrics a canvas gives are whole (or half) pixels of the flat line, so the ends of a line drawn
          // `stretch` times wider can be off by that many px: 'Ag' alone is stretched about 6.4 times on 600 px.
          const tol = TOL + stretch[what];
          expect(Math.abs(ink![0]), `${k} ${what} left ${ink![0]}`).toBeLessThanOrEqual(tol);
          expect(Math.abs(ink![1] - c.w), `${k} ${what} right ${ink![1]}`).toBeLessThanOrEqual(tol);
        }
      }
    });
  },
);
