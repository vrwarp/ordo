import { BandStore } from './bandstore.ts';
import { pinnedRevs, Services } from './services.ts';
import { Places } from './places.ts';
import { randomBytes } from 'node:crypto';
import {
  AudioSettings,
  DEFAULT_AUDIO,
  DEFAULT_GENERAL,
  DEFAULT_GUESTS,
  DEFAULT_KEYMAP,
  DEFAULT_LOOKS,
  DEFAULT_MOTION,
  DEFAULT_PHONES,
  DEFAULT_SURFACES,
  DEFAULT_THEME,
  Font,
  FontStandIn,
  forRoom,
  fromRoom,
  GeneralSettings,
  GuestSettings,
  isRoomSetting,
  KeyMap,
  Look,
  MAIN_ROOM,
  Media,
  newId,
  Output,
  MotionSettings,
  MusicPlaylists,
  PhoneSettings,
  Playlist,
  PRERENDER_LIMITS,
  Presentation,
  Room,
  settingId,
  settingIn,
  SurfaceSettings,
  Theme,
  upgradeStoredSurfaces,
  visibleFonts,
  unlooped,
} from '@ordo/domain';
import type {
  Folder,
  ItemAccess,
  LibraryKind,
  LibrarySnapshot,
  LibrarySnapshotDelta,
  OrdoApp,
  RevisionInfo,
  Settings,
  SettingsKey,
} from '@ordo/protocol';
import { z } from 'zod';
import { EMBEDDED_FONTS_ON } from '@ordo/pptx-scene/version.ts';
import { ACCESS_UNTOLD_SQL, type DB, markRooms, nowIso, writeTx } from './db.ts';
import { loopsMoved } from './loopsmove.ts';
import { badRequest, conflict, gone, HttpError, notFound } from './errors.ts';
import {
  type AccessNotice,
  AccessStore,
  accessOf,
  type Grants,
  levelOf,
  mayBooth,
  onlyLooks,
  withoutNotes,
  type Viewer,
} from './access.ts';
import { HEX64, RefIndex } from './collect.ts';
import { PrerenderIndex } from './prerenders.ts';
import { NAMED_MAX, SlideFileIndex } from './slidefiles.ts';
import { PlaylistFolders } from './playlistfolders.ts';
import { PlaylistHistory } from './playlisthistory.ts';
import { Pro7Memory } from './pro7Brought.ts';
import { SettingsHistory } from './settingshistory.ts';
import { RevisionSummaries } from './revisions.ts';
import { validate } from './validate.ts';

export type Change = {
  kind: LibraryKind;
  id: string;
  rev?: number;
  entity?: unknown;
  deleted?: boolean;
  /**
   * On a hub that checks access (design/34 §6), for a deck, folder, media item or job: what the item grants now (a
   * deleted one: what it granted) and, when that changed, what it granted before. Between the hub's processes only:
   * the socket hub chooses who hears of the change by them and never sends them on.
   */
  grants?: Grants;
  was?: Grants;
  /** Nothing about it changed but who may open it: whoever has it as before is not told. */
  accessOnly?: true;
};

/** How many library seqs of change history are kept for `snapshot({ since })`. */
export const LIBRARY_CHANGES_KEEP = 20_000;

export const FolderSchema = z.object({
  id: z.string().min(1).max(200),
  name: z.string().max(500),
  parentId: z.string().max(200).optional(),
});

export const SETTINGS_SCHEMAS: Record<SettingsKey, z.ZodType> = {
  general: GeneralSettings,
  looks: z.array(Look),
  outputs: z.array(Output),
  audio: AudioSettings,
  keymap: KeyMap,
  surfaces: SurfaceSettings,
  phones: PhoneSettings,
  motion: MotionSettings,
  music: MusicPlaylists,
  guests: GuestSettings,
};
export const SETTINGS_KEYS = Object.keys(SETTINGS_SCHEMAS) as SettingsKey[];

/**
 * Settings invariants (design/25), checked on every write of `key`. Returns the problems, empty when sound.
 * Exactly-one-audio-master is checked by the API (routes-settings.ts) with its own messages.
 */
export function settingsProblems(
  key: SettingsKey,
  next: Settings[SettingsKey],
  current: Pick<Settings, 'looks' | 'outputs'>,
): string[] {
  const out: string[] = [];
  const outputs = key === 'outputs' ? (next as Output[]) : current.outputs;
  const looks = key === 'looks' ? (next as Look[]) : current.looks;
  if (key === 'outputs') {
    const hosts = new Map<number, string>();
    for (const o of outputs) {
      if (o.kind === 'stage') continue;
      const other = hosts.get(o.hostIndex);
      if (other !== undefined) out.push(`"${o.name}" and "${other}" both use out${o.hostIndex}`);
      hosts.set(o.hostIndex, o.name);
    }
  }
  if (key === 'looks') {
    const ids = new Set<string>();
    for (const l of looks) {
      if (ids.has(l.id)) out.push(`look id ${l.id} is used twice`);
      ids.add(l.id);
    }
  }
  if (key === 'outputs' || key === 'looks') {
    const ids = new Set(looks.map((l) => l.id));
    for (const o of outputs)
      if (!ids.has(o.lookId)) out.push(`"${o.name}" uses look ${o.lookId}, which does not exist`);
  }
  return out;
}

/**
 * `settings.phones.enabled`, cached for a process (design/24 "Feature flags are settings"): read once, then
 * followed on the library's own settings change, so nothing reads it from the database per request or job.
 */
export function phonesSwitch(lib: Pick<Library, 'getSetting' | 'onChange'>): {
  enabled(): boolean;
  onChange(fn: (on: boolean) => void): void;
} {
  let on = lib.getSetting('phones')?.enabled === true;
  const listeners: ((on: boolean) => void)[] = [];
  lib.onChange((changes) => {
    if (!changes.some((c) => c.kind === 'settings' && c.id === 'phones')) return;
    const next = lib.getSetting('phones')?.enabled === true;
    if (next === on) return;
    on = next;
    for (const l of listeners) l(on);
  });
  return { enabled: () => on, onChange: (fn) => listeners.push(fn) };
}

export function newToken(): string {
  return randomBytes(32).toString('base64url');
}

/** Automatic saves of one person within this long are one revision in the history. */
const AUTO_FOLD_MS = 10 * 60_000;

export function defaultOutputs(): Output[] {
  const o = (name: string, hostIndex: number, lookId: string, extra: Partial<Output> = {}): Output => ({
    id: newId(),
    name,
    kind: 'output',
    hostIndex,
    lookId,
    enabled: true,
    audioMaster: false,
    token: newToken(),
    ...extra,
  });
  return [
    o('Audience 1', 1, 'look-main', { audioMaster: true }),
    o('Audience 2', 2, 'look-main'),
    o('Lobby', 3, 'look-lower-third'),
    o('Stream', 4, 'look-stream'),
    o('Stage', 0, 'look-stage', { kind: 'stage' }),
  ];
}

type Row = { id: string; rev: number; json: string; created_at: string; updated_at: string };

/** What else happens when an entity is stored or goes, however it was: in the caller's transaction, if there is one. */
type EntityHooks<T> = {
  inserted?: (e: T) => void;
  /** Before the row changes; `next` is what it becomes. */
  updating?: (cur: T, next: T) => void;
  /** After the row is stored; `was`: the version before, `by`: who saved, if the caller said. */
  saved?: (e: T, was: T | undefined, by: string | undefined) => void;
  /** What is kept beside the row: `take` stores it and returns the rest, `give` puts it back. */
  aside?: { take: (e: T) => T; give: (e: T) => T };
  /** Before the row goes. */
  deleting?: (id: string) => void;
  deleted?: (id: string) => void;
};

/** The 409 for a save of another version than the stored one: whoever sent it merges and saves again. */
export const changedSince = (cur: { rev?: number }): HttpError =>
  conflict('Someone else changed this after you opened it', { rev: cur.rev, current: cur });

/** A JSON entity table with id/rev/json/created_at/updated_at plus optional indexed columns. */
class EntityTable<T extends { id: string; rev?: number }> {
  private db: DB;
  private table: string;
  private schema: z.ZodType<T>;
  private columns: (e: T) => Record<string, string | number | null>;
  private hooks: EntityHooks<T>;
  constructor(
    db: DB,
    table: string,
    schema: z.ZodType<T>,
    columns: (e: T) => Record<string, string | number | null> = () => ({}),
    hooks: EntityHooks<T> = {},
  ) {
    this.db = db;
    this.table = table;
    this.schema = schema;
    this.columns = columns;
    this.hooks = hooks;
  }

  private parse(r: Row): T {
    const e = JSON.parse(r.json) as T;
    const all = { ...e, rev: r.rev, createdAt: r.created_at, updatedAt: r.updated_at } as T;
    return this.given(all);
  }
  /** With what is kept beside it as it is now, whatever a save said. */
  private given(e: T): T {
    return this.hooks.aside?.give(e) ?? e;
  }
  /** The row's JSON, without what is kept beside it. */
  private toJson(stored: T): string {
    return JSON.stringify(this.hooks.aside?.take(stored) ?? stored);
  }

