/**
 * The 0.18 editor switches (editorTools018.ts): `toolsOf` carries each with the build's constant, an injected value
 * overrides it, and `TOOLS_018_OFF` turns every one off (the 0.15.0 editor; characterisation pins live beside each
 * item's tests).
 */
import { describe, expect, it } from 'vitest';
import { toolsOf } from '../src/views/editor/editorTools.ts';
import * as sw from '../src/views/editor/editorTools018.ts';

const FIELDS: [keyof sw.EditorTools018, boolean][] = [
  ['tableMenus', sw.TABLE_MENUS_ON],
  ['tableHandles', sw.TABLE_HANDLES_ON],
  ['tableTabRow', sw.TABLE_TAB_ROW_ON],
  ['tablePanel', sw.TABLE_PANEL_ON],
  ['chartDock', sw.CHART_DOCK_ON],
  ['progressChartOnly', sw.PROGRESS_CHART_ONLY_ON],
  ['marquee', sw.MARQUEE_ON],
  ['selectAll', sw.SELECT_ALL_ON],
  ['groupCmd', sw.GROUP_CMD_ON],
  ['groupInside', sw.GROUP_INSIDE_ON],
  ['groupScale', sw.GROUP_SCALE_ON],
  ['bgFixed', sw.BG_FIXED_ON],
  ['objectLock', sw.OBJECT_LOCK_ON],
];

describe('0.18 editor switches', () => {
  it('toolsOf() carries every field with its constant', () => {
    const t = toolsOf();
    for (const [k, v] of FIELDS) expect(t[k], k).toBe(v);
  });
  it('an injected value overrides each, both ways', () => {
    for (const [k] of FIELDS) {
      expect(toolsOf({ [k]: false })[k], k).toBe(false);
      expect(toolsOf({ [k]: true })[k], k).toBe(true);
    }
  });
  it('TOOLS_018_OFF lists every field, off', () => {
    expect(Object.keys(sw.TOOLS_018_OFF).sort()).toEqual(FIELDS.map(([k]) => k).sort());
    expect(Object.values(sw.TOOLS_018_OFF).every((v) => v === false)).toBe(true);
    const t = toolsOf(sw.TOOLS_018_OFF);
    for (const [k] of FIELDS) expect(t[k]).toBe(false);
    // The 0.15.0 fields are untouched by the 0.18 ones.
    expect(t.charts).toBe(toolsOf().charts);
    expect(t.insert).toBe(toolsOf().insert);
  });
  it('the follow-up 0.17.0 lock switches: BG_FIXED_ON ships on (item 1 landed), OBJECT_LOCK_ON off until item 2 lands', () => {
    expect([sw.BG_FIXED_ON, sw.OBJECT_LOCK_ON]).toEqual([true, false]);
  });
});
