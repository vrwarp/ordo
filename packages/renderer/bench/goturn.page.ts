import type { ChartData, ImageObject, ShapeObject, Slide, SlideObject } from '@ordo/domain';
import { CHART_DRAW_COST, CHART_SLIDE_COST, chartDrawCost } from '@ordo/domain/chartCost.ts';
import { registerChartLoader } from '../src/chart/loader.ts';
import { chartLayoutCount } from '../src/chart/draw.ts';
import { chartWarmers, setChartsAhead } from '../src/chart/warm.ts';
import { pictureEffectWarmers } from '../src/effect-warm.ts';
import { clearEffectCache, effectWork } from '../src/effects.ts';
import { type PictureTarget, preparePicture } from '../src/picture.ts';
import { loadShapeDrawers, shapeDrawerRegistered } from '../src/shape.ts';
import { spriteCache } from '../src/spritecache.ts';
import { drawSlide2D, type ImageLookup } from '../src/text2d.ts';
import { messagePost, runGo } from './goturn.timing.ts';

/**
 * Browser side of the GO draw-turn bench (deepen round 2, d2-MEM item 3; runner: goturn.ts). A hurried GO to a cold
 * slide draws it in one synchronous turn of the output's asset worker: the B2 composite's picture target copied, then
 * the slide drawn over it. Charts (track K) have no prepare step and no unit, so they are drawn in that turn, within
 * `CHART_DRAW_COST` each and `CHART_SLIDE_COST` a slide; picture effects (C3 X1 shadow, B5 reflection, inner shadow,
 * soft edge) are drawn from prepared bitmaps (the inner shadow and soft edge are part of the prepared pixels, made in
 * prepare steps), their shadow and reflection layers made in the turn when the effect cache is cold, within the slide's
 * effect budget (`geombudget.ts`). Each GO here empties the effect cache and the sprite cache's 'effect' share first
 * (the cold case), draws the target and the slide, and takes the canvas's bitmap (`transferToImageBitmap`, as the
 * draw turn transfers its result). Headless Chromium, CPU canvases (`willReadFrequently`, as the asset worker's).
 */

export type Stats = { p50: number; p95: number; max: number; n: number };
export type GoRow = {
  name: string;
  width: number;
  first: number;
  steady: Stats;
  warm: Stats;
  /** The GO with the effect layers made first, one picture a turn (`pictureEffectWarmers`): its longest task. */
  stepped: Stats;
  /** Its draw turn alone, and the longest of its picture turns. */
  steppedDraw: Stats;
  steppedTurn: Stats;
  /**
   * From the GO to the picture sent (the draw turn's end), every yield to the lane scheduler between the turns
   * included (goturn.timing.ts `runGo`): the draft's one-turn GO and the stepped GO, measured the same way.
   */
  steadySent: Stats;
  steppedSent: Stats;
  /** Chart layouts the stepped GO's draw turn still made (0 with `CHARTS_AHEAD_ON`: the warm turns made them), max. */
  drawLayouts: number;
  /** Effect-layer px the stepped GO's draw turn still made (0: the warm turns made every layer it drew), max. */
  drawFxPx: number;
  /** The stepped GOs whose draw turn passed 50 ms: its ms and the effect-layer px it made. */
  slowDraws: { ms: number; px: number }[];
  turns: number;
  chartCost: number;
};
export type GoReport = { rows: GoRow[]; chartsLoaded: boolean };

const BLACK = (a: number) => ({ r: 0, g: 0, b: 0, a });

/** A chart of `series` x `points` bars with value labels: cost `series * points * 2`. */
function barChart(series: number, points: number): ChartData {
  const categories = Array.from({ length: points }, (_, i) => `Cat ${i + 1}`);
  return {
    unit: 2,
    categories,
    groups: [
      {
        kind: 'bar',
        dir: 'col',
        grouping: 'clustered',
        labels: { show: ['value'], pos: 'outEnd', text: 1 },
        series: Array.from({ length: series }, (_, s) => ({
          name: `Series ${s + 1}`,
          values: categories.map((_, j) => ((s + 1) * 37 + j * 13) % 1000),
          fill: s % 8,
        })),
      },
    ],
    axes: [
      { dim: 'x', kind: 'cat', pos: 'b' },
      { dim: 'y', kind: 'val', pos: 'l', grid: 0 },
    ],
    legend: { pos: 'r', text: 0 },
    title: { text: 'Attendance by week', style: 2 },
    fills: Array.from({ length: 8 }, (_, i) => ({ color: { r: 30 * i, g: 100, b: 200 - 20 * i, a: 1 } })),
    lines: [{ width: 2, color: { r: 128, g: 128, b: 128, a: 1 } }],
    texts: [
      { fontFamily: 'sans-serif', fontSizePx: 18, color: { r: 0, g: 0, b: 0, a: 1 } },
      { fontFamily: 'sans-serif', fontSizePx: 14, color: { r: 0, g: 0, b: 0, a: 1 } },
      { fontFamily: 'sans-serif', fontSizePx: 36, color: { r: 0, g: 0, b: 0, a: 1 } },
    ],
  } as unknown as ChartData;
}

