import { JsonStore } from '@ordo/cache';
import { type Plan, type Presentation, type Theme, withPlanNames } from '@ordo/domain';
import type { Settings, SettingsKey } from '@ordo/protocol';
import { scoped } from '../core/storeKeys.ts';

/**
 * How large the slide is drawn in the editor: fitted to its pane, or that times a number. (`1` is 'fit': an older
 * build's 100%.)
 */
export type Zoom = 'fit' | 0.5 | 0.75 | 1 | 1.25 | 1.5 | 2;

export type EditorUiPersist = {
  tab?: 'object' | 'slide' | 'motion' | 'presentation';
  drawerOpen?: boolean;
  stageLens?: 'canvas' | string;
  songMode?: 'reflow' | 'canvas' | null;
  deckMode?: 'canvas' | 'notes';
  notesDockOpen?: boolean | null;
  zoom?: Zoom;
};

/**
 * The person's draft on the hub that one in the journal goes on from (design/28 §17.4): its number, and whether the hub
 * has it as it is here.
 */
export type HubDraftStamp = { rev: number; same: boolean };

export type JournalEntry =
  | {
      kind: 'presentation';
      id: string;
      base: Presentation;
      draft: Presentation;
      /** Sent without an answer: the hub may have one of them, which is then this person's own (lib/sent.ts). */
      sent?: Presentation[];
      slideId?: string;
      ui?: EditorUiPersist;
      /** Made on a phone: the draft on the hub it goes on from. */
      hub?: HubDraftStamp;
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
      key: SettingsKey;
      base: Settings[SettingsKey];
      draft: Settings[SettingsKey];
      page?: string;
      updatedAt: number;
    }
  | {
      kind: 'plan';
      id: string;
      baseRev: number;
      /** What it was made from (absent: an older build): what another computer saved meanwhile is put together with it. */
      base?: Plan;
      draft: Plan;
      sent?: Plan[];
      updatedAt: number;
    };

/**
 * One entry as it is kept: `key` is where, `entry.page` the page load that wrote it (absent: an older build), `entry.by`
 * the person who was signed in (absent: a PIN, or an older build).
 */
export type StoredDraft = { key: string; entry: JournalEntry & { page?: string; by?: string } };

const INDEX_KEY = 'index';
/**
 * Which page load an entry at its plain key is from. Two tabs may hold unsaved work on one deck, and a page that was
 * reloaded opens the deck again before anyone answered for the draft of the page before it: a page writes and removes
 * only its own entries, and moves another's aside to `<key>#<page>` before it takes the plain key.
 */
const OWNERS_KEY = 'owners';
const OLD_BUILD = 'old';
/** Written this long after the last change, and at the latest `AT_LATEST_MS` after the first: someone types for minutes. */
const DEBOUNCE_MS = 400;
const AT_LATEST_MS = 2000;

export type DraftStoreBackend = Pick<JsonStore, 'get' | 'set'>;
/** A synchronous store (localStorage) for removal marks. */
export type RemovalMarkStore = Pick<Storage, 'getItem' | 'setItem' | 'removeItem'> &
  Partial<Pick<Storage, 'key' | 'length'>>;

/**
 * Removal marks: `journalRemove` (after Save or Discard) records the key and the time in a synchronous store
 * at once, because the IndexedDB removal is debounced and async and a reload right after Save can unload the
 * page before it lands (`pagehide`'s flush cannot be awaited). `journalReadAll` skips, and removes, an entry
 * written no later than its key's mark, so a saved draft is not offered back as unsaved. The mark is cleared
 * once the removal has reached IndexedDB.
 */
const MARKS_KEY = 'ordo-drafts-removed';
const JOURNAL = 'ordo-drafts';
/**
 * What was typed in the last moment before the page went, in the same synchronous store: IndexedDB gets nothing any more
 * then (`journalLeaving`). Taken into the journal by whoever reads it next. Each page load has a record of its own
 * (`<key>#<page>`): the tabs of a window that is closed write in the same moment.
 */
