/**
 * 0.16.0 HD-2 with TABLE_VERT_ON (mocked on here; the product constant is untouched): a `vert` / `vert270` cell lays
 * its text out across its row height, grows no row, and is drawn turned a quarter about the cell's centre; a table
 * without such cells lays out exactly as with the switch off (`vert.off.test.ts` pins the off side).
 */
import { describe, expect, it, vi } from 'vitest';

vi.mock('@ordo/domain/tableVert.ts', () => ({ TABLE_VERT_ON: true }));

const { LEGACY_FONT_ENV } = await import('../text/fonts.ts');
const { testMeasurer } = await import('../text/test-util.ts');
const { clearTableCache, layoutTable } = await import('./layout.ts');
const { cellTurn, tableModelOf } = await import('./model.ts');
const { gridTable, tableShape } = await import('./test-util.ts');

const vertTable = (vert: 'vert' | 'vert270' | 'eaVert') =>
  gridTable(2, 2, {
    styles: [{ vert }],
    cells: [{ text: 'aaaa bbbb cccc dddd eeee ffff', style: 0 }, { text: 'b' }, { text: 'c' }, { text: 'd' }],
  });

describe('vertical cells (HD-2, switch on)', () => {
  it('cellTurn: vert 90, vert270 -90, eaVert none', () => {
    expect(cellTurn(tableModelOf(vertTable('vert')), 0)).toBe(90);
    expect(cellTurn(tableModelOf(vertTable('vert270')), 0)).toBe(-90);
    expect(cellTurn(tableModelOf(vertTable('eaVert')), 0)).toBeUndefined();
    expect(cellTurn(tableModelOf(vertTable('vert')), 1)).toBeUndefined();
  });
  it('a turned cell in a fixed row is laid across the row height and grows no row', () => {
    clearTableCache();
    const l = layoutTable(
      testMeasurer(),
      tableShape({ ...vertTable('vert'), rowRule: 'fixed' }),
      LEGACY_FONT_ENV,
    )!;
    expect([...l.rowY]).toEqual([0, 40, 80]);
    const c = l.cells.find((x) => x.index === 0)!;
    expect(c.turn).toBe(90);
    expect(c.layout.lines.length).toBeGreaterThan(1);
  });
  it('HD-2 deepen: a turned cell grows its (growing) row to its text, laid in one line, as PowerPoint grows it', () => {
    clearTableCache();
    const l = layoutTable(testMeasurer(), tableShape(vertTable('vert')), LEGACY_FONT_ENV)!;
    const c = l.cells.find((x) => x.index === 0)!;
    expect(c.turn).toBe(90);
    // The row is the turned text's length plus its insets: the text no longer overflows the cell.
    expect(l.rowY[1]!).toBeGreaterThan(40);
    expect(c.layout.lines).toHaveLength(1);
    const ins = c.text.style.insets ?? { l: c.text.style.padding, r: c.text.style.padding };
    expect(c.layout.lines[0]!.w + ins.l + ins.r).toBeLessThanOrEqual(c.box.h + 1e-6);
    // The row below keeps its height.
    expect(l.rowY[2]! - l.rowY[1]!).toBe(40);
  });
  it('review live-9: a turned cell in a row another cell grew is laid across the final height', () => {
    clearTableCache();
    const t = gridTable(1, 2, {
      styles: [{ vert: 'vert' }],
      cells: [
        { text: 'Total', style: 0 },
        { text: 'one two three four five six seven eight nine ten eleven twelve thirteen fourteen fifteen' },
      ],
    });
    const l = layoutTable(testMeasurer(), tableShape(t), LEGACY_FONT_ENV)!;
    const c = l.cells.find((x) => x.index === 0)!;
    expect(c.box.h).toBeGreaterThan(40);
    expect(c.text.box.w).toBe(c.box.h);
  });
  it('a table without turned cells: no cell turns', () => {
    clearTableCache();
    const l = layoutTable(testMeasurer(), tableShape(gridTable(2, 2)), LEGACY_FONT_ENV)!;
    expect(l.cells.every((c) => c.turn === undefined)).toBe(true);
  });
});
