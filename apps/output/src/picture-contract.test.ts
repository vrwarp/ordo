import type { FromAsset, FromRender, ToAsset, ToRender } from '@ordo/renderer/messages.ts';
import { describe, expect, expectTypeOf, it } from 'vitest';
import {
  type AssetBeat,
  type ContentWhat,
  type ExpectFlip,
  type FallbackFields,
  type FlipAck,
  type FlipCue,
  isLiveRank,
  isStandInKey,
  type JobSpan,
  type PictureGone,
  type PictureHeld,
  type PictureJob,
  type PictureReport,
  pictureSwitch,
  RANK_LIVE_FALLBACK,
  RANK_LIVE_PICTURE,
  RANK_LIVE_STANDIN,
  RANK_NEXT_PICTURE,
  RANK_OTHER,
  type RingRecord,
  type RingSnapshot,
  type StandInReport,
  standInKey,
  WHAT_ORDER,
  worstWhat,
} from './picture-contract.ts';
import { assetSideContract, renderSideContract } from './picture-contract.suite.test-util.ts';
import {
  type AssetIn,
  FAKE_ASSET_CAPS,
  FAKE_RENDER_CAPS,
  FakeAssetSide,
  FakeRenderSide,
  fallbackSend,
  ManualClock,
  pictureJob,
  standInSend,
} from './picture-fakes.test-util.ts';

/** B1 T0 and the contract freeze: the contract's messages are in the worker unions, and the fakes pass the suite. */

