/**
 * What the second look at the hub with accounts found (design/32): requests for nothing that are never finished, an import
 * whose person is removed, a restore on a new disk and over a damaged database, a service from the saved copy when ordo.db
 * was lost, copies and imports into folders that are closed by now, and what an editor may read of the others. Each of
 * these failed before.
 */
import { readdirSync, readFileSync, writeFileSync } from 'node:fs';
import http from 'node:http';
import { join } from 'node:path';
import type { LiveState, Presentation } from '@ordo/domain';
import type {
  AuthMeRes,
  BoothComputerRow,
  Job,
  LibrarySnapshot,
  PlaylistCheckRes,
  RevisionInfo,
} from '@ordo/protocol';
import Database from 'better-sqlite3';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { isDamage, restoreBackup } from '../src/backup.ts';
import { Editing, type EditingRes } from '../src/editing.ts';
import {
  accountsHub,
  accountsTwoProcesses,
  addPerson,
  type PersonClient,
  pinIn,
} from './accounts-helpers.ts';
import { fixtures } from './fixtures.ts';
import {
  type Client,
  client,
  EDIT_PIN,
  login,
  OPERATE_PIN,
  sleep,
  song,
  startHub,
  tempDir,
  type TestHub,
} from './helpers.ts';
import { twoProcesses } from './phones-helpers.ts';
import { waitJob } from './pptx-helpers.ts';
import { newPicture } from './private-world.ts';

const files = tempDir();
const pdf = () => readFileSync(fixtures.pdf(files, 2));
const BOOTH = { kind: 'booth' };
const share = (c: Client, id: string, w: object, can: 'view' | 'edit' | null, what = 'presentations') =>
  c.json(`/${what}/${id}/shares`, { method: 'PUT', json: { with: w, can } });
const user = (p: PersonClient) => ({ kind: 'user', id: p.id });
const make = (c: Client, title: string, o: object = {}, query = '') =>
  c.json<Presentation>(`/presentations${query}`, {
    method: 'POST',
    json: { ...song(title), kind: 'slides', ...o },
  });
const makeFolder = (c: Client, name: string) =>
  c.json<{ id: string; rev: number }>('/folders', { method: 'POST', json: { name } });

describe('requests for nothing, left unfinished (two processes)', () => {
  it('whatever the method, they hold no place for the library', async () => {
    const h = await accountsTwoProcesses();
    const ruth = addPerson(h, { name: 'Ruth', admin: true });
    for (const method of ['OPTIONS', 'QUERY', 'PROPFIND', 'POST']) {
      const open: http.ClientRequest[] = [];
      const agent = new http.Agent({ maxSockets: Infinity });
      const got = await Promise.all(
        Array.from(
          { length: 130 },
          () =>
            new Promise<number | undefined>((resolve) => {
              const req = http.request(`${h.base}/api/v1/x`, {
                agent,
                method,
                headers: { 'content-type': 'application/json', 'content-length': '500' },
              });
              req.on('response', (res) => {
                res.resume();
                resolve(res.statusCode);
              });
              req.on('error', () => resolve(undefined));
              req.write('{');
              open.push(req);
              setTimeout(() => resolve(undefined), 2000).unref();
            }),
        ),
      );
      const snapshot = ruth.fetch('/library/snapshot').then((r) => r.status);
      expect(await Promise.race([snapshot, sleep(3000).then(() => 'none')]), method).toBe(200);
      expect(new Set(got), method).toEqual(new Set([404]));
      for (const r of open) r.destroy();
      agent.destroy();
    }
    await h.close();
  });

  it('and the answer for nothing is what it was', async () => {
    const h = await twoProcesses();
    const res = await client(h.base).fetch('/x', { method: 'OPTIONS' });
    expect(res.status).toBe(404);
    expect(await res.text()).toBe(
      '{"message":"Route OPTIONS:/api/v1/x not found","error":"Not Found","statusCode":404}',
    );
    await h.close();
  });
});

