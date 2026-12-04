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
