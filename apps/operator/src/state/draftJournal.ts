import { JsonStore } from '@ordo/cache';
import type { Playlist, Presentation, Theme } from '@ordo/domain';
import type { Settings } from '@ordo/protocol';
import { scoped } from '../core/storeKeys.ts';

export type EditorUiPersist = {
  tab?: 'object' | 'slide' | 'presentation';
  drawerOpen?: boolean;
  stageLens?: 'canvas' | string;
  songMode?: 'reflow' | 'canvas' | null;
  deckMode?: 'canvas' | 'notes';
  notesDockOpen?: boolean | null;
  zoom?: 'fit' | 0.5 | 0.75 | 1;
};

export type JournalEntry =
  | {
      kind: 'presentation';
      id: string;
      base: Presentation;
      draft: Presentation;
      slideId?: string;
      ui?: EditorUiPersist;
      updatedAt: number;
    }
  | {
      kind: 'theme';
      id: string;
      base: Theme;
      draft: Theme;
      editing?: boolean;
      updatedAt: number;
    }
  | {
      kind: 'settings';
      key: keyof Settings;
      base: Settings[keyof Settings];
      draft: Settings[keyof Settings];
      page?: string;
      updatedAt: number;
    }
  | {
      kind: 'playlist';
      id: string;
      baseRev: number;
      draft: Playlist;
      updatedAt: number;
    };

const INDEX_KEY = 'index';
const DEBOUNCE_MS = 400;

export type DraftStoreBackend = Pick<JsonStore, 'get' | 'set'>;
/** A synchronous store (localStorage) for removal marks. */
export type RemovalMarkStore = Pick<Storage, 'getItem' | 'setItem' | 'removeItem'>;

/**
 * Removal marks: `journalRemove` (after Save or Discard) records the key and the time in a synchronous store
 * at once, because the IndexedDB removal is debounced and async and a reload right after Save can unload the
 * page before it lands (`pagehide`'s flush cannot be awaited). `journalReadAll` skips, and removes, an entry
 * written no later than its key's mark, so a saved draft is not offered back as unsaved. The mark is cleared
 * once the removal has reached IndexedDB.
 */
const MARKS_KEY = 'ordo-drafts-removed';
const JOURNAL = 'ordo-drafts';
/** Whose drafts these are (design/32 §6): a person in Decks, or nobody in particular (Booth, and PINs). */
let scope = '';
const marksKey = () => scoped(MARKS_KEY, scope);

function defaultMarks(): RemovalMarkStore | undefined {
  try {
    return typeof localStorage === 'undefined' ? undefined : localStorage;
  } catch {
    return undefined;
  }
}

let store: DraftStoreBackend = new JsonStore(JOURNAL);
let marks: RemovalMarkStore | undefined = defaultMarks();
/** Active keys persisted (or pending write) in the journal. */
let activeKeys = new Set<string>();
let indexLoaded = false;
let pending = new Map<string, JournalEntry | null>();
let timer: ReturnType<typeof setTimeout> | undefined;
let chain: Promise<void> = Promise.resolve();
let bypassUnload = false;

/**
 * Swap the underlying stores for deterministic unit tests. Calling it again with the same stores is a reload:
 * what they hold stays, and every queued write in memory is dropped.
 */
export function setDraftJournalBackendForTests(next?: DraftStoreBackend, nextMarks?: RemovalMarkStore): void {
  clearTimeout(timer);
  timer = undefined;
  pending = new Map();
  activeKeys = new Set();
  indexLoaded = false;
  chain = Promise.resolve();
  bypassUnload = false;
  scope = '';
  store = next ?? new JsonStore(JOURNAL);
  marks = nextMarks;
}

/**
 * The drafts of this person from here on. Set when the page learns who is signed in, before an editor opens; what was
 * queued goes to the store it was meant for.
 */
export function setDraftScope(
  next: string,
  open: (name: string) => DraftStoreBackend = (n) => new JsonStore(n),
): void {
  if (next === scope) return;
  void journalFlushNow();
  scope = next;
  const to = open(scoped(JOURNAL, next));
  // Behind the last write to the store before it.
  chain = chain.then(() => {
    store = to;
    activeKeys = new Set();
    indexLoaded = false;
  });
}

/** The journal's database and mark of one person, for signing out (state/copies.ts). */
export const draftStoreNames = (s: string): { db: string; marks: string } => ({
  db: scoped(JOURNAL, s),
  marks: scoped(MARKS_KEY, s),
});

function readMarks(key = marksKey()): Record<string, number> {
  try {
    const raw = marks?.getItem(key);
    const parsed: unknown = raw ? JSON.parse(raw) : {};
    return parsed && typeof parsed === 'object' ? (parsed as Record<string, number>) : {};
  } catch {
    return {};
  }
}

function writeMarks(m: Record<string, number>, key = marksKey()): void {
  try {
    if (Object.keys(m).length === 0) marks?.removeItem(key);
    else marks?.setItem(key, JSON.stringify(m));
  } catch {
    /* storage unavailable: the IndexedDB removal still lands unless the page unloads first */
  }
}

