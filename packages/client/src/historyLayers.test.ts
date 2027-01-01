import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  activeHistoryLayerCount,
  canGoBack,
  goBackOr,
  installHistoryTracker,
  pushHistoryLayer,
  resetHistoryLayersForTests,
} from './historyLayers.ts';

type HistEntry = { state: unknown; href: string };

/** Minimal deterministic browser window/history/location harness for unit testing. */
function makeFakeBrowser(initialHref = 'http://localhost:8080/decks/#/') {
  const entries: HistEntry[] = [{ state: null, href: initialHref }];
  let cursor = 0;
  /** When set, `go` lands this many ms later, as in a browser (at once otherwise). */
  let goDelay: number | undefined;
  const listeners = new Map<string, Set<(e: unknown) => void>>();

  const emit = (type: string, event: unknown) => {
    for (const fn of [...(listeners.get(type) ?? [])]) fn(event);
  };

  const currentUrl = () => new URL(entries[cursor]!.href);

  const locationObj = {
    get href() {
      return entries[cursor]!.href;
    },
    set href(v: string) {
      const next = new URL(v, entries[cursor]!.href).href;
      const oldHash = currentUrl().hash;
      entries.splice(cursor + 1);
      entries.push({ state: null, href: next });
      cursor = entries.length - 1;
      if (new URL(next).hash !== oldHash) emit('hashchange', {});
    },
    get hash() {
      return currentUrl().hash;
    },
    set hash(v: string) {
      const u = currentUrl();
      const oldHash = u.hash;
      u.hash = v;
      entries.splice(cursor + 1);
      entries.push({ state: null, href: u.href });
      cursor = entries.length - 1;
      if (u.hash !== oldHash) {
        emit('popstate', { state: null });
        emit('hashchange', {});
      }
    },
    replace(v: string) {
      const next = new URL(v, entries[cursor]!.href).href;
      const oldHash = currentUrl().hash;
      entries[cursor] = { state: null, href: next };
      if (new URL(next).hash !== oldHash) emit('hashchange', {});
    },
  };

  const historyObj = {
    get length() {
      return entries.length;
    },
    get state() {
      return entries[cursor]!.state;
    },
    pushState(state: unknown, _title: string, url?: string | URL | null) {
      const nextHref = url ? new URL(String(url), entries[cursor]!.href).href : entries[cursor]!.href;
      entries.splice(cursor + 1);
      entries.push({ state, href: nextHref });
      cursor = entries.length - 1;
    },
    replaceState(state: unknown, _title: string, url?: string | URL | null) {
      const nextHref = url ? new URL(String(url), entries[cursor]!.href).href : entries[cursor]!.href;
      entries[cursor] = { state, href: nextHref };
    },
    go(delta = 0) {
      // The target is counted from the entry current at the call, as Chromium does.
      const next = cursor + delta;
      if (goDelay === undefined) historyObj.land(next);
      else setTimeout(() => historyObj.land(next), goDelay);
    },
    land(next: number) {
      if (next < 0 || next >= entries.length) return;
      const oldHash = currentUrl().hash;
      cursor = next;
      const newHash = currentUrl().hash;
      // As in a browser: the page's `popstate`, then `hashchange`.
      emit('popstate', { state: entries[cursor]!.state });
      if (newHash !== oldHash) emit('hashchange', {});
    },
    back() {
      historyObj.go(-1);
    },
    forward() {
      historyObj.go(1);
    },
  };

  const windowObj = {
    addEventListener(type: string, fn: (e: unknown) => void) {
      let set = listeners.get(type);
      if (!set) {
        set = new Set();
        listeners.set(type, set);
      }
      set.add(fn);
    },
    removeEventListener(type: string, fn: (e: unknown) => void) {
      listeners.get(type)?.delete(fn);
    },
  };

  return {
    windowObj,
    historyObj,
    locationObj,
    entries,
    delayGo(ms: number | undefined) {
      goDelay = ms;
    },
    get cursor() {
      return cursor;
    },
  };
}

