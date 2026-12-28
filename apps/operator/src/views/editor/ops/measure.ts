import { fontString } from '@ordo/renderer';
import { mainRun, type MeasureFor } from './verses.ts';

let ctx: CanvasRenderingContext2D | null | undefined;
/** Widths of words in the font of a box, by its main run. */
export const measureFor: MeasureFor = (o) => {
  const run = mainRun(o);
  const {
    fontFamily = o.style.fontFamily,
    fontWeight = o.style.fontWeight,
    fontStyle = o.style.fontStyle,
  } = run;
  const style = { ...o.style, fontFamily, fontWeight, fontStyle };
  const px = o.style.fontSizePx * (run.sizeScale ?? 1);
  const upper = o.style.transform === 'uppercase' || run.caps === 'all';
  const extra = run.letterSpacing ?? o.style.letterSpacing;
  const font = fontString(style, 1, px);
  return (t) => {
    ctx ??= document.createElement('canvas').getContext('2d');
    if (!ctx) return t.length * px * 0.5;
    ctx.font = font;
    return ctx.measureText(upper ? t.toUpperCase() : t).width + t.length * extra;
  };
};
