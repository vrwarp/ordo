import type { GeneratedSpec } from '@ordo/domain';
import type { MotionToRender } from '@ordo/renderer/messages.ts';
import type { MotionEngine } from '@ordo/renderer/motion/engine.ts';
import { MOTION_START } from '@ordo/renderer/motion/size.ts';
import type { MotionScene } from '@ordo/renderer/motion/spec.ts';
import { describe, expect, it } from 'vitest';
import {
  MotionPlayer,
  type MotionPlayerDeps,
  type MotionSlot,
  SLOW_DONE_MS,
  SLOW_GPU_MS,
  SlowGuard,
} from './motion-player.ts';

const spec = (seed: number, over: Partial<GeneratedSpec> = {}): GeneratedSpec => ({
  v: 1,
  field: 'haze',
  colors: ['#101820', '#203040', '#ffffff'],
  energy: 0.5,
  sun: 0.5,
  x: 0,
  seed,
  ...over,
});
const slot = (n: number, at?: number, gen = 1): MotionSlot => ({
  slot: n,
  gen,
  spec: spec(n),
  ...(at === undefined ? {} : { at }),
});

/** What a rig without countdowns has for their canvas. */
const drawn2d: MotionPlayerDeps['drawn'] = {
  canvas: {} as OffscreenCanvas,
  painter: () => undefined,
  grab: () => ({}) as VideoFrame,
  plain: () => undefined,
};

/** The player on a fake GPU and a 60 Hz clock; `busy` ticks pass before a frame is done. */
function rig(opts: { guard?: boolean; busy?: number; acks?: boolean; field?: string } = {}) {
  let left = 0;
  let lost = false;
  let hub = 0;
  const drawn: { seed: number; time: number; ts: number; level: number | undefined }[] = [];
  const posts: MotionToRender[] = [];
  const logs: string[] = [];
  const compiling = new Set<number>();
  const failed = new Set<number>();
  let ts = 0;
  let player!: MotionPlayer;
  const engine: MotionEngine = {
    prepare: (s: MotionScene) =>
      failed.has(s.seed) ? 'failed' : compiling.has(s.seed) ? 'compiling' : 'ready',
    draw: (s: MotionScene, time: number, level?: number) => {
      drawn.push({ seed: s.seed, time, ts, level });
      left = opts.busy ?? 0;
      return true;
    },
    // The player prepares whole scenes and leaves the small steps to the operator's pages.
    step: () => 'failed',
    held: () => 0,
    plain: () => undefined,
    busy: () => left-- > 0,
    lost: () => lost,
    dispose: () => undefined,
  };
  player = new MotionPlayer({
    engine,
    grab: () => ({}) as VideoFrame,
    drawn: drawn2d,
    post: (m) => {
      posts.push(m);
      if (m.t === 'vframe' && opts.acks !== false) player.onRender({ t: 'ack', slot: m.slot }, ts);
    },
    hubNow: () => hub,
    log: (l) => logs.push(l),
    guard: opts.guard !== false,
  });
  /** Runs `ms` of ticks; false once the player has nothing left to do. */
  const run = (ms: number): boolean => {
    let more = true;
    const end = ts + ms;
    while (ts < end) {
      ts += 1000 / 60;
      hub += 1000 / 60;
      more = player.tick(ts);
    }
    return more;
  };
  const accept = () => {
    run(20);
    player.onRender({ t: 'test', ok: true }, ts);
  };
  return {
    player,
    run,
    accept,
    drawn,
    posts,
    logs,
    compiling,
    failed,
    now: () => hub,
    clock: () => ts,
    lose: () => {
      lost = true;
    },
  };
}
const frames = (posts: MotionToRender[]) => posts.filter((p) => p.t === 'vframe');

