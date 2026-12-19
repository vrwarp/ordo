/**
 * 0.16.0 HD-2 (review tests-1): TABLE_VERT_ON turns a `vert` / `vert270` table cell's text a quarter, so a table with
 * such cells keys anew while the switch is on (`tableVert: 1` in its drawn part): a picture baked with the switch off
 * (the text horizontal) is never reused for the turned drawing. Every other table, and `eaVert`, keeps its key. The
 * switch is injected (`drawnPart` opts, `PictureInputs`), never edited.
 */
import { describe, expect, it } from 'vitest';
import { DEFAULT_LYRIC_STYLE } from './defaults.ts';
import { drawnPart, type PictureInputs, pictureSource, prerenderKey } from './prerender.ts';
import type { Slide, TableData } from './schemas.ts';

const table = (vert?: 'vert' | 'vert270' | 'eaVert' | 'horz'): TableData => ({
  cols: [100, 100],
  rows: [40],
  cells: [{ text: 'Total', ...(vert ? { style: 0 } : {}) }, { text: 'b' }],
  base: DEFAULT_LYRIC_STYLE,
  ...(vert ? { styles: [{ vert }] } : {}),
});
const slide = (t: TableData): Slide =>
  ({
    id: 's',
    objects: [
      {
        id: 'tb',
        type: 'shape',
        box: { x: 100, y: 100, w: 200, h: 40, rotation: 0 },
        shape: 'rect',
        opacity: 1,
        radius: 0,
        table: t,
      },
    ],
  }) as unknown as Slide;
const key = (s: Slide, tableVert: boolean) => {
  const inputs: PictureInputs = { mediaFile: () => undefined, fonts: [], tableVert };
  return prerenderKey(pictureSource(s, [], inputs));
};

describe('the picture key and TABLE_VERT_ON (HD-2)', () => {
  it('a table with a vert or vert270 cell keys anew with the switch on', () => {
    for (const v of ['vert', 'vert270'] as const) {
      const s = slide(table(v));
      expect(key(s, true)).not.toBe(key(s, false));
      expect(drawnPart(s, [], { tableVert: true }).objects[0]).toMatchObject({ tableVert: 1 });
      expect(drawnPart(s, [], { tableVert: false }).objects[0]).not.toHaveProperty('tableVert');
    }
  });
  it('a table without turned cells (none, horz, eaVert) keeps its key', () => {
    for (const t of [table(), table('horz'), table('eaVert')]) {
      const s = slide(t);
      expect(key(s, true)).toBe(key(s, false));
    }
  });
});
