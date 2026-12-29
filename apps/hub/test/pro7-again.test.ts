import { mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import {
  arrangedSections,
  newId,
  type Playlist,
  type PlaylistItem,
  type Presentation,
  type Slide,
  type TextObject,
} from '@ordo/domain';
import type { Folder, Job, LibrarySnapshot, Pro7Again, TrashRow } from '@ordo/protocol';
import { afterAll, beforeEach, describe, expect, it } from 'vitest';
import {
  type Pro7Doc,
  type Pro7Folder,
  type Pro7List,
  proPlaylist,
} from '../../../packages/importers/src/pro7-file.test-util.ts';
import { makerScope } from '../src/reqctx.ts';
import { ACCOUNTS_ON, addPerson } from './accounts-helpers.ts';
import { type Client, login, OPERATE_PIN, startHub, type TestHub, tempDir } from './helpers.ts';

/*
 * The journeys of design/40 §3 on a hub: ProPresenter files imported again while the library is in use. The names J1 to
 * J14 are the table's.
 */

const GRACE: Pro7Doc = {
  id: 'GRACE',
  title: 'Amazing Grace',
  sections: {
    'Verse 1': ['Amazing grace, how sweet the sound'],
    Chorus: ['My chains are gone'],
    'Verse 2': ['The Lord has promised good to me'],
  },
  arrangements: { Default: ['Verse 1', 'Chorus', 'Verse 2', 'Chorus'] },
};
const SERMON: Pro7Doc = {
  id: 'SERMON',
  title: 'Sermon',
  sections: { Slides: ['Psalm 23', 'The Lord is my shepard'] },
};
const NEW: Pro7Doc = {
  id: 'NEW',
  title: 'Doxology',
  sections: { 'Verse 1': ['Praise God from whom all blessings flow'] },
};
const words = (d: Pro7Doc, from: string, to: string): Pro7Doc =>
  JSON.parse(JSON.stringify(d).replaceAll(from, to));
const FULL = [
  'Amazing grace, how sweet the sound',
  'My chains are gone',
  'The Lord has promised good to me',
  'My chains are gone',
];

let hub: TestHub;
let c: Client;
let dir: string;
const open = async (accounts = false) => {
  await hub?.cleanup();
  hub = await startHub({ dataDir: tempDir(), ...(accounts ? { accounts: ACCOUNTS_ON } : {}) });
  c = await login(hub.url, OPERATE_PIN);
  dir = join(hub.dir, 'import');
  mkdirSync(dir, { recursive: true });
};
beforeEach(() => open());
afterAll(() => hub?.cleanup());

let n = 0;
type Done = Job & { result: { again: Pro7Again } };
async function bring(root: (Pro7List | Pro7Folder)[], existing?: 'keep' | 'overwrite'): Promise<Done> {
  const path = join(dir, `${++n}.proPlaylist`);
  writeFileSync(path, await proPlaylist(root));
  const job = await c.json<Job>('/import/pro7', {
    method: 'POST',
    json: { path, ...(existing ? { existing } : {}) },
  });
  await hub.jobs.idle();
  const done = await c.json<Done>(`/jobs/${job.id}`);
  expect(done.state, done.error).toBe('done');
  expect(done.log.filter((l) => l.includes('[error]'))).toEqual([]);
  return done;
}
const list = (name: string, ...items: Pro7List['items']): Pro7List => ({ id: `PL-${name}`, name, items });
const playlist = (name: string): Playlist => hub.lib.playlists.list().find((p) => p.name === name)!;
const deck = (title: string): Presentation => hub.lib.presentations.list().find((p) => p.title === title)!;
const textOf = (s: Slide) =>
  s.objects.flatMap((o) => (o.type === 'text' ? [(o as TextObject).text] : [])).join(' ');
/** What an item of a playlist puts on the screen, slide by slide. */
function shows(name: string, at = 0): string[] {
  const it = playlist(name).items[at] as Extract<PlaylistItem, { kind: 'presentation' }>;
  return arrangedSections(hub.lib.presentations.must(it.presentationId), it.arrangementId, it.sections)
    .flatMap((s) => s.slides)
    .filter((s) => !it.hiddenSlides?.includes(s.id))
    .map(textOf);
}
const put = <T>(path: string, json: unknown) => c.json<T>(path, { method: 'PUT', json });
/** A playlist made by hand in ordo. */
const made = (name: string, ...items: object[]) =>
  c.json<Playlist>('/playlists', {
    method: 'POST',
    json: { name, items: items.map((it) => ({ id: newId(), ...it })) },
  });

describe('a timer that a slide starts', () => {
  const timed: Pro7Doc = { ...SERMON, timer: { slide: 2, seconds: 2100 } };
  const timer = () => {
    const it = playlist('Sunday').items[0] as Extract<PlaylistItem, { kind: 'presentation' }>;
    const slides = hub.lib.presentations.must(it.presentationId).sections.flatMap((s) => s.slides);
    const { startSlideId, ...rest } = it.stageTimer!;
    return { ...rest, on: textOf(slides.find((s) => s.id === startSlideId)!) };
  };
  it('is the stage timer of the item, and stays on its slide when it is imported again', async () => {
    await bring([list('Sunday', timed)]);
    expect(timer()).toEqual({ lengthMs: 2_100_000, warn: true, on: 'The Lord is my shepard' });
    const { rev } = playlist('Sunday');
    await bring([list('Sunday', timed)]);
    expect(playlist('Sunday').rev).toBe(rev);
    await bring([list('Sunday', words(timed, 'shepard', 'shepherd'))], 'overwrite');
    expect(timer().on).toBe('The Lord is my shepherd');
    // What changed in ProPresenter comes over: longer, and from the first slide.
    await bring([list('Sunday', { ...timed, timer: { slide: 1, seconds: 2400 } })], 'overwrite');
    expect(playlist('Sunday').items[0]).toMatchObject({ stageTimer: { lengthMs: 2_400_000 } });
    expect(playlist('Sunday').items[0]).not.toHaveProperty('stageTimer.startSlideId');
  });
});

describe('J1: an import does not change the playlist for tomorrow', () => {
  it.each(['keep', 'overwrite', undefined] as const)('with %s', async (existing) => {
    await bring([list('January', GRACE)]);
    const song = deck('Amazing Grace');
    const short = { id: newId(), name: 'Short', sectionIds: song.sections.slice(0, 2).map((s) => s.id) };
    await put(`/presentations/${song.id}`, { ...song, arrangements: [...song.arrangements, short] });
    await made(
      'Sunday',
      { kind: 'presentation', presentationId: song.id, arrangementId: song.arrangements[0]!.id },
      { kind: 'presentation', presentationId: song.id, arrangementId: short.id },
      {
        kind: 'presentation',
        presentationId: song.id,
        hiddenSlides: [song.sections[2]!.slides[0]!.id],
      },
    );
    const was = [0, 1, 2].map((i) => shows('Sunday', i));
    expect(was).toEqual([FULL, FULL.slice(0, 2), [FULL[0], FULL[1], FULL[3]]]);

    const next = words(GRACE, 'sweet', 'great');
    await bring([list('February', next)], existing);
    const now = (x: string[]) => (existing === 'overwrite' ? x.map((l) => l.replace('sweet', 'great')) : x);
    expect([0, 1, 2].map((i) => shows('Sunday', i))).toEqual(was.map(now));
    expect(shows('February')).toEqual(FULL.map((l) => l.replace('sweet', 'great')));
    expect(shows('January')).toEqual(now(FULL));
  });
});

it('J2: a song added in ProPresenter comes in, and what was done to the playlist in ordo stays', async () => {
  await bring([list('Sunday', GRACE, SERMON)]);
  const p = playlist('Sunday');
  const [song, sermon] = p.items as [PlaylistItem, PlaylistItem];
  const hide = { hiddenSlides: [deck('Sermon').sections[0]!.slides[0]!.id] };
  const timer = { id: newId(), kind: 'timer', timer: { kind: 'elapsed' } };
  await put(`/playlists/${p.id}`, {
    ...p,
    serviceTime: '09:30',
    items: [timer, { ...song, keepBackground: true }, { ...sermon, ...hide }],
  });
  await bring([list('Sunday', GRACE, NEW, SERMON)]);
  const now = playlist('Sunday');
  expect(now).toMatchObject({ id: p.id, serviceTime: '09:30' });
  expect(now.items.map((i) => i.kind)).toEqual(['timer', ...Array(3).fill('presentation')]);
  expect(now.items[1]).toMatchObject({ id: song.id, keepBackground: true });
  expect(shows('Sunday', 2)).toEqual(NEW.sections['Verse 1']);
  expect(shows('Sunday', 3)).toEqual(['The Lord is my shepard']);
});

it.each(['keep', 'overwrite'] as const)('J3: what only ordo changed is left alone (%s)', async (how) => {
  await bring([list('Sunday', SERMON)]);
  const was = deck('Sermon');
  const { rev } = await put<Presentation>(
    `/presentations/${was.id}`,
    JSON.parse(JSON.stringify(was).replaceAll('shepard', 'shepherd')),
  );
  const { again } = (await bring([list('Sunday', NEW, SERMON)], how)).result;
  expect(again).toMatchObject({ here: 1, overwritten: 0, copies: [] });
  expect(shows('Sunday', 1)).toEqual(['Psalm 23', 'The Lord is my shepherd']);
  expect(hub.lib.presentations.rev(was.id)).toBe(rev);
});

it('J4: Keep both adds a fixed typo to the imported playlist, and Overwrite then fixes it everywhere', async () => {
  const typo = words(GRACE, 'Amazing grace', 'Amazing grase');
  await bring([list('January', typo), list('February', typo)]);
  const fixed = [list('March', GRACE, words(SERMON, 'shepard', 'shepherd'))];
  await bring([list('Old', SERMON)]);
  const kept = await bring(fixed);
  expect(kept.result.again).toMatchObject({ arrangements: ['Amazing Grace'], copies: ['Sermon'] });
  expect(shows('January')[0]).toContain('grase');
  expect(shows('March')).toEqual(FULL);
  expect(shows('March', 1)[1]).toBe('The Lord is my shepherd');
  expect(shows('Old')[1]).toBe('The Lord is my shepard');
  const over = await bring(fixed, 'overwrite');
  expect(over.result.again).toMatchObject({ overwritten: 2 });
  for (const p of ['January', 'February', 'March']) expect(shows(p)).toEqual(FULL);
  expect([shows('Old')[1], shows('March', 1)[1]]).toEqual(Array(2).fill('The Lord is my shepherd'));
  expect(deck('Amazing Grace').sections).toHaveLength(3);
});

describe.each([false, true])('J5: the trash gives back what was deleted (accounts: %s)', (accounts) => {
  beforeEach(() => open(accounts));
  const back = async () => {
    const [row] = await c.json<TrashRow[]>('/trash');
    return c.json<{ item: string }>(`/trash/${row!.id}/restore`, { method: 'POST' });
  };

  it('a translated song, after the import brought the plain one', async () => {
    await bring([list('Sunday', GRACE)]);
    const was = deck('Amazing Grace');
    await put(`/presentations/${was.id}`, { ...was, title: 'Amazing Grace 奇異恩典' });
    expect((await c.fetch(`/presentations/${was.id}`, { method: 'DELETE' })).status).toBe(204);
    await bring([list('Sunday', GRACE)]);
    const plain = deck('Amazing Grace');
    expect(plain.id).not.toBe(was.id);
    expect(shows('Sunday')).toEqual(FULL);
    // The import after it finds the plain one again.
    expect((await bring([list('Sunday', GRACE)])).result.again.here).toBe(1);
    expect((await back()).item).toBe(was.id);
    expect(hub.lib.presentations.must(was.id).title).toBe('Amazing Grace 奇異恩典');
    expect(hub.lib.presentations.list()).toHaveLength(2);
    expect(await c.json('/trash')).toEqual([]);
  });

  it('is not given an id again by anyone', async () => {
    await bring([list('Sunday', GRACE)]);
    const was = deck('Amazing Grace');
    await c.fetch(`/presentations/${was.id}`, { method: 'DELETE' });
    expect((await c.fetch('/presentations', { method: 'POST', json: was })).status).toBe(409);
  });

  it('comes back beside another that has its id, whatever it is', async () => {
    await bring([{ id: 'F', name: '2024', in: [list('Sunday', GRACE)] }]);
    const song = deck('Amazing Grace');
    const p = playlist('Sunday');
    for (const [path, id] of [
      ['presentations', song.id],
      ['playlists', p.id],
    ])
      expect((await c.fetch(`/${path}/${id}`, { method: 'DELETE' })).status).toBe(204);
    // Nothing takes an id that is in the trash any more; a library from before that may hold one.
    makerScope.run({ owner: null, booth: true, everyone: true }, () => {
      hub.lib.savePresentation({ ...song, title: 'Another' }, { create: true });
      hub.lib.playlists.insert({ ...p, name: 'Another' });
    });
    const [one, two] = [await back(), await back()];
    expect(new Set([one.item, two.item, song.id, p.id]).size).toBe(4);
    expect(
      hub.lib.presentations
        .list()
        .map((x) => x.title)
        .sort(),
    ).toEqual(['Amazing Grace (restored)', 'Another']);
    expect(
      hub.lib.playlists
        .list()
        .map((x) => x.name)
        .sort(),
    ).toEqual(['Another', 'Sunday (restored)']);
  });
});

it('J10: two versions of a song on purpose, each in its own playlist', async () => {
  const youth: Pro7Doc = { ...GRACE, arrangements: { Youth: ['Chorus', 'Verse 1', 'Chorus'] } };
  await bring([list('English', GRACE)]);
  await bring([list('Youth', youth)]);
  await bring([list('English', GRACE)]);
  const { again } = (await bring([list('Youth', youth)])).result;
  expect(again).toMatchObject({ here: 1, arrangements: [] });
  expect(shows('English')).toEqual(FULL);
  expect(shows('Youth')).toEqual([FULL[1], FULL[0], FULL[1]]);
  expect(deck('Amazing Grace').arrangements).toHaveLength(2);
});

it('goes on after a crash between the songs and the playlists', async () => {
  await bring([list('January', GRACE)]);
  const next = words(GRACE, 'sweet', 'great');
  const path = join(dir, 'crash.proPlaylist');
  writeFileSync(path, await proPlaylist([list('February', next)]));
  const song = deck('Amazing Grace');
  await bring([list('Other', next)]);
  const done = { media: {}, presentations: { [song.id]: song.id }, playlists: {} };
  hub.jobs.enqueue('pro7-import', { path, name: 'crash', done }, 'light');
  await hub.jobs.idle();
  expect(shows('February')).toEqual(FULL.map((l) => l.replace('sweet', 'great')));
});

it('refuses a choice it does not know', async () => {
  const json = { path: '/x', existing: 'both' };
  expect((await c.fetch('/import/pro7', { method: 'POST', json })).status).toBe(400);
});

describe('the folders of playlists', () => {
  const year = (...more: Pro7List[]): Pro7Folder[] => [
    {
      id: 'Y24',
      name: '2024',
      in: [{ id: 'EASTER', name: 'Easter', in: [list('20240331', GRACE)] }, list('20240107', GRACE), ...more],
    },
  ];
  const tree = () => {
    const folders = hub.lib.playlistFolders.list();
    const path = (id?: string): string => {
      const f = folders.find((x) => x.id === id);
      return f ? `${path(f.parentId)}${f.name}/` : '';
    };
    return hub.lib.playlists
      .list()
      .map((p) => `${path(p.folderId)}${p.name}`)
      .sort();
  };
  const folder = (name: string, parentId?: string) =>
    c.json<Folder>('/playlist-folders', {
      method: 'POST',
      json: { name, ...(parentId ? { parentId } : {}) },
    });
  const move = (p: string, folderId: string | null) =>
    c.fetch(`/playlists/${p}/folder`, { method: 'PUT', json: { folderId } });

  it('come with an import, which leaves what was filed in ordo where it is', async () => {
    await bring(year());
    expect(tree()).toEqual(['2024/20240107', '2024/Easter/20240331']);
    const ours = await folder('Ours');
    const p = playlist('20240107');
    expect((await move(p.id, ours.id)).status).toBe(200);
    const y = hub.lib.playlistFolders.must('pro7-folder-y24');
    await put(`/playlist-folders/${y.id}`, { ...y, name: 'Last year' });
    await bring(year(list('20240114', NEW)));
    expect(tree()).toEqual(['Last year/20240114', 'Last year/Easter/20240331', 'Ours/20240107']);
    expect(hub.lib.playlists.rev(p.id)).toBe(1);
  });

  it('move their contents up when they are deleted', async () => {
    await bring(year());
    expect((await c.fetch('/playlist-folders/pro7-folder-y24', { method: 'DELETE' })).status).toBe(204);
    expect(tree()).toEqual(['20240107', 'Easter/20240331']);
    await bring(year());
    expect(tree()).toEqual(['20240107', 'Easter/20240331']);
  });

  it('never go into themselves, and not without end', async () => {
    const a = await folder('A');
    const b = await folder('B', a.id);
    for (const to of [a.id, b.id])
      expect(
        (await c.fetch(`/playlist-folders/${a.id}`, { method: 'PUT', json: { ...a, parentId: to } })).status,
      ).toBe(409);
    let last = b.id;
    for (let i = 3; i <= 32; i++) last = (await folder(`${i}`, last)).id;
    const deep = { method: 'POST', json: { name: '33', parentId: last } };
    expect((await c.fetch('/playlist-folders', deep)).status).toBe(400);
    const none = { method: 'POST', json: { name: 'x', parentId: 'gone' } };
    expect((await c.fetch('/playlist-folders', none)).status).toBe(404);
    const top = await folder('Top');
    expect(
      (await c.fetch(`/playlist-folders/${a.id}`, { method: 'PUT', json: { ...a, parentId: top.id } }))
        .status,
    ).toBe(400);
  });

  it('are kept beside a playlist: a save, an older page and a version restored do not move it', async () => {
    const a = await folder('A');
    const p = await made('Sunday');
    await move(p.id, a.id);
    const { folderId: _f, ...old } = await c.json<Playlist>(`/playlists/${p.id}`);
    expect((await put<Playlist>(`/playlists/${p.id}`, { ...old, name: 'Easter' })).folderId).toBe(a.id);
    const json = hub.db.prepare(`SELECT json FROM playlists WHERE id = ?`).get(p.id) as { json: string };
    expect(json.json).not.toContain('folderId');
    await move(p.id, null);
    const r = await c.json<{ playlist: Playlist }>(`/playlists/${p.id}/restore/1`, { method: 'POST' });
    expect(r.playlist).toMatchObject({ name: 'Sunday' });
    expect(r.playlist.folderId).toBeUndefined();
    // J7: a copy is for another day, not of that year.
    await move(p.id, a.id);
    const copy = { method: 'POST', json: { name: 'Copy', serviceDate: '2027-03-28' } };
    expect((await c.json<Playlist>(`/playlists/${p.id}/copy`, copy)).folderId).toBeUndefined();
  });

  it('get back what was in the trash, or the top does when they are gone', async () => {
    const a = await folder('A');
    const p = await made('Sunday');
    for (const there of [true, false]) {
      await move(p.id, a.id);
      await c.fetch(`/playlists/${p.id}`, { method: 'DELETE' });
      if (!there) await c.fetch(`/playlist-folders/${a.id}`, { method: 'DELETE' });
      const [row] = await c.json<TrashRow[]>('/trash');
      await c.fetch(`/trash/${row!.id}/restore`, { method: 'POST' });
      expect(hub.lib.playlists.must(p.id).folderId).toBe(there ? a.id : undefined);
    }
  });

  it('are told to open pages, and are in the changes since', async () => {
    const { seq } = await c.json<LibrarySnapshot>('/library/snapshot');
    const a = await folder('A');
    const r = await c.json<{ changes: { kind: string; id: string }[] }>(`/library/snapshot?since=${seq}`);
    expect(r.changes).toMatchObject([{ kind: 'playlistFolder', id: a.id }]);
    expect((await c.json<LibrarySnapshot>('/library/snapshot')).playlistFolders).toHaveLength(1);
  });

  it('J12: are Booth’s: who has only Decks is sent nothing of them', async () => {
    await open(true);
    const maria = addPerson(hub, { name: 'Maria' });
    const tom = addPerson(hub, { name: 'Tom', booth: 'run', app: 'booth' });
    const { seq } = await maria.json<LibrarySnapshot>('/library/snapshot');
    await folder('2024');
    expect(await maria.json<object>('/library/snapshot')).not.toHaveProperty('playlistFolders');
    expect(await maria.json(`/library/snapshot?since=${seq}`)).toMatchObject({ changes: [] });
    for (const [method, path] of [
      ['GET', '/playlist-folders'],
      ['POST', '/playlist-folders'],
    ])
      expect(
        (await maria.fetch(path!, { method, ...(method === 'POST' ? { json: { name: 'x' } } : {}) })).status,
      ).toBe(403);
    expect((await tom.json<LibrarySnapshot>('/library/snapshot')).playlistFolders).toHaveLength(1);
  });
});
