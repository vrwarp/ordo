import { describe, expect, it } from 'vitest';
import {
  PICTURE_MAX_WIDTH,
  RANK_LIVE_PICTURE,
  RANK_NEXT_PICTURE,
  RANK_OTHER,
  SLICE_CAP_MS,
} from './picture-contract.ts';
import { RealAssetSide } from './asset-side.real.test-util.ts';
import { assetSideContract } from './picture-contract.suite.test-util.ts';
import {
  ADMIT_WINDOW_MAX_MS,
  BEAT_MAX_MS,
  type Bitmap,
  type DecodeResult,
  type PictureHost,
  PictureQueue,
  STALL_MAX_MS,
} from './picture-decode.ts';
import {
  type AssetCaps,
  type AssetOut,
  fallbackJob,
  fallbackSend,
  ManualClock,
  pictureJob,
  standInSend,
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
const CAPS: AssetCaps = { rerank: true, admit: true, beats: true };

assetSideContract('real', (o) => new RealAssetSide(o), CAPS);

// Every asset cap is built (AB2): flipped from `it.fails` to `it` with the caps, so a cap
// set back to false is a failure here.
it('every asset contract cap is built', () => {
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
    a.advance(0); // the decode starts at once, the draw at its thread turn
    expect(starts(a.take())).toEqual(['pic', 'fb']);
    a.advance(50); // decoded at 40, settled on the thread at the end of the draw's first slice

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
      after: () => () => undefined,
      post: () => undefined,
      decode: () => undefined,
      deliver: () => undefined,
      fallback: () => undefined,
      standIn: () => undefined,
      deliverStandIn: () => undefined,
      block: (ms) => {
        blocked = ms;
      },
    });
    q.stall(1e9);
    expect(blocked).toBe(STALL_MAX_MS);
    expect(RANK_OTHER).toBe(3);
  });
});

/** A queue on a bare host: every timer and post recorded, decodes settled by the test. */
function bare(o: { syncDecode?: boolean; manualTimer?: boolean } = {}) {
  const clock = new ManualClock();
  const periods: number[] = [];
  const out: AssetOut[] = [];
  const starts: string[] = [];
  /** Each delivery's key and the role it carries to the render worker (O84). */
  const delivered: [string, string | undefined][] = [];
  const pendingDecodes = new Map<string, (r: DecodeResult<Bitmap>) => void>();
  let timers = 0;
  let tick: () => void = () => undefined;
  const host: PictureHost<Bitmap> = {
    now: () => clock.now(),
    every: (ms, fn) => {
      if (!Number.isFinite(ms) || ms < 1) throw new Error(`a timer period of ${ms}`);
      periods.push(ms);
      if (o.manualTimer) {
        tick = fn;
        return () => undefined;
      }
      return clock.every(ms, fn);
    },
    after: (ms, fn) => {
      timers++;
      const stop = clock.after(ms, () => {
        timers--;
        fn();
      });
      return () => {
        timers--;
        stop();
      };
    },
    post: (m) => out.push(m),
    decode: (job, run, settled) => {
      if (!run.started()) return;
      starts.push(job.key);
      const bitmap = { width: job.w, height: job.h, close: () => undefined };
      if (o.syncDecode) settled({ ok: true, bitmap, decodeStartAt: 0, decodeEndAt: 0, bytes: 1 });
      else pendingDecodes.set(job.key, settled);
    },
    deliver: (job, _b, role) => {
      delivered.push([job.key, role]);
    },
    fallback: (job, _r, _ids, run, settled) => {
      if (!run.started()) return;
      starts.push(job.key);
      if (o.syncDecode) settled();
    },
    standIn: (job, meta, run, settled) => {
      if (!run.started()) return;
      starts.push(meta.key);
      settled(
        job.key.startsWith('empty')
          ? { ok: true, empty: true, drawStartAt: clock.now(), drawEndAt: clock.now() }
          : {
              ok: true,
              bitmap: { width: 1920, height: 1080, close: () => undefined },
              drawStartAt: 0,
              drawEndAt: 0,
            },
      );
    },
    deliverStandIn: () => undefined,
    block: () => undefined,
  };
  const q = new PictureQueue<Bitmap>(host);
  const settle = (key: string, bitmap: Bitmap = { width: 1920, height: 1080, close: () => undefined }) => {
    const f = pendingDecodes.get(key)!;
    pendingDecodes.delete(key);
    f({
      ok: true,
      bitmap,
      decodeStartAt: 0,
      decodeEndAt: 1,
      bytes: 1,
    });
  };
  return { q, clock, periods, out, starts, delivered, settle, timers: () => timers, fire: () => tick() };
}

