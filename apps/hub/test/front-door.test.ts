/**
 * The front door (door.ts, `ORDO_FRONT_DOOR`, off by default): live processes behind a process that has the port. Here with real
 * processes started from source, two of them by id, and in one process for what a request looks like when it arrives.
 */
import { readFileSync } from 'node:fs';
import { request } from 'node:http';
import { createRequire } from 'node:module';
import { createServer, Socket } from 'node:net';
import { dirname, join } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { newId, type Presentation } from '@ordo/domain';
import { HEADER_ROOM } from '@ordo/protocol';
import pino from 'pino';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { frontDoorConfig, type HubConfig } from '../src/config.ts';
import { createFrontDoor, type FrontDoor } from '../src/door.ts';
import { roomOf } from '../src/roomof.ts';
import { HEADER_INTERNAL } from '../src/http.ts';
import { type LocksMsg, mergeLocks, sendSocket } from '../src/ipc.ts';
import { createLibraryProcess, type LibraryProcess } from '../src/libproc.ts';
import { createLiveProcess, liveDbPath, type LiveProcess } from '../src/liveproc.ts';
import { noSystemFaces } from '../src/pptx/systemFaces.ts';
import { Supervisor } from '../src/supervisor.ts';
import {
  byType,
  type Client,
  client,
  connectWs,
  EDIT_PIN,
  OPERATE_PIN,
  sleep,
  song,
  tempDir,
  type WsClient,
} from './helpers.ts';

const here = dirname(fileURLToPath(import.meta.url));
const tsx = pathToFileURL(
  join(dirname(createRequire(import.meta.url).resolve('tsx/package.json')), 'dist', 'loader.mjs'),
).href;

async function until(fn: () => boolean | Promise<boolean>, ms = 20_000, what = 'condition'): Promise<void> {
  for (const end = Date.now() + ms; !(await fn()); await sleep(25))
    if (Date.now() > end) throw new Error(`timed out waiting for ${what}`);
}
const freePort = () =>
  new Promise<number>((resolve) => {
    const s = createServer().listen(0, '127.0.0.1', () => {
      const { port } = s.address() as { port: number };
      s.close(() => resolve(port));
    });
  });

/** A session at one of the live processes: every request and socket of it names the id. */
async function booth(base: string, id?: string) {
  const headers: Record<string, string> = id ? { [HEADER_ROOM]: id } : {};
  const c = client(base, '', headers);
  await c.json('/auth/pin', { method: 'POST', json: { pin: OPERATE_PIN } });
  return { c, ws: () => connectWs(base, { cookie: c.cookie, headers }) };
}
const say = (c: Client, event: object) =>
  c.json<{ seq: number }>('/live/events', { method: 'POST', json: { id: newId(), event } });

/** GO over the socket `n` times, one after the other: how long each took to be acknowledged. */
async function gos(ws: WsClient, n: number, cues: number): Promise<number[]> {
  const out: number[] = [];
  for (let i = 0; i < n; i++) {
    const id = newId();
    const t0 = performance.now();
    ws.send({ t: 'live.event', id, event: { k: 'go', cueIndex: i % cues, at: Date.now() + 33 } });
    const ack = await ws.next((m) => m.t === 'live.ack' && m.id === id);
    expect(ack.rejected).toBeUndefined();
    out.push(performance.now() - t0);
    await sleep(10);
  }
  return out;
}

async function playlistOf(c: Client, name: string, decks: Presentation[]) {
  return c.json<{ id: string }>('/playlists', {
    method: 'POST',
    json: { name, items: decks.map((p) => ({ id: newId(), kind: 'presentation', presentationId: p.id })) },
  });
}

