/**
 * A save is one step with its checks, and a request is answered by what its sender may do when it is answered (design/32
 * §6): versions that are not the stored one, access that ends while a body is on its way or while the save waits for the
 * CPU pool, and another process that writes at the same moment.
 */
import { request } from 'node:http';
import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { DEFAULT_THEME, newId, type Presentation } from '@ordo/domain';
import type { Job } from '@ordo/protocol';
import { buildDeck, solid, sp } from '@ordo/pptx-scene/test-util.ts';
import type Database from 'better-sqlite3';
import JSZip from 'jszip';
import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import { openSharedDb } from '../src/db.ts';
import type { Library } from '../src/library.ts';
import { PrerenderKeys } from '../src/prerenderkeys.ts';
import { accountsHub, addPerson, type PersonClient, pinIn, placeOf } from './accounts-helpers.ts';
import { type Client, EDIT_PIN, login, OPERATE_PIN, sleep, song, startHub, type TestHub } from './helpers.ts';
import { phone, refusal } from './phones-helpers.ts';
import { makePng } from './prerender-helpers.ts';
import { waitJob } from './pptx-helpers.ts';
import {
  type AnyHub,
  closeHub,
  deckOf,
  libraryOf,
  makeWorld,
  MODES,
  newPicture,
  sendMedia,
} from './private-world.ts';

const make = (c: Client, p: Partial<Presentation> = {}) =>
  c.json<Presentation>('/presentations', { method: 'POST', json: { ...deckOf('A deck'), ...p } });
const folder = async (c: Client) =>
  (await c.json<{ id: string }>('/folders', { method: 'POST', json: { name: 'A folder' } })).id;
const share = (c: Client, kind: 'presentations' | 'folders', id: string, who: object, can: string | null) =>
  c.json(`/${kind}/${id}/shares`, { method: 'PUT', json: { with: who, can } });
const user = (p: PersonClient) => ({ kind: 'user', id: p.id });
const put = (c: Client, p: Presentation) =>
  c.fetch(`/presentations/${p.id}`, { method: 'PUT', json: p }).then(async (res) => ({
    status: res.status,
    body: (await res.json()) as Record<string, unknown> & { error?: Record<string, unknown> },
  }));

/** The next save waits for its picture keys, as one does while the CPU pool is busy, until `release`. */
function holdKeys(): { waiting: Promise<void>; release: () => void } {
  let held = false;
  let release!: () => void;
  let arrived!: () => void;
  const waiting = new Promise<void>((r) => (arrived = r));
  const gate = new Promise<void>((r) => (release = r));
  vi.spyOn(PrerenderKeys.prototype, 'keysFor').mockImplementation(async () => {
    if (held) return [];
    held = true;
    arrived();
    await gate;
    return [];
  });
  return { waiting, release };
}
afterEach(() => vi.restoreAllMocks());

/** A request whose headers and first bytes are sent now, and the rest when the test says so. */
function held(h: AnyHub, c: Client, method: string, path: string, body: Buffer, headers: object = {}) {
  const url = new URL(`${placeOf(h).url}/api/v1${path}`);
  const req = request(url, {
    method,
    agent: false,
    headers: {
      cookie: c.cookie,
      'x-ordo': '1',
      'content-type': 'application/json',
      'content-length': body.length,
      ...headers,
    },
  });
  const answer = new Promise<{ status: number; text: string }>((resolve, reject) => {
    req.on('error', reject);
    req.on('response', (res) => {
      const parts: Buffer[] = [];
      res.on('data', (d: Buffer) => parts.push(d));
      res.on('end', () => resolve({ status: res.statusCode!, text: Buffer.concat(parts).toString() }));
    });
  });
  req.write(body.subarray(0, 1));
  return {
    /** Long enough for the hub to have checked who this is. */
    begun: () => sleep(150),
    finish: () => {
      req.end(body.subarray(1));
      return answer;
    },
  };
}
const json = (v: unknown) => Buffer.from(JSON.stringify(v));

