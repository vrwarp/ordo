import {
  type Cue,
  DRAW_OVERRIDE_MAX,
  expandCues,
  isHiddenCue,
  isSkippedCue,
  type LiveEvent,
  type LiveState,
  nextShownCue,
  PRERENDERED_MAX,
  prevShownCue,
  type ResolvedPlaylist,
  sectionsOfItem,
} from '@ordo/domain';
import { fadeOut, musicLeft, musicReach, nextSong } from './music.ts';
import { applySlideEditText, settleTextEdits } from './textEdits.ts';
import { emptyLayer, initialState } from './state.ts';
import { turnOf } from './countdown.ts';
import { takeNewer } from './take.ts';
import {
  autoAdvance,
  isStale,
  nextInLoop,
  nextManualCue,
  onward,
  prevManualCue,
  slideFor,
  slideShown,
  stepOn,
} from './cues.ts';
import { goTo } from './goTo.ts';
import { clear, mediaTransport, setBlackout, setBlankText } from './screen.ts';
import { covered, endPassage, showPassage, turnPassage } from './passage.ts';
import { playMusic } from './sound.ts';
import { stageTimerAside, withoutGroup } from './stageTimers.ts';
import { nothingRan, ranAfterRehearsal, runTrigger, stepLights } from './triggers.ts';
import { applyItemArrange, applyItemBand, applyItemHideSlides, applyItemSkip, showLooks } from './items.ts';

const MAX_MESSAGES = 10;

/**
 * The single live-state reducer, run identically by hub, operator and every output.
 * Pure: never reads a clock or random source. Every event increments `seq`, even a no-op,
 * so that all clients agree on sequence numbers.
 *
 * Hidden cues (design/27 §9, `Cue.hidden`) and skipped items (ADR 0015, `Cue.skipped`): `next`, `prev`,
 * the cue a GO arms, onEnd 'advance', `nextItem` and `prevItem` skip them (`autoAdvance` too); `goToSection`
 * lands on its section's first cue that is not hidden; `go` and `select` reach any cue (and `go` into a
 * skipped item auto-unskips it).
 *
 * A text fix for the slide on air waits in `pendingTextEdits` (`slide.editText`); whatever event takes that slide
 * off air applies it.
 */
export function reduce(prev: LiveState, e: LiveEvent): LiveState {
  let s = musicLeft(prev, reduceEvent(prev, e));
  if ('at' in e && e.at !== undefined && s.live !== undefined && s.live !== prev.live) s = playedNow(s, e.at);
  return s.pendingTextEdits?.length ? settleTextEdits(s) : s;
}

/** What a goLive of `resolved` makes of `prev`, its cue list (`expandCues`) already made: the hub's worker makes it. */
export function startedWith(prev: LiveState, resolved: ResolvedPlaylist, cues: Cue[]): LiveState {
  return {
    ...initialState(),
    ...turnOf(prev),
    seq: prev.seq + 1,
    mode: 'live',
    resolved,
    cues,
    armed: nextShownCue(cues, -1),
    ran: nothingRan(prev.seq + 1),
  };
}