describe('picture contract types', () => {
  it('the B1 variants are part of the worker message unions', () => {
    expectTypeOf<FlipCue>().toMatchTypeOf<ToRender>();
    expectTypeOf<ExpectFlip>().toMatchTypeOf<ToRender>();
    expectTypeOf<{ t: 'ring' }>().toMatchTypeOf<ToRender>();
    expectTypeOf<FlipAck>().toMatchTypeOf<FromRender>();
    expectTypeOf<PictureHeld>().toMatchTypeOf<FromRender>();
    expectTypeOf<PictureGone>().toMatchTypeOf<FromRender>();
    expectTypeOf<{ t: 'ring'; ring: RingSnapshot }>().toMatchTypeOf<FromRender>();
    expectTypeOf<{ t: 'picture'; job: PictureJob }>().toMatchTypeOf<ToAsset>();
    expectTypeOf<{ t: 'watch'; gen: number; beatMs: number; sliceMs: number }>().toMatchTypeOf<ToAsset>();
    expectTypeOf<{ t: 'rerank'; items: [] }>().toMatchTypeOf<ToAsset>();
    expectTypeOf<{ t: 'admit'; goAt: null; windowMs: 0; go: 0 }>().toMatchTypeOf<ToAsset>();
    expectTypeOf<{ t: 'stall'; ms: number }>().toMatchTypeOf<ToAsset>();
    expectTypeOf<PictureReport>().toMatchTypeOf<FromAsset>();
    expectTypeOf<StandInReport>().toMatchTypeOf<FromAsset>();
    expectTypeOf<AssetBeat>().toMatchTypeOf<FromAsset>();
    expectTypeOf<JobSpan>().toMatchTypeOf<FromAsset>();
    // Every message a fake takes is a real ToAsset member (the fakes speak the frozen unions).
    expectTypeOf<AssetIn>().toMatchTypeOf<ToAsset>();
    expectTypeOf<Extract<ToAsset, { t: 'job' }>['fallback']>().toEqualTypeOf<FallbackFields | undefined>();
    expectTypeOf<Extract<ToAsset, { t: 'standIn' }>['meta']['key']>().toEqualTypeOf<string>();
  });

  it('the frozen fields are required (a field made optional fails the typecheck here)', () => {
    expectTypeOf<PictureJob['job']>().toEqualTypeOf<number>();
    expectTypeOf<PictureJob['go']>().toEqualTypeOf<number>();
    expectTypeOf<FallbackFields['rank']>().toEqualTypeOf<0>();
    expectTypeOf<RingRecord['what']>().toEqualTypeOf<ContentWhat>();
    expectTypeOf<JobSpan['kind']>().toEqualTypeOf<
      'picture' | 'fallback' | 'standin' | 'slide' | 'image' | 'warm' | 'other'
    >();
    // @ts-expect-error a watch without sliceMs is not a contract message
    const w: ToAsset = { t: 'watch', gen: 1, beatMs: 40 };
    // @ts-expect-error a flipCue without go is not a contract message
    const f: ToRender = { t: 'flipCue', layers: [], at: 0, fadeMs: 0, cue: 1, seq: 1 };
    // @ts-expect-error a pictureHeld without slot is not a contract message
    const h: FromRender = {
      t: 'pictureHeld',
      layer: 1,
      key: 'k',
      at: 0,
      seq: 0,
      cue: -1,
      job: 0,
      what: 'other',
    };
    // @ts-expect-error a fallback send without its ids is not a contract message
    const j: ToAsset = { t: 'job', job: fallbackSend('F', 'P').job, fallback: { fallbackFor: 'P', rank: 0 } };
    expect([w, f, h, j]).toHaveLength(4);
  });

  it('ranks order the live stand-in, then the live fallback first, and admit only those and R1 as live', () => {
    expect([RANK_LIVE_STANDIN, RANK_LIVE_FALLBACK, RANK_LIVE_PICTURE, RANK_NEXT_PICTURE, RANK_OTHER]).toEqual(
      [-1, 0, 1, 2, 3],
    );
    expect(([-1, 0, 1, 2, 3] as const).map((r) => isLiveRank(r))).toEqual([true, true, true, false, false]);
  });

  it('stand-in keys: one prefix, never a real key (D2)', () => {
    expect(standInKey('fb|1')).toBe('si:fb|1');
    expect(isStandInKey('si:x')).toBe(true);
    expect(isStandInKey('x')).toBe(false);
    expect(isStandInKey(standInKey(standInKey('x')))).toBe(true);
    expect(isStandInKey(standInKey(''))).toBe(true);
  });

  it("worstWhat: a cue's flip carries the worst content of its layers (D8: one spelling 'standin')", () => {
    expect(worstWhat(['picture', 'standin'])).toBe('standin');
    expect(worstWhat(['picture', 'fallback'])).toBe('fallback');
    expect(worstWhat(['other', 'picture'])).toBe('picture');
    expect(worstWhat([])).toBe('other');
    expect(new Set(WHAT_ORDER).size).toBe(4);
    expect(WHAT_ORDER).toEqual(['standin', 'fallback', 'picture', 'other']);
  });

  it("the switch: only 'off' turns pictures off", () => {
    expect(pictureSwitch('off')).toBe('off');
    for (const v of [null, '', 'on', 'OFF', '0', 'false']) expect(pictureSwitch(v)).toBe('on');
  });
});

describe('manual clock', () => {
  it('runs timers in time order, ties in the order set, repeating ones on their period', () => {
    const c = new ManualClock();
    const log: string[] = [];
    c.after(10, () => log.push(`a${c.now()}`));
    c.after(10, () => log.push(`b${c.now()}`));
    const stop = c.every(4, () => log.push(`e${c.now()}`));
    c.after(5, () => c.after(1, () => log.push(`n${c.now()}`)));
    c.advance(12);
    stop();
    c.advance(20);
    expect(log).toEqual(['e4', 'n6', 'e8', 'a10', 'b10', 'e12']);
    expect(c.now()).toBe(32);
  });
});

/**
 * The fakes' own rules that the shared suite does not pin (guidance 45 F-cases), and their test switches: each
 * switch models a defect and the case shows the fake catches it (a switch that bites nothing is a weak fake).
 */
