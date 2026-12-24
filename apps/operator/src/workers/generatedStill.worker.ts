/// <reference lib="webworker" />
import type { GeneratedSpec } from '@ordo/domain';
import {
  createMotionEngine,
  MOTION_HEIGHT,
  MOTION_START,
  MOTION_WIDTH,
  motionScene,
} from '@ordo/renderer/motion/index.ts';

/**
 * Draws the still of a generated background (design/31 "The still"): its first moment at full size, as a PNG, by the
 * very engine the screens move it with, so the first moving frame is the still. One recipe per worker: the page ends
 * it after the answer. A software WebGL will do for one picture.
 */
export type StillReq = { spec: GeneratedSpec };
export type StillRes =
  | { t: 'done'; png: Blob }
  /** 'webgl': this browser has no WebGL 2. 'recipe': an option this build does not know. 'draw': it failed. */
  | { t: 'failed'; why: 'webgl' | 'recipe' | 'draw'; detail?: string };

async function still(spec: GeneratedSpec): Promise<StillRes> {
  const scene = motionScene(spec);
  if (!scene) return { t: 'failed', why: 'recipe' };
  const canvas = new OffscreenCanvas(MOTION_WIDTH, MOTION_HEIGHT);
  let detail: string | undefined;
  const engine = createMotionEngine(canvas, {
    software: true,
    onError: (m) => {
      detail = m;
    },
  });
  if (!engine) return { t: 'failed', why: 'webgl' };
  if (engine.prepare(scene, true) !== 'ready' || !engine.draw(scene, MOTION_START))
    return { t: 'failed', why: 'draw', ...(detail ? { detail } : {}) };
  return { t: 'done', png: await canvas.convertToBlob({ type: 'image/png' }) };
}

self.addEventListener('message', (ev: MessageEvent<StillReq>) => {
  still(ev.data.spec).then(
    (r) => self.postMessage(r),
    (e: unknown) =>
      self.postMessage({
        t: 'failed',
        why: 'draw',
        detail: e instanceof Error ? e.message : String(e),
      } satisfies StillRes),
  );
});
