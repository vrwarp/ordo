import { describe, expect, it } from 'vitest';
import { CueFlips } from './cue-flip.ts';
import type { FlipCue, FromRenderPicture } from './picture-contract.ts';
import { FlipRing } from './ring.ts';
import { LAYERS, LayerStack, SRC_BITMAP } from './stacks.ts';

/**
 * B1 Track A: the cue flip on the real layer stacks (plan section 4 Track A tests 2-4): cross-layer protection of a
 * cue's armed targets, revalidation at flip time (`missing`), one frame for all layers, the ring's frames from the
 * rAF gaps. The host is the engine's surface (`offer`, `flip`, `layers`) over real LayerStacks, ticked per frame as
 * the engine ticks them (ungated: Canvas 2D).
 */

type B = { id: string };
const F = 1000 / 60;

function setup(ringCapacity = 1024) {
  let now = 0;
  const released: string[] = [];
  const layers = LAYERS.map(() => new LayerStack<B>((b) => released.push(b.id)));
  const host = {
    layers,
    offer: (layer: number, c: Parameters<LayerStack<B>['offer']>[0]) => layers[layer]!.offer(c),
    flip: (layer: number, key: string, at: number, fadeMs: number) =>
      layers[layer]!.requestFlip(key, at, fadeMs, now),
  };
  const out: FromRenderPicture[] = [];
  const cf = new CueFlips<B>(host, (m) => out.push(m), new FlipRing(ringCapacity));
  const offer = (layer: number, key: string) => {
    now += 1;
    cf.offer(layer, { key, kind: SRC_BITMAP, bitmap: { id: key } }, now);
  };
  const frame = (t: number) => {
    now = t;
    for (const l of layers) l.tick(t, F);
    cf.afterFrame(t);
  };
  const cue = (n: number, keys: [number, string][], at: number, seq = n): FlipCue => ({
    t: 'flipCue',
    layers: keys.map(([layer, key]) => ({ layer, key })),
    at,
    fadeMs: 0,
    cue: n,
    seq,
    go: n,
  });
  const live = () => layers.map((l) => l.liveStack.key);
  const take = () => out.splice(0);
  return { cf, layers, offer, frame, cue, live, take, released, setNow: (t: number) => (now = t) };
}

