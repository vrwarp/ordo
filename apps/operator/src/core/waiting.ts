import type { JsonStore } from '@ordo/cache';
import {
  addFixes,
  fixedDeck,
  fixedPlaylist,
  LiveFixes,
  newId,
  type Playlist,
  type Presentation,
} from '@ordo/domain';
import type { LeftOutTexts } from '@ordo/protocol';
import type { LibraryData } from '../lib/libraryData.ts';

/*
 * What was done here while the hub was away, and that it has not got yet (design/40 §2): the changes live fixes made, and
 * the services that ended. The core worker is the only one to write it. It is a list for the hub, not a second library: no
 * versions, no history, no rights. Everything in Booth reads the hub's copy with this on top (`withWaiting`).
 */

/** What the hub has taken stays this long: a mistake found on Wednesday still has its copy here (design/40 Q4). */
export const KEEP_SENT_MS = 14 * 24 * 3600_000;

type Common = {
  /** Sent twice, taken once. */
  id: string;
  at: number;
  /** `left-out`: the hub has kept what somebody else made of it; whoever runs Booth decides (`left`). */
  state: 'waiting' | 'confirmed' | 'left-out';
};
/** One deck's fixed words, or one playlist's skipped items, order and hidden slides. */
export type FixesChange = Common & {
  kind: 'fixes';
  fixes: LiveFixes;
  /** What people call it. */
  title: string;
  left?: LeftOutTexts[];
};
/** A service of the hub that this computer went on with and that ended here. `room`: where the hub has it. */
export type EndedChange = Common & {
  kind: 'ended';
  service: string;
  seq: number;
  title: string;
  room?: string;
};
export type Waiting = FixesChange | EndedChange;

/** What the page shows of it. */
export type WaitingItem = Pick<Waiting, 'id' | 'at' | 'state' | 'kind' | 'title'> & { left?: LeftOutTexts[] };
export const forPage = (list: readonly Waiting[]): WaitingItem[] =>
  list.map((w) => ({
    id: w.id,
    at: w.at,
    state: w.state,
    kind: w.kind,
    title: w.title,
    ...(w.kind === 'fixes' && w.left ? { left: w.left } : {}),
  }));

/** The list with the fixes of a service that ended (`addFixes`): one entry for each deck and each playlist. */
export function addedFixes(
  list: readonly Waiting[],
  fixes: LiveFixes,
  titleOf: (kind: 'deck' | 'playlist', id: string) => string,
  at: number,
  id: () => string = newId,
): Waiting[] {
  const isFixes = (w: Waiting): w is FixesChange => w.kind === 'fixes';
  const open = list.filter((w): w is FixesChange => isFixes(w) && w.state === 'waiting');
  const sent = list.filter((w): w is FixesChange => isFixes(w) && w.state !== 'waiting');
  const next = addFixes(
    open.map((w) => w.fixes),
    fixes,
    sent.map((w) => w.fixes),
  );
  const known = new Map(open.map((w) => [w.fixes, w]));
  return [
    ...list.filter((w) => !isFixes(w) || w.state !== 'waiting'),
    ...next.map((f): FixesChange => {
      const was = known.get(f);
      if (was) return was;
      const [deck] = f.decks;
      const title = deck ? titleOf('deck', deck.id) : titleOf('playlist', f.playlist?.id ?? '');
      // Another change than what may be on its way to the hub, so another id.
      return { id: id(), at, state: 'waiting', kind: 'fixes', fixes: f, title };
    }),
  ];
}

/** What the page's `localStorage` held of a version before the list was the core's. */
export function oldFixes(raw: unknown): LiveFixes[] {
  return (Array.isArray(raw) ? raw : []).flatMap((x) => {
    const r = LiveFixes.safeParse(x);
    return r.success ? [r.data] : [];
  });
}

type Entity = { id: string; rev: number };
const kept = new WeakMap<object, { by: readonly LiveFixes[]; out: Entity }>();
/** `fn` of an entity and the fixes for it, the same object for the same ones: what did not change is not posted again. */
function once<T extends Entity>(
  x: T,
  by: readonly LiveFixes[],
  fn: (x: T, by: readonly LiveFixes[]) => T,
): T {
  const k = kept.get(x);
  if (k && k.by.length === by.length && k.by.every((f, i) => f === by[i])) return k.out as T;
  const out = fn(x, by);
  kept.set(x, { by, out });
  return out;
}

