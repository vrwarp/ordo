import { describe, expect, it } from 'vitest';
import { type Clock, type MemSample, memBounds, sampleMemory } from './memsample.ts';

/** arm N's memory helpers on synthetic samples and a manual clock (B1 Track E helpers). */

/** A clock whose sleeps resolve only when the test advances time. */
class ManualClock implements Clock {
  t = 0;
  private timers: { at: number; fire: () => void }[] = [];
  now(): number {
    return this.t;
  }
  sleep(ms: number, signal?: AbortSignal): Promise<void> {
    return new Promise((r) => {
      const timer = { at: this.t + ms, fire: r };
      this.timers.push(timer);
      signal?.addEventListener('abort', () => this.timers.splice(this.timers.indexOf(timer), 1), {
        once: true,
      });
    });
  }
  /** Advance by `ms`, firing due timers in order and letting their continuations run before the next one. */
  async advance(ms: number): Promise<void> {
    const end = this.t + ms;
    const settle = () => new Promise((r) => setImmediate(r));
    for (;;) {
      await settle();
      this.timers.sort((a, b) => a.at - b.at);
      const next = this.timers[0];
      if (!next || next.at > end) break;
      this.timers.shift();
      this.t = next.at;
      next.fire();
    }
    this.t = end;
    await settle();
  }
  get pending(): number {
    return this.timers.length;
  }
}

const MB = 1024 * 1024;

describe('sampleMemory', () => {
  it('takes the samples it was asked for, everyMs apart', async () => {
    const clock = new ManualClock();
    let v = 100;
    const run = sampleMemory(async () => (v += MB), { count: 4, everyMs: 1000, deadlineMs: 10_000, clock });
    await clock.advance(5000);
    const s = await run;
    expect(s.timedOut).toBe(false);
    expect(s.samples.map((x) => x.at)).toEqual([0, 1000, 2000, 3000]);
  });

  it('a read that never answers ends the run at the deadline, timed out, with the samples so far', async () => {
    const clock = new ManualClock();
    let n = 0;
    const run = sampleMemory(() => (n++ < 2 ? Promise.resolve(MB) : new Promise<number>(() => {})), {
      count: 10,
      everyMs: 1000,
      deadlineMs: 5000,
      clock,
    });
    await clock.advance(60_000);
    const s = await run;
    expect(s.timedOut).toBe(true);
    expect(s.samples).toHaveLength(2);
    expect(s.reason).toBe('sample 2 did not answer by the 5000 ms deadline');
    expect(clock.pending).toBe(0);
  }, 5000);

  it('stops at the deadline when there is no time left for the next sample', async () => {
    const clock = new ManualClock();
    const run = sampleMemory(async () => MB, { count: 10, everyMs: 2000, deadlineMs: 5000, clock });
    await clock.advance(60_000);
    const s = await run;
    expect(s.timedOut).toBe(true);
    expect(s.samples.map((x) => x.at)).toEqual([0, 2000, 4000]);
    expect(s.reason).toBe('deadline 5000 ms before sample 3');
  });

  it('a read that throws ends the run with the reason, not as a timeout', async () => {
    const clock = new ManualClock();
    const run = sampleMemory(
      async () => {
        throw new Error('target closed');
      },
      { count: 3, everyMs: 100, deadlineMs: 1000, clock },
    );
    await clock.advance(10);
    const s = await run;
    expect(s.timedOut).toBe(false);
    expect(s.reason).toBe('sample 0 failed: Error: target closed');
  });
});

/** `n` samples a second apart, `f(i)` MB each. */
const series = (n: number, f: (i: number) => number): MemSample[] =>
  Array.from({ length: n }, (_, i) => ({ at: i * 1000, bytes: f(i) * MB }));

describe('memBounds', () => {
  it('passes a flat series inside the ceiling and prints the figures', () => {
    const v = memBounds(
      series(12, (i) => 200 + (i % 3)),
      { arm: 'arm N', ceilingBytes: 400 * MB, growthRatio: 1.2 },
    );
    expect(v.ok).toBe(true);
    expect(v.line).toMatch(
      /^arm N: memory 12 samples, early median 200.5 MB, late median 201.5 MB, max 202.0 MB, .*: ok$/,
    );
  });

  it('fails a steady growth past the ratio (a leak per GO) and prints the slope', () => {
    const v = memBounds(
      series(30, (i) => 200 + 10 * i),
      { arm: 'arm N', growthRatio: 1.2 },
    );
    expect(v.ok).toBe(false);
    expect(v.reasons[0]).toMatch(/late median .* > early median .* x 1.2/);
    expect(v.stats.slopePerMin).toBeCloseTo(600 * MB, -3);
  });

  it('fails a peak above the ceiling even when the medians are flat', () => {
    const v = memBounds(
      series(12, (i) => (i === 6 ? 900 : 200)),
      { arm: 'arm N', ceilingBytes: 800 * MB, growthRatio: 1.2 },
    );
    expect(v.reasons).toEqual(['max 900.0 MB > ceiling 800.0 MB']);
  });

  it('leaves the warm-up out and fails too few samples to judge', () => {
    const cold = series(10, (i) => (i < 3 ? 600 : 200));
    expect(memBounds(cold, { arm: 'arm N', growthRatio: 1.2, warmup: 3 }).ok).toBe(true);
    expect(memBounds(cold.slice(0, 5), { arm: 'arm N', warmup: 3 }).reasons).toEqual([
      '2 samples after the warm-up, 6 needed',
    ]);
  });

  it('fails a sample that is not a byte count', () => {
    const s = series(8, () => 100);
    s[4] = { at: 4000, bytes: Number.NaN };
    expect(memBounds(s, { arm: 'arm N' }).reasons).toContain('a sample is not a byte count');
  });
});
