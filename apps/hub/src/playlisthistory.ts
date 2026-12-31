import { type Playlist, withoutActionRows } from '@ordo/domain';
import type { RevisionInfo } from '@ordo/protocol';
import { type DB, nowIso } from './db.ts';
import { gone } from './errors.ts';
import { placeOf } from './playlistfolders.ts';
import { pinnedRevs } from './services.ts';

/** What one person changes in a playlist within this long is one version: the pages save after every change. */
const FOLD_MS = 2 * 60_000;
/** Kept: the newest of them and all of the last month, but never more than `MOST`. */
const NEWEST = 50;
const MONTH_MS = 30 * 86_400_000;
const MOST = 200;

type Row = { rev: number; json: string; saved_by: string | null; saved_at: string; since: number };

/**
 * The versions of the playlists (design/28 §17.2 step 4), and the time their service begins. It is what the playlists'
 * table calls when one is stored (`EntityHooks`), so every save is in the history, in the save's own transaction, whoever
 * makes it: a page, an import, a song that was split.
 */
export class PlaylistHistory {
  private db: DB;
  constructor(db: DB) {
    this.db = db;
  }

  saved = (p: Playlist, was: Playlist | undefined, by: string | undefined): void => {
    const now = Date.now();
    const before = was && this.row(p.id, was.rev);
    // Saved before there was a history, or by an older hub.
    if (was && !before) this.write(was, undefined, now);
    // The first version stays, however soon the next one comes: it is what was there.
    const folds =
      !!before &&
      before.rev > 1 &&
      by !== undefined &&
      before.saved_by === by &&
      now - before.since < FOLD_MS &&
      !this.pinned(p.id, before.rev);
    if (folds)
      this.db
        .prepare(`DELETE FROM playlist_revisions WHERE playlist_id = ? AND rev = ?`)
        .run(p.id, before.rev);
    this.write(p, by, folds ? before.since : now);
    this.db
      .prepare(
        `DELETE FROM playlist_revisions WHERE playlist_id = @id AND rev NOT IN ${pinnedRevs('playlist', '@id')} AND (
           (saved_at < @cut AND rev NOT IN
             (SELECT rev FROM playlist_revisions WHERE playlist_id = @id ORDER BY rev DESC LIMIT ${NEWEST}))
           OR rev NOT IN
             (SELECT rev FROM playlist_revisions WHERE playlist_id = @id ORDER BY rev DESC LIMIT ${MOST}))`,
      )
      .run({ id: p.id, cut: new Date(now - MONTH_MS).toISOString() });
  };

  aside = {
    take: (p: Playlist): Playlist => {
      // Where it is filed changes by a call of its own (playlistfolders.ts), never by a save.
      const { serviceTime, folderId: _f, ...rest } = p;
      if (serviceTime)
        this.db
          .prepare(`INSERT OR REPLACE INTO playlist_times (playlist_id, service_time) VALUES (?, ?)`)
          .run(p.id, serviceTime);
      else this.db.prepare(`DELETE FROM playlist_times WHERE playlist_id = ?`).run(p.id);
      return rest;
    },
    give: (p: Playlist): Playlist => {
      const r = this.db.prepare(`SELECT service_time FROM playlist_times WHERE playlist_id = ?`).get(p.id) as
        | { service_time: string }
        | undefined;
      const { folderId: _f, ...rest } = p;
      const folderId = placeOf(this.db, p.id);
      return {
        ...rest,
        ...(r ? { serviceTime: r.service_time } : {}),
        ...(folderId ? { folderId } : {}),
      };
    },
  };

  /** The versions so far stay as they are: the next save is a version of its own. */
  close(id: string): void {
    this.db.prepare(`UPDATE playlist_revisions SET since = 0 WHERE playlist_id = ?`).run(id);
  }

  /** Whether a running service began with this version: what was changed in it is compared against it. */
  private pinned(id: string, rev: number): boolean {
    return !!this.db
      .prepare(`SELECT 1 FROM pinned_revisions WHERE kind = 'playlist' AND id = ? AND rev = ? LIMIT 1`)
      .get(id, rev);
  }

  private write({ folderId: _f, ...p }: Playlist, by: string | undefined, since: number): void {
    this.db
      .prepare(
        `INSERT OR REPLACE INTO playlist_revisions (playlist_id, rev, json, saved_by, saved_at, since) VALUES (?, ?, ?, ?, ?, ?)`,
      )
      .run(p.id, p.rev, JSON.stringify(p), by ?? null, p.updatedAt ?? nowIso(), since);
  }

  private row(id: string, rev: number): Row | undefined {
    return this.db
      .prepare(`SELECT * FROM playlist_revisions WHERE playlist_id = ? AND rev = ?`)
      .get(id, rev) as Row | undefined;
  }

  /** Who saved the first version; null: nobody said. undefined: it is not kept any more. */
  firstBy(id: string): string | null | undefined {
    return this.row(id, 1)?.saved_by;
  }

  /** The versions, newest first. */
  list(id: string): RevisionInfo[] {
    const rows = this.db
      .prepare(
        `SELECT rev, json_extract(json, '$.name') AS name, saved_by, saved_at FROM playlist_revisions
         WHERE playlist_id = ? ORDER BY rev DESC`,
      )
      .all(id) as (Row & { name: string })[];
    return rows.map((r) => ({
      rev: r.rev,
      savedAt: r.saved_at,
      savedBy: r.saved_by ?? undefined,
      title: r.name,
    }));
  }

  revision(id: string, rev: number): Playlist {
    const r = this.row(id, rev);
    if (!r) throw gone('version');
    const p = JSON.parse(r.json) as Playlist;
    return { ...p, items: withoutActionRows(p.items) };
  }
}
