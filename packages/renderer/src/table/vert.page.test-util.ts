import type { TableData } from '@ordo/domain';
import { currentFontEnv } from '../text/fonts.ts';
import { drawTable } from './draw.ts';
import { clearTableCache } from './layout.ts';
import { gridTable, tableShape } from './test-util.ts';

/**
 * Browser side of vert.browser.test.ts (0.16.0 HD-2, TABLE_VERT_ON bundled on): one 100 x 300 px fixed cell whose text
 * starts with two full blocks and runs on in light dots, drawn on a transparent canvas in each direction; returns the
 * ink's extent and where its weight sits along the cell, so the test can tell which way the glyphs run.
 */
export type VertInk = { dir: string; inkW: number; inkH: number; centroidDy: number; centroidDx: number };

function one(dir: 'vert' | 'vert270' | 'none'): VertInk {
  clearTableCache();
  const base = gridTable(1, 1);
  const t: TableData = {
    ...base,
    cols: [100],
    rows: [300],
    rowRule: 'fixed',
    ...(dir === 'none' ? {} : { styles: [{ vert: dir }] }),
    cells: [{ text: '\u2588\u2588 . . . . . . .', ...(dir === 'none' ? {} : { style: 0 }) }],
    lineStyles: [],
    h: [],
    v: [],
  };
  const o = tableShape(t, { x: 0, y: 0 });
  const canvas = new OffscreenCanvas(100, 300);
  const ctx = canvas.getContext('2d')!;
  drawTable(ctx, o, 1, currentFontEnv());
  const px = ctx.getImageData(0, 0, 100, 300).data;
  let x0 = 100;
  let y0 = 300;
  let x1 = -1;
  let y1 = -1;
  let sx = 0;
  let sy = 0;
  let sw = 0;
  for (let y = 0; y < 300; y++)
    for (let x = 0; x < 100; x++) {
      const a = px[(y * 100 + x) * 4 + 3]!;
      if (a < 128) continue;
      x0 = Math.min(x0, x);
      x1 = Math.max(x1, x);
      y0 = Math.min(y0, y);
      y1 = Math.max(y1, y);
      sx += x;
      sy += y;
      sw++;
    }
  return {
    dir,
    inkW: x1 - x0 + 1,
    inkH: y1 - y0 + 1,
    centroidDx: sw ? sx / sw - 50 : 0,
    centroidDy: sw ? sy / sw - 150 : 0,
  };
}

(window as unknown as { __vert: () => VertInk[] }).__vert = () => [one('none'), one('vert'), one('vert270')];
