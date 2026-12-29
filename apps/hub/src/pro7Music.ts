import {
  mergeById,
  MUSIC_PLAYLISTS_MAX,
  MUSIC_SONGS_MAX,
  type MusicPlaylist,
  type Playlist,
  type PlaylistItem,
  type Presentation,
  same,
  type Slide,
} from '@ordo/domain';
import { type Pro7Music, type Pro7MusicRef, sha256Hex } from '@ordo/importers';
import type { Pro7LoopOffer, Pro7MusicResult } from '@ordo/protocol';
import type { Library } from './library.ts';

/** The internal settings row with the music playlists as the last import had them: what was changed here since stays. */
const KEY = 'pro7-music';

export const musicIdOf = (uuid: string): string => `pro7-music-${uuid}`;

/** A file's name as media is named and as people write it: without its ending, whatever the case. */
const fileKey = (name: string): string =>
  name
    .normalize('NFC')
    .replace(/\.[A-Za-z0-9]{1,8}$/, '')
    .trim()
    .toLowerCase();

/**
 * ProPresenter's audio playlists as music playlists (design/41 §6). A song whose file is neither in the import nor in
 * the library keeps its place and waits for the file. `media`: what became of the import's own files.
 */
export function applyMusic(
  lib: Library,
  music: readonly Pro7Music[],
  media: ReadonlyMap<string, string>,
  maySet: boolean,
  log: (m: string) => void,
): Pro7MusicResult | undefined {
  if (!maySet) {
    log(
      "[warn] ProPresenter's music playlists were not taken over: they are in the settings, which needs someone signed in to run services",
    );
    return undefined;
  }
  const here = new Map<string, string>();
  for (const m of lib.media.list())
    if (m.kind === 'audio' && m.state !== 'failed' && (!lib.access.on || lib.access.church('media', m.id)))
      here.set(fileKey(m.name), m.id);
  const before = lib.getInternal<Record<string, MusicPlaylist>>(KEY) ?? {};
  const kept = { ...before };
  const lists = [...(lib.getSetting('music') ?? [])];
  const changed: string[] = [];
  const missing = new Set<string>();
  const seen = new Set<string>();
  for (const p of music) {
    const id = musicIdOf(p.uuid || sha256Hex(p.name).slice(0, 32));
    // A copy that ProPresenter gave the same id.
    if (seen.has(id)) continue;
    seen.add(id);
    const ids = new Set<string>();
    const list: MusicPlaylist = {
      id,
      name: p.name,
      songs: p.songs.slice(0, MUSIC_SONGS_MAX).map((s, i) => {
        let song = `pro7-song-${s.uuid || i}`;
        while (ids.has(song)) song += '-again';
        ids.add(song);
        const mediaId = (s.key && media.get(s.key)) ?? here.get(fileKey(s.file));
        return mediaId
          ? { id: song, mediaId }
          : { id: song, mediaId: `pro7-file-${sha256Hex(fileKey(s.file)).slice(0, 32)}`, file: s.file };
      }),
    };
    if (p.songs.length > MUSIC_SONGS_MAX)
      log(`[warn] music playlist "${p.name}": only its first ${MUSIC_SONGS_MAX} songs were imported`);
    const at = lists.findIndex((l) => l.id === id);
    if (at < 0 && lists.length >= MUSIC_PLAYLISTS_MAX) {
      log(`[warn] music playlist "${p.name}" not added: there are ${MUSIC_PLAYLISTS_MAX} already`);
      continue;
    }
    const next = at < 0 ? list : mergeById(before[id] ?? list, lists[at]!, list);
    kept[id] = list;
    for (const s of next.songs) if (s.file) missing.add(s.file);
    if (at < 0) lists.push(next);
    else if (same(next, lists[at])) continue;
    else lists[at] = { ...next, songs: next.songs.slice(0, MUSIC_SONGS_MAX) };
    changed.push(next.name);
  }
  if (changed.length) lib.putSetting('music', lists, 'pro7-import');
  lib.putInternal(KEY, kept);
  if (changed.length) log(`music playlist(s) imported: ${changed.join(', ')}`);
  if (missing.size)
    log(`${missing.size} song(s) are not in the import and wait for their file: ${[...missing].join(', ')}`);
  return { playlists: changed, missing: [...missing] };
}

