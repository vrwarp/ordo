import type { Page } from '@playwright/test';
import {
  type LinkTraceRecord,
  type LinkTraceSnapshot,
  type RingSnapshot,
  silentLimitMs,
} from '../apps/output/src/picture-contract.ts';
import { assertNoDrops } from './flipring.ts';
import type { bitmapBalance } from './memsample.ts';

/**
 * B1 arms read one output window through `snap` (guidance 62 T4): the link trace and the render flip ring, in that
 * ORDER (every flip the trace knows of was acked, so it is in the ring read after it; the reverse could show a
 * trace 'flip' with no ring record, read as a lost flip). Both throw when they wrapped (`dropped` > 0), naming the
 * ring and the arm. Clocks: the trace `mono` is the link worker's monoNow(), the ring `at` the render worker's; both
 * are timeOrigin-based (one origin per page) and `snap` does not convert them.
 */
export type Snap = {
  ring: RingSnapshot;
  trace: LinkTraceSnapshot;
  /** The 'go' records, first copies only (`dup` !== true), in receipt order: `mono` = the link's receipt. */
  gos: LinkTraceRecord[];
  compositor: string;
  res: { width: number; height: number };
};

/** The first copy of every GO the link received, in order. */
export function goRecords(trace: LinkTraceSnapshot): LinkTraceRecord[] {
  return trace.records.filter((r) => r.kind === 'go' && r.dup !== true);
}

/** The checks `snap` makes on what it read (pure; throws with the arm's name). */
export function checkSnap(raw: Omit<Snap, 'gos'>, arm: string): Snap {
  assertNoDrops(raw.ring, 'flip ring', arm);
  assertNoDrops(raw.trace, 'link trace', arm);
  const invalid = (raw.trace as { invalid?: number }).invalid ?? 0;
  if (invalid) throw new Error(`${arm}: the link trace has ${invalid} invalid records`);
  return { ...raw, gos: goRecords(raw.trace) };
}

/** One consistent read of one output window (test mode only). */
export async function snap(page: Page, arm: string): Promise<Snap> {
  const raw = await page.evaluate(async () => {
    const o = (
      window as unknown as {
        __ordo: {
          trace?: () => Promise<LinkTraceSnapshot>;
          ring?: () => Promise<RingSnapshot>;
          telemetry(): Record<string, unknown>;
        };
      }
    ).__ordo;
    if (!o.trace || !o.ring) throw new Error('snap: the output is not in test mode');
    const trace = await o.trace();
    const ring = await o.ring();
    const c = document.getElementById('out') as HTMLCanvasElement;
    return {
      trace,
      ring,
      compositor: String(o.telemetry().compositor ?? ''),
      res: { width: c.width, height: c.height },
    };
  });
  return checkSnap(raw, arm);
}

/** One read of the output's bitmap counters (guidance 73 1c, test mode only; judged by memsample `bitmapBalance`). */
export async function bitmapCounts(page: Page): Promise<Parameters<typeof bitmapBalance>[0]> {
  return page.evaluate(async () => {
    const o = (
      window as unknown as {
        __ordo: { bitmapCounts?: () => Promise<Parameters<typeof bitmapBalance>[0]> };
      }
    ).__ordo;
    if (!o.bitmapCounts) throw new Error('bitmapCounts: the output is not in test mode');
    return o.bitmapCounts();
  });
}

/** O11: a run's longest gap between asset beats as the link saw them, fresh and warm generations apart (ms). */
export type BeatGaps = {
  fresh: { ms: number; gen: number };
  warm: { ms: number; gen: number };
  /** Q147: the longest warm gap that is NOT one known one-turn draw (a 'beatgap' record without `drawMs`). */
  bare: { ms: number; gen: number };
  /** The generations that traced a gap. */
  gens: number[];
};

/**
 * O11 (orchestrator, third batch): the longest gap between consecutive asset beats in a run, read from the link's
 * 'beatgap' records (each a generation's new longest gap, on the beats' own `at`; `fresh` when the gap began before
 * the generation's first job end, Q139). A warm gap of the window's SILENT limit (`o11WarmLimit`, Q143, Q144: 160 at
 * 1920x1080) or more in a run with no fault injected is a defect to fix, not a print.
 */
export function beatGaps(trace: LinkTraceSnapshot): BeatGaps {
  const out: BeatGaps = {
    fresh: { ms: 0, gen: -1 },
    warm: { ms: 0, gen: -1 },
    bare: { ms: 0, gen: -1 },
    gens: [],
  };
  const take = (k: { ms: number; gen: number }, ms: number, gen: number) => {
    if (ms > k.ms) {
      k.ms = ms;
      k.gen = gen;
    }
  };
  for (const r of trace.records) {
    if (r.kind !== 'beatgap' || r.gapMs === undefined || r.gen === undefined) continue;
    if (!out.gens.includes(r.gen)) out.gens.push(r.gen);
    take(r.fresh ? out.fresh : out.warm, r.gapMs, r.gen);
    if (!r.fresh && r.drawMs === undefined) take(out.bare, r.gapMs, r.gen);
  }
  return out;
}

