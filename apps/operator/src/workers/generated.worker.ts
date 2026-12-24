/// <reference lib="webworker" />
import type { GeneratedSpec } from '@ordo/domain';
import {
  createMotionEngine,
  MOTION_HEIGHT,
  MOTION_START,
  MOTION_WIDTH,
  type MotionEngine,
  type MotionScene,
  motionScene,
  nextGrace,
} from '@ordo/renderer/motion/index.ts';

/**
 * Draws generated backgrounds for the operator's pages with the engine of the screens (design/31), away from the
 * page. A worker does one of two things: the still of one recipe ("The still"), after which the page ends it, or the
 * mixer's moving picture ("The mixer") for as long as the mixer is open.
 */
export type StillReq = { t: 'still'; spec: GeneratedSpec };
export type StillRes =
  | { t: 'done'; png: Blob }
  /** 'webgl': this browser has no WebGL 2. 'recipe': an option this build does not know. 'draw': it failed. */
  | { t: 'failed'; why: 'webgl' | 'recipe' | 'draw'; detail?: string };

export type PreviewReq =
  | { t: 'start'; canvas: OffscreenCanvas; spec: GeneratedSpec; playing: boolean }
  | { t: 'spec'; spec: GeneratedSpec }
  | { t: 'play'; playing: boolean }
  /** Show the recipe's passing moment now. */
  | { t: 'moment' };
export type PreviewRes = {
  t: 'preview';
  /** 'webgl': this browser has no WebGL 2; 'failed': the graphics driver refused the recipe, or it is unknown. */
  state: 'waiting' | 'shown' | 'failed' | 'webgl';
};

/**
 * The still: the recipe's first moment at full size, as a PNG, so the screens' first moving frame is the still. A
 * software WebGL will do for one picture.
 */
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

/**
 * The moving picture: smaller and at 30 pictures a second, since the operator's computer is often the one that draws
 * the outputs. The last picture stays while the next recipe's shaders are made ready.
 */
const PREVIEW = { width: 960, height: 540, divide: 1.5 };
const FRAME_MS = 33;

let engine: MotionEngine | undefined;
let shown: MotionScene | undefined;
let wanted: MotionScene | undefined;
let playing = true;
let clock = MOTION_START;
let last = 0;
/** A picture that stands still is drawn again only when something changed. */
let stale = true;
let told: PreviewRes['state'] | undefined;

function tell(state: PreviewRes['state']): void {
  if (told === state) return;
  told = state;
  self.postMessage({ t: 'preview', state } satisfies PreviewRes);
}

function want(spec: GeneratedSpec): void {
  wanted = motionScene(spec);
  told = undefined;
  if (!wanted) tell('failed');
}

function tick(): void {
  const now = performance.now();
  // A page that was hidden, or a long wait for the driver, does not make the picture jump.
  if (playing && last) clock += Math.min(now - last, 200);
  last = now;
  if (engine?.lost()) {
    tell('failed');
    return;
  }
  if (engine && !engine.busy()) {
    if (wanted) {
      const state = engine.prepare(wanted);
      if (state === 'compiling') tell('waiting');
      else {
        if (state === 'ready') shown = wanted;
        else tell('failed');
        wanted = undefined;
        stale = true;
      }
    }
    if (shown && (playing || stale) && engine.draw(shown, clock)) {
      stale = false;
      if (!wanted && told !== 'failed') tell('shown');
    }
  }
  // As long a rest as the work took: a computer without a graphics card stays usable.
  const took = performance.now() - now;
  setTimeout(tick, Math.max(FRAME_MS - took, took, 4));
}

self.addEventListener('message', (ev: MessageEvent<StillReq | PreviewReq>) => {
  const m = ev.data;
  if (m.t === 'still') {
    still(m.spec).then(
      (r) => self.postMessage(r),
      (e: unknown) =>
        self.postMessage({
          t: 'failed',
          why: 'draw',
          detail: e instanceof Error ? e.message : String(e),
        } satisfies StillRes),
    );
  } else if (m.t === 'start') {
    playing = m.playing;
    want(m.spec);
    engine = createMotionEngine(m.canvas, { ...PREVIEW, software: true });
    if (engine) tick();
    else tell('webgl');
  } else if (m.t === 'spec') want(m.spec);
  else if (m.t === 'play') playing = m.playing;
  else {
    const s = wanted ?? shown;
    if (s?.grace) clock = nextGrace(s.seed, clock);
    stale = true;
  }
});
