import { SLICE_CAP_MS } from './picture-contract.ts';

/**
 * The asset worker's raster lanes (design/27 §7.5, M7): jobs that must flip on time go ahead of work that
 * only prepares what comes later, and a job that was superseded stops at its next step.
 *
 * - **Lanes.** *interactive*: the props layer (a clock flips once a second, rasterized 150 ms ahead of its
 *   boundary), then the live cue's layers, then the armed cue's, then late work (units a slide was shown
 *   without, and the re-draws that fade them in); *bulk*: work for later (the pictures of the cue after the
 *   armed one, the live playlist's units warmed ahead). A job's rank says which; lower ranks go first.
 * - **Chains.** Jobs of one chain run one at a time, in rank then arrival order: a layer's content must
 *   reach the renderer in the order its stacks expect it (`LayerStack.offer`), so each layer is a chain. Jobs
 *   of different chains run side by side: one awaiting a file read or a decode (off this thread) never
 *   holds up another. A bulk job starts only while no interactive job is queued or running.
 * - **Decodes.** A whole-file decode is the worker's largest allocation (96 MB for a 24 MP photo), so chains
 *   side by side bound it together: at most `maxDecodes` (2) run at once across chains, the most urgent job
 *   first, and a bulk job's decode starts only while no interactive job is queued or running, so a warm
 *   job that started before a GO pauses at its next decode instead of decoding beside the slide job
 *   (`Steps.decode`).
 * - **Decode pools (B1).** A job names the permit pool its decodes draw from (`LaneJob.decodePool`): the
 *   default pool is 'general' (`maxDecodes`), and the asset worker adds 'picture' for the B1 pictures
 *   (`decodePool: job.kind === 'picture' ? 'picture' : undefined`, design/29 §1.6 (B1)): a picture's decode never waits
 *   for a photo decode of a slide, and a photo decode never waits for a picture's.
 * - **Turns.** A job does its synchronous work (preparing a picture band, drawing the slide) in slices
 *   (`Steps.slice`), and each slice waits for its turn: the most urgent waiting slice runs next, in its own
 *   task, after the messages that arrived meanwhile. A props job that arrives while a slide decodes therefore
 *   waits for at most the slice running then, never for the whole slide (the M7 exit: the props flip is
 *   never more than one frame late while a slide decodes; `asset.lanes.browser.test.ts`). Nothing preempts a
 *   slice that runs: slices are kept short instead (pictures are prepared in bands, `preparePictureSteps`).
 * - **Cancellation.** `cancel(keys)` drops queued jobs and makes running ones throw `Cancelled` at their next
 *   slice or `check()`; they unwind through their `finally` blocks (unpinning, closing what they decoded). A read
 *   or a decode already running cannot be stopped, so a cancelled job holds its chain and its decode permit until
 *   that settles; a job marked `freeOnCancel` (a B1 picture, Q151) gives both back at once and settles beside the
 *   next one, at most `MAX_LEFT_BEHIND` of them at a time.
 * - **Timing.** Per job: the time it waited (in its queue, for its fonts, for its turns), the time its slices
 *   ran on this thread, the number of slices and the longest one. The asset worker reports them with each
 *   result, and the link keeps per-lane percentiles (`lane-stats.ts`).
 *
 * Pure apart from the task poster it is given, so it is unit tested with a fake clock and poster.
 */

/** Thrown inside a job that was cancelled. */
export class Cancelled extends Error {
  constructor() {
    super('cancelled');
    this.name = 'Cancelled';
  }
}

export type LaneName = 'interactive' | 'bulk';

/**
 * Job ranks, most urgent first: all but `bulk` are the interactive lane. `late` (design/14 "Late units"): the
 * units a slide was shown without and the re-draws that fade them in, below the live and armed cues (a GO's
 * jobs go first) and above bulk work, which waits for them.
 */
