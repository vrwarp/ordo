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

describe('scanWindow and partShare (HD-4: one import budget split across parts)', () => {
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
  it('a deck of one part keeps the whole budget', () => {
    expect(partShare(2000, { from: 0, to: 2000 }, 2000)).toBe(2000);
    expect(partShare(50, { from: 0, to: 2000 }, 17)).toBe(50);
  });
  it("the parts' shares never add up to more than the import's budget", () => {
    for (const listed of [2001, 2350, 4100, 9999, 10_000, 20_000])
      for (const budget of [50, 2000, 1024 ** 3]) {
        const n = Math.ceil(Math.min(listed, 10_000) / 2000);
        let sum = 0;
        for (let k = 0; k < n; k++) sum += partShare(budget, { from: k * 2000, to: (k + 1) * 2000 }, listed);
        expect(sum).toBeLessThanOrEqual(budget);
        expect(sum).toBeGreaterThan(budget - n);
      }
  });
  it('4,100 slides: 2000/2000/100 of 2,000 pictures', () => {
    expect([0, 2000, 4000].map((f) => partShare(2000, { from: f, to: f + 2000 }, 4100))).toEqual([
      975, 975, 48,
    ]);
  });
});
