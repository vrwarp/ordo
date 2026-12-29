import {
  type LiveState,
  type PlaylistItem,
  type StageTimer,
  type StageTimerSpec,
  stageTimerOf,
  stageTimerWaits,
} from '@ordo/domain';

/*
 * The stage timers that come with playlist items (design/16 "Stage timer"). One is on the stage at a time. It starts on
 * its slide and leaves at the next header, or when another one starts; it counts on underneath, so that whoever goes
 * back there finds the right time.
 */

type Timers = Pick<LiveState, 'stageTimer' | 'stageTimers'>;

const itemsOf = (s: LiveState): readonly PlaylistItem[] => s.resolved?.playlist.items ?? [];
const specOf = (it: PlaylistItem | undefined): StageTimerSpec | undefined =>
  it && 'stageTimer' in it ? it.stageTimer : undefined;

/** The header an item is under, by its place; -1: none. */
function group(items: readonly PlaylistItem[], index: number): number {
  for (let i = index; i >= 0; i--) if (items[i]?.kind === 'header') return i;
  return -1;
}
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

/** The first cue at which the timer of the item of cue `index` runs. */
function startCue(s: LiveState, index: number, spec: StageTimerSpec): number {
  const { itemId } = s.cues[index]!;
  const own = s.cues.filter((c) => c.itemId === itemId);
  const start = spec.lengthMs !== undefined && spec.startSlideId;
  const at = start ? own.find((c) => c.slideId === start) : undefined;
  return (at ?? own[0])!.index;
}

/** The timers as cue `index` goes live after cue `from`. */
export function stageTimerAt(s: LiveState, from: number | undefined, index: number, at: number): LiveState {
  const cue = s.cues[index]!;
  const items = itemsOf(s);
  const spec = specOf(items[cue.itemIndex]);
  if (!spec && !s.stageTimer && !s.stageTimers) return s;
  const prev = from === undefined ? undefined : s.cues[from];
  const entering = prev?.itemId !== cue.itemId;
  const here = group(items, cue.itemIndex);
  let t: Timers = stageTimersOf(s);

  if (entering && t.stageTimer?.itemId !== undefined && t.stageTimer.itemId !== cue.itemId) {
    const was = t.stageTimer;
    // To a time of day it is the time of its item, but for an item that is only a timer: what follows is shown under it.
    const only = was.timeOfDay !== undefined && items.find((it) => it.id === was.itemId)?.kind !== 'timer';
    if (only || stageTimerWaits(was) || groupOf(s, was.itemId!) !== here) t = stageTimerAside(t);
  }
  if (spec) {
    const shown = t.stageTimer?.itemId === cue.itemId;
    const own = shown ? t.stageTimer : t.stageTimers?.[cue.itemId];
    const start = startCue(s, index, spec);
    const starts = index >= start && (entering || from! < start);
    if (starts && (!own || stageTimerWaits(own))) {
      t = put(t, { ...stageTimerOf(spec, cue.itemId), running: true, startedAt: at });
    } else if (own && !stageTimerWaits(own)) {
      // One that somebody started by hand stays.
      if (!shown && entering && (!t.stageTimer || t.stageTimer.itemId !== undefined)) t = put(t, own);
    } else if (!own && index < start && !t.stageTimer) t = put(t, stageTimerOf(spec, cue.itemId));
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
  // The item on the screens has one now, and had none.
  return cue && after.get(cue.itemId) && !before.get(cue.itemId) && !out.held?.gone
    ? stageTimerAt(out, undefined, out.live!, at)
    : out;
}