export const RANK = { props: 0, live: 1, armed: 2, late: 3, bulk: 4 } as const;

export function laneOf(rank: number): LaneName {
  return rank >= RANK.bulk ? 'bulk' : 'interactive';
}

export type JobTiming = {
  lane: LaneName;
  /** Time spent waiting: in the queue, for the fonts sent before it, and for its turns. */
  waitMs: number;
  /** Time its slices ran on this thread. */
  busyMs: number;
  slices: number;
  longestMs: number;
  /**
   * The label of the longest slice ('' unlabelled), and how many slices ran longer than SLICE_CAP_MS (the B1 slice
   * cap, Q128 a, O1): labelled measurements say which step to cap.
   */
  longestLabel: string;
  overCap: number;
};

/** What `onProgress` says of a slice: its job and its label ('' unlabelled). */
export type SliceInfo = { key: string; label: string; rank: number };

/** What a running job can do. */
export interface Steps {
  /**
   * Run `fn` (synchronous) on the job's next turn and return its result; throws `Cancelled` instead. `label` names
   * the step for the slice-cap measurements (a string literal per call site, never slide text).
   */
  slice<T>(fn: () => T, label?: string): Promise<T>;
  /** Throws `Cancelled` once the job has been cancelled. */
  check(): void;
  /**
   * Run a whole-file decode (`fn`) once it may start (see Decodes above): waits for a permit, which a
   * cancelled job never gets (throws `Cancelled`), and gives it back when `fn` settles.
   */
  decode<T>(fn: () => Promise<T>): Promise<T>;
  readonly cancelled: boolean;
  /** The job's `RANK` (review live-1: a picture it sends to the prepare worker goes there with it). */
  readonly rank?: number;
  /** The job's timing so far. */
  timing(): JobTiming;
}

export type LaneJob = {
  /** What `cancel` matches. */
  key: string;
  /** Jobs of one chain run one at a time (a layer). */
  chain: string;
  /** `RANK`. */
  rank: number;
  /** Waited for before the job starts: the font loads sent before it, so text never draws without them. */
  gate?: Promise<unknown>;
  /** The decode permit pool (`LanesOptions.pools`); absent: 'general'. */
  decodePool?: string;
  run(steps: Steps): Promise<void>;
  /**
   * When cancelled while it runs, its chain and its decode permit are free at once: the next job of the chain does not
   * wait for a read or a decode nobody wants. Only for a job that touches nothing shared once it is cancelled.
   */
  freeOnCancel?: boolean;
  /** Called once, right before `run` (the job really starts: not when it is queued). */
  started?: () => void;
  /** Called once when the job is cancelled, queued or running (a B1 picture aborts its hub read). */
  onCancel?: () => void;
  /**
   * Called once when the job is over: after `run` settled (every decode it started settled with it), or when it was
   * dropped before it ran. `ran`: `run` was called; `cancelled`: the job was cancelled.
   */
  settled?: (r: { ran: boolean; cancelled: boolean }) => void;
};

/** The default decode pool. */
export const GENERAL_POOL = 'general';

/**
 * Cancelled `freeOnCancel` jobs that may still be settling at once: with the pool's own, the most picture decodes side
 * by side in a burst of GOs (a held-down key). One more keeps its chain until one of them has settled.
 */
export const MAX_LEFT_BEHIND = 2;

type Entry = {
  job: LaneJob;
  seq: number;
  pushedAt: number;
  cancelled: boolean;
  waited: number;
  busy: number;
  slices: number;
  longest: number;
  longestLabel: string;
  over: number;
  /** When the slice running now started (-1: none runs), and its label. */
  sliceAt: number;
  sliceLabel: string;
  /** Its running decode holds a permit of its pool. */
  permit: boolean;
};

type Waiter = { e: Entry; at: number; resolve: () => void; reject: (err: Error) => void };
type Chain = { running?: Entry; queue: Entry[] };