describe('historyLayers', () => {
  let browser: ReturnType<typeof makeFakeBrowser>;
  const origWindow = globalThis.window;
  const origHistory = globalThis.history;
  const origLocation = globalThis.location;

  beforeEach(() => {
    vi.useFakeTimers();
    browser = makeFakeBrowser('http://localhost:8080/decks/#/');
    Object.defineProperty(globalThis, 'window', { value: browser.windowObj, configurable: true });
    Object.defineProperty(globalThis, 'history', { value: browser.historyObj, configurable: true });
    Object.defineProperty(globalThis, 'location', { value: browser.locationObj, configurable: true });
    resetHistoryLayersForTests();
  });

  afterEach(() => {
    resetHistoryLayersForTests();
    vi.useRealTimers();
    Object.defineProperty(globalThis, 'window', { value: origWindow, configurable: true });
    Object.defineProperty(globalThis, 'history', { value: origHistory, configurable: true });
    Object.defineProperty(globalThis, 'location', { value: origLocation, configurable: true });
  });

  it('closes a single layer on browser Back without leaving the current route', () => {
    installHistoryTracker();
    browser.locationObj.hash = '#/edit/d1';
    expect(browser.cursor).toBe(1);

    let open = true;
    const release = pushHistoryLayer(() => {
      open = false;
    });
    expect(browser.cursor).toBe(2);
    expect(activeHistoryLayerCount()).toBe(1);

    // Native Back closes the layer and stays on #/edit/d1
    browser.historyObj.back();
    expect(open).toBe(false);
    expect(browser.locationObj.hash).toBe('#/edit/d1');
    expect(browser.cursor).toBe(1);
    expect(activeHistoryLayerCount()).toBe(0);

    // React unmount cleanup is a no-op since popstate already popped it
    release();
    vi.runAllTimers();
    expect(browser.cursor).toBe(1);
    expect(browser.locationObj.hash).toBe('#/edit/d1');

    // Next native Back leaves #/edit/d1 back to #/
    browser.historyObj.back();
    expect(browser.locationObj.hash).toBe('#/');
    expect(browser.cursor).toBe(0);
  });

  it('unwinds nested layers one by one (Boxes -> Words -> Text color sheet)', () => {
    installHistoryTracker();
    browser.locationObj.hash = '#/edit/d1';

    const closed: string[] = [];
    const relBoxes = pushHistoryLayer(() => closed.push('boxes'));
    const relWords = pushHistoryLayer(() => closed.push('words'));
    const relSheet = pushHistoryLayer(() => closed.push('sheet'));
    expect(browser.cursor).toBe(4);

    browser.historyObj.back();
    expect(closed).toEqual(['sheet']);
    relSheet();
    expect(browser.locationObj.hash).toBe('#/edit/d1');

    browser.historyObj.back();
    expect(closed).toEqual(['sheet', 'words']);
    relWords();
    expect(browser.locationObj.hash).toBe('#/edit/d1');

    browser.historyObj.back();
    expect(closed).toEqual(['sheet', 'words', 'boxes']);
    relBoxes();
    expect(browser.locationObj.hash).toBe('#/edit/d1');

    browser.historyObj.back();
    expect(browser.locationObj.hash).toBe('#/');
  });

  it('pops its history entry cleanly when closed via UI button', () => {
    installHistoryTracker();
    browser.locationObj.hash = '#/edit/d1';
    expect(browser.cursor).toBe(1);

    const release = pushHistoryLayer(() => {});
    expect(browser.cursor).toBe(2);

    // UI close button unmounts the layer
    release();
    vi.runAllTimers();
    expect(browser.cursor).toBe(1);
    expect(browser.locationObj.hash).toBe('#/edit/d1');

    // Single native Back now returns to #/
    browser.historyObj.back();
    expect(browser.locationObj.hash).toBe('#/');
  });

  it('does not clobber a forward navigation triggered while closing a sheet, and avoids double-back later', () => {
    installHistoryTracker();
    browser.locationObj.hash = '#/playlists';
    expect(browser.cursor).toBe(1);

    const release = pushHistoryLayer(() => {});
    expect(browser.cursor).toBe(2);

    // User clicks a link inside the sheet -> sheet closes AND navigates to #/settings
    release();
    browser.locationObj.hash = '#/settings';
    vi.runAllTimers();

    // Navigation to #/settings was NOT undone
    expect(browser.locationObj.hash).toBe('#/settings');

    // Back #1 returns to #/playlists
    browser.historyObj.back();
    expect(browser.locationObj.hash).toBe('#/playlists');

    // Back #2 skips the orphaned sheet entry and returns to #/ in ONE press!
    browser.historyObj.back();
    expect(browser.locationObj.hash).toBe('#/');
  });

  // 20 ms: the pop lands soon; 400 ms: later than popInFlight waits (a busy computer).
  it.each([20, 400])(
    'keeps a navigation made while the pop of a closed dialog is in flight (%i ms)',
    (ms) => {
      installHistoryTracker();
      browser.locationObj.hash = '#/library';
      const release = pushHistoryLayer(() => {});

      // Save closes the dialog; its history.go(-1) is asked for but has not landed.
      browser.delayGo(ms);
      release();
      vi.advanceTimersByTime(ms - 10);
      expect(browser.cursor).toBe(2);

      // The user clicks a link, and the page shown from now on is that link's, at every hashchange.
      browser.locationObj.hash = '#/edit/d1';
      const seen: string[] = [];
      browser.windowObj.addEventListener('hashchange', () => seen.push(browser.locationObj.hash));
      // A dialog opened on the new page stays open too.
      let open = true;
      const releaseNew = pushHistoryLayer(() => {
        open = false;
      });
      vi.runAllTimers();
      expect(browser.locationObj.hash).toBe('#/edit/d1');
      expect(new Set(seen)).toEqual(new Set(['#/edit/d1']));
      expect(open).toBe(true);

      // Back closes that dialog, then each Back is one page: no entry of the closed dialogs is left behind.
      browser.delayGo(undefined);
      browser.historyObj.back();
      releaseNew();
      expect(open).toBe(false);
      expect(browser.locationObj.hash).toBe('#/edit/d1');
      browser.historyObj.back();
      expect(browser.locationObj.hash).toBe('#/library');
      browser.historyObj.back();
      expect(browser.locationObj.hash).toBe('#/');
    },
  );

  it('reuses history slot when one sheet is replaced by another in the same render', () => {
    installHistoryTracker();
    browser.locationObj.hash = '#/edit/d1';

    const closed: string[] = [];
    const rel1 = pushHistoryLayer(() => closed.push('deck'));
    const cursorAfterFirst = browser.cursor;

    // DeckSheet unmounts and PhoneHistory mounts in the same commit
    rel1();
    const rel2 = pushHistoryLayer(() => closed.push('history'));
    vi.runAllTimers();

    expect(browser.cursor).toBe(cursorAfterFirst);

    // One Back closes PhoneHistory and returns directly to SlidesPage
    browser.historyObj.back();
    expect(closed).toEqual(['history']);
    rel2();

    // Next Back goes to #/
    browser.historyObj.back();
    expect(browser.locationObj.hash).toBe('#/');
  });

  it('goBackOr uses history.back() when user navigated within the app, and replace fallback on deep link', () => {
    // Deep link directly to #/edit/d1
    browser = makeFakeBrowser('http://localhost:8080/decks/#/edit/d1');
    Object.defineProperty(globalThis, 'window', { value: browser.windowObj, configurable: true });
    Object.defineProperty(globalThis, 'history', { value: browser.historyObj, configurable: true });
    Object.defineProperty(globalThis, 'location', { value: browser.locationObj, configurable: true });
    resetHistoryLayersForTests();
    installHistoryTracker();

    expect(canGoBack()).toBe(false);
    goBackOr('#/');
    expect(browser.locationObj.hash).toBe('#/');
    expect(browser.cursor).toBe(0);

    // Now navigate #/ -> #/edit/d1 -> #/print/d1
    browser.locationObj.hash = '#/edit/d1';
    browser.locationObj.hash = '#/print/d1';
    expect(canGoBack()).toBe(true);

    goBackOr('#/');
    expect(browser.locationObj.hash).toBe('#/edit/d1');

    goBackOr('#/');
    expect(browser.locationObj.hash).toBe('#/');
  });
});