describe('CueFlips', () => {
  it('a multi-layer cue: the next cue armed between expectFlip and flip evicts none of the layers; all flip on one frame', () => {
    const t = setup();
    t.offer(0, 'bg1');
    t.offer(1, 's1');
    t.offer(3, 'm1');
    t.cf.expectFlip({
      t: 'expectFlip',
      layers: [
        { layer: 0, key: 'bg1' },
        { layer: 1, key: 's1' },
        { layer: 3, key: 'm1' },
      ],
      cue: 1,
      go: 1,
    });
    t.offer(0, 'bg2');
    t.offer(1, 's2');
    t.offer(3, 'm2');
    t.take();
    t.cf.flipCue(
      t.cue(
        1,
        [
          [0, 'bg1'],
          [1, 's1'],
          [3, 'm1'],
        ],
        100,
      ),
      50,
    );
    expect(t.take()).toEqual([{ t: 'flipAck', seq: 1, cue: 1, outcome: 'ok' }]);
    t.offer(1, 's3'); // another arm after the flip was acknowledged: still nothing evicted
    t.frame(60);
    expect(t.live()).toEqual(['', '', '', '', '']);
    t.frame(100);
    expect(t.live()).toEqual(['bg1', 's1', '', 'm1', '']);
    expect(t.layers.map((l) => l.armedStack.key)).toEqual(['bg2', 's3', '', 'm2', '']);
    const flips = t.cf.ring.snapshot().records.filter((r) => r.kind === 'flip');
    expect(flips.map((r) => [r.kind, r.at, r.cue])).toEqual([['flip', 100, 1]]);
    // Holds released after the flip: the next arm replaces the armed content again.
    expect(t.layers.map((l) => l.holdKey)).toEqual(['', '', '', '', '']);
  });

  it('evicted after the probe, before the flip: the answer is missing(key) and no layer flips', () => {
    const t = setup();
    t.offer(0, 'bg1');
    t.offer(1, 's1'); // the link's probe sees s1 held
    t.offer(1, 'x'); // no protection: an arm evicts s1
    t.take();
    t.cf.flipCue(
      t.cue(
        1,
        [
          [0, 'bg1'],
          [1, 's1'],
        ],
        0,
        9,
      ),
    );
    expect(t.take()).toEqual([{ t: 'flipAck', seq: 9, cue: 1, outcome: 'missing', missing: ['s1'] }]);
    t.frame(20);
    expect(t.live()).toEqual(['', '', '', '', '']);
    expect(t.layers[0]!.holdKey).toBe('');
    // The ring has the GO and no flip.
    expect(t.cf.ring.snapshot().records.map((r) => r.kind)).toEqual(['go']);
  });

  it('a flip to a key only queued (armed during a fade) is ok and flips on time', () => {
    const t = setup();
    t.offer(1, 'L');
    t.cf.flipCue({
      t: 'flipCue',
      layers: [{ layer: 1, key: 'L' }],
      at: 0,
      fadeMs: 300,
      cue: 0,
      seq: 0,
      go: 0,
    });
    t.frame(0);
    t.offer(1, 'A'); // queued behind the fade
    t.take();
    t.cf.flipCue(t.cue(1, [[1, 'A']], 50));
    expect(t.take()[0]).toMatchObject({ outcome: 'ok' });
    t.offer(1, 'B'); // the queue holds the protected A: B is let go and not reported held
    expect(t.take()).toEqual([]);
    t.frame(50);
    expect(t.live()[1]).toBe('A');
  });

  it("the next cue's expectFlip does not unprotect a GO that has not presented", () => {
    const t = setup();
    t.offer(1, 'A');
    t.cf.flipCue(t.cue(1, [[1, 'A']], 100));
    t.cf.expectFlip({ t: 'expectFlip', layers: [{ layer: 1, key: 'N' }], cue: 2, go: 2 });
    t.offer(1, 'N'); // queued behind the held A
    t.offer(1, 'Z'); // the queue holds the protected N: Z let go
    expect(t.layers[1]!.heldKeys()).toEqual({ live: '', armed: 'A', queued: 'N' });
    t.frame(100);
    expect(t.layers[1]!.heldKeys()).toEqual({ live: 'A', armed: 'N', queued: '' });
    t.cf.flipCue(t.cue(2, [[1, 'N']], 200));
    expect(t.layers[1]!.expectKey).toBe(''); // the cue's own flip covers it now
    expect(t.layers[1]!.holdKey).toBe('N');
  });

  it('a cue superseded by a newer GO on its layer releases its holds and records no flip', () => {
    const t = setup();
    t.offer(1, 'A');
    t.cf.flipCue(t.cue(1, [[1, 'A']], 500));
    t.offer(1, 'B'); // queued behind A
    t.cf.flipCue(t.cue(2, [[1, 'B']], 500)); // the newer GO before A presented
    t.frame(510);
    expect(t.live()[1]).toBe('B');
    const recs = t.cf.ring.snapshot().records;
    expect(recs.filter((r) => r.kind === 'flip').map((r) => r.cue)).toEqual([2]);
    expect(t.layers[1]!.holdKey).toBe('');
  });

  it('reports every key the stack keeps, with a counting seq; a key it lets go is not reported', () => {
    const t = setup();
    t.offer(1, 'A');
    t.offer(2, 'B');
    const held = t.take();
    expect(held).toEqual([
      { t: 'pictureHeld', layer: 1, key: 'A', at: 1, seq: 0, slot: 'stack', cue: -1, job: 0, what: 'other' },
      { t: 'pictureHeld', layer: 2, key: 'B', at: 2, seq: 1, slot: 'stack', cue: -1, job: 0, what: 'other' },
    ]);
  });

  it('the ring takes each frame from the rAF gaps: a frame lasts until the next callback', () => {
    const t = setup();
    t.frame(0);
    t.frame(16);
    t.frame(60); // the frame at 16 lasted 44 ms
    t.frame(100); // the frame at 60 lasted 40 ms
    t.frame(116);
    t.frame(132);
    expect(t.cf.ring.snapshot().records.map((r) => [r.kind, r.at, r.frames, r.maxDur, r.totalDur])).toEqual([
      ['stall-run', 16, 2, 44, 84],
    ]);
  });

  it('answers the ring request with its snapshot', () => {
    const t = setup(8);
    t.cf.flipCue(t.cue(1, [[1, '']], 0));
    t.take();
    t.cf.postRing();
    const [m] = t.take();
    expect(m).toMatchObject({ t: 'ring', ring: { seq: 1, dropped: 0, capacity: 8 } });
  });
});
