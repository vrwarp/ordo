import type { AssetJob, JobRole } from '@ordo/renderer/messages.ts';
import {
  type FallbackFields,
  type FromAssetPicture,
  isLiveRank,
  type JobSpan,
  type MonoMs,
  PICTURE_MAX_HEIGHT,
  PICTURE_MAX_WIDTH,
  type PictureJob,
  type PictureRank,
  type PictureReport,
  type RerankItem,
  type StandInMeta,
} from './picture-contract.ts';

/**
 * The asset worker's B1 picture path (design/29 B1 §1.1-1.3, Track B; the contract is `picture-contract.ts` and
 * docs/b1-contracts.md): the ranked queue of picture jobs and of the fallbacks that stand in for them, the 1920 cap,
 * cancel, the job spans and the heartbeat to the link.
 *
 * - **Rank and admission.** A job waits in one queue with its `PictureRank` (R0 the newest live GO's fallback, R1
 *   its picture, R2 the next cue's picture, R3 everything else). The most urgent waiting job (lowest rank, then
 *   arrival) is the only one that may start: while it waits for its slot, nothing of a lower rank starts, so a
 *   non-preemptible decode never starts while a live job (R0, R1) waits (the admission rule). Pictures have
 *   their own slot (`slots.picture`, one: a decode once started cannot be pre-empted) and fallbacks theirs (a
 *   fallback is a live slide draw in its layer's lane chain, sliced): a live cue's picture decodes beside its
 *   fallback's draw, and the first of the two that is ready is shown (the link's race, Q119).
 * - **The 1920 cap (Q110.c, Q106).** A row wider than PICTURE_MAX_WIDTH or taller than PICTURE_MAX_HEIGHT is
 *   refused undecoded; the host decodes at the row's size (never above it), and a bitmap that still comes out
 *   larger is closed and refused.
 * - **Cancel.** A queued job is dropped and never reports. A running job is marked: a decode cannot be
 *   pre-empted, so its bitmap is closed when the decode settles, and its span ends then, never at the cancel.
 * - **Spans and beats (after `watch`).** A span per job ('start' when it really starts, 'end' when its work
 *   settled), so the link's watchdog and the Q115.a causal check see what ran on this worker and in which pool;
 *   a beat every `beatMs`, and a progress beat between two pieces of work (after a slice, after a decode settled)
 *   once half a beat has passed: a thread that works in short slices beats between them even when its timers
 *   are late (design/29 B1 §1.3, Q128).
 *
 * Pure apart from its host (time, timers, the decode, the render port), so the shared contract suite runs it
 * on a manual clock (`picture-decode.test.ts`) and the worker runs it on the real ones (`asset.worker.ts`).
 */

/** A decoded picture: an ImageBitmap in the worker. */
export type Bitmap = { readonly width: number; readonly height: number; close(): void };

/** How a host's decode of a picture settled. */
export type DecodeResult<B extends Bitmap> =
  | { ok: true; bitmap: B; decodeStartAt: number; decodeEndAt: number; bytes: number }
  | {
      ok: false;
      error: string;
      cause?: PictureReport['cause'];
      decodeStartAt?: number;
      decodeEndAt?: number;
    }
  /** Cancelled before the decode was called (nothing was decoded). */
  | { ok: false; cancelled: true };

/** A running job as its host sees it. */
export type Run = {
  /** Call once, when the job really starts (it may wait in the host's own lanes first). */
  started(): void;
  /** The queue cancelled it (the host may stop before its decode; a decode already called settles). */
  readonly cancelled: boolean;
};