export type LanesOptions = {
  /** Runs `fn` in a task of its own (default: a MessageChannel message, else setTimeout 0). */
  post?: (fn: () => void) => void;
  /** Whole-file decodes at once across chains in the 'general' pool (default 2). */
  maxDecodes?: number;
  /** Further decode pools by name, and how many decodes each runs at once (B1: `{ picture: 1 }`). */
  pools?: Record<string, number>;
  /**
   * Progress (B1 heartbeat, ADR 0017 Decision 4): a slice ended (`'slice'`, its duration) or a whole-file decode
   * settled (`'decode'`), with the job that did it (and a slice's label). Called on this thread between two
   * pieces of work, never inside one.
   */
  onProgress?: (kind: 'slice' | 'decode', ms: number, info: SliceInfo) => void;
  now?: () => number;
  /** A job threw something other than `Cancelled` (its own errors are its business). */
  onError?: (err: unknown, job: LaneJob) => void;
};

/** A task poster without timer clamping: a message on a channel of its own. */
function defaultPost(): (fn: () => void) => void {
  if (typeof MessageChannel !== 'undefined') {
    const ch = new MessageChannel();
    const queue: (() => void)[] = [];
    ch.port1.onmessage = () => queue.shift()?.();
    // Node (tests) keeps a process alive while a port is open; a worker has no such method.
    (ch.port1 as unknown as { unref?: () => void }).unref?.();
    (ch.port2 as unknown as { unref?: () => void }).unref?.();
    return (fn) => {
      queue.push(fn);
      ch.port2.postMessage(0);
    };
  }
  return (fn) => setTimeout(fn, 0);
}

export class Lanes {
  private chains = new Map<string, Chain>();
  private waiters: Waiter[] = [];
  /** Cancelled `freeOnCancel` jobs that gave their chain back and have not settled yet. */
  private leftBehind = new Set<Entry>();
  /** A slice was granted and has not ended. */
  private busy = false;
  private pumpPosted = false;
  private seq = 0;
  private idleWaiters: (() => void)[] = [];
  /** Decodes running by pool, and jobs waiting for a decode permit. */
  private decoding = new Map<string, number>();
  private decodeWaiters: Waiter[] = [];
  private peaks = new Map<string, number>();
  /** Permits by pool. */
  private readonly limits = new Map<string, number>();
  readonly maxDecodes: number;
  private readonly onProgress?: (kind: 'slice' | 'decode', ms: number, info: SliceInfo) => void;
  private readonly post: (fn: () => void) => void;
  private readonly now: () => number;
  private readonly onError: (err: unknown, job: LaneJob) => void;

  constructor(opts: LanesOptions = {}) {
    this.post = opts.post ?? defaultPost();
    this.maxDecodes = Math.max(1, Math.floor(opts.maxDecodes ?? 2));
    this.limits.set(GENERAL_POOL, this.maxDecodes);
    for (const [name, n] of Object.entries(opts.pools ?? {}))
      if (name !== GENERAL_POOL) this.limits.set(name, Math.max(1, Math.floor(n)));
    this.onProgress = opts.onProgress;
    this.now = opts.now ?? (() => performance.now());
    this.onError = opts.onError ?? ((err) => console.error('[ordo asset]', err));
  }

  /** Queue a job; it starts as soon as its chain is free. */
  push(job: LaneJob): void {
    const e: Entry = {
      job,
      seq: this.seq++,
      pushedAt: this.now(),
      cancelled: false,
      waited: 0,
      busy: 0,
      slices: 0,
      longest: 0,
      longestLabel: '',
      over: 0,
      sliceAt: -1,
      sliceLabel: '',
      permit: false,
    };
    let chain = this.chains.get(job.chain);
    if (!chain) this.chains.set(job.chain, (chain = { queue: [] }));
    // In rank then arrival order.
    let i = chain.queue.length;
    while (i > 0 && chain.queue[i - 1]!.job.rank > job.rank) i--;
    chain.queue.splice(i, 0, e);
    this.start(chain);
  }