function chart(id: string, box: [number, number, number, number], d: ChartData): ShapeObject {
  return {
    id,
    type: 'shape',
    box: { x: box[0], y: box[1], w: box[2], h: box[3], rotation: 0 },
    shape: 'rect',
    opacity: 1,
    radius: 0,
    chart: d,
  } as ShapeObject;
}

function image(id: string, box: [number, number, number, number], extra: Partial<ImageObject>): ImageObject {
  return {
    id,
    type: 'image',
    box: { x: box[0], y: box[1], w: box[2], h: box[3], rotation: 0 },
    mediaId: 'photo',
    fit: 'cover',
    opacity: 1,
    radius: 0,
    ...extra,
  };
}

const REFL = { dist: 0, blur: 0.67, stA: 0.5, stPos: 0, endA: 0.003, endPos: 0.9 };
const SHADOW = { dx: 12, dy: 12, blur: 24, color: BLACK(0.6) };
const INNER = { dx: 0, dy: 8, blur: 16, color: BLACK(0.6) };
const ALL_FX = { reflection: REFL, shadow: SHADOW, innerShadow: INNER, softEdge: 12 };

/** Two charts at `CHART_DRAW_COST` each: the slide at `CHART_SLIDE_COST`. */
const CHARTS: SlideObject[] = [
  chart('c1', [40, 60, 900, 960], barChart(4, CHART_DRAW_COST / 8)),
  chart('c2', [980, 60, 900, 960], barChart(4, CHART_DRAW_COST / 8)),
];
/** Four large pictures with every picture effect (the slide's effect budget takes what it can, the rest legacy). */
const PICTURES: SlideObject[] = [
  image('p1', [40, 40, 900, 460], ALL_FX),
  image('p2', [980, 40, 900, 460], ALL_FX),
  image('p3', [40, 560, 900, 460], { shadow: SHADOW, reflection: REFL }),
  image('p4', [980, 560, 900, 460], { shadow: SHADOW }),
];
/** A full-frame picture with a shadow and a reflection (the largest single effect layers). */
const FULL: SlideObject[] = [
  image('f', [0, 40, 1920, 640], { shadow: SHADOW, reflection: REFL, innerShadow: INNER }),
];

export const GO_CASES: readonly [string, Slide][] = [
  ['charts at the slide cap (2 x 1,024)', { id: 'go-charts', objects: CHARTS }],
  ['four pictures with effects', { id: 'go-pictures', objects: PICTURES }],
  ['full-width picture: shadow, reflection, inner shadow', { id: 'go-full', objects: FULL }],
  [
    'charts at the cap over four pictures with effects',
    {
      id: 'go-both',
      objects: [...PICTURES, ...CHARTS.map((c) => ({ ...c, box: { ...c.box, y: 300, h: 700 } }))],
    },
  ],
];

/** A photo-like source: gradients and noise, 4000 x 1500. */
function photo(): OffscreenCanvas {
  const w = 4000;
  const h = 1500;
  const c = new OffscreenCanvas(w, h);
  const x = c.getContext('2d')!;
  const g = x.createLinearGradient(0, 0, w, h);
  g.addColorStop(0, '#2a5d9f');
  g.addColorStop(0.5, '#e0a040');
  g.addColorStop(1, '#3a8040');
  x.fillStyle = g;
  x.fillRect(0, 0, w, h);
  let s = 7;
  const rnd = () => {
    s = (s * 1103515245 + 12345) & 0x7fffffff;
    return s / 0x7fffffff;
  };
  for (let i = 0; i < 4000; i++) {
    x.fillStyle = `rgba(${(rnd() * 255) | 0},${(rnd() * 255) | 0},${(rnd() * 255) | 0},0.5)`;
    x.fillRect(rnd() * w, rnd() * h, 10 + rnd() * 120, 10 + rnd() * 120);
  }
  return c;
}

function stats(xs: number[]): Stats {
  const s = [...xs].sort((a, b) => a - b);
  const at = (q: number) => s[Math.min(s.length - 1, Math.floor(q * s.length))]!;
  return { p50: at(0.5), p95: at(0.95), max: s[s.length - 1]!, n: s.length };
}

const post = messagePost();
const tick = () => new Promise<void>((r) => post(r));
const now = () => performance.now();
const fxPx = () => {
  const w = effectWork();
  return w.full + w.reduced;
};

