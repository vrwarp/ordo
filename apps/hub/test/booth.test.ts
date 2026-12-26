/**
 * The booth computer and its PIN (design/34 §5): enrolling, locking, where the operate PIN counts and that it tells
 * nobody else whether it was right, and signing in while the library process is away or busy. In one process and in two.
 */
import { join } from 'node:path';
import { newId } from '@ordo/domain';
import type { AuthMeRes, BoothComputerRow, BoothPinRes } from '@ordo/protocol';
import Database from 'better-sqlite3';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import type { AccessNotice } from '../src/access.ts';
import { fromChurchNetwork, googleReturnAddress } from '../src/net.ts';
import { accountsHub, accountsTwoProcesses, addPerson, placeOf } from './accounts-helpers.ts';
import {
  byType,
  type Client,
  client,
  connectWs,
  EDIT_PIN,
  OPERATE_PIN,
  sleep,
  startHub,
  type TestHub,
} from './helpers.ts';
import { refusal, type TwoProcesses, twoProcesses } from './phones-helpers.ts';

/** Every PIN argon2 was asked about, with the hash; `during` runs while one is being verified. */
const argon = vi.hoisted(() => ({
  verified: [] as string[],
  during: undefined as undefined | (() => void),
}));
vi.mock('@node-rs/argon2', async (original) => {
  const real = await original<typeof import('@node-rs/argon2')>();
  return {
    ...real,
    verify: (hash: string, pin: string) => {
      argon.verified.push(hash);
      argon.during?.();
      return real.verify(hash, pin);
    },
  };
});

/** One open tab of whoever has this cookie, greeted by the hub. */
async function tab(h: TestHub | TwoProcesses, cookie: string, app: 'booth' | 'decks' = 'booth') {
  const role = app === 'booth' ? 'operate' : 'edit';
  const ws = await connectWs(placeOf(h).url, { cookie, hello: { role, app } });
  await ws.next(byType('welcome'));
  return ws;
}
/** Whether its socket is still answered. */
async function answers(ws: Awaited<ReturnType<typeof connectWs>>): Promise<boolean> {
  ws.send({ t: 'time.ping', c: 1 });
  return ws.next(byType('time.pong'), 500).then(
    () => true,
    () => false,
  );
}

const PROXY = { trustedProxies: ['127.0.0.1/32'] };
const OUTSIDE = '203.0.113.9';
const LAN = '192.168.1.20';

describe('addresses', () => {
  it('a private address is the church network, unless it is only the proxy’s own', () => {
    const proxies = ['172.16.0.0/12'];
    for (const ip of ['192.168.1.7', '10.0.0.5', '::ffff:192.168.1.7', 'fd00::5'])
      expect(fromChurchNetwork(ip, proxies), ip).toBe(true);
    for (const ip of ['172.17.0.1', '::ffff:172.17.0.1', OUTSIDE, '100.64.0.1', '', 'x'])
      expect(fromChurchNetwork(ip, proxies), ip).toBe(false);
    expect(fromChurchNetwork('127.0.0.1', [])).toBe(true);
  });
  it('Google’s return address is built from the domain', () => {
    const cfg = { domain: 'venue.example.org', port: 8080 };
    expect(googleReturnAddress(cfg, 'booth')).toBe(
      'https://op.venue.example.org/api/v1/auth/google/callback',
    );
    expect(googleReturnAddress(cfg, 'decks')).toBe(
      'https://decks.venue.example.org/api/v1/auth/google/callback',
    );
    expect(googleReturnAddress(cfg, 'bare')).toBe(`https://${cfg.domain}/api/v1/auth/google/callback`);
    expect(googleReturnAddress({ domain: 'localhost', port: 8080 }, 'decks')).toBe(
      'http://decks.localhost:8080/api/v1/auth/google/callback',
    );
  });
});

