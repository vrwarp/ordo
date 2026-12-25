import { MOTION_SCENES } from '@ordo/renderer/motion/scenes.ts';
import dust from '../../assets/generated-dust.webp';
import field from '../../assets/generated-field.webp';
import finish from '../../assets/generated-finish.webp';
import grace from '../../assets/generated-grace.webp';
import light from '../../assets/generated-light.webp';
import mirror from '../../assets/generated-mirror.webp';
import scenes from '../../assets/generated-scenes.webp';
import shade from '../../assets/generated-shade.webp';
import shape from '../../assets/generated-shape.webp';
import symbol from '../../assets/generated-symbol.webp';
import { families, type OptionLayer } from '../../lib/mixer.ts';

/**
 * The thumbnails of the generated backgrounds: sheets of small stills, one of the scenes and one of each layer's
 * options, in the order of their lists (`pnpm --filter @ordo/renderer thumbs:generated`).
 */
type Sheet = { url: string; perRow: number; width: number; height: number; count: number };

const SCENES: Sheet = { url: scenes, perRow: 8, width: 240, height: 135, count: MOTION_SCENES.length };
const SHEETS: Record<OptionLayer, string> = {
  field,
  light,
  shade,
  shape,
  dust,
  symbol,
  grace,
  mirror,
  finish,
};

/** What is left out at each edge of a still: the compressed sheet mixes a little of the neighbours in there. */
const EDGE = 3;

/** The style of a box that shows still `at` of a sheet. */
function cell(sheet: Sheet, at: number) {
  const w = sheet.width - 2 * EDGE;
  const h = (w * sheet.height) / sheet.width;
  const all = { w: sheet.perRow * sheet.width, h: Math.ceil(sheet.count / sheet.perRow) * sheet.height };
  const x = (at % sheet.perRow) * sheet.width + EDGE;
  const y = Math.floor(at / sheet.perRow) * sheet.height + (sheet.height - h) / 2;
  return {
    backgroundImage: `url(${sheet.url})`,
    backgroundSize: `${(all.w / w) * 100}% ${(all.h / h) * 100}%`,
    backgroundPosition: `${(x / (all.w - w)) * 100}% ${(y / (all.h - h)) * 100}%`,
  };
}

export const sceneThumb = (at: number) => cell(SCENES, at);

export function optionThumb(layer: OptionLayer, at: number) {
  const count = families(layer).reduce((n, [, list]) => n + list.length, 0);
  return cell({ url: SHEETS[layer], perRow: 12, width: 160, height: 90, count }, at);
}

/** A palette as a picture: its light over its body over its ground. */
export const paletteThumb = ([ground, body, light]: readonly string[]) => ({
  backgroundImage: `radial-gradient(120% 130% at 28% 112%, ${light}, ${body} 42%, ${ground} 92%)`,
});
