import { describe, expect, it } from 'vitest';
import { rasterLineBox } from './warp-core.ts';

/*
 * 0.16.0 BT3 (B3a-c2 candidate 1): the line box of a run drawn from glyph outlines taken from the rows Skia fills, not
 * the outlines' exact box. Point sampling at pixel centres (the 0.5 coverage rule of a horizontal edge): a row is
 * covered when its centre lies inside the ink, so the ink's top is the first row whose centre is at or below the exact
 * top, its bottom the last row whose centre is at or above the exact bottom. Pure: device rows from logical px.
 */
describe('rasterLineBox', () => {
  it('a top edge exactly on a row boundary keeps its row; a top a hair below the row centre loses that row', () => {
    // baseline at device y 100, scale 1: ascent 20 puts the top at 80 (row 80's centre 80.5 is inside).
    expect(rasterLineBox(20, 5, 100, 1)).toEqual({ asc: 20, desc: 5 });
    // top at 79.4: row 79's centre (79.5) is inside, so the ink starts at row 79 (asc 21).
    expect(rasterLineBox(20.6, 5, 100, 1).asc).toBe(21);
    // top at 79.6: row 79's centre is outside, the ink starts at row 80 (asc 20).
    expect(rasterLineBox(20.4, 5, 100, 1).asc).toBe(20);
  });

  it('the bottom: the last row whose centre is inside', () => {
    // bottom at 105.4: row 104 (centre 104.5) is inside, row 105 (105.5) is not: the ink ends at 105 (desc 5).
    expect(rasterLineBox(20, 5.4, 100, 1).desc).toBe(5);
    expect(rasterLineBox(20, 5.6, 100, 1).desc).toBe(6);
  });

  it('works in logical px at any scale and a fractional baseline', () => {
    // scale 2, baseline at device 100.3: top at 100.3 - 40 = 60.3 -> first row 60 (centre 60.5): asc (100.3 - 60) / 2.
    const b = rasterLineBox(20, 5, 100.3, 2);
    expect(b.asc).toBeCloseTo(20.15, 9);
    // bottom at 110.3 -> last row 109 (centre 109.5), ends at 110: desc (110 - 100.3) / 2.
    expect(b.desc).toBeCloseTo(4.85, 9);
  });

  it('a sliver covering a row centre fills that row; one covering none keeps its exact box', () => {
    expect(rasterLineBox(0.1, 0.1, 100.5, 1)).toEqual({ asc: 0.5, desc: 0.5 });
    expect(rasterLineBox(0.1, 0.1, 100, 1)).toEqual({ asc: 0.1, desc: 0.1 });
    expect(rasterLineBox(Number.NaN, 5, 100, 1)).toEqual({ asc: Number.NaN, desc: 5 });
  });
});
