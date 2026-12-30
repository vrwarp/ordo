/**
 * What may not become a way around a private deck (design/34 §6): what a save names, bytes that are here already, copies,
 * moves, links, uploads, imports and restores. The routes' answers to strangers are private.test.ts's.
 */
import { cpSync } from 'node:fs';
import { join } from 'node:path';
import { type Media, newId, type Presentation } from '@ordo/domain';
import { slideFileName } from '@ordo/domain/slidefile.ts';
import type { Job, LibrarySnapshot } from '@ordo/protocol';
import { buildDeck, imageRel, pic, solid, sp } from '@ordo/pptx-scene/test-util.ts';
import Database from 'better-sqlite3';
import JSZip from 'jszip';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { restoreBackup } from '../src/backup.ts';
import { makerScope } from '../src/reqctx.ts';
import { accountsHub, addPerson, type PersonClient, pinIn, signIn } from './accounts-helpers.ts';
import { type Client, client, EDIT_PIN, song, startHub, type TestHub, tempDir } from './helpers.ts';
import { refusal } from './phones-helpers.ts';
import { bigSlide, fullOf, makePng, pictureInputs, uploadSlideFile } from './prerender-helpers.ts';
import { waitJob } from './pptx-helpers.ts';
import { deckOf, newPicture, sendMedia } from './private-world.ts';

let hub: TestHub;
let maria: PersonClient;
let emil: PersonClient;
let ben: PersonClient;
beforeAll(async () => {
  hub = await accountsHub();
  maria = addPerson(hub, { name: 'Maria' });
  emil = addPerson(hub, { name: 'Emil' });
  ben = addPerson(hub, { name: 'Ben', booth: 'run', app: 'booth' });
});
afterAll(async () => {
  await hub.cleanup();
});

const make = (c: Client, p: Partial<Presentation> = {}, query = '') =>
  c.json<Presentation>(`/presentations${query}`, { method: 'POST', json: { ...deckOf('A deck'), ...p } });
const answer = async (c: Client, path: string, method = 'GET', json?: unknown) => {
  const res = await c.fetch(path, { method, ...(json !== undefined ? { json } : {}) });
  return { status: res.status, error: res.ok ? undefined : await refusal(res) };
};
const share = (c: Client, deck: string, w: Record<string, unknown>, can: 'view' | 'edit' | null) =>
  c.json(`/presentations/${deck}/shares`, { method: 'PUT', json: { with: w, can } });
const user = (p: PersonClient) => ({ kind: 'user', id: p.id });
const access = () => hub.lib.access;

describe('what a save names', () => {
  it('a picture of someone else is refused, naming nothing, and stays shut', async () => {
    const m = await sendMedia(maria, newPicture(), 'hers.png');
    const r = await answer(emil, '/presentations', 'POST', deckOf('Mine', { mediaId: m.id }));
    expect(r).toMatchObject({ status: 403, error: { code: 'not_yours_to_use' } });
    expect(JSON.stringify(r.error)).not.toContain(m.id);
    const own = await make(emil);
    const put = { ...own, thumbs: undefined, sections: deckOf('x', { mediaId: m.id }).sections };
    expect(await answer(emil, `/presentations/${own.id}`, 'PUT', put)).toMatchObject({
      status: 403,
      error: { code: 'not_yours_to_use' },
    });
    expect((await emil.fetch(`/media/${m.id}`)).status).toBe(404);
    expect((await emil.fetch(`/files/${m.original.hash}`)).status).toBe(404);
  });

  it('a file, wherever a deck can name one', async () => {
    const m = await sendMedia(maria, newPicture(), 'hers.png');
    const body = { ...deckOf('Mine'), source: { kind: 'pptx', fileId: m.original.hash } };
    expect((await answer(emil, '/presentations', 'POST', body)).status).toBe(403);
    expect((await emil.fetch(`/files/${m.original.hash}`)).status).toBe(404);
  });

  it('an editor keeps what the deck names, and adds only what is theirs', async () => {
    const hers = await sendMedia(maria, newPicture(), 'hers.png');
    const other = await sendMedia(maria, newPicture(), 'other.png');
    const his = await sendMedia(emil, newPicture(), 'his.png');
    const d = await make(maria, deckOf('Shared', { mediaId: hers.id }));
    await share(maria, d.id, user(emil), 'edit');
    const withPicture = (id: string): Presentation => ({
      ...d,
      sections: [
        {
          ...d.sections[0]!,
          slides: [...d.sections[0]!.slides, ...deckOf('x', { mediaId: id }).sections[0]!.slides],
        },
      ],
    });
    expect((await answer(emil, `/presentations/${d.id}`, 'PUT', withPicture(other.id))).status).toBe(403);
    const saved = await emil.json<Presentation>(`/presentations/${d.id}`, {
      method: 'PUT',
      json: withPicture(his.id),
    });
    // his picture is in her deck now: she sees it there, and it is still his
    expect((await maria.fetch(`/media/${his.id}`)).status).toBe(200);
    expect((await answer(maria, `/media/${his.id}`, 'DELETE')).status).toBe(403);
    // someone who may edit it still saves it after the pictures are nobody's they know
    const frida = addPerson(hub, { name: 'Frida' });
    await share(maria, d.id, user(frida), 'edit');
    expect((await answer(frida, `/presentations/${d.id}`, 'PUT', { ...saved, title: 'Frida' })).status).toBe(
      200,
    );
  });

  it('settings take shared media only', async () => {
    const m = await sendMedia(maria, newPicture(), 'hers.png');
    const pin = await pinIn(hub, 'booth');
    const general = await pin.json<Record<string, unknown>>('/settings/general');
    const r = await answer(pin, '/settings/general', 'PUT', { ...general, logoMediaId: m.id });
    expect(r).toMatchObject({ status: 403, error: { code: 'not_yours_to_use' } });
    await maria.json(`/media/${m.id}/share`, { method: 'POST' });
    expect((await answer(pin, '/settings/general', 'PUT', { ...general, logoMediaId: m.id })).status).toBe(
      200,
    );
  });
});

