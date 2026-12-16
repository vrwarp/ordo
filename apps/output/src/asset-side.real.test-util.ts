import { type PictureJob, unhandled } from './picture-contract.ts';
import { type Bitmap, type DecodeResult, PictureQueue, type Run } from './picture-decode.ts';
import {
  type AssetIn,
  type AssetOut,
  type AssetSide,
  type AssetSideOptions,
  ManualClock,
} from './picture-fakes.test-util.ts';

/**
 * Track B's real picture queue (`picture-decode.ts`) on a host that models the asset worker's thread on a
 * ManualClock (moved here from picture-decode.test.ts for C1-int, so the link's real-pair rig
 * can drive it too): the decode, the render port and the fallback's slide draw are timers; a `stall` blocks the
 * thread, so nothing (timers, messages, settles) runs until it ends.
 */
export type RealAssetOptions = AssetSideOptions & {
  /** The clock to run on (default: a new one); shared with the link and render sides in the real-pair rig. */
  clock?: ManualClock;
  /** What the decoded bitmap measures (default: the job's size; `oversizeOf`: 3840x2160). */
  sizeOf?: (job: PictureJob) => [number, number];
  /** The render port is gone: delivering throws. */
  noPort?: boolean;
};

/** A draw (fallback or stand-in) on the worker's one thread: sliced, picked at each thread turn. */
type Draw = {
  key: string;
  /** Turn order: a live stand-in, then a fallback (a live lane job), then an armed stand-in; then arrival. */
  prio: number;
  n: number;
  left: number;
  sliced: boolean;
  run: Run;
  begun: boolean;
  startedAt: number;
  /** Blocks the thread this long when it starts; -1: never settles (hangs). */
  block: number;
  finish(cancelled: boolean): void;
};

/**
 * The real picture queue with a host that models the asset worker's thread on a ManualClock: picture decodes run
 * off the thread (a timer; their settle waits for the thread); fallback and stand-in draws run ON it, in slices of
 * `watch.sliceMs` (a stand-in in one), the most urgent draw at each thread turn (the lanes' order: a live stand-in
 * ahead of the live chains, an armed one behind them); a message, a timer or a settle waits while a slice or a
 * `stall` holds the thread. A slice end that is not the draw's last is a work event (`progress(key)`, as the
 * lanes' onProgress); the last one is the draw's settle.
 */
export class RealAssetSide implements AssetSide {
  readonly clock: ManualClock;
  readonly queue: PictureQueue<Bitmap>;
  private out: AssetOut[] = [];
  private blockedUntil = -1;
  private created = 0;
  private closed = 0;
  private draws: Draw[] = [];
  private drawN = 0;
  private inSlice = false;
  /** Bitmaps sent to the renderer. */
  readonly delivered: string[] = [];
  /** Decodes the host was asked for, in order. */
  readonly decodes: string[] = [];
  /** B2: composites drawn and dropped (never sent). */
  readonly composites: string[] = [];
  dropped = 0;

