import { describe, expect, it } from 'vitest';
import {
  Cancelled,
  type LaneJob,
  Lanes,
  type LanesOptions,
  MAX_LEFT_BEHIND,
  RANK,
  type Steps,
  laneOf,
} from './lanes.ts';

/*
 * The raster lanes with fakes (design/27 §7.5): a task poster whose tasks run only when the test says, a
 * clock the test moves, and jobs whose slices log what ran. A slice's "work" advances the clock.
 */

function harness(opts: Pick<LanesOptions, 'pools' | 'onProgress'> = {}) {
  let clock = 0;
  const tasks: (() => void)[] = [];
  const errors: unknown[] = [];
  const lanes = new Lanes({
    post: (fn) => tasks.push(fn),
    now: () => clock,
    onError: (err) => errors.push(err),
    ...opts,
  });
  /** Let every microtask run (job continuations) without running a posted task. */
  const settle = () => new Promise<void>((r) => setImmediate(r));
  /** Run one posted task (one turn), then its continuations. */
  async function step(): Promise<boolean> {
    await settle();
    const t = tasks.shift();
    if (!t) return false;
    t();
    await settle();
    return true;
  }
  async function drain(): Promise<void> {
    while (await step());
  }
  const log: string[] = [];
  /** A job of `slices` slices of `ms` each; `between` runs between two slices (an await, a decode). */
  function job(
    key: string,
    o: { chain?: string; rank?: number; slices?: number; ms?: number; gate?: Promise<unknown> } = {},
    between?: (i: number, s: Steps) => Promise<void>,
  ): LaneJob & { steps?: Steps; finished?: boolean; unwound?: boolean } {
    const j: LaneJob & { steps?: Steps; finished?: boolean; unwound?: boolean } = {
      key,
      chain: o.chain ?? key,
      rank: o.rank ?? RANK.armed,
      gate: o.gate,
      async run(s) {
        j.steps = s;
        try {
          for (let i = 0; i < (o.slices ?? 1); i++) {
            if (i > 0 && between) await between(i, s);
            await s.slice(() => {
              log.push(`${key}${i}`);
              clock += o.ms ?? 10;
            });
          }
          j.finished = true;
        } finally {
          j.unwound = true;
        }
      },
    };
    return j;
  }
  return { lanes, step, drain, settle, log, job, errors, tick: (ms: number) => (clock += ms), tasks };
}