  list(): T[] {
    return (this.db.prepare(`SELECT * FROM ${this.table} ORDER BY created_at, id`).all() as Row[]).map((r) =>
      this.parse(r),
    );
  }
  get(id: string): T | undefined {
    const r = this.db.prepare(`SELECT * FROM ${this.table} WHERE id = ?`).get(id) as Row | undefined;
    return r ? this.parse(r) : undefined;
  }
  must(id: string): T {
    const e = this.get(id);
    if (!e) throw this.gone();
    return e;
  }
  private gone(): Error {
    if (this.table === 'media') return gone('media item');
    return gone(this.table === 'playlist_folders' ? 'folder' : this.table.replace(/s$/, ''));
  }
  /** Whether the row is there: one lookup, nothing parsed (a presentation's JSON is up to 8 MiB). `must` without the entity. */
  mustExist(id: string): void {
    if (!this.has(id)) throw this.gone();
  }
  /** Whether the row is there (one lookup, nothing parsed). */
  has(id: string): boolean {
    return !!this.db.prepare(`SELECT 1 FROM ${this.table} WHERE id = ?`).get(id);
  }
  /** The stored version's number (one lookup, nothing parsed); undefined: no such row. */
  rev(id: string): number | undefined {
    const r = this.db.prepare(`SELECT rev FROM ${this.table} WHERE id = ?`).get(id) as
      | { rev: number }
      | undefined;
    return r?.rev;
  }

  /** The row and what `hooks` store beside it are one step: an item never exists without its owner (design/34). */
  /** `atLeast`: the version it is to have, for one a computer already has as a later one (design/42 §5). */
  insert(input: T, by?: string, atLeast = 1): T {
    return this.db.transaction(() => this.insertRow(input, by, atLeast))();
  }

  private insertRow(input: T, by: string | undefined, rev: number): T {
    const now = nowIso();
    const e = validate(this.schema, { ...input, id: input.id || newId(), rev }) as T;
    const cols = this.columns(e);
    const names = ['id', 'rev', 'json', 'created_at', 'updated_at', ...Object.keys(cols)];
    const stored = { ...e, createdAt: now, updatedAt: now };
    this.db
      .prepare(`INSERT INTO ${this.table} (${names.join(',')}) VALUES (${names.map(() => '?').join(',')})`)
      .run(e.id, rev, this.toJson(stored as T), now, now, ...Object.values(cols));
    this.hooks.inserted?.(stored as T);
    this.hooks.saved?.(stored as T, undefined, by);
    return this.given({ ...stored, rev } as T);
  }

  /** Replace with rev check. `expectedRev` undefined skips the check (server-side updates). */
  update(id: string, input: T, expectedRev?: number, by?: string, atLeast = 0): T {
    const run = () => this.updateRow(id, input, expectedRev, by, atLeast);
    return this.hooks.saved ? writeTx(this.db, run) : run();
  }

  private updateRow(
    id: string,
    input: T,
    expectedRev: number | undefined,
    by: string | undefined,
    atLeast: number,
  ): T {
    const cur = this.must(id);
    if (expectedRev !== undefined && cur.rev !== expectedRev) throw changedSince(cur);
    const rev = Math.max((cur.rev ?? 0) + 1, atLeast);
    const now = nowIso();
    const createdAt = (cur as { createdAt?: string }).createdAt ?? now;
    const e = validate(this.schema, { ...input, id, rev }) as T;
    const stored = { ...e, rev, createdAt, updatedAt: now };
    const cols = this.columns(e);
    this.hooks.updating?.(cur, stored as T);
    const sets = ['rev = ?', 'json = ?', 'updated_at = ?', ...Object.keys(cols).map((c) => `${c} = ?`)];
    this.db
      .prepare(`UPDATE ${this.table} SET ${sets.join(', ')} WHERE id = ?`)
      .run(rev, this.toJson(stored as T), now, ...Object.values(cols), id);
    this.hooks.saved?.(stored as T, cur, by);
    return this.given(stored as T);
  }

  delete(id: string): boolean {
    return writeTx(this.db, () => {
      if (!this.has(id)) return false;
      this.hooks.deleting?.(id);
      this.db.prepare(`DELETE FROM ${this.table} WHERE id = ?`).run(id);
      this.hooks.deleted?.(id);
      return true;
    });
  }
}

/** A save names slide files the hub does not have: the client sends them, then saves again. */
export function slideFilesMissing(refs: readonly string[]): HttpError {
  return new HttpError(409, 'slide_files_missing', "Upload the slides' full copies first.", {
    refs: [...new Set(refs)].slice(0, NAMED_MAX),
  });
}

export type FileRow = { hash: string; bytes: number; mime: string; path: string };

/** One row of `prerender_keys` as a save writes it (design/29 §1.3): the slide, its key and stand-by id, and `sig`. */
export type PrerenderKeyRow = { slideId: string; key: string; standbyId: string; sig: string };

/** Where an import's deck goes; a folder deleted while the import ran, or closed to whoever imports, is no folder. */
export function filedIn(
  lib: Library,
  into: { folderId?: string; archived?: true } | undefined,
): { folderId?: string; archived?: true } {
  return {
    ...(into?.folderId && lib.folders.get(into.folderId) && lib.access.makerMayAdd(into.folderId)
      ? { folderId: into.folderId }
      : {}),
    ...(into?.archived ? { archived: true } : {}),
  };
}

export class Library {
  readonly presentations: EntityTable<Presentation>;
  readonly playlists: EntityTable<Playlist>;
  readonly playlistHistory: PlaylistHistory;
  readonly playlistFolders: EntityTable<Folder & { rev?: number }>;
  readonly filing: PlaylistFolders;
  readonly pro7: Pro7Memory;
  readonly settingsHistory: SettingsHistory;
  readonly media: EntityTable<Media>;
  readonly themes: EntityTable<Theme & { rev?: number }>;
  readonly folders: EntityTable<Folder & { rev?: number }>;
  /** One small summary row per kept presentation revision (the History list reads these, not the revisions' JSON). */
  readonly summaries: RevisionSummaries;
  /** The heads and pages of pre-rendered slides' full forms (DB only: the save check, goLive and collection read it). */
  readonly slideFiles: SlideFileIndex;
  /** The keys and pictures of pre-rendered slides (DB only). */
  readonly prerenderIndex: PrerenderIndex;
  /** What each presentation's saved versions name (intervals of revisions), for collection and `fileReferenced`. */
  readonly refs: RefIndex;
  private listeners: ((changes: Change[], seq: number, access?: AccessNotice) => void)[] = [];

  private timeZone: string;

  readonly db: DB;
  /**
   * ORDO_EMBEDDED_FONTS (B3): whether clients see deck-embedded faces (`Font.scope`). Off, every list a client, a
   * drawer or a key reads is today's (`listFonts`, the snapshot, deltas); the rows and their files stay.
   */
  readonly embeddedFonts: boolean;
  /** Whose everything is and who may open it (design/34). */
  readonly access: AccessStore;
  /** The services this hub ran, and what they pin (design/39 §6). */
  readonly services: Services;
  /** What the band keeps beside songs and plans (design/44). */
  readonly band: BandStore;
  constructor(db: DB, opts: { timeZone: string; embeddedFonts?: boolean; accounts?: boolean }) {
    this.db = db;
    this.timeZone = opts.timeZone;
    this.access = new AccessStore(db, opts.accounts === true);
    const access = this.access;
    this.services = new Services(db);
    this.band = new BandStore(db);
    this.embeddedFonts = opts.embeddedFonts ?? EMBEDDED_FONTS_ON;
    this.presentations = new EntityTable(
      db,
      'presentations',
      Presentation,
      (p) => ({
        title: p.title,
        kind: p.kind,
        folder_id: p.folderId ?? null,
        archived: p.archived ? 1 : 0,
      }),
      {
        inserted: (p) => access.made('presentation', p.id, p.kind === 'song'),
        // moved to another folder, or made a song: other people may see it
        updating: (cur, next) => {
          if (cur.folderId !== next.folderId || cur.kind !== next.kind)
            access.rememberTree('presentation', cur.id);
          if (next.kind === 'song' && cur.kind !== 'song') access.becameSong(cur.id);
        },
        deleting: (id) => access.gone('presentation', id),
        // what a deleted presentation's versions named goes with it, whichever way it was deleted (the failures of
        // its keys first: the key rows are their only link to it)
        deleted: (id) => {
          this.prerenderIndex.forgetFailures(id);
          this.refs.forget(id);
        },
      },
    );
    this.playlistHistory = new PlaylistHistory(db);
    this.settingsHistory = new SettingsHistory(db);
    this.playlists = new EntityTable(
      db,
      'playlists',
      Playlist,
      (p) => ({ name: p.name }),
      this.playlistHistory,
    );
    this.playlistFolders = new EntityTable(
      db,
      'playlist_folders',
      FolderSchema.extend({ rev: z.number().int().optional() }),
    );
    this.filing = new PlaylistFolders(this);
    this.pro7 = new Pro7Memory(db);
    this.media = new EntityTable(
      db,
      'media',
      Media,
      (m) => ({ name: m.name, kind: m.kind, state: m.state }),
      {
        inserted: (m) => {
          access.made('media', m.id);
          access.forgetFiles('media', m.id);
        },
        updating: (m) => access.forgetFiles('media', m.id),
        deleting: (id) => access.gone('media', id),
        deleted: (id) => access.forgetFiles('media', id),
      },
    );
    this.themes = new EntityTable(db, 'themes', Theme.extend({ rev: z.number().int().optional() }));
    this.folders = new EntityTable(
      db,
      'folders',
      FolderSchema.extend({ rev: z.number().int().optional() }),
      undefined,
      {
        inserted: (f) => access.made('folder', f.id),
        updating: (cur, next) => {
          if (cur.parentId !== next.parentId) access.rememberTree('folder', cur.id);
        },
        deleting: (id) => access.gone('folder', id),
      },
    );
    this.summaries = new RevisionSummaries(db);
    this.slideFiles = new SlideFileIndex(db);
    this.prerenderIndex = new PrerenderIndex(db);
    this.refs = new RefIndex(db);
    this.seed(opts.timeZone);
    // A folder that this version's first builds opened already has no such table.
    db.exec(ACCESS_UNTOLD_SQL);
    this.loopsMoved = loopsMoved(db);
    this.unowned = access.adopt();
    access.indexNames();
    access.settle();
    new Places(this).settle();
  }

