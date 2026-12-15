import type { AssetJob, JobRole } from '@ordo/renderer/messages.ts';
import {
  type AssetPong,
  ADMIT_WINDOW_MS,
  type FallbackFields,
  type FromAssetPicture,
  HEARTBEAT_MS,
  isStandInKey,
  type JobRank,
  type JobSlice,
  type JobSpan,
  type MonoMs,
  PICTURE_MAX_HEIGHT,
  PICTURE_MAX_WIDTH,
  type PictureJob,
  type PictureReport,
  RANK_LIVE_STANDIN,
  RANK_NEXT_PICTURE,
  type RerankItem,
  SLICE_CAP_MS,
  type StandInMeta,
  type StandInReport,
} from './picture-contract.ts';

/**
 * The asset worker's B1 picture path (ADR 0017 Decisions 1, 4 and 5; the contract is `picture-contract.ts` and
 * design/29's B1 blocks): the ranked queue of picture decodes, of the fallbacks that stand in for them and of the
 * stand-ins drawn for the first draw, the 1920 cap, cancel, admission, the job spans and the heartbeat to the link.
 *
 * - **Kinds and slots.** Picture decodes (`slots.picture`, one: a decode once started cannot be pre-empted),
 *   fallback draws (one: a live slide draw in its layer's lane chain, sliced) and stand-in draws (one, their own,
 *   so a stand-in never waits behind a fallback that waits for a photo decode: that wait is why it exists).
 * - **Start rule (contract header).** Each kind starts its most urgent waiting job (rank, then stand-in before
 *   fallback before picture, then arrival) when its slot is free; a non-live job (R2, R3) never starts while ANY
 *   live job waits (the admission rule: a non-preemptible decode never starts while a live job waits); a live job
 *   of another kind may start beside a waiting one; within a rank a decode does not start ahead of a draw that
 *   took its slot and has not started yet. A job starts for real when its host runs it (`Run.started`): if by then
 *   it may not (a more urgent job of its kind arrived, a live job waits and it is not live, it is armed inside an
 *   admit window), it gives its slot back and waits again (`started()` answers false and its host runs nothing).
 * - **Admission window (`admit`).** No armed job STARTS and none is DELIVERED while monoNow() is in [goAt - w,
 *   goAt + w); ONE one-shot timer at the window's end resumes it, no other event needed. A settled armed job's
 *   delivery and report wait (its end span does not: the work is over); a cancel closes it at once; a rerank to
 *   live delivers it at once. A newer `admit` replaces the window and its timer; goAt null clears it. The window
 *   is capped at ADMIT_WINDOW_MAX_MS on either side so a bad message cannot hold armed work for ever.
 * - **Same key sent again (by kind and key).** Waiting: replaced (the new job; the old never reports). In flight
 *   and not cancelled (a picture: of the same file): adopted, its job, rank, role and go are the newcomer's, ONE
 *   report. In flight and cancelled: the newcomer is a new job (the old one settles silently).
 * - **`rerank`.** A waiting job of that key AND job number takes the new rank and role (its arrival order is kept);
 *   one in flight is relabelled (its end span and report carry it; a held delivery goes out if it is live now).
 *   Anything else is ignored, no answer.
 * - **The 1920 cap (Q110.c, Q106).** A row wider than PICTURE_MAX_WIDTH or taller than PICTURE_MAX_HEIGHT is
 *   refused undecoded; a bitmap that still comes out larger is closed and refused.
 * - **Cancel.** By key over every kind. A waiting job is dropped and never reports. A running one is marked: a
 *   decode cannot be pre-empted, so its bitmap is closed when it settles, and its span ends then; a cancelled
 *   stand-in never reports.
 * - **Generations.** A `watch` with a new `gen` drops every waiting job of another generation and mutes those in
 *   flight (they settle silently, no span, no report, their bitmaps closed): nothing of an older gen is sent.
 * - **Beats (after `watch`; contract AssetBeat, Q128 a, O4).** One at `watch` and every `beatMs` ('timer');
 *   a 'work' beat at once at every work event of a queue job (a slice end, a read or decode settle, its settle);
 *   `work` counts every work event of the generation, `liveWork` those of jobs whose role is 'live' at that
 *   moment; `liveOpen` the live-role jobs received and not ended (waiting, running, or held; a cancelled running
 *   one counts until it settles: its slot is really held). Counters are cumulative per generation, so the link
 *   judges progress on `liveWork` rising, never on `why`. Work of a job outside this queue (main's slides, a
 *   coverage probe's 1.5 ms slices) counts in `work` and beats at most once per half a beat (it moves no
 *   `liveWork`, and unlimited it would post hundreds of beats a second).
 * - **Timer lateness.** The beat timer notes how late it fired: the thread's longest stretch
 *   without a yield since the last read (`takeLateness`), ground truth for the slice cap, never a kill input.
 *
 * Pure apart from its host (time, timers, the decode, the draws, the render port), so the shared contract suite
 * runs it on a manual clock (`picture-decode.test.ts`) and the worker runs it on the real ones (`asset.worker.ts`).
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
      /** The file is not a picture this screen may decode (too large, not a PNG/WebP): reported 'refused'. */
      refused?: true;
    }
  /** Cancelled before the decode was called (nothing was decoded). */
  | { ok: false; cancelled: true };

