import { join } from 'node:path';
import { type KeyMap, newId, type Playlist, type Presentation, type TextObject } from '@ordo/domain';
import Database from 'better-sqlite3';
import { afterEach, describe, expect, it } from 'vitest';
import { MIGRATIONS, migrate } from '../src/db.ts';
import { Library } from '../src/library.ts';
import {
  byType,
  connectWs,
  EDIT_PIN,
  login,
  OPERATE_PIN,
  startHub,
  type TestHub,
  tempDir,
} from './helpers.ts';
import { song } from './helpers.ts';

let hub: TestHub | undefined;
afterEach(async () => {
  await hub?.cleanup();
  hub = undefined;
});

describe('migrations', () => {
  it('are numbered, idempotent and re-runnable', () => {
    const db = new Database(join(tempDir(), 'm.db'));
    expect(migrate(db)).toBe(MIGRATIONS.at(-1)!.version);
    expect(migrate(db)).toBe(MIGRATIONS.at(-1)!.version);
    // Re-applying every migration's SQL on an up-to-date schema is a no-op.
    for (const m of MIGRATIONS) db.exec(m.sql);
    const tables = (
      db.prepare(`SELECT name FROM sqlite_master WHERE type='table'`).all() as { name: string }[]
    ).map((r) => r.name);
    for (const t of [
      'presentations',
      'presentation_revisions',
      'playlists',
      'media',
      'files',
      'fonts',
      'themes',
      'folders',
      'settings',
      'sessions',
      'auth_attempts',
      'jobs',
      'live_journal',
      'live_snapshot',
    ])
      expect(tables).toContain(t);
    db.close();
  });
});

describe('the key of the Bible passage (design/49)', () => {
  const open = () => {
    const db = new Database(join(tempDir(), 'k.db'));
    migrate(db);
    new Library(db, { timeZone: 'UTC' });
    return db;
  };
  /** The library as an older version left it, with this keymap, opened by this one. */
  const from = (map: KeyMap, db = open()) => {
    db.prepare(`DELETE FROM meta WHERE key = 'bible_key'`).run();
    db.prepare(`UPDATE settings SET json = ? WHERE key = 'keymap'`).run(JSON.stringify(map));
    return { db, lib: new Library(db, { timeZone: 'UTC' }) };
  };

  it('is given to a keymap from before once, and never in the place of another', () => {
    const { db, lib } = from({ Space: { id: 'next' } });
    expect(lib.getSetting('keymap')).toEqual({ Space: { id: 'next' }, F6: { id: 'biblePassage' } });
    lib.putInternal('keymap', { Space: { id: 'next' } });
    expect(new Library(db, { timeZone: 'UTC' }).getSetting('keymap')).toEqual({ Space: { id: 'next' } });
    db.close();
    const own = from({ F6: { id: 'logo' } });
    expect(own.lib.getSetting('keymap')).toEqual({ F6: { id: 'logo' } });
    own.db.close();
  });
});

