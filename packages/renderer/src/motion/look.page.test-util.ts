import type { GeneratedSpec } from '@ordo/domain';
import { MOTION_CATALOG, type MotionFamilies, type MotionLayer } from './catalog.ts';
import { createMotionEngine, MOTION_SCENES, MOTION_START, motionScene, presetSpec } from './index.ts';
import { PALETTE } from './palettes.ts';
import { offSheet, type Readable, readable, setup, worse } from './scenes.page.test-util.ts';
import { MOTION_RECIPE } from './size.ts';

/** The page of `look.browser.test.ts`: how the light is drawn, now and in the recipes that songs hold already. */

/**
 * Recipes of an earlier version beside their pictures of the time, a sheet with all of them at each of `moments` (ms):
 * the average channel difference of each, 0-255.
 */
export async function checkOld(
  specs: readonly GeneratedSpec[],
  sheet: string,
  moments: readonly number[] = [0],
): Promise<number[]> {
  const { engine, read } = setup();
  const off = await offSheet(sheet);
  const out = specs.flatMap((spec, i) => {
    const scene = motionScene(spec);
    const ready = scene && engine.prepare(scene, true) === 'ready';
    return moments.map((ms, m) =>
      ready && engine.draw(scene, MOTION_START + ms) ? off(read(), m * specs.length + i) : 255,
    );
  });
  engine.dispose();
  return out;
}

/** A row of numbers from 0 to 1 that is the same every time (mulberry32). */
function numbers(seed: number): () => number {
  let a = seed;
  return () => {
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

const keys = (layer: MotionLayer) =>
  (MOTION_CATALOG[layer] as MotionFamilies).flatMap(([, list]) => list.map(([key]) => key));
const PLACES = [undefined, 'top', 'bottom'] as const;

/** Anything the mixer can be set to, with no taste at all: every layer, blend and finish, and colours up to white. */
export function anyRecipe(n: number): GeneratedSpec {
  const next = numbers(n * 7919 + 1);
  const one = <T>(list: readonly T[]) => list[Math.floor(next() * list.length)]!;
  const maybe = (layer: MotionLayer, odds: number) => (next() < odds ? one(keys(layer)) : undefined);
  const colour = () =>
    `#${Array.from({ length: 3 }, () =>
      Math.floor(next() * 256)
        .toString(16)
        .padStart(2, '0'),
    ).join('')}`;
  const light = one(keys('light'));
  const spec: GeneratedSpec = {
    v: MOTION_RECIPE,
    field: light === 'hill' ? 'plain' : one(keys('field')),
    light,
    shade: maybe('shade', 0.5),
    shadeBlend: maybe('blend', 0.5),
    shape: maybe('shape', 0.35),
    shapeBlend: maybe('blend', 0.5),
    dust: maybe('dust', 0.5),
    dustBlend: maybe('blend', 0.5),
    mirror: maybe('mirror', 0.25),
    finish: maybe('finish', 0.5),
    colors:
      next() < 0.5 ? one(Object.values(PALETTE)) : [colour(), colour(), next() < 0.3 ? '#ffffff' : colour()],
    energy: next(),
    sun: next(),
    x: next() - 0.5,
    seed: Math.floor(next() * 10_000),
    words: PLACES[n % 3],
  };
  if (next() < 0.4)
    Object.assign(spec, { symbol: one(keys('symbol')), symbolStyle: one(keys('symbolStyle')) });
  return spec;
}

/** Every `step`th of `count` such recipes: the least contrast of white words, and what was not drawn. */
export function checkAny(
  from: number,
  step: number,
  count: number,
): { spec: GeneratedSpec; words: Readable }[] {
  const { engine, errors, read } = setup();
  const out = [];
  for (let n = from; n < count; n += step) {
    const spec = anyRecipe(n);
    const scene = motionScene(spec);
    if (!scene || engine.prepare(scene, true) !== 'ready')
      throw new Error(`${JSON.stringify(spec)}: ${errors.pop() ?? 'not known'}`);
    let words: Readable = { two: 21, four: 21 };
    for (const at of [0, 37_000]) {
      engine.draw(scene, MOTION_START + at);
      words = worse(words, readable(read(), spec.words));
    }
    out.push({ spec, words });
  }
  engine.dispose();
  return out;
}

/**
 * The moon's path on the water, twice a second for `seconds`: how light it is as the eye sees it (L*, 0 to 100), over
 * the lower part of the picture below the moon.
 */
export function pathOfTheMoon(seconds: number): number[] {
  const canvas = document.createElement('canvas');
  const [w, h] = [640, 360];
  const engine = createMotionEngine(canvas, { width: w, height: h, divide: 1, software: true })!;
  const scene = motionScene({
    v: MOTION_RECIPE,
    field: 'void',
    light: 'moonpath',
    colors: ['#041030', '#1c4a9c', '#ffb080'],
    energy: 0.7,
    sun: 0.5,
    x: 0,
    seed: 1234,
  })!;
  engine.prepare(scene, true);
  const gl = canvas.getContext('webgl2')!;
  const [x, y, bw, bh] = [w * 0.42, 0, w * 0.16, h * 0.36].map(Math.round) as [
    number,
    number,
    number,
    number,
  ];
  const px = new Uint8Array(bw * bh * 4);
  const out = Array.from({ length: seconds * 2 }, (_, i) => {
    engine.draw(scene, MOTION_START + i * 500);
    gl.readPixels(x, y, bw, bh, gl.RGBA, gl.UNSIGNED_BYTE, px);
    let sum = 0;
    for (let k = 0; k < px.length; k += 4)
      sum += [0.2126, 0.7152, 0.0722].reduce((l, c, j) => l + c * (px[k + j]! / 255) ** 2.2, 0);
    return 116 * Math.cbrt(sum / (bw * bh)) - 16;
  });
  engine.dispose();
  return out;
}

/**
 * The City on a Hill passing to the left, `frames` pictures at 60 a second in the size the layers are drawn in: how many
 * dots of a picture go up and down again at once (3 levels of 255 each way). It flickered where an edge was hard.
 */
export function flicker(frames: number): number {
  const canvas = document.createElement('canvas');
  const [w, h] = [640, 360];
  const engine = createMotionEngine(canvas, { width: w, height: h, divide: 1, software: true })!;
  const scene = motionScene({
    ...presetSpec(MOTION_SCENES.find((s) => s.name === 'City on a Hill')!),
    pan: 'left',
  })!;
  engine.prepare(scene, true);
  const gl = canvas.getContext('webgl2')!;
  const px = new Uint8Array(w * h * 4);
  const seen = Array.from({ length: frames }, (_, i) => {
    engine.draw(scene, MOTION_START + 14_000 + (i * 1000) / 60);
    gl.readPixels(0, 0, w, h, gl.RGBA, gl.UNSIGNED_BYTE, px);
    return Float32Array.from({ length: w * h }, (_, k) => (px[k * 4]! + px[k * 4 + 1]! + px[k * 4 + 2]!) / 3);
  });
  engine.dispose();
  let dots = 0;
  for (let f = 2; f < frames; f++)
    for (let k = 0; k < w * h; k++) {
      const [a, b] = [seen[f - 1]![k]! - seen[f - 2]![k]!, seen[f]![k]! - seen[f - 1]![k]!];
      if (a * b < 0 && Math.min(Math.abs(a), Math.abs(b)) > 3) dots++;
    }
  return dots / (frames - 2);
}

Object.assign(window, {
  __flicker: flicker,
  __checkOld: checkOld,
  __checkAny: checkAny,
  __pathOfTheMoon: pathOfTheMoon,
});
