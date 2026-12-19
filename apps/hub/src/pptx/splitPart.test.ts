/**
 * 0.16.0 HD-4 (`PPTX_SPLIT_ON`), review live-2: which part of a split deck a run imports. A first import takes part 1
 * and queues the others; a queued part's job takes its own; a rebuild of a stored part (Re-import, Reset slide, the
 * HD-5 finish job) takes the part its slides came from, queues nothing and keeps the stored title.
 */
import { describe, expect, it } from 'vitest';
import { planPart } from './splitPart.ts';

describe('planPart (HD-4)', () => {
  it('a first import takes part 1, queues 2..n and is titled part 1', () => {
    const p = planPart(4100, 'Deck', undefined);
    expect(p.part).toEqual({ from: 0, to: 2000, k: 1, n: 3 });
    expect(p.queue.map((q) => q.k)).toEqual([2, 3]);
    expect(p.title).toBe('Deck (part 1 of 3)');
  });
  it("a queued part's job takes its own window and queues nothing", () => {
    const p = planPart(4100, 'Deck', { from: 2000, to: 4000, k: 2, n: 3 });
    expect(p.part).toEqual({ from: 2000, to: 4000, k: 2, n: 3 });
    expect(p.queue).toEqual([]);
    expect(p.title).toBe('Deck (part 2 of 3)');
  });
  it('a rebuild of part 2 takes the window its slides came from, queues nothing, keeps its title', () => {
    const p = planPart(4100, 'Deck (part 2 of 3)', undefined, { indexes: [2400, 2001, 3999] });
    expect(p.part).toEqual({ from: 2000, to: 4000, k: 2, n: 3 });
    expect(p.queue).toEqual([]);
    expect(p.title).toBe('Deck (part 2 of 3)');
  });
  it('a rebuild with no slide from the deck reads the part from its title', () => {
    const p = planPart(4100, 'Deck (part 3 of 3)', undefined, { indexes: [] });
    expect(p.part).toEqual({ from: 4000, to: 4100, k: 3, n: 3 });
    expect(p.queue).toEqual([]);
    expect(p.title).toBe('Deck (part 3 of 3)');
  });
  it('a rebuild that cannot tell its part never queues the others', () => {
    const p = planPart(4100, 'Renamed', undefined, { indexes: [] });
    expect(p.part.k).toBe(1);
    expect(p.queue).toEqual([]);
    expect(p.title).toBe('Renamed');
  });
});
