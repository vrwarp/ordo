import {
  actionsOf,
  headerIndexOf,
  type LiveState,
  type PlaylistItem,
  type StageTimer,
  type StageTimerSpec,
  stageTimerOf,
  stageTimerWaits,
  type TriggerAction,
} from '@ordo/domain';

/*
 * The stage timers that come with playlist items (design/16 "Stage timer"). One is on the stage at a time. It starts with
 * its item, a section's with the first of its items (design/47), and leaves at the next header, or when another one starts; it counts on underneath, so that whoever goes
 * back there finds the right time.
 */

type Timers = Pick<LiveState, 'stageTimer' | 'stageTimers'>;

const itemsOf = (s: LiveState): readonly PlaylistItem[] => s.resolved?.playlist.items ?? [];
const specOf = (it: PlaylistItem | undefined): StageTimerSpec | undefined =>
  it && 'stageTimer' in it ? it.stageTimer : triggerTimer(it);

type TimerAction = Extract<TriggerAction, { do: 'stageTimer' }>;
/** That of a section (design/47), by its header, or of a trigger row. */
const triggerTimer = (it: PlaylistItem | undefined): StageTimerSpec | undefined => {
  const a = actionsOf(it).find((x) => x.do === 'stageTimer');
  return a && specOfAction(a);
};
const specOfAction = ({ do: _d, ...spec }: TimerAction): StageTimerSpec => spec;

const group = headerIndexOf;
const groupOf = (s: LiveState, itemId: string): number | undefined => {
  const items = itemsOf(s);
  const i = items.findIndex((it) => it.id === itemId);
  return i < 0 ? undefined : group(items, i);
};

/** Both fields as they are in `s`, for a spread over another state. */
export const stageTimersOf = (s: Timers): Timers => ({
  stageTimer: s.stageTimer,
  stageTimers: s.stageTimers,
});

/** With what is on the stage taken off it: an item's that began counts on underneath. */
export function stageTimerAside(s: Timers): Timers {
  const t = s.stageTimer;
  return {
    stageTimer: undefined,
    stageTimers:
      t?.itemId !== undefined && !stageTimerWaits(t) ? { ...s.stageTimers, [t.itemId]: t } : s.stageTimers,
  };
}

/** Without the hidden timers under the same header as `itemId`. */
export function withoutGroup(s: LiveState, itemId: string): LiveState {
  if (!s.stageTimers) return s;
  const at = groupOf(s, itemId);
  const left = Object.entries(s.stageTimers).filter(([id]) => id !== itemId && groupOf(s, id) !== at);
  return { ...s, stageTimers: Object.fromEntries(left) };
}

/** The timers as cue `index` goes live after cue `from`. */
export function stageTimerAt(s: LiveState, from: number | undefined, index: number, at: number): LiveState {
  const cue = s.cues[index]!;
  const items = itemsOf(s);
  const spec = specOf(items[cue.itemIndex]);
  const prev = from === undefined ? undefined : s.cues[from];
  const entering = prev?.itemId !== cue.itemId;
  const here = group(items, cue.itemIndex);
  const header = items[here];
  const before = prev ? groupOf(s, prev.itemId) : undefined;
  const ofSection = header && before !== here && !s.ran?.by[header.id] ? specOf(header) : undefined;
  if (!spec && !ofSection && !s.stageTimer && !s.stageTimers) return s;
  let t: Timers = stageTimersOf(s);

  if (entering && t.stageTimer?.itemId !== undefined && t.stageTimer.itemId !== cue.itemId) {
    const was = t.stageTimer;
    // To a time of day it is the time of its item, but for an item that is only a timer: what follows is shown under it.
    const only = was.timeOfDay !== undefined && items.find((it) => it.id === was.itemId)?.kind !== 'timer';
    if (only || stageTimerWaits(was) || groupOf(s, was.itemId!) !== here) t = stageTimerAside(t);
  }
  // The section begins here, the first time; an item with a timer of its own takes over from it.
  if (ofSection) t = put(t, { ...stageTimerOf(ofSection, header!.id), running: true, startedAt: at });
  if (spec) {
    const shown = t.stageTimer?.itemId === cue.itemId;
    const own = shown ? t.stageTimer : t.stageTimers?.[cue.itemId];
    if (entering && (!own || stageTimerWaits(own))) {
      t = put(t, { ...stageTimerOf(spec, cue.itemId), running: true, startedAt: at });
    } else if (own && !stageTimerWaits(own)) {
      // One that somebody started by hand stays.
      if (!shown && entering && (!t.stageTimer || t.stageTimer.itemId !== undefined)) t = put(t, own);
    }
  }
  if (entering && !t.stageTimer && t.stageTimers) {
    // Back among the items it was for: the one that began last.
    const last = Object.values(t.stageTimers)
      .filter((x) => x.timeOfDay === undefined && groupOf(s, x.itemId!) === here)
      .sort((a, b) => (b.startedAt ?? 0) - (a.startedAt ?? 0))[0];
    if (last) t = put(t, last);
  }
  return tidy({ ...s, ...t });
}

