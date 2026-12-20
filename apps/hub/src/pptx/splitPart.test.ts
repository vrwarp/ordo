/**
 * 0.16.0 HD-4 (`PPTX_SPLIT_ON`), review live-2: which part of a split deck a run imports. A first import takes part 1
 * and queues the others; a queued part's job takes its own; a rebuild of a stored part (Re-import, Reset slide, the
 * HD-5 finish job) takes the part its slides came from, queues nothing and keeps the stored title.
 */
import { describe, expect, it } from 'vitest';
import { partShare, planPart, scanWindow } from './splitPart.ts';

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

describe('scanWindow and partShare (HD-4: one import budget shared by the parts in order)', () => {
  it('the window scanned before the listing is the one planPart then picks', () => {
    for (const [given, title, rebuild] of [
      [undefined, 'Deck', undefined],
      [{ from: 2000, to: 4000, k: 2, n: 3 }, 'Deck', undefined],
      [undefined, 'Deck (part 2 of 3)', { indexes: [2400, 2001, 3999] }],
      [undefined, 'Deck (part 3 of 3)', { indexes: [] }],
      [undefined, 'Deck (part 3 of 3)', { indexes: [4050] }],
    ] as const) {
      const w = scanWindow(given, title, rebuild);
      const p = planPart(4100, title, given, rebuild);
      expect(w.from).toBe(p.part.from);
      expect(Math.min(w.to, 4100)).toBe(p.part.to);
    }
  });
  it('the first part (and a deck of one part) keeps the whole budget', () => {
    expect(partShare(2000, [])).toBe(2000);
    expect(partShare(50, [])).toBe(50);
  });
  it("the parts' uses, each within its share, never add up to more than the import's budget", () => {
    for (const parts of [2, 3, 5])
      for (const budget of [50, 2000, 1024 ** 3])
        for (const demand of [0, 1, budget / 4, budget / 2, budget, 2 * budget]) {
          const uses: number[] = [];
          for (let k = 0; k < parts; k++) uses.push(Math.min(demand, partShare(budget, uses)));
          expect(uses.reduce((a, b) => a + b, 0)).toBeLessThanOrEqual(budget);
        }
  });
  it('4,100 slides, 1,200 pictures all in part 1: part 1 may take 2,000, part 3 what is left (review imp-d1-split-share)', () => {
    expect(partShare(2000, [])).toBe(2000);
    expect(partShare(2000, [1200, 0])).toBe(800);
    // Parts 1 and 2 extract nothing: part 3 (100 slides) gets the whole budget, not 100/4100 of it.
    expect(partShare(1024 ** 3, [0, 0])).toBe(1024 ** 3);
  });
});
