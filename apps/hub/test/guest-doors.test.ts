/**
 * The cookie and the files behind each door for someone without a sign-in: a shared link, a drop-off, a room computer and
 * a TV. They share their code (`setGuestCookie`, `sendStored`); what differs between them on purpose is written out here.
 */
import type { FastifyReply, FastifyRequest } from 'fastify';
import type { Presentation } from '@ordo/domain';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { setGuestCookie } from '../src/booth.ts';
import { type Client, EDIT_PIN, login, startHub, type TestHub } from './helpers.ts';
import { deckOf } from './private-world.ts';

const HOUR = 3600;

describe('the doors for guests', () => {
  let hub: TestHub;
  let edit: Client;
  let deck: Presentation;
  let hash: string;
  beforeAll(async () => {
    hub = await startHub({ castAppId: 'A1B2C3D4', trustedProxies: ['127.0.0.1/32'] });
    edit = await login(hub.url, EDIT_PIN);
    deck = await edit.json<Presentation>('/presentations', { method: 'POST', json: deckOf('Sermon', {}) });
    // A font that every deck is given, as those that come with the hub are.
    const file = await hub.store.putBytes(new Uint8Array([1, 2, 3]), {
      ext: 'ttf',
      mime: 'font/ttf',
      dir: 'fonts',
    });
    hub.lib.fonts.upsertFont({
      family: 'Test Sans',
      weight: 400,
      style: 'normal',
      file,
      source: 'bundled',
    } as never);
    hash = file.hash;
  });
  afterAll(async () => {
    await hub.cleanup();
  });

  type Made = { id: string; secret: string; code: string };
  const make = (path: string, json: object) => edit.json<Made>(path, { method: 'POST', json });
  const post = (path: string, json: object, headers: Record<string, string> = {}) =>
    fetch(`${hub.url}/api/v1${path}`, {
      method: 'POST',
      headers: { 'content-type': 'application/json', 'x-ordo': '1', ...headers },
      body: JSON.stringify(json),
    });

  const doors = [
    {
      name: 'a shared link',
      cookie: 'ordo_link',
      lasts: 24 * HOUR,
      at: '/shared/',
      make: () => make(`/presentations/${deck.id}/links`, { can: 'view', notes: false, days: 1 }),
      files: { first: () => '', cache: 'private, max-age=3600' },
    },
    {
      name: 'a drop-off',
      cookie: 'ordo_dropoff',
      lasts: 24 * HOUR,
      at: '/dropoff/',
      make: () => make('/dropoffs', { title: 'Sunday', days: 1 }),
    },
    {
      name: 'a room computer',
      cookie: 'ordo_pair',
      lasts: 4 * HOUR,
      at: '/pair/',
      make: () => make(`/presentations/${deck.id}/pair`, {}),
      files: { first: () => '', cache: 'no-store' },
    },
    {
      name: 'a TV',
      cookie: 'ordo_cast',
      lasts: 12 * HOUR,
      at: '/cast/',
      make: () => make(`/presentations/${deck.id}/cast`, {}),
      files: { first: (rev: number) => `/fonts?rev=${rev}`, cache: 'no-store' },
    },
  ];
  const openDoor = (d: (typeof doors)[number], m: Made, headers?: Record<string, string>) =>
    d.cookie === 'ordo_pair'
      ? post('/pair/claim', { code: m.code }, headers)
      : post(`${d.at}${m.id}/open`, { secret: m.secret }, headers);

  it.each(doors)('$name: its cookie is for its own path, no script and no other site', async (d) => {
    for (const https of [false, true]) {
      const m = await d.make();
      const res = await openDoor(d, m, https ? { 'x-forwarded-proto': 'https' } : {});
      expect(res.ok).toBe(true);
      const set = res.headers.getSetCookie();
      expect(set).toHaveLength(1);
      const [pair, age, ...rest] = set[0]!.split('; ');
      expect(pair!.split('=')[0]).toBe(d.cookie);
      if (m.secret) expect(pair!.split('=')[1]).toBe(m.secret);
      expect(rest).toEqual([
        `Path=/api/v1${d.at}${m.id}`,
        'HttpOnly',
        ...(https ? ['Secure'] : []),
        'SameSite=Strict',
      ]);
      const left = Number(/^Max-Age=(\d+)$/.exec(age!)![1]);
      expect(left).toBeLessThanOrEqual(d.lasts);
      expect(left).toBeGreaterThan(d.lasts - 60);
    }
  });

  it.each(doors.filter((d) => d.files))(
    '$name: a file is kept as long as that door says, and one that can hold script is a download',
    async (d) => {
      const m = await d.make();
      const cookie = (await openDoor(d, m)).headers.getSetCookie()[0]!.split(';')[0]!;
      const get = (path: string, headers = {}) =>
        fetch(`${hub.url}/api/v1${d.at}${m.id}${path}`, { headers: { cookie, ...headers } });
      // The page asks for its deck, or the TV for its fonts, before it opens a file of theirs.
      expect((await get(d.files!.first(deck.rev))).status).toBe(200);
      const font = await get(`/files/${hash}`);
      expect(font.status).toBe(200);
      expect(font.headers.get('etag')).toBe(`"${hash}"`);
      expect(font.headers.get('cache-control')).toBe(d.files!.cache);
      expect(font.headers.get('content-disposition')).toBeNull();
      expect((await get(`/files/${hash}`, { 'if-none-match': `"${hash}"` })).status).toBe(304);

      // No door gives out an SVG today, so one of its files is said to be one.
      const { mime } = hub.lib.files.getFile(hash)!;
      const say = (is: string) => hub.db.prepare(`UPDATE files SET mime = ? WHERE hash = ?`).run(is, hash);
      say('image/svg+xml');
      try {
        const svg = await get(`/files/${hash}`);
        expect(svg.status).toBe(200);
        expect(svg.headers.get('content-type')).toBe('image/svg+xml');
        expect(svg.headers.get('content-disposition')).toBe('attachment');
        expect(svg.headers.get('cache-control')).toBe(d.files!.cache);
      } finally {
        say(mime);
      }
    },
  );

  it('a cookie lasts whole seconds, and one at least: 0 would take it away again', () => {
    const ages: unknown[] = [];
    const reply = { setCookie: (_n: string, _v: string, o: { maxAge: number }) => ages.push(o.maxAge) };
    for (const leftMs of [61_999, 400, -5])
      setGuestCookie(
        { protocol: 'https' } as FastifyRequest,
        reply as unknown as FastifyReply,
        'ordo_link',
        's',
        { path: '/shared/a', leftMs },
      );
    expect(ages).toEqual([61, 1, 1]);
  });
});