describe('slide files', () => {
  it('a page or head someone else sent is asked for as if it were not here, and opens once it was sent', async () => {
    const full = fullOf(bigSlide('secret', 300, 'Secret'));
    await uploadSlideFile(maria, full.pages);
    const d = await make(maria, { sections: [{ ...deckOf('x').sections[0]!, slides: [full.standIn] }] });
    const page = full.pages.pages[0]!;
    // a head made up around her page would open it
    const head = { ...full.pages.head, count: 1 };
    const r = await answer(emil, `/files/slide/${slideFileName(head as never)}`, 'PUT', head);
    expect(r).toMatchObject({ status: 409, error: { code: 'pages_missing' } });
    // a deck around her head
    const naming = { ...deckOf('Mine'), sections: [{ ...deckOf('x').sections[0]!, slides: [full.standIn] }] };
    expect(await answer(emil, '/presentations', 'POST', naming)).toMatchObject({
      status: 409,
      error: { code: 'slide_files_missing', refs: [full.name] },
    });
    expect((await emil.fetch(`/files/${full.name}`)).status).toBe(404);
    expect((await emil.fetch(`/files/${page.name}`)).status).toBe(404);
    // whoever has the same slide sends it, and hears nothing of hers: a new part each time (201)
    const sent = await emil.fetch(`/files/slide/${page.name}`, { method: 'PUT', json: page.page });
    expect(sent.status).toBe(201);
    await uploadSlideFile(emil, full.pages);
    expect((await emil.fetch(`/files/${full.name}`)).status).toBe(200);
    expect((await answer(emil, '/presentations', 'POST', naming)).status).toBe(201);
    expect((await emil.fetch(`/presentations/${d.id}`)).status).toBe(404);
  });

  it('what a slide file draws counts as named: one’s own file around someone else’s picture opens nothing', async () => {
    const m = await sendMedia(maria, newPicture(), 'hers.png');
    const slide = bigSlide('around', 300, 'Around');
    slide.objects.push({
      id: 'img',
      type: 'image',
      box: { x: 0, y: 0, w: 100, h: 100, rotation: 0 },
      mediaId: m.id,
      fit: 'contain',
      opacity: 1,
      radius: 0,
    } as never);
    const full = fullOf(slide, pictureInputs({ [m.id]: m.original.hash }));
    await uploadSlideFile(emil, full.pages);
    expect(hub.lib.slideFiles.head(full.name)?.uses.media).toContain(m.id);
    // the deck itself says nothing of the picture: only the file does
    const quiet = {
      ...full.standIn,
      objects: full.standIn.objects.filter((o) => !JSON.stringify(o).includes(m.id)),
      prerender: { ...full.standIn.prerender!, uses: { media: [], files: [], fonts: [] } },
    };
    expect(JSON.stringify(quiet)).not.toContain(m.id);
    const section = { ...deckOf('x').sections[0]!, slides: [quiet] };
    const r = await answer(emil, '/presentations', 'POST', { ...deckOf('Mine'), sections: [section] });
    expect(r).toMatchObject({ status: 403, error: { code: 'not_yours_to_use' } });
    expect((await emil.fetch(`/files/${m.original.hash}`)).status).toBe(404);
  });
});

