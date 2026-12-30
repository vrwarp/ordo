import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { DEFAULT_LYRIC_STYLE, newId, type Presentation } from '@ordo/domain';
import { HEADER_CAST } from '@ordo/protocol/cast.ts';
import { Casting } from '../src/casting.ts';
import type { Library } from '../src/library.ts';
import { EDIT_PIN, type Client, login, startHub, type TestHub } from './helpers.ts';

/** A deck on a TV (design/46): what a pass opens, for how long, and what it does not. */

const PNG = Buffer.concat([Buffer.from('89504e470d0a1a0a', 'hex'), Buffer.alloc(40)]);
const JPEG = Buffer.concat([Buffer.from('ffd8ffe0', 'hex'), Buffer.alloc(40)]);

const media = (id: string, kind: string) => ({
  id,
  kind,
  original: { hash: `${id}-orig`, path: `${id}.o`, mime: 'x', bytes: 1 },
  delivery: { hash: `${id}-play`, path: `${id}.d`, mime: 'x', bytes: 1 },
  state: 'ready',
});
const image = (mediaId: string) => ({
  id: `o-${mediaId}`,
  type: 'image',
  mediaId,
  ...(mediaId === 'clip' ? { play: { mediaId } } : {}),
});
const lib = () =>
  ({
    presentations: new Map([
      [
        'd',
        {
          id: 'd',
          rev: 1,
          archived: false,
          sections: [
            {
              slides: [
                { id: 's', objects: [image('clip'), image('pic')] },
                { id: 'h', hidden: true, backgroundMediaId: 'moving', objects: [] },
              ],
            },
          ],
        },
      ],
    ]),
    media: new Map(
      [media('clip', 'video'), media('pic', 'image'), media('moving', 'video'), media('other', 'video')].map(
        (m) => [m.id, m],
      ),
    ),
  }) as unknown as Library;

describe('the pass of a TV', () => {
  it('opens the videos of its deck as they are played, and no other file', () => {
    const c = new Casting(lib());
    const p = c.create('d', 1);
    expect(c.file(p.id, p.secret, 'clip-play')?.path).toBe('clip.d');
    expect(c.file(p.id, p.secret, 'moving-play')?.path).toBe('moving.d');
    for (const h of ['clip-orig', 'pic-play', 'pic-orig', 'other-play'])
      expect(c.file(p.id, p.secret, h)).toBeUndefined();
  });

  it('tells the laptop from the TV: neither may do what the other may', () => {
    const c = new Casting(lib());
    const p = c.create('d', 1);
    expect(() => c.put(p.id, p.secret, 'abcdefgh', PNG)).toThrow('ended');
    expect(() => c.end(p.id, p.secret)).toThrow('ended');
    expect(() => c.check(p.id, p.key)).toThrow('ended');
    expect(() => c.check(p.id, undefined)).toThrow('ended');
    expect(() => c.check('nobody', p.secret)).toThrow('ended');
  });

  it('ends with the show, with the deck, and by itself', () => {
    let now = 0;
    const l = lib();
    const c = new Casting(l, () => now);
    const a = c.create('d', 1);
    c.end(a.id, a.key);
    expect(() => c.check(a.id, a.secret)).toThrow('ended');

    const b = c.create('d', 1);
    now += 11 * 3_600_000;
    c.put(b.id, b.key, 'abcdefgh', PNG);
    now += 11 * 3_600_000;
    expect(c.check(b.id, b.secret)).toBeGreaterThan(0);
    l.presentations.get('d')!.archived = true;
    expect(() => c.file(b.id, b.secret, 'clip-play')).toThrow('ended');
    now += 2 * 3_600_000;
    expect(() => c.check(b.id, b.secret)).toThrow('ended');
  });

  it('keeps the newest pictures, and takes only pictures', () => {
    const c = new Casting(lib());
    const p = c.create('d', 1);
    expect(() => c.put(p.id, p.key, 'abcdefgh', Buffer.from('<svg onload=alert(1)>'))).toThrow(
      'not a picture',
    );
    expect(() => c.mayPut(p.id, p.key, '../../etc')).toThrow();
    for (let i = 0; i < 240; i++) c.put(p.id, p.key, `picture${i}`, i % 2 ? PNG : JPEG);
    // Asked for again and again, as a background is: it stays.
    expect(c.picture(p.id, p.secret, 'picture0')?.mime).toBe('image/jpeg');
    for (let i = 240; i < 250; i++) c.put(p.id, p.key, `picture${i}`, PNG);
    expect(c.picture(p.id, p.secret, 'picture0')).toBeDefined();
    expect(c.picture(p.id, p.secret, 'picture1')).toBeUndefined();
    expect(c.picture(p.id, p.secret, 'picture249')?.mime).toBe('image/png');
  });
});

const MP4 = (bytes = 40) => Buffer.concat([Buffer.from('0000001866747970', 'hex'), Buffer.alloc(bytes)]);

