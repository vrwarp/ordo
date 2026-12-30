import type { Log } from './parts.ts';

/*
 * Whether the page's main thread answers: it ticks every 250 ms, and what stays away longer is a stall.
 */

const STALL_WINDOW_MS = 60_000;

export type StallWatchDeps = { now(): number; log: Log };

export class StallWatch {
  /** The longest stall of the last minute. */
  max = 0;
  private maxAt = 0;
  private lastTick = Date.now();
  private logged = false;
  private mainHidden = false;
  private d: StallWatchDeps;

  constructor(d: StallWatchDeps) {
    this.d = d;
  }

  tick(hidden: boolean): void {
    this.lastTick = this.d.now();
    // A hidden page's timers are throttled by the browser: that is not a stall.
    this.mainHidden = hidden;
  }

  /** How long the page has said nothing. */
  current(): number {
    return Math.max(0, this.d.now() - this.lastTick);
  }

  watch(): void {
    const now = this.d.now();
    if (this.mainHidden) this.lastTick = now;
    const stall = now - this.lastTick;
    // Peak over the last minute (the current value is only interesting while the stall lasts).
    if (stall >= this.max || now - this.maxAt > STALL_WINDOW_MS) {
      this.max = stall;
      this.maxAt = now;
    }
    if (stall >= 1000 && !this.logged) {
      this.logged = true;
      this.d.log(
        'warn',
        'operator main thread stalled for more than 1 s (keys and windows wait; buses do not)',
      );
    } else if (stall < 500 && this.logged) {
      this.logged = false;
      this.d.log('info', `operator main thread responsive again (stall peak ${Math.round(this.max)} ms)`);
    }
  }
}
