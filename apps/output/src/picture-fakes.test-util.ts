import type { AssetJob, HeldKeys } from '@ordo/renderer/messages.ts';
import {
  type AssetBeat,
  type FlipCue,
  type FromRenderPicture,
  isLiveRank,
  type JobSpan,
  PICTURE_MAX_HEIGHT,
  PICTURE_MAX_WIDTH,
  type PictureJob,
  type PictureRank,
  type PictureReport,
  RANK_OTHER,
  RING_STALL_MS,
  type RingRecord,
  type RingSnapshot,
  type ToRenderPicture,
} from './picture-contract.ts';

/**
 * Test doubles of the B1 picture contract (`picture-contract.ts`, docs/b1-contracts.md), written by T0 so the link
 * (Track C1) can be built and tested before the real render stack (Track A) and asset worker (Track B) exist, and
 * so A and B have one suite to pass (`picture-contract.suite.test-util.ts`). Deterministic: time is a ManualClock.
 */

// ---- a manual clock ----

type Timer = { at: number; n: number; fn: () => void; every?: number; dead?: boolean };

/** Discrete time for the fakes: `advance` runs every timer due, in time order (ties in the order set). */
export class ManualClock {
  private t = 0;
  private n = 0;
  private timers: Timer[] = [];

  now(): number {
    return this.t;
  }

  /** Run `fn` at now + ms. Returns a cancel function. */
  after(ms: number, fn: () => void): () => void {
    const tm: Timer = { at: this.t + Math.max(0, ms), n: this.n++, fn };
    this.timers.push(tm);
    return () => {
      tm.dead = true;
    };
  }

  /** Run `fn` every `ms` from now + ms. Returns a cancel function. */
  every(ms: number, fn: () => void): () => void {
    const tm: Timer = { at: this.t + ms, n: this.n++, fn, every: ms };
    this.timers.push(tm);
    return () => {
      tm.dead = true;
    };
  }

  advance(ms: number): void {
    const end = this.t + ms;
    for (;;) {
      this.timers = this.timers.filter((x) => !x.dead);
      let next: Timer | undefined;
      for (const x of this.timers)
        if (x.at <= end && (!next || x.at < next.at || (x.at === next.at && x.n < next.n))) next = x;
      if (!next) break;
      this.t = next.at;
      if (next.every) {
        next.at += next.every;
        next.n = this.n++;
      } else next.dead = true;
      next.fn();
    }
    this.t = end;
  }
}

// ---- the render side ----

/** What a render side does under the contract: the real one is the render worker's stack and ring (Track A). */
export interface RenderSide {
  /** Content for `key` arrived from the asset worker at monotonic `at`. */
  offer(layer: number, key: string, at: number): void;
  /** A link -> render message of the contract (`flipCue`, `expectFlip`, `ring`). */
  send(m: ToRenderPicture, at: number): void;
  /** A frame started at `at` and took `dur` ms: due flips present on it. */
  frame(at: number, dur: number): void;
  held(layer: number): HeldKeys;
  /** The render -> link messages since the last call. */
  take(): FromRenderPicture[];
}

/** A ring with the contract's semantics: seq, coalesced stall runs, `dropped` on overflow. */
export class FakeRing {
  private recs: RingRecord[] = [];
  private seq = 0;
  private dropped = 0;
  /** The open stall run (the newest record while consecutive stalled frames continue). */
  private run: RingRecord | null = null;
  readonly capacity: number;
  constructor(capacity: number) {
    this.capacity = capacity;
  }

  private write(r: Omit<RingRecord, 'seq'>): RingRecord {
    const rec = { ...r, seq: this.seq++ };
    this.recs.push(rec);
    if (this.recs.length > this.capacity) {
      this.recs.shift();
      this.dropped++;
    }
    return rec;
  }

  go(cue: number, at: number): void {
    this.run = null;
    this.write({ kind: 'go', at, cue, frames: 0, maxDur: 0, totalDur: 0 });
  }

  flip(cue: number, at: number): void {
    this.run = null;
    this.write({ kind: 'flip', at, cue, frames: 0, maxDur: 0, totalDur: 0 });
  }

  frame(at: number, dur: number): void {
    if (dur <= RING_STALL_MS) {
      this.run = null;
      return;
    }
    if (this.run && this.recs[this.recs.length - 1] === this.run) {
      this.run.frames++;
      this.run.maxDur = Math.max(this.run.maxDur, dur);
      this.run.totalDur += dur;
      return;
    }
    this.run = this.write({ kind: 'stall-run', at, cue: -1, frames: 1, maxDur: dur, totalDur: dur });
  }

