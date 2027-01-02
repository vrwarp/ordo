/**
 * Until the migration `plans` a plan was called a playlist, in the tables and in what is stored in them. This gives all of it the
 * names of today, once. A hub from before must not open the folder any more: it would find no playlists, make the tables
 * again, and show an empty list (`PLANS_FORMAT`, db.ts).
 */
import { createHash } from 'node:crypto';
import { existsSync } from 'node:fs';
import { jsonWithPlanNames } from '@ordo/domain/storedPlans.ts';
import type Database from 'better-sqlite3';

type DB = Database.Database;

const has = (db: DB, table: string): boolean =>
  !!db.prepare(`SELECT 1 FROM sqlite_master WHERE type = 'table' AND name = ?`).get(table);

const TABLES = [
  ['playlists', 'plans'],
  ['playlist_revisions', 'plan_revisions'],
  ['playlist_times', 'plan_times'],
  ['playlist_folders', 'plan_folders'],
  ['playlist_places', 'plan_places'],
] as const;
const WITH_ID = ['plan_revisions', 'plan_times', 'plan_places', 'services', 'band_records'];
const WITH_KIND = [
  'library_changes',
  'pinned_revisions',
  'pro7_imports',
  'taken_changes',
  'trash',
  'trash_items',
];

/**
 * The tables, columns and kinds. Like every migration it may run again: the ones before it have then made the old tables
 * once more, and these are empty. The triggers and the index are made again, as their own names said it too.
 */
function renameTables(db: DB): void {
  db.exec(`
DROP TRIGGER IF EXISTS playlists_gone;
DROP TRIGGER IF EXISTS playlist_places_gone;
DROP INDEX IF EXISTS playlist_places_folder;`);
  for (const [was, now] of TABLES) {
    if (!has(db, was)) continue;
    if (!has(db, now)) db.exec(`ALTER TABLE ${was} RENAME TO ${now}`);
    else if (db.prepare(`SELECT 1 FROM ${was} LIMIT 1`).get())
      throw new Error(`The library has both ${was} and ${now}. Restore a backup.`);
    else db.exec(`DROP TABLE ${was}`);
  }
  for (const table of WITH_ID)
    if (db.prepare(`SELECT 1 FROM pragma_table_info(?) WHERE name = 'playlist_id'`).get(table))
      db.exec(`ALTER TABLE ${table} RENAME COLUMN playlist_id TO plan_id`);
  for (const table of WITH_KIND)
    if (has(db, table)) {
      const to = db.prepare(`UPDATE ${table} SET kind = ? WHERE kind = ?`);
      to.run('plan', 'playlist');
      to.run('planFolder', 'playlistFolder');
    }
  if (has(db, 'meta'))
    db.exec(`UPDATE OR REPLACE meta SET key = 'loops_in_plans' WHERE key = 'loops_in_playlists'`);
  if (has(db, 'plans') && has(db, 'plan_revisions') && has(db, 'plan_times'))
    db.exec(`
CREATE TRIGGER IF NOT EXISTS plans_gone AFTER DELETE ON plans BEGIN
  DELETE FROM plan_revisions WHERE plan_id = OLD.id;
  DELETE FROM plan_times WHERE plan_id = OLD.id;
END;`);
  if (has(db, 'plans') && has(db, 'plan_places'))
    db.exec(`
CREATE INDEX IF NOT EXISTS plan_places_folder ON plan_places(folder_id);
CREATE TRIGGER IF NOT EXISTS plan_places_gone AFTER DELETE ON plans BEGIN
  DELETE FROM plan_places WHERE plan_id = OLD.id;
END;`);
}

