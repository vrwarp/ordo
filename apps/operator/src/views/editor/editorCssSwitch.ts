/**
 * ed1 EP-3 (`EDITOR_CSS_LAZY_ON`): where the editor tools' CSS (views/editor/editorTools.css) loads. Off: the entry
 * CSS, right after styles.css (0.15.0's place and order). On: with the editor chunk only. A build switch: read by
 * vite.config.ts (aliases `virtual:editor-tools-css` and `virtual:editor-tools-css-lazy`); `ORDO_EDITOR_CSS_LAZY=1`
 * turns it on for a measurement build without editing the constant.
 */
export const EDITOR_CSS_LAZY_ON = false;

/** The two aliases' targets for a build (`lazy`: the switch as the build sees it). */
export function editorCssAliases(lazy: boolean, real: string, empty: string): Record<string, string> {
  return {
    'virtual:editor-tools-css': lazy ? empty : real,
    'virtual:editor-tools-css-lazy': lazy ? real : empty,
  };
}