describe('the same bytes again', () => {
  it('are a new picture for someone else: nothing says that they were here, and neither deletes the other’s', async () => {
    const bytes = newPicture();
    const hers = await sendMedia(maria, bytes, 'hers.png');
    const his = await sendMedia(emil, bytes, 'his.png');
    expect(his.id).not.toBe(hers.id);
    expect(his.name).not.toContain('hers');
    const fresh = await sendMedia(emil, newPicture(), 'his.png');
    expect(Object.keys(his).sort()).toEqual(Object.keys(fresh).sort());
    expect(his.rev).toBe(fresh.rev);
    await hub.jobs.idle();
    expect((await answer(emil, `/media/${his.id}`, 'DELETE')).status).toBe(204);
    expect((await maria.fetch(`/files/${hers.original.hash}`)).status).toBe(200);
  });

  it('an upload in pieces belongs to whoever began it, on any of their devices', async () => {
    const bytes = newPicture();
    const { id } = await maria.json<{ id: string }>('/media/uploads', {
      method: 'POST',
      json: { name: 'big.png', size: bytes.length },
    });
    const patch = (c: Client) =>
      c.fetch(`/media/uploads/${id}`, {
        method: 'PATCH',
        headers: { 'upload-offset': '0', 'content-type': 'application/offset+octet-stream' },
        body: new Uint8Array(bytes),
      });
    const pin = await pinIn(hub, 'decks');
    for (const c of [emil, pin]) {
      expect((await patch(c)).status).toBe(404);
      expect((await c.fetch(`/media/uploads/${id}`)).status).toBe(404);
    }
    const phone = signIn(hub, maria.id, 'decks', 'light');
    const res = await patch(phone);
    expect(res.status).toBe(201);
    const m = (await res.json()) as Media;
    expect(access().ownerOf('media', m.id)).toBe(maria.id);
    // one of a PIN session is that session's
    const mine = await pin.json<{ id: string }>('/media/uploads', {
      method: 'POST',
      json: { name: 'x.png', size: 9 },
    });
    expect((await pin.fetch(`/media/uploads/${mine.id}`)).status).toBe(200);
    expect((await (await pinIn(hub, 'decks')).fetch(`/media/uploads/${mine.id}`)).status).toBe(404);
  });
});

describe('copies', () => {
  it('a copy keeps its pictures and faces after the source is unshared and deleted, and says nothing of itself', async () => {
    const m = await sendMedia(maria, newPicture(), 'hers.png');
    const d = await make(maria, deckOf('Source', { mediaId: m.id }));
    const file = await hub.store.putBytes(new Uint8Array([1, 2, 3, 4]), {
      ext: 'ttf',
      mime: 'font/ttf',
      dir: 'fonts',
    });
    hub.lib.fonts.upsertFont({
      family: 'Brought',
      weight: 400,
      style: 'normal',
      file,
      source: 'upload',
      scope: d.id,
    } as never);
    const body = () => deckOf('My copy', { mediaId: m.id });
    // not before it is shared, and like a deck that is not there
    expect((await answer(emil, `/presentations?copyOf=${d.id}`, 'POST', deckOf('x'))).status).toBe(404);
    await share(maria, d.id, user(emil), 'view');
    const copy = await make(emil, body(), `?copyOf=${d.id}`);
    expect(access().ownerOf('presentation', copy.id)).toBe(emil.id);
    expect(copy.folderId).toBeUndefined();
    expect((await maria.fetch(`/presentations/${copy.id}`)).status).toBe(404);
    await share(maria, d.id, user(emil), null);
    const works = async () => {
      for (const path of [`/media/${m.id}`, `/files/${m.original.hash}`, `/files/${file.hash}`])
        expect((await emil.fetch(path)).status, path).toBe(200);
      const again = await emil.json<Presentation>(`/presentations/${copy.id}`);
      expect((await answer(emil, `/presentations/${copy.id}`, 'PUT', again)).status).toBe(200);
    };
    await works();
    expect((await answer(maria, `/presentations/${d.id}`, 'DELETE')).status).toBe(204);
    await works();
    // her picture is used by a deck she cannot see: refused, however often she confirms, and not a word of which
    for (const q of ['', '?force=1']) {
      const r = await answer(maria, `/media/${m.id}${q}`, 'DELETE');
      expect(r).toMatchObject({ status: 409, error: { code: 'media_in_use', presentations: [], more: 1 } });
      expect(JSON.stringify(r.error)).not.toContain(copy.id);
      expect(JSON.stringify(r.error)).not.toContain('My copy');
    }
    await works();
  });
});

