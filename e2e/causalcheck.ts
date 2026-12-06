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
 * 'jobend' with the worker's `JobSpan` fields (`pool`, `lane`, `gen`, `cancelled`); 'flip' (the link flipped `cue`);
 * 'respawn'. `jobKind` (the JobSpan `kind`) and `role` are REQUIRED on 'send', 'jobstart' and 'jobend'
 * (`TRACE_REQUIRED`): the check THROWS on a record without them (guidance 3 A1, 72), so a live send is judged by its
 * `role` and picture work by its `kind`, never by an order of records or a lane name.
 *
 * Per slice (O1, guidance 72 1.7): the asset worker posts each run of a picture job (`JobSlice`: a run-to-yield
 * slice on its thread, or a decode from its start to its settle), traced as 'slice' with the worker's `from`..`to`.
 * A picture job is picture work during a wait only while one of its runs overlaps the wait (`overlapRuns`, summed):
 * between runs it waits (a read, a permit, its turn) and holds no CPU a live job could have had. A span with no slice
 * record runs whole, start to settle (an older trace, or a job with no run before its settle). pictureBlockedMs keeps
 * the whole span: a general decode permit is held across yields, and the hold is what Q117 measures. A slice with no
 * open span of its key and generation throws (a lost 'jobstart' must not hide work).
 */
import {
  FRAME_MS_60,
  type JobSpan,
  type LinkTraceRecord,
  type LinkTraceSnapshot,
} from '../apps/output/src/picture-contract.ts';
import { assertNoDrops, quantile } from './flipring.ts';

/** A trace record: the contract's. */
export type TraceRecord = LinkTraceRecord;
export type TraceSnapshot = LinkTraceSnapshot;

/** Throws on a 'send' without `role` or a 'jobstart'/'jobend' without `jobKind` (guidance 3 A1, 72 1.3). */
export function assertTraceFields(trace: TraceSnapshot, arm: string): void {
  for (const r of trace.records) {
    if (r.kind === 'send' && r.role === undefined)
      throw new Error(`${arm}: link trace 'send' seq ${r.seq} has no role`);
    if ((r.kind === 'jobstart' || r.kind === 'jobend') && r.jobKind === undefined)
      throw new Error(`${arm}: link trace '${r.kind}' seq ${r.seq} has no jobKind`);
  }
}

/** One job's run in the asset worker, from its 'jobstart' to its real settle ('jobend'), or open (end Infinity). */
export type Span = {
  key: string;
  gen: number | undefined;
  kind: JobSpan['kind'];
  pool: string | undefined;
  lane: string | undefined;
  start: number;
  end: number;
  endedBy: 'jobend' | 'respawn' | 'open';
  cancelled: boolean;
  /**
   * When it really ran (guidance 72 1.7): its traced runs ('slice' records), or `[[start, end]]` when it traced none.
   */
  runs: [number, number][];
};

/** Whether a span is picture work (hole 2: by the job's kind, in any pool or lane; never by a lane name). */
export function isPictureWork(s: Pick<Span, 'kind'>): boolean {
  return s.kind === 'picture';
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
        kind: r.jobKind ?? 'other',
        pool: r.pool,
        lane: r.lane,
        start: r.mono,
        end: Number.POSITIVE_INFINITY,
        endedBy: 'open',
        cancelled: false,
        runs: [],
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
    } else if (r.kind === 'slice') {
      const s = open.get(id(r))?.[0];
      if (!s)
        throw new Error(`link trace 'slice' seq ${r.seq} (${r.key}): no open job of its key and generation`);
      s.runs.push([r.from ?? r.mono, r.to ?? r.mono]);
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
  for (const s of spans) if (!s.runs.length) s.runs.push([s.start, s.end]);
  return spans;
}

