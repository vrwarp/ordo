/**
 * What a playlist was before (design/28 §17.2 step 4): every save is in its history, whoever made it; an older version
 * goes back without what is gone; and a phone can copy a plan for the next service.
 */
import { newId, type Playlist, type PlaylistItem } from '@ordo/domain';
import type { Folder, PlaylistRestoreRes, RevisionInfo } from '@ordo/protocol';
import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import { accountsHub, addPerson, type PersonClient, signIn } from './accounts-helpers.ts';
import type { Client, TestHub } from './helpers.ts';
import { deckOf } from './private-world.ts';

let hub: TestHub;
let maria: PersonClient;
let phone: Client;
let tom: PersonClient;
beforeAll(async () => {
  hub = await accountsHub();
  maria = addPerson(hub, { name: 'Maria', booth: 'prepare' });
  phone = signIn(hub, maria.id, 'booth', 'light');
  tom = addPerson(hub, { name: 'Tom', booth: 'run' });
});
afterAll(async () => {
  await hub.cleanup();
});
afterEach(() => void vi.useRealTimers());

const song = async (title: string) => {
  const p = await tom.json<{ id: string }>('/presentations', {
    method: 'POST',
    json: { ...deckOf(title), kind: 'song' },
  });
  return { id: newId(), kind: 'presentation', presentationId: p.id } satisfies PlaylistItem;
};
const plan = (items: PlaylistItem[], more: object = {}) =>
  tom.json<Playlist>('/playlists', { method: 'POST', json: { name: 'Sunday', items, ...more } });
const save = (c: Client, p: Playlist) => c.json<Playlist>(`/playlists/${p.id}`, { method: 'PUT', json: p });
const versions = (c: Client, id: string) => c.json<RevisionInfo[]>(`/playlists/${id}/revisions`);
const restore = (c: Client, id: string, rev: number) =>
  c.fetch(`/playlists/${id}/restore/${rev}`, { method: 'POST' });
const later = (ms: number) => vi.setSystemTime(Date.now() + ms);

describe('the versions of a playlist', () => {
  it('are one for a person who changes several things at once, and another for the next', async () => {
    vi.useFakeTimers({ toFake: ['Date'] });
    const p = await plan([await song('One')]);
    let cur = await save(phone, { ...p, name: 'Sunday 1' });
    cur = await save(phone, { ...cur, name: 'Sunday 2' });
    later(3 * 60_000);
    cur = await save(phone, { ...cur, name: 'Sunday 3' });
    await save(tom, { ...cur, name: 'Sunday 4' });
    const list = await versions(phone, p.id);
    expect(list.map((r) => [r.rev, r.title, r.savedBy])).toEqual([
      [5, 'Sunday 4', 'Tom'],
      [4, 'Sunday 3', 'Maria, phone'],
      [3, 'Sunday 2', 'Maria, phone'],
      [1, 'Sunday', 'Tom'],
    ]);
    expect((await phone.json<Playlist>(`/playlists/${p.id}/revisions/3`)).name).toBe('Sunday 2');
    expect((await phone.fetch(`/playlists/${p.id}/revisions/2`)).status).toBe(404);
  });

  it('begin with what was there before the hub kept any', async () => {
    const p = await plan([await song('Two')]);
    hub.lib.db.prepare(`DELETE FROM playlist_revisions WHERE playlist_id = ?`).run(p.id);
    expect(await versions(tom, p.id)).toEqual([]);
    await save(tom, { ...p, name: 'Changed' });
    expect((await versions(tom, p.id)).map((r) => [r.rev, r.title, r.savedBy])).toEqual([
      [2, 'Changed', 'Tom'],
      [1, 'Sunday', undefined],
    ]);
  });

  it('go with the playlist', async () => {
    const p = await plan([], { serviceTime: '09:00' });
    expect((await tom.fetch(`/playlists/${p.id}`, { method: 'DELETE' })).status).toBe(204);
    for (const table of ['playlist_revisions', 'playlist_times'])
      expect(hub.lib.db.prepare(`SELECT 1 FROM ${table} WHERE playlist_id = ?`).get(p.id)).toBeUndefined();
  });
});