describe('live processes behind the front door', () => {
  let sup: Supervisor | undefined;
  const sockets: WsClient[] = [];
  afterEach(async () => {
    for (const s of sockets.splice(0)) s.ws.terminate();
    await sup?.shutdown('test');
    sup = undefined;
  });

  async function start(dir: string, o: { door?: boolean; lives?: string[] } = {}) {
    const port = await freePort();
    sup = new Supervisor({
      entry: join(here, '../src/main.ts'),
      execArgv: ['--import', tsx],
      env: {
        ...process.env,
        ORDO_DATA: dir,
        ORDO_DOMAIN: 'localhost',
        ORDO_PORT: String(port),
        ORDO_HOST: '127.0.0.1',
        ORDO_DEV_PIN: `${OPERATE_PIN}:${EDIT_PIN}`,
        ORDO_LOG_LEVEL: 'fatal',
        ORDO_MIN_FREE_GB: '0',
      },
      dataDir: dir,
      log: pino({ level: 'silent' }),
      door: true,
      ...o,
    });
    await sup.start();
    const s = sup;
    await until(() => s.status().every((p) => p.state === 'up'), 60_000, 'every process up');
    const base = `http://localhost:${port}`;
    const pid = (name: string) => s.status().find((p) => p.name === name)!.pid!;
    const back = (name: string, restarts: number) =>
      until(
        () => {
          const p = s.status().find((x) => x.name === name)!;
          return p.state === 'up' && p.restarts >= restarts;
        },
        40_000,
        `${name} back`,
      );
    return { base, port, sup: s, pid, back };
  }
  const open = async (b: { ws(): Promise<WsClient> }) => {
    const ws = await b.ws();
    sockets.push(ws);
    await ws.next(byType('live.state'));
    return ws;
  };

  it('keeps two services apart: one that is blocked, or killed, neither delays nor drops the other', async () => {
    const dir = tempDir();
    const { base, sup: s, pid, back } = await start(dir, { lives: ['main', 'second'] });
    expect(s.status().map((p) => p.name)).toEqual(['library', 'live', 'live:second', 'door']);
    const [a, b] = [await booth(base, 'main'), await booth(base, 'second')];
    const shared = await a.c.json<Presentation>('/presentations', { method: 'POST', json: song('Shared') });
    const own = await b.c.json<Presentation>('/presentations', { method: 'POST', json: song('Own') });
    const one = await playlistOf(a.c, 'One', [shared]);
    const two = await playlistOf(b.c, 'Two', [shared, own]);
    await say(a.c, { k: 'goLive', playlistId: one.id });
    await say(b.c, { k: 'goLive', playlistId: two.id });
    const modes = async (c: Client) => (await c.json<{ playlistId?: string }>('/live/summary')).playlistId;
    expect([await modes(a.c), await modes(b.c)]).toEqual([one.id, two.id]);
    const [wa, wb] = [await open(a), await open(b)];
    await say(a.c, { k: 'go', cueIndex: 0, at: Date.now() });
    const cues = (await b.c.json<{ state: { cues: unknown[] } }>('/live')).state.cues.length;
    const before = await gos(wb, 40, cues);
    const told = wa.messages.length;

    // The first one's loop stands still: as a stuck one does, until the supervisor kills it (5 s of silence).
    process.kill(pid('live'), 'SIGSTOP');
    const during = await gos(wb, 40, cues);
    const t0 = performance.now();
    await b.c.json(`/presentations/${own.id}`);
    // A write is held for the live process it was sent through, not for the blocked one.
    await b.c.json('/presentations', { method: 'POST', json: song('Written meanwhile') });
    expect((await fetch(`${base}/`)).status).toBe(200);
    expect(performance.now() - t0).toBeLessThan(1500);
    const late = open(b);
    await late;
    expect(wa.messages.length).toBe(told);
    await back('live', 1);
    expect(Math.max(...during)).toBeLessThan(Math.max(250, 3 * Math.max(...before)));

    // Killed outright, while the other goes on.
    process.kill(pid('live'), 'SIGKILL');
    const killed = await gos(wb, 40, cues);
    expect(Math.max(...killed)).toBeLessThan(Math.max(250, 3 * Math.max(...before)));
    expect(wb.ws.readyState).toBe(wb.ws.OPEN);
    expect(wb.messages.filter((m) => m.t === 'bye')).toEqual([]);
    await back('live', 2);
    // Its service is as it was, and the other's was never its.
    const st = await a.c.json<{ state: { live?: number; resolved: { playlist: { id: string } } } }>('/live');
    expect([st.state.live, st.state.resolved.playlist.id]).toEqual([0, one.id]);
    expect(
      s
        .status()
        .filter((p) => p.name !== 'live')
        .map((p) => p.restarts),
    ).toEqual([0, 0, 0]);

    // Each has a copy of its own: what is deleted stays in both services, and one that ends leaves the other alone.
    expect((await b.c.fetch(`/presentations/${shared.id}`, { method: 'DELETE' })).status).toBe(204);
    await say(b.c, { k: 'endService', at: Date.now() });
    const { state } = await a.c.json<{ state: { mode: string; resolved: { presentations: object } } }>(
      '/live',
    );
    expect(state.mode).toBe('live');
    expect(Object.keys(state.resolved.presentations)).toContain(shared.id);
  }, 180_000);

  it('hands connections over: the front door can die and every screen stays connected', async () => {
    const { base, pid, back } = await start(tempDir());
    const a = await booth(base);
    const p = await a.c.json<Presentation>('/presentations', { method: 'POST', json: song() });
    const pl = await playlistOf(a.c, 'Sunday', [p]);
    await say(a.c, { k: 'goLive', playlistId: pl.id });
    const ws = await open(a);
    const door = pid('door');
    process.kill(door, 'SIGKILL');
    await until(() => {
      try {
        process.kill(door, 0);
        return false;
      } catch {
        return true;
      }
    });
    await gos(ws, 5, 2);
    await back('door', 1);
    expect(ws.ws.readyState).toBe(ws.ws.OPEN);
    // It knows at once where everything is, and what was applied: a write that changes nothing does not wait.
    const t0 = performance.now();
    await a.c.json('/auth/me');
    await a.c.json('/settings/general', { method: 'PUT', json: await a.c.json('/settings/general') });
    expect(performance.now() - t0).toBeLessThan(1500);
    await open(a);

    // The library dies: the service runs on, and the front door says so.
    process.kill(pid('library'), 'SIGKILL');
    await until(async () => (await a.c.fetch('/playlists')).status === 503, 5000, 'library away');
    await gos(ws, 5, 2);
    await back('library', 1);
    await until(async () => (await a.c.fetch('/playlists')).status === 200, 10_000, 'library back');
  }, 120_000);

  it('takes over the running service of a hub without it, and gives it back; words fixed live reach the library', async () => {
    const dir = tempDir();
    const first = await start(dir, { door: false });
    expect(first.sup.status().map((p) => p.name)).toEqual(['library', 'live']);
    const a = await booth(first.base);
    const p = await a.c.json<Presentation>('/presentations', { method: 'POST', json: song() });
    const pl = await playlistOf(a.c, 'Sunday', [p]);
    await say(a.c, { k: 'goLive', playlistId: pl.id });
    await say(a.c, { k: 'go', cueIndex: 0, at: Date.now() });
    const slide = p.sections[0]!.slides[1]!;
    const fix = (text: string) => ({
      k: 'slide.editText',
      presentationId: p.id,
      slideId: slide.id,
      objectId: slide.objects[0]!.id,
      text,
    });
    await say(a.c, fix('Fixed before'));
    await first.sup.shutdown('upgrade');

    const second = await start(dir, { door: true });
    expect(second.sup.status().map((x) => x.name)).toEqual(['library', 'live', 'door']);
    const b = await booth(second.base);
    const live = () => b.c.json<{ seq: number; state: { mode: string; live?: number } }>('/live');
    expect(await live()).toMatchObject({ seq: 3, state: { mode: 'live', live: 0 } });
    expect(JSON.parse(readFileSync(join(dir, 'supervisor.json'), 'utf8')).processes).toHaveLength(3);
    const health = await b.c.json<{ library: string; processes: { name: string; state: string }[] }>(
      '/health',
    );
    expect(health.library).toBe('up');
    await until(
      async () =>
        (await b.c.json<typeof health>('/health')).processes.map((x) => `${x.name} ${x.state}`).join() ===
        'library up,live up,door up',
      5000,
      'health names every process',
    );
    await say(b.c, fix('Fixed after'));
    await second.sup.shutdown('switched off');

    const third = await start(dir, { door: false });
    const c = await booth(third.base);
    expect(await c.c.json('/live')).toMatchObject({ seq: 4, state: { mode: 'live', live: 0 } });
    await third.sup.shutdown('and on again');

    const fourth = await start(dir);
    const d = await booth(fourth.base);
    await say(d.c, { k: 'endService', at: Date.now() });
    const words = async () =>
      (await d.c.json<Presentation>(`/presentations/${p.id}`)).sections[0]!.slides[1]!.objects[0] as {
        text?: string;
      };
    await until(async () => (await words()).text === 'Fixed after', 10_000, 'the fix in the library');
    const ws = await open(d);
    const pids = fourth.sup.status().map((x) => x.pid!);
    await fourth.sup.shutdown('test');
    // A clean end: the screens are told, and nothing is left behind.
    await until(() => ws.ws.readyState === ws.ws.CLOSED, 3000, 'socket closed');
    for (const x of pids) expect(() => process.kill(x, 0)).toThrow();
  }, 180_000);
});

