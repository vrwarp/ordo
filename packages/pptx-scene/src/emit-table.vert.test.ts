/**
 * 0.16.0 HD-2 (TABLE_VERT_ON, injected as `ParseOptions.tableVert`): a table with `vert` / `vert270` (and
 * `mongolianVert`, stored as `vert`) cells is kept as the table object; off, it stays residual exactly as 0.15.0.
 * `eaVert` is the table object both ways (LibreOffice draws it horizontally). WordArt verticals stay residual.
 */
import { type ShapeObject, Slide } from '@ordo/domain';
import { describe, expect, it } from 'vitest';
import { convertDeck } from './index.ts';
import type { FaceSource } from './metrics.ts';
import { buildDeck, tableFrame, tc } from './test-util.ts';

const IN = 914_400;
const HALF_EM: FaceSource = () => ({ advance: () => 0.5 });
const deck = (vert: string) =>
  buildDeck({
    slides: [
      {
        shapes: tableFrame({
          id: 7,
          x: IN,
          y: IN,
          cols: [IN, IN],
          rows: [{ h: IN, cells: [tc('Side', { tcPr: ` vert="${vert}"` }), tc('Plain')] }],
        }),
      },
    ],
  });
const tablesOf = (objects: readonly unknown[]) =>
  (objects as ShapeObject[]).filter((o) => o.type === 'shape' && o.table !== undefined);
const conv = (vert: string, tableVert: boolean) => {
  const out = convertDeck(deck(vert), { fontFace: HALF_EM, tableVert });
  for (const s of out.slides) expect(Slide.parse(s.slide)).toEqual(s.slide);
  return out.slides[0]!;
};
const cellVert = (s: ReturnType<typeof conv>) => {
  const t = tablesOf(s.slide.objects)[0]!.table!;
  const k = t.cells[0]!.style;
  return k === undefined ? undefined : t.styles?.[k]?.vert;
};

describe('vertical table cells (HD-2)', () => {
  for (const v of ['vert', 'vert270', 'mongolianVert'])
    it(`${v}: residual off (0.15.0), the table object on`, () => {
      const off = conv(v, false);
      expect(tablesOf(off.slide.objects)).toEqual([]);
      expect(off.notes).toContain('a table with vertical cell text is drawn by LibreOffice (M8)');
      const on = conv(v, true);
      expect(on.classification.class).toBe('native');
      expect(cellVert(on)).toBe(v === 'vert270' ? 'vert270' : 'vert');
    });
  it('eaVert: the table object both ways, unchanged', () => {
    expect(cellVert(conv('eaVert', false))).toBe('eaVert');
    expect(cellVert(conv('eaVert', true))).toBe('eaVert');
  });
  it('WordArt verticals stay residual on', () => {
    expect(tablesOf(conv('wordArtVert', true).slide.objects)).toEqual([]);
  });
});
