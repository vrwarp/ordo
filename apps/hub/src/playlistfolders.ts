import type { Playlist } from '@ordo/domain';
import type { Folder } from '@ordo/protocol';
import { PLAYLIST_FOLDER_DEPTH } from '@ordo/protocol';
import { type DB, writeTx } from './db.ts';
import { badRequest, conflict, gone } from './errors.ts';
import type { Change, Library } from './library.ts';

/**
 * The folders playlists are filed in (design/40 §7). They are Booth's: no owner, no shares. Where a playlist is filed is
 * kept beside it (`playlist_places`), so moving one makes no version of it, and a hub from before this goes on saving it.
 */
export function placeOf(db: DB, playlist: string): string | undefined {
  const r = db.prepare(`SELECT folder_id FROM playlist_places WHERE playlist_id = ?`).get(playlist) as
    | { folder_id: string }
    | undefined;
  return r?.folder_id;
}

export class PlaylistFolders {
  private lib: Library;
  constructor(lib: Library) {
    this.lib = lib;
  }
  private get table(): Library['playlistFolders'] {
    return this.lib.playlistFolders;
  }

  private told(ids: readonly string[]): Change[] {
    return ids.map((id) => {
      const entity = this.table.must(id);
      return { kind: 'playlistFolder', id, rev: entity.rev, entity };
    });
  }
  private toldPlaylists(ids: readonly string[]): Change[] {
    return ids.map((id) => {
      const entity = this.lib.playlists.must(id);
      return { kind: 'playlist', id, rev: entity.rev, entity };
    });
  }

  /** The folders above this one, the nearest first. */
  private above(id: string | undefined): string[] {
    const out: string[] = [];
    for (let at = id; at && !out.includes(at); at = this.table.get(at)?.parentId) out.push(at);
    return out;
  }
  /** How many levels of folders are below this one. */
  private below(id: string, all = this.table.list(), depth = 0): number {
    if (depth > PLAYLIST_FOLDER_DEPTH) return depth;
    const kids = all.filter((f) => f.parentId === id);
    return kids.length ? 1 + Math.max(...kids.map((k) => this.below(k.id, all, depth + 1))) : 0;
  }
  private fits(parentId: string | undefined, id?: string): void {
    if (!parentId) return;
    if (!this.table.has(parentId)) throw gone('folder');
    const above = this.above(parentId);
    if (id && above.includes(id)) throw conflict('A folder cannot go into itself.');
    if (above.length + 1 + (id ? this.below(id) : 0) > PLAYLIST_FOLDER_DEPTH)
      throw badRequest(`Folders can be ${PLAYLIST_FOLDER_DEPTH} levels deep at most.`);
  }

  create(f: Folder): Folder {
    const saved = writeTx(this.lib.db, () => {
      if (this.table.has(f.id)) throw conflict('This folder already exists');
      this.fits(f.parentId);
      return this.table.insert(f);
    });
    this.lib.emit(this.told([saved.id]));
    return saved;
  }

  /** Its name, and the folder it is in. Read and written in one step: two moves at once cannot make a circle. */
  update(id: string, f: Folder, rev?: number): Folder {
    const saved = writeTx(this.lib.db, () => {
      this.table.mustExist(id);
      this.fits(f.parentId, id);
      return this.table.update(id, f, rev);
    });
    this.lib.emit(this.told([id]));
    return saved;
  }

  /** What is in it moves up one level. */
  remove(id: string): void {
    const changes = writeTx(this.lib.db, () => {
      const { parentId } = this.table.must(id);
      const { db } = this.lib;
      const kids = this.table.list().filter((f) => f.parentId === id);
      for (const k of kids) this.table.update(k.id, { ...k, parentId });
      const inside = (
        db.prepare(`SELECT playlist_id FROM playlist_places WHERE folder_id = ?`).all(id) as {
          playlist_id: string;
        }[]
      ).map((r) => r.playlist_id);
      for (const p of inside) this.put(p, parentId);
      this.table.delete(id);
      const there = inside.filter((p) => this.lib.playlists.has(p));
      return [
        ...this.told(kids.map((k) => k.id)),
        ...this.toldPlaylists(there),
        { kind: 'playlistFolder', id, deleted: true } satisfies Change,
      ];
    });
    this.lib.emit(changes);
  }

  private put(playlist: string, folder: string | undefined): void {
    const { db } = this.lib;
    if (folder)
      db.prepare(`INSERT OR REPLACE INTO playlist_places (playlist_id, folder_id) VALUES (?, ?)`).run(
        playlist,
        folder,
      );
    else db.prepare(`DELETE FROM playlist_places WHERE playlist_id = ?`).run(playlist);
  }

  /** Files a playlist in a folder (undefined: at the top). It gets no new version. */
  file(playlist: string, folder: string | undefined): Playlist {
    writeTx(this.lib.db, () => {
      this.lib.playlists.mustExist(playlist);
      if (folder && !this.table.has(folder)) throw gone('folder');
      this.put(playlist, folder);
    });
    this.lib.emit(this.toldPlaylists([playlist]));
    return this.lib.playlists.must(playlist);
  }

  /**
   * An import brought a new playlist: into its folder, which is made when it is not there, with those above it. One that
   * is there keeps the name and the place it has in ordo.
   */
  fileImported(playlist: string, folder: string, folders: ReadonlyMap<string, Folder>): Change[] {
    const made: string[] = [];
    const make = (id: string, depth: number): boolean => {
      if (this.table.has(id)) return true;
      const f = folders.get(id);
      if (!f || depth > PLAYLIST_FOLDER_DEPTH) return false;
      const parentId = f.parentId && make(f.parentId, depth + 1) ? f.parentId : undefined;
      const deep = this.above(parentId).length >= PLAYLIST_FOLDER_DEPTH;
      this.table.insert({ id, name: f.name, ...(parentId && !deep ? { parentId } : {}) });
      made.push(id);
      return true;
    };
    if (make(folder, 0)) this.put(playlist, folder);
    return this.told(made);
  }
}