describe('raster lanes: order', () => {
  it('runs the most urgent waiting slice first: props, live, armed, bulk', async () => {
    const h = harness();
    h.lanes.push(h.job('bulk', { rank: RANK.bulk }));
    h.lanes.push(h.job('armed', { rank: RANK.armed }));
    h.lanes.push(h.job('live', { rank: RANK.live }));
    h.lanes.push(h.job('props', { rank: RANK.props }));
    await h.drain();
    expect(h.log).toEqual(['props0', 'live0', 'armed0', 'bulk0']);
    expect(laneOf(RANK.props)).toBe('interactive');
    expect(laneOf(RANK.armed)).toBe('interactive');
    expect(laneOf(RANK.bulk)).toBe('bulk');
  });

  it('runs a late job (late units, a refresh) below the live and armed cues and above bulk work', async () => {
    const h = harness();
    // A late job of two slices: a GO's live job and an arm that arrive meanwhile go ahead of its second slice,
    // and the bulk job (warm-up) waits until it is done.
    h.lanes.push(h.job('late', { chain: 'late', rank: RANK.late, slices: 2 }));
    h.lanes.push(h.job('bulk', { chain: 'warm', rank: RANK.bulk }));
    await h.step();
    expect(h.log).toEqual(['late0']);
    h.lanes.push(h.job('armed', { chain: 'slide', rank: RANK.armed }));
    h.lanes.push(h.job('live', { chain: 'bg', rank: RANK.live }));
    await h.drain();
    expect(h.log).toEqual(['late0', 'live0', 'armed0', 'late1', 'bulk0']);
    expect(RANK.armed).toBeLessThan(RANK.late);
    expect(RANK.late).toBeLessThan(RANK.bulk);
    expect(laneOf(RANK.late)).toBe('interactive');
  });

  it('runs the jobs of one chain one at a time, queued in rank then arrival order', async () => {
    const h = harness();
    h.lanes.push(h.job('a1', { chain: 'slide', rank: RANK.armed, slices: 2 }));
    h.lanes.push(h.job('a2', { chain: 'slide', rank: RANK.armed }));
    h.lanes.push(h.job('l1', { chain: 'slide', rank: RANK.live }));
    await h.drain();
    // a1 had started: it finishes first; then the live job overtakes the armed one queued before it.
    expect(h.log).toEqual(['a10', 'a11', 'l10', 'a20']);
  });

  it('names the jobs a job of a rank pushed now would start after: the running one and the queued of no greater rank', async () => {
    const h = harness();
    h.lanes.push(h.job('a1', { chain: 'slide', rank: RANK.armed, slices: 2 }));
    h.lanes.push(h.job('p1', { chain: 'slide', rank: RANK.props }));
    h.lanes.push(h.job('a2', { chain: 'slide', rank: RANK.armed }));
    await h.step();
    expect(h.lanes.keys()).toEqual({ slide: ['a1', 'p1', 'a2'] });
    // A live job waits behind the running arm and the props job, not behind the arm queued after them.
    expect(h.lanes.ahead('slide', RANK.live)).toEqual(['a1', 'p1']);
    expect(h.lanes.ahead('slide', RANK.armed)).toEqual(['a1', 'p1', 'a2']);
    expect(h.lanes.ahead('other', RANK.live)).toEqual([]);
    await h.drain();
    expect(h.lanes.ahead('slide', RANK.live)).toEqual([]);
  });

  it('lets another chain run while a job awaits a decode off this thread', async () => {
    const h = harness();
    let decoded!: () => void;
    const decode = new Promise<void>((r) => (decoded = r));
    const slide = h.job('slide', { chain: 'slide', rank: RANK.armed, slices: 2 }, () => decode);
    h.lanes.push(slide);
    await h.step();
    h.lanes.push(h.job('bg', { chain: 'bg', rank: RANK.armed }));
    await h.drain();
    expect(h.log).toEqual(['slide0', 'bg0']);
    decoded();
    await h.drain();
    expect(h.log).toEqual(['slide0', 'bg0', 'slide1']);
    expect(slide.finished).toBe(true);
  });
});

describe('raster lanes: a job’s rank in its steps (review live-1)', () => {
  it('steps.rank is the job’s rank, so work it sends elsewhere (the prepare worker) keeps it', async () => {
    const h = harness();
    const live = h.job('live', { rank: RANK.live });
    const late = h.job('late', { rank: RANK.late });
    h.lanes.push(live);
    h.lanes.push(late);
    await h.drain();
    expect(live.steps?.rank).toBe(RANK.live);
    expect(late.steps?.rank).toBe(RANK.late);
  });
});