/** How a host's stand-in draw settled. `empty`: the slide shows no text: nothing drawn, nothing to flip (Q131). */
export type StandInResult<B extends Bitmap> =
  | { ok: true; bitmap: B; drawStartAt: number; drawEndAt: number }
  | { ok: true; empty: true; drawStartAt: number; drawEndAt: number }
  | { ok: false; error: string }
  | { ok: false; cancelled: true };

/**
 * How a host's composite picture settled (B2, `PictureJob.draw`): drawn, its message ready to `send` to the render
 * worker under the picture's key (or `drop`ped: its bitmaps closed); or failed; or cancelled before anything was
 * drawn. `drawStartAt`/`drawEndAt` bound the draw (reported as the decode's times).
 */
export type CompositeResult =
  | { ok: true; send(role: 'live' | 'armed'): void; drop(): void; drawStartAt: number; drawEndAt: number }
  | { ok: false; error: string; cause?: PictureReport['cause'] }
  | { ok: false; cancelled: true };

/** A running job as its host sees it. */
export type Run = {
  /**
   * Call once, right before the job really runs (it may wait in the host's lanes first). False: the queue took the
   * start back (the job was overtaken meanwhile, see the header); the host then runs nothing and settles nothing.
   */
  started(): boolean;
  /** The queue cancelled it (the host may stop before its decode; a decode already called settles). */
  readonly cancelled: boolean;
};

export interface PictureHost<B extends Bitmap> {
  /** monoNow() in the worker. */
  now(): number;
  /** A repeating timer; returns its stop. */
  every(ms: number, fn: () => void): () => void;
  /** A one-shot timer; returns its cancel. */
  after(ms: number, fn: () => void): () => void;
  post(m: FromAssetPicture): void;
  /** Read and decode `job.hash` at `job.w` x `job.h` (never larger); call `settled` exactly once. */
  decode(job: PictureJob, run: Run, settled: (r: DecodeResult<B>) => void): void;
  /** Send the bitmap to the render worker as the layer's content under `job.key` (it is the renderer's then). */
  /** `role`: the job's role when it is delivered (O84: carried on the content to the render worker's stacks). */
  deliver(job: PictureJob, bitmap: B, role?: 'live' | 'armed'): void;
  /**
   * Draw the fallback (a live slide job, which answers 'done' itself, echoing `ids.gen` and `ids.job`); call
   * `settled` once when its work is over, delivered or cancelled.
   */
  fallback(job: FallbackJob, role: JobRole, ids: FallbackFields, run: Run, settled: () => void): void;
  /** Draw the stand-in of `job` (text and colours only, one slice, its own canvas); call `settled` exactly once. */
  standIn(job: FallbackJob, meta: StandInMeta, run: Run, settled: (r: StandInResult<B>) => void): void;
  /** Send a drawn stand-in to the render worker (the layer's stand-in slot, `standIn: {cue}`). */
  deliverStandIn(job: FallbackJob, meta: StandInMeta, bitmap: B): void;
  /** Block this thread for `ms` (test mode's chaos hook, `stall`). */
  block(ms: number): void;
  /**
   * B2: draw the composite picture `job.draw` (the live set over the picture file) through the slide path, sliced,
   * its content under `job.key` with `what: 'picture'`; call `settled` exactly once. Absent: a composite job is
   * reported 'unsupported'.
   */
  composite?(job: PictureJob, run: Run, settled: (r: CompositeResult) => void): void;
}

