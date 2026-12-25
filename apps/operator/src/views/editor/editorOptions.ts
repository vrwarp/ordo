import { createContext, useContext } from 'react';

/**
 * The 0.16.0 editor-options and editor-speed switches (track ed1: EO editor options, EP editor perf), one per
 * item, each a compile-time constant read as an injected default (`optionsOf`, `toolsOf(...).options`) and tested
 * both ways; a test never edits one. With every one off (`ALL_OPTIONS_OFF` injected) the editor is 0.15.0 (pinned
 * by the characterisation digests in `test/ObjectPanel.test.ts`, `test/objectBars.test.ts`,
 * `test/insertSurfaceOff.test.ts`). 0.16.0 ships `OPTIONS_PANEL_ON` and `THEME_RESET_ON` on (owner 2026-12-21,
 * after the six Look cuts) and EO-1, EO-3 and EO-5..EO-9 on (owner 2026-12-21T08:40Z, the track's recommendation);
 * `EDIT_LAYER_ON` (EP-1) ships on (close-016 ed2-rebuild); `GRID_BATCH_ON` (EP-2) stays off. `EDITOR_CSS_LAZY_ON`
 * (EP-3, the editor tools' CSS with the editor chunk) was removed in 0.16.0 (no measured gain): that CSS loads in the
 * entry, right after styles.css. `?edopts=-name` is a window's off path.
 *
 * | switch                 | item    | off (0.15.0)                                                              |
 * |------------------------|---------|---------------------------------------------------------------------------|
 * | `SLIDER_FIELDS_ON`     | EO-1    | number fields for rotation, opacity, corner radius, stroke width          |
 * | `OPTIONS_PANEL_ON`     | EO-2    | the 0.15.0 section list                                                   |
 * | `SHADOW_ANGLE_ON`      | EO-3    | four direction chips                                                      |
 * | `THEME_RESET_ON`       | EO-4    | slide-level Reset to theme only                                           |
 * | `MULTI_PANEL_ON`       | EO-5    | the selection box view only                                               |
 * | `MULTI_SELECT_ONE_ON`  | 0.17 #3 | no Select one in the multi-selection panel (no effect with EO-5 off)      |
 * | `KIND_RULES_ON`        | EO-6    | rotation on tables, glow/soft edge on lines, disabled fields when locked  |
 * | `EDITOR_FIXES_ON`      | EO-7    | clipped alpha field, cut tile label, no per-selection letter spacing/lang |
 * | `TEXT_EFFECTS_MENU_ON` | EO-8    | separate Bend and contrast menus; WordArt in Insert                       |
 * | `PAINT_TABS_ON`        | EO-9    | paint pills as 0.15.0                                                     |
 * | `EDIT_LAYER_ON`        | EP-1    | every edit redraws the whole objects layer                                |
 * | `GRID_BATCH_ON`        | EP-2    | the chart grid writes the store once a keystroke                          |
 *
 * `RELEASE_CANVASES_ON` (EP-4) lives in the renderer (`packages/renderer/src/canvas-release.ts`).
 */
export const SLIDER_FIELDS_ON = true;
export const OPTIONS_PANEL_ON = true;
export const SHADOW_ANGLE_ON = true;
export const THEME_RESET_ON = true;
export const MULTI_PANEL_ON = true;
// Follow-up 0.17.0 item 3 (owner 2026-12-24): the multi-selection panel's "Select one" (the old group note's control,
// so a member of a selected group is picked alone without Alt-click or a long press). Read only with MULTI_PANEL_ON.
export const MULTI_SELECT_ONE_ON = true;
export const KIND_RULES_ON = true;
export const EDITOR_FIXES_ON = true;
export const TEXT_EFFECTS_MENU_ON = true;
export const PAINT_TABS_ON = true;
// close-016 ed2-rebuild (owner 2026-12-21T15:10Z "start now as it's own track alongside"; rule: on only if the slider
// worst frame and frames over 16 ms are no worse than off within noise, and nothing else regresses): on. Rebuilt so no
// object changes layer (no remount entering or leaving a burst; editLayerDraw.ts); measured with every JS entry timed,
// off and on interleaved, 20 runs per arm: slider, grid typing, enter/leave, selection change and first edit no worse.
export const EDIT_LAYER_ON = true;
// close-016 ed2-rebuild: EP-2 (the chart grid's store writes batched to one a frame) was read from EDIT_LAYER_ON; it is
// its own switch now, off: at one keystroke a frame there is nothing to batch, and moving the write (and React's
// commit) into the frame's rAF put it in the same frame as the draw (grid frames over 16 ms 3.7 % off, 6.9 % on).
export const GRID_BATCH_ON = false;