describe('a live process that is down for good', () => {
  const make = (env: Record<string, string>, o: object = {}) =>
    new Supervisor({
      entry: join(here, 'fixtures/child.mjs'),
      execArgv: [],
      env: { ...process.env, ...env },
      dataDir: tempDir(),
      log: pino({ level: 'silent' }),
      restartDelaysMs: [10],
      budget: { max: 1, windowMs: 60_000 },
      door: true,
      lives: ['main', 'second'],
      ...o,
    });

  it('leaves the others running', async () => {
    const down: string[] = [];
    const s = make({ FIXTURE_CRASH: 'live:main' }, { onGiveUp: (n: string) => down.push(n) });
    await s.start();
    try {
      await until(() => down.length > 0, 10_000, 'given up');
      expect(down).toEqual(['live']);
      expect(s.status().map((p) => [p.name, p.state])).toEqual([
        ['library', 'up'],
        ['live', 'failed'],
        ['live:second', 'up'],
        ['door', 'up'],
      ]);
    } finally {
      await s.shutdown('test');
    }
  });

  it('ends the hub when it is the last, and so does the front door', async () => {
    const exit = vi.spyOn(process, 'exit').mockImplementation((() => undefined) as never);
    try {
      for (const env of [{ FIXTURE_CRASH: 'live' }, { FIXTURE_CRASH: 'door' }]) {
        exit.mockClear();
        const s = make(env);
        await s.start();
        await until(() => exit.mock.calls.length > 0, 10_000, 'the end');
        expect(exit).toHaveBeenCalledWith(1);
        expect(s.status().every((p) => p.state === 'stopped' || p.state === 'failed')).toBe(true);
      }
    } finally {
      exit.mockRestore();
    }
  });

  it('starts with ids only that are a folder name, each once', () => {
    expect(() => make({}, { lives: ['../x'] })).toThrow(/not ids/);
    expect(() => make({}, { lives: ['a', 'a'] })).toThrow(/not ids/);
  });
});