describe('raster lanes: preemption', () => {
  it('a props job that arrives during a heavy slide runs before the slide’s next slice', async () => {
    const h = harness();
    // A slide prepared in four 30 ms bands, then drawn.
    h.lanes.push(h.job('slide', { chain: 'slide', rank: RANK.armed, slices: 5, ms: 30 }));
    await h.step(); // band 0 runs
    // A props job arrives (as a message, in its own task) while the slide waits for its next turn.
    h.lanes.push(h.job('props', { chain: 'props', rank: RANK.props, ms: 2 }));
    await h.drain();
    expect(h.log).toEqual(['slide0', 'props0', 'slide1', 'slide2', 'slide3', 'slide4']);
  });

  it('bulk work yields to every interactive slice that waits, and runs when nothing else does', async () => {
    const h = harness();
    const warm = h.job('warm', { chain: 'warm', rank: RANK.bulk, slices: 3 });
    h.lanes.push(warm);
    await h.step();
    h.lanes.push(h.job('armed', { chain: 'slide', rank: RANK.armed, slices: 2 }));
    h.lanes.push(h.job('props', { chain: 'props', rank: RANK.props }));
    await h.drain();
    expect(h.log).toEqual(['warm0', 'props0', 'armed0', 'armed1', 'warm1', 'warm2']);
    expect(warm.finished).toBe(true);
  });

  it('bulk work starts only once nothing interactive is queued or running', async () => {
    const h = harness();
    let decoded!: () => void;
    const decode = new Promise<void>((r) => (decoded = r));
    const armed = h.job('armed', { chain: 'slide', rank: RANK.armed, slices: 2 }, () => decode);
    const warm = h.job('warm', { chain: 'warm', rank: RANK.bulk });
    h.lanes.push(armed);
    h.lanes.push(warm);
    await h.drain();
    // The armed job awaits its decode: the warm job has not even started (no read, no decode of its own).
    expect(h.log).toEqual(['armed0']);
    expect(warm.steps).toBeUndefined();
    decoded();
    await h.drain();
    expect(h.log).toEqual(['armed0', 'armed1', 'warm0']);
  });

  it('a slice that runs is never interrupted: the most urgent job waits for it to end', async () => {
    const h = harness();
    const props = h.job('props', { chain: 'props', rank: RANK.props });
    const slide: LaneJob = {
      key: 'slide',
      chain: 'slide',
      rank: RANK.armed,
      async run(s) {
        await s.slice(() => {
          // A props job is queued from inside the slice (as if its message had arrived meanwhile).
          h.lanes.push(props);
          h.log.push('slide-start');
          h.log.push('slide-end');
        });
      },
    };
    h.lanes.push(slide);
    await h.drain();
    expect(h.log).toEqual(['slide-start', 'slide-end', 'props0']);
  });
});

describe('raster lanes: cancellation', () => {
  it('drops a queued job and stops a running one at its next slice, through its finally blocks', async () => {
    const h = harness();
    const running = h.job('old', { chain: 'slide', slices: 3 });
    const queued = h.job('older-queued', { chain: 'slide' });
    const kept = h.job('new', { chain: 'slide' });
    h.lanes.push(running);
    h.lanes.push(queued);
    await h.step();
    expect(h.lanes.keys()).toEqual({ slide: ['old', 'older-queued'] });
    expect(h.lanes.cancel(['old', 'older-queued', 'absent'])).toBe(2);
    h.lanes.push(kept);
    await h.drain();
    expect(h.log).toEqual(['old0', 'new0']);
    expect(running.finished).toBeUndefined();
    expect(running.unwound).toBe(true);
    expect(running.steps!.cancelled).toBe(true);
    expect(queued.steps).toBeUndefined(); // never started
    expect(h.errors).toEqual([]);
    expect(h.lanes.size).toBe(0);
  });

  it('a job cancelled while it awaits a decode finds out at its next check, and a waiter is let go at once', async () => {
    const h = harness();
    let decoded!: () => void;
    const decode = new Promise<void>((r) => (decoded = r));
    const seen: string[] = [];
    const j: LaneJob = {
      key: 'k',
      chain: 'slide',
      rank: RANK.armed,
      async run(s) {
        try {
          await decode;
          s.check();
          seen.push('not reached');
        } catch (err) {
          seen.push(err instanceof Cancelled ? 'cancelled' : 'other');
          throw err;
        }
      },
    };
    h.lanes.push(j);
    await h.settle();
    h.lanes.cancel(['k']);
    decoded();
    await h.drain();
    expect(seen).toEqual(['cancelled']);
    // A job waiting for its turn behind a long slice is rejected without waiting for it.
    const waiting = h.job('w', { chain: 'w2', rank: RANK.armed, slices: 2 });
    h.lanes.push(h.job('busy', { chain: 'busy', rank: RANK.props }));
    h.lanes.push(waiting);
    await h.settle(); // both wait for a turn
    h.lanes.cancel(['w']);
    await h.drain();
    expect(h.log).toEqual(['busy0']);
    expect(waiting.unwound).toBe(true);
    expect(await Promise.race([h.lanes.idle().then(() => 'idle'), h.settle().then(() => 'busy')])).toBe(
      'idle',
    );
  });

  it('reports a job’s own failure once, and goes on with the chain', async () => {
    const h = harness();
    h.lanes.push({
      key: 'bad',
      chain: 'c',
      rank: RANK.armed,
      run: async () => {
        throw new Error('raster failed');
      },
    });
    h.lanes.push(h.job('next', { chain: 'c' }));
    await h.drain();
    expect((h.errors[0] as Error).message).toBe('raster failed');
    expect(h.log).toEqual(['next0']);
  });
});