  snapshot(): RingSnapshot {
    return {
      records: this.recs.map((r) => ({ ...r })),
      seq: this.seq,
      dropped: this.dropped,
      capacity: this.capacity,
    };
  }
}

type FakeLayer = { live: string; armed: string; queued: string; protect: string };

/**
 * The render side as the contract states it (the eviction-safe stack Track A builds; main's LayerStack protects
 * only a pending flip's target):
 * - an offer replaces the armed key (evicting it) unless the armed key is protected (`expectFlip`, or a `flipCue`
 *   acknowledged and not yet presented); then it waits in a one-deep queue (latest wins), promoted after the flip;
 * - a `flipCue` is revalidated on receipt: every layer's key must be armed or live ('ok'), else 'missing' names the
 *   keys gone and NO layer flips; an 'ok' flip presents ALL its layers on the first frame at or after its `at`;
 * - every offer is reported (`pictureHeld`, seq counting); the ring records go, flip and coalesced stall runs.
 */
export class FakeRenderSide implements RenderSide {
  private layers = new Map<number, FakeLayer>();
  private out: FromRenderPicture[] = [];
  private pending: FlipCue[] = [];
  private heldSeq = 0;
  readonly ring: FakeRing;
  /** Test switch: an armed key is never protected (main's behaviour before Track A): the contract suite goes red. */
  unprotected = false;

  constructor(ringCapacity = 65_536) {
    this.ring = new FakeRing(ringCapacity);
  }

  private layer(i: number): FakeLayer {
    let l = this.layers.get(i);
    if (!l) {
      l = { live: '', armed: '', queued: '', protect: '' };
      this.layers.set(i, l);
    }
    return l;
  }

  offer(layer: number, key: string, at: number): void {
    const l = this.layer(layer);
    if (key !== l.live) {
      if (!this.unprotected && l.protect && l.armed === l.protect && key !== l.protect) l.queued = key;
      else l.armed = key;
    }
    this.out.push({ t: 'pictureHeld', layer, key, at, seq: this.heldSeq++ });
  }

  send(m: ToRenderPicture, at: number): void {
    switch (m.t) {
      case 'expectFlip':
        for (const l of this.layers.values()) l.protect = '';
        for (const x of m.layers) this.layer(x.layer).protect = x.key;
        return;
      case 'flipCue': {
        this.ring.go(m.cue, at);
        const missing = m.layers
          .filter((x) => {
            const l = this.layer(x.layer);
            return l.armed !== x.key && l.live !== x.key;
          })
          .map((x) => x.key);
        if (missing.length) {
          this.out.push({ t: 'flipAck', seq: m.seq, cue: m.cue, outcome: 'missing', missing });
          return;
        }
        for (const x of m.layers) this.layer(x.layer).protect = x.key;
        this.pending.push(m);
        this.out.push({ t: 'flipAck', seq: m.seq, cue: m.cue, outcome: 'ok' });
        return;
      }
      case 'ring':
        this.out.push({ t: 'ring', ring: this.ring.snapshot() });
        return;
    }
  }

  frame(at: number, dur: number): void {
    const due = this.pending.filter((f) => f.at <= at);
    this.pending = this.pending.filter((f) => f.at > at);
    for (const f of due) {
      for (const x of f.layers) {
        const l = this.layer(x.layer);
        if (l.live !== x.key) {
          const old = l.live;
          l.live = x.key;
          l.armed = old;
        }
        if (l.protect === x.key) l.protect = '';
        if (l.queued) {
          l.armed = l.queued;
          l.queued = '';
        }
      }
      this.ring.flip(f.cue, at);
    }
    this.ring.frame(at, dur);
  }

  held(layer: number): HeldKeys {
    const l = this.layer(layer);
    return { live: l.live, armed: l.armed, queued: l.queued };
  }

  take(): FromRenderPicture[] {
    const o = this.out;
    this.out = [];
    return o;
  }
}

// ---- the asset side ----

/** A fallback: a live 'slide' job drawn in place of a picture (`FallbackFields`). */
export type FallbackJob = Extract<AssetJob, { kind: 'slide' }>;

/** Link -> asset messages the asset side takes under the contract. */
export type AssetIn =
  | { t: 'picture'; job: PictureJob }
  | { t: 'job'; job: FallbackJob; role: 'live' | 'armed'; rank: PictureRank }
  | { t: 'cancel'; keys: string[] }
  | { t: 'watch'; gen: number; beatMs: number }
  | { t: 'stall'; ms: number };

