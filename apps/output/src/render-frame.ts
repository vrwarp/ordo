/**
 * The render worker's frame loop glue (moved out of render.worker.ts for a unit test, O55): every engine frame is
 * followed by the B1 cue flip's frame step (ring frame gaps, presented cues), told whether the frame is on the screen.
 */

/** The engine's frame counters. */
export type FrameCounts = { readonly framesDrawn: number; readonly framesSkipped: number };

/** The cue flip's per-frame surface (`CueFlips`). */
export type FrameFlips = {
  takeStamp(): number;
  afterFrame(frameAt: number, drew: boolean, now: number): void;
};

/**
 * Frames drawn, and frames not drawn because the canvas already showed them (GateFix9: both are on the screen, so a
 * skipped frame counts as drawn for the flip ring). A frame the engine could not draw (no compositor while
 * rebuilding, a draw that threw) is in neither.
 */
export const shownFrames = (e: FrameCounts | null): number => (e ? e.framesDrawn + e.framesSkipped : 0);

/**
 * The engine's `raf`: runs the engine's frame callback on the native rAF, then the cue flip's `afterFrame`. The rAF
 * time (plus `timeOrigin`) measures the frame gaps; the flip is stamped `now()` at this callback (never before its
 * go), and marked undrawn when the engine did not put the frame on the screen. O46: with the GO counter, the stamp
 * the engine's guard took after the draw, before it read the counter (`takeStamp`).
 */
export function frameLoop(
  engine: () => FrameCounts | null,
  flips: () => FrameFlips | null,
  rafNative: (cb: (ts: number) => void) => number,
  timeOrigin: number,
  now: () => number,
): (cb: (ts: number) => void) => number {
  let engineFrame: ((ts: number) => void) | null = null;
  const afterEngineFrame = (ts: number): void => {
    /* @hot */
    const shown = shownFrames(engine());
    engineFrame?.(ts);
    const cf = flips();
    if (!cf) return;
    const st = cf.takeStamp();
    cf.afterFrame(timeOrigin + ts, shownFrames(engine()) !== shown, st >= 0 ? st : now());
  };
  return (cb) => {
    engineFrame = cb;
    return rafNative(afterEngineFrame);
  };
}