const beatsIn = (out: AssetOut[]) => out.filter((m) => m.t === 'beat') as Extract<AssetOut, { t: 'beat' }>[];

describe('picture queue, second round (AB2)', () => {
  it.each([Number.NaN, 0, -5, Number.POSITIVE_INFINITY, 1e9])(
    'watch with a beatMs of %s beats at a sane period',
    (ms) => {
      const b = bare();
      b.q.watch(1, ms, SLICE_CAP_MS);
      expect(b.periods).toHaveLength(1);
      expect(b.periods[0]).toBeGreaterThanOrEqual(1);
      expect(b.periods[0]).toBeLessThanOrEqual(BEAT_MAX_MS);
    },
  );

  it('the beat timer records how late it fired, once per read, from the firing (no accumulation)', () => {
    const b = bare({ manualTimer: true });
    b.q.watch(1, 100, SLICE_CAP_MS);
    expect(b.q.takeLateness()).toBe(0);
    b.clock.advance(100);
    b.fire(); // on time
    expect(b.q.takeLateness()).toBe(0);
    b.clock.advance(280); // due at 200, the thread did not yield until 380
    b.fire();
    expect(b.q.takeLateness()).toBe(180);
    expect(b.q.takeLateness()).toBe(0);
    b.clock.advance(100); // re-armed from the firing (480), not the due time
    b.fire();
    expect(b.q.takeLateness()).toBe(0);
    // A work beat in between does not move the timer's due time.
    b.clock.advance(60);
    b.q.progress('x');
    b.clock.advance(90); // due 580, fired 630
    b.fire();
    expect(b.q.takeLateness()).toBe(50);
  });

  it('progress of a job outside the queue beats at most once per half a beat; a queue job beats at once', () => {
    const b = bare();
    b.q.watch(1, 40, SLICE_CAP_MS);
    b.out.length = 0;
    b.q.picture(pictureJob('P', { role: 'live', rank: RANK_LIVE_PICTURE, gen: 1, job: 1 }));
    for (let i = 0; i < 5; i++) b.q.progress('other');
    expect(beatsIn(b.out)).toEqual([]);
    b.q.progress('P');
    b.q.progress('P');
    expect(beatsIn(b.out).map((x) => [x.why, x.work, x.liveWork, x.liveOpen])).toEqual([
      ['work', 6, 1, 1],
      ['work', 7, 2, 1],
    ]);
  });

  it('Q151: a cancelled running decode frees the picture slot at once; its late result is closed and never delivered', () => {
    const b = bare();
    b.q.watch(1, 1000, SLICE_CAP_MS);
    // the next cue's picture takes the one picture slot and its decode never settles in time
    b.q.picture(pictureJob('A', { role: 'armed', rank: RANK_NEXT_PICTURE, gen: 1, job: 1 }));
    expect(b.starts).toEqual(['A']);
    // the operator jumps: A is cancelled, the new live cue's picture starts at once (not behind A)
    b.q.cancel(['A']);
    b.q.picture(pictureJob('B', { role: 'live', rank: RANK_LIVE_PICTURE, gen: 1, job: 2 }));
    expect(b.starts, 'B started while the cancelled A still runs').toEqual(['A', 'B']);
    // A's late result: closed, no report of it, and the bitmaps balance (made 2, closed 1, delivered 1)
    let closed = 0;
    b.settle('A', { width: 1920, height: 1080, close: () => closed++ });
    b.settle('B');
    const reports = b.out
      .filter((m) => m.t === 'picture')
      .map((m) => m.t === 'picture' && [m.key, m.outcome]);
    expect(reports).toEqual([['B', 'delivered']]);
    expect(closed, "the cancelled decode's bitmap is closed").toBe(1);
    // one slot again: the next picture waits behind a running one
    b.q.picture(pictureJob('C', { role: 'armed', rank: RANK_NEXT_PICTURE, gen: 1, job: 3 }));
    b.q.picture(pictureJob('D', { role: 'armed', rank: RANK_NEXT_PICTURE, gen: 1, job: 4 }));
    expect(b.starts).toEqual(['A', 'B', 'C']);
  });

  it('liveOpen: a cancelled waiting live job leaves at once, a cancelled running one stays until it settles', () => {
    const b = bare();
    b.q.watch(1, 1000, SLICE_CAP_MS);
    b.q.picture(pictureJob('A', { role: 'live', rank: RANK_LIVE_PICTURE, gen: 1, job: 1 }));
    b.q.picture(pictureJob('B', { role: 'live', rank: RANK_LIVE_PICTURE, gen: 1, job: 2 }));
    const open = () => {
      b.out.length = 0;
      b.q.progress('x');
      b.clock.advance(1000);
      return beatsIn(b.out).at(-1)!.liveOpen;
    };
    expect(open()).toBe(2);
    b.q.cancel(['B']);
    expect(open()).toBe(1);
    b.q.cancel(['A']);
    expect(open()).toBe(1);
    b.settle('A');
    expect(open()).toBe(0);
  });

  it('a new generation zeroes the counters and drops the older waiting work; the same one keeps them', () => {
    const b = bare();
    b.q.watch(1, 1000, SLICE_CAP_MS);
    for (let i = 0; i < 3; i++) b.q.progress('x');
    b.q.picture(pictureJob('busy', { gen: 1, job: 1 }));
    b.q.picture(pictureJob('old', { gen: 1, job: 2 }));
    b.out.length = 0;
    b.q.watch(1, 1000, SLICE_CAP_MS);
    expect(beatsIn(b.out)[0]!.work).toBe(3);
    b.q.watch(2, 1000, SLICE_CAP_MS);
    expect(beatsIn(b.out).at(-1)).toMatchObject({ gen: 2, work: 0, liveWork: 0 });
    expect(b.q.queued()).toEqual([]);
    b.out.length = 0;
    b.settle('busy'); // in flight at the re-watch: settles silently
    expect(b.out.filter((m) => m.t !== 'beat')).toEqual([]);
  });

  it('an armed job reranked to live counts as live work from then on', () => {
    const b = bare();
    b.q.watch(1, 1000, SLICE_CAP_MS);
    b.q.picture(pictureJob('P', { gen: 1, job: 4 }));
    b.out.length = 0;
    b.q.progress('P');
    expect(beatsIn(b.out).at(-1)).toMatchObject({ liveWork: 0, liveOpen: 0 });
    b.q.rerank([{ key: 'P', job: 4, rank: RANK_LIVE_PICTURE, role: 'live', go: 2 }]);
    b.q.progress('P');
    expect(beatsIn(b.out).at(-1)).toMatchObject({ liveWork: 1, liveOpen: 1 });
  });

  it('the admit window ends by ONE one-shot timer; a newer admit replaces it; a far-future or bad one is capped', () => {
    const b = bare();
    b.q.watch(1, 100_000, SLICE_CAP_MS);
    b.clock.advance(1000);
    b.q.admit(1100, 200, 1); // [900, 1300)
    b.q.picture(pictureJob('A', { gen: 1, job: 1 }));
    expect(b.starts).toEqual([]);
    expect(b.timers()).toBe(1);
    b.clock.advance(50);
    b.q.admit(1200, 200, 2); // [1000, 1400): the older timer is cancelled
    expect(b.timers()).toBe(1);
    b.clock.advance(349); // 1399
    expect(b.starts).toEqual([]);
    b.clock.advance(1); // 1400: the window's own timer, no message
    expect(b.starts).toEqual(['A']);
    expect(b.timers()).toBe(0);
    const c = bare();
    c.q.watch(1, 100_000, SLICE_CAP_MS);
    c.q.admit(1e12, 1e12, 1);
    c.q.picture(pictureJob('B', { gen: 1, job: 1 }));
    c.clock.advance(2 * ADMIT_WINDOW_MAX_MS);
    expect(c.starts).toEqual(['B']);
    const d = bare();
    d.q.watch(1, 100_000, SLICE_CAP_MS);
    d.q.admit(Number.NaN, 200, 1); // not a time: no window
    d.q.picture(pictureJob('C', { gen: 1, job: 1 }));
    expect(d.starts).toEqual(['C']);
  });

  it('an armed delivery held in a window is closed at once when cancelled, delivered at once when reranked live', () => {
    const b = bare();
    b.q.watch(1, 100_000, SLICE_CAP_MS);
    b.q.picture(pictureJob('A', { gen: 1, job: 1 }));
    b.q.picture(pictureJob('B', { gen: 1, job: 2 }));
    b.q.admit(100, 100, 1); // [0, 200)
    b.settle('A');
    expect(b.q.heldCount()).toBe(1);
    expect(b.out.filter((m) => m.t === 'picture')).toEqual([]);
    b.q.rerank([{ key: 'A', job: 1, rank: RANK_LIVE_PICTURE, role: 'live', go: 1 }]);
    expect(b.out.filter((m) => m.t === 'picture').map((m) => m.t === 'picture' && m.key)).toEqual(['A']);
    expect(b.q.heldCount()).toBe(0);
    // O84: delivered with the role it has now (reranked live), carried on the content to the render worker.
    expect(b.delivered).toEqual([['A', 'live']]);
    // An armed picture outside any window is delivered armed-role.
    const c = bare();
    c.q.watch(1, 100_000, SLICE_CAP_MS);
    c.q.picture(pictureJob('C', { gen: 1, job: 1 }));
    c.settle('C');
    expect(c.delivered).toEqual([['C', 'armed']]);
  });

  it('pump is never re-entered: a host that settles at once cannot start an R2 past a waiting live job', () => {
    const b = bare({ syncDecode: true });
    b.q.watch(1, 100_000, SLICE_CAP_MS);
    b.q.picture(pictureJob('armed1', { gen: 1, job: 1 }));
    b.q.picture(pictureJob('armed2', { gen: 1, job: 2 }));
    expect(b.starts).toEqual(['armed1', 'armed2']);
    const c = bare({ syncDecode: true });
    c.q.watch(1, 100_000, SLICE_CAP_MS);
    c.q.fallback(fallbackJob('fb'), 'live', { fallbackFor: 'p', rank: 0, gen: 1, job: 1, go: 1 });
    c.q.picture(pictureJob('armed', { gen: 1, job: 2 }));
    expect(c.starts).toEqual(['fb', 'armed']);
  });

  it("a stand-in: an 'si:' key only; a slide with no text reports empty and sends nothing; a cancelled one never reports", () => {
    const b = bare();
    b.q.watch(1, 100_000, SLICE_CAP_MS);
    const bad = standInSend('F', { gen: 1, job: 1 });
    b.q.standIn(bad.job, { ...bad.meta, key: 'F' });
    expect(b.starts).toEqual([]);
    const e = standInSend('empty1', { gen: 1, job: 2 });
    b.q.standIn(e.job, e.meta);
    expect(b.out.filter((m) => m.t === 'standIn')).toMatchObject([
      { key: 'si:empty1', outcome: 'empty', job: 2 },
    ]);
    const c = new RealAssetSide({ durationOf: () => 30 });
    c.send({ t: 'watch', gen: 1, beatMs: 100_000, sliceMs: SLICE_CAP_MS });
    c.send(standInSend('G', { gen: 1, job: 3 }));
    c.advance(10);
    c.send({ t: 'cancel', keys: ['si:G'] });
    c.advance(100);
    const out = c.take();
    expect(out.filter((m) => m.t === 'standIn')).toEqual([]);
    expect(
      out.filter((m) => m.t === 'span').map((m) => m.t === 'span' && [m.phase, m.cancelled ?? false]),
    ).toEqual([
      ['start', false],
      ['end', true],
    ]);
    expect(c.delivered).toEqual([]);
  });
});

