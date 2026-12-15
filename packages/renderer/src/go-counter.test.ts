import { afterEach, describe, expect, it, vi } from 'vitest';
import { GO_COUNTER_INTS, GoCounterReader, GoCounterWriter, goCounterBuffer } from './go-counter.ts';

/** O46 (Q167): the GO counter the link writes at a GO's receipt and the render worker reads at its frames. */

const pair = () => {
  const buf = new SharedArrayBuffer(GO_COUNTER_INTS * 4);
  return { buf, w: new GoCounterWriter(buf), r: new GoCounterReader(buf), a: new Int32Array(buf) };
};

afterEach(() => {
  vi.unstubAllGlobals();
});

describe('GO counter', () => {
  it('a reader sees each GO once: the newest since its last take', () => {
    const { w, r } = pair();
    expect(r.changed()).toBe(false);
    expect(r.take()).toBe(false);
    w.write(5, 1);
    expect(r.changed()).toBe(true);
    expect(r.take()).toBe(true);
    expect([r.cue, r.go]).toEqual([5, 1]);
    expect(r.changed()).toBe(false);
    expect(r.take()).toBe(false);
    // two GOs between frames: the newest is what drops the older cues' flips
    w.write(6, 2);
    w.write(7, 3);
    expect(r.take()).toBe(true);
    expect([r.cue, r.go]).toEqual([7, 3]);
    expect(r.take()).toBe(false);
  });

  it('a write in progress reads as changed, and take waits it out (bounded) without a torn GO', () => {
    const { w, r, a } = pair();
    w.write(5, 1);
    r.take();
    // the link between its stores: odd sequence, cue already written, go not yet
    Atomics.add(a, 0, 1);
    Atomics.store(a, 1, 9);
    expect(r.changed()).toBe(true);
    expect(r.take()).toBe(false);
    expect([r.cue, r.go]).toEqual([5, 1]);
    // a writer terminated there: the next one closes it and writes its own GO
    w.write(9, 1);
    expect(r.take()).toBe(true);
    expect([r.cue, r.go]).toEqual([9, 1]);
    expect(Atomics.load(a, 0) % 2).toBe(0);
  });

  it('a reader made after earlier GOs (a restarted render worker) does not take them again', () => {
    const { buf, w } = pair();
    w.write(5, 1);
    w.write(6, 2);
    const r = new GoCounterReader(buf);
    expect(r.changed()).toBe(false);
    expect(r.take()).toBe(false);
    w.write(7, 1); // a restarted link worker numbers its GOs from 1 again: the sequence still moves
    expect(r.take()).toBe(true);
    expect([r.cue, r.go]).toEqual([7, 1]);
  });

  it('a buffer only in a cross-origin isolated window', () => {
    vi.stubGlobal('crossOriginIsolated', false);
    expect(goCounterBuffer()).toBeUndefined();
    vi.stubGlobal('crossOriginIsolated', true);
    const b = goCounterBuffer();
    expect(b).toBeInstanceOf(SharedArrayBuffer);
    expect(b!.byteLength).toBe(GO_COUNTER_INTS * 4);
    vi.stubGlobal('SharedArrayBuffer', undefined);
    expect(goCounterBuffer()).toBeUndefined();
  });
});
