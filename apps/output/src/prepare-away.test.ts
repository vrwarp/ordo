import { describe, expect, it, vi } from 'vitest';
import type { PictureTarget } from '@ordo/renderer';
import {
  AwayClient,
  checkTarget,
  type FromPrepare,
  isLargeTarget,
  PREPARE_AWAY_MIN_PX,
  PREPARE_AWAY_TIMEOUT_MS,
  PREPARE_QUEUE_MAX,
  PrepareServer,
  type PrepareServerDeps,
  type ToPrepare,
} from './prepare-away.ts';
import { RANK } from './lanes.ts';

/*
 * Track H (H2-2, H2-5, H2-6): the prepare worker's request handling (PrepareServer: validation, a queue of at most
 * PREPARE_QUEUE_MAX, one at a time, cancel between bands) and the asset worker's client (AwayClient: replies matched
 * by id and size, a late or stray bitmap closed, a timeout falls back), with mocked bitmaps.
 */

const T = (w: number, h: number, extra: Partial<PictureTarget> = {}): PictureTarget => ({
  x: 0,
  y: 0,
  w,
  h,
  fit: 'cover',
  bx: 0,
  by: 0,
  bw: w,
  bh: h,
  key: `${w}x${h}`,
  ...extra,
});
const BIG = T(3840, 2160);

class Bmp {
  closed = false;
  width: number;
  height: number;
  constructor(w: number, h: number) {
    this.width = w;
    this.height = h;
  }
  close(): void {
    this.closed = true;
  }
}
const blob = (size = 1000) => ({ size, slice: () => blob(0), type: 'image/png' }) as unknown as Blob;

describe('which targets go away', () => {
  it('a 3840 x 2160 target with no mask, rotation or effects; not a 1920 one, a masked, turned or extended one', () => {
    expect(PREPARE_AWAY_MIN_PX).toBe(4 * 1024 * 1024);
    expect(isLargeTarget(BIG)).toBe(true);
    expect(isLargeTarget(T(1920, 1080))).toBe(false);
    expect(isLargeTarget(T(2048, 2048))).toBe(true);
    expect(isLargeTarget(T(2048, 2047))).toBe(false);
    expect(isLargeTarget(T(3840, 2160, { rotation: 10 }))).toBe(false);
    expect(
      isLargeTarget(T(3840, 2160, { shape: { w: 1, h: 1, flipH: true } as PictureTarget['shape'] })),
    ).toBe(false);
    expect(isLargeTarget(T(3840, 2160, { ext: { shadow: 1 } }))).toBe(false);
  });

  it('checkTarget: finite whole sizes within the output and the cue budget, no mask, rotation or effects', () => {
    const out = { w: 3840, h: 2160 };
    expect(checkTarget(BIG, out)).toEqual(BIG);
    for (const bad of [
      T(3841, 2160),
      T(3840, 2161),
      T(0, 2160),
      T(Number.NaN, 2160),
      T(3840.5, 2160),
      T(3840, 2160, { x: Number.POSITIVE_INFINITY }),
      T(3840, 2160, { bw: Number.NaN }),
      T(3840, 2160, { rotation: 5 }),
      T(3840, 2160, { ext: {} }),
      { ...BIG, key: 7 },
      { ...BIG, fit: 'sideways' },
      null,
      'target',
    ])
      expect(typeof checkTarget(bad, out), JSON.stringify(bad)).toBe('string');
    expect(typeof checkTarget(T(8000, 8000), { w: 8000, h: 8000 })).toBe('string'); // 256 MB > the cue budget
  });
});