describe('the motion player', () => {
  it('sends nothing before the render worker has drawn the test frame', () => {
    const r = rig();
    r.player.set([slot(4, 1)]);
    r.run(500);
    expect(r.posts.map((p) => p.t)).toEqual(['test']);
    r.player.onRender({ t: 'test', ok: true }, r.clock());
    r.run(100);
    expect(frames(r.posts).length).toBeGreaterThan(1);
  });

  it('asks again when the renderer had no compositor, and stops for good when it was refused', () => {
    const r = rig();
    r.player.set([slot(4, 1)]);
    r.run(20);
    r.player.onRender({ t: 'test', ok: null }, r.clock());
    r.run(300);
    expect(r.posts).toHaveLength(1);
    r.run(400);
    expect(r.posts.map((p) => p.t)).toEqual(['test', 'test']);
    r.player.onRender({ t: 'test', ok: false }, r.clock());
    expect(r.run(1000)).toBe(false);
    expect(r.player.refused).toBe(true);
    expect(frames(r.posts)).toEqual([]);
  });

  it('starts at the still at the GO, about 30 pictures a second, on the hub’s time', () => {
    const r = rig();
    r.player.set([slot(4)]);
    r.accept();
    expect(r.run(500)).toBe(false);
    // Armed: its first picture once, the still's own time.
    expect(r.drawn.map((d) => d.time)).toEqual([MOTION_START]);
    const at = r.now() + 100;
    r.player.set([slot(4, at)]);
    r.run(1100);
    const live = r.drawn.slice(1);
    expect(live.length).toBeGreaterThanOrEqual(31);
    expect(live.length).toBeLessThanOrEqual(34);
    // Held at the first picture until the GO's own time, then never backwards.
    expect(live[0]!.time).toBe(MOTION_START);
    for (let i = 1; i < live.length; i++) expect(live[i]!.time).toBeGreaterThanOrEqual(live[i - 1]!.time);
    expect(live.at(-1)!.time - MOTION_START).toBeCloseTo(r.now() - at, -2);
  });

  it('draws two backgrounds in turns, never both in one tick', () => {
    const r = rig();
    r.player.set([slot(4, 1), slot(5, 1)]);
    r.accept();
    r.run(1000);
    expect(new Set(r.drawn.map((d) => d.ts)).size).toBe(r.drawn.length);
    const a = r.drawn.filter((d) => d.seed === 4).length;
    const b = r.drawn.filter((d) => d.seed === 5).length;
    expect(Math.abs(a - b)).toBeLessThanOrEqual(1);
    expect(a).toBeGreaterThanOrEqual(28);
  });

  it('waits for the GPU and for a render worker that takes no more pictures', () => {
    const slow = rig({ busy: 5, guard: false });
    slow.player.set([slot(4, 1)]);
    slow.accept();
    slow.run(1000);
    expect(slow.drawn.length).toBeLessThanOrEqual(11);
    const deaf = rig({ acks: false });
    deaf.player.set([slot(4, 1)]);
    deaf.accept();
    deaf.run(1000);
    expect(deaf.drawn).toHaveLength(2);
    deaf.player.onRender({ t: 'ack', slot: 4 }, deaf.clock());
    deaf.run(100);
    expect(deaf.drawn).toHaveLength(3);
  });

  it('stops only the background that is too slow, and does not try it again', () => {
    const r = rig();
    r.player.set([slot(4, 1), slot(5, 1)]);
    r.accept();
    r.run(200);
    const seen = new Map<number, MotionScene>();
    const inner = r.player as unknown as { items: { slot: number; rec: { scene: MotionScene } }[] };
    for (const i of inner.items) seen.set(i.slot, i.rec.scene);
    for (let i = 0; i < 200; i++) {
      r.player.onTime(seen.get(4)!, SLOW_GPU_MS * 1.5);
      r.player.onTime(seen.get(5)!, 3);
    }
    expect(r.logs.join()).toMatch(/too slow/);
    expect(r.posts.at(-1)).toEqual({ t: 'vclear', slot: 4 });
    const before = r.drawn.length;
    r.run(500);
    expect(r.drawn.slice(before).every((d) => d.seed === 5)).toBe(true);
    expect(r.player.report()).toMatchObject({ moving: 1, stopped: 1 });
    r.player.set([{ ...slot(4, 1, 2), spec: spec(4) }]);
    expect(r.run(200)).toBe(false);
  });

  it('measures the wait for the GPU where the browser has no timer', () => {
    const r = rig({ busy: 5 });
    r.player.set([slot(4, 1)]);
    r.accept();
    expect(r.run(40_000)).toBe(false);
    expect(r.logs.join()).toMatch(/too slow/);
    const fine = rig({ busy: 1 });
    fine.player.set([slot(4, 1)]);
    fine.accept();
    fine.run(40_000);
    expect(fine.logs).toEqual([]);
  });

  it('keeps the still of a recipe this build does not know, and of one the driver refuses', () => {
    const r = rig();
    r.player.set([
      { slot: 4, gen: 1, spec: spec(1, { light: 'not-yet-made' }), at: 1 },
      { slot: 5, gen: 1, spec: { nonsense: true } as unknown as GeneratedSpec, at: 1 },
    ]);
    expect(r.run(200)).toBe(false);
    expect(r.posts).toEqual([]);
    r.failed.add(6);
    r.player.set([slot(6, 1)]);
    r.accept();
    expect(r.run(200)).toBe(false);
    expect(frames(r.posts)).toEqual([]);
    expect(r.logs.join()).toMatch(/refused/);
  });

  it('empties a slot no longer wanted, and starts over with a new render worker', () => {
    const r = rig();
    r.player.set([slot(4, 1), slot(5)]);
    r.accept();
    r.run(300);
    r.player.set([slot(4, 1)]);
    expect(r.posts.at(-1)).toEqual({ t: 'vclear', slot: 5 });
    r.player.connected();
    const n = r.posts.length;
    r.run(100);
    expect(r.posts.slice(n).map((p) => p.t)).toEqual(['test']);
    r.lose();
    expect(r.run(50)).toBe(false);
  });

  it('draws the others while one compiles', () => {
    const r = rig();
    r.compiling.add(5);
    r.player.set([slot(4, 1), slot(5)]);
    r.accept();
    r.run(500);
    expect(r.drawn.every((d) => d.seed === 4)).toBe(true);
    r.compiling.clear();
    r.run(100);
    expect(r.drawn.filter((d) => d.seed === 5)).toHaveLength(1);
  });

  it('starts settled at the initial swell level and eases smoothly when song sections change', () => {
    const r = rig();
    const swellSlot = (level: number): MotionSlot => ({
      slot: 4,
      gen: 1,
      spec: spec(4, { swell: true }),
      at: 1,
      level,
    });
    r.player.set([swellSlot(0.32)]);
    r.accept();
    r.run(100);
    expect(r.drawn[0]!.level).toBeCloseTo(0.32, 3);
    // Advance from Verse (0.32) to Bridge (0.95): rises partway after 1 s, settles after 4 s.
    r.player.set([swellSlot(0.95)]);
    r.run(1000);
    const midRise = r.drawn.at(-1)!.level!;
    expect(midRise).toBeGreaterThan(0.45);
    expect(midRise).toBeLessThan(0.8);
    r.run(3500);
    expect(r.drawn.at(-1)!.level).toBeCloseTo(0.95, 3);
    // Settle from Bridge (0.95) to Quiet (0.2): slower (8 s full swing).
    r.player.set([swellSlot(0.2)]);
    r.run(2000);
    const midFall = r.drawn.at(-1)!.level!;
    expect(midFall).toBeLessThan(0.8);
    expect(midFall).toBeGreaterThan(0.5);
    r.run(7000);
    expect(r.drawn.at(-1)!.level).toBeCloseTo(0.2, 3);
  });
});