  /** No deck of the library is a loop any more, and none is saved as one (design/37; loopsmove.ts). */
  loopsMoved: boolean;

  /** Items without an owner's record in a library with private decks: a fault, for the log. Nobody can open them. */
  readonly unowned: number;

  onChange(fn: (changes: Change[], seq: number, access?: AccessNotice) => void): void {
    this.listeners.push(fn);
  }

  /** Bump the library sequence and notify listeners (WebSocket broadcast). */
  emit(batch: Change[], notice?: AccessNotice): number {
    if (batch.some((c) => c.kind === 'font')) this.access.forgetFiles('font');
    const changes = this.withGrants([...batch, ...this.matchesNamedBy(batch)]);
    const seq = this.seq() + 1;
    this.db.transaction(() => {
      this.db.prepare(`INSERT OR REPLACE INTO meta (key, value) VALUES ('library_seq', ?)`).run(String(seq));
      const ins = this.db.prepare(`INSERT INTO library_changes (seq, kind, id, deleted) VALUES (?, ?, ?, ?)`);
      for (const c of changes) if (c.kind !== 'job') ins.run(seq, c.kind, c.id, c.deleted ? 1 : 0);
      if (seq % 1000 === 0)
        this.db.prepare(`DELETE FROM library_changes WHERE seq < ?`).run(seq - LIBRARY_CHANGES_KEEP);
      this.access.told();
    })();
    for (const l of this.listeners) l(changes, seq, notice);
    return seq;
  }

  /**
   * What a person or a team may open changed (design/34), or sessions ended: said to the open sockets by `notice`. A
   * change of access is not told item by item, so every copy of the library made before now is read again in full
   * (`changesSince`); a session's end alone changes nobody's copy.
   */
  accessChanged(notice: AccessNotice): number {
    if (notice.reload?.length) this.access.bump();
    return this.emit([], notice);
  }

  /**
   * Once somebody listens: tells what the process before this one changed and did not come to tell, because it was ended in
   * that moment. Whoever's page was open all the time then loses, or gets, what they would have.
   */
  tellUntold(): void {
    const reload = this.access.takeMissed();
    if (reload) this.accessChanged({ reload });
  }

  /**
   * The grants of what changed, and the items whose grants changed with it (a folder shared: every deck inside; a deck
   * that names a picture kept with it), so that whoever gains one gets it and whoever loses one is told.
   */
  private withGrants(changes: Change[]): Change[] {
    const { access } = this;
    if (!access.on) return changes;
    const moved = new Map(access.drain().map((c) => [`${c.kind}:${c.id}`, c]));
    const out = changes.map((c): Change => {
      if (c.kind !== 'presentation' && c.kind !== 'folder' && c.kind !== 'media' && c.kind !== 'job')
        return c;
      const key = `${c.kind}:${c.id}`;
      const m = moved.get(key);
      moved.delete(key);
      const grants = c.deleted ? access.goneGrants(c.kind, c.id) : access.grants(c.kind, c.id);
      return { ...c, grants: grants ?? {}, ...(m && !c.deleted ? { was: m.was } : {}) };
    });
    for (const { kind, id, grants, was } of moved.values()) {
      const entity = this.entity(kind, id, false) as { rev?: number } | undefined;
      if (entity) out.push({ kind, id, rev: entity.rev, entity, grants, was, accessOnly: true });
    }
    // The faces a deck brought along go where the deck goes.
    for (const c of out.filter((c) => c.kind === 'font')) {
      const deck =
        (c.entity as Font | undefined)?.scope ?? (c.deleted ? this.goneFaces.get(c.id) : undefined);
      if (deck)
        c.grants = access.grants('presentation', deck) ?? access.goneGrants('presentation', deck) ?? {};
    }
    if (this.embeddedFonts)
      // A new deck's faces are stored before the deck is, when nobody had it yet: they are told again with it.
      for (const c of [...out])
        if (c.kind === 'presentation' && !c.deleted && (c.was || c.rev === 1))
          for (const f of this.scopedFonts(c.id))
            out.push({
              kind: 'font',
              id: f.id,
              entity: f,
              grants: c.grants,
              was: c.was,
              ...(c.accessOnly ? { accessOnly: true as const } : {}),
            });
    return out;
  }

  /** The oldest seq the change log still covers (0 when it covers everything since the database was made). */
  private oldestChangeSeq(): number {
    const r = this.db.prepare(`SELECT MIN(seq) AS s FROM library_changes`).get() as { s: number | null };
    const seq = this.seq();
    if (seq === 0) return 0;
    // Rows older than the retention window were pruned: anything before (seq - KEEP) is unknowable.
    const floor = Math.max(0, seq - LIBRARY_CHANGES_KEEP);
    return r.s === null ? seq : Math.max(floor, r.s - 1);
  }

  seq(): number {
    const r = this.db.prepare(`SELECT value FROM meta WHERE key = 'library_seq'`).get() as
      | { value: string }
      | undefined;
    return r ? Number(r.value) : 0;
  }

  private seed(timeZone: string): void {
    const now = nowIso();
    const defaults: Settings = {
      general: { ...DEFAULT_GENERAL, timeZone, defaultThemeId: DEFAULT_THEME.id },
      looks: DEFAULT_LOOKS,
      outputs: defaultOutputs(),
      audio: DEFAULT_AUDIO,
      keymap: DEFAULT_KEYMAP,
      surfaces: DEFAULT_SURFACES,
      phones: DEFAULT_PHONES,
      motion: DEFAULT_MOTION,
      music: [],
      guests: DEFAULT_GUESTS,
    };
    const ins = this.db.prepare(
      `INSERT OR IGNORE INTO settings (key, rev, json, updated_at) VALUES (?, 1, ?, ?)`,
    );
    for (const k of SETTINGS_KEYS) ins.run(k, JSON.stringify(defaults[k]), now);
    if (!this.themes.get(DEFAULT_THEME.id)) this.saveTheme({ ...DEFAULT_THEME }, { create: true });
  }

  // ---- settings ----
  /**
   * A stored settings value, read through its schema (design/25 "defaults for missing keys on read"):
   * missing fields get their defaults; a value that no longer validates degrades element by element for
   * lists (an invalid look or output is dropped) and to the defaults for documents. A missing row reads
   * as the default (outputs excepted: they hold tokens and are always seeded).
   */
  private readSetting<K extends SettingsKey>(key: K, json: string | undefined): Settings[K] {
    const schema = SETTINGS_SCHEMAS[key];
    let raw: unknown;
    try {
      raw = json === undefined ? undefined : JSON.parse(json);
    } catch {
      raw = undefined;
    }
    // Surfaces stored before MIDI became opt-in: a venue with MIDI mappings keeps its pedals.
    if (key === 'surfaces') raw = upgradeStoredSurfaces(raw);
    if (raw !== undefined) {
      const r = schema.safeParse(raw);
      if (r.success) return r.data as Settings[K];
      if (Array.isArray(raw)) {
        const el = key === 'looks' ? Look : Output;
        const items = raw.flatMap((x) => {
          const e = el.safeParse(x);
          return e.success ? [e.data] : [];
        });
        if (items.length || key === 'outputs') return items as Settings[K];
      } else if (raw && typeof raw === 'object' && 'shape' in schema) {
        // A document with a bad field: keep every field that still validates, default the rest.
        const shape = (schema as unknown as { shape: Record<string, z.ZodType> }).shape;
        const kept = Object.fromEntries(
          Object.entries(raw as Record<string, unknown>).filter(([k, v]) => shape[k]?.safeParse(v).success),
        );
        const merged = schema.safeParse({
          ...((this.defaults() as Record<string, unknown>)[key] as object),
          ...kept,
        });
        if (merged.success) return merged.data as Settings[K];
      }
    }
    if (key === 'outputs') return [] as unknown as Settings[K];
    return schema.parse(this.defaults()[key]) as Settings[K];
  }

  private defaults(): Omit<Settings, 'outputs'> {
    return {
      general: { ...DEFAULT_GENERAL, timeZone: this.timeZone, defaultThemeId: DEFAULT_THEME.id },
      looks: DEFAULT_LOOKS,
      audio: DEFAULT_AUDIO,
      keymap: DEFAULT_KEYMAP,
      surfaces: DEFAULT_SURFACES,
      phones: DEFAULT_PHONES,
      motion: DEFAULT_MOTION,
      music: [],
      guests: DEFAULT_GUESTS,
    };
  }