describe.each(MODES)('a save, %s', (_mode, start) => {
  let h: AnyHub;
  let alice: PersonClient;
  let bob: PersonClient;
  let eve: PersonClient;
  let lib: Library;
  beforeAll(async () => {
    h = await start();
    lib = libraryOf(h).lib;
    alice = addPerson(h, { name: 'Alice' });
    bob = addPerson(h, { name: 'Bob' });
    eve = addPerson(h, { name: 'Eve' });
  });
  afterAll(() => closeHub(h));
  const lent = async (o: Partial<Presentation> = {}) => {
    const d = await make(alice, { title: 'Hers', ...o });
    await share(alice, 'presentations', d.id, user(bob), 'edit');
    return d;
  };

  it('of the next version is refused, whatever it would change and whoever saves meanwhile', async () => {
    const his = await folder(bob);
    await share(bob, 'folders', his, { kind: 'everyone' }, 'view');
    const secret = await sendMedia(alice, newPicture(), 'hers.png');
    const changes: ((d: Presentation) => Partial<Presentation>)[] = [
      () => ({ folderId: his }),
      () => ({ archived: true }),
      (d) => ({
        sections: [
          { ...d.sections[0]!, slides: [{ ...d.sections[0]!.slides[0]!, backgroundMediaId: secret.id }] },
        ],
      }),
    ];
    for (const change of changes) {
      const d = await lent();
      const keys = holdKeys();
      const next = put(bob, { ...d, rev: d.rev + 1, ...change(d) });
      // whether it waits for its keys or has its answer, an ordinary save makes the version it names
      await Promise.race([keys.waiting, next.then(keys.release)]);
      expect((await put(bob, { ...d, title: 'Ordinary' })).status).toBe(200);
      keys.release();
      expect((await next).status).toBe(409);
      const now = lib.presentations.must(d.id);
      expect(now).toMatchObject({ title: 'Ordinary', rev: d.rev + 1 });
      expect(now.folderId).toBeUndefined();
      expect(now.archived).not.toBe(true);
      expect(JSON.stringify(now)).not.toContain(secret.id);
      expect((await eve.fetch(`/presentations/${d.id}`)).status).toBe(404);
    }
    expect((await bob.fetch(`/files/${secret.original.hash}`)).status).toBe(404);
  });

  it('that waits for the CPU pool while the share ends is not stored, and shows nothing', async () => {
    const d = await lent();
    const keys = holdKeys();
    const save = put(bob, { ...d, title: 'Bob was here' });
    await keys.waiting;
    await share(alice, 'presentations', d.id, user(bob), null);
    expect((await put(alice, { ...d, title: 'Written after' })).status).toBe(200);
    keys.release();
    const r = await save;
    expect(r.status).toBe(404);
    expect(JSON.stringify(r.body)).not.toContain('Written after');
    expect(lib.presentations.must(d.id).title).toBe('Written after');
  });

  it('that waits while somebody else saves is stale, and hears what is stored', async () => {
    const d = await lent();
    const keys = holdKeys();
    const save = put(bob, { ...d, title: 'Bob' });
    await keys.waiting;
    expect((await put(alice, { ...d, title: 'Alice' })).status).toBe(200);
    keys.release();
    const r = await save;
    expect(r.status).toBe(409);
    expect(r.body.error).toMatchObject({ rev: d.rev + 1, current: { title: 'Alice' } });
  });

  it('into a folder that is shared no longer when it is stored is refused, a new deck too', async () => {
    const hers = await folder(alice);
    const d = await make(bob);
    for (const send of [
      () => put(bob, { ...d, folderId: hers }).then((r) => r.status),
      () =>
        bob
          .fetch('/presentations', { method: 'POST', json: { ...deckOf('New'), folderId: hers } })
          .then((r) => r.status),
    ]) {
      await share(alice, 'folders', hers, user(bob), 'edit');
      const keys = holdKeys();
      const save = send();
      await keys.waiting;
      await share(alice, 'folders', hers, user(bob), null);
      keys.release();
      expect(await save).toBe(404);
    }
    expect(lib.access.decksIn(hers)).toEqual([]);
    expect(lib.presentations.must(d.id).folderId).toBeUndefined();
  });

  it('of an older version that waits while the share ends is not brought back', async () => {
    const d = await lent();
    const saved = (await put(alice, { ...d, title: 'Newer' })).body as unknown as Presentation;
    const keys = holdKeys();
    const back = bob.fetch(`/presentations/${d.id}/restore/${d.rev}`, { method: 'POST' });
    await keys.waiting;
    await share(alice, 'presentations', d.id, user(bob), null);
    keys.release();
    expect((await back).status).toBe(404);
    expect(lib.presentations.must(d.id)).toMatchObject({ title: 'Newer', rev: saved.rev });
  });
});