describe('where a deck and a folder may go', () => {
  const folder = (c: Client, json: Record<string, unknown>) =>
    c.json<{ id: string; rev: number }>('/folders', { method: 'POST', json: { name: 'A folder', ...json } });

  it('only into a folder one may edit; one out of sight is one that is not there', async () => {
    const hers = await folder(maria, {});
    const never = newId();
    const d = await make(emil);
    for (const to of [hers.id, never]) {
      const r = await answer(emil, `/presentations/${d.id}`, 'PUT', { ...d, folderId: to });
      expect(r).toMatchObject({ status: 404, error: { code: 'no_folder' } });
      expect((await answer(emil, '/presentations', 'POST', { ...deckOf('x'), folderId: to })).status).toBe(
        404,
      );
      expect((await answer(emil, '/folders', 'POST', { name: 'x', parentId: to })).status).toBe(404);
    }
    await maria.json(`/folders/${hers.id}/shares`, {
      method: 'PUT',
      json: { with: user(emil), can: 'view' },
    });
    const r = await answer(emil, `/presentations/${d.id}`, 'PUT', { ...d, folderId: hers.id });
    expect(r).toMatchObject({ status: 403, error: { code: 'view_only' } });
  });

  it('a folder never into itself, and only by its owner', async () => {
    const a = await folder(maria, {});
    const b = await folder(maria, { parentId: a.id });
    const c = await folder(maria, { parentId: b.id });
    for (const to of [a.id, b.id, c.id])
      expect(await answer(maria, `/folders/${a.id}`, 'PUT', { name: 'A', parentId: to })).toMatchObject({
        status: 400,
        error: { code: 'into_itself' },
      });
    await maria.json(`/folders/${b.id}/shares`, { method: 'PUT', json: { with: user(emil), can: 'edit' } });
    expect((await answer(emil, `/folders/${b.id}`, 'PUT', { name: 'Renamed', parentId: a.id })).status).toBe(
      200,
    );
    expect((await answer(emil, `/folders/${b.id}`, 'PUT', { name: 'Renamed' })).status).toBe(403);
    expect((await answer(emil, `/folders/${b.id}`, 'DELETE')).status).toBe(403);
  });

  it('a deck of someone else in a deleted folder is theirs still, and nobody else’s', async () => {
    const f = await folder(maria, {});
    await maria.json(`/folders/${f.id}/shares`, { method: 'PUT', json: { with: user(emil), can: 'edit' } });
    const d = await make(emil, { folderId: f.id });
    expect((await maria.fetch(`/presentations/${d.id}`)).status).toBe(200);
    expect((await answer(maria, `/folders/${f.id}`, 'DELETE')).status).toBe(204);
    expect((await emil.fetch(`/presentations/${d.id}`)).status).toBe(200);
    expect((await maria.fetch(`/presentations/${d.id}`)).status).toBe(404);
    // the folder's id is spent: nobody makes a folder that the deck would fall into
    expect((await answer(emil, '/folders', 'POST', { id: f.id, name: 'x' })).status).toBe(409);
    expect((await answer(emil, `/presentations/${d.id}`, 'PUT', { ...d, title: 'E' })).status).toBe(200);
  });

  it('an older version brought back by an editor leaves the deck where its owner put it', async () => {
    const f = await folder(maria, {});
    const d = await make(maria, { folderId: f.id });
    await share(maria, d.id, user(emil), 'edit');
    await maria.json(`/presentations/${d.id}`, {
      method: 'PUT',
      json: { ...d, folderId: undefined, archived: true, title: 'Later' },
    });
    const back = await emil.json<Presentation>(`/presentations/${d.id}/restore/1`, { method: 'POST' });
    expect(back.title).toBe('A deck');
    expect(back.folderId).toBeUndefined();
    expect(back.archived).toBe(true);
  });

  it('a deleted deck’s id is spent, for its owner too while it is in the trash', async () => {
    const d = await make(maria);
    await answer(maria, `/presentations/${d.id}`, 'DELETE');
    const again = { ...deckOf('x'), id: d.id };
    for (const c of [emil, maria])
      expect((await answer(c, '/presentations', 'POST', again)).status).toBe(409);
    const [row] = await maria.json<{ id: string }[]>('/trash');
    await answer(maria, `/trash/${row!.id}`, 'DELETE');
    expect((await answer(emil, '/presentations', 'POST', again)).status).toBe(409);
    expect((await answer(maria, '/presentations', 'POST', again)).status).toBe(201);
  });
});