  getSettings(room = MAIN_ROOM): Settings {
    const rows = new Map(
      (this.db.prepare(`SELECT key, json FROM settings`).all() as { key: string; json: string }[]).map(
        (r) => [r.key, r.json],
      ),
    );
    const out = {} as Record<string, unknown>;
    for (const k of SETTINGS_KEYS)
      out[k] = this.inRoom(k, this.readSetting(k, rows.get(k)), room, rows.get(settingId(k, room)));
    const rooms = this.rooms();
    return { ...out, ...(rooms.length ? { rooms } : {}) } as Settings;
  }
  getSetting<K extends SettingsKey>(key: K, room = MAIN_ROOM): Settings[K] {
    if (!SETTINGS_KEYS.includes(key)) throw notFound(`Unknown setting ${key}`);
    const row = (k: string) =>
      (this.db.prepare(`SELECT json FROM settings WHERE key = ?`).get(k) as { json: string } | undefined)
        ?.json;
    const church = this.readSetting(key, row(key));
    return room === MAIN_ROOM || !isRoomSetting(key)
      ? church
      : this.inRoom(key, church, room, row(settingId(key, room)));
  }
  /** A document as `room` has it: the church's, with what is stored for the room. */
  private inRoom<K extends SettingsKey>(
    key: K,
    church: Settings[K],
    room: string,
    own: string | undefined,
  ): Settings[K] {
    if (room === MAIN_ROOM || !isRoomSetting(key)) return church;
    let mine: unknown;
    try {
      mine = own === undefined ? undefined : JSON.parse(own);
      return this.readSetting(key, JSON.stringify(forRoom(key, church as never, mine as never)));
    } catch {
      return this.readSetting(key, JSON.stringify(forRoom(key, church as never, undefined)));
    }
  }

  // ---- rooms (design/39 §4) ----
  /** The rooms; empty while there is one. */
  rooms(): Room[] {
    const r = z.array(Room).safeParse(this.getInternal('rooms') ?? []);
    return r.success && r.data.length > 1 ? r.data : [];
  }
  /** Every screen of every room: a link's key says which screen it is, in whatever room. */
  allOutputs(): Output[] {
    return [
      ...this.getSetting('outputs'),
      ...this.rooms().flatMap((r) => (r.id === MAIN_ROOM ? [] : this.getSetting('outputs', r.id))),
    ];
  }
  /** Saves the rooms; a new one begins with the set-up of the first. */
  putRooms(rooms: readonly Room[]): void {
    const had = new Set([MAIN_ROOM, ...this.rooms().map((r) => r.id)]);
    const has = new Set(rooms.map((r) => r.id));
    writeTx(this.db, () => {
      this.putInternal('rooms', rooms);
      if (rooms.length > 1) markRooms(this.db);
      for (const id of has) {
        if (had.has(id)) continue;
        const outputs = this.getSetting('outputs').map(({ screen: _, ...o }) => ({
          ...o,
          id: newId(),
          token: newToken(),
        }));
        this.putInternal(settingId('outputs', id), outputs);
        for (const k of ['audio', 'motion'] as const) {
          const now = this.getSetting(k) as never;
          this.putInternal(settingId(k, id), fromRoom(k, now, now).own);
        }
      }
      for (const id of had)
        if (id !== MAIN_ROOM && !has.has(id))
          for (const k of SETTINGS_KEYS)
            if (isRoomSetting(k)) this.db.prepare(`DELETE FROM settings WHERE key = ?`).run(settingId(k, id));
    });
    this.emit([{ kind: 'settings', id: 'rooms', entity: this.rooms() }]);
  }

  putSetting<K extends SettingsKey>(key: K, value: Settings[K], by?: string, room = MAIN_ROOM): Settings[K] {
    const v = validate(SETTINGS_SCHEMAS[key], value, key) as Settings[K];
    if (key === 'outputs' || key === 'looks') {
      const problems = settingsProblems(key, v, {
        looks: this.getSetting('looks'),
        outputs: this.allOutputs(),
      });
      if (problems.length) throw badRequest(problems.slice(0, 3).join('; '), 'settings_invariant');
    }
    // Everybody else's copy of a document of which rooms have a part: what they share may have changed with it.
    const others = isRoomSetting(key) ? this.rooms().filter((r) => r.id !== room) : [];
    const before = others.map((r) => JSON.stringify(this.getSetting(key, r.id)));
    writeTx(this.db, () => {
      if (room === MAIN_ROOM || !isRoomSetting(key)) return this.writeSetting(key, MAIN_ROOM, v, v, by);
      const church = this.getSetting(key);
      const parts = fromRoom(key, v as never, church as never);
      if (JSON.stringify(parts.church) !== JSON.stringify(church))
        this.writeSetting(key, MAIN_ROOM, parts.church, parts.church, by);
      this.writeSetting(key, room, parts.own, v, by);
    });
    const at = isRoomSetting(key) ? room : MAIN_ROOM;
    this.emit([
      { kind: 'settings', id: settingId(key, at), entity: v },
      ...others.flatMap((r, i) => {
        const now = this.getSetting(key, r.id);
        return JSON.stringify(now) === before[i]
          ? []
          : [{ kind: 'settings' as const, id: settingId(key, r.id), entity: now }];
      }),
    ]);
    return v;
  }
  /** `stored`: what the row holds; `value`: the document as the room has it, which is what its history keeps. */
  private writeSetting(key: SettingsKey, room: string, stored: unknown, value: unknown, by?: string): void {
    const id = settingId(key, room);
    const had = this.db.prepare(`SELECT rev FROM settings WHERE key = ?`).get(id) as
      | { rev: number }
      | undefined;
    const was = { rev: had?.rev ?? 0, value: this.getSetting(key, room) };
    const { rev } = this.db
      .prepare(
        `INSERT INTO settings (key, rev, json, updated_at) VALUES (?, 1, ?, ?)
         ON CONFLICT(key) DO UPDATE SET rev = rev + 1, json = excluded.json, updated_at = excluded.updated_at
         RETURNING rev`,
      )
      .get(id, JSON.stringify(stored), nowIso()) as { rev: number };
    this.settingsHistory.saved(key, was, rev, value, by, room);
  }
  /** Internal (non-API) settings rows such as PIN hashes. */
  getInternal<T>(key: string): T | undefined {
    const r = this.db.prepare(`SELECT json FROM settings WHERE key = ?`).get(key) as
      | { json: string }
      | undefined;
    return r ? (JSON.parse(r.json) as T) : undefined;
  }
  putInternal(key: string, value: unknown): void {
    this.db
      .prepare(
        `INSERT INTO settings (key, rev, json, updated_at) VALUES (?, 1, ?, ?)
         ON CONFLICT(key) DO UPDATE SET rev = rev + 1, json = excluded.json, updated_at = excluded.updated_at`,
      )
      .run(key, JSON.stringify(value), nowIso());
  }

  // ---- presentations with revisions ----
  /** The newest save of a presentation from a phone since `since`, and whose, if it has a name. */
  changedOnPhone(id: string, since: string): { at: string; name?: string } | undefined {
    return this.summaries.fromPhone(id, since);
  }
  savePresentation(
    p: Presentation,
    opts: {
      expectedRev?: number;
      by?: string;
      create?: boolean;
      keys?: readonly PrerenderKeyRow[];
      /** Decks saved by itself (design/31 W4): one person's within `AUTO_FOLD_MS` make one revision. */
      auto?: boolean;
      /** The version it is to have, or a later one (`Repo.insert`). */
      atLeast?: number;
    },
  ): Presentation {
    return writeTx(this.db, () => {
      // The slide files a pre-rendered slide names must be the hub's (409 otherwise), and its `uses` and file
      // bytes are the hub's record, inside this transaction so a head cannot vanish between check and write.
      const full = this.withSlideFiles(p);
      // An older client, or an older version put back, may still say `loop`.
      const body = this.loopsMoved ? unlooped(full) : full;
      const saved =
        opts.create || !this.presentations.get(p.id)
          ? this.presentations.insert(body, undefined, opts.atLeast)
          : this.presentations.update(p.id, body, opts.expectedRev, undefined, opts.atLeast);
      // The revision's JSON is built once: the same string is scanned for the files it names (no parse).
      const json = JSON.stringify(saved);
      const savedAt = saved.updatedAt ?? nowIso();
      this.db
        .prepare(
          `INSERT OR REPLACE INTO presentation_revisions (presentation_id, rev, json, saved_by, saved_at) VALUES (?, ?, ?, ?, ?)`,
        )
        .run(saved.id, saved.rev, json, opts.by ?? null, savedAt);
      // The summary the History list reads, written in the save that writes the revision (design/28 P2).
      this.summaries.record(saved.id, saved.rev, saved.title, opts.by ?? null, savedAt);
      this.refs.recordSave(saved.id, saved.rev, json);
      this.access.recordNames(saved.id, saved.rev ?? 1, json);
      this.foldAuto(saved.id, saved.rev, opts.auto ? (opts.by ?? '') : undefined);
      if (opts.keys?.length) this.writeKeys(saved.id, saved.rev, opts.keys);
      this.pruneRevisions(saved.id);
      return saved;
    });
  }

  /**
   * A deck or folder goes into another folder (undefined: none) and is otherwise as it was: a new version, with the keys of
   * the pictures the one before had. Undefined: it is there already.
   */
  refile(
    kind: 'presentation' | 'folder',
    id: string,
    folder: string | undefined,
  ): Presentation | (Folder & { rev?: number }) | undefined {
    if (kind === 'folder') {
      const f = this.folders.must(id);
      return (f.parentId || undefined) === folder
        ? undefined
        : this.folders.update(id, { ...f, parentId: folder });
    }
    const cur = this.presentations.must(id);
    if ((cur.folderId || undefined) === folder) return undefined;
    return this.saveAsWas(cur, { folderId: folder });
  }