describe('a save from a phone', () => {
  it('of the next version cannot change what a phone may not, with accounts or without', async () => {
    const h = await startHub();
    try {
      const pc = await login(h.url, EDIT_PIN);
      const p = await phone(h.url);
      const d = await make(pc, song('For a phone'));
      const [first, ...others] = d.sections[0]!.slides;
      const barred = {
        ...d,
        sections: [{ ...d.sections[0]!, slides: [{ ...first!, durationMs: 5000 }, ...others] }],
      } as Presentation;
      expect((await put(p, barred)).status).toBe(403);
      const keys = holdKeys();
      const next = put(p, { ...barred, rev: d.rev + 1 });
      await Promise.race([keys.waiting, next.then(keys.release)]);
      expect((await put(p, { ...d, title: 'Ordinary' })).status).toBe(200);
      keys.release();
      expect((await next).status).toBe(409);
      expect(h.lib.presentations.must(d.id)).toMatchObject({ title: 'Ordinary' });
      expect(h.lib.presentations.must(d.id).sections[0]!.slides[0]!.durationMs).toBeUndefined();
    } finally {
      await h.cleanup();
    }
  });

  it('without accounts, a stale save is still asked for its slide files first', async () => {
    const h = await startHub();
    try {
      const pc = await login(h.url, EDIT_PIN);
      const d = await make(pc);
      const ref = 'e'.repeat(64);
      const slide = d.sections[0]!.slides[0]!;
      const naming = {
        ...d,
        sections: [
          {
            ...d.sections[0]!,
            slides: [
              {
                ...slide,
                prerender: {
                  v: 1,
                  why: ['chosen'],
                  live: [],
                  file: { ref, bytes: 1 },
                  uses: { media: [], files: [], fonts: [] },
                },
              },
            ],
          },
        ],
      } as unknown as Presentation;
      expect((await put(pc, { ...naming, rev: 7 })).body.error).toMatchObject({
        code: 'slide_files_missing',
        refs: [ref],
      });
      expect((await put(pc, { ...d, rev: 7 })).body.error).toMatchObject({
        rev: d.rev,
        current: { id: d.id },
      });
    } finally {
      await h.cleanup();
    }
  });
});