describe('songs and playlists', () => {
  it('someone with Decks only makes and changes no song, and copies one of Booth’s with its picture', async () => {
    const made = await ben.json<Presentation>('/presentations', {
      method: 'POST',
      json: song('Amazing Grace'),
    });
    expect((await answer(emil, '/presentations', 'POST', song('x'))).status).toBe(403);
    const seen = await emil.json<Presentation>(`/presentations/${made.id}`);
    expect(seen.sections).toEqual(made.sections);
    const snap = await emil.json<LibrarySnapshot>('/library/snapshot');
    expect(snap.access?.presentations[made.id]).toMatchObject({ can: 'view' });
    for (const [method, body] of [
      ['PUT', { ...seen, title: 'Mine' }],
      ['DELETE', undefined],
    ] as const)
      expect((await answer(emil, `/presentations/${made.id}`, method, body)).status).toBe(403);
    const d = await make(emil);
    expect((await answer(emil, `/presentations/${d.id}`, 'PUT', { ...d, kind: 'song' })).status).toBe(403);
    // its slides go into a deck of his own
    const copied = { ...d, sections: made.sections.map((s) => ({ ...s, id: `copy-${s.id}` })) };
    expect((await answer(emil, `/presentations/${d.id}`, 'PUT', copied)).status).toBe(200);
    // and the picture that came with it, though it lies with a person's song and not in the shared media
    const his = signIn(hub, ben.id, 'decks');
    const m = await sendMedia(his, newPicture(), 'behind.png');
    const own = await make(his, deckOf('His song', { mediaId: m.id }));
    expect((await answer(emil, '/presentations', 'POST', deckOf('x', { mediaId: m.id }))).status).toBe(403);
    await share(his, own.id, { kind: 'booth' }, 'edit');
    expect((await answer(emil, '/presentations', 'POST', deckOf('x', { mediaId: m.id }))).status).toBe(403);
    const now = await his.json<Presentation>(`/presentations/${own.id}`);
    expect((await answer(his, `/presentations/${own.id}`, 'PUT', { ...now, kind: 'song' })).status).toBe(200);
    expect((await answer(emil, '/presentations', 'POST', deckOf('x', { mediaId: m.id }))).status).toBe(201);
    expect((await emil.fetch(`/files/${m.original.hash}`)).status).toBe(200);
  });

  it('a song made in Decks by someone with Booth is Booth’s, and a private deck becomes none', async () => {
    const inDecks = signIn(hub, ben.id, 'decks');
    const s = await inDecks.json<Presentation>('/presentations', { method: 'POST', json: song('New') });
    expect(access().ownerOf('presentation', s.id)).toBeUndefined();
    expect(access().inBooth(s.id)).toBe(true);
    const d = await make(inDecks);
    expect((await answer(inDecks, `/presentations/${d.id}`, 'PUT', { ...d, kind: 'song' })).status).toBe(400);
  });

  it('a playlist takes only what Booth has, and says so of a deck one cannot see as of none', async () => {
    const d = await make(maria);
    const own = await make(signIn(hub, ben.id, 'decks'));
    const plan = (...ids: string[]) => ({
      name: 'Plan',
      items: ids.map((presentationId) => ({ id: newId(), kind: 'presentation', presentationId })),
    });
    for (const id of [d.id, newId()]) {
      const r = await answer(ben, '/playlists', 'POST', plan(id));
      expect(r).toMatchObject({ status: 409, error: { code: 'not_shared_with_booth' } });
      expect(JSON.stringify(r.error)).not.toContain(id);
    }
    const r = await answer(ben, '/playlists', 'POST', plan(d.id, own.id));
    expect(r.error).toMatchObject({ code: 'not_shared_with_booth', presentations: [own.id] });
    // his own, once it was Booth's: the check says that he can share it again
    const decks = signIn(hub, ben.id, 'decks');
    await share(decks, own.id, { kind: 'booth' }, 'view');
    const p = await ben.json<{ id: string; items: { id: string }[] }>('/playlists', {
      method: 'POST',
      json: plan(own.id),
    });
    await share(decks, own.id, { kind: 'booth' }, null);
    const itemId = p.items[0]!.id;
    expect(await ben.json(`/playlists/${p.id}/check`)).toEqual({
      missing: [{ itemId, why: 'not_shared', yours: true }],
    });
    const pin = await pinIn(hub, 'booth');
    expect(await pin.json(`/playlists/${p.id}/check`)).toEqual({
      missing: [{ itemId, why: 'not_shared', owner: 'Ben' }],
    });
    await answer(decks, `/presentations/${own.id}`, 'DELETE');
    expect(await pin.json(`/playlists/${p.id}/check`)).toEqual({ missing: [{ itemId, why: 'trash' }] });
  });
});

