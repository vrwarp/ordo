import { describe, expect, it } from 'vitest';
import {
  MOTION_RESTARTS,
  type MainToMotion,
  MotionHost,
  type MotionToMain,
  type MotionWorkerLike,
  motionSize,
} from './motion-host.ts';
import type { MotionSlot } from './motion-player.ts';

const one: MotionSlot[] = [
  {
    slot: 4,
    gen: 1,
    spec: {
      v: 1,
      field: 'haze',
      colors: ['#000000', '#111111', '#ffffff'],
      energy: 0,
      sun: 0,
      x: 0,
      seed: 0,
    },
    at: 1,
  },
];

class FakeWorker implements MotionWorkerLike {
  got: MainToMotion[] = [];
  dead = false;
  onmessage: ((ev: MessageEvent<MotionToMain>) => void) | null = null;
  onerror: ((e: unknown) => void) | null = null;
  postMessage(m: MainToMotion): void {
    this.got.push(m);
    if (m.t === 'port') m.port.close();
  }
  terminate(): void {
    this.dead = true;
  }
  say(m: MotionToMain): void {
    this.onmessage?.({ data: m } as MessageEvent<MotionToMain>);
  }
}

function rig(force = false) {
  const workers: FakeWorker[] = [];
  const waits: { ms: number; fn: () => void }[] = [];
  const count = { ports: 0, clears: 0 };
  const logs: string[] = [];
  const host = new MotionHost({
    make: () => {
      const w = new FakeWorker();
      workers.push(w);
      return w;
    },
    width: 1920,
    height: 1080,
    force,
    toRender: (p) => {
      count.ports++;
      p.close();
    },
    clear: () => {
      count.clears++;
    },
    log: (l) => logs.push(l),
    after: (ms, fn) => waits.push({ ms, fn }),
  });
  return { host, workers, waits, count, logs };
}

describe('the motion worker’s host', () => {
  it('starts nothing while the feature is off or nothing generated is wanted', () => {
    const r = rig();
    r.host.compositor('webgpu');
    r.host.set(false, []);
    r.host.set(true, []);
    expect(r.workers).toHaveLength(0);
    expect(r.host.status()).toBeUndefined();
    r.host.set(true, one);
    expect(r.workers).toHaveLength(1);
    expect(r.workers[0]!.got.map((m) => m.t)).toEqual(['init', 'clock', 'port', 'state']);
    expect(r.count.ports).toBe(1);
  });

  it('waits for the renderer and moves nothing without WebGPU, unless the test switch says so', () => {
    const r = rig();
    r.host.set(true, one);
    expect(r.workers).toHaveLength(0);
    r.host.compositor('2d');
    expect(r.workers).toHaveLength(0);
    expect(r.host.status()).toMatch(/no WebGPU/);
    r.host.compositor('webgpu');
    expect(r.workers).toHaveLength(1);
    // A device loss that ends on Canvas 2D stops it.
    r.host.compositor('2d');
    expect(r.workers[0]!.dead).toBe(true);
    const f = rig(true);
    f.host.set(true, one);
    f.host.compositor('2d');
    expect(f.workers).toHaveLength(1);
  });

  it('gives a restarted render worker a new channel and the pictures again once it draws', () => {
    const r = rig();
    r.host.set(true, one);
    r.host.compositor('webgpu');
    const w = r.workers[0]!;
    w.got = [];
    r.host.renderStarted();
    expect(w.got.map((m) => m.t)).toEqual(['port']);
    r.host.set(true, one);
    expect(w.got).toHaveLength(1);
    r.host.compositor('webgpu');
    expect(w.got.map((m) => m.t)).toEqual(['port', 'state']);
    expect(r.count.ports).toBe(2);
  });

  it('the switch stops it, clears the pictures, and tries again when it is turned on', () => {
    const r = rig();
    r.host.compositor('webgpu');
    r.host.set(true, one);
    r.workers[0]!.say({ t: 'gone', why: 'refused' });
    expect(r.count.clears).toBe(1);
    expect(r.host.status()).toMatch(/still images/);
    r.host.set(true, one);
    expect(r.workers).toHaveLength(1);
    r.host.set(false, []);
    expect(r.host.status()).toBeUndefined();
    r.host.set(true, one);
    expect(r.workers).toHaveLength(2);
  });

  it('starts a failed worker again a few times, later each time, then gives up', () => {
    const r = rig();
    r.host.compositor('webgpu');
    r.host.set(true, one);
    for (let i = 0; i < MOTION_RESTARTS; i++) {
      r.workers.at(-1)!.say({ t: 'gone', why: 'lost' });
      expect(r.waits).toHaveLength(i + 1);
      r.waits[i]!.fn();
      expect(r.workers).toHaveLength(i + 2);
    }
    expect(r.waits.map((w) => w.ms)).toEqual([2000, 4000, 6000]);
    r.workers.at(-1)!.onerror?.({ message: 'boom' });
    expect(r.waits).toHaveLength(MOTION_RESTARTS);
    expect(r.workers.every((w) => w.dead)).toBe(true);
    expect(r.host.status()).toMatch(/kept failing/);
    expect(r.logs.join()).toMatch(/boom/);
  });

  it('a restart that comes after the switch went off starts nothing', () => {
    const r = rig();
    r.host.compositor('webgpu');
    r.host.set(true, one);
    r.workers[0]!.say({ t: 'gone', why: 'error', detail: 'x' });
    r.host.set(false, []);
    r.waits[0]!.fn();
    expect(r.workers).toHaveLength(1);
  });

  it('says how it goes', () => {
    const r = rig();
    r.host.compositor('webgpu');
    r.host.set(true, one);
    expect(r.host.status()).toBe('starting');
    r.workers[0]!.say({
      t: 'report',
      report: { moving: 1, held: 1, stopped: 0, frames: 30, gpuMs: 2.4 },
    });
    expect(r.host.status()).toBe('1 moving, 1 ready, 30 frames/s, 2.4 ms each');
  });
});

