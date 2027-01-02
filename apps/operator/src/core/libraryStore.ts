import {
  DEFAULT_AUDIO,
  DEFAULT_GENERAL,
  DEFAULT_KEYMAP,
  DEFAULT_LOOKS,
  DEFAULT_SURFACES,
  upgradeStoredSurfaces,
} from '@ordo/domain';
import { NO_ANSWER } from '@ordo/client';
import type {
  AccessMap,
  LibraryDelta,
  LibrarySnapshot,
  LibrarySnapshotDelta,
  Settings,
} from '@ordo/protocol';
import { ACCESS_KINDS, applyLibraryDelta, fromSnapshot, type LibraryData } from '../lib/libraryData.ts';
import { LIB_KEYS, type LibKey, type LibOp, type LibPatch } from './protocol.ts';

export const EMPTY_SETTINGS: Settings = {
  general: DEFAULT_GENERAL,
  looks: DEFAULT_LOOKS,
  outputs: [],
  audio: DEFAULT_AUDIO,
  keymap: DEFAULT_KEYMAP,
  surfaces: DEFAULT_SURFACES,
};

export function emptyLibrary(): LibraryData {
  return {
    seq: 0,
    presentations: [],
    playlists: [],
    media: [],
    fonts: [],
    themes: [],
    folders: [],
    playlistFolders: [],
    settings: EMPTY_SETTINGS,
    jobs: {},
  };
}

/** Fill missing settings keys with defaults so the UI never sees undefined documents. */
export function withDefaults(s: Partial<Settings> | undefined): Settings {
  return {
    general: { ...DEFAULT_GENERAL, ...(s?.general ?? {}) },
    looks: s?.looks?.length ? s.looks : DEFAULT_LOOKS,
    outputs: s?.outputs ?? [],
    audio: { ...DEFAULT_AUDIO, ...(s?.audio ?? {}) },
    keymap: s?.keymap && Object.keys(s.keymap).length ? s.keymap : DEFAULT_KEYMAP,
    // A copy cached before MIDI became opt-in reads as the hub reads it (`upgradeStoredSurfaces`).
    surfaces: {
      ...DEFAULT_SURFACES,
      ...((upgradeStoredSurfaces(s?.surfaces) as Settings['surfaces']) ?? {}),
    },
    // Off unless the hub says on (an older hub sends no `phones`).
    phones: { enabled: s?.phones?.enabled === true },
    // The same for generated backgrounds, which move once they are on unless the venue asked for stills.
    motion: { enabled: s?.motion?.enabled === true, moving: s?.motion?.moving !== false },
    // Off unless the hub says on, like `phones`.
    guests: { enabled: s?.guests?.enabled === true },
    // An older hub keeps every new deck private, whatever it is.
    newItems: s?.newItems ?? { templates: 'mine', decks: 'mine' },
    music: s?.music ?? [],
    serviceParts: s?.serviceParts,
    ...(s?.rooms && s.rooms.length > 1 ? { rooms: s.rooms } : {}),
  };
}

/** Apply one local write to library data (shared by the worker store and the main read model). */
export function applyLibOp(d: LibraryData, op: LibOp): LibraryData {
  switch (op.k) {
    case 'upsert': {
      const list = d[op.key] as { id: string }[];
      const i = list.findIndex((x) => x.id === op.entity.id);
      const out = i < 0 ? [...list, op.entity] : list.map((x, k) => (k === i ? op.entity : x));
      return { ...d, [op.key]: out };
    }
    case 'remove':
      return { ...d, [op.key]: (d[op.key] as { id: string }[]).filter((x) => x.id !== op.id) };
    case 'settings':
      return { ...d, settings: { ...d.settings, [op.key]: op.value } };
  }
}

/** Apply a posted patch to library data (main read model). Untouched entities keep their identity. */
export function applyLibPatch(d: LibraryData, p: LibPatch): LibraryData {
  let out: LibraryData = { ...d };
  for (const key of LIB_KEYS) {
    const ups = p.upsert?.[key];
    const rem = p.remove?.[key];
    if (!ups?.length && !rem?.length) continue;
    let list = (out[key] as { id: string }[]).slice();
    if (rem?.length) {
      const gone = new Set(rem);
      list = list.filter((x) => !gone.has(x.id));
    }
    if (ups?.length) {
      const idx = new Map(list.map((x, i) => [x.id, i]));
      for (const e of ups) {
        const i = idx.get(e.id);
        if (i === undefined) {
          idx.set(e.id, list.length);
          list.push(e);
        } else list[i] = e;
      }
    }
    out = { ...out, [key]: list };
  }
  if (p.access === null) delete out.access;
  else if (p.access) out.access = patchAccess(out.access, p.access);
  if (p.settings) out.settings = p.settings;
  if (p.jobs) out.jobs = p.jobs;
  if (p.seq !== undefined) out.seq = p.seq;
  return out;
}

