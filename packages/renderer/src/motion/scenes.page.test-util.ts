import type { GeneratedSpec } from '@ordo/domain';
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
  /** The least contrast white words have over it, at three moments of a minute (`readable`). */
  words: Readable;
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

/** The least contrast of white with what lies under two lines of words, and under four that fill the lyric box. */
export type Readable = { two: number; four: number };

/** The boxes of the words on a slide of 1920 x 1080, in the middle: half their width, half their height. */
const LINES = { two: [700, 100], four: [820, 202] } as const;
/** How far those boxes go up for words at the top of the lyric box, and down for words at the bottom. */
const RISE = { two: 280, four: 178 } as const;

const LINEAR = Float32Array.from({ length: 256 }, (_, v) =>
  v / 255 <= 0.04045 ? v / 255 / 12.92 : ((v / 255 + 0.055) / 1.055) ** 2.4,
);

/** How white words read on a picture (WebGL's rows, from below) with the words at `where`. */
export function readable(px: Uint8Array, where = 'middle'): Readable {
  const least = (lines: keyof typeof LINES) => {
    const k = H / 1080;
    const [hw, hh] = LINES[lines].map((n) => n * k) as [number, number];
    const mid = H / 2 + (where === 'top' ? 1 : where === 'bottom' ? -1 : 0) * RISE[lines] * k;
    let top = 0;
    for (let y = Math.ceil(mid - hh); y < mid + hh; y++)
      for (let x = Math.ceil(W / 2 - hw); x < W / 2 + hw; x++) {
        const i = (y * W + x) * 4;
        const l = 0.2126 * LINEAR[px[i]!]! + 0.7152 * LINEAR[px[i + 1]!]! + 0.0722 * LINEAR[px[i + 2]!]!;
        if (l > top) top = l;
      }
    return 1.05 / (top + 0.05);
  };
  return { two: least('two'), four: least('four') };
}
export const worse = (a: Readable, b: Readable): Readable => ({
  two: Math.min(a.two, b.two),
  four: Math.min(a.four, b.four),
});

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

/** How far a picture is from a cell of a thumbnail sheet: the average channel difference, 0-255, as blocks. */
export async function offSheet(sheet: string): Promise<(px: Uint8Array, cell: number) => number> {
  const img = new Image();
  img.src = sheet;
  await img.decode();
  const thumbs = document.createElement('canvas');
  thumbs.width = img.width;
  thumbs.height = img.height;
  const ctx = thumbs.getContext('2d', { willReadFrequently: true })!;
  ctx.drawImage(img, 0, 0);
  const { width, height, perRow } = SHEET;
  return (px, i) => {
    const cell = ctx.getImageData((i % perRow) * width, Math.floor(i / perRow) * height, width, height).data;
    return between(blocks(px, W, H, true), blocks(cell, width, height)).mean;
  };
}

/** Checks every `step`th scene from the `from`th; several pages share the list. */
export async function checkScenes(from: number, step: number, sheet: string): Promise<SceneCheck[]> {
  const { engine, errors, read } = setup();
  const off = await offSheet(sheet);
  const out: SceneCheck[] = [];
  const other = motionScene(presetSpec(MOTION_SCENES[0]!))!;
  for (let i = from; i < MOTION_SCENES.length; i += step) {
    const p = MOTION_SCENES[i]!;
    const scene = motionScene(presetSpec(p));
    const row: SceneCheck = {
      name: p.name,
      state: 'drawn',
      mean: 0,
      max: 0,
      again: 0,
      moved: 0,
      thumb: 0,
      words: { two: 21, four: 21 },
    };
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
    row.thumb = off(still, i);
    engine.draw(scene, MOTION_START + 20_000);
    row.words = worse(readable(still), readable(read()));
    engine.draw(scene, MOTION_START + 60_000);
    const later = read();
    row.words = worse(row.words, readable(later));
    row.moved = between(still, later).mean;
    engine.prepare(other, true);
    engine.draw(other, MOTION_START);
    engine.draw(scene, MOTION_START);
    row.again = between(still, read()).max;
  }
  engine.dispose();
  return out;
}

