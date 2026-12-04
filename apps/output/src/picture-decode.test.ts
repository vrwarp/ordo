import { describe, expect, it } from 'vitest';
import {
  PICTURE_MAX_WIDTH,
  type PictureJob,
  RANK_LIVE_PICTURE,
  RANK_NEXT_PICTURE,
  RANK_OTHER,
  SLICE_CAP_MS,
  unhandled,
} from './picture-contract.ts';
import { assetSideContract } from './picture-contract.suite.test-util.ts';
import { type Bitmap, type DecodeResult, PictureQueue, STALL_MAX_MS } from './picture-decode.ts';
import {
  type AssetCaps,
  type AssetIn,
  type AssetOut,
  type AssetSide,
  type AssetSideOptions,
  fallbackSend,
  ManualClock,
  pictureJob,
} from './picture-fakes.test-util.ts';

/**
 * Track B's real picture queue (`picture-decode.ts`) under the shared asset-side contract and its own cases. Its
 * host here is the worker's thread on a ManualClock: the decode, the render port and the fallback's slide draw
 * are timers; a `stall` blocks the thread, so nothing (timers, messages, settles) runs until it ends.
 */

/**
 * What the real picture queue has built of the contract freeze (Track B flips each when built; the suite skips a
 * case whose cap is false): rerank and the same-key adopt, admission and the per-kind start rule, the beat fields
 * with slices and generations.
 */
const CAPS: AssetCaps = { rerank: false, admit: false, beats: false };

type Opts = AssetSideOptions & {
  /** What the decoded bitmap measures (default: the job's size; `oversizeOf`: 3840x2160). */
  sizeOf?: (job: PictureJob) => [number, number];
  /** The render port is gone: delivering throws. */
  noPort?: boolean;
};

class RealAssetSide implements AssetSide {
  readonly clock = new ManualClock();
  readonly queue: PictureQueue<Bitmap>;
  private out: AssetOut[] = [];
  private blockedUntil = -1;
  private created = 0;
  private closed = 0;
  /** Bitmaps sent to the renderer. */
  readonly delivered: string[] = [];
  /** Decodes the host was asked for, in order. */
  readonly decodes: string[] = [];