describe('links', () => {
  const open = async (l: { id: string; secret: string }) => {
    const c = client(hub.url);
    return (await c.fetch(`/shared/${l.id}/open`, { method: 'POST', json: { secret: l.secret } })).status;
  };
  const link = (c: Client, deck: string) =>
    c.json<{ id: string; secret: string }>(`/presentations/${deck}/links`, {
      method: 'POST',
      json: { can: 'view', notes: false, days: 7 },
    });

  it('end when their maker loses the deck, and stay ended', async () => {
    const gone = addPerson(hub, { name: 'Greta' });
    const d = await make(gone);
    const l = await link(gone, d.id);
    expect(await open(l)).toBe(204);
    await share(gone, d.id, user(maria), 'edit');
    hub.lib.access.setOwner('presentation', d.id, maria.id);
    hub.lib.emit([]);
    const ended = await open(l);
    expect(ended).toBe(await open({ id: newId(), secret: l.secret }));
    expect(ended).toBeGreaterThanOrEqual(400);
    hub.lib.access.setOwner('presentation', d.id, gone.id);
    expect(await open(l)).toBe(ended);
  });

  it('end with their maker’s account, and only those without a maker with the edit PIN', async () => {
    const greta = addPerson(hub, { name: 'Greta' });
    const l = await link(greta, (await make(greta)).id);
    const pin = await pinIn(hub, 'decks', EDIT_PIN);
    const pinned = await link(pin, (await make(pin)).id);
    const op = await pinIn(hub, 'booth');
    await op.json('/auth/pins', { method: 'PUT', json: { editPin: '987654' } });
    expect(await open(pinned)).toBeGreaterThanOrEqual(400);
    expect(await open(l)).toBe(204);
    hub.db.prepare(`UPDATE users SET state = 'suspended' WHERE id = ?`).run(greta.id);
    expect(await open(l)).toBeGreaterThanOrEqual(400);
  });
});

describe('shared media', () => {
  it('its owner gives a picture to everyone, and the access log says so without its name', async () => {
    const m = await sendMedia(maria, newPicture(), 'Kirschblüte.png');
    expect((await answer(emil, `/media/${m.id}/share`, 'POST')).status).toBe(404);
    await maria.json(`/media/${m.id}/share`, { method: 'POST' });
    expect(JSON.stringify(await emil.json('/media'))).toContain(m.id);
    expect(access().ownerOf('media', m.id)).toBeUndefined();
    const log = hub.db.prepare(`SELECT * FROM access_log ORDER BY id DESC LIMIT 1`).get();
    expect(JSON.stringify(log)).toContain('shared media');
    expect(JSON.stringify(log)).not.toMatch(new RegExp(`Kirsch|${m.id}`));
    // from now on Booth's and the admins' to change, not hers
    expect((await answer(maria, `/media/${m.id}`, 'DELETE')).status).toBe(403);
  });
});

