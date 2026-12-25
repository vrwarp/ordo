import { SHOW_MOVING, showWindowUrl } from '@ordo/client';
import { newId, SLIDE_LINK } from '@ordo/domain';
import { create } from 'zustand';
import type { LinkArea } from '../lib/linkAreas.ts';
import { type ScreenInfo, simulatedWindowFeatures, windowFeatures } from '../lib/screens.ts';
import { useLibrary } from '../state/library.ts';
import { useLive } from '../state/live.ts';
import type { Controller } from './controller.ts';

/**
 * A show's page side (design/31, ADR 0021): the audience window and the keys. The window is not one of the venue's
 * outputs: it has an id of its own, no token and no hub socket, so opening it anywhere never closes a screen at
 * the venue. The core hands it the deck, every GO and the files over the port outputs already use.
 */

/** Where the audience's picture opens: another screen, this screen, or a window for a call. */
export type ShowWhere = 'other' | 'here' | 'window';

export type ShowState = {
  /** The deck being presented. */
  deckId?: string;
  where?: ShowWhere;
  /** The audience's window was closed while the show runs. */
  windowClosed: boolean;
};
export const useShow = create<ShowState>(() => ({ windowClosed: false }));

let audience: { id: string; win: Window } | undefined;
let watch: ReturnType<typeof setInterval> | undefined;

const MARK = 'ordo.show';

/** The screens, when the browser tells (Window Management, asked for once); else the one this page is on. */
export async function showScreens(): Promise<ScreenInfo[]> {
  const w = window as unknown as {
    getScreenDetails?: () => Promise<{
      screens: (Screen & { label: string; left: number; top: number; isPrimary: boolean })[];
      currentScreen: { left: number; top: number };
    }>;
  };
  if (w.getScreenDetails && (window.screen as Screen & { isExtended?: boolean }).isExtended !== false) {
    try {
      const d = await Promise.race([
        w.getScreenDetails(),
        new Promise<never>((_, no) => setTimeout(() => no(new Error('no answer')), 4000)),
      ]);
      // The screen this page is on comes first.
      return d.screens
        .map((s) => ({
          label: s.label,
          left: s.left,
          top: s.top,
          width: s.width,
          height: s.height,
          isPrimary: s.isPrimary,
          here: s.left === d.currentScreen.left && s.top === d.currentScreen.top,
        }))
        .sort((a, b) => Number(b.here) - Number(a.here));
    } catch {
      /* not allowed: this screen only */
    }
  }
  const s = window.screen as Screen & { availLeft?: number; availTop?: number };
  return [
    {
      label: 'This screen',
      left: s.availLeft ?? 0,
      top: s.availTop ?? 0,
      width: s.width,
      height: s.height,
      isPrimary: true,
    },
  ];
}

/** Whether a second screen is connected, as far as the browser says without asking for permission. */
export const hasOtherScreen = (): boolean =>
  (window.screen as Screen & { isExtended?: boolean }).isExtended === true;

const STILL = 'decks.stillBackgrounds';

/** This computer shows generated backgrounds as stills (a weak laptop). */
export function stillBackgrounds(): boolean {
  try {
    return localStorage.getItem(STILL) === '1';
  } catch {
    return false;
  }
}
export function setStillBackgrounds(on: boolean): void {
  try {
    if (on) localStorage.setItem(STILL, '1');
    else localStorage.removeItem(STILL);
  } catch {
    /* private mode */
  }
}
/** Whether the venue's generated backgrounds move on its screens. */
export function venueMoves(): boolean {
  const m = useLibrary.getState().data.settings.motion;
  return !!m?.enabled && m.moving;
}

function openWindow(id: string, where: ShowWhere, screens: ScreenInfo[]): Window | null {
  const here = screens[0]!;
  const target = where === 'other' ? (screens[1] ?? here) : here;
  const moving = venueMoves() && !stillBackgrounds() ? `&${SHOW_MOVING}=1` : '';
  const url = `${showWindowUrl(id)}&where=${where}${moving}`;
  return window.open(
    url,
    `ordo-out-${id}`,
    where === 'window' ? simulatedWindowFeatures(0, here) : windowFeatures(target),
  );
}

function attach(ctl: Controller, id: string, win: Window): void {
  audience = { id, win };
  ctl.core.attachWindow(id, win, location.origin);
  clearInterval(watch);
  watch = setInterval(() => {
    const closed = !audience || audience.win.closed;
    if (useShow.getState().windowClosed !== closed) useShow.setState({ windowClosed: closed });
  }, 500);
}

function mark(v: { id: string; deckId: string; where: ShowWhere } | undefined): void {
  try {
    if (v) sessionStorage.setItem(MARK, JSON.stringify(v));
    else sessionStorage.removeItem(MARK);
  } catch {
    /* private mode */
  }
}

