/** 0.18 ET1: the table command model (tableCommands.ts, TABLE_MENUS_ON). */
import { m9Table } from '@ordo/domain/m9.test-util.ts';
import { placeCells, type ShapeObject, type TableData } from '@ordo/domain';
import { mergeCells } from '../src/views/editor/ops/table.ts';
import { describe, expect, it } from 'vitest';
import { tableCommands } from '../src/views/editor/tableCommands.ts';

const grid = (R: number, C: number): TableData => {
  const t = m9Table();
  const cells = Array.from({ length: R * C }, () => ({ ...(t.cells[0] ?? {}), text: '' }));
  return { ...t, rows: Array(R).fill(t.rows[0]), cols: Array(C).fill(t.cols[0]), cells } as TableData;
};
const ops = (c: ReturnType<typeof tableCommands>) => c.insert.filter((i) => i.enabled).map((i) => i.op);

describe('tableCommands', () => {
  it('one cell: Insert all four, Delete row/column/table; no Merge, Unmerge or Distribute', () => {
    const c = tableCommands(grid(3, 3), 4, undefined);
    expect(ops(c)).toEqual(['rowAbove', 'rowBelow', 'colLeft', 'colRight']);
    expect(c.remove.map((d) => [d.label, d.enabled])).toEqual([
      ['Delete row', true],
      ['Delete column', true],
      ['Delete table', true],
    ]);
    expect(c.merge).toBeUndefined();
    expect(c.unmerge).toBeUndefined();
    expect(c.distributeRows).toBeUndefined();
    expect(c.distributeCols).toBeUndefined();
  });
  it('a 2x2 range: Merge and both Distribute; Delete names the counts', () => {
    const r = { r0: 0, c0: 0, r1: 1, c1: 1 };
    const c = tableCommands(grid(3, 3), 0, r);
    expect(c.merge).toEqual(r);
    expect(c.distributeRows).toEqual(r);
    expect(c.distributeCols).toEqual(r);
    expect(c.remove[0]!.label).toBe('Delete 2 rows');
    expect(c.remove[0]!.lines).toEqual([0, 1]);
  });
  it('a range in one row: Distribute columns only', () => {
    const c = tableCommands(grid(3, 3), 0, { r0: 1, c0: 0, r1: 1, c1: 2 });
    expect(c.distributeRows).toBeUndefined();
    expect(c.distributeCols).toBeDefined();
  });
  it('the whole table: Distribute both with 2+ rows/cols; no row/column delete', () => {
    const c = tableCommands(grid(3, 2), undefined, undefined);
    expect(c.distributeRows).toBe('table');
    expect(c.distributeCols).toBe('table');
    expect(c.remove[0]!.enabled).toBe(false);
    expect(tableCommands(grid(1, 1), undefined, undefined).distributeRows).toBeUndefined();
  });
  it('a 1-row table: no Delete row', () => {
    expect(tableCommands(grid(1, 3), 0, undefined).remove[0]!.enabled).toBe(false);
  });
  it('a range of every row: no Delete rows (never the last)', () => {
    expect(tableCommands(grid(2, 2), 0, { r0: 0, c0: 0, r1: 1, c1: 0 }).remove[0]!.enabled).toBe(false);
  });
  it('a merged cell: Unmerge, not Merge', () => {
    const o = {
      id: 't',
      type: 'shape',
      box: { x: 0, y: 0, w: 600, h: 300, rotation: 0 },
      shape: 'rect',
      opacity: 1,
      radius: 0,
      table: grid(3, 3),
    } as ShapeObject;
    const merged = mergeCells(o, { r0: 0, c0: 0, r1: 1, c1: 1 });
    const t = merged.table!;
    const at = placeCells(t).anchors.findIndex((a) => a?.rows === 2 && a.cols === 2);
    expect(at).toBeGreaterThanOrEqual(0);
    const c = tableCommands(t, at, undefined);
    expect(c.unmerge).toBe(at);
    expect(c.merge).toBeUndefined();
    expect(c.remove[0]!.label).toBe('Delete 2 rows');
  });
});
