import { type MusicPlaylist, newId } from '@ordo/domain';
import { freeName } from '../lib/copyName.ts';
import { loadLibrary, saveSettings, settings, takeSettings } from './library.ts';
import { errorText, toast } from './toasts.ts';

/*
 * The church's music playlists (design/40), saved as they are changed: there is no Save to forget on a Sunday. The hub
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