/** A server over mocked decode and bands: each request runs `bands` bands, one per turn. */
function server(bands = 3) {
  const posted: { m: FromPrepare; transfer?: Transferable[] }[] = [];
  const made: Bmp[] = [];
  const srcs: Bmp[] = [];
  let turns: (() => void)[] = [];
  const order: string[] = [];
  const deps: PrepareServerDeps<Bmp> = {
    async decode(_b, t) {
      const s = new Bmp(1920, 1080);
      srcs.push(s);
      order.push(`decode ${t.key}`);
      return s;
    },
    *steps(_src, t) {
      for (let i = 1; i < bands; i++) {
        order.push(`band ${t.key} ${i}`);
        yield;
      }
      const b = new Bmp(t.w, t.h);
      made.push(b);
      return b;
    },
    turn: () => new Promise<void>((r) => turns.push(r)),
    post: (m, transfer) => posted.push({ m, ...(transfer ? { transfer } : {}) }),
  };
  const s = new PrepareServer(deps);
  const flush = async () => {
    for (let i = 0; i < 50; i++) {
      await Promise.resolve();
      const t = turns;
      turns = [];
      for (const r of t) r();
    }
  };
  return { s, posted, made, srcs, flush, order };
}
const req = (id: number, t: PictureTarget = BIG, b: Blob = blob(), rank?: number): ToPrepare => ({
  t: 'prepare',
  id,
  blob: b,
  target: t,
  ...(rank === undefined ? {} : { rank }),
});