export interface PictureHost<B extends Bitmap> {
  /** monoNow() in the worker. */
  now(): number;
  /** A repeating timer; returns its stop. */
  every(ms: number, fn: () => void): () => void;
  post(m: FromAssetPicture): void;
  /** Read and decode `job.hash` at `job.w` x `job.h` (never larger); call `settled` exactly once. */
  decode(job: PictureJob, run: Run, settled: (r: DecodeResult<B>) => void): void;
  /** Send the bitmap to the render worker as the layer's content under `job.key` (it is the renderer's then). */
  deliver(job: PictureJob, bitmap: B): void;
  /**
   * Draw the fallback (a live slide job, which answers 'done' itself, echoing `ids.gen` and `ids.job`); call
   * `settled` once when its work is over, delivered or cancelled.
   */
  fallback(job: FallbackJob, role: JobRole, ids: FallbackFields, run: Run, settled: () => void): void;
  /** Block this thread for `ms` (test mode's chaos hook, `stall`). */
  block(ms: number): void;
}

export type FallbackJob = Extract<AssetJob, { kind: 'slide' }>;

/** The longest `stall` a worker honours (the watchdog's e2e stalls 10 s). */
export const STALL_MAX_MS = 30_000;

type Kind = 'picture' | 'fallback';

type Entry = {
  kind: Kind;
  key: string;
  rank: PictureRank;
  gen: number;
  /** The link's send number (contract D1), echoed by spans and reports. */
  job: number;
  role: 'live' | 'armed';
  n: number;
  cancelled: boolean;
  startedAt: number;
  picture?: PictureJob;
  fallback?: { job: FallbackJob; role: JobRole; ids: FallbackFields };
};

export type PictureQueueOptions = {
  /** Jobs of a kind running at once (default: one picture, one fallback). */
  slots?: Partial<Record<Kind, number>>;
};

export class PictureQueue<B extends Bitmap> {
  private waiting: Entry[] = [];
  private running = new Set<Entry>();
  private n = 0;
  private watching: { gen: number; beatMs: number; sliceMs: number } | null = null;
  /** Progress events (`progress()`) in this generation: the beat's `work` (contract AssetBeat; see `beat`). */
  private work = 0;
  private stopBeat: (() => void) | null = null;
  private lastBeatAt = Number.NEGATIVE_INFINITY;
  private readonly slots: Record<Kind, number>;

  private readonly host: PictureHost<B>;

  constructor(host: PictureHost<B>, o: PictureQueueOptions = {}) {
    this.host = host;
    this.slots = {
      picture: Math.max(1, o.slots?.picture ?? 1),
      fallback: Math.max(1, o.slots?.fallback ?? 1),
    };
  }

  // ---- messages from the link ----

  /** A picture job: refused at once above the cap, else queued by rank. */
  picture(job: PictureJob): void {
    if (job.w > PICTURE_MAX_WIDTH || job.h > PICTURE_MAX_HEIGHT || !(job.w > 0) || !(job.h > 0)) {
      this.report(job, { outcome: 'refused' });
      return;
    }
    this.enqueue({
      kind: 'picture',
      key: job.key,
      rank: job.rank,
      gen: job.gen,
      job: job.job,
      role: job.role,
      picture: job,
    });
  }

  /** A picture's fallback (a slide job sent with `fallback`, contract FallbackFields): queued by rank. */
  fallback(job: FallbackJob, role: JobRole, ids: FallbackFields): void {
    this.enqueue({
      kind: 'fallback',
      key: job.key,
      rank: ids.rank,
      gen: ids.gen,
      job: ids.job,
      role: role === 'live' ? 'live' : 'armed',
      fallback: { job, role, ids },
    });
  }

  /**
   * The contract freeze's stand-in job, `rerank` and `admit` (picture-contract.ts): accepted and IGNORED until
   * Track B builds them (its suite caps `rerank`, `admit`, `beats` are false until then; contract Q12 is this
   * behaviour without `watch`).
   */
  standIn(_job: FallbackJob, _meta: StandInMeta): void {}
  rerank(_items: RerankItem[]): void {}
  admit(_goAt: MonoMs | null, _windowMs: number, _go: number): void {}