  constructor(o: Opts = {}) {
    const durationOf = o.durationOf ?? (() => 20);
    const failOf = o.failOf ?? (() => undefined);
    const blockOf = o.blockOf ?? (() => 0);
    this.queue = new PictureQueue<Bitmap>(
      {
        now: () => this.clock.now(),
        every: (ms, fn) =>
          this.clock.every(ms, () => {
            if (!this.blocked()) fn();
          }),
        post: (m) => this.out.push(m),
        decode: (job, run, settled) => {
          run.started();
          this.decodes.push(job.key);
          const at = this.clock.now();
          if (job.key === o.hangKey) return; // never settles (the suite's HUNG input)
          this.clock.after(durationOf(job.key), () =>
            this.onThread(() => {
              const f = failOf(job.key);
              if (f) {
                const fail = typeof f === 'string' ? { error: f, cause: 'invalid' as const } : f;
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
        },
        deliver: (job) => {
          if (o.noPort) throw new Error('render port not connected');
          this.delivered.push(job.key);
        },
        fallback: (job, _role, ids, run, settled) => {
          run.started();
          const at = this.clock.now();
          if (job.key === o.hangKey) return;
          const b = blockOf(job.key);
          if (b > 0) this.blockedUntil = this.clock.now() + b;
          this.clock.after(b + durationOf(job.key), () =>
            this.onThread(() => {
              if (!run.cancelled)
                this.out.push({
                  t: 'done',
                  layer: job.layer,
                  key: job.key,
                  ms: this.now() - at,
                  gen: ids.gen,
                  job: ids.job,
                });
              settled();
            }),
          );
        },
        block: (ms) => {
          this.blockedUntil = this.clock.now() + ms;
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

  send(m: AssetIn): void {
    this.onThread(() => {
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
        default:
          return unhandled(m);
      }
    });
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

assetSideContract('real', (o) => new RealAssetSide(o), CAPS);

// Flipped to `it` at C1 integration (guidance 21 section 5): until then a missing capability is visible here, and
// a cap set true without flipping this makes it fail.
it.fails('every asset contract cap is built (flipped at C1-int)', () => {
  expect(Object.values(CAPS).every(Boolean)).toBe(true);
});

const starts = (out: AssetOut[]) =>
  out.filter((m) => m.t === 'span' && m.phase === 'start').map((m) => (m.t === 'span' ? m.key : ''));

describe('asset worker picture queue (Track B)', () => {
  it("a live cue's picture decodes beside its fallback's draw; the next cue's waits for both", () => {
    const a = new RealAssetSide({ durationOf: (k) => (k === 'fb' ? 300 : 40) });
    a.send({ t: 'watch', gen: 0, beatMs: 1000, sliceMs: SLICE_CAP_MS });
    a.send(fallbackSend('fb', 'pic'));
    a.send({ t: 'picture', job: pictureJob('pic', { rank: RANK_LIVE_PICTURE, role: 'live' }) });
    a.send({ t: 'picture', job: pictureJob('next', { rank: RANK_NEXT_PICTURE }) });
    expect(starts(a.take())).toEqual(['fb', 'pic']);
    a.advance(40);
    // The live picture landed first: the next cue's starts in the picture slot (no live job waits).
    const out = a.take();
    expect(out.find((m) => m.t === 'picture')).toMatchObject({ key: 'pic', outcome: 'delivered' });
    expect(starts(out)).toEqual(['next']);
  });

  it('an R2 decode never starts while a live job waits for its slot, even with its own slot free', () => {
    const a = new RealAssetSide({ durationOf: () => 100 });
    a.send({ t: 'watch', gen: 0, beatMs: 1000, sliceMs: SLICE_CAP_MS });
    a.send(fallbackSend('fb1', 'p1'));
    a.send(fallbackSend('fb2', 'p2'));
    a.send({ t: 'picture', job: pictureJob('next', { rank: RANK_NEXT_PICTURE }) });
    a.advance(50);
    expect(starts(a.take())).toEqual(['fb1']);
    expect(a.queue.queued()).toEqual(['fb2', 'next']);
    a.advance(50);
    expect(starts(a.take())).toEqual(['fb2', 'next']);
  });

  it('refuses a picture taller than 1080, or a decode that came out larger than the cap, closing it', () => {
    const a = new RealAssetSide({ sizeOf: (j) => (j.key === 'lies' ? [3840, 2160] : [j.w, j.h]) });
    a.send({ t: 'picture', job: pictureJob('tall', { w: 1080, h: 1920 }) });
    a.send({ t: 'picture', job: pictureJob('lies') });
    a.advance(100);
    const reps = a.take().filter((m) => m.t === 'picture');
    expect(reps.map((r) => [r.key, r.t === 'picture' && r.outcome])).toEqual([
      ['tall', 'refused'],
      ['lies', 'refused'],
    ]);
    expect(a.delivered).toEqual([]);
    expect(a.decodes).toEqual(['lies']);
    expect(a.bitmaps()).toEqual({ created: 1, closed: 1 });
    expect(PICTURE_MAX_WIDTH).toBe(1920);
  });

  it('a picture the render port cannot take is closed and reported unavailable', () => {
    const a = new RealAssetSide({ noPort: true });
    a.send({ t: 'picture', job: pictureJob('P', { gen: 4 }) });
    a.advance(50);
    expect(a.take().filter((m) => m.t === 'picture')).toMatchObject([
      { key: 'P', gen: 4, outcome: 'error', cause: 'unavailable' },
    ]);
    expect(a.bitmaps()).toEqual({ created: 1, closed: 1 });
  });

  it('microbench: 20 rapid pictures cancelled one after the other close every bitmap they decoded', () => {
    const a = new RealAssetSide({ durationOf: () => 35 });
    a.send({ t: 'watch', gen: 1, beatMs: 40, sliceMs: SLICE_CAP_MS });
    for (let i = 0; i < 20; i++) {
      // A GO every 25 ms: the previous cue's picture is cancelled, running or queued.
      if (i > 0) a.send({ t: 'cancel', keys: [`p${i - 1}`] });
      a.send({ t: 'picture', job: pictureJob(`p${i}`, { rank: RANK_LIVE_PICTURE, role: 'live', gen: 1 }) });
      a.advance(25);
    }
    a.advance(1000);
    const out = a.take();
    const reps = out.filter((m) => m.t === 'picture');
    expect(reps.map((r) => r.key)).toEqual(['p19']);
    const b = a.bitmaps();
    expect(b.closed).toBe(b.created - 1);
    // Every span that started ended, a cancelled one only after its decode settled.
    const spans = out.filter((m) => m.t === 'span');
    const open = new Set<string>();
    for (const s of spans) if (s.t === 'span') s.phase === 'start' ? open.add(s.key) : open.delete(s.key);
    expect(open.size).toBe(0);
  });

  it('beats between pieces of work: a progress after a slice beats once half a beat has passed', () => {
    const a = new RealAssetSide();
    a.send({ t: 'watch', gen: 2, beatMs: 40, sliceMs: SLICE_CAP_MS });
    expect(a.take()).toEqual([{ t: 'beat', gen: 2, at: 0, why: 'timer', work: 0, liveWork: 0, liveOpen: 0 }]);
    a.advance(10);
    a.queue.progress();
    expect(a.take()).toEqual([]);
    a.advance(10);
    a.queue.progress();
    expect(a.take()).toEqual([{ t: 'beat', gen: 2, at: 20, why: 'work', work: 2, liveWork: 0, liveOpen: 0 }]);
  });

  it('spans other jobs with the watch generation, and nothing before watch', () => {
    const a = new RealAssetSide();
    a.queue.span('start', 'sl', 'slide', 'layer 1');
    expect(a.take()).toEqual([]);
    a.send({ t: 'watch', gen: 6, beatMs: 1000, sliceMs: SLICE_CAP_MS });
    a.take();
    a.queue.span('end', 'sl', 'slide', 'layer 1', true);
    expect(a.take()).toEqual([
      {
        t: 'span',
        phase: 'end',
        key: 'sl',
        job: 0,
        kind: 'slide',
        role: 'none',
        lane: 'layer 1',
        pool: 'general',
        gen: 6,
        at: 0,
        cancelled: true,
      },
    ]);
  });

  it('a stall is capped', () => {
    let blocked = 0;
    const q = new PictureQueue<Bitmap>({
      now: () => 0,
      every: () => () => undefined,
      post: () => undefined,
      decode: () => undefined,
      deliver: () => undefined,
      fallback: () => undefined,
      block: (ms) => {
        blocked = ms;
      },
    });
    q.stall(1e9);
    expect(blocked).toBe(STALL_MAX_MS);
    expect(RANK_OTHER).toBe(3);
  });
});