describe('the prepare worker (PrepareServer)', () => {
  it('prepares a valid request in bands and transfers the bitmap; the decode is closed', async () => {
    const { s, posted, made, srcs, flush } = server();
    s.onMessage({ t: 'size', w: 3840, h: 2160 });
    s.onMessage(req(1));
    await flush();
    expect(posted).toHaveLength(1);
    expect(posted[0]!.m).toMatchObject({ t: 'prepared', id: 1, ok: true });
    expect(posted[0]!.transfer).toEqual([made[0]]);
    expect(srcs[0]!.closed).toBe(true);
  });

  it('refuses before the output size is known, and any invalid id, blob or target (ok:false, nothing decoded)', async () => {
    const { s, posted, srcs, flush } = server();
    s.onMessage(req(1));
    s.onMessage({ t: 'size', w: 3840, h: 2160 });
    s.onMessage(req(-1));
    s.onMessage(req(1.5));
    s.onMessage(req(2, T(4000, 2160)));
    s.onMessage(req(3, BIG, blob(0)));
    s.onMessage(req(4, BIG, blob(33 * 1024 * 1024)));
    s.onMessage(req(5, BIG, {} as Blob));
    s.onMessage({ t: 'size', w: Number.NaN, h: 2160 });
    await flush();
    expect(posted.map((p) => [p.m.id, p.m.ok])).toEqual([
      [1, false],
      [-1, false],
      [1.5, false],
      [2, false],
      [3, false],
      [4, false],
      [5, false],
    ]);
    expect(srcs).toHaveLength(0);
  });

  it('a request with an id already queued or running is refused', async () => {
    const { s, posted, flush } = server();
    s.onMessage({ t: 'size', w: 3840, h: 2160 });
    s.onMessage(req(1));
    s.onMessage(req(1));
    await flush();
    expect(posted.map((p) => [p.m.id, p.m.ok])).toEqual([
      [1, false],
      [1, true],
    ]);
  });

  it('one at a time; at most PREPARE_QUEUE_MAX wait; the next is refused busy', async () => {
    const { s, posted, order, flush } = server(2);
    s.onMessage({ t: 'size', w: 3840, h: 2160 });
    for (let id = 1; id <= PREPARE_QUEUE_MAX + 2; id++)
      s.onMessage(req(id, T(3840, 2160, { key: `k${id}` })));
    const busy = posted.filter((p) => !p.m.ok);
    expect(busy.map((p) => p.m.id)).toEqual([PREPARE_QUEUE_MAX + 2]);
    expect(busy[0]!.m).toMatchObject({ why: 'busy' });
    await flush();
    expect(posted.filter((p) => p.m.ok).map((p) => p.m.id)).toEqual([1, 2, 3, 4, 5]);
    // Never two at once: each decode follows the last one's bands.
    expect(order.slice(0, 4)).toEqual(['decode k1', 'band k1 1', 'decode k2', 'band k2 1']);
  });

  it('a cancelled queued request never runs; a running one stops between bands and its bitmap is never made', async () => {
    const { s, posted, made, srcs, order, flush } = server(4);
    s.onMessage({ t: 'size', w: 3840, h: 2160 });
    s.onMessage(req(1, T(3840, 2160, { key: 'a' })));
    s.onMessage(req(2, T(3840, 2160, { key: 'b' })));
    s.onMessage({ t: 'cancel', id: 2 });
    await Promise.resolve();
    await Promise.resolve();
    await Promise.resolve();
    s.onMessage({ t: 'cancel', id: 1 });
    await flush();
    expect(order.some((o) => o.includes(' b'))).toBe(false);
    expect(made).toHaveLength(0);
    expect(srcs.every((x) => x.closed)).toBe(true);
    expect(posted.filter((p) => p.m.ok)).toEqual([]);
  });

  it('live-1: queued requests run in rank order (live, then armed, then late), then in arrival order', async () => {
    const { s, posted, flush } = server(2);
    s.onMessage({ t: 'size', w: 3840, h: 2160 });
    s.onMessage(req(1, T(3840, 2160, { key: 'run' }), blob(), RANK.late));
    s.onMessage(req(2, T(3840, 2160, { key: 'late' }), blob(), RANK.late));
    s.onMessage(req(3, T(3840, 2160, { key: 'armed' }), blob(), RANK.armed));
    s.onMessage(req(4, T(3840, 2160, { key: 'live' }), blob(), RANK.live));
    s.onMessage(req(5, T(3840, 2160, { key: 'armed2' }), blob(), RANK.armed));
    await flush();
    expect(posted.filter((p) => p.m.ok).map((p) => p.m.id)).toEqual([1, 4, 3, 5, 2]);
  });

  it('live-1: every cancelled request is answered (ok:false, cancelled) once the worker is done with it', async () => {
    const { s, posted, flush } = server(4);
    s.onMessage({ t: 'size', w: 3840, h: 2160 });
    s.onMessage(req(1, T(3840, 2160, { key: 'a' })));
    s.onMessage(req(2, T(3840, 2160, { key: 'b' })));
    s.onMessage({ t: 'cancel', id: 2 });
    expect(posted.map((p) => p.m)).toEqual([{ t: 'prepared', id: 2, ok: false, why: 'cancelled' }]);
    await Promise.resolve();
    await Promise.resolve();
    await Promise.resolve();
    s.onMessage({ t: 'cancel', id: 1 });
    expect(posted).toHaveLength(1);
    await flush();
    expect(posted.map((p) => p.m)).toEqual([
      { t: 'prepared', id: 2, ok: false, why: 'cancelled' },
      { t: 'prepared', id: 1, ok: false, why: 'cancelled' },
    ]);
  });

  it('deepen 1: a cancel that lands after the answer, before the worker moves on, is not answered a second time', async () => {
    for (const fail of [false, true]) {
      const { s, posted, flush } = server(2);
      if (fail)
        s.deps.steps = function* () {
          yield;
          throw new Error('band');
        };
      const post = s.deps.post;
      s.deps.post = (m, transfer) => {
        post(m, transfer);
        // The asset worker's cancel crosses the answer on the channel.
        if (m.id === 1 && !(m as { why?: string }).why?.startsWith('cancel'))
          s.onMessage({ t: 'cancel', id: 1 });
      };
      s.onMessage({ t: 'size', w: 3840, h: 2160 });
      s.onMessage(req(1));
      await flush();
      expect(posted.map((p) => [p.m.id, p.m.ok])).toEqual([[1, !fail]]);
    }
  });

  it('a decode or band that throws answers ok:false (the asset thread prepares it), and the queue goes on', async () => {
    const { s, posted, flush } = server();
    const decode = s.deps.decode;
    let calls = 0;
    s.deps.decode = async (b, t) => {
      if (calls++ === 0) throw new Error('corrupt');
      return decode(b, t);
    };
    s.onMessage({ t: 'size', w: 3840, h: 2160 });
    s.onMessage(req(1));
    s.onMessage(req(2));
    await flush();
    expect(posted.map((p) => [p.m.id, p.m.ok, 'why' in p.m ? p.m.why : ''])).toEqual([
      [1, false, 'failed'],
      [2, true, ''],
    ]);
  });
});