describe('who edits a deck', () => {
  it('whoever may not edit it any more is gone at once, and their slide is free', () => {
    let now = 0;
    const e = new Editing(() => now);
    let tomMay = true;
    const may = (who: string | null) => who !== 'tom' || tomMay;
    const maria = (r: object = {}) =>
      e.handle('d', { client: 'm', name: 'Maria', holds: null, ...r }, 'maria', may);
    e.handle('d', { client: 't', name: 'Tom', holds: 's1' }, 'tom', may);
    now = 5000;
    expect(maria({ holds: 's1' })).toMatchObject({ holds: null, others: [{ name: 'Tom', slideId: 's1' }] });
    tomMay = false;
    // taken in the same breath: nothing of his is waited for
    const r = maria({ holds: 's1', take: true });
    expect(r).toEqual({ holds: 's1', others: [], asks: [] });
  });

  it('a person taken out of the shares, suspended, or a PIN when the deck leaves Booth', async () => {
    const hub = await accountsHub();
    const maria = addPerson(hub, { name: 'Maria' });
    const tom = addPerson(hub, { name: 'Tom' });
    const pin = await pinIn(hub, 'booth');
    const d = await make(maria, 'Together');
    const edit = (c: Client, who: string, holds: string | null) =>
      c.json<EditingRes>(`/presentations/${d.id}/editing`, {
        method: 'POST',
        json: { client: who, name: who, holds },
      });
    const names = (r: EditingRes) => r.others.map((o) => o.name).sort();
    await share(maria, d.id, user(tom), 'edit');
    await share(maria, d.id, BOOTH, 'edit');
    await edit(tom, 't', 's1');
    await edit(pin, 'p', 's2');
    expect(await edit(maria, 'm', 's1')).toMatchObject({ holds: null });
    await share(maria, d.id, user(tom), null);
    const r = await edit(maria, 'm', 's1');
    expect(r.holds).toBe('s1');
    expect(names(r)).toEqual(['p']);
    await share(maria, d.id, BOOTH, null);
    expect(names(await edit(maria, 'm', 's2'))).toEqual([]);
    // may only look now; then may edit, and is suspended
    await share(maria, d.id, user(tom), 'edit');
    await edit(tom, 't', 's3');
    expect(names(await edit(maria, 'm', 's2'))).toEqual(['Tom']);
    hub.db.prepare(`UPDATE users SET state = 'suspended' WHERE id = ?`).run(tom.id);
    expect(names(await edit(maria, 'm', 's2'))).toEqual([]);
    await hub.cleanup();
  });
});