/** Present a deck, from `slideId` or its start. Must run in a click: it opens a window. False: blocked. */
export function present(
  ctl: Controller,
  deckId: string,
  slideId?: string,
  where: ShowWhere = 'here',
  screens?: ScreenInfo[],
): boolean {
  if (ctl.role !== 'edit') return false;
  if (useShow.getState().deckId) endShow(ctl);
  const s = window.screen as Screen & { availLeft?: number; availTop?: number };
  const at = screens ?? [
    { label: 'This screen', left: s.availLeft ?? 0, top: s.availTop ?? 0, width: s.width, height: s.height },
  ];
  const id = `show-${newId()}`;
  const win = openWindow(id, where, at);
  if (!win) return false;
  attach(ctl, id, win);
  mark({ id, deckId, where });
  useShow.setState({ deckId, where, windowClosed: false });
  ctl.startShow(deckId, slideId);
  return true;
}

/** Open the audience's window again after it was closed (in a click). */
export function reopen(ctl: Controller, screens: ScreenInfo[]): boolean {
  const { deckId, where } = useShow.getState();
  if (!deckId || !where) return false;
  if (audience) ctl.core.detachWindow(audience.id);
  const id = `show-${newId()}`;
  const win = openWindow(id, where, screens);
  if (!win) return false;
  attach(ctl, id, win);
  mark({ id, deckId, where });
  useShow.setState({ windowClosed: false });
  return true;
}

/** End the show and close its window. */
export function endShow(ctl: Controller): void {
  ctl.endShow();
  clearInterval(watch);
  if (audience) {
    ctl.core.detachWindow(audience.id);
    audience.win.close();
    audience = undefined;
  }
  mark(undefined);
  useShow.setState({ deckId: undefined, where: undefined, windowClosed: false });
}

/**
 * After a reload of Decks the core takes its show back (engine.ts); the window is found by its name, which does
 * not navigate it. A window that is gone can be opened again from the presenter view.
 */
export function resumeShow(ctl: Controller): void {
  let m: { id?: string; deckId?: string; where?: ShowWhere } | undefined;
  try {
    m = JSON.parse(sessionStorage.getItem(MARK) ?? 'null') ?? undefined;
  } catch {
    m = undefined;
  }
  if (!m?.id || !m.deckId || useShow.getState().deckId) return;
  useShow.setState({ deckId: m.deckId, where: m.where ?? 'here', windowClosed: true });
  let win: Window | null = null;
  try {
    win = window.open('', `ordo-out-${m.id}`);
  } catch {
    win = null;
  }
  if (!win) return;
  let blank = false;
  try {
    blank = win.location.href === 'about:blank';
  } catch {
    blank = false;
  }
  if (blank) {
    setTimeout(() => win.close(), 0);
    return;
  }
  attach(ctl, m.id, win);
  useShow.setState({ windowClosed: false });
}

// ---- keys (design/31 W5) ----

type ShowAction = 'next' | 'prev' | 'firstSlide' | 'lastSlide' | 'toggleBlankText';

/** Decks' own keys during a show, by `KeyboardEvent.key`: what a clicker sends, and PowerPoint's. */
export const SHOW_KEYS: Readonly<Record<string, ShowAction>> = {
  PageDown: 'next',
  ArrowRight: 'next',
  ArrowDown: 'next',
  ' ': 'next',
  Enter: 'next',
  n: 'next',
  PageUp: 'prev',
  ArrowLeft: 'prev',
  ArrowUp: 'prev',
  Backspace: 'prev',
  p: 'prev',
  Home: 'firstSlide',
  End: 'lastSlide',
  w: 'toggleBlankText',
};

export function showKey(e: {
  key: string;
  ctrlKey?: boolean;
  metaKey?: boolean;
  altKey?: boolean;
}): ShowAction | undefined {
  if (e.ctrlKey || e.metaKey || e.altKey) return undefined;
  return SHOW_KEYS[e.key.length === 1 ? e.key.toLowerCase() : e.key];
}

let links: readonly LinkArea[] = [];
/** The links on the slide the audience sees: its window opens them, as only a page that was clicked may. */
export function showLinks(areas: readonly LinkArea[]): void {
  links = areas;
  try {
    audience?.win.postMessage({ t: 'ordo.links', areas }, location.origin);
  } catch {
    /* the window is gone */
  }
}

/** Messages from the audience's window (apps/output `show-mode.ts`): a key's action, a link to a slide, or End show. */
export function listenToWindow(ctl: Controller, onEnd: () => void): () => void {
  const fn = (ev: MessageEvent) => {
    if (!audience || ev.source !== audience.win || ev.origin !== location.origin) return;
    const d = ev.data as { t?: string; action?: string; link?: unknown } | null;
    if (d?.t !== 'ordo.show') return;
    if (d.action === 'end') onEnd();
    // A window that opened after the slide was shown asks for its links.
    else if (d.action === 'links') showLinks(links);
    else if (d.action === 'slide' && typeof d.link === 'string') {
      const id = d.link.slice(SLIDE_LINK.length);
      const { cues } = useLive.getState().state;
      const to = cues.find((c) => c.slideId === id && !c.hidden);
      const n = to ? cues.filter((c) => c.itemIndex === to.itemIndex).indexOf(to) + 1 : 0;
      if (n) ctl.dispatch({ id: 'goToSlideItem', arg: n }, 'keyboard');
    } else if (Object.values(SHOW_KEYS).includes(d.action as ShowAction))
      ctl.dispatch({ id: d.action as ShowAction }, 'keyboard');
  };
  window.addEventListener('message', fn);
  return () => window.removeEventListener('message', fn);
}
