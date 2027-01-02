/** A library from when a plan was called a playlist (plansmove.ts): nothing of it is lost, and an older hub leaves it alone. */
import { createHash } from 'node:crypto';
import { existsSync, mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import Database from 'better-sqlite3';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import {
  type DB,
  LIBRARY_FORMAT,
  LIVE_SCHEMA,
  MIGRATIONS,
  migrate,
  NEEDS_FORMAT,
  NOT_PRIVATE,
  openDb,
  openLiveDb,
  refuseNewerDb,
} from '../src/db.ts';
import { Library } from '../src/library.ts';

const AT = '2026-12-01T10:00:00.000Z';
const before = MIGRATIONS.slice(
  0,
  MIGRATIONS.findIndex((m) => m.name === 'plans'),
);
const sunday = { id: 'pl', rev: 3, name: 'Sunday', serviceDate: '2027-01-10', items: [] };
const j = JSON.stringify;
let dir: string;
let file: string;

/** What a hub before the change had stored. */
function old(): DB {
  const db = new Database(file);
  migrate(db, before);
  const run = (sql: string, ...v: unknown[]) => db.prepare(sql).run(...v);
  run(
    `INSERT INTO playlists (id, rev, name, json, created_at, updated_at) VALUES ('pl', 3, 'Sunday', ?, ?, ?)`,
    j(sunday),
    AT,
    AT,
  );
  run(
    `INSERT INTO playlist_revisions (playlist_id, rev, json, saved_by, saved_at, since) VALUES ('pl', 2, ?, 'Grace', ?, 0)`,
    j({ ...sunday, rev: 2, name: 'Sunday, first' }),
    AT,
  );
  run(`INSERT INTO playlist_times (playlist_id, service_time) VALUES ('pl', '10:00')`);
  run(
    `INSERT INTO playlist_folders (id, rev, json, created_at, updated_at) VALUES ('f', 1, ?, ?, ?)`,
    j({ id: 'f', name: '2027' }),
    AT,
    AT,
  );
  run(`INSERT INTO playlist_places (playlist_id, folder_id) VALUES ('pl', 'f')`);
  run(
    `INSERT INTO services (id, room, playlist_id, name, started_at, decks) VALUES ('s', 'main', 'pl', 'Sunday', 1, '[]')`,
  );
  run(`INSERT INTO pinned_revisions (kind, id, rev, service_id) VALUES ('playlist', 'pl', 2, 's')`);
  run(
    `INSERT INTO band_records (service_id, playlist_id, name, at, json) VALUES ('s', 'pl', 'Sunday', 1, '{}')`,
  );
  run(`INSERT INTO library_changes (seq, kind, id) VALUES (1, 'playlist', 'pl'), (2, 'playlistFolder', 'f')`);
  run(`INSERT INTO trash (id, kind, item, name, at) VALUES ('t', 'playlist', 'gone', 'Easter', 1)`);
  run(
    `INSERT INTO trash_items (kind, id, entry, shares, row) VALUES ('playlist', 'gone', 't', '[]', ?)`,
    j({ id: 'gone', beside: [[{ playlist_id: 'gone', rev: 1 }], [], []] }),
  );
  run(
    `INSERT INTO pro7_imports (kind, id, json) VALUES ('playlist', 'pl', ?), ('presentation', 'd', '{}')`,
    j(sunday),
  );
  run(`INSERT INTO taken_changes (id, kind, entity_id, taken_at) VALUES ('c', 'playlist', 'pl', 1)`);
  run(`INSERT INTO meta (key, value) VALUES ('loops_in_playlists', '1')`);
  run(
    `INSERT INTO jobs (id, kind, class, state, payload, result, created_at, updated_at) VALUES ('j', 'pro7', 'x', 'done', ?, ?, ?, ?)`,
    j({ done: { playlists: { a: 'pl' } } }),
    j({ playlists: 1, music: { playlists: ['Christmas'] } }),
    AT,
    AT,
  );
  return db;
}

beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), 'plans-'));
  file = join(dir, 'ordo.db');
});
afterEach(() => rmSync(dir, { recursive: true, force: true }));

