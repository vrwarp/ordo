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
  /** The average channel difference, 0-255, from this scene's cell of the thumbnail sheet, both 24 x 14 blocks. */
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
  const small = document.createElement('canvas');
  const ctx = small.getContext('2d', { willReadFrequently: true })!;
  /** A picture as 24 x 14 blocks: averages, so the sheet's compression and size do not count. */
  const blocks = (src: CanvasImageSource, sx: number, sy: number, sw: number, sh: number) => {
    // Halved step by step: one big reduction samples too few pixels to be an average.
    let [w, h] = [Math.min(sw, 384), Math.min(sh, 224)];
    small.width = w;
    small.height = h;
    ctx.drawImage(src, sx, sy, sw, sh, 0, 0, w, h);
    while (w > 24) {
      const [nw, nh] = [Math.max(24, w >> 1), Math.max(14, h >> 1)];
      ctx.drawImage(small, 0, 0, w, h, 0, 0, nw, nh);
      [w, h] = [nw, nh];
    }
    return ctx.getImageData(0, 0, 24, 14).data;
  };
  const read = () => {
    const gl = canvas.getContext('webgl2')!;
    const px = new Uint8Array(W * H * 4);
    gl.readPixels(0, 0, W, H, gl.RGBA, gl.UNSIGNED_BYTE, px);
    return px;
  };
  return { canvas, engine, errors, blocks, read };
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
  const { canvas, engine, errors, blocks, read } = setup();
  const img = new Image();
  img.src = sheet;
  await img.decode();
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
    const cell = blocks(
      img,
      (i % SHEET.perRow) * SHEET.width,
      Math.floor(i / SHEET.perRow) * SHEET.height,
      SHEET.width,
      SHEET.height,
    );
    engine.draw(scene, MOTION_START);
    row.thumb = between(blocks(canvas, 0, 0, W, H), cell).mean;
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