describe('motionSize', () => {
  it('is full HD, less for a small output', () => {
    expect(motionSize(3840, 2160)).toEqual({ width: 1920, height: 1080 });
    expect(motionSize(1920, 1200)).toEqual({ width: 1920, height: 1080 });
    expect(motionSize(1280, 720)).toEqual({ width: 1280, height: 720 });
    expect(motionSize(640, 360)).toEqual({ width: 1280, height: 720 });
  });
});

describe('countdowns in the motion worker’s host (design/38)', () => {
  const countdown: MotionSlot = {
    slot: 5,
    gen: 2,
    at: 1,
    countdown: { spec: { v: 1, scene: 'tide', seed: 1, lengthMs: 60_000 }, timeZone: 'UTC' },
  };
  const slotsOf = (w: FakeWorker) => w.got.flatMap((m) => (m.t === 'state' ? [m.slots] : [])).at(-1);

  it('are drawn once a second where the renderer has no WebGPU, the backgrounds not at all', () => {
    const r = rig();
    r.host.set(true, [...one, countdown]);
    r.host.compositor('2d');
    const calm = { ...countdown, countdown: { ...countdown.countdown, calm: true } };
    expect(slotsOf(r.workers[0]!)).toEqual([calm]);
    r.host.compositor('webgpu');
    expect(slotsOf(r.workers[0]!)).toEqual([...one, countdown]);
  });

  it('start a worker that was given up for want of graphics, which only the backgrounds need', () => {
    const r = rig();
    r.host.compositor('webgpu');
    r.host.set(true, one);
    r.workers[0]!.say({ t: 'gone', why: 'none' });
    r.host.set(true, [...one, countdown]);
    expect(r.workers).toHaveLength(2);
  });

  it('count only while the worker says so, and leave no picture under the words', () => {
    const r = rig();
    r.host.compositor('webgpu');
    r.host.set(true, [countdown]);
    expect(r.host.counts()).toBe(false);
    const report = { moving: 1, held: 0, stopped: 0, frames: 30 };
    r.workers[0]!.say({ t: 'report', report: { ...report, countdown: true } });
    expect(r.host.counts()).toBe(true);
    r.workers[0]!.say({ t: 'report', report });
    expect(r.host.counts()).toBe(false);
    r.host.lost();
    expect(r.count.clears).toBe(1);
    expect(r.workers[0]!.dead).toBe(false);
  });
});