/** Thumbnails of recipes, laid out as `SHEET`, as a WebP data URL: without any, the picker's own sheet. */
export function drawSheet(quality: number, specs?: readonly GeneratedSpec[]): string {
  const { canvas, engine } = setup();
  const list = specs ?? MOTION_SCENES.map(presetSpec);
  const sheet = document.createElement('canvas');
  sheet.width = SHEET.perRow * SHEET.width;
  sheet.height = Math.ceil(list.length / SHEET.perRow) * SHEET.height;
  const ctx = sheet.getContext('2d')!;
  ctx.imageSmoothingQuality = 'high';
  list.forEach((spec, i) => {
    const scene = motionScene(spec);
    if (!scene || engine.prepare(scene, true) !== 'ready' || !engine.draw(scene, MOTION_START))
      throw new Error(`${spec.preset ?? `recipe ${i}`} was not drawn`);
    const [x, y] = [(i % SHEET.perRow) * SHEET.width, Math.floor(i / SHEET.perRow) * SHEET.height];
    ctx.drawImage(canvas, x, y, SHEET.width, SHEET.height);
  });
  engine.dispose();
  return sheet.toDataURL('image/webp', quality);
}

export type ArtistCheck = {
  lightMinLum: number;
  lightMeanLum: number;
  accentDiff: number;
  amtDiff: number;
  scaleDiff: number;
  zoneDiff: number;
  swellBrighter: number;
};

/** Verifies the six artist controls render properly in WebGL2 (parchment floor, accent, strength, scale, zone, Swell). */
export function checkArtistControls(): ArtistCheck {
  const { engine, read } = setup();
  const base = presetSpec(MOTION_SCENES.find((s) => s.name === 'First Light')!);
  const drawLum = (spec: typeof base, level?: number) => {
    const sc = motionScene(spec)!;
    if (engine.prepare(sc, true) !== 'ready' || !engine.draw(sc, MOTION_START, level))
      throw new Error('artist control scene failed to draw');
    const px = read();
    let min = 1;
    let sum = 0;
    for (let k = 0; k < px.length; k += 4) {
      const y = (0.2126 * px[k]! + 0.7152 * px[k + 1]! + 0.0722 * px[k + 2]!) / 255;
      if (y < min) min = y;
      sum += y;
    }
    return { px, min, mean: sum / (W * H) };
  };

  // Light parchment mode keeps every pixel bright enough for dark lyrics.
  const light = drawLum({ ...base, tone: 'light', finish: 'vellum', finishAmt: 0.5 });
  // Split-tone accent visibly shifts foreground pattern colour.
  const pat = {
    ...base,
    shape: 'rings',
    colors: ['#070b1f', '#1f3a8a', '#e0b354'] as [string, string, string],
  };
  const patBase = drawLum(pat);
  const patAcc = drawLum({ ...pat, accent: '#ff3b5c' });
  // Per-layer strength visibly dials down a pattern layer.
  const patDim = drawLum({ ...pat, shapeAmt: 0.15 });
  // Scale visibly reframes a pattern layer.
  const patZoom = drawLum({ ...pat, scale: 1.7 });
  // Word pocket placement and strength visibly move/soften the protected area.
  const zCenter = drawLum({ ...base, light: 'stagewash', words: 'middle', zoneAmt: 1 });
  const zNone = drawLum({ ...base, light: 'stagewash', words: 'none' });
  // Swell visibly opens up the picture from Quiet (0.2) to Bridge (0.95).
  const quiet = drawLum({ ...base, swell: true }, 0.2);
  const bridge = drawLum({ ...base, swell: true }, 0.95);

  engine.dispose();
  return {
    lightMinLum: light.min,
    lightMeanLum: light.mean,
    accentDiff: between(patBase.px, patAcc.px).mean,
    amtDiff: between(patBase.px, patDim.px).mean,
    scaleDiff: between(patBase.px, patZoom.px).mean,
    zoneDiff: between(zCenter.px, zNone.px).mean,
    swellBrighter: bridge.mean - quiet.mean,
  };
}

Object.assign(window, {
  __checkScenes: checkScenes,
  __drawSheet: drawSheet,
  __checkOptions: checkOptions,
  __drawOptions: drawOptions,
  __checkArtistControls: checkArtistControls,
});
