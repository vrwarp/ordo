import type { AssetLiveRole, AssetToRender } from '@ordo/renderer/messages.ts';
import { FIRST_CHECK_FRAMES, type FlipTimer, MAX_CHECK_FRAMES, RECHECK_FRAMES } from './flip-timer.ts';
import { type LayerStack, SRC_BITMAP, SRC_SCENE, type StackContent } from '@ordo/renderer/stacks.ts';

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
  timer?: FlipTimer,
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
  if (!timer) {
    return (cb) => {
      engineFrame = cb;
      return rafNative(afterEngineFrame);
    };
  }
  // d/svc 4c (`FLIP_TIMER_ON`, `timer.on`): each frame request runs once, by its rAF or by the timer when a flip is due and the
  // rAF is withheld; the other one finds its request spent (`gen` moved on) and draws nothing.
  let gen = 0;
  let pending: unknown;
  const runOnce = (g: number, ts: number): void => {
    if (g !== gen) return;
    gen++;
    if (pending !== undefined) timer.clearTimer(pending);
    pending = undefined;
    afterEngineFrame(ts);
  };
  let askedAt = 0;
  const check = (g: number): void => {
    pending = undefined;
    if (g !== gen) return;
    // Review live-8: a hidden window polls no more (its frames come from rAF alone).
    if (timer.hidden?.()) return;
    if (timer.due()) runOnce(g, now() - timeOrigin);
    // Review live-8: polling stops once the request is MAX_CHECK_FRAMES old (rAF withheld for good: a hidden window).
    else if (now() + timer.frameMs() * RECHECK_FRAMES <= askedAt + timer.frameMs() * MAX_CHECK_FRAMES)
      pending = timer.setTimer(() => check(g), timer.frameMs() * RECHECK_FRAMES);
  };
  return (cb) => {
    engineFrame = cb;
    const g = gen;
    if (pending !== undefined) timer.clearTimer(pending);
    pending = undefined;
    // Read per request: the render worker turns it on at init, once the window's switches are known.
    askedAt = now();
    if (timer.on && !timer.hidden?.())
      pending = timer.setTimer(() => check(g), timer.frameMs() * FIRST_CHECK_FRAMES);
    return rafNative((ts) => runOnce(g, ts));
  };
}

/**
 * Track G (deepen C2): a stand-in a GO took after it was sent (`AssetLiveRole`, the asset port): the layer's armed or
 * queued content of that key gets the live role (`LayerStack.takeLive`); before the engine runs, an offer of that layer
 * and key still waiting (`early`, offered in order later) carries it instead.
 */
export function assetLiveRole(
  a: AssetLiveRole,
  engine: { readonly layers: readonly LayerStack<ImageBitmap>[] } | null,
  early: readonly { layer: number; c: StackContent<ImageBitmap> }[],
): void {
  if (engine) {
    engine.layers[a.layer]?.takeLive(a.key);
    return;
  }
  for (const o of early) if (o.layer === a.layer && o.c.key === a.key) o.c.role = 'live';
}

/**
 * The stack content of an asset port message (the render worker's `attachAsset`). O84 (Q198): it keeps the job's
 * role, so an armed-role newcomer never evicts a GO's content that came before the GO's flip (StackContent.role).
 */
export function assetContent(a: AssetToRender): StackContent<ImageBitmap> {
  return a.kind === SRC_SCENE
    ? {
        key: a.key,
        kind: SRC_SCENE,
        bitmap: a.bitmap,
        x: a.x,
        y: a.y,
        cueIndex: a.cueIndex,
        refresh: a.refresh,
        refreshFadeMs: a.refreshFadeMs,
        over: a.over ?? null,
        overX: a.overX,
        overY: a.overY,
        plane: a.plane,
        parts: a.parts,
        videoSlot: a.videoSlot,
        videoGen: a.videoGen,
        role: a.role,
      }
    : {
        key: a.key,
        kind: SRC_BITMAP,
        bitmap: a.bitmap,
        x: a.x,
        y: a.y,
        opaque: a.opaque,
        parts: a.parts,
        scale: a.scale,
        cueIndex: a.cueIndex,
        refresh: a.refresh,
        refreshFadeMs: a.refreshFadeMs,
        role: a.role,
      };
}