describe('B2 composite pictures (PictureJob.draw, ADR 0018)', () => {
  const composite = (key: string, o: Parameters<typeof pictureJob>[1] = {}) =>
    pictureJob(key, { ...o, draw: fallbackJob(key) });

  it('takes the picture slot and rank, draws on the thread in slices, and is reported delivered with its draw times', () => {
    const a = new RealAssetSide({ durationOf: (k) => (k === 'C' ? 60 : 20) });
    a.send({ t: 'watch', gen: 0, beatMs: 1000, sliceMs: SLICE_CAP_MS });
    a.send({ t: 'picture', job: composite('C', { rank: RANK_LIVE_PICTURE, role: 'live' }) });
    a.send({ t: 'picture', job: pictureJob('next', { rank: RANK_NEXT_PICTURE }) });
    a.advance(1);
    expect(starts(a.take())).toEqual(['C']);
    expect(a.queue.queued()).toEqual(['next']);
    expect(a.decodes).toEqual([]);
    a.advance(100);
    const out = a.take();
    expect(out.find((m) => m.t === 'picture' && m.key === 'C')).toMatchObject({
      outcome: 'delivered',
      decodeStartAt: expect.any(Number),
      decodeEndAt: expect.any(Number),
    });
    expect(a.delivered).toEqual(['C', 'next']);
    expect(a.composites).toEqual(['C']);
  });

  it('a cancel frees the picture slot at once, stops the draw at its next slice and never delivers late (Q151)', () => {
    const a = new RealAssetSide({ durationOf: (k) => (k === 'C' ? 200 : 20) });
    a.send({ t: 'watch', gen: 0, beatMs: 1000, sliceMs: SLICE_CAP_MS });
    a.send({ t: 'picture', job: composite('C', { rank: RANK_LIVE_PICTURE, role: 'live' }) });
    a.advance(30);
    a.send({ t: 'cancel', keys: ['C'] });
    a.send({ t: 'picture', job: pictureJob('P2', { rank: RANK_LIVE_PICTURE, role: 'live' }) });
    a.advance(0);
    expect(a.queue.inFlight()).toContain('P2');
    a.advance(300);
    const out = a.take();
    expect(out.filter((m) => m.t === 'picture').map((m) => m.key)).toEqual(['P2']);
    expect(a.delivered).toEqual(['P2']);
    // the draw stopped within a slice of the cancel, well inside a quarter second
    const end = out.find((m) => m.t === 'span' && m.phase === 'end' && m.key === 'C');
    expect(end).toMatchObject({ cancelled: true });
    expect(end && end.t === 'span' ? end.at : Number.POSITIVE_INFINITY).toBeLessThanOrEqual(
      30 + SLICE_CAP_MS,
    );
  });

  it('a failed composite is reported on its picture report only', () => {
    const a = new RealAssetSide({ failOf: (k) => (k === 'C' ? 'draw failed' : undefined) });
    a.send({ t: 'picture', job: composite('C', { rank: RANK_LIVE_PICTURE, role: 'live' }) });
    a.advance(100);
    const out = a.take();
    expect(out.filter((m) => m.t === 'picture')).toMatchObject([
      { key: 'C', outcome: 'error', error: 'draw failed' },
    ]);
    expect(out.filter((m) => m.t === 'done')).toEqual([]);
    expect(a.delivered).toEqual([]);
  });

  it('an armed composite settled inside an admit window waits for its end; cancelled meanwhile, it is dropped', () => {
    const a = new RealAssetSide({ durationOf: () => 20 });
    a.send({ t: 'watch', gen: 0, beatMs: 1000, sliceMs: SLICE_CAP_MS });
    a.send({ t: 'picture', job: composite('C', { rank: RANK_NEXT_PICTURE, role: 'armed' }) });
    a.advance(10);
    a.send({ t: 'admit', goAt: a.now() + 20, windowMs: 100, go: 0 });
    a.advance(40);
    expect(a.delivered).toEqual([]);
    expect(a.queue.heldCount()).toBe(1);
    a.send({ t: 'cancel', keys: ['C'] });
    a.advance(200);
    expect(a.delivered).toEqual([]);
    expect(a.dropped).toBe(1);
  });
});
