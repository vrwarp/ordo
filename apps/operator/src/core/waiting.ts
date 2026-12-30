import type { JsonStore } from '@ordo/cache';
import {
  addFixes,
  fixedDeck,
  fixedPlaylist,
  type Font,
  LiveFixes,
  type Media,
  newId,
  type Playlist,
  type Presentation,
  type ResolvedPlaylist,
} from '@ordo/domain';
import type { Clash } from './clash.ts';
import type { HeldService, LeftOutTexts } from '@ordo/protocol';
import type { LibraryData } from '../lib/libraryData.ts';

/*
 * What was done here while the hub was away, and that it has not got yet (design/42 §2): the changes live fixes made, and
 * the services that ended. The core worker is the only one to write it. It is a list for the hub, not a second library: no
 * versions, no history, no rights. Everything in Booth reads the hub's copy with this on top (`withWaiting`).
 */

/** What the hub has taken stays this long: a mistake found on Wednesday still has its copy here (design/42 Q4). */
export const KEEP_SENT_MS = 14 * 24 * 3600_000;

type Common = {
  /** Sent twice, taken once. */
  id: string;
  at: number;
  /** `left-out`: the hub has kept what somebody else made of it; whoever runs Booth decides (`left`). */
  state: 'waiting' | 'confirmed' | 'left-out';
  /** Theirs was kept where both changed the same: the summary says so. */
  let?: boolean;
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
/** A service that ended here, for the hub's list of them. What it showed goes once the hub has it. */
export type RecordChange = Common & {
  kind: 'record';
  title: string;
  record: Omit<HeldService, 'copy'> & { copy?: ResolvedPlaylist };
  room?: string;
};
type Entities = { presentation: Presentation; playlist: Playlist; media: Media; font: Font };
export type SavedWhat = keyof Entities;
/** A deck, playlist, media item or font as it was saved here. */
export type SavedHere = { [K in SavedWhat]: { what: K; entity: Entities[K] } }[SavedWhat];
/** The hub's copy it was made from; none: it was made here. */
type WithBase = {
  [K in SavedWhat]: {
    what: K;
    entity: Entities[K];
    base?: Entities[K];
    /**
     * The save that went to another laptop in a file, when there is a later one here (step 6): the other may send it, so the
     * hub is given that one first, and this one as made from it.
     */
    given?: { id: string; entity: Entities[K] };
  };
}[SavedWhat];
/**
 * What a save made here (step 5): one for each deck, playlist and media item. What is in `entity` and `base` belongs to the
 * id: another content is another change.
 */
export type SaveChange = Common & {
  kind: 'save';
  title: string;
  /** Why the hub has not taken it (`left-out`), and in words where both changed something. */
  why?: 'changed' | 'gone' | 'refused';
  said?: string[];
  /** Where theirs stayed (`changed`), one for each place still to be looked at. */
  clashes?: Clash[];
  /** It is in a file that another laptop may have opened. */
  out?: boolean;
} & WithBase;
/** What a save that takes the place of this one has to know of it. */
const givenOf = (w: SaveChange | undefined) =>
  w?.given ? { given: w.given } : w?.out ? { given: { id: w.id, entity: w.entity } } : {};
export type Waiting = FixesChange | EndedChange | RecordChange | SaveChange;

const LIST = { presentation: 'presentations', playlist: 'playlists', media: 'media', font: 'fonts' } as const;
export const listOf = (what: SavedWhat) => LIST[what];
const titleOfSaved = (s: SavedHere): string =>
  s.what === 'presentation' ? s.entity.title : s.what === 'font' ? s.entity.family : s.entity.name;
/** A font that came in a PowerPoint: it belongs to that deck, and nobody has to hear of it. */
const inDeck = (w: Waiting): boolean => isSave(w) && w.what === 'font' && !!w.entity.scope;
export const isSave = (w: Waiting): w is SaveChange => w.kind === 'save';
/** The save of this that still has to go to the hub. */
export const openSave = (list: readonly Waiting[], what: SavedWhat, id: string): SaveChange | undefined =>
  list.find(
    (w): w is SaveChange => isSave(w) && w.state === 'waiting' && w.what === what && w.entity.id === id,
  );

/** What the page shows of it. */
export type WaitingItem = Pick<Waiting, 'id' | 'at' | 'state' | 'kind' | 'title'> & {
  left?: LeftOutTexts[];
  /** Of a save: which one, whether the hub has it at all, and why it was left out. */
  what?: SavedWhat;
  of?: string;
  isNew?: boolean;
  why?: SaveChange['why'];
  said?: string[];
  clashes?: Clash[];
  /** Somebody looked at it and kept the hub's. */
  let?: boolean;
};
export const forPage = (list: readonly Waiting[]): WaitingItem[] =>
  list
    .filter((w) => !inDeck(w))
    .map((w) => ({
      id: w.id,
      at: w.at,
      state: w.state,
      kind: w.kind,
      title: w.title,
      ...(w.kind === 'fixes' && w.left ? { left: w.left } : {}),
      ...(isSave(w)
        ? { what: w.what, of: w.entity.id, isNew: !w.base, ...(w.why ? { why: w.why, said: w.said } : {}) }
        : {}),
      ...(isSave(w) && w.clashes ? { clashes: w.clashes } : {}),
      ...(w.let ? { let: true } : {}),
    }));

/**
 * The list with something saved here. A newer save takes the place of the one before; the live fixes that waited for the
 * deck or playlist are in it, because the page showed them. `hubs`: the hub's copy.
 */
export function addedSave(
  list: readonly Waiting[],
  s: SavedHere,
  hubs: Entities[SavedWhat] | undefined,
  at: number,
  id: () => string = newId,
): Waiting[] {
  const was = openSave(list, s.what, s.entity.id);
  const base = was ? was.base : hubs;
  const inIt = (w: Waiting) =>
    w === was ||
    (w.kind === 'fixes' &&
      w.state === 'waiting' &&
      (s.what === 'presentation'
        ? w.fixes.decks[0]?.id === s.entity.id
        : s.what === 'playlist' && w.fixes.playlist?.id === s.entity.id));
  return [
    ...list.filter((w) => !inIt(w)),
    {
      id: id(),
      at,
      state: 'waiting',
      kind: 'save',
      title: titleOfSaved(s),
      ...s,
      ...(base ? { base } : {}),
      ...givenOf(was),
    } as SaveChange,
  ];
}

/** The fixes of a service, put into what waits here of the same deck or playlist; `rest`: those for the hub's own copy. */
function intoSaves(
  list: readonly Waiting[],
  fixes: LiveFixes,
  at: number,
  id: () => string,
): { list: readonly Waiting[]; rest: LiveFixes } {
  const { playlist, ...rest } = fixes;
  let out = list;
  const put = <T extends Presentation | Playlist>(what: SavedWhat, of: string, fn: (x: T) => T): boolean => {
    const w = openSave(out, what, of);
    if (!w) return false;
    const was = w.entity as T;
    const entity = fn(was);
    if (entity !== was)
      out = out.map((x) =>
        x === w
          ? ({
              ...w,
              ...givenOf(w),
              out: undefined,
              id: id(),
              at,
              entity: { ...entity, rev: was.rev + 1 },
            } as SaveChange)
          : x,
      );
    return true;
  };
  const decks = fixes.decks.filter(
    (d) => !put<Presentation>('presentation', d.id, (p) => fixedDeck(p, [{ decks: [d] }])),
  );
  const taken =
    playlist && put<Playlist>('playlist', playlist.id, (p) => fixedPlaylist(p, [{ decks: [], playlist }]));
  return { list: out, rest: { ...rest, decks, ...(playlist && !taken ? { playlist } : {}) } };
}

/** The list with the fixes of a service that ended (`addFixes`): one entry for each deck and each playlist. */
export function addedFixes(
  before: readonly Waiting[],
  all: LiveFixes,
  titleOf: (kind: 'deck' | 'playlist', id: string) => string,
  at: number,
  id: () => string = newId,
): Waiting[] {
  const { list, rest: fixes } = intoSaves(before, all, at, id);
  if (!fixes.decks.length && !fixes.playlist) return [...list];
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

function withSaves(d: LibraryData, list: readonly Waiting[]): LibraryData {
  const out: Partial<Record<SavedWhat, Map<string, { id: string }>>> = {};
  for (const w of list)
    if (isSave(w) && w.state === 'waiting') {
      out[w.what] ??= new Map();
      out[w.what]!.set(w.entity.id, w.entity);
    }
  const on = <T extends { id: string }>(l: T[], what: SavedWhat): T[] => {
    const ours = out[what] as Map<string, T> | undefined;
    if (!ours) return l;
    const has = new Set(l.map((x) => x.id));
    return [...l.map((x) => ours.get(x.id) ?? x), ...[...ours.values()].filter((x) => !has.has(x.id))];
  };
  if (!Object.keys(out).length) return d;
  return {
    ...d,
    presentations: on(d.presentations, 'presentation'),
    playlists: on(d.playlists, 'playlist'),
    media: on(d.media, 'media'),
    fonts: on(d.fonts, 'font'),
  };
}

/** The library as it is here: the hub's copy, with what waits for the hub on top. The same object when nothing does. */
export function withWaiting(hubs: LibraryData, list: readonly Waiting[]): LibraryData {
  const d = withSaves(hubs, list);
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

export type Kept = Pick<JsonStore, 'get' | 'set' | 'delete'>;

/**
 * The list, in IndexedDB. A change is in force here at once, and written on top of what is stored by then: another tab of
 * Booth on this computer has a core of its own and may have written meanwhile.
 */
export class WaitingList {
  list: readonly Waiting[] = [];
  /** It could not be written: said, because it is somebody's work. */
  failed = false;
  private store: Kept;
  private key: string;
  private onChange: () => void;
  private now: () => number;
  private channel?: BroadcastChannel;
  private queue: Promise<void> = Promise.resolve();
  private behind = 0;

  constructor(store: Kept, key: string, onChange: () => void, now: () => number = Date.now) {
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
        await this.write(next);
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

  /** The decks, playlists and media of the saves, by change: each stored once, apart from the list. */
  private bodies = new Map<string, WithBase>();
  private bodyKey = (id: string) => `${this.key}:${id}`;

  private async read(): Promise<readonly Waiting[]> {
    const l = await this.store.get<Waiting[]>(this.key);
    const from = this.now() - KEEP_SENT_MS;
    const out: Waiting[] = [];
    for (const w of Array.isArray(l) ? l : []) {
      if (!w || (w.state === 'confirmed' && w.at <= from)) {
        if (w?.kind === 'save') void this.store.delete(this.bodyKey(w.id)).catch(() => undefined);
        continue;
      }
      if (!isSave(w)) {
        out.push(w);
        continue;
      }
      const body = this.bodies.get(w.id) ?? (await this.store.get<WithBase>(this.bodyKey(w.id)));
      if (!body?.entity) continue;
      this.bodies.set(w.id, body);
      out.push({ ...w, ...body } as SaveChange);
    }
    return out;
  }

  private async write(list: readonly Waiting[]): Promise<void> {
    const light: unknown[] = [];
    for (const w of list) {
      if (!isSave(w)) {
        light.push(w);
        continue;
      }
      const { entity, base, given, ...rest } = w;
      light.push(rest);
      if (this.bodies.has(w.id)) continue;
      const body = {
        what: w.what,
        entity,
        ...(base ? { base } : {}),
        ...(given ? { given } : {}),
      } as WithBase;
      await this.store.set(this.bodyKey(w.id), body);
      this.bodies.set(w.id, body);
    }
    await this.store.set(this.key, light);
    const now = new Set(list.map((w) => w.id));
    for (const id of [...this.bodies.keys()])
      if (!now.has(id)) {
        this.bodies.delete(id);
        await this.store.delete(this.bodyKey(id)).catch(() => undefined);
      }
  }

  private set(list: readonly Waiting[]): void {
    this.list = list;
    this.onChange();
  }
}
