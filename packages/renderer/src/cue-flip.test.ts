import { describe, expect, it } from 'vitest';
import { CueFlips } from './cue-flip.ts';
import { GO_COUNTER_INTS, GoCounterReader, GoCounterWriter } from './go-counter.ts';
import type { ContentWhat, FlipCue, FlipLayer, FromRenderPicture } from './picture-contract.ts';
import { FlipRing } from './ring.ts';
import { LAYERS, LayerStack, SRC_BITMAP } from './stacks.ts';

/**
 * B1 Track A: the cue flip on the real layer stacks: cross-layer protection of a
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
    offerStandIn: (layer: number, c: Parameters<LayerStack<B>['offer']>[0], cue: number) =>
      layers[layer]!.putStandIn(c, cue),
    flipStandIn: (layer: number, at: number) => layers[layer]!.flipStandIn(at),
    close: (c: Parameters<LayerStack<B>['offer']>[0]) => {
      if (c.bitmap) released.push(c.bitmap.id);
    },
  };
  const out: FromRenderPicture[] = [];
  const cf = new CueFlips<B>(host, (m) => out.push(m), new FlipRing(ringCapacity));
  const offer = (layer: number, key: string, what?: ContentWhat) => {
    now += 1;
    cf.offer(layer, { key, kind: SRC_BITMAP, bitmap: { id: key } }, now, what ? { what } : {});
  };
  /** A stand-in for `cue` into the layer's slot (contract D2, D3). */
  const standIn = (layer: number, key: string, cue: number) => {
    now += 1;
    cf.offer(layer, { key, kind: SRC_BITMAP, bitmap: { id: key } }, now, {
      standIn: { cue },
      what: 'standin',
    });
  };
  /** A frame that began at `t` (rAF) and whose callback ran at `at` (monoNow); `drew`: the engine drew it. */
  const frame = (t: number, at = t, drew = true) => {
    now = t;
    for (const l of layers) l.tick(t, F);
    cf.afterFrame(t, drew, at);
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
  const flipCue = (n: number, ls: FlipLayer[], at: number, seq: number, go = n): FlipCue => ({
    t: 'flipCue',
    layers: ls,
    at,
    fadeMs: 0,
    cue: n,
    seq,
    go,
  });
  const live = () => layers.map((l) => l.liveStack.key);
  const take = () => out.splice(0);
  const records = () => cf.ring.snapshot().records;
  const flips = () => records().filter((r) => r.kind === 'flip');
  return {
    cf,
    layers,
    offer,
    standIn,
    frame,
    cue,
    flipCue,
    live,
    take,
    records,
    flips,
    released,
    setNow: (t: number) => (now = t),
  };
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
    t.offer(1, 'B'); // the queue holds the protected A: B is let go, reported refused, never held
    expect(t.take().map((m) => [m.t, m.t === 'pictureGone' ? m.why : ''])).toEqual([
      ['pictureGone', 'refused'],
    ]);
    t.frame(50);
    expect(t.live()[1]).toBe('A');
  });

  it("the next cue's expectFlip does not unprotect a GO that has not presented", () => {
    const t = setup();
    t.offer(1, 'A');
    t.cf.flipCue(t.cue(1, [[1, 'A']], 100));
    // the next cue's arm (go 0; a GO's expectFlip carries its go > 0 and drops older pending flips)
    t.cf.expectFlip({ t: 'expectFlip', layers: [{ layer: 1, key: 'N' }], cue: 2, go: 0 });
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

  it("a base-path flip of the slide layer (main's `flip` with a cue) is a ring flip with go 0 and what 'other' when it presents (arm H)", () => {
    const t = setup();
    t.offer(1, 'sl|a');
    t.cf.baseFlip(1, 'sl|a', 50, 7);
    t.layers[1]!.requestFlip('sl|a', 50, 0, 40);
    t.cf.baseFlip(0, 'bg|x', 50, 7); // not the slide layer: never recorded
    t.cf.baseFlip(1, 'sl|nocue', 50); // no cue: never recorded
    t.frame(33);
    expect(t.flips()).toEqual([]);
    t.frame(50, 52);
    expect(t.flips().map((r) => [r.cue, r.at, r.go, r.what, r.drawn])).toEqual([[7, 52, 0, 'other', true]]);
    t.frame(66);
    expect(t.flips()).toHaveLength(1); // recorded once
  });

  it('a base-path flip superseded before it presents (another key went live) records nothing', () => {
    const t = setup();
    t.offer(1, 'sl|a');
    t.cf.baseFlip(1, 'sl|a', 50, 7);
    t.offer(1, 'sl|b');
    t.cf.baseFlip(1, 'sl|b', 50, 8);
    t.layers[1]!.requestFlip('sl|b', 50, 0, 40);
    t.frame(50);
    expect(t.flips().map((r) => r.cue)).toEqual([8]);
  });

  it('answers the ring request with its snapshot', () => {
    const t = setup(8);
    t.cf.flipCue(t.cue(1, [[1, '']], 0));
    t.take();
    t.cf.postRing();
    const [m] = t.take();
    expect(m).toMatchObject({ t: 'ring', ring: { seq: 1, dropped: 0, capacity: 8 } });
  });

  // ---- second round: monotonic stamps, ring ids, the stand-in flip, pictureGone ----

  it('a cue presented by a frame that began before its flipCue is stamped at or after its go', () => {
    const t = setup();
    t.offer(1, 'A');
    t.cf.flipCue(t.cue(1, [[1, 'A']], 0), 105);
    t.frame(100, 106);
    expect(t.records().map((r) => [r.kind, r.at])).toEqual([
      ['go', 105],
      ['flip', 106],
    ]);
  });

  it('frame durations come from the rAF times even when the callbacks run late', () => {
    const t = setup();
    t.frame(0, 5);
    t.frame(16, 21);
    t.frame(60, 71); // the frame at 16 lasted 44 ms (rAF), whatever the callback's lateness
    t.frame(100, 101);
    expect(t.records().map((r) => [r.kind, r.at, r.frames, r.totalDur])).toEqual([['stall-run', 16, 2, 84]]);
  });

  it('go and flip of one flipCue carry its seq, go and what', () => {
    const t = setup();
    t.offer(1, 'P', 'picture');
    t.cf.flipCue({ ...t.cue(1, [[1, 'P']], 0, 7), go: 3 }, 10);
    t.frame(20);
    expect(t.records().map((r) => [r.kind, r.flipSeq, r.go, r.what, r.drawn])).toEqual([
      ['go', 7, 3, 'picture', true],
      ['flip', 7, 3, 'picture', true],
    ]);
  });

  it('a mixed cue records its worst what', () => {
    const t = setup();
    t.offer(0, 'P', 'picture');
    t.offer(1, 'F', 'fallback');
    t.cf.flipCue(
      t.cue(
        1,
        [
          [0, 'P'],
          [1, 'F'],
        ],
        0,
      ),
      10,
    );
    t.frame(20);
    expect(t.flips().map((r) => r.what)).toEqual(['fallback']);
  });

  it('a missing answer writes a go and no flip', () => {
    const t = setup();
    t.cf.flipCue(t.cue(1, [[1, 'gone']], 0, 4), 10);
    t.frame(20);
    expect(t.records().map((r) => [r.kind, r.flipSeq])).toEqual([['go', 4]]);
  });

  it('a frame that was not drawn records an undrawn flip; holds still release; no second flip', () => {
    const t = setup();
    t.offer(1, 'A');
    t.cf.flipCue(t.cue(1, [[1, 'A']], 0), 1);
    t.frame(10, 10, false);
    expect(t.flips().map((r) => r.drawn)).toEqual([false]);
    expect(t.layers[1]!.holdKey).toBe('');
    t.frame(26);
    expect(t.flips()).toHaveLength(1);
  });

  it('a stand-in flip does not lose a pending real cue: the real target stays held and flips over it later', () => {
    const t = setup();
    t.offer(1, 'A', 'picture');
    t.cf.flipCue(t.cue(1, [[1, 'A']], 1000, 1), 1);
    t.standIn(1, 'si:A', 1); // cue 1 is held: it owns the slot
    expect(t.layers[1]!.standInKey).toBe('si:A');
    t.take();
    t.cf.flipCue(t.flipCue(1, [{ layer: 1, key: 'si:A', standIn: true }], 0, 2), 150);
    expect(t.take()).toEqual([{ t: 'flipAck', seq: 2, cue: 1, outcome: 'ok' }]);
    t.frame(160);
    expect(t.live()[1]).toBe('si:A');
    expect(t.layers[1]!.holdKey).toBe('A');
    expect(t.layers[1]!.holds('A')).toBe(true);
    expect(t.layers[1]!.standInKey).toBe('');
    t.frame(176);
    t.frame(1010);
    expect(t.live()[1]).toBe('A');
    expect(t.flips().map((r) => [r.cue, r.flipSeq, r.what])).toEqual([
      [1, 2, 'standin'],
      [1, 1, 'picture'],
    ]);
    expect(t.layers[1]!.holdKey).toBe('');
  });

  it('arms between the stand-in flip and the real flip do not evict the real target', () => {
    const t = setup();
    t.offer(1, 'A');
    t.cf.flipCue(t.cue(1, [[1, 'A']], 1000, 1), 1);
    t.standIn(1, 'si:A', 1);
    t.cf.flipCue(t.flipCue(1, [{ layer: 1, key: 'si:A', standIn: true }], 0, 2), 150);
    t.frame(160);
    t.offer(1, 'B');
    t.offer(1, 'C');
    t.frame(1010);
    expect(t.live()[1]).toBe('A');
    expect(t.released).not.toContain('A');
  });

  it("a stand-in flipCue with an empty slot, or another cue's stand-in, is missing and flips nothing", () => {
    const t = setup();
    t.cf.expectFlip({ t: 'expectFlip', layers: [{ layer: 1, key: 'P' }], cue: 1, go: 1 });
    t.take();
    t.cf.flipCue(t.flipCue(1, [{ layer: 1, key: 'si:P', standIn: true }], 0, 1), 1);
    expect(t.take()).toEqual([{ t: 'flipAck', seq: 1, cue: 1, outcome: 'missing', missing: ['si:P'] }]);
    t.standIn(1, 'si:P', 1);
    t.take();
    t.cf.flipCue(t.flipCue(2, [{ layer: 1, key: 'si:P', standIn: true }], 0, 2), 2);
    expect(t.take()).toEqual([{ t: 'flipAck', seq: 2, cue: 2, outcome: 'missing', missing: ['si:P'] }]);
    t.frame(20);
    expect(t.live()[1]).toBe('');
    expect(t.flips()).toEqual([]);
  });

  it('the stand-in is flipped once per cue: a second stand-in flipCue is ok and adds no flip', () => {
    const t = setup();
    t.cf.expectFlip({ t: 'expectFlip', layers: [{ layer: 1, key: 'P' }], cue: 1, go: 1 });
    t.standIn(1, 'si:P', 1);
    t.take();
    t.cf.flipCue(t.flipCue(1, [{ layer: 1, key: 'si:P', standIn: true }], 100, 2), 1);
    t.cf.flipCue(t.flipCue(1, [{ layer: 1, key: 'si:P', standIn: true }], 100, 3), 2);
    expect(t.take().map((m) => (m.t === 'flipAck' ? m.outcome : m.t))).toEqual(['ok', 'ok']);
    t.frame(110);
    expect(t.live()[1]).toBe('si:P');
    expect(t.flips().map((r) => [r.flipSeq, r.what])).toEqual([[2, 'standin']]);
  });

  it('a newer cue on the layer after a stand-in supersedes the parked real cue', () => {
    const t = setup();
    t.offer(1, 'A');
    t.cf.flipCue(t.cue(1, [[1, 'A']], 1000, 1), 1);
    t.standIn(1, 'si:A', 1);
    t.cf.flipCue(t.flipCue(1, [{ layer: 1, key: 'si:A', standIn: true }], 0, 2), 150);
    t.frame(160);
    t.offer(1, 'B');
    t.cf.flipCue(t.cue(2, [[1, 'B']], 200, 3), 190);
    t.frame(210);
    t.frame(1010);
    expect(t.live()[1]).toBe('B');
    expect(t.flips().map((r) => [r.cue, r.flipSeq])).toEqual([
      [1, 2],
      [2, 3],
    ]);
    expect(t.layers[1]!.holdKey).toBe('');
  });

  it('a mixed cue (a real layer and a stand-in layer) flips on one frame and records the stand-in', () => {
    const t = setup();
    t.offer(0, 'A0', 'picture');
    t.cf.expectFlip({
      t: 'expectFlip',
      layers: [
        { layer: 0, key: 'A0' },
        { layer: 1, key: 'P' },
      ],
      cue: 1,
      go: 1,
    });
    t.standIn(1, 'si:F', 1);
    t.cf.flipCue(
      t.flipCue(
        1,
        [
          { layer: 0, key: 'A0' },
          { layer: 1, key: 'si:F', standIn: true },
        ],
        100,
        1,
      ),
      5,
    );
    t.frame(60);
    expect(t.live().slice(0, 2)).toEqual(['', '']);
    t.frame(100);
    expect(t.live().slice(0, 2)).toEqual(['A0', 'si:F']);
    expect(t.flips().map((r) => [r.cue, r.what])).toEqual([[1, 'standin']]);
  });

  it('a stand-in is never flipped over a cue already shown: its slot was released, the answer is missing', () => {
    const t = setup();
    t.offer(1, 'A');
    t.cf.expectFlip({ t: 'expectFlip', layers: [{ layer: 1, key: 'A' }], cue: 1, go: 1 });
    t.standIn(1, 'si:A', 1);
    t.cf.flipCue(t.cue(1, [[1, 'A']], 0, 1), 1);
    t.frame(10);
    expect(t.live()[1]).toBe('A');
    expect(t.released).toEqual(['si:A']);
    t.take();
    t.cf.flipCue(t.flipCue(1, [{ layer: 1, key: 'si:A', standIn: true }], 0, 2), 20);
    expect(t.take()).toEqual([{ t: 'flipAck', seq: 2, cue: 1, outcome: 'missing', missing: ['si:A'] }]);
    t.frame(30);
    expect(t.live()[1]).toBe('A');
    expect(t.flips()).toHaveLength(1);
  });

  it("a cue's pending stand-in never shows after its own real key presented", () => {
    const t = setup();
    t.offer(1, 'A');
    t.cf.expectFlip({ t: 'expectFlip', layers: [{ layer: 1, key: 'A' }], cue: 1, go: 1 });
    t.standIn(1, 'si:A', 1);
    t.cf.flipCue(t.flipCue(1, [{ layer: 1, key: 'si:A', standIn: true }], 100, 1), 1);
    t.cf.flipCue(t.cue(1, [[1, 'A']], 0, 2), 2);
    t.frame(10);
    expect(t.live()[1]).toBe('A');
    t.frame(110);
    expect(t.live()[1]).toBe('A');
    expect(t.flips().map((r) => r.flipSeq)).toEqual([2]);
    expect(t.released).toEqual(['si:A']);
  });

  it("an older cue's pending stand-in never shows after a newer cue's flip of that layer", () => {
    const t = setup();
    t.cf.expectFlip({ t: 'expectFlip', layers: [{ layer: 1, key: 'P' }], cue: 1, go: 1 });
    t.standIn(1, 'si:P', 1);
    t.cf.flipCue(t.flipCue(1, [{ layer: 1, key: 'si:P', standIn: true }], 500, 1), 1);
    t.offer(1, 'B');
    t.cf.flipCue(t.cue(2, [[1, 'B']], 100, 2), 2);
    t.frame(110);
    t.frame(510);
    expect(t.live()[1]).toBe('B');
    expect(t.flips().map((r) => r.cue)).toEqual([2]);
    expect(t.layers[1]!.standInKey).toBe(''); // cue 1 is neither held nor expected: released
  });

  it("an older cue's pending real flip never shows after a newer cue's stand-in on that layer", () => {
    const t = setup();
    t.offer(1, 'A');
    t.cf.flipCue(t.cue(1, [[1, 'A']], 1000, 1), 1);
    t.cf.expectFlip({ t: 'expectFlip', layers: [{ layer: 1, key: 'N' }], cue: 2, go: 2 });
    t.standIn(1, 'si:N', 2); // the held cue 1 has no stand-in: the expected cue 2 may own the slot
    t.cf.flipCue(t.flipCue(2, [{ layer: 1, key: 'si:N', standIn: true }], 0, 2), 5);
    t.frame(20);
    expect(t.live()[1]).toBe('si:N');
    t.frame(1010);
    expect(t.live()[1]).toBe('si:N');
    expect(t.flips().map((r) => r.cue)).toEqual([2]);
    expect(t.layers[1]!.holdKey).toBe('');
  });

  // The two cases below reach the stand-in branch's own drop with the older pending real flip still in place: the GO
  // expectFlip above already drops it (dropOlder), so that case alone cannot show the branch's guard is needed.
  it("a newer cue's stand-in drops an older cue's pending real flip that only an arm's expectFlip preceded", () => {
    const t = setup();
    t.offer(1, 'A');
    t.cf.flipCue(t.cue(1, [[1, 'A']], 1000, 1), 1);
    // An arm's expectFlip (go 0) is not a newer cue: cue 1's flip stays pending until the stand-in flip itself.
    t.cf.expectFlip({ t: 'expectFlip', layers: [{ layer: 1, key: 'N' }], cue: 2, go: 0 });
    t.standIn(1, 'si:N', 2);
    expect(t.layers[1]!.flipPending).toBe(true);
    t.cf.flipCue(t.flipCue(2, [{ layer: 1, key: 'si:N', standIn: true }], 0, 2), 5);
    t.frame(20);
    expect(t.live()[1]).toBe('si:N');
    t.frame(1010);
    expect(t.live()[1]).toBe('si:N');
    expect(t.flips().map((r) => r.cue)).toEqual([2]);
    expect(t.layers[1]!.holdKey).toBe('');
  });

  it("a newer GO's stand-in drops an older cue's pending real flip of a key the GO also expects", () => {
    const t = setup();
    t.offer(1, 'A');
    t.cf.flipCue(t.cue(1, [[1, 'A']], 1000, 1), 1);
    // The GO names 'A' among its targets, so its expectFlip keeps cue 1's pending flip of 'A' (dropOlder skips it).
    t.cf.expectFlip({
      t: 'expectFlip',
      layers: [
        { layer: 1, key: 'N' },
        { layer: 1, key: 'A' },
      ],
      cue: 2,
      go: 2,
    });
    t.standIn(1, 'si:N', 2);
    expect(t.layers[1]!.flipPending).toBe(true);
    t.cf.flipCue(t.flipCue(2, [{ layer: 1, key: 'si:N', standIn: true }], 0, 2), 5);
    t.frame(20);
    expect(t.live()[1]).toBe('si:N');
    t.frame(1010);
    expect(t.live()[1]).toBe('si:N'); // cue 1's 'A' never shows after cue 2's stand-in
    expect(t.flips().map((r) => r.cue)).toEqual([2]);
  });

  it("a newer GO's expectFlip drops an older cue's pending stand-in flip: the older cue never shows after it", () => {
    const t = setup();
    t.offer(1, 'A');
    t.cf.flipCue(t.cue(5, [[1, 'A']], 0, 1), 0);
    t.frame(10);
    t.cf.expectFlip({ t: 'expectFlip', layers: [{ layer: 1, key: 'F6' }], cue: 6, go: 6 });
    t.standIn(1, 'si:F6', 6);
    t.cf.flipCue(t.flipCue(6, [{ layer: 1, key: 'si:F6', standIn: true }], 170, 2, 6), 170);
    // GO 7 (pictured, nothing held): only its expectFlip reaches the render worker before the next frame
    t.cf.expectFlip(
      {
        t: 'expectFlip',
        layers: [
          { layer: 1, key: 'F7' },
          { layer: 1, key: 'P7' },
        ],
        cue: 7,
        go: 7,
      },
      172,
    );
    t.frame(180);
    t.frame(197);
    expect(t.live()[1]).toBe('A');
    expect(t.flips().map((r) => r.cue)).toEqual([5]);
  });

  it("a newer GO's expectFlip drops an older cue's acked real flip still pending", () => {
    const t = setup();
    t.offer(1, 'A');
    t.cf.flipCue(t.cue(5, [[1, 'A']], 0, 1), 0);
    t.frame(10);
    t.cf.expectFlip({ t: 'expectFlip', layers: [{ layer: 1, key: 'F6' }], cue: 6, go: 6 });
    t.offer(1, 'F6');
    t.cf.flipCue(t.cue(6, [[1, 'F6']], 165, 2), 165);
    t.cf.expectFlip(
      {
        t: 'expectFlip',
        layers: [
          { layer: 1, key: 'F7' },
          { layer: 1, key: 'P7' },
        ],
        cue: 7,
        go: 7,
      },
      168,
    );
    t.frame(180);
    expect(t.live()[1]).toBe('A');
    expect(t.flips().map((r) => r.cue)).toEqual([5]);
    expect(t.layers[1]!.holdKey).toBe('');
  });

  it("a GO seen (goSeen) drops the older cue's pending slide upgrade before the GO's own message: not drawn after the GO's receipt (GateFix3, arm M reload)", () => {
    const t = setup();
    t.offer(1, 'F5', 'fallback');
    t.cf.flipCue(t.cue(5, [[1, 'F5']], 0, 1), 0);
    t.frame(10);
    // cue 5's picture lands and its upgrade is committed (acked, pending the next frame) ...
    t.offer(1, 'P5', 'picture');
    t.cf.flipCue(t.cue(5, [[1, 'P5']], 0, 2), 20);
    // ... then GO 6 reaches the link, which tells the render worker at once; its expectFlip comes a frame later
    t.cf.goSeen({ t: 'goSeen', cue: 6, go: 6 });
    t.frame(27);
    expect(t.live()[1]).toBe('F5');
    expect(t.flips().map((r) => [r.cue, r.what])).toEqual([[5, 'fallback']]);
    expect(t.layers[1]!.holdKey).toBe('');
    t.cf.expectFlip({ t: 'expectFlip', layers: [{ layer: 1, key: 'F6' }], cue: 6, go: 6 }, 40);
    t.offer(1, 'F6', 'fallback');
    t.cf.flipCue(t.cue(6, [[1, 'F6']], 0, 3), 41);
    t.frame(44);
    expect(t.live()[1]).toBe('F6');
    expect(t.flips().map((r) => r.cue)).toEqual([5, 6]);
  });

  it('O46: each GO seen writes one seen record at its receipt (the render side of the in-frame window)', () => {
    const t = setup();
    t.cf.goSeen({ t: 'goSeen', cue: 6, go: 6 }, 31.25);
    t.cf.goSeen({ t: 'goSeen', cue: 6, go: 6 }, 32);
    t.cf.goSeen({ t: 'goSeen', cue: 7, go: 7 }, 40);
    expect(
      t
        .records()
        .filter((r) => r.kind === 'seen')
        .map((r) => [r.cue, r.go, r.at, r.frames]),
    ).toEqual([
      [6, 6, 31.25, 0],
      [7, 7, 40, 0],
    ]);
  });

  it("GateFix10: a GO's live stand-in that comes before any message of the GO is kept when the link's GO counter shows the GO", () => {
    const t = setup();
    const buf = new SharedArrayBuffer(GO_COUNTER_INTS * Int32Array.BYTES_PER_ELEMENT);
    const w = new GoCounterWriter(buf);
    t.cf.goGuard(new GoCounterReader(buf));
    t.cf.expectFlip({ t: 'expectFlip', layers: [{ layer: 1, key: 'N' }], cue: 8, go: 0 }); // the armed cue 8
    w.write(7, 3); // a GO to cue 7 reached the link; its goSeen and expectFlip are still on their way
    t.standIn(1, 'si:7', 7);
    expect(
      t.take().map((m) => [m.t, 'key' in m ? m.key : '', m.t === 'pictureGone' ? m.refusal : '']),
    ).toEqual([['pictureHeld', 'si:7', '']]);
    expect(
      t
        .records()
        .filter((r) => r.kind === 'seen')
        .map((r) => [r.cue, r.go, r.frames]),
    ).toEqual([[7, 3, 1]]);
    t.cf.goSeen({ t: 'goSeen', cue: 7, go: 3 }); // the message, later: the same GO, nothing more
    t.cf.expectFlip({ t: 'expectFlip', layers: [{ layer: 1, key: 'P' }], cue: 7, go: 3 });
    expect(t.layers[1]!.standInKey).toBe('si:7');
    expect(t.take()).toEqual([]);
  });

  it("a stand-in's slot says whether its cue's GO has come: armed no, then the GO's goSeen or expectFlip yes (S7e)", () => {
    const arm = (t: ReturnType<typeof setup>) => {
      t.cf.expectFlip({ t: 'expectFlip', layers: [{ layer: 1, key: 'P7' }], cue: 7, go: 0 });
      t.standIn(1, 'si:7', 7);
      expect(t.layers[1]!.standInKey).toBe('si:7');
      expect(t.layers[1]!.standInGo, 'armed').toBe(false);
    };
    const seen = setup();
    arm(seen);
    seen.cf.goSeen({ t: 'goSeen', cue: 7, go: 3 });
    expect(seen.layers[1]!.standInGo, "the GO's goSeen").toBe(true);
    const expected = setup();
    arm(expected);
    expected.cf.expectFlip({ t: 'expectFlip', layers: [{ layer: 1, key: 'P7' }], cue: 7, go: 3 });
    expect(expected.layers[1]!.standInGo, "the GO's expectFlip").toBe(true);
    // A stand-in that comes after its GO, then the next cue's armed one in the same slot.
    const t = setup();
    t.cf.expectFlip({ t: 'expectFlip', layers: [{ layer: 1, key: 'P7' }], cue: 7, go: 3 });
    t.standIn(1, 'si:7', 7);
    expect(t.layers[1]!.standInGo, 'it came after its GO').toBe(true);
    t.offer(1, 'P7', 'picture');
    t.cf.flipCue(t.cue(7, [[1, 'P7']], 0, 1), 10);
    t.frame(20);
    t.cf.expectFlip({ t: 'expectFlip', layers: [{ layer: 1, key: 'P8' }], cue: 8, go: 0 });
    t.standIn(1, 'si:8', 8);
    expect(t.layers[1]!.standInKey).toBe('si:8');
    expect(t.layers[1]!.standInGo, 'the next cue, armed').toBe(false);
  });

  it("a GO seen drops an older cue's pending stand-in flip on any layer and keeps the GO's own cue's pending flip", () => {
    const t = setup();
    t.offer(1, 'A');
    t.cf.flipCue(t.cue(4, [[1, 'A']], 0, 1), 0);
    t.frame(10);
    t.cf.expectFlip({ t: 'expectFlip', layers: [{ layer: 1, key: 'F5' }], cue: 5, go: 5 }, 11);
    t.standIn(1, 'si:F5', 5);
    t.cf.flipCue(t.flipCue(5, [{ layer: 1, key: 'si:F5', standIn: true }], 0, 2, 5), 12);
    t.cf.goSeen({ t: 'goSeen', cue: 6, go: 6 });
    t.frame(20);
    expect(t.live()[1]).toBe('A');
    expect(t.flips().map((r) => r.cue)).toEqual([4]);
    // a GO seen for the cue whose flip is pending (a repeated GO of it) leaves that flip alone
    t.offer(1, 'B');
    t.cf.flipCue(t.cue(7, [[1, 'B']], 0, 3), 30);
    t.cf.goSeen({ t: 'goSeen', cue: 7, go: 8 });
    t.frame(37);
    expect(t.live()[1]).toBe('B');
    expect(t.flips().map((r) => r.cue)).toEqual([4, 7]);
  });

  it("a GO seen leaves an older cue's other layers and the GO's own cue's base-path flip to the GO's own messages (rule g companions)", () => {
    const t = setup();
    t.offer(0, 'bg');
    t.offer(1, 'F5', 'fallback');
    t.cf.flipCue(
      t.cue(
        5,
        [
          [1, 'F5'],
          [0, 'bg'],
        ],
        0,
        1,
      ),
      0,
    );
    t.cf.goSeen({ t: 'goSeen', cue: 6, go: 6 });
    t.frame(10);
    // the slide layer of cue 5 was dropped; its background (which cue 6 may name as well) still flips
    expect(t.live()).toEqual(expect.arrayContaining(['bg']));
    expect(t.live()[1]).toBe('');
    expect(t.flips()).toEqual([]);
    // the base path's slide flip of the cue the GO names (a repeated GO of a plain cue) is not dropped
    t.offer(1, 'slide-8');
    t.layers[1]!.requestFlip('slide-8', 0, 0, 11);
    t.cf.baseFlip(1, 'slide-8', 0, 8);
    t.cf.goSeen({ t: 'goSeen', cue: 8, go: 9 });
    t.frame(20);
    expect(t.live()[1]).toBe('slide-8');
    expect(t.flips().map((r) => [r.cue, r.what])).toEqual([[8, 'other']]);
  });

  it("a GO seen drops an older plain cue's pending base-path slide flip: it is not drawn after the GO's receipt (GateFix3)", () => {
    const t = setup();
    t.offer(1, 'slide-4');
    t.layers[1]!.requestFlip('slide-4', 0, 0, 1);
    t.cf.baseFlip(1, 'slide-4', 0, 4);
    t.frame(10);
    t.offer(1, 'slide-5');
    t.layers[1]!.requestFlip('slide-5', 0, 0, 12);
    t.cf.baseFlip(1, 'slide-5', 0, 5);
    t.cf.goSeen({ t: 'goSeen', cue: 6, go: 6 });
    t.frame(27);
    expect(t.live()[1]).toBe('slide-4');
    expect(t.flips().map((r) => r.cue)).toEqual([4]);
    // the GO's own flip comes next and presents
    t.offer(1, 'slide-6');
    t.layers[1]!.requestFlip('slide-6', 0, 0, 30);
    t.cf.baseFlip(1, 'slide-6', 0, 6);
    t.frame(44);
    expect(t.flips().map((r) => r.cue)).toEqual([4, 6]);
  });

  it("a GO seen settles an older cue's flipCue of a key the base path already shows: no ring flip of it after the GO (GateFix3)", () => {
    const t = setup();
    // after a reload the base path shows cue 10's live-drawn slide; the race then flips the same key as its fallback
    t.offer(1, 'K10', 'fallback');
    t.layers[1]!.requestFlip('K10', 0, 0, 1);
    t.cf.baseFlip(1, 'K10', 0, 10);
    t.frame(10);
    t.cf.flipCue(t.cue(10, [[1, 'K10']], 0, 1), 12);
    // GO 11 reaches the link before the render worker's next frame
    t.cf.goSeen({ t: 'goSeen', cue: 11, go: 11 });
    t.frame(27);
    expect(t.flips().map((r) => [r.cue, r.what, r.go])).toEqual([[10, 'other', 0]]);
    expect(t.layers[1]!.holdKey).toBe('');
  });

  it('a base-path flip of the key already live (a re-send: no flip happens) records no ring flip (GateFix3)', () => {
    const t = setup();
    t.offer(1, 'K');
    t.layers[1]!.requestFlip('K', 0, 0, 1);
    t.cf.baseFlip(1, 'K', 0, 10);
    t.frame(10);
    expect(t.flips().map((r) => [r.cue, r.at])).toEqual([[10, 10]]);
    // the link sends the same slide again (a fade change after the cover came down): the stack ignores it
    t.layers[1]!.requestFlip('K', 0, 300, 15);
    t.cf.baseFlip(1, 'K', 0, 10);
    t.frame(27);
    t.frame(44);
    expect(t.flips().map((r) => [r.cue, r.at])).toEqual([[10, 10]]);
  });

  it("the next cue's arm (expectFlip go 0) keeps the live cue's pending stand-in flip", () => {
    const t = setup();
    t.offer(1, 'A');
    t.cf.flipCue(t.cue(5, [[1, 'A']], 0, 1), 0);
    t.frame(10);
    t.cf.expectFlip({ t: 'expectFlip', layers: [{ layer: 1, key: 'F6' }], cue: 6, go: 6 });
    t.standIn(1, 'si:F6', 6);
    t.cf.flipCue(t.flipCue(6, [{ layer: 1, key: 'si:F6', standIn: true }], 170, 2, 6), 170);
    t.cf.expectFlip({ t: 'expectFlip', layers: [{ layer: 1, key: 'P7' }], cue: 7, go: 0 }, 172);
    t.frame(180);
    expect(t.live()[1]).toBe('si:F6');
  });

  it("a base-path flip (a plain GO) drops an older cue's pending stand-in flip on the slide layer", () => {
    const t = setup();
    const S = 1;
    t.offer(S, 'A');
    t.cf.flipCue(t.cue(5, [[S, 'A']], 0, 1), 0);
    t.frame(10);
    t.cf.expectFlip({ t: 'expectFlip', layers: [{ layer: S, key: 'F6' }], cue: 6, go: 6 });
    t.standIn(S, 'si:F6', 6);
    t.cf.flipCue(t.flipCue(6, [{ layer: S, key: 'si:F6', standIn: true }], 170, 2, 6), 170);
    // GO 7, plain and not armed: main's flip of slide-7 (content not there yet)
    t.layers[S]!.requestFlip('slide-7', 172, 0, 172);
    t.cf.baseFlip(S, 'slide-7', 172, 7);
    t.frame(180);
    t.frame(197);
    expect(t.live()[S]).toBe('A');
    expect(t.flips().map((r) => r.cue)).toEqual([5]);
  });

  it("the live cue's late picture is not evicted by the next cue's arm before the link flips it (Q119; arm Q2 at 3840)", () => {
    const t = setup();
    const S = 1;
    const meta = (cue: number) => ({ what: 'picture' as const, cue });
    // GO 10 not ready: its live-drawn slide (Q148) flips with a fade and presents; the cue is live on it.
    t.offer(S, 'F10');
    t.cf.flipCue({ ...t.cue(10, [[S, 'F10']], 0, 1), fadeMs: 300 }, 0);
    t.frame(0);
    expect(t.live()[S]).toBe('F10');
    // The link arms the next cue (go 0) at once.
    t.cf.expectFlip({ t: 'expectFlip', layers: [{ layer: S, key: 'P11' }], cue: 11, go: 0 }, 5);
    // GO 10's picture lands during the fade (queued), then the next cue's armed picture.
    t.cf.offer(S, { key: 'P10', kind: SRC_BITMAP, bitmap: { id: 'P10' } }, 260, meta(10));
    t.take();
    t.cf.offer(S, { key: 'P11', kind: SRC_BITMAP, bitmap: { id: 'P11' } }, 310, meta(11));
    const out = t.take();
    expect(
      out.filter((m) => m.t === 'pictureGone' && m.key === 'P10'),
      "the live cue's picture was evicted by the next cue's arm",
    ).toEqual([]);
    expect(out.map((m) => [m.t, 'key' in m ? m.key : '', m.t === 'pictureGone' ? m.why : ''])).toEqual([
      ['pictureGone', 'P11', 'refused'],
    ]);
    // The link flips the late picture: it is held, flips, presents; the hold is released.
    t.cf.flipCue(t.cue(10, [[S, 'P10']], 360, 2), 360);
    expect(t.take().filter((m) => m.t === 'flipAck')).toMatchObject([{ outcome: 'ok' }]);
    t.frame(400);
    expect(t.live()[S]).toBe('P10');
    expect(t.layers[S]!.holdKey).toBe('');
  });

  it("a late picture's protection ends with a newer GO or a plain GO: an older cue's picture never blocks a newer arm", () => {
    const t = setup();
    const S = 1;
    t.offer(S, 'F10');
    t.cf.flipCue(t.cue(10, [[S, 'F10']], 0, 1), 0);
    t.frame(0);
    t.cf.offer(S, { key: 'P10', kind: SRC_BITMAP, bitmap: { id: 'P10' } }, 20, { what: 'picture', cue: 10 });
    expect(t.layers[S]!.holdKey).toBe('P10');
    // A newer GO (go > 0) before the link flipped it: the older cue's picture is not protected any more.
    t.cf.expectFlip({ t: 'expectFlip', layers: [{ layer: S, key: 'F12' }], cue: 12, go: 12 }, 30);
    expect(t.layers[S]!.holdKey).toBe('');
    // The same after a plain GO (main's flip).
    const u = setup();
    u.offer(S, 'F10');
    u.cf.flipCue(u.cue(10, [[S, 'F10']], 0, 1), 0);
    u.frame(0);
    u.cf.offer(S, { key: 'P10', kind: SRC_BITMAP, bitmap: { id: 'P10' } }, 20, { what: 'picture', cue: 10 });
    u.cf.baseFlip(S, 'slide-11', 30, 11);
    expect(u.layers[S]!.holdKey).toBe('');
    // A picture of a cue that is not the live one is never protected this way.
    const v = setup();
    v.offer(S, 'F10');
    v.cf.flipCue(v.cue(10, [[S, 'F10']], 0, 1), 0);
    v.frame(0);
    v.cf.offer(S, { key: 'P11', kind: SRC_BITMAP, bitmap: { id: 'P11' } }, 20, { what: 'picture', cue: 11 });
    expect(v.layers[S]!.holdKey).toBe('');
  });

  it('an offer evicted by a later one is reported gone before the newcomer is held, on one seq', () => {
    const t = setup();
    t.offer(1, 'A');
    t.take();
    t.offer(1, 'B'); // A was armed and unprotected: evicted
    const out = t.take();
    expect(out.map((m) => [m.t, 'key' in m ? m.key : '', m.t === 'pictureGone' ? m.why : ''])).toEqual([
      ['pictureGone', 'A', 'evicted'],
      ['pictureHeld', 'B', ''],
    ]);
    expect(out.map((m) => ('seq' in m ? m.seq : -1))).toEqual([1, 2]);
  });

  it('every refusal names its rule (GateFix10: the link trace says which one fired)', () => {
    const t = setup();
    const refusals = () =>
      t.take().flatMap((m) => (m.t === 'pictureGone' ? [[m.key, m.slot, m.why, m.refusal]] : []));
    t.standIn(1, 'si:a', 4); // cue 4 is neither held nor expected
    expect(refusals()).toEqual([['si:a', 'standIn', 'refused', 'not-owner']]);
    t.cf.expectFlip({ t: 'expectFlip', layers: [{ layer: 1, key: 'P' }], cue: 4, go: 4 });
    t.cf.offer(1, { key: 'si:b', kind: SRC_BITMAP, bitmap: null }, 5, { standIn: { cue: 4 } }); // no bitmap
    expect(refusals()).toEqual([['si:b', 'standIn', 'refused', 'host']]);
    t.standIn(1, 'plain', 4); // not a stand-in key
    t.standIn(9, 'si:c', 4); // no such layer
    expect(refusals()).toEqual([
      ['plain', 'standIn', 'refused', 'malformed'],
      ['si:c', 'standIn', 'refused', 'malformed'],
    ]);
    t.cf.refuse(1, { key: 'pic|d', kind: SRC_BITMAP, bitmap: { id: 'pic|d' } }, 6); // does not fit the frame
    expect(refusals()).toEqual([['pic|d', 'stack', 'refused', 'fit']]);
  });

  it('a key that was shown is never reported gone', () => {
    const t = setup();
    t.offer(1, 'A');
    t.cf.flipCue(t.cue(1, [[1, 'A']], 0), 1);
    t.frame(10);
    t.offer(1, 'B');
    t.cf.flipCue(t.cue(2, [[1, 'B']], 20), 11);
    t.frame(30);
    t.take();
    t.offer(1, 'C'); // A (armed, shown) leaves
    expect(t.take().filter((m) => m.t === 'pictureGone')).toEqual([]);
  });

  it('a key evicted by a flip (the queue promoted over it) is reported gone at the frame', () => {
    const t = setup();
    t.offer(1, 'A');
    t.cf.expectFlip({ t: 'expectFlip', layers: [{ layer: 1, key: 'A' }], cue: 1, go: 1 });
    t.offer(1, 'B'); // queued behind the protected A
    t.take();
    t.cf.flipCue(t.cue(2, [[1, 'B']], 40, 3), 30); // B from the queue: A is let go without being shown
    t.frame(40);
    expect(t.live()[1]).toBe('B');
    const gone = t.take().filter((m) => m.t === 'pictureGone');
    expect(gone).toEqual([
      { t: 'pictureGone', layer: 1, key: 'A', at: 40, seq: 2, slot: 'stack', why: 'evicted' },
    ]);
  });

  it('content of an older asset generation arriving after a newer one is closed, not stacked or slotted (C6)', () => {
    const t = setup();
    t.cf.offer(1, { key: 'N', kind: SRC_BITMAP, bitmap: { id: 'N' } }, 1, { what: 'picture', gen: 4 });
    t.take();
    t.cf.offer(1, { key: 'O', kind: SRC_BITMAP, bitmap: { id: 'O' } }, 2, { what: 'picture', gen: 3 });
    t.cf.offer(2, { key: 'si:O', kind: SRC_BITMAP, bitmap: { id: 'si:O' } }, 3, {
      what: 'standin',
      standIn: { cue: 5 },
      gen: 3,
    });
    expect(t.released).toEqual(['O', 'si:O']);
    expect(t.layers[1]!.heldKeys().armed).toBe('N');
    expect(t.layers[2]!.standInKey).toBe('');
    expect(t.take()).toEqual([]);
    // The same generation, a newer one, and main's content (no generation) are taken as before.
    t.cf.offer(1, { key: 'S', kind: SRC_BITMAP, bitmap: { id: 'S' } }, 4, { what: 'picture', gen: 4 });
    t.cf.offer(2, { key: 'M', kind: SRC_BITMAP, bitmap: { id: 'M' } }, 5);
    t.cf.offer(3, { key: 'P', kind: SRC_BITMAP, bitmap: { id: 'P' } }, 6, { what: 'picture', gen: 5 });
    // (S evicts the unprotected N: that pictureGone is the stack's, as for any later offer.)
    expect(t.take().map((m) => [m.t, 'key' in m ? m.key : ''])).toEqual([
      ['pictureGone', 'N'],
      ['pictureHeld', 'S'],
      ['pictureHeld', 'M'],
      ['pictureHeld', 'P'],
    ]);
  });

  it('held and gone stay bounded: 1,000 offers on one layer keep at most two unshown keys', () => {
    const t = setup();
    for (let i = 0; i < 1000; i++) t.offer(1, `k${i}`);
    const kept = (t.cf as unknown as { kept: unknown[][] }).kept[1]!;
    expect(kept.length).toBeLessThanOrEqual(2);
    const seqs = t.take().map((m) => ('seq' in m ? m.seq : -1));
    expect(seqs).toEqual(seqs.map((_, i) => i));
  });
});