/** Asset -> link messages under the contract ('done' is a fallback's, as main's slide jobs answer). */
export type AssetOut =
  | PictureReport
  | AssetBeat
  | JobSpan
  | { t: 'done'; layer: number; key: string; ms: number; gen?: number };

/** What an asset side does under the contract: the real one is the asset worker's picture path (Track B). */
export interface AssetSide {
  send(m: AssetIn): void;
  /** Let `ms` of time pass (the fake's ManualClock; a real adapter advances fake timers). */
  advance(ms: number): void;
  now(): number;
  /** The asset -> link messages since the last call. */
  take(): AssetOut[];
  /** Bitmaps decoded and bitmaps closed by the worker itself (a delivered bitmap is the renderer's to close). */
  bitmaps(): { created: number; closed: number };
}

export type FakeAssetOptions = {
  clock?: ManualClock;
  /** Jobs running at once (decode permits; main's lanes have 2, a single thread draws one at a time). */
  slots?: number;
  /** How long a job's decode or draw takes, ms. */
  durationOf?: (key: string) => number;
  /** A key whose decode fails, and why. */
  failOf?: (key: string) => string | undefined;
};

type Entry = {
  key: string;
  layer: number;
  rank: PictureRank;
  kind: 'picture' | 'fallback';
  gen: number;
  n: number;
  cancelled: boolean;
  startedAt: number;
};

/**
 * The asset side as the contract states it: a queue started strictly by rank (R0 first; FIFO within a rank), so a
 * non-preemptible decode never starts while a live job waits; cancel drops a queued job silently and lets a running
 * one settle, closing its bitmap then (span end at the settle, never a report); a picture wider than 1920 is refused
 * undecoded; after `watch`, a beat every `beatMs` (also during a long asynchronous decode) and a span per job;
 * `stall` blocks the thread: no beats, starts or settles until it ends.
 */
export class FakeAssetSide implements AssetSide {
  readonly clock: ManualClock;
  private slots: number;
  private durationOf: (key: string) => number;
  private failOf: (key: string) => string | undefined;
  private queue: Entry[] = [];
  private running = new Map<string, Entry>();
  private out: AssetOut[] = [];
  private n = 0;
  private watching: { gen: number } | null = null;
  private stopBeat: (() => void) | null = null;
  private blockedUntil = -1;
  private created = 0;
  private closed = 0;
  /** The order jobs started in (keys), for tests. */
  readonly started: string[] = [];
  /** Test switch: start jobs in arrival order, ignoring rank: the contract suite goes red. */
  ignoreRank = false;

  constructor(o: FakeAssetOptions = {}) {
    this.clock = o.clock ?? new ManualClock();
    this.slots = o.slots ?? 1;
    this.durationOf = o.durationOf ?? (() => 20);
    this.failOf = o.failOf ?? (() => undefined);
  }

  now(): number {
    return this.clock.now();
  }

  private blocked(): boolean {
    return this.clock.now() < this.blockedUntil;
  }

  /** Run `fn` now, or when the thread is free again. */
  private onThread(fn: () => void): void {
    if (this.blocked()) this.clock.after(this.blockedUntil - this.clock.now(), () => this.onThread(fn));
    else fn();
  }

  send(m: AssetIn): void {
    this.onThread(() => this.receive(m));
  }

  private receive(m: AssetIn): void {
    switch (m.t) {
      case 'picture': {
        const j = m.job;
        if (j.w > PICTURE_MAX_WIDTH || j.h > PICTURE_MAX_HEIGHT) {
          this.out.push({ t: 'picture', layer: j.layer, key: j.key, gen: j.gen, outcome: 'refused' });
          return;
        }
        this.enqueue({ key: j.key, layer: j.layer, rank: j.rank, kind: 'picture', gen: j.gen });
        return;
      }
      case 'job':
        this.enqueue({
          key: m.job.key,
          layer: m.job.layer,
          rank: m.rank ?? RANK_OTHER,
          kind: 'fallback',
          gen: m.job.gen ?? 0,
        });
        return;
      case 'cancel': {
        const keys = new Set(m.keys);
        this.queue = this.queue.filter((e) => !keys.has(e.key));
        for (const k of keys) {
          const r = this.running.get(k);
          if (r) r.cancelled = true;
        }
        return;
      }
      case 'watch':
        this.watching = { gen: m.gen };
        this.stopBeat?.();
        this.stopBeat = this.clock.every(m.beatMs, () => {
          if (!this.blocked() && this.watching)
            this.out.push({ t: 'beat', gen: this.watching.gen, at: this.clock.now() });
        });
        return;
      case 'stall':
        this.blockedUntil = this.clock.now() + m.ms;
        this.clock.after(m.ms, () => this.pump());
        return;
    }
  }

