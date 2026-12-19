import { DEMO, ensureDemoHub, registerWindowProbe } from '@ordo/client';
import { OutputHost } from './host.ts';
import { outputResolution, outputSwitches } from './switches.ts';
import type { ChaosHooks } from './host-protocol.ts';
import type { LinkTraceSnapshot, RingSnapshot } from './picture-contract.ts';
import './style.css';
import { type WakeSentinel, WakeLockKeeper } from './wakelock.ts';

/**
 * Output window entry: the thin main thread (design/25). URL: `?output=<id>&token=<token>` (plus `&out=K`
 * in path mode). Test hooks: `?test=1` writes the live slide cue index into the top-left pixel and exposes
 * `__ordo.chaos`; `?renderer=2d` forces the Canvas 2D compositor and `?renderer=webgpu` keeps WebGPU on a
 * software adapter (SwiftShader), which otherwise gets Canvas 2D. The render size is 1920x1080 whatever the
 * display's pixel ratio (Q105.a; less on a screen with fewer device pixels, 16:9 inside it), and `?res=3840x2160`
 * (320x180 to 7680x4320) overrides it (switches.ts `outputResolution`). Venue troubleshooting switches for drawing
 * (switches.ts, design/14 "Late units"): `?late=next`, `?warm=off`, `?effects=base`; in test mode `?unitTurnMs=`
 * slows unit turns. Everything that is not DOM runs in the link worker (link.worker.ts).
 */

const q = new URLSearchParams(location.search);
const outputId = q.get('output');
if (outputId && !window.name) window.name = `ordo-out-${outputId}`;
if (outputId) registerWindowProbe(outputId, 'output');
const testMode = import.meta.env.MODE === 'test' || q.get('test') === '1';
const switches = outputSwitches(q, testMode);
for (const s of switches.refused) console.warn(`[ordo] ?${s} works only in test mode; ignored`);
for (const s of switches.refusedValues)
  console.warn(`[ordo] ?${s} is not a value this switch takes; ignored`);

// 1920x1080 by default whatever the pixel ratio (Q105.a), 16:9 inside the screen; `?res=WxH` overrides.
const { width, height, refusedRes } = outputResolution(
  q.get('res'),
  { width: screen.width || window.innerWidth, height: screen.height || window.innerHeight },
  window.devicePixelRatio || 1,
);
if (refusedRes !== undefined)
  console.warn(`[ordo] ?res=${refusedRes} is not a size from 320x180 to 7680x4320; using the default`);
const canvas = document.getElementById('out') as HTMLCanvasElement;
const hold = document.getElementById('hold') as HTMLCanvasElement;
const mediaBox = document.getElementById('media') as HTMLElement;
canvas.width = width;
canvas.height = height;

const host = new OutputHost({
  canvas,
  hold,
  mediaBox,
  width,
  height,
  testMode,
  forceCanvas2d: switches.forceCanvas2d,
  allowFallbackAdapter: switches.allowFallbackAdapter,
  drawing: switches.drawing,
  picture: switches.picture,
  armH: switches.armH,
  prepareAway: switches.prepareAway,
});

declare global {
  interface Window {
    __ordo: {
      /** Synchronous: the last snapshot the link worker published. */
      telemetry(): Record<string, unknown>;
      state(): Record<string, unknown>;
      host: OutputHost;
      chaos?: ChaosHooks;
      /** B1 test mode only: the link trace and the render flip ring (e2e/armhelpers.ts `snap`). */
      trace?: () => Promise<LinkTraceSnapshot>;
      ring?: () => Promise<RingSnapshot>;
      /** B1 test mode only: the workers' bitmap counters (e2e/armhelpers.ts `bitmapCounts`). */
      bitmapCounts?: OutputHost['bitmapCounts'];
    };
  }
}
window.__ordo = {
  telemetry: () => host.telemetry(),
  state: () => host.state(),
  host,
  chaos: testMode ? host.chaos() : undefined,
  trace: testMode ? () => host.trace() : undefined,
  ring: testMode ? () => host.ring() : undefined,
  bitmapCounts: testMode ? () => host.bitmapCounts() : undefined,
};

// The GitHub Pages demo answers the hub's API from a service worker at the site root (apps/demo): start
// once it controls this window.
void ensureDemoHub('../hub-sw.js', '../').then((ok) => {
  if (!ok) return;
  try {
    host.start();
  } catch (err) {
    host.diag.showFatal('The output failed to start.', (err as Error).message);
  }
});

// ---- window behaviour: fullscreen, wake lock, keys, cursor ----

let promptEl: HTMLButtonElement | null = null;

function syncFullscreenUI(): void {
  const isFs = !!document.fullscreenElement;
  document.body.classList.toggle('not-fullscreen', !isFs);
  if (isFs) {
    if (promptEl) {
      promptEl.remove();
      promptEl = null;
    }
  } else if (!promptEl) {
    promptEl = document.createElement('button');
    promptEl.className = 'fs-prompt';
    promptEl.type = 'button';
    promptEl.innerHTML = '⛶ Enter full screen';
    promptEl.addEventListener('click', (e) => {
      e.stopPropagation();
      void goFullscreen();
      host.onGesture();
    });
    document.body.appendChild(promptEl);
  }
}

async function goFullscreen(): Promise<void> {
  if (document.fullscreenElement) {
    syncFullscreenUI();
    return;
  }
  try {
    await document.documentElement.requestFullscreen({ navigationUI: 'hide' });
  } catch {
    /* needs a user gesture or the window-management permission; retried on click/keypress */
  }
  syncFullscreenUI();
}

// Chrome releases the sentinel whenever the window is hidden or covered; the keeper watches the
// sentinel's `release` event and requests the lock again on every chance (review item 11).
const wakeApi = (navigator as Navigator & { wakeLock?: { request(t: 'screen'): Promise<WakeSentinel> } })
  .wakeLock;
const wake = new WakeLockKeeper({
  request: wakeApi ? () => wakeApi.request('screen') : undefined,
  visible: () => document.visibilityState === 'visible',
  setInterval: (fn, ms) => setInterval(fn, ms),
  log: (m) => host.log(m),
});
const keepAwake = (): Promise<void> => wake.acquire();

document.addEventListener('visibilitychange', () => void keepAwake());
document.addEventListener('fullscreenchange', () => {
  syncFullscreenUI();
  void keepAwake();
});
window.addEventListener('focus', () => void keepAwake());

window.addEventListener(
  'keydown',
  (e) => {
    if (e.ctrlKey && e.shiftKey && (e.key === 'Q' || e.key === 'q')) {
      e.preventDefault();
      window.close();
      return;
    }
    if (e.ctrlKey && e.shiftKey && (e.key === 'D' || e.key === 'd')) {
      e.preventDefault();
      host.diag.toggle();
      return;
    }
    // Every other key is ignored, but counts as a gesture for fullscreen and audio.
    e.preventDefault();
    void goFullscreen();
    host.onGesture();
  },
  true,
);
window.addEventListener('pointerdown', () => {
  void goFullscreen();
  host.onGesture();
});
window.addEventListener('contextmenu', (e) => e.preventDefault());

syncFullscreenUI();
void goFullscreen();
void keepAwake();

if ('serviceWorker' in navigator && location.protocol !== 'file:' && !import.meta.env.DEV && !DEMO) {
  navigator.serviceWorker.register('./sw.js', { scope: './' }).catch((err: Error) => {
    console.warn('[ordo] service worker registration failed', err);
  });
}