describe('raster lanes: fonts and timing', () => {
  it('starts a job only once the fonts sent before it are loaded; earlier jobs do not wait', async () => {
    const h = harness();
    let loaded!: () => void;
    const fonts = new Promise<void>((r) => (loaded = r));
    h.lanes.push(h.job('before', { chain: 'a' }));
    h.lanes.push(h.job('after', { chain: 'b', gate: fonts }));
    await h.drain();
    expect(h.log).toEqual(['before0']);
    loaded();
    await h.drain();
    expect(h.log).toEqual(['before0', 'after0']);
    // A failed font load does not hold text back forever.
    h.lanes.push(h.job('failed-fonts', { chain: 'c', gate: Promise.reject(new Error('font')) }));
    await h.drain();
    expect(h.log.at(-1)).toBe('failed-fonts0');
  });

  it('times the wait (queue, turns) and the slices of each job by lane', async () => {
    const h = harness();
    const slide = h.job('slide', { chain: 'slide', rank: RANK.armed, slices: 2, ms: 30 });
    const props = h.job('props', { chain: 'props', rank: RANK.props, ms: 4 });
    h.lanes.push(slide);
    await h.step(); // slide0 runs 30 ms
    h.lanes.push(props);
    await h.drain();
    expect(props.steps!.timing()).toEqual({
      lane: 'interactive',
      waitMs: 0,
      busyMs: 4,
      slices: 1,
      longestMs: 4,
      longestLabel: '',
      overCap: 0,
    });
    // The slide waited 4 ms for its second turn, behind the props slice.
    expect(slide.steps!.timing()).toEqual({
      lane: 'interactive',
      waitMs: 4,
      busyMs: 60,
      slices: 2,
      longestMs: 30,
      longestLabel: '',
      overCap: 0,
    });
    const warm = h.job('warm', { chain: 'warm', rank: RANK.bulk, ms: 5 });
    h.lanes.push(h.job('busy', { chain: 'other', rank: RANK.live, ms: 20 }));
    h.lanes.push(warm);
    await h.drain();
    expect(warm.steps!.timing()).toMatchObject({ lane: 'bulk', waitMs: 20, busyMs: 5 });
  });

  it('counts the running slice in a timing read inside it (a result reported from its last slice)', async () => {
    const h = harness();
    let inside: ReturnType<Steps['timing']> | undefined;
    h.lanes.push({
      key: 'slide',
      chain: 'slide',
      rank: RANK.live,
      async run(s) {
        await s.slice(() => h.tick(3)); // a picture band
        await s.slice(() => {
          h.tick(12); // the draw, then the result is sent
          inside = s.timing();
        });
      },
    });
    await h.drain();
    expect(inside).toMatchObject({ busyMs: 15, slices: 2, longestMs: 12 });
  });
});

