/**
 * Rooms (design/39 §4-§8): a second room beside a hub that had none, with real processes started from source; its own
 * screens, volume and lights, and the songs of the church.
 */
import { existsSync, readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { createServer } from 'node:net';
import { dirname, join } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { newId, type Presentation, type Room } from '@ordo/domain';
import { HEADER_ROOM, type LibrarySnapshot, NO_ROOM, type Settings } from '@ordo/protocol';
import pino from 'pino';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { NEEDS_FORMAT, openDb, PLANS_FORMAT, ROOMS_FORMAT } from '../src/db.ts';
import { Library } from '../src/library.ts';
import { Supervisor } from '../src/supervisor.ts';
import {
  byType,
  type Client,
  client,
  connectWs,
  EDIT_PIN,
  login,
  OPERATE_PIN,
  sleep,
  song,
  startHub,
  tempDir,
  type WsClient,
} from './helpers.ts';

const here = dirname(fileURLToPath(import.meta.url));
const tsx = pathToFileURL(
  join(dirname(createRequire(import.meta.url).resolve('tsx/package.json')), 'dist', 'loader.mjs'),
).href;

async function until(fn: () => boolean | Promise<boolean>, what: string, ms = 30_000): Promise<void> {
  for (const end = Date.now() + ms; !(await fn().valueOf()); await sleep(50))
    if (Date.now() > end) throw new Error(`timed out waiting for ${what}`);
}
const freePort = () =>
  new Promise<number>((resolve) => {
    const s = createServer().listen(0, '127.0.0.1', () => {
      const { port } = s.address() as { port: number };
      s.close(() => resolve(port));
    });
  });

describe('a second room (real processes)', () => {
  let sup: Supervisor;
  let base: string;
  let dir: string;
  let env: NodeJS.ProcessEnv;
  let main: Client;
  let zh: Client;
  const sockets: WsClient[] = [];
  const start = async () => {
    sup = new Supervisor({
      entry: join(here, '../src/main.ts'),
      execArgv: ['--import', tsx],
      env,
      dataDir: dir,
      log: pino({ level: 'silent' }),
      rooms: true,
    });
    await sup.start();
    await up();
  };
  const names = () => sup.status().map((p) => p.name);
  const up = () => until(() => sup.status().every((p) => p.state === 'up'), 'every process up', 60_000);
  const at = async (room?: string) => {
    const c = client(base, '', room ? { [HEADER_ROOM]: room } : {});
    await c.json('/auth/pin', { method: 'POST', json: { pin: OPERATE_PIN } });
    return c;
  };
  const say = (c: Client, event: object) =>
    c.json<{ seq: number }>('/live/events', { method: 'POST', json: { id: newId(), event } });
  const setting = <K extends keyof Settings>(c: Client, k: K) =>
    c.json<NonNullable<Settings[K]>>(`/settings/${k}`);
  const open = async (c: Client, room?: string) => {
    const ws = await connectWs(base, { cookie: c.cookie, headers: room ? { [HEADER_ROOM]: room } : {} });
    sockets.push(ws);
    await ws.next(byType('live.state'));
    return ws;
  };

  beforeAll(async () => {
    dir = tempDir();
    const port = await freePort();
    base = `http://localhost:${port}`;
    env = {
      ...process.env,
      ORDO_DATA: dir,
      ORDO_DOMAIN: 'localhost',
      ORDO_PORT: String(port),
      ORDO_HOST: '127.0.0.1',
      ORDO_DEV_PIN: `${OPERATE_PIN}:${EDIT_PIN}`,
      ORDO_LOG_LEVEL: 'fatal',
      ORDO_MIN_FREE_GB: '0',
    };
    await start();
  }, 90_000);
  afterAll(async () => {
    for (const s of sockets) s.ws.terminate();
    await sup?.shutdown('test');
  });

  it('is added while the hub runs, and begins with the set-up there is', async () => {
    main = await at();
    expect(names()).toEqual(['library', 'live']);
    expect((await main.json<Settings>('/settings')).rooms).toBeUndefined();
    const audio = await setting(main, 'audio');
    await main.json('/settings/audio', { method: 'PUT', json: { ...audio, masterDb: -4 } });
    const refused = await main.fetch('/rooms', { method: 'POST', json: { name: 'Chinese' } });
    expect(refused.status).toBe(400);
    const room = await main.json<Room>('/rooms', {
      method: 'POST',
      json: { name: 'Chinese', first: 'English', shares: ['main'] },
    });
    expect(room).toEqual({ id: 'chinese', name: 'Chinese', shares: ['main'], usual: 'shared' });
    await until(() => names().length === 4, 'the front door');
    await up();
    expect(names()).toEqual(['library', 'live', 'live:chinese', 'door']);

    zh = await at('chinese');
    const mine = await zh.json<LibrarySnapshot>('/library/snapshot');
    expect(mine.settings.rooms?.map((r) => r.name)).toEqual(['English', 'Chinese']);
    expect(mine.settings.audio.masterDb).toBe(-4);
    const [a, b] = [await setting(main, 'outputs'), await setting(zh, 'outputs')];
    expect(b.map((o) => o.name)).toEqual(a.map((o) => o.name));
    // Screens of its own: no link of one room opens a screen of the other.
    expect(new Set([...a, ...b].map((o) => o.id)).size).toBe(a.length * 2);
    expect(new Set([...a, ...b].map((o) => o.token)).size).toBe(a.length * 2);
    // An older ordo would run both as one. One from before plans is kept out of every library.
    const db = openDb(join(dir, 'ordo.db'));
    expect(db.prepare(`SELECT value FROM meta WHERE key = ?`).get(NEEDS_FORMAT)).toEqual({
      value: String(Math.max(ROOMS_FORMAT, PLANS_FORMAT)),
    });
    db.close();
  }, 60_000);

  it('has its own volume, screens and lights; names and looks are the church’s', async () => {
    const [wa, wb] = [await open(main), await open(zh, 'chinese')];
    const audio = await setting(zh, 'audio');
    await zh.json('/settings/audio', { method: 'PUT', json: { ...audio, masterDb: -30 } });
    expect((await setting(main, 'audio')).masterDb).toBe(-4);
    expect((await setting(zh, 'audio')).masterDb).toBe(-30);
    // Told to the room it is about, as its own.
    const heard = await wb.next((m) => m.t === 'library.delta');
    expect(heard.changes).toEqual([
      { kind: 'settings', id: 'audio', entity: expect.objectContaining({ masterDb: -30 }) },
    ]);
    const surfaces = await setting(main, 'surfaces');
    const cue = (value: number) => ({ id: newId(), type: 'cc', channel: 1, number: 1, value });
    const saved = await main.fetch('/settings/surfaces', {
      method: 'PUT',
      json: { ...surfaces, midiPresets: [{ id: 'p1', name: 'Full', cues: [cue(127)] }] },
    });
    expect(saved.status, await saved.text()).toBe(200);
    const inZh = await setting(zh, 'surfaces');
    expect(inZh.midiPresets[0]!.name).toBe('Full');
    const mine = [{ ...inZh.midiPresets[0]!, name: 'Full lights', cues: [cue(5)] }];
    await zh.json('/settings/surfaces', { method: 'PUT', json: { ...inZh, midiPresets: mine } });
    const back = (await setting(main, 'surfaces')).midiPresets[0]!;
    expect([back.name, (back.cues[0] as { value: number }).value]).toEqual(['Full lights', 127]);
    // Never told of the other's volume.
    const toMain = wa.messages.flatMap((m) =>
      m.t === 'library.delta' ? (m.changes as { id: string }[]) : [],
    );
    expect(toMain.map((c) => c.id)).not.toContain('audio');
    expect(toMain.every((c) => !c.id.includes('@'))).toBe(true);
    // Its history is its own.
    const revs = await zh.json<unknown[]>('/settings/surfaces/revisions');
    expect(revs.length).toBeGreaterThan(0);
    const [o] = await setting(zh, 'outputs');
    const rotated = await zh.json<{ token: string }>(`/outputs/${o!.id}/token/rotate`, { method: 'POST' });
    expect((await setting(zh, 'outputs'))[0]!.token).toBe(rotated.token);
    const config = (token: string, room?: string) =>
      fetch(`${base}/api/v1/output/config`, {
        headers: { 'x-ordo-token': token, ...(room ? { [HEADER_ROOM]: room } : {}) },
      }).then((r) => r.status);
    expect([await config(rotated.token, 'chinese'), await config(o!.token!, 'chinese')]).toEqual([200, 401]);
    expect(await config(rotated.token)).toBe(401);
    // A change of a later snapshot is the room's too.
    const { seq } = await zh.json<LibrarySnapshot>('/library/snapshot');
    await main.json('/settings/audio', { method: 'PUT', json: { ...audio, masterDb: -6 } });
    const delta = await zh.json<{ changes: unknown[] }>(`/library/snapshot?since=${seq}`);
    expect(delta.changes).toEqual([]);
  }, 60_000);

  it('runs a service of its own; a song fixed live in one is fixed for the other’s Go live', async () => {
    const deck = await main.json<Presentation>('/presentations', { method: 'POST', json: song('Shared') });
    const list = (c: Client, name: string) =>
      c.json<{ id: string }>('/plans', {
        method: 'POST',
        json: { name, items: [{ id: newId(), kind: 'presentation', presentationId: deck.id }] },
      });
    const [en, cn] = [await list(main, 'Sunday 9:30'), await list(zh, 'Sunday 11:15')];
    const wb = await open(zh, 'chinese');
    await say(main, { k: 'goLive', planId: en.id });
    const told = await wb.next((m) => m.t === 'rooms' && (m.live as unknown[]).length === 1);
    expect(told.live).toEqual([{ room: 'main', planId: en.id, name: 'Sunday 9:30', at: expect.any(Number) }]);
    const slide = deck.sections[0]!.slides[0]!;
    const box = slide.objects.find((o) => o.type === 'text')!;
    const fix = (text: string) =>
      say(main, { k: 'slide.editText', presentationId: deck.id, slideId: slide.id, objectId: box.id, text });
    const words = (p: Presentation) =>
      (p.sections[0]!.slides[0]!.objects.find((o) => o.id === box.id) as { text: string }).text;
    const shown = async (c: Client) =>
      words(
        (await c.json<{ state: { resolved: { presentations: Record<string, Presentation> } } }>('/live'))
          .state.resolved.presentations[deck.id]!,
      );
    // The slide is on air: its screens get the fix once it has left, the other room at once.
    await say(main, { k: 'go', cueIndex: 0, at: Date.now() });
    await fix('Corrected once');
    await say(zh, { k: 'goLive', planId: cn.id });
    expect(await shown(zh)).toBe('Corrected once');
    // Again in the first room, which goes on from there; the other shows what it went live with.
    await fix('Corrected twice');
    await say(main, { k: 'endService', at: Date.now() });
    await until(
      async () => words(await main.json(`/presentations/${deck.id}`)) === 'Corrected twice',
      'the fix',
    );
    expect(await shown(zh)).toBe('Corrected once');
    // No room comes or goes during a service.
    expect((await main.fetch('/rooms/chinese', { method: 'DELETE' })).status).toBe(409);
    expect(
      (await main.fetch('/rooms/main', { method: 'PATCH', json: { name: 'English service' } })).status,
    ).toBe(200);
  }, 60_000);

  it('comes back with its service after the hub starts again, and goes when it is removed', async () => {
    await sup.shutdown('test');
    await start();
    expect(names()).toEqual(['library', 'live', 'live:chinese', 'door']);
    const [a, b] = [await at(), await at('chinese')];
    const mode = async (c: Client) => (await c.json<{ mode: string }>('/live/summary')).mode;
    expect([await mode(a), await mode(b)]).toEqual(['idle', 'live']);
    await say(b, { k: 'endService', at: Date.now() });
    await until(
      async () => (await a.fetch('/rooms/chinese', { method: 'DELETE' })).status === 200,
      'the removal',
    );
    await until(() => names().length === 3, 'one live process less');
    await up();
    const gone = await b.fetch('/live/summary');
    expect([gone.status, (await gone.json()).error.code]).toEqual([404, NO_ROOM]);
    expect((await a.json<Settings>('/settings')).rooms).toBeUndefined();
    expect(JSON.parse(readFileSync(join(dir, 'rooms.json'), 'utf8'))).toEqual(['main']);
    // With one room again, a start is as it always was.
    await sup.shutdown('test');
    await start();
    expect(names()).toEqual(['library', 'live']);
    expect((await b.fetch('/live/summary')).status).toBe(404);
  }, 120_000);
});

describe('one room', () => {
  it('keeps no list, and no mark but that of every library', () => {
    const file = join(tempDir(), 'ordo.db');
    const db = openDb(file);
    const lib = new Library(db, { timeZone: 'UTC' });
    expect(lib.rooms()).toEqual([]);
    expect(db.prepare(`SELECT value FROM meta WHERE key = ?`).get(NEEDS_FORMAT)).toEqual({
      value: String(PLANS_FORMAT),
    });
    db.close();
    expect(existsSync(file)).toBe(true);
  });

  it('a hub in one process says that it has one', async () => {
    const h = await startHub();
    const c = await login(h.url, OPERATE_PIN);
    const r = await c.fetch('/rooms', { method: 'POST', json: { name: 'B', first: 'A' } });
    expect(r.status).toBe(409);
  });
});
