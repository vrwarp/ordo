import type { AssetJob, FromAsset, FromRender, ToAsset, ToRender } from '@ordo/renderer/messages.ts';
import { describe, expect, expectTypeOf, it } from 'vitest';
import {
  type AssetBeat,
  type ExpectFlip,
  type FlipAck,
  type FlipCue,
  isLiveRank,
  type JobSpan,
  type PictureHeld,
  type PictureJob,
  type PictureReport,
  pictureSwitch,
  RANK_LIVE_FALLBACK,
  RANK_LIVE_PICTURE,
  RANK_NEXT_PICTURE,
  RANK_OTHER,
  type RingSnapshot,
} from './picture-contract.ts';
import { FakeAssetSide, FakeRenderSide, ManualClock } from './picture-fakes.test-util.ts';
import { assetSideContract, renderSideContract } from './picture-contract.suite.test-util.ts';

/** B1 T0: the contract's messages are in the worker unions, and the fakes pass the shared contract suite. */

describe('picture contract types', () => {
  it('the B1 variants are part of the worker message unions', () => {
    expectTypeOf<FlipCue>().toMatchTypeOf<ToRender>();
    expectTypeOf<ExpectFlip>().toMatchTypeOf<ToRender>();
    expectTypeOf<{ t: 'ring' }>().toMatchTypeOf<ToRender>();
    expectTypeOf<FlipAck>().toMatchTypeOf<FromRender>();
    expectTypeOf<PictureHeld>().toMatchTypeOf<FromRender>();
    expectTypeOf<{ t: 'ring'; ring: RingSnapshot }>().toMatchTypeOf<FromRender>();
    expectTypeOf<{ t: 'picture'; job: PictureJob }>().toMatchTypeOf<ToAsset>();
    expectTypeOf<{ t: 'watch'; gen: number; beatMs: number }>().toMatchTypeOf<ToAsset>();
    expectTypeOf<{ t: 'stall'; ms: number }>().toMatchTypeOf<ToAsset>();
    expectTypeOf<PictureReport>().toMatchTypeOf<FromAsset>();
    expectTypeOf<AssetBeat>().toMatchTypeOf<FromAsset>();
    expectTypeOf<JobSpan>().toMatchTypeOf<FromAsset>();
    expectTypeOf<Extract<AssetJob, { kind: 'slide' }>['fallbackFor']>().toEqualTypeOf<string | undefined>();
    expectTypeOf<Extract<ToAsset, { t: 'job' }>['rank']>().toEqualTypeOf<0 | 1 | 2 | 3 | undefined>();
  });

  it('ranks order the live fallback first and admit only R0 and R1 as live', () => {
    expect([RANK_LIVE_FALLBACK, RANK_LIVE_PICTURE, RANK_NEXT_PICTURE, RANK_OTHER]).toEqual([0, 1, 2, 3]);
    expect([0, 1, 2, 3].map((r) => isLiveRank(r as 0))).toEqual([true, true, false, false]);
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

renderSideContract('fake', (cap) => new FakeRenderSide(cap));
assetSideContract('fake', (o) => new FakeAssetSide(o));
