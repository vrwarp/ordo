import { describe, expect, it } from 'vitest';
import { mappedContours, WARP_OUTLINE } from './warp-outline.ts';
import { fakeOutlineFace } from './warp-outline.test-util.ts';

/** C3 X2b: a glyph's contours placed, cut into short pieces and mapped (`warp-outline.ts`), within their bounds. */
const G = fakeOutlineFace().outline(72)!;
const id = (x: number, y: number) => ({ x, y });

describe('mapped glyph contours (C3 X2b)', () => {
  it('places the glyph at the pen, y up, k px a unit; a curve is cut, a line by its mapped length', () => {
    const [c] = mappedContours(G, 0.1, 100, 500, id, 1, 10_000)!;
    // Starts at its first on-curve point: (50, 0) units -> (105, 500).
    expect([c![0], c![1]]).toEqual([105, 500]);
    // The bottom line (40 px) in 4 px pieces: 10 points; every point within the glyph's placed box.
    for (let i = 0; i < c!.length; i += 2) {
      expect(c![i]).toBeGreaterThanOrEqual(105 - 1e-9);
      expect(c![i]).toBeLessThanOrEqual(145 + 1e-9);
      expect(c![i + 1]).toBeGreaterThanOrEqual(500 - 80 - 1e-9);
      expect(c![i + 1]).toBeLessThanOrEqual(500 + 1e-9);
    }
    const coarse = mappedContours(G, 0.1, 100, 500, id, 0.25, 10_000)![0]!;
    expect(c!.length).toBeGreaterThan(coarse.length);
  });

  it('every point goes through the map', () => {
    const [c] = mappedContours(G, 0.1, 0, 0, (x, y) => ({ x: x + 1000, y: y * 2 }), 1, 10_000)!;
    for (let i = 0; i < c!.length; i += 2) expect(c![i]).toBeGreaterThanOrEqual(1000);
  });

  it('is undefined past its budget, for a non-finite map or size', () => {
    expect(mappedContours(G, 0.1, 0, 0, id, 1, 5)).toBeUndefined();
    expect(mappedContours(G, 0.1, 0, 0, () => ({ x: Number.NaN, y: 0 }), 1, 10_000)).toBeUndefined();
    expect(mappedContours(G, Number.NaN, 0, 0, id, 1, 10_000)).toBeUndefined();
    expect(mappedContours(G, 0.1, 0, 0, id, 0, 10_000)).toBeUndefined();
    // A huge glyph is cut into at most piecesPerCurve pieces a curve.
    const big = mappedContours(G, 1_000, 0, 0, id, 1, 1_000_000)![0]!;
    expect(big.length / 2).toBeLessThanOrEqual(1 + 5 * WARP_OUTLINE.piecesPerCurve);
  });
});