describe('raster lanes: decodes across chains', () => {
  /** A decode that settles when the test says. */
  function pending() {
    let done!: () => void;
    const p = new Promise<void>((r) => (done = r));
    return { p, done };
  }

  it('runs at most two whole-file decodes at once, the most urgent job first', async () => {
    const h = harness();
    const d = [pending(), pending(), pending()];
    const started: string[] = [];
    const decoding = (k: string, i: number) => (_: number, s: Steps) =>
      s.decode(async () => {
        started.push(k);
        await d[i]!.p;
      });
    h.lanes.push(h.job('bg', { chain: 'bg', rank: RANK.armed, slices: 2 }, decoding('bg', 0)));
    h.lanes.push(h.job('slide', { chain: 'slide', rank: RANK.armed, slices: 2 }, decoding('slide', 1)));
    h.lanes.push(h.job('live', { chain: 'media', rank: RANK.live, slices: 2 }, decoding('live', 2)));
    await h.drain();
    // The live job (most urgent) and then bg got the two permits; the slide waits for one.
    expect(started).toEqual(['live', 'bg']);
    d[0]!.done();
    await h.drain();
    expect(started).toEqual(['live', 'bg', 'slide']);
    d[1]!.done();
    d[2]!.done();
    await h.drain();
    expect(h.lanes.peakDecodes).toBe(2);
    expect(h.lanes.size).toBe(0);
  });

  it('pauses a running warm job at its next decode while interactive work runs (never decodes beside it)', async () => {
    const h = harness();
    const slideDecode = pending();
    const started: string[] = [];
    // A warm job that started while nothing else ran: two decodes, a slice between.
    const warm = h.job('warm', { chain: 'warm', rank: RANK.bulk, slices: 3 }, (_, s) =>
      s.decode(async () => {
        started.push('warm');
      }),
    );
    h.lanes.push(warm);
    await h.step();
    expect(h.log).toEqual(['warm0']);
    // Its first decode had started before the GO.
    expect(started).toEqual(['warm']);
    // A GO: the slide job arrives and decodes; the warm job's next decode waits until it is done.
    h.lanes.push(
      h.job('slide', { chain: 'slide', rank: RANK.live, slices: 2 }, (_, s) =>
        s.decode(async () => {
          started.push('slide');
          await slideDecode.p;
        }),
      ),
    );
    await h.drain();
    expect(started).toEqual(['warm', 'slide']);
    expect(h.log).toEqual(['warm0', 'slide0', 'warm1']);
    slideDecode.done();
    await h.drain();
    expect(started).toEqual(['warm', 'slide', 'warm']);
    expect(warm.finished).toBe(true);
    expect(h.lanes.peakDecodes).toBe(1);
  });

  it('a job cancelled while it waits for a decode unwinds without decoding', async () => {
    const h = harness();
    const hold = pending();
    const started: string[] = [];
    const dec = (k: string, wait?: Promise<void>) => (_: number, s: Steps) =>
      s.decode(async () => {
        started.push(k);
        await wait;
      });
    h.lanes.push(h.job('a', { chain: 'a', slices: 2 }, dec('a', hold.p)));
    h.lanes.push(h.job('b', { chain: 'b', slices: 2 }, dec('b', hold.p)));
    const c = h.job('c', { chain: 'c', slices: 2 }, dec('c'));
    h.lanes.push(c);
    await h.drain();
    expect(started).toEqual(['a', 'b']);
    h.lanes.cancel(['c']);
    await h.drain();
    expect(c.unwound).toBe(true);
    expect(c.finished).toBeUndefined();
    hold.done();
    await h.drain();
    expect(started).toEqual(['a', 'b']);
    expect(h.lanes.size).toBe(0);
  });
});

