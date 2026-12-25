/**
 * The 0.16.0 editor-options switches (track ed1, `views/editor/editorOptions.ts`): the shipped value of each, and
 * the plumbing through `toolsOf` (a test injects a switch; the rest keep the build's values).
 */
import { describe, expect, it } from 'vitest';
import * as O from '../src/views/editor/editorOptions.ts';
import { toolsOf } from '../src/views/editor/editorTools.ts';

describe('editor options switches (ed1)', () => {
  it('ships each switch at its recorded value', () => {
    expect({
      SLIDER_FIELDS_ON: O.SLIDER_FIELDS_ON,
      OPTIONS_PANEL_ON: O.OPTIONS_PANEL_ON,
      SHADOW_ANGLE_ON: O.SHADOW_ANGLE_ON,
      THEME_RESET_ON: O.THEME_RESET_ON,
      MULTI_PANEL_ON: O.MULTI_PANEL_ON,
      MULTI_SELECT_ONE_ON: O.MULTI_SELECT_ONE_ON,
      KIND_RULES_ON: O.KIND_RULES_ON,
      EDITOR_FIXES_ON: O.EDITOR_FIXES_ON,
      TEXT_EFFECTS_MENU_ON: O.TEXT_EFFECTS_MENU_ON,
      PAINT_TABS_ON: O.PAINT_TABS_ON,
      EDIT_LAYER_ON: O.EDIT_LAYER_ON,
      GRID_BATCH_ON: O.GRID_BATCH_ON,
    }).toEqual({
      // 0.16.0 (owner 2026-12-21T08:40Z: the track-recommended flips on).
      SLIDER_FIELDS_ON: true,
      // 0.16.0 (owner 2026-12-21): the options panel, after the six Look cuts, and Reset to theme with it.
      OPTIONS_PANEL_ON: true,
      SHADOW_ANGLE_ON: true,
      THEME_RESET_ON: true,
      MULTI_PANEL_ON: true,
      // On (follow-up 0.17.0 item 3, owner 2026-12-24): Select one in the multi-selection panel.
      MULTI_SELECT_ONE_ON: true,
      KIND_RULES_ON: true,
      EDITOR_FIXES_ON: true,
      TEXT_EFFECTS_MENU_ON: true,
      PAINT_TABS_ON: true,
      // On: close-016 ed2-rebuild (owner rule met: slider, grid, enter/leave, selection, first edit no worse).
      EDIT_LAYER_ON: true,
      // Off (close-016 ed2-rebuild): one keystroke a frame has nothing to batch; grid frames over 16 ms were more.
      GRID_BATCH_ON: false,
    });
  });

  it('toolsOf fills the options; an injected one wins, the others keep the build’s', () => {
    const t = toolsOf({ options: { panel: true } });
    expect(t.options?.panel).toBe(true);
    expect(t.options?.sliders).toBe(O.SLIDER_FIELDS_ON);
    // The build's (0.16.0): every switch on but the grid batch (the edit layer on since close-016 ed2-rebuild).
    expect(toolsOf().options).toEqual(O.optionsOf());
    expect(toolsOf().options).toEqual({ ...O.ALL_OPTIONS_ON, gridBatch: false });
    // The edit layer's explicit off path (0.15.0 drawing): injected, or a window's `?edopts=-editLayer`.
    expect(toolsOf({ options: { editLayer: false } }).options?.editLayer).toBe(false);
    expect(O.optionsOf({ ...O.windowOptions('?edopts=-editLayer') }).editLayer).toBe(false);
    // Every switch off, injected: each reader's `options?.x` is false, as 0.15.0 (ObjectPanel/objectBars digests).
    expect(toolsOf({ options: O.ALL_OPTIONS_OFF }).options).toEqual(O.ALL_OPTIONS_OFF);
    expect(Object.values(O.optionsOf(O.ALL_OPTIONS_OFF)).some(Boolean)).toBe(false);
    expect(Object.keys(O.ALL_OPTIONS_OFF).sort()).toEqual(Object.keys(O.ALL_OPTIONS_ON).sort());
    expect(toolsOf({ options: {} }).options).toEqual(O.optionsOf());
    expect(Object.keys(O.optionsOf()).sort()).toEqual(Object.keys(O.ALL_OPTIONS_ON).sort());
  });

  it('a window turns switches on only with ?edopts', () => {
    expect(O.windowOptions('')).toEqual({});
    expect(O.windowOptions('?x=1')).toEqual({});
    expect(O.windowOptions('?edopts=panel,sliders,nope')).toEqual({ panel: true, sliders: true });
    const all = O.windowOptions('?edopts=all');
    expect(Object.keys(all)).toHaveLength(Object.keys(O.ALL_OPTIONS_ON).length);
  });

  it('close-016: `-name` turns a switch off for the window (a shipped-on switch’s off path)', () => {
    expect(O.windowOptions('?edopts=-editLayer')).toEqual({ editLayer: false });
    expect(O.windowOptions('?edopts=panel,-editLayer,-nope')).toEqual({
      panel: true,
      editLayer: false,
    });
    expect(O.optionsOf({ ...O.windowOptions('?edopts=-editLayer') }).editLayer).toBe(false);
    // `all` then an off entry: every switch on but that one.
    const allBut = O.windowOptions('?edopts=all,-editLayer');
    expect(allBut.editLayer).toBe(false);
    expect(allBut.panel).toBe(true);
  });

  it('ed2-rebuild: the chart grid’s batched writes (EP-2) are their own switch, not the edit layer’s (off)', () => {
    expect(O.GRID_BATCH_ON).toBe(false);
    expect(O.optionsOf({ editLayer: true }).gridBatch).toBe(false);
    expect(O.windowOptions('?edopts=editLayer')).toEqual({ editLayer: true });
    expect(O.windowOptions('?edopts=gridBatch')).toEqual({ gridBatch: true });
    expect(O.optionsOf({ gridBatch: true }).editLayer).toBe(O.EDIT_LAYER_ON);
  });

  it('follow-up 0.17.0 item 3: Select one is its own switch, with a window off path', () => {
    expect(O.optionsOf().multiSelectOne).toBe(O.MULTI_SELECT_ONE_ON);
    expect(O.ALL_OPTIONS_OFF.multiSelectOne).toBe(false);
    expect(O.ALL_OPTIONS_ON.multiSelectOne).toBe(true);
    expect(O.windowOptions('?edopts=-multiSelectOne')).toEqual({ multiSelectOne: false });
    expect(O.optionsOf({ ...O.windowOptions('?edopts=-multiSelectOne') }).multiSelectOne).toBe(false);
    expect(O.optionsOf({ multiSelectOne: false }).multiPanel).toBe(O.MULTI_PANEL_ON);
  });
});