/** The library as it is here: the hub's copy, with what waits for the hub on top. The same object when nothing does. */
export function withWaiting(d: LibraryData, list: readonly Waiting[]): LibraryData {
  const byDeck = new Map<string, LiveFixes[]>();
  const byPlaylist = new Map<string, LiveFixes[]>();
  const add = (m: Map<string, LiveFixes[]>, id: string, f: LiveFixes) => m.set(id, [...(m.get(id) ?? []), f]);
  for (const w of list) {
    if (w.kind !== 'fixes' || w.state === 'left-out') continue;
    for (const p of w.fixes.decks) add(byDeck, p.id, w.fixes);
    if (w.fixes.playlist) add(byPlaylist, w.fixes.playlist.id, w.fixes);
  }
  if (!byDeck.size && !byPlaylist.size) return d;
  // The hub has these: they count here until this copy has the version it made of them.
  const sent = new Set(list.flatMap((w) => (w.kind === 'fixes' && w.state === 'confirmed' ? [w.fixes] : [])));
  const open = (rev: number, all: readonly LiveFixes[], revOf: (f: LiveFixes) => number | undefined) =>
    all.filter((f) => !sent.has(f) || revOf(f) === rev);
  let any = false;
  const map = <T extends Entity>(
    l: T[],
    by: Map<string, LiveFixes[]>,
    revOf: (f: LiveFixes, id: string) => number | undefined,
    fn: (x: T, by: readonly LiveFixes[]) => T,
  ): T[] => {
    if (!by.size) return l;
    let changed = false;
    const out = l.map((x) => {
      const mine = open(x.rev, by.get(x.id) ?? [], (f) => revOf(f, x.id));
      const y = mine.length ? once(x, mine, fn) : x;
      if (y !== x) changed = true;
      return y;
    });
    any ||= changed;
    return changed ? out : l;
  };
  const presentations = map<Presentation>(
    d.presentations,
    byDeck,
    (f, id) => f.decks.find((x) => x.id === id)?.rev,
    fixedDeck,
  );
  const playlists = map<Playlist>(d.playlists, byPlaylist, (f) => f.playlist?.rev, fixedPlaylist);
  return any ? { ...d, presentations, playlists } : d;
}

/** Runs one at a time over every tab of this browser; at once where that cannot be had. */
const locked = <T>(fn: () => Promise<T>): Promise<T> => {
  const locks = (globalThis.navigator as Navigator | undefined)?.locks;
  return locks ? (locks.request('ordo-waiting', fn) as Promise<T>) : fn();
};

/**
 * The list, in IndexedDB. A change is in force here at once, and written on top of what is stored by then: another tab of
 * Booth on this computer has a core of its own and may have written meanwhile.
 */
export class WaitingList {
  list: readonly Waiting[] = [];
  /** It could not be written: said, because it is somebody's work. */
  failed = false;
  private store: JsonStore;
  private key: string;
  private onChange: () => void;
  private now: () => number;
  private channel?: BroadcastChannel;
  private queue: Promise<void> = Promise.resolve();
  private behind = 0;

  constructor(store: JsonStore, key: string, onChange: () => void, now: () => number = Date.now) {
    this.store = store;
    this.key = key;
    this.onChange = onChange;
    this.now = now;
    if (typeof BroadcastChannel === 'undefined') return;
    this.channel = new BroadcastChannel(`ordo-${key}`);
    this.channel.onmessage = () => void this.load();
    // Node: never what keeps a test's process alive.
    (this.channel as unknown as { unref?: () => void }).unref?.();
  }

  dispose(): void {
    this.channel?.close();
  }

  async load(): Promise<void> {
    await this.queue;
    try {
      this.set(await this.read());
    } catch {
      /* IndexedDB unavailable: the list is this session's */
    }
  }

  /** `fn` gives the list from the one before; it is asked twice, and `id()` answers the same both times. */
  update(fn: (list: readonly Waiting[], id: () => string) => readonly Waiting[]): Promise<void> {
    const ids: string[] = [];
    const run = (list: readonly Waiting[]) => {
      let i = 0;
      return fn(list, () => (ids[i++] ??= newId()));
    };
    this.set(run(this.list));
    this.behind++;
    this.queue = this.queue.then(() =>
      locked(async () => {
        const next = run(await this.read());
        await this.store.set(this.key, next);
        this.failed = false;
        this.channel?.postMessage(1);
        if (this.behind === 1) this.set(next);
      })
        .catch(() => {
          this.failed = true;
          this.onChange();
        })
        .finally(() => {
          this.behind--;
        }),
    );
    return this.queue;
  }

  private async read(): Promise<readonly Waiting[]> {
    const l = await this.store.get<Waiting[]>(this.key);
    const from = this.now() - KEEP_SENT_MS;
    return Array.isArray(l) ? l.filter((w) => w && (w.state !== 'confirmed' || w.at > from)) : [];
  }

  private set(list: readonly Waiting[]): void {
    this.list = list;
    this.onChange();
  }
}