/**
 * O11 as Q143 states it: a warm beat gap with no fault injected fails at the window's own SILENT limit
 * (`silentLimitMs`: 160 ms at 1920x1080 (Q144), scaled with the pixels, 400 ms at 3840x2160), the limit the link judges by.
 */
export function o11WarmLimit(res: { width: number; height: number }): number {
  return silentLimitMs(res.width, res.height);
}

/**
 * EFix2 (O15, Q145): every watchdog verdict ('stall') and respawn of a run, as [kind, why, gen, fresh, cue]. An arm
 * with no fault injected allows none: the watchdog must never restart a healthy worker, fresh generations included.
 */
export function watchdogVerdicts(
  trace: LinkTraceSnapshot,
): [string, string, number | '', boolean | '', number][] {
  return trace.records
    .filter((r) => r.kind === 'respawn' || r.kind === 'stall')
    .map((r) => [r.kind, r.why ?? '', r.gen ?? '', r.fresh ?? '', r.cue]);
}

/** Q146: every watchdog ping of a run, as [why, gen, outcome, by, waitMs, cue]. */
export function pingOutcomes(
  trace: LinkTraceSnapshot,
): [string, number | '', string, string, number, number][] {
  return trace.records
    .filter((r) => r.kind === 'ping')
    .map((r) => [r.why ?? '', r.gen ?? '', r.outcome ?? '', r.by ?? '', r.waitMs ?? Number.NaN, r.cue]);
}

/**
 * O11 as the owner's Q146 and Q147 refine it, for one run: printed always; with no fault injected it FAILS on
 * - a warm beat gap of the window's SILENT limit or more that is not one known one-turn draw (`bare`, Q147);
 * - such a gap that is one draw while a watchdog verdict was confirmed ('stall' or 'respawn' in the trace);
 * - any confirmed verdict or respawn (EFix2, O15, Q145, Q147: a confirmed fault-free respawn fails the arm).
 * A ping cancelled by the worker's own messages (Q146) is printed, never failed: the link did not act on it.
 */
export function o11Judge(
  trace: LinkTraceSnapshot,
  res: { width: number; height: number },
  faultFree: boolean,
): { fail: string[]; lines: string[] } {
  const g = beatGaps(trace);
  const limit = o11WarmLimit(res);
  const lim = Math.round(limit * 10) / 10;
  const judged = watchdogVerdicts(trace);
  const lines = [
    `longest beat gap warm ${g.warm.ms} ms (gen ${g.warm.gen}), bare ${g.bare.ms} ms, fresh ${g.fresh.ms} ms (gen ${g.fresh.gen}); gens ${g.gens.join(',')}; limit ${lim} ms at ${res.width}x${res.height}; ${faultFree ? 'no fault injected' : 'fault injected'}`,
    `watchdog pings ${JSON.stringify(pingOutcomes(trace))}`,
    `confirmed verdicts and respawns ${JSON.stringify(judged)}`,
  ];
  const fail: string[] = [];
  if (g.warm.ms >= limit && g.bare.ms < limit) {
    const top = trace.records.find(
      (r) => r.kind === 'beatgap' && !r.fresh && r.gapMs === g.warm.ms && r.drawMs !== undefined,
    );
    lines.push(
      `Q147: the warm gap of ${g.warm.ms} ms is one one-turn draw of ${top?.drawMs ?? '?'} ms (gen ${g.warm.gen}); ${judged.length ? 'a verdict was confirmed' : 'no verdict confirmed: printed, not failed'}`,
    );
    if (faultFree && judged.length)
      fail.push(`a warm beat gap of ${g.warm.ms} ms (limit ${lim} ms) with a confirmed watchdog verdict`);
  }
  if (faultFree && g.bare.ms >= limit)
    fail.push(
      `a warm beat gap of ${g.bare.ms} ms (limit ${lim} ms) with no fault injected, not one one-turn draw`,
    );
  if (faultFree && judged.length)
    fail.push(`a confirmed watchdog verdict or respawn with no fault injected: ${JSON.stringify(judged)}`);
  return { fail, lines };
}

/**
 * Q130.a (owner) and O8: the longest wait of the Q118 data (round 8's arm I failures on the 2-CPU LibreOffice hub:
 * live waits of 156, 112 and 45 ms behind a picture job; recovered-knowledge.md, round 8 item 3). An arm I failure on
 * the LibreOffice hub of exactly the Q118 form (every offender a causal true positive: a live job that STARTED after
 * waiting behind picture work) with no wait longer than this is a stated outcome, not a red run.
 */
