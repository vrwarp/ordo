import { createContext, useContext } from 'react';

/**
 * The 0.16.0 editor-options and editor-speed switches (track ed1: EO editor options, EP editor perf), one per
 * item, each a compile-time constant read as an injected default (`optionsOf`, `toolsOf(...).options`) and tested
 * both ways; a test never edits one. With every one off (`ALL_OPTIONS_OFF` injected) the editor is 0.15.0 (pinned
 * by the characterisation digests in `test/ObjectPanel.test.ts`, `test/objectBars.test.ts`,
 * `test/insertSurfaceOff.test.ts`). 0.16.0 ships `OPTIONS_PANEL_ON` and `THEME_RESET_ON` on (owner 2026-12-21,
 * after the six Look cuts); the others are still off here.
 *
 * | switch                 | item    | off (0.15.0)                                                              |
 * |------------------------|---------|---------------------------------------------------------------------------|
 * | `SLIDER_FIELDS_ON`     | EO-1    | number fields for rotation, opacity, corner radius, stroke width          |
 * | `OPTIONS_PANEL_ON`     | EO-2    | the 0.15.0 section list                                                   |
 * | `SHADOW_ANGLE_ON`      | EO-3    | four direction chips                                                      |
 * | `THEME_RESET_ON`       | EO-4    | slide-level Reset to theme only                                           |
 * | `MULTI_PANEL_ON`       | EO-5    | the selection box view only                                               |
 * | `KIND_RULES_ON`        | EO-6    | rotation on tables, glow/soft edge on lines, disabled fields when locked  |
 * | `EDITOR_FIXES_ON`      | EO-7    | clipped alpha field, cut tile label, no per-selection letter spacing/lang |
 * | `TEXT_EFFECTS_MENU_ON` | EO-8    | separate Bend and contrast menus; WordArt in Insert                       |
 * | `PAINT_TABS_ON`        | EO-9    | paint pills as 0.15.0                                                     |
 * | `EDIT_LAYER_ON`        | EP-1/2  | every edit redraws the whole objects layer                                |
 * | `EDITOR_CSS_LAZY_ON`   | EP-3    | editor-tools CSS in the entry CSS                                         |
 *
 * `RELEASE_CANVASES_ON` (EP-4) lives in the renderer (`packages/renderer/src/canvas-release.ts`).
 */
export const SLIDER_FIELDS_ON = false;
export const OPTIONS_PANEL_ON = true;
export const SHADOW_ANGLE_ON = false;
export const THEME_RESET_ON = true;
export const MULTI_PANEL_ON = false;
export const KIND_RULES_ON = false;
export const EDITOR_FIXES_ON = false;
export const TEXT_EFFECTS_MENU_ON = false;
export const PAINT_TABS_ON = false;
export const EDIT_LAYER_ON = false;
export { EDITOR_CSS_LAZY_ON } from './editorCssSwitch.ts';
import { EDITOR_CSS_LAZY_ON } from './editorCssSwitch.ts';

/** The switches as one value (camelCase, one boolean per switch). */
export interface EditorOptions {
  readonly sliders: boolean;
  readonly panel: boolean;
  readonly shadowAngle: boolean;
  readonly themeReset: boolean;
  readonly multiPanel: boolean;
  readonly kindRules: boolean;
  readonly fixes: boolean;
  readonly textEffectsMenu: boolean;
  readonly paintTabs: boolean;
  readonly editLayer: boolean;
  readonly cssLazy: boolean;
}

/**
 * A window's own switches for the end-to-end tests of a switch that is still off: `?edopts=all` or
 * `?edopts=panel,sliders` on the operator page turns those on for that window (as `?arm=wait` does for
 * `GO_ARM_STANDIN`). Without the parameter (every real window) nothing changes. `cssLazy` is a build switch
 * (vite.config.ts) and is not taken from here.
 */
export function windowOptions(search?: string): Partial<EditorOptions> {
  let q = search;
  if (q === undefined) {
    try {
      q = typeof location === 'undefined' ? '' : location.search;
    } catch {
      q = '';
    }
  }
  const raw = new URLSearchParams(q).get('edopts');
  if (!raw) return {};
  const names = raw === 'all' ? Object.keys(ALL_OPTIONS_ON) : raw.split(',');
  const out: Record<string, boolean> = {};
  for (const n of names) if (n in ALL_OPTIONS_ON && n !== 'cssLazy') out[n] = true;
  return out as Partial<EditorOptions>;
}

let fromWindow: Partial<EditorOptions> | undefined;

/** The switches a component runs with: the build's, unless a caller (a test) or the window injects some. */
export function optionsOf(injected?: Partial<EditorOptions>): EditorOptions {
  fromWindow ??= windowOptions();
  const w = fromWindow;
  return {
    sliders: injected?.sliders ?? w.sliders ?? SLIDER_FIELDS_ON,
    panel: injected?.panel ?? w.panel ?? OPTIONS_PANEL_ON,
    shadowAngle: injected?.shadowAngle ?? w.shadowAngle ?? SHADOW_ANGLE_ON,
    themeReset: injected?.themeReset ?? w.themeReset ?? THEME_RESET_ON,
    multiPanel: injected?.multiPanel ?? w.multiPanel ?? MULTI_PANEL_ON,
    kindRules: injected?.kindRules ?? w.kindRules ?? KIND_RULES_ON,
    fixes: injected?.fixes ?? w.fixes ?? EDITOR_FIXES_ON,
    textEffectsMenu: injected?.textEffectsMenu ?? w.textEffectsMenu ?? TEXT_EFFECTS_MENU_ON,
    paintTabs: injected?.paintTabs ?? w.paintTabs ?? PAINT_TABS_ON,
    editLayer: injected?.editLayer ?? w.editLayer ?? EDIT_LAYER_ON,
    cssLazy: injected?.cssLazy ?? EDITOR_CSS_LAZY_ON,
  };
}

/** Every switch off: what a test of the 0.15.0 editor injects (the build's defaults are no longer all off). */
export const ALL_OPTIONS_OFF: EditorOptions = {
  sliders: false,
  panel: false,
  shadowAngle: false,
  themeReset: false,
  multiPanel: false,
  kindRules: false,
  fixes: false,
  textEffectsMenu: false,
  paintTabs: false,
  editLayer: false,
  cssLazy: false,
};

/** Every switch on: what the track's tests inject. */
export const ALL_OPTIONS_ON: EditorOptions = {
  sliders: true,
  panel: true,
  shadowAngle: true,
  themeReset: true,
  multiPanel: true,
  kindRules: true,
  fixes: true,
  textEffectsMenu: true,
  paintTabs: true,
  editLayer: true,
  cssLazy: true,
};

/**
 * The options outside the editor's tools context (components/ that must not import the editor): the build's
 * unless a provider injects them.
 */
export const EditorOptionsContext = createContext<EditorOptions | undefined>(undefined);

export function useOptionsContext(): EditorOptions {
  return useContext(EditorOptionsContext) ?? optionsOf();
}