  constructor(o: RealAssetOptions = {}) {
    this.clock = o.clock ?? new ManualClock();
    const durationOf = o.durationOf ?? (() => 20);
    const failOf = o.failOf ?? (() => undefined);
    const blockOf = o.blockOf ?? (() => 0);
    const failure = (key: string) => {
      const f = failOf(key);
      return f === undefined
        ? undefined
        : typeof f === 'string'
          ? { error: f, cause: 'invalid' as const }
          : f;
    };
    /** A picture decode at its lane turn: off the thread from here, its settle back on it. */
    const decodeNow = (job: PictureJob, run: Run, settled: (r: DecodeResult<Bitmap>) => void) => {
      if (run.cancelled) return settled({ ok: false, cancelled: true });
      if (!run.started()) return;
      this.decodes.push(job.key);
      const at = this.clock.now();
      if (job.key === o.hangKey) return; // never settles (the suite's HUNG input)
      this.clock.after(durationOf(job.key), () =>
        this.onThread(() => {
          const fail = failure(job.key);
          if (fail) {
            settled({
              ok: false,
              error: fail.error,
              cause: fail.cause,
              decodeStartAt: at,
              decodeEndAt: this.now(),
            });
            return;
          }
          const [width, height] =
            o.sizeOf?.(job) ?? (o.oversizeOf?.(job.key) ? [3840, 2160] : [job.w, job.h]);
          this.created++;
          const bitmap: Bitmap = {
            width,
            height,
            close: () => {
              this.closed++;
            },
          };
          const r: DecodeResult<Bitmap> = {
            ok: true,
            bitmap,
            decodeStartAt: at,
            decodeEndAt: this.now(),
            bytes: 1000,
          };
          settled(r);
        }),
      );
    };
    this.queue = new PictureQueue<Bitmap>(
      {
        now: () => this.clock.now(),
        every: (ms, fn) =>
          this.clock.every(ms, () => {
            if (!this.blocked()) fn();
          }),
        after: (ms, fn) => this.clock.after(ms, () => this.onThread(fn)),
        // Nothing leaves a blocked thread: a post made while a slice or a stall holds it (a message read at once
        // by this model, e.g. a `watch` beat) goes out when the thread is free again, as on the real worker.
        post: (m) => this.onThread(() => this.out.push(m)),
        // A decode starts when the thread is free (at once, or when the slice or stall holding it ends: a cancel
        // read meanwhile drops it unstarted); its read and decode then run off the thread.
        decode: (job, run, settled) => this.onThread(() => decodeNow(job, run, settled)),
        deliver: (job) => {
          if (o.noPort) throw new Error('render port not connected');
          this.delivered.push(job.key);
        },
        fallback: (job, _role, ids, run, settled) => {
          this.addDraw({
            key: job.key,
            prio: 1,
            left: durationOf(job.key),
            sliced: true,
            run,
            block: job.key === o.hangKey ? -1 : blockOf(job.key),
            finish: (cancelled, at) => {
              if (!cancelled)
                this.out.push({
                  t: 'done',
                  layer: job.layer,
                  key: job.key,
                  ms: this.now() - at,
                  gen: ids.gen,
                  job: ids.job,
                });
              settled();
            },
          });
        },
        standIn: (_job, meta, run, settled) => {
          this.addDraw({
            key: meta.key,
            prio: meta.role === 'live' ? 0 : 2,
            left: durationOf(meta.key),
            sliced: false,
            run,
            block: meta.key === o.hangKey ? -1 : blockOf(meta.key), // a stand-in is a draw: blockOf as the fake (SILENT input)
            finish: (cancelled, at) => {
              if (cancelled) return settled({ ok: false, cancelled: true });
              const fail = failure(meta.key);
              if (fail) return settled({ ok: false, error: fail.error });
              // A stand-in bitmap is not a decoded picture: not counted in bitmaps().
              settled({
                ok: true,
                bitmap: { width: 1920, height: 1080, close: () => undefined },
                drawStartAt: at,
                drawEndAt: this.now(),
              });
            },
          });
        },
        // B2: a composite is a sliced draw on the thread, as a fallback; its result is sent or dropped by the queue.
        composite: (job, run, settled) => {
          this.composites.push(job.key);
          this.addDraw({
            key: job.key,
            prio: 1,
            left: durationOf(job.key),
            sliced: true,
            run,
            block: job.key === o.hangKey ? -1 : blockOf(job.key),
            finish: (cancelled, at) => {
              if (cancelled) return settled({ ok: false, cancelled: true });
              const fail = failure(job.key);
              if (fail) return settled({ ok: false, error: fail.error, cause: fail.cause });
              settled({
                ok: true,
                send: () => {
                  if (o.noPort) throw new Error('render port not connected');
                  this.delivered.push(job.key);
                },
                drop: () => {
                  this.dropped++;
                },
                drawStartAt: at,
                drawEndAt: this.now(),
              });
            },
          });
        },
        deliverStandIn: (_job, meta) => {
          if (o.noPort) throw new Error('render port not connected');
          this.delivered.push(meta.key);
        },
        block: (ms) => {
          this.blockedUntil = Math.max(this.blockedUntil, this.clock.now() + ms);
          this.clock.after(ms, () => this.turn());
        },
      },
      { slots: o.slots !== undefined ? { picture: o.slots } : undefined },
    );
  }