describe('raster lanes: named decode pools (B1, design/29 §1.6)', () => {
  function pending() {
    let done!: () => void;
    const p = new Promise<void>((r) => (done = r));
    return { p, done };
  }

  it("a picture decode never waits for the general pool's photo decodes, and a photo decode never waits for a picture's", async () => {
    const h = harness({ pools: { picture: 1 } });
    const photos = [pending(), pending()];
    const pic = pending();
    const started: string[] = [];
    const dec = (k: string, wait: Promise<void>) => (_: number, s: Steps) =>
      s.decode(async () => {
        started.push(k);
        await wait;
      });
    // Two photo decodes fill the general pool (2 permits) ...
    h.lanes.push(
      h.job('photo1', { chain: 'layer 1', rank: RANK.live, slices: 2 }, dec('photo1', photos[0]!.p)),
    );
    h.lanes.push(
      h.job('photo2', { chain: 'layer 2', rank: RANK.live, slices: 2 }, dec('photo2', photos[1]!.p)),
    );
    // ... and a picture, less urgent, still decodes at once in its own pool.
    h.lanes.push({
      ...h.job('pic', { chain: 'picture', rank: RANK.armed, slices: 2 }, dec('pic', pic.p)),
      decodePool: 'picture',
    });
    await h.drain();
    expect(started).toEqual(['photo1', 'photo2', 'pic']);
    expect(h.lanes.decodingIn('general')).toBe(2);
    expect(h.lanes.decodingIn('picture')).toBe(1);
    // A third photo waits for a general permit, not for the picture; a second picture waits for the picture's.
    h.lanes.push(
      h.job('photo3', { chain: 'layer 3', rank: RANK.live, slices: 2 }, dec('photo3', Promise.resolve())),
    );
    h.lanes.push({
      ...h.job('pic2', { chain: 'picture2', rank: RANK.live, slices: 2 }, dec('pic2', Promise.resolve())),
      decodePool: 'picture',
    });
    await h.drain();
    expect(started).toEqual(['photo1', 'photo2', 'pic']);
    photos[0]!.done();
    await h.drain();
    expect(started).toEqual(['photo1', 'photo2', 'pic', 'photo3']);
    pic.done();
    await h.drain();
    expect(started).toEqual(['photo1', 'photo2', 'pic', 'photo3', 'pic2']);
    photos[1]!.done();
    await h.drain();
    expect(h.lanes.peakDecodes).toBe(2);
    expect(h.lanes.peakOf('picture')).toBe(1);
    expect(h.lanes.size).toBe(0);
  });

  it("a pool this lanes does not have is the general pool's", async () => {
    const h = harness();
    const hold = pending();
    const started: string[] = [];
    const dec = (k: string) => (_: number, s: Steps) =>
      s.decode(async () => {
        started.push(k);
        await hold.p;
      });
    for (const k of ['a', 'b', 'c'])
      h.lanes.push({ ...h.job(k, { chain: k, slices: 2 }, dec(k)), decodePool: 'picture' });
    await h.drain();
    expect(started).toEqual(['a', 'b']);
    hold.done();
    await h.drain();
    expect(started).toEqual(['a', 'b', 'c']);
  });

  it('started runs once before run; settled once after run settled, or at once for a job dropped before it ran', async () => {
    const h = harness({ pools: { picture: 1 } });
    const hold = pending();
    const events: string[] = [];
    const mk = (k: string, chain: string, between?: (i: number, s: Steps) => Promise<void>): LaneJob => ({
      ...h.job(k, { chain, slices: 2 }, between),
      started: () => events.push(`start ${k}`),
      settled: (r) => events.push(`end ${k} ran=${r.ran} cancelled=${r.cancelled}`),
    });
    h.lanes.push(
      mk('a', 'x', (_, s) =>
        s.decode(async () => {
          events.push('decode a');
          await hold.p;
          events.push('decoded a');
        }),
      ),
    );
    h.lanes.push(mk('b', 'x'));
    await h.drain();
    expect(events).toEqual(['start a', 'decode a']);
    // b, queued, is dropped: settled at once. a, decoding, is cancelled: settled only once its decode settled.
    h.lanes.cancel(['a', 'b']);
    expect(events).toEqual(['start a', 'decode a', 'end b ran=false cancelled=true']);
    hold.done();
    await h.drain();
    expect(events).toEqual([
      'start a',
      'decode a',
      'end b ran=false cancelled=true',
      'decoded a',
      'end a ran=true cancelled=true',
    ]);
  });

  describe('freeOnCancel (Q151: a cancelled picture holds nothing up)', () => {
    /** Picture jobs of one chain whose decodes settle when the test says. */
    function pictures() {
      const h = harness({ pools: { picture: 1 } });
      const events: string[] = [];
      const holds = new Map<string, () => void>();
      const push = (k: string, o: Partial<LaneJob> = {}) =>
        h.lanes.push({
          key: k,
          chain: 'picture',
          rank: RANK.live,
          decodePool: 'picture',
          freeOnCancel: true,
          started: () => events.push(`start ${k}`),
          settled: (r) => events.push(`end ${k} ran=${r.ran} cancelled=${r.cancelled}`),
          run: async (s) => {
            await s.decode(() => {
              events.push(`decode ${k}`);
              return new Promise<void>((r) => holds.set(k, r));
            });
          },
          ...o,
        });
      /** What happened since the last call. */
      const since = async () => {
        await h.drain();
        return events.splice(0);
      };
      return { h, push, since, open: (k: string) => holds.get(k)!() };
    }

    it('the next job of its chain starts and decodes at once; the cancelled one is settled only when its decode is', async () => {
      const t = pictures();
      t.push('a');
      t.push('b');
      expect(await t.since()).toEqual(['start a', 'decode a']);
      t.h.lanes.cancel(['a']);
      expect(await t.since(), 'b waits for neither the chain nor the permit').toEqual([
        'start b',
        'decode b',
      ]);
      expect(t.h.lanes.size, 'a still counts until it settles').toBe(2);
      // a's late end gives nothing back a second time: c waits for b, in the chain and for the one permit.
      t.push('c');
      t.push('d', { chain: 'other' });
      t.open('a');
      expect(await t.since()).toEqual(['start d', 'end a ran=true cancelled=true']);
      expect(t.h.lanes.decodingIn('picture')).toBe(1);
      t.open('b');
      const after = await t.since();
      expect(after).toContain('end b ran=true cancelled=false');
      expect(after.filter((e) => e.startsWith('decode'))).toHaveLength(1);
      expect(t.h.lanes.peakOf('picture')).toBe(1);
      expect(t.h.errors).toEqual([]);
    });

    it('at most MAX_LEFT_BEHIND settle beside the running one: a further cancelled job keeps its chain until one has', async () => {
      const t = pictures();
      const n = MAX_LEFT_BEHIND + 1;
      for (let i = 0; i < n; i++) {
        t.push(`p${i}`);
        expect(await t.since()).toEqual([`start p${i}`, `decode p${i}`]);
        t.h.lanes.cancel([`p${i}`]);
      }
      t.push('last');
      expect(await t.since(), 'the burst does not pile up decodes').toEqual([]);
      t.open('p0');
      expect(await t.since()).toEqual(['end p0 ran=true cancelled=true', 'start last', 'decode last']);
      for (let i = 1; i < n; i++) t.open(`p${i}`);
      t.open('last');
      await t.h.lanes.idle();
      expect(t.h.lanes.size).toBe(0);
      expect(t.h.lanes.decodingIn('picture')).toBe(0);
    });

    it('bulk work still waits for a job left behind, and the same key may run again beside it', async () => {
      const t = pictures();
      t.push('a');
      await t.since();
      t.h.lanes.cancel(['a']);
      t.push('warm', { chain: 'warm', rank: RANK.bulk, decodePool: undefined });
      expect(await t.since()).toEqual([]);
      t.push('a');
      expect(await t.since()).toEqual(['start a', 'decode a']);
    });
  });

  it('reports progress after every slice (its duration) and every settled decode, between pieces of work', async () => {
    const progress: string[] = [];
    const h = harness({ onProgress: (k, ms) => progress.push(`${k} ${ms}`) });
    const hold = pending();
    h.lanes.push(
      h.job('a', { slices: 2, ms: 12 }, (_, s) =>
        s.decode(async () => {
          h.tick(30);
          await hold.p;
        }),
      ),
    );
    await h.drain();
    expect(progress).toEqual(['slice 12']);
    hold.done();
    await h.drain();
    expect(progress).toEqual(['slice 12', 'decode 30', 'slice 12']);
  });

  it('progress names the job of each slice and decode, with the slice label', async () => {
    const progress: [string, number, string, string][] = [];
    const h = harness({ onProgress: (k, ms, info) => progress.push([k, ms, info.key, info.label]) });
    h.lanes.push({
      key: 'a',
      chain: 'a',
      rank: RANK.live,
      async run(s) {
        await s.slice(() => h.tick(10), 'prepare');
        await s.decode(async () => h.tick(5));
      },
    });
    h.lanes.push(h.job('b', { chain: 'b', ms: 7 }));
    await h.drain();
    expect(progress).toEqual([
      ['slice', 10, 'a', 'prepare'],
      ['decode', 5, 'a', ''],
      ['slice', 7, 'b', ''],
    ]);
  });
});