describe('what a hub with accounts says of others', () => {
  let hub: TestHub;
  let maria: PersonClient;
  let ben: PersonClient;
  let emil: PersonClient;
  let booth: Client;
  beforeAll(async () => {
    hub = await accountsHub();
    maria = addPerson(hub, { name: 'Maria' });
    emil = addPerson(hub, { name: 'Emil' });
    ben = addPerson(hub, { name: 'Ben', booth: 'prepare', app: 'booth' });
    booth = await pinIn(hub, 'booth');
  });
  afterAll(() => hub.cleanup());

  it('a font match changes every screen: only somebody with Booth or a PIN adds one', async () => {
    const add = (c: Client) =>
      c.fetch('/fonts/matches', { method: 'POST', json: { families: ['Georgia'] } }).then((r) => r.status);
    expect(await add(maria)).toBe(403);
    expect(await add(ben)).toBe(202);
    expect(await add(await pinIn(hub, 'decks', EDIT_PIN))).toBe(202);
  });

  it('the playlist check names whose a deck is that Booth has no more, never which', async () => {
    const own = await make(ben, 'Bens own', {}, '');
    hub.lib.access.setOwner('presentation', own.id, ben.id);
    const [hers, gone] = [await make(maria, 'Her secret title'), await make(maria, 'Soon deleted')];
    for (const d of [hers, gone]) await share(maria, d.id, BOOTH, 'view');
    const row = (d: Presentation) => ({ id: `row-${d.id}`, kind: 'presentation', presentationId: d.id });
    const pl = await ben.json<{ id: string }>('/playlists', {
      method: 'POST',
      json: { name: 'Sunday', items: [hers, gone, own].map(row) },
    });
    hub.lib.access.share('presentation', own.id, BOOTH as never, null);
    await share(maria, hers.id, BOOTH, null);
    await maria.fetch(`/presentations/${gone.id}`, { method: 'DELETE' });
    const check = (c: Client) => c.json<PlaylistCheckRes>(`/playlists/${pl.id}/check`);
    const line = (d: Presentation, o: object) => ({ itemId: `row-${d.id}`, ...o });
    const hersAndGone = [line(hers, { why: 'not_shared', owner: 'Maria' }), line(gone, { why: 'gone' })];
    expect(await check(ben)).toEqual({
      missing: [...hersAndGone, line(own, { why: 'not_shared', yours: true })],
    });
    const pins = await check(booth);
    expect(pins).toEqual({ missing: [...hersAndGone, line(own, { why: 'not_shared', owner: 'Ben' })] });
    expect(JSON.stringify(pins)).not.toMatch(/secret|deleted/);
    // the church's deck that Decks has and Booth has not: there is nobody to name
    hub.lib.access.setOwner('presentation', own.id, null);
    hub.lib.access.share('presentation', own.id, { kind: 'everyone' }, 'view');
    hub.lib.access.share('presentation', own.id, BOOTH as never, null);
    expect((await check(booth)).missing.at(-1)).toEqual(line(own, { why: 'not_shared' }));
  });

  it('the versions of a deck and a theme say who saved, not from where', async () => {
    const d = await make(maria, 'Together');
    await share(maria, d.id, user(emil), 'edit');
    await share(maria, d.id, BOOTH, 'edit');
    const now = await booth.json<Presentation>(`/presentations/${d.id}`, {
      method: 'PUT',
      json: { ...d, title: 'By a PIN' },
    });
    const last = await booth.json<Presentation>(`/presentations/${d.id}?by=Sam`, {
      method: 'PUT',
      json: { ...now, title: 'By Sam' },
    });
    expect(last.rev).toBe(3);
    const versions = await emil.json<RevisionInfo[]>(`/presentations/${d.id}/revisions`);
    expect(versions.map((v) => v.savedBy)).toEqual(['Sam', 'With a PIN', 'Maria']);
    const theme = await ben.json<{ id: string }>('/themes', {
      method: 'POST',
      json: { ...hub.lib.themes.list()[0], id: undefined, name: 'New' },
    });
    const themes = await booth.json<RevisionInfo[]>(`/themes/${theme.id}/revisions`);
    expect(themes.map((v) => v.savedBy)).toEqual(['Ben']);
  });

  it('without accounts the versions are as they were stored', async () => {
    const h = await startHub();
    const op = await login(h.url, OPERATE_PIN);
    const d = await make(op, 'Any', {}, '?by=Sam');
    const [v] = await op.json<RevisionInfo[]>(`/presentations/${d.id}/revisions`);
    expect(v!.savedBy).toBe('Sam (operate@127.0.0.1)');
    await h.cleanup();
  });
});