  /** A new version of a deck whose slides are as they were: they keep their pictures. */
  saveAsWas(cur: Presentation, over: Partial<Presentation> = {}): Presentation {
    const saved = this.savePresentation({ ...cur, ...over }, { expectedRev: cur.rev });
    this.db
      .prepare(
        `INSERT OR IGNORE INTO prerender_keys (presentation_id, rev, slide_id, key, standby_id, sig, created_at)
           SELECT presentation_id, ?, slide_id, key, standby_id, sig, created_at FROM prerender_keys
            WHERE presentation_id = ? AND rev = ? ORDER BY rowid`,
      )
      .run(saved.rev, cur.id, cur.rev);
    return saved;
  }

  /** What the indexes hold of a deck that is deleted for good (the hook `deleted` does it for one deleted at once). */
  forgetDeck(id: string): void {
    this.prerenderIndex.forgetFailures(id);
    this.refs.forget(id);
    this.access.forgetNames(id);
  }

  /** The running group of automatic saves of each presentation: whose, since when, its newest revision. */
  private autoGroups = new Map<string, { by: string; since: number; rev: number }>();

  /**
   * An automatic save right after one by the same person, in a group under `AUTO_FOLD_MS` old, replaces it in the
   * history: the older row goes. Any other save ends the group. In memory: a restart starts a new group.
   */
  private foldAuto(id: string, rev: number, by: string | undefined): void {
    const g = this.autoGroups.get(id);
    if (by === undefined) {
      if (g) this.autoGroups.delete(id);
      return;
    }
    const now = Date.now();
    if (g && g.by === by && g.rev === rev - 1 && now - g.since < AUTO_FOLD_MS) {
      // Its summary goes with it (the trigger `revision_summaries_delete`).
      this.db
        .prepare(`DELETE FROM presentation_revisions WHERE presentation_id = ? AND rev = ?`)
        .run(id, g.rev);
      g.rev = rev;
      return;
    }
    if (this.autoGroups.size > 1000) this.autoGroups.clear();
    this.autoGroups.set(id, { by, since: now, rev });
  }

  /** The keys of a saved revision (`prerender_keys`): additive per revision, a row that exists is replaced. */
  private writeKeys(id: string, rev: number, keys: readonly PrerenderKeyRow[]): void {
    const ins = this.db.prepare(
      `INSERT OR REPLACE INTO prerender_keys (presentation_id, rev, slide_id, key, standby_id, sig, created_at) VALUES (?, ?, ?, ?, ?, ?, ?)`,
    );
    const at = Date.now();
    for (const k of keys) ins.run(id, rev, k.slideId, k.key, k.standbyId, k.sig, at);
  }

  /**
   * design/29 §1.3: every `prerender.file.ref` of the presentation must have its head row and its file (409
   * `slide_files_missing`, the first 20 refs); the slide's `uses` and `file.bytes` are rewritten from the hub's
   * record. A presentation with no such slide costs one pass over its slides and no lookup.
   */
  withSlideFiles(p: Presentation): Presentation {
    const refs: string[] = [];
    for (const sec of p.sections ?? [])
      for (const s of sec.slides) if (s.prerender?.file) refs.push(s.prerender.file.ref);
    if (!refs.length) return p;
    const have = this.slideFiles.have(refs);
    const missing = [...new Set(refs.filter((r) => !have.has(r)))];
    if (missing.length) throw slideFilesMissing(missing);
    const rows = new Map<string, NonNullable<ReturnType<SlideFileIndex['head']>>>();
    const rowOf = (ref: string) => {
      let r = rows.get(ref);
      if (!r) rows.set(ref, (r = this.slideFiles.head(ref)!));
      return r;
    };
    return {
      ...p,
      sections: p.sections.map((sec) => ({
        ...sec,
        slides: sec.slides.map((s) => {
          const pre = s.prerender;
          if (!pre?.file) return s;
          const row = rowOf(pre.file.ref);
          // The head row keeps the whole lists (up to HEAD_USES_MAX); the record keeps the first PRERENDER_LIMITS of
          // each: a longer list fails `Slide.prerender`'s schema, whose `.catch` would drop the whole record, silently.
          const uses = {
            media: row.uses.media.slice(0, PRERENDER_LIMITS.media),
            files: row.uses.files.slice(0, PRERENDER_LIMITS.files),
            fonts: row.uses.fonts.slice(0, PRERENDER_LIMITS.fonts),
          };
          return { ...s, prerender: { ...pre, file: { ref: pre.file.ref, bytes: row.bytes }, uses } };
        }),
      })),
    };
  }

  /**
   * Keep the newest 50 revisions or everything from the last 30 days, whichever is more. A revision is deleted only when it is older
   * than 30 days, not among the newest 50 and not the one a running service began with (services.ts). The DELETE reads no revision body: `saved_at` and `rev` come from the covering index
   * `presentation_revisions_saved` (migration 16), because in the row `saved_at` follows the `json` and reading it walks the body's
   * overflow pages (about 0.5 ms per 2.4 MiB revision, on every save). Keep the statement's plan a covering index
   * (apps/hub/test/revision-prune.test.ts checks it).
   */
  pruneRevisions(id: string, now = Date.now()): void {
    const cutoff = new Date(now - 30 * 86400_000).toISOString();
    this.db
      .prepare(
        `DELETE FROM presentation_revisions WHERE presentation_id = ? AND saved_at < ? AND rev NOT IN
         (SELECT rev FROM presentation_revisions WHERE presentation_id = ? ORDER BY rev DESC LIMIT 50)
         AND rev NOT IN ${pinnedRevs('presentation', '?')}`,
      )
      .run(id, cutoff, id, id);
    this.refs.prune(id);
  }

  /**
   * The revisions of a presentation, newest first, from the summaries (apps/hub/src/revisions.ts): no revision's JSON is read
   * or parsed, except one at a time for a revision that has no summary yet.
   */
  revisions(id: string): RevisionInfo[] {
    return this.summaries.list(id);
  }

  revision(id: string, rev: number): Presentation {
    const r = this.db
      .prepare(`SELECT json FROM presentation_revisions WHERE presentation_id = ? AND rev = ?`)
      .get(id, rev) as { json: string } | undefined;
    if (!r) throw gone('version');
    return JSON.parse(r.json) as Presentation;
  }

  /** `kind`: what the deck is afterwards, the older version's own unless said. */
  restoreRevision(
    id: string,
    rev: number,
    by?: string,
    keys?: readonly PrerenderKeyRow[],
    kind?: Presentation['kind'],
  ): Presentation {
    const old = this.revision(id, rev);
    const cur = this.presentations.must(id);
    return this.savePresentation(
      { ...old, id, rev: cur.rev, ...this.whereItIs(cur), ...(kind ? { kind } : {}) },
      { expectedRev: cur.rev, by, keys },
    );
  }
  /**
   * With accounts, bringing back an older version leaves the deck in its folder, and in the archive or out of it: where it
   * is decides who has it, and whoever may edit the slides may not move it.
   */
  private whereItIs(cur: Presentation): Partial<Presentation> {
    return this.access.on ? { folderId: cur.folderId, archived: cur.archived } : {};
  }

  // ---- themes with revisions ----
  saveTheme(t: Theme, opts: { expectedRev?: number; by?: string; create?: boolean } = {}): Theme {
    return writeTx(this.db, () => {
      const saved =
        opts.create || !this.themes.get(t.id)
          ? this.themes.insert(t)
          : this.themes.update(t.id, t, opts.expectedRev);
      this.db
        .prepare(
          `INSERT OR REPLACE INTO theme_revisions (theme_id, rev, json, saved_by, saved_at) VALUES (?, ?, ?, ?, ?)`,
        )
        .run(
          saved.id,
          saved.rev,
          JSON.stringify(saved),
          opts.by ?? null,
          (saved as { updatedAt?: string }).updatedAt ?? nowIso(),
        );
      this.pruneThemeRevisions(saved.id);
      return saved;
    });
  }

  pruneThemeRevisions(id: string, now = Date.now()): void {
    const cutoff = new Date(now - 30 * 86400_000).toISOString();
    this.db
      .prepare(
        `DELETE FROM theme_revisions WHERE theme_id = ? AND saved_at < ? AND rev NOT IN
         (SELECT rev FROM theme_revisions WHERE theme_id = ? ORDER BY rev DESC LIMIT 50)`,
      )
      .run(id, cutoff, id);
  }

  themeRevisions(id: string): RevisionInfo[] {
    const rows = this.db
      .prepare(
        `SELECT rev, json, saved_by, saved_at FROM theme_revisions WHERE theme_id = ? ORDER BY rev DESC`,
      )
      .all(id) as { rev: number; json: string; saved_by: string | null; saved_at: string }[];
    return rows.map((r) => ({
      rev: r.rev,
      savedAt: r.saved_at,
      savedBy: r.saved_by ?? undefined,
      title: (JSON.parse(r.json) as Theme).name,
    }));
  }

  themeRevision(id: string, rev: number): Theme {
    const r = this.db
      .prepare(`SELECT json FROM theme_revisions WHERE theme_id = ? AND rev = ?`)
      .get(id, rev) as { json: string } | undefined;
    if (!r) throw gone('version');
    return JSON.parse(r.json) as Theme;
  }

  restoreThemeRevision(id: string, rev: number, by?: string): Theme {
    const old = this.themeRevision(id, rev);
    const cur = this.themes.must(id);
    return this.saveTheme({ ...old, id, rev: cur.rev }, { expectedRev: cur.rev, by });
  }