for (const mode of ['one process', 'two processes'] as const)
  describe(`booth computers: ${mode}`, () => {
    let h: TestHub | TwoProcesses;
    const notices: AccessNotice[] = [];
    beforeAll(async () => {
      h = mode === 'one process' ? await accountsHub(PROXY) : await accountsTwoProcesses(PROXY);
      const lib = 'base' in h ? h.lib.lib : h.lib;
      lib.onChange((_c, _s, notice) => notice && notices.push(notice));
    });
    afterAll(async () => ('base' in h ? h.close() : h.cleanup()));
    beforeEach(() => {
      const { db } = placeOf(h);
      for (const t of [
        'auth_attempts',
        'auth_global_failures',
        'access_log',
        'booth_computers',
        'booth_sessions',
        'sessions',
        'capped_sessions',
        'devices',
      ])
        db.prepare(`DELETE FROM ${t}`).run();
      db.prepare(`DELETE FROM settings WHERE key = '_auth.pinRules'`).run();
      notices.length = 0;
      argon.verified.length = 0;
      argon.during = undefined;
    });

    const from = (ip: string, cookie = '') => client(placeOf(h).url, cookie, { 'x-forwarded-for': ip });
    const signIn = (c: Client, pin = OPERATE_PIN, extra: object = {}) =>
      c.fetch('/auth/pin', { method: 'POST', json: { pin, ...extra } });
    const me = (c: Client) => c.json<AuthMeRes>('/auth/me');
    const admin = () => addPerson(h, { name: 'Ruth', admin: true });
    const rules = (anywhere: boolean, churchNetwork: boolean) =>
      placeOf(h)
        .db.prepare(
          `INSERT OR REPLACE INTO settings (key, rev, json, updated_at) VALUES ('_auth.pinRules', 1, ?, '')`,
        )
        .run(JSON.stringify({ anywhere, churchNetwork }));
    const log = async (what: string) => {
      const read = () =>
        placeOf(h)
          .db.prepare(`SELECT who_name, about, ip FROM access_log WHERE what = ? ORDER BY id`)
          .all(what);
      for (let i = 0; i < 40 && !read().length; i++) await sleep(25);
      return read();
    };
    /** A booth computer, signed in with the PIN. */
    const booth = async (ip = LAN) => {
      const c = from(ip);
      expect((await signIn(c)).status).toBe(200);
      const res = await c.fetch('/booth-computers', { method: 'POST', json: { name: 'Sound desk' } });
      expect(res.status).toBe(201);
      return { c, res, row: (await res.json()) as BoothComputerRow };
    };
    const keyOnly = (c: Client) => c.cookie.split('; ').find((x) => x.startsWith('ordo_booth='))!;

    it('enrols this browser with a key of its own, which signing out leaves', async () => {
      const { c, res, row } = await booth();
      const set = res.headers.getSetCookie();
      expect(set).toHaveLength(1);
      expect(set[0]).toMatch(/^ordo_booth=[\w-]{43}; Max-Age=34560000; Path=\/; HttpOnly; SameSite=Lax$/);
      expect(row).toMatchObject({ name: 'Sound desk', pin: true, lockAfterMin: 0 });
      const { db } = placeOf(h);
      const stored = db.prepare(`SELECT key_hash FROM booth_computers`).get() as { key_hash: string };
      expect(set[0]).not.toContain(stored.key_hash);

      const mine = { id: row.id, name: 'Sound desk', pin: true, lockAfterMin: 0 };
      expect(await me(c)).toMatchObject({ role: 'operate', boothComputer: mine });
      const out = await c.fetch('/auth/logout', { method: 'POST' });
      expect(out.status).toBe(204);
      expect(out.headers.getSetCookie().map((x) => x.split('=')[0])).toEqual(['ordo_session']);
      // Locked: still the booth computer, nobody signed in.
      expect(await me(c)).toMatchObject({ role: null, boothComputer: mine });
      expect((await c.fetch('/library/snapshot')).status).toBe(401);
      expect(await log('booth_added')).toEqual([{ who_name: 'PIN', about: 'Sound desk', ip: LAN }]);

      // Asked again: a new name, not a second computer.
      await signIn(c);
      const again = await c.json<BoothComputerRow>('/booth-computers', {
        method: 'POST',
        json: { name: 'Front desk' },
      });
      expect(again).toMatchObject({ id: row.id, name: 'Front desk' });
      expect(await c.json('/booth-computers')).toHaveLength(1);
    });

    it('Lock and signing out close every socket of that session at once, and nobody else’s', async () => {
      const { c } = await booth();
      const phone = from(LAN);
      await signIn(phone);
      const maria = addPerson(h);
      const { live, lib } = 'base' in h ? { live: h.live.live, lib: h.lib.lib } : h;
      const audience = lib.getSetting('outputs').find((o) => o.kind !== 'stage')!;
      const output = await connectWs(placeOf(h).url, {
        // The output's window is one of the same browser: its link lets it in, not the cookie.
        cookie: c.cookie,
        token: audience.token,
        hello: { role: 'output', outputId: audience.id },
      });
      await output.next(byType('welcome'));
      const [one, two] = [await tab(h, c.cookie), await tab(h, c.cookie)];
      const [other, decks] = [await tab(h, phone.cookie), await tab(h, maria.cookie, 'decks')];
      const { cookie } = c;
      const key = () => two.send({ t: 'live.event', id: newId(), event: { k: 'message.clear' } });
      key();
      const { seq } = await two.next(byType('live.ack'));
      expect(live.state.seq).toBe(seq);

      expect((await c.fetch('/auth/logout', { method: 'POST' })).status).toBe(204);
      for (const ws of [one, two])
        expect(await ws.next(byType('bye'), 1000)).toMatchObject({ reason: 'unauthorized' });
      // A key pressed in the tab that was left open moves nothing, also before its socket has closed.
      key();
      expect(await answers(two)).toBe(false);
      expect(live.state.seq).toBe(seq);
      // It cannot come back, and the output, the other computer and Decks go on.
      const back = await connectWs(placeOf(h).url, { cookie });
      expect(await back.next(byType('bye'), 1000)).toMatchObject({ reason: 'unauthorized' });
      for (const ws of [output, other, decks]) expect(await answers(ws)).toBe(true);

      expect((await maria.fetch('/auth/logout', { method: 'POST' })).status).toBe(204);
      expect(await decks.next(byType('bye'), 1000)).toMatchObject({ reason: 'unauthorized' });
      for (const ws of [output, other]) {
        expect(await answers(ws)).toBe(true);
        ws.close();
      }
    });

    it('is for whoever runs services and for admins', async () => {
      const edit = from(LAN);
      await signIn(edit, EDIT_PIN);
      const phone = from(LAN);
      await signIn(phone, OPERATE_PIN, { cap: 'light' });
      const refused = [
        edit,
        phone,
        addPerson(h, { name: 'Maria' }),
        addPerson(h, { name: 'Ben', booth: 'prepare', app: 'booth' }),
      ];
      for (const c of refused) {
        expect((await c.fetch('/booth-computers')).status).toBe(403);
        const add = await c.fetch('/booth-computers', { method: 'POST', json: { name: 'X' } });
        expect(add.status).toBe(403);
      }
      const add = await from(LAN).fetch('/booth-computers', { method: 'POST', json: { name: 'X' } });
      expect(add.status).toBe(401);
      expect(placeOf(h).db.prepare(`SELECT COUNT(*) n FROM booth_computers`).get()).toEqual({ n: 0 });
      // An admin without Booth of their own, and someone who runs services.
      for (const c of [admin(), addPerson(h, { name: 'Ada', booth: 'run', app: 'booth' })]) {
        const row = await c.json<BoothComputerRow>('/booth-computers', {
          method: 'POST',
          json: { name: 'X' },
        });
        expect(row.by).toBe(c.name);
      }
      const { c, row } = await booth();
      // The PIN runs services, and is no admin.
      const change = { method: 'PUT', json: { pin: false } };
      expect((await c.fetch(`/booth-computers/${row.id}`, change)).status).toBe(403);
      expect((await c.fetch(`/booth-computers/${row.id}`, { method: 'DELETE' })).status).toBe(403);
      expect((await c.fetch('/booth-pin')).status).toBe(403);
    });

    it('is not made at the Decks host, whose cookies Booth never gets', async () => {
      const c = addPerson(h, { name: 'Ruth', admin: true });
      const res = await c.fetch('/booth-computers', {
        method: 'POST',
        json: { name: 'X' },
        headers: { 'x-forwarded-host': 'decks.localhost' },
      });
      expect(res.status).toBe(409);
      expect(await refusal(res)).toMatchObject({ code: 'other_host', host: 'op.localhost' });
      expect(res.headers.getSetCookie()).toEqual([]);
    });

    it('ties a PIN session to its computer, a remembered one and a phone’s too, and retiring ends them', async () => {
      const { c, row } = await booth();
      const key = keyOnly(c);
      const sessions = [c];
      for (const extra of [{ remember: true }, { cap: 'light' }]) {
        const s = from(OUTSIDE, key);
        expect((await signIn(s, OPERATE_PIN, extra)).status).toBe(200);
        sessions.push(s);
      }
      const elsewhere = from(LAN);
      await signIn(elsewhere);
      const { db, auth } = placeOf(h);
      for (const s of sessions) {
        const token = /ordo_session=([^;]+)/.exec(s.cookie)![1];
        expect(auth.principal({ cookie: token })).toMatchObject({
          booth: { id: row.id, name: 'Sound desk' },
        });
      }
      const ws = await connectWs(placeOf(h).url, { cookie: c.cookie });
      await ws.next(byType('welcome'));
      const ruth = admin();
      const gone = await ruth.fetch(`/booth-computers/${row.id}`, { method: 'DELETE' });
      expect(gone.status).toBe(204);
      expect(gone.headers.getSetCookie()).toEqual([]);
      expect(notices).toEqual([{ end: { sessions: expect.any(Array) } }]);
      expect(notices[0]!.end!.sessions).toHaveLength(3);
      expect(await ws.next(byType('bye'))).toMatchObject({ reason: 'unauthorized' });
      for (const s of sessions) expect((await me(s)).role).toBeNull();
      expect((await me(elsewhere)).role).toBe('operate');
      expect((await me(c)).boothComputer).toBeUndefined();
      expect(db.prepare(`SELECT COUNT(*) n FROM booth_sessions`).get()).toEqual({ n: 0 });
      expect((await ruth.fetch(`/booth-computers/${row.id}`, { method: 'DELETE' })).status).toBe(404);
      // The key is worth nothing now, also where only booth computers count.
      rules(false, false);
      expect((await signIn(from(OUTSIDE, key))).status).toBe(401);
      expect(await log('booth_removed')).toEqual([
        { who_name: 'Ruth', about: 'Sound desk', ip: '127.0.0.1' },
      ]);
    });

    it('opens without a PIN only when an admin switched it off, and only there', async () => {
      const { c, row } = await booth();
      const key = keyOnly(c);
      const open = (x: Client, json: object = {}) => x.fetch('/auth/booth', { method: 'POST', json });
      expect(await refusal(await open(from(OUTSIDE, key)))).toMatchObject({ code: 'pin_needed' });
      const ruth = admin();
      const url = `/booth-computers/${row.id}`;
      expect((await ruth.fetch(url, { method: 'PUT', json: { lockAfterMin: -1 } })).status).toBe(400);
      const changed = await ruth.json(url, { method: 'PUT', json: { pin: false, lockAfterMin: 15 } });
      expect(changed).toMatchObject({ name: 'Sound desk', pin: false, lockAfterMin: 15 });
      const s = from(OUTSIDE, key);
      expect((await me(s)).boothComputer).toMatchObject({ pin: false, lockAfterMin: 15 });
      const res = await open(s);
      expect(res.status).toBe(200);
      expect(await res.json()).toEqual({ role: 'operate' });
      expect(res.headers.getSetCookie()[0]).toMatch(/^ordo_session=[^;]+; Max-Age=34560000;/);
      expect((await me(s)).role).toBe('operate');
      const phone = from(OUTSIDE, key);
      expect(await (await open(phone, { cap: 'light' })).json()).toEqual({ role: 'edit', cap: 'light' });
      for (const other of [from(LAN), from(LAN, 'ordo_booth=nope')])
        expect((await open(other)).status).toBe(401);
      expect(await log('booth_opened')).toContainEqual({
        who_name: 'Sound desk',
        about: 'without a PIN',
        ip: OUTSIDE,
      });
      expect(await log('booth_changed')).toEqual([
        {
          who_name: 'Ruth',
          about: 'Sound desk: opens without a PIN, locks after 15 min',
          ip: '127.0.0.1',
        },
      ]);
    });

    it('notes that the computer is used once an hour, and renews its key once a day', async () => {
      const { c, row } = await booth();
      const { db } = placeOf(h);
      const seen = () =>
        (db.prepare(`SELECT last_seen AS t FROM booth_computers WHERE id = ?`).get(row.id) as { t: number })
          .t;
      const at = (ago: number) => {
        const t = Date.now() - ago;
        db.prepare(`UPDATE booth_computers SET last_seen = ? WHERE id = ?`).run(t, row.id);
        return t;
      };
      const recent = at(50 * 60_000);
      expect((await c.fetch('/auth/me')).headers.getSetCookie()).toEqual([]);
      expect(seen()).toBe(recent);
      at(25 * 3600_000);
      const res = await c.fetch('/auth/me');
      expect(res.headers.getSetCookie()).toEqual([
        `${keyOnly(c)}; Max-Age=34560000; Path=/; HttpOnly; SameSite=Lax`,
      ]);
      expect(seen()).toBeGreaterThan(Date.now() - 60_000);
      expect((await c.fetch('/auth/me')).headers.getSetCookie()).toEqual([]);
    });

    /** Everything of an answer but the time it was made. */
    const whole = async (res: Response) => {
      const headers: string[] = [];
      res.headers.forEach((v, k) => {
        if (k !== 'date') headers.push(`${k}: ${v}`);
      });
      return JSON.stringify([res.status, res.statusText, headers, await res.text()]);
    };

    it('away from the booth the PIN is not verified, and answers as a wrong one, byte for byte', async () => {
      const { c } = await booth();
      const { auth } = placeOf(h);
      const { operate } = auth.pins()!;
      rules(false, false);
      argon.verified.length = 0;
      for (const extra of [{}, { remember: true }, { cap: 'light' }]) {
        const wrong = await whole(await signIn(from('198.51.100.1'), '999999', extra));
        const right = await whole(await signIn(from('198.51.100.2'), OPERATE_PIN, extra));
        expect(right).toBe(wrong);
        expect(right).toContain('wrong_pin');
      }
      // Also from the church network with that switch off, with a key that is none, and with a made-up header.
      for (const x of [from(LAN), from(OUTSIDE, 'ordo_booth=nope'), from(`${LAN}, ${OUTSIDE}`)])
        expect((await signIn(x)).status).toBe(401);
      expect(argon.verified).toHaveLength(9);
      expect(argon.verified).not.toContain(operate);
      expect((await me(from(LAN))).accounts).toEqual({ google: false, pinHere: false });
      // The edit PIN goes on working everywhere, and the booth PIN on the booth computer, wherever it is.
      expect(await (await signIn(from(OUTSIDE), EDIT_PIN)).json()).toEqual({ role: 'edit' });
      const there = from(OUTSIDE, keyOnly(c));
      expect((await me(there)).accounts).toEqual({ google: false, pinHere: true });
      expect(await (await signIn(there)).json()).toEqual({ role: 'operate' });
      const refused = await log('pin_refused');
      expect(refused).toHaveLength(9);
      expect(JSON.stringify(refused)).not.toMatch(/999999|111111/);
      expect(refused[0]).toEqual({ who_name: null, about: null, ip: '198.51.100.1' });
      expect(await log('pin')).toContainEqual({ who_name: 'Sound desk', about: 'booth PIN', ip: OUTSIDE });
    });

    it('from the church network it counts if that is on, but not from the proxy itself', async () => {
      rules(false, true);
      expect((await signIn(from(LAN))).status).toBe(200);
      expect((await signIn(from(OUTSIDE))).status).toBe(401);
      expect((await me(from(OUTSIDE))).accounts?.pinHere).toBe(false);
      // Nothing says who is behind the proxy: that is no church network, or everyone outside would be.
      const nobody = client(placeOf(h).url);
      expect((await signIn(nobody)).status).toBe(401);
      expect((await me(nobody)).accounts?.pinHere).toBe(false);
    });

    it('five tries away from the booth lock the address out, the right PIN among them', async () => {
      rules(false, false);
      for (let i = 0; i < 5; i++) expect((await signIn(from(OUTSIDE))).status).toBe(401);
      const res = await signIn(from(OUTSIDE), EDIT_PIN);
      expect(res.status).toBe(429);
      expect(await refusal(res)).toMatchObject({ code: 'locked_out', scope: 'network' });
    });

    it('an admin sets where the PIN counts; what it opened elsewhere ends', async () => {
      const ruth = admin();
      expect(await ruth.json<BoothPinRes>('/booth-pin')).toEqual({
        anywhere: true,
        churchNetwork: true,
        seen: { address: '127.0.0.1', churchNetwork: false },
        booths: 0,
      });
      const { c } = await booth();
      const outside = from(OUTSIDE);
      await signIn(outside, OPERATE_PIN, { remember: true });
      const phone = from(OUTSIDE);
      await signIn(phone, OPERATE_PIN, { cap: 'light' });
      const edit = from(OUTSIDE);
      await signIn(edit, EDIT_PIN);
      const put = (json: object) => ruth.fetch('/booth-pin', { method: 'PUT', json });
      expect((await put({ anywhere: false })).status).toBe(400);
      expect(await (await put({ anywhere: false, churchNetwork: true })).json()).toMatchObject({
        anywhere: false,
        churchNetwork: true,
        booths: 1,
      });
      expect((await me(outside)).role).toBeNull();
      expect((await me(phone)).role).toBeNull();
      expect((await me(c)).role).toBe('operate');
      expect((await me(edit)).role).toBe('edit');
      expect(notices[0]!.end!.sessions).toHaveLength(2);
      // Wider again: nobody is signed out.
      await put({ anywhere: true, churchNetwork: true });
      expect(notices).toHaveLength(1);
      expect(await log('pin_rules')).toEqual([
        {
          who_name: 'Ruth',
          about: 'the booth PIN works on booth computers and from the church network',
          ip: '127.0.0.1',
        },
        { who_name: 'Ruth', about: 'the booth PIN works everywhere', ip: '127.0.0.1' },
      ]);
    });

    it('where the PIN counts is not narrowed during a service, which it may be running', async () => {
      const c = from(LAN);
      await signIn(c);
      const list = await c.json<{ id: string }>('/playlists', {
        method: 'POST',
        json: { id: newId(), rev: 1, name: 'Sunday', items: [] },
      });
      const live = (json: object) => c.json('/live/events', { method: 'POST', json });
      const put = (json: object) => admin().fetch('/booth-pin', { method: 'PUT', json });
      await live({ k: 'goLive', playlistId: list.id });
      try {
        const res = await put({ anywhere: false, churchNetwork: false });
        expect(res.status).toBe(423);
        expect((await me(c)).role).toBe('operate');
        expect((await me(from(OUTSIDE))).accounts?.pinHere).toBe(true);
      } finally {
        await live({ k: 'endService', at: Date.now() });
      }
      expect((await put({ anywhere: false, churchNetwork: false })).status).toBe(200);
      expect((await me(c)).role).toBeNull();
    });

    it('/auth/me tells who is signed in, until when, and nothing about anyone else', async () => {
      const maria = addPerson(h, { name: 'Maria', teams: [] });
      const { person, ...rest } = await me(maria);
      expect(person).toEqual({
        id: maria.id,
        name: 'Maria',
        email: 'maria@example.org',
        decks: true,
        booth: 'none',
        admin: false,
        teams: [],
        until: expect.any(String),
        keep: true,
      });
      expect(Date.parse(person!.until) - Date.now()).toBeGreaterThan(89 * 86400_000);
      expect(rest).toMatchObject({ role: null, accounts: { google: false, pinHere: true } });
      const stranger = await me(from(OUTSIDE));
      expect(Object.keys(stranger).sort()).toEqual(
        ['accounts', 'caps', 'domain', 'role', 'setupRequired', 'version'].sort(),
      );
    });
  });

