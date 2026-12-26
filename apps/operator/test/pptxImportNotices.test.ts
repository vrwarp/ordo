/**
 * 0.16.0 design/29 W7 (HD-4, a deck split into parts) and W8 (HD-5, slides left for the finish-later job): the import
 * card's lines, read from the hub's result. A hub that does not send the fields (the switches off, an older hub)
 * shows neither.
 */
import { describe, expect, it } from 'vitest';
import { finishLaterLine, readNativeResult, splitLine } from '../src/lib/pptxImport.ts';

const base = {
  presentationId: 'p1',
  slides: 2000,
  native: 2000,
  hybrid: 0,
  picture: 0,
  compact: 0,
  pending: 0,
};

describe('W7 split line', () => {
  it('names every part, in W7 wording', () => {
    expect(splitLine({ listed: 2350, titles: ['Hymnal (part 1 of 2)', 'Hymnal (part 2 of 2)'] })).toBe(
      'This file has 2,350 slides. ordo imported it as 2 presentations: “Hymnal (part 1 of 2)” and “Hymnal (part 2 of 2)”.',
    );
    expect(
      splitLine({ listed: 4100, titles: ['D (part 1 of 3)', 'D (part 2 of 3)', 'D (part 3 of 3)'] }),
    ).toBe(
      'This file has 4,100 slides. ordo imported it as 3 presentations: “D (part 1 of 3)”, “D (part 2 of 3)” and “D (part 3 of 3)”.',
    );
  });
  it('none without a split', () => {
    expect(splitLine(undefined)).toBe('');
  });
  it('read from the result, bounded; absent from an older hub', () => {
    expect(readNativeResult(base)?.split).toBeUndefined();
    const r = readNativeResult({ ...base, split: { listed: 4100, titles: ['a', 'b', 'c', 42] } });
    expect(r?.split).toEqual({ listed: 4100, titles: ['a', 'b', 'c'] });
    expect(
      readNativeResult({ ...base, split: { listed: 4100, titles: Array(50).fill('x') } })?.split?.titles,
    ).toHaveLength(5);
  });
});

describe('W8 finish-later line', () => {
  it('a range, in W8 wording', () => {
    expect(finishLaterLine({ from: 1201, to: 1581 })).toBe(
      'This file took a long time to read. Slides 1,201 to 1,581 show only their text for now; ordo will finish them when the hub is not busy (never during a service).',
    );
  });
  it('one slide', () => {
    expect(finishLaterLine({ from: 7, to: 7 })).toBe(
      'This file took a long time to read. Slide 7 shows only its text for now; ordo will finish it when the hub is not busy (never during a service).',
    );
  });
  it('none without the field; read from the result', () => {
    expect(finishLaterLine(undefined)).toBe('');
    expect(readNativeResult(base)?.finishLater).toBeUndefined();
    expect(readNativeResult({ ...base, finishLater: { from: 3, to: 9 } })?.finishLater).toEqual({
      from: 3,
      to: 9,
    });
    expect(readNativeResult({ ...base, finishLater: { from: 9, to: 3 } })?.finishLater).toBeUndefined();
  });
});
