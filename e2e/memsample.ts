/**
 * B1 "Pictures on": memory samples of arm N (the 222-GO memory window, design/29 B1; rebuild plan Track E). Pure
 * helpers, unit-tested in memsample.test.ts; the arm's reader is `procPssReader`: the summed PSS of every Chromium
 * process (never the page JS heap: bitmaps live in workers and the GPU process; guidance 3 A12, 12 B1, 73), and
 * `bitmapBalance` judges the output's bitmap counters, which see what bytes do not.
 *
 * RECONSTRUCTION: the round-8 `memBounds` source was lost; its name and its use (arm N's S5 memory figures, "with a
 * deadline") survived. The rules here are stated, not recovered: enough samples after a warm-up, a ceiling, and the
 * late-window median no larger than the early-window median times a growth ratio. Both bounds are REQUIRED; the arm
 * names them and says why; nothing here is an owner bound.
 *
 * The deadline: arm N hung for an hour on the LO hub at 3840 in round 7. `sampleMemory` races every read and the
 * whole run against a deadline and returns `timedOut` with what it has, never hangs; the arm's gate
 * (reportonly.ts `gatedWith`) then fails a blocking arm on it and prints it for a report-only one (Q108, Q114).
 */
import { readFile } from 'node:fs/promises';
import type { Browser, CDPSession } from '@playwright/test';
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
 * Judges arm N's sampling: a sampling that timed out or stopped on a read error FAILS (the arm's gate then decides
 * whether that fails the run or prints, reportonly.ts); the first `warmup` samples are left out (cold caches, the
 * first decodes); at least `minSamples` (default 6) must remain; the largest must not exceed `ceilingBytes`; and the
 * median of the last third must not exceed the median of the first third times `growthRatio`. Both bounds are
 * required (a missing, zero or NaN one fails).
 */
