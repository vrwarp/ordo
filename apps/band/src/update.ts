/** The page's own service worker: a new version waits for a quiet moment (SET-7). */
import { DEMO } from '@ordo/client';
import { band, today } from './store.ts';

let waiting: ServiceWorker | undefined;
export const newVersion = (): boolean => !!waiting;
export function takeNewVersion(): void {
  if (!waiting) return;
  navigator.serviceWorker.addEventListener('controllerchange', () => location.reload(), { once: true });
  waiting.postMessage('take');
}
export async function register(): Promise<void> {
  // The demo's worker is its hub: one of this page alone would stand before it.
  if (!('serviceWorker' in navigator) || !import.meta.env.PROD || DEMO) return;
  try {
    const r = await navigator.serviceWorker.register('./sw.js', { scope: './' });
    const seen = (w: ServiceWorker | null) => {
      if (!w || !navigator.serviceWorker.controller) return;
      const on = () => {
        if (w.state !== 'installed') return;
        waiting = w;
        const busy = band.open.size > 0 || band.current().some((p) => p.serviceDate === today());
        if (busy) band.bump();
        else takeNewVersion();
      };
      w.addEventListener('statechange', on);
      on();
    };
    seen(r.waiting);
    r.addEventListener('updatefound', () => seen(r.installing));
    setInterval(() => void r.update().catch(() => {}), 3600_000);
  } catch {
    // It works without one, as long as there is a network.
  }
}
/** Opened as an app from the Home Screen: only there the copy stays. */
export const fromHome = (): boolean =>
  matchMedia('(display-mode: standalone)').matches ||
  (navigator as { standalone?: boolean }).standalone === true;
export const isIpad = (): boolean =>
  /iPad|iPhone/.test(navigator.userAgent) || (/Mac/.test(navigator.platform) && navigator.maxTouchPoints > 1);
/** The version of iPadOS, where the browser says it. */
export const iosVersion = (): number | undefined => {
  const m = /(?:OS|Version)[ /](\d+)[._](\d+)/.exec(navigator.userAgent);
  return isIpad() && m ? Number(m[1]) + Number(m[2]) / 10 : undefined;
};
