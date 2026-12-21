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
      KIND_RULES_ON: O.KIND_RULES_ON,
      EDITOR_FIXES_ON: O.EDITOR_FIXES_ON,
      TEXT_EFFECTS_MENU_ON: O.TEXT_EFFECTS_MENU_ON,
      PAINT_TABS_ON: O.PAINT_TABS_ON,
      EDIT_LAYER_ON: O.EDIT_LAYER_ON,
      EDITOR_CSS_LAZY_ON: O.EDITOR_CSS_LAZY_ON,
    }).toEqual({
      SLIDER_FIELDS_ON: false,
      // 0.16.0 (owner 2026-12-21): the options panel, after the six Look cuts, and Reset to theme with it.
      OPTIONS_PANEL_ON: true,
      SHADOW_ANGLE_ON: false,
      THEME_RESET_ON: true,
      MULTI_PANEL_ON: false,
      KIND_RULES_ON: false,
      EDITOR_FIXES_ON: false,
      TEXT_EFFECTS_MENU_ON: false,
      PAINT_TABS_ON: false,
      EDIT_LAYER_ON: false,
      EDITOR_CSS_LAZY_ON: false,
    });
  });

  it('toolsOf fills the options; an injected one wins, the others keep the build’s', () => {
    const t = toolsOf({ options: { panel: true } });
    expect(t.options?.panel).toBe(true);
    expect(t.options?.sliders).toBe(O.SLIDER_FIELDS_ON);
    // The build's: the options panel and Reset to theme on (0.16.0), the others still off here.
    expect(toolsOf().options).toEqual(O.optionsOf());
    expect(toolsOf().options?.panel).toBe(true);
    expect(toolsOf().options?.themeReset).toBe(true);
    // Every switch off, injected: each reader's `options?.x` is false, as 0.15.0 (ObjectPanel/objectBars digests).
    expect(toolsOf({ options: O.ALL_OPTIONS_OFF }).options).toEqual(O.ALL_OPTIONS_OFF);
    expect(Object.values(O.optionsOf(O.ALL_OPTIONS_OFF)).some(Boolean)).toBe(false);
    expect(Object.keys(O.ALL_OPTIONS_OFF).sort()).toEqual(Object.keys(O.ALL_OPTIONS_ON).sort());
    expect(toolsOf({ options: {} }).options).toEqual(O.optionsOf());
    expect(Object.keys(O.optionsOf()).sort()).toEqual(Object.keys(O.ALL_OPTIONS_ON).sort());
  });

  it('a window turns switches on only with ?edopts (never cssLazy, a build switch)', () => {
    expect(O.windowOptions('')).toEqual({});
    expect(O.windowOptions('?x=1')).toEqual({});
    expect(O.windowOptions('?edopts=panel,sliders,nope')).toEqual({ panel: true, sliders: true });
    const all = O.windowOptions('?edopts=all');
    expect(all.cssLazy).toBeUndefined();
    expect(Object.keys(all)).toHaveLength(Object.keys(O.ALL_OPTIONS_ON).length - 1);
  });

  it('close-016: `-name` turns a switch off for the window (a shipped-on switch’s off path), never cssLazy', () => {
    expect(O.windowOptions('?edopts=-editLayer')).toEqual({ editLayer: false });
    expect(O.windowOptions('?edopts=panel,-editLayer,-nope,-cssLazy')).toEqual({
      panel: true,
      editLayer: false,
    });
    expect(O.optionsOf({ ...O.windowOptions('?edopts=-editLayer') }).editLayer).toBe(false);
    // `all` then an off entry: every switch on but that one.
    const allBut = O.windowOptions('?edopts=all,-editLayer');
    expect(allBut.editLayer).toBe(false);
    expect(allBut.panel).toBe(true);
  });
});