describe('a library from when a plan was a playlist', () => {
  it('has all of its plans, with their versions, times, folders, services and trash', () => {
    old().close();
    const db = openDb(file);
    const one = (sql: string) => db.prepare(sql).get();
    const lib = new Library(db, { timeZone: 'UTC' });
    expect(lib.plans.get('pl')).toMatchObject({
      name: 'Sunday',
      rev: 3,
      serviceDate: '2027-01-10',
      serviceTime: '10:00',
    });
    expect(lib.planHistory.revision('pl', 2).name).toBe('Sunday, first');
    expect(lib.planFolders.list()).toMatchObject([{ id: 'f', name: '2027' }]);
    expect(one(`SELECT folder_id FROM plan_places WHERE plan_id = 'pl'`)).toEqual({ folder_id: 'f' });
    expect(lib.services.list()).toMatchObject([{ id: 's', planId: 'pl' }]);
    expect(one(`SELECT plan_id FROM band_records`)).toEqual({ plan_id: 'pl' });
    expect(one(`SELECT kind FROM pinned_revisions`)).toEqual({ kind: 'plan' });
    expect(one(`SELECT kind, item FROM trash`)).toEqual({ kind: 'plan', item: 'gone' });
    const { row } = one(`SELECT row FROM trash_items WHERE kind = 'plan'`) as { row: string };
    expect(JSON.parse(row).beside[0]).toEqual([{ plan_id: 'gone', rev: 1 }]);
    expect(lib.pro7.plan('pl')).toMatchObject({ name: 'Sunday' });
    expect(one(`SELECT kind FROM taken_changes`)).toEqual({ kind: 'plan' });
    expect(one(`SELECT value FROM meta WHERE key = 'loops_in_plans'`)).toEqual({ value: '1' });
    expect(db.prepare(`SELECT kind FROM library_changes ORDER BY seq`).all()).toEqual([
      { kind: 'plan' },
      { kind: 'planFolder' },
    ]);
    const job = one(`SELECT payload, result FROM jobs`) as { payload: string; result: string };
    expect(JSON.parse(job.payload)).toEqual({ done: { plans: { a: 'pl' } } });
    expect(JSON.parse(job.result)).toEqual({ plans: 1, music: { playlists: ['Christmas'] } });
    // What hangs on a plan still goes with it.
    db.prepare(`DELETE FROM plans WHERE id = 'pl'`).run();
    for (const t of ['plan_revisions', 'plan_times', 'plan_places'])
      expect(one(`SELECT count(*) AS n FROM ${t}`)).toEqual({ n: 0 });
    expect(db.prepare(`SELECT name FROM sqlite_master WHERE name LIKE '%playlist%'`).all()).toEqual([]);
    db.close();
  });

  it('is kept as it was, once, and no hub from before opens the new one', () => {
    old().close();
    const db = openDb(file);
    expect(() => refuseNewerDb(db, LIBRARY_FORMAT - 1)).toThrow(/newer ordo/);
    expect(() => refuseNewerDb(db)).not.toThrow();
    // It is marked for its names, not because something in it is private.
    expect(db.prepare(`SELECT 1 AS x FROM meta WHERE key = ?`).get(NOT_PRIVATE)).toEqual({ x: 1 });
    db.close();
    const kept = new Database(`${file}.before-plans`, { readonly: true });
    expect(kept.prepare(`SELECT name FROM playlists`).all()).toEqual([{ name: 'Sunday' }]);
    expect(kept.prepare(`SELECT 1 FROM meta WHERE key = ?`).get(NEEDS_FORMAT)).toBeUndefined();
    kept.close();
    openDb(file).close();
  });

  it('may be given its names twice', () => {
    old().close();
    openDb(file).close();
    const db = new Database(file);
    db.pragma('user_version = 0');
    migrate(db);
    expect(db.prepare(`SELECT id, name FROM plans`).all()).toEqual([{ id: 'pl', name: 'Sunday' }]);
    expect(db.prepare(`SELECT rev FROM plan_revisions`).all()).toEqual([{ rev: 2 }]);
    expect(db.prepare(`SELECT name FROM sqlite_master WHERE name LIKE '%playlist%'`).all()).toEqual([]);
    db.close();
  });

  it('a new library has nothing to keep', () => {
    openDb(file).close();
    expect(existsSync(`${file}.before-plans`)).toBe(false);
  });
});

describe('a service that ran when the hub was updated', () => {
  const sha = (s: string) => createHash('sha256').update(s).digest('hex');
  it('goes on from its copy, which has another name now', () => {
    const live = join(dir, 'live.db');
    const db = new Database(live);
    db.exec(LIVE_SCHEMA);
    const copy = j({ playlist: sunday, presentations: {} });
    const put = db.prepare(`INSERT INTO live_resolved VALUES (?, ?, ?, ?, 1)`);
    for (const n of [0, 1]) put.run(sha(copy), n, Buffer.byteLength(copy), Buffer.from(copy));
    put.run('0'.repeat(64), 0, 4, Buffer.from('torn'));
    db.prepare(`INSERT INTO live_snapshot VALUES (1, 7, ?, 1)`).run(
      j({ mode: 'live', resolvedId: sha(copy) }),
    );
    db.prepare(`INSERT INTO live_journal (seq, at, event_json) VALUES (8, 1, ?)`).run(
      j({ k: 'goLive', resolvedId: sha(copy) }),
    );
    db.prepare(`INSERT INTO live_kv VALUES ('bundle:pl', ?, 1)`).run(j({ playlist: sunday }));
    db.close();

    for (const _ of [1, 2]) {
      const now = openLiveDb(live);
      const text = j({ plan: sunday, presentations: {} });
      expect(
        now.prepare(`SELECT copy, bytes, json FROM live_resolved WHERE resolved_id = ?`).all(sha(text)),
      ).toEqual([0, 1].map((n) => ({ copy: n, bytes: Buffer.byteLength(text), json: Buffer.from(text) })));
      expect(now.prepare(`SELECT json FROM live_snapshot`).get()).toEqual({
        json: j({ mode: 'live', resolvedId: sha(text) }),
      });
      expect(now.prepare(`SELECT event_json AS e FROM live_journal`).get()).toEqual({
        e: j({ k: 'goLive', resolvedId: sha(text) }),
      });
      expect(now.prepare(`SELECT json FROM live_kv`).get()).toEqual({ json: j({ plan: sunday }) });
      expect(now.prepare(`SELECT count(*) AS n FROM live_resolved`).get()).toEqual({ n: 3 });
      now.close();
    }
  });
});
