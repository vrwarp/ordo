import { JsonStore } from '@ordo/cache';
import { PERSONAL_KEYS, scoped, SHOW_DECK_KEY, SHOW_STATE_KEY } from '../core/storeKeys.ts';
import { draftStoreNames, forgetLastWords } from './draftJournal.ts';

/**
 * What ordo keeps on this computer for someone (design/34 §3.3, §6), and forgetting it when they sign out: the next
 * person at a shared computer must not find it. Written down before it is done, so a page that closes half way through
 * finishes it the next time it opens.
 */
const PENDING = 'ordo.op.forget';
/** Which plans a phone keeps the pictures of (services/keepOffline.ts): they are among `FILES`. */
export const KEPT_KEY = 'ordo.op.kept';
/** The core worker's store (core/core.worker.ts). */
const STORE = 'ordo-operator';
/** What a show's window keeps to go on after a reload (apps/output link.worker.ts, opfs.ts). */
const WINDOWS = 'ordo-output';
const FILES = 'ordo-files';
/** What the decks look like (services/thumbStore.ts). */
const THUMBS = 'ordo-thumbs';
const SHOW_KEYS: readonly string[] = [SHOW_DECK_KEY, SHOW_STATE_KEY];

export type Forget = {
  /** The person's scope (state/session.ts `scopeOf`); empty: Booth. */
  scope: string;
  /** Booth's copy too: the running service, the playlists downloaded for offline use, the service's files. */
  service: boolean;
  /** Their unsaved work stays: the sign-in ended by itself, and it waits for them (`copiesWait`). */
  keepDrafts?: boolean;
  /** All the rest is done: what a show was still using is left, and goes when that is over (`showsRunning`). */
  onlyShow?: boolean;
};

const list = <T extends { scope: string }>(key: string): T[] => {
  try {
    const v: unknown = JSON.parse(localStorage.getItem(key) ?? '[]');
    return Array.isArray(v) ? (v as T[]).filter((f) => f && typeof f.scope === 'string') : [];
  } catch {
    return [];
  }
};
const store = (key: string, v: readonly object[]): void => {
  try {
    if (v.length) localStorage.setItem(key, JSON.stringify(v));
    else localStorage.removeItem(key);
  } catch {
    /* storage unavailable: then nothing was kept either */
  }
};
const read = () => list<Forget>(PENDING);
/** The words someone called right (spelling/spelling.ts): in Decks each person's own (`scoped`), as names are among them. */
export const WORDS = 'ordo.words';
const same = (a: Forget, b: Forget) =>
  a.scope === b.scope &&
  a.service === b.service &&
  !!a.keepDrafts === !!b.keepDrafts &&
  !!a.onlyShow === !!b.onlyShow;

/** Written down before the page that does it waits for anything, since it may be closed at any moment. */
export const willForget = (what: Forget): void =>
  store(PENDING, [...read().filter((f) => !same(f, what)), what]);

/** Booth's copies stay for a service that goes on after "Sign out"; they go once it is over and nobody has signed in. */
const LATER = 'ordo.op.forgetBooth';
export const boothLater = (): void => {
  dropBooth();
  try {
    localStorage.setItem(LATER, '1');
  } catch {
    /* nothing can be written down */
  }
};
export const boothOwed = (): boolean => {
  try {
    return localStorage.getItem(LATER) !== null;
  } catch {
    return false;
  }
};

/** Booth's copies are in use, by whoever has signed in since or by a service that goes on: they stay. */
export function boothInUse(): void {
  try {
    localStorage.removeItem(LATER);
  } catch {
    /* nothing was written down */
  }
  dropBooth();
}
function dropBooth(): void {
  if (read().some((f) => f.service))
    store(
      PENDING,
      read().filter((f) => !f.service),
    );
}

/** Forget one person's copies. The core worker must be stopped first, or it would write them again. */
export async function forgetCopies(what: Forget): Promise<void> {
  willForget(what);
  // Where nothing can be written down (the browser refuses, or its storage is full) it is done now or never.
  if (!read().some((f) => same(f, what))) await clear(what).catch(() => undefined);
  await finishPending();
}

