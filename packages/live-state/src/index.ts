import {
  type AudioContent,
  type Cue,
  DRAW_OVERRIDE_MAX,
  STALE_PICTURES_MAX,
  type LayerState,
  type LiveEvent,
  type LiveState,
  type MediaContent,
  FIXED_TEXTS_MAX,
  type MusicPlace,
  PENDING_TEXT_EDITS_MAX,
  PRERENDERED_MAX,
  type ResolvedPlaylist,
  type ActionId,
  changeDeck,
  editText,
  expandCues,
  findDeck,
  type ItemBand,
  isHiddenCue,
  isSkippedCue,
  isTitleSlideId,
  nextShownCue,
  prevShownCue,
  sectionsOfItem,
  songAt,
  songTitleSlide,
  manifestFiles,
  nextCountdownTurn,
  withDeck,
  withoutFitHold,
} from '@ordo/domain';
import { carry, follower, letGo } from './carry.ts';
import { retimed, stageTimerAside, stageTimerAt, stageTimersOf, withoutGroup } from './stageTimers.ts';

const MAX_MESSAGES = 10;

function emptyLayer<T>(at = 0, seq = 0): LayerState<T> {
  return { content: null, at, seq };
}

export function initialState(): LiveState {
  return {
    seq: 0,
    mode: 'idle',
    cues: [],
    layers: {
      background: emptyLayer(),
      slide: emptyLayer(),
      lowerThird: emptyLayer(),
      media: emptyLayer(),
    },
    props: { logo: false, at: 0, seq: 0 },
    audio: emptyLayer(),
    timers: {},
    messages: [],
    black: false,
  };
}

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
  };
}