export function memBounds(
  sampling: Sampling,
  opts: { arm: string; warmup?: number; minSamples?: number; ceilingBytes: number; growthRatio: number },
): MemVerdict {
  const reasons: string[] = [];
  if (sampling.timedOut) reasons.push(`sampling timed out: ${sampling.reason ?? 'no reason'}`);
  else if (sampling.reason) reasons.push(`sampling stopped: ${sampling.reason}`);
  if (!(opts.ceilingBytes > 0) || !(opts.growthRatio >= 1))
    reasons.push('ceilingBytes > 0 and growthRatio >= 1 are required');
  const judged = sampling.samples.slice(opts.warmup ?? 0);
  const n = judged.length;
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
  if (max > opts.ceilingBytes) {
    reasons.push(`max ${(max / MB).toFixed(1)} MB > ceiling ${(opts.ceilingBytes / MB).toFixed(1)} MB`);
  }
  if (n >= minSamples && lateMedian > earlyMedian * opts.growthRatio) {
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

/** `Pss:   123 kB` of /proc/<pid>/smaps_rollup, in bytes; null when the line is missing. */
export function parsePssKb(rollup: string): number | null {
  const m = /^Pss:\s+(\d+)\s+kB$/m.exec(rollup);
  return m ? Number(m[1]) * 1024 : null;
}

export type Proc = { pid: number; type: string };

/**
 * Sums PSS over the processes. One that exited between the listing and the read (ENOENT, ESRCH) counts 0; but no
 * readable 'renderer' or no readable 'browser' process throws: a wrong figure must not look like a small one.
 */
export async function sumPss(
  procs: readonly Proc[],
  readRollup: (pid: number) => Promise<string>,
): Promise<number> {
  let sum = 0;
  const read = new Set<string>();
  for (const p of procs) {
    let text: string;
    try {
      text = await readRollup(p.pid);
    } catch (err) {
      const code = (err as { code?: string }).code;
      if (code === 'ENOENT' || code === 'ESRCH') continue;
      throw new Error(`PSS of ${p.type} process ${p.pid}: ${String(err)}`);
    }
    const b = parsePssKb(text);
    if (b === null) throw new Error(`PSS of ${p.type} process ${p.pid}: no Pss line`);
    sum += b;
    read.add(p.type);
  }
  for (const t of ['browser', 'renderer'])
    if (!read.has(t)) throw new Error(`PSS: no readable ${t} process among ${procs.length}`);
  return sum;
}

/**
 * Arm N's `read`: the summed PSS of every process Chromium lists (browser, renderer, GPU, utility; SwiftShader
 * textures are ordinary memory of the GPU process). Linux only: elsewhere it throws, and `sampleMemory` turns that
 * into a stop reason that `memBounds` fails; never a silent fallback to a page heap figure.
 */
export function procPssReader(browser: Browser): () => Promise<number> {
  let cdp: CDPSession | undefined;
  return async () => {
    if (process.platform !== 'linux') throw new Error('PSS reader is Linux only');
    cdp ??= await browser.newBrowserCDPSession();
    const { processInfo } = (await cdp.send('SystemInfo.getProcessInfo')) as {
      processInfo: { id: number; type: string }[];
    };
    return sumPss(
      processInfo.map((p) => ({ pid: p.id, type: p.type })),
      (pid) => readFile(`/proc/${pid}/smaps_rollup`, 'utf8'),
    );
  };
}

/** One worker's bitmap counters (apps/output bitmap counters, test mode). */
export type WorkerCounts = { created: number; received: number; closed: number; transferred: number };

/**
 * The output's bitmap accounting at quiescence (guidance 12 B1, 73 1d): what each worker holds open by its counters
 * equals what its containers hold (render: stacks and stand-in slots; asset: its caches); the render worker holds at
 * most `perLayer` (6) a layer; every bitmap the asset worker transferred arrived; and the counters saw at least
 * `minReceived` arrivals (counters never installed read all zeros and would pass the rest).
 */
export function bitmapBalance(
  c: { render: WorkerCounts & { held: number }; asset: WorkerCounts & { cached: number } },
  opts: { arm: string; layers: number; perLayer?: number; minReceived: number },
): { ok: boolean; reasons: string[]; line: string } {
  const reasons: string[] = [];
  const perLayer = opts.perLayer ?? 6;
  const all = [
    c.render.created,
    c.render.received,
    c.render.closed,
    c.render.transferred,
    c.render.held,
    c.asset.created,
    c.asset.received,
    c.asset.closed,
    c.asset.transferred,
    c.asset.cached,
  ];
  if (all.some((v) => !Number.isInteger(v) || v < 0)) reasons.push('a count is not a non-negative integer');
  const rOpen = c.render.created + c.render.received - c.render.closed - c.render.transferred;
  if (rOpen !== c.render.held)
    reasons.push(`render: ${rOpen} bitmaps open by the counters, ${c.render.held} held`);
  if (c.render.held > opts.layers * perLayer)
    reasons.push(`render: ${c.render.held} held > ${opts.layers} layers x ${perLayer}`);
  const aOpen = c.asset.created + c.asset.received - c.asset.closed - c.asset.transferred;
  if (aOpen !== c.asset.cached)
    reasons.push(`asset: ${aOpen} bitmaps open by the counters, ${c.asset.cached} cached`);
  if (c.asset.transferred !== c.render.received)
    reasons.push(`asset transferred ${c.asset.transferred}, render received ${c.render.received}`);
  if (c.render.received < opts.minReceived)
    reasons.push(`render received ${c.render.received} bitmaps, at least ${opts.minReceived} expected`);
  const ok = reasons.length === 0;
  const line =
    `${opts.arm}: bitmaps render ${JSON.stringify(c.render)}, asset ${JSON.stringify(c.asset)}: ` +
    (ok ? 'balanced' : `FAIL (${reasons.join('; ')})`);
  return { ok, reasons, line };
}