/** A client over a recording port, with fake timers. */
function client() {
  const sent: { m: ToPrepare; transfer?: Transferable[] }[] = [];
  const port = {
    postMessage: (m: ToPrepare, transfer?: Transferable[]) =>
      sent.push({ m, ...(transfer ? { transfer } : {}) }),
  };
  const c = new AwayClient<Bmp>(port);
  c.size(3840, 2160);
  return { c, sent };
}

describe('the asset worker’s client (AwayClient)', () => {
  it('sends the blob and target, resolves the bitmap of its size, counts it done', async () => {
    vi.useFakeTimers();
    try {
      const { c, sent } = client();
      const job = c.request(Promise.resolve(blob()), BIG)!;
      await vi.advanceTimersByTimeAsync(0);
      const r = sent.find((s) => s.m.t === 'prepare')!.m as Extract<ToPrepare, { t: 'prepare' }>;
      const b = new Bmp(3840, 2160);
      c.onMessage({ t: 'prepared', id: r.id, ok: true, bitmap: b as unknown as ImageBitmap });
      expect(await job.done).toBe(b);
      expect(c.stats).toMatchObject({ sent: 1, done: 1, fallback: 0 });
    } finally {
      vi.useRealTimers();
    }
  });

  it('ok:false falls back (undefined), counted', async () => {
    const { c, sent } = client();
    const job = c.request(Promise.resolve(blob()), BIG)!;
    await Promise.resolve();
    await Promise.resolve();
    const id = (sent.find((s) => s.m.t === 'prepare')!.m as { id: number }).id;
    c.onMessage({ t: 'prepared', id, ok: false, why: 'busy' });
    expect(await job.done).toBeUndefined();
    expect(c.stats.fallback).toBe(1);
  });

  it('no answer within the timeout falls back, posts cancel and sends nothing more (the worker is taken as dead)', async () => {
    vi.useFakeTimers();
    try {
      const { c, sent } = client();
      const job = c.request(Promise.resolve(blob()), BIG)!;
      let settled = false;
      void job.done.then(() => (settled = true));
      await vi.advanceTimersByTimeAsync(PREPARE_AWAY_TIMEOUT_MS - 1);
      expect(settled).toBe(false);
      await vi.advanceTimersByTimeAsync(1);
      expect(await job.done).toBeUndefined();
      expect(sent.map((s) => s.m.t)).toEqual(['size', 'prepare', 'cancel']);
      expect(c.stats).toMatchObject({ fallback: 1, timeouts: 1 });
      expect(c.usable).toBe(false);
      expect(c.request(Promise.resolve(blob()), BIG)).toBeUndefined();
    } finally {
      vi.useRealTimers();
    }
  });

  it('deepen 1: a busy worker is not taken as dead: while it answers requests in turn, those queued behind wait on', async () => {
    // Three 3840 requests at once: the worker runs one at a time, each 1.5 s on a loaded 2-CPU machine. The third is
    // answered 4.5 s after it was sent; the worker answered every 1.5 s meanwhile, so it was never silent for 2 s.
    vi.useFakeTimers();
    try {
      const { c, sent } = client();
      const jobs = [0, 1, 2].map(() => c.request(Promise.resolve(blob()), BIG)!);
      await vi.advanceTimersByTimeAsync(0);
      const ids = sent.filter((s) => s.m.t === 'prepare').map((s) => (s.m as { id: number }).id);
      expect(ids).toHaveLength(3);
      const made: Bmp[] = [];
      for (const id of ids) {
        await vi.advanceTimersByTimeAsync(1_500);
        const b = new Bmp(3840, 2160);
        made.push(b);
        c.onMessage({ t: 'prepared', id, ok: true, bitmap: b as unknown as ImageBitmap });
      }
      for (const [i, j] of jobs.entries()) expect(await j.done).toBe(made[i]);
      expect(c.stats).toMatchObject({ sent: 3, done: 3, fallback: 0, timeouts: 0 });
      expect(c.usable).toBe(true);
      expect(made.some((b) => b.closed)).toBe(false);
    } finally {
      vi.useRealTimers();
    }
  });

  it('deepen 1: silence is still death: 2 s with no answer to any request falls every waiting one back', async () => {
    vi.useFakeTimers();
    try {
      const { c, sent } = client();
      const jobs = [0, 1].map(() => c.request(Promise.resolve(blob()), BIG)!);
      await vi.advanceTimersByTimeAsync(0);
      const ids = sent.filter((s) => s.m.t === 'prepare').map((s) => (s.m as { id: number }).id);
      await vi.advanceTimersByTimeAsync(1_000);
      c.onMessage({
        t: 'prepared',
        id: ids[0]!,
        ok: true,
        bitmap: new Bmp(3840, 2160) as unknown as ImageBitmap,
      });
      // An unknown id is no sign of life for this client's requests.
      await vi.advanceTimersByTimeAsync(1_999);
      c.onMessage({ t: 'prepared', id: 999, ok: false, why: 'x' });
      expect(c.usable).toBe(true);
      await vi.advanceTimersByTimeAsync(1);
      expect(await jobs[1]!.done).toBeUndefined();
      expect(c.stats).toMatchObject({ done: 1, fallback: 1, timeouts: 1 });
      expect(c.usable).toBe(false);
    } finally {
      vi.useRealTimers();
    }
  });

  it('malformed replies are closed or ignored: an unknown id, a wrong size, a non-bitmap; the request then times out', async () => {
    vi.useFakeTimers();
    try {
      const { c, sent } = client();
      const job = c.request(Promise.resolve(blob()), BIG)!;
      await vi.advanceTimersByTimeAsync(0);
      const id = (sent.find((s) => s.m.t === 'prepare')!.m as { id: number }).id;
      const stray = new Bmp(3840, 2160);
      c.onMessage({ t: 'prepared', id: id + 100, ok: true, bitmap: stray as unknown as ImageBitmap });
      const small = new Bmp(1920, 1080);
      c.onMessage({ t: 'prepared', id, ok: true, bitmap: small as unknown as ImageBitmap });
      c.onMessage({
        t: 'prepared',
        id,
        ok: true,
        bitmap: { width: 3840, height: 2160 } as unknown as ImageBitmap,
      });
      c.onMessage({ t: 'nonsense' } as unknown as FromPrepare);
      c.onMessage(null as unknown as FromPrepare);
      expect(stray.closed).toBe(true);
      expect(small.closed).toBe(true);
      await vi.advanceTimersByTimeAsync(PREPARE_AWAY_TIMEOUT_MS);
      expect(await job.done).toBeUndefined();
      expect(c.stats.fallback).toBe(1);
    } finally {
      vi.useRealTimers();
    }
  });

  it('cancel posts cancel, settles undefined, and a late bitmap for it is closed', async () => {
    const { c, sent } = client();
    const job = c.request(Promise.resolve(blob()), BIG)!;
    await Promise.resolve();
    await Promise.resolve();
    const id = (sent.find((s) => s.m.t === 'prepare')!.m as { id: number }).id;
    job.cancel();
    expect(await job.done).toBeUndefined();
    expect(sent.at(-1)!.m).toEqual({ t: 'cancel', id });
    const late = new Bmp(3840, 2160);
    c.onMessage({ t: 'prepared', id, ok: true, bitmap: late as unknown as ImageBitmap });
    expect(late.closed).toBe(true);
    expect(c.stats.late).toBe(1);
    expect(c.stats.fallback).toBe(0);
  });

  it('a blob that cannot be read falls back without a request', async () => {
    const { c, sent } = client();
    const job = c.request(Promise.reject(new Error('missing')), BIG)!;
    expect(await job.done).toBeUndefined();
    expect(sent.map((s) => s.m.t)).toEqual(['size']);
    expect(c.stats.fallback).toBe(1);
  });
});

