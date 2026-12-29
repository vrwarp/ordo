import { describe, expect, it } from 'vitest';
import {
  type LiveEvent,
  LiveEvent as Schema,
  type LiveState,
  STAGE_TIMER_ID,
  stageTimerView,
} from '@ordo/domain';
import { actionToEvent } from './actions.ts';
import { initialState, isLiveStateShape, reduceAll, safeReduce } from './index.ts';

const MIN = 60_000;
const START: LiveEvent = { k: 'stageTimer.start', lengthMs: 10 * MIN, warn: true, at: 1000 };
const run = (...events: LiveEvent[]) => reduceAll(initialState(), events);
const text = (s: LiveState, now: number) => stageTimerView(s.stageTimer!, now, 'UTC')!.text;

describe('the stage timer', () => {
  it('stops, goes on from there, and resets to its whole length', () => {
    const stopped = run(START, { k: 'stageTimer.stop', at: 1000 + 4 * MIN });
    expect(text(stopped, 9e9)).toBe('06:00');
    const again = reduceAll(stopped, [{ k: 'stageTimer.resume', at: 20 * MIN }]);
    expect(text(again, 21 * MIN)).toBe('05:00');
    expect(text(again, 27 * MIN)).toBe('-01:00');
    const twice = reduceAll(again, [{ k: 'stageTimer.resume', at: 22 * MIN }]);
    expect(twice.stageTimer).toEqual(again.stageTimer);
    const reset = reduceAll(again, [{ k: 'stageTimer.reset', at: 27 * MIN }]);
    expect(reset.stageTimer).toEqual({ lengthMs: 10 * MIN, warn: true, running: false, elapsedMs: 0 });
    expect(text(reset, 9e9)).toBe('10:00');
  });

  it('is not one of the timers other screens show', () => {
    const s = run(START);
    expect(s.timers).toEqual({});
    expect(s.props.countdownTimerId).toBeUndefined();
  });

  it('runs on through Clear all, and ends with the service', () => {
    const s = run(START);
    expect(reduceAll(s, [{ k: 'clear', layer: 'all', at: 2000 }]).stageTimer).toEqual(s.stageTimer);
    expect(reduceAll(s, [{ k: 'endService', at: 2000 }]).stageTimer).toBeUndefined();
    expect(reduceAll(s, [{ k: 'stageTimer.clear', at: 2000 }])).not.toHaveProperty('stageTimer');
  });

  it('switches its amber while it runs', () => {
    const s = run(START, { k: 'stageTimer.warn', on: false, at: 2000 });
    expect(s.stageTimer).toMatchObject({ warn: false, running: true, startedAt: 1000 });
    expect(stageTimerView(s.stageTimer!, 9 * MIN, 'UTC')!.tone).toBe('normal');
  });

  it('answers the same keys as the other timers', () => {
    const act = (s: LiveState, id: 'timerStart' | 'timerStop' | 'timerReset') =>
      actionToEvent(s, { id, arg: STAGE_TIMER_ID }, 5000);
    const s = run(START);
    expect(act(s, 'timerStop')).toEqual({ k: 'stageTimer.stop', at: 5000 });
    expect(act(s, 'timerStart')).toEqual({ k: 'stageTimer.resume', at: 5000 });
    expect(act(s, 'timerReset')).toEqual({ k: 'stageTimer.reset', at: 5000 });
    // No length was typed yet: nothing to start.
    expect(act(initialState(), 'timerStart')).toBeNull();
  });

  it('refuses a malformed event or state', () => {
    const s = run(START);
    expect(safeReduce(s, { k: 'stageTimer.start', at: 1, warn: true })).toBe(s);
    expect(safeReduce(s, { k: 'stageTimer.stop' })).toBe(s);
    expect(Schema.safeParse({ ...START, lengthMs: 0 }).success).toBe(false);
    expect(Schema.safeParse(START).success).toBe(true);
    expect(isLiveStateShape({ ...s, stageTimer: { running: true } })).toBe(false);
  });
});