export async function goTurn(iterations: number, only?: string, chartsAhead = true): Promise<GoReport> {
  registerChartLoader(true);
  // d/svc 5 (`CHARTS_AHEAD_ON`): the stepped GO lays each chart out in a turn of its own after the picture-effect
  // turns, as the asset worker does; `--charts inturn` runs it off (0.15.0: laid out in the draw turn).
  setChartsAhead(chartsAhead);
  const scratch = new OffscreenCanvas(8, 8).getContext('2d', { willReadFrequently: true });
  const all = GO_CASES.flatMap(([, s]) => s.objects);
  await loadShapeDrawers(all);
  const src = photo();
  const rows: GoRow[] = [];
  for (const [name, slide] of GO_CASES) {
    if (only && !name.includes(only)) continue;
    let chartCost = 0;
    for (const o of slide.objects) if (o.type === 'shape' && o.chart) chartCost += chartDrawCost(o.chart);
    for (const width of [1920, 3840]) {
      const height = (width * 9) / 16;
      const scale = width / 1920;
      const canvas = new OffscreenCanvas(width, height);
      const ctx = canvas.getContext('2d', { willReadFrequently: true })!;
      // The composite's picture target (as the asset worker's, made ahead) and each picture's prepared bitmap.
      const tc = new OffscreenCanvas(width, height);
      const tx = tc.getContext('2d')!;
      tx.fillStyle = '#26384a';
      tx.fillRect(0, 0, width, height);
      const target = tc.transferToImageBitmap();
      const made = new Map<string, ImageBitmap>();
      const lookup: ImageLookup = (_id, t?: PictureTarget) => {
        if (!t) return src;
        let b = made.get(t.key);
        if (!b) {
          b = preparePicture(src, t);
          if (b) made.set(t.key, b);
        }
        return b ?? src;
      };
      const cool = () => {
        clearEffectCache();
        spriteCache.clear('effect');
      };
      // The draw turn: the target copied, the slide drawn over it, the canvas's bitmap taken (and sent).
      let drawPx = 0;
      let drawLayouts = 0;
      // The slide a GO draws: a fresh copy each GO, made before its timing (as before this bench measured the GO).
      let s: Slide = slide;
      const draw = () => {
        const px0 = fxPx();
        const l0 = chartLayoutCount.n;
        ctx.setTransform(1, 0, 0, 1, 0, 0);
        ctx.clearRect(0, 0, width, height);
        ctx.drawImage(target, 0, 0);
        drawSlide2D(ctx, s, { scale, images: lookup, isSong: false });
        canvas.transferToImageBitmap().close();
        drawPx = fxPx() - px0;
        drawLayouts = chartLayoutCount.n - l0;
      };
      // The draft's GO: the draw turn alone, after one lane yield (cold: the effect layers made in it).
      const go = async (cold = true) => {
        if (cold) cool();
        await tick();
        s = structuredClone(slide);
        return runGo({ turns: [], draw, post, now });
      };
      // The prepared bitmaps are made before the timing (the job's prepare steps).
      await go();
      const first = (await go()).draw;
      for (let i = 0; i < 3; i++) await go();
      const steady: number[] = [];
      const steadySent: number[] = [];
      for (let i = 0; i < iterations; i++) {
        const g = await go();
        steady.push(g.draw);
        steadySent.push(g.sent);
      }
      // The same GO with the effect layers already made (an armed draw made them): what moving them out leaves.
      const warm: number[] = [];
      for (let i = 0; i < iterations; i++) warm.push((await go(false)).draw);
      // The GO as the asset worker runs it (d2-MEM): each picture's layers made in a turn of its own, then the draw.
      const stepped: number[] = [];
      const steppedDraw: number[] = [];
      const steppedTurn: number[] = [];
      const steppedSent: number[] = [];
      const slowDraws: { ms: number; px: number }[] = [];
      let drawFxPx = 0;
      let maxDrawLayouts = 0;
      let turns = 0;
      for (let i = 0; i < iterations + 3; i++) {
        cool();
        s = structuredClone(slide);
        const warmers = [
          ...pictureEffectWarmers(slide, undefined, scale, lookup, { w: width, h: height }),
          // The very objects the draw paints (the memo is keyed by the clamped chart data's identity).
          ...chartWarmers(s, scale, () => scratch),
        ];
        turns = warmers.length;
        await tick();
        const g = await runGo({ turns: warmers, draw, post, now });
        if (i < 3) continue;
        stepped.push(g.longest);
        steppedDraw.push(g.draw);
        steppedTurn.push(g.longestTurn);
        steppedSent.push(g.sent);
        drawFxPx = Math.max(drawFxPx, drawPx);
        maxDrawLayouts = Math.max(maxDrawLayouts, drawLayouts);
        if (g.draw > 50) slowDraws.push({ ms: g.draw, px: drawPx });
      }
      rows.push({
        name,
        width,
        first,
        steady: stats(steady),
        warm: stats(warm),
        stepped: stats(stepped),
        steppedDraw: stats(steppedDraw),
        steppedTurn: stats(steppedTurn),
        steadySent: stats(steadySent),
        steppedSent: stats(steppedSent),
        drawFxPx,
        drawLayouts: maxDrawLayouts,
        slowDraws,
        turns,
        chartCost,
      });
      target.close();
      for (const b of made.values()) b.close();
    }
  }
  return { rows, chartsLoaded: shapeDrawerRegistered('chart') && CHART_SLIDE_COST === 2 * CHART_DRAW_COST };
}

(window as unknown as { __goturn: typeof goTurn }).__goturn = goTurn;
