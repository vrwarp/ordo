/**
 * What a playlist was before (design/28 §17.2 step 4): every save is in its history, whoever made it; an older version
 * goes back without what is gone; and a phone can copy a plan for the next service.
 */
import { newId, type Playlist, type PlaylistItem } from '@ordo/domain';
import type { PlaylistRestoreRes, RevisionInfo } from '@ordo/protocol';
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