describe('migration 14: the tables of the pre-render store (design/29 §1.3)', () => {
  const TABLES = [
    'slide_heads',
    'slide_head_pages',
    'prerender_keys',
    'prerenders',
    'prerender_failures',
    'file_refs',
    'refs_scanned',
    'collect_marks',
  ];
  const INDEXES = [
    'slide_head_pages_page',
    'prerender_keys_key',
    'prerender_keys_standby',
    'prerenders_hash',
    'prerenders_standby',
    'file_refs_hash',
  ];
  const names = (db: Database.Database, type: string) =>
    (db.prepare(`SELECT name FROM sqlite_master WHERE type = ?`).all(type) as { name: string }[]).map(
      (r) => r.name,
    );

  it('is migration 14 and creates every table and index, once', () => {
    expect(MIGRATIONS.find((m) => m.name === 'prerender-store')?.version).toBe(14);
    const db = new Database(join(tempDir(), 'm14.db'));
    expect(migrate(db)).toBe(MIGRATIONS.at(-1)!.version);
    for (const t of TABLES) expect(names(db, 'table'), t).toContain(t);
    for (const i of INDEXES) expect(names(db, 'index'), i).toContain(i);
    // twice changes nothing; re-applying the SQL is a no-op
    const before = db.prepare(`SELECT name, sql FROM sqlite_master ORDER BY name`).all();
    expect(migrate(db)).toBe(MIGRATIONS.at(-1)!.version);
    for (const m of MIGRATIONS) db.exec(m.sql);
    expect(db.prepare(`SELECT name, sql FROM sqlite_master ORDER BY name`).all()).toEqual(before);
    db.close();
  });

  it('migrates a database made by migrations 1-13 and keeps its rows', () => {
    const db = new Database(join(tempDir(), 'm13.db'));
    expect(
      migrate(
        db,
        MIGRATIONS.filter((m) => m.version <= 13),
      ),
    ).toBe(13);
    db.prepare(
      `INSERT INTO presentations (id, rev, title, kind, json, created_at, updated_at) VALUES ('p1', 3, 'Old', 'song', '{}', 'a', 'b')`,
    ).run();
    db.prepare(
      `INSERT INTO files (hash, bytes, mime, path, created_at) VALUES ('h1', 5, 'image/png', 'media/h1.png', 'a')`,
    ).run();
    for (const t of TABLES) expect(names(db, 'table'), t).not.toContain(t);
    expect(migrate(db)).toBe(MIGRATIONS.at(-1)!.version);
    expect(db.prepare(`SELECT rev FROM presentations WHERE id = 'p1'`).get()).toEqual({ rev: 3 });
    expect(db.prepare(`SELECT bytes FROM files WHERE hash = 'h1'`).get()).toEqual({ bytes: 5 });
    for (const t of TABLES) expect(names(db, 'table'), t).toContain(t);
    db.close();
  });

  it('is a no-op for an older build whose list ends at 13: it opens the folder and ignores the tables', () => {
    const db = new Database(join(tempDir(), 'older.db'));
    migrate(db);
    // PR #29's hub (0.9.0): its list ends at 13, the database is already at 14
    expect(
      migrate(
        db,
        MIGRATIONS.filter((m) => m.version <= 13),
      ),
    ).toBe(MIGRATIONS.at(-1)!.version);
    expect(names(db, 'table')).toContain('slide_heads');
    db.close();
  });

  it('gives Library the DB-only indexes, with nothing in them on a new library', async () => {
    hub = await startHub();
    expect(hub.lib.slideFiles).toBeDefined();
    expect(hub.lib.slideFiles.have(['a'.repeat(64)])).toEqual(new Set());
    expect(hub.lib.slideFiles.head('a'.repeat(64))).toBeUndefined();
    expect(hub.lib.prerenderIndex).toBeDefined();
    expect(hub.lib.prerenderIndex.keySet('p1')).toEqual([]);
  });
});