/**
 * The changes between two versions of the library, by reference identity: `applyLibraryDelta` and
 * `applyLibOp` keep untouched entities, so only changed ones are posted.
 */
export function diffLibrary(a: LibraryData, b: LibraryData): LibPatch | null {
  const p: LibPatch = {};
  let any = false;
  for (const key of LIB_KEYS) {
    const la = a[key] as { id: string }[];
    const lb = b[key] as { id: string }[];
    if (la === lb) continue;
    const before = new Map(la.map((x) => [x.id, x]));
    const ups: { id: string }[] = [];
    for (const e of lb) {
      if (before.get(e.id) !== e) ups.push(e);
      before.delete(e.id);
    }
    if (ups.length) {
      p.upsert = { ...p.upsert, [key]: ups };
      any = true;
    }
    if (before.size) {
      p.remove = { ...p.remove, [key]: [...before.keys()] };
      any = true;
    }
  }
  const access = b.access ? diffAccess(a.access, b.access) : a.access && null;
  if (access !== undefined) {
    p.access = access;
    any = true;
  }
  if (a.settings !== b.settings) {
    p.settings = b.settings;
    any = true;
  }
  if (a.jobs !== b.jobs) {
    p.jobs = b.jobs;
    any = true;
  }
  if (a.seq !== b.seq) {
    p.seq = b.seq;
    any = true;
  }
  return any ? p : null;
}

type AccessPatch = NonNullable<LibPatch['access']>;

function patchAccess(a: AccessMap | undefined, p: AccessPatch): AccessMap {
  const out: AccessMap = { presentations: {}, folders: {}, media: {}, ...a };
  for (const kind of ACCESS_KINDS) {
    const changed = p[kind];
    if (!changed) continue;
    const next = { ...out[kind] };
    for (const [id, v] of Object.entries(changed)) {
      if (v) next[id] = v;
      else delete next[id];
    }
    out[kind] = next;
  }
  return out;
}

function diffAccess(a: AccessMap | undefined, b: AccessMap): AccessPatch | undefined {
  if (a === b) return undefined;
  const out: AccessPatch = {};
  let any = !a;
  for (const kind of ACCESS_KINDS) {
    const before = a?.[kind] ?? {};
    const changed: NonNullable<AccessPatch[typeof kind]> = {};
    for (const [id, v] of Object.entries(b[kind])) if (before[id] !== v) changed[id] = v;
    for (const id of Object.keys(before)) if (!(id in b[kind])) changed[id] = null;
    if (Object.keys(changed).length) {
      out[kind] = changed;
      any = true;
    }
  }
  return any ? out : undefined;
}

export type LibraryStoreDeps = {
  fetchSnapshot(): Promise<LibrarySnapshot>;
  /** What changed after `since`, or the whole library where the hub cannot say (`GET /library/snapshot?since=`). */
  fetchChanges?(since: number, signal: AbortSignal): Promise<LibrarySnapshotDelta | LibrarySnapshot>;
  fetchSettings(): Promise<Settings>;
  cacheGet(): Promise<LibraryData | undefined>;
  cacheSet(d: LibraryData): Promise<void>;
  /** Whether outputs the hub names without their token, to one who may only prepare, keep the one known here. */
  keepsTokens?(): boolean;
  /** Called (coalesced by the caller) whenever the data changed. */
  onChange(): void;
  setTimer?: (fn: () => void, ms: number) => unknown;
  clearTimer?: (t: unknown) => void;
};

/** What stands between this page and the hub can answer in its place: a sign-in page of the network, for one. */
function isHubs(a: LibrarySnapshot | LibrarySnapshotDelta): void {
  const ok = Number.isInteger(a?.seq) && Array.isArray('changes' in a ? a.changes : a.presentations);
  if (!ok) throw new Error(NO_ANSWER);
}

