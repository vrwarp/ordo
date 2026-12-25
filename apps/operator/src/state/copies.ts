import { JsonStore } from '@ordo/cache';
import { PERSONAL_KEYS, scoped } from '../core/storeKeys.ts';
import { draftStoreNames } from './draftJournal.ts';

/**
 * What ordo keeps on this computer for someone (design/32 §3.3, §6), and forgetting it when they sign out: the next
 * person at a shared computer must not find it. Written down before it is done, so a page that closes half way through
 * finishes it the next time it opens.
 */
const PENDING = 'ordo.op.forget';
/** The core worker's store (core/core.worker.ts). */
const STORE = 'ordo-operator';

export type Forget = {
  /** The person's scope (state/session.ts `scopeOf`); empty: Booth. */
  scope: string;
  /** Booth's copy too: the running service, the playlists downloaded for offline use, the service's files. */
  service: boolean;
};

const read = (): Forget[] => {
  try {
    const v: unknown = JSON.parse(localStorage.getItem(PENDING) ?? '[]');
    return Array.isArray(v) ? (v as Forget[]).filter((f) => f && typeof f.scope === 'string') : [];
  } catch {
    return [];
  }
};
const write = (v: Forget[]): void => {
  try {
    if (v.length) localStorage.setItem(PENDING, JSON.stringify(v));
    else localStorage.removeItem(PENDING);
  } catch {
    /* storage unavailable: then nothing was kept either */
  }
};
const same = (a: Forget, b: Forget) => a.scope === b.scope && a.service === b.service;

/** Forget one person's copies. The core worker must be stopped first, or it would write them again. */
export async function forgetCopies(what: Forget): Promise<void> {
  write([...read().filter((f) => !same(f, what)), what]);
  await finishForgetting();
}

/** Finish what an earlier page began: called before anything of this app opens a store. */
export async function finishForgetting(): Promise<void> {
  for (const f of read()) {
    const ok = await clear(f).catch(() => false);
    if (ok) write(read().filter((x) => !same(x, f)));
  }
}

async function clear(f: Forget): Promise<boolean> {
  if (typeof indexedDB === 'undefined') return true;
  if (f.service) {
    await dropDatabase(STORE);
    if (typeof caches !== 'undefined') await caches.delete('ordo-files');
  } else {
    const store = new JsonStore(STORE);
    for (const k of PERSONAL_KEYS) await store.set(scoped(k, f.scope), null);
  }
  const drafts = draftStoreNames(f.scope);
  localStorage.removeItem(drafts.marks);
  await dropDatabase(drafts.db);
  // Which upload was half done (services/upload.ts): its hub session ended with the sign-in.
  localStorage.removeItem('ordo.op.uploads');
  return true;
}

/** Blocked by another tab: it goes when that tab closes, as the browser keeps the request. */
function dropDatabase(name: string): Promise<void> {
  return new Promise((done) => {
    const r = indexedDB.deleteDatabase(name);
    r.onsuccess = r.onerror = r.onblocked = () => done();
  });
}