  private blocked(): boolean {
    return this.clock.now() < this.blockedUntil;
  }

  /** Run `fn` now, or once the thread is free again. */
  private onThread(fn: () => void): void {
    if (this.blocked()) this.clock.after(this.blockedUntil - this.clock.now(), () => this.onThread(fn));
    else fn();
  }

  private addDraw(d: {
    key: string;
    prio: number;
    left: number;
    sliced: boolean;
    run: Run;
    block: number;
    finish: (cancelled: boolean, startedAt: number) => void;
  }): void {
    const draw: Draw = {
      key: d.key,
      prio: d.prio,
      n: this.drawN++,
      left: d.left,
      sliced: d.sliced,
      run: d.run,
      begun: false,
      startedAt: -1,
      block: d.block,
      finish: (cancelled) => d.finish(cancelled, draw.startedAt),
    };
    this.draws.push(draw);
    this.clock.after(0, () => this.turn()); // a lane job runs at the next thread turn
  }

  /** A thread turn: the most urgent draw runs its next slice (its first one starts it). */
  private turn(): void {
    if (this.blocked() || this.inSlice) return;
    for (;;) {
      const d = [...this.draws].sort((a, b) => a.prio - b.prio || a.n - b.n)[0];
      if (!d) return;
      if (!d.begun) {
        if (d.run.cancelled) {
          this.draws = this.draws.filter((x) => x !== d);
          d.finish(true);
          continue;
        }
        if (!d.run.started()) {
          this.draws = this.draws.filter((x) => x !== d); // taken back by the queue: it runs nothing
          continue;
        }
        d.begun = true;
        d.startedAt = this.clock.now();
        if (d.block < 0) {
          this.draws = this.draws.filter((x) => x !== d); // hangs: never settles, the thread stays free
          continue;
        }
        if (d.block > 0) {
          this.blockedUntil = this.clock.now() + d.block;
          this.clock.after(d.block, () => this.slice(d));
          return;
        }
      }
      this.slice(d);
      return;
    }
  }

  private slice(d: Draw): void {
    const len = d.sliced ? Math.min(this.queue.sliceMs, d.left) : d.left;
    this.inSlice = true;
    this.blockedUntil = Math.max(this.blockedUntil, this.clock.now() + len);
    this.clock.after(len, () => {
      this.inSlice = false;
      d.left -= len;
      if (d.left > 0 && !d.run.cancelled) this.queue.progress(d.key);
      else {
        this.draws = this.draws.filter((x) => x !== d);
        d.finish(d.run.cancelled);
      }
      this.clock.after(0, () => this.turn());
    });
  }

  /**
   * A message is read at once, as the contract models the worker (its effect on the queue is in place before
   * anything starts); what it starts waits for the thread (a draw for its turn, a decode for a free thread).
   */
  send(m: AssetIn): void {
    this.handle(m);
  }

  private handle(m: AssetIn) {
    switch (m.t) {
      case 'picture':
        return this.queue.picture(m.job);
      case 'job':
        return this.queue.fallback(m.job, m.role, m.fallback);
      case 'standIn':
        return this.queue.standIn(m.job, m.meta);
      case 'rerank':
        return this.queue.rerank(m.items);
      case 'admit':
        return this.queue.admit(m.goAt, m.windowMs, m.go);
      case 'cancel':
        return this.queue.cancel(m.keys);
      case 'watch':
        return this.queue.watch(m.gen, m.beatMs, m.sliceMs);
      case 'stall':
        return this.queue.stall(m.ms);
      case 'ping': {
        // Q146: the worker reads the ping only at its next turn (its `at` is then), not while a slice or stall
        // holds the thread.
        const { gen, seq } = m;
        return this.onThread(() => this.queue.ping(gen, seq));
      }
      default:
        return unhandled(m);
    }
  }

  advance(ms: number): void {
    this.clock.advance(ms);
  }

  now(): number {
    return this.clock.now();
  }

  take(): AssetOut[] {
    const o = this.out;
    this.out = [];
    return o;
  }

  bitmaps(): { created: number; closed: number } {
    return { created: this.created, closed: this.closed };
  }
}