async function finishPending(): Promise<void> {
  holdMarked();
  for (const f of read()) {
    const left = await clear(f).catch(() => f);
    const now = read();
    // Not there any more: somebody signed in meanwhile, and it is theirs again (`signedInAs`).
    if (now.some((x) => same(x, f)))
      store(PENDING, [
        ...now.filter((x) => !same(x, f) && !(left && same(x, left))),
        ...(left ? [left] : []),
      ]);
  }
  clearTimeout(again);
  // What a show, or its window while it closes, still uses. The tab with the show does it when that ends (`showOver`), but
  // it may be closed instead. Signing out waits for the next page: whoever is here now may be the same person again.
  if (read().some((f) => f.onlyShow || f.keepDrafts))
    again = setTimeout(() => void finishPending(), LOOK_AGAIN_MS);
}
let again: ReturnType<typeof setTimeout> | undefined;
const LOOK_AGAIN_MS = 5000;

/** Finish what an earlier page began: called before anything of this app opens a store. */
export async function finishForgetting(): Promise<void> {
  await finishPending();
  await forgetWaiting((w) => Date.now() - w.at > WAIT_MS, true);
}

// ---- a sign-in that ended by itself ----

/**
 * In Decks, whose sign-in the hub ended, or whose time ran out. The library goes as soon as the hub has said so, and
 * nothing of theirs opens without it any more. What they had typed and not saved waits for them, until somebody else signs
 * in here, and no longer than two weeks. The entry stays after that: it is why nothing opens.
 */
const WAITING = 'ordo.op.ended';
const WAIT_MS = 14 * 86_400_000;
type Waiting = { scope: string; at: number; gone?: boolean };
const waiting = () => list<Waiting>(WAITING);
export const isEnded = (scope: string): boolean => waiting().some((w) => w.scope === scope);

/** This person's sign-in has ended. `now`: no core of theirs runs in this page, so the copies can go at once. */
export async function copiesWait(scope: string, now: boolean): Promise<void> {
  if (!isEnded(scope)) store(WAITING, [...waiting(), { scope, at: Date.now() }]);
  if (now) await forgetCopies({ scope, service: false, keepDrafts: true });
}

/**
 * Somebody signed in: what waited for them is theirs again, unless Decks is not (`opens`: false), and what waited for
 * anyone else goes. `starts`: nothing runs in this page yet, so the show it had before a reload is over when it was
 * someone else's (services/show.ts closes its window).
 */
export async function signedInAs(scope: string, opens: boolean, starts: boolean): Promise<void> {
  if (opens) {
    tellShows({ notWho: scope });
    store(
      WAITING,
      waiting().filter((w) => w.scope !== scope),
    );
    // Written down when the page began and not done yet: it would take the copy that is being made now.
    store(
      PENDING,
      read().filter((f) => f.scope !== scope || !(f.keepDrafts || f.onlyShow)),
    );
    if (starts) for (const [id, h] of held) if (h.scope !== scope) await letShowGo(id);
  }
  await forgetWaiting((w) => w.scope !== scope, false);
}

async function forgetWaiting(which: (w: Waiting) => boolean, stay: boolean): Promise<void> {
  for (const w of waiting().filter(which)) {
    if (w.gone && stay) continue;
    if (!w.gone) await forgetCopies({ scope: w.scope, service: false });
    const others = waiting().filter((x) => x.scope !== w.scope);
    store(WAITING, stay ? [...others, { ...w, gone: true }] : others);
  }
}

// ---- the shows that run ----

/** sessionStorage: the show this tab runs, to go on with it after a reload (services/show.ts). */
export const SHOW_MARK = 'ordo.show';
/**
 * A show goes on when the sign-in ends, and needs its deck and its pictures until it is over, while any tab of this browser
 * may be the one that deletes them. So the tab that runs one holds a lock with its scope, however long that is, and whoever
 * deletes asks who holds one. Browsers have locks with https only: without, the tab says every now and then that it is there.
 */
