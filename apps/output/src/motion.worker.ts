import type { RenderToMotion } from '@ordo/renderer/messages.ts';
import { createMotionEngine } from '@ordo/renderer/motion/engine.ts';
import type { MainToMotion, MotionToMain } from './motion-host.ts';
import { MotionPlayer } from './motion-player.ts';

/**
 * Motion worker (design/31 "Screens", ADR 0020): draws the generated backgrounds of the live, leaving and next cue
 * with WebGL on a canvas of its own and hands each picture to the render worker as a video frame, on a channel of
 * their own. It is not needed for a service: everything it draws lies over a still the render worker holds, so when
 * it is slow, refused or gone the screens show the still and nothing else changes.
 */

const scope = self as unknown as {
  postMessage(m: MotionToMain): void;
  onmessage: ((ev: MessageEvent<MainToMotion>) => void) | null;
  requestAnimationFrame?: (cb: (ts: number) => void) => number;
};

const REPORT_MS = 1000;

const raf =
  typeof scope.requestAnimationFrame === 'function'
    ? (cb: (ts: number) => void) => scope.requestAnimationFrame!(cb)
    : (cb: (ts: number) => void) => setTimeout(() => cb(performance.now()), 16) as unknown as number;

let player: MotionPlayer | undefined;
let port: MessagePort | undefined;
let running = false;
/** Hub time less this worker's `performance.now()`. */
let hubBase = Date.now() - performance.now();

function run(): void {
  if (running || !player || !port) return;
  running = true;
  raf(frame);
}

function frame(ts: number): void {
  running = false;
  let more = false;
  try {
    more = player!.tick(ts);
  } catch (err) {
    scope.postMessage({ t: 'gone', why: 'error', detail: (err as Error).message });
    return;
  }
  if (player!.refused) scope.postMessage({ t: 'gone', why: 'refused' });
  else if (more) run();
}

function init(m: Extract<MainToMotion, { t: 'init' }>): void {
  const canvas = new OffscreenCanvas(m.width, m.height);
  canvas.addEventListener('webglcontextlost', () => scope.postMessage({ t: 'gone', why: 'lost' }));
  const log = (line: string) => scope.postMessage({ t: 'log', line });
  const engine = createMotionEngine(canvas, {
    width: m.width,
    height: m.height,
    software: m.force,
    onError: (e) => log(`motion: ${e}`),
    onTime: (scene, ms) => player?.onTime(scene, ms),
  });
  if (!engine) {
    scope.postMessage({ t: 'gone', why: 'none' });
    return;
  }
  player = new MotionPlayer({
    engine,
    grab: (us) => new VideoFrame(canvas, { timestamp: us, alpha: 'discard' }),
    post: (x, transfer = []) => port?.postMessage(x, transfer),
    hubNow: () => hubBase + performance.now(),
    log,
    guard: !m.force,
  });
  setInterval(() => {
    if (player) scope.postMessage({ t: 'report', report: player.report() });
  }, REPORT_MS);
}

scope.onmessage = (ev) => {
  const m = ev.data;
  switch (m.t) {
    case 'init':
      init(m);
      break;
    case 'port':
      port?.close();
      port = m.port;
      port.onmessage = (e: MessageEvent<RenderToMotion>) => {
        player?.onRender(e.data, performance.now());
        run();
      };
      player?.connected();
      break;
    case 'state':
      player?.set(m.slots);
      break;
    case 'clock':
      hubBase = Date.now() + m.offset - performance.now();
      break;
  }
  run();
};
