import type { Slide } from '@ordo/domain';
import { describe, expect, it } from 'vitest';
import {
  acceptSeeThrough,
  checkBackdrop,
  clearSquares,
  colourWithoutAlpha,
  plainColour,
  splitBackdrop,
} from './backdrop.ts';
import type { RgbaImage } from './types.ts';

const COLS = 120;
const ROWS = 68;
const jpeg = (f: (k: number) => [number, number, number]) => {
  const out = new Uint8Array(COLS * ROWS * 3);
  for (let k = 0; k < COLS * ROWS; k++) out.set(f(k), k * 3);
  return out;
};
const clear = (): RgbaImage => ({ width: 1920, height: 1080, data: new Uint8Array(1920 * 1080 * 4) });
const shape = (more: object) =>
  ({
    id: 's',
    type: 'shape',
    shape: 'rect',
    box: { x: 0, y: 0, w: 1920, h: 1080, rotation: 0 },
    opacity: 1,
    radius: 0,
    ...more,
  }) as unknown as Slide['objects'][number];
const slide: Slide = {
  id: 'x',
  objects: [
    shape({ fill: { r: 200, g: 100, b: 50, a: 0.5 }, origin: { src: 'pro7', role: 'bg' } }),
    shape({ fill: { r: 1, g: 2, b: 3, a: 1 } }),
  ],
};

describe('backdrop', () => {
  it('splits the backdrop off and knows its colour over black', () => {
    const s = splitBackdrop(slide);
    expect(s.content.objects).toHaveLength(1);
    expect(s.backdrop!.objects).toHaveLength(1);
    expect(plainColour(s.backdrop)).toEqual([100, 50, 25]);
    expect(plainColour(undefined)).toEqual([0, 0, 0]);
    expect(splitBackdrop(s.content).backdrop).toBeUndefined();
  });
  it('compares only squares clear of ink', () => {
    const png = clear();
    png.data[(500 * 1920 + 500) * 4 + 3] = 255;
    const squares = clearSquares(png);
    expect(squares).not.toContain(Math.floor(500 / 16) * COLS + Math.floor(500 / 16));
    // 1080 is not a multiple of 16: the last, partial row is left out.
    expect(squares).toHaveLength(COLS * 67 - 1);
  });
  it('matches within what JPEG loses, and finds a wrong and a lost colour', () => {
    const squares = clearSquares(clear());
    const j = jpeg((k) => (k % 2 ? [102, 48, 26] : [98, 52, 24]));
    expect(checkBackdrop(squares, j, [100, 50, 25]).verdict).toBe('match');
    const wrong = checkBackdrop(squares, j, [0, 0, 0]);
    expect(wrong).toMatchObject({ verdict: 'mismatch', ref: [100, 50, 25], cand: [0, 0, 0] });
    expect(checkBackdrop(squares.slice(0, 5), j, [0, 0, 0]).verdict).toBe('covered');
  });
  it('accepts only a colour stored without an alpha that the JPEG has solid', () => {
    const white = { drawsBackgroundColor: true, backgroundColor: { red: 1, green: 1, blue: 1 } };
    expect(colourWithoutAlpha(white)).toEqual([255, 255, 255]);
    expect(colourWithoutAlpha({ ...white, drawsBackgroundColor: false })).toBeUndefined();
    expect(
      colourWithoutAlpha({ ...white, backgroundColor: { ...white.backgroundColor, alpha: 1 } }),
    ).toBeUndefined();
    const squares = clearSquares(clear());
    const j = jpeg(() => [255, 255, 255]);
    const none = checkBackdrop(squares, j, [0, 0, 0]);
    const verdict = (backdrop: Slide | undefined, solid: [number, number, number] | undefined, on = j) =>
      acceptSeeThrough(none, backdrop, solid, squares, on).verdict;
    expect(verdict(undefined, [255, 255, 255])).toBe('seeThrough');
    expect(verdict(undefined, undefined)).toBe('mismatch');
    expect(verdict(slide, [255, 255, 255])).toBe('mismatch');
    expect(
      verdict(
        undefined,
        [255, 255, 255],
        jpeg(() => [90, 0, 0]),
      ),
    ).toBe('mismatch');
  });
  it('compares a drawn backdrop square by square', () => {
    const grad = clear();
    for (let y = 0; y < 1080; y++)
      for (let x = 0; x < 1920; x++) grad.data.set([Math.round(x / 8), 0, 0, 255], (y * 1920 + x) * 4);
    const squares = clearSquares(clear());
    const j = jpeg((k) => [Math.round(((k % COLS) * 16 + 8) / 8), 0, 0]);
    expect(checkBackdrop(squares, j, grad).verdict).toBe('match');
    const mirrored = jpeg((k) => [240 - Math.round(((k % COLS) * 16 + 8) / 8), 0, 0]);
    expect(checkBackdrop(squares, mirrored, grad).verdict).toBe('mismatch');
  });
  it("sees the slide's colour behind the placeholder of a missing background picture", () => {
    const placeholder = clear();
    placeholder.data.fill(255);
    expect(clearSquares(placeholder)).toHaveLength(0);
    expect(clearSquares(placeholder, placeholder)).toHaveLength(COLS * 67);
  });
});