  /** Cancel the queued and running jobs with these keys; returns how many. */
  cancel(keys: Iterable<string>): number {
    const set = new Set(keys);
    if (!set.size) return 0;
    let n = 0;
    const dropped: Entry[] = [];
    for (const chain of this.chains.values()) {
      const keep: Entry[] = [];
      for (const e of chain.queue) {
        if (set.has(e.job.key)) {
          e.cancelled = true;
          n++;
          dropped.push(e);
          this.cancelled(e);
        } else keep.push(e);
      }
      chain.queue = keep;
      const r = chain.running;
      if (r && !r.cancelled && set.has(r.job.key)) {
        r.cancelled = true;
        n++;
        this.cancelled(r);
      }
    }
    // A cancelled job waiting for its turn or for a decode unwinds at once.
    const left: Waiter[] = [];
    for (const w of this.waiters) {
      if (w.e.cancelled) w.reject(new Cancelled());
      else left.push(w);
    }
    this.waiters = left;
    const leftDecodes: Waiter[] = [];
    for (const w of this.decodeWaiters) {
      if (w.e.cancelled) w.reject(new Cancelled());
      else leftDecodes.push(w);
    }
    this.decodeWaiters = leftDecodes;
    for (const e of dropped) this.ended(e, false);
    this.leaveBehind();
    this.settle();
    return n;
  }

  /** Free the chain and the decode permit of each cancelled running `freeOnCancel` job, up to MAX_LEFT_BEHIND. */
  private leaveBehind(): void {
    let freed = false;
    for (const chain of this.chains.values()) {
      const e = chain.running;
      if (!e?.cancelled || !e.job.freeOnCancel || this.leftBehind.size >= MAX_LEFT_BEHIND) continue;
      this.leftBehind.add(e);
      chain.running = undefined;
      this.returnPermit(e);
      freed = true;
    }
    if (freed) this.startWaiting();
  }

  /** Start what may start now: the chains' next jobs (bulk work may have waited for others), and decodes. */
  private startWaiting(): void {
    for (const c of this.chains.values()) this.start(c);
    this.grantDecodes();
  }

  private returnPermit(e: Entry): void {
    if (!e.permit) return;
    e.permit = false;
    const pool = this.poolOf(e);
    this.decoding.set(pool, this.decodingIn(pool) - 1);
  }

  /** The most decodes at once so far in the 'general' pool (tests and the bench). */
  get peakDecodes(): number {
    return this.peaks.get(GENERAL_POOL) ?? 0;
  }

  /** The most decodes at once so far in a pool. */
  peakOf(pool: string): number {
    return this.peaks.get(pool) ?? 0;
  }

  /** Decodes holding a permit of a pool now (not those of jobs left behind by a cancel). */
  decodingIn(pool: string): number {
    return this.decoding.get(pool) ?? 0;
  }

  /** Jobs queued or running. */
  get size(): number {
    let n = this.leftBehind.size;
    for (const c of this.chains.values()) n += c.queue.length + (c.running ? 1 : 0);
    return n;
  }

  /**
   * Keys of the jobs a job of `rank` pushed to `chain` now would start after: the one running and the queued ones
   * of no greater rank (the queue is in rank, then arrival order).
   */
  ahead(chain: string, rank: number): string[] {
    const c = this.chains.get(chain);
    if (!c) return [];
    const queued = c.queue.filter((e) => e.job.rank <= rank).map((e) => e.job.key);
    return c.running ? [c.running.job.key, ...queued] : queued;
  }

  /** Keys of the jobs queued or running, by chain (introspection). */
  keys(): Record<string, string[]> {
    const out: Record<string, string[]> = {};
    for (const [name, c] of this.chains) {
      const ks = [...(c.running ? [c.running.job.key] : []), ...c.queue.map((e) => e.job.key)];
      if (ks.length) out[name] = ks;
    }
    return out;
  }

