/**
 * What the review of the ways in found (design/21, design/34 §3 and §5): requests a stranger leaves unfinished, wrong PINs
 * that locked the booth out, sessions that came back or lost their cookie, old links, the first PINs sent twice, and what a
 * restore brings back. Each of these failed before.
 */
import http, { createServer, type Server } from 'node:http';
import { type AddressInfo, connect } from 'node:net';
import { join } from 'node:path';
import { newId } from '@ordo/domain';
import type { AuthMeRes, BoothComputerRow, SessionRow } from '@ordo/protocol';
import Database from 'better-sqlite3';
import pino from 'pino';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { Auth } from '../src/auth.ts';
import { restoreBackup } from '../src/backup.ts';
import { networkOf } from '../src/net.ts';
import { People } from '../src/people.ts';
import { createProxy, type ProxyOpts } from '../src/proxy.ts';
import {
  accountsHub,
  accountsTwoProcesses,
  addPerson,
  type PersonClient,
  pinIn,
  placeOf,
  signIn,
} from './accounts-helpers.ts';
import { Browser } from './browser-helpers.ts';
import {
  type Client,
  client,
  connectWs,
  EDIT_PIN,
  OPERATE_PIN,
  sleep,
  startHub,
  tempDir,
  type TestHub,
} from './helpers.ts';
import { refusal, type TwoProcesses } from './phones-helpers.ts';
import { PretendGoogle } from './pretend-google.ts';
import { sha256 } from '../src/secrets.ts';

const PROXY = { trustedProxies: ['127.0.0.1/32'] };
const OUTSIDE = '203.0.113.12';
const HOUR = 3600_000;

/** Requests whose body never comes whole, held open until `drop`. */
function unfinished(url: string) {
  const agent = new http.Agent({ maxSockets: Infinity });
  const open: http.ClientRequest[] = [];
  return {
    /** Status codes that came, `undefined` where none did within `ms`. */
    send(n: number, method: string, path: string, o: { from?: (i: number) => string; ms?: number } = {}) {
      return Promise.all(
        Array.from(
          { length: n },
          (_, i) =>
            new Promise<number | undefined>((resolve) => {
              const req = http.request(
                `${url}/api/v1${path}`,
                {
                  agent,
                  method,
                  headers: {
                    'content-type': 'application/json',
                    'content-length': '500',
                    ...(o.from ? { 'x-forwarded-for': o.from(i) } : {}),
                  },
                },
                (res) => {
                  res.resume();
                  resolve(res.statusCode);
                },
              );
              req.on('error', () => resolve(undefined));
              req.write('{');
              open.push(req);
              setTimeout(() => resolve(undefined), o.ms ?? 1500).unref();
            }),
        ),
      );
    },
    drop() {
      for (const r of open.splice(0)) r.destroy();
      agent.destroy();
    },
  };
}
/** The answer's status, or 'none' when it does not come in time. */
const soon = (p: Promise<Response>, ms = 3000) =>
  Promise.race([p.then((r) => r.status), sleep(ms).then(() => 'none' as const)]);