describe('folders that are closed by now', () => {
  let hub: TestHub;
  let maria: PersonClient;
  let ben: PersonClient;
  let emil: PersonClient;
  beforeAll(async () => {
    hub = await accountsHub();
    maria = addPerson(hub, { name: 'Maria' });
    emil = addPerson(hub, { name: 'Emil' });
    ben = addPerson(hub, { name: 'Ben', booth: 'run', app: 'booth' });
  });
  afterAll(() => hub.cleanup());

  it('a copy leaves out the folder of its source that is gone, or not the maker’s to add to', async () => {
    // from before accounts: the folder was deleted, and its deck still names it
    const f = await makeFolder(ben, 'Old');
    const old = await make(ben, 'Left behind', { folderId: f.id });
    await ben.fetch(`/folders/${f.id}`, { method: 'DELETE' });
    const left = await make(ben, 'Copy', { folderId: f.id }, `?copyOf=${old.id}`);
    expect(left.folderId).toBeUndefined();
    // a deck lent to Booth out of a private folder, and one in a folder to look at
    const hers = await makeFolder(maria, 'Hers');
    const lent = await make(maria, 'Lent', { folderId: hers.id });
    await share(maria, lent.id, BOOTH, 'edit');
    expect((await make(ben, 'Copy', { folderId: hers.id }, `?copyOf=${lent.id}`)).folderId).toBeUndefined();
    await share(maria, hers.id, user(emil), 'view', 'folders');
    expect((await make(emil, 'Copy', { folderId: hers.id }, `?copyOf=${lent.id}`)).folderId).toBeUndefined();
    // kept where one may add to it; a folder somebody chose is refused as ever, also with a copy
    await share(maria, hers.id, user(emil), 'edit', 'folders');
    expect((await make(emil, 'Copy', { folderId: hers.id }, `?copyOf=${lent.id}`)).folderId).toBe(hers.id);
    const status = async (query: string) =>
      (
        await ben.fetch(`/presentations${query}`, {
          method: 'POST',
          json: { ...song('No'), kind: 'slides', folderId: hers.id },
        })
      ).status;
    expect(await status('')).toBe(404);
    expect(await status(`?copyOf=${old.id}`)).toBe(404);
    // and naming a source one may not see opens nothing
    const secret = await make(maria, 'Secret', { folderId: hers.id });
    expect(await status(`?copyOf=${secret.id}`)).toBe(404);
  });

  it('an import that ends after its folder was closed is made without the folder', async () => {
    const f = await makeFolder(maria, 'Shared');
    await share(maria, f.id, user(emil), 'edit', 'folders');
    let go!: () => void;
    const closed = new Promise<void>((r) => (go = r));
    const { imports } = hub as unknown as { imports: { documentJob(ctx: unknown): Promise<unknown> } };
    // it starts, and takes its time
    hub.jobs.register('document', async (ctx) => {
      await closed;
      return imports.documentJob(ctx);
    });
    const importInto = async (c: Client) => {
      const fd = new FormData();
      fd.append('folderId', f.id);
      fd.append('file', new Blob([pdf()]), 'Notes.pdf');
      const res = await c.fetch('/import/document', { method: 'POST', body: fd });
      expect(res.status).toBe(202);
      return ((await res.json()) as Job).id;
    };
    const [his, hers] = [await importInto(emil), await importInto(maria)];
    await share(maria, f.id, user(emil), 'view', 'folders');
    go();
    const folderOf = async (id: string) => {
      const job = await waitJob(hub, id);
      expect(job.state, job.error).toBe('done');
      return hub.lib.presentations.must((job.result as { presentationId: string }).presentationId).folderId;
    };
    expect(await folderOf(his)).toBeUndefined();
    expect(await folderOf(hers)).toBe(f.id);
  });
});

describe('a person is removed while their import runs', () => {
  it('it fails for good, and no start makes a deck of it for everyone', async () => {
    const dataDir = tempDir();
    let h = await accountsHub({ dataDir });
    const ruth = addPerson(h, { name: 'Ruth', admin: true });
    const maria = addPerson(h, { name: 'Maria' });
    let started!: () => void;
    const running = new Promise<void>((r) => (started = r));
    let end!: () => void;
    const held = new Promise<void>((r) => (end = r));
    h.jobs.register('document', async () => {
      started();
      await held;
      return { presentationId: 'never' };
    });
    const fd = () => {
      const f = new FormData();
      f.append('file', new Blob([pdf()]), 'x.pdf');
      return f;
    };
    const send = async () =>
      ((await (await maria.fetch('/import/document', { method: 'POST', body: fd() })).json()) as Job).id;
    const jobs = [await send(), await send()];
    await running;
    // work on a picture that is the church's by now is nobody's import: it goes on
    const queued = `INSERT INTO jobs (id, kind, class, state, progress, payload, log, created_at, updated_at) VALUES ('m', 'none', 'heavy', 'queued', 0, '{"mediaId":"x"}', '[]', '2100', '2100')`;
    h.db.prepare(queued).run();
    h.db.prepare(`INSERT INTO owners (kind, id, user_id) VALUES ('job', 'm', ?)`).run(maria.id);
    expect((await ruth.fetch(`/people/${maria.id}`, { method: 'DELETE' })).status).toBe(204);
    const states = () =>
      (h.db.prepare(`SELECT id, state FROM jobs`).all() as { id: string; state: string }[])
        .filter((r) => jobs.includes(r.id))
        .map((r) => r.state);
    expect(states()).toEqual(['failed', 'failed']);
    expect(h.jobs.get('m').state).toBe('queued');
    h.db.prepare(`DELETE FROM jobs WHERE id = 'm'`).run();
    // what its handler still says changes nothing
    end();
    await h.jobs.idle();
    expect(states()).toEqual(['failed', 'failed']);
    await h.cleanup();
    h = await accountsHub({ dataDir });
    await h.jobs.idle();
    expect(states()).toEqual(['failed', 'failed']);
    expect(h.lib.presentations.list()).toEqual([]);
    await h.cleanup();
  });
});

