import { CHART_ON } from '@ordo/domain/charts.ts';
import { createContext, useContext } from 'react';
import { type EditorTools018, tools018Of } from './editorTools018.ts';
import { type EditorOptions, optionsOf } from './editorOptions.ts';

/**
 * The editor-tools switches of 0.15.0 (design-editor-tools §4.8): one per track, each a compile-time constant
 * like `WORDART_ON`. Off gives the 0.14.0 editor for that track exactly (pinned by the characterisation tests,
 * `test/insertSurfaceOff.test.ts`, `test/ObjectPanel.test.ts`, `test/objectBars.test.ts`). Every reader takes
 * its switch as an injected default (`opts.x ?? X_ON`, `toolsOf`) and is tested both ways; a test never edits
 * one. Track I lands all four lines; W, S and E each flip only their own.
 *
 * | switch              | track | off                                                                        |
 * |---------------------|-------|----------------------------------------------------------------------------|
 * | `INSERT_SURFACE_ON` | I     | island, coarse `Add` menu and table picker as 0.14.0; no palette group; no preview seam |
 * | `WORDART_EDIT_ON`   | W     | contrast cards as 0.14.0; no WordArt insert, Text look section or Bend action |
 * | `SHAPE_TOOLS_ON`    | S     | 0.14.0 three-item Shapes menu, legacy select and read-only pill            |
 * | `EFFECTS_EDIT_ON`   | E     | 0.14.0 shape shadow toggle; no picture or shape effects                    |
 *
 * Track K's switch is `CHART_ON` (`@ordo/domain/charts.ts`: one switch for the drawer, the converter and the editor),
 * read here as `charts`: off, no Chart insert entry and no chart section (a chart shape shows 0.14.0's shape section).
 */
export const INSERT_SURFACE_ON = true;
export const WORDART_EDIT_ON = true;
export const SHAPE_TOOLS_ON = true;
export const EFFECTS_EDIT_ON = true;

/** The four switches as one value, for the components that take them as an injected prop. */
export interface EditorTools extends EditorTools018 {
  readonly insert: boolean;
  readonly wordart: boolean;
  readonly shapes: boolean;
  readonly effects: boolean;
  /** Track K (`CHART_ON`). */
  readonly charts: boolean;
  /** The 0.16.0 editor-options switches (editorOptions.ts); `toolsOf` fills it when one is on or injected. */
  readonly options?: EditorOptions;
}

/** The switches a component runs with: the build's, unless a caller (a test) injects some. */
export function toolsOf(
  injected?: Partial<Omit<EditorTools, 'options'>> & { options?: Partial<EditorOptions> },
): EditorTools {
  return {
    insert: injected?.insert ?? INSERT_SURFACE_ON,
    wordart: injected?.wordart ?? WORDART_EDIT_ON,
    shapes: injected?.shapes ?? SHAPE_TOOLS_ON,
    effects: injected?.effects ?? EFFECTS_EDIT_ON,
    charts: injected?.charts ?? CHART_ON,
    // The 0.18 items (editorTools018.ts).
    ...tools018Of(injected),
    // ed1: the 0.16.0 options, present when one is on (injected, the build's or the window's): with every one off
    // the value is 0.15.0's exactly, and a reader's `options?.x` is false.
    ...withOptions(injected?.options),
  };
}

function withOptions(injected?: Partial<EditorOptions>): { options?: EditorOptions } {
  const o = optionsOf(injected);
  return injected || Object.values(o).some(Boolean) ? { options: o } : {};
}

/**
 * The switches under the editor (EditorView provides them from its `tools` prop, so a test can render any
 * component of the editor with a track on or off). Without a provider: the build's (`toolsOf()`).
 */
export const EditorToolsContext = createContext<EditorTools | undefined>(undefined);

export function useEditorTools(): EditorTools {
  return useContext(EditorToolsContext) ?? toolsOf();
}

/** The editor-options switches under the editor (`useEditorTools().options`, else the build's). */
export function useEditorOptions(): EditorOptions {
  return useEditorTools().options ?? optionsOf();
}
