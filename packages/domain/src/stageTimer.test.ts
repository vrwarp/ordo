import { describe, expect, it } from 'vitest';
import { type StageTimer, stageTimerView } from './stageTimer.ts';

const MIN = 60_000;
const timer = (lengthMs: number, more: Partial<StageTimer> = {}): StageTimer => ({
  lengthMs,
  warn: true,
  running: true,
  startedAt: 1000,
  elapsedMs: 0,
  ...more,
});
const at = (t: StageTimer, usedMs: number) => {
  const { text, tone } = stageTimerView(t, 1000 + usedMs);
  return [text, tone];
};

describe('stageTimerView', () => {
  it('goes from 00:00 to -00:01 and on, one second each', () => {
    const t = timer(35 * MIN);
    expect(at(t, 0)).toEqual(['35:00', 'normal']);
    expect(at(t, 1)).toEqual(['35:00', 'normal']);
    expect(at(t, 35 * MIN - 1)).toEqual(['00:01', 'warn']);
    expect(at(t, 35 * MIN)).toEqual(['00:00', 'warn']);
    expect(at(t, 35 * MIN + 999)).toEqual(['00:00', 'warn']);
    expect(at(t, 35 * MIN + 1000)).toEqual(['-00:01', 'over']);
    expect(at(t, 35 * MIN + 1999)).toEqual(['-00:01', 'over']);
    expect(at(t, 47 * MIN)).toEqual(['-12:00', 'over']);
    expect(at(t, 96 * MIN)).toEqual(['-1:01:00', 'over']);
  });

  it('turns amber five minutes before zero, or half way through a short timer, unless it is switched off', () => {
    expect(at(timer(35 * MIN), 30 * MIN - 1000)).toEqual(['05:01', 'normal']);
    expect(at(timer(35 * MIN), 30 * MIN)).toEqual(['05:00', 'warn']);
    expect(at(timer(4 * MIN), 2 * MIN - 1000)).toEqual(['02:01', 'normal']);
    expect(at(timer(4 * MIN), 2 * MIN)).toEqual(['02:00', 'warn']);
    expect(at(timer(35 * MIN, { warn: false }), 34 * MIN)).toEqual(['01:00', 'normal']);
    expect(at(timer(35 * MIN, { warn: false }), 36 * MIN)).toEqual(['-01:00', 'over']);
  });

  it('stands still when stopped, and never shows more than its length', () => {
    const t = timer(10 * MIN, { running: false, startedAt: undefined, elapsedMs: 11 * MIN });
    expect(stageTimerView(t, 9e9)).toEqual({ text: '-01:00', tone: 'over', running: false });
    expect(stageTimerView(timer(10 * MIN), 0).text).toBe('10:00');
  });
});
