import { createContext, useContext } from 'react';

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
 */
export const INSERT_SURFACE_ON = false;
export const WORDART_EDIT_ON = false;
export const SHAPE_TOOLS_ON = false;
export const EFFECTS_EDIT_ON = false;

/** The four switches as one value, for the components that take them as an injected prop. */
export interface EditorTools {
  readonly insert: boolean;
  readonly wordart: boolean;
  readonly shapes: boolean;
  readonly effects: boolean;
}

/** The switches a component runs with: the build's, unless a caller (a test) injects some. */
export function toolsOf(injected?: Partial<EditorTools>): EditorTools {
  return {
    insert: injected?.insert ?? INSERT_SURFACE_ON,
    wordart: injected?.wordart ?? WORDART_EDIT_ON,
    shapes: injected?.shapes ?? SHAPE_TOOLS_ON,
    effects: injected?.effects ?? EFFECTS_EDIT_ON,
  };
}

/**
 * The switches under the editor (EditorView provides them from its `tools` prop, so a test can render any
 * component of the editor with a track on or off). Without a provider: the build's (`toolsOf()`).
 */
export const EditorToolsContext = createContext<EditorTools | undefined>(undefined);

export function useEditorTools(): EditorTools {
  return useContext(EditorToolsContext) ?? toolsOf();
}
