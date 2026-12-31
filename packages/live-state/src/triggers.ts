import {
  actionsOf,
  type Cue,
  headerIndexOf,
  LIGHT_STEP_IDS,
  type LiveState,
  lightSteps,
  type MusicPlaylist,
  type PlaylistItem,
  type TriggerAction,
  type TriggersRan,
} from '@ordo/domain';
import { fadeOut, listStarts } from './music.ts';
import { clear, setBlackout } from './screen.ts';
import { startTriggerTimer } from './stageTimers.ts';

/*
 * What sections, items and trigger rows do as they begin (design/47 §4, §5; part of the reducer, reduce.ts).
 *
 * The first time, all of it. Coming back, only what says how something is: the stage layout, a preset that names a look, a
 * clear. A scene on or back, music and a timer are done once, unless somebody has the trigger run again.
 */

export const nothingRan = (since: number): TriggersRan => ({ since, n: 0, steps: 0, by: {} });

const itemsOf = (s: LiveState): readonly PlaylistItem[] => s.resolved?.playlist.items ?? [];
const countdownId = (ownerId: string) => `${ownerId}-timer`;

const playable = (s: LiveState, list: MusicPlaylist | undefined) =>
  !!list?.songs.some((x) => s.resolved?.media[x.mediaId]);

/** One action; `cue` is the live one. */
function act(
  s: LiveState,
  a: TriggerAction,
  id: string,
  index: number,
  at: number,
  again: boolean,
): LiveState {
  switch (a.do) {
    case 'lights':
      // Whoever has the lights sends them (`TriggerRun.presets`).
      return s;
    case 'stageLook':
      return { ...s, stageLook: a.lookId };
    case 'music': {
      if (a.play === undefined) return s.audio.content ? fadeOut(s, at) : s;
      if (
        again ||
        !playable(
          s,
          s.resolved?.playlist.music?.find((l) => l.id === a.play),
        )
      )
        return s;
      return { ...s, audio: listStarts(s, a.play, index, at) };
    }
    case 'clear': {
      if (a.what === 'messages') return again ? s : { ...s, messages: [] };
      if (a.what === 'background') {
        const shown = s.layers.background.content;
        // What comes up with this cue goes on as it is.
        return shown && shown.mediaId !== s.cues[index]?.backgroundMediaId ? clear(s, 'background', at) : s;
      }
      return clear(s, a.what === 'words' ? 'slide' : 'all', at);
    }
    case 'countdown': {
      const timerId = countdownId(id);
      const { [timerId]: had } = s.timers;
      const timers =
        again && had
          ? s.timers
          : { ...s.timers, [timerId]: { id: timerId, spec: a.timer, running: true, startedAt: at } };
      if (a.timer.kind === 'elapsed') return { ...s, timers };
      return { ...s, timers, props: { ...s.props, countdownTimerId: timerId, at, seq: s.seq } };
    }
    case 'screen':
      if (a.what === 'black') return setBlackout(s, true);
      return { ...s, props: { ...s.props, logo: true, at, seq: s.seq } };
    // It comes and goes with the other stage timers (stageTimers.ts).
    case 'stageTimer':
      return s;
  }
}

/** The actions of `id` run; `whole`: also what is done once and was. */
function run(
  s: LiveState,
  id: string,
  actions: readonly TriggerAction[],
  index: number,
  at: number,
  whole = false,
): LiveState {
  if (!actions.length) return s;
  const ran = s.ran ?? nothingRan(s.seq);
  const before = ran.by[id];
  const again = !!before && !whole;
  let out = s;
  // What is cleared goes first: what the same trigger brings stays.
  for (const a of actions) if (a.do === 'clear') out = act(out, a, id, index, at, again);
  for (const a of actions) if (a.do !== 'clear') out = act(out, a, id, index, at, again);
  const known = s.resolved?.midiPresets ?? [];
  const lights = actions.filter((a) => a.do === 'lights');
  const sent = lights.filter((a) => {
    const p = known.find((x) => x.id === a.presetId);
    return p && !(again && p.step);
  });
  const n = ran.n + 1;
  return {
    ...out,
    ran: {
      ...ran,
      n,
      steps: ran.steps + lightSteps(sent, known),
      by: {
        ...ran.by,
        [id]: {
          n,
          times: (before?.times ?? 0) + 1,
          at: again ? before.at : at,
          presets: sent.map((a) => a.presetId),
        },
      },
    },
  };
}