describe('what arrives behind the front door', () => {
  const closers: (() => Promise<unknown>)[] = [];
  afterEach(async () => {
    for (const c of closers.splice(0).reverse()) await c();
  });

  async function parts(over: Partial<HubConfig> = {}, ids = ['main']) {
    const dir = tempDir();
    const secret = 'test-secret';
    const cfg: Partial<HubConfig> = {
      minFreeBytes: 0,
      dataDir: dir,
      domain: 'localhost',
      devPin: `${OPERATE_PIN}:${EDIT_PIN}`,
      logToStdout: false,
      logLevel: 'warn',
      scheduleBackups: false,
      appsDir: join(dir, 'no-apps'),
      host: '127.0.0.1',
      port: 0,
      systemFaces: noSystemFaces,
      ...over,
    };
    const lives = new Map<string, LiveProcess>();
    let door: FrontDoor | undefined;
    const library: LibraryProcess = await createLibraryProcess(cfg, {
      secret,
      onChanges: (changes, seq, access) => {
        for (const l of lives.values()) l.onLibraryChanges(changes, seq, access);
      },
    });
    closers.push(() => library.close());
    for (const id of ids) {
      const l = await createLiveProcess(cfg, {
        secret,
        libraryUrl: library.url,
        door: { id, onApplied: (seq) => door?.applied(id, seq) },
      });
      lives.set(id, l);
      closers.push(() => l.close());
    }
    door = await createFrontDoor(cfg, {
      secret,
      ids,
      libraryUrl: library.url,
      hand: (m, socket) => lives.get(m.id)!.takeSocket(m, socket),
    });
    for (const [id, l] of lives) door.setLive(id, l.url);
    closers.push(() => door!.close());
    return { door, library, lives, live: lives.get(ids[0]!)!, dir };
  }
  const ipsOf = (l: LiveProcess) =>
    [...(Reflect.get(l.sockets, 'clients') as Set<{ ip: string }>)].map((c) => c.ip);

  it('knows the client as the hub without it does: a forged address counts only from a trusted proxy', async () => {
    const forged = { 'x-forwarded-for': '203.0.113.9', 'x-forwarded-host': 'evil.example' };
    for (const [trustedProxies, ip] of [
      [[], '127.0.0.1'],
      [['127.0.0.1'], '203.0.113.9'],
    ] as const) {
      const { door, live } = await parts({ trustedProxies: [...trustedProxies] });
      const headers = trustedProxies.length ? { ...forged, 'x-forwarded-host': 'localhost' } : forged;
      const c = client(door.url, '', headers);
      expect((await c.fetch('/auth/pin', { method: 'POST', json: { pin: OPERATE_PIN } })).status).toBe(200);
      const ws = await connectWs(door.url, { cookie: c.cookie, headers });
      await ws.next(byType('welcome'));
      expect(ipsOf(live)).toEqual([ip]);
      ws.ws.terminate();
      if (trustedProxies.length) {
        // A trusted proxy that says another host is refused, for a page, the API and a socket.
        const other = { 'x-forwarded-host': 'evil.example' };
        expect((await client(door.url, '', other).fetch('/live')).status).toBe(421);
        expect((await fetch(`${door.url}/`, { headers: other })).status).toBe(421);
        await expect(connectWs(door.url, { headers: other })).rejects.toThrow(/421/);
      }
    }
  });

  it('lets nobody past the sign-in, to the inner addresses, or straight to the live process', async () => {
    const { door, live } = await parts();
    const none = client(door.url);
    expect([(await none.fetch('/live')).status, (await none.fetch('/playlists')).status]).toEqual([401, 401]);
    const ws = await connectWs(door.url);
    expect(await ws.next(byType('bye'))).toMatchObject({ reason: 'unauthorized' });
    await expect(connectWs(door.url, { origin: 'https://evil.example' })).rejects.toThrow(/403/);
    // `/internal` is a page's address here, whatever secret somebody sends.
    const inner = await fetch(`${door.url}/internal/diag`, { headers: { [HEADER_INTERNAL]: 'guess' } });
    expect(await inner.text()).not.toMatch(/journal/);
    // The live process's own port answers only the hub, and takes no socket at all.
    expect((await fetch(`${live.url}/api/v1/health`)).status).toBe(403);
    await expect(connectWs(live.url)).rejects.toThrow();
    expect(door.routes.map((r) => r.url)).toEqual(['/*']);
  });

  it('sends each request to the live process it names, and to no other when that one is not there', async () => {
    const { door, lives } = await parts({}, ['main', 'second']);
    const at = async (id?: string) => {
      const c = client(door.url, '', id ? { [HEADER_ROOM]: id } : {});
      await c.json('/auth/pin', { method: 'POST', json: { pin: OPERATE_PIN } });
      return c;
    };
    const [a, b] = [await at(), await at('second')];
    const p = await a.json<Presentation>('/presentations', { method: 'POST', json: song() });
    const pl = await playlistOf(a, 'Sunday', [p]);
    await say(b, { k: 'goLive', playlistId: pl.id });
    expect((await a.json<{ mode: string }>('/live/summary')).mode).toBe('idle');
    expect((await b.json<{ mode: string }>('/live/summary')).mode).toBe('live');
    expect(lives.get('second')!.live.state.mode).toBe('live');
    const ws = await connectWs(door.url, {
      cookie: b.cookie,
      headers: { [HEADER_ROOM]: 'second' },
    });
    expect(await ws.next(byType('live.state'))).toMatchObject({ state: { mode: 'live' } });
    ws.ws.terminate();
    expect((await client(door.url, a.cookie, { [HEADER_ROOM]: 'third' }).fetch('/live')).status).toBe(404);
    // Away: closed, not answered, as by a hub that is not there. The library is not its business.
    door.setLive('second', undefined);
    await expect(b.fetch('/live')).rejects.toThrow();
    await expect(
      connectWs(door.url, { cookie: b.cookie, headers: { [HEADER_ROOM]: 'second' } }),
    ).rejects.toThrow();
    expect((await b.fetch('/playlists')).status).toBe(200);
    expect((await a.fetch('/live')).status).toBe(200);
  });

  it('answers a write only when its live process has applied it', async () => {
    const { door, live } = await parts();
    const c = client(door.url);
    await c.json('/auth/pin', { method: 'POST', json: { pin: OPERATE_PIN } });
    const outs = await c.json<{ token: string; lookId: string }[]>('/settings/outputs');
    const out = client(door.url, '', { 'x-ordo-token': outs[0]!.token });
    for (let i = 1; i <= 3; i++) {
      const looks = await c.json<{ id: string; name: string }[]>('/settings/looks');
      await c.json('/settings/looks', {
        method: 'PUT',
        json: looks.map((l) => (l.id === outs[0]!.lookId ? { ...l, name: `Look ${i}` } : l)),
      });
      const now = await out.json<{ looks: { id: string; name: string }[] }>('/output/config');
      expect(now.looks.find((l) => l.id === outs[0]!.lookId)?.name).toBe(`Look ${i}`);
    }
    expect(live.live.state.mode).toBe('idle');
  });

  it('passes a large upload to the library without the live process', async () => {
    const { door, live } = await parts();
    const c = client(door.url);
    await c.json('/auth/pin', { method: 'POST', json: { pin: OPERATE_PIN } });
    const before = live.proxy.stats.forwarded;
    const status = await new Promise<number>((resolve, reject) => {
      const r = request(
        `${door.url}/api/v1/nowhere`,
        { method: 'POST', headers: { cookie: c.cookie, 'x-ordo': '1' } },
        (res) => {
          res.resume();
          // The answer comes before the body is through. The hub closed under the rest of it is, in Node, a write error
          // with no listener for a moment (`responseKeepAlive` in _http_client): so not before the request has ended.
          r.on('close', () => resolve(res.statusCode!));
        },
      );
      r.on('error', reject);
      r.end(Buffer.alloc(5 * 1024 * 1024));
    });
    expect(status).toBeGreaterThanOrEqual(400);
    expect(live.proxy.stats.forwarded).toBe(before);
  });
});

