import {
  Presentation,
  Playlist,
  Media,
  Theme,
  type Font,
  DEFAULT_GENERAL,
  DEFAULT_THEME,
  DEFAULT_LOOKS,
  DEFAULT_AUDIO,
  DEFAULT_KEYMAP,
  DEFAULT_SURFACES,
  DEFAULT_PHONES,
  DEFAULT_SERVICE_PARTS,
  DEFAULT_MOTION,
  DEFAULT_GUESTS,
  DEFAULT_NEW_ITEMS,
  upgradeStoredSurfaces,
  Look,
  Output,
  MAIN_ROOM,
  settingId,
  isRoomSetting,
  forRoom,
  Room,
  newId,
  fromRoom,
  unlooped,
  withoutActionRows,
  PRERENDER_LIMITS,
  settingIn,
  withTemplateOf,
} from '@ordo/domain';
import { EMBEDDED_FONTS_ON } from '@ordo/pptx-scene/version.ts';
import type {
  LibraryKind,
  Folder,
  Settings,
  SettingsKey,
  RevisionInfo,
  LibrarySnapshotDelta,
  ItemAccess,
  LibrarySnapshot,
  OrdoApp,
} from '@ordo/protocol';
import { z } from 'zod';
import {
  type Grants,
  type AccessNotice,
  AccessStore,
  accessOf,
  mayBooth,
  levelOf,
  type Viewer,
  onlyLooks,
  withoutNotes,
} from './access.ts';
import { BandStore } from './bandstore.ts';
import { RefIndex } from './collect.ts';
import { type DB, ACCESS_UNTOLD_SQL, nowIso, writeTx, markRooms } from './db.ts';
import { EntityTable } from './entitytable.ts';
import { HttpError, notFound, badRequest, gone } from './errors.ts';
import { FileRows } from './filerows.ts';
import { FontRows } from './fontrows.ts';
import {
  defaultOutputs,
  SETTINGS_KEYS,
  SETTINGS_SCHEMAS,
  newToken,
  settingsProblems,
  settingFor,
  stripTokens,
  settingsFor,
} from './librarysettings.ts';
import { loopsMoved } from './loopsmove.ts';
import { Places } from './places.ts';
import { PlaylistFolders } from './playlistfolders.ts';
import { PlaylistHistory } from './playlisthistory.ts';
import { PrerenderIndex } from './prerenders.ts';
import { Pro7Memory } from './pro7Brought.ts';
import { RevisionSummaries } from './revisions.ts';
import { Services, pinnedRevs } from './services.ts';
import { SettingsHistory } from './settingshistory.ts';
import { NAMED_MAX, SlideFileIndex } from './slidefiles.ts';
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

/** Automatic saves of one person within this long are one revision in the history. */
const AUTO_FOLD_MS = 10 * 60_000;

/** A save names slide files the hub does not have: the client sends them, then saves again. */
export function slideFilesMissing(refs: readonly string[]): HttpError {
  return new HttpError(409, 'slide_files_missing', "Upload the slides' full copies first.", {
    refs: [...new Set(refs)].slice(0, NAMED_MAX),
  });
}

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
  /** The fonts: its own, those of decks, and the matches. */
  readonly fonts: FontRows;
  /** The rows of its files (store.ts keeps the blobs). */
  readonly files: FileRows;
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
    this.playlists = new EntityTable(db, 'playlists', Playlist, (p) => ({ name: p.name }), {
      // One stored before design/47 is as the next save will have it.
      read: (p) => (p.items ? { ...p, items: withoutActionRows(p.items) } : p),
      saved: this.playlistHistory.saved,
      aside: this.playlistHistory.aside,
    });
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
    this.fonts = new FontRows(db, access, this.embeddedFonts);
    this.files = new FileRows(db, this.refs, this.slideFiles);
    this.seed(opts.timeZone);
    this.bibleKey();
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
    const changes = this.withGrants([...batch, ...this.fonts.matchesNamedBy(batch)]);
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
        (c.entity as Font | undefined)?.scope ?? (c.deleted ? this.fonts.deckOfGone(c.id) : undefined);
      if (deck)
        c.grants = access.grants('presentation', deck) ?? access.goneGrants('presentation', deck) ?? {};
    }
    if (this.embeddedFonts)
      // A new deck's faces are stored before the deck is, when nobody had it yet: they are told again with it.
      for (const c of [...out])
        if (c.kind === 'presentation' && !c.deleted && (c.was || c.rev === 1))
          for (const f of this.fonts.scopedFonts(c.id))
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

  /** 0.50.0: F6 is the Bible's in a keymap from before, once, where it does nothing yet. Who takes it off is not given it again. */
  private bibleKey(): void {
    const done = this.db.prepare(`INSERT OR IGNORE INTO meta (key, value) VALUES ('bible_key', '1')`).run();
    if (!done.changes) return;
    const map = this.getSetting('keymap');
    if (map.F6 || Object.values(map).some((a) => a.id === 'biblePassage')) return;
    this.putInternal('keymap', { ...map, F6: DEFAULT_KEYMAP.F6 });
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
      serviceParts: [...DEFAULT_SERVICE_PARTS],
      guests: DEFAULT_GUESTS,
      newItems: DEFAULT_NEW_ITEMS,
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
      serviceParts: [...DEFAULT_SERVICE_PARTS],
      guests: DEFAULT_GUESTS,
      newItems: DEFAULT_NEW_ITEMS,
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
      withTemplateOf(cur, { ...old, id, rev: cur.rev, ...this.whereItIs(cur), ...(kind ? { kind } : {}) }),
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
        const f = this.fonts.getFont(id);
        if (f?.standIn && !this.fonts.visibleStandIns().has(id)) return undefined;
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
      fonts: this.fonts.listFonts(),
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
        for (const id of this.fonts.visibleStandIns()) {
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

/** Changes of the library as `room` hears them: of the settings, its own and the church's. */
export function changesIn(room: string, changes: Change[]): Change[] {
  if (!changes.some((c) => c.kind === 'settings')) return changes;
  return changes.flatMap((c) => {
    if (c.kind !== 'settings') return [c];
    const id = settingIn(c.id, room);
    return id === undefined ? [] : [id === c.id ? c : { ...c, id }];
  });
}

/**
 * Who reads the library, and in which app; no viewer: the hub itself, everything. `room`: whose screens, sound and
 * lights (default the first room's).
 */
export type ReadAs = { withTokens: boolean; viewer?: Viewer; app?: OrdoApp; room?: string };