describe('generated backgrounds as videos', () => {
  it('stay a day for whoever left them, and are for no other TV', () => {
    let now = 0;
    const c = new Casting(lib(), () => now);
    const p = c.create('d', 1, 'ann');
    expect(c.hasLoop(p.id, p.key, 'loop1234')).toBe(false);
    c.putLoop(p.id, p.key, 'loop1234', MP4());
    expect(c.loopFor(p.id, p.secret, 'loop1234')).toHaveLength(48);
    c.end(p.id, p.key);

    now += 20 * 3_600_000;
    const again = c.create('d', 1, 'ann');
    // Its laptop has to name it first.
    expect(c.loopFor(again.id, again.secret, 'loop1234')).toBeUndefined();
    expect(c.hasLoop(again.id, again.key, 'loop1234')).toBe(true);
    expect(c.loopFor(again.id, again.secret, 'loop1234')).toHaveLength(48);
    const other = c.create('d', 1, 'ben');
    expect(c.hasLoop(other.id, other.key, 'loop1234')).toBe(false);

    now += 5 * 3_600_000;
    expect(c.hasLoop(again.id, again.key, 'loop1234')).toBe(false);
  });

  it('are videos, left by the laptop, and take no more room than there is for them', () => {
    const c = new Casting(lib());
    const p = c.create('d', 1);
    expect(() => c.putLoop(p.id, p.key, 'loop1234', PNG)).toThrow('not a video');
    expect(() => c.putLoop(p.id, p.key, '../loop12', MP4())).toThrow();
    expect(() => c.putLoop(p.id, p.secret, 'loop1234', MP4())).toThrow('ended');
    expect(() => c.hasLoop(p.id, p.secret, 'loop1234')).toThrow('ended');
    for (let i = 0; i < 6; i++) c.putLoop(p.id, p.key, `loop000${i}`, MP4(15 * 1024 * 1024));
    // Used again, it stays; the one used longest ago goes.
    expect(c.hasLoop(p.id, p.key, 'loop0000')).toBe(true);
    c.putLoop(p.id, p.key, 'loop0006', MP4(15 * 1024 * 1024));
    expect(c.hasLoop(p.id, p.key, 'loop0000')).toBe(true);
    expect(c.hasLoop(p.id, p.key, 'loop0001')).toBe(false);
  });
});

