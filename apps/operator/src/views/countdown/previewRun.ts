import { type CountdownRun, type CountdownSpec, countdownRun } from '@ordo/domain';
import type { CountdownMoment } from '@ordo/renderer/countdown/index.ts';

/** The preview of the ending: this long before zero, and this long after it. */
const END_BEFORE_MS = 4000;
const END_AFTER_MS = 24_000;

/**
 * What a countdown's preview shows: the countdown as the screens would have it if it came up when the preview began,
 * so one to a time of day shows the time that is really left. After its ending it begins again. Times are the hub's.
 */
export class PreviewRun {
  private readonly begin: (at: number) => CountdownRun;
  private run: CountdownRun;
  /** How far the preview is ahead of the clock, to show the ending. */
  private ahead = 0;
  /** How often it began again: each time is another drawing, as each showing is on the screens. */
  again = 0;

  constructor(spec: CountdownSpec, timeZone: string, now: number) {
    this.begin = (at) => countdownRun(spec, at, timeZone);
    this.run = this.begin(now);
  }

  /** Shows how it ends from now on: its last seconds and what comes after them. */
  toEnd(now: number): void {
    this.ahead = this.run.targetMs - now - Math.min(END_BEFORE_MS, this.run.totalMs);
  }

  moment(now: number): CountdownMoment {
    if (now + this.ahead - this.run.targetMs > END_AFTER_MS) {
      this.run = this.begin(now);
      this.ahead = 0;
      this.again++;
    }
    const left = this.run.targetMs - now - this.ahead;
    return { leftMs: Math.max(0, left), totalMs: this.run.totalMs, sinceMs: Math.max(0, -left) };
  }
}
