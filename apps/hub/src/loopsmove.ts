import {
  type FormerLoops,
  LOOP_DEFAULT_MS,
  loopedPlaylist,
  loopTimeOf,
  type Playlist,
  type Presentation,
  unlooped,
} from '@ordo/domain';
import type { Logger } from 'pino';
import type { Backups } from './backup.ts';
import { type DB, writeTx } from './db.ts';
import { errorMessage } from './errors.ts';
import type { Change, Library } from './library.ts';
import { repairPhoneBoxes } from './phoneboxes.ts';
import { moveStageTimers } from './stagetimersmove.ts';

/*
 * The library's announcement loops become decks, and what showed them in playlists loops that hold those decks
 * (design/37 §6). Once for a library, after a backup of its own, and never while a service is live.
 */

/** `meta` key: this library's loops are in its playlists. */
const MOVED = 'loops_in_playlists';

/** Whether the library has no loops of its own any more. One without any (a new one) never had to be moved. */
export function loopsMoved(db: DB): boolean {
  if (db.prepare(`SELECT 1 FROM meta WHERE key = ?`).get(MOVED)) return true;
  if (libraryLoops(db).size) return false;
  noteMoved(db);
  return true;
}
const noteMoved = (db: DB) =>
  db.prepare(`INSERT OR IGNORE INTO meta (key, value) VALUES (?, ?)`).run(MOVED, new Date().toISOString());

/** The loops of the library, those in the trash too: a playlist goes on naming a deck that is there. */
function libraryLoops(db: DB): Map<string, number> {
  const out = new Map<string, number>();
  const add = (id: string, ms: number | null) =>
    out.set(
      id,
      typeof ms === 'number' && ms > 0 ? loopTimeOf({ loop: { defaultSlideMs: ms } }) : LOOP_DEFAULT_MS,
    );
  for (const r of db
    .prepare(
      `SELECT id, json_extract(json, '$.loop.defaultSlideMs') AS ms FROM presentations WHERE kind = 'loop'`,
    )
    .all() as { id: string; ms: number | null }[])
    add(r.id, r.ms);
  for (const r of db
    .prepare(
      `SELECT id, json_extract(json_extract(row, '$.json'), '$.loop.defaultSlideMs') AS ms FROM trash_items
        WHERE kind = 'presentation' AND json_extract(row, '$.kind') = 'loop'`,
    )
    .all() as { id: string; ms: number | null }[])
    add(r.id, r.ms);
  return out;
}

/** The move itself, all of it or nothing. What has changed is told to everyone afterwards. */
export function moveLoops(lib: Library): { decks: number; playlists: number } {
  const { db } = lib;
  const changes: Change[] = [];
  const n = writeTx(db, () => {
    const former: FormerLoops = libraryLoops(db);
    let playlists = 0;
    if (former.size) {
      const versions = db.prepare(`SELECT playlist_id AS id, rev, json FROM playlist_revisions`).all() as {
        id: string;
        rev: number;
        json: string;
      }[];
      const setVersion = db.prepare(
        `UPDATE playlist_revisions SET json = ? WHERE playlist_id = ? AND rev = ?`,
      );
      for (const v of versions) {
        const was = JSON.parse(v.json) as Playlist;
        const now = loopedPlaylist(was, former);
        if (now !== was) setVersion.run(JSON.stringify(now), v.id, v.rev);
      }
      // Written past the schema: a playlist with something in it that no save would take keeps it.
      const set = db.prepare(`UPDATE playlists SET json = ?, rev = rev + 1 WHERE id = ?`);
      for (const r of db.prepare(`SELECT id, json FROM playlists`).all() as { id: string; json: string }[]) {
        const was = JSON.parse(r.json) as Playlist;
        const now = loopedPlaylist(was, former);
        if (now === was) continue;
        set.run(JSON.stringify(now), r.id);
        playlists++;
        const entity = lib.playlists.must(r.id);
        changes.push({ kind: 'playlist', id: r.id, rev: entity.rev, entity });
      }
      lib.loopsMoved = true;
      const at = db.prepare(`UPDATE presentations SET updated_at = ? WHERE id = ?`);
      for (const id of former.keys()) {
        const p = lib.presentations.get(id);
        if (!p) continue;
        lib.saveAsWas(p);
        // Nobody changed it: it stays where it is in a list by date.
        if (p.updatedAt) at.run(p.updatedAt, id);
        const entity = lib.presentations.must(id);
        changes.push({ kind: 'presentation', id, rev: entity.rev, entity });
      }
    }
    noteMoved(db);
    return { decks: former.size, playlists };
  });
  lib.loopsMoved = true;
  if (changes.length) lib.emit(changes);
  return n;
}

/** A deck's row out of the trash, which may be from before the move. */
export function rowUnlooped<R extends { json: string }>(row: R): R {
  const p = JSON.parse(row.json) as Presentation;
  return p.kind === 'loop' ? { ...row, kind: 'slides', json: JSON.stringify(unlooped(p)) } : row;
}

/** Does it when it can: once the state of the service is known and nothing is live. */
export class LoopsMove {
  private lib: Library;
  private backups: Pick<Backups, 'run'>;
  private opts: { known: () => boolean; live: () => string; log: Logger };
  private running = false;
  private stopped = false;
  /** The boxes were looked at since the start. */
  private boxes = false;
  constructor(
    lib: Library,
    backups: Pick<Backups, 'run'>,
    opts: { known: () => boolean; live: () => string; log: Logger },
  ) {
    this.lib = lib;
    this.backups = backups;
    this.opts = opts;
  }

  start(): void {
    void this.run();
  }
  onLiveMode(): void {
    void this.run();
  }
  stop(): void {
    this.stopped = true;
  }

  /** What is put right in a library that has moved: the stage timers once, words made on a phone at each start. */
  private setRight(): void {
    this.stageTimers();
    if (this.boxes) return;
    this.boxes = true;
    try {
      const decks = repairPhoneBoxes(this.lib, (id, e) =>
        this.opts.log.warn(
          { id, err: errorMessage(e) },
          'the words of a phone could not be given their size',
        ),
      );
      if (decks) this.opts.log.info({ decks }, 'words added on a phone have their size now');
    } catch (e) {
      this.opts.log.error({ err: errorMessage(e) }, 'words added on a phone could not be looked at');
    }
  }

  private stageTimers(): void {
    try {
      const playlists = moveStageTimers(this.lib);
      if (playlists) this.opts.log.info({ playlists }, 'countdowns have a stage timer of their own now');
    } catch (e) {
      this.opts.log.error({ err: errorMessage(e) }, 'stage timers could not be added; tried again later');
    }
  }

  async run(): Promise<void> {
    const ready = () => !this.stopped && this.opts.known() && this.opts.live() !== 'live';
    if (this.running || !ready()) return;
    if (this.lib.loopsMoved) return this.setRight();
    this.running = true;
    try {
      const { file } = await this.backups.run();
      // A service began while the backup was made: when it ends.
      if (!ready()) return;
      const n = moveLoops(this.lib);
      this.opts.log.info({ ...n, backup: file }, "the library's loops are in its playlists now");
      this.setRight();
    } catch (e) {
      this.opts.log.error(
        { err: errorMessage(e) },
        'loops could not be moved to the playlists; tried again later',
      );
    } finally {
      this.running = false;
    }
  }
}
