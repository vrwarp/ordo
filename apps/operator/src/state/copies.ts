import { JsonStore } from '@ordo/cache';
import { PERSONAL_KEYS, scoped, SHOW_DECK_KEY, SHOW_STATE_KEY } from '../core/storeKeys.ts';
import { draftStoreNames } from './draftJournal.ts';

/**
 * What ordo keeps on this computer for someone (design/32 §3.3, §6), and forgetting it when they sign out: the next
 * person at a shared computer must not find it. Written down before it is done, so a page that closes half way through
 * finishes it the next time it opens.
 */
const PENDING = 'ordo.op.forget';
/** The core worker's store (core/core.worker.ts). */
const STORE = 'ordo-operator';
/** What a show's window keeps to go on after a reload (apps/output link.worker.ts, opfs.ts). */
const WINDOWS = 'ordo-output';
const FILES = 'ordo-files';

export type Forget = {
  /** The person's scope (state/session.ts `scopeOf`); empty: Booth. */
  scope: string;
  /** Booth's copy too: the running service, the playlists downloaded for offline use, the service's files. */
  service: boolean;
  /** Their unsaved work stays: the sign-in ended by itself, and it waits for them (`copiesWait`). */
  keepDrafts?: boolean;
  /** So does their show, whose window is still open. */
  keepShow?: boolean;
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
const same = (a: Forget, b: Forget) =>
  a.scope === b.scope &&
  a.service === b.service &&
  !!a.keepDrafts === !!b.keepDrafts &&
  !!a.keepShow === !!b.keepShow;

/** Forget one person's copies. The core worker must be stopped first, or it would write them again. */
export async function forgetCopies(what: Forget): Promise<void> {
  store(PENDING, [...read().filter((f) => !same(f, what)), what]);
  await finishPending();
}

async function finishPending(): Promise<void> {
  for (const f of read()) {
    const ok = await clear(f).catch(() => false);
    if (ok)
      store(
        PENDING,
        read().filter((x) => !same(x, f)),
      );
  }
}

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
export async function copiesWait(scope: string, now: boolean, keepShow: boolean): Promise<void> {
  if (!isEnded(scope)) store(WAITING, [...waiting(), { scope, at: Date.now() }]);
  if (now) await forgetCopies({ scope, service: false, keepDrafts: true, keepShow });
}

/**
 * Somebody signed in: what waited for them is theirs again, unless Decks is not (`opens`: false), and what waited for
 * anyone else goes.
 */
export async function signedInAs(scope: string, opens: boolean): Promise<void> {
  if (!waiting().length) return;
  if (opens) {
    store(
      WAITING,
      waiting().filter((w) => w.scope !== scope),
    );
    // Written down when the page began and not done yet: it would take the copy that is being made now.
    store(
      PENDING,
      read().filter((f) => f.scope !== scope || !f.keepDrafts),
    );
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

// ---- how ----

async function clear(f: Forget): Promise<boolean> {
  if (typeof indexedDB === 'undefined') return true;
  if (f.service) {
    await dropDatabase(STORE);
    if (typeof caches !== 'undefined') await caches.delete(FILES);
  } else {
    const kept = f.keepShow ? [SHOW_DECK_KEY, SHOW_STATE_KEY] : [];
    const db = new JsonStore(STORE);
    for (const k of PERSONAL_KEYS) if (!kept.includes(k)) await db.set(scoped(k, f.scope), null);
    if (!f.keepShow) await clearShowWindow();
  }
  if (f.keepDrafts) return true;
  const drafts = draftStoreNames(f.scope);
  localStorage.removeItem(drafts.marks);
  await dropDatabase(drafts.db);
  // Which upload was half done (services/upload.ts): its hub session ended with the sign-in.
  localStorage.removeItem('ordo.op.uploads');
  return true;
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
  await clearWindowKeys((k) => /(^|:)show-/.test(k));
}

/** What the window of one show kept (its deck, under its id): of no use once the show is over, whoever is signed in. */
export const forgetShow = (id: string): Promise<void> => clearWindowKeys((k) => k.endsWith(`:${id}`));

async function clearWindowKeys(which: (key: string) => boolean): Promise<void> {
  if (typeof indexedDB === 'undefined') return;
  // Asked first, since opening it would make it.
  const known = (await indexedDB.databases?.()) ?? [];
  if (!known.some((d) => d.name === WINDOWS)) return;
  await new Promise<void>((done, failed) => {
    const open = indexedDB.open(WINDOWS);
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