describe('requests a stranger leaves unfinished (two processes)', () => {
  let h: TwoProcesses;
  let ruth: PersonClient;
  let bad: ReturnType<typeof unfinished>;
  beforeAll(async () => {
    h = await accountsTwoProcesses(PROXY);
    ruth = addPerson(h, { name: 'Ruth', admin: true, booth: 'run' });
  });
  afterAll(() => h.close());
  beforeEach(() => {
    bad = unfinished(h.base);
  });
  afterEach(() => bad.drop());

  for (const [what, path, status] of [
    ['refused', '/presentations', 401],
    ['for a route that is not there', '/nothing', 404],
  ] as const)
    it(`${what}: they hold no place, open or hung up`, async () => {
      expect(new Set(await bad.send(130, 'POST', path))).toEqual(new Set([status]));
      expect(await soon(ruth.fetch('/library/snapshot'))).toBe(200);
      bad.drop();
      expect(await soon(ruth.fetch('/library/snapshot'))).toBe(200);
    });

  it('of the sign-in: nobody else waits, whatever way the path is written', async () => {
    const from = (i: number) => `203.0.113.${i % 200}`;
    // None is answered yet: their bodies are still to come.
    expect(new Set(await bad.send(60, 'POST', '/auth/invitation', { from, ms: 500 }))).toEqual(
      new Set([undefined]),
    );
    expect(await soon(client(h.base).fetch('/auth/join'))).toBe(404);
    await bad.send(130, 'POST', '/%61uth/invitation', { from, ms: 500 });
    expect(await soon(ruth.fetch('/library/snapshot'))).toBe(200);
    expect(await soon(client(h.base).fetch('/auth/join'))).toBe(404);
  });

  it('one address sends so many at once, an IPv6 network counting as one', async () => {
    const got = await bad.send(33, 'POST', '/auth/invitation', {
      from: (i) => `2001:db8:1:1::${i + 1}`,
      ms: 500,
    });
    expect(got.filter((s) => s === 429)).toHaveLength(1);
    const other = client(h.base, '', { 'x-forwarded-for': '2001:db8:1:2::1' });
    const ask = { method: 'POST', json: { secret: 'x'.repeat(43) } };
    expect((await other.fetch('/auth/invitation', ask)).status).toBe(404);
    bad.drop();
    await sleep(100);
    const again = client(h.base, '', { 'x-forwarded-for': '2001:db8:1:1::1' });
    expect((await again.fetch('/auth/invitation', ask)).status).toBe(404);
  });

  it('a large upload that is refused is still taken to its end, and the connection goes on', async () => {
    const mb = 40;
    const socket = connect(Number(new URL(h.base).port), '127.0.0.1');
    let answers = '';
    socket.on('data', (d) => (answers += d));
    const send = (data: string | Buffer) => new Promise<void>((r) => socket.write(data, () => r()));
    const all = (async () => {
      await send(
        `POST /api/v1/media HTTP/1.1\r\nHost: localhost\r\nContent-Type: image/png\r\nContent-Length: ${mb << 20}\r\n\r\n`,
      );
      for (let i = 0; i < mb; i++) await send(Buffer.alloc(1 << 20));
      await send('GET /api/v1/auth/me HTTP/1.1\r\nHost: localhost\r\n\r\n');
      while (!answers.includes(' 200 ')) await sleep(20);
      return 'through';
    })();
    expect(await Promise.race([all, sleep(5000)])).toBe('through');
    expect(answers.match(/HTTP\/1.1 \d+/g)).toEqual(['HTTP/1.1 401', 'HTTP/1.1 200']);
    socket.destroy();
  });
});

describe('the small bodies the proxy reads itself', () => {
  let upstream: Server;
  let front: Server;
  let proxy: ReturnType<typeof createProxy>;
  let url: string;
  const got: { url?: string; body: string; length?: string }[] = [];
  beforeAll(async () => {
    upstream = createServer((req, res) => {
      let body = '';
      req.on('data', (d) => (body += d));
      req.on('end', () => {
        got.push({ url: req.url, body, length: req.headers['content-length'] });
        res.end('ok');
      });
    });
    await new Promise<void>((r) => upstream.listen(0, '127.0.0.1', r));
    const opts: ProxyOpts = {
      target: () => `http://127.0.0.1:${(upstream.address() as AddressInfo).port}`,
      secret: 'k',
      log: pino({ level: 'silent' }),
      trusted: () => false,
      effectiveHost: (r) => String(r.headers.host),
      openBodyMs: 200,
    };
    proxy = createProxy(opts);
    front = createServer(proxy);
    await new Promise<void>((r) => front.listen(0, '127.0.0.1', r));
    url = `http://127.0.0.1:${(front.address() as AddressInfo).port}`;
  });
  afterAll(() => {
    front.closeAllConnections();
    front.close();
    proxy.close();
    upstream.close();
  });

  it('go on whole, sent with a length or in chunks; too large or too slow is refused here', async () => {
    const post = (body: BodyInit, more = {}) =>
      fetch(`${url}/api/v1/shared/x/open`, { method: 'POST', body, ...more });
    expect((await post('{"a":1}')).status).toBe(200);
    const stream = new Blob(['{"b":', '2}']).stream();
    expect((await post(stream, { duplex: 'half' })).status).toBe(200);
    expect(got).toEqual([
      { url: '/api/v1/shared/x/open', body: '{"a":1}', length: '7' },
      { url: '/api/v1/shared/x/open', body: '{"b":2}', length: '7' },
    ]);
    expect((await post('x'.repeat(33 * 1024))).status).toBe(413);
    const slow = unfinished(url);
    expect(await slow.send(1, 'POST', '/auth/link')).toEqual([408]);
    slow.drop();
    expect(got).toHaveLength(2);
  });
});