describe('the fakes (their own cases)', () => {
  const watched = (o: ConstructorParameters<typeof FakeAssetSide>[0] = {}) => {
    const a = new FakeAssetSide(o);
    a.send({ t: 'watch', gen: 1, beatMs: 40, sliceMs: 50 });
    a.take();
    return a;
  };

  it('a live fallback draws beside a decode in flight (their own slots); one shared pool makes it wait', () => {
    const run = (shared: boolean) => {
      const a = new FakeAssetSide({ durationOf: (k) => (k === 'p' ? 100 : 20) });
      a.sharedSlots = shared;
      a.send({ t: 'watch', gen: 1, beatMs: 1000, sliceMs: 50 });
      a.send({ t: 'picture', job: pictureJob('p', { gen: 1 }) });
      a.advance(10);
      a.send(fallbackSend('f', 'q', { gen: 1, job: 2, go: 1 }));
      a.advance(200);
      const out = a.take();
      return (out.find((m) => m.t === 'span' && m.key === 'f' && m.phase === 'start') as JobSpan).at;
    };
    expect(run(false)).toBe(10);
    expect(run(true)).toBe(100); // the switch (one pool) bites: the fallback waits for the decode
  });

  it('cancelled in flight, resent, cancelled again: the second cancel reaches the new job (running by job, not key)', () => {
    const a = watched({ slots: 2, durationOf: () => 50 });
    a.send({ t: 'picture', job: pictureJob('x', { gen: 1, job: 5 }) });
    a.send({ t: 'cancel', keys: ['x'] });
    a.send({ t: 'picture', job: pictureJob('x', { gen: 1, job: 6 }) });
    a.send({ t: 'cancel', keys: ['x'] });
    a.advance(200);
    const out = a.take();
    expect(out.filter((m) => m.t === 'picture')).toEqual([]);
    expect(
      out.filter((m) => m.t === 'span' && m.phase === 'end').map((m) => (m as JobSpan).cancelled),
    ).toEqual([true, true]);
    expect(a.bitmaps()).toEqual({ created: 2, closed: 2 });
  });

  it('refused undecoded (w 0, h 0, w 1921) and refused after decode (bitmap closed, a span, no delivery)', () => {
    const a = watched({ oversizeOf: (k) => k === 'o' });
    for (const [k, w, h] of [
      ['z', 0, 1080],
      ['y', 1920, 0],
      ['b', 1921, 1080],
    ] as const)
      a.send({ t: 'picture', job: pictureJob(k, { w, h, gen: 1 }) });
    a.send({ t: 'picture', job: pictureJob('o', { gen: 1 }) });
    a.advance(100);
    const out = a.take();
    expect(out.filter((m) => m.t === 'picture').map((m) => [m.key, (m as PictureReport).outcome])).toEqual([
      ['z', 'refused'],
      ['y', 'refused'],
      ['b', 'refused'],
      ['o', 'refused'],
    ]);
    expect(out.filter((m) => m.t === 'span').map((m) => m.key)).toEqual(['o', 'o']);
    expect(a.bitmaps()).toEqual({ created: 1, closed: 1 });
  });

  it('a stand-in has its own order: a live one is delivered between two slices of a long fallback', () => {
    const a = watched({ durationOf: (k) => (k === 'f' ? 100 : 5) });
    a.send({ t: 'picture', job: pictureJob('p', { gen: 1 }) });
    a.send(fallbackSend('f', 'p', { gen: 1, job: 2, go: 1 }));
    a.advance(10);
    a.send(standInSend('f', { gen: 1, job: 3, go: 1 }));
    a.advance(200);
    const out = a.take();
    const si = out.findIndex((m) => m.t === 'standIn');
    const done = out.findIndex((m) => m.t === 'done');
    expect(out[si]).toMatchObject({ outcome: 'delivered', drawStartAt: 50, drawEndAt: 55 });
    expect(si).toBeLessThan(done);
  });

  it('a stand-in failure reports a StandInReport error; a cancelled stand-in never reports', () => {
    const a = watched({ failOf: (k) => (k === standInKey('e') ? 'no face' : undefined) });
    a.send(standInSend('e', { gen: 1, job: 1 }));
    a.advance(50);
    expect(a.take().filter((m) => m.t === 'standIn')).toEqual([
      expect.objectContaining({ key: standInKey('e'), outcome: 'error', error: 'no face', job: 1 }),
    ]);
    const b = watched({ durationOf: () => 30 });
    b.send({ t: 'admit', goAt: 100, windowMs: 100, go: 0 }); // an armed stand-in waits in [0, 200)
    b.send(standInSend('c', { gen: 1, job: 2, role: 'armed' }));
    b.send({ t: 'cancel', keys: [standInKey('c')] });
    b.advance(500);
    expect(b.take().filter((m) => m.t === 'standIn' || m.t === 'span')).toEqual([]);
  });

  it('admit: a newer admit replaces the older timer; ignoreAdmit lets an armed job start inside the window', () => {
    const a = watched({ durationOf: () => 20 });
    a.send({ t: 'admit', goAt: 300, windowMs: 200, go: 0 }); // [100, 500)
    a.advance(120);
    a.send({ t: 'picture', job: pictureJob('a', { gen: 1, job: 1 }) });
    a.advance(30); // 150
    expect(a.started).toEqual([]);
    a.send({ t: 'admit', goAt: 1000, windowMs: 200, go: 0 }); // [800, 1200): a may start now
    expect(a.started).toEqual(['a']);
    a.advance(400); // past the old window's end: nothing fires into the new one
    a.send({ t: 'picture', job: pictureJob('b', { gen: 1, job: 2 }) }); // 550: before the window
    a.advance(300); // 850: inside
    a.send({ t: 'picture', job: pictureJob('c', { gen: 1, job: 3 }) });
    a.advance(349); // 1199
    expect(a.started).toEqual(['a', 'b']);
    a.advance(1); // 1200
    expect(a.started).toEqual(['a', 'b', 'c']);
    const off = watched({ durationOf: () => 20 });
    off.ignoreAdmit = true;
    off.send({ t: 'admit', goAt: 300, windowMs: 200, go: 0 });
    off.advance(150);
    off.send({ t: 'picture', job: pictureJob('a', { gen: 1, job: 1 }) });
    expect(off.started).toEqual(['a']);
  });

  it('a parked (admission-held) picture cancelled before its window ends is closed and never reported', () => {
    const a = watched({ durationOf: () => 100 });
    a.send({ t: 'picture', job: pictureJob('a', { gen: 1, job: 1 }) }); // 0-100
    a.send({ t: 'admit', goAt: 300, windowMs: 250, go: 0 }); // [50, 550)
    a.advance(200);
    expect(a.take().filter((m) => m.t === 'picture')).toEqual([]);
    a.send({ t: 'cancel', keys: ['a'] });
    a.advance(1000);
    expect(a.take().filter((m) => m.t === 'picture')).toEqual([]);
    expect(a.bitmaps()).toEqual({ created: 1, closed: 1 });
  });

  it('the render fake: a key replaced after it was shown is closed but not reported gone', () => {
    const r = new FakeRenderSide();
    r.offer(1, 'A', 0);
    r.send({ t: 'flipCue', layers: [{ layer: 1, key: 'A' }], at: 0, fadeMs: 0, cue: 1, seq: 1, go: 1 }, 0);
    r.frame(1, 16);
    r.offer(1, 'B', 2);
    r.send({ t: 'flipCue', layers: [{ layer: 1, key: 'B' }], at: 10, fadeMs: 0, cue: 2, seq: 2, go: 2 }, 3);
    r.frame(17, 16);
    r.take();
    r.offer(1, 'C', 20); // replaces the armed A (shown before): no pictureGone for A
    expect(r.take().filter((m) => m.t === 'pictureGone')).toEqual([]);
    expect(r.held(1)).toEqual({ live: 'B', armed: 'C', queued: '' });
  });

  it('the render fake honours the clock offset: FlipCue.at is hub time', () => {
    const r = new FakeRenderSide(65_536, 1000);
    r.offer(1, 'A', 0);
    r.send({ t: 'flipCue', layers: [{ layer: 1, key: 'A' }], at: 1100, fadeMs: 0, cue: 1, seq: 1, go: 1 }, 0);
    r.frame(50, 16);
    expect(r.held(1).live).toBe('');
    r.frame(100, 16);
    expect(r.held(1).live).toBe('A');
  });
});

renderSideContract('fake', (cap) => new FakeRenderSide(cap), FAKE_RENDER_CAPS);
assetSideContract('fake', (o) => new FakeAssetSide(o), FAKE_ASSET_CAPS);
