import type { Id, Look, PlaylistItem, Rgba, StageTimerSpec, TimerSpec } from './schemas.ts';
import { formatDuration, nextTimeOfDay } from './time.ts';

/** What a key, Stream Deck button or MIDI cue names the stage timer by (the `arg` of `timerStart|Stop|Reset`). */
export const STAGE_TIMER_ID = 'stage-timer';

/** The warning before zero lasts this long, and never more than half of a short timer. */
export const STAGE_TIMER_WARN_MS = 5 * 60_000;

/** A time of day that passed no longer ago than this is the one it counts to: a service that begins late is late. */
const LATE_MS = 60 * 60_000;
/** One to a time of day that stops at zero stays there for this long, and goes. */
const HOLD_ZERO_MS = 60_000;

/**
 * The timer for the speaker and crew, on stage looks alone. It is not one of `LiveState.timers`, which are the
 * audience's (`props.countdownTimerId`), so no other screen can come to show it.
 */
export type StageTimer = {
  lengthMs: number;
  /** It counts to this instead (`lengthMs` is 0). */
  timeOfDay?: string;
  /** Absent: it counts on past zero. */
  pastZero?: false;
  /** Amber near the end. */
  warn: boolean;
  running: boolean;
  /** Hub ms at which the whole length was left, moved on by every stop (for running). To a time of day: when it began. */
  startedAt?: number;
  /** Time used when it was stopped; 0 before it starts. */
  elapsedMs: number;
  /** The playlist item it came with; absent: started by hand. */
  itemId?: Id;
};

export type StageTimerTone = 'normal' | 'warn' | 'over';

/** `waiting`: its whole length, before something starts it. */
export type StageTimerView = {
  text: string;
  tone: StageTimerTone;
  /** What is left, in whole seconds; below zero past it. */
  leftMs: number;
  running: boolean;
  waiting: boolean;
};

/** Whether it has not begun, or was set back to its whole length. */
export const stageTimerWaits = (t: StageTimer): boolean => !t.running && t.elapsedMs === 0;

/** What every screen shows of it at `now`: 00:00 for the second at zero, then -00:01 and on. Undefined: nothing more. */
export function stageTimerView(t: StageTimer, now: number, timeZone: string): StageTimerView | undefined {
  let ms: number;
  let warnFrom = STAGE_TIMER_WARN_MS;
  if (t.timeOfDay !== undefined) {
    const from = t.startedAt ?? now;
    const target = nextTimeOfDay(t.timeOfDay, timeZone, from - LATE_MS);
    ms = target - (t.running ? now : from + t.elapsedMs);
    if (t.pastZero === false && ms < -HOLD_ZERO_MS) return undefined;
  } else {
    ms = t.lengthMs - (t.running ? Math.max(0, now - (t.startedAt ?? now)) : t.elapsedMs);
    warnFrom = Math.min(warnFrom, t.lengthMs / 2);
  }
  const whole = Math.ceil(ms / 1000);
  const left = t.pastZero === false ? Math.max(0, whole) : whole;
  return {
    text: left < 0 ? `-${formatDuration(-left * 1000)}` : formatDuration(left * 1000),
    tone: left < 0 ? 'over' : t.warn && left * 1000 <= warnFrom ? 'warn' : 'normal',
    leftMs: left * 1000,
    running: t.running,
    waiting: stageTimerWaits(t),
  };
}

/** The timer an item asks for, before it starts. One to a time of day runs from the moment it is there. */
export const stageTimerOf = (spec: StageTimerSpec, itemId: Id): StageTimer => ({
  lengthMs: spec.lengthMs ?? 0,
  ...(spec.timeOfDay !== undefined ? { timeOfDay: spec.timeOfDay } : {}),
  ...(spec.pastZero === false ? { pastZero: false as const } : {}),
  warn: spec.warn === true,
  running: false,
  elapsedMs: 0,
  itemId,
});

/** The stage timer that a new countdown of the audience's begins with: the same time, and then each its own. */
export function stageTimerLike(t: TimerSpec): StageTimerSpec | undefined {
  if (t.kind === 'elapsed') return undefined;
  return {
    ...(t.kind === 'countdownFor' ? { lengthMs: t.lengthMs } : { timeOfDay: t.timeOfDay }),
    pastZero: false,
  };
}

/** The item with a stage timer like the countdown it shows the audience, where it has none. */
export function withStageTimerLike<T extends PlaylistItem>(it: T): T {
  if (it.kind === 'header' || it.kind === 'trigger' || it.stageTimer) return it;
  const t = it.kind === 'timer' ? it.timer : 'countdownTimer' in it ? it.countdownTimer : undefined;
  const like = t && stageTimerLike(t);
  return like ? { ...it, stageTimer: like } : it;
}

/** Whether a stage look has a place for it, which is that of the elapsed time. A countdown's box counts from before. */
export const showsStageTimer = (look: Pick<Look, 'layers'>): boolean =>
  look.layers.props.elapsed || look.layers.props.countdown;

/** The digits' colour on a dark stage; undefined: the look's own. */
export const STAGE_TIMER_COLORS: Record<
  StageTimerTone,
  { r: number; g: number; b: number; a: number } | undefined
> = {
  normal: undefined,
  warn: { r: 255, g: 176, b: 32, a: 1 },
  over: { r: 255, g: 82, b: 82, a: 1 },
};

/** The colour of its digits: what the stage look says for the time left (`own`), else ordo's. Undefined: its box's. */
export function stageTimerColor(
  v: Pick<StageTimerView, 'tone' | 'leftMs' | 'waiting'>,
  own: Look['layers']['props']['timerColors'],
): Rgba | undefined {
  if (!own?.length) return STAGE_TIMER_COLORS[v.tone];
  if (v.waiting) return undefined;
  const [now] = own.filter((c) => v.leftMs <= c.leftMs).sort((a, b) => a.leftMs - b.leftMs);
  return now?.color ?? (v.tone === 'over' ? STAGE_TIMER_COLORS.over : undefined);
}