/**
 * The core worker's library: hub snapshot, `library.delta` updates, local writes from the UI, and the
 * IndexedDB copy used when the hub is unreachable at startup (design/15, design/17).
 */
export class LibraryStore {
  data: LibraryData = emptyLibrary();
  source: 'none' | 'cache' | 'hub' = 'none';
  error?: string;
  /** Why the last read of the whole library failed. */
  private failure?: unknown;
  /** Bumped on every change; the main thread's read model carries the same number. */
  rev = 0;
  private persistTimer?: unknown;
  private loading?: Promise<void>;
  /** The one read that follows the read in flight, for whoever asked while it was on its way. */
  private again?: Promise<void>;
  /** The deltas the socket brought while the snapshot in flight was on its way, in order. */
  private during?: LibraryDelta['changes'][];
  /**
   * Local writes applied before any copy loaded (the 1.5 s after a core restart): the cached copy, when it
   * arrives, goes underneath them instead of replacing them (review item 26).
   */
  private early: LibOp[] = [];
  /** The tokens of the outputs, as last seen here. */
  private tokens = new Map<string, string>();

  private deps: LibraryStoreDeps;
  constructor(deps: LibraryStoreDeps) {
    this.deps = deps;
  }

  async loadCached(): Promise<boolean> {
    try {
      const cached = await this.deps.cacheGet();
      if (cached) this.learnTokens(cached);
      if (cached && this.source === 'none') {
        let data: LibraryData = {
          ...cached,
          // Not in a copy from before there were folders of playlists.
          playlistFolders: cached.playlistFolders ?? [],
          settings: withDefaults(cached.settings),
          jobs: {},
        };
        for (const op of this.early) data = applyLibOp(data, op);
        this.early = [];
        this.set(data, 'cache');
        return true;
      }
    } catch {
      /* IndexedDB unavailable */
    }
    return false;
  }

  /** Seed the library directly from a local GuestBackend snapshot without calling the hub. */
  seedLocal(snap: LibrarySnapshot): void {
    const data: LibraryData = {
      ...snap,
      playlistFolders: snap.playlistFolders ?? [],
      settings: withDefaults(snap.settings),
      jobs: {},
    };
    this.early = [];
    this.set(data, 'hub');
  }

  /**
   * Fetch the hub snapshot. Falls back to the cached copy when the hub cannot be reached. A load asked for while
   * one is on its way runs once more after it, however many ask meanwhile: the read in flight may have left
   * before what the caller knows of (the socket's welcome after a start: a change between that read and the
   * socket's subscription comes in no delta).
   */
  load(): Promise<void> {
    if (this.loading) {
      this.again ??= this.loading.then(() => {
        this.again = undefined;
        return this.load();
      });
      return this.again;
    }
    this.loading = (async () => {
      this.during = [];
      try {
        const snap = await this.deps.fetchSnapshot();
        isHubs(snap);
        let data = fromSnapshot(snap);
        data.settings = withDefaults(snap.settings);
        // Waits for the copy's tokens: deltas that come meanwhile go on top below, with the others.
        await this.tokensFromCopy(data);
        data.jobs = this.data.jobs;
        // The hub read its snapshot when the request arrived: what the socket brought since is newer, and goes on
        // top of it again (a delta carries whole entities, deletions and settings by value, so one the snapshot
        // already holds changes nothing).
        let refetchSettings = false;
        for (const changes of this.during) {
          const r = applyLibraryDelta(data, changes);
          data = r.data;
          refetchSettings ||= r.refetchSettings;
        }
        data.settings = withDefaults(data.settings);
        this.error = undefined;
        this.failure = undefined;
        // The hub's snapshot follows the API calls behind any early local write: it already holds them.
        this.early = [];
        this.set(data, 'hub');
        this.persist();
        if (refetchSettings) void this.refetchSettings();
      } catch (e) {
        this.error = e instanceof Error ? e.message : String(e);
        this.failure = e;
        if (this.source === 'none') await this.loadCached();
        this.deps.onChange();
      } finally {
        this.during = undefined;
        this.loading = undefined;
      }
    })();
    return this.loading;
  }