  /**
   * Whether a theme or a stored presentation names this font family in a text style (`"fontFamily":"…"` in
   * its JSON, case-insensitive): one indexed-free scan per table, for the few CJK fallback families only.
   */
  namesFontFamily(family: string): boolean {
    const like = `%"fontFamily":${JSON.stringify(family).replace(/[\\%_]/g, (c) => `\\${c}`)}%`;
    const named = ['themes', 'presentations'].some(
      (table) =>
        this.db.prepare(`SELECT 1 FROM ${table} WHERE json LIKE ? ESCAPE '\\' LIMIT 1`).get(like) !==
        undefined,
    );
    if (named) this.toldNamed.add(family.trim().toLowerCase());
    else this.toldNamed.delete(family.trim().toLowerCase());
    return named;
  }

  /** The families `namesFontFamily` last answered yes for: the outputs' font lists have them (lower case). */
  private toldNamed = new Set<string>();

  /**
   * A running output has the match of a family only once something stored names it (`outputFonts`), and refetches its
   * list on a font change only. So the change that stores the first presentation or theme naming a visible match's family
   * brings one of the match's rows along. Reads nothing stored but the match's families, and the saved entity's own text
   * only while a match is there that no output has been told of.
   */
  private matchesNamedBy(changes: readonly Change[]): Change[] {
    const saved = changes.filter((c) => (c.kind === 'presentation' || c.kind === 'theme') && c.entity);
    if (!saved.length) return [];
    const families = (
      this.db.prepare(`SELECT DISTINCT family FROM stand_in_fonts`).all() as { family: string }[]
    ).filter((r) => !this.toldNamed.has(r.family.trim().toLowerCase()));
    if (!families.length) return [];
    const text = saved.map((c) => JSON.stringify(c.entity).toLowerCase()).join('\n');
    const out: Change[] = [];
    let visible: Set<string> | undefined;
    for (const { family } of families) {
      if (!text.includes(`"fontfamily":${JSON.stringify(family.trim()).toLowerCase()}`)) continue;
      visible ??= this.visibleStandIns();
      const rows = this.db.prepare(`SELECT id FROM stand_in_fonts WHERE family = ?`).all(family) as {
        id: string;
      }[];
      const id = rows.find((r) => visible!.has(r.id))?.id;
      const entity = id === undefined ? undefined : this.getFont(id);
      if (!entity) continue;
      this.toldNamed.add(family.trim().toLowerCase());
      out.push({ kind: 'font', id: entity.id, entity });
    }
    return out;
  }

  // ---- files (content store index) ----
  addFile(f: FileRow): void {
    this.db
      .prepare(`INSERT OR IGNORE INTO files (hash, bytes, mime, path, created_at) VALUES (?, ?, ?, ?, ?)`)
      .run(f.hash, f.bytes, f.mime, f.path, nowIso());
    this.refs.unmark([f.hash]);
  }
  getFile(hash: string): FileRow | undefined {
    return this.db.prepare(`SELECT hash, bytes, mime, path FROM files WHERE hash = ?`).get(hash) as
      | FileRow
      | undefined;
  }
  allFiles(): FileRow[] {
    return this.db.prepare(`SELECT hash, bytes, mime, path FROM files ORDER BY hash`).all() as FileRow[];
  }
  /**
   * Hashes still referenced by any media or font row (a deck's faces and the matches included, hidden ones too).
   * `presentations: false`: the caller has read their JSON (`Store.releaseAll`); the references index still answers for
   * a save made since.
   */
  fileReferenced(hash: string, opts: { presentations?: boolean } = {}): boolean {
    const like = `%"${hash}"%`;
    const m = this.db.prepare(`SELECT 1 FROM media WHERE json LIKE ? LIMIT 1`).get(like);
    const f =
      this.db.prepare(`SELECT 1 FROM fonts WHERE json LIKE ? LIMIT 1`).get(like) ??
      this.db.prepare(`SELECT 1 FROM deck_fonts WHERE json LIKE ? LIMIT 1`).get(like) ??
      this.db.prepare(`SELECT 1 FROM stand_in_fonts WHERE json LIKE ? LIMIT 1`).get(like);
    const p =
      opts.presentations !== false &&
      this.db.prepare(`SELECT 1 FROM presentations WHERE json LIKE ? LIMIT 1`).get(like);
    // A kept revision or a head a presentation names, a picture row: the references index.
    return !!(m || f || p) || this.refs.referenced(hash);
  }
  /** Whether anything but a picture row names this file (collection asks it of a picture it is about to drop). */
  namedBesidePictures(hash: string): boolean {
    const like = `%"${hash}"%`;
    for (const table of ['media', 'fonts', 'deck_fonts', 'stand_in_fonts', 'presentations'])
      if (this.db.prepare(`SELECT 1 FROM ${table} WHERE json LIKE ? LIMIT 1`).get(like)) return true;
    return this.refs.referenced(hash, { pictures: false });
  }
  /**
   * A page of what the current rows name, as text, for collection's one read per run (it matches the content names in
   * it): the JSON of media, fonts and presentations and the payloads of unfinished jobs, `limit` rows after `after`.
   */
  sourcePage(
    source: 'media' | 'fonts' | 'presentations' | 'jobs',
    after: number,
    limit: number,
  ): { rowid: number; text: string }[] {
    const col = source === 'jobs' ? 'payload' : 'json';
    const where = source === 'jobs' ? `AND state IN ('queued','running')` : '';
    return this.db
      .prepare(
        `SELECT rowid AS rowid, ${col} AS text FROM ${source} WHERE rowid > ? ${where} ORDER BY rowid LIMIT ?`,
      )
      .all(after, limit) as { rowid: number; text: string }[];
  }
  /** Those of `hashes` no presentation names: one read of them all, a page at a time (the hub answers in between). */
  async unnamedByPresentations(hashes: Iterable<string>): Promise<Set<string>> {
    const left = new Set(hashes);
    for (let after = 0; left.size; ) {
      const page = this.sourcePage('presentations', after, 10);
      if (!page.length) break;
      for (const r of page) {
        for (const m of r.text.matchAll(HEX64)) left.delete(m[1]!);
        after = r.rowid;
      }
      await new Promise<void>((r) => setImmediate(r));
    }
    return left;
  }
  /**
   * Collection's one step on a file, in one synchronous transaction: `named` is asked a last time and a file that is
   * named now keeps its row and loses its mark (a save between the scan and this call wins); otherwise its row goes,
   * with a head's index rows. With `dueBefore` the file also needs its mark, as old as that: a file stored again since
   * the scan lost its mark (its clock stopped, nothing names it yet) and is kept. Returns the row when it went: the
   * caller removes the blob after.
   */
  sweepFile(
    hash: string,
    named: (hash: string) => boolean,
    mime = 'application/json',
    dueBefore?: number,
  ): FileRow | undefined {
    return writeTx(this.db, () => {
      let row: FileRow | undefined;
      const due =
        dueBefore === undefined ||
        !!this.db.prepare(`SELECT 1 FROM collect_marks WHERE hash = ? AND since <= ?`).get(hash, dueBefore);
      if (named(hash)) {
        // kept
      } else if (!due) {
        return undefined;
      } else if ((row = this.getFile(hash)) && (mime === '*' || row.mime === mime)) {
        this.slideFiles.remove(hash);
        this.deleteFileRow(hash);
      } else row = undefined;
      this.db.prepare(`DELETE FROM collect_marks WHERE hash = ?`).run(hash);
      return row;
    });
  }
  deleteFileRow(hash: string): void {
    this.db.prepare(`DELETE FROM files WHERE hash = ?`).run(hash);
  }

