/**
 * Where decks live (design/35): moves into and out of teams, undo, the trash, deleting a team, and people who leave. By
 * the use cases of prd/14.
 */
import type { Presentation } from '@ordo/domain';
import type {
  FileNews,
  LibrarySnapshot,
  MoveEffect,
  MoveRes,
  PlaylistCheckRes,
  SharesRes,
  TrashRow,
} from '@ordo/protocol';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { Trash } from '../src/trash.ts';
import { addPerson, type PersonClient, pinIn, signIn } from './accounts-helpers.ts';
import type { Client } from './helpers.ts';
import { type AnyHub, closeHub, deckOf, libraryOf, MODES, newPicture, sendMedia } from './private-world.ts';

type Folder = { id: string; name: string; parentId?: string };
const DAY = 86_400_000;

describe.each(MODES)('places: %s', (_mode, start) => {
  let h: AnyHub;
  let ruth: PersonClient; // admin
  let ben: PersonClient; // manager of Youth, has Booth
  let omar: PersonClient; // in Youth
  let maria: PersonClient; // not in Youth
  let vic: Client; // the Booth PIN
  let youth: string;

  const make = (c: Client, title: string, o: Record<string, unknown> = {}, place?: string) =>
    c.json<Presentation>(`/presentations${place ? `?place=${place}` : ''}`, {
      method: 'POST',
      json: { ...deckOf(title), ...o },
    });
  const makeFolder = (c: Client, name: string, place?: string, parentId?: string) =>
    c.json<Folder>(`/folders${place ? `?place=${place}` : ''}`, { method: 'POST', json: { name, parentId } });
  const move = (c: Client, id: string, to: object, kind = 'presentations') =>
    c.json<MoveRes>(`/${kind}/${id}/move`, { method: 'POST', json: to });
  const says = async (r: Response) => ({
    status: r.status,
    code: ((await r.json().catch(() => ({}))) as { error?: { code?: string } }).error?.code,
  });
  const tryMove = async (c: Client, id: string, to: object, kind = 'presentations') =>
    says(await c.fetch(`/${kind}/${id}/move`, { method: 'POST', json: to }));
  const level = async (c: Client, id: string, kind: 'presentations' | 'folders' = 'presentations') =>
    (await c.json<LibrarySnapshot>('/library/snapshot')).access?.[kind][id];
  const deck = (c: Client, id: string) => c.json<Presentation>(`/presentations/${id}`);
  const status = async (c: Client, id: string) => (await c.fetch(`/presentations/${id}`)).status;
  const share = (c: Client, id: string, w: object, can: string | null, kind = 'presentations') =>
    c.json<SharesRes>(`/${kind}/${id}/shares`, { method: 'PUT', json: { with: w, can } });
  const remove = async (c: Client, id: string, kind = 'presentations') =>
    (await c.fetch(`/${kind}/${id}`, { method: 'DELETE' })).status;
  const trash = (c: Client) => c.json<TrashRow[]>('/trash');
  const inTrash = async (c: Client, item: string) => (await trash(c)).find((r) => r.item === item);
  const news = (c: Client) => c.json<FileNews[]>('/decks/news');
  /** Whoever makes a team manages it. */
  const team = async (name: string, members: PersonClient[], manager: PersonClient) =>
    (
      await signIn(h, manager.id, 'decks').json<{ id: string }>('/teams', {
        method: 'POST',
        json: { name, members: members.map((m) => m.id) },
      })
    ).id;

  beforeAll(async () => {
    h = await start();
    ruth = addPerson(h, { name: 'Ruth', admin: true, booth: 'run' });
    ben = addPerson(h, { name: 'Ben', booth: 'run' });
    omar = addPerson(h, { name: 'Omar' });
    maria = addPerson(h, { name: 'Maria' });
    vic = await pinIn(h, 'booth');
    youth = await team('Youth', [ben, omar], ben);
  });
  afterAll(() => closeHub(h));

  it('D3 what is made on a team’s page, or in its folder, is the team’s', async () => {
    const d = await make(omar, 'Camp', {}, youth);
    expect(await level(omar, d.id)).toMatchObject({
      can: 'team',
      owner: { id: `team:${youth}`, name: 'Youth' },
    });
    expect(await level(ben, d.id)).toMatchObject({ can: 'own' });
    expect(await status(maria, d.id)).toBe(404);
    expect(await status(vic, d.id)).toBe(404);
    const f = await makeFolder(omar, 'Autumn', youth);
    const inside = await make(ben, 'Games', { folderId: f.id });
    expect(await level(omar, inside.id)).toMatchObject({ can: 'team' });
    // not for a team one is not in, nor for Booth without it
    for (const place of [youth, 'booth'])
      expect(
        (await maria.fetch(`/presentations?place=${place}`, { method: 'POST', json: deckOf('x') })).status,
      ).toBe(403);
    const b = await make(ben, 'Notices', {}, 'booth');
    expect(await level(signIn(h, ben.id, 'decks'), b.id)).toMatchObject({ can: 'team' });
  });

  it('D4 a person moves a deck into their team, and undoes it', async () => {
    const m = await sendMedia(omar, newPicture(), 'tent.png');
    const d = await make(omar, 'Draft', deckOf('Draft', { mediaId: m.id }));
    await share(omar, d.id, { kind: 'user', id: maria.id }, 'view');
    const effect = await omar.json<MoveEffect>(`/presentations/${d.id}/move?place=${youth}`);
    expect(effect).toMatchObject({ owner: { name: 'Youth' }, final: true, gains: ['Youth'] });
    const { undo } = await move(omar, d.id, { place: youth });
    expect(await level(ben, d.id)).toMatchObject({ can: 'own' });
    expect(await level(maria, d.id)).toMatchObject({ can: 'view' });
    expect((await ben.fetch(`/media/${m.id}`)).status).toBe(200);
    // he cannot take it out again, but he can undo; nobody else can
    expect(await tryMove(omar, d.id, { place: 'mine' })).toEqual({ status: 403, code: 'not_owner' });
    expect(await says(await ben.fetch(`/moves/${undo}/undo`, { method: 'POST' }))).toMatchObject({
      code: 'undo_over',
    });
    // slides changed in between stay
    const now = await deck(omar, d.id);
    await ben.json(`/presentations/${d.id}`, { method: 'PUT', json: { ...now, title: 'Draft 2' } });
    expect((await omar.fetch(`/moves/${undo}/undo`, { method: 'POST' })).status).toBe(204);
    expect(await level(omar, d.id)).toMatchObject({ can: 'own', mine: true });
    expect((await deck(omar, d.id)).title).toBe('Draft 2');
    expect(await status(ben, d.id)).toBe(404);
    expect(await level(maria, d.id)).toMatchObject({ can: 'view' });
    expect((await omar.fetch(`/moves/${undo}/undo`, { method: 'POST' })).status).toBe(409);
    expect(await tryMove(maria, d.id, { place: 'mine' })).toMatchObject({ status: 403 });
    expect(await tryMove(omar, d.id, { place: 'booth' })).toMatchObject({ status: 403 });
  });

  it('undo is over once somebody moved it on, or it is in the trash', async () => {
    const f = await makeFolder(ben, 'Later', youth);
    const d = await make(omar, 'A');
    const { undo } = await move(omar, d.id, { place: youth });
    await move(ben, d.id, { folder: f.id });
    expect((await omar.fetch(`/moves/${undo}/undo`, { method: 'POST' })).status).toBe(409);
    const e = await make(omar, 'B');
    const second = await move(omar, e.id, { place: youth });
    await remove(ben, e.id);
    expect((await omar.fetch(`/moves/${second.undo}/undo`, { method: 'POST' })).status).toBe(409);
  });

  it('D5 members sort the team’s folders, D6 only managers take something out', async () => {
    const [a, b] = [await makeFolder(omar, 'A', youth), await makeFolder(ben, 'B', youth)];
    const d = await make(ben, 'Songs', { folderId: a.id });
    expect(await omar.json(`/presentations/${d.id}/move?folder=${b.id}`)).toEqual({ gains: [], loses: [] });
    await move(omar, d.id, { folder: b.id });
    await move(omar, b.id, { folder: a.id }, 'folders');
    expect((await deck(ben, d.id)).folderId).toBe(b.id);
    expect(await tryMove(omar, a.id, { folder: b.id }, 'folders')).toMatchObject({ code: 'into_itself' });
    expect(await tryMove(omar, d.id, { place: 'mine' })).toEqual({ status: 403, code: 'not_owner' });
    expect(await tryMove(omar, a.id, { place: 'mine' }, 'folders')).toMatchObject({ status: 403 });
    // a save says to move it first
    const hers = await makeFolder(ben, 'Mine');
    const p = await deck(ben, d.id);
    const r = await ben.fetch(`/presentations/${d.id}`, { method: 'PUT', json: { ...p, folderId: hers.id } });
    expect(await says(r)).toEqual({ status: 409, code: 'other_place' });
    await move(ben, d.id, { folder: hers.id });
    expect(await level(ben, d.id)).toMatchObject({ mine: true });
    expect(await status(omar, d.id)).toBe(404);
  });

  it('D2 what is lent to a team stays its owner’s: the team edits it, and does not file or delete it', async () => {
    const d = await make(maria, 'Sermon');
    await share(maria, d.id, { kind: 'team', id: youth }, 'edit');
    const f = await makeFolder(ben, 'Sermons', youth);
    expect(await level(ben, d.id)).toMatchObject({ can: 'edit', owner: { name: 'Maria' }, teams: [youth] });
    expect(await tryMove(ben, d.id, { folder: f.id })).toMatchObject({ status: 403 });
    expect(await remove(ben, d.id)).toBe(403);
    // sharing it onwards tells her, and a share of the team's own deck tells its managers
    await share(omar, d.id, { kind: 'booth' }, 'view');
    expect(await news(maria)).toMatchObject([{ id: d.id, about: 'booth', by: 'Omar' }]);
    const own = await make(omar, 'Ours', {}, youth);
    await share(omar, own.id, { kind: 'user', id: maria.id }, 'view');
    expect((await news(ben)).filter((n) => n.id === own.id)).toMatchObject([
      { about: `user:${maria.id}`, by: 'Omar', of: 'Youth' },
    ]);
    expect((await news(omar)).filter((n) => n.id === own.id)).toEqual([]);
    await share(ben, own.id, { kind: 'user', id: maria.id }, null);
    expect((await news(ben)).filter((n) => n.id === own.id)).toEqual([]);
  });

  it('D11 a folder goes with what is the mover’s, others’ decks stay theirs and stay shared', async () => {
    const f = await makeFolder(ben, 'Retreat');
    await share(ben, f.id, { kind: 'user', id: omar.id }, 'edit', 'folders');
    await share(ben, f.id, { kind: 'user', id: maria.id }, 'view', 'folders');
    const his = await make(ben, 'Plan', { folderId: f.id });
    const omars = await make(omar, 'Skits', { folderId: f.id });
    const sub = await makeFolder(ben, 'Old', undefined, f.id);
    const deep = await make(ben, 'Old plan', { folderId: sub.id });
    const effect = await ben.json<MoveEffect>(`/folders/${f.id}/move?place=${youth}`);
    expect(effect).toMatchObject({ others: 1, owner: { name: 'Youth' } });
    expect(effect.final).toBeUndefined();
    const { undo } = await move(ben, f.id, { place: youth }, 'folders');
    for (const id of [his.id, deep.id]) expect(await level(omar, id)).toMatchObject({ can: 'team' });
    expect((await deck(ben, deep.id)).folderId).toBe(sub.id);
    const moved = await deck(omar, omars.id);
    expect(moved.folderId).toBeUndefined();
    expect(await level(omar, omars.id)).toMatchObject({ mine: true });
    expect(await level(maria, omars.id)).toMatchObject({ can: 'view' });
    expect(await level(ben, omars.id)).toMatchObject({ can: 'edit' });
    const n = (await news(omar)).find((x) => x.about === 'place')!;
    expect(n).toMatchObject({ id: omars.id, by: 'Ben', undo: true, left: { place: youth, name: 'Youth' } });
    await ben.fetch(`/moves/${undo}/undo`, { method: 'POST' });
    expect((await deck(omar, omars.id)).folderId).toBe(f.id);
    expect(await level(ben, f.id, 'folders')).toMatchObject({ mine: true });
    expect((await news(omar)).filter((x) => x.about === 'place')).toEqual([]);
    expect(await level(maria, omars.id)).toMatchObject({ can: 'view' });
  });

  it('D7 a deleted folder is restored whole, D9 only a manager deletes for good', async () => {
    const f = await makeFolder(omar, 'Winter', youth);
    const d = await make(omar, 'Snow', { folderId: f.id });
    await share(omar, d.id, { kind: 'user', id: maria.id }, 'view');
    const v2 = await ben.json<Presentation>(`/presentations/${d.id}`, {
      method: 'PUT',
      json: { ...d, title: 'Snow day' },
    });
    expect(await remove(omar, f.id, 'folders')).toBe(204);
    for (const c of [ben, omar, maria]) expect(await status(c, d.id)).toBe(404);
    const row = (await inTrash(ben, f.id))!;
    expect(row).toMatchObject({ kind: 'folder', name: 'Winter', by: 'Omar', placeName: 'Youth', decks: 1 });
    expect(row.purge).toBe(true);
    expect(Date.parse(row.until) - Date.parse(row.at)).toBe(30 * DAY);
    expect((await inTrash(omar, f.id))!.purge).toBeUndefined();
    for (const c of [maria, vic, ruth]) expect(await inTrash(c, f.id)).toBeUndefined();
    expect((await maria.fetch(`/trash/${row.id}/restore`, { method: 'POST' })).status).toBe(404);
    await omar.json(`/trash/${row.id}/restore`, { method: 'POST' });
    expect(await deck(ben, d.id)).toEqual(v2);
    expect(await level(maria, d.id)).toMatchObject({ can: 'view' });
    expect(await inTrash(ben, f.id)).toBeUndefined();
    const revs = await ben.json<unknown[]>(`/presentations/${d.id}/revisions`);
    expect(revs.length).toBeGreaterThan(1);

    await remove(omar, d.id);
    const again = (await inTrash(omar, d.id))!;
    expect((await omar.fetch(`/trash/${again.id}`, { method: 'DELETE' })).status).toBe(403);
    expect((await ben.fetch(`/trash/${again.id}`, { method: 'DELETE' })).status).toBe(204);
    expect(await inTrash(omar, d.id)).toBeUndefined();
    const { lib } = libraryOf(h);
    const left = lib.db.prepare(`SELECT COUNT(*) AS n FROM presentation_revisions WHERE presentation_id = ?`);
    expect(left.get(d.id)).toEqual({ n: 0 });
  });

  it('a deck that a computer without the hub still has comes back out of its deleted folder, for who may restore it', async () => {
    const f = await makeFolder(omar, 'Autumn', youth);
    const [d, other] = [
      await make(omar, 'Harvest', { folderId: f.id }, youth),
      await make(omar, 'Stays', { folderId: f.id }, youth),
    ];
    await remove(omar, f.id, 'folders');
    const { folderId: _f, ...json } = d;
    const back = (c: Client, change: string) =>
      c.fetch('/presentations', { method: 'POST', json, headers: { 'x-ordo-change': change } });
    expect((await back(maria, 'maria-0001')).status).toBe(404);
    expect(await status(omar, d.id)).toBe(404);
    expect((await back(omar, 'omar-00001')).status).toBe(201);
    // Still the team's, with its versions, and the rest of the folder is where it was.
    expect(await status(ben, d.id)).toBe(200);
    expect(await status(maria, d.id)).toBe(404);
    expect((await deck(omar, d.id)).rev).toBe(2);
    expect(await inTrash(omar, f.id)).toMatchObject({ kind: 'folder', decks: 1 });
    expect(await status(omar, other.id)).toBe(404);
  });

  it('a deck whose folder is gone comes back to the top of its place', async () => {
    const f = await makeFolder(omar, 'Gone', youth);
    const d = await make(omar, 'Left', { folderId: f.id });
    await remove(omar, d.id);
    const row = (await inTrash(omar, d.id))!;
    await remove(omar, f.id, 'folders');
    await omar.json(`/trash/${row.id}/restore`, { method: 'POST' });
    expect((await deck(omar, d.id)).folderId).toBeUndefined();
  });

  it('D8 a PIN deletes Booth’s deck that a playlist uses, and restores it from there', async () => {
    const d = await make(vic, 'Announcements');
    const p = await vic.json<{ id: string; items: { id: string }[] }>('/playlists', {
      method: 'POST',
      json: { name: 'Sunday', items: [{ id: 'one', kind: 'presentation', presentationId: d.id }] },
    });
    expect(await remove(vic, d.id)).toBe(204);
    const check = await vic.json<PlaylistCheckRes>(`/playlists/${p.id}/check`);
    const row = (await inTrash(vic, d.id))!;
    expect(row).toMatchObject({ place: 'booth', placeName: 'Booth' });
    expect(row.purge).toBeUndefined();
    expect(check.missing).toEqual([{ itemId: p.items[0]!.id, why: 'trash', restore: row.id }]);
    expect((await vic.fetch(`/trash/${row.id}`, { method: 'DELETE' })).status).toBe(403);
    await vic.json(`/trash/${row.id}/restore`, { method: 'POST' });
    expect((await vic.json<PlaylistCheckRes>(`/playlists/${p.id}/check`)).missing).toEqual([]);
    // only an admin takes it out of Booth
    expect(await tryMove(signIn(h, ben.id, 'decks'), d.id, { place: youth })).toMatchObject({ status: 403 });
    await move(ruth, d.id, { place: 'mine' });
    expect(await status(vic, d.id)).toBe(404);
  });

  it('D1 Booth is a place like a team: what is moved there is edited there, and not taken back', async () => {
    const d = await make(vic, 'Welcome');
    const own = signIn(h, ben.id, 'decks');
    expect(await tryMove(own, d.id, { place: youth })).toMatchObject({ status: 403 });
    const mine = await make(own, 'Mine');
    await move(own, mine.id, { place: 'booth' });
    expect(await level(own, mine.id)).toMatchObject({ can: 'team' });
    expect(await status(vic, mine.id)).toBe(200);
    expect(await tryMove(own, mine.id, { place: 'mine' })).toMatchObject({ status: 403 });
  });

  it('D10 somebody leaves: the team’s decks and their pictures stay, with nothing to hand over', async () => {
    const lea = addPerson(h, { name: 'Lea' });
    const t = await team('Choir', [lea, ben], ben);
    const m = await sendMedia(lea, newPicture(), 'choir.png');
    const d = await make(lea, 'Rehearsal', deckOf('Rehearsal', { mediaId: m.id }), t);
    const gone = await make(lea, 'Private');
    await remove(lea, gone.id);
    expect((await ruth.fetch(`/people/${lea.id}`, { method: 'DELETE' })).status).toBe(204);
    expect(await level(ben, d.id)).toMatchObject({ can: 'own' });
    expect((await ben.fetch(`/media/${m.id}`)).status).toBe(200);
    expect(libraryOf(h).lib.access.ownerOf('media', m.id)).toBe(`team:${t}`);
    expect(
      libraryOf(h).lib.db.prepare(`SELECT COUNT(*) AS n FROM trash WHERE place = ?`).get(lea.id),
    ).toEqual({
      n: 0,
    });
  });

  it('D12 a team is deleted with its decks, and an admin restores it whole', async () => {
    const t = await team('Drama', [maria, omar], maria);
    const f = await makeFolder(maria, 'Plays', t);
    const d = await make(omar, 'Esther', { folderId: f.id });
    const lent = await make(ben, 'Costumes');
    await share(ben, lent.id, { kind: 'team', id: t }, 'edit');
    expect((await omar.fetch(`/teams/${t}`, { method: 'DELETE' })).status).toBe(403);
    expect((await maria.fetch(`/teams/${t}`, { method: 'DELETE' })).status).toBe(204);
    expect(await status(omar, d.id)).toBe(404);
    expect(await inTrash(maria, t)).toBeUndefined();
    const row = (await inTrash(ruth, t))!;
    expect(row).toMatchObject({ kind: 'team', name: 'Drama', by: 'Maria', decks: 1, purge: true });
    await ruth.json(`/trash/${row.id}/restore`, { method: 'POST' });
    expect(await level(omar, d.id)).toMatchObject({ can: 'team', owner: { name: 'Drama' } });
    expect(await level(maria, d.id)).toMatchObject({ can: 'own' });
    expect((await deck(omar, d.id)).folderId).toBe(f.id);
    expect(await level(omar, lent.id)).toMatchObject({ can: 'edit' });

    // or its decks go to another team first
    const u = await team('Theatre', [maria], maria);
    expect((await maria.fetch(`/teams/${t}?to=${youth}`, { method: 'DELETE' })).status).toBe(403);
    expect((await maria.fetch(`/teams/${t}?to=${u}`, { method: 'DELETE' })).status).toBe(204);
    expect(await level(maria, d.id)).toMatchObject({ can: 'own', owner: { name: 'Theatre' } });
    expect((await deck(maria, d.id)).folderId).toBe(f.id);
    expect(await status(omar, d.id)).toBe(404);
  });

  it('the trash empties itself after 30 days, with the pictures nothing else shows', async () => {
    const m = await sendMedia(omar, newPicture(), 'old.png');
    const kept = await sendMedia(omar, newPicture(), 'kept.png');
    const d = await make(omar, 'Old', deckOf('Old', { mediaId: m.id }));
    const e = await make(omar, 'Old 2', deckOf('Old 2', { mediaId: kept.id }));
    await make(omar, 'New', deckOf('New', { mediaId: kept.id }));
    for (const x of [d, e]) await remove(omar, x.id);
    const { lib } = libraryOf(h);
    const [row, row2] = [(await inTrash(omar, d.id))!, (await inTrash(omar, e.id))!];
    if ('base' in h) return; // that hub's trash is another process's
    const t = new Trash({
      ...h,
      live: {
        ...h.live,
        known: () => true,
        mode: () => 'idle',
        locks: () => ({ presentations: new Set(), media: new Set() }),
      },
    } as never);
    lib.db.prepare(`UPDATE trash SET at = ? WHERE id IN (?, ?)`).run(Date.now() - 31 * DAY, row.id, row2.id);
    expect(await t.expire()).toBe(2);
    expect(await inTrash(omar, d.id)).toBeUndefined();
    expect((await omar.fetch(`/media/${m.id}`)).status).toBe(404);
    expect((await omar.fetch(`/media/${kept.id}`)).status).toBe(200);
  });
});