// ---- the library process away, and its database busy ----

/** The computer the tests run on may itself stand still for a moment: a stall has to show every time. */
const timed = { retry: 2, timeout: 15_000 };

/** The longest the event loop stood still while `run` ran. */
async function longestStall<T>(run: () => Promise<T>): Promise<{ value: T; stall: number }> {
  let last = performance.now();
  let stall = 0;
  const t = setInterval(() => {
    const now = performance.now();
    stall = Math.max(stall, now - last - 5);
    last = now;
  }, 5);
  try {
    const value = await run();
    return { value, stall };
  } finally {
    clearInterval(t);
  }
}

for (const mode of ['one process', 'two processes'] as const)
  describe(`a busy database: ${mode}`, () => {
    let h: TestHub | TwoProcesses;
    let other: InstanceType<typeof Database>;
    beforeAll(async () => {
      h = mode === 'one process' ? await accountsHub() : await accountsTwoProcesses();
      other = new Database(join('base' in h ? h.lib.cfg.dataDir : h.dir, 'ordo.db'));
      argon.during = undefined;
      await sleep(300); // what a start still writes
    });
    afterAll(async () => {
      other.close();
      await ('base' in h ? h.close() : h.cleanup());
    });
    afterEach(() => {
      if (other.inTransaction) release();
      argon.during = undefined;
    });
    const lock = () => other.exec('BEGIN IMMEDIATE');
    const release = () => other.exec('ROLLBACK');
    const post = (c: Client, path: string, json: object = {}) => c.fetch(path, { method: 'POST', json });
    const failures = () =>
      (placeOf(h).db.prepare(`SELECT COUNT(*) n FROM auth_attempts WHERE ok = 0`).get() as { n: number }).n;

    it('a sign-in waits for its turn, and nothing else waits with it', timed, async () => {
      const c = client(placeOf(h).url);
      lock();
      setTimeout(() => other.inTransaction && release(), 600);
      const before = performance.now();
      const { value: res, stall } = await longestStall(() => post(c, '/auth/pin', { pin: OPERATE_PIN }));
      expect(res.status).toBe(200);
      expect(performance.now() - before).toBeGreaterThan(550);
      expect(stall).toBeLessThan(100);
      expect(await c.json('/auth/me')).toMatchObject({ role: 'operate' });
      // The connection waits for its other writes as it did.
      expect(placeOf(h).db.pragma('busy_timeout', { simple: true })).toBe(5000);
    });

    it('an attempt that cannot be counted is not verified: 503, try again', timed, async () => {
      argon.verified.length = 0;
      lock();
      const c = client(placeOf(h).url);
      const { value: res, stall } = await longestStall(() => post(c, '/auth/pin', { pin: OPERATE_PIN }));
      release();
      expect(res.status).toBe(503);
      expect(res.headers.get('retry-after')).toBe('2');
      expect(await refusal(res)).toMatchObject({ code: 'hub_busy' });
      expect(res.headers.getSetCookie()).toEqual([]);
      expect(argon.verified).toEqual([]);
      expect(stall).toBeLessThan(100);
      expect(failures()).toBe(0);
      // A malformed body needs no turn, and is no try.
      lock();
      expect((await post(c, '/auth/pin', { pin: 1 })).status).toBe(400);
      release();
    });

    it('the right PIN whose session cannot be written does not count towards a lockout', async () => {
      const c = client(placeOf(h).url);
      argon.during = () => {
        argon.during = undefined;
        lock();
      };
      const res = await post(c, '/auth/pin', { pin: EDIT_PIN });
      expect(res.status).toBe(503);
      expect(failures()).toBe(1);
      release();
      for (let i = 0; i < 40 && failures(); i++) await sleep(25);
      expect(failures()).toBe(0);
      expect((await post(c, '/auth/pin', { pin: EDIT_PIN })).status).toBe(200);
    }, 15_000);

    it('signing out always locks the browser, and the session ends when it can', timed, async () => {
      const c = client(placeOf(h).url);
      await post(c, '/auth/pin', { pin: OPERATE_PIN });
      const signedIn = c.cookie;
      const other = await tab(h, signedIn);
      lock();
      const { value: res, stall } = await longestStall(() => c.fetch('/auth/logout', { method: 'POST' }));
      expect(res.status).toBe(204);
      expect(res.headers.getSetCookie()[0]).toMatch(/^ordo_session=;/);
      expect(stall).toBeLessThan(100);
      // The other tab is closed all the same; one that slips in before the session is gone goes with it.
      expect(await other.next(byType('bye'), 1000)).toMatchObject({ reason: 'unauthorized' });
      const late = await tab(h, signedIn);
      release();
      expect(await late.next(byType('bye'), 2000)).toMatchObject({ reason: 'unauthorized' });
      const old = client(placeOf(h).url, signedIn);
      let status = 0;
      for (let i = 0; i < 40 && status !== 401; i++) {
        await sleep(25);
        status = (await old.fetch('/live')).status;
      }
      expect(status).toBe(401);
    });

    it(
      'a page that left without waiting for the answer is signed out in its other tabs too',
      timed,
      async () => {
        const c = client(placeOf(h).url);
        await post(c, '/auth/pin', { pin: OPERATE_PIN });
        const other = await tab(h, c.cookie);
        const left = new AbortController();
        lock();
        const gone = c.fetch('/auth/logout', { method: 'POST', signal: left.signal }).catch(() => 'gone');
        await sleep(200);
        left.abort();
        expect(await gone).toBe('gone');
        await sleep(100);
        release();
        expect(await other.next(byType('bye'), 1000)).toMatchObject({ reason: 'unauthorized' });
      },
    );
  });

