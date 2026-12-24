/*
 * A double-click (double-tap) on the editor's canvas is two presses on the canvas with nothing pressed between
 * them. Konva fires its dblclick / dbltap for any two clicks on one shape inside `Konva.dblClickWindow` (400 ms),
 * also when a press elsewhere on the page came between them: a click on a table's cell, Split cell… and Undo on
 * the panel, and a click on the cell again inside 400 ms opened the cell's text, as a double-click would. The
 * canvas reports every press on the page (`press`, a capture listener on the document); its double-click
 * handlers act only when `isDouble` says the last two presses were both on the canvas.
 */

export type DoublePress = {
  /** A press on the page: on the canvas or elsewhere. */
  press(onCanvas: boolean): void;
  /** Whether the last press on the canvas followed the one before it with no press elsewhere between. */
  isDouble(): boolean;
};

export function doublePress(): DoublePress {
  let elsewhere = false;
  let joined = true;
  return {
    press(onCanvas) {
      if (!onCanvas) {
        elsewhere = true;
        return;
      }
      joined = !elsewhere;
      elsewhere = false;
    },
    isDouble: () => joined,
  };
}
