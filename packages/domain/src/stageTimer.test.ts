import { describe, expect, it } from 'vitest';
import type { PlaylistItem } from './schemas.ts';
import {
  STAGE_TIMER_COLORS,
  type StageTimer,
  stageTimerColor,
  stageTimerView,
  withStageTimerLike,
} from './stageTimer.ts';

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
  const { text, tone } = stageTimerView(t, 1000 + usedMs, 'UTC')!;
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
    expect(stageTimerView(t, 9e9, 'UTC')).toEqual({
      text: '-01:00',
      tone: 'over',
      leftMs: -60_000,
      running: false,
      waiting: false,
    });
    expect(stageTimerView(timer(10 * MIN), 0, 'UTC')!.text).toBe('10:00');
  });

  it('stops at zero where that is chosen', () => {
    expect(at(timer(10 * MIN, { pastZero: false }), 12 * MIN)).toEqual(['00:00', 'warn']);
  });

  it('counts to a time of day in the venue’s zone, also when it began late, and goes a minute after it', () => {
    const ten = Date.UTC(2026, 10, 8, 10);
    const t = (startedAt: number, more = {}): StageTimer => ({
      lengthMs: 0,
      timeOfDay: '10:00',
      warn: false,
      running: true,
      startedAt,
      elapsedMs: 0,
      ...more,
    });
    const text = (x: StageTimer, now: number, zone = 'UTC') => stageTimerView(x, now, zone)?.text;
    expect(text(t(ten - 20 * MIN), ten - 5 * MIN)).toBe('05:00');
    expect(text(t(ten - 20 * MIN), ten - 5 * MIN, 'America/New_York')).toBe('5:05:00');
    expect(text(t(ten - 20 * MIN), ten + 2 * MIN)).toBe('-02:00');
    expect(text(t(ten + MIN), ten + 2 * MIN)).toBe('-02:00');
    const stops = t(ten - 20 * MIN, { pastZero: false });
    expect(text(stops, ten + 30_000)).toBe('00:00');
    expect(text(stops, ten + 2 * MIN)).toBeUndefined();
  });

  it('a new countdown of the audience’s brings one with the same time, and never changes one that is there', () => {
    const it = { id: 'x', kind: 'timer', timer: { kind: 'countdownTo', timeOfDay: '10:00' } } as const;
    const first = withStageTimerLike<PlaylistItem>(it);
    expect(first).toEqual({ ...it, stageTimer: { timeOfDay: '10:00', pastZero: false } });
    const later = { ...first, timer: { kind: 'countdownTo', timeOfDay: '10:05' } } as PlaylistItem;
    expect(withStageTimerLike(later)).toBe(later);
    const up = { id: 'x', kind: 'timer', timer: { kind: 'elapsed' } } as const;
    expect(withStageTimerLike<PlaylistItem>(up)).toBe(up);
  });
});

it('takes the colours of the look for the time left, and red past zero where it has none', () => {
  const [orange, red] = [
    { r: 255, g: 128, b: 0, a: 1 },
    { r: 200, g: 0, b: 0, a: 1 },
  ];
  const at = (leftMs: number, tone: 'normal' | 'warn' | 'over' = 'normal', waiting = false) => ({
    leftMs,
    tone,
    waiting,
  });
  const own = [
    { leftMs: 0, color: red },
    { leftMs: 5000, color: orange },
  ];
  expect(stageTimerColor(at(6000, 'warn'), own)).toBeUndefined();
  expect(stageTimerColor(at(5000), own)).toEqual(orange);
  expect(stageTimerColor(at(0), own)).toEqual(red);
  expect(stageTimerColor(at(-9000, 'over'), own)).toEqual(red);
  expect(stageTimerColor(at(3000, 'normal', true), own)).toBeUndefined();
  expect(stageTimerColor(at(6000, 'warn'), undefined)).toEqual(STAGE_TIMER_COLORS.warn);
  expect(stageTimerColor(at(-1000, 'over'), [{ leftMs: -60_000, color: orange }])).toEqual(
    STAGE_TIMER_COLORS.over,
  );
});
