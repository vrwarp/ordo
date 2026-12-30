import type { AudioContent, Cue, LayerState, LiveState } from '@ordo/domain';
import { musicFaded, musicWaits, placed } from './music.ts';

/*
 * What a cue and its slide sound like (part of the reducer, reduce.ts).
 */

/**
 * The audio slot as slide cue `index` goes live (design/27 §8 "Reducer"):
 * - A slide-owned sound with the same media that is still playing, with `index` inside its
 *   `[cueIndex, untilCue]`, plays on: a loop that wraps back to its slide, an operator stepping back, or an
 *   arrangement that repeats the slide inside the range never restarts it. Its range grows to cover the
 *   repeat's own range.
 * - An autoplay sound replaces what plays (a playlist audio cue included).
 * - A click-start sound waits for F8 (`pendingSlideSound`) and leaves the slot as it is, so playlist audio
 *   or another slide's sound plays on until F8 starts it.
 * Without a sound of its own the slot is left as it is: playlist audio plays on under slides
 * (`keepSlideAudio` has already stopped a slide sound whose range was left).
 */
function slideAudioLayer(
  audio: LayerState<AudioContent>,
  cue: Cue,
  index: number,
  at: number,
  seq: number,
  music: Partial<AudioContent> = {},
): LayerState<AudioContent> {
  const sound = cue.slideAudio;
  const a = audio.content;
  if (!sound) {
    // Music carried on into this item: a video of the item had it wait.
    return a?.waits && (a.list || inSoundRange(a, index)) ? { content: goesOn(a, at), at, seq } : audio;
  }
  if (
    a?.slideOwned &&
    sameSound(a, sound) &&
    // A loop's music that somebody paused stays paused.
    (a.state === 'playing' || (a.fromCue !== undefined && a.state === 'paused')) &&
    inSoundRange(a, index)
  ) {
    if (a.waits && a.state === 'paused') return { content: goesOn(a, at), at, seq };
    const until = Math.max(a.untilCue ?? a.cueIndex, sound.untilCue);
    return until === a.untilCue ? audio : { ...audio, content: { ...a, untilCue: until } };
  }
  if (sound.start === 'click') return audio;
  return { content: { ...slideSound(sound, index, at), ...music }, at, seq };
}

/** Whether what plays is what the cue would play. Of a music playlist it may be any song. */
const sameSound = (a: AudioContent, sound: NonNullable<Cue['slideAudio']>): boolean =>
  sound.list ? a.song !== undefined && a.fromCue === sound.fromCue : a.mediaId === sound.mediaId;

/** Music that a video made wait, playing again. */
function goesOn(a: AudioContent, at: number): AudioContent {
  const { waits: _w, ...rest } = a;
  return { ...rest, state: 'playing', startedAt: at - a.positionMs };
}

/** The sound of cue `index` as it goes live; `out.audio` is what plays on from before it. */
export function cueAudio(out: LiveState, cue: Cue, index: number, at: number): LayerState<AudioContent> {
  if (cue.holdsMusic) {
    const waiting = musicWaits(out.audio, at, out.seq);
    // A sound of the slide's own is not the music, and is heard with its video.
    return cue.slideAudio?.fromCue === undefined && cue.slideAudio
      ? slideAudioLayer(waiting, cue, index, at, out.seq)
      : waiting;
  }
  const music = cue.slideAudio?.fromCue !== undefined;
  // Faded out by hand, it stays out until the loop is left.
  if (music && !out.audio.content && out.music?.[cue.itemId]?.off) return out.audio;
  return slideAudioLayer(out.audio, cue, index, at, out.seq, music ? placed(out, cue, at) : {});
}

export function playMusic(s: LiveState, at: number): LiveState {
  if (!musicFaded(s) || s.live === undefined) return s;
  const { itemId, itemIndex, holdsMusic } = s.cues[s.live]!;
  const { off: _o, ...place } = s.music![itemId]!;
  const out = { ...s, music: { ...s.music, [itemId]: place } };
  const cue = s.cues.find((c) => c.itemIndex === itemIndex && c.slideAudio?.fromCue !== undefined);
  // Under a video with sound it comes with the next entry.
  return !cue || holdsMusic ? out : { ...out, audio: cueAudio(out, cue, s.live, at) };
}

/** Whether a slide-owned sound is heard at cue `index`. */
const inSoundRange = (a: AudioContent, index: number): boolean =>
  index >= (a.fromCue ?? a.cueIndex) && index <= (a.untilCue ?? a.cueIndex);

/** A slide's own sound starting at `at` from cue `index`. */
function slideSound(sound: NonNullable<Cue['slideAudio']>, index: number, at: number): AudioContent {
  return {
    cueIndex: index,
    mediaId: sound.mediaId,
    loop: sound.loop,
    state: 'playing',
    startedAt: at,
    positionMs: 0,
    ...(sound.gainDb !== undefined ? { gainDb: sound.gainDb } : {}),
    slideOwned: true,
    untilCue: Math.max(index, sound.untilCue),
    ...(sound.fromCue !== undefined ? { fromCue: sound.fromCue } : {}),
  };
}

/**
 * The live slide's click-start sound while it waits for F8 (design/27 §8): the slide layer shows the live
 * slide cue, its sound starts on click, and the audio slot does not hold it (not started yet, stopped, or
 * ended). A slide-owned sound of the same media still in range counts as started.
 */
export function pendingSlideSound(
  s: LiveState,
): { cueIndex: number; sound: NonNullable<Cue['slideAudio']> } | undefined {
  const index = s.live;
  if (index === undefined || s.layers.slide.content?.cueIndex !== index) return undefined;
  const sound = s.cues[index]?.slideAudio;
  if (sound?.start !== 'click') return undefined;
  const a = s.audio.content;
  if (a?.slideOwned && a.mediaId === sound.mediaId && inSoundRange(a, index)) return undefined;
  return { cueIndex: index, sound };
}

/** `s` with the live slide's waiting click-start sound started at `at`, or undefined when none waits. */
export function startSlideSound(s: LiveState, at: number): LiveState | undefined {
  const pending = pendingSlideSound(s);
  if (!pending) return undefined;
  return { ...s, audio: { content: slideSound(pending.sound, pending.cueIndex, at), at, seq: s.seq } };
}

/**
 * What F8 (`media.play`) acts on (design/27 §8): the live slide's waiting click-start sound, unless the
 * media layer's video is paused (a click-start video waiting for its click, or one the operator paused),
 * which F8 plays first; else the media layer's video; else the audio slot. Shift+F8 (`media.restart`)
 * restarts the video when there is one, else starts the waiting sound, else restarts the audio slot.
 */
export function mediaPlayTarget(s: LiveState): 'video' | 'slideSound' | 'audio' | undefined {
  const m = s.layers.media.content;
  const video = m?.mediaKind === 'video' ? m : undefined;
  if (video?.state !== 'paused' && pendingSlideSound(s)) return 'slideSound';
  if (video) return 'video';
  return s.audio.content ? 'audio' : undefined;
}

/** A slide's own sound stops once the live cue leaves [its cue, untilCue] (design/27 §8). */
export function keepSlideAudio(
  audio: LayerState<AudioContent>,
  index: number,
  at: number,
  seq: number,
): LayerState<AudioContent> {
  const a = audio.content;
  if (!a?.slideOwned) return audio;
  return inSoundRange(a, index) ? audio : { content: null, at, seq };
}
