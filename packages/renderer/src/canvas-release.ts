/**
 * ed1 EP-4: release a scratch or intermediate canvas the renderer lets go of (width 0 frees its backing store at
 * once, as bake.ts, picture.ts and text/pictures.ts already do for theirs) instead of at the next collection. Never
 * called on a canvas whose picture is still in use (a unit or frame picture, a caller's `opts.canvas`, a frame
 * stopped to be resumed). Off (`RELEASE_CANVASES_ON` false): nothing is written, as 0.15.0. No pixel changes.
 */
export const RELEASE_CANVASES_ON = false;

let on = RELEASE_CANVASES_ON;

/** Tests (and a host that measures both ways) set the switch for this thread. */
export function setCanvasRelease(v: boolean): void {
  on = v;
}

export function releaseCanvas(c: { width: number } | undefined | null): void {
  if (!on || !c) return;
  try {
    c.width = 0;
  } catch {
    // A canvas that cannot be resized (transferred to a worker) keeps its store until collected.
  }
}
