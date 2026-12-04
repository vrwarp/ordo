import type { Page } from '@playwright/test';
import type {
  LinkTraceRecord,
  LinkTraceSnapshot,
  RingSnapshot,
} from '../apps/output/src/picture-contract.ts';
import { assertNoDrops } from './flipring.ts';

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

/** O11: a run's longest gap between asset beats as the link saw them, fresh and warm generations apart (ms). */
export type BeatGaps = {
  fresh: { ms: number; gen: number };
  warm: { ms: number; gen: number };
  /** The generations that traced a gap. */
  gens: number[];
};

/**
 * O11 (orchestrator, third batch): the longest gap between consecutive asset beats in a run, read from the link's
 * 'beatgap' records (each a generation's new longest gap, on the beats' own `at`; `fresh` when the gap began before
 * the generation's first job end, Q139). A warm gap of HEARTBEAT_MISS_MS (120) or more in a run with no fault
 * injected is a defect to fix, not a print.
 */
export function beatGaps(trace: LinkTraceSnapshot): BeatGaps {
  const out: BeatGaps = { fresh: { ms: 0, gen: -1 }, warm: { ms: 0, gen: -1 }, gens: [] };
  for (const r of trace.records) {
    if (r.kind !== 'beatgap' || r.gapMs === undefined || r.gen === undefined) continue;
    if (!out.gens.includes(r.gen)) out.gens.push(r.gen);
    const k = r.fresh ? out.fresh : out.warm;
    if (r.gapMs > k.ms) {
      k.ms = r.gapMs;
      k.gen = r.gen;
    }
  }
  return out;
}
