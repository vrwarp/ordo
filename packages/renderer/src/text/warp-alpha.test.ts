import { describe, expect, it } from 'vitest';
import { alphaBounds } from './warp-core.ts';

/*
 * 0.16.0 deepen 2 (warp cost): the Boxed look's mask bounds (`maskBounds`) read through `alphaBounds`, which skips most
 * pixels. It must give the bounds every pixel gives: compared with the whole-buffer loop it replaced, on random masks.
 */

/** The loop `maskBounds` ran before (every pixel read). */
function everyPixel(px: Uint8ClampedArray, W: number, H: number) {
  let a = W;
  let b = H;
  let e = -1;
  let f = -1;
  for (let y = 0; y < H; y++)
    for (let x = 0; x < W; x++)
      if (px[(y * W + x) * 4 + 3]! > 0) {
        if (x < a) a = x;
        if (x > e) e = x;
        if (y < b) b = y;
        f = y;
      }
  return e < 0 ? undefined : { x0: a, y0: b, x1: e + 1, y1: f + 1 };
}

describe('alphaBounds', () => {
  it('gives the bounds of every inked pixel, as reading every pixel does', () => {
    let seed = 12345;
    const rnd = () => {
      seed = (seed * 1103515245 + 12345) & 0x7fffffff;
      return seed / 0x7fffffff;
    };
    for (let n = 0; n < 400; n++) {
      const W = 1 + Math.floor(rnd() * 40);
      const H = 1 + Math.floor(rnd() * 30);
      const px = new Uint8ClampedArray(W * H * 4);
      // Colour everywhere (only alpha counts), ink in a few spots, sometimes none, sometimes one pixel.
      for (let i = 0; i < px.length; i++) if (i % 4 !== 3) px[i] = Math.floor(rnd() * 256);
      const spots = n % 10 === 0 ? 0 : n % 10 === 1 ? 1 : Math.floor(rnd() * 12);
      for (let k = 0; k < spots; k++) {
        const x = Math.floor(rnd() * W);
        const y = Math.floor(rnd() * H);
        px[(y * W + x) * 4 + 3] = 1 + Math.floor(rnd() * 255);
      }
      expect(alphaBounds(px, W, H), `${W}x${H} #${n}`).toEqual(everyPixel(px, W, H));
    }
  });

  it('reads the corners and edges', () => {
    const W = 5;
    const H = 4;
    for (const [x, y] of [
      [0, 0],
      [4, 0],
      [0, 3],
      [4, 3],
      [2, 1],
    ] as const) {
      const px = new Uint8ClampedArray(W * H * 4);
      px[(y * W + x) * 4 + 3] = 1;
      expect(alphaBounds(px, W, H)).toEqual({ x0: x, y0: y, x1: x + 1, y1: y + 1 });
    }
    expect(alphaBounds(new Uint8ClampedArray(W * H * 4), W, H)).toBeUndefined();
  });
});