  // ---- fonts ----
  /**
   * The faces clients see: the library's, the deck-embedded ones (`Font.scope`) while ORDO_EMBEDDED_FONTS is on, then
   * the matches (`Font.standIn`) of the families the library has no face of its own for.
   */
  listFonts(): Font[] {
    return this.withStandIns(this.embeddedFonts ? this.allFonts() : this.libraryFonts());
  }
  /**
   * The faces library text is drawn and measured with whatever the deck: the library's own, then the visible matches.
   * Never the answer to "has the library this font": that is `libraryFonts`.
   */
  drawnFonts(): Font[] {
    return this.withStandIns(this.libraryFonts());
  }
  private withStandIns(rows: Font[]): Font[] {
    const standIns = this.standInFonts();
    return standIns.length ? visibleFonts([...rows, ...standIns]) : rows;
  }
  /**
   * Every library and deck-embedded font row, the latter whatever the switch (their lifecycle); the matches are read by
   * `standInFonts`. A deck's faces live in `deck_fonts` (migration 17), out of the reach of a hub rolled back to 0.13.0.
   */
  allFonts(): Font[] {
    return (
      this.db
        .prepare(
          `SELECT json, family, weight, style FROM fonts UNION ALL
           SELECT json, family, weight, style FROM deck_fonts ORDER BY family, weight, style`,
        )
        .all() as { json: string }[]
    ).map((r) => JSON.parse(r.json) as Font);
  }
  /** The library's own faces (no deck-embedded one): bundled sync, Google maintenance, looks, the picture page. */
  libraryFonts(): Font[] {
    return (
      this.db.prepare(`SELECT json FROM fonts ORDER BY family, weight, style`).all() as { json: string }[]
    ).map((r) => JSON.parse(r.json) as Font);
  }
  /** A presentation's deck-embedded faces, whatever the switch (by index: no other deck's row is read). */
  scopedFonts(presentationId: string): Font[] {
    return (
      this.db
        .prepare(`SELECT json FROM deck_fonts WHERE presentation_id = ? ORDER BY family, weight, style`)
        .all(presentationId) as { json: string }[]
    ).map((r) => JSON.parse(r.json) as Font);
  }
  /**
   * Every row of a font match (`Font.standIn`, table `stand_in_fonts`), those hidden behind a real face too. A row whose
   * `standIn` does not parse is left out: without it the row would read as a real face of the missing family.
   */
  standInFonts(): Font[] {
    return this.standInRows().flatMap((r) => (r.font ? [r.font] : []));
  }
  /** The rows of `stand_in_fonts` as stored, `font` absent for a damaged one (the start-up sweep drops its family). */
  standInRows(): { id: string; family: string; font?: Font }[] {
    return (
      this.db
        .prepare(`SELECT id, family, json FROM stand_in_fonts ORDER BY family, weight, style, rowid`)
        .all() as { id: string; family: string; json: string }[]
    ).map(({ id, family, json }) => ({ id, family, font: standInOf(json) }));
  }
  /**
   * The ids of the matches that draw: those of the families without a real library face (`visibleFonts`). Read without
   * the rows' JSON, which holds a unicode-range per slice (a Korean match has 186 rows).
   */
  visibleStandIns(): Set<string> {
    const rows = this.db.prepare(`SELECT id, family FROM stand_in_fonts`).all() as {
      id: string;
      family: string;
    }[];
    if (!rows.length) return new Set();
    const real = this.db.prepare(`SELECT DISTINCT family FROM fonts`).all() as { family: string }[];
    const shown = visibleFonts([...real, ...rows.map((r) => ({ ...r, standIn: { family: '', weight: 0 } }))]);
    return new Set(shown.flatMap((r) => ('id' in r ? [r.id as string] : [])));
  }
  /**
   * What clients must hear besides a change of real faces or matches: the matches it hid (deleted) or brought back
   * (entities), `before` being `visibleStandIns()` ahead of the change. They go out in the change's own emit.
   */
  standInChanges(before: ReadonlySet<string>): Change[] {
    const after = this.visibleStandIns();
    const out: Change[] = [];
    for (const id of before) if (!after.has(id)) out.push({ kind: 'font', id, deleted: true });
    for (const id of after) {
      const font = before.has(id) ? undefined : this.getFont(id);
      if (font) out.push({ kind: 'font', id, entity: font });
    }
    return out;
  }
  /**
   * Store a match whole: `rows` become every row of `family` (case-insensitive), in one transaction, so a family is
   * never half there. A row of the same weight, style and unicode-range keeps its id. Returns the rows written and the
   * file hashes only the replaced rows named (the caller releases them).
   */
  replaceStandIns(
    family: string,
    rows: readonly (Omit<Font, 'id' | 'scope'> & { standIn: FontStandIn })[],
  ): { fonts: Font[]; dropped: string[] } {
    return writeTx(this.db, () => {
      const slot = (f: Pick<Font, 'weight' | 'style' | 'unicodeRange'>) =>
        `${f.weight}|${f.style}|${f.unicodeRange ?? ''}`;
      const old = this.removeStandIns(family);
      const ids = new Map(old.map((f) => [slot(f), f.id]));
      const ins = this.db.prepare(
        `INSERT INTO stand_in_fonts (id, family, weight, style, json, created_at) VALUES (?, ?, ?, ?, ?, ?)`,
      );
      const fonts = rows.map((f) => {
        const font = validate(Font, { ...f, family, id: ids.get(slot(f)) ?? newId() });
        ins.run(font.id, font.family, font.weight, font.style, JSON.stringify(font), nowIso());
        return font;
      });
      const kept = new Set(fonts.map((f) => f.file.hash));
      return { fonts, dropped: [...new Set(old.map((f) => f.file.hash))].filter((h) => !kept.has(h)) };
    });
  }
  /** Delete the match of `family` (case-insensitive), damaged rows too; the rows that were readable. */
  removeStandIns(family: string): Font[] {
    return writeTx(this.db, () => {
      const k = family.trim().toLowerCase();
      const gone = this.standInRows().filter((r) => r.family.trim().toLowerCase() === k);
      const del = this.db.prepare(`DELETE FROM stand_in_fonts WHERE id = ?`);
      for (const r of gone) del.run(r.id);
      return gone.flatMap((r) => (r.font ? [r.font] : []));
    });
  }
  getFont(id: string): Font | undefined {
    const r = (this.db.prepare(`SELECT json FROM fonts WHERE id = ?`).get(id) ??
      this.db.prepare(`SELECT json FROM deck_fonts WHERE id = ?`).get(id)) as { json: string } | undefined;
    if (r) return JSON.parse(r.json) as Font;
    const s = this.db.prepare(`SELECT json FROM stand_in_fonts WHERE id = ?`).get(id) as
      | { json: string }
      | undefined;
    return s && standInOf(s.json);
  }
  /**
   * Insert or replace the face with the same family/weight/style, unicode-range and scope: the subsets of one
   * Google family, weight and style are separate faces (design/27 §10), and a deck-embedded face (`scope`) never
   * replaces a library face or another deck's, nor the reverse (B3 fonts): a deck's faces are rows of `deck_fonts`,
   * the library's of `fonts`. A match's rows are written whole (`replaceStandIns`), never here.
   */
  upsertFont(f: Omit<Font, 'id'> & { id?: string }): Font {
    if (f.standIn) throw new Error('a match is stored with replaceStandIns');
    const range = f.unicodeRange ?? '';
    const existing = (
      f.scope
        ? this.db
            .prepare(
              `SELECT id, json FROM deck_fonts WHERE presentation_id = ? AND family = ? AND weight = ? AND style = ?`,
            )
            .all(f.scope, f.family, f.weight, f.style)
        : this.db
            .prepare(`SELECT id, json FROM fonts WHERE family = ? AND weight = ? AND style = ?`)
            .all(f.family, f.weight, f.style)
    ).find((r) => ((JSON.parse((r as { json: string }).json) as Font).unicodeRange ?? '') === range) as
      | { id: string }
      | undefined;
    const font = validate(Font, { ...f, id: existing?.id ?? f.id ?? newId() });
    if (font.scope)
      this.db
        .prepare(
          `INSERT INTO deck_fonts (id, presentation_id, family, weight, style, json, created_at)
           VALUES (?, ?, ?, ?, ?, ?, ?) ON CONFLICT(id) DO UPDATE SET json = excluded.json`,
        )
        .run(font.id, font.scope, font.family, font.weight, font.style, JSON.stringify(font), nowIso());
    else
      this.db
        .prepare(
          `INSERT INTO fonts (id, family, weight, style, json, created_at) VALUES (?, ?, ?, ?, ?, ?)
         ON CONFLICT(id) DO UPDATE SET json = excluded.json`,
        )
        .run(font.id, font.family, font.weight, font.style, JSON.stringify(font), nowIso());
    return font;
  }
  /** The deck of each face that came with one and was deleted since this start: its end is told where the deck goes. */
  private goneFaces = new Map<string, string>();
  deleteFont(id: string): Font | undefined {
    const f = this.getFont(id);
    if (f?.scope && this.access.on) {
      if (this.goneFaces.size >= GONE_FACES_KEPT) this.goneFaces.delete(this.goneFaces.keys().next().value!);
      this.goneFaces.set(id, f.scope);
    }
    const table = f?.standIn ? 'stand_in_fonts' : f?.scope ? 'deck_fonts' : 'fonts';
    if (f) this.db.prepare(`DELETE FROM ${table} WHERE id = ?`).run(id);
    return f;
  }

  /**
   * The library since `since` as deltas, or undefined when the hub cannot answer with deltas (unknown or
   * pruned seq, or a seq ahead of the hub): callers then fall back to the full snapshot.
   */
  changesSince(since: number, opts: ReadAs): LibrarySnapshotDelta | undefined {
    const seq = this.seq();
    if (!Number.isInteger(since) || since < 0 || since > seq) return undefined;
    const may = this.reader(opts);
    // A copy from before someone lost something may hold what this reader lost: it is not patched, it is read again.
    if (may && since < this.access.since()) return undefined;
    if (since === seq) return { seq, since, changes: [] };
    if (since < this.oldestChangeSeq()) return undefined;
    const rows = this.db
      .prepare(`SELECT seq, kind, id, deleted FROM library_changes WHERE seq > ? ORDER BY seq, rowid`)
      .all(since) as { seq: number; kind: LibraryKind; id: string; deleted: number }[];
    // Only the latest change of each entity matters; the entity itself is read fresh.
    const latest = new Map<string, { kind: LibraryKind; id: string }>();
    for (const r of rows) {
      const key = `${r.kind}:${r.id}`;
      latest.delete(key);
      latest.set(key, { kind: r.kind, id: r.id });
    }
    const changes: LibrarySnapshotDelta['changes'] = [];
    for (const { kind, id } of latest.values()) {
      const setting = kind === 'settings' ? settingIn(id, opts.room ?? MAIN_ROOM) : undefined;
      if (kind === 'settings' && !setting) continue;
      let entity = this.entity(kind, id, opts.withTokens);
      if (entity === undefined) {
        if (kind !== 'settings' && kind !== 'job' && (!may || may.had(kind, id)))
          changes.push({ kind, id, deleted: true });
        continue;
      }
      const access = may?.see(kind, id, entity);
      if (may && !access) continue;
      if (may && kind === 'settings') {
        entity = settingFor(setting as SettingsKey, entity, opts.viewer!);
        if (entity === undefined) continue;
      }
      if (may && kind === 'presentation') entity = this.forReader(opts.viewer!, entity as Presentation);
      const rev = (entity as { rev?: number }).rev;
      changes.push({
        kind: kind as LibrarySnapshotDelta['changes'][number]['kind'],
        id: setting ?? id,
        rev,
        entity,
        ...(access && access !== true ? { access } : {}),
      });
    }
    return { seq, since, changes };
  }

