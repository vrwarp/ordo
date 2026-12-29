/** Songs that wait for their file (design/41 §6). */
import type { MusicPlaylist } from '@ordo/domain';
import { expect, it } from 'vitest';
import { awaitedFiles, fillSongs } from '../src/state/music.ts';

const lists: MusicPlaylist[] = [
  {
    id: 'L',
    name: 'Christmas',
    songs: [
      { id: '1', mediaId: 'pro7-file-1', file: 'Été.mp3' },
      { id: '2', mediaId: 'here' },
      { id: '3', mediaId: 'pro7-file-3', file: 'Joy.m4a' },
      { id: '4', mediaId: 'pro7-file-1', file: 'Été.mp3' },
    ],
  },
];

it('gives a song the sound file of its name, wherever it is in the list', () => {
  expect(awaitedFiles(lists)).toEqual(['Été.mp3', 'Joy.m4a']);
  // As the hub names an upload, and as a Mac writes the accents.
  const out = fillSongs(lists, [
    { id: 'm', name: 'été'.normalize('NFD'), kind: 'audio' },
    { id: 'v', name: 'Joy', kind: 'video' },
  ]);
  expect(out[0]!.songs).toEqual([
    { id: '1', mediaId: 'm' },
    { id: '2', mediaId: 'here' },
    { id: '3', mediaId: 'pro7-file-3', file: 'Joy.m4a' },
    { id: '4', mediaId: 'm' },
  ]);
  expect(awaitedFiles(out)).toEqual(['Joy.m4a']);
});

it('is the same list when nothing fits', () => {
  expect(fillSongs(lists, [])).toBe(lists);
});