describe('the booth computer is locked while something is sent', () => {
  it('the upload is the computer’s: it goes on after the PIN is typed again, and is nobody else’s', async () => {
    const hub = await accountsHub();
    const desk = await pinIn(hub, 'booth');
    await desk.json('/booth-computers', { method: 'POST', json: { name: 'Sound desk' } });
    const key = /ordo_booth=[^;]+/.exec(desk.cookie)![0];
    const open = async (cookie: string) => {
      const c = client(hub.url, cookie);
      expect((await c.fetch('/auth/pin', { method: 'POST', json: { pin: OPERATE_PIN } })).status).toBe(200);
      return c;
    };
    const c = await open(key);
    const bytes = newPicture();
    const up = await c.json<{ id: string }>('/media/uploads', {
      method: 'POST',
      json: { name: 'x.png', size: bytes.length },
    });
    const send = (who: Client, from: number, to: number) =>
      who.fetch(`/media/uploads/${up.id}`, {
        method: 'PATCH',
        headers: { 'content-type': 'application/offset+octet-stream', 'upload-offset': String(from) },
        body: new Uint8Array(bytes.subarray(from, to)),
      });
    expect((await send(c, 0, 10)).status).toBe(204);
    await c.fetch('/auth/logout', { method: 'POST' });
    const again = await open(key);
    expect((await again.json<AuthMeRes>('/auth/me')).boothComputer?.name).toBe('Sound desk');
    const elsewhere = await open('');
    expect((await send(elsewhere, 10, bytes.length)).status).toBe(404);
    expect((await send(again, 10, bytes.length)).status).toBe(201);
    await hub.cleanup();
  });
});

