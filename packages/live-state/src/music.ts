import {
  type AudioContent,
  type Cue,
  type LayerState,
  type LiveState,
  type MusicPlace,
  songAt,
} from '@ordo/domain';

/*
 * Music of a playlist and of loops (design/41; part of the reducer, reduce.ts).
 */

// ---- music (design/41) ----

/** The music playlist a slide or an item starts as cue `index` goes live; one that plays already plays on. */
export function listStarts(s: LiveState, id: string, index: number, at: number): LayerState<AudioContent> {
  const a = s.audio.content;
  if (a?.list === id && a.state !== 'ended') return s.audio;
  const list = s.resolved?.playlist.music?.find((l) => l.id === id);
  const mediaId = list && songAt(list, 0, s.seq);
  if (!mediaId) return s.audio;
  const several = list.songs.length > 1;
  return {
    content: {
      cueIndex: index,
      mediaId,
      loop: !several,
      state: 'playing',
      startedAt: at,
      positionMs: 0,
      list: id,
      ...(several ? { song: 0, seed: s.seq } : {}),
    },
    at,
    seq: s.seq,
  };
}

/** The songs of the music that plays. */
const songsOf = (s: LiveState, a: AudioContent) =>
  a.list ? s.resolved?.playlist.music?.find((l) => l.id === a.list) : loopOfMusic(s, a)?.music;

export const isMusic = (a: AudioContent | null): a is AudioContent & { fromCue: number } =>
  a?.fromCue !== undefined;

/** The loop whose music `a` is. */
function loopOfMusic(s: LiveState, a: Pick<AudioContent, 'fromCue'>) {
  const item = s.resolved?.playlist.items[s.cues[a.fromCue ?? -1]?.itemIndex ?? -1];
  return item?.kind === 'loop' ? item : undefined;
}

/** Song and position to begin at: where the loop was when it was left. */
export function placed(s: LiveState, cue: Cue, at: number): Partial<AudioContent> {
  const sound = cue.slideAudio;
  if (sound?.fromCue === undefined) return {};
  const place = s.music?.[cue.itemId];
  const item = s.resolved?.playlist.items[cue.itemIndex];
  const list = sound.list && item?.kind === 'loop' ? item.music : undefined;
  if (!list)
    return place && place.song === undefined && place.mediaId === sound.mediaId
      ? { startedAt: at - place.positionMs }
      : {};
  // To shuffle by: another number each time, that a screen getting ready for this GO knows as well.
  if (place?.song === undefined)
    return { mediaId: songAt(list, 0, s.seq) ?? sound.mediaId, song: 0, seed: s.seq };
  const { song, seed = 0 } = place;
  // A newer version of what is live may be without the song.
  if (!list.songs.some((x) => x.mediaId === place.mediaId))
    return { mediaId: songAt(list, song, seed) ?? sound.mediaId, song, seed };
  return { mediaId: place.mediaId, song, seed, startedAt: at - place.positionMs };
}

/** The song after the one that plays; under a video that has the music wait, it waits at its beginning. */
export function nextSong(s: LiveState, a: AudioContent, at: number): LayerState<AudioContent> {
  const list = songsOf(s, a);
  const song = (a.song ?? 0) + 1;
  const mediaId = (list && songAt(list, song, a.seed ?? 0)) ?? a.mediaId;
  const waits = a.waits && a.state === 'paused';
  return {
    content: { ...a, mediaId, song, state: waits ? 'paused' : 'playing', startedAt: at, positionMs: 0 },
    at,
    seq: s.seq,
  };
}

/** Where `a` is at `at`. */
const positionAt = (a: AudioContent, at: number): number =>
  Math.max(0, a.state === 'playing' ? at - a.startedAt : a.positionMs);

/** Keeps where a loop's music was as it stops, whatever stopped it, so that going back brings it back from there. */
export function musicLeft(prev: LiveState, next: LiveState): LiveState {
  const a = prev.audio.content;
  if (prev.audio === next.audio || !isMusic(a) || next.mode !== 'live') return next;
  if (isMusic(next.audio.content) && next.audio.content.fromCue === a.fromCue) return next;
  const item = loopOfMusic(prev, a);
  if (!item || !next.resolved?.playlist.items.some((x) => x.id === item.id)) return next;
  const place: MusicPlace = {
    mediaId: a.mediaId,
    positionMs: positionAt(a, next.audio.at),
    ...(a.song !== undefined ? { song: a.song, seed: a.seed ?? 0 } : {}),
    ...(next.music?.[item.id]?.off ? { off: true } : {}),
  };
  return { ...next, music: { ...next.music, [item.id]: place } };
}