describe('addresses are counted', () => {
  it('a public IPv6 address as its network, any other as itself', () => {
    expect(networkOf('2001:db8:1:1::1')).toBe(networkOf('2001:db8:1:1:ffff::9'));
    expect(networkOf('2001:db8:1:1::1')).toBe('2001:db8:1:1::/64');
    expect(networkOf('2001:db8:1:2::1')).not.toBe(networkOf('2001:db8:1:1::1'));
    for (const ip of ['fd00::5', 'fe80::1', '::1', '203.0.113.9', '192.168.1.4', 'x'])
      expect(networkOf(ip)).toBe(ip);
    expect(networkOf('::ffff:203.0.113.9')).toBe('203.0.113.9');
  });
});

for (const mode of ['one process', 'two processes'] as const)
  describe(`ways in: ${mode}`, () => {
    const google = new PretendGoogle();
    let h: TestHub | TwoProcesses;
    let people: People;
    beforeAll(async () => {
      const cfg = { ...PROXY, accounts: google.accounts([]), fetch: google.fetch };
      h = mode === 'one process' ? await accountsHub(cfg) : await accountsTwoProcesses(cfg);
      people = new People(placeOf(h).db, cfg.accounts);
    });
    afterAll(async () => ('base' in h ? h.close() : h.cleanup()));
    beforeEach(() => {
      for (const t of ['auth_attempts', 'auth_global_failures', 'booth_computers', 'booth_sessions'])
        placeOf(h).db.prepare(`DELETE FROM ${t}`).run();
    });
    const from = (ip: string, cookie = '') => client(placeOf(h).url, cookie, { 'x-forwarded-for': ip });
    const pin = (c: Client, p = OPERATE_PIN) => c.fetch('/auth/pin', { method: 'POST', json: { pin: p } });
    const rules = (json: object) => {
      placeOf(h)
        .db.prepare(
          `INSERT OR REPLACE INTO settings (key, rev, json, updated_at) VALUES ('_auth.pinRules', 1, ?, '')`,
        )
        .run(JSON.stringify(json));
    };
    const enrol = (c: Client, name = 'Sound desk') =>
      c.json<BoothComputerRow>('/booth-computers', { method: 'POST', json: { name } });
    const token = (c: Client) => /ordo_session=([^;]+)/.exec(c.cookie)![1]!;
    /** A service that somebody runs with the PIN. */
    const service = async (run: () => Promise<void>) => {
      const op = await pinIn(h, 'booth');
      const { id } = await op.json<{ id: string }>('/playlists', {
        method: 'POST',
        json: { id: newId(), rev: 1, name: 'Sunday', items: [] },
      });
      const event = (json: object) => op.json('/live/events', { method: 'POST', json });
      await event({ k: 'goLive', playlistId: id });
      // The library process hears of it a moment later.
      await sleep(100);
      try {
        await run();
      } finally {
        await event({ k: 'endService', at: Date.now() });
        await sleep(100);
      }
    };

    it('wrong PINs of others never lock the booth computer out, and its own never lock others', async () => {
      const booth = from(OUTSIDE);
      expect((await pin(booth)).status).toBe(200);
      await enrol(booth);
      await booth.fetch('/auth/logout', { method: 'POST' });
      rules({ anywhere: false, churchNetwork: false });
      try {
        // From the same address: a guest behind the router the booth is behind.
        for (let i = 0; i < 5; i++) expect((await pin(from(OUTSIDE))).status).toBe(401);
        expect((await pin(from(OUTSIDE))).status).toBe(429);
        // And from everywhere, until nobody outside may try any more.
        const add = placeOf(h).db.prepare(`INSERT INTO auth_global_failures (at) VALUES (?)`);
        for (let i = 0; i < 50; i++) add.run(Date.now());
        expect(await refusal(await pin(from('203.0.113.99')))).toMatchObject({ scope: 'everyone' });
        expect((await pin(booth)).status).toBe(200);

        placeOf(h).db.prepare(`DELETE FROM auth_global_failures`).run();
        const key = /ordo_booth=[^;]+/.exec(booth.cookie)![0];
        const locked = from('203.0.113.50', key);
        for (let i = 0; i < 5; i++) expect((await pin(locked, '999999')).status).toBe(401);
        expect(await refusal(await pin(locked))).toMatchObject({ code: 'locked_out', scope: 'network' });
        // Wherever the key goes, and only the key.
        expect((await pin(from('192.168.1.8', key))).status).toBe(429);
        expect((await pin(from('203.0.113.50'), EDIT_PIN)).status).toBe(200);
        expect(placeOf(h).db.prepare(`SELECT COUNT(*) n FROM auth_global_failures`).get()).toEqual({ n: 0 });
      } finally {
        placeOf(h).db.prepare(`DELETE FROM settings WHERE key = '_auth.pinRules'`).run();
      }
    });

    it('an IPv6 network gets five tries, not five for each of its addresses', async () => {
      for (let i = 0; i < 5; i++) expect((await pin(from(`2001:db8:1:1::${i}`), '999999')).status).toBe(401);
      expect((await pin(from('2001:db8:1:1::9'))).status).toBe(429);
      expect((await pin(from('2001:db8:1:2::9'))).status).toBe(200);
    });

    it('a session that ended does not come back with a service; one in use then goes on', async () => {
      const ben = addPerson(h, { name: 'Ben', booth: 'run' });
      const { db } = placeOf(h);
      const ended = signIn(h, ben.id, 'booth');
      const running = signIn(h, ben.id, 'booth');
      const set = (c: Client, end: number, seen: number) =>
        db
          .prepare(`UPDATE user_sessions SET expires_at = ?, last_seen = ? WHERE id = ?`)
          .run(Date.now() - end, Date.now() - seen, sha256(token(c)));
      set(ended, HOUR, HOUR);
      expect((await ended.fetch('/sessions')).status).toBe(401);
      await service(async () => {
        for (const path of ['/library/snapshot', '/live', '/sessions'])
          expect((await ended.fetch(path)).status, path).toBe(401);
        // Its end came a minute ago, while it was open.
        set(running, 60_000, 4 * 60_000);
        for (const path of ['/library/snapshot', '/live'])
          expect((await running.fetch(path)).status, path).toBe(200);
        const seen = await ben.json<SessionRow[]>('/sessions');
        expect(seen).toHaveLength(2);

        // "Sign out everywhere else" ends those past their end too.
        expect((await ben.fetch('/sessions?others=1', { method: 'DELETE' })).status).toBe(204);
        expect((await running.fetch('/live')).status).toBe(401);
        expect(db.prepare(`SELECT COUNT(*) n FROM user_sessions WHERE user_id = ?`).get(ben.id)).toEqual({
          n: 1,
        });
      });
    });

    it('signing in elsewhere does not clear away a session a service keeps going', () => {
      const { db, auth } = placeOf(h);
      const ben = addPerson(h, { name: 'Ben', booth: 'run' });
      const row = (t: string) => db.prepare(`SELECT 1 FROM user_sessions WHERE id = ?`).get(sha256(t));
      const now = Date.now();
      const o = { app: 'booth', cap: 'full', keep: false, device: 'x' } as const;
      const a = auth.createPersonSession(ben.id, o, now - 30 * HOUR).token;
      const b = auth.createPersonSession(ben.id, o, now - 30 * HOUR + 1).token;
      db.prepare(`UPDATE user_sessions SET last_seen = ? WHERE id = ?`).run(now - 60_000, sha256(a));
      auth.createPersonSession(ben.id, o, now);
      expect([!!row(a), !!row(b)]).toEqual([true, false]);
    });

    it('a cookie lasts longer than its session: the hub’s row decides', async () => {
      const age = (r: Response) =>
        Number(
          /Max-Age=(\d+)/.exec(r.headers.getSetCookie().find((c) => c.startsWith('ordo_session='))!)![1],
        ) * 1000;
      const { db } = placeOf(h);
      const c = from('192.168.1.9');
      const r = await pin(c);
      expect(age(r)).toBeGreaterThan(30 * 86400_000);
      const id = sha256(token(c));
      const row = db.prepare(`SELECT expires_at AS e FROM sessions WHERE id = ?`).get(id) as { e: number };
      expect(row.e - Date.now()).toBeLessThanOrEqual(HOUR);
      db.prepare(`UPDATE sessions SET expires_at = 1 WHERE id = ?`).run(id);
      expect((await c.json<AuthMeRes>('/auth/me')).role).toBeNull();
      const kim = addPerson(h, { name: 'Kim' });
      for (const [keep, hours] of [
        [false, 12],
        [true, 90 * 24],
      ] as const) {
        const { secret } = people.makeLink(kim.id);
        const link = await client(placeOf(h).url).fetch('/auth/link', {
          method: 'POST',
          json: { secret, app: 'decks', keep },
        });
        expect(age(link)).toBe((hours + 24) * HOUR);
      }
    });

    it('a QR code scanned by a whole room does not shut out who has a good link', async () => {
      const c = from('192.168.1.30');
      const ask = (path: string, json: object) => c.fetch(path, { method: 'POST', json });
      const old = () => ask('/auth/invitation', { secret: 'used-up-long-ago' });
      for (let i = 0; i < 10; i++) expect((await old()).status).toBe(404);
      const stopped = await old();
      expect([stopped.status, (await refusal(stopped)).code]).toEqual([429, 'locked_out']);
      const { secret } = people.invite(
        { kind: 'link', decks: true, booth: 'none', admin: false, teams: [] },
        undefined,
      );
      expect((await ask('/auth/invitation', { secret })).status).toBe(200);
      const kim = addPerson(h, { name: 'Kim' });
      const link = people.makeLink(kim.id).secret;
      expect((await ask('/auth/link', { secret: link, app: 'decks', keep: false })).status).toBe(200);
      expect((await old()).status).toBe(429);
    });

    it('a wrong link never waits for the database, a right one has its turn', async () => {
      const other = new Database(join('base' in h ? h.lib.cfg.dataDir : h.dir, 'ordo.db'));
      other.exec('BEGIN IMMEDIATE');
      try {
        const before = performance.now();
        expect(() => people.useLink('nobody-made-this', 'decks')).toThrow(/used already/);
        expect(performance.now() - before).toBeLessThan(200);
      } finally {
        other.exec('ROLLBACK');
        other.close();
      }
    });

    it('the list of booth computers says which were set up with a PIN only', async () => {
      const ruth = addPerson(h, { name: 'Ruth', admin: true });
      const stranger = from(OUTSIDE);
      await pin(stranger);
      expect(await enrol(stranger, 'Booth')).toMatchObject({ byPin: true });
      await enrol(signIn(h, addPerson(h, { name: 'Ben', booth: 'run' }).id, 'booth'), 'Sound desk');
      const list = await ruth.json<BoothComputerRow[]>('/booth-computers');
      expect(list.map(({ name, by, byPin }) => ({ name, by, byPin }))).toEqual([
        { name: 'Booth', by: undefined, byPin: true },
        { name: 'Sound desk', by: 'Ben', byPin: undefined },
      ]);
    });

    describe('behind https', () => {
      const DECKS = 'decks.localhost';
      const OP = 'op.localhost';
      const browser = () =>
        new Browser(placeOf(h).url, { 'x-forwarded-proto': 'https', 'x-forwarded-for': '192.168.1.40' });
      const link = async (b: Browser, id: string, host = DECKS) => {
        const { secret } = people.makeLink(id);
        const app = host === DECKS ? 'decks' : 'booth';
        const r = await b.api(host, '/auth/link', { json: { secret, app, keep: true } });
        expect(r.status).toBe(200);
      };
      const who = async (b: Browser, host = DECKS) =>
        (await b.api(host, '/auth/me')).json<AuthMeRes>().person?.name;

      it('a person’s session has a name no other host can set, and opens nothing under the old one', async () => {
        const [maria, eve] = [addPerson(h, { name: 'Maria' }), addPerson(h, { name: 'Eve' })];
        const b = browser();
        await link(b, maria.id);
        const c = b.cookies(DECKS).get('__Host-ordo_session')!;
        expect(c.attrs).toMatch(/Path=\/; HttpOnly; Secure; SameSite=Lax/);
        expect(b.cookies(DECKS).has('ordo_session')).toBe(false);
        expect(await who(b)).toBe('Maria');

        // Eve signs in, and puts her session into Maria's browser from a page at another name of the domain.
        const evil = browser();
        await link(evil, eve.id);
        const hers = evil.cookies(DECKS).get('__Host-ordo_session')!.value;
        const planted = { value: hers, path: '/', attrs: '' };
        const fresh = browser();
        fresh.cookies(DECKS).set('ordo_session', planted);
        expect(await who(fresh)).toBeUndefined();
        expect((await fresh.api(DECKS, '/sessions')).status).toBe(401);
        b.cookies(DECKS).set('ordo_session', planted);
        expect(await who(b)).toBe('Maria');

        expect((await b.api(DECKS, '/auth/logout', { method: 'POST' })).status).toBe(204);
        expect([...b.cookies(DECKS).keys()]).toEqual([]);
        // Both ended on the hub too.
        expect(await who(evil)).toBeUndefined();
      });

      it('the sign-in with Google and the booth’s key are not taken under the old name', async () => {
        const b = browser();
        const there = await b.api(DECKS, '/auth/google/start?app=decks');
        const flow = b.cookies(DECKS).get('__Host-ordo_google')!;
        expect(flow.attrs).toMatch(/Path=\/; HttpOnly; Secure/);
        people.invite(
          { kind: 'address', email: 'tim@example.org', decks: true, booth: 'none', admin: false, teams: [] },
          undefined,
        );
        google.person = { sub: `sub-tim-${mode}`, email: 'tim@example.org', name: 'Tim' };
        const back = google.agree(there.location!);
        const victim = browser();
        victim.cookies(DECKS).set('ordo_google', { ...flow, path: '/' });
        expect((await victim.open(back)).fragment).toBe('signin-error/expired');
        expect((await b.open(back)).fragment).toBeUndefined();
        expect(await who(b)).toBe('Tim');
        expect(b.cookies(DECKS).has('__Host-ordo_google')).toBe(false);

        const booth = browser();
        const post = (x: Browser, path: string, json: object) => x.api(OP, path, { json });
        expect((await post(booth, '/auth/pin', { pin: OPERATE_PIN })).status).toBe(200);
        expect((await post(booth, '/booth-computers', { name: 'Desk' })).status).toBe(201);
        const key = booth.cookies(OP).get('__Host-ordo_booth')!;
        const isBooth = async (x: Browser) =>
          (await x.api(OP, '/auth/me')).json<AuthMeRes>().boothComputer?.name;
        expect(await isBooth(booth)).toBe('Desk');
        const other = browser();
        other.cookies(OP).set('ordo_booth', key);
        expect(await isBooth(other)).toBeUndefined();
      });

      it('a PIN takes the place of a person, and a person of a PIN; PIN sessions keep their name', async () => {
        const ben = addPerson(h, { name: 'Ben', booth: 'run' });
        const b = browser();
        await link(b, ben.id, OP);
        expect((await b.api(OP, '/auth/pin', { json: { pin: OPERATE_PIN } })).status).toBe(200);
        expect([...b.cookies(OP).keys()]).toEqual(['ordo_session']);
        const me = (await b.api(OP, '/auth/me')).json<AuthMeRes>();
        expect([me.role, me.person]).toEqual(['operate', undefined]);
        await link(b, ben.id, OP);
        expect([...b.cookies(OP).keys()]).toEqual(['__Host-ordo_session']);
        expect(await who(b, OP)).toBe('Ben');
        // The socket takes the same names.
        const mine = b.cookies(OP).get('__Host-ordo_session')!.value;
        const ws = async (cookie: string) => {
          const s = await connectWs(placeOf(h).url, { cookie, hello: { role: 'edit', app: 'booth' } });
          const first = await s.next((m) => m.t === 'welcome' || m.t === 'bye' || m.t === 'err');
          s.close();
          return first.t;
        };
        expect(await ws(`__Host-ordo_session=${mine}`)).toBe('welcome');
        expect(await ws(`ordo_session=${mine}`)).not.toBe('welcome');
      });
    });
  });

