/**
 * B1 "Pictures on": the Q115.a causal check of arm I, read from the link trace (design/29 B1 §1.5; rebuild plan
 * Track E). Pure functions over a `LinkTraceSnapshot`, unit-tested on synthetic traces in causalcheck.test.ts.
 *
 * Q115.a (owner): a steady-state live send that waited more than one frame FAILS only if a picture job was running in
 * the asset worker during the wait; max and p99 waits are printed; blocking at 1080 on both hubs. Q113.a: each
 * window's first live send (the cold start) is skipped from the verdict and printed. Q117: pictureBlockedMs (a picture
 * job held a GENERAL decode permit during a live or fallback wait) stays blocking; the permit-wait max-vs-max is
 * printed only (`permitWaitLine`), never asserted. Q118: the rule is not loosened; its known LO-hub rate is stated
 * in the PR.
 *
 * The three holes round 8 left (design/29 B1 §1.5), each closed here and pinned by a unit test with a committed
 * mutation (tools/mutations/e5-e7):
 * 1. A job span ends at the worker's REAL settle (the trace's 'jobend', sent when createImageBitmap settled and a
 *    cancelled decode's bitmap was closed), never at the link's cancel record: a cancelled in-flight decode keeps
 *    running until it settles. An asset worker the link replaced ends its spans at the 'respawn' (terminated).
 * 2. Picture work is recognised by the job's kind or its decode pool ('picture'), not by a lane name, so a picture
 *    decode outside the picture lanes is attributed.
 * 3. A trace that wrapped (or has a gap) is refused (`assertNoDrops`), so a lost 'jobstart' cannot hide a span.
 *
 * What the trace must carry (C1 emits it; picture-contract.ts `LinkTraceRecord`): 'send' (the link posted a job to
 * the asset worker) and 'fbstart' (it started a live cue's fallback), each with `key` and `cue`; 'jobstart' and
 * 'jobend' with the worker's `JobSpan` fields (`pool`, `lane`, `gen`, `cancelled`); 'flip' (the link flipped `cue`:
 * from then the cue is the live cue); 'respawn'. Since the contract freeze `jobKind` (the JobSpan `kind`) and `role`
 * are REQUIRED on 'send', 'jobstart' and 'jobend' (`TRACE_REQUIRED`, `traceMissing`); the check still reads them
 * defensively on synthetic traces: without `role`, a 'send' is live when its cue is the cue of the newest 'flip' at
 * or before it; without `jobKind`, picture work is pool 'picture' or a lane named 'picture...'.
 */
import {
  FRAME_MS_60,
  type JobSpan,
  type LinkTraceRecord,
  type LinkTraceSnapshot,
} from '../apps/output/src/picture-contract.ts';
import { assertNoDrops, quantile } from './flipring.ts';

/** A trace record: the contract's (its local widening with `jobKind` and `role` was dropped at the freeze). */
export type TraceRecord = LinkTraceRecord;
export type TraceSnapshot = Omit<LinkTraceSnapshot, 'records'> & { records: TraceRecord[] };

/** One job's run in the asset worker, from its 'jobstart' to its real settle ('jobend'), or open (end Infinity). */
export type Span = {
  key: string;
  gen: number | undefined;
  kind: JobSpan['kind'] | undefined;
  pool: string | undefined;
  lane: string | undefined;
  start: number;
  end: number;
  endedBy: 'jobend' | 'respawn' | 'open';
  cancelled: boolean;
};

/** Whether a span is picture work (hole 2: by kind or decode pool, never by lane name alone). */
export function isPictureWork(s: Pick<Span, 'kind' | 'pool' | 'lane'>): boolean {
  if (s.kind !== undefined) return s.kind === 'picture';
  return s.pool === 'picture' || (s.lane ?? '').startsWith('picture');
}

/**
 * The asset worker's job spans in the trace. A 'jobend' closes the oldest open span of the same key and gen; any
 * cancel record of the link leaves a span open (hole 1); a 'respawn' ends every open span (the worker was
 * terminated); a span still open when the snapshot was taken runs to Infinity (it was still running).
 */
