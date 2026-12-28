import type { DB } from './db.ts';

/*
 * What a computer did while it could not reach the hub comes home with an id for each change (`HEADER_CHANGE`,
 * design/42 §5). The hub writes the id down with the change, in one step, so the same one sent again, also by the spare
 * laptop that ran the same weekend, is answered with what it made and does nothing more.
 */

/** Longer than any computer keeps a change it has sent, or stays away with one. */
const KEEP_MS = 400 * 24 * 3600_000;

export type TakenKind = 'presentation' | 'playlist' | 'media';

export class TakenChanges {
  private db: DB;
  constructor(db: DB) {
    this.db = db;
  }

  /** What the change made here before; undefined: it is new. */
  entity(kind: TakenKind, change: string | undefined): string | undefined {
    if (!change) return undefined;
    const r = this.db
      .prepare(`SELECT entity_id FROM taken_changes WHERE id = ? AND kind = ?`)
      .get(change, kind) as { entity_id: string } | undefined;
    return r?.entity_id;
  }

  /** To be called in the transaction that makes it. */
  add(kind: TakenKind, change: string | undefined, entity: string): void {
    if (!change) return;
    const now = Date.now();
    this.db
      .prepare(`INSERT OR IGNORE INTO taken_changes (id, kind, entity_id, taken_at) VALUES (?, ?, ?, ?)`)
      .run(change, kind, entity, now);
    this.db.prepare(`DELETE FROM taken_changes WHERE taken_at < ?`).run(now - KEEP_MS);
  }
}
