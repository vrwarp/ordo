import { HOLD_BOUND_MS, type LinkTraceRecord, type RingRecord } from '../apps/output/src/picture-contract.ts';
import { quantile } from './flipring.ts';

/**
 * Arm H attribution (guidance 18 Step 0 table, guidance 79 section 3, guidance 23 step 4 item 4): why one GO flipped
 * late, from the link trace and the flip ring of its run. Pure; first match wins, in this order:
 *
 *  VOID  a ring or the trace wrapped (dropped > 0): the run is void, not a late GO
 *  W     a watchdog 'stall' or 'respawn' record between the GO and its flip (a C1 defect, not arm H)
 *  H7    the GO reached the link late: transit (link receipt minus the test's click) above H7_TRANSIT_MS
 *  H3    a cue with NO picture row took the picture wait path: a picture job of it, a 'giveup', or a stand-in flip
 *  H5    reorder or eviction: two live fallback jobs of this GO (a 'missing' ack restarts it)
 *  H4    a render stall run inside the interval while a picture bitmap arrived ('held' of a picture) in it
 *  H1    a picture job's span (start..end, any role) overlapping the interval, and no render stall run in it
 *  H2    a render stall run in the interval with no picture span overlapping it (process contention or GC)
 *  U     none of these: print the raw records
 */
export type HClass = 'VOID' | 'W' | 'H7' | 'H3' | 'H5' | 'H4' | 'H1' | 'H2' | 'U';

/** The link received the GO this much after the test sent it: H7 (guidance 79 row 2). */
export const H7_TRANSIT_MS = 50;

export type GoInput = {
  /** The GO's trace record ('go', its `mono` the link's receipt). */
  go: LinkTraceRecord;
  /** The presented time of its flip (ring clock), or null when it never flipped. */
  flipAt: number | null;
  /** The test's own stamp when it sent the GO (page monoNow), when it has one. */
  clickAt?: number;
  /** Whether the cue has a picture row (a pictured cue may take the wait path by design). */
  hasRow: boolean;
};

export type Attribution = { cls: HClass; why: string };

type Span = { key: string; job: number | undefined; start: number; end: number };

/** Picture job spans of the trace (start..end; an open span ends at +Infinity). */
export function pictureSpans(trace: readonly LinkTraceRecord[]): Span[] {
  const open = new Map<string, Span>();
  const out: Span[] = [];
  for (const r of trace) {
    if (r.jobKind !== 'picture') continue;
    const id = `${r.key}#${r.job}`;
    if (r.kind === 'jobstart') {
      const s = { key: r.key, job: r.job, start: r.mono, end: Number.POSITIVE_INFINITY };
      open.set(id, s);
      out.push(s);
    } else if (r.kind === 'jobend') {
      const s = open.get(id);
      if (s) {
        s.end = r.mono;
        open.delete(id);
      }
    }
  }
  return out;
}

const overlaps = (a0: number, a1: number, b0: number, b1: number) => a0 < b1 && b0 < a1;

export function classifyGo(
  g: GoInput,
  trace: { records: readonly LinkTraceRecord[]; dropped: number },
  ring: { records: readonly RingRecord[]; dropped: number },
): Attribution {
  if (trace.dropped > 0 || ring.dropped > 0)
    return { cls: 'VOID', why: `wrapped: trace dropped ${trace.dropped}, ring dropped ${ring.dropped}` };
  const t0 = g.go.mono;
  const t1 = g.flipAt ?? Number.POSITIVE_INFINITY;
  const inWin = (at: number) => at >= t0 && at <= t1;
  const wd = trace.records.find((r) => (r.kind === 'stall' || r.kind === 'respawn') && inWin(r.mono));
  if (wd) return { cls: 'W', why: `${wd.kind} at +${(wd.mono - t0).toFixed(1)} ms` };
  if (g.clickAt !== undefined && t0 - g.clickAt > H7_TRANSIT_MS)
    return { cls: 'H7', why: `transit ${(t0 - g.clickAt).toFixed(1)} ms` };
  const mine = trace.records.filter((r) => r.go === g.go.go && r.go !== undefined);
  if (!g.hasRow) {
    const wait = mine.find(
      (r) =>
        (r.kind === 'send' && r.jobKind === 'picture') ||
        r.kind === 'giveup' ||
        r.kind === 'standin' ||
        r.kind === 'fbstart',
    );
    const siFlip = ring.records.find((r) => r.kind === 'flip' && r.go === g.go.go && r.what === 'standin');
    if (wait || siFlip)
      return { cls: 'H3', why: `a cue with no picture row: ${wait ? wait.kind : 'stand-in flip'}` };
  }
  const fb = mine.filter((r) => r.kind === 'fbstart');
  if (fb.length >= 2) return { cls: 'H5', why: `${fb.length} live fallback jobs for one GO` };
  const stall = ring.records.find((r) => r.kind === 'stall-run' && overlaps(r.at, r.at + r.totalDur, t0, t1));
  const arrival = trace.records.find((r) => r.kind === 'held' && r.what === 'picture' && inWin(r.mono));
  if (stall && arrival)
    return {
      cls: 'H4',
      why: `render stall run ${stall.frames} frames (max ${stall.maxDur.toFixed(1)} ms) while a picture arrived at +${(arrival.mono - t0).toFixed(1)} ms`,
    };
  const span = pictureSpans(trace.records).find((s) => overlaps(s.start, s.end, t0, t1));
  if (span && !stall)
    return {
      cls: 'H1',
      why: `picture job ${span.key.slice(0, 16)} on the asset thread from +${(span.start - t0).toFixed(1)} to +${(span.end - t0).toFixed(1)} ms`,
    };
  if (stall && !span)
    return {
      cls: 'H2',
      why: `render stall run ${stall.frames} frames (max ${stall.maxDur.toFixed(1)} ms), no picture span`,
    };
  return {
    cls: 'U',
    why:
      span && stall
        ? 'a render stall run AND a picture span, no picture arrival: not one class'
        : 'no record explains it',
  };
}

/** One GO of an arm H run as the gate reads it: its hold (null: never flipped before the next GO). */
export type GateRow = { idx: number; cue: number; hold: number | null; pictured: boolean };

/**
 * Arm H's gate (owner Q140): it BLOCKS only on late plain GOs, a plain GO whose hold is above HOLD_BOUND_MS (183.3)
 * or that never flipped. Late pictured GOs never block (a pictured cue may take the wait path by design). The plain
 * P50/P99 (and the spec's split by the cue a GO leaves) are printed as evidence, never judged: the render-side cost
 * of compositing the outgoing finished picture stays deferred (Q118/O1) and is on the post-B1 list (guidance 36);
 * there is no off/on or A/A comparison in the gate.
 */
export function armHGate(rows: readonly GateRow[]): {
  blocking: string[];
  plainP50: number;
  plainP99: number;
} {
  const plain = rows.filter((r) => !r.pictured);
  const holds = plain.flatMap((r) => (r.hold === null ? [] : [r.hold]));
  return {
    blocking: plain
      .filter((r) => r.hold === null || r.hold > HOLD_BOUND_MS)
      .map((r) => `#${r.idx} cue ${r.cue}: ${r.hold?.toFixed(1) ?? 'never'}`),
    plainP50: quantile(holds, 0.5),
    plainP99: quantile(holds, 0.99),
  };
}