export type MusicSlides = {
  /** By presentation: the music that one of its slides starts. */
  plays: ReadonlyMap<string, Pro7MusicRef>;
  /** The presentations with a slide that stops the music. */
  clears: ReadonlySet<string>;
  /** By presentation: the countdown its first slide starts. */
  countdowns: ReadonlyMap<string, string>;
};

const AUDIO = /\.(wav|mp3|aac|m4a|flac|ogg|aiff?)$/i;
const slidesOf = (p: Presentation | undefined): Slide[] => p?.sections.flatMap((s) => s.slides) ?? [];
/** One slide that shows nothing: it is there for what it sets off. */
const isTrigger = (p: Presentation | undefined): boolean => {
  const slides = slidesOf(p);
  return slides.length === 1 && !slides[0]!.objects.length && !slides[0]!.backgroundMediaId;
};

/**
 * What of an imported playlist would be the Pre-service and the Post-service loop. ProPresenter starts music from a slide
 * and lets it run until another slide clears the audio; the loop is the decks, videos and pictures that follow the start, up
 * to the first song, header or empty slide.
 */
export function loopOffers(
  pl: Playlist,
  presentation: (id: string) => Presentation | undefined,
  use: MusicSlides,
): Omit<Pro7LoopOffer, 'playlistId'>[] {
  const idOf = (it: PlaylistItem | undefined) => (it?.kind === 'presentation' ? it.presentationId : '');
  const isSong = (it: PlaylistItem) => presentation(idOf(it))?.kind === 'song';
  const out: Omit<Pro7LoopOffer, 'playlistId'>[] = [];
  pl.items.forEach((first, start) => {
    const music = use.plays.get(idOf(first));
    if (!music || isSong(first)) return;
    let end = start + 1;
    const stops = (it: PlaylistItem) => use.clears.has(idOf(it)) || use.plays.has(idOf(it));
    while (end < pl.items.length && !stops(pl.items[end]!)) end++;
    const countdownTo = use.countdowns.get(idOf(first));
    const [songBefore, songAfter] = [
      pl.items.slice(0, start).some(isSong),
      pl.items.slice(start).some(isSong),
    ];
    // Music in the middle of a service is neither.
    if (songBefore && songAfter) return;
    const part =
      songAfter || (!songBefore && (end < pl.items.length || countdownTo !== undefined)) ? 'before' : 'after';
    const trigger = isTrigger(presentation(idOf(first)));
    const take: PlaylistItem[] = trigger ? [] : [first];
    let i = start + 1;
    for (; i < end; i++) {
      const it = pl.items[i]!;
      if (it.kind === 'header' && !take.length) continue;
      const deck = it.kind === 'presentation' && !isSong(it) && !isTrigger(presentation(idOf(it)));
      if (!deck && !(it.kind === 'media' && !AUDIO.test(it.mediaId))) break;
      take.push(it);
    }
    if (!take.length) return;
    const midi = trigger ? slidesOf(presentation(idOf(first)))[0]?.midi : undefined;
    out.push({
      part,
      take: take.map((it) => it.id),
      drop: trigger ? [first.id] : [],
      music: { ...(music.uuid ? { id: musicIdOf(music.uuid) } : {}), name: music.name },
      ...(countdownTo && part === 'before' ? { countdownTo } : {}),
      // Something is between the loop and what stops the music. The end of the playlist stops nothing.
      ...(end < pl.items.length && pl.items.slice(i, end).some((it) => it.kind !== 'header')
        ? { carries: true as const }
        : {}),
      ...(midi ? { midi } : {}),
    });
  });
  return out;
}
