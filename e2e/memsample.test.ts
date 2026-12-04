import { describe, expect, it } from 'vitest';
import {
  bitmapBalance,
  type Clock,
  type MemSample,
  memBounds,
  parsePssKb,
  sampleMemory,
  sumPss,
} from './memsample.ts';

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
/** A sampling that ended normally. */
const ok = (samples: MemSample[]) => ({ samples, timedOut: false });
const B = { ceilingBytes: 10_000 * MB, growthRatio: 1.2 };

describe('memBounds', () => {
  it('passes a flat series inside the ceiling and prints the figures', () => {
    const v = memBounds(ok(series(12, (i) => 200 + (i % 3))), {
      arm: 'arm N',
      ceilingBytes: 400 * MB,
      growthRatio: 1.2,
    });
    expect(v.ok).toBe(true);
    expect(v.line).toMatch(
      /^arm N: memory 12 samples, early median 200.5 MB, late median 201.5 MB, max 202.0 MB, .*: ok$/,
    );
  });

  it('fails a steady growth past the ratio (a leak per GO) and prints the slope', () => {
    const v = memBounds(ok(series(30, (i) => 200 + 10 * i)), { arm: 'arm N', ...B });
    expect(v.ok).toBe(false);
    expect(v.reasons[0]).toMatch(/late median .* > early median .* x 1.2/);
    expect(v.stats.slopePerMin).toBeCloseTo(600 * MB, -3);
  });

  it('fails a peak above the ceiling even when the medians are flat', () => {
    const v = memBounds(ok(series(12, (i) => (i === 6 ? 900 : 200))), {
      arm: 'arm N',
      ceilingBytes: 800 * MB,
      growthRatio: 1.2,
    });
    expect(v.reasons).toEqual(['max 900.0 MB > ceiling 800.0 MB']);
  });

  it('leaves the warm-up out and fails too few samples to judge', () => {
    const cold = series(10, (i) => (i < 3 ? 600 : 200));
    expect(memBounds(ok(cold), { arm: 'arm N', ...B, warmup: 3 }).ok).toBe(true);
    expect(memBounds(ok(cold.slice(0, 5)), { arm: 'arm N', ...B, warmup: 3 }).reasons).toEqual([
      '2 samples after the warm-up, 6 needed',
    ]);
  });

  it('fails a sample that is not a byte count', () => {
    const s = series(8, () => 100);
    s[4] = { at: 4000, bytes: Number.NaN };
    expect(memBounds(ok(s), { arm: 'arm N', ...B }).reasons).toContain('a sample is not a byte count');
  });

  it('fails a sampling that timed out, however many samples it has', () => {
    const v = memBounds(
      { samples: series(12, () => 200), timedOut: true, reason: 'deadline' },
      { arm: 'arm N', ...B },
    );
    expect(v.ok).toBe(false);
    expect(v.reasons[0]).toMatch(/timed out: deadline/);
    expect(v.line).toMatch(/FAIL/);
  });

  it('fails a sampling that stopped on a read error', () => {
    const v = memBounds(
      { samples: series(8, () => 200), timedOut: false, reason: 'sample 8 failed' },
      { arm: 'arm N', ...B },
    );
    expect(v.ok).toBe(false);
    expect(v.reasons[0]).toMatch(/stopped: sample 8 failed/);
  });

  it('needs a ceiling and a ratio', () => {
    const s = ok(series(12, () => 200));
    expect(memBounds(s, { arm: 'arm N', ceilingBytes: undefined as never, growthRatio: 1.2 }).ok).toBe(false);
    expect(memBounds(s, { arm: 'arm N', ceilingBytes: 400 * MB, growthRatio: Number.NaN }).ok).toBe(false);
  });
});