describe('small parts', () => {
  it('reads nothing more from a connection it hands over', async () => {
    // Node goes on reading, and drops what it reads, until the other process says it has it: the client's first message.
    const accepted = new Promise<Socket>((resolve) => {
      const s = createServer((c) => {
        resolve(c);
        s.close();
      }).listen(0, '127.0.0.1', () => {
        peer.connect((s.address() as { port: number }).port, '127.0.0.1');
      });
    });
    const peer = new Socket();
    const socket = await accepted;
    try {
      let given: unknown;
      const send = (_m: unknown, handle: unknown) => {
        given = handle;
        return true;
      };
      const m = {
        t: 'socket' as const,
        id: 'main',
        req: { method: 'GET', url: '/ws', headers: {} },
        head: Buffer.alloc(0),
      };
      sendSocket({ connected: true, send: send as never }, m, socket);
      expect(given).toBe(socket);
      await new Promise<void>((resolve) => peer.write('hello', () => resolve()));
      await sleep(100);
      expect(socket.bytesRead).toBe(0);
      sendSocket({ connected: false, send: send as never }, m, socket);
      expect(socket.destroyed).toBe(true);
    } finally {
      peer.destroy();
      socket.destroy();
    }
  });

  it('is off unless it is said', () => {
    expect([undefined, '', 'auto', 'off', 'maybe', 'on', '1'].map((v) => frontDoorConfig(v).on)).toEqual([
      false,
      false,
      false,
      false,
      false,
      true,
      true,
    ]);
  });

  it('finds the id a request names', () => {
    const req = (url: string, headers = {}) => ({ url, headers }) as Parameters<typeof roomOf>[0];
    expect(roomOf(req('/ws?room=x'), ['main'])).toBeUndefined();
    expect(roomOf(req('/ws'), ['main', 'b'])).toBe('main');
    expect(roomOf(req('/ws?room=b'), ['main', 'b'])).toBe('b');
    expect(roomOf(req('/', { [HEADER_ROOM]: 'b' }), ['main', 'b'])).toBe('b');
    expect(roomOf(req('/ws?room=c'), ['main', 'b'])).toBeUndefined();
    // A picture names no room; its cookie says where it is nearest, and nothing that is gone.
    const cookie = (id: string) => ({ cookie: `a=1; ordo_room=${id}` });
    expect(roomOf(req('/api/v1/files/x', cookie('b')), ['main', 'b'])).toBe('b');
    expect(roomOf(req('/api/v1/files/x', cookie('c')), ['main', 'b'])).toBe('main');
    expect(roomOf(req('/api/v1/live', cookie('b')), ['main', 'b'])).toBe('main');
  });

  it('puts what several hold together, and leaves one as it said it', () => {
    const m = (o: Partial<LocksMsg>): LocksMsg => ({
      t: 'locks',
      mode: 'live',
      presentations: [],
      media: [],
      fonts: [],
      ...o,
    });
    const [a, b] = [
      m({ playlistId: 'a', presentations: ['1', '2'], fonts: ['f'] }),
      m({ playlistId: 'b', presentations: ['2', '3'], media: ['m'] }),
    ];
    expect(mergeLocks([a])).toBe(a);
    expect(mergeLocks([a, b])).toMatchObject({
      mode: 'live',
      playlists: ['a', 'b'],
      presentations: ['1', '2', '3'],
      media: ['m'],
      fonts: ['f'],
    });
    expect(mergeLocks([m({ mode: 'idle' }), b])).toMatchObject({
      mode: 'live',
      playlistId: 'b',
      presentations: ['2', '3'],
    });
    expect(mergeLocks([m({ mode: 'idle' }), m({ mode: 'idle' })])).toMatchObject({
      mode: 'idle',
      playlists: [],
    });
  });

  it('keeps the default process in the file it always had, and any other in a folder of its own', () => {
    const dir = tempDir();
    expect(liveDbPath(dir)).toBe(join(dir, 'live.db'));
    expect(liveDbPath(dir, 'main')).toBe(join(dir, 'live.db'));
    expect(liveDbPath(dir, 'second')).toBe(join(dir, 'live', 'second', 'live.db'));
  });
});