describe.each(MODES)('a request held open, %s', (_mode, start) => {
  let h: AnyHub;
  let lib: Library;
  let dataDir: string;
  beforeAll(async () => {
    h = await start();
    lib = libraryOf(h).lib;
    dataDir = libraryOf(h).cfg.dataDir;
  });
  afterAll(() => closeHub(h));
  const suspend = (p: PersonClient) =>
    lib.db.prepare(`UPDATE users SET state = 'suspended' WHERE id = ?`).run(p.id);
  const parts = () => readdirSync(join(dataDir, 'uploads'));

  it('while the share ends stores nothing and shows nothing', async () => {
    const alice = addPerson(h, { name: 'Alice' });
    const bob = addPerson(h, { name: 'Bob' });
    const d = await make(alice);
    await share(alice, 'presentations', d.id, user(bob), 'edit');
    const path = `/presentations/${d.id}`;
    const stale = held(h, bob, 'PUT', path, json({ ...d, title: 'VANDAL' }));
    const right = held(h, bob, 'PUT', path, json({ ...d, rev: d.rev + 1, title: 'VANDAL' }));
    const comment = held(
      h,
      bob,
      'POST',
      `${path}/comments`,
      json({ slideId: d.sections[0]!.slides[0]!.id, text: 'VANDAL' }),
    );
    await stale.begun();
    await share(alice, 'presentations', d.id, user(bob), null);
    expect((await put(alice, { ...d, title: 'Written after' })).status).toBe(200);
    for (const r of [await stale.finish(), await right.finish(), await comment.finish()]) {
      expect(r.status).toBe(404);
      expect(r.text).not.toContain('Written after');
    }
    expect(lib.presentations.must(d.id).title).toBe('Written after');
    expect(await alice.json(`${path}/comments`)).toEqual([]);
  });

  it('while its sender is suspended is nobody’s, in every form a body takes', async () => {
    const bob = addPerson(h, { name: 'Bob', booth: 'run' });
    const upload = await bob.json<{ id: string }>('/media/uploads', {
      method: 'POST',
      json: { name: 'clip.mp4', size: 10 },
    });
    const boundary = 'cut';
    const form = Buffer.concat([
      Buffer.from(
        `--${boundary}\r\ncontent-disposition: form-data; name="file"; filename="a.png"\r\ncontent-type: image/png\r\n\r\n`,
      ),
      newPicture(),
      Buffer.from(`\r\n--${boundary}--\r\n`),
    ]);
    const all = [
      held(h, bob, 'POST', '/presentations', json(deckOf('Late'))),
      held(h, bob, 'POST', '/media', form, {
        'content-type': `multipart/form-data; boundary=${boundary}`,
      }),
      held(h, bob, 'PATCH', `/media/uploads/${upload.id}`, Buffer.from('0123'), {
        'content-type': 'application/offset+octet-stream',
        'upload-offset': '0',
      }),
      // the live process answers this one itself
      held(h, bob, 'POST', '/live/events', json({ type: 'clear', layer: 'all' })),
    ];
    await all[0]!.begun();
    const media = lib.media.list().length;
    suspend(bob);
    for (const r of all) expect((await r.finish()).status).toBe(401);
    expect(lib.presentations.list().some((p) => p.title === 'Late')).toBe(false);
    expect(lib.media.list().length).toBe(media);
    expect(parts()).toEqual([`${upload.id}.part`]);
    expect(readFileSync(join(dataDir, 'uploads', `${upload.id}.part`)).length).toBe(0);
  });

  it('that is slow but allowed is answered as ever', async () => {
    const bob = addPerson(h, { name: 'Bob' });
    const d = await make(bob);
    const slow = held(h, bob, 'PUT', `/presentations/${d.id}`, json({ ...d, title: 'Slow' }));
    await sleep(1200);
    expect((await slow.finish()).status).toBe(200);
    expect(lib.presentations.must(d.id).title).toBe('Slow');
  });
});

