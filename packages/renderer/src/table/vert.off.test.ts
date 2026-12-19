/** 0.16.0 HD-2, the switch as it is (off in the draft): no cell turns; a vert cell lays out horizontally as 0.15.0. */
import { TABLE_VERT_ON } from '@ordo/domain/tableVert.ts';
import { describe, expect, it } from 'vitest';
import { LEGACY_FONT_ENV } from '../text/fonts.ts';
import { testMeasurer } from '../text/test-util.ts';
import { clearTableCache, layoutTable } from './layout.ts';
import { cellTurn, tableModelOf } from './model.ts';
import { gridTable, tableShape } from './test-util.ts';

describe('vertical cells with the switch as it is', () => {
  it('turns nothing when off', () => {
    const t = gridTable(1, 1, { styles: [{ vert: 'vert' }], cells: [{ text: 'x y z', style: 0 }] });
    expect(cellTurn(tableModelOf(t), 0)).toBe(TABLE_VERT_ON ? 90 : undefined);
    expect(cellTurn(tableModelOf(t), 0, false)).toBeUndefined();
    clearTableCache();
    const l = layoutTable(testMeasurer(), tableShape(t), LEGACY_FONT_ENV)!;
    if (!TABLE_VERT_ON) expect(l.cells[0]!.turn).toBeUndefined();
  });
});