export type FallbackJob = Extract<AssetJob, { kind: 'slide' }>;

/** The longest `stall` a worker honours (the watchdog's e2e stalls 10 s). */
export const STALL_MAX_MS = 30_000;

/** The longest beat period a `watch` may ask (a bad value falls back to HEARTBEAT_MS). */
export const BEAT_MAX_MS = 10_000;

/** The widest admit window either side of its GO, and the farthest a predicted GO may be ahead. */
export const ADMIT_WINDOW_MAX_MS = 1000;

type Kind = 'picture' | 'fallback' | 'standin';
/** Within a rank: a stand-in before a fallback, a fallback before a picture (contract header). */
const KIND_ORDER: Record<Kind, number> = { standin: 0, fallback: 1, picture: 2 };
const KINDS: readonly Kind[] = ['standin', 'fallback', 'picture'];

type Entry = {
  kind: Kind;
  key: string;
  rank: JobRank;
  gen: number;
  /** The link's send number (contract D1), echoed by spans and reports. */
  job: number;
  go: number;
  role: 'live' | 'armed';
  n: number;
  cancelled: boolean;
  /** Of an older generation: settles silently (no span, no report), its bitmap closed. */
  mute: boolean;
  /** Took its slot (`start`); `startedAt` >= 0 once its host really runs it. */
  startedAt: number;
  /** Its last progress (its start, a slice end, a read or decode settle): a pong's `lastWorkAt` (Q146). */
  workAt: number;
  picture?: PictureJob;
  fallback?: { job: FallbackJob; role: JobRole; ids: FallbackFields };
  standIn?: { job: FallbackJob; meta: StandInMeta };
};

/** A settled armed job whose delivery waits for the admit window's end. */
type Held = { e: Entry; deliver: () => void; drop: () => void };

export type PictureQueueOptions = {
  /** Jobs of a kind running at once (default one each). */
  slots?: Partial<Record<Kind, number>>;
};

export class PictureQueue<B extends Bitmap> {
  private waiting: Entry[] = [];
  private running = new Set<Entry>();
  private held: Held[] = [];
  private n = 0;
  private watching: { gen: number; beatMs: number; sliceMs: number } | null = null;
  /** Work events in this generation (any job) and those of live-role jobs (contract AssetBeat). */
  private work = 0;
  private liveWork = 0;
  private stopBeat: (() => void) | null = null;
  private lastBeatAt = Number.NEGATIVE_INFINITY;
  /** The beat timer's due time and its worst lateness since the last read. */
  private dueAt = 0;
  private worstLateMs = 0;
  private admitted: { from: number; to: number } | null = null;
  private stopAdmit: (() => void) | null = null;
  private pumping = false;
  private again = false;
  private readonly slots: Record<Kind, number>;

  private readonly host: PictureHost<B>;

