import { create } from 'zustand';

/**
 * The page the slides are shown on (`/output/`) has a service worker of its own, which only that page starts. A computer
 * that never presented has none, and could not show anything without the internet. "Keep on this computer" (design/43)
 * starts it from here.
 */
const SHELL = 'ordo-output-shell-v1';
const BASE = '/output/';
/** Several megabytes, over a slow line. */
const WAIT_MS = 120_000;

/** `never`: this browser, or this address (not https), keeps no pages. */
export type ShowPage = 'unknown' | 'getting' | 'here' | 'missing' | 'never';
export const useShowPage = create<{ state: ShowPage }>(() => ({ state: 'unknown' }));

const workers = (): ServiceWorkerContainer | undefined =>
  typeof navigator === 'undefined' || import.meta.env.DEV ? undefined : navigator.serviceWorker;

/** Whether the slides' page opens from this computer alone. */
export async function showPageHere(): Promise<boolean> {
  if (!workers()) return false;
  try {
    const reg = await navigator.serviceWorker.getRegistration(BASE);
    if (!reg?.active || !reg.scope.endsWith(BASE)) return false;
    return !!(await (await caches.open(SHELL)).match(`${BASE}precache.json`));
  } catch {
    return false;
  }
}

const within = <T>(p: Promise<T>): Promise<T> =>
  Promise.race([p, new Promise<never>((_, no) => setTimeout(() => no(new Error('no answer')), WAIT_MS))]);

const active = (reg: ServiceWorkerRegistration): Promise<ServiceWorker> =>
  new Promise((done, failed) => {
    const w = reg.installing ?? reg.waiting ?? reg.active;
    if (!w) return failed(new Error('no worker'));
    const look = () => {
      if (w.state === 'activated') done(w);
      else if (w.state === 'redundant') failed(new Error('not installed'));
    };
    w.addEventListener('statechange', look);
    look();
  });

let running: Promise<void> | undefined;
/** Keeps the slides' page and Decks itself, both as the hub has them now. Without the hub it only looks. */
export function keepShowPage(connected: boolean): Promise<void> {
  running ??= (async () => {
    if (!workers()) return useShowPage.setState({ state: 'never' });
    const had = await showPageHere();
    if (!connected) return useShowPage.setState({ state: had ? 'here' : 'missing' });
    if (!had) useShowPage.setState({ state: 'getting' });
    try {
      await within(navigator.serviceWorker.ready);
      const reg = await navigator.serviceWorker.register(`${BASE}sw.js`, { scope: BASE });
      const w = await within(active(reg));
      const whole = await within(
        new Promise<boolean>((done) => {
          const c = new MessageChannel();
          c.port1.onmessage = (e) => done(e.data === true);
          w.postMessage('keep', [c.port2]);
        }),
      );
      useShowPage.setState({ state: whole ? 'here' : 'missing' });
    } catch {
      useShowPage.setState({ state: (await showPageHere()) ? 'here' : 'missing' });
    }
  })().finally(() => {
    running = undefined;
  });
  return running;
}
