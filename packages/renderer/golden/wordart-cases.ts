import {
  DEFAULT_LYRIC_STYLE,
  LOOK_MAIN,
  type Slide,
  type TextObject,
  type TextWarpPreset,
} from '@ordo/domain';
import { rasterSlide } from '../src/raster.ts';
import { fillColor } from '../src/text2d.ts';
// The WordArt painter (B3), registered when imported, as an app's drawing entry loads it before a warped slide.
import '../src/text/warp.ts';
import type { GoldenCase } from './areas.ts';

/**
 * Golden case of WordArt drawn bent (B3, `TextObject.warp`, `text/warp.ts`; spec-b3-wordart §3 "golden/areas.ts"),
 * on the 960 x 540 canvas, drawn through `rasterSlide` as the asset worker draws a slide at 1920:
 * - 'wordart': six warped titles in a 3 x 2 grid, one of each way the painter maps a warp, plus Button and a wave:
 *   Plain Text and Slant Up (one affine), Deflate (an envelope), Arch Up (along its path), Button with three lines
 *   (one line an area: the arch, the line and the bowl) and Wave 1 with a shadow and an outline (the passes).
 */

const W = 960;
const H = 540;
const SCALE = W / 1920;

const CELL_W = 1920 / 3;
const CELL_H = 1080 / 2;

function title(
  i: number,
  text: string,
  preset: TextWarpPreset,
  extra: Partial<TextObject['style']> = {},
): TextObject {
  return {
    id: `wa-${i}`,
    type: 'text',
    box: {
      x: (i % 3) * CELL_W + 50,
      y: Math.floor(i / 3) * CELL_H + 70,
      w: CELL_W - 100,
      h: CELL_H - 140,
      rotation: 0,
    },
    text,
    style: {
      ...DEFAULT_LYRIC_STYLE,
      fontFamily: 'Golden',
      fontWeight: 700,
      fontSizePx: 72,
      color: { r: 250, g: 210, b: 90, a: 1 },
      lineHeight: 1.05,
      padding: 0,
      outline: undefined,
      shadow: undefined,
      ...extra,
    },
    opacity: 1,
    warp: { preset },
  };
}

function wordArtSlide(): Slide {
  return {
    id: 'wordart',
    objects: [
      title(0, 'Amazing Grace', 'textPlain'),
      title(1, 'Amazing Grace', 'textSlantUp'),
      title(2, 'Amazing Grace', 'textDeflate'),
      title(3, 'Amazing Grace', 'textArchUp', { fontSizePx: 56 }),
      title(4, 'HOLY\nHOLY\nHOLY', 'textButton', { fontSizePx: 48 }),
      title(5, 'Alleluia', 'textWave1', {
        outline: { width: 4, color: { r: 20, g: 20, b: 60, a: 1 } },
        shadow: { dx: 6, dy: 8, blur: 10, color: { r: 0, g: 0, b: 0, a: 0.6 } },
      }),
    ],
  };
}

export const WORDART_CASES: Readonly<Record<string, GoldenCase>> = {
  wordart: (ctx) => {
    fillColor(ctx, LOOK_MAIN.clearColor, W, H);
    rasterSlide(ctx, wordArtSlide(), LOOK_MAIN, SCALE, () => undefined, { isSong: false });
  },
};