const LAST_KEY = 'ordo-drafts-last';
/** Whose drafts these are (design/34 §6): a person in Decks, or nobody in particular (Booth, and PINs). */
let scope = '';
/** Who is signed in: Booth keeps everybody's drafts in one place, and a phone may be shared. */
let author: string | undefined;
export const setDraftAuthor = (person: string | undefined): void => {
  author = person;
};
const marksKey = () => scoped(MARKS_KEY, scope);
const lastKey = () => scoped(LAST_KEY, scope);

function defaultMarks(): RemovalMarkStore | undefined {
  try {
    return typeof localStorage === 'undefined' ? undefined : localStorage;
  } catch {
    return undefined;
  }
}

let store: DraftStoreBackend = new JsonStore(JOURNAL);
let marks: RemovalMarkStore | undefined = defaultMarks();
const newPage = () => Math.random().toString(36).slice(2, 12);
/** This page load. */
let page = newPage();
/** The keys this page has written, so the only ones it removes. */
let mine = new Set<string>();
/** What is not written yet, by slot (`<key>#<page>`). `upTo`: remove what was found at the start, nothing newer. */
type Op = { key: string; page: string; entry: StoredDraft['entry'] | null; upTo?: number };
let pending = new Map<string, Op>();
/** What is on its way into the store. */
let writing = new Map<string, Op>();
let timer: ReturnType<typeof setTimeout> | undefined;
/** When the oldest change that is not written yet was made. */
let since: number | undefined;
let chain: Promise<void> = Promise.resolve();
let bypassUnload = false;

/**
 * Swap the underlying stores for deterministic unit tests. Calling it again with the same stores is a reload:
 * what they hold stays, and every queued write in memory is dropped.
 */
export function setDraftJournalBackendForTests(next?: DraftStoreBackend, nextMarks?: RemovalMarkStore): void {
  clearTimeout(timer);
  timer = undefined;
  since = undefined;
  held = false;
  pending = new Map();
  writing = new Map();
  page = newPage();
  mine = new Set();
  chain = Promise.resolve();
  bypassUnload = false;
  scope = '';
  author = undefined;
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
  mine = new Set();
  const to = open(scoped(JOURNAL, next));
  // Behind the last write to the store before it.
  chain = chain.then(() => {
    store = to;
  });
}

/** The journal's database and mark of one person, for signing out (state/copies.ts). */
export const draftStoreNames = (s: string): { db: string; marks: string } => ({
  db: scoped(JOURNAL, s),
  marks: scoped(MARKS_KEY, s),
});
/** Their last words before a page went (`journalLeaving`), with the rest. */
export function forgetLastWords(s: string): void {
  for (const k of lastKeys(scoped(LAST_KEY, s))) marks?.removeItem(k);
}

