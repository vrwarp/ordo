import { describe, expect, it } from 'vitest';
import { coarsen, differing, inkBox, inkBoxDelta, scaleAware } from './metrics.ts';

/*
 * The harness's comparisons (deepen 2 item 4). The flag metric (differing pixels at 320 x 180) is unchanged; the
 * scale-aware columns beside it look past the small size's own rasterisation: the pictures reduced further (2 x 2
 * of the 320 px pixels, 160 x 90) and the ink's extent at 320 x 180.
 */

/** A W x H RGBA picture (premultiplied over black, as the harness's reduction makes) with `ink` set to white. */
function pic(w: number, h: number, ink: (x: number, y: number) => number): Float32Array {
  const out = new Float32Array(w * h * 4);
  for (let y = 0; y < h; y++)
    for (let x = 0; x < w; x++) {
      const v = ink(x, y) * 255;
      out.set([v, v, v, v], (y * w + x) * 4);
    }
  return out;
}

describe('fx-combos metrics', () => {
  it('coarsens by the mean of each f x f block', () => {
    const a = pic(4, 2, (x) => (x % 2 ? 1 : 0));
    const c = coarsen(a, 4, 2, 2);
    expect(c.length).toBe(2 * 1 * 4);
    expect([...c]).toEqual([127.5, 127.5, 127.5, 127.5, 127.5, 127.5, 127.5, 127.5]);
  });

  it('a stroke one pixel over (small-text rasterisation) differs at 320 but not once coarsened', () => {
    // Vertical strokes on even columns vs the same strokes one column to the right: every inked pixel differs.
    const a = pic(320, 180, (x, y) => (y >= 40 && y < 60 && x >= 40 && x < 280 && x % 4 === 0 ? 1 : 0));
    const b = pic(320, 180, (x, y) => (y >= 40 && y < 60 && x >= 40 && x < 280 && x % 4 === 1 ? 1 : 0));
    expect(differing(a, b, 320 * 180, 24).count).toBe(2 * 60 * 20);
    const s = scaleAware(a, b, 320, 180, 24);
    expect(s.coarseDifferingPx).toBe(0);
    expect(s.inkBoxDeltaPx).toBe(1);
  });

  it('a cut-off part shows in both the coarse count and the ink box', () => {
    const whole = pic(320, 180, (x, y) => (y >= 40 && y < 100 && x >= 40 && x < 280 ? 1 : 0));
    const cut = pic(320, 180, (x, y) => (y >= 40 && y < 100 && x >= 40 && x < 200 ? 1 : 0));
    const s = scaleAware(whole, cut, 320, 180, 24);
    expect(s.coarseDifferingPx).toBe(40 * 30);
    expect(s.inkBoxDeltaPx).toBe(80);
  });

  it('finds the ink box and compares two of them', () => {
    const a = pic(10, 10, (x, y) => (x >= 2 && x < 5 && y >= 3 && y < 9 ? 1 : 0));
    expect(inkBox(a, 10, 10)).toEqual({ x0: 2, y0: 3, x1: 5, y1: 9 });
    expect(
      inkBox(
        pic(10, 10, () => 0),
        10,
        10,
      ),
    ).toBeUndefined();
    expect(inkBoxDelta({ x0: 2, y0: 3, x1: 5, y1: 9 }, { x0: 2, y0: 1, x1: 6, y1: 9 })).toBe(2);
    expect(inkBoxDelta(undefined, undefined)).toBe(0);
    expect(inkBoxDelta(undefined, { x0: 0, y0: 0, x1: 1, y1: 1 })).toBeNull();
  });
});