/** The timer of a section or a trigger row from its whole length: somebody had it run. */
export const startTriggerTimer = (s: LiveState, id: string, a: TimerAction, at: number): LiveState =>
  tidy({
    ...s,
    ...put(stageTimersOf(s), { ...stageTimerOf(specOfAction(a), id), running: true, startedAt: at }),
  });

/** With `next` on the stage. */
function put(t: Timers, next: StageTimer): Timers {
  const { stageTimers } = stageTimerAside(t);
  const { [next.itemId!]: _n, ...rest } = stageTimers ?? {};
  return { stageTimer: next, stageTimers: rest };
}

function tidy(s: LiveState): LiveState {
  const out = { ...s };
  if (!out.stageTimer) delete out.stageTimer;
  if (!out.stageTimers || !Object.keys(out.stageTimers).length) delete out.stageTimers;
  return out;
}

/** After **Update show**: a timer that was changed there is changed where it counts, with the time that it has used. */
export function retimed(was: LiveState, now: LiveState, at: number): LiveState {
  const before = new Map(itemsOf(was).map((it) => [it.id, specOf(it)]));
  const after = new Map(itemsOf(now).map((it) => [it.id, specOf(it)]));
  const changed = (t: StageTimer, shown: boolean): StageTimer | undefined => {
    if (t.itemId === undefined) return t;
    // What is on the stage stays when its item is gone; one that is hidden has nowhere left to come up.
    if (!after.has(t.itemId)) return shown ? t : undefined;
    const spec = after.get(t.itemId);
    const old = before.get(t.itemId);
    if (!spec) return old ? undefined : t;
    if (JSON.stringify(spec) === JSON.stringify(old)) return t;
    const { timeOfDay: _t, pastZero: _p, ...rest } = t;
    const { lengthMs, timeOfDay, pastZero, warn } = stageTimerOf(spec, t.itemId);
    const next: StageTimer = {
      ...rest,
      lengthMs,
      ...(timeOfDay !== undefined ? { timeOfDay } : {}),
      ...(pastZero === false ? { pastZero } : {}),
      // Somebody may have switched it at the desk.
      warn: spec.warn === old?.warn ? t.warn : warn,
    };
    return timeOfDay !== undefined && stageTimerWaits(next)
      ? { ...next, running: true, startedAt: at }
      : next;
  };
  const shown = now.stageTimer && changed(now.stageTimer, true);
  const hidden = Object.entries(now.stageTimers ?? {}).flatMap(([id, t]) => {
    const next = changed(t, false);
    return next ? [[id, next] as const] : [];
  });
  const out = tidy({ ...now, stageTimer: shown, stageTimers: Object.fromEntries(hidden) });
  const cue = out.live === undefined ? undefined : out.cues[out.live];
  const header = cue && itemsOf(now)[group(itemsOf(now), cue.itemIndex)];
  // So has its section, which ran without one. One that is new here waits until somebody runs it, or comes back to it.
  if (header && now.ran?.by[header.id] && after.get(header.id) && !before.get(header.id) && !out.stageTimer) {
    const a = actionsOf(header).find((x) => x.do === 'stageTimer');
    if (a) return startTriggerTimer(out, header.id, a, at);
  }
  // The item on the screens has one now, and had none.
  return cue && after.get(cue.itemId) && !before.get(cue.itemId) && !out.held?.gone
    ? stageTimerAt(out, undefined, out.live!, at)
    : out;
}
