import type { ActionId, Cue, LayerState, LiveState, MediaContent } from '@ordo/domain';
import { cueAudio, mediaPlayTarget, startSlideSound } from './sound.ts';
import { fadeOut, isMusic } from './music.ts';

/*
 * Black, blank, clear, play and stop (part of the reducer, reduce.ts).
 */

/**
 * The media layer as slide cue `index` goes live (design/27 §8 "Reducer"): the slide's own video in its
 * object's box, restarted on every entry as PowerPoint does, paused at 0 for a click start (F8 plays it). It
 * changes with the slide's transition, so the outgoing clip plays on through the fade. A slide without one
 * clears the layer, as every slide always has.
 */
export function slideMediaLayer(
  media: LayerState<MediaContent>,
  cue: Cue,
  index: number,
  at: number,
  seq: number,
): LayerState<MediaContent> {
  if (cue.mediaObjectId && cue.mediaId && cue.mediaKind === 'video') {
    return {
      content: {
        kind: 'media',
        cueIndex: index,
        mediaId: cue.mediaId,
        mediaKind: 'video',
        objectId: cue.mediaObjectId,
        loop: !!cue.loop,
        onEnd: cue.onEnd ?? 'hold',
        state: cue.mediaStart === 'click' ? 'paused' : 'playing',
        startedAt: at,
        positionMs: 0,
      },
      at,
      seq,
      transition: cue.transition,
    };
  }
  if (!media.content) return media;
  return media.content.objectId
    ? { content: null, at, seq, transition: cue.transition }
    : { content: null, at, seq };
}

export function applyAction(s: LiveState, action: ActionId, at: number): LiveState {
  switch (action) {
    case 'clearSlide':
      return clear(s, 'slide', at);
    case 'toggleBlankText':
      return setBlankText(s, !s.blankText, at);
    case 'toggleBlack':
      return setBlackout(s, true);
    case 'clearAll':
      return clear(s, 'all', at);
    case 'clearLowerThird':
      return clear(s, 'lowerThird', at);
    case 'clearProps':
      return clear(s, 'props', at);
    case 'clearMedia':
      return clear(s, 'media', at);
    case 'clearBackground':
      return clear(s, 'background', at);
    case 'logo':
      return { ...s, props: { ...s.props, logo: true, at, seq: s.seq } };
    default:
      return s;
  }
}

/** Covers the screens, or uncovers them. */
export function setBlackout(s: LiveState, on: boolean): LiveState {
  if (on === !!s.blackout || (on && s.mode !== 'live')) return s;
  if (on) return { ...s, blackout: true };
  const { blackout: _, ...rest } = s;
  return rest;
}

export function setBlankText(s: LiveState, on: boolean, at: number): LiveState {
  if (s.mode !== 'live') return s;
  const seq = s.seq;
  if (on) {
    const cleared = clear(s, 'slide', at);
    return { ...cleared, blankText: true };
  }
  const base: LiveState = { ...s };
  delete base.blankText;
  if (!base.black && base.live !== undefined && base.cues[base.live]?.kind === 'slide') {
    const cue = base.cues[base.live]!;
    return {
      ...base,
      layers: {
        ...base.layers,
        slide: {
          content: {
            kind: 'slide',
            cueIndex: base.live,
            presentationId: cue.presentationId!,
            slideId: cue.slideId!,
          },
          at,
          seq,
          transition: cue.transition,
        },
        media: slideMediaLayer(base.layers.media, cue, base.live, at, seq),
      },
      audio: cueAudio(base, cue, base.live, at),
    };
  }
  return base;
}

export function clear(
  s: LiveState,
  layer: 'slide' | 'lowerThird' | 'props' | 'media' | 'background' | 'audio' | 'all',
  at: number,
): LiveState {
  const seq = s.seq;
  const empty = { content: null, at, seq };
  switch (layer) {
    case 'props':
      return { ...s, props: { logo: false, countdownTimerId: undefined, at, seq } };
    case 'audio':
      return fadeOut(s, at);
    case 'all': {
      const next: LiveState = {
        ...s,
        black: true,
        layers: { background: empty, slide: empty, lowerThird: empty, media: empty },
        props: { logo: false, countdownTimerId: undefined, at, seq },
        audio: empty,
      };
      delete next.blankText;
      delete next.blackout;
      return next;
    }
    case 'slide':
      // The slide's own video and sound go with it (design/27 §8).
      return {
        ...s,
        layers: {
          ...s.layers,
          slide: empty,
          media: s.layers.media.content?.objectId ? empty : s.layers.media,
        },
        audio: s.audio.content?.slideOwned && !isMusic(s.audio.content) ? empty : s.audio,
      };
    default:
      return { ...s, layers: { ...s.layers, [layer]: empty } };
  }
}

export function mediaTransport(
  s: LiveState,
  k: 'media.play' | 'media.pause' | 'media.restart',
  at: number,
): LiveState {
  const seq = s.seq;
  const m = s.layers.media.content;
  const video = m?.mediaKind === 'video' ? m : undefined;
  if ((k === 'media.play' && mediaPlayTarget(s) === 'slideSound') || (k === 'media.restart' && !video)) {
    const started = startSlideSound(s, at);
    if (started) return started;
  }
  if (video) {
    let c = video;
    if (k === 'media.restart' || (k === 'media.play' && video.state === 'ended'))
      c = { ...video, state: 'playing', startedAt: at, positionMs: 0 };
    else if (k === 'media.play' && video.state === 'paused')
      c = { ...video, state: 'playing', startedAt: at - video.positionMs };
    else if (k === 'media.pause' && video.state === 'playing')
      c = { ...video, state: 'paused', positionMs: at - video.startedAt };
    else if (k === 'media.play' && video.state === 'playing')
      c = { ...video, state: 'paused', positionMs: at - video.startedAt };
    if (c === video) return s;
    return { ...s, layers: { ...s.layers, media: { content: c, at, seq } } };
  }
  const a = s.audio.content;
  if (a) {
    let c = a;
    if (k === 'media.restart' || (k === 'media.play' && a.state === 'ended'))
      c = { ...a, state: 'playing', startedAt: at, positionMs: 0 };
    else if (k === 'media.play' && a.state === 'paused')
      c = { ...a, state: 'playing', startedAt: at - a.positionMs };
    else if ((k === 'media.pause' || k === 'media.play') && a.state === 'playing')
      c = { ...a, state: 'paused', positionMs: at - a.startedAt };
    if (c === a) return s;
    // Whoever pressed it decides now, not the video that made it wait.
    if (c.waits) {
      const { waits: _w, ...own } = c;
      c = own;
    }
    return { ...s, audio: { content: c, at, seq } };
  }
  return s;
}