it('a picture of a slide sent slowly is not kept once its sender lost the deck', async () => {
  const h = await accountsHub();
  try {
    const { maria, things } = await makeWorld(h);
    const bob = addPerson(h, { name: 'Bob' });
    await share(maria, 'presentations', things.deck, user(bob), 'edit');
    const key = (
      h.db
        .prepare(`SELECT key FROM prerender_keys WHERE presentation_id = ? ORDER BY rev DESC LIMIT 1`)
        .get(things.deck) as { key: string }
    ).key;
    const path = `/presentations/${things.deck}/prerenders/${key}?size=640`;
    const png = makePng(640, 360);
    const late = held(h, bob, 'PUT', path, png, { 'content-type': 'image/png' });
    await late.begun();
    await share(maria, 'presentations', things.deck, user(bob), null);
    expect((await late.finish()).status).toBe(404);
    expect(h.lib.prerenderIndex.picture(things.deck, key, 640)).toBeUndefined();
    await share(maria, 'presentations', things.deck, user(bob), 'edit');
    const again = held(h, bob, 'PUT', path, png, { 'content-type': 'image/png' });
    expect((await again.finish()).status).toBe(201);
  } finally {
    await h.cleanup();
  }
});

describe('another process that writes at the same moment', () => {
  let h: TestHub;
  let other: Database.Database;
  let landed = 0;
  let kept = 0;
  beforeAll(async () => {
    h = await startHub();
    other = openSharedDb(join(h.dir, 'ordo.db'));
    other.pragma('busy_timeout = 0');
  });
  afterAll(async () => {
    other.close();
    await h.cleanup();
  });
  /** After a read inside a transaction the live process tries to note a sign-in. */
  const intrude = () => {
    landed = kept = 0;
    const { lib } = h;
    const note = () => {
      if (!lib.db.inTransaction) return;
      try {
        other.prepare(`INSERT OR REPLACE INTO meta (key, value) VALUES ('test_other', ?)`).run(newId());
        landed++;
      } catch {
        kept++;
      }
    };
    for (const [on, names] of [
      [lib.presentations, ['get', 'has']],
      [lib.themes, ['get']],
      [lib.folders, ['get', 'has']],
      [lib, ['revision']],
    ] as const)
      for (const name of names) {
        const o = on as unknown as Record<string, (...a: unknown[]) => unknown>;
        const real = o[name]!.bind(on);
        vi.spyOn(o, name as never).mockImplementation(((...a: unknown[]) => {
          const r = real(...a);
          note();
          return r;
        }) as never);
      }
  };

  it('makes no save, theme or deletion fail', async () => {
    const pc = await login(h.url, OPERATE_PIN);
    const d = await make(pc);
    const theme = await pc.json<{ id: string }>('/themes', {
      method: 'POST',
      json: { ...DEFAULT_THEME, id: newId(), name: 'A theme' },
    });
    const f = await folder(pc);
    intrude();
    expect((await put(pc, { ...d, title: 'Saved' })).status).toBe(200);
    expect(
      (await pc.fetch(`/themes/${theme.id}`, { method: 'PUT', json: { ...theme, name: 'Again' } })).status,
    ).toBe(200);
    expect((await pc.fetch(`/folders/${f}`, { method: 'DELETE' })).status).toBe(204);
    expect((await pc.fetch(`/presentations/${d.id}`, { method: 'DELETE' })).status).toBe(204);
    expect(landed).toBe(0);
    expect(kept).toBeGreaterThan(3);
  });

  it('makes no import or re-import fail', async () => {
    const pc = await login(h.url, OPERATE_PIN);
    const f = await folder(pc);
    const z = new JSZip();
    const cm = 360_000;
    const parts = buildDeck({
      slides: [{ shapes: sp({ id: 2, x: 0, y: 0, cx: cm, cy: cm, fill: solid('336699') }) }],
    });
    for (const [k, v] of parts) z.file(k, v);
    const form = new FormData();
    form.append('folderId', f);
    form.append('file', new Blob([(await z.generateAsync({ type: 'uint8array' })) as never]), 'a.pptx');
    intrude();
    const job = await pc.json<Job>('/import/document', { method: 'POST', body: form });
    const done = await waitJob(h, job.id);
    expect(done.state, done.error).toBe('done');
    const deck = (done.result as { presentationId: string }).presentationId;
    const p = h.lib.presentations.must(deck);
    expect(p.folderId).toBe(f);
    expect(kept).toBeGreaterThan(0);
    const slide = p.sections[0]!.slides[0]!;
    expect(
      (await put(pc, { ...p, sections: [{ ...p.sections[0]!, slides: [{ ...slide, objects: [] }] }] }))
        .status,
    ).toBe(200);
    kept = 0;
    const re = await pc.json<Job>(`/presentations/${deck}/pptx-reimport`, {
      method: 'POST',
      json: { slideIds: [slide.id], reset: [slide.id] },
    });
    const redone = await waitJob(h, re.id);
    expect(redone.state, redone.error).toBe('done');
    expect(h.lib.presentations.must(deck).sections[0]!.slides[0]!.objects.length).toBe(slide.objects.length);
    expect(landed).toBe(0);
    expect(kept).toBeGreaterThan(0);
  });
});

