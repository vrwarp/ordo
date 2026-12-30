import { describe, expect, it } from 'vitest';
import { toI420 } from '../src/lib/i420.ts';

/** `dots`: rows from above; WebGL gives them from below. */
function planes(dots: [number, number, number][][]) {
  const [w, h] = [dots[0]!.length, dots.length];
  const rgba = new Uint8Array([...dots].reverse().flatMap((r) => r.flatMap((c) => [...c, 255])));
  const out = new Uint8Array((w * h * 3) / 2);
  toI420(rgba, w, h, out);
  return {
    y: [...out.subarray(0, w * h)],
    u: [...out.subarray(w * h, w * h * 1.25)],
    v: [...out.subarray(w * h * 1.25)],
  };
}
const fill = (c: [number, number, number]) =>
  planes([
    [c, c],
    [c, c],
  ]);

describe('a picture as a video holds it', () => {
  it('keeps to the range and the colours of BT.709', () => {
    expect(fill([0, 0, 0])).toEqual({ y: [16, 16, 16, 16], u: [128], v: [128] });
    expect(fill([255, 255, 255])).toEqual({ y: [235, 235, 235, 235], u: [128], v: [128] });
    expect(fill([255, 0, 0])).toEqual({ y: [63, 63, 63, 63], u: [102], v: [240] });
    expect(fill([0, 255, 0])).toEqual({ y: [173, 173, 173, 173], u: [42], v: [26] });
    expect(fill([0, 0, 255])).toEqual({ y: [32, 32, 32, 32], u: [240], v: [118] });
  });
  it('puts each dot in its place, the first row first', () => {
    const g = (n: number): [number, number, number] => [n, n, n];
    const { y } = planes([
      [g(0), g(255), g(0), g(0)],
      [g(255), g(255), g(0), g(0)],
      [g(0), g(0), g(0), g(255)],
      [g(0), g(0), g(0), g(0)],
    ]);
    expect(y.map((v) => (v > 100 ? 1 : 0)).join('')).toBe('0100110000010000');
  });
});