  /**
   * What changed at the hub since the last read, asked for while no socket brings it (`ChangesPoll`), and taken as the
   * deltas that the socket would have brought. `again`: something changed here meanwhile (a save that came back), and the
   * answer may be older than that.
   */
  async catchUp(signal: AbortSignal): Promise<'taken' | 'again'> {
    // Nothing of this hub's yet to add the changes to, or the whole library is on its way.
    if (this.source !== 'hub' || this.loading || !this.deps.fetchChanges) {
      await (this.loading ?? this.load());
      if (this.failure) throw this.failure;
      return 'taken';
    }
    const at = this.rev;
    const a = await this.deps.fetchChanges(this.data.seq, signal);
    isHubs(a);
    if (signal.aborted || this.loading || this.rev !== at) return 'again';
    if (!('changes' in a)) {
      const data = { ...fromSnapshot(a), settings: withDefaults(a.settings), jobs: this.data.jobs };
      this.set(data, 'hub');
      this.persist();
      return 'taken';
    }
    if (a.changes.length) this.applyDelta({ t: 'library.delta', v: 1, changes: a.changes });
    if (a.seq !== this.data.seq) this.set({ ...this.data, seq: a.seq }, this.source);
    return 'taken';
  }

  applyDelta(d: LibraryDelta): void {
    this.during?.push(d.changes);
    const r = applyLibraryDelta(this.data, d.changes);
    if (r.data !== this.data) {
      r.data.settings = withDefaults(r.data.settings);
      this.set(r.data, this.source);
      this.persist();
    }
    if (r.refetchSettings) void this.refetchSettings();
  }

  async refetchSettings(): Promise<void> {
    try {
      const s = await this.deps.fetchSettings();
      this.set({ ...this.data, settings: withDefaults(s) }, this.source);
      this.persist();
    } catch {
      /* edit role cannot read settings; snapshot has them */
    }
  }

  applyOp(op: LibOp): void {
    if (this.source === 'none' && this.early.length < 100) this.early.push(op);
    this.set(applyLibOp(this.data, op), this.source);
    this.persist();
  }

  get settings(): Settings {
    return this.data.settings;
  }

  list<K extends LibKey>(key: K): LibraryData[K] {
    return this.data[key];
  }

  private learnTokens(d: LibraryData): void {
    for (const o of d.settings?.outputs ?? []) if (o.token) this.tokens.set(o.id, o.token);
  }
  /** The hub can be faster than the copy, which is written over next. A browser that does not answer holds up nothing. */
  private async tokensFromCopy(d: LibraryData): Promise<void> {
    if (!this.deps.keepsTokens?.() || d.settings.outputs.every((o) => o.token || this.tokens.has(o.id)))
      return;
    const read = this.deps.cacheGet().then(
      (c) => c && this.learnTokens(c),
      () => undefined,
    );
    await Promise.race([read, new Promise((r) => setTimeout(r, 1500))]);
  }
  private withTokens(d: LibraryData): LibraryData {
    this.learnTokens(d);
    if (!this.deps.keepsTokens?.()) return d;
    if (d.settings.outputs.every((o) => o.token || !this.tokens.has(o.id))) return d;
    const outputs = d.settings.outputs.map((o) => (o.token ? o : { ...o, token: this.tokens.get(o.id) }));
    return { ...d, settings: { ...d.settings, outputs } };
  }

  private set(data: LibraryData, source: LibraryStore['source']): void {
    this.data = this.withTokens(data);
    this.source = source;
    this.rev++;
    this.deps.onChange();
  }

  /** Write the copy again: what `cacheSet` allows has changed. */
  save(): void {
    this.persist();
  }

  /** Write the copy now. False: it is not the hub's, or it could not be written. */
  async write(): Promise<boolean> {
    if (this.source !== 'hub') return false;
    await this.deps.cacheSet({ ...this.data, jobs: {} });
    return true;
  }

  private persist(): void {
    const clear = this.deps.clearTimer ?? ((t: unknown) => clearTimeout(t as ReturnType<typeof setTimeout>));
    const set = this.deps.setTimer ?? ((fn: () => void, ms: number) => setTimeout(fn, ms));
    if (this.persistTimer !== undefined) clear(this.persistTimer);
    this.persistTimer = set(() => {
      this.persistTimer = undefined;
      if (this.source !== 'hub') return;
      void this.deps.cacheSet({ ...this.data, jobs: {} }).catch(() => undefined);
    }, 1000);
  }
}