describe('an older version that was a song', () => {
  let h: TestHub;
  beforeAll(async () => {
    h = await accountsHub();
  });
  afterAll(() => h.cleanup());

  it('comes back as slides for someone who may not make songs, and as a song for its owner in Booth', async () => {
    const alice = addPerson(h, { name: 'Alice', booth: 'prepare' });
    const ed = addPerson(h, { name: 'Ed' });
    const booth = { kind: 'booth' };
    const d = await make(alice, { title: 'Slides' });
    await share(alice, 'presentations', d.id, booth, 'edit');
    const asSong = (await put(alice, { ...d, title: 'Song', kind: 'song' })).body as unknown as Presentation;
    expect(asSong.kind).toBe('song');
    const slides = (await put(alice, { ...asSong, title: 'Slides again', kind: 'slides' }))
      .body as unknown as Presentation;
    await share(alice, 'presentations', d.id, user(ed), 'edit');
    await share(alice, 'presentations', d.id, booth, null);
    const back = (c: Client, rev: number) =>
      c.json<Presentation>(`/presentations/${d.id}/restore/${rev}`, { method: 'POST' });

    expect(await back(ed, asSong.rev)).toMatchObject({ title: 'Song', kind: 'slides' });
    for (const c of [ed, alice])
      expect((await c.json<{ id: string }[]>('/presentations')).map((p) => p.id)).toContain(d.id);
    // not in Booth: it would be in no list as a song, so it stays slides for its owner too
    expect((await back(alice, asSong.rev)).kind).toBe('slides');
    await share(alice, 'presentations', d.id, booth, 'edit');
    expect((await back(alice, asSong.rev)).kind).toBe('song');
    expect((await back(alice, slides.rev)).kind).toBe('slides');
  });

  it('comes back as it was on a hub without accounts', async () => {
    const plain = await startHub();
    try {
      const pc = await login(plain.url, EDIT_PIN);
      const d = await make(pc, song('A song'));
      await put(pc, { ...d, kind: 'slides' });
      const r = await pc.json<Presentation>(`/presentations/${d.id}/restore/${d.rev}`, { method: 'POST' });
      expect(r.kind).toBe('song');
    } finally {
      await plain.cleanup();
    }
  });
});

it('without accounts a refusal names the PINs’ roles, with them the new ones', async () => {
  const plain = await startHub();
  const people = await accountsHub();
  try {
    const said = async (r: Promise<Response>) => (await refusal(await r)).message;
    for (const [h, decks, admin] of [
      [plain, 'edit', 'operate'],
      [people, 'decks', 'admin'],
    ] as const) {
      const token = h.lib.getSetting('outputs')[0]!.token!;
      expect(await said(fetch(`${h.url}/api/v1/library/snapshot?token=${token}`))).toBe(
        `This needs the ${decks} role`,
      );
      const pin = await pinIn(h, 'booth', EDIT_PIN);
      expect(await said(pin.fetch('/backup/list'))).toBe(`This needs the ${admin} role`);
    }
  } finally {
    await plain.cleanup();
    await people.cleanup();
  }
});
