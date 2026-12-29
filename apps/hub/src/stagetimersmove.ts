import { type Playlist, type PlaylistItem, withStageTimerLike } from '@ordo/domain';
import { type DB, writeTx } from './db.ts';
import type { Change, Library } from './library.ts';

/*
 * The audience's countdown is not on the stage any more (design/16 "Stage timer"). The countdowns that the playlists had
 * by then get a stage timer with the same time, so that the stage goes on counting. Once for a library: whoever takes
 * one off afterwards has it off.
 */

/** `meta` key: this library's countdowns have their stage timers. */
const MOVED = 'stage_timers_apart';

export function moveStageTimers(lib: Pick<Library, 'db' | 'playlists' | 'emit'>): number {
  const { db } = lib;
  if (moved(db)) return 0;
  const changes: Change[] = [];
  writeTx(db, () => {
    // Written past the schema: a playlist with something in it that no save would take keeps it.
    const set = db.prepare(`UPDATE playlists SET json = ?, rev = rev + 1 WHERE id = ?`);
    for (const r of db.prepare(`SELECT id, json FROM playlists`).all() as { id: string; json: string }[]) {
      const was = JSON.parse(r.json) as Playlist;
      const items = (was.items ?? []).map((it) => (counts(it) ? withStageTimerLike(it) : it));
      if (!items.some((it, i) => it !== was.items[i])) continue;
      set.run(JSON.stringify({ ...was, items }), r.id);
      const entity = lib.playlists.must(r.id);
      changes.push({ kind: 'playlist', id: r.id, rev: entity.rev, entity });
    }
    db.prepare(`INSERT OR IGNORE INTO meta (key, value) VALUES (?, ?)`).run(MOVED, new Date().toISOString());
  });
  if (changes.length) lib.emit(changes);
  return changes.length;
}

/** Whether it is an item that can have a countdown, with one that reads. */
const counts = (it: PlaylistItem | null): boolean => {
  if (!it || !('timer' in it || 'countdownTimer' in it)) return false;
  const t = 'timer' in it ? it.timer : 'countdownTimer' in it ? it.countdownTimer : undefined;
  return t?.kind === 'countdownTo' || t?.kind === 'countdownFor';
};

const moved = (db: DB): boolean => !!db.prepare(`SELECT 1 FROM meta WHERE key = ?`).get(MOVED);