  /** Resolves once no job is queued or running. */
  idle(): Promise<void> {
    if (this.size === 0) return Promise.resolve();
    return new Promise((r) => this.idleWaiters.push(r));
  }

  private start(chain: Chain): void {
    if (chain.running) return;
    const next = chain.queue[0];
    if (!next) return;
    // Bulk work starts only while nothing interactive is queued or running: its file reads and decodes run
    // off this thread, but on the same cores as the interactive job's.
    if (next.job.rank >= RANK.bulk && this.interactiveBusy()) return;
    chain.queue.shift();
    chain.running = next;
    void this.exec(chain, next);
  }

  private interactiveBusy(): boolean {
    for (const e of this.leftBehind) if (e.job.rank < RANK.bulk) return true;
    for (const c of this.chains.values()) {
      if (c.running && c.running.job.rank < RANK.bulk) return true;
      if (c.queue.some((e) => e.job.rank < RANK.bulk)) return true;
    }
    return false;
  }

  private cancelled(e: Entry): void {
    try {
      e.job.onCancel?.();
    } catch (err) {
      this.onError(err, e.job);
    }
  }

  private ended(e: Entry, ran: boolean): void {
    try {
      e.job.settled?.({ ran, cancelled: e.cancelled });
    } catch (err) {
      this.onError(err, e.job);
    }
  }

  private async exec(chain: Chain, e: Entry): Promise<void> {
    let ran = false;
    try {
      if (e.job.gate) {
        const t = this.now();
        await e.job.gate.catch(() => undefined);
        e.waited += this.now() - t;
      }
      // The time it spent in its queue.
      e.waited += this.startedAt(e);
      if (e.cancelled) throw new Cancelled();
      ran = true;
      e.job.started?.();
      await e.job.run(this.steps(e));
    } catch (err) {
      if (!(err instanceof Cancelled)) this.onError(err, e.job);
    } finally {
      const left = this.leftBehind.delete(e);
      // A job left behind gave its chain back already: another may run there.
      if (!left) chain.running = undefined;
      this.ended(e, ran);
      if (left) this.leaveBehind();
      this.start(chain);
      this.startWaiting();
      this.settle();
    }
  }

  /** Queue time: from push until the job started (measured once). */
  private startedAt(e: Entry): number {
    return Math.max(0, this.now() - e.pushedAt - e.waited);
  }

  private steps(e: Entry): Steps {
    // Read inside a slice, the timing counts that slice so far: the asset worker reports a job from inside
    // the slice that draws and sends it, often its longest.
    const timing = (): JobTiming => {
      const running = e.sliceAt >= 0 ? this.now() - e.sliceAt : -1;
      return {
        lane: laneOf(e.job.rank),
        waitMs: e.waited,
        busyMs: e.busy + Math.max(0, running),
        slices: e.slices + (running >= 0 ? 1 : 0),
        longestMs: Math.max(e.longest, running),
        longestLabel: running > e.longest ? e.sliceLabel : e.longestLabel,
        overCap: e.over + (running > SLICE_CAP_MS ? 1 : 0),
      };
    };
    return {
      slice: async <T>(fn: () => T, label = ''): Promise<T> => {
        await this.turn(e);
        try {
          if (e.cancelled) throw new Cancelled();
          const t0 = this.now();
          e.sliceAt = t0;
          e.sliceLabel = label;
          try {
            return fn();
          } finally {
            e.sliceAt = -1;
            const d = this.now() - t0;
            e.busy += d;
            e.slices++;
            if (d > e.longest) {
              e.longest = d;
              e.longestLabel = label;
            }
            if (d > SLICE_CAP_MS) e.over++;
            this.onProgress?.('slice', d, { key: e.job.key, label, rank: e.job.rank });
          }
        } finally {
          this.release();
        }
      },
      check: () => {
        if (e.cancelled) throw new Cancelled();
      },
      decode: async <T>(fn: () => Promise<T>): Promise<T> => {
        await this.decodePermit(e);
        const t0 = this.now();
        let ran = false;
        try {
          if (e.cancelled) throw new Cancelled();
          ran = true;
          return await fn();
        } finally {
          this.returnPermit(e);
          if (ran)
            this.onProgress?.('decode', this.now() - t0, { key: e.job.key, label: '', rank: e.job.rank });
          this.grantDecodes();
        }
      },
      get cancelled() {
        return e.cancelled;
      },
      rank: e.job.rank,
      timing,
    };
  }