/** Every row of `table` whose JSON in `column` has an old name. Rows are read one at a time: a copy may be 20 MB. */
function rename(db: DB, table: string, column: string): void {
  if (!has(db, table)) return;
  const ids = db
    .prepare(`SELECT rowid AS n FROM ${table} WHERE instr(CAST(${column} AS TEXT), 'laylist') > 0`)
    .all() as { n: number }[];
  const read = db.prepare(`SELECT ${column} AS json FROM ${table} WHERE rowid = ?`);
  const write = db.prepare(`UPDATE ${table} SET ${column} = ? WHERE rowid = ?`);
  for (const { n } of ids) {
    const { json } = read.get(n) as { json: string | Buffer };
    const was = typeof json === 'string' ? json : json.toString('utf8');
    const now = jsonWithPlanNames(was);
    if (now !== was) write.run(typeof json === 'string' ? now : Buffer.from(now), n);
  }
}

const sha = (bytes: Uint8Array): string => createHash('sha256').update(bytes).digest('hex');

/**
 * What the live service keeps (liverows.ts), in live.db or, for a hub of one process, in ordo.db. The copy of a service is
 * named by the hash of its bytes, so it gets another name, and what names it says that one. A torn copy stays as it is.
 */
export function renameLive(db: DB): void {
  if (!has(db, 'live_snapshot')) return;
  const named = new Map<string, string>();
  if (has(db, 'live_resolved')) {
    const rows = db.prepare(`SELECT resolved_id AS id, copy FROM live_resolved`).all() as {
      id: string;
      copy: number;
    }[];
    const read = db.prepare(`SELECT json FROM live_resolved WHERE resolved_id = ? AND copy = ?`);
    const write = db.prepare(
      `UPDATE OR REPLACE live_resolved SET resolved_id = ?, bytes = ?, json = ? WHERE resolved_id = ? AND copy = ?`,
    );
    for (const { id, copy } of rows) {
      const { json } = read.get(id, copy) as { json: Buffer };
      if (sha(json) !== id) continue;
      const was = json.toString('utf8');
      const now = jsonWithPlanNames(was);
      if (now === was) continue;
      const bytes = Buffer.from(now);
      const to = named.get(id) ?? sha(bytes);
      named.set(id, to);
      write.run(to, bytes.length, bytes, id, copy);
    }
  }
  for (const [table, column] of [
    ['live_snapshot', 'json'],
    ['live_snapshot_prev', 'json'],
    ['live_journal', 'event_json'],
  ] as const) {
    if (!has(db, table)) continue;
    rename(db, table, column);
    const to = db.prepare(
      `UPDATE ${table} SET ${column} = replace(${column}, ?1, ?2) WHERE instr(${column}, ?1) > 0`,
    );
    for (const [was, now] of named) to.run({ 1: was, 2: now });
  }
  rename(db, 'live_kv', 'json');
  rename(db, 'live_aside', 'json');
}

/** The whole of it, in a transaction of the caller's. */
export function playlistsToPlans(db: DB): void {
  renameTables(db);
  rename(db, 'trash_items', 'row');
  rename(db, 'pro7_imports', 'json');
  rename(db, 'jobs', 'payload');
  rename(db, 'jobs', 'result');
  renameLive(db);
}

/** `live.db` has no list of migrations; its `user_version` says whether this was done. */
export function moveLiveDb(db: DB): void {
  if ((db.pragma('user_version', { simple: true }) as number) >= 1) return;
  db.transaction(() => {
    renameLive(db);
    db.pragma('user_version = 1');
  }).immediate();
}

/**
 * A copy of the library as it was, beside it: there is no way back from the new names, and the version before can be
 * started again with it. Throws when it cannot be made, before anything was changed.
 */
export function keepBefore(db: DB, file: string): void {
  if (!has(db, 'playlists') || file === ':memory:') return;
  const to = `${file}.before-plans`;
  if (existsSync(to)) return;
  try {
    db.prepare(`VACUUM INTO ?`).run(to);
  } catch (e) {
    throw new Error(
      `The library could not be copied before the update (${(e as Error).message}). Nothing was changed. Free some space and start again, or start the version before.`,
    );
  }
}
