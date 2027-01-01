import type { Cue } from '@ordo/domain';
import { describe, expect, it } from 'vitest';
import { wentOn } from '../src/lib/followLive.ts';

const cue = (itemId: string, slideId: string, index: number): Cue => ({
  index,
  itemId,
  itemIndex: itemId === 'a' ? 0 : 1,
  kind: 'slide',
  label: slideId,
  slideId,
});
const list = (...c: [string, string][]) => c.map(([i, s], n) => cue(i, s, n));

describe('Follow live with an order open', () => {
  const cues = list(['a', 'v1'], ['a', 'c'], ['a', 'c'], ['b', 'x']);

  it('a GO is followed, to the same slide again too', () => {
    expect(wentOn({ cues, live: undefined }, { cues, live: 0 })).toBe(true);
    expect(wentOn({ cues, live: 0 }, { cues, live: 1 })).toBe(true);
    expect(wentOn({ cues, live: 1 }, { cues, live: 2 })).toBe(true);
    expect(wentOn({ cues, live: 2 }, { cues, live: 3 })).toBe(true);
  });

  it('a new order around the slide that is on is not', () => {
    const more = list(['a', 'c'], ['a', 'v1'], ['a', 'c'], ['b', 'x']);
    expect(wentOn({ cues, live: 0 }, { cues: more, live: 1 })).toBe(false);
    expect(wentOn({ cues, live: 3 }, { cues: list(['a', 'v1'], ['b', 'x']), live: 1 })).toBe(false);
  });

  it('nothing on, or nothing new: not', () => {
    expect(wentOn({ cues, live: 1 }, { cues, live: 1 })).toBe(false);
    expect(wentOn({ cues, live: 1 }, { cues, live: undefined })).toBe(false);
  });
});