describe('a restore', () => {
  const venue = async () => {
    const dataDir = tempDir();
    const hub = await accountsHub({ dataDir });
    const ruth = addPerson(hub, { name: 'Ruth', admin: true });
    const c = await pinIn(hub, 'booth');
    const row = await c.json<BoothComputerRow>('/booth-computers', {
      method: 'POST',
      json: { name: 'Desk' },
    });
    await ruth.json(`/booth-computers/${row.id}`, { method: 'PUT', json: { pin: false } });
    const { file } = await hub.backups.run();
    await hub.close();
    return { dataDir, backup: join(dataDir, 'backups', file), key: /ordo_booth=[^;]+/.exec(c.cookie)![0] };
  };
  const restore = async (dataDir: string, ref: string) => {
    const lines: string[] = [];
    await restoreBackup(dataDir, ref, { print: (s) => lines.push(s) });
    return lines.join('\n');
  };

  it('on a new disk where somebody signed in already keeps the booth computers, which ask for the PIN', async () => {
    const { backup, key } = await venue();
    const fresh = tempDir();
    const first = await accountsHub({ dataDir: fresh });
    addPerson(first, { name: 'Ruth', admin: true });
    await first.close();
    const said = await restore(fresh, backup);
    expect(said).not.toContain('retired since');
    expect(said).toContain('1 booth computers are as they were at the backup, and all ask for the PIN');
    const again = await accountsHub({ dataDir: fresh });
    const c = client(again.url, key);
    expect((await c.fetch('/auth/booth', { method: 'POST', json: {} })).status).toBe(401);
    expect((await c.fetch('/auth/pin', { method: 'POST', json: { pin: OPERATE_PIN } })).status).toBe(200);
    expect((await c.json<AuthMeRes>('/auth/me')).boothComputer?.name).toBe('Desk');
    await again.cleanup();
  });

  for (const [how, harm] of [
    ['is not a database any more', () => Buffer.from('junk '.repeat(4000))],
    [
      'has lost a quarter of its pages',
      (b: Buffer) => {
        for (let at = 4096; at < b.length; at += 4 * 4096) b.fill(0xa5, at, at + 4096);
        return b;
      },
    ],
  ] as const)
    it(`goes on when the current database ${how}, and keeps it`, async () => {
      const { dataDir, backup, key } = await venue();
      const target = join(dataDir, 'ordo.db');
      const harmed = harm(readFileSync(target));
      writeFileSync(target, harmed);
      const said = await restore(dataDir, backup);
      const backups = readdirSync(join(dataDir, 'backups'));
      const kept = backups.find((f) => /^ordo-damaged-.*\.db$/.test(f))!;
      expect(said).toMatch(/the current database is damaged \(.+\); moved as it is to .*ordo-damaged-/);
      expect(said).toContain(kept);
      expect(readFileSync(join(dataDir, 'backups', kept)).equals(harmed)).toBe(true);
      expect(backups.some((f) => f.startsWith('ordo-pre-restore-'))).toBe(false);
      const again = await accountsHub({ dataDir });
      const c = client(again.url, key);
      expect((await c.fetch('/auth/pin', { method: 'POST', json: { pin: OPERATE_PIN } })).status).toBe(200);
      expect((await c.json<LibrarySnapshot>('/library/snapshot')).themes.length).toBeGreaterThan(0);
      await again.cleanup();
    });

  it('takes a database that is only in use, or a full disk, for no damage', async () => {
    const file = join(tempDir(), 'any.db');
    const db = new Database(file);
    db.exec('CREATE TABLE t (x); BEGIN EXCLUSIVE');
    const other = new Database(file, { timeout: 0 });
    const thrown = (fn: () => unknown): unknown => {
      try {
        fn();
      } catch (e) {
        return e;
      }
    };
    const busy = thrown(() => other.exec('VACUUM'));
    expect(busy).toMatchObject({ code: 'SQLITE_BUSY' });
    expect(isDamage(busy)).toBe(false);
    for (const code of ['SQLITE_FULL', 'SQLITE_CANTOPEN', 'SQLITE_IOERR_WRITE', undefined])
      expect(isDamage({ code }), code).toBe(false);
    for (const code of ['SQLITE_NOTADB', 'SQLITE_CORRUPT', 'SQLITE_CORRUPT_INDEX', 'SQLITE_IOERR_READ'])
      expect(isDamage({ code }), code).toBe(true);
    other.close();
    db.close();
  });
});

describe('ordo.db is lost, and the service goes live from the saved copy', () => {
  it('with all its decks: a new database cannot tell what Booth had', async () => {
    const h = await accountsTwoProcesses();
    const ben = addPerson(h, { name: 'Ben', booth: 'run', app: 'booth' });
    const maria = addPerson(h, { name: 'Maria' });
    const [church, hers] = [await make(ben, 'Church'), await make(maria, 'Hers')];
    await share(maria, hers.id, BOOTH, 'view');
    const items = [church, hers].map((d) => ({ id: `r${d.id}`, kind: 'presentation', presentationId: d.id }));
    const pl = await ben.json<{ id: string }>('/playlists', {
      method: 'POST',
      json: { name: 'Sunday', items },
    });
    const say = (c: Client, json: object) => c.json('/live/events', { method: 'POST', json });
    const titles = async (c: Client) =>
      Object.values((await c.json<{ state: LiveState }>('/live')).state.resolved!.presentations)
        .map((p) => p.title)
        .sort();
    await say(ben, { k: 'goLive', playlistId: pl.id });
    await say(ben, { k: 'endService', at: Date.now() });
    // both were deleted, and the playlist: this library remembers, and they stay away
    const { lib, db } = h.lib;
    for (const d of [church, hers]) lib.presentations.delete(d.id);
    lib.playlists.delete(pl.id);
    h.live.setLibrary(undefined, 'failed');
    await say(ben, { k: 'goLive', playlistId: pl.id });
    expect(await titles(ben)).toEqual([]);
    await say(ben, { k: 'endService', at: Date.now() });
    // a new one remembers nothing
    db.prepare(`DELETE FROM gone_items`).run();
    await say(ben, { k: 'goLive', playlistId: pl.id });
    expect(await titles(ben)).toEqual(['Church', 'Hers']);
    await h.close();
  });
});
