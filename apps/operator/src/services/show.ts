import { SHOW_MOVING, showWindowUrl } from '@ordo/client';
import { newId, type Presentation, SLIDE_LINK } from '@ordo/domain';
import { create } from 'zustand';
import { capabilities, isManualWindowBrowser } from '../lib/capabilities.ts';
import type { LinkArea } from '../lib/linkAreas.ts';
import { thisIsPhone } from '../lib/layout.ts';
import { numberKey } from '../lib/slideNumber.ts';
import { type ScreenInfo, simulatedWindowFeatures, windowFeatures } from '../lib/screens.ts';
import { forgetShow, holdShow, letShowGo, SHOW_MARK, showOver, tellShows } from '../state/copies.ts';
import { useLibrary } from '../state/library.ts';
import { useLive } from '../state/live.ts';
import { pageScope, setShowEnd } from '../state/session.ts';
import type { Controller } from './controller.ts';

/**
 * A show's page side (design/31, ADR 0021): the audience window and the keys. The window is not one of the venue's
 * outputs: it has an id of its own, no token and no hub socket, so opening it anywhere never closes a screen at
 * the venue. The core hands it the deck, every GO and the files over the port outputs already use.
 */

/** Where the audience's picture opens: another screen, over this page and filling its screen, a window for a call, a TV, or a paired room computer. */
export type ShowWhere = 'other' | 'here' | 'window' | 'tv' | 'pair';
/** `practice`: nowhere, a run for the speaker alone (prd/11 J10). */
type ShownWhere = ShowWhere | 'practice';

/** What stands for the window when the slides are on a TV (services/castShow.ts, design/46). */
export type ShowTv = { connected(): boolean; end(): void };

export type ShowState = {
  /** The deck being presented. */
  deckId?: string;
  where?: ShownWhere;
  /** The audience's window was closed while the show runs, or the TV is gone. */
  windowClosed: boolean;
  /** Dismissible guidance banner shown after opening the audience tab on a manual-window browser. */
  manualBanner?: boolean;
  /** The room computer is still the show's, and has not been heard for a while: it may show an older slide. */
  pairAway?: boolean;
  /** The browser of the slides' window plays no sound until somebody clicks there. */
  soundBlocked?: boolean;
  /** The TV has said nothing for a while: it may have frozen. */
  tvSilent?: boolean;
  /** The TV moves less than the deck asks for on this slide, because of the video. */
  tvPlainer?: boolean;
  /** How many generated backgrounds are still to be made into videos for the TV. */
  tvLoops?: number;
  /** When it began, by this computer's clock; the audience's window may have been opened again since. */
  startedAt?: number;
  /** The number of a slide being typed. */
  typed: string;
};
export const useShow = create<ShowState>(() => ({
  windowClosed: false,
  typed: '',
}));

export function dismissShowManualBanner(): void {
  useShow.setState({ manualBanner: false });
}

let tv: ShowTv | undefined;
let audience: { id: string; win: Window } | undefined;
let ctrlChannel: BroadcastChannel | undefined;
let ctrlId: string | undefined;
let lastPongAt = 0;
let watch: ReturnType<typeof setInterval> | undefined;
/** Ends the show the way its page does (back to the editor), while one listens. */
let leave: (() => void) | undefined;
/** Handles `ordo.show` control messages from either `window.postMessage` or `BroadcastChannel`. */
let onShowControl:
  | ((d: { t?: string; action?: string; link?: unknown; key?: unknown } | null) => void)
  | undefined;
/** The show this page runs, with whose it is: the other tabs keep what it needs until it is over (state/copies.ts). */
let shown: { id: string; scope: string } | undefined;
/** The last one has ended: its window is gone, and the other tabs know. */
let over: Promise<unknown> = Promise.resolve();