export function jobSpans(trace: TraceSnapshot): Span[] {
  const spans: Span[] = [];
  const open = new Map<string, Span[]>();
  const id = (r: TraceRecord) => `${r.gen ?? ''}|${r.key}`;
  for (const r of trace.records) {
    if (r.kind === 'jobstart') {
      const s: Span = {
        key: r.key,
        gen: r.gen,
        kind: r.jobKind,
        pool: r.pool,
        lane: r.lane,
        start: r.mono,
        end: Number.POSITIVE_INFINITY,
        endedBy: 'open',
        cancelled: false,
      };
      spans.push(s);
      const list = open.get(id(r)) ?? [];
      list.push(s);
      open.set(id(r), list);
    } else if (r.kind === 'jobend') {
      const s = open.get(id(r))?.shift();
      if (s) {
        s.end = r.mono;
        s.endedBy = 'jobend';
        s.cancelled = r.cancelled === true;
      }
    } else if (r.kind === 'respawn') {
      for (const list of open.values()) {
        for (const s of list) {
          s.end = r.mono;
          s.endedBy = 'respawn';
        }
      }
      open.clear();
    }
  }
  return spans;
}

/** A live send (or fallback start) and the start of its job in the asset worker. */
export type LiveWait = {
  key: string;
  cue: number;
  /** The link's send (the earliest 'send' or 'fbstart' of the key still waiting). */
  sendAt: number;
  /** Its job's 'jobstart'. */
  startAt: number;
  waitMs: number;
  via: 'send' | 'fbstart';
};

/**
 * The live waits of a trace, in send order: each live 'send' or 'fbstart' to the next 'jobstart' of the same key.
 * A send whose job never started (cancelled, superseded, or still queued at the snapshot) is listed in `unstarted`.
 */
export function liveWaits(trace: TraceSnapshot): {
  waits: LiveWait[];
  unstarted: Omit<LiveWait, 'startAt' | 'waitMs'>[];
} {
  const waits: LiveWait[] = [];
  const pending = new Map<string, Omit<LiveWait, 'startAt' | 'waitMs'>>();
  let liveCue: number | undefined;
  for (const r of trace.records) {
    if (r.kind === 'flip') liveCue = r.cue;
    else if (r.kind === 'send' || r.kind === 'fbstart') {
      const live = r.kind === 'fbstart' || (r.role !== undefined ? r.role === 'live' : r.cue === liveCue);
      if (live && !pending.has(r.key))
        pending.set(r.key, { key: r.key, cue: r.cue, sendAt: r.mono, via: r.kind });
    } else if (r.kind === 'jobstart') {
      const w = pending.get(r.key);
      if (w) {
        pending.delete(r.key);
        waits.push({ ...w, startAt: r.mono, waitMs: r.mono - w.sendAt });
      }
    }
  }
  return { waits, unstarted: [...pending.values()] };
}

export type Offender = { wait: LiveWait; spans: Span[]; overlapMs: number };

export type CausalResult = {
  ok: boolean;
  /** Waits over one frame with picture work running during them (Q115.a). */
  offenders: Offender[];
  /** Picture work in the GENERAL pool overlapping any live wait, summed (Q117: blocking). */
  pictureBlockedMs: number;
  /** The waits judged (the first of the window skipped, Q113.a). */
  checked: LiveWait[];
  /** The skipped first live send (printed, Q113.a), if any. */
  skipped: LiveWait | undefined;
  /** Long waits with only non-picture work overlapping: printed for attribution, never a failure. */
  unattributed: { wait: LiveWait; spans: Span[] }[];
  maxMs: number;
  p99Ms: number;
  lines: string[];
};

function overlap(s: Span, a: number, b: number): number {
  return Math.max(0, Math.min(s.end, b) - Math.max(s.start, a));
}

/**
 * The Q115.a causal check over one window's trace. Throws when the trace dropped records (hole 3). `frameMs` is one
 * frame (60 Hz); `skipFirst` (Q113.a, default true) leaves the window's first live send out of the verdict.
 */