  /** Drop the queued jobs with these keys (they never report); mark the running ones (they settle, then close). */
  cancel(keys: Iterable<string>): void {
    const set = new Set(keys);
    if (!set.size) return;
    this.waiting = this.waiting.filter((e) => {
      if (!set.has(e.key)) return true;
      e.cancelled = true;
      return false;
    });
    for (const e of this.running) if (set.has(e.key)) e.cancelled = true;
    this.pump();
  }

  /** Start the beats and the spans, stamped `gen` (`sliceMs` kept for Track B's slice cap). */
  watch(gen: number, beatMs: number, sliceMs: number): void {
    this.stopBeat?.();
    this.work = 0;
    this.watching = { gen, beatMs: Math.max(1, beatMs), sliceMs };
    this.stopBeat = this.host.every(this.watching.beatMs, () => this.beat());
    this.beat();
  }

  /** Block the thread (test mode's chaos hook): no beats, starts or settles meanwhile. */
  stall(ms: number): void {
    const t = Math.min(STALL_MAX_MS, Math.max(0, ms));
    if (t > 0) this.host.block(t);
  }

  // ---- progress and spans ----

  /**
   * Progress between two pieces of work on this thread (a slice ended, a decode settled): a beat once half a beat
   * has passed since the last, so a thread busy in short slices beats between them whatever its timers do.
   */
  progress(): void {
    const w = this.watching;
    if (!w) return;
    this.work++;
    if (this.host.now() - this.lastBeatAt >= w.beatMs / 2) this.beat('work');
  }

  /** A span of a job outside this queue (a slide, an image, a warm job), stamped with the watch's generation. */
  span(phase: JobSpan['phase'], key: string, kind: JobSpan['kind'], lane: string, cancelled?: boolean): void {
    const w = this.watching;
    if (!w) return;
    this.postSpan({ phase, key, job: 0, kind, role: 'none', lane, pool: 'general', gen: w.gen, cancelled });
  }

  /** The keys waiting (not started), most urgent first; for tests and diagnostics. */
  queued(): string[] {
    return [...this.waiting].sort(order).map((e) => e.key);
  }

  /** The keys running. */
  inFlight(): string[] {
    return [...this.running].map((e) => e.key);
  }

  // ---- internals ----

  /**
   * A beat. Compile fix of the contract freeze: `work` counts progress events; `liveWork` is 0 and `liveOpen`
   * counts live-role jobs waiting or running, NOT yet the contract's per-event semantics (a 'work' beat at EVERY
   * slice end and settle, `liveWork` per live job): Track B's `beats` cap is false until it builds them.
   */
  private beat(why: 'timer' | 'work' = 'timer'): void {
    const w = this.watching;
    if (!w) return;
    const at = this.host.now();
    this.lastBeatAt = at;
    let liveOpen = 0;
    for (const e of this.waiting) if (e.role === 'live') liveOpen++;
    for (const e of this.running) if (e.role === 'live') liveOpen++;
    this.host.post({ t: 'beat', gen: w.gen, at, why, work: this.work, liveWork: 0, liveOpen });
  }

  private postSpan(s: Omit<JobSpan, 't' | 'at' | 'cancelled'> & { cancelled?: boolean }): void {
    const { cancelled, ...rest } = s;
    this.host.post({ t: 'span', ...rest, at: this.host.now(), ...(cancelled ? { cancelled: true } : {}) });
  }

  private entrySpan(e: Entry, phase: JobSpan['phase']): void {
    if (!this.watching) return;
    this.postSpan({
      phase,
      key: e.key,
      job: e.job,
      kind: e.kind,
      role: e.role,
      lane: e.kind === 'picture' ? 'picture' : `layer ${e.fallback!.job.layer}`,
      pool: e.kind === 'picture' ? 'picture' : 'general',
      gen: e.gen,
      cancelled: phase === 'end' && e.cancelled,
    });
  }