/** The screens, when the browser tells (Window Management, asked for once); else the one this page is on. */
export async function showScreens(): Promise<ScreenInfo[]> {
  const w = window as unknown as {
    getScreenDetails?: () => Promise<{
      screens: (Screen & {
        label: string;
        left: number;
        top: number;
        isPrimary: boolean;
      })[];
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

const STILL = 'decks.stillBackgrounds';

function storedStill(): boolean {
  try {
    return localStorage.getItem(STILL) === '1';
  } catch {
    return false;
  }
}
/** This computer shows generated backgrounds as stills (a weak laptop). */
export const useStillBackgrounds = create<{ on: boolean }>(() => ({
  on: storedStill(),
}));
export function setStillBackgrounds(on: boolean): void {
  useStillBackgrounds.setState({ on });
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

/** What the slides lie in on this screen: over the page, which waits under it. */
let stage: HTMLElement | undefined;

type LockableOrientation = ScreenOrientation & {
  lock?: (orientation: string) => Promise<void>;
  unlock?: () => void;
};

/**
 * Covers this page and fills the screen, before the slides are there: a browser allows it only right after a click.
 * One that refuses leaves the slides over the page. Leaving full screen (Escape) ends the show. On a phone it asks
 * for landscape orientation (and rotates the frame in CSS while the phone is held in portrait).
 */
export function fillScreen(): void {
  leaveScreen();
  const phone = thisIsPhone();
  const el = document.createElement('div');
  el.className = phone ? 'show-here show-here-phone' : 'show-here';
  el.addEventListener('fullscreenchange', () => {
    if (stage !== el || document.fullscreenElement === el) return;
    if (leave && useShow.getState().where === 'here') leave();
    else leaveScreen();
  });
  document.body.append(el);
  document.getElementById('root')?.setAttribute('inert', '');
  stage = el;
  const fs = el.requestFullscreen?.({ navigationUI: 'hide' });
  if (phone) {
    void Promise.resolve(fs)
      .then(() => (screen.orientation as LockableOrientation | undefined)?.lock?.('landscape'))
      .catch(() => undefined);
  } else {
    void fs?.catch(() => undefined);
  }
}
export const screenFilled = (): boolean => !!stage;
/** The page again. The browser leaves full screen by itself when what filled it is gone. */
export function leaveScreen(): void {
  if (!stage) return;
  stage.remove();
  stage = undefined;
  document.getElementById('root')?.removeAttribute('inert');
  try {
    (screen.orientation as LockableOrientation | undefined)?.unlock?.();
  } catch {
    /* not locked or unsupported */
  }
}

/** The slides' page in a frame over this one: driven as a window is. */
function openFrame(url: string, id: string): Window | null {
  if (!stage) return null;
  const f = document.createElement('iframe');
  f.name = `ordo-out-${id}`;
  f.title = 'Slides';
  f.allow = 'autoplay; screen-wake-lock';
  f.src = url;
  // The keys go to the slides, as in a window.
  f.addEventListener('load', () => f.focus());
  stage.replaceChildren(f);
  f.focus();
  return f.contentWindow;
}

function buildShowUrl(id: string, where: ShowWhere): string {
  // '0' when the presenter wants no movement: a countdown stands still between two seconds then.
  const moving = useStillBackgrounds.getState().on
    ? `&${SHOW_MOVING}=0`
    : venueMoves()
      ? `&${SHOW_MOVING}=1`
      : '';
  return `${showWindowUrl(id)}&where=${where}${moving}&who=${encodeURIComponent(pageScope())}`;
}

function openWindow(id: string, where: ShowWhere, screens: ScreenInfo[], preopened?: Window): Window | null {
  const here = screens[0]!;
  const target = where === 'other' ? (screens[1] ?? here) : here;
  const url = buildShowUrl(id, where);
  if (where === 'here') return openFrame(url, id);
  if (preopened && !preopened.closed) {
    try {
      preopened.location.replace(url);
    } catch {
      preopened.location.href = url;
    }
    return preopened;
  }
  const manualTab = where === 'other' && isManualWindowBrowser(capabilities());
  if (manualTab) return window.open(url, `ordo-out-${id}`);
  return window.open(
    url,
    `ordo-out-${id}`,
    where === 'window' ? simulatedWindowFeatures(0, here) : windowFeatures(target),
  );
}

const CHANNEL_ALIVE_MS = 3000;

function closeControlChannel(): void {
  ctrlChannel?.close();
  ctrlChannel = undefined;
  ctrlId = undefined;
  lastPongAt = 0;
}

function openControlChannel(id: string): void {
  closeControlChannel();
  if (typeof BroadcastChannel === 'undefined') return;
  const ch = new BroadcastChannel(`ordo-show-ctrl-${id}`);
  ctrlChannel = ch;
  ctrlId = id;
  ch.onmessage = (ev) => {
    const d = ev.data as { t?: string; action?: string; link?: unknown; key?: unknown } | null;
    if (d?.t !== 'ordo.show') return;
    if (d.action === 'ready' || d.action === 'pong') {
      lastPongAt = Date.now();
      if (useShow.getState().windowClosed) useShow.setState({ windowClosed: false });
      if (d.action === 'ready' && links.length) showLinks(links);
      return;
    }
    if (d.action === 'bye') {
      lastPongAt = 0;
      if (!audience || audience.win.closed) useShow.setState({ windowClosed: true });
      return;
    }
    onShowControl?.(d);
  };
}

function startWatch(): void {
  clearInterval(watch);
  watch = setInterval(() => {
    const winAlive = !!audience && !audience.win.closed;
    if (winAlive) {
      if (useShow.getState().windowClosed) useShow.setState({ windowClosed: false });
      return;
    }
    if (ctrlChannel) {
      try {
        ctrlChannel.postMessage({ t: 'ordo.show', action: 'ping' });
      } catch {
        /* closed */
      }
      const bcastAlive = lastPongAt > 0 && Date.now() - lastPongAt < CHANNEL_ALIVE_MS;
      const closed = !bcastAlive;
      if (useShow.getState().windowClosed !== closed) useShow.setState({ windowClosed: closed });
      return;
    }
    if (!useShow.getState().windowClosed) useShow.setState({ windowClosed: true });
  }, 500);
}

function attach(ctl: Controller, id: string, win: Window): void {
  setSoundBlocked(false);
  audience = { id, win };
  ctl.core.attachWindow(id, win, location.origin);
  openControlChannel(id);
  startWatch();
}

function attachBroadcastOnly(ctl: Controller, id: string): void {
  audience = undefined;
  ctl.core.attachBroadcast(id, location.origin);
  openControlChannel(id);
  try {
    ctrlChannel?.postMessage({ t: 'ordo.show', action: 'ping' });
  } catch {
    /* ignore */
  }
  startWatch();
}

/** Remembers the show for a reload, with whose it is: it goes on for them only, and ends when they sign out. */
function mark(
  ctl: Controller,
  v: { id: string; deckId: string; where: ShownWhere; startedAt?: number; pairId?: string } | undefined,
): void {
  // Not who is signed in now: the window is opened again also after the sign-in ended.
  const scope = pageScope();
  try {
    if (v) sessionStorage.setItem(SHOW_MARK, JSON.stringify({ ...v, scope }));
    else sessionStorage.removeItem(SHOW_MARK);
  } catch {
    /* private mode */
  }
  runs(ctl, v && { id: v.id, scope });
}

function runs(ctl: Controller, v: { id: string; scope: string } | undefined): void {
  setShowEnd(v ? () => endAndClose(ctl) : undefined);
  shown = v;
  if (v) holdShow(v.id, v.scope);
}

/** Signing out: the window writes what it shows until it is gone, so its copies can go only after it. */
async function endAndClose(ctl: Controller): Promise<void> {
  endShow(ctl);
  await over;
}

/** Present a deck, from `slideId` or its start. Must run in a click: it opens a window, or `fillScreen` came first. False: blocked.
 * `draft`: the deck with changes the hub has not got. */
export function present(
  ctl: Controller,
  deckId: string,
  slideId?: string,
  where: ShowWhere = 'here',
  screens?: ScreenInfo[],
  repeat = false,
  draft?: Presentation,
  preopened?: { id: string; win: Window },
): boolean {
  if (ctl.role !== 'edit') return false;
  if (useShow.getState().deckId) endShow(ctl);
  const s = window.screen as Screen & { availLeft?: number; availTop?: number };
  const at = screens ?? [
    {
      label: 'This screen',
      left: s.availLeft ?? 0,
      top: s.availTop ?? 0,
      width: s.width,
      height: s.height,
    },
  ];
  const id = preopened?.id ?? `show-${newId()}`;
  const win = openWindow(id, where, at, preopened?.win);
  if (!win) return false;
  attach(ctl, id, win);
  const startedAt = Date.now();
  const manualBanner = where === 'other' && isManualWindowBrowser(capabilities());
  mark(ctl, { id, deckId, where, startedAt });
  useShow.setState({ deckId, where, windowClosed: false, manualBanner, startedAt });
  ctl.startShow(deckId, slideId, repeat, draft);
  return true;
}

/** Run a deck without anywhere for an audience to see it. It is a show in everything else: its keys, a reload, signing out. */
export function practiceShow(ctl: Controller, deck: Presentation): boolean {
  if (ctl.role !== 'edit') return false;
  if (useShow.getState().deckId) endShow(ctl);
  const startedAt = Date.now();
  mark(ctl, {
    id: `show-${newId()}`,
    deckId: deck.id,
    where: 'practice',
    startedAt,
  });
  useShow.setState({
    deckId: deck.id,
    where: 'practice',
    windowClosed: false,
    startedAt,
  });
  ctl.startShow(deck.id, undefined, false, deck);
  return true;
}

/**
 * Present a deck on a TV: a show without a window. Without a deck it is the one that runs, taken back after a reload.
 */
export function presentOn(
  ctl: Controller,
  on: ShowTv,
  deckId?: string,
  slideId?: string,
  repeat = false,
): boolean {
  if (deckId === undefined) {
    tv = on;
    setTvConnected(on.connected());
    return true;
  }
  if (ctl.role !== 'edit') return false;
  // The TV that was chosen for this show stays: only what is no TV, or shows on one, is ended.
  if (useShow.getState().deckId) {
    tv = undefined;
    endShow(ctl);
  }
  tv = on;
  const id = `show-${newId()}`;
  const startedAt = Date.now();
  mark(ctl, { id, deckId, where: 'tv', startedAt });
  useShow.setState({ deckId, where: 'tv', windowClosed: !on.connected(), startedAt });
  ctl.startShow(deckId, slideId, repeat);
  return true;
}

export function setSoundBlocked(on: boolean): void {
  if (!!useShow.getState().soundBlocked !== on) useShow.setState({ soundBlocked: on });
}
export function setTvConnected(on: boolean): void {
  if (useShow.getState().where === 'tv') useShow.setState({ windowClosed: !on });
}
export function setTvSilent(on: boolean): void {
  if (!!useShow.getState().tvSilent !== on) useShow.setState({ tvSilent: on });
}
export function setTvPlainer(on: boolean): void {
  if (!!useShow.getState().tvPlainer !== on) useShow.setState({ tvPlainer: on });
}

export function setTvLoops(n: number): void {
  if ((useShow.getState().tvLoops ?? 0) !== n) useShow.setState({ tvLoops: n });
}

/**
 * Present a deck on a paired room computer: driven by this page's core over the hub relay. Without a deck it is the show
 * that runs, taken back after a reload.
 */
export function presentOnPairHost(
  ctl: Controller,
  on: ShowTv,
  pairId: string,
  deckId?: string,
  slideId?: string,
  repeat = false,
  draft?: Presentation,
): boolean {
  if (deckId === undefined) {
    tv = on;
    setPairConnected(on.connected());
    return true;
  }
  if (ctl.role !== 'edit') return false;
  if (useShow.getState().deckId) endShow(ctl);
  tv = on;
  const id = `show-${newId()}`;
  const startedAt = Date.now();
  mark(ctl, { id, deckId, where: 'pair', startedAt, pairId });
  useShow.setState({ deckId, where: 'pair', windowClosed: !on.connected(), startedAt });
  ctl.startShow(deckId, slideId, repeat, draft);
  return true;
}

/** The room computer of the show this page had before it was loaded again. */
export function markedPair(): string | undefined {
  if (useShow.getState().where !== 'pair') return undefined;
  try {
    const m = JSON.parse(sessionStorage.getItem(SHOW_MARK) ?? 'null') as { pairId?: unknown } | null;
    return typeof m?.pairId === 'string' ? m.pairId : undefined;
  } catch {
    return undefined;
  }
}

export function setPairConnected(on: boolean): void {
  if (useShow.getState().where === 'pair') useShow.setState({ windowClosed: !on });
}
export function setPairAway(on: boolean): void {
  if (!!useShow.getState().pairAway !== on) useShow.setState({ pairAway: on });
}

/** Open the audience's window again after it was closed (in a click). */
export function reopen(ctl: Controller, screens?: ScreenInfo[]): boolean {
  const { deckId, where, startedAt } = useShow.getState();
  if (!deckId || !where || where === 'tv' || where === 'pair' || where === 'practice') return false;
  if (audience) ctl.core.detachWindow(audience.id);
  else if (ctrlId) ctl.core.detachWindow(ctrlId);
  const s = window.screen as Screen & { availLeft?: number; availTop?: number };
  const at = screens?.length
    ? screens
    : [
        {
          label: 'This screen',
          left: s.availLeft ?? 0,
          top: s.availTop ?? 0,
          width: s.width,
          height: s.height,
        },
      ];
  const id = `show-${newId()}`;
  const win = openWindow(id, where, at);
  if (!win) return false;
  const before = shown;
  attach(ctl, id, win);
  mark(ctl, { id, deckId, where, startedAt });
  // Held by the new name first.
  if (before) void letShowGo(before.id);
  useShow.setState({
    windowClosed: false,
    manualBanner: where === 'other' && isManualWindowBrowser(capabilities()),
  });
  return true;
}

/**
 * The window clears what it kept when it hears of the end, but it closes in the same moment: on a slow computer that comes
 * first, and the slide it showed last stayed on the disk. So it is done from here once the window is gone, and once more
 * for what it was still writing.
 */
async function forgetWindow(
  { id, scope }: { id: string; scope: string },
  closed: Promise<unknown>,
): Promise<void> {
  await closed;
  await forgetShow(id).catch(() => undefined);
  await showOver(scope).catch(() => undefined);
  await new Promise((r) => setTimeout(r, 1500));
  await forgetShow(id).catch(() => undefined);
}

async function gone(win: Window | undefined): Promise<void> {
  for (let i = 0; i < 20 && win && !win.closed; i++) await new Promise((r) => setTimeout(r, 50));
}

/** End the show and close its window. */
export function endShow(ctl: Controller): void {
  ctl.endShow();
  clearInterval(watch);
  const was = shown;
  const win = audience?.win;
  if (useShow.getState().where === 'here') leaveScreen();
  tv?.end();
  tv = undefined;
  if (audience) ctl.core.detachWindow(audience.id);
  else if (ctrlId) ctl.core.detachWindow(ctrlId);
  closeControlChannel();
  win?.close();
  audience = undefined;
  if (was) {
    tellShows({ id: was.id });
    over = gone(win).then(() => letShowGo(was.id));
    void forgetWindow(was, over);
  }
  mark(ctl, undefined);
  forgetNumber();
  useShow.setState({
    deckId: undefined,
    where: undefined,
    windowClosed: false,
    manualBanner: false,
    startedAt: undefined,
    pairAway: false,
    soundBlocked: false,
    tvSilent: false,
    tvPlainer: false,
    tvLoops: 0,
  });
}

/**
 * After a reload of Decks the core takes its show back (engine.ts); the window is found by its name, which does
 * not navigate it. A window that was detached (e.g. iPad Safari) reconnects over BroadcastChannel; a window
 * that is gone can be opened again from the presenter view.
 */
export function resumeShow(ctl: Controller): void {
  let m:
    | {
        id?: string;
        deckId?: string;
        where?: ShownWhere;
        scope?: string;
        startedAt?: number;
      }
    | undefined;
  try {
    m = JSON.parse(sessionStorage.getItem(SHOW_MARK) ?? 'null') ?? undefined;
  } catch {
    m = undefined;
  }
  if (!m?.id || !m.deckId || useShow.getState().deckId) return;
  const show = { id: m.id, scope: m.scope ?? '' };
  // On this screen the slides went with the page, and so did full screen: the show is over.
  const practice = m.where === 'practice';
  if (m.where === 'here' || (practice && show.scope !== pageScope())) {
    ctl.endShow();
    tellShows({ id: show.id });
    mark(ctl, undefined);
    void forgetWindow(show, letShowGo(show.id));
    return;
  }
  // Whoever ran it has gone and somebody else is here: their deck is not to be seen any more.
  const theirs = show.scope !== pageScope();
  if (theirs) mark(ctl, undefined);
  else {
    useShow.setState({
      deckId: m.deckId,
      where: m.where ?? 'here',
      windowClosed: !practice,
      startedAt: m.startedAt,
    });
    runs(ctl, show);
    if (m.where === 'tv' || m.where === 'pair') return;
  }
  if (practice) return;
  let win: Window | null = null;
  try {
    win = window.open('', `ordo-out-${m.id}`);
  } catch {
    win = null;
  }
  // Its hold is from the start of this page (state/copies.ts `finishForgetting`), and goes with the window.
  if (theirs)
    void forgetWindow(
      show,
      gone(win ?? undefined).then(() => letShowGo(show.id)),
    );
  if (!win) {
    if (!theirs) attachBroadcastOnly(ctl, m.id);
    return;
  }
  let blank = false;
  try {
    blank = win.location.href === 'about:blank';
  } catch {
    blank = false;
  }
  if (blank || theirs) {
    setTimeout(() => win.close(), 0);
    if (!theirs) attachBroadcastOnly(ctl, m.id);
    return;
  }
  attach(ctl, m.id, win);
  useShow.setState({ windowClosed: false });
}

// ---- keys (design/31 W5) ----

export type ShowAction =
  | 'next'
  | 'prev'
  | 'firstSlide'
  | 'lastSlide'
  | 'mediaPlayPause'
  | 'toggleBlankText'
  | 'toggleBlack';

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
  F8: 'mediaPlayPause',
  w: 'toggleBlankText',
  b: 'toggleBlack',
  // A clicker's blank button.
  '.': 'toggleBlack',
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

let forget: ReturnType<typeof setTimeout> | undefined;
/** A number nobody finished is forgotten: a clicker's Enter, minutes later, is Next again. */
const NUMBER_MS = 10_000;

export function forgetNumber(): void {
  clearTimeout(forget);
  if (useShow.getState().typed) useShow.setState({ typed: '' });
}

/** How many numbers the slides on now have: the hidden ones too, as the grid counts them. */
export function slideCount(): number {
  const { cues, live, armed, held } = useLive.getState().state;
  const item = cues[live ?? armed ?? -1]?.itemIndex;
  return cues.filter((c) => c.itemIndex === item).length - (held?.gone === undefined ? 0 : 1);
}

/** A key of a slide's number, or the Enter after it. False: the key is somebody else's. */
export function typeNumber(ctl: Controller, key: string): boolean {
  const r = numberKey(useShow.getState().typed, key, slideCount());
  forgetNumber();
  if (r.typed) {
    useShow.setState({ typed: r.typed });
    forget = setTimeout(forgetNumber, NUMBER_MS);
  }
  if (r.go) ctl.dispatch({ id: 'goToSlideItem', arg: r.go }, 'keyboard');
  return r.taken;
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
  try {
    ctrlChannel?.postMessage({ t: 'ordo.links', areas });
  } catch {
    /* channel closed */
  }
}

/** Messages from the audience's window (apps/output `show-mode.ts`): a key's action, a link to a slide, or End show. */
export function listenToWindow(ctl: Controller, onEnd: () => void): () => void {
  const handle = (d: { t?: string; action?: string; link?: unknown; key?: unknown } | null) => {
    if (d?.t !== 'ordo.show') return;
    if (typeof d.key === 'string' && typeNumber(ctl, d.key)) return;
    if (d.action === 'end') onEnd();
    else if (d.action === 'soundBlocked' || d.action === 'soundHeard')
      setSoundBlocked(d.action === 'soundBlocked');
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
  const fn = (ev: MessageEvent) => {
    if (!audience || ev.source !== audience.win || ev.origin !== location.origin) return;
    handle(ev.data as { t?: string; action?: string; link?: unknown; key?: unknown } | null);
  };
  window.addEventListener('message', fn);
  onShowControl = handle;
  leave = onEnd;
  return () => {
    window.removeEventListener('message', fn);
    if (onShowControl === handle) onShowControl = undefined;
    if (leave === onEnd) leave = undefined;
  };
}
