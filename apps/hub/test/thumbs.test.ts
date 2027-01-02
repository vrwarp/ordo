/** The thumbnails of slides on the hub (design/52 §6): kept in a folder, never during a service, gone with their deck. */
import { existsSync } from 'node:fs';
import { mkdir, mkdtemp, readdir, rm, utimes, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { Presentation } from '@ordo/domain';
import pino from 'pino';
import { afterEach, describe, expect, it } from 'vitest';
import type { LiveView } from '../src/liveview.ts';
import { THUMB_LIMITS, ThumbStore } from '../src/thumbs.ts';
import { deleteForGood, EDIT_PIN, login, startHub, type TestHub } from './helpers.ts';
import { refusal } from './phones-helpers.ts';
import { bigSlide, makePng, presentationOf } from './prerender-helpers.ts';

const KEY = 'a'.repeat(64);
const OTHER = 'b'.repeat(64);

/** The start of a JPEG of this size, which is all the hub reads of one. */
function jpeg(w = 640, h = 360, pad = 100): Buffer {
  const sof = Buffer.from([
    0xff,
    0xc0,
    0,
    17,
    8,
    h >> 8,
    h & 255,
    w >> 8,
    w & 255,
    3,
    1,
    0x22,
    0,
    2,
    0x11,
    1,
    3,
    0x11,
    1,
  ]);
  const sos = Buffer.from([0xff, 0xda, 0, 12, 3, 1, 0, 2, 0x11, 3, 0x11, 0, 63, 0]);
  return Buffer.concat([
    Buffer.from([0xff, 0xd8]),
    sof,
    sos,
    Buffer.alloc(pad, 1),
    Buffer.from([0xff, 0xd9]),
  ]);
}

let hub: TestHub | undefined;
const dirs: string[] = [];
afterEach(async () => {
  await hub?.cleanup();
  hub = undefined;
  for (const d of dirs.splice(0)) await rm(d, { recursive: true, force: true });
});

async function setup() {
  hub = await startHub();
  const ed = await login(hub.url, EDIT_PIN);
  const p = await ed.json<Presentation>('/presentations', {
    method: 'POST',
    json: presentationOf([bigSlide('s', 1)]),
  });
  const put = (key: string, body: Buffer, type = 'image/jpeg') =>
    ed.fetch(`/presentations/${p.id}/thumbs/${key}`, {
      method: 'PUT',
      headers: { 'content-type': type },
      body: new Uint8Array(body),
    });
  return { ed, p, put };
}

describe('the routes', () => {
  it('gives back what it was sent; one that is missing is an answer, not an error', async () => {
    const { ed, p, put } = await setup();
    expect((await ed.fetch(`/presentations/${p.id}/thumbs/${KEY}`)).status).toBe(204);
    expect((await put(KEY, jpeg())).status).toBe(201);
    const r = await ed.fetch(`/presentations/${p.id}/thumbs/${KEY}`);
    expect([r.status, r.headers.get('content-type'), r.headers.get('cache-control')]).toEqual([
      200,
      'image/jpeg',
      'no-store',
    ]);
    expect(Buffer.from(await r.arrayBuffer()).equals(jpeg())).toBe(true);
    // the first stays
    expect((await put(KEY, jpeg(640, 360, 200))).status).toBe(200);
    expect((await (await ed.fetch(`/presentations/${p.id}/thumbs/${KEY}`)).arrayBuffer()).byteLength).toBe(
      jpeg().length,
    );
  });

  it('refuses another size, another format, what is too large, and a key that is none', async () => {
    const { put, p } = await setup();
    expect((await refusal(await put(KEY, jpeg(1280, 720)))).code).toBe('bad_picture');
    expect((await put(KEY, makePng(640, 360), 'image/png')).status).toBe(400);
    expect((await put(KEY, jpeg(640, 360, THUMB_LIMITS.bytes))).status).toBe(413);
    expect((await put('nokey', jpeg())).status).toBe(400);
    // and leaves nothing of them behind
    expect(await readdir(join(hub!.cfg.dataDir, 'thumbs', p.id))).toEqual([]);
  });

  it('says which are missing, of the decks there are', async () => {
    const { ed, p, put } = await setup();
    await put(KEY, jpeg());
    const ask = {
      of: [
        { id: p.id, keys: [KEY, OTHER] },
        { id: 'nobody', keys: [KEY] },
      ],
    };
    expect(await ed.json('/thumbs/missing', { method: 'POST', json: ask })).toEqual({
      missing: [{ id: p.id, keys: [OTHER] }],
    });
  });

  it('takes none during a service, and goes on giving them', async () => {
    const { ed, p, put } = await setup();
    await put(KEY, jpeg());
    const live = hub!.thumbs as unknown as { live: LiveView };
    live.live = { ...live.live, known: () => true, mode: () => 'live' };
    const r = await put(OTHER, jpeg());
    expect([r.status, (await refusal(r)).code]).toEqual([503, 'paused_during_service']);
    expect((await ed.fetch(`/presentations/${p.id}/thumbs/${KEY}`)).status).toBe(200);
  });

  it('go with their deck', async () => {
    const { ed, p, put } = await setup();
    await put(KEY, jpeg());
    const dir = join(hub!.cfg.dataDir, 'thumbs', p.id);
    expect(existsSync(dir)).toBe(true);
    await deleteForGood(ed, `/presentations/${p.id}`);
    expect(existsSync(dir)).toBe(false);
  });
});

describe('the clean-up', () => {
  const DAY = 86_400_000;
  async function store(mode: 'idle' | 'live' = 'idle') {
    const dataDir = await mkdtemp(join(tmpdir(), 'ordo-thumbs-'));
    dirs.push(dataDir);
    const s = new ThumbStore(
      dataDir,
      { mode: () => mode, known: () => true } as LiveView,
      pino({ level: 'silent' }),
    );
    const at = async (id: string, name: string, days: number, bytes = 10) => {
      const dir = join(dataDir, 'thumbs', id);
      await mkdir(dir, { recursive: true });
      await writeFile(join(dir, name), Buffer.alloc(bytes));
      const t = new Date(Date.now() - days * DAY);
      await utimes(join(dir, name), t, t);
    };
    const left = async (id: string) => (await readdir(join(dataDir, 'thumbs', id)).catch(() => [])).sort();
    return { s, at, left };
  }

  it('takes what nobody asked for in 60 days and half-written parts, and the folder when it is empty', async () => {
    const { s, at, left } = await store();
    await at('p', `${KEY}.jpg`, 61);
    await at('p', `${OTHER}.jpg`, 59);
    await at('p', '.x.part', 2);
    await at('q', `${KEY}.jpg`, 61);
    expect(await s.tidy()).toBe(3);
    expect(await left('p')).toEqual([`${OTHER}.jpg`]);
    expect(await s.open('p', KEY)).toBeUndefined();
    expect(s.healthFields()).toEqual({ thumbBytes: 10 });
  });

  it('takes the longest unasked first while there is too much', async () => {
    const { s, at, left } = await store();
    await at('p', `${KEY}.jpg`, 3, 100);
    await at('p', `${OTHER}.jpg`, 1, 100);
    await s.tidy(Date.now(), { totalBytes: 150, unusedMs: 60 * DAY });
    expect(await left('p')).toEqual([`${OTHER}.jpg`]);
  });

  it('one that is asked for stays', async () => {
    const { s, at, left } = await store();
    await at('p', `${KEY}.jpg`, 50);
    (await s.open('p', KEY))!.stream.destroy();
    await new Promise((r) => setTimeout(r, 50));
    await s.tidy(Date.now() + 30 * DAY);
    expect(await left('p')).toHaveLength(1);
  });

  it('waits for the end of a service', async () => {
    const { s, at } = await store('live');
    await at('p', `${KEY}.jpg`, 90);
    expect(await s.tidy()).toBe(0);
  });
});