  /**
   * What one reader may have of the library (design/34 §6); undefined: everything, and nothing said about access (a hub
   * without accounts). `see`: the item's access, `true` for a kind that has none, undefined when it is not theirs to
   * know of. `had`: may they be told that a deleted item is gone?
   */
  private reader(opts: ReadAs):
    | {
        see(kind: LibraryKind, id: string, entity: unknown): ItemAccess | true | undefined;
        had(kind: LibraryKind, id: string): boolean;
      }
    | undefined {
    const { access } = this;
    const v = opts.viewer ?? { kind: 'all' };
    if (!access.on || v.kind === 'all') return undefined;
    return {
      see: (kind, id, entity) => {
        if (kind === 'presentation' || kind === 'folder' || kind === 'media' || kind === 'job')
          return accessOf(v, access.grants(kind, id), opts.app);
        if (kind === 'playlist' || kind === 'playlistFolder') return mayBooth(v) || undefined;
        const deck = kind === 'font' ? (entity as Font).scope : undefined;
        if (deck) return levelOf(v, access.grants('presentation', deck), opts.app) ? true : undefined;
        return v.kind === 'none' ? undefined : true;
      },
      had: (kind, id) => {
        if (kind === 'presentation' || kind === 'folder' || kind === 'media' || kind === 'job')
          return !!levelOf(v, access.goneGrants(kind, id), opts.app);
        return kind === 'playlist' || kind === 'playlistFolder' ? mayBooth(v) : v.kind !== 'none';
      },
    };
  }

  /** A deck as this reader may have it: whoever only looks at Booth does not get its notes (`onlyLooks`). */
  forReader(v: Viewer, p: Presentation): Presentation {
    if (v.kind !== 'person' || v.booth !== 'view') return p;
    return onlyLooks(v, this.access.grants('presentation', p.id)) ? withoutNotes(p) : p;
  }

  private entity(kind: LibraryKind, id: string, withTokens: boolean): unknown {
    switch (kind) {
      case 'presentation':
        return this.presentations.get(id);
      case 'playlist':
        return this.playlists.get(id);
      case 'playlistFolder':
        return this.playlistFolders.get(id);
      case 'media':
        return this.media.get(id);
      case 'theme':
        return this.themes.get(id);
      case 'folder':
        return this.folders.get(id);
      case 'font': {
        const f = this.getFont(id);
        if (f?.standIn && !this.visibleStandIns().has(id)) return undefined;
        return f?.scope && !this.embeddedFonts ? undefined : f;
      }
      case 'settings': {
        if (id === 'rooms') return this.rooms();
        const [key, room] = id.split('@') as [SettingsKey, string?];
        if (!SETTINGS_KEYS.includes(key)) return undefined;
        const v = this.getSetting(key, room);
        return key === 'outputs' && !withTokens ? (v as Output[]).map(({ token: _t, ...o }) => o) : v;
      }
      default:
        return undefined;
    }
  }

  snapshot(opts: ReadAs): LibrarySnapshot {
    const mine = this.getSettings(opts.room);
    const settings = opts.withTokens ? mine : stripTokens(mine);
    const all = {
      seq: this.seq(),
      presentations: this.presentations.list(),
      playlists: this.playlists.list(),
      media: this.media.list(),
      fonts: this.listFonts(),
      themes: this.themes.list(),
      folders: this.folders.list(),
      playlistFolders: this.playlistFolders.list(),
      settings,
    };
    const v = opts.viewer ?? { kind: 'all' };
    const decks = this.access.visible(v, 'presentation', opts.app);
    const folders = this.access.visible(v, 'folder', opts.app);
    const media = this.access.visible(v, 'media', opts.app);
    if (!decks || !folders || !media) return all;
    const { playlistFolders, ...rest } = all;
    return {
      ...rest,
      ...(mayBooth(v) ? { playlistFolders } : {}),
      presentations: all.presentations.filter((p) => decks.has(p.id)).map((p) => this.forReader(v, p)),
      playlists: mayBooth(v) ? all.playlists : [],
      media: all.media.filter((m) => media.has(m.id)),
      fonts: all.fonts.filter((f) => !f.scope || decks.has(f.scope)),
      themes: v.kind === 'none' ? [] : all.themes,
      folders: all.folders.filter((f) => folders.has(f.id)),
      settings: settingsFor(settings, v),
      access: {
        presentations: Object.fromEntries(decks),
        folders: Object.fromEntries(folders),
        media: Object.fromEntries(media),
      },
    };
  }

  /**
   * The size of a full library snapshot (`GET /library/snapshot`, every presentation to every operator) in
   * bytes, summed from the stored JSON without parsing an entity: hub health reports it (design/27 §3.4).
   * It matches `JSON.stringify(snapshot())` to within a few bytes per entity.
   */
  snapshotStats(): { snapshotBytes: number; presentations: number } {
    let bytes = `{"seq":${this.seq()},"settings":{}}`.length;
    let presentations = 0;
    const sum = (table: string) =>
      this.db
        .prepare(`SELECT COUNT(*) AS n, COALESCE(SUM(LENGTH(CAST(json AS BLOB))), 0) AS b FROM ${table}`)
        .get() as { n: number; b: number };
    for (const table of SNAPSHOT_TABLES) {
      const r = sum(table);
      // the deck-embedded faces are listed with the library's while the switch is on
      if (table === 'fonts' && this.embeddedFonts) {
        const d = sum('deck_fonts');
        r.n += d.n;
        r.b += d.b;
      }
      // and the matches that draw
      if (table === 'fonts') {
        const size = this.db.prepare(
          `SELECT LENGTH(CAST(json AS BLOB)) AS b FROM stand_in_fonts WHERE id = ?`,
        );
        for (const id of this.visibleStandIns()) {
          r.n++;
          r.b += (size.get(id) as { b: number }).b;
        }
      }
      // `,"<table>":[...]` with a comma between entities.
      bytes += r.b + Math.max(0, r.n - 1) + table.length + 6;
      if (table === 'presentations') presentations = r.n;
    }
    const s = this.db
      .prepare(
        `SELECT COUNT(*) AS n, COALESCE(SUM(LENGTH(CAST(json AS BLOB)) + LENGTH(key) + 3), 0) AS b FROM settings`,
      )
      .get() as { n: number; b: number };
    bytes += s.b + Math.max(0, s.n - 1);
    return { snapshotBytes: bytes, presentations };
  }
}

/** A stored row of a match, or undefined when its JSON or its `standIn` is damaged. */
function standInOf(json: string): Font | undefined {
  try {
    const f = JSON.parse(json) as Font;
    return FontStandIn.safeParse(f.standIn).success ? f : undefined;
  } catch {
    return undefined;
  }
}

const GONE_FACES_KEPT = 5000;

/** The entity tables a library snapshot lists in full. */
const SNAPSHOT_TABLES = [
  'presentations',
  'playlists',
  'media',
  'fonts',
  'themes',
  'folders',
  'playlist_folders',
] as const;

/** Who reads the library, and in which app; no viewer: the hub itself, everything. */
/** Changes of the library as `room` hears them: of the settings, its own and the church's. */
export function changesIn(room: string, changes: Change[]): Change[] {
  if (!changes.some((c) => c.kind === 'settings')) return changes;
  return changes.flatMap((c) => {
    if (c.kind !== 'settings') return [c];
    const id = settingIn(c.id, room);
    return id === undefined ? [] : [id === c.id ? c : { ...c, id }];
  });
}

/** `room`: whose screens, sound and lights (default the first room's). */
export type ReadAs = { withTokens: boolean; viewer?: Viewer; app?: OrdoApp; room?: string };

/**
 * The settings a reader gets. Someone who may not open Booth gets what drawing and editing a deck needs (the venue's
 * general settings and looks) and Booth's own settings as they are out of the box: the outputs, the stage's surfaces and
 * the shortcuts say how the booth is set up.
 */
export function settingsFor(s: Settings, v: Viewer): Settings {
  if (mayBooth(v)) return s;
  const out = {} as Record<SettingsKey, unknown>;
  for (const k of SETTINGS_KEYS) out[k] = settingFor(k, s[k], v) ?? BOOTH_SETTINGS[k];
  return { ...out, ...(s.rooms ? { rooms: s.rooms } : {}) } as Settings;
}
/** One of them; undefined: this reader is not told of it. */
export function settingFor(key: SettingsKey, value: unknown, v: Viewer): unknown {
  return mayBooth(v) || !(key in BOOTH_SETTINGS) ? value : undefined;
}
const BOOTH_SETTINGS: Partial<Settings> = {
  outputs: [],
  audio: DEFAULT_AUDIO,
  keymap: DEFAULT_KEYMAP,
  surfaces: DEFAULT_SURFACES,
  phones: DEFAULT_PHONES,
  music: [],
  guests: DEFAULT_GUESTS,
};

export function stripTokens(s: Settings): Settings {
  return { ...s, outputs: s.outputs.map(({ token: _t, ...o }) => o) };
}