describe('an older version', () => {
  it('goes back as the newest one, without a song that is gone', async () => {
    const [a, b] = [await song('Stays'), await song('Goes')];
    const p = await plan([a, b]);
    const cur = await save(tom, { ...p, items: [] });
    await tom.fetch(`/presentations/${b.presentationId}`, { method: 'DELETE' });
    const r = await restore(phone, p.id, 1);
    expect(r.status).toBe(200);
    const res = (await r.json()) as PlaylistRestoreRes;
    expect(res.leftOut).toBe(1);
    expect(res.playlist.items).toEqual([a]);
    expect(res.playlist.rev).toBe(cur.rev + 1);
    await save(phone, { ...res.playlist, name: 'And changed' });
    // Each is a version of its own, however soon one follows the other: what was put back can be taken back.
    expect((await versions(tom, p.id)).map((v) => v.rev)).toEqual([4, 3, 2, 1]);
  });

  it('stays on computers when it changes what a phone may not', async () => {
    const timer: PlaylistItem = { id: newId(), kind: 'timer', timer: { kind: 'elapsed' } };
    const p = await plan([timer]);
    await save(tom, { ...p, items: [] });
    expect((await restore(phone, p.id, 1)).status).toBe(403);
    expect((await restore(tom, p.id, 1)).status).toBe(200);
  });
});

describe('a playlist from ProPresenter', () => {
  const put = (p: Playlist): Playlist =>
    hub.lib.playlists.must(
      (
        hub.imports as unknown as { savePro7Playlist(p: Playlist, f: Map<string, Folder>): { id: string } }
      ).savePro7Playlist(p, new Map()).id,
    );
  let n = 0;
  const theirs = (more: Partial<Playlist> = {}): Playlist => ({
    id: `pro7-playlist-${++n}`,
    rev: 1,
    name: '20240107',
    serviceDate: '2024-01-07',
    items: [{ id: 'pro7-item-1', kind: 'header', title: 'Worship' }],
    ...more,
  });
  const copies = (p: Playlist) => hub.lib.playlists.list().filter((x) => x.id.startsWith(p.id));

  it('is brought up to date by the next import, with the date and time a person set', async () => {
    const p = theirs();
    const first = put(p);
    expect(first.id).toBe(p.id);
    await save(tom, { ...first, serviceDate: '2024-01-08', serviceTime: '09:30' });
    const again = put({ ...p, name: '20240107 Joint', items: [...p.items] });
    expect(again).toMatchObject({
      id: p.id,
      rev: 3,
      name: '20240107 Joint',
      serviceDate: '2024-01-08',
      serviceTime: '09:30',
      items: p.items,
    });
    expect(hub.lib.playlists.must(p.id).serviceTime).toBe('09:30');
    expect(copies(p)).toHaveLength(1);
    // What the person had made of it can be had back.
    expect((await versions(tom, p.id)).map((v) => [v.rev, v.savedBy])).toEqual([
      [3, 'pro7-import'],
      [2, 'Tom'],
      [1, 'pro7-import'],
    ]);
    expect((await restore(tom, p.id, 2)).status).toBe(200);
    // Its first version was let go of since: it is the import's all the same.
    hub.lib.db.prepare(`DELETE FROM playlist_revisions WHERE playlist_id = ? AND rev = 1`).run(p.id);
    expect(put(p).id).toBe(p.id);
  });

  it('gets the date of its name when it had none', () => {
    const { serviceDate: _, ...undated } = theirs();
    put(undated);
    expect(put({ ...undated, serviceDate: '2024-01-07' }).serviceDate).toBe('2024-01-07');
  });

  it('leaves the deleted one in the trash, and makes one more only once', async () => {
    const p = theirs();
    await save(tom, { ...put(p), name: 'Ours' });
    expect((await tom.fetch(`/playlists/${p.id}`, { method: 'DELETE' })).status).toBe(204);
    const next = put(p);
    expect(next.id).toBe(`${p.id}-again-2`);
    expect(put(p)).toMatchObject({ id: next.id, rev: 1 });
    const entry = hub.db.prepare(`SELECT entry FROM trash_items WHERE id = ?`).get(p.id) as { entry: string };
    // That one is deleted too, and both can come back.
    expect((await tom.fetch(`/playlists/${next.id}`, { method: 'DELETE' })).status).toBe(204);
    expect(put(p).id).toBe(`${p.id}-again-3`);
    expect((await tom.fetch(`/trash/${entry.entry}/restore`, { method: 'POST' })).status).toBe(200);
    expect(hub.lib.playlists.must(p.id).name).toBe('Ours');
    expect(put(p).id).toBe(p.id);
  });

  it('goes on with the copy it made when the trash is emptied', async () => {
    const p = theirs();
    put(p);
    await tom.fetch(`/playlists/${p.id}`, { method: 'DELETE' });
    const next = put(p);
    hub.db.prepare(`DELETE FROM trash_items WHERE id = ?`).run(p.id);
    expect(put(p).id).toBe(next.id);
    expect(copies(p)).toHaveLength(1);
  });

  it('is not written over one that somebody made with its id', async () => {
    const p = theirs();
    await plan([], { id: p.id });
    expect(put(p).id).toBe(`${p.id}-again-2`);
    expect(put(p)).toMatchObject({ id: `${p.id}-again-2`, rev: 1 });
    expect(hub.lib.playlists.must(p.id)).toMatchObject({ name: 'Sunday', rev: 1, items: [] });
  });
});