  private report(job: PictureJob, r: Omit<PictureReport, 't' | 'layer' | 'key' | 'gen' | 'job'>): void {
    this.host.post({ t: 'picture', layer: job.layer, key: job.key, gen: job.gen, job: job.job, ...r });
  }

  private enqueue(e: Omit<Entry, 'n' | 'cancelled' | 'startedAt'>): void {
    // A key sent again while it waits replaces the waiting one (the link's latest word on it).
    this.waiting = this.waiting.filter((w) => w.key !== e.key);
    this.waiting.push({ ...e, n: this.n++, cancelled: false, startedAt: -1 });
    this.pump();
  }

  private busy(kind: Kind): number {
    let k = 0;
    for (const e of this.running) if (e.kind === kind) k++;
    return k;
  }

  /**
   * Start what may start: only ever the most urgent waiting job. While it waits for its slot nothing else starts,
   * so no lower rank (no R2 or R3 decode) starts while a live job waits.
   */
  private pump(): void {
    for (;;) {
      let best: Entry | undefined;
      for (const e of this.waiting) if (!best || order(e, best) < 0) best = e;
      if (!best) return;
      if (this.busy(best.kind) >= this.slots[best.kind]) return;
      // Admission, stated once more for the reader: `best` is the most urgent, so no live job waits behind it.
      if (!isLiveRank(best.rank) && this.waiting.some((w) => isLiveRank(w.rank))) return;
      this.waiting = this.waiting.filter((w) => w !== best);
      this.start(best);
    }
  }

  private start(e: Entry): void {
    this.running.add(e);
    let started = false;
    let settled = false;
    const run: Run = {
      started: () => {
        if (started || settled) return;
        started = true;
        e.startedAt = this.host.now();
        this.entrySpan(e, 'start');
      },
      get cancelled() {
        return e.cancelled;
      },
    };
    const end = (fn: () => void) => {
      if (settled) return;
      settled = true;
      this.running.delete(e);
      try {
        fn();
      } finally {
        if (started) this.entrySpan(e, 'end');
        this.progress();
        this.pump();
      }
    };
    if (e.kind === 'picture') {
      const job = e.picture!;
      this.host.decode(job, run, (r) => end(() => this.settlePicture(e, job, r)));
    } else {
      const f = e.fallback!;
      this.host.fallback(f.job, f.role, f.ids, run, () => end(() => undefined));
    }
  }

  /** A picture's decode settled: close it if cancelled or too large, else deliver it; then report. */
  private settlePicture(e: Entry, job: PictureJob, r: DecodeResult<B>): void {
    if (!r.ok) {
      if ('cancelled' in r || e.cancelled) return;
      this.report(job, {
        outcome: 'error',
        error: r.error,
        cause: r.cause ?? 'invalid',
        ...(r.decodeStartAt !== undefined ? { decodeStartAt: r.decodeStartAt } : {}),
        ...(r.decodeEndAt !== undefined ? { decodeEndAt: r.decodeEndAt } : {}),
      });
      return;
    }
    const b = r.bitmap;
    if (e.cancelled) {
      b.close();
      return;
    }
    if (b.width > PICTURE_MAX_WIDTH || b.height > PICTURE_MAX_HEIGHT) {
      b.close();
      this.report(job, { outcome: 'refused', decodeStartAt: r.decodeStartAt, decodeEndAt: r.decodeEndAt });
      return;
    }
    try {
      this.host.deliver(job, b);
    } catch (err) {
      b.close();
      this.report(job, {
        outcome: 'error',
        error: (err as Error).message ?? String(err),
        cause: 'unavailable',
      });
      return;
    }
    this.report(job, {
      outcome: 'delivered',
      decodeStartAt: r.decodeStartAt,
      decodeEndAt: r.decodeEndAt,
      bytes: r.bytes,
    });
  }
}

function order(a: Entry, b: Entry): number {
  return a.rank - b.rank || a.n - b.n;
}
