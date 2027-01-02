import { DEMO, ensureDemoHub, fullScreenPrompt, isShowWindow, registerWindowProbe } from '@ordo/client';
import { API_PREFIX } from '@ordo/protocol';
import { OutputHost } from './host.ts';
import { outputResolution, outputSwitches } from './switches.ts';
import type { ChaosHooks } from './host-protocol.ts';
import type { LinkTraceSnapshot, RingSnapshot } from './picture-contract.ts';
import {
  adoptFrame,
  closeWithShow,
  initShowControlChannel,
  installPairBar,
  installShowBar,
  installShowLinks,
  promptForSound,
  showKeyAction,
  showWhere,
  tellOpener,
} from './show-mode.ts';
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
/** Paired room computer session id (`?pair=<id>`): driven remotely by the speaker's Decks tab. */
const pairId = q.get('pair') || undefined;
/** A show's audience window (design/31), and where it was opened; undefined: one of the venue's outputs. */
const show = isShowWindow() ? showWhere(q) : undefined;
/** The show is over Decks' own page, which has the full screen (show-mode.ts). */
const framed = show !== undefined && !pairId && adoptFrame();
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

const rawBack = q.get('back');
const pairBack =
  rawBack && rawBack.startsWith('/') && !rawBack.startsWith('//')
    ? rawBack
    : location.hostname.startsWith('decks.')
      ? '/'
      : '/decks/';

const leavePair = (ended: boolean) => {
  document.body.style.visibility = 'hidden';
  if (document.fullscreenElement) void document.exitFullscreen().catch(() => undefined);
  location.replace(`${pairBack}#/pair${ended ? '?ended=1' : ''}`);
};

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
  forceMotion: switches.forceMotion,
  ...(pairId ? { pairId, onPairEnded: () => leavePair(true) } : {}),
  ...(show !== undefined
    ? {
        onSoundBlocked: (blocked: boolean) => {
          promptForSound(blocked);
          tell(blocked ? 'soundBlocked' : 'soundHeard');
        },
      }
    : {}),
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
    host.fail(`failed to start: ${(err as Error).message}`);
  }
});

// ---- window behaviour: fullscreen, wake lock, keys, cursor ----

/** A show's window was clicked once. */
let clicked = false;

async function goFullscreen(): Promise<void> {
  if (show === 'window' || framed) return; // a window shared in a call stays a window
  if (document.fullscreenElement) return;
  try {
    await document.documentElement.requestFullscreen({ navigationUI: 'hide' });
  } catch {
    /* needs a user gesture or the window-management permission; retried on click/keypress */
  }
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
document.addEventListener('fullscreenchange', () => void keepAwake());
window.addEventListener('focus', () => void keepAwake());

const tell = (action: string, more: { link?: string; key?: string } = {}) => {
  if (pairId) host.sendPairControl({ t: 'pair.key', action, ...more });
  else tellOpener(action, more);
};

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
    if (show !== undefined) {
      // A show's keys are Decks'; Escape and the browser's own keep their meaning.
      const action = showKeyAction(e);
      if (framed && (e.key === 'Escape' || e.key === 'F5')) {
        // Escape ends it also where the browser gave no full screen; F5 would load Decks again.
        e.preventDefault();
        if (e.key === 'Escape') tell('end');
      }
      if (!action) return;
      e.preventDefault();
      host.onGesture();
      tell(action, { key: e.key });
      return;
    }
    // Every other key is ignored, but counts as a gesture for fullscreen and audio.
    e.preventDefault();
    void goFullscreen();
    host.onGesture();
  },
  true,
);
if (show && outputId && !pairId) {
  initShowControlChannel(outputId);
  closeWithShow(outputId, q.get('who') ?? '');
}
const followLink = show !== undefined && !pairId ? installShowLinks(canvas) : undefined;
let touchStart: { id: number; x: number; y: number } | undefined;
window.addEventListener('pointerdown', (e) => {
  host.onGesture();
  if (show !== undefined) {
    if ((e.target as Element | null)?.closest?.('.show-bar, .fs-prompt')) return;
    if (e.pointerType === 'touch') {
      touchStart = { id: e.pointerId, x: e.clientX, y: e.clientY };
      return;
    }
    if (e.button === 0 && followLink?.(e)) return;
    // The first click of a window that could not go fullscreen by itself does that; every other one is Next.
    if (show !== 'window' && !framed && !document.fullscreenElement && !clicked) void goFullscreen();
    else if (e.button === 0) tell('next');
    clicked = true;
    return;
  }
  void goFullscreen();
});
window.addEventListener('pointerup', (e) => {
  if (e.pointerType !== 'mouse') host.onGesture();
  if (show === undefined || e.pointerType !== 'touch' || !touchStart || touchStart.id !== e.pointerId) return;
  const from = touchStart;
  touchStart = undefined;
  if ((e.target as Element | null)?.closest?.('.show-bar, .fs-prompt')) return;
  const dx = e.clientX - from.x;
  const dy = e.clientY - from.y;
  if (Math.abs(dx) > 50 && Math.abs(dx) > 1.5 * Math.abs(dy)) {
    tell(dx < 0 ? 'next' : 'prev');
    return;
  }
  if (Math.abs(dx) < 20 && Math.abs(dy) < 20) {
    if (followLink?.(e)) return;
    if (show !== 'window' && !framed && !document.fullscreenElement && !clicked) void goFullscreen();
    else tell('next');
    clicked = true;
  }
});
window.addEventListener('pointercancel', (e) => {
  if (touchStart?.id === e.pointerId) touchStart = undefined;
});
window.addEventListener('contextmenu', (e) => e.preventDefault());

if (framed) installShowBar();
if (pairId) {
  document.documentElement.setAttribute('data-pair-presenting', '');
  installPairBar(
    () => void goFullscreen(),
    () => {
      void fetch(`${API_PREFIX}/pair/${encodeURIComponent(pairId)}/end`, {
        method: 'POST',
        credentials: 'same-origin',
        headers: { 'x-ordo': '1' },
      })
        .catch(() => undefined)
        .finally(() => leavePair(false));
    },
  );
}
const manualWindow =
  typeof (window as unknown as { getScreenDetails?: unknown }).getScreenDetails !== 'function';
const fsLabel = manualWindow
  ? 'Move this window to your external display, then tap here for full screen'
  : undefined;
if (show === undefined || (show === 'other' && !framed && !pairId && manualWindow))
  fullScreenPrompt(() => {
    void goFullscreen();
    host.onGesture();
  }, fsLabel);
else if (!framed) {
  const sync = () => document.body.classList.toggle('not-fullscreen', !document.fullscreenElement);
  document.addEventListener('fullscreenchange', sync);
  sync();
}
void goFullscreen();
void keepAwake();

if ('serviceWorker' in navigator && location.protocol !== 'file:' && !import.meta.env.DEV && !DEMO) {
  navigator.serviceWorker.register('./sw.js', { scope: './' }).catch((err: Error) => {
    console.warn('[ordo] service worker registration failed', err);
  });
}
