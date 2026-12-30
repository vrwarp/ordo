import type { Playlist, PlaylistItem, Presentation } from '@ordo/domain';
import { importPro7 } from '@ordo/importers';
import { expect, it } from 'vitest';
import {
  type Pro7Doc,
  type Pro7Folder,
  type Pro7List,
  proPlaylist,
} from '../../../packages/importers/src/pro7-file.test-util.ts';
import {
  importAgain,
  NOTHING_KEPT,
  withFolder,
  withoutFolder,
} from '../../../packages/local-hub/src/pro7.ts';

/** The browser demo's own importing again and folders (packages/local-hub/src/pro7.ts) do what the hub's do. */

const song = (line: string): Pro7Doc => ({
  id: 'SONG',
  title: 'Amazing Grace',
  sections: { 'Verse 1': [line], Chorus: ['My chains are gone'] },
  arrangements: { Default: ['Verse 1', 'Chorus'] },
});
const talk = (line: string): Pro7Doc => ({ id: 'TALK', title: 'Sermon', sections: { Slides: [line] } });
type Lib = ReturnType<typeof importAgain>;
const EMPTY = { presentations: [] as Presentation[], playlists: [] as Playlist[], kept: NOTHING_KEPT };
async function bring(
  lib: Lib | typeof EMPTY,
  root: (Pro7List | Pro7Folder)[],
  how: 'keep' | 'overwrite' = 'keep',
): Promise<Lib> {
  const { readZip } = await import('@ordo/importers');
  const r = importPro7(await readZip(await proPlaylist(root)));
  return importAgain(lib, lib.kept, r, how, '2026-12-28T00:00:00.000Z');
}
const sunday = (...items: Pro7List['items']): Pro7Folder[] => [
  { id: 'Y', name: '2024', in: [{ id: 'S', name: 'Sunday', items }] },
];

it('leaves alone what did not change, and keeps both or overwrites what did', async () => {
  const one = await bring(EMPTY, sunday(song('Old line'), talk('Old')));
  expect(one.playlists[0]!.folderId).toBe('pro7-folder-y');
  const same = await bring(one, sunday(song('Old line'), talk('Old')), 'overwrite');
  expect(same.again).toMatchObject({ here: 2, overwritten: 0 });
  expect(same.presentations).toEqual(one.presentations);
  expect(same.playlists).toEqual(one.playlists);

  const changed = sunday(song('New line'), talk('New'));
  const kept = await bring(one, changed);
  expect(kept.again).toMatchObject({ arrangements: ['Amazing Grace'], copies: ['Sermon'] });
  expect(kept.presentations.map((p) => p.id)).toEqual(['pro7-song', 'pro7-talk', 'pro7-talk-again-2']);
  expect(kept.presentations[0]!.arrangements).toHaveLength(2);
  expect((await bring(kept, changed)).again).toMatchObject({ here: 2, arrangements: [], copies: [] });

  const over = await bring(one, changed, 'overwrite');
  expect(over.again).toMatchObject({ overwritten: 2 });
  expect(over.before.map((p) => p.rev)).toEqual([1, 1]);
  expect(JSON.stringify(over.presentations)).not.toContain('Old');
});

it('keeps the running background behind imported items, and what was set here when imported again', async () => {
  const keeps = (l: Lib) => l.playlists[0]!.items.map((it) => 'keepBackground' in it && it.keepBackground);
  const one = await bring(EMPTY, sunday(song('Line'), talk('Old')));
  expect(keeps(one)).toEqual([true, true]);
  const { items } = one.playlists[0]!;
  const { keepBackground: _k, ...off } = items[1] as Extract<PlaylistItem, { kind: 'presentation' }>;
  const mine = { ...one, playlists: [{ ...one.playlists[0]!, items: [items[0]!, off] }] };
  expect(keeps(await bring(mine, sunday(song('Line'), talk('Old'))))).toEqual([true, false]);
});

it('files, moves and deletes folders as the hub does', () => {
  const a = { id: 'a', name: 'A' };
  const b = { id: 'b', name: 'B', parentId: 'a' };
  expect(withFolder([a, b], { ...a, parentId: 'b' })).toMatch('into itself');
  expect(withFolder([a], { ...b, parentId: 'gone' })).toMatch('not there');
  const p = { id: 'p', name: 'P', rev: 1, items: [], folderId: 'b' };
  const up = withoutFolder({ presentations: [], playlists: [p], playlistFolders: [a, b] }, 'b');
  expect(up).toEqual({ playlists: [{ ...p, folderId: 'a' }], playlistFolders: [a] });
  expect(withoutFolder({ presentations: [], ...up }, 'a')).toEqual({
    playlists: [{ id: 'p', name: 'P', rev: 1, items: [] }],
    playlistFolders: [],
  });
});