/** The countdown of a section or a trigger row goes with its section. */
function countdownLeft(s: LiveState, here: number, at: number): LiveState {
  const id = s.props.countdownTimerId;
  if (!id || !triggerCountdown(s, id)) return s;
  const items = itemsOf(s);
  const owner = items.findIndex((it) => countdownId(it.id) === id);
  if (headerIndexOf(items, owner) === here) return s;
  return { ...s, props: { ...s.props, countdownTimerId: undefined, at, seq: s.seq } };
}

/** Whether the countdown with this id is a section's or a trigger row's. */
export const triggerCountdown = (s: LiveState, timerId: string): boolean =>
  itemsOf(s).some((it) => (it.kind === 'header' || it.kind === 'trigger') && countdownId(it.id) === timerId);

/** What begins with cue `index`, `prev` being the cue before the GO: its section, then its item. */
export function triggersAt(s: LiveState, prev: Cue | undefined, index: number, at: number): LiveState {
  const items = itemsOf(s);
  const cue = s.cues[index]!;
  let out = s;
  const here = headerIndexOf(items, cue.itemIndex);
  const from = prev ? items.findIndex((it) => it.id === prev.itemId) : -1;
  if (from < 0 || headerIndexOf(items, from) !== here) {
    out = countdownLeft(out, here, at);
    const header = items[here];
    if (header) out = run(out, header.id, actionsOf(header), index, at);
  }
  const own = items[cue.itemIndex];
  if (own && prev?.itemId !== cue.itemId) out = run(out, own.id, actionsOf(own), index, at);
  return out;
}

/** Somebody has a trigger run, whether it ran or not. */
export function runTrigger(s: LiveState, itemId: string, at: number): LiveState {
  if (s.mode !== 'live') return s;
  const item = itemsOf(s).find((it) => it.id === itemId);
  const actions = actionsOf(item);
  const timer = actions.find((a) => a.do === 'stageTimer');
  const out = run(s, itemId, actions, s.live ?? -1, at, true);
  return timer ? startTriggerTimer(out, itemId, timer, at) : out;
}

/**
 * How many scenes the lights are behind what is live: those of each section and trigger up to here, less those that were
 * sent. Below zero they are ahead. It says what ordo sent and not what somebody did at the desk.
 */
export function lightsBehind(s: LiveState): number {
  const live = s.live === undefined ? undefined : s.cues[s.live]?.itemIndex;
  if (live === undefined || !s.ran) return 0;
  let due = 0;
  for (const it of itemsOf(s).slice(0, live + 1))
    if (!it.skipped || s.ran.by[it.id]) due += lightSteps(actionsOf(it), s.resolved?.midiPresets);
  return due - s.ran.steps;
}

/** The lights one scene on or back by hand; 0: they are right as they are. */
export function stepLights(s: LiveState, by: -1 | 0 | 1, at: number): LiveState {
  if (s.mode !== 'live') return s;
  const ran = s.ran ?? nothingRan(s.seq);
  if (!by) return { ...s, ran: { ...ran, steps: ran.steps + lightsBehind({ ...s, ran }) } };
  const step = by > 0 ? 'next' : 'prev';
  const id = LIGHT_STEP_IDS[step];
  const preset = s.resolved?.midiPresets?.find((p) => p.step === step);
  if (!preset) return s;
  const n = ran.n + 1;
  return {
    ...s,
    ran: {
      ...ran,
      n,
      steps: ran.steps + by,
      by: {
        ...ran.by,
        [id]: {
          n,
          times: (ran.by[id]?.times ?? 0) + 1,
          at,
          presets: [preset.id],
        },
      },
    },
  };
}

/** After a rehearsal the service has yet to begin: only what is on now ran. Where the lights were moved to, they are. */
export function ranAfterRehearsal(s: LiveState): LiveState {
  if (!s.ran) return s;
  const items = itemsOf(s);
  const live = s.live === undefined ? undefined : s.cues[s.live]?.itemIndex;
  const on = live === undefined ? [] : [items[headerIndexOf(items, live)]?.id, items[live]?.id];
  const by = Object.fromEntries(Object.entries(s.ran.by).filter(([id]) => on.includes(id)));
  return { ...s, ran: { ...s.ran, since: s.seq, by } };
}