/** A live send (or fallback start) and the start of its job in the asset worker. */
export type LiveWait = {
  key: string;
  cue: number;
  /** The link's send (the earliest 'send' or 'fbstart' of the key still waiting). */
  sendAt: number;
  /** Its job's 'jobstart' (for a never-started send judged at the snapshot: the snapshot's time). */
  startAt: number;
  waitMs: number;
  via: 'send' | 'fbstart';
  /** The started job's kind (undefined for a send that never started). */
  jobKind?: JobSpan['kind'];
};

export type Unstarted = Omit<LiveWait, 'startAt' | 'waitMs'> & {
  /** A later flip or live send of another cue, or a respawn, came after it: it no longer matters. */
  superseded: boolean;
};

/**
 * The live waits of a trace, in send order: each live 'send' (role 'live') or 'fbstart' to the next 'jobstart' of the
 * same key. A send whose job never started is listed in `unstarted`, marked `superseded` when a later flip or live
 * send of ANOTHER cue, or a respawn, followed it.
 */
export function liveWaits(trace: TraceSnapshot): { waits: LiveWait[]; unstarted: Unstarted[] } {
  const waits: LiveWait[] = [];
  const pending = new Map<string, Unstarted>();
  const supersede = (cue: number | undefined) => {
    for (const p of pending.values()) if (cue === undefined || p.cue !== cue) p.superseded = true;
  };
  for (const r of trace.records) {
    if (r.kind === 'flip') supersede(r.cue);
    else if (r.kind === 'respawn') supersede(undefined);
    else if (r.kind === 'send' || r.kind === 'fbstart') {
      const live = r.kind === 'fbstart' || r.role === 'live';
      if (!live) continue;
      supersede(r.cue);
      if (!pending.has(r.key))
        pending.set(r.key, { key: r.key, cue: r.cue, sendAt: r.mono, via: r.kind, superseded: false });
    } else if (r.kind === 'jobstart') {
      const w = pending.get(r.key);
      if (w) {
        pending.delete(r.key);
        const { superseded: _, ...rest } = w;
        waits.push({
          ...rest,
          startAt: r.mono,
          waitMs: r.mono - w.sendAt,
          ...(r.jobKind ? { jobKind: r.jobKind } : {}),
        });
      }
    }
  }
  return { waits, unstarted: [...pending.values()] };
}

export type Offender = { wait: LiveWait; spans: Span[]; overlapMs: number; neverStarted?: true };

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
  /** Long waits with only non-picture work overlapping: printed for attribution (bounded by `unattributedBound`). */
  unattributed: { wait: LiveWait; spans: Span[] }[];
  /** Fewer waits judged than `minJudged` (a window that judged too little fails). */
  judgedShort: boolean;
  /** Live sends that never started and no longer matter (superseded): printed only. */
  supersededUnstarted: number;
  /** The largest picture overlap of any offender (the Q118 magnitude the arm bounds). */
  maxOverlapMs: number;
  maxMs: number;
  p99Ms: number;
  lines: string[];
};

function overlap(s: Span, a: number, b: number): number {
  return Math.max(0, Math.min(s.end, b) - Math.max(s.start, a));
}

/** How long `s` really ran within [a, b]: its runs' overlaps, summed (guidance 72 1.7). */
export function overlapRuns(s: Pick<Span, 'runs'>, a: number, b: number): number {
  let t = 0;
  for (const [x, y] of s.runs) t += Math.max(0, Math.min(y, b) - Math.max(x, a));
  return t;
}

/**
 * The Q115.a causal check over one window's trace. Throws when the trace dropped records (hole 3) or a record lacks
 * `role`/`jobKind`. `frameMs` is one frame (60 Hz); `skipFirst` (Q113.a, default true) leaves the window's first live
 * send out of the verdict. `takenAt` (mono, when the trace was read): a live send that never started, is not
 * superseded and is older than one frame then is an offender whatever overlaps (guidance 3 A2). `minJudged`: at
 * least this many waits must be judged (no vacuous pass on an empty window; the arm passes its steady GOs - 1).
 */
