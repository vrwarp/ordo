import { formatDuration } from './time.ts';

/** What a key, Stream Deck button or MIDI cue names the stage timer by (the `arg` of `timerStart|Stop|Reset`). */
export const STAGE_TIMER_ID = 'stage-timer';

/** The warning before zero lasts this long, and never more than half of a short timer. */
export const STAGE_TIMER_WARN_MS = 5 * 60_000;

/**
 * The speaker's timer: a length that goes on past zero, on stage looks alone. It is not one of `LiveState.timers`,
 * which are the audience's too (`props.countdownTimerId`), so no other screen can come to show it.
 */
export type StageTimer = {
  lengthMs: number;
  /** Amber near the end. */
  warn: boolean;
  running: boolean;
  /** Hub ms at which the whole length was left, moved on by every stop (for running). */
  startedAt?: number;
  /** Time used when it was stopped; 0 before it starts. */
  elapsedMs: number;
};

export type StageTimerTone = 'normal' | 'warn' | 'over';

export type StageTimerView = { text: string; tone: StageTimerTone; running: boolean };

/** What every screen shows of it at `now`: 00:00 for the second at zero, then -00:01 and on. */
export function stageTimerView(t: StageTimer, now: number): StageTimerView {
  const used = t.running ? Math.max(0, now - (t.startedAt ?? now)) : t.elapsedMs;
  const left = Math.ceil((t.lengthMs - used) / 1000);
  const warnFrom = Math.min(STAGE_TIMER_WARN_MS, t.lengthMs / 2);
  return {
    text: left < 0 ? `-${formatDuration(-left * 1000)}` : formatDuration(left * 1000),
    tone: left < 0 ? 'over' : t.warn && left * 1000 <= warnFrom ? 'warn' : 'normal',
    running: t.running,
  };
}

/** The digits' colour on a dark stage; undefined: the look's own. */
export const STAGE_TIMER_COLORS: Record<
  StageTimerTone,
  { r: number; g: number; b: number; a: number } | undefined
> = {
  normal: undefined,
  warn: { r: 255, g: 176, b: 32, a: 1 },
  over: { r: 255, g: 82, b: 82, a: 1 },
};
