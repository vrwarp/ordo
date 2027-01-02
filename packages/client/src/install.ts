/**
 * Installing an app of ordo (design/51). Booth, Decks and Band are three apps with a manifest each, and a page offers
 * the one it links to, never another. A browser that installs by itself is asked at the click. Where it is done by hand
 * (Safari, Firefox on Android) `@khmyznikov/pwa-install` shows how, for the browser and version at hand. It is large, so it
 * is loaded at that click and never with the page.
 */
import { pushHistoryLayer } from './historyLayers.ts';

/** `prompt`: the browser asks. `guide`: it is done by hand, and we show how. */
export type InstallWay = 'prompt' | 'guide';

/** What is read of the browser; tests feed plain objects. */
export type InstallEnv = {
  userAgent: string;
  touchPoints: number;
  /** It is open as an installed app. */
  installed: boolean;
  /** The browser has an install prompt of its own, whether or not it has offered it yet. */
  prompts: boolean;
};

/** Whether installing by hand is possible and we can show how: an iPhone or iPad, Safari 17 on a Mac, Firefox on Android. */
export function guided(env: InstallEnv): boolean {
  if (env.installed || env.prompts) return false;
  const ua = env.userAgent;
  // An iPad says that it is a Mac; no Mac has a touch screen.
  if (/iPhone|iPad/.test(ua) || (/Macintosh/.test(ua) && env.touchPoints > 1)) return true;
  if (/Android/.test(ua)) return true;
  return /Macintosh/.test(ua) && Number(/Version\/(\d+)\S* Safari\//.exec(ua)?.[1] ?? 0) >= 17;
}

interface PromptEvent extends Event {
  prompt(): Promise<unknown>;
}

/** What is used of the library's element. */
interface GuideElement extends HTMLElement {
  manifestUrl: string;
  installDescription: string;
  manualApple: boolean;
  manualChrome: boolean;
  manualHowTo: boolean;
  showDialog(): void;
}

let offered: PromptEvent | undefined;
const told = new Set<() => void>();
const tell = () => {
  for (const f of told) f();
};

/** Called first thing by each app's entry: the browser offers once, soon after the page has loaded. */
export function watchInstall(): void {
  addEventListener('beforeinstallprompt', (e) => {
    // Kept for our own button; the browser shows no bar of its own.
    e.preventDefault();
    offered = e as PromptEvent;
    tell();
  });
  addEventListener('appinstalled', () => {
    offered = undefined;
    tell();
  });
}

export function onInstallChange(f: () => void): () => void {
  told.add(f);
  return () => told.delete(f);
}

const here = (): InstallEnv => ({
  userAgent: navigator.userAgent,
  touchPoints: navigator.maxTouchPoints,
  installed:
    matchMedia('(display-mode: standalone)').matches ||
    (navigator as { standalone?: boolean }).standalone === true,
  prompts: 'BeforeInstallPromptEvent' in globalThis,
});

/** How this page's app can be installed here and now; undefined: it is installed, or this browser cannot. */
export function installWay(): InstallWay | undefined {
  if (typeof document === 'undefined' || !manifest()) return undefined;
  const env = here();
  if (env.installed) return undefined;
  return offered ? 'prompt' : guided(env) ? 'guide' : undefined;
}

const manifest = () => document.querySelector<HTMLLinkElement>('link[rel="manifest"]')?.href;

/** How long the library may take to say that it has something to show. */
const GUIDE_MS = 8000;

/** Installs this page's app, or shows how. `why`: what it is good for, in the guide. Rejects when neither can be done. */
export async function installApp(why: string): Promise<void> {
  const e = offered;
  if (e) {
    // It can be used once. After a "no" the browser offers again by itself.
    offered = undefined;
    tell();
    await e.prompt();
    return;
  }
  await guide(why);
}

async function guide(why: string): Promise<void> {
  const url = manifest();
  if (!url) throw new Error('This page has no app to install');
  await import('@khmyznikov/pwa-install');
  const el = document.createElement('pwa-install') as GuideElement;
  el.manifestUrl = url;
  el.installDescription = why;
  el.manualApple = el.manualChrome = el.manualHowTo = true;
  // A dialog of the browser's own around it: above the page's dialogs, which would lie over it or make it inert.
  const box = document.createElement('dialog');
  // Booth's live keys leave alone what is pressed in here.
  box.dataset.keys = 'off';
  box.dataset.install = '';
  box.setAttribute('aria-label', 'Install');
  box.style.cssText =
    'position:fixed;inset:0;width:100%;height:100%;max-width:none;max-height:none;margin:0;padding:0;border:0;background:none';
  box.append(el);
  const ready = new Promise<void>((ok, no) => {
    const late = setTimeout(() => no(new Error('This browser cannot install it')), GUIDE_MS);
    el.addEventListener('pwa-install-available-event', () => {
      clearTimeout(late);
      ok();
    });
  });
  let release: (() => void) | undefined;
  const close = () => {
    release?.();
    release = undefined;
    box.remove();
  };
  el.addEventListener('pwa-user-choice-result-event', close);
  box.addEventListener('click', (ev) => ev.target === box && close());
  box.addEventListener('cancel', (ev) => {
    ev.preventDefault();
    close();
  });
  box.addEventListener('keydown', (ev) => {
    // Escape closes this, not the dialog below.
    ev.stopPropagation();
    if (ev.key === 'Escape') close();
  });
  document.body.append(box);
  try {
    await ready;
  } catch (err) {
    close();
    throw err;
  }
  box.showModal();
  release = pushHistoryLayer(close);
  el.showDialog();
}