describe('imports', () => {
  const bytes = async (photo: Buffer) => {
    const z = new JSZip();
    const cm = 360_000;
    const shapes =
      sp({ id: 2, x: 0, y: 0, cx: cm, cy: cm, fill: solid('336699') }) +
      pic({ id: 3, x: 2 * cm, y: 0, cx: 16 * cm, cy: 9 * cm, rId: 'rId2' });
    const parts = buildDeck({
      slides: [{ rels: [imageRel('rId2', 'photo.png')], shapes }],
      media: { 'ppt/media/photo.png': new Uint8Array(photo) },
    });
    for (const [k, v] of parts) z.file(k, v);
    return new Uint8Array(await z.generateAsync({ type: 'uint8array' }));
  };
  const send = async (c: Client, fields: Record<string, string> = {}, photo = makePng(320, 180)) => {
    const fd = new FormData();
    for (const [k, v] of Object.entries(fields)) fd.append(k, v);
    fd.append('file', new Blob([await bytes(photo)]), 'Pflaumenmus.pptx');
    return c.fetch('/import/document', { method: 'POST', body: fd });
  };
  const imported = async (c: Client, fields?: Record<string, string>, photo?: Buffer) => {
    const res = await send(c, fields, photo);
    expect(res.status).toBe(202);
    const job = (await res.json()) as Job;
    const done = await waitJob(hub, job.id);
    expect(done.state, done.error).toBe('done');
    return { job, deck: (done.result as { presentationId: string }).presentationId };
  };

  it('make a deck for whoever imports: a person in Decks, one in Booth, and a PIN', async () => {
    const hers = await imported(maria);
    expect(access().ownerOf('presentation', hers.deck)).toBe(maria.id);
    for (const c of [emil, ben]) expect((await c.fetch(`/presentations/${hers.deck}`)).status).toBe(404);
    const booths = await imported(ben);
    expect(access().church('presentation', booths.deck)).toBe(true);
    expect((await emil.fetch(`/presentations/${booths.deck}`)).status).toBe(404);
    const pins = await imported(await pinIn(hub, 'decks'));
    expect(access().church('presentation', pins.deck)).toBe(true);
    expect((await emil.fetch(`/presentations/${pins.deck}`)).status).toBe(200);
    // the jobs, each to whoever has them
    const jobs = async (c: Client) => (await c.json<Job[]>('/jobs')).map((j) => j.id);
    expect(await jobs(maria)).toContain(hers.job.id);
    expect(await jobs(emil)).not.toContain(hers.job.id);
    expect(await jobs(ben)).not.toContain(hers.job.id);
    // the second import of the same file is not told from the first
    const his = await imported(emil);
    expect(his.deck).not.toBe(hers.deck);
    expect(access().ownerOf('presentation', his.deck)).toBe(emil.id);
  });

  it('a picture in the file is each person’s own, whoever sent the same one before', async () => {
    const pictureOf = (deck: string) => {
      const o = hub.lib.presentations
        .must(deck)
        .sections[0]!.slides[0]!.objects.find((x) => x.type === 'image');
      return (o as { mediaId: string }).mediaId;
    };
    const photo = makePng(320, 180, { seed: 99 });
    const take = async (c: Client) => pictureOf((await imported(c, {}, photo)).deck);
    const hers = await take(maria);
    expect(access().ownerOf('media', hers)).toBe(maria.id);
    // her own is used again; his is a picture of his, which her deleting hers leaves alone
    expect(await take(maria)).toBe(hers);
    const his = await take(emil);
    expect(his).not.toBe(hers);
    expect(access().ownerOf('media', his)).toBe(emil.id);
    expect((await emil.fetch(`/media/${hers}`)).status).toBe(404);
    // what is in the shared list is used by everyone, and stays the church's
    const shared = await take(ben);
    expect(access().church('media', shared)).toBe(true);
    const frida = addPerson(hub, { name: 'Frida' });
    expect(await take(frida)).toBe(shared);
    expect(access().church('media', shared)).toBe(true);
  });

  it('a job left over from before a restart makes its deck for whoever queued it', async () => {
    const dataDir = tempDir();
    let h = await accountsHub({ dataDir });
    const greta = addPerson(h, { name: 'Greta' });
    // the hub stops before it began: a stand-in here, the import after the restart
    h.jobs.register('pptx-native', async () => ({}));
    const fd = new FormData();
    fd.append('file', new Blob([await bytes(makePng(32, 18))]), 'Pflaumenmus.pptx');
    const job = (await (await greta.fetch('/import/document', { method: 'POST', body: fd })).json()) as Job;
    await waitJob(h, job.id);
    h.db.prepare(`UPDATE jobs SET state = 'queued', result = NULL WHERE id = ?`).run(job.id);
    await h.cleanup();
    h = await accountsHub({ dataDir });
    const again = await waitJob(h, job.id);
    expect(again.state, again.error).toBe('done');
    const { presentationId } = again.result as { presentationId: string };
    expect(h.lib.access.ownerOf('presentation', presentationId)).toBe(greta.id);
    await h.cleanup();
  });

  it('a ProPresenter library brings the church’s presentations up to date, not one that is a person’s by now', async () => {
    const save = (p: Presentation) =>
      (
        hub.imports as unknown as {
          savePro7Presentation(p: Presentation, how: string, used: () => undefined): { id: string };
        }
      ).savePro7Presentation(p, 'overwrite', () => undefined);
    const theirs = { ...deckOf('From ProPresenter'), source: { kind: 'pro7' as const } };
    const run = <T>(fn: () => T) => makerScope.run({ owner: null, booth: true, everyone: false }, fn);
    const first = run(() => save(theirs));
    expect(run(() => save({ ...theirs, title: 'Newer' })).id).toBe(first.id);
    access().setOwner('presentation', first.id, maria.id);
    const again = run(() => save({ ...theirs, title: 'Newest' }));
    expect(again.id).not.toBe(first.id);
    expect((await maria.json<Presentation>(`/presentations/${first.id}`)).title).toBe('Newer');
  });

  it('into a folder one may edit, and nothing is kept of one refused', async () => {
    const f = await maria.json<{ id: string }>('/folders', { method: 'POST', json: { name: 'Hers' } });
    expect((await send(emil, { folderId: f.id })).status).toBe(404);
    const { deck } = await imported(maria, { folderId: f.id });
    expect(hub.lib.presentations.must(deck).folderId).toBe(f.id);
  });

  it('a job that failed keeps the reason from the hub’s log', async () => {
    const fd = new FormData();
    fd.append(
      'file',
      new Blob([
        (await new JSZip()
          .file('ppt/presentation.xml', '<x/>')
          .generateAsync({ type: 'uint8array' })) as never,
      ]),
      'Geheim.pptx',
    );
    const res = await maria.fetch('/import/document', { method: 'POST', body: fd });
    const job = await waitJob(hub, ((await res.json()) as Job).id);
    expect(job.state).toBe('failed');
    expect(job.error).toBeTruthy();
    const lines = hub.ring.snapshot().filter((l) => l.includes(job.id));
    expect(lines.length).toBeGreaterThan(0);
    for (const l of lines) expect(l).not.toContain(JSON.stringify(job.error).slice(1, -1));
  });
});