describe('raster lanes: slice labels and the slice cap (B1 Q128 a, O1)', () => {
  function pending() {
    let done!: () => void;
    const p = new Promise<void>((r) => (done = r));
    return { p, done };
  }

  it('timing names the longest slice and counts the slices over the cap (over, not at)', async () => {
    const h = harness();
    let t: ReturnType<Steps['timing']> | undefined;
    h.lanes.push({
      key: 'j',
      chain: 'j',
      rank: RANK.live,
      async run(s) {
        await s.slice(() => h.tick(10), 'a');
        await s.slice(() => h.tick(70), 'draw');
        await s.slice(() => h.tick(51), 'prep');
        await s.slice(() => h.tick(50), 'edge');
        t = s.timing();
      },
    });
    await h.drain();
    expect(t).toMatchObject({ longestMs: 70, longestLabel: 'draw', overCap: 2 });
  });

  it('a timing read inside the longest slice names it', async () => {
    const h = harness();
    let inside: ReturnType<Steps['timing']> | undefined;
    h.lanes.push({
      key: 'j',
      chain: 'j',
      rank: RANK.live,
      async run(s) {
        await s.slice(() => h.tick(10), 'a');
        await s.slice(() => {
          h.tick(70);
          inside = s.timing();
        }, 'draw');
      },
    });
    await h.drain();
    expect(inside).toMatchObject({ longestMs: 70, longestLabel: 'draw', overCap: 1 });
  });

  it('a slice that throws is still timed and labelled', async () => {
    const h = harness();
    const progress: string[] = [];
    const h2 = harness({ onProgress: (_k, ms, info) => progress.push(`${info.label} ${ms}`) });
    let t: ReturnType<Steps['timing']> | undefined;
    h2.lanes.push({
      key: 'j',
      chain: 'j',
      rank: RANK.live,
      async run(s) {
        await s
          .slice(() => {
            h2.tick(60);
            throw new Error('boom');
          }, 'bad')
          .catch(() => undefined);
        t = s.timing();
      },
    });
    await h2.drain();
    expect(progress).toEqual(['bad 60']);
    expect(t).toMatchObject({ longestLabel: 'bad', overCap: 1 });
    expect(h.tasks).toEqual([]);
  });

  it('cancel calls onCancel once for a queued and for a running job; a throwing hook does not stop the cancel', async () => {
    const h = harness();
    const calls: string[] = [];
    const hold = pending();
    h.lanes.push({
      key: 'run',
      chain: 'c',
      rank: RANK.live,
      onCancel: () => {
        calls.push('run');
        throw new Error('hook');
      },
      async run(s) {
        await s.decode(() => hold.p);
      },
    });
    h.lanes.push({
      key: 'queued',
      chain: 'c',
      rank: RANK.live,
      onCancel: () => calls.push('queued'),
      run: async () => {},
    });
    await h.drain();
    expect(h.lanes.cancel(['run', 'queued'])).toBe(2);
    expect(h.lanes.cancel(['run', 'queued'])).toBe(0);
    expect(calls.sort()).toEqual(['queued', 'run']);
    expect(h.errors).toHaveLength(1);
    hold.done();
    await h.drain();
  });
});