describe('PSS reader (pure parts)', () => {
  const rollup = [
    '55d0c0000000-7ffd00000000 ---p 00000000 00:00 0                          [rollup]',
    'Rss:                 200000 kB',
    'Pss:                    123 kB',
    'Pss_Dirty:               99 kB',
    'Pss_Anon:                88 kB',
    'SwapPss:                 77 kB',
  ].join('\n');
  it('parsePssKb reads the Pss line, not Pss_Anon or SwapPss', () => {
    expect(parsePssKb(rollup)).toBe(125_952);
  });
  it('parsePssKb: no Pss line is null', () => {
    expect(parsePssKb('')).toBeNull();
  });
  const procs = [
    { pid: 1, type: 'browser' },
    { pid: 2, type: 'renderer' },
    { pid: 3, type: 'GPU' },
    { pid: 4, type: 'utility' },
  ];
  const err = (code: string) => Object.assign(new Error(code), { code });
  it('sumPss adds every process and skips one that exited', async () => {
    const read = async (pid: number) => {
      if (pid === 4) throw err('ENOENT');
      return `Pss: ${pid} kB`;
    };
    await expect(sumPss(procs, read)).resolves.toBe((1 + 2 + 3) * 1024);
  });
  it('sumPss throws when a process cannot be read (not exited), and when the renderer is gone', async () => {
    const read = async (pid: number) => {
      if (pid === 3) throw err('EACCES');
      return `Pss: ${pid} kB`;
    };
    await expect(sumPss(procs, read)).rejects.toThrow(/GPU process 3: .*EACCES/);
    const gone = async (pid: number) => {
      if (pid === 2) throw err('ENOENT');
      return `Pss: ${pid} kB`;
    };
    await expect(sumPss(procs, gone)).rejects.toThrow(/no readable renderer/);
  });
});

describe('bitmapBalance', () => {
  const W = (created: number, received: number, closed: number, transferred: number) => ({
    created,
    received,
    closed,
    transferred,
  });
  const balanced = {
    render: { ...W(0, 230, 222, 0), held: 8 },
    asset: { ...W(240, 0, 8, 230), cached: 2 },
  };
  it('passes a balanced window', () => {
    const v = bitmapBalance(balanced, { arm: 'arm N', layers: 2, minReceived: 222 });
    expect(v.reasons).toEqual([]);
    expect(v.line).toMatch(/balanced$/);
  });
  it('fails one retained bitmap per GO', () => {
    const v = bitmapBalance(
      { ...balanced, render: { ...W(0, 230, 8, 0), held: 8 } },
      { arm: 'arm N', layers: 2, minReceived: 1 },
    );
    expect(v.reasons[0]).toMatch(/render: 222 bitmaps open by the counters, 8 held/);
  });
  it('fails held above layers x 6', () => {
    const v = bitmapBalance(
      { ...balanced, render: { ...W(0, 230, 223, 0), held: 7 } },
      { arm: 'arm N', layers: 1, minReceived: 1 },
    );
    expect(v.reasons).toEqual(['render: 7 held > 1 layers x 6']);
  });
  it('fails an asset bitmap neither closed, transferred nor cached', () => {
    const v = bitmapBalance(
      { render: { ...W(0, 5, 5, 0), held: 0 }, asset: { ...W(10, 0, 3, 5), cached: 1 } },
      { arm: 'arm N', layers: 1, minReceived: 1 },
    );
    expect(v.reasons).toEqual(['asset: 2 bitmaps open by the counters, 1 cached']);
  });
  it('fails a bitmap lost between the workers', () => {
    const v = bitmapBalance(
      { render: { ...W(0, 4, 4, 0), held: 0 }, asset: { ...W(5, 0, 0, 5), cached: 0 } },
      { arm: 'arm N', layers: 1, minReceived: 1 },
    );
    expect(v.reasons).toEqual(['asset transferred 5, render received 4']);
  });
  it('fails all-zero counts', () => {
    const z = { render: { ...W(0, 0, 0, 0), held: 0 }, asset: { ...W(0, 0, 0, 0), cached: 0 } };
    expect(bitmapBalance(z, { arm: 'arm N', layers: 1, minReceived: 1 }).reasons).toEqual([
      'render received 0 bitmaps, at least 1 expected',
    ]);
  });
});