export const Q118_WAIT_LIMIT_MS = 156;

/** What arm I's causal result means for the run (Q115.a, Q117, Q118, Q130.a). */
export type ArmIOutcome = { verdict: 'pass' | 'q118' | 'fail'; lines: string[] };

/**
 * Arm I's verdict from its causal check: 'pass' when the check is ok; on the LibreOffice hub, 'q118' when it failed
 * ONLY in the accepted form (offenders that started, each wait <= Q118_WAIT_LIMIT_MS, pictureBlockedMs 0, enough
 * waits judged): the run prints one machine-readable line per offender (`I-Q118 wait=... overlap=... key=...`) and
 * stays green; anything else is 'fail'. On the hub without LibreOffice arm I has no allowance (Q118).
 */
export function armIOutcome(
  r: {
    ok: boolean;
    judgedShort: boolean;
    pictureBlockedMs: number;
    offenders: { wait: { key: string; waitMs: number }; overlapMs: number; neverStarted?: true }[];
  },
  o: { lo: boolean; arm: string },
): ArmIOutcome {
  if (r.ok) return { verdict: 'pass', lines: [`${o.arm}: causal check ok`] };
  const q118 =
    o.lo &&
    !r.judgedShort &&
    r.pictureBlockedMs === 0 &&
    r.offenders.length > 0 &&
    r.offenders.every((x) => !x.neverStarted && x.wait.waitMs <= Q118_WAIT_LIMIT_MS);
  const lines = r.offenders.map(
    (x) =>
      `${q118 ? 'I-Q118' : 'I-FAIL'} form=${x.neverStarted ? 'never-started' : 'causal'} wait=${x.wait.waitMs.toFixed(1)}ms ` +
      `overlap=${x.overlapMs.toFixed(1)}ms key=${x.wait.key} limit=${Q118_WAIT_LIMIT_MS}ms`,
  );
  if (r.judgedShort) lines.push(`I-FAIL form=judged-short`);
  if (r.pictureBlockedMs > 0) lines.push(`I-FAIL form=picture-blocked ms=${r.pictureBlockedMs.toFixed(1)}`);
  return {
    verdict: q118 ? 'q118' : 'fail',
    lines: [
      q118
        ? `${o.arm}: the Q118 form on the LibreOffice hub within ${Q118_WAIT_LIMIT_MS} ms: a stated outcome, not a failure (Q130.a)`
        : `${o.arm}: causal check FAIL`,
      ...lines,
    ],
  };
}

/**
 * The GO marks of a window for `classifyLost` (flipring.ts): every GO the link received after `since` (mono), with
 * its GO number as `gen` (a ring flip carries the same number; a base-path flip carries 0 and is matched by cue).
 */
export function goMarks(
  s: Pick<Snap, 'gos'>,
  since: number,
): { cue: number; at: number; gen: number; schedMs?: number }[] {
  return s.gos
    .filter((g) => g.mono > since)
    .map((g) => {
      if (g.go === undefined) throw new Error(`trace 'go' seq ${g.seq} has no GO number`);
      return {
        cue: g.cue,
        at: g.mono,
        gen: g.go,
        ...(g.schedMs !== undefined ? { schedMs: g.schedMs } : {}),
      };
    });
}

/** The trace's give-up records as `classifyLost` reads them (each with its GO number). */
export function giveupMarks(
  trace: LinkTraceSnapshot,
): { mono: number; cue: number; lateness: number; gen?: number }[] {
  return trace.records
    .filter((r) => r.kind === 'giveup')
    .map((r) => ({
      mono: r.mono,
      cue: r.cue,
      lateness: r.lateness ?? 0,
      ...(r.go !== undefined ? { gen: r.go } : {}),
    }));
}

/** The worker's job run times by kind ('jobstart' to 'jobend' of one key and job), ms, for the printed costs. */
export function jobCosts(trace: LinkTraceSnapshot): Map<string, number[]> {
  const open = new Map<string, LinkTraceRecord>();
  const out = new Map<string, number[]>();
  for (const r of trace.records) {
    const id = `${r.gen ?? ''}|${r.key}|${r.job ?? ''}`;
    if (r.kind === 'jobstart') open.set(id, r);
    else if (r.kind === 'jobend' && !r.cancelled) {
      const s = open.get(id);
      if (!s) continue;
      open.delete(id);
      const k = r.jobKind ?? 'other';
      out.set(k, [...(out.get(k) ?? []), r.mono - s.mono]);
    }
  }
  return out;
}