function reduceEvent(prev: LiveState, e: LiveEvent): LiveState {
  const seq = prev.seq + 1;
  const s: LiveState = { ...prev, seq };
  switch (e.k) {
    case 'goLive': {
      if (e.keep) return takeNewer(s, e.resolved, e.at ?? 0, e.aside);
      return startedWith(prev, e.resolved, expandCues(e.resolved));
    }
    case 'endService': {
      const base = initialState();
      return {
        ...base,
        ...turnOf(s),
        seq,
        layers: {
          background: emptyLayer(e.at, seq),
          slide: emptyLayer(e.at, seq),
          lowerThird: emptyLayer(e.at, seq),
          media: emptyLayer(e.at, seq),
        },
        props: { logo: false, at: e.at, seq },
        audio: emptyLayer(e.at, seq),
      };
    }
    case 'select':
      if (!s.cues[e.cueIndex]) return s;
      return { ...s, armed: e.cueIndex };
    case 'go': {
      // A slide whose time is up turns under the black or a passage, as a loop does; whoever goes to one sees it.
      const turn = s.blackout || s.passage ? autoAdvance(s) : null;
      const itself = turn?.target === e.cueIndex && e.at >= turn.dueAt;
      const out = goTo(s, e.cueIndex, e.at);
      return itself ? covered(s, out) : out;
    }
    case 'next': {
      if (s.passage) return turnPassage(s, s.passage.index + 1, e.at);
      // Before the first GO, the armed cue (which `select` may have set to a hidden one).
      // While a loop is live, Next fires the armed standby cue (custom-selected or default next item).
      const step = stepOn(s);
      if (step !== undefined) return { ...setBlackout(s, false), step: { n: step + 1, at: e.at } };
      let target: number | undefined;
      if (s.live === undefined) {
        target = s.armed ?? nextShownCue(s.cues, -1);
      } else if (
        s.cues[s.live]?.autoAdvanceMs !== undefined &&
        s.armed !== undefined &&
        s.cues[s.armed] !== undefined &&
        !isHiddenCue(s.cues[s.armed]) &&
        !isSkippedCue(s.cues[s.armed])
      ) {
        target = s.armed;
      } else {
        target = nextManualCue(s.cues, onward(s.live, s), s.back);
      }
      return target === undefined ? s : goTo(s, target, e.at);
    }
    case 'prev': {
      if (s.passage) return turnPassage(s, s.passage.index - 1, e.at);
      if (s.live === undefined) return s;
      // Back a click, with nothing playing again; then to the slide before as it stood when it was left.
      if (s.step && s.step.n > 0 && slideShown(s)) {
        return { ...setBlackout(s, false), step: { n: s.step.n - 1, at: 0 } };
      }
      const { back } = s;
      const first = back && s.cues.find((c) => c.itemId === back.itemId && !isHiddenCue(c))?.index;
      const target = first === s.live ? back!.cueIndex : prevManualCue(s.cues, s.held?.gone ?? s.live);
      if (target === undefined) return s;
      const out = goTo(s, target, e.at);
      const clicks = out.live === undefined ? undefined : out.cues[out.live]?.clicks;
      return target < s.live && clicks !== undefined ? { ...out, step: { n: clicks, at: 0 } } : out;
    }
    case 'nextItem': {
      // The first cue that is neither hidden nor skipped of the next item that has one.
      const cur = s.live === undefined ? undefined : s.cues[s.live]?.itemIndex;
      const target = s.cues.find(
        (c) => (cur === undefined || c.itemIndex > cur) && !isHiddenCue(c) && !isSkippedCue(c),
      );
      return target === undefined ? s : goTo(s, target.index, e.at);
    }
    case 'prevItem': {
      // The first cue that is neither hidden nor skipped of the previous item that has one, else of the live item.
      if (s.live === undefined) return s;
      const cur = s.cues[s.live]?.itemIndex;
      if (cur === undefined) return s;
      const before = prevShownCue(
        s.cues,
        s.cues.findIndex((c) => c.itemIndex === cur),
      );
      const item = before === undefined ? cur : s.cues[before]!.itemIndex;
      const target = s.cues.find((c) => c.itemIndex === item && !isHiddenCue(c) && !isSkippedCue(c));
      return target === undefined ? s : goTo(s, target.index, e.at);
    }
    case 'goToSection': {
      const ref = s.live ?? s.armed;
      if (ref === undefined) return s;
      const sec = sectionsOfItem(s.cues, ref)[e.sectionIndex];
      return sec ? goTo(s, sec.entry, e.at) : s;
    }
    case 'clear':
      return clear(s, e.layer, e.at);
    case 'blankText':
      return setBlankText(s, e.on ?? !s.blankText, e.at);
    case 'blackout':
      return setBlackout(s, e.on ?? !s.blackout);
    case 'passage.show':
      return showPassage(s, e);
    case 'passage.part':
      return turnPassage(s, e.index, e.at);
    case 'passage.end':
      return endPassage(s, e.at);
    case 'logo':
      return {
        ...setBlackout(s, false),
        black: false,
        props: { ...s.props, logo: !s.props.logo, at: e.at, seq },
      };
    case 'lowerThird':
      return {
        ...s,
        layers: {
          ...s.layers,
          lowerThird: { content: e.text.trim() ? { kind: 'lowerThird', text: e.text } : null, at: e.at, seq },
        },
      };
    case 'media.play':
    case 'media.pause':
    case 'media.restart':
      return mediaTransport(s, e.k, e.at);
    case 'media.ended': {
      const m = s.layers.media.content;
      if (!m || m.cueIndex !== e.cueIndex || m.loop) return s;
      // Of an earlier round, in a loop of one video.
      if (e.startedAt !== undefined && e.startedAt !== m.startedAt) return s;
      // In a loop the end of the last entry leads to the first (design/37 §4).
      if (s.live === e.cueIndex && s.cues[e.cueIndex]?.autoAdvanceMs !== undefined) {
        const target = nextInLoop(s, s.cues[e.cueIndex]!);
        return target === undefined ? s : covered(s, goTo(s, target, e.at));
      }
      if (m.onEnd === 'black')
        return { ...s, layers: { ...s.layers, media: { content: null, at: e.at, seq } } };
      const ended: LiveState = {
        ...s,
        layers: {
          ...s.layers,
          media: { ...s.layers.media, content: { ...m, state: 'ended', positionMs: e.at - m.startedAt } },
        },
      };
      if (m.onEnd === 'advance' && s.live === e.cueIndex) {
        const target = nextShownCue(s.cues, onward(e.cueIndex, s));
        // Nobody pressed anything: screens somebody turned black stay so.
        return target === undefined ? ended : covered(s, goTo(ended, target, e.at));
      }
      return ended;
    }
    case 'audio.stop':
      return fadeOut(s, e.at);
    case 'music.next': {
      const a = s.audio.content;
      return a && a.song !== undefined ? { ...s, audio: nextSong(s, a, e.at) } : s;
    }
    case 'music.play':
      return playMusic(s, e.at);
    case 'audio.ended': {
      const a = s.audio.content;
      if (!a || a.cueIndex !== e.cueIndex || a.loop) return s;
      // Of the song before, told twice.
      if (e.startedAt !== undefined && e.startedAt !== a.startedAt) return s;
      if (a.song !== undefined) return a.state === 'playing' ? { ...s, audio: nextSong(s, a, e.at) } : s;
      return { ...s, audio: { content: null, at: e.at, seq } };
    }
    case 'trigger.run':
      return runTrigger(s, e.itemId, e.at);
    case 'lights.step':
      return stepLights(s, e.by, e.at);
    case 'timer.start': {
      const existing = s.timers[e.timerId];
      const spec = e.spec ?? existing?.spec ?? { kind: 'elapsed' as const };
      const timers = { ...s.timers, [e.timerId]: { id: e.timerId, spec, running: true, startedAt: e.at } };
      const props =
        spec.kind !== 'elapsed' ? { ...s.props, countdownTimerId: e.timerId, at: e.at, seq } : s.props;
      return { ...s, timers, props };
    }
    case 'timer.stop': {
      const t = s.timers[e.timerId];
      if (!t || !t.running) return s;
      const elapsedMs = t.startedAt !== undefined ? e.at - t.startedAt : 0;
      const props =
        s.props.countdownTimerId === e.timerId
          ? { ...s.props, countdownTimerId: undefined, at: e.at, seq }
          : s.props;
      return { ...s, props, timers: { ...s.timers, [e.timerId]: { ...t, running: false, elapsedMs } } };
    }
    case 'timer.reset': {
      const t = s.timers[e.timerId];
      if (!t) return s;
      const props =
        s.props.countdownTimerId === e.timerId
          ? { ...s.props, countdownTimerId: undefined, at: e.at, seq }
          : s.props;
      return {
        ...s,
        props,
        timers: { ...s.timers, [e.timerId]: { ...t, running: false, startedAt: undefined, elapsedMs: 0 } },
      };
    }
    case 'stageTimer.start':
      return {
        ...s,
        ...stageTimerAside(s),
        stageTimer: { lengthMs: e.lengthMs, warn: e.warn, running: true, startedAt: e.at, elapsedMs: 0 },
      };
    case 'stageTimer.stop': {
      const t = s.stageTimer;
      if (!t?.running) return s;
      const { startedAt = e.at, ...rest } = t;
      const began = t.timeOfDay !== undefined ? { startedAt } : {};
      const elapsedMs = Math.max(0, e.at - startedAt);
      return { ...s, stageTimer: { ...rest, ...began, running: false, elapsedMs } };
    }
    case 'stageTimer.resume': {
      const t = s.stageTimer;
      if (!t || t.running) return s;
      // To a time of day it goes on with the time that is left, whenever it was stopped.
      const startedAt = t.timeOfDay !== undefined ? (t.startedAt ?? e.at) : e.at - t.elapsedMs;
      return { ...s, stageTimer: { ...t, running: true, startedAt } };
    }
    case 'stageTimer.reset': {
      // One to a time of day has no length to go back to.
      if (!s.stageTimer || s.stageTimer.timeOfDay !== undefined) return s;
      const { startedAt: _at, ...rest } = s.stageTimer;
      return { ...s, stageTimer: { ...rest, running: false, elapsedMs: 0 } };
    }
    case 'stageTimer.warn':
      return s.stageTimer ? { ...s, stageTimer: { ...s.stageTimer, warn: e.on } } : s;
    case 'stageTimer.clear': {
      const { stageTimer: t, ...cleared } = s;
      // Nothing that counts under it comes up in its place.
      const rest = t?.itemId === undefined ? cleared : withoutGroup(cleared, t.itemId);
      return rest;
    }
    case 'message.send': {
      const messages = [
        { id: e.id, text: e.text, sentAt: e.at, expiresAt: e.ttlMs ? e.at + e.ttlMs : undefined },
        ...s.messages.filter((m) => m.id !== e.id),
      ].slice(0, MAX_MESSAGES);
      return { ...s, messages };
    }
    case 'message.dismiss':
      return { ...s, messages: s.messages.filter((m) => m.id !== e.id) };
    case 'message.clear':
      return { ...s, messages: [] };
    case 'prerender.add': {
      // The hub's, for a picture of a key of the live service (design/29 §1.7); `resolved` is never changed.
      if (s.mode !== 'live' || !s.resolved?.prerenderKeys?.includes(e.key)) return s;
      if (!slideFor(s, e.presentationId, e.slideId)) return s;
      // Q152: a picture of words a live text fix replaced is not taken.
      if (isStale(s, e)) return s;
      const { k: _, ...pic } = e;
      const same = (p: typeof pic) =>
        p.presentationId === pic.presentationId &&
        p.slideId === pic.slideId &&
        p.key === pic.key &&
        p.size === pic.size;
      const prerendered = [...(s.prerendered ?? []).filter((p) => !same(p)), pic].slice(-PRERENDERED_MAX);
      return { ...s, prerendered };
    }
    case 'prerender.use': {
      // The operator's "Use the picture for this slide during this service" (design/29 §1.7), until End service.
      if (s.mode !== 'live' || !slideFor(s, e.presentationId, e.slideId)) return s;
      const list = s.drawOverride ?? [];
      if (list.length >= DRAW_OVERRIDE_MAX) return s;
      if (list.some((d) => d.presentationId === e.presentationId && d.slideId === e.slideId)) return s;
      return { ...s, drawOverride: [...list, { presentationId: e.presentationId, slideId: e.slideId }] };
    }
    // What a service changes about itself waits while a slide is held: only a show is updated.
    case 'item.skip':
      return s.held ? s : musicReach(applyItemSkip(s, e.itemId, e.skipped));
    case 'item.arrange':
      return s.held ? s : musicReach(applyItemArrange(s, e.itemId, e.sections));
    case 'item.hideSlides':
      return s.held ? s : applyItemHideSlides(s, e.itemId, e.hiddenSlides);
    case 'item.band':
      return applyItemBand(s, e.itemId, e.band);
    case 'rehearse': {
      if (s.mode !== 'live') return s;
      const { rehearsal: _r, ...rest } = s;
      // From here on it is the service: what is up now is played, and what was before is not.
      if (!e.on) return s.rehearsal ? playedNow(ranAfterRehearsal({ ...rest, played: undefined }), e.at) : s;
      return { ...rest, rehearsal: {}, played: undefined };
    }
    case 'rehearse.audience':
      return s.rehearsal ? { ...s, rehearsal: e.on ? { audience: true } : {} } : s;
    case 'looks.show':
      return showLooks(s, e);
    case 'slide.editText':
      return s.held ? s : applySlideEditText(s, e);
  }
}

/**
 * What is up counts as played (prd/16 PLAN-5), once for each time the plan has it. Whether it is a song is asked at the
 * end (`bandRecordOf`): a GO reads no deck.
 */
function playedNow(s: LiveState, at: number): LiveState {
  const cue = s.live === undefined ? undefined : s.cues[s.live];
  if (!cue?.presentationId) return s;
  if (s.played?.some((p) => p.item === cue.itemId)) return s;
  return { ...s, played: [...(s.played ?? []), { item: cue.itemId, song: cue.presentationId, at }] };
}

/** Apply many events. */
export function reduceAll(s: LiveState, events: LiveEvent[]): LiveState {
  return events.reduce(reduce, s);
}
