/** 0.18 ET4: "Split cell…" with counts (`splitCellInto`, TABLE_PANEL_ON). */
import { placeCells, type ShapeObject, TABLE_LIMITS, TableData, type TableData as TD } from '@ordo/domain';
import { m9Table } from '@ordo/domain/m9.test-util.ts';
import { clampSlide } from '@ordo/renderer/clamp.ts';
import fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import { mergeCells, splitCellInto } from '../src/views/editor/ops/table.ts';

const shapeOf = (table: TD): ShapeObject =>
  ({
    id: 't',
    type: 'shape',
    box: { x: 0, y: 0, w: 900, h: 300, rotation: 0 },
    shape: 'rect',
    opacity: 1,
    radius: 0,
    table,
  }) as ShapeObject;
const plain = (R: number, C: number): TD => {
  const t = m9Table();
  return {
    ...t,
    rows: Array(R).fill(60),
    cols: Array(C).fill(200),
    cells: Array.from({ length: R * C }, (_, i) => ({ text: `c${i}` })),
    h: [
      [0, 0, C, 0],
      [R, 0, C, 0],
    ],
    v: [
      [0, 0, R, 0],
      [C, 0, R, 0],
    ],
  } as TD;
};
const everySlotOnce = (t: TD) => {
  const p = placeCells(t);
  expect([...p.slots].every((x) => x >= 0)).toBe(true);
  expect(p.anchors.filter(Boolean).length).toBe(t.cells.length);
};
const sum = (xs: readonly number[]) => xs.reduce((a, b) => a + b, 0);

describe('splitCellInto', () => {
  it('1x1 into 2x3: R+1, C+2, the neighbours span, the text in the top-left, sizes kept', () => {
    const t = plain(3, 3);
    const out = splitCellInto(shapeOf(t), 4, 2, 3).table!;
    expect(out.rows).toHaveLength(4);
    expect(out.cols).toHaveLength(5);
    expect(sum(out.rows)).toBeCloseTo(sum(t.rows), 6);
    expect(sum(out.cols)).toBeCloseTo(sum(t.cols), 6);
    everySlotOnce(out);
    const p = placeCells(out);
    // c3 (row 1, col 0) now spans the two rows of the split row; c1 (row 0, col 1) the three columns.
    const at = (txt: string) => p.anchors[out.cells.findIndex((c) => c.text === txt)]!;
    expect(at('c3')).toMatchObject({ row: 1, rows: 2, cols: 1 });
    expect(at('c1')).toMatchObject({ col: 1, cols: 3, rows: 1 });
    expect(at('c4')).toMatchObject({ row: 1, col: 1, rows: 1, cols: 1 });
    expect(out.cells.filter((c) => c.text === 'c4')).toHaveLength(1);
    expect(TableData.safeParse(out).success).toBe(true);
  });
  it('2x2 on a 3x3 cell gives a 4x4 grid that survives the clamp', () => {
    const out = splitCellInto(shapeOf(plain(3, 3)), 4, 2, 2);
    expect(out.table!.rows).toHaveLength(4);
    expect(out.table!.cols).toHaveLength(4);
    const s = clampSlide({ id: 's', objects: [out] } as never, 'live');
    expect((s.objects[0] as ShapeObject).table?.cells.length).toBe(out.table!.cells.length);
  });
  it('a merged cell: into its own grid is Unmerge; other counts refused', () => {
    const merged = mergeCells(shapeOf(plain(3, 3)), { r0: 0, c0: 0, r1: 1, c1: 1 });
    const at = placeCells(merged.table!).anchors.findIndex((a) => a?.rows === 2);
    expect(splitCellInto(merged, at, 2, 2).table!.cells.length).toBe(9);
    expect(splitCellInto(merged, at, 3, 1)).toBe(merged);
  });
  it('1x1 and past TABLE_LIMITS: unchanged', () => {
    const o = shapeOf(plain(2, 2));
    expect(splitCellInto(o, 0, 1, 1)).toBe(o);
    expect(splitCellInto(o, 0, TABLE_LIMITS.rows, 1)).toBe(o);
  });
  it('in an imported table with spans (m9): every slot covered once', () => {
    const t = m9Table();
    for (let i = 0; i < t.cells.length; i++) {
      const out = splitCellInto(shapeOf(t), i, 2, 2).table!;
      everySlotOnce(out);
    }
  });
  it('property: random tables with merges, random cell and counts: every slot covered once, sizes kept', () => {
    fc.assert(
      fc.property(
        fc.integer({ min: 1, max: 5 }),
        fc.integer({ min: 1, max: 5 }),
        fc.array(fc.tuple(fc.nat(4), fc.nat(4), fc.nat(2), fc.nat(2)), { maxLength: 3 }),
        fc.nat(40),
        fc.integer({ min: 1, max: 3 }),
        fc.integer({ min: 1, max: 3 }),
        (R, C, merges, pick, rows, cols) => {
          let o = shapeOf(plain(R, C));
          for (const [r, c, dr, dc] of merges)
            o = mergeCells(o, {
              r0: r % R,
              c0: c % C,
              r1: Math.min(R - 1, (r % R) + dr),
              c1: Math.min(C - 1, (c % C) + dc),
            });
          const t = o.table!;
          const cell = pick % t.cells.length;
          const out = splitCellInto(o, cell, rows, cols).table!;
          everySlotOnce(out);
          expect(sum(out.rows)).toBeCloseTo(sum(t.rows), 6);
          expect(sum(out.cols)).toBeCloseTo(sum(t.cols), 6);
          expect(TableData.safeParse(out).success).toBe(true);
        },
      ),
      { numRuns: 200 },
    );
  });
});
