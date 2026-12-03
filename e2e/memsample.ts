/**
 * B1 "Pictures on": memory samples of arm N (the 222-GO memory window, design/29 B1; rebuild plan Track E). Pure
 * helpers, unit-tested in memsample.test.ts; the arm supplies the reader (a CDP or `performance` heap figure of the
 * output page) and the numbers.
 *
 * RECONSTRUCTION: the round-8 `memBounds` source was lost; its name and its use (arm N's S5 memory figures, "with a
 * deadline") survived. The rules here are stated, not recovered: enough samples after a warm-up, an optional ceiling,
 * and the late-window median no larger than the early-window median times a growth ratio. The arm names its ceiling
 * and ratio and says why; nothing here is an owner bound.
 *
 * The deadline: arm N hung for an hour on the LO hub at 3840 in round 7. `sampleMemory` races every read and the
 * whole run against a deadline and returns `timedOut` with what it has, never hangs; the arm's gate
 * (reportonly.ts `gatedWith`) then fails a blocking arm on it and prints it for a report-only one (Q108, Q114).
 */
import { quantile } from './flipring.ts';

export type MemSample = { at: number; bytes: number };

export type Sampling = {
  samples: MemSample[];
  timedOut: boolean;
  /** Why it stopped early, when it did. */
  reason?: string;
};

export type Clock = {
  now(): number;
  /** Resolves after `ms`; an aborted `signal` drops the timer (the promise then never resolves). */
  sleep(ms: number, signal?: AbortSignal): Promise<void>;
};

const realClock: Clock = {
  now: () => performance.now(),
  sleep: (ms, signal) =>
    new Promise((resolve) => {
      const t = setTimeout(resolve, ms);
      signal?.addEventListener('abort', () => clearTimeout(t), { once: true });
    }),
};

const TIMEOUT = Symbol('timeout');

/**
 * Takes `count` samples `everyMs` apart with `read`, stopping when `deadlineMs` (from the start) has passed: a read
 * that has not answered by then is abandoned and the run ends `timedOut`; a next sample that would fall past the
 * deadline is not taken (`timedOut` too). A read that throws ends the run with `reason`, not timed out: the arm's
 * own error. Never waits past the deadline, and leaves no timer behind.
 */
export async function sampleMemory(
  read: () => Promise<number>,
  opts: { count: number; everyMs: number; deadlineMs: number; clock?: Clock },
): Promise<Sampling> {
  const clock = opts.clock ?? realClock;
  const t0 = clock.now();
  const due = t0 + opts.deadlineMs;
  const samples: MemSample[] = [];
  const late = (i: number): Sampling => ({
    samples,
    timedOut: true,
    reason: `deadline ${opts.deadlineMs} ms before sample ${i}`,
  });
  for (let i = 0; i < opts.count; i++) {
    if (i > 0) {
      if (clock.now() + opts.everyMs >= due) return late(i);
      await clock.sleep(opts.everyMs);
    }
    const left = due - clock.now();
    if (left <= 0) return late(i);
    const stop = new AbortController();
    let v: number | typeof TIMEOUT;
    try {
      v = await Promise.race([read(), clock.sleep(left, stop.signal).then((): typeof TIMEOUT => TIMEOUT)]);
    } catch (err) {
      return { samples, timedOut: false, reason: `sample ${i} failed: ${String(err)}` };
    } finally {
      stop.abort();
    }
    if (v === TIMEOUT) {
      return {
        samples,
        timedOut: true,
        reason: `sample ${i} did not answer by the ${opts.deadlineMs} ms deadline`,
      };
    }
    samples.push({ at: clock.now() - t0, bytes: v });
  }
  return { samples, timedOut: false };
}

export type MemVerdict = {
  ok: boolean;
  reasons: string[];
  stats: {
    n: number;
    max: number;
    earlyMedian: number;
    lateMedian: number;
    /** Least-squares slope over the judged samples, bytes per minute (printed only). */
    slopePerMin: number;
  };
  line: string;
};

const MB = 1024 * 1024;

/**
 * Judges arm N's samples: the first `warmup` samples are left out (cold caches, the first decodes); at least
 * `minSamples` (default 6) must remain; the largest must not exceed `ceilingBytes` (when given); and the median of
 * the last third must not exceed the median of the first third times `growthRatio` (when given). A sampling that
 * timed out is not judged here: it fails or prints through the arm's gate first.
 */
export function memBounds(
  samples: readonly MemSample[],
  opts: { arm: string; warmup?: number; minSamples?: number; ceilingBytes?: number; growthRatio?: number },
): MemVerdict {
  const judged = samples.slice(opts.warmup ?? 0);
  const n = judged.length;
  const reasons: string[] = [];
  const minSamples = opts.minSamples ?? 6;
  const bytes = judged.map((s) => s.bytes);
  const third = Math.max(1, Math.floor(n / 3));
  const earlyMedian = n ? quantile(bytes.slice(0, third), 0.5) : Number.NaN;
  const lateMedian = n ? quantile(bytes.slice(n - third), 0.5) : Number.NaN;
  const max = n ? Math.max(...bytes) : Number.NaN;
  let slopePerMin = Number.NaN;
  if (n >= 2) {
    const mt = judged.reduce((a, s) => a + s.at, 0) / n;
    const mb = judged.reduce((a, s) => a + s.bytes, 0) / n;
    let num = 0;
    let den = 0;
    for (const s of judged) {
      num += (s.at - mt) * (s.bytes - mb);
      den += (s.at - mt) ** 2;
    }
    slopePerMin = den > 0 ? (num / den) * 60_000 : 0;
  }
  if (n < minSamples) reasons.push(`${n} samples after the warm-up, ${minSamples} needed`);
  if (bytes.some((b) => !Number.isFinite(b) || b < 0)) reasons.push('a sample is not a byte count');
  if (opts.ceilingBytes !== undefined && max > opts.ceilingBytes) {
    reasons.push(`max ${(max / MB).toFixed(1)} MB > ceiling ${(opts.ceilingBytes / MB).toFixed(1)} MB`);
  }
  if (opts.growthRatio !== undefined && n >= minSamples && lateMedian > earlyMedian * opts.growthRatio) {
    reasons.push(
      `late median ${(lateMedian / MB).toFixed(1)} MB > early median ${(earlyMedian / MB).toFixed(1)} MB x ${opts.growthRatio}`,
    );
  }
  const ok = reasons.length === 0;
  const line =
    `${opts.arm}: memory ${n} samples, early median ${(earlyMedian / MB).toFixed(1)} MB, late median ` +
    `${(lateMedian / MB).toFixed(1)} MB, max ${(max / MB).toFixed(1)} MB, slope ${(slopePerMin / MB).toFixed(2)} MB/min: ` +
    (ok ? 'ok' : `FAIL (${reasons.join('; ')})`);
  return { ok, reasons, stats: { n, max, earlyMedian, lateMedian, slopePerMin }, line };
}