  private turn(e: Entry): Promise<void> {
    if (e.cancelled) return Promise.reject(new Cancelled());
    return new Promise<void>((resolve, reject) => {
      this.waiters.push({ e, at: this.now(), resolve, reject });
      this.schedule();
    });
  }

  /** The slice granted last has ended: the next one runs in a task of its own. */
  private release(): void {
    this.busy = false;
    this.schedule();
  }

  private schedule(): void {
    if (this.busy || this.pumpPosted || !this.waiters.length) return;
    this.pumpPosted = true;
    this.post(() => this.pump());
  }

  /** Grant the most urgent waiting slice: lowest rank, then the job that arrived first. */
  private pump(): void {
    this.pumpPosted = false;
    if (this.busy || !this.waiters.length) return;
    let best = 0;
    for (let i = 1; i < this.waiters.length; i++) {
      const a = this.waiters[i]!.e;
      const b = this.waiters[best]!.e;
      if (a.job.rank < b.job.rank || (a.job.rank === b.job.rank && a.seq < b.seq)) best = i;
    }
    const w = this.waiters.splice(best, 1)[0]!;
    w.e.waited += this.now() - w.at;
    this.busy = true;
    w.resolve();
  }

  private decodePermit(e: Entry): Promise<void> {
    if (e.cancelled) return Promise.reject(new Cancelled());
    return new Promise<void>((resolve, reject) => {
      this.decodeWaiters.push({ e, at: this.now(), resolve, reject });
      this.grantDecodes();
    });
  }

  /** The pool a job's decodes draw from: its own if this lanes has it, else the general one. */
  private poolOf(e: Entry): string {
    const p = e.job.decodePool;
    return p !== undefined && this.limits.has(p) ? p : GENERAL_POOL;
  }

  /**
   * Hand out decode permits, pool by pool: the most urgent waiting job of the pool first; a bulk one only while
   * nothing interactive. A pool's permits never go to another pool's waiters.
   */
  private grantDecodes(): void {
    for (;;) {
      let best = -1;
      for (let i = 0; i < this.decodeWaiters.length; i++) {
        const a = this.decodeWaiters[i]!.e;
        const pool = this.poolOf(a);
        if (this.decodingIn(pool) >= (this.limits.get(pool) ?? 1)) continue;
        if (a.job.rank >= RANK.bulk && this.interactiveBusy()) continue;
        const b = best >= 0 ? this.decodeWaiters[best]!.e : undefined;
        if (!b || a.job.rank < b.job.rank || (a.job.rank === b.job.rank && a.seq < b.seq)) best = i;
      }
      if (best < 0) return;
      const w = this.decodeWaiters.splice(best, 1)[0]!;
      w.e.waited += this.now() - w.at;
      const pool = this.poolOf(w.e);
      const n = this.decodingIn(pool) + 1;
      this.decoding.set(pool, n);
      w.e.permit = true;
      if (n > (this.peaks.get(pool) ?? 0)) this.peaks.set(pool, n);
      w.resolve();
    }
  }

  private settle(): void {
    if (this.size || this.waiters.length) return;
    for (const r of this.idleWaiters.splice(0)) r();
  }
}