describe('over the network', () => {
  let hub: TestHub;
  let edit: Client;
  beforeAll(async () => {
    hub = await startHub({ castAppId: 'A1B2C3D4' });
    edit = await login(hub.url, EDIT_PIN);
  });
  afterAll(async () => {
    await hub.cleanup();
  });

  it('a TV without a sign-in sees the pictures of its show until it ends', async () => {
    const deck = await edit.json<Presentation>('/presentations', {
      method: 'POST',
      json: {
        title: 'Sermon',
        kind: 'slides',
        meta: { tags: [] },
        sections: [{ id: newId(), label: 'S', short: 'S', slides: [{ id: 's1', objects: [] }] }],
        arrangements: [],
        archived: false,
      },
    });
    expect((await edit.json<{ cast?: string }>('/auth/me')).cast).toBe('A1B2C3D4');
    const p = await edit.json<{ id: string; secret: string; key: string }>(`/presentations/${deck.id}/cast`, {
      method: 'POST',
      json: {},
    });
    // Larger than what anyone without a sign-in may send, as a slide is.
    const big = Buffer.concat([JPEG, Buffer.alloc(400_000)]);
    const put = (key: string, body: Buffer) =>
      edit.fetch(`/casting/${p.id}/pictures/abcdefgh`, {
        method: 'PUT',
        headers: { [HEADER_CAST]: key, 'content-type': 'image/jpeg' },
        body: new Uint8Array(body),
      });
    expect((await put(p.secret, big)).status).toBe(404);
    expect((await put(p.key, big)).status).toBe(204);

    const tv = (path: string, init?: RequestInit) => fetch(`${hub.url}/api/v1/cast/${p.id}${path}`, init);
    expect((await tv('/pictures/abcdefgh')).status).toBe(404);
    const open = await tv('/open', {
      method: 'POST',
      headers: { 'content-type': 'application/json', 'x-ordo': '1' },
      body: JSON.stringify({ secret: p.secret }),
    });
    expect(open.status).toBe(204);
    const set = open.headers.get('set-cookie')!;
    expect(set).toMatch(/HttpOnly/i);
    expect(set).toMatch(/SameSite=Strict/i);
    expect(set).toContain(`Path=/api/v1/cast/${p.id}`);
    const cookie = set.split(';')[0]!;
    const got = await tv('/pictures/abcdefgh', { headers: { cookie } });
    expect(got.status).toBe(200);
    expect(got.headers.get('content-type')).toBe('image/jpeg');
    expect(got.headers.get('cache-control')).toBe('no-store');
    expect((await got.arrayBuffer()).byteLength).toBe(big.length);
    // The pass is for the TV's own addresses.
    expect((await fetch(`${hub.url}/api/v1/presentations`, { headers: { cookie } })).status).toBe(401);

    // A generated background as a video, whole and in parts, as a player asks for it.
    const film = MP4(400_000);
    const loop = `/casting/${p.id}/loops/loop1234`;
    const headers = { [HEADER_CAST]: p.key };
    expect(await edit.json(loop, { headers })).toEqual({ have: false });
    const left = await edit.fetch(loop, {
      method: 'PUT',
      headers: { ...headers, 'content-type': 'video/mp4' },
      body: new Uint8Array(film),
    });
    expect(left.status).toBe(204);
    expect(await edit.json(loop, { headers })).toEqual({ have: true });
    const whole = await tv('/loops/loop1234', { headers: { cookie } });
    expect([whole.status, whole.headers.get('content-type'), whole.headers.get('cache-control')]).toEqual([
      200,
      'video/mp4',
      'no-store',
    ]);
    expect((await whole.arrayBuffer()).byteLength).toBe(film.length);
    const part = await tv('/loops/loop1234', { headers: { cookie, range: 'bytes=4-7' } });
    expect([part.status, part.headers.get('content-range')]).toEqual([206, `bytes 4-7/${film.length}`]);
    expect(await part.text()).toBe('ftyp');
    expect(
      (await tv('/loops/loop1234', { headers: { cookie, range: `bytes=${film.length}-` } })).status,
    ).toBe(416);
    expect((await tv('/loops/loop1234')).status).toBe(404);

    await edit.fetch(`/casting/${p.id}`, { method: 'DELETE', headers: { [HEADER_CAST]: p.key } });
    expect((await tv('/pictures/abcdefgh', { headers: { cookie } })).status).toBe(404);
  });

  it('a TV reads the slides of its deck without their notes, and no older version than it was given', async () => {
    const text = (t: string) => ({
      id: 't',
      type: 'text',
      text: t,
      box: { x: 0, y: 0, w: 500, h: 100, rotation: 0 },
      style: DEFAULT_LYRIC_STYLE,
      origin: { src: 'secret' },
    });
    const body = (words: string) => ({
      title: 'Sermon',
      kind: 'slides',
      meta: { tags: [] },
      sections: [
        {
          id: newId(),
          label: 'S',
          short: 'S',
          slides: [
            {
              id: 's1',
              objects: [text(words)],
              notes: 'do not forget the water',
              build: [{ start: 'click', ms: 300, effect: 'fade', target: { objectId: 't' } }],
            },
            { id: 's2', hidden: true, objects: [text('not today')] },
          ],
        },
      ],
      arrangements: [],
      archived: false,
    });
    const deck = await edit.json<Presentation>('/presentations', { method: 'POST', json: body('one') });
    const save = async (words: string, rev: number) =>
      edit.json<Presentation>(`/presentations/${deck.id}`, {
        method: 'PUT',
        json: { ...deck, ...body(words), rev },
      });
    const two = await save('two', deck.rev);
    const passOf = async (json: object) => {
      const p = await edit.json<{ id: string; secret: string }>(`/presentations/${deck.id}/cast`, {
        method: 'POST',
        json,
      });
      const cookie = `ordo_cast=${p.secret}`;
      return (path: string) => fetch(`${hub.url}/api/v1/cast/${p.id}${path}`, { headers: { cookie } });
    };
    const tv = await passOf({});
    const got = await tv(`/slides/s1?rev=${two.rev}`);
    expect(got.status).toBe(200);
    expect(got.headers.get('cache-control')).toBe('no-store');
    const slide = (await got.json()) as { objects: { text: string }[]; build: unknown[] };
    expect(slide.objects[0]!.text).toBe('two');
    expect(slide.build).toHaveLength(1);
    expect(JSON.stringify(slide)).not.toMatch(/water|secret/);
    for (const path of [
      `/slides/s2?rev=${two.rev}`,
      `/slides/s1?rev=${deck.rev}`,
      `/slides/s1?rev=${two.rev + 1}`,
      `/slides/none?rev=${two.rev}`,
      `/fonts?rev=${deck.rev}`,
    ])
      expect((await tv(path)).status, path).toBe(404);
    expect((await tv('/slides/s1')).status).toBe(400);
    expect((await fetch(`${hub.url}/api/v1/cast/none/slides/s1?rev=1`)).status).toBe(404);

    // A show of an older version, by who may read those anyway.
    const older = await passOf({ rev: deck.rev });
    expect(await (await older(`/slides/s1?rev=${deck.rev}`)).text()).toContain('one');

    // What is saved during the show is on the TV.
    const three = await save('three', two.rev);
    expect(await (await tv(`/slides/s1?rev=${three.rev}`)).text()).toContain('three');

    const fonts = (await (await tv(`/fonts?rev=${three.rev}`)).json()) as { file: { hash: string } }[];
    for (const f of fonts.slice(0, 2)) expect((await tv(`/files/${f.file.hash}`)).status).toBe(200);

    const emoji = await tv(`/emoji?of=${encodeURIComponent('🥳')}`);
    expect([emoji.status, emoji.headers.get('content-type')]).toEqual([200, 'font/ttf']);
    expect((await tv('/emoji')).status).toBe(400);
    expect((await fetch(`${hub.url}/api/v1/cast/none/emoji?of=x`)).status).toBe(404);
  });
});