export function causalCheck(
  trace: TraceSnapshot,
  opts: { arm: string; frameMs?: number; skipFirst?: boolean; takenAt: number; minJudged: number },
): CausalResult {
  const { arm } = opts;
  const frameMs = opts.frameMs ?? FRAME_MS_60;
  assertNoDrops(trace, 'link trace', arm);
  assertTraceFields(trace, arm);
  const spans = jobSpans(trace);
  const { waits, unstarted } = liveWaits(trace);
  const skipFirst = opts.skipFirst ?? true;
  const skipped = skipFirst ? waits[0] : undefined;
  const checked = skipFirst ? waits.slice(1) : waits;
  const offenders: Offender[] = [];
  const unattributed: CausalResult['unattributed'] = [];
  // A never-started live send, judged at the snapshot: its wait runs to `takenAt`.
  const never: LiveWait[] = unstarted
    .filter((u) => !u.superseded && opts.takenAt - u.sendAt > frameMs)
    .map(({ superseded: _, ...u }) => ({ ...u, startAt: opts.takenAt, waitMs: opts.takenAt - u.sendAt }));
  const supersededUnstarted = unstarted.filter((u) => u.superseded).length;
  let pictureBlockedMs = 0;
  // A decode permit is held across yields: the whole span is the hold Q117 measures.
  for (const w of [...waits, ...never]) {
    for (const s of spans) {
      if (isPictureWork(s) && s.pool === 'general' && !own(s, w))
        pictureBlockedMs += overlap(s, w.sendAt, w.startAt);
    }
  }
  for (const w of checked) {
    if (!(w.waitMs > frameMs)) continue;
    const during = spans.filter((s) => !own(s, w) && overlap(s, w.sendAt, w.startAt) > 0);
    // Picture work only while one of its runs overlaps the wait (per slice); other work by its whole span.
    const pics = during.filter((s) => isPictureWork(s) && overlapRuns(s, w.sendAt, w.startAt) > 0);
    if (pics.length) {
      offenders.push({
        wait: w,
        spans: pics,
        overlapMs: pics.reduce((t, s) => t + overlapRuns(s, w.sendAt, w.startAt), 0),
      });
    } else unattributed.push({ wait: w, spans: during });
  }
  for (const w of never) {
    const pics = spans.filter((s) => isPictureWork(s) && overlapRuns(s, w.sendAt, w.startAt) > 0);
    offenders.push({
      wait: w,
      spans: pics,
      overlapMs: pics.reduce((t, s) => t + overlapRuns(s, w.sendAt, w.startAt), 0),
      neverStarted: true,
    });
  }
  const ms = checked.map((w) => w.waitMs);
  const maxMs = ms.length ? Math.max(...ms) : 0;
  const p99Ms = ms.length ? quantile(ms, 0.99) : 0;
  const judgedShort = checked.length + never.length < opts.minJudged;
  const maxOverlapMs = offenders.length ? Math.max(...offenders.map((o) => o.overlapMs)) : 0;
  const ok = !judgedShort && offenders.length === 0 && pictureBlockedMs === 0;
  const fmt = (w: LiveWait) => `${w.via} ${w.key} (cue ${w.cue}) waited ${w.waitMs.toFixed(1)} ms`;
  const span = (s: Span) =>
    `${s.kind ?? '?'} ${s.key} pool ${s.pool ?? '?'} lane ${s.lane ?? '?'} ` +
    `${s.start.toFixed(1)}..${Number.isFinite(s.end) ? s.end.toFixed(1) : 'open'}${s.cancelled ? ' cancelled' : ''}`;
  const lines = [
    `${arm}: causal check (Q115.a) ${ok ? 'ok' : 'FAIL'}: ${checked.length} live waits judged, max ` +
      `${maxMs.toFixed(1)} ms, p99 ${p99Ms.toFixed(1)} ms, ${offenders.length} with picture work running, ` +
      `pictureBlockedMs ${pictureBlockedMs.toFixed(1)}, ${never.length} never started, ` +
      `${supersededUnstarted} never started but superseded, max offender overlap ${maxOverlapMs.toFixed(1)} ms`,
    skipped ? `  first live send skipped (Q113.a): ${fmt(skipped)}` : '  no live send in the window',
    ...(judgedShort
      ? [`  FAIL: ${checked.length + never.length} live waits judged, at least ${opts.minJudged} required`]
      : []),
    ...offenders.map(
      (o) =>
        `  OFFENDER ${o.neverStarted ? 'never started: ' : ''}${fmt(o.wait)}` +
        `${o.spans.length ? ` during ${o.spans.map(span).join('; ')}` : ''}`,
    ),
    ...unattributed.map(
      (u) =>
        `  long wait, no picture work: ${fmt(u.wait)}${u.spans.length ? ` during ${u.spans.map(span).join('; ')}` : ''}`,
    ),
  ];
  return {
    ok,
    offenders,
    pictureBlockedMs,
    checked,
    skipped,
    unattributed,
    judgedShort,
    supersededUnstarted,
    maxOverlapMs,
    maxMs,
    p99Ms,
    lines,
  };
}