/** The cues of a changed copy of what is live; those of decks nobody has read stay (a held slide has a cue of its own). */
function changedCues(s: LiveState, next: ResolvedPlaylist): Cue[] {
  return expandCues(next, s.held || !s.resolved ? undefined : { resolved: s.resolved, cues: s.cues });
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
      // A slide whose time is up turns under the black, as a loop does; whoever goes to one sees it.
      const turn = s.blackout ? autoAdvance(s) : null;
      const itself = turn?.target === e.cueIndex && e.at >= turn.dueAt;
      const out = goTo(s, e.cueIndex, e.at);
      return itself ? setBlackout(out, true) : out;
    }
    case 'next': {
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
        return target === undefined ? s : setBlackout(goTo(s, target, e.at), !!s.blackout);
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
        return target === undefined ? ended : setBlackout(goTo(ended, target, e.at), !!s.blackout);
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
      if (!e.on) return s.rehearsal ? playedNow({ ...rest, played: undefined }, e.at) : s;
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

/** What the plan says of a song for the band; the screens and their cues have nothing to do with it. */
function applyItemBand(s: LiveState, itemId: string, band: ItemBand | null): LiveState {
  const r = s.resolved;
  if (s.mode !== 'live' || !r) return s;
  const items = r.playlist.items.map((it) => {
    if (it.id !== itemId || it.kind !== 'presentation') return it;
    const { band: _b, ...rest } = it;
    return band ? { ...rest, band } : rest;
  });
  return { ...s, resolved: { ...r, playlist: { ...r.playlist, items } } };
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

/** The running service takes newer looks; the slides and their cues stay as they are. */
function showLooks(s: LiveState, e: Extract<LiveEvent, { k: 'looks.show' }>): LiveState {
  const r = s.resolved;
  if (s.mode !== 'live' || !r) return s;
  const newer = new Map(e.looks.map((l) => [l.id, l]));
  const looks = r.looks.map((l) => newer.get(l.id) ?? l);
  looks.push(...e.looks.filter((l) => !r.looks.some((x) => x.id === l.id)));
  const media = (e.media ?? []).filter((m) => !r.media[m.id]);
  const fonts = (e.fonts ?? []).filter((f) => !r.fonts.some((x) => x.id === f.id));
  const files = new Map(r.files.map((f) => [f.hash, f]));
  for (const f of manifestFiles(media, fonts)) files.set(f.hash, f);
  return {
    ...s,
    resolved: {
      ...r,
      looks,
      ...(media.length ? { media: { ...r.media, ...Object.fromEntries(media.map((m) => [m.id, m])) } } : {}),
      ...(fonts.length ? { fonts: [...r.fonts, ...fonts] } : {}),
      ...(files.size > r.files.length ? { files: [...files.values()] } : {}),
    },
  };
}

/** The cue that what comes next is counted from: the live one, or the place a deleted one had. */
const onward = (live: number, s: LiveState): number => (s.held?.gone !== undefined ? s.held.gone - 1 : live);

/** **Update show**: `resolved` is a newer version of what is live (carry.ts). */
function takeNewer(s: LiveState, resolved: ResolvedPlaylist, at: number, aside?: string): LiveState {
  if (s.mode !== 'live' || s.resolved?.manifestId === resolved.manifestId) return s;
  // Whoever made `resolved` made the fixes that were waiting in it. A deck that is another version now has none.
  const { pendingTextEdits: _p, fixedTexts: _f, stalePictures: _s, ...rest } = s;
  const { fixedTexts, stalePictures } = settleTextEdits(s, true);
  const fixed = fixedTexts?.filter(
    ({ presentationId: id }) =>
      !!s.resolved?.presentations[id] && s.resolved.presentations[id].rev === resolved.presentations[id]?.rev,
  );
  const kept: LiveState = {
    ...rest,
    ...(fixed?.length ? { fixedTexts: fixed } : {}),
    ...(stalePictures ? { stalePictures } : {}),
  };
  if (s.live === undefined) {
    const cues = expandCues(resolved);
    const out = { ...kept, resolved, cues, armed: nextShownCue(cues, -1) };
    return aside ? shownForOnce(out, aside, undefined, at) : out;
  }
  const next = carry(kept, resolved, at);
  if (next?.live === undefined) return s;
  const to = s.back && follower(s.cues, next.cues)(s.back.cueIndex);
  const { back: _b, ...out } = next;
  const back = s.back && to !== undefined ? { back: { ...s.back, cueIndex: to } } : {};
  const armed = armedStill(s, next) ?? nextManualCue(next.cues, onward(next.live, next), back.back);
  const now = retimed(s, { ...out, ...back, armed }, at);
  if (!aside) return now;
  // Another one while one is up: afterwards the service goes on where it was before the first.
  const from = now.back && now.cues[next.live]?.itemId === now.back.itemId ? now.back.cueIndex : undefined;
  return shownForOnce(now, aside, from ?? next.held?.gone ?? next.live, at);
}

/** Item `aside` goes on the screens, and after it comes cue `to`. */
function shownForOnce(s: LiveState, aside: string, to: number | undefined, at: number): LiveState {
  const first = s.cues.find((c) => c.itemId === aside && !isHiddenCue(c));
  if (!first) return s;
  const shown = goTo(s, first.index, at);
  const own = s.resolved?.playlist.items[first.itemIndex];
  // What is up for once leaves the speaker's timer as it is, unless it has one of its own.
  const out = own && 'stageTimer' in own && own.stageTimer ? shown : { ...shown, ...stageTimersOf(s) };
  if (to === undefined) return out;
  const back = { itemId: aside, cueIndex: Math.min(to, out.cues.length - 1) };
  return { ...out, back, armed: nextManualCue(out.cues, first.index, back) };
}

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

/** The cue somebody armed on purpose, where it is now; undefined: only what Next leads to was armed, or it is gone. */
function armedStill(was: LiveState, now: LiveState): number | undefined {
  if (was.armed === undefined || was.live === undefined) return undefined;
  if (was.armed === nextManualCue(was.cues, onward(was.live, was), was.back)) return undefined;
  const at = follower(was.cues, expandCues(now.resolved!))(was.armed);
  return at === undefined || isHiddenCue(now.cues[at]) ? undefined : at;
}

/** Whether the live cue's slide is up, or would be but for hidden words. */
function slideShown(s: LiveState): boolean {
  return s.live !== undefined && (s.blankText === true || s.layers.slide.content?.cueIndex === s.live);
}

/** The clicks made on the live slide while it has more (design/36); undefined when the next step is another cue. */
function stepOn(s: LiveState): number | undefined {
  const clicks = s.live === undefined ? undefined : s.cues[s.live]?.clicks;
  if (!clicks || s.black || !slideShown(s)) return undefined;
  const n = s.step?.n ?? 0;
  return n < clicks ? n : undefined;
}

/** Whether Next brings up the live slide's next click rather than another cue. */
export function nextIsStep(s: LiveState): boolean {
  return stepOn(s) !== undefined;
}

/**
 * Whether the operator's GO (to the armed cue) should be the live slide's next click: it has one, and the armed cue
 * is only where Next leads, not one the operator picked.
 */
export function goIsStep(s: LiveState): boolean {
  return (
    nextIsStep(s) && (s.armed === undefined || s.armed === nextManualCue(s.cues, onward(s.live!, s), s.back))
  );
}

/**
 * The cue a GO goes to while the operator has picked none: the one after the live cue (a loop counts as one step),
 * or the first shown cue before the first GO.
 */
function defaultArmed(
  cues: readonly Cue[],
  live: number | undefined,
  back?: LiveState['back'],
): number | undefined {
  return live !== undefined ? nextManualCue(cues, live, back) : nextShownCue(cues, -1);
}

/**
 * The armed cue after a live adjustment (skip, hide, arrange) turned `s.cues` into `cues`. A cue the operator
 * picked (it is not the default of the cues as they were) stays armed, at `at` in the new list, unless the
 * adjustment itself skipped or hid it. Any other armed cue was the default, and is the default again: an item
 * skipped and included again, or a slide hidden and shown again, is where Space goes, as if it had never been
 * left out.
 */
function rearm(
  s: LiveState,
  cues: readonly Cue[],
  live: number | undefined,
  at: number | undefined = s.armed,
): number | undefined {
  const picked = s.armed !== undefined && s.armed !== defaultArmed(s.cues, s.live, s.back);
  const was = s.armed === undefined ? undefined : s.cues[s.armed];
  const now = at === undefined ? undefined : cues[at];
  const lost = !now || (isSkippedCue(now) && !isSkippedCue(was)) || (isHiddenCue(now) && !isHiddenCue(was));
  return picked && !lost ? at : defaultArmed(cues, live, s.back);
}

/** Whether any active layer or live cursor currently points into playlist item `itemIndex`. */
/** The cues that are up in one layer or another. */
const shownCues = (s: LiveState): number[] =>
  [
    s.live,
    s.layers.slide.content?.cueIndex,
    s.layers.media.content?.cueIndex,
    s.audio.content?.cueIndex,
  ].filter((i) => i !== undefined);

function isItemActive(s: LiveState, itemIndex: number): boolean {
  if (s.live !== undefined && s.cues[s.live]?.itemIndex === itemIndex) return true;
  if (s.layers.slide.content && s.cues[s.layers.slide.content.cueIndex]?.itemIndex === itemIndex) return true;
  if (s.layers.media.content && s.cues[s.layers.media.content.cueIndex]?.itemIndex === itemIndex) return true;
  if (s.audio.content && s.cues[s.audio.content.cueIndex]?.itemIndex === itemIndex) return true;
  return false;
}

/**
 * The next cue for manual `next` and auto-arming after `from`.
 * For a loop cue (`autoAdvanceMs !== undefined`), manual navigation treats the whole loop as one step and
 * targets the first non-hidden, non-skipped cue of a later playlist item (`undefined` if the loop is the
 * last item, e.g. a post-service loop). Otherwise returns `nextShownCue(cues, from)`.
 */
function nextManualCue(cues: readonly Cue[], from: number, back?: LiveState['back']): number | undefined {
  const next = cueAfter(cues, from);
  // The last slide of what is shown for once: back to where the service was.
  const out =
    back && cues[from]?.itemId === back.itemId && (next === undefined || cues[next]!.itemId !== back.itemId);
  return out && cues[back.cueIndex] ? back.cueIndex : next;
}

function cueAfter(cues: readonly Cue[], from: number): number | undefined {
  const cur = cues[from];
  if (cur?.autoAdvanceMs !== undefined) {
    for (let i = from + 1; i < cues.length; i++) {
      const c = cues[i]!;
      if (c.itemIndex > cur.itemIndex && !isHiddenCue(c) && !isSkippedCue(c)) return i;
    }
    return undefined;
  }
  return nextShownCue(cues, from);
}

/**
 * The previous cue for manual `prev` from `from`.
 * Treats loop items (`autoAdvanceMs !== undefined`) as a single unit:
 * - From inside a loop, jumps to the previous playlist item (or restarts the loop's first shown slide if first).
 * - Stepping back into a loop lands on the loop's first shown slide instead of its last.
 */
function prevManualCue(cues: readonly Cue[], from: number): number | undefined {
  const cur = cues[from];
  if (!cur) return undefined;
  let prev: number | undefined;
  if (cur.autoAdvanceMs !== undefined) {
    const firstOfItem = cues.findIndex((c) => c.itemIndex === cur.itemIndex);
    prev = prevShownCue(cues, firstOfItem);
    if (prev === undefined) {
      return cues.find((c) => c.itemIndex === cur.itemIndex && !isHiddenCue(c) && !isSkippedCue(c))?.index;
    }
  } else {
    prev = prevShownCue(cues, from);
    if (prev === undefined) return undefined;
  }
  const prevCue = cues[prev]!;
  if (prevCue.autoAdvanceMs !== undefined) {
    return (
      cues.find((c) => c.itemIndex === prevCue.itemIndex && !isHiddenCue(c) && !isSkippedCue(c))?.index ??
      prev
    );
  }
  return prev;
}

function applyItemSkip(s: LiveState, itemId: string, skipped: boolean): LiveState {
  if (s.mode !== 'live' || !s.resolved) return s;
  const items = s.resolved.playlist.items;
  const itemIndex = items.findIndex((it) => it.id === itemId);
  if (itemIndex < 0) return s;
  if (skipped && isItemActive(s, itemIndex)) return s;
  const cur = items[itemIndex]!;
  // 0.16.0 SO-1: a header has no cue to skip.
  if (cur.kind === 'header') return s;
  if (Boolean(cur.skipped) === skipped) return s;
  const nextItem = skipped ? { ...cur, skipped: true } : { ...cur, skipped: undefined };
  if (!skipped) delete nextItem.skipped;
  const nextResolved: ResolvedPlaylist = {
    ...s.resolved,
    playlist: {
      ...s.resolved.playlist,
      items: items.map((it, i) => (i === itemIndex ? nextItem : it)),
    },
  };
  const cues = changedCues(s, nextResolved);
  return { ...s, resolved: nextResolved, cues, armed: rearm(s, cues, s.live) };
}

function applyItemArrange(s: LiveState, itemId: string, sections: string[] | null): LiveState {
  if (s.mode !== 'live' || !s.resolved) return s;
  const items = s.resolved.playlist.items;
  // The deck of an item, or by its entry's id one of a loop (design/37).
  const found = findDeck(items, itemId);
  if (!found || !s.resolved.presentations[found.deck.presentationId]) return s;
  const itemIndex = found.index;
  const nextResolved: ResolvedPlaylist = {
    ...s.resolved,
    playlist: {
      ...s.resolved.playlist,
      items: changeDeck(items, itemId, (d) => {
        const { sections: _s, ...rest } = d;
        return (sections === null ? rest : { ...rest, sections: [...sections] }) as typeof d;
      }),
    },
  };
  const newCues = changedCues(s, nextResolved);
  const oldCount = s.cues.filter((c) => c.itemIndex === itemIndex).length;
  const newCount = newCues.filter((c) => c.itemIndex === itemIndex).length;
  const delta = newCount - oldCount;
  // The song that is on (LIVE-3): what is up stays up, at its place in the new order, and what comes next is the new
  // order's. One that leaves out what is up is refused.
  const active = isItemActive(s, itemIndex);
  const place = (idx: number): number | undefined => {
    const cue = s.cues[idx]!;
    let best: number | undefined;
    const off = (i: number) => Math.abs((newCues[i]!.arrangementPos ?? 0) - (cue.arrangementPos ?? 0));
    newCues.forEach((c, i) => {
      if (c.itemIndex !== itemIndex || c.sectionId !== cue.sectionId || c.slideId !== cue.slideId) return;
      if (best === undefined || off(i) < off(best)) best = i;
    });
    return best;
  };
  if (active && shownCues(s).some((i) => s.cues[i]?.itemIndex === itemIndex && place(i) === undefined))
    return s;
  const remap = (idx: number): number => {
    const oldItem = s.cues[idx]?.itemIndex;
    if (active && oldItem === itemIndex) return place(idx) ?? idx;
    if (oldItem === undefined || oldItem < itemIndex) return idx;
    return idx + delta;
  };
  const live = s.live !== undefined ? remap(s.live) : undefined;
  const back = s.back && { ...s.back, cueIndex: remap(s.back.cueIndex) };
  // A picked cue of the arranged item itself has no place in the new list: the default is armed.
  const armed =
    s.armed !== undefined && s.cues[s.armed]?.itemIndex !== itemIndex
      ? rearm(s, newCues, live, remap(s.armed))
      : defaultArmed(newCues, live, back);
  const slideContent = s.layers.slide.content
    ? { ...s.layers.slide.content, cueIndex: remap(s.layers.slide.content.cueIndex) }
    : null;
  const mediaContent = s.layers.media.content
    ? { ...s.layers.media.content, cueIndex: remap(s.layers.media.content.cueIndex) }
    : null;
  const audioContent = s.audio.content
    ? {
        ...s.audio.content,
        cueIndex: remap(s.audio.content.cueIndex),
        ...(s.audio.content.untilCue !== undefined ? { untilCue: remap(s.audio.content.untilCue) } : {}),
        ...(s.audio.content.fromCue !== undefined ? { fromCue: remap(s.audio.content.fromCue) } : {}),
      }
    : null;
  return {
    ...s,
    resolved: nextResolved,
    cues: newCues,
    live,
    armed,
    layers: {
      ...s.layers,
      slide: slideContent ? { ...s.layers.slide, content: slideContent } : s.layers.slide,
      media: mediaContent ? { ...s.layers.media, content: mediaContent } : s.layers.media,
    },
    audio: audioContent ? { ...s.audio, content: audioContent } : s.audio,
  };
}

function applyItemHideSlides(s: LiveState, itemId: string, hiddenSlides: string[]): LiveState {
  if (s.mode !== 'live' || !s.resolved) return s;
  const items = s.resolved.playlist.items;
  const itemIndex = findDeck(items, itemId)?.index;
  if (itemIndex === undefined) return s;
  // Avoid shifting slide-owned audio untilCue while that item's slide sound is playing. A loop's music lasts to the end
  // of the loop whatever is hidden.
  const a = s.audio.content;
  if (a?.slideOwned && a.fromCue === undefined && s.cues[a.cueIndex]?.itemIndex === itemIndex) return s;
  const nextResolved: ResolvedPlaylist = {
    ...s.resolved,
    playlist: {
      ...s.resolved.playlist,
      items: changeDeck(items, itemId, (d) => {
        const { hiddenSlides: _h, ...rest } = d;
        return (hiddenSlides.length ? { ...rest, hiddenSlides: [...hiddenSlides] } : rest) as typeof d;
      }),
    },
  };
  const cues = changedCues(s, nextResolved);
  return { ...s, resolved: nextResolved, cues, armed: rearm(s, cues, s.live) };
}

type TextEdit = NonNullable<LiveState['pendingTextEdits']>[number];

/** Whether the slide is on the screens, or is the live cue's (which a GO shows again after a Clear slide). */
function slideOnAir(s: LiveState, presentationId: string, slideId: string): boolean {
  const on = s.layers.slide.content;
  if (on?.presentationId === presentationId && on.slideId === slideId) return true;
  const cue = s.live === undefined ? undefined : s.cues[s.live];
  return cue?.presentationId === presentationId && cue.slideId === slideId;
}

/** The native text object a live text fix names, or undefined (no such slide or object, a title or picture slide). */
function textEditTarget(s: LiveState, e: TextEdit) {
  const pres = s.resolved?.presentations[e.presentationId];
  if (!pres || isTitleSlideId(e.slideId)) return undefined;
  for (const sec of pres.sections)
    for (const sl of sec.slides) {
      if (sl.id !== e.slideId) continue;
      if (sl.pptx?.class === 'picture') return undefined;
      const o = sl.objects.find((x) => x.id === e.objectId);
      return o?.type === 'text' ? o : undefined;
    }
  return undefined;
}

/**
 * The typo hotfix (ADR 0015). The words of a slide the congregation is reading never change under them, so a fix
 * for the slide on air (the same slide repeated later in the service, a chorus, is that slide) waits in
 * `pendingTextEdits` until the slide has left (`settleTextEdits`); any other is made at once. A newer fix of the
 * same text replaces the waiting one; past `PENDING_TEXT_EDITS_MAX` waiting fixes a new one is refused.
 */
function applySlideEditText(s: LiveState, e: TextEdit & { k?: unknown }): LiveState {
  if (s.mode !== 'live' || !s.resolved) return s;
  const edit: TextEdit = {
    presentationId: e.presentationId,
    slideId: e.slideId,
    objectId: e.objectId,
    text: e.text,
  };
  if (!textEditTarget(s, edit)) return s;
  const same = (x: TextEdit) =>
    x.presentationId === edit.presentationId && x.slideId === edit.slideId && x.objectId === edit.objectId;
  const others = (s.pendingTextEdits ?? []).filter((x) => !same(x));
  if (!slideOnAir(s, edit.presentationId, edit.slideId)) {
    // made now: an older fix of the same text that was still waiting is superseded
    const made = editTextNow(s, edit);
    if (others.length === (s.pendingTextEdits?.length ?? 0)) return made;
    return withPending(made, others);
  }
  if (others.length >= PENDING_TEXT_EDITS_MAX) return s;
  return withPending(s, [...others, edit]);
}

function withPending(s: LiveState, pending: TextEdit[]): LiveState {
  const out: LiveState = { ...s, pendingTextEdits: pending };
  if (!pending.length) delete out.pendingTextEdits;
  return out;
}

/**
 * `s` with every waiting text fix made whose slide is off air (`all`: every one, wherever its slide is, which is
 * what End service saves to the library). A fix that can no longer be made is dropped, never kept waiting.
 */
export function settleTextEdits(s: LiveState, all = false): LiveState {
  const pending = s.pendingTextEdits;
  if (!pending?.length) return s;
  let out = s;
  const waiting: TextEdit[] = [];
  for (const e of pending) {
    if (!all && slideOnAir(out, e.presentationId, e.slideId)) waiting.push(e);
    else out = editTextNow(out, e);
  }
  return waiting.length === pending.length ? s : withPending(out, waiting);
}

/**
 * The text of `e`'s object set to `e.text` as typing the change would (`editText`: the runs and paragraph styles
 * follow it, so a fix beside a coloured word or in a numbered list keeps both).
 */
function editTextNow(s: LiveState, e: TextEdit): LiveState {
  const { presentationId, slideId, objectId, text } = e;
  if (s.mode !== 'live' || !s.resolved) return s;
  const pres = s.resolved.presentations[presentationId];
  if (!pres || isTitleSlideId(slideId)) return s;
  let found = false;
  const sections = pres.sections.map((sec) => {
    let secChanged = false;
    const slides = sec.slides.map((sl) => {
      if (sl.id !== slideId) return sl;
      if (sl.pptx?.class === 'picture') return sl;
      const objIdx = sl.objects.findIndex((o) => o.id === objectId && o.type === 'text');
      if (objIdx < 0) return sl;
      const objects = sl.objects.map((o, idx) => {
        if (idx !== objIdx || o.type !== 'text') return o;
        const next = editText(o, text);
        if (next === o) return o;
        found = true;
        // 0.16.0 N4: an edited box loses its import mark (`fitHold`) and is fitted again (design/27 §11).
        return withoutFitHold(next);
      });
      if (!found) return sl;
      secChanged = true;
      return { ...sl, objects };
    });
    return secChanged ? { ...sec, slides } : sec;
  });
  if (!found) return s;
  // Q152: the slide's picture rows (the go-live ones, stand-bys and those baked during the service) show the words
  // the fix replaced: they go stale, so a screen draws the slide live until it is rendered again. A fix that would
  // pass the bound is refused (a stale row must never fit again).
  const stale = [...(s.stalePictures ?? [])];
  for (const r of [...(s.resolved.prerenders ?? []), ...(s.prerendered ?? [])])
    if (r.presentationId === presentationId && r.slideId === slideId && !isStale({ stalePictures: stale }, r))
      stale.push({ presentationId, slideId, key: r.key });
  if (stale.length > STALE_PICTURES_MAX) return s;
  const nextResolved: ResolvedPlaylist = {
    ...s.resolved,
    presentations: withDeck(s.resolved.presentations, presentationId, { ...pres, sections }),
  };
  const cues = changedCues(s, nextResolved);
  const others = (s.fixedTexts ?? []).filter(
    (x) => x.presentationId !== presentationId || x.slideId !== slideId || x.objectId !== objectId,
  );
  return {
    ...s,
    resolved: nextResolved,
    cues,
    fixedTexts: [...others, { presentationId, slideId, objectId }].slice(-FIXED_TEXTS_MAX),
    ...(stale.length !== (s.stalePictures?.length ?? 0) ? { stalePictures: stale } : {}),
  };
}

/** Q152: whether a picture row of a slide was made of words a live text fix replaced. */
export function isStale(
  s: Pick<LiveState, 'stalePictures'>,
  r: { presentationId: string; slideId: string; key: string },
): boolean {
  return (s.stalePictures ?? []).some(
    (x) => x.key === r.key && x.slideId === r.slideId && x.presentationId === r.presentationId,
  );
}

function goTo(s: LiveState, index: number, at: number): LiveState {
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

/** What a state that starts afresh keeps: which drawing the last countdown had. */
const turnOf = (s: LiveState): Pick<LiveState, 'countdownTurn'> =>
  s.countdownTurn === undefined ? {} : { countdownTurn: s.countdownTurn };

/** `s` with the next drawing, where the background that comes up is a drawn countdown. */
const countdownUp = (s: LiveState, mediaId: string, at: number): LiveState =>
  s.resolved?.media[mediaId]?.countdown ? { ...s, countdownTurn: nextCountdownTurn(s.countdownTurn, at) } : s;

/** Whether the background on the screens is a drawn countdown timer (design/38). */
const onCountdown = (s: LiveState): boolean => {
  const id = s.layers.background.content?.mediaId;
  return !!id && !!s.resolved?.media[id]?.countdown;
};

function shouldAutoClearCountdown(s: LiveState, nextCue: Cue, activeTimerId: string | undefined): boolean {
  if (!activeTimerId || s.live === undefined) return false;
  const prevCue = s.cues[s.live];
  if (!prevCue || prevCue.itemId === nextCue.itemId) return false;
  if (prevCue.kind === 'timer') return false;
  const prevItemStartedIt = s.cues.some(
    (c) => c.itemId === prevCue.itemId && c.kind !== 'timer' && c.timerId === activeTimerId,
  );
  if (prevItemStartedIt) return true;
  return prevCue.autoAdvanceMs !== undefined && nextCue.autoAdvanceMs === undefined;
}

/**
 * The media layer as slide cue `index` goes live (design/27 §8 "Reducer"): the slide's own video in its
 * object's box, restarted on every entry as PowerPoint does, paused at 0 for a click start (F8 plays it). It
 * changes with the slide's transition, so the outgoing clip plays on through the fade. A slide without one
 * clears the layer, as every slide always has.
 */
function slideMediaLayer(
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
function cueAudio(out: LiveState, cue: Cue, index: number, at: number): LayerState<AudioContent> {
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

// ---- music (design/41) ----

/** The music playlist a slide or an item starts as cue `index` goes live; one that plays already plays on. */
function listStarts(s: LiveState, id: string, index: number, at: number): LayerState<AudioContent> {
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

const isMusic = (a: AudioContent | null): a is AudioContent & { fromCue: number } => a?.fromCue !== undefined;

/** The loop whose music `a` is. */
function loopOfMusic(s: LiveState, a: Pick<AudioContent, 'fromCue'>) {
  const item = s.resolved?.playlist.items[s.cues[a.fromCue ?? -1]?.itemIndex ?? -1];
  return item?.kind === 'loop' ? item : undefined;
}

/** Song and position to begin at: where the loop was when it was left. */
function placed(s: LiveState, cue: Cue, at: number): Partial<AudioContent> {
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
function nextSong(s: LiveState, a: AudioContent, at: number): LayerState<AudioContent> {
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
function musicLeft(prev: LiveState, next: LiveState): LiveState {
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
function musicReach(s: LiveState): LiveState {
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
function fadeOut(s: LiveState, at: number): LiveState {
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

function playMusic(s: LiveState, at: number): LiveState {
  if (!musicFaded(s) || s.live === undefined) return s;
  const { itemId, itemIndex, holdsMusic } = s.cues[s.live]!;
  const { off: _o, ...place } = s.music![itemId]!;
  const out = { ...s, music: { ...s.music, [itemId]: place } };
  const cue = s.cues.find((c) => c.itemIndex === itemIndex && c.slideAudio?.fromCue !== undefined);
  // Under a video with sound it comes with the next entry.
  return !cue || holdsMusic ? out : { ...out, audio: cueAudio(out, cue, s.live, at) };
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

/** Whether a slide-owned sound is heard at cue `index`. */
const inSoundRange = (a: AudioContent, index: number): boolean =>
  index >= (a.fromCue ?? a.cueIndex) && index <= (a.untilCue ?? a.cueIndex);

/** Music as a video with sound begins (`Cue.holdsMusic`): it waits, and goes on with what comes next. */
function musicWaits(audio: LayerState<AudioContent>, at: number, seq: number): LayerState<AudioContent> {
  const a = audio.content;
  if (!a || (a.fromCue === undefined && !a.list) || a.state !== 'playing') return audio;
  return {
    content: { ...a, state: 'paused', positionMs: Math.max(0, at - a.startedAt), waits: true },
    at,
    seq,
  };
}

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
function keepSlideAudio(
  audio: LayerState<AudioContent>,
  index: number,
  at: number,
  seq: number,
): LayerState<AudioContent> {
  const a = audio.content;
  if (!a?.slideOwned) return audio;
  return inSoundRange(a, index) ? audio : { content: null, at, seq };
}

function applyAction(s: LiveState, action: ActionId, at: number): LiveState {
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
function setBlackout(s: LiveState, on: boolean): LiveState {
  if (on === !!s.blackout || (on && s.mode !== 'live')) return s;
  if (on) return { ...s, blackout: true };
  const { blackout: _, ...rest } = s;
  return rest;
}

function setBlankText(s: LiveState, on: boolean, at: number): LiveState {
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

function clear(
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

function mediaTransport(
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

/** Apply many events. */
export function reduceAll(s: LiveState, events: LiveEvent[]): LiveState {
  return events.reduce(reduce, s);
}

/**
 * For loops and slides with a timing: when the live cue should auto-advance and to which cue: the next cue of the item
 * that is not hidden, wrapping within the item (a hidden slide a click showed advances too). Returns null
 * when the live cue does not auto-advance, its layer is not showing it, or every cue of the item is
 * hidden. A video of a loop moves on when it ends (`media.ended`); this is the latest time for it, in case nobody
 * reports that, and there is none while it is paused.
 */
export function autoAdvance(s: LiveState): { dueAt: number; target: number } | null {
  if (s.live === undefined) return null;
  const cue = s.cues[s.live];
  if (!cue?.autoAdvanceMs && !cue?.advanceMs) return null;
  if (cue.kind === 'media') {
    const m = s.layers.media.content;
    if (!m || m.cueIndex !== s.live || m.state !== 'playing' || !cue.autoAdvanceMs) return null;
    const target = nextInLoop(s, cue);
    return target === undefined ? null : { dueAt: m.startedAt + cue.autoAdvanceMs, target };
  }
  const slide = s.layers.slide.content;
  if (!slide || slide.cueIndex !== s.live) return null;
  if (!cue.autoAdvanceMs) {
    // A slide's own timing outside a loop (design/36): on to the item's next slide, once its clicks are made and what
    // the last one started has ended; the item's last slide stays.
    if (stepOn(s) !== undefined) return null;
    const target = nextShownCue(s.cues, onward(s.live, s));
    if (target === undefined || s.cues[target]!.itemIndex !== cue.itemIndex) return null;
    const played = s.step ? s.step.at + (cue.stepMs?.[s.step.n] ?? 0) : 0;
    return { dueAt: Math.max(s.layers.slide.at + cue.advanceMs!, played), target };
  }
  const target = nextInLoop(s, cue);
  return target === undefined ? null : { dueAt: s.layers.slide.at + cue.autoAdvanceMs, target };
}

/** The cue after `cue` in its loop: the next that is not hidden, from the start again after the last; itself when alone. */
function nextInLoop(s: LiveState, cue: Cue): number | undefined {
  const sameItem = s.cues.filter((c) => c.itemIndex === cue.itemIndex);
  const pos = sameItem.findIndex((c) => c.index === cue.index);
  for (let k = 1; k <= sameItem.length; k++) {
    const c = sameItem[(pos + k) % sameItem.length]!;
    if (!isHiddenCue(c)) return c.index;
  }
  return undefined;
}

/** The cue that is live, if any. */
export function liveCue(s: LiveState): Cue | undefined {
  return s.live === undefined ? undefined : s.cues[s.live];
}

/** Resolve a cue's slide object from the resolved playlist. */
export function slideFor(s: LiveState, presentationId: string, slideId: string) {
  const p = s.resolved?.presentations[presentationId];
  if (!p) return undefined;
  for (const sec of p.sections) for (const sl of sec.slides) if (sl.id === slideId) return sl;
  if (p.kind === 'song' && p.meta?.titleSlide && isTitleSlideId(slideId)) return songTitleSlide(p);
  return undefined;
}

// ---- Guards against malformed input (hub journal corruption, a stale client, a hostile peer) ----

function isObj(x: unknown): x is Record<string, unknown> {
  return typeof x === 'object' && x !== null && !Array.isArray(x);
}
function isNum(x: unknown): x is number {
  return typeof x === 'number' && Number.isFinite(x);
}
function isLayer(x: unknown): boolean {
  return (
    isObj(x) && 'content' in x && isNum(x.at) && isNum(x.seq) && (x.content === null || isObj(x.content))
  );
}
function isIndex(x: unknown): boolean {
  return x === undefined || (isNum(x) && Number.isInteger(x) && x >= 0);
}

/**
 * Cheap structural check of a LiveState (every field the reducer and renderers dereference without a guard).
 * Not a full schema validation: cue and content internals are not inspected.
 */
export function isLiveStateShape(x: unknown): x is LiveState {
  if (!isObj(x)) return false;
  if (!isNum(x.seq) || (x.mode !== 'idle' && x.mode !== 'live')) return false;
  if (!Array.isArray(x.cues) || !isIndex(x.live) || !isIndex(x.armed)) return false;
  const layers = x.layers;
  if (!isObj(layers)) return false;
  for (const k of ['background', 'slide', 'lowerThird', 'media'] as const)
    if (!isLayer(layers[k])) return false;
  const props = x.props;
  if (!isObj(props) || typeof props.logo !== 'boolean' || !isNum(props.at) || !isNum(props.seq)) return false;
  if (!isLayer(x.audio)) return false;
  if (!isObj(x.timers) || !Array.isArray(x.messages) || typeof x.black !== 'boolean') return false;
  if (x.music !== undefined && !isObj(x.music)) return false;
  if (x.stageTimer !== undefined) {
    const t = x.stageTimer;
    if (!isObj(t) || !isNum(t.lengthMs) || !isNum(t.elapsedMs) || typeof t.running !== 'boolean')
      return false;
    if (t.running && !isNum(t.startedAt)) return false;
  }
  if (x.stageTimers !== undefined && !isObj(x.stageTimers)) return false;
  if (x.step !== undefined && !(isObj(x.step) && isIndex(x.step.n) && isNum(x.step.at))) return false;
  if (!isIndex(x.countdownTurn)) return false;
  if (x.blankText !== undefined && typeof x.blankText !== 'boolean') return false;
  if (x.blackout !== undefined && typeof x.blackout !== 'boolean') return false;
  if (x.back !== undefined && !(isObj(x.back) && typeof x.back.itemId === 'string' && isNum(x.back.cueIndex)))
    return false;
  if (x.held !== undefined && !(isObj(x.held) && isObj(x.held.deck) && Array.isArray(x.held.deck.sections)))
    return false;
  if (x.prerendered !== undefined && !Array.isArray(x.prerendered)) return false;
  if (x.drawOverride !== undefined && !Array.isArray(x.drawOverride)) return false;
  if (x.stalePictures !== undefined && !Array.isArray(x.stalePictures)) return false;
  if (x.pendingTextEdits !== undefined && !Array.isArray(x.pendingTextEdits)) return false;
  if (x.resolved !== undefined) {
    const r = x.resolved;
    if (!isObj(r) || !isObj(r.playlist) || !Array.isArray(r.playlist.items)) return false;
    if (!isObj(r.presentations) || !isObj(r.media)) return false;
  }
  return true;
}

/** Cheap structural check of a LiveEvent: a known kind and the fields the reducer dereferences. */
export function isLiveEventShape(x: unknown): x is LiveEvent {
  if (!isObj(x) || typeof x.k !== 'string') return false;
  const needsAt =
    x.k !== 'goLive' &&
    x.k !== 'select' &&
    x.k !== 'message.dismiss' &&
    x.k !== 'message.clear' &&
    x.k !== 'prerender.add' &&
    x.k !== 'prerender.use' &&
    x.k !== 'item.skip' &&
    x.k !== 'item.band' &&
    x.k !== 'looks.show' &&
    x.k !== 'item.arrange' &&
    x.k !== 'item.hideSlides' &&
    x.k !== 'slide.editText';
  if (needsAt && !isNum(x.at)) return false;
  switch (x.k) {
    case 'goLive': {
      const r = x.resolved;
      return (
        isObj(r) &&
        isObj(r.playlist) &&
        Array.isArray(r.playlist.items) &&
        isObj(r.presentations) &&
        isObj(r.media) &&
        (x.keep === undefined || (x.keep === true && isNum(x.at))) &&
        (x.aside === undefined || typeof x.aside === 'string')
      );
    }
    case 'select':
    case 'go':
    case 'media.ended':
    case 'audio.ended':
      return isNum(x.cueIndex);
    case 'goToSection':
      return isNum(x.sectionIndex);
    case 'clear':
      return typeof x.layer === 'string';
    case 'blankText':
    case 'blackout':
      return x.on === undefined || typeof x.on === 'boolean';
    case 'lowerThird':
      return typeof x.text === 'string';
    case 'timer.start':
    case 'timer.stop':
    case 'timer.reset':
      return typeof x.timerId === 'string';
    case 'stageTimer.start':
      return isNum(x.lengthMs) && typeof x.warn === 'boolean';
    case 'stageTimer.warn':
      return typeof x.on === 'boolean';
    case 'stageTimer.stop':
    case 'stageTimer.resume':
    case 'stageTimer.reset':
    case 'stageTimer.clear':
      return true;
    case 'message.send':
      return typeof x.id === 'string' && typeof x.text === 'string';
    case 'message.dismiss':
      return typeof x.id === 'string';
    case 'prerender.add':
      return (
        typeof x.presentationId === 'string' &&
        typeof x.slideId === 'string' &&
        typeof x.key === 'string' &&
        typeof x.file === 'string' &&
        isNum(x.size)
      );
    case 'prerender.use':
      return typeof x.presentationId === 'string' && typeof x.slideId === 'string';
    case 'item.skip':
      return typeof x.itemId === 'string' && typeof x.skipped === 'boolean';
    case 'looks.show':
      return (
        Array.isArray(x.looks) &&
        (x.media === undefined || Array.isArray(x.media)) &&
        (x.fonts === undefined || Array.isArray(x.fonts))
      );
    case 'item.arrange':
      return typeof x.itemId === 'string' && (x.sections === null || Array.isArray(x.sections));
    case 'item.band':
      return typeof x.itemId === 'string' && (x.band === null || isObj(x.band));
    case 'rehearse':
    case 'rehearse.audience':
      return typeof x.on === 'boolean';
    case 'item.hideSlides':
      return typeof x.itemId === 'string' && Array.isArray(x.hiddenSlides);
    case 'slide.editText':
      return (
        typeof x.presentationId === 'string' &&
        typeof x.slideId === 'string' &&
        typeof x.objectId === 'string' &&
        typeof x.text === 'string'
      );
    case 'endService':
    case 'next':
    case 'prev':
    case 'nextItem':
    case 'prevItem':
    case 'logo':
    case 'media.play':
    case 'media.pause':
    case 'media.restart':
    case 'audio.stop':
    case 'music.next':
    case 'music.play':
    case 'message.clear':
      return true;
    default:
      return false;
  }
}

export type ReduceErrorHandler = (error: unknown, event: unknown) => void;

/**
 * `reduce` that never throws: a malformed event, or one the reducer cannot apply, is reported through
 * `onError` and the previous state is returned unchanged. Hub, outputs and the operator use this on every
 * message that arrives over the wire; the pure `reduce` stays for code that owns its inputs.
 */
export function safeReduce(prev: LiveState, event: unknown, onError?: ReduceErrorHandler): LiveState {
  try {
    if (!isLiveEventShape(event)) throw new TypeError(`malformed live event: ${describe(event)}`);
    const next = reduce(prev, event);
    if (!isLiveStateShape(next)) throw new TypeError('reducer produced a malformed state');
    return next;
  } catch (e) {
    onError?.(e, event);
    return prev;
  }
}

function describe(x: unknown): string {
  try {
    const s = JSON.stringify(x);
    return s === undefined ? String(x) : s.length > 120 ? `${s.slice(0, 119)}…` : s;
  } catch {
    return String(x);
  }
}

/** Pending-event rebasing for optimistic clients. */
export class OptimisticState {
  confirmed: LiveState;
  /** Called when a message could not be applied (malformed event or state); the state is left unchanged. */
  onError?: ReduceErrorHandler;
  private pending: { id: string; event: LiveEvent }[] = [];
  constructor(initial: LiveState = initialState()) {
    this.confirmed = initial;
  }
  get view(): LiveState {
    return this.pending.reduce((st, p) => safeReduce(st, p.event, this.onError), this.confirmed);
  }
  get pendingCount(): number {
    return this.pending.length;
  }
  propose(id: string, event: LiveEvent): void {
    this.pending.push({ id, event });
  }
  /**
   * A hub delta arrived. Returns false on a sequence gap or an event this client could not apply (the hub
   * did, so the states diverged): the caller must resync either way.
   */
  applyDelta(fromSeq: number, event: LiveEvent, ackId?: string): boolean {
    if (fromSeq !== this.confirmed.seq) return false;
    let failed = false;
    const next = safeReduce(this.confirmed, event, (e, ev) => {
      failed = true;
      this.onError?.(e, ev);
    });
    if (failed) return false;
    this.confirmed = next;
    if (ackId) this.pending = this.pending.filter((p) => p.id !== ackId);
    return true;
  }
  ack(id: string): void {
    this.pending = this.pending.filter((p) => p.id !== id);
  }
  reject(id: string): void {
    this.pending = this.pending.filter((p) => p.id !== id);
  }
  /** Replace the confirmed state (full state from the hub). A malformed state is reported and ignored. */
  replace(state: LiveState): boolean {
    if (!isLiveStateShape(state)) {
      this.onError?.(new TypeError('malformed live state'), state);
      return false;
    }
    this.confirmed = state;
    this.pending = [];
    return true;
  }
}
export * from './actions.ts';
export * from './invariants.ts';