const LOCK = 'ordo-show-';
const SHOWS = 'ordo.op.shows';
type Running = { id: string; scope: string; at: number };
/** The timers of a page in the background run once a minute. */
const BEAT_MS = 20_000;
const SILENT_MS = 150_000;
/** The lock is gone while its tab is loaded again: as long as this after it said that it was going. */
const RELOAD_MS = 10_000;

const held = new Map<string, { scope: string; letGo: () => Promise<unknown> }>();
/** The shows that ended in this page, by id: they do not begin again. */
const ended = new Set<string>();
const locks = (): LockManager | undefined => (typeof navigator === 'undefined' ? undefined : navigator.locks);
/** Without those that are long gone: a tab that was closed takes nothing back. */
const stillThere = (id: string): Running[] =>
  list<Running>(SHOWS).filter((s) => s.id !== id && s.at > Date.now() - SILENT_MS);
const say = (id: string, scope: string): void =>
  store(SHOWS, [...stillThere(id), { id, scope, at: Date.now() }]);

/** This tab runs a show with this scope's deck, until `letShowGo`. */
export function holdShow(id: string, scope: string): void {
  if (held.has(id) || ended.has(id)) return;
  let release = () => {};
  const over = new Promise<void>((r) => {
    release = r;
  });
  const lock = Promise.resolve(locks()?.request(`${LOCK}${scope}`, { mode: 'shared' }, () => over)).catch(
    () => undefined,
  );
  say(id, scope);
  const beat = locks() ? undefined : setInterval(() => say(id, scope), BEAT_MS);
  held.set(id, {
    scope,
    letGo: () => {
      clearInterval(beat);
      release();
      return lock;
    },
  });
}
if (typeof window !== 'undefined')
  window.addEventListener('pagehide', () => {
    for (const [id, h] of held) say(id, h.scope);
  });

/** The page before a reload ran a show, whose window is still open: this one holds it, signed in or not. */
function holdMarked(): void {
  try {
    const m = JSON.parse(sessionStorage.getItem(SHOW_MARK) ?? 'null') as {
      id?: string;
      scope?: string;
    } | null;
    if (m?.id) holdShow(m.id, m.scope ?? '');
  } catch {
    /* no storage, no show */
  }
}

/**
 * The windows with the slides hear this themselves (apps/output show-mode.ts): the tab that opened one may be closed, or
 * have lost hold of it. `who`: the shows of this person; `notWho`: those of anybody else, but not one that a PIN began.
 */
export function tellShows(m: { id: string } | { who: string } | { notWho: string }): void {
  if (typeof BroadcastChannel === 'undefined') return;
  const ch = new BroadcastChannel('ordo-show-window');
  ch.postMessage(m);
  ch.close();
}

/** Whether the page before a reload ran a person's show that has not ended: its slides are still up. */
export function showGoesOn(): boolean {
  try {
    return !!(JSON.parse(sessionStorage.getItem(SHOW_MARK) ?? 'null') as { scope?: string } | null)?.scope;
  } catch {
    return false;
  }
}

/** The show is over and its window gone. Done when the other tabs see it so too. */
export async function letShowGo(id: string): Promise<void> {
  ended.add(id);
  const h = held.get(id);
  held.delete(id);
  store(SHOWS, stillThere(id));
  await h?.letGo();
}

/** After a show of this scope: what was left on the computer for it alone goes, also when the sign-in ended meanwhile. */
export async function showOver(scope: string): Promise<void> {
  if (isEnded(scope)) await forgetCopies({ scope, service: false, keepDrafts: true });
  else await finishPending();
}

/** The scopes of the shows that run now, in whatever tab of this browser. */
export async function showsRunning(): Promise<Set<string>> {
  const all = await Promise.resolve(locks()?.query()).catch(() => undefined);
  const since = Date.now() - (all ? RELOAD_MS : SILENT_MS);
  return new Set([
    ...[...held.values()].map((h) => h.scope),
    ...(all?.held ?? []).flatMap((l) => (l.name?.startsWith(LOCK) ? [l.name.slice(LOCK.length)] : [])),
    ...list<Running>(SHOWS).flatMap((s) => (s.at > since ? [s.scope] : [])),
  ]);
}

