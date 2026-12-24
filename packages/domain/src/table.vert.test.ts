/** 0.16.0 HD-2: editing a cell keeps its `vert` (vert and vert270 as eaVert): the turn survives an edit. */
import { describe, expect, it } from 'vitest';
import type { ShapeObject } from './schemas.ts';
import { cellRich, cellStyleEntry, setCell } from './table.ts';
import { verticalTable } from './vertical-table.test-util.ts';

describe('setCell keeps a vertical cell vertical', () => {
  for (const vert of ['vert', 'vert270', 'eaVert'] as const)
    it(vert, () => {
      const t = verticalTable();
      t.styles = t.styles!.map((s, i) => (i === 0 ? { ...s, vert } : s));
      const o = {
        id: 't',
        type: 'shape',
        shape: 'rect',
        box: { x: 0, y: 0, w: 520, h: 320, rotation: 0 },
        opacity: 1,
        radius: 0,
        table: t,
      } as unknown as ShapeObject;
      const rich = cellRich(t, 0)!;
      const next = setCell(o, 0, { ...rich, text: 'changed' });
      expect(next.table!.cells[0]!.text).toBe('changed');
      expect(cellStyleEntry(next.table!, next.table!.cells[0])?.vert).toBe(vert);
    });
});
