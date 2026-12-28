import type { Media } from '@ordo/domain';
import type { MediaSettings, RevisionInfo } from '@ordo/protocol';
import { type DB, nowIso } from './db.ts';
import { gone } from './errors.ts';

const KEPT = 50;
const WORDS: Record<keyof MediaSettings, string> = {
  name: 'Name',
  tags: 'Tags',
  loop: 'Loop',
  isBackground: 'Background',
  midi: 'Lighting',
  audio: 'Sound',
  trim: 'Trim',
};
const settingsOf = (m: Media): MediaSettings => ({
  name: m.name,
  tags: m.tags,
  loop: m.loop,
  isBackground: m.isBackground,
  midi: m.midi,
  audio: m.audio,
  trim: m.trim,
});
type Row = { rev: number; json: string; saved_by: string | null; saved_at: string };

/** What people set on a media item, version by version (design/39 step 3). Its files are not in it. */
export class MediaHistory {
  private db: DB;
  constructor(db: DB) {
    this.db = db;
  }

  /** `was` and `now`: the item before and after somebody's save. */
  saved(was: Media, now: Media, by?: string): void {
    const [a, b] = [JSON.stringify(settingsOf(was)), JSON.stringify(settingsOf(now))];
    if (a === b) return;
    // Saved before there was a history: what was there is the first version.
    if (!this.db.prepare(`SELECT 1 FROM media_revisions WHERE media_id = ? LIMIT 1`).get(now.id))
      this.write(now.id, was.rev ?? 0, a, was.updatedAt ?? nowIso());
    this.write(now.id, now.rev ?? 0, b, nowIso(), by);
    this.db
      .prepare(
        `DELETE FROM media_revisions WHERE media_id = @id AND rev NOT IN
           (SELECT rev FROM media_revisions WHERE media_id = @id ORDER BY rev DESC LIMIT ${KEPT})`,
      )
      .run({ id: now.id });
  }

  private write(id: string, rev: number, json: string, at: string, by?: string): void {
    this.db
      .prepare(
        `INSERT OR REPLACE INTO media_revisions (media_id, rev, json, saved_by, saved_at) VALUES (?, ?, ?, ?, ?)`,
      )
      .run(id, rev, json, by ?? null, at);
  }

  /** Newest first; `title` says what each changed. */
  list(id: string): RevisionInfo[] {
    const rows = this.db
      .prepare(
        `SELECT rev, json, saved_by, saved_at FROM media_revisions WHERE media_id = ? ORDER BY rev DESC`,
      )
      .all(id) as Row[];
    const docs = rows.map((r) => JSON.parse(r.json) as MediaSettings);
    return rows.map((r, i) => ({
      rev: r.rev,
      savedAt: r.saved_at,
      savedBy: r.saved_by ?? undefined,
      title: docs[i + 1]
        ? (Object.keys(WORDS) as (keyof MediaSettings)[])
            .filter((k) => JSON.stringify(docs[i]![k]) !== JSON.stringify(docs[i + 1]![k]))
            .map((k) => WORDS[k])
            .join(', ')
        : '',
    }));
  }

  revision(id: string, rev: number): MediaSettings {
    const r = this.db
      .prepare(`SELECT json FROM media_revisions WHERE media_id = ? AND rev = ?`)
      .get(id, rev) as { json: string } | undefined;
    if (!r) throw gone('version');
    return JSON.parse(r.json) as MediaSettings;
  }
}
