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
  it('a merged cell into its own grid is Unmerge', () => {
    const merged = mergeCells(shapeOf(plain(3, 3)), { r0: 0, c0: 0, r1: 1, c1: 1 });
    const at = placeCells(merged.table!).anchors.findIndex((a) => a?.rows === 2);
    expect(splitCellInto(merged, at, 2, 2).table!.cells.length).toBe(9);
  });
  /*
   * Deepen 1 (ET4): a merged cell splits into any counts, as PowerPoint's Split Cells does: its area is cut into
   * equal bands; where a band edge falls on one of the table's lines that line is used, else a new line is drawn
   * through that row or column (sizes shared, the table's size kept) and the cells it crosses span over it.
   */
  const bands = (out: TD, txt: (s: string | undefined) => boolean) => {
    const p = placeCells(out);
    return out.cells
      .map((c, i) => ({ c, a: p.anchors[i]! }))
      .filter((x) => txt(x.c.text))
      .map((x) => ({ row: x.a.row, col: x.a.col, rows: x.a.rows, cols: x.a.cols }))
      .sort((m, n) => m.row - n.row || m.col - n.col);
  };
  const widthOf = (t: TD, col: number, cols: number) => sum(t.cols.slice(col, col + cols));
  const heightOf = (t: TD, row: number, rows: number) => sum(t.rows.slice(row, row + rows));
  it('a 1x3 merge into 2x2: the middle column and the row are cut in two, four equal cells', () => {
    const merged = mergeCells(shapeOf(plain(3, 3)), { r0: 0, c0: 0, r1: 0, c1: 2 });
    const at = placeCells(merged.table!).anchors.findIndex((a) => a?.cols === 3);
    const text = merged.table!.cells[at]!.text;
    const out = splitCellInto(merged, at, 2, 2).table!;
    expect(out.rows).toEqual([30, 30, 60, 60]);
    expect(out.cols).toEqual([200, 100, 100, 200]);
    everySlotOnce(out);
    const p = placeCells(out);
    const news = out.cells
      .map((c, i) => ({ c, a: p.anchors[i]! }))
      .filter((x) => x.a.row < 2)
      .sort((m, n) => m.a.row - n.a.row || m.a.col - n.a.col);
    expect(news.map((x) => [x.a.row, x.a.col, x.a.rows, x.a.cols])).toEqual([
      [0, 0, 1, 2],
      [0, 2, 1, 2],
      [1, 0, 1, 2],
      [1, 2, 1, 2],
    ]);
    for (const x of news) expect(widthOf(out, x.a.col, x.a.cols)).toBe(300);
    // The text stays in the top-left cell; the others are empty.
    expect(news[0]!.c.text).toBe(text);
    expect(news.slice(1).every((x) => !x.c.text)).toBe(true);
    // c4 (row 1, col 1) spans the cut column; it moved down a row.
    expect(bands(out, (s) => s === 'c4')).toEqual([{ row: 2, col: 1, rows: 1, cols: 2 }]);
    // A border between the new cells (the table's first line style) on the cut lines.
    const hLine = out.h!.find(([k, from, to]) => k === 1 && from === 0 && to >= 4);
    expect(hLine?.[3]).toBe(0);
    const vLine = out.v!.find(([k, from, to]) => k === 2 && from === 0 && to >= 2);
    expect(vLine?.[3]).toBe(0);
    expect(TableData.safeParse(out).success).toBe(true);
  });
  it("a 2x2 merge into 1x2 and 2x1 uses the table's own lines (no new line)", () => {
    const merged = mergeCells(shapeOf(plain(3, 3)), { r0: 0, c0: 0, r1: 1, c1: 1 });
    const at = placeCells(merged.table!).anchors.findIndex((a) => a?.rows === 2);
    const a = splitCellInto(merged, at, 1, 2).table!;
    expect([a.rows.length, a.cols.length]).toEqual([3, 3]);
    expect(bands(a, () => true).filter((x) => x.row === 0 && x.col < 2)).toEqual([
      { row: 0, col: 0, rows: 2, cols: 1 },
      { row: 0, col: 1, rows: 2, cols: 1 },
    ]);
    const b = splitCellInto(merged, at, 2, 1).table!;
    expect([b.rows.length, b.cols.length]).toEqual([3, 3]);
    everySlotOnce(a);
    everySlotOnce(b);
  });
  it('a 2x2 merge into 3x1: two rows cut, three equal heights; a 1x4 merge into 1x3', () => {
    const merged = mergeCells(shapeOf(plain(3, 3)), { r0: 0, c0: 0, r1: 1, c1: 1 });
    const at = placeCells(merged.table!).anchors.findIndex((a) => a?.rows === 2);
    const out = splitCellInto(merged, at, 3, 1).table!;
    expect(out.rows).toEqual([40, 20, 20, 40, 60].map((x) => expect.closeTo(x, 9)));
    everySlotOnce(out);
    const left = placeCells(out)
      .anchors.filter((x) => x && x.col === 0 && x.row < 4)
      .map((x) => heightOf(out, x!.row, x!.rows));
    expect(left.map((h) => Math.round(h * 1e6) / 1e6)).toEqual([40, 40, 40]);
    const wide = mergeCells(shapeOf(plain(2, 4)), { r0: 0, c0: 0, r1: 0, c1: 3 });
    const w = placeCells(wide.table!).anchors.findIndex((a) => a?.cols === 4);
    const out2 = splitCellInto(wide, w, 1, 3).table!;
    everySlotOnce(out2);
    const top = placeCells(out2)
      .anchors.filter((x) => x && x.row === 0)
      .map((x) => widthOf(out2, x!.col, x!.cols));
    expect(top.map((v) => Math.round(v * 1e6) / 1e6)).toEqual(
      [800 / 3, 800 / 3, 800 / 3].map((v) => Math.round(v * 1e6) / 1e6),
    );
  });
  it('unequal columns and rows: the bands are equal whether or not the count divides the merged span', () => {
    const t = { ...plain(2, 4), cols: [100, 100, 100, 500] };
    const merged = mergeCells(shapeOf(t), { r0: 0, c0: 0, r1: 0, c1: 3 });
    const at = placeCells(merged.table!).anchors.findIndex((a) => a?.cols === 4);
    for (const k of [2, 3]) {
      const out = splitCellInto(merged, at, 1, k).table!;
      everySlotOnce(out);
      expect(sum(out.cols)).toBeCloseTo(800, 6);
      const top = placeCells(out)
        .anchors.filter((x) => x && x.row === 0)
        .map((x) => widthOf(out, x!.col, x!.cols));
      expect(top, `1 x ${k}`).toHaveLength(k);
      for (const w of top) expect(w, `1 x ${k}`).toBeCloseTo(800 / k, 6);
      // Row 1 keeps its four cells at their own widths (they span any new line).
      const below = placeCells(out)
        .anchors.filter((x) => x && x.row === 1)
        .map((x) => widthOf(out, x!.col, x!.cols));
      expect(below.map((w) => Math.round(w * 1e6) / 1e6)).toEqual([100, 100, 100, 500]);
    }
    const tall = { ...plain(4, 2), rows: [20, 20, 20, 100] };
    const mergedR = mergeCells(shapeOf(tall), { r0: 0, c0: 0, r1: 3, c1: 0 });
    const atR = placeCells(mergedR.table!).anchors.findIndex((a) => a?.rows === 4);
    const outR = splitCellInto(mergedR, atR, 2, 1).table!;
    everySlotOnce(outR);
    const left = placeCells(outR)
      .anchors.filter((x) => x && x.col === 0)
      .map((x) => heightOf(outR, x!.row, x!.rows));
    expect(left).toHaveLength(2);
    for (const h of left) expect(h).toBeCloseTo(80, 6);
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
