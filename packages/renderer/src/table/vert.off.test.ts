/**
 * 0.16.0 HD-2 with TABLE_VERT_ON off (mocked off here; the product constant, on since the 0.16.0 close, is untouched):
 * no cell turns; a vert cell lays out horizontally as 0.15.0. `vert.test.ts` pins the on side.
 */
import { describe, expect, it, vi } from 'vitest';

vi.mock('@ordo/domain/tableVert.ts', () => ({ TABLE_VERT_ON: false }));

const { LEGACY_FONT_ENV } = await import('../text/fonts.ts');
const { testMeasurer } = await import('../text/test-util.ts');
const { clearTableCache, layoutTable } = await import('./layout.ts');
const { cellTurn, tableModelOf } = await import('./model.ts');
const { gridTable, tableShape } = await import('./test-util.ts');

describe('vertical cells with the switch off', () => {
  it('turns nothing when off', () => {
    const t = gridTable(1, 1, { styles: [{ vert: 'vert' }], cells: [{ text: 'x y z', style: 0 }] });
    expect(cellTurn(tableModelOf(t), 0)).toBeUndefined();
    expect(cellTurn(tableModelOf(t), 0, false)).toBeUndefined();
    clearTableCache();
    const l = layoutTable(testMeasurer(), tableShape(t), LEGACY_FONT_ENV)!;
    expect(l.cells[0]!.turn).toBeUndefined();
  });
});