describe('SlowGuard', () => {
  const feed = (g: SlowGuard, ms: number, n: number) => {
    for (let i = 1; i <= n; i++) if (g.add(ms)) return i;
    return 0;
  };
  it('takes two bad windows, one is not enough', () => {
    expect(feed(new SlowGuard(SLOW_DONE_MS), 45, 1000)).toBe(180);
    const g = new SlowGuard(SLOW_DONE_MS);
    expect(feed(g, 45, 90)).toBe(0);
    expect(feed(g, 10, 90)).toBe(0);
    expect(feed(g, 45, 90)).toBe(0);
  });
  it('stops early when it is far too slow, but not for one stall', () => {
    expect(feed(new SlowGuard(SLOW_GPU_MS), 60, 1000)).toBe(30);
    const g = new SlowGuard(SLOW_GPU_MS);
    expect(g.add(5000)).toBe(false);
    expect(feed(g, 5, 1000)).toBe(0);
  });
});

describe('countdowns', () => {
  const count = (over: Partial<MotionSlot['countdown']> = {}, spec: object = { lengthMs: 60_000 }) => ({
    spec: { v: 1, scene: 'tide', seed: 1, ...spec },
    timeZone: 'UTC',
    ...over,
  });
  /** The player with a painter that notes what it is asked to draw, and no GPU at all. */
  function rig(opts: { cost?: number; ready?: () => boolean; ack?: boolean } = {}) {
    let ts = 0;
    let cpu = 0;
    const draws: { left: number; since: number; still: boolean }[] = [];
    const seeds: number[] = [];
    const posts: MotionToRender[] = [];
    const logs: string[] = [];
    const player: MotionPlayer = new MotionPlayer({
      drawn: {
        ...drawn2d,
        painter: (scene, seed) =>
          scene === 'nope'
            ? undefined
            : {
                ready: opts.ready ?? (() => true),
                draw: (_c, m, _now, o) => {
                  cpu += opts.cost ?? 1;
                  seeds.push(seed);
                  draws.push({ left: m.leftMs, since: m.sinceMs, still: !!o?.still });
                },
              },
      },
      grab: () => ({}) as VideoFrame,
      post: (m) => {
        posts.push(m);
        if (m.t === 'vframe' && opts.ack !== false) player.onRender({ t: 'ack', slot: m.slot }, ts);
      },
      hubNow: () => 1_000_000 + ts,
      now: () => cpu,
      log: (l) => logs.push(l),
      guard: true,
    });
    const run = (ms: number) => {
      for (const end = ts + ms; ts < end; ) {
        ts += 1000 / 60;
        player.tick(ts);
      }
    };
    run(20);
    return {
      player,
      run,
      draws,
      seeds,
      posts,
      logs,
      accept: () => player.onRender({ t: 'test', ok: true }, ts),
    };
  }
  const at = 1_000_000;

  it('draws them on a computer without graphics, from the time they came up, once its test frame is taken', () => {
    const r = rig();
    r.player.set([{ slot: 4, gen: 1, at, countdown: count() }]);
    r.run(500);
    expect(r.draws).toHaveLength(0);
    r.accept();
    r.run(1000);
    expect(r.draws.length).toBeGreaterThan(20);
    expect(r.draws[0]!.left).toBeCloseTo(60_000 - 560, -2);
    expect(r.player.report()).toMatchObject({ moving: 1, countdown: true });
    // A screen that was away shows the right time at its next picture, and the end goes on from zero.
    r.run(60_000);
    expect(r.draws.at(-1)!.left).toBe(0);
    expect(r.draws.at(-1)!.since).toBeGreaterThan(1000);
  });

  it('holds the next one at the time it starts with', () => {
    const r = rig();
    r.accept();
    r.player.set([{ slot: 4, gen: 1, countdown: count() }]);
    r.run(3000);
    expect(r.draws).toEqual([{ left: 60_000, since: 0, still: true }]);
    // Not on air: no word of the time on the screen.
    expect(r.player.report().countdown).toBeUndefined();
    r.player.set([{ slot: 4, gen: 1, at: at + 3100, countdown: count() }]);
    r.run(1000);
    expect(r.draws.length).toBeGreaterThan(20);
  });

  it('keeps the time of day of the next one true while it waits', () => {
    const r = rig();
    r.accept();
    r.player.set([{ slot: 4, gen: 1, countdown: count({}, { timeOfDay: '12:00' }) }]);
    r.run(3000);
    expect(r.draws.length).toBeGreaterThanOrEqual(3);
    expect(r.draws.length).toBeLessThanOrEqual(5);
  });

  it('draws one picture a second where nothing may move, and the last moment at zero', () => {
    const r = rig();
    r.accept();
    r.player.set([{ slot: 4, gen: 1, at, countdown: count({ calm: true }, { lengthMs: 3000 }) }]);
    r.run(9000);
    expect(r.draws).toHaveLength(4);
    expect(r.draws.every((d) => d.still)).toBe(true);
    expect(r.draws.at(-1)).toMatchObject({ left: 0, since: 20_000 });
    expect(r.player.report().countdown).toBe(true);
  });

  it('goes on once a second where the computer is too slow for the movement: the time stays right', () => {
    const r = rig({ cost: 80 });
    r.accept();
    r.player.set([{ slot: 4, gen: 1, at, countdown: count() }]);
    r.run(3000);
    const before = r.draws.length;
    r.run(5000);
    expect(r.draws.length - before).toBeLessThanOrEqual(6);
    expect(r.draws.length - before).toBeGreaterThanOrEqual(5);
    expect(r.logs.join()).toContain('drawing it once a second');
    expect(r.player.report()).toMatchObject({ stopped: 0, countdown: true });
  });

  it('waits a second at most for a sky', () => {
    const r = rig({ ready: () => false });
    r.accept();
    r.player.set([{ slot: 4, gen: 1, at, countdown: count() }]);
    r.run(900);
    expect(r.draws).toHaveLength(0);
    r.run(500);
    expect(r.draws.length).toBeGreaterThan(5);
  });

  it('says nothing of a time it does not show: an unknown timer, or a renderer that takes no pictures', () => {
    const r = rig();
    r.accept();
    r.player.set([{ slot: 4, gen: 1, at, countdown: count({}, { scene: 'nope', lengthMs: 60_000 }) }]);
    r.run(2000);
    expect(r.player.report()).toMatchObject({ stopped: 1 });
    expect(r.player.report().countdown).toBeUndefined();
    const stuck = rig({ ack: false });
    stuck.accept();
    stuck.player.set([{ slot: 4, gen: 1, at, countdown: count() }]);
    stuck.run(5000);
    expect(stuck.draws).toHaveLength(2);
    expect(stuck.player.report().countdown).toBeUndefined();
  });

  it('keeps the drawing it was armed with, and draws another when it is shown again', () => {
    const r = rig();
    r.accept();
    r.player.set([{ slot: 4, gen: 1, countdown: count({}, { seed: 7, lengthMs: 60_000 }) }]);
    r.run(500);
    r.player.set([{ slot: 4, gen: 1, at: at + 600, countdown: count({}, { seed: 7, lengthMs: 60_000 }) }]);
    r.run(500);
    expect(new Set(r.seeds)).toEqual(new Set([7]));
    const before = r.seeds.length;
    r.player.set([{ slot: 4, gen: 1, at: at + 1100, countdown: count({}, { seed: 8, lengthMs: 60_000 }) }]);
    r.run(500);
    expect(new Set(r.seeds.slice(before))).toEqual(new Set([8]));
  });

  it('starts anew when the same one is shown again', () => {
    const r = rig();
    r.accept();
    r.player.set([{ slot: 4, gen: 1, at, countdown: count() }]);
    r.run(10_000);
    expect(r.draws.at(-1)!.left).toBeLessThan(51_000);
    r.player.set([{ slot: 4, gen: 1, at: at + 10_000, countdown: count() }]);
    r.run(200);
    expect(r.draws.at(-1)!.left).toBeGreaterThan(59_000);
  });
});