describe('library', () => {
  it('creates, updates with rev check, keeps revisions and restores', async () => {
    hub = await startHub();
    const ed = await login(hub.url, EDIT_PIN);
    const ws = await connectWs(hub.url, { cookie: ed.cookie, hello: { role: 'edit' } });
    await ws.next(byType('welcome'));
    const p = await ed.json<Presentation>('/presentations', { method: 'POST', json: song() });
    expect(p.rev).toBe(1);
    expect(p.createdAt).toBeTruthy();
    const delta = await ws.next(
      (m) => m.t === 'library.delta' && (m.changes as { kind: string }[])[0]?.kind === 'presentation',
    );
    expect((delta.changes as { id: string }[])[0]!.id).toBe(p.id);

    const p2 = await ed.json<Presentation>(`/presentations/${p.id}`, {
      method: 'PUT',
      json: { ...p, title: 'Amazing Grace (My Chains)' },
    });
    expect(p2.rev).toBe(2);
    const stale = await ed.fetch(`/presentations/${p.id}`, {
      method: 'PUT',
      json: { ...p, title: 'Lost update' },
    });
    expect(stale.status).toBe(409);
    const body = (await stale.json()) as { error: { code: string; rev: number } };
    expect(body.error.code).toBe('conflict');
    expect(body.error.rev).toBe(2);
    expect(
      (await ed.fetch(`/presentations/${p.id}`, { method: 'PUT', json: { ...p, rev: undefined } })).status,
    ).toBe(400);

    const revs = await ed.json<{ rev: number; title: string }[]>(`/presentations/${p.id}/revisions`);
    expect(revs.map((r) => r.rev)).toEqual([2, 1]);
    const restored = await ed.json<Presentation>(`/presentations/${p.id}/restore/1`, { method: 'POST' });
    expect(restored.rev).toBe(3);
    expect(restored.title).toBe('Amazing Grace');
    expect((await ed.json<unknown[]>(`/presentations/${p.id}/revisions`)).length).toBe(3);

    const bad = await ed.fetch('/presentations', { method: 'POST', json: { title: 'x', kind: 'nope' } });
    expect(bad.status).toBe(400);
    expect(((await bad.json()) as { error: { code: string } }).error.code).toBe('invalid');

    expect((await ed.fetch(`/presentations/${p.id}`, { method: 'DELETE' })).status).toBe(204);
    expect((await ed.fetch(`/presentations/${p.id}`)).status).toBe(404);
    ws.close();
  });

  it('prunes revisions to 50 (or 30 days)', async () => {
    hub = await startHub();
    const p = hub.lib.savePresentation(song(), { create: true });
    let cur = p;
    for (let i = 0; i < 59; i++)
      cur = hub.lib.savePresentation({ ...cur, title: `t${i}` }, { expectedRev: cur.rev });
    expect(hub.lib.revisions(p.id).length).toBe(60); // all recent: kept for 30 days
    hub.lib.db.prepare(`UPDATE presentation_revisions SET saved_at = '2000-01-01T00:00:00.000Z'`).run();
    hub.lib.pruneRevisions(p.id);
    const revs = hub.lib.revisions(p.id);
    expect(revs.length).toBe(50);
    expect(revs[0]!.rev).toBe(60);
  });

  it("keeps a text box's overflow choice as stored: save, reload, an older version, going live", async () => {
    hub = await startHub();
    const op = await login(hub.url, OPERATE_PIN);
    const p = song();
    const stored = [{ autofit: 'shrink', overflow: 'clip' }, { overflow: 'clip' }] as const;
    p.sections[0]!.slides.forEach((s, i) => {
      for (const o of s.objects) if (o.type === 'text') o.style = { ...o.style, ...stored[i] };
    });
    const of = (x: Presentation) =>
      x.sections[0]!.slides.map((s) => {
        const { autofit, overflow } = (s.objects.find((o) => o.type === 'text') as TextObject).style;
        return { ...(autofit ? { autofit } : {}), ...(overflow ? { overflow } : {}) };
      });
    const made = await op.json<Presentation>('/presentations', { method: 'POST', json: p });
    const got = await op.json<Presentation>(`/presentations/${made.id}`);
    expect(of(got)).toEqual(stored);
    const put = { method: 'PUT', json: { ...got, title: 'Renamed' } };
    expect(of(await op.json<Presentation>(`/presentations/${made.id}`, put))).toEqual(stored);
    expect(of(await op.json<Presentation>(`/presentations/${made.id}/revisions/1`))).toEqual(stored);

    const pl = await op.json<Playlist>('/playlists', {
      method: 'POST',
      json: { name: 'Sunday', items: [{ id: newId(), kind: 'presentation', presentationId: made.id }] },
    });
    await op.json('/live/events', { method: 'POST', json: { k: 'goLive', playlistId: pl.id } });
    // What every screen is sent.
    expect(of(hub.live.state.resolved!.presentations[made.id]!)).toEqual(stored);
  });

  it('CRUDs playlists, themes and folders and serves a snapshot', async () => {
    hub = await startHub();
    const ed = await login(hub.url, EDIT_PIN);
    const p = await ed.json<Presentation>('/presentations', { method: 'POST', json: song() });
    const pl = await ed.json<Playlist>('/playlists', {
      method: 'POST',
      json: { name: 'Sunday', items: [{ id: newId(), kind: 'presentation', presentationId: p.id }] },
    });
    const pl2 = await ed.json<Playlist>(`/playlists/${pl.id}`, {
      method: 'PUT',
      json: { ...pl, name: 'Sunday AM' },
    });
    expect(pl2.rev).toBe(2);
    expect(
      (await ed.fetch(`/playlists/${pl.id}`, { method: 'PUT', json: { ...pl, name: 'x' } })).status,
    ).toBe(409);
    const folder = await ed.json<{ id: string }>('/folders', { method: 'POST', json: { name: 'Hymns' } });
    const theme = await ed.json<{ id: string; rev: number; name: string }>('/themes', {
      method: 'POST',
      json: { ...hub.lib.themes.get('theme-default'), id: undefined, name: 'Big' },
    });
    expect(theme.rev).toBe(1);
    const themeUpdated = await ed.json<{ id: string; rev: number; name: string }>(`/themes/${theme.id}`, {
      method: 'PUT',
      json: { ...theme, name: 'Bigger' },
    });
    expect(themeUpdated.rev).toBe(2);
    const themeRevs = await ed.json<{ rev: number; title: string }[]>(`/themes/${theme.id}/revisions`);
    expect(themeRevs.map((r) => r.rev)).toEqual([2, 1]);
    const restoredTheme = await ed.json<{ id: string; rev: number; name: string }>(
      `/themes/${theme.id}/restore/1`,
      { method: 'POST' },
    );
    expect(restoredTheme.rev).toBe(3);
    expect(restoredTheme.name).toBe('Big');
    const snap = await ed.json<{
      presentations: unknown[];
      playlists: unknown[];
      themes: unknown[];
      folders: unknown[];
      settings: { looks: unknown[] };
      seq: number;
    }>('/library/snapshot');
    expect(snap.presentations.length).toBe(1);
    expect(snap.playlists.length).toBe(1);
    expect(snap.themes.length).toBe(2);
    expect(snap.folders.length).toBe(1);
    expect(snap.settings.looks.length).toBe(4);
    expect(snap.seq).toBeGreaterThan(0);
    expect((await ed.fetch('/themes/theme-default', { method: 'DELETE' })).status).toBe(409);
    expect((await ed.fetch(`/themes/${theme.id}`, { method: 'DELETE' })).status).toBe(204);
    expect((await ed.fetch(`/folders/${folder.id}`, { method: 'DELETE' })).status).toBe(204);
  });

  it('the live playlist and its presentations can be edited and deleted, and the service keeps its versions', async () => {
    hub = await startHub();
    const op = await login(hub.url, OPERATE_PIN);
    const ed = await login(hub.url, EDIT_PIN);
    const p = await ed.json<Presentation>('/presentations', { method: 'POST', json: song() });
    const pl = await ed.json<Playlist>('/playlists', {
      method: 'POST',
      json: { name: 'Live', items: [{ id: newId(), kind: 'presentation', presentationId: p.id }] },
    });
    await op.json('/live/events', { method: 'POST', json: { k: 'goLive', playlistId: pl.id } });
    const held = JSON.stringify(hub.live.state.resolved);
    const ok = async (path: string, json: unknown) =>
      expect((await ed.fetch(path, { method: 'PUT', json })).status).toBe(200);
    await ok(`/presentations/${p.id}`, { ...p, title: 'Next time' });
    await ok(`/playlists/${pl.id}`, { ...pl, name: 'Next time' });
    expect((await ed.fetch(`/presentations/${p.id}`, { method: 'DELETE' })).status).toBe(204);
    expect((await ed.fetch(`/playlists/${pl.id}`, { method: 'DELETE' })).status).toBe(204);
    expect(JSON.stringify(hub.live.state.resolved)).toBe(held);
    await op.json('/live/events', { method: 'POST', json: { k: 'next', at: Date.now() } });
    expect(hub.live.state.live).toBe(0);
  });

  it('validates settings, keeps output tokens and broadcasts settings to outputs', async () => {
    hub = await startHub();
    const op = await login(hub.url, OPERATE_PIN);
    const outputs = await op.json<{ id: string; token: string; name: string }[]>('/settings/outputs');
    const outWs = await connectWs(hub.url, {
      token: outputs[1]!.token,
      hello: { role: 'output', outputId: outputs[1]!.id },
    });
    await outWs.next(byType('live.state'));
    expect((await op.fetch('/settings/general', { method: 'PUT', json: { venueName: 5 } })).status).toBe(400);
    expect((await op.fetch('/settings/nope', { method: 'PUT', json: {} })).status).toBe(404);
    const g = await op.json<{ venueName: string; defaultLinesPerSlide: number }>('/settings/general', {
      method: 'PUT',
      json: { venueName: 'Grace Church' },
    });
    expect(g.venueName).toBe('Grace Church');
    expect(g.defaultLinesPerSlide).toBe(2);
    const audio = await op.json<{ houseDeviceLabel?: string; previewDeviceLabel?: string }>(
      '/settings/audio',
      {
        method: 'PUT',
        json: {
          houseDeviceId: 'abc',
          houseDeviceLabel: 'Focusrite 18i20',
          previewDeviceLabel: 'Headphones',
          pairs: [],
        },
      },
    );
    expect(audio).toMatchObject({ houseDeviceLabel: 'Focusrite 18i20', previewDeviceLabel: 'Headphones' });
    expect(await op.json('/settings/audio')).toMatchObject({ houseDeviceLabel: 'Focusrite 18i20' });
    const d = await outWs.next(byType('library.delta'));
    expect(d.changes).toEqual([{ kind: 'settings', id: 'general', rev: undefined }]);
    // Tokens cannot be overwritten through PUT; new outputs get one.
    const next = [
      ...outputs.map((o) => ({ ...o, token: 'hacked', name: `${o.name}!` })),
      { id: '', name: 'Out 5', hostIndex: 5, lookId: 'look-main' },
    ];
    const saved = await op.json<{ id: string; token: string; name: string }[]>('/settings/outputs', {
      method: 'PUT',
      json: next,
    });
    expect(saved[0]!.token).toBe(outputs[0]!.token);
    expect(saved[0]!.name).toBe('Audience 1!');
    expect(saved[5]!.token).toMatch(/^[\w-]{40,}$/);
    outWs.close();
  });
});
