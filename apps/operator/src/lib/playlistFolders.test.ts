import type { Playlist } from '@ordo/domain';
import { describe, expect, it } from 'vitest';
import {
  type FolderNode,
  folderChoices,
  folderPath,
  playlistGroups,
  playlistTree,
} from './playlistFolders.ts';

const TODAY = '2026-12-28';
const pl = (name: string, serviceDate?: string, folderId?: string): Playlist => ({
  id: name,
  rev: 1,
  name,
  items: [],
  ...(serviceDate ? { serviceDate } : {}),
  ...(folderId ? { folderId } : {}),
});
const FOLDERS = [
  { id: 'y', name: '2024' },
  { id: 'e', name: 'Easter', parentId: 'y' },
  { id: 'a', name: 'Archive' },
  { id: 'lost', name: 'Lost', parentId: 'gone' },
];
const LISTS = [
  pl('old', '2024-01-07', 'y'),
  pl('newer', '2024-02-07', 'y'),
  pl('good friday', '2024-03-29', 'e'),
  pl('youth', '2027-01-03', 'a'),
  pl('english', '2027-01-03'),
  pl('ideas'),
  pl('stray', '2024-01-01', 'nowhere'),
];
const show = (n: FolderNode): object => ({
  [`${n.folder.name} ${n.count}`]: [...n.folders.map(show), ...n.playlists.map((p) => p.name)],
});

describe('playlists in folders', () => {
  it('lists the services to come above the tree, wherever they are filed (J6, J8)', () => {
    const t = playlistTree(LISTS, FOLDERS, TODAY);
    expect(t.upcoming.map((p) => p.name)).toEqual(['english', 'youth']);
    expect(t.folders.map(show)).toEqual([
      { '2024 3': [{ 'Easter 1': ['good friday'] }, 'newer', 'old'] },
      { 'Archive 1': [] },
      { 'Lost 0': [] },
    ]);
    expect(t.top.map((p) => p.name)).toEqual(['stray', 'ideas']);
  });

  it('ends where folders are in each other', () => {
    const loop = [
      { id: 'a', name: 'A', parentId: 'b' },
      { id: 'b', name: 'B', parentId: 'a' },
    ];
    expect(folderPath(loop, 'a')).toBe('B / A');
    expect(playlistTree([], loop, TODAY).folders).toEqual([]);
  });

  it('offers a folder every place but itself and what is in it', () => {
    expect(folderChoices(FOLDERS).map((f) => f.path)).toEqual(['2024', '2024 / Easter', 'Archive', 'Lost']);
    expect(folderChoices(FOLDERS, 'y').map((f) => f.path)).toEqual(['Archive', 'Lost']);
  });

  it('has a group for each folder that has something in Live’s menu', () => {
    expect(playlistGroups(LISTS, FOLDERS, TODAY).map((g) => [g.label, g.playlists.length])).toEqual([
      ['Upcoming', 2],
      ['2024', 2],
      ['2024 / Easter', 1],
      ['No folder', 2],
    ]);
  });
});