/** The wait's OWN span (same key, same kind, started when the wait ended): never its own offender (guidance 72 1.4). */
function own(s: Span, w: LiveWait): boolean {
  return s.key === w.key && s.kind === w.jobKind && s.start === w.startAt;
}

/**
 * Arm I (guidance 3 A9, 72 1.8): waits no picture span explains (upload, GC, main thread) are bounded against the off
 * arm: over every checked wait that is not an offender, max <= off max + 2 frames and p99 <= off p99 + 1 frame. The
 * two slacks are proposals (stated in the PR). Throws when a side judged no wait (no vacuous pass).
 */
export function unattributedBound(
  arm: string,
  pictures: readonly CausalResult[],
  off: readonly CausalResult[],
  frameMs = FRAME_MS_60,
): { ok: boolean; line: string } {
  const waits = (rs: readonly CausalResult[]) =>
    rs.flatMap((r) => r.checked.filter((w) => !r.offenders.some((o) => o.wait === w)).map((w) => w.waitMs));
  const on = waits(pictures);
  const of = waits(off);
  if (!on.length || !of.length)
    throw new Error(
      `${arm}: unattributed bound with no judged waits (pictures ${on.length}, off ${of.length})`,
    );
  const maxOn = Math.max(...on);
  const maxOff = Math.max(...of);
  const p99On = quantile(on, 0.99);
  const p99Off = quantile(of, 0.99);
  const ok = maxOn <= maxOff + 2 * frameMs && p99On <= p99Off + frameMs;
  return {
    ok,
    line:
      `${arm}: waits with no picture work: max ${maxOn.toFixed(1)} vs off ${maxOff.toFixed(1)} (+2 frames), ` +
      `p99 ${p99On.toFixed(1)} vs off ${p99Off.toFixed(1)} (+1 frame): ${ok ? 'ok' : 'FAIL'}`,
  };
}

/**
 * Q117: arm I's permit-wait max-vs-max, PRINTED (with pictures; arm I has no off window) and never asserted (the round-8
 * `picturesPermitWaitMax <= offPermitWaitMax + FRAME_MS` is not a check any more).
 */
export function permitWaitLine(arm: string, pictures: readonly number[], off: readonly number[]): string {
  const max = (xs: readonly number[]) => (xs.length ? Math.max(...xs) : 0);
  return (
    `${arm}: permit wait max ${max(pictures).toFixed(1)} ms with pictures, ${max(off).toFixed(1)} ms off ` +
    `(p99 ${(pictures.length ? quantile(pictures, 0.99) : 0).toFixed(1)} / ${(off.length ? quantile(off, 0.99) : 0).toFixed(1)}; printed only, Q117)`
  );
}