function readMarks(key = marksKey()): Record<string, number> {
  try {
    const raw = marks?.getItem(key);
    const parsed: unknown = withPlanNames(raw ? JSON.parse(raw) : {});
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

/** The keys in store. Read each time: another tab writes them too. */
async function readIndex(): Promise<Set<string>> {
  const v = await store.get<unknown>(INDEX_KEY);
  return new Set(Array.isArray(v) ? v.filter((k) => typeof k === 'string') : []);
}

/**
 * The index and the owners are read, changed and written: one tab at a time. A tab the browser has frozen may hold the lock,
 * and nobody waits for that one longer than a moment.
 */
const COMMIT_LOCK = 'ordo-journal';
const COMMIT_WAIT_MS = 2000;
async function oneAtATime(fn: () => Promise<void>): Promise<void> {
  const locks = typeof navigator === 'undefined' ? undefined : navigator.locks;
  if (!locks) return fn();
  let began = false;
  const run = () => {
    began = true;
    return fn();
  };
  const stop = new AbortController();
  const timer = setTimeout(() => stop.abort(), COMMIT_WAIT_MS);
  try {
    await locks.request(COMMIT_LOCK, { signal: stop.signal }, () => {
      clearTimeout(timer);
      return run();
    });
  } catch (e) {
    if (began) throw e;
    await run();
  } finally {
    clearTimeout(timer);
  }
}

/** Write what is queued: new entries first, then the index, then what goes, so that nothing is ever in neither. */
async function commit(ops: readonly Op[]): Promise<void> {
  const index = await readIndex();
  const kept = await store.get<Record<string, string>>(OWNERS_KEY);
  const owners: Record<string, string> = { ...(kept && typeof kept === 'object' ? kept : {}) };
  const gone = new Set<string>();
  const newer = async (key: string, upTo: number | undefined) =>
    upTo !== undefined && ((await store.get<JournalEntry | null>(key))?.updatedAt ?? 0) > upTo;
  for (const o of ops.filter((x) => !x.entry)) {
    const holds = index.has(o.key) && (owners[o.key] ?? OLD_BUILD) === o.page;
    for (const at of [...(holds ? [o.key] : []), `${o.key}#${o.page}`]) {
      if (!index.has(at) || (await newer(at, o.upTo))) continue;
      index.delete(at);
      gone.add(at);
      if (at === o.key) delete owners[o.key];
    }
  }
  for (const o of ops) {
    if (!o.entry) continue;
    const holder = owners[o.key] ?? OLD_BUILD;
    if (index.has(o.key) && holder !== o.page) {
      const other = await store.get<JournalEntry | null>(o.key);
      if (other) {
        await store.set(`${o.key}#${holder}`, other);
        index.add(`${o.key}#${holder}`);
        gone.delete(`${o.key}#${holder}`);
      }
    }
    // Of this page load, and newer: what was kept in the last moment comes in later than what was written after it.
    if (holder === o.page && (await newer(o.key, o.entry.updatedAt))) continue;
    await store.set(o.key, { ...o.entry, page: o.page });
    index.add(o.key);
    owners[o.key] = o.page;
    gone.delete(o.key);
    if (index.delete(`${o.key}#${o.page}`)) gone.add(`${o.key}#${o.page}`);
  }
  await store.set(OWNERS_KEY, owners);
  await store.set(INDEX_KEY, [...index]);
  for (const k of gone) await store.set(k, null);
}

function enqueueCommit(): Promise<void> {
  since = undefined;
  if (pending.size === 0) return chain;
  const batch = [...pending.entries()];
  pending.clear();
  for (const [slot, o] of batch) writing.set(slot, o);
  const m = marks ? readMarks() : {};
  const removed = new Map<string, number>();
  for (const [slot, o] of batch) if (!o.entry && m[slot] !== undefined) removed.set(slot, m[slot]);
  // Another person may sign in before this lands (`setDraftScope`).
  const at = marksKey();
  const last = lastKey();
  chain = chain.then(async () => {
    try {
      await oneAtATime(() => commit(batch.map(([, o]) => o)));
      clearMarks(removed, at);
      for (const by of new Set(batch.map(([, o]) => o.page))) {
        const kept = readLast(`${last}#${by}`);
        if (!batch.some(([slot]) => kept[slot])) continue;
        for (const [slot] of batch) delete kept[slot];
        writeLast(kept, `${last}#${by}`);
      }
    } catch {
      /* storage unavailable or quota exceeded: in-memory drafts remain intact */
    }
    for (const [slot, o] of batch) if (writing.get(slot) === o) writing.delete(slot);
  });
  return chain;
}

// ---- the last moment ----

function lastKeys(base: string): string[] {
  const all = Array.from({ length: marks?.length ?? 0 }, (_, i) => marks?.key?.(i));
  return all.filter((k): k is string => !!k?.startsWith(`${base}#`));
}
const ownLast = () => `${lastKey()}#${page}`;
function readLast(key: string): Record<string, Op> {
  try {
    const v: unknown = withPlanNames(JSON.parse(marks?.getItem(key) ?? '{}'));
    return v && typeof v === 'object' ? (v as Record<string, Op>) : {};
  } catch {
    return {};
  }
}
function writeLast(m: Record<string, Op>, key: string): boolean {
  try {
    if (Object.keys(m).length) marks?.setItem(key, JSON.stringify(m));
    else marks?.removeItem(key);
    return true;
  } catch {
    /* more than there is room for: what the journal has is what is offered */
    return false;
  }
}

/** The page is asked to close, or is going: what is not in the journal yet is kept where that takes no time. */
export function journalLeaving(): void {
  // Someone signs out, or the page starts again by itself: nothing of it is to stay, or all of it is written already.
  if (!bypassUnload) {
    const kept = readLast(ownLast());
    const late = [...writing, ...pending].filter(([, o]) => o.entry);
    for (const [slot, o] of late) kept[slot] = o;
    if (late.length && !writeLast(kept, ownLast())) {
      // The words before what only says whose a save was.
      for (const [slot, o] of late)
        if (o.entry && 'sent' in o.entry) kept[slot] = { ...o, entry: { ...o.entry, sent: undefined } };
      writeLast(kept, ownLast());
    }
  }
  void journalFlushNow();
}

/** Takes what `journalLeaving` kept into the journal, unless something newer of that page is there. */
function takeLast(): void {
  const kept = lastKeys(lastKey())
    .flatMap((k) => Object.entries(readLast(k)))
    .filter(([slot]) => !pending.has(slot) && !writing.has(slot));
  for (const [slot, o] of kept)
    if (o?.entry && typeof o.key === 'string' && typeof o.page === 'string') pending.set(slot, o);
}

function queue(slot: string, op: Op): void {
  pending.set(slot, op);
  clearTimeout(timer);
  since ??= Date.now();
  timer = setTimeout(
    () => {
      timer = undefined;
      void enqueueCommit();
    },
    Math.max(0, Math.min(DEBOUNCE_MS, since + AT_LATEST_MS - Date.now())),
  );
}

// ---- which page loads are still open ----

/**
 * A page holds a lock of its own name from its first draft until it is gone, however it goes. So another tab knows that a
 * draft is being worked on, and does not offer it as one left behind.
 */
const LOCK = 'ordo-page-';
let held = false;
function holdPage(): void {
  if (held) return;
  held = true;
  // Not there on a page without https: then every draft counts as left behind.
  void Promise.resolve(
    navigator.locks?.request(`${LOCK}${page}`, () => new Promise<void>(() => undefined)),
  ).catch(() => undefined);
}
const openPages = async (): Promise<Set<string>> => (await pagesKnown()) ?? new Set();
/** Undefined: this browser does not tell (no https, or no Web Locks). */
async function pagesKnown(): Promise<Set<string> | undefined> {
  const all = await Promise.resolve(navigator.locks?.query()).catch(() => undefined);
  return (
    all &&
    new Set((all.held ?? []).flatMap((l) => (l.name?.startsWith(LOCK) ? [l.name.slice(LOCK.length)] : [])))
  );
}
/** Whether the page that wrote it is gone for certain. False where that cannot be told: another tab may be at work on it. */
export async function surelyLeft(d: StoredDraft): Promise<boolean> {
  const open = await pagesKnown();
  return !!open && !!d.entry.page && !open.has(d.entry.page);
}
/** The page before a reload lets go of its lock in its own time. */
const LET_GO_MS = 400;

/** The drafts nobody works on: those of page loads that are gone, and this page's own. */
export async function journalLeftBehind(): Promise<StoredDraft[]> {
  const all = await journalReadAll();
  const elsewhere = (d: StoredDraft, open: Set<string>) =>
    !!d.entry.page && d.entry.page !== page && open.has(d.entry.page);
  let open = await openPages();
  if (all.some((d) => elsewhere(d, open))) {
    await new Promise((r) => setTimeout(r, LET_GO_MS));
    open = await openPages();
  }
  return all.filter((d) => !elsewhere(d, open));
}

/** This page load, as other tabs know it by its drafts. */
export const pageNow = (): string => page;
/** The drafts of tabs that are open, except of `answered`: they said themselves what is unsaved there. */
export async function journalOfSilentTabs(answered: ReadonlySet<string>): Promise<StoredDraft[]> {
  const open = await openPages();
  const theirs = (d: StoredDraft) =>
    !!d.entry.page && d.entry.page !== page && open.has(d.entry.page) && !answered.has(d.entry.page);
  return (await journalReadAll()).filter(theirs);
}

function mark(slot: string, at: number): void {
  if (!marks) return;
  const m = readMarks();
  m[slot] = at;
  writeMarks(m);
}

/** Schedule a debounced write of one unsaved draft entry to IndexedDB. */
export function journalPut(key: string, entry: JournalEntry): void {
  const slot = `${key}#${page}`;
  // A draft written in the same millisecond as its key's removal is newer than the removal: keep it.
  const at = marks ? readMarks()[slot] : undefined;
  if (at !== undefined && entry.updatedAt <= at) mark(slot, entry.updatedAt - 1);
  mine.add(key);
  holdPage();
  queue(slot, { key, page, entry: author ? { ...entry, by: author } : entry });
}

/** Remove this page's entry (after Save or Discard). One another page wrote stays: nobody answered for it here. */
export function journalRemove(key: string): void {
  if (!mine.delete(key)) return;
  const slot = `${key}#${page}`;
  mark(slot, Date.now());
  queue(slot, { key, page, entry: null });
}

/** Remove an entry `journalReadAll` gave: restored, discarded, or already on the hub. */
export function journalDrop({ key, entry }: StoredDraft): void {
  const by = entry.page ?? OLD_BUILD;
  const slot = `${plainKey(key, by)}#${by}`;
  // Written again by this page since: that is the newer one.
  if (pending.get(slot)?.entry) return;
  mark(slot, entry.updatedAt);
  queue(slot, { key: plainKey(key, by), page: by, entry: null, upTo: entry.updatedAt });
}

/** The key this page knows it by, when this page load wrote it. */
export const ownKey = (d: StoredDraft): string | undefined =>
  d.entry.page === page ? plainKey(d.key, page) : undefined;

const plainKey = (key: string, by: string) => (key.endsWith(`#${by}`) ? key.slice(0, -by.length - 1) : key);

/** Immediately flush all queued journal writes (before reload, visibility hidden, or test assertions). */
export function journalFlushNow(): Promise<void> {
  clearTimeout(timer);
  timer = undefined;
  return enqueueCommit();
}

/** Read all persisted journal entries currently stored in IndexedDB. */
export async function journalReadAll(): Promise<StoredDraft[]> {
  takeLast();
  await journalFlushNow();
  const removedAt = readMarks();
  const out: StoredDraft[] = [];
  for (const key of await readIndex().catch(() => [])) {
    try {
      const entry = await store.get<StoredDraft['entry'] | null>(key);
      if (entry && typeof entry === 'object' && 'kind' in entry) {
        const by = entry.page ?? OLD_BUILD;
        // An older build's mark has the plain key.
        const at = removedAt[`${plainKey(key, by)}#${by}`] ?? (entry.page ? undefined : removedAt[key]);
        // Removed (saved or discarded) after this entry was written, before the removal reached IndexedDB.
        if (at !== undefined && entry.updatedAt <= at) journalDrop({ key, entry });
        else out.push({ key, entry });
      }
    } catch {
      /* ignore corrupt or unavailable entry */
    }
  }
  return out;
}

/** Wipe every entry from the IndexedDB draft journal (signing out). */
export async function journalClearAll(): Promise<void> {
  clearTimeout(timer);
  timer = undefined;
  pending.clear();
  mine.clear();
  forgetLastWords(scope);
  chain = chain.then(async () => {
    try {
      await oneAtATime(async () => {
        const oldKeys = await readIndex();
        await store.set(INDEX_KEY, []);
        await store.set(OWNERS_KEY, {});
        for (const k of oldKeys) await store.set(k, null);
      });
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
  window.addEventListener('pagehide', journalLeaving);
}
