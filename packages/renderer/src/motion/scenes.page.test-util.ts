import { createMotionEngine, MOTION_SCENES, MOTION_START, motionScene, presetSpec } from './index.ts';
import { checkOptions, drawOptions } from './options.page.test-util.ts';

/**
 * The page of `scenes.browser.test.ts` and of `golden/generated-thumbs.ts`: draws the picker's scenes with the engine
 * the screens use, checks each and lays their stills out as the picker's thumbnail sheet.
 */

/** The sheet the picker shows (apps/operator GeneratedScenes.tsx): eight stills to a row, in the list's order. */
export const SHEET = { perRow: 8, width: 240, height: 135 };

export type SceneCheck = {
  name: string;
  /** 'drawn', or what kept it from being drawn. */
  state: string;
  /** The still's average and brightest luminance, 0 to 1 (screen values). */
  mean: number;
  max: number;
  /** The largest channel difference of the same moment drawn twice, another scene between: 0 for a function of time. */
  again: number;
  /** The average channel difference, 0-255, of the picture a minute later: what moves. */
  moved: number;
  /** The average channel difference, 0-255, from this scene's cell of the thumbnail sheet, both as 24 x 15 blocks. */
  thumb: number;
};

const W = 960;
const H = 540;

export function setup() {
  const canvas = document.createElement('canvas');
  const errors: string[] = [];
  const engine = createMotionEngine(canvas, {
    width: W,
    height: H,
    software: true,
    onError: (m) => errors.push(m),
  });
  if (!engine) throw new Error('no WebGL 2');
  const read = () => {
    const gl = canvas.getContext('webgl2')!;
    const px = new Uint8Array(W * H * 4);
    gl.readPixels(0, 0, W, H, gl.RGBA, gl.UNSIGNED_BYTE, px);
    return px;
  };
  return { canvas, engine, errors, read };
}

const BLOCKS = { across: 24, down: 15 };

/**
 * A picture as 24 x 15 blocks, each the average of all its pixels, so that neither the grain nor the sheet's
 * compression and size count. (Letting a canvas shrink it skips pixels: that alone was worth up to 4 levels, more
 * or less of them from one computer to the next.) `up`: the first row is the lowest, as WebGL reads it.
 */
function blocks(px: ArrayLike<number>, width: number, height: number, up = false): number[] {
  const [bw, bh] = [width / BLOCKS.across, height / BLOCKS.down];
  const sums = new Array<number>(BLOCKS.across * BLOCKS.down * 4).fill(0);
  for (let y = 0; y < height; y++) {
    const row = Math.floor((up ? height - 1 - y : y) / bh) * BLOCKS.across;
    for (let x = 0; x < width; x++) {
      const to = (row + Math.floor(x / bw)) * 4;
      for (let k = 0; k < 4; k++) sums[to + k]! += px[(y * width + x) * 4 + k]!;
    }
  }
  return sums.map((v) => v / (bw * bh));
}

const between = (a: ArrayLike<number>, b: ArrayLike<number>) => {
  let sum = 0;
  let max = 0;
  for (let i = 0; i < a.length; i++) {
    const d = Math.abs(a[i]! - b[i]!);
    sum += d;
    if (d > max) max = d;
  }
  // The alpha of both is 255: three channels of four differ.
  return { mean: sum / (a.length * 0.75), max };
};

/** Checks every `step`th scene from the `from`th; several pages share the list. */
export async function checkScenes(from: number, step: number, sheet: string): Promise<SceneCheck[]> {
  const { engine, errors, read } = setup();
  const img = new Image();
  img.src = sheet;
  await img.decode();
  const thumbs = document.createElement('canvas');
  thumbs.width = img.width;
  thumbs.height = img.height;
  const ctx = thumbs.getContext('2d', { willReadFrequently: true })!;
  ctx.drawImage(img, 0, 0);
  const out: SceneCheck[] = [];
  const other = motionScene(presetSpec(MOTION_SCENES[0]!))!;
  for (let i = from; i < MOTION_SCENES.length; i += step) {
    const p = MOTION_SCENES[i]!;
    const scene = motionScene(presetSpec(p));
    const row: SceneCheck = { name: p.name, state: 'drawn', mean: 0, max: 0, again: 0, moved: 0, thumb: 0 };
    out.push(row);
    if (!scene) {
      row.state = 'an option of it does not exist';
      continue;
    }
    if (engine.prepare(scene, true) !== 'ready' || !engine.draw(scene, MOTION_START)) {
      row.state = errors.pop() ?? 'not drawn';
      continue;
    }
    const still = read();
    let sum = 0;
    for (let k = 0; k < still.length; k += 4) {
      const y = (0.2126 * still[k]! + 0.7152 * still[k + 1]! + 0.0722 * still[k + 2]!) / 255;
      sum += y;
      if (y > row.max) row.max = y;
    }
    row.mean = sum / (W * H);
    const { width, height } = SHEET;
    const at = [(i % SHEET.perRow) * width, Math.floor(i / SHEET.perRow) * height] as const;
    const cell = ctx.getImageData(...at, width, height).data;
    row.thumb = between(blocks(still, W, H, true), blocks(cell, width, height)).mean;
    engine.draw(scene, MOTION_START + 60_000);
    row.moved = between(still, read()).mean;
    engine.prepare(other, true);
    engine.draw(other, MOTION_START);
    engine.draw(scene, MOTION_START);
    row.again = between(still, read()).max;
  }
  engine.dispose();
  return out;
}

/** The thumbnail sheet as a WebP data URL. */
export function drawSheet(quality: number): string {
  const { canvas, engine } = setup();
  const sheet = document.createElement('canvas');
  sheet.width = SHEET.perRow * SHEET.width;
  sheet.height = Math.ceil(MOTION_SCENES.length / SHEET.perRow) * SHEET.height;
  const ctx = sheet.getContext('2d')!;
  ctx.imageSmoothingQuality = 'high';
  MOTION_SCENES.forEach((p, i) => {
    const scene = motionScene(presetSpec(p));
    if (!scene || engine.prepare(scene, true) !== 'ready' || !engine.draw(scene, MOTION_START))
      throw new Error(`${p.name} was not drawn`);
    const [x, y] = [(i % SHEET.perRow) * SHEET.width, Math.floor(i / SHEET.perRow) * SHEET.height];
    ctx.drawImage(canvas, x, y, SHEET.width, SHEET.height);
  });
  engine.dispose();
  return sheet.toDataURL('image/webp', quality);
}

Object.assign(window, {
  __checkScenes: checkScenes,
  __drawSheet: drawSheet,
  __checkOptions: checkOptions,
  __drawOptions: drawOptions,
});