describe('a restore', () => {
  it('ends everything that lets a person in, and keeps the booth computers and the PINs', async () => {
    const h = await accountsHub({ dataDir: tempDir() });
    try {
      const p = addPerson(h, { name: 'Maria' });
      const d = await p.json<Presentation>('/presentations', { method: 'POST', json: deckOf('Private') });
      await p.json(`/presentations/${d.id}/links`, {
        method: 'POST',
        json: { can: 'view', notes: false, days: 7 },
      });
      const now = Date.now();
      const all = h.db;
      const fill = (table: string) => {
        const cols = all.pragma(`table_info(${table})`) as { name: string; type: string; notnull: number }[];
        const v = cols.map((c) => (c.type === 'INTEGER' ? now : c.name === 'user_id' ? p.id : 'x'));
        all.prepare(`INSERT INTO ${table} VALUES (${cols.map(() => '?').join(',')})`).run(v);
      };
      for (const t of ['invitations', 'signin_links', 'pending_joins', 'booth_computers']) fill(t);
      const { file } = await h.backups.run();
      const copy = tempDir();
      cpSync(h.dir, copy, { recursive: true });
      await restoreBackup(copy, file, { print: () => undefined });
      const db = new Database(join(copy, 'ordo.db'), { readonly: true });
      const count = (t: string) => (db.prepare(`SELECT COUNT(*) n FROM ${t}`).get() as { n: number }).n;
      for (const t of [
        'user_sessions',
        'invitations',
        'signin_links',
        'pending_joins',
        'deck_links',
        'link_makers',
      ])
        expect(count(t), t).toBe(0);
      for (const t of ['booth_computers', 'users', 'owners']) expect(count(t), t).toBeGreaterThan(0);
      db.close();
      // and the restored hub knows whose the deck is
      const again = await startHub({ dataDir: copy, accounts: { on: true, adminEmails: [] } });
      expect((await signIn(again, p.id, 'decks').fetch(`/presentations/${d.id}`)).status).toBe(200);
      expect((await addPerson(again, { name: 'Emil' }).fetch(`/presentations/${d.id}`)).status).toBe(404);
      await again.cleanup();
    } finally {
      await h.cleanup();
    }
  });
});