/** Where the music that plays is heard, once the items changed: a loop may carry it on into another one than before. */
export function musicReach(s: LiveState): LiveState {
  const a = s.audio.content;
  if (!isMusic(a)) return s;
  const of = s.cues[a.fromCue]?.itemIndex;
  const untilCue = s.cues.find((c) => c.itemIndex === of && c.slideAudio?.fromCue !== undefined)?.slideAudio
    ?.untilCue;
  if (untilCue === undefined || untilCue === a.untilCue) return s;
  // What is heard now is not cut off by a change in the plan.
  const until = Math.max(untilCue, s.live ?? 0);
  return { ...s, audio: { ...s.audio, content: { ...a, untilCue: until } } };
}

/** Somebody has the sound stop: a loop's music stays out until its loop is left, or `music.play`. */
export function fadeOut(s: LiveState, at: number): LiveState {
  const a = s.audio.content;
  const out: LiveState = { ...s, audio: { content: null, at, seq: s.seq } };
  const item = isMusic(a) ? loopOfMusic(s, a) : undefined;
  if (!a || !item) return out;
  return { ...out, music: { ...s.music, [item.id]: { mediaId: a.mediaId, positionMs: 0, off: true } } };
}

/** The live loop's music that is not heard, because somebody faded it out; undefined when none is. */
export function musicFaded(s: LiveState): MusicPlace | undefined {
  const itemId = s.live === undefined ? undefined : s.cues[s.live]?.itemId;
  const place = itemId === undefined || s.audio.content ? undefined : s.music?.[itemId];
  return place?.off ? place : undefined;
}

/** A song's end may never be told (the computer that plays it is off): this long after it the next one is due. */
export const SONG_GRACE_MS = 1500;

/** When the song of a music playlist that plays is over, for whoever runs the service; null when nothing is due. */
export function songDue(s: LiveState): { dueAt: number; cueIndex: number; startedAt: number } | null {
  const a = s.audio.content;
  if (s.mode !== 'live' || a?.song === undefined || a.state !== 'playing') return null;
  const ms = s.resolved?.media[a.mediaId]?.durationMs;
  return ms
    ? { dueAt: a.startedAt + ms + SONG_GRACE_MS, cueIndex: a.cueIndex, startedAt: a.startedAt }
    : null;
}

/** What the pages say of the music that plays, or that somebody faded out of its loop. Undefined: the sound is not music. */
export function musicNow(
  s: LiveState,
): { itemId: string; list?: string; mediaId: string; next?: string; faded?: true; waits?: true } | undefined {
  const a = s.audio.content;
  if (a?.list) {
    const list = songsOf(s, a);
    const next = list && a.song !== undefined ? songAt(list, a.song + 1, a.seed ?? 0) : undefined;
    return {
      itemId: s.cues[a.cueIndex]?.itemId ?? '',
      ...(list ? { list: list.name } : {}),
      mediaId: a.mediaId,
      ...(next ? { next } : {}),
      ...(a.waits ? { waits: true as const } : {}),
    };
  }
  const faded = musicFaded(s);
  const item = isMusic(a)
    ? loopOfMusic(s, a)
    : faded && s.resolved?.playlist.items[s.cues[s.live!]?.itemIndex ?? -1];
  if (item?.kind !== 'loop') return undefined;
  const at = isMusic(a) ? a : faded!;
  const list = item.music;
  const next = list && at.song !== undefined ? songAt(list, at.song + 1, at.seed ?? 0) : undefined;
  return {
    itemId: item.id,
    ...(list ? { list: list.name } : {}),
    mediaId: at.mediaId,
    ...(next ? { next } : {}),
    ...(isMusic(a) ? {} : { faded: true as const }),
    ...(a?.waits ? { waits: true as const } : {}),
  };
}

/** Music as a video with sound begins (`Cue.holdsMusic`): it waits, and goes on with what comes next. */
export function musicWaits(
  audio: LayerState<AudioContent>,
  at: number,
  seq: number,
): LayerState<AudioContent> {
  const a = audio.content;
  if (!a || (a.fromCue === undefined && !a.list) || a.state !== 'playing') return audio;
  return {
    content: { ...a, state: 'paused', positionMs: Math.max(0, at - a.startedAt), waits: true },
    at,
    seq,
  };
}
