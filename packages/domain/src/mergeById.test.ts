import { describe, expect, it } from 'vitest';
import { mergeById } from './mergeById.ts';

const a = { id: 'a', name: 'Main', x: 0 };
const b = { id: 'b', name: 'Stream', x: 0 };
const c = { id: 'c', name: 'Lobby', x: 0 };

describe('mergeById', () => {
  it('keeps what each side changed, field by field and thing by thing', () => {
    expect(mergeById({ muted: false, db: 0 }, { muted: false, db: -6 }, { muted: true, db: 0 })).toEqual({
      muted: true,
      db: -6,
    });
    expect(mergeById([a], [{ ...a, name: 'Hall' }], [{ ...a, x: 1920 }, b])).toEqual([
      { id: 'a', name: 'Hall', x: 1920 },
      b,
    ]);
  });
  it('takes the last save where both changed one field, and takes nested objects whole', () => {
    expect(mergeById({ n: 1 }, { n: 2 }, { n: 3 })).toEqual({ n: 2 });
    expect(mergeById({ o: { p: 1, q: 1 } }, { o: { p: 2, q: 1 } }, { o: { p: 1, q: 2 } })).toEqual({
      o: { p: 2, q: 1 },
    });
  });
  it('keeps things added on both sides', () => {
    expect(
      mergeById([a], [a, b], [a, c])
        .map((x) => x.id)
        .sort(),
    ).toEqual(['a', 'b', 'c']);
  });
  it('drops what either side took out, but not what the other changed meanwhile there', () => {
    expect(mergeById([a, b], [a], [a, { ...b, x: 5 }])).toEqual([a]);
    expect(mergeById([a, b], [{ ...a, x: 1 }, b], [a])).toEqual([{ ...a, x: 1 }]);
    expect(mergeById([a, b], [a, { ...b, x: 5 }], [a])).toEqual([a, { ...b, x: 5 }]);
  });
  it('keeps a new order from whoever made it', () => {
    expect(mergeById([a, b], [b, a], [{ ...a, x: 1 }, b])).toEqual([b, { ...a, x: 1 }]);
    expect(mergeById([a, b], [{ ...a, x: 1 }, b], [b, a])).toEqual([b, { ...a, x: 1 }]);
  });
  it('takes out a field that was taken out', () => {
    expect(mergeById<object>({ x: 1, y: 1 }, { y: 1 }, { x: 1, y: 2 })).toEqual({ y: 2 });
  });
});