describe('the first PINs', () => {
  it('sent twice at once: one gets in, and its PIN is the one that counts', async () => {
    const hub = await startHub({ devPin: undefined });
    const setup = (operatePin: string, editPin: string) =>
      client(hub.url).fetch('/auth/setup', { method: 'POST', json: { operatePin, editPin } });
    const pins = ['111111', '333333'];
    const both = await Promise.all([setup(pins[0]!, '222222'), setup(pins[1]!, '444444')]);
    expect(both.map((r) => r.status).sort()).toEqual([200, 409]);
    const lost = both.find((r) => r.status === 409)!;
    expect(lost.headers.getSetCookie()).toEqual([]);
    expect((await refusal(lost)).code).toBe('already_setup');
    expect(hub.db.prepare(`SELECT COUNT(*) n FROM sessions`).get()).toEqual({ n: 1 });
    const right = pins[both.findIndex((r) => r.status === 200)]!;
    for (const p of pins)
      expect((await client(hub.url).fetch('/auth/pin', { method: 'POST', json: { pin: p } })).status, p).toBe(
        p === right ? 200 : 401,
      );
    await hub.cleanup();
  });
});

describe('the live process and a locked database', () => {
  it('the half-minute check of every session never waits for the library', async () => {
    const hub = await accountsHub();
    const ids = Array.from({ length: 20 }, () => {
      const p = addPerson(hub, { name: 'Ben', booth: 'run' });
      return sha256(/ordo_session=([^;]+)/.exec(p.cookie)![1]!);
    });
    hub.db.prepare(`UPDATE user_sessions SET last_seen = ?`).run(Date.now() - 6 * 60_000);
    const file = join(hub.dir, 'ordo.db');
    const mine = new Database(file);
    mine.pragma('busy_timeout = 50');
    const auth = new Auth(mine, hub.lib, pino({ level: 'silent' }), { shared: true, accounts: true });
    const other = new Database(file);
    other.exec('BEGIN IMMEDIATE');
    const before = performance.now();
    const all = ids.map((id) => auth.standing(id));
    const took = performance.now() - before;
    other.exec('ROLLBACK');
    other.close();
    expect(all.every((s) => s?.person?.name === 'Ben')).toBe(true);
    expect(took).toBeLessThan(200);
    expect(mine.pragma('busy_timeout', { simple: true })).toBe(50);
    // Free again: it is noted.
    auth.standing(ids[0]!);
    const seen = mine.prepare(`SELECT last_seen AS at FROM user_sessions WHERE id = ?`).get(ids[0]);
    expect(Date.now() - (seen as { at: number }).at).toBeLessThan(5000);
    mine.close();
    await hub.cleanup();
  });
});