// ---- how ----

/** What is left for later, when a show still uses it. */
async function clear(f: Forget): Promise<Forget | undefined> {
  if (f.service) localStorage.removeItem(KEPT_KEY);
  if (!f.onlyShow && typeof caches !== 'undefined') await caches.delete(THUMBS);
  if (typeof indexedDB === 'undefined') return undefined;
  const shows = await showsRunning();
  if (f.service && shows.size) {
    // Under one address with Decks. The files of the show are among the service's, without a name; they stay.
    await clearKeys(STORE, (k) => !SHOW_KEYS.some((s) => k === s || k.startsWith(`${s}:`)));
  } else if (f.service) {
    await dropDatabase(STORE);
    if (typeof caches !== 'undefined') await caches.delete(FILES);
  } else {
    const db = new JsonStore(STORE);
    for (const k of PERSONAL_KEYS)
      if (SHOW_KEYS.includes(k) ? !shows.has(f.scope) : !f.onlyShow) await db.set(scoped(k, f.scope), null);
    // The windows' files have no name, so they wait for the last show, whosever it is.
    if (!shows.size) {
      await clearShowWindow();
      store(SHOWS, []);
    }
  }
  if (!f.keepDrafts && !f.onlyShow) {
    const drafts = draftStoreNames(f.scope);
    localStorage.removeItem(drafts.marks);
    forgetLastWords(f.scope);
    await dropDatabase(drafts.db);
    if (f.scope) localStorage.removeItem(scoped(WORDS, f.scope));
    // Which upload was half done (services/upload.ts): its hub session ended with the sign-in.
    localStorage.removeItem('ordo.op.uploads');
  }
  return shows.size && !f.service ? { scope: f.scope, service: false, onlyShow: true } : undefined;
}

/**
 * What the windows of shows left behind: the deck and its pictures. Where Decks has a host name of its own, only shows
 * write there and all of it goes. Under one address with Booth the files may be the service's (they are kept by their
 * hash alone, without a name), so only the decks go.
 */
async function clearShowWindow(): Promise<void> {
  if (typeof location !== 'undefined' && location.hostname?.startsWith('decks.')) {
    await dropDatabase(WINDOWS);
    if (typeof caches !== 'undefined') await caches.delete(FILES);
    const root = await navigator.storage?.getDirectory?.().catch(() => undefined);
    await root?.removeEntry('ordo-cache', { recursive: true }).catch((e: DOMException) => {
      if (e.name !== 'NotFoundError') throw e;
    });
    return;
  }
  await clearKeys(WINDOWS, (k) => /(^|:)show-/.test(k));
}

/** What the window of one show kept (its deck, under its id): of no use once the show is over, whoever is signed in. */
export const forgetShow = (id: string): Promise<void> => clearKeys(WINDOWS, (k) => k.endsWith(`:${id}`));

async function clearKeys(name: string, which: (key: string) => boolean): Promise<void> {
  if (typeof indexedDB === 'undefined') return;
  // Asked first, since opening it would make it.
  const known = (await indexedDB.databases?.()) ?? [];
  if (!known.some((d) => d.name === name)) return;
  await new Promise<void>((done, failed) => {
    const open = indexedDB.open(name);
    open.onerror = () => failed(open.error);
    open.onsuccess = () => {
      const db = open.result;
      db.onversionchange = () => db.close();
      const tx = db.transaction('kv', 'readwrite');
      const kv = tx.objectStore('kv');
      const keys = kv.getAllKeys();
      keys.onsuccess = () => {
        for (const k of keys.result) if (typeof k === 'string' && which(k)) kv.delete(k);
      };
      tx.oncomplete = () => {
        db.close();
        done();
      };
      tx.onerror = tx.onabort = () => {
        db.close();
        failed(tx.error);
      };
    };
  });
}

/** Blocked by another tab: it goes when that tab closes, as the browser keeps the request. */
function dropDatabase(name: string): Promise<void> {
  return new Promise((done) => {
    const r = indexedDB.deleteDatabase(name);
    r.onsuccess = r.onerror = r.onblocked = () => done();
  });
}
