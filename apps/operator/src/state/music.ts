import { type Media, type MusicPlaylist, newId } from '@ordo/domain';
import { freeName } from '../lib/copyName.ts';
import { loadLibrary, saveSettings, settings, takeSettings } from './library.ts';
import { errorText, toast } from './toasts.ts';

/*
 * The church's music playlists (design/41), saved as they are changed: there is no Save to forget on a Sunday. The hub
 * merges by id, so two people at two computers keep each other's songs.
 */

let queue: Promise<void> = Promise.resolve();
let waiting = 0;
let shown: MusicPlaylist[] = [];

export const musicPlaylists = (): MusicPlaylist[] => settings().music ?? [];

/** Shows the change at once and saves it, after those before it. */
export function changeMusic(change: (lists: MusicPlaylist[]) => MusicPlaylist[]): Promise<void> {
  const base = musicPlaylists();
  const next = change(base);
  if (next === base) return queue;
  shown = next;
  takeSettings('music', next);
  waiting++;
  queue = queue.then(async () => {
    let failed = false;
    try {
      await saveSettings('music', next, base);
    } catch (e) {
      failed = true;
      toast(`The music playlist was not saved: ${errorText(e)}`, 'error');
    }
    waiting--;
    // The hub's answer is without what was changed since.
    if (waiting) takeSettings('music', shown);
    else if (failed) loadLibrary();
  });
  return queue;
}

export const changeMusicPlaylist = (id: string, change: (l: MusicPlaylist) => MusicPlaylist): Promise<void> =>
  changeMusic((lists) => lists.map((l) => (l.id === id ? change(l) : l)));

/** Names of files as people have them: without the ending, whatever the case. */
const fileKey = (name: string): string =>
  name
    .normalize('NFC')
    .replace(/\.[A-Za-z0-9]{1,8}$/, '')
    .trim()
    .toLowerCase();

/** The songs that wait for a file which is one of `media` by its name, with that file. */
export function fillSongs(
  lists: MusicPlaylist[],
  media: readonly Pick<Media, 'id' | 'name' | 'kind'>[],
): MusicPlaylist[] {
  const files = new Map(media.filter((m) => m.kind === 'audio').map((m) => [fileKey(m.name), m.id]));
  let any = false;
  const out = lists.map((l) => ({
    ...l,
    songs: l.songs.map((s) => {
      const mediaId = s.file && files.get(fileKey(s.file));
      if (!mediaId) return s;
      any = true;
      return { id: s.id, mediaId };
    }),
  }));
  return any ? out : lists;
}

/** The files the songs of these lists wait for, each once. */
export const awaitedFiles = (lists: readonly MusicPlaylist[]): string[] => [
  ...new Set(lists.flatMap((l) => l.songs.flatMap((s) => s.file ?? []))),
];

const named = (name: string, lists: readonly MusicPlaylist[]) =>
  freeName(
    name,
    lists.map((l) => ({ title: l.name })),
  );

export function newMusicPlaylist(): string {
  const id = newId();
  void changeMusic((lists) => [...lists, { id, name: named('New music playlist', lists), songs: [] }]);
  return id;
}

export function duplicateMusicPlaylist(of: MusicPlaylist): string {
  const id = newId();
  void changeMusic((lists) => {
    const at = lists.findIndex((l) => l.id === of.id) + 1;
    const songs = of.songs.map((s) => ({ ...s, id: newId() }));
    return lists.toSpliced(at || lists.length, 0, {
      ...of,
      id,
      name: named(`${of.name} (copy)`.slice(0, 190), lists),
      songs,
    });
  });
  return id;
}