/** The switches as one value (camelCase, one boolean per switch). */
export interface EditorOptions {
  readonly sliders: boolean;
  readonly panel: boolean;
  readonly shadowAngle: boolean;
  readonly themeReset: boolean;
  readonly multiPanel: boolean;
  readonly multiSelectOne: boolean;
  readonly kindRules: boolean;
  readonly fixes: boolean;
  readonly textEffectsMenu: boolean;
  readonly paintTabs: boolean;
  readonly editLayer: boolean;
  readonly gridBatch: boolean;
}

/**
 * A window's own switches for the end-to-end tests of a switch that is still off: `?edopts=all` or
 * `?edopts=panel,sliders` on the operator page turns those on for that window (as `?arm=wait` does for
 * `GO_ARM_STANDIN`); `-name` turns one off (`?edopts=-editLayer`: the off path of a switch shipped on). Without the
 * parameter (every real window) nothing changes.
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
  // `all` stands for every name; `-name` turns that switch off (the off path of a switch shipped on, close-016).
  const names = raw.split(',').flatMap((n) => (n === 'all' ? Object.keys(ALL_OPTIONS_ON) : [n]));
  const out: Record<string, boolean> = {};
  for (const n of names) {
    const off = n.startsWith('-');
    const k = off ? n.slice(1) : n;
    if (k in ALL_OPTIONS_ON) out[k] = !off;
  }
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
    multiSelectOne: injected?.multiSelectOne ?? w.multiSelectOne ?? MULTI_SELECT_ONE_ON,
    kindRules: injected?.kindRules ?? w.kindRules ?? KIND_RULES_ON,
    fixes: injected?.fixes ?? w.fixes ?? EDITOR_FIXES_ON,
    textEffectsMenu: injected?.textEffectsMenu ?? w.textEffectsMenu ?? TEXT_EFFECTS_MENU_ON,
    paintTabs: injected?.paintTabs ?? w.paintTabs ?? PAINT_TABS_ON,
    editLayer: injected?.editLayer ?? w.editLayer ?? EDIT_LAYER_ON,
    gridBatch: injected?.gridBatch ?? w.gridBatch ?? GRID_BATCH_ON,
  };
}

/** Every switch off: what a test of the 0.15.0 editor injects (the build's defaults are no longer all off). */
export const ALL_OPTIONS_OFF: EditorOptions = {
  sliders: false,
  panel: false,
  shadowAngle: false,
  themeReset: false,
  multiPanel: false,
  multiSelectOne: false,
  kindRules: false,
  fixes: false,
  textEffectsMenu: false,
  paintTabs: false,
  editLayer: false,
  gridBatch: false,
};

/** Every switch on: what the track's tests inject. */
export const ALL_OPTIONS_ON: EditorOptions = {
  sliders: true,
  panel: true,
  shadowAngle: true,
  themeReset: true,
  multiPanel: true,
  multiSelectOne: true,
  kindRules: true,
  fixes: true,
  textEffectsMenu: true,
  paintTabs: true,
  editLayer: true,
  gridBatch: true,
};

/**
 * The options outside the editor's tools context (components/ that must not import the editor): the build's
 * unless a provider injects them.
 */
export const EditorOptionsContext = createContext<EditorOptions | undefined>(undefined);

export function useOptionsContext(): EditorOptions {
  return useContext(EditorOptionsContext) ?? optionsOf();
}
