import type { LoopItem } from './playlistDecks.ts';
import type { MusicPlaylist, Playlist, ServicePart } from './schemas.ts';
import { actionsOf, withParts } from './triggers.ts';

/**
 * A stored playlist with the songs of its loops in it (design/41): what a service runs from is a copy, and a music
 * playlist changed on Sunday morning changes the next one. A music playlist that is gone leaves its loop without music.
 * `music` has all of them: which ones are started, its triggers say (`musicStarts`).
 * Never throws: the playlist may be as it was stored, not yet validated.
 */
export function withMusic<T>(playlist: T, lists: readonly MusicPlaylist[] | undefined): T {
  const items = (playlist as { items?: unknown } | null | undefined)?.items;
  if (!Array.isArray(items)) return playlist;
  let any = false;
  const { music: had, ...plain } = playlist as T & { music?: unknown };
  const own = lists?.length ? { ...plain, music: lists } : had !== undefined ? plain : playlist;
  const out = (items as unknown[]).map((it) => {
    const x = it as Partial<LoopItem> | null;
    if (typeof x !== 'object' || x?.kind !== 'loop' || !(x.musicId || x.music)) return it;
    any = true;
    const { music: _m, ...rest } = x;
    const music = lists?.find((l) => l.id === x.musicId);
    return music ? { ...rest, music } : rest;
  });
  return (any ? { ...own, items: out } : own) as T;
}

/** What of the settings a service has a copy of in its playlist: the songs of its music, and what its sections do. */
export type CarriedSettings = { music?: MusicPlaylist[]; serviceParts?: ServicePart[] };
/** A stored playlist as a service runs from it. */
export const withCarried = <T>(playlist: T, settings: CarriedSettings): T =>
  withParts(withMusic(playlist, settings.music), settings.serviceParts);

/** The music playlists that the triggers of a playlist start, with where; a header's once its actions are in (`withParts`). */
export function musicStarts(playlist: Pick<Playlist, 'items'>): { play: string; itemId: string }[] {
  return playlist.items.flatMap((it) =>
    actionsOf(it).flatMap((a) =>
      a.do === 'music' && a.play !== undefined ? [{ play: a.play, itemId: it.id }] : [],
    ),
  );
}

/** Numbers from 0 to 1, the same ones for the same seed (mulberry32). */
function numbers(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = Math.imul(a ^ (a >>> 15), a | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function shuffled(n: number, seed: number, round: number): number[] {
  const at = Array.from({ length: n }, (_, i) => i);
  const next = numbers((seed ^ Math.imul(round + 1, 0x9e3779b1)) >>> 0);
  for (let i = n - 1; i > 0; i--) {
    const j = Math.floor(next() * (i + 1));
    [at[i], at[j]] = [at[j]!, at[i]!];
  }
  return at;
}

/**
 * The media id of song number `n`, counted from 0 since the music began and on past the end of the list. Shuffled, every
 * song comes once in each time through, and none twice in a row. Pure: the hub, the screens and the pages agree on what
 * comes next by the seed alone.
 */
export function songAt(
  list: Pick<MusicPlaylist, 'songs' | 'shuffle'>,
  n: number,
  seed: number,
): string | undefined {
  const { songs } = list;
  if (!songs.length) return undefined;
  const round = Math.floor(n / songs.length);
  const i = n % songs.length;
  if (!list.shuffle || songs.length < 3) return songs[i]!.mediaId;
  const order = orderOf(songs.length, seed, round);
  return songs[order[i]!]!.mediaId;
}

function orderOf(n: number, seed: number, round: number): number[] {
  const order = shuffled(n, seed, round);
  // The last one of the time before does not come first. Only the first two change places, so the last ones, which the
  // next time through looks at, are the shuffle's own (three songs or more).
  if (round > 0 && shuffled(n, seed, round - 1)[n - 1] === order[0])
    [order[0], order[1]] = [order[1]!, order[0]!];
  return order;
}