export function causalCheck(
  trace: TraceSnapshot,
  opts: { arm: string; frameMs?: number; skipFirst?: boolean },
): CausalResult {
  const { arm } = opts;
  const frameMs = opts.frameMs ?? FRAME_MS_60;
  assertNoDrops(trace, 'link trace', arm);
  const spans = jobSpans(trace);
  const { waits, unstarted } = liveWaits(trace);
  const skipFirst = opts.skipFirst ?? true;
  const skipped = skipFirst ? waits[0] : undefined;
  const checked = skipFirst ? waits.slice(1) : waits;
  const offenders: Offender[] = [];
  const unattributed: CausalResult['unattributed'] = [];
  let pictureBlockedMs = 0;
  for (const w of waits) {
    for (const s of spans) {
      if (isPictureWork(s) && s.pool === 'general') pictureBlockedMs += overlap(s, w.sendAt, w.startAt);
    }
  }
  for (const w of checked) {
    if (!(w.waitMs > frameMs)) continue;
    const during = spans.filter((s) => s.key !== w.key && overlap(s, w.sendAt, w.startAt) > 0);
    const pics = during.filter(isPictureWork);
    if (pics.length) {
      offenders.push({
        wait: w,
        spans: pics,
        overlapMs: Math.max(...pics.map((s) => overlap(s, w.sendAt, w.startAt))),
      });
    } else unattributed.push({ wait: w, spans: during });
  }
  const ms = checked.map((w) => w.waitMs);
  const maxMs = ms.length ? Math.max(...ms) : 0;
  const p99Ms = ms.length ? quantile(ms, 0.99) : 0;
  const ok = offenders.length === 0 && pictureBlockedMs === 0;
  const fmt = (w: LiveWait) => `${w.via} ${w.key} (cue ${w.cue}) waited ${w.waitMs.toFixed(1)} ms`;
  const span = (s: Span) =>
    `${s.kind ?? '?'} ${s.key} pool ${s.pool ?? '?'} lane ${s.lane ?? '?'} ` +
    `${s.start.toFixed(1)}..${Number.isFinite(s.end) ? s.end.toFixed(1) : 'open'}${s.cancelled ? ' cancelled' : ''}`;
  const lines = [
    `${arm}: causal check (Q115.a) ${ok ? 'ok' : 'FAIL'}: ${checked.length} live waits judged, max ` +
      `${maxMs.toFixed(1)} ms, p99 ${p99Ms.toFixed(1)} ms, ${offenders.length} with picture work running, ` +
      `pictureBlockedMs ${pictureBlockedMs.toFixed(1)}, ${unstarted.length} never started`,
    skipped ? `  first live send skipped (Q113.a): ${fmt(skipped)}` : '  no live send in the window',
    ...offenders.map((o) => `  OFFENDER ${fmt(o.wait)} during ${o.spans.map(span).join('; ')}`),
    ...unattributed.map(
      (u) =>
        `  long wait, no picture work: ${fmt(u.wait)}${u.spans.length ? ` during ${u.spans.map(span).join('; ')}` : ''}`,
    ),
  ];
  return { ok, offenders, pictureBlockedMs, checked, skipped, unattributed, maxMs, p99Ms, lines };
}

/**
 * Q117: arm I's permit-wait max-vs-max, PRINTED for both arms and never asserted (the round-8
 * `picturesPermitWaitMax <= offPermitWaitMax + FRAME_MS` is not a check any more).
 */
export function permitWaitLine(arm: string, pictures: readonly number[], off: readonly number[]): string {
  const max = (xs: readonly number[]) => (xs.length ? Math.max(...xs) : 0);
  return (
    `${arm}: permit wait max ${max(pictures).toFixed(1)} ms with pictures, ${max(off).toFixed(1)} ms off ` +
    `(p99 ${(pictures.length ? quantile(pictures, 0.99) : 0).toFixed(1)} / ${(off.length ? quantile(off, 0.99) : 0).toFixed(1)}; printed only, Q117)`
  );
}
