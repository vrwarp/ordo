import {
  isHiddenCue,
  isSkippedCue,
  type LayerState,
  type LiveState,
  type ResolvedPlaylist,
} from '@ordo/domain';
import { changedCues, nextManualCue } from './cues.ts';
import { letGo } from './carry.ts';
import { fadeOut, listStarts, musicReach } from './music.ts';
import { applyAction, setBlackout, slideMediaLayer } from './screen.ts';
import { cueAudio, keepSlideAudio } from './sound.ts';
import { stageTimerAt } from './stageTimers.ts';
import { countdownUp, onCountdown, shouldAutoClearCountdown } from './countdown.ts';

/*
 * A GO to a cue (part of the reducer, reduce.ts).
 */

/** What was shown for once is over: Next passes over it from here on. */
function putAside(s: LiveState): LiveState {
  const { back, ...rest } = s;
  if (!back || !s.resolved) return rest;
  const { playlist } = s.resolved;
  const items = playlist.items.map((it) =>
    it.id === back.itemId && it.kind !== 'header' ? { ...it, skipped: true as const } : it,
  );
  const resolved = { ...s.resolved, playlist: { ...playlist, items } };
  return { ...rest, resolved, cues: changedCues(s, resolved) };
}

export function goTo(s: LiveState, index: number, at: number): LiveState {
  // A slide the deck has no longer cannot be gone to again.
  if (s.held?.gone !== undefined && index === s.live) return s;
  let base = letGo(s, at);
  let cue = base.cues[index];
  if (!cue) return s;
  if (base.back && cue.itemId !== base.back.itemId) {
    base = putAside(base);
    cue = base.cues[index]!;
  }
  // Explicitly jumping into a skipped item auto-unskips it so sequential Next continues cleanly (ADR 0015).
  if (cue.skipped && base.resolved) {
    const items = base.resolved.playlist.items;
    const cur = items[cue.itemIndex];
    if (cur && cur.kind !== 'header' && cur.skipped) {
      const unskipped = { ...cur, skipped: undefined };
      delete unskipped.skipped;
      const nextResolved: ResolvedPlaylist = {
        ...base.resolved,
        playlist: {
          ...base.resolved.playlist,
          items: items.map((it, i) => (i === cue!.itemIndex ? unskipped : it)),
        },
      };
      const cues = changedCues(base, nextResolved);
      base = musicReach({ ...base, resolved: nextResolved, cues });
      cue = cues[index]!;
    }
  }
  const seq = base.seq;
  const prevCue = base.live !== undefined ? base.cues[base.live] : undefined;
  const sameLoopItem =
    cue.autoAdvanceMs !== undefined && prevCue !== undefined && prevCue.itemIndex === cue.itemIndex;
  const keepArmed =
    sameLoopItem &&
    base.armed !== undefined &&
    base.armed !== index &&
    base.cues[base.armed] !== undefined &&
    !isHiddenCue(base.cues[base.armed]) &&
    !isSkippedCue(base.cues[base.armed]);
  let out: LiveState = {
    // A loop turns its slides under the black; whoever goes to a slide wants it seen.
    ...(sameLoopItem ? base : setBlackout(base, false)),
    live: index,
    armed: keepArmed ? base.armed : nextManualCue(base.cues, index, base.back),
    black: false,
    audio: keepSlideAudio(base.audio, index, at, seq),
  };
  // Whoever comes back to a loop hears its music again, also when somebody faded it out before.
  const place = s.music?.[cue.itemId];
  if (place?.off && prevCue?.itemId !== cue.itemId) {
    const { off: _o, ...rest } = place;
    out.music = { ...s.music, [cue.itemId]: rest };
  }
  out = stageTimerAt(out, base.live, index, at);
  const act = cue.music ?? (prevCue?.itemId !== cue.itemId ? cue.itemMusic : undefined);
  if (act && 'fade' in act) {
    if (out.audio.content) out = fadeOut(out, at);
  } else if (act) out.audio = listStarts(out, act.play, index, at);
  // The newer version of the slide on air (**Update show**) comes with the clicks already made.
  const made = s.held && index === s.live ? Math.min(s.step?.n ?? 0, cue.clicks ?? 0) : 0;
  if (cue.clicks !== undefined) out.step = { n: made, at: made ? 0 : at };
  else delete out.step;
  switch (cue.kind) {
    case 'slide': {
      const layers = { ...out.layers };
      layers.slide = base.blankText
        ? layers.slide.content
          ? { content: null, at, seq, transition: cue.transition }
          : layers.slide
        : {
            content: {
              kind: 'slide',
              cueIndex: index,
              presentationId: cue.presentationId!,
              slideId: cue.slideId!,
            },
            at,
            seq,
            transition: cue.transition,
          };
      // Entry effects (the background clear, the item's countdown) apply on whichever cue enters the item:
      // its first slide may be hidden, or the operator may click further in, jump to it, or step back into it.
      const enteringItem = s.live === undefined || s.cues[s.live]?.itemId !== cue.itemId;
      // Each deck of a loop counts here: one without a background would show that of the deck before it.
      const enteringDeck = enteringItem || s.cues[s.live!]?.entryId !== cue.entryId;
      // A drawn countdown belongs to the slide or item it is on, whatever keeps other backgrounds running.
      const countdownEnds = !cue.backgroundMediaId && onCountdown(base);
      if (cue.clearBackground || (cue.clearOnEntry && enteringDeck) || countdownEnds) {
        // The slide clears the running background (its own playlist item or presentation background
        // would otherwise have been in backgroundMediaId; a clear wins only over what is running).
        if (layers.background.content)
          layers.background = { content: null, at, seq, transition: cue.transition };
      } else if (cue.backgroundMediaId && layers.background.content?.mediaId !== cue.backgroundMediaId) {
        layers.background = {
          content: { kind: 'background', mediaId: cue.backgroundMediaId },
          at,
          seq,
          transition: cue.transition,
        };
        out = countdownUp(out, cue.backgroundMediaId, at);
      }
      layers.media = base.blankText
        ? layers.media.content?.objectId
          ? { content: null, at, seq, transition: cue.transition }
          : layers.media
        : slideMediaLayer(layers.media, cue, index, at, seq);
      let nextProps = out.props.logo ? { ...out.props, logo: false, at, seq } : out.props;
      let nextTimers = out.timers;
      if (cue.timer && cue.timerId && enteringItem) {
        nextTimers = {
          ...nextTimers,
          [cue.timerId]: { id: cue.timerId, spec: cue.timer, running: true, startedAt: at },
        };
        if (cue.timer.kind !== 'elapsed') {
          nextProps = { ...nextProps, countdownTimerId: cue.timerId, at, seq };
        }
      } else if (shouldAutoClearCountdown(s, cue, nextProps.countdownTimerId)) {
        nextProps = { ...nextProps, countdownTimerId: undefined, at, seq };
      }
      out = {
        ...out,
        layers,
        audio: cueAudio(out, cue, index, at),
        props: nextProps,
        timers: nextTimers,
      };
      return out;
    }
    case 'media': {
      let nextProps = out.props;
      if (cue.timer && cue.timerId && (s.live === undefined || s.cues[s.live]?.itemId !== cue.itemId)) {
        // A loop that is entered at a video or picture: its countdown starts here.
        out.timers = {
          ...out.timers,
          [cue.timerId]: { id: cue.timerId, spec: cue.timer, running: true, startedAt: at },
        };
        if (cue.timer.kind !== 'elapsed')
          nextProps = { ...nextProps, countdownTimerId: cue.timerId, at, seq };
      } else if (shouldAutoClearCountdown(s, cue, nextProps.countdownTimerId)) {
        nextProps = { ...nextProps, countdownTimerId: undefined, at, seq };
      }
      if (cue.mediaKind === 'audio') {
        return {
          ...out,
          props: nextProps,
          audio: {
            content: {
              cueIndex: index,
              mediaId: cue.mediaId!,
              loop: !!cue.loop,
              state: 'playing',
              startedAt: at,
              positionMs: 0,
              pairId: cue.audio?.pairId,
              gainDb: cue.audio?.gainDb,
            },
            at,
            seq,
          },
        };
      }
      if (nextProps.logo) nextProps = { ...nextProps, logo: false, at, seq };
      return {
        ...out,
        audio: cueAudio(out, cue, index, at),
        props: nextProps,
        layers: {
          ...out.layers,
          // A video or image item takes the screen: the slide before it leaves with the GO. Left under the item it
          // stayed on every screen whose look hides the media layer, on the Stage as the current slide, and came
          // back on the audience screen when the video ended in black.
          slide: out.layers.slide.content ? { content: null, at, seq } : out.layers.slide,
          background: onCountdown(base) ? { content: null, at, seq } : out.layers.background,
          media: {
            content: {
              kind: 'media',
              cueIndex: index,
              mediaId: cue.mediaId!,
              mediaKind: cue.mediaKind === 'image' ? 'image' : 'video',
              loop: !!cue.loop,
              onEnd: cue.onEnd ?? 'hold',
              state: 'playing',
              startedAt: at,
              positionMs: 0,
            },
            at,
            seq,
          },
        },
      };
    }
    case 'timer': {
      const spec = cue.timer!;
      const id = cue.timerId!;
      if (cue.backgroundMediaId) {
        // A drawn countdown takes the screens, and starts anew with each GO.
        const empty = <T>(l: LayerState<T>): LayerState<T> => (l.content ? { content: null, at, seq } : l);
        return {
          ...countdownUp(out, cue.backgroundMediaId, at),
          audio: cueAudio(out, cue, index, at),
          props: { ...out.props, logo: false, countdownTimerId: undefined, at, seq },
          layers: {
            ...out.layers,
            slide: empty(out.layers.slide),
            media: empty(out.layers.media),
            background: { content: { kind: 'background', mediaId: cue.backgroundMediaId }, at, seq },
          },
        };
      }
      return {
        ...out,
        timers: { ...out.timers, [id]: { id, spec, running: true, startedAt: at } },
        props: spec.kind !== 'elapsed' ? { ...out.props, countdownTimerId: id, at, seq } : out.props,
      };
    }
    case 'action':
      return applyAction(out, cue.action!, at);
  }
}