describe('a restore', () => {
  /** A hub with three booth computers, two of which need no PIN, and a backup of it. */
  const venue = async () => {
    const dataDir = tempDir();
    const hub = await accountsHub({ dataDir });
    const ruth = addPerson(hub, { name: 'Ruth', admin: true });
    const booth = async (name: string, asksPin: boolean) => {
      const c = await pinIn(hub, 'booth');
      const row = await c.json<BoothComputerRow>('/booth-computers', { method: 'POST', json: { name } });
      if (!asksPin) await ruth.json(`/booth-computers/${row.id}`, { method: 'PUT', json: { pin: false } });
      return { id: row.id, key: /ordo_booth=[^;]+/.exec(c.cookie)![0], session: c.cookie };
    };
    const booths = {
      stolen: await booth('Laptop', false),
      kept: await booth('Sound desk', false),
      asks: await booth('Spare', false),
    };
    const { file } = await hub.backups.run();
    return { dataDir, hub, ruth, booths, file };
  };
  const restore = async (dataDir: string, ref: string) => {
    const lines: string[] = [];
    await restoreBackup(dataDir, ref, { print: (s) => lines.push(s) });
    return lines.join('\n');
  };
  const opens = async (hub: TestHub, key: string) =>
    (await client(hub.url, key).fetch('/auth/booth', { method: 'POST', json: {} })).status;

  it('does not bring back a booth computer that was retired since, nor open one that asks for the PIN now', async () => {
    const { dataDir, hub, ruth, booths, file } = await venue();
    expect(await opens(hub, booths.stolen.key)).toBe(200);
    await ruth.fetch(`/booth-computers/${booths.stolen.id}`, { method: 'DELETE' });
    await ruth.json(`/booth-computers/${booths.asks.id}`, { method: 'PUT', json: { pin: true } });
    await hub.close();
    const said = await restore(dataDir, file);
    expect(said).toContain('left out 1 booth computer that was retired');
    expect(said).toMatch(/the PINs, and where the booth PIN works, are those of the backup/);
    const again = await accountsHub({ dataDir });
    expect(await opens(again, booths.stolen.key)).toBe(401);
    // What was open on it when the backup was made is over as well.
    expect((await client(again.url, booths.stolen.session).fetch('/live')).status).toBe(401);
    expect(await opens(again, booths.kept.key)).toBe(200);
    expect(await opens(again, booths.asks.key)).toBe(401);
    await again.cleanup();
  });

  it('with nothing to compare with, all of them ask for the PIN, and it says so', async () => {
    const { dataDir, hub, booths, file } = await venue();
    await hub.close();
    // A new disk: a hub was started on it once, and nobody is there yet.
    const fresh = tempDir();
    await (await accountsHub({ dataDir: fresh })).close();
    const said = await restore(fresh, join(dataDir, 'backups', file));
    expect(said).toContain('3 booth computers are as they were at the backup, and all ask for the PIN');
    const again = await accountsHub({ dataDir: fresh });
    expect(await opens(again, booths.kept.key)).toBe(401);
    const c = client(again.url, booths.kept.key);
    expect((await c.fetch('/auth/pin', { method: 'POST', json: { pin: OPERATE_PIN } })).status).toBe(200);
    expect((await c.json<AuthMeRes>('/auth/me')).boothComputer?.name).toBe('Sound desk');
    await again.cleanup();
  });
});