/** Clear the marks of keys whose removal (made at the given time) has reached IndexedDB. */
function clearMarks(landed: Map<string, number>, key: string): void {
  if (landed.size === 0 || !marks) return;
  const m = readMarks(key);
  let changed = false;
  for (const [k, at] of landed) {
    // A mark lowered by a later journalPut is older than this removal too; a newer removal keeps its own.
    if (m[k] !== undefined && m[k] <= at) {
      delete m[k];
      changed = true;
    }
  }
  if (changed) writeMarks(m, key);
}

/** Suppress `beforeunload` during an intentional reload (automated hub version update, Discard & Sign out). */
export function markBypassBeforeUnload(bypass = true): void {
  bypassUnload = bypass;
}

export function shouldBypassBeforeUnload(): boolean {
  return bypassUnload;
}

async function ensureIndex(): Promise<void> {
  if (indexLoaded) return;
  indexLoaded = true;
  try {
    const existing = await store.get<unknown>(INDEX_KEY);
    if (Array.isArray(existing)) {
      for (const k of existing) if (typeof k === 'string') activeKeys.add(k);
    }
  } catch {
    /* IndexedDB unavailable (SSR / Node tests without a stub) */
  }
}

function enqueueCommit(): Promise<void> {
  if (pending.size === 0) return chain;
  const batch = new Map(pending);
  pending.clear();
  const m = marks ? readMarks() : {};
  const removed = new Map<string, number>();
  for (const [k, v] of batch) if (v === null && m[k] !== undefined) removed.set(k, m[k]);
  // Another person may sign in before this lands (`setDraftScope`).
  const at = marksKey();
  chain = chain.then(async () => {
    await ensureIndex();
    for (const [k, v] of batch) {
      if (v === null) activeKeys.delete(k);
      else activeKeys.add(k);
    }
    try {
      await store.set(INDEX_KEY, [...activeKeys]);
      for (const [k, v] of batch) {
        await store.set(k, v);
      }
      clearMarks(removed, at);
    } catch {
      /* storage unavailable or quota exceeded: in-memory drafts remain intact */
    }
  });
  return chain;
}

/** Schedule a debounced write of one unsaved draft entry to IndexedDB. */
export function journalPut(key: string, entry: JournalEntry): void {
  pending.set(key, entry);
  if (marks) {
    // A draft written in the same millisecond as its key's removal is newer than the removal: keep it.
    const m = readMarks();
    const at = m[key];
    if (at !== undefined && entry.updatedAt <= at) {
      m[key] = entry.updatedAt - 1;
      writeMarks(m);
    }
  }
  clearTimeout(timer);
  timer = setTimeout(() => {
    timer = undefined;
    void enqueueCommit();
  }, DEBOUNCE_MS);
}

/** Remove an entry from the IndexedDB draft journal (after Save or Discard). */
export function journalRemove(key: string): void {
  pending.set(key, null);
  if (marks) {
    const m = readMarks();
    m[key] = Date.now();
    writeMarks(m);
  }
  clearTimeout(timer);
  timer = setTimeout(() => {
    timer = undefined;
    void enqueueCommit();
  }, DEBOUNCE_MS);
}

/** Immediately flush all queued journal writes (before reload, visibility hidden, or test assertions). */
export function journalFlushNow(): Promise<void> {
  clearTimeout(timer);
  timer = undefined;
  return enqueueCommit();
}

/** Read all persisted journal entries currently stored in IndexedDB. */
export async function journalReadAll(): Promise<{ key: string; entry: JournalEntry }[]> {
  await journalFlushNow();
  await ensureIndex();
  const keys = [...activeKeys];
  const removedAt = readMarks();
  const out: { key: string; entry: JournalEntry }[] = [];
  for (const key of keys) {
    try {
      const entry = await store.get<JournalEntry | null>(key);
      if (entry && typeof entry === 'object' && 'kind' in entry) {
        const at = removedAt[key];
        // Removed (saved or discarded) after this entry was written, before the removal reached IndexedDB.
        if (at !== undefined && entry.updatedAt <= at) journalRemove(key);
        else out.push({ key, entry });
      }
    } catch {
      /* ignore corrupt or unavailable entry */
    }
  }
  return out;
}

/** Wipe every entry from the IndexedDB draft journal (e.g. Discard all on startup, or Discard & Sign out). */
export async function journalClearAll(): Promise<void> {
  clearTimeout(timer);
  timer = undefined;
  pending.clear();
  chain = chain.then(async () => {
    await ensureIndex();
    const oldKeys = [...activeKeys];
    activeKeys.clear();
    try {
      await store.set(INDEX_KEY, []);
      for (const k of oldKeys) await store.set(k, null);
      writeMarks({});
    } catch {
      /* ignore */
    }
  });
  await chain;
}

if (typeof document !== 'undefined') {
  // iPadOS Safari may evict a backgrounded tab without firing beforeunload: flush queued writes on hide.
  document.addEventListener('visibilitychange', () => {
    if (document.visibilityState === 'hidden') void journalFlushNow();
  });
}
if (typeof window !== 'undefined') {
  window.addEventListener('pagehide', () => {
    void journalFlushNow();
  });
}
