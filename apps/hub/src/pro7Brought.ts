import type { Playlist } from '@ordo/domain';
import type { Pro7Brought } from '@ordo/importers';
import type { DB } from './db.ts';

/**
 * What the last ProPresenter import brought (`pro7_imports`, design/40 §5.3), so that the next one tells what changed in
 * ProPresenter from what changed in ordo. A row stays while its item is in the trash, and is there again with it.
 */
export class Pro7Memory {
  private db: DB;
  constructor(db: DB) {
    this.db = db;
  }

  private get(kind: 'presentation' | 'playlist', id: string): unknown {
    const r = this.db.prepare(`SELECT json FROM pro7_imports WHERE kind = ? AND id = ?`).get(kind, id) as
      | { json: string }
      | undefined;
    return r && JSON.parse(r.json);
  }
  private put(kind: 'presentation' | 'playlist', id: string, value: unknown): void {
    this.db
      .prepare(`INSERT OR REPLACE INTO pro7_imports (kind, id, json) VALUES (?, ?, ?)`)
      .run(kind, id, JSON.stringify(value));
  }

  presentation = (id: string): Pro7Brought | undefined =>
    this.get('presentation', id) as Pro7Brought | undefined;
  keepPresentation = (id: string, b: Pro7Brought): void => this.put('presentation', id, b);
  playlist = (id: string): Playlist | undefined => this.get('playlist', id) as Playlist | undefined;
  keepPlaylist = (id: string, p: Playlist): void => this.put('playlist', id, p);

  /** Rows of items that are neither in the library nor in the trash. */
  tidy(): void {
    this.db.exec(`DELETE FROM pro7_imports WHERE
      NOT EXISTS (SELECT 1 FROM trash_items t WHERE t.kind = pro7_imports.kind AND t.id = pro7_imports.id)
      AND NOT (kind = 'presentation' AND id IN (SELECT id FROM presentations))
      AND NOT (kind = 'playlist' AND id IN (SELECT id FROM playlists))`);
  }
}