describe('the library process away', () => {
  for (const accounts of ['accounts on', 'accounts off'] as const)
    it(`the PIN still opens the booth, and it can be locked again (${accounts})`, async () => {
      const on = accounts === 'accounts on';
      const two = on ? await accountsTwoProcesses(PROXY) : await twoProcesses(0, PROXY);
      const c = client(two.base, '', { 'x-forwarded-for': LAN });
      const post = (x: Client, path: string, json: object = {}) => x.fetch(path, { method: 'POST', json });
      let ruth: Client | undefined;
      if (on) {
        ruth = addPerson(two, { name: 'Ruth', admin: true });
        await post(c, '/auth/pin', { pin: OPERATE_PIN });
        const row = await c.json<BoothComputerRow>('/booth-computers', {
          method: 'POST',
          json: { name: 'Sound desk' },
        });
        await ruth.fetch(`/booth-computers/${row.id}`, { method: 'PUT', json: { pin: false } });
        await ruth.fetch('/booth-pin', { method: 'PUT', json: { anywhere: false, churchNetwork: false } });
        await post(c, '/auth/logout');
      }
      await two.lib.close();
      two.live.setLibrary(undefined, 'down');
      try {
        // What the library process answers is away (the edit PIN counts everywhere).
        expect((await c.fetch('/presentations')).status).toBe(503);
        const wrong = await post(c, '/auth/pin', { pin: '999999' });
        expect(wrong.status).toBe(401);
        const right = await post(c, '/auth/pin', { pin: OPERATE_PIN, remember: true });
        expect(right.status).toBe(200);
        expect(right.headers.getSetCookie().map((x) => x.split('=')[0])).toEqual([
          'ordo_device',
          'ordo_session',
        ]);
        expect(await c.json('/auth/me')).toMatchObject({
          role: 'operate',
          ...(on ? { boothComputer: { name: 'Sound desk' }, accounts: { pinHere: true } } : {}),
        });
        expect((await c.fetch('/live')).status).toBe(200);
        const other = await tab(two, c.cookie);
        expect((await post(c, '/auth/logout')).status).toBe(204);
        // With PINs only, an ended session's socket closes when it is looked at next, as before.
        if (on) expect(await other.next(byType('bye'), 1000)).toMatchObject({ reason: 'unauthorized' });
        else expect(await answers(other)).toBe(true);
        other.close();
        expect((await c.fetch('/live')).status).toBe(401);
        if (on) {
          expect(await (await post(c, '/auth/booth')).json()).toEqual({ role: 'operate' });
          expect(await ruth!.json('/auth/me')).toMatchObject({ person: { name: 'Ruth' } });
          const away = client(two.base, '', { 'x-forwarded-for': OUTSIDE });
          expect((await post(away, '/auth/pin', { pin: OPERATE_PIN })).status).toBe(401);
        }
        for (let i = 0; i < 5; i++) await post(c, '/auth/pin', { pin: '000000' });
        expect((await post(c, '/auth/pin', { pin: OPERATE_PIN })).status).toBe(429);
      } finally {
        await two.live.close();
      }
    });
});