  constructor(host: PictureHost<B>, o: PictureQueueOptions = {}) {
    this.host = host;
    this.slots = {
      picture: Math.max(1, o.slots?.picture ?? 1),
      fallback: Math.max(1, o.slots?.fallback ?? 1),
      standin: Math.max(1, o.slots?.standin ?? 1),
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
      go: job.go,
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
      go: ids.go,
      role: role === 'live' ? 'live' : 'armed',
      fallback: { job, role, ids },
    });
  }

  /** A stand-in job (Q129 a): only an 'si:' key; ignored without `watch` (contract). */
  standIn(job: FallbackJob, meta: StandInMeta): void {
    if (!this.watching || !isStandInKey(meta.key)) return;
    this.enqueue({
      kind: 'standin',
      key: meta.key,
      rank: meta.role === 'live' ? RANK_LIVE_STANDIN : RANK_NEXT_PICTURE,
      gen: meta.gen,
      job: meta.job,
      go: meta.go,
      role: meta.role,
      standIn: { job, meta },
    });
  }

  /** New ranks and roles for jobs by key AND job number (contract D7); anything else is ignored. */
  rerank(items: Iterable<RerankItem>): void {
    if (!this.watching) return;
    for (const it of items) {
      const hit = (e: Entry) => e.key === it.key && e.job === it.job && !e.cancelled && !e.mute;
      for (const e of this.waiting) if (hit(e)) this.relabel(e, it);
      for (const e of this.running) if (hit(e)) this.relabel(e, it);
      for (const h of this.held) if (hit(h.e)) this.relabel(h.e, it);
    }
    this.releaseHeld();
    this.pump();
  }

  /** The admit window around a GO (contract `admit`); goAt null clears it at once. */
  admit(goAt: MonoMs | null, windowMs: number, _go: number): void {
    if (!this.watching) return;
    this.stopAdmit?.();
    this.stopAdmit = null;
    const now = this.host.now();
    const w = Number.isFinite(windowMs)
      ? Math.min(Math.max(0, windowMs), ADMIT_WINDOW_MAX_MS)
      : ADMIT_WINDOW_MS;
    const at = goAt !== null && Number.isFinite(goAt) ? Math.min(goAt, now + ADMIT_WINDOW_MAX_MS) : null;
    this.admitted = at === null || at + w <= now ? null : { from: at - w, to: at + w };
    if (this.admitted) {
      const end = this.admitted.to;
      this.stopAdmit = this.host.after(end - now, () => {
        this.stopAdmit = null;
        if (this.admitted && this.admitted.to === end) this.admitted = null;
        this.releaseHeld();
        this.pump();
      });
    }
    this.releaseHeld();
    this.pump();
  }

  /**
   * Drop the queued jobs with these keys (they never report); mark the running ones (they settle, then close; a
   * cancelled picture decode gives its slot back at once, Q151).
   */
  cancel(keys: Iterable<string>): void {
    const set = new Set(keys);
    if (!set.size) return;
    this.waiting = this.waiting.filter((e) => {
      if (!set.has(e.key)) return true;
      e.cancelled = true;
      return false;
    });
    for (const e of this.running) if (set.has(e.key)) e.cancelled = true;
    this.held = this.held.filter((h) => {
      if (!set.has(h.e.key)) return true;
      h.e.cancelled = true;
      h.drop();
      return false;
    });
    this.pump();
  }

  /** Start the beats and the spans, stamped `gen`; a new `gen` drops the older generation's work. */
  watch(gen: number, beatMs: number, sliceMs: number): void {
    const g = Number.isFinite(gen) ? gen : 0;
    if (!this.watching || this.watching.gen !== g) {
      this.work = 0;
      this.liveWork = 0;
      if (this.watching) {
        this.waiting = this.waiting.filter((e) => e.gen === g);
        for (const e of this.running) if (e.gen !== g) e.mute = true;
        this.held = this.held.filter((h) => {
          if (h.e.gen === g) return true;
          h.e.mute = true;
          h.drop();
          return false;
        });
      }
    }
    this.stopBeat?.();
    const ms = Number.isFinite(beatMs) && beatMs >= 1 ? Math.min(beatMs, BEAT_MAX_MS) : HEARTBEAT_MS;
    const slice = Number.isFinite(sliceMs) && sliceMs >= 1 ? Math.min(sliceMs, 1000) : SLICE_CAP_MS;
    this.watching = { gen: g, beatMs: ms, sliceMs: slice };
    this.dueAt = this.host.now() + ms;
    this.stopBeat = this.host.every(ms, () => this.tick());
    this.beat('timer');
    this.pump();
  }

  /** The slice length `watch` asked for (SLICE_CAP_MS before it). */
  get sliceMs(): number {
    return this.watching?.sliceMs ?? SLICE_CAP_MS;
  }

  /**
   * The watchdog's ping (owner Q146): one pong at once (the worker reads this at its next turn), echoing `seq`,
   * naming the jobs that started and have not ended with their last progress. Nothing without `watch` or for
   * another generation.
   */
  ping(gen: number, seq: number): void {
    const w = this.watching;
    if (!w || w.gen !== gen) return;
    const running: AssetPong['running'] = [];
    for (const e of this.running)
      if (!e.mute && e.startedAt >= 0)
        running.push({ key: e.key, job: e.job, role: e.role, lastWorkAt: e.workAt });
    this.host.post({ t: 'pong', gen: w.gen, seq, at: this.host.now(), running });
  }

  /** Block the thread (test mode's chaos hook): no beats, starts or settles meanwhile. */
  stall(ms: number): void {
    const t = Math.min(STALL_MAX_MS, Math.max(0, Number.isFinite(ms) ? ms : 0));
    if (t > 0) this.host.block(t);
  }

  // ---- progress, lateness and spans ----

  /**
   * A work event on this thread (a slice ended, a read or a decode settled) of the lane job `key`: counted, and a
   * 'work' beat at once for a job of this queue; other work beats at most once per half a beat.
   */
  progress(key?: string): void {
    let mine = false;
    let live = false;
    if (key !== undefined)
      for (const e of this.running)
        if (e.key === key && !e.mute) {
          mine = true;
          live = e.role === 'live';
          if (e.startedAt >= 0) e.workAt = this.host.now();
          break;
        }
    this.worked(mine, live);
  }

  /**
   * A run of the lane job `key` ended: 'run', a slice of `ms` on this thread; 'decode', a decode that took `ms`
   * settled. For a picture job of this queue it is posted as a `JobSlice` (after `watch`), so the
   * causal check counts picture work only while it ran, not while it waited between runs.
   */
  slice(key: string, what: JobSlice['what'], ms: number): void {
    if (!this.watching) return;
    // Only once its span started: a run before that (a step that gave its slot back) is no run of the job.
    for (const e of this.running)
      if (e.key === key && e.kind === 'picture' && !e.mute && e.startedAt >= 0) {
        const to = this.host.now();
        const from = to - (Number.isFinite(ms) && ms > 0 ? ms : 0);
        this.host.post({ t: 'slice', key, job: e.job, gen: e.gen, what, from, to });
        return;
      }
  }

  /** The beat timer's worst lateness since the last call (ms): the longest stretch without a yield. */
  takeLateness(): number {
    const v = this.worstLateMs;
    this.worstLateMs = 0;
    return v;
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

  /** Settled armed jobs held by the admit window (at most one per slot: nothing armed starts in a window). */
  heldCount(): number {
    return this.held.length;
  }

  // ---- internals ----

  private tick(): void {
    const now = this.host.now();
    const late = now - this.dueAt;
    if (late > this.worstLateMs) this.worstLateMs = late;
    // From the firing, not the due time: a late timer re-arms from when it ran (setInterval does).
    this.dueAt = now + (this.watching?.beatMs ?? HEARTBEAT_MS);
    this.beat('timer');
  }

  private worked(mine: boolean, live: boolean, endsLive = false): void {
    this.work++;
    if (live) this.liveWork++;
    const w = this.watching;
    if (!w) return;
    if (mine || endsLive || this.host.now() - this.lastBeatAt >= w.beatMs / 2) this.beat('work');
  }

  private liveOpen(): number {
    let k = 0;
    for (const e of this.waiting) if (e.role === 'live' && !e.mute) k++;
    for (const e of this.running) if (e.role === 'live' && !e.mute) k++;
    for (const h of this.held) if (h.e.role === 'live' && !h.e.mute) k++;
    return k;
  }

  private beat(why: 'timer' | 'work'): void {
    const w = this.watching;
    if (!w) return;
    const at = this.host.now();
    this.lastBeatAt = at;
    this.host.post({
      t: 'beat',
      gen: w.gen,
      at,
      why,
      work: this.work,
      liveWork: this.liveWork,
      liveOpen: this.liveOpen(),
    });
  }

  private postSpan(s: Omit<JobSpan, 't' | 'at' | 'cancelled'> & { cancelled?: boolean }): void {
    const { cancelled, ...rest } = s;
    this.host.post({ t: 'span', ...rest, at: this.host.now(), ...(cancelled ? { cancelled: true } : {}) });
  }

  private entrySpan(e: Entry, phase: JobSpan['phase']): void {
    if (!this.watching || e.mute) return;
    this.postSpan({
      phase,
      key: e.key,
      job: e.job,
      kind: e.kind,
      role: e.role,
      lane: laneOf(e),
      pool: e.kind === 'picture' ? 'picture' : 'general',
      gen: e.gen,
      cancelled: phase === 'end' && e.cancelled,
    });
  }

  private report(
    job: { layer: number; key: string; gen: number; job: number },
    r: Omit<PictureReport, 't' | 'layer' | 'key' | 'gen' | 'job'>,
  ): void {
    this.host.post({ t: 'picture', layer: job.layer, key: job.key, gen: job.gen, job: job.job, ...r });
  }

  private relabel(e: Entry, it: { rank: JobRank; role: 'live' | 'armed'; go: number; job?: number }): void {
    e.rank = it.rank;
    e.role = it.role;
    e.go = it.go;
    if (it.job !== undefined) e.job = it.job;
  }

  private enqueue(e: Omit<Entry, 'n' | 'cancelled' | 'mute' | 'startedAt' | 'workAt'>): void {
    // In flight (or settled and held) and not cancelled: the newcomer adopts it, one decode, one report.
    const sameWork = (r: Entry) =>
      r.kind === e.kind &&
      r.key === e.key &&
      !r.cancelled &&
      !r.mute &&
      (r.kind !== 'picture' || r.picture!.hash === e.picture!.hash);
    const adopt = [...this.running, ...this.held.map((h) => h.e)].find(sameWork);
    if (adopt) {
      this.relabel(adopt, e);
      adopt.gen = e.gen;
      if (adopt.picture && e.picture) adopt.picture = { ...e.picture };
      this.releaseHeld();
      this.pump();
      return;
    }
    // Waiting under the same kind and key: replaced (the link's latest word on it).
    this.waiting = this.waiting.filter((w) => !(w.kind === e.kind && w.key === e.key));
    this.waiting.push({ ...e, n: this.n++, cancelled: false, mute: false, startedAt: -1, workAt: -1 });
    this.pump();
  }

  /**
   * The slots `kind` holds. Q151 (owner): a cancelled picture decode frees its picture slot at once; it still runs
   * until it settles, and its late result is closed and dropped (`settlePicture`), never shown.
   */
  private busy(kind: Kind): number {
    let k = 0;
    for (const e of this.running) if (e.kind === kind && !(kind === 'picture' && e.cancelled)) k++;
    return k;
  }

  private inWindow(): boolean {
    const a = this.admitted;
    if (!a) return false;
    const t = this.host.now();
    return t >= a.from && t < a.to;
  }

  /** A live job waits: waiting, or holding its slot without having started yet. */
  private liveWaits(except?: Entry): boolean {
    for (const w of this.waiting) if (w !== except && w.role === 'live') return true;
    for (const r of this.running)
      if (r !== except && r.role === 'live' && r.startedAt < 0 && !r.cancelled) return true;
    return false;
  }

  /** Whether `e` (waiting, or holding its slot) may start now by the start rule. */
  private mayStart(e: Entry): boolean {
    if (e.role === 'armed' && this.inWindow()) return false;
    if (e.role !== 'live' && this.liveWaits(e)) return false;
    // A more urgent job of its kind waits (one held by the window steps aside).
    for (const w of this.waiting)
      if (w !== e && w.kind === e.kind && order(w, e) < 0 && !(w.role === 'armed' && this.inWindow()))
        return false;
    // Within a rank a decode does not start ahead of a draw that took its slot and has not started yet.
    if (e.kind === 'picture')
      for (const r of this.running)
        if (r.kind !== 'picture' && r.startedAt < 0 && !r.cancelled && r.rank === e.rank && order(r, e) < 0)
          return false;
    return true;
  }

  /** Start what may start: per kind the most urgent waiting job, by the start rule. Never re-entered. */
  private pump(): void {
    if (this.pumping) {
      this.again = true;
      return;
    }
    this.pumping = true;
    try {
      do {
        this.again = false;
        for (const kind of KINDS) {
          if (this.busy(kind) >= this.slots[kind]) continue;
          let best: Entry | undefined;
          for (const e of this.waiting)
            if (e.kind === kind && !(e.role === 'armed' && this.inWindow()) && (!best || order(e, best) < 0))
              best = e;
          if (!best || !this.mayStart(best)) continue;
          this.waiting = this.waiting.filter((w) => w !== best);
          this.start(best);
          this.again = true;
          break;
        }
      } while (this.again);
    } finally {
      this.pumping = false;
    }
  }

  private start(e: Entry): void {
    this.running.add(e);
    let started = false;
    let settled = false;
    let withdrawn = false;
    const run: Run = {
      started: () => {
        if (started || settled || withdrawn) return started;
        if (!e.cancelled && !e.mute && !this.mayStart(e)) {
          // Overtaken between taking its slot and running: give the slot back, wait again.
          withdrawn = true;
          this.running.delete(e);
          this.waiting.push(e);
          this.pump();
          return false;
        }
        started = true;
        e.startedAt = this.host.now();
        e.workAt = e.startedAt;
        this.entrySpan(e, 'start');
        this.pump();
        return true;
      },
      get cancelled() {
        return e.cancelled || e.mute;
      },
    };
    const end = (fn: () => void) => {
      if (settled || withdrawn) return;
      settled = true;
      this.running.delete(e);
      try {
        fn();
      } finally {
        if (started) this.entrySpan(e, 'end');
        if (!e.mute) this.worked(true, e.role === 'live', e.role === 'live');
        this.pump();
      }
    };
    if (e.kind === 'picture' && e.picture!.draw) {
      // B2: a composite picture takes the picture slot and rank as a decode does (a cancel frees the slot at once).
      const job = e.picture!;
      if (!this.host.composite) {
        end(() => {
          if (!e.cancelled && !e.mute)
            this.report({ ...job, gen: e.gen, job: e.job }, { outcome: 'unsupported' });
        });
        return;
      }
      this.host.composite(job, run, (r) => end(() => this.settleComposite(e, r)));
    } else if (e.kind === 'picture') {
      const job = e.picture!;
      this.host.decode(job, run, (r) => end(() => this.settlePicture(e, r)));
    } else if (e.kind === 'fallback') {
      const f = e.fallback!;
      this.host.fallback(f.job, f.role, f.ids, run, () => end(() => undefined));
    } else {
      const s = e.standIn!;
      this.host.standIn(s.job, s.meta, run, (r) => end(() => this.settleStandIn(e, r)));
    }
  }

  /** A picture's decode settled: close it if cancelled, muted or too large; hold it in a window; else deliver. */
  private settlePicture(e: Entry, r: DecodeResult<B>): void {
    const job = () => ({ ...e.picture!, gen: e.gen, job: e.job });
    if (!r.ok) {
      if ('cancelled' in r || e.cancelled || e.mute) return;
      const times = {
        ...(r.decodeStartAt !== undefined ? { decodeStartAt: r.decodeStartAt } : {}),
        ...(r.decodeEndAt !== undefined ? { decodeEndAt: r.decodeEndAt } : {}),
      };
      if (r.refused) this.report(job(), { outcome: 'refused', error: r.error, ...times });
      else this.report(job(), { outcome: 'error', error: r.error, cause: r.cause ?? 'invalid', ...times });
      return;
    }
    const b = r.bitmap;
    if (e.cancelled || e.mute) {
      b.close();
      return;
    }
    if (b.width > PICTURE_MAX_WIDTH || b.height > PICTURE_MAX_HEIGHT) {
      b.close();
      this.report(job(), { outcome: 'refused', decodeStartAt: r.decodeStartAt, decodeEndAt: r.decodeEndAt });
      return;
    }
    const deliver = () => {
      const j = job();
      try {
        this.host.deliver(j, b, e.role);
      } catch (err) {
        b.close();
        this.report(j, {
          outcome: 'error',
          error: (err as Error).message ?? String(err),
          cause: 'unavailable',
        });
        return;
      }
      this.report(j, {
        outcome: 'delivered',
        decodeStartAt: r.decodeStartAt,
        decodeEndAt: r.decodeEndAt,
        bytes: r.bytes,
      });
    };
    this.deliverOrHold(e, deliver, () => b.close());
  }

  /**
   * B2: a composite's draw settled: dropped if cancelled or muted (never a late delivery); a failure goes to its
   * picture report only; else delivered, or held by an admit window, as a decoded picture.
   */
  private settleComposite(e: Entry, r: CompositeResult): void {
    const job = () => ({ ...e.picture!, gen: e.gen, job: e.job });
    if (!r.ok) {
      if ('cancelled' in r || e.cancelled || e.mute) return;
      this.report(job(), { outcome: 'error', error: r.error, cause: r.cause ?? 'invalid' });
      return;
    }
    if (e.cancelled || e.mute) {
      r.drop();
      return;
    }
    const deliver = () => {
      const j = job();
      if (e.cancelled || e.mute) {
        r.drop();
        return;
      }
      try {
        r.send(e.role);
      } catch (err) {
        r.drop();
        this.report(j, {
          outcome: 'error',
          error: (err as Error).message ?? String(err),
          cause: 'unavailable',
        });
        return;
      }
      this.report(j, { outcome: 'delivered', decodeStartAt: r.drawStartAt, decodeEndAt: r.drawEndAt });
    };
    this.deliverOrHold(e, deliver, () => r.drop());
  }

  /** A stand-in's draw settled: as a picture, under its own report (`StandInReport`). */
  private settleStandIn(e: Entry, r: StandInResult<B>): void {
    const s = e.standIn!;
    const rep = (o: Pick<StandInReport, 'outcome'> & Partial<StandInReport>) =>
      this.host.post({
        t: 'standIn',
        layer: s.meta.layer,
        key: e.key,
        cue: s.meta.cue,
        gen: e.gen,
        job: e.job,
        ...o,
      });
    if (!r.ok) {
      if ('cancelled' in r || e.cancelled || e.mute) return;
      // The error names the failure only: never the slide's text.
      rep({ outcome: 'error', error: r.error });
      return;
    }
    if (e.cancelled || e.mute) {
      if ('bitmap' in r) r.bitmap.close();
      return;
    }
    if (!('bitmap' in r)) {
      this.deliverOrHold(
        e,
        () => rep({ outcome: 'empty', drawStartAt: r.drawStartAt, drawEndAt: r.drawEndAt }),
        () => undefined,
      );
      return;
    }
    const b = r.bitmap;
    if (b.width > PICTURE_MAX_WIDTH || b.height > PICTURE_MAX_HEIGHT) {
      b.close();
      rep({ outcome: 'error', error: 'stand-in larger than the cap' });
      return;
    }
    const deliver = () => {
      try {
        this.host.deliverStandIn(s.job, { ...s.meta, gen: e.gen, job: e.job, go: e.go, role: e.role }, b);
      } catch (err) {
        b.close();
        rep({ outcome: 'error', error: (err as Error).name || 'Error' });
        return;
      }
      rep({ outcome: 'delivered', drawStartAt: r.drawStartAt, drawEndAt: r.drawEndAt });
    };
    this.deliverOrHold(e, deliver, () => b.close());
  }

  /** An armed job settled inside an admit window waits for its end (its span ended already); else at once. */
  private deliverOrHold(e: Entry, deliver: () => void, drop: () => void): void {
    if (e.role === 'armed' && this.inWindow()) this.held.push({ e, deliver, drop });
    else deliver();
  }

  private releaseHeld(): void {
    if (!this.held.length) return;
    const go = this.held.filter((h) => h.e.role === 'live' || !this.inWindow());
    if (!go.length) return;
    this.held = this.held.filter((h) => !go.includes(h));
    for (const h of go) h.deliver();
  }
}

function laneOf(e: Entry): string {
  if (e.kind === 'picture') return 'picture';
  if (e.kind === 'standin') return `standin ${e.standIn!.meta.layer}`;
  return `layer ${e.fallback!.job.layer}`;
}

function order(a: Entry, b: Entry): number {
  return a.rank - b.rank || KIND_ORDER[a.kind] - KIND_ORDER[b.kind] || a.n - b.n;
}
