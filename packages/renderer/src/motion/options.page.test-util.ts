import type { GeneratedSpec } from '@ordo/domain';
import { MOTION_CATALOG, type MotionFamilies, type MotionLayer } from './catalog.ts';
import {
  createMotionEngine,
  MOTION_SCENES,
  MOTION_START,
  motionScene,
  nextGrace,
  presetSpec,
} from './index.ts';
import { PALETTE } from './palettes.ts';
import { MOTION_RECIPE } from './size.ts';

/**
 * The page side of `options.browser.test.ts` and `golden/generated-thumbs.ts` for the options of the mixer: a small
 * picture that shows one option, all of them on a layer's thumbnail sheet, and whether each draws.
 */

/** The sheets the mixer shows (apps/operator mixerThumbs.ts): twelve to a row, in the catalogue's order. */
export const OPTION_SHEET = { perRow: 12, width: 160, height: 90 };

export const optionKeys = (layer: MotionLayer) =>
  (MOTION_CATALOG[layer] as MotionFamilies).flatMap(([, list]) => list.map(([key]) => key));

const SEED = 11;
const BASE: GeneratedSpec = {
  v: MOTION_RECIPE,
  field: 'haze',
  light: 'behind',
  colors: PALETTE.lapis,
  energy: 0.25,
  sun: 0.3,
  x: 0.1,
  seed: SEED,
};

/** A picture that shows option `key` of `layer`, the same setting for every option of a layer. */
export function optionDemo(layer: MotionLayer, key: string): GeneratedSpec {
  switch (layer) {
    case 'field':
      return { ...BASE, field: key, light: 'corner', colors: PALETTE.beeswax };
    case 'light':
      return { ...BASE, field: key === 'hill' ? 'plain' : 'void', light: key, colors: PALETTE.iris };
    case 'shade':
      return { ...BASE, shade: key, colors: PALETTE.beeswax };
    case 'shape':
      return { ...BASE, field: 'void', light: 'corner', shape: key, colors: PALETTE.galilee };
    case 'dust':
      return { ...BASE, field: 'void', light: 'corner', dust: key, colors: PALETTE.vermilion };
    case 'symbol':
      return {
        ...BASE,
        symbol: key,
        symbolStyle: 'stand',
        colors: PALETTE.wheat,
        x: 0,
        y: -0.36,
        height: 0.72,
      };
    case 'symbolStyle':
      return {
        ...BASE,
        field: 'void',
        symbol: 'cross',
        symbolStyle: key,
        colors: PALETTE.midnight,
        y: -0.36,
        height: 0.72,
      };
    case 'grace':
      return { ...BASE, field: 'void', light: 'corner', grace: key, colors: PALETTE.midnight };
    case 'mirror':
      return { ...BASE, light: 'aurora', shade: 'palms', mirror: key, colors: PALETTE.iris };
    case 'finish': {
      const { preset: _, grace: __, ...hill } = presetSpec(MOTION_SCENES.find((s) => s.name === 'The Hill')!);
      return { ...hill, finish: key };
    }
    case 'blend':
      return {
        ...BASE,
        shade: 'gothic',
        shadeBlend: key,
        shape: 'rings',
        shapeBlend: key,
        dust: 'petals',
        dustBlend: key,
      };
  }
}

/** The time an option shows itself: a passing thing is in the middle of its way. */
const momentOf = (layer: MotionLayer) =>
  layer === 'grace' ? nextGrace(SEED, MOTION_START) + 8500 : MOTION_START;

function setup(width: number, height: number) {
  const canvas = document.createElement('canvas');
  const errors: string[] = [];
  const engine = createMotionEngine(canvas, {
    width,
    height,
    divide: 2,
    software: true,
    onError: (m) => errors.push(m),
  });
  if (!engine) throw new Error('no WebGL 2');
  return { canvas, engine, errors };
}

/** Draws every `step`th option from the `from`th, small; answers what is wrong, by option. */
export function checkOptions(from: number, step: number): { drawn: number; bad: string[] } {
  const [w, h] = [160, 90];
  const { canvas, engine, errors } = setup(w, h);
  const gl = canvas.getContext('webgl2')!;
  const px = new Uint8Array(w * h * 4);
  const all = (Object.keys(MOTION_CATALOG) as MotionLayer[]).flatMap((layer) =>
    optionKeys(layer).map((key) => ({ layer, key })),
  );
  const bad: string[] = [];
  let drawn = 0;
  for (let i = from; i < all.length; i += step) {
    const { layer, key } = all[i]!;
    const scene = motionScene(optionDemo(layer, key));
    const state = !scene
      ? 'not known'
      : engine.prepare(scene, true) !== 'ready' || !engine.draw(scene, momentOf(layer))
        ? (errors.pop() ?? 'not drawn')
        : '';
    if (!state) {
      drawn++;
      gl.readPixels(0, 0, w, h, gl.RGBA, gl.UNSIGNED_BYTE, px);
      let top = 0;
      let sum = 0;
      for (let k = 0; k < px.length; k += 4) {
        const y = (0.2126 * px[k]! + 0.7152 * px[k + 1]! + 0.0722 * px[k + 2]!) / 255;
        sum += y;
        if (y > top) top = y;
      }
      const mean = sum / (w * h);
      if (top < 0.04) bad.push(`${layer}/${key}: black, brightest ${top.toFixed(3)}`);
      if (mean > 0.42) bad.push(`${layer}/${key}: too light for words, ${mean.toFixed(2)}`);
    } else bad.push(`${layer}/${key}: ${state}`);
  }
  engine.dispose();
  return { drawn, bad };
}

/** A layer's thumbnail sheet as a WebP data URL. */
export function drawOptions(layer: MotionLayer, quality: number): string {
  const { canvas, engine } = setup(OPTION_SHEET.width * 3, OPTION_SHEET.height * 3);
  const keys = optionKeys(layer);
  const sheet = document.createElement('canvas');
  sheet.width = OPTION_SHEET.perRow * OPTION_SHEET.width;
  sheet.height = Math.ceil(keys.length / OPTION_SHEET.perRow) * OPTION_SHEET.height;
  const ctx = sheet.getContext('2d')!;
  ctx.imageSmoothingQuality = 'high';
  // Lighter than the screens show it: at this size, dark enough for words is too dark to tell two options apart.
  ctx.filter = 'brightness(1.9)';
  keys.forEach((key, i) => {
    const scene = motionScene(optionDemo(layer, key));
    if (!scene || engine.prepare(scene, true) !== 'ready' || !engine.draw(scene, momentOf(layer)))
      throw new Error(`${layer}/${key} was not drawn`);
    ctx.drawImage(
      canvas,
      (i % OPTION_SHEET.perRow) * OPTION_SHEET.width,
      Math.floor(i / OPTION_SHEET.perRow) * OPTION_SHEET.height,
      OPTION_SHEET.width,
      OPTION_SHEET.height,
    );
  });
  engine.dispose();
  return sheet.toDataURL('image/webp', quality);
}
