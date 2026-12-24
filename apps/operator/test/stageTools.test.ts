import { describe, expect, it } from 'vitest';
import type { Timer } from '@ordo/domain';
import { timerText } from '../src/views/live/StageTools.tsx';

/*
 * Stress test of 0.15.0, bug 6: a Service Countdown started with its time field empty made a timer without a time
 * of day, and the Timers tab threw while drawing it ("The live page could not be shown"), again after every
 * reload. The Start button now waits for a time and the core refuses the command; the text of a timer that has
 * no time all the same (a state kept from before) is "no time", never an exception.
 */
describe('timerText', () => {
  const countdown = (timeOfDay: string): Timer => ({
    id: 'service-countdown',
    spec: { kind: 'countdownTo', timeOfDay, label: 'Service starts in' },
    running: true,
    startedAt: 0,
  });
  const noon = Date.UTC(2026, 11, 20, 12, 0, 0);

  it('counts down to a time of day', () => {
    expect(timerText(countdown('12:10'), noon, 'UTC')).toBe('10:00');
  });

  it('shows no time for a countdown without a time of day, and never throws', () => {
    for (const bad of ['', '10', 'ab:cd', '1:5', '10:00:00'])
      expect(timerText(countdown(bad), noon, 'UTC'), JSON.stringify(bad)).toBe('--:--');
  });
});
