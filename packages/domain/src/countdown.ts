import type { LiveState } from './live.ts';
import type { CountdownSpec, TimerSpec } from './schemas.ts';
import { formatDuration, nextTimeOfDay } from './time.ts';

/** When a countdown reaches zero and how long it runs for, both of which follow from when it came up. */
export type CountdownRun = { targetMs: number; totalMs: number };

/** The run of a countdown that came up at `at` (hub ms): every screen works it out alike, whenever it joins. */
export function countdownRun(
  c: Pick<CountdownSpec, 'lengthMs' | 'timeOfDay'>,
  at: number,
  timeZone: string,
): CountdownRun {
  if (c.lengthMs !== undefined) return { targetMs: at + c.lengthMs, totalMs: c.lengthMs };
  const targetMs = nextTimeOfDay(c.timeOfDay ?? '00:00', timeZone, at);
  return { targetMs, totalMs: Math.max(1000, targetMs - at) };
}

const TURNS = 9999;
/** The drawing of the countdown that comes up after `turn` (`LiveState.countdownTurn`): the first one's by its time. */
export const nextCountdownTurn = (turn: number | undefined, at: number): number =>
  (turn === undefined ? Math.floor(Math.max(0, at) / 1000) % TURNS : turn % TURNS) + 1;

/** The run of a timer that counts down; undefined for one that counts up. */
export const timerRun = (t: TimerSpec, at: number, timeZone: string): CountdownRun | undefined =>
  t.kind === 'elapsed'
    ? undefined
    : countdownRun(
        t.kind === 'countdownFor' ? { lengthMs: t.lengthMs } : { timeOfDay: t.timeOfDay },
        at,
        timeZone,
      );

/** What a countdown says in a list: '5:00', '1:30:00' or 'until 10:00'. */
export function countdownLabel(c: Pick<CountdownSpec, 'lengthMs' | 'timeOfDay'>): string {
  if (c.lengthMs === undefined) return `until ${(c.timeOfDay ?? '').replace(/^0/, '')}`;
  return formatDuration(c.lengthMs).replace(/^0/, '');
}

export type LiveCountdown = CountdownRun & {
  mediaId: string;
  name: string;
  spec: CountdownSpec;
  /** When it came up. */
  at: number;
};

/** The drawn countdown on the screens now, or undefined. It stays after zero, until something takes its place. */
export function liveCountdown(state: LiveState, timeZone: string): LiveCountdown | undefined {
  const { content, at } = state.layers.background;
  const m = content ? state.resolved?.media[content.mediaId] : undefined;
  if (!m?.countdown) return undefined;
  return {
    mediaId: m.id,
    name: m.name ?? '',
    spec: m.countdown,
    at,
    ...countdownRun(m.countdown, at, timeZone),
  };
}

/** A timer's name where it has no label of its own. */
export const timerTitle = (t: TimerSpec): string =>
  t.kind === 'elapsed'
    ? 'Elapsed timer'
    : t.kind === 'countdownFor'
      ? `Countdown, ${countdownLabel(t)}`
      : `Countdown to ${t.timeOfDay}`;