describe('the time of a service', () => {
  it('is kept beside the playlist, where an older hub does not trip over it', async () => {
    const p = await plan([], { serviceDate: '2027-01-03', serviceTime: '09:30' });
    expect(p.serviceTime).toBe('09:30');
    const raw = () =>
      (hub.lib.db.prepare(`SELECT json FROM playlists WHERE id = ?`).get(p.id) as { json: string }).json;
    expect(raw()).not.toContain('serviceTime');
    expect((await tom.json<Playlist>(`/playlists/${p.id}`)).serviceTime).toBe('09:30');
    const { serviceTime: _t, ...rest } = p;
    expect((await save(tom, rest)).serviceTime).toBeUndefined();
    expect((await tom.json<Playlist>(`/playlists/${p.id}`)).serviceTime).toBeUndefined();
    const r = await tom.fetch(`/playlists/${p.id}`, {
      method: 'PUT',
      json: { ...rest, rev: 2, serviceTime: '25:00' },
    });
    expect(r.status).toBe(400);
  });
});

it('a phone copies a plan with its timers for another day', async () => {
  const items: PlaylistItem[] = [
    { ...(await song('Copied')), hiddenSlides: ['s1'] },
    { id: newId(), kind: 'timer', timer: { kind: 'elapsed' } },
  ];
  const p = await plan(items);
  const r = await phone.fetch(`/playlists/${p.id}/copy`, {
    method: 'POST',
    json: { name: 'Next Sunday', serviceDate: '2027-01-10' },
  });
  expect(r.status).toBe(201);
  const c = (await r.json()) as Playlist;
  expect(c).toMatchObject({ name: 'Next Sunday', serviceDate: '2027-01-10', rev: 1 });
  expect(c.items.map((i) => i.kind)).toEqual(['presentation', 'timer']);
  expect(c.items[0]).not.toHaveProperty('hiddenSlides');
  expect((await phone.json<Playlist>(`/playlists/${c.id}`)).items).toEqual(c.items);
});

describe('a playlist from before sections and triggers (design/47)', () => {
  it('is read without its action rows, also as an older version, and keeps its place and time', async () => {
    const p = await plan([await song('Kept')], { serviceTime: '09:30' });
    const { db } = hub.lib;
    const old = (json: string) => {
      const was = JSON.parse(json) as Playlist;
      return JSON.stringify({
        ...was,
        items: [{ id: 'act', kind: 'action', action: 'clearAll' }, ...was.items],
      });
    };
    for (const [table, key] of [
      ['playlists', 'id'],
      ['playlist_revisions', 'playlist_id'],
    ] as const) {
      const r = db.prepare(`SELECT json FROM ${table} WHERE ${key} = ?`).get(p.id) as { json: string };
      db.prepare(`UPDATE ${table} SET json = ? WHERE ${key} = ?`).run(old(r.json), p.id);
    }
    const now = await tom.json<Playlist>(`/playlists/${p.id}`);
    expect(now.items).toEqual(p.items);
    expect(now.serviceTime).toBe('09:30');
    await save(tom, { ...now, name: 'Sunday again' });
    const back = await restore(tom, p.id, p.rev);
    expect(back.status).toBe(200);
    expect((await tom.json<Playlist>(`/playlists/${p.id}`)).items).toEqual(p.items);
  });
});