describe('live-1: a GO never waits behind other jobs’ pictures, nor for a dead worker', () => {
  const sentId = (sent: { m: ToPrepare }[], n = 1) =>
    (sent.filter((s) => s.m.t === 'prepare')[n - 1]!.m as { id: number }).id;

  it('the rank goes on the wire (armed when none is given)', async () => {
    const { c, sent } = client();
    c.request(Promise.resolve(blob()), BIG, RANK.late);
    c.request(Promise.resolve(blob()), BIG);
    await Promise.resolve();
    await Promise.resolve();
    expect(sent.filter((s) => s.m.t === 'prepare').map((s) => (s.m as { rank: number }).rank)).toEqual([
      RANK.late,
      RANK.armed,
    ]);
  });

  it('a live request is not sent while the worker has any request of its own (a cancelled one included) unanswered', async () => {
    const { c, sent } = client();
    const armed = c.request(Promise.resolve(blob()), BIG, RANK.armed)!;
    await Promise.resolve();
    await Promise.resolve();
    // The worker runs the armed picture: a GO's picture is prepared on the asset thread at its own rank instead.
    expect(c.request(Promise.resolve(blob()), BIG, RANK.live)).toBeUndefined();
    expect(c.request(Promise.resolve(blob()), BIG, RANK.props)).toBeUndefined();
    // Cancelled, but its decode still runs in the worker until the worker answers it.
    armed.cancel();
    expect(c.request(Promise.resolve(blob()), BIG, RANK.live)).toBeUndefined();
    c.onMessage({ t: 'prepared', id: sentId(sent), ok: false, why: 'cancelled' });
    expect(c.stats.fallback).toBe(0);
    // Idle again: the live request goes away and runs at once.
    const live = c.request(Promise.resolve(blob()), BIG, RANK.live);
    expect(live).toBeDefined();
    await Promise.resolve();
    await Promise.resolve();
    expect(sent.filter((s) => s.m.t === 'prepare')).toHaveLength(2);
    // A blob still being read counts as outstanding too.
    expect(c.request(Promise.resolve(blob()), BIG, RANK.live)).toBeUndefined();
  });

  it('gone(): the worker died; every waiting request falls back at once and nothing more is sent', async () => {
    vi.useFakeTimers();
    try {
      const { c, sent } = client();
      const job = c.request(Promise.resolve(blob()), BIG)!;
      await vi.advanceTimersByTimeAsync(0);
      let settled = false;
      void job.done.then(() => (settled = true));
      c.gone();
      await vi.advanceTimersByTimeAsync(0);
      expect(settled).toBe(true);
      expect(await job.done).toBeUndefined();
      expect(c.usable).toBe(false);
      expect(c.stats.fallback).toBe(1);
      expect(c.request(Promise.resolve(blob()), BIG, RANK.live)).toBeUndefined();
      const n = sent.length;
      await vi.advanceTimersByTimeAsync(PREPARE_AWAY_TIMEOUT_MS * 2);
      expect(sent.length).toBe(n);
    } finally {
      vi.useRealTimers();
    }
  });
});

describe('the prepare worker’s server for an asset worker that restarted', () => {
  it('close() drops the queue and stops the running request between bands', async () => {
    const { s, posted, made, flush } = server(3);
    s.onMessage({ t: 'size', w: 3840, h: 2160 });
    s.onMessage(req(1, T(3840, 2160, { key: 'a' })));
    s.onMessage(req(2, T(3840, 2160, { key: 'b' })));
    await Promise.resolve();
    await Promise.resolve();
    s.close();
    await flush();
    expect(made).toHaveLength(0);
    expect(posted).toEqual([]);
  });
});