  private enqueue(e: Omit<Entry, 'n' | 'cancelled' | 'startedAt'>): void {
    this.queue.push({ ...e, n: this.n++, cancelled: false, startedAt: -1 });
    this.pump();
  }

  private pick(): Entry | undefined {
    if (this.ignoreRank) return this.queue[0];
    let best: Entry | undefined;
    for (const e of this.queue)
      if (!best || e.rank < best.rank || (e.rank === best.rank && e.n < best.n)) best = e;
    return best;
  }

  private pump(): void {
    if (this.blocked()) return;
    while (this.running.size < this.slots) {
      const e = this.pick();
      if (!e) return;
      // Admission: a decode below the live ranks never starts while a live job waits (pick() already prefers it).
      if (!isLiveRank(e.rank) && this.queue.some((q) => isLiveRank(q.rank)) && !this.ignoreRank) return;
      this.queue = this.queue.filter((q) => q !== e);
      this.start(e);
    }
  }

  private span(e: Entry, phase: 'start' | 'end', cancelled?: boolean): void {
    if (!this.watching) return;
    this.out.push({
      t: 'span',
      phase,
      key: e.key,
      kind: e.kind,
      lane: e.kind === 'picture' ? 'picture' : `layer ${e.layer}`,
      pool: e.kind === 'picture' ? 'picture' : 'general',
      gen: e.gen,
      at: this.clock.now(),
      ...(cancelled ? { cancelled: true } : {}),
    });
  }

  private start(e: Entry): void {
    e.startedAt = this.clock.now();
    this.running.set(e.key, e);
    this.started.push(e.key);
    this.span(e, 'start');
    this.clock.after(this.durationOf(e.key), () => this.onThread(() => this.settle(e)));
  }

  private settle(e: Entry): void {
    this.running.delete(e.key);
    const fail = this.failOf(e.key);
    if (!fail) this.created++;
    if (e.cancelled) {
      if (!fail) this.closed++;
      this.span(e, 'end', true);
    } else if (fail) {
      this.span(e, 'end');
      if (e.kind === 'picture')
        this.out.push({
          t: 'picture',
          layer: e.layer,
          key: e.key,
          gen: e.gen,
          outcome: 'error',
          error: fail,
          cause: 'invalid',
        });
    } else {
      this.span(e, 'end');
      if (e.kind === 'picture')
        this.out.push({
          t: 'picture',
          layer: e.layer,
          key: e.key,
          gen: e.gen,
          outcome: 'delivered',
          decodeStartAt: e.startedAt,
          decodeEndAt: this.clock.now(),
          bytes: 1000,
        });
      else
        this.out.push({
          t: 'done',
          layer: e.layer,
          key: e.key,
          ms: this.clock.now() - e.startedAt,
          gen: e.gen,
        });
    }
    this.pump();
  }

  advance(ms: number): void {
    this.clock.advance(ms);
  }

  take(): AssetOut[] {
    const o = this.out;
    this.out = [];
    return o;
  }

  bitmaps(): { created: number; closed: number } {
    return { created: this.created, closed: this.closed };
  }

  /** Keys waiting (not started), for tests. */
  waiting(): string[] {
    return this.queue.map((e) => e.key);
  }
}

// ---- builders ----

/** A picture job with defaults (1920x1080, armed, R2, gen 0). */
export function pictureJob(key: string, o: Partial<PictureJob> = {}): PictureJob {
  return {
    kind: 'picture',
    layer: 1,
    key,
    hash: `h-${key}`,
    w: 1920,
    h: 1080,
    cue: 0,
    role: 'armed',
    rank: 2,
    gen: 0,
    ...o,
  };
}

/** A fallback slide job (a synthetic one-text slide) standing in for `pictureKey`. */
export function fallbackJob(
  key: string,
  pictureKey: string,
  o: { layer?: number; cue?: number; gen?: number } = {},
): FallbackJob {
  return {
    kind: 'slide',
    layer: o.layer ?? 1,
    key,
    cueIndex: o.cue ?? 0,
    slide: { id: `s-${key}`, objects: [] } as unknown as FallbackJob['slide'],
    isSong: false,
    look: {} as unknown as FallbackJob['look'],
    images: {},
    fallbackFor: pictureKey,
    gen: o.gen ?? 0,
  };
}