describe('a hub without accounts', () => {
  for (const mode of ['one process', 'two processes'] as const)
    it(`has no booth computers, and its answers are as before: ${mode}`, async () => {
      const h = mode === 'one process' ? await startHub(PROXY) : await twoProcesses(0, PROXY);
      try {
        const { db, url } = placeOf(h);
        // Rules left from when accounts were on count for nothing: PINs are all there is.
        db.prepare(
          `INSERT INTO settings (key, rev, json, updated_at) VALUES ('_auth.pinRules', 1, '{"anywhere":false,"churchNetwork":false}', '')`,
        ).run();
        const c = client(url, 'ordo_booth=x', { 'x-forwarded-for': OUTSIDE });
        const res = await c.fetch('/auth/pin', { method: 'POST', json: { pin: OPERATE_PIN } });
        expect(await res.text()).toBe('{"role":"operate"}');
        expect(Object.keys(await c.json<object>('/auth/me')).sort()).toEqual(
          ['caps', 'domain', 'role', 'setupRequired', 'version'].sort(),
        );
        for (const [method, path] of [
          ['GET', '/booth-computers'],
          ['POST', '/booth-computers'],
          ['GET', '/booth-pin'],
          ['POST', '/auth/booth'],
        ] as const) {
          const r = await c.fetch(path, { method, ...(method === 'POST' ? { json: { name: 'X' } } : {}) });
          expect(r.status, path).toBe(404);
          expect((await refusal(r)).code).toBe('accounts_off');
        }
        // Only posted, as before: anything else to the path is no route, and never a page.
        const get = await c.fetch('/auth/pin');
        expect(get.status).toBe(404);
        expect((await refusal(get)).code).toBe('not_found');
        // Signing out leaves the sockets of the other tabs until they are looked at next.
        const other = await tab(h, c.cookie);
        expect((await c.fetch('/auth/logout', { method: 'POST' })).status).toBe(204);
        await sleep(50);
        expect(await answers(other)).toBe(true);
        other.close();
        expect(db.prepare(`SELECT COUNT(*) n FROM access_log`).get()).toEqual({ n: 0 });
      } finally {
        await ('base' in h ? h.close() : h.cleanup());
      }
    });
});
