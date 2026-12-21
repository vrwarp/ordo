/** 0.16.0 N2: the slide background re-expressed in a `useBgFill` shape's box (`bgwindow.ts`). */
import { describe, expect, it } from 'vitest';
import { bgWindow } from './bgwindow.ts';
import { xfrmAffine } from './frame.ts';
import type { Fill } from './ir.ts';

const W = 12_192_000;
const H = 6_858_000;
const SLIDE = { cx: W, cy: H };
const box = (x: number, y: number, cx: number, cy: number, o: { rot?: number; flipH?: boolean } = {}) =>
  xfrmAffine({ x, y, cx, cy, rot: o.rot ?? 0, flipH: o.flipH ?? false, flipV: false });

const red = { r: 255, g: 0, b: 0, a: 1 };
const blue = { r: 0, g: 0, b: 255, a: 1 };
const picture: Fill = { kind: 'picture', picture: { part: 'ppt/media/image1.png' } };
const round = (v: number) => Math.round(v * 1e9) / 1e9;

describe('bgWindow', () => {
  it('leaves colours, nothing and patterns to the caller', () => {
    expect(bgWindow({ kind: 'solid', color: red }, box(0, 0, W, H), SLIDE)).toBeUndefined();
    expect(bgWindow({ kind: 'none' }, box(0, 0, W, H), SLIDE)).toBeUndefined();
    expect(
      bgWindow({ kind: 'pattern', preset: 'pct5', fg: red, bg: blue }, box(0, 0, W, H), SLIDE),
    ).toBeUndefined();
  });

  it('a full-slide shape takes the picture as it is, its own stretch rectangle and crop kept', () => {
    const cropped: Fill = {
      kind: 'picture',
      picture: {
        part: 'ppt/media/image1.png',
        crop: { l: 0.1, t: 0, r: 0, b: 0 },
        fillRect: { l: 0.1, t: 0.1, r: 0.1, b: 0.1 },
      },
    };
    expect(bgWindow(cropped, box(0, 0, W, H), SLIDE)).toEqual({ fill: cropped, exact: true });
  });

  it("a picture background with a stretch rectangle lands where it lies on the slide, the window's crop kept", () => {
    const inset: Fill = {
      kind: 'picture',
      picture: {
        part: 'ppt/media/image1.png',
        crop: { l: 0.2, t: 0, r: 0, b: 0 },
        fillRect: { l: 0.25, t: 0, r: 0.25, b: 0 },
      },
    };
    // The right half of the slide: the picture covers its left half.
    const w = bgWindow(inset, box(W / 2, 0, W / 2, H), SLIDE)!;
    expect(w.exact).toBe(true);
    const p = (w.fill as Extract<Fill, { kind: 'picture' }>).picture;
    expect(p.crop).toEqual({ l: 0.2, t: 0, r: 0, b: 0 });
    const r = p.fillRect!;
    expect([r.l, r.t, r.r, r.b].map(round)).toEqual([-0.5, 0, 0.5, 0]);
  });

  it('a mirrored shape shows the picture unmirrored where it lies (a picture fill is never mirrored)', () => {
    const w = bgWindow(picture, box(0, 0, W / 2, H, { flipH: true }), SLIDE)!;
    expect(w.exact).toBe(true);
    const r = (w.fill as Extract<Fill, { kind: 'picture' }>).picture.fillRect!;
    expect([r.l, r.t, r.r, r.b].map(round)).toEqual([0, 0, -1, 0]);
  });

  it('a shape turned a quarter shows the picture square to the slide', () => {
    // A tall box turned 90° covers the slide's middle band as a wide box: its picture box is that wide box.
    const w = bgWindow(picture, box(W / 2 - H / 4, -W / 4 + H / 2, H / 2, W / 2, { rot: 90 }), SLIDE)!;
    expect(w.exact).toBe(true);
    const r = (w.fill as Extract<Fill, { kind: 'picture' }>).picture.fillRect!;
    expect([r.l, r.t, r.r, r.b].map(round)).toEqual([-0.5, -0.5, -0.5, -0.5]);
  });

  it('a shape at another turn, or a tiled picture through a smaller shape, is inexact', () => {
    expect(bgWindow(picture, box(W / 4, H / 4, W / 2, H / 2, { rot: 30 }), SLIDE)!.exact).toBe(false);
    const tiled: Fill = {
      kind: 'picture',
      picture: {
        part: 'ppt/media/image1.png',
        tile: { tx: 0, ty: 0, sx: 1, sy: 1, flip: 'none', algn: 'tl' },
      },
    };
    expect(bgWindow(tiled, box(0, 0, W, H), SLIDE)!.exact).toBe(true);
    expect(bgWindow(tiled, box(W / 4, H / 4, W / 2, H / 2), SLIDE)!.exact).toBe(false);
  });

  it('a scaled linear gradient keeps its direction on the slide through a smaller shape', () => {
    // 45° scaled runs corner to corner on the slide: its direction is (H, W) normalised.
    const g: Fill = {
      kind: 'gradient',
      stops: [
        { at: 0, color: red },
        { at: 1, color: blue },
      ],
      angle: 45,
      scaled: true,
    };
    const w = bgWindow(g, box(0, 0, W / 2, H / 2), SLIDE)!;
    expect(w.exact).toBe(true);
    const out = w.fill as Extract<Fill, { kind: 'gradient' }>;
    expect(out.scaled).toBeUndefined();
    expect(Math.abs(out.angle! - (Math.atan2(W, H) * 180) / Math.PI)).toBeLessThan(1e-5);
    // The top-left quarter covers the first half of the slide's gradient line.
    expect(out.stops.map((s) => round(s.at))).toEqual([0, 1]);
    expect(out.stops[1]!.color).toEqual({ r: 127.5, g: 0, b: 127.5, a: 1 });
    // A turned shape is still filled, inexact.
    expect(bgWindow(g, box(0, 0, W / 2, H / 2, { rot: 10 }), SLIDE)!.exact).toBe(false);
  });

  it('keeps the inner stops that fall inside the box and at most 16 stops', () => {
    const many = Array.from({ length: 40 }, (_, i) => ({ at: i / 39, color: { r: i, g: 0, b: 0, a: 1 } }));
    const g: Fill = { kind: 'gradient', stops: many, angle: 0 };
    const out = bgWindow(g, box(W / 8, 0, (3 * W) / 4, H), SLIDE)!.fill as Extract<
      Fill,
      { kind: 'gradient' }
    >;
    expect(out.stops.length).toBe(16);
    expect(out.stops[0]!.at).toBe(0);
    expect(out.stops[15]!.at).toBe(1);
    for (let i = 1; i < out.stops.length; i++) expect(out.stops[i]!.at).toBeGreaterThan(out.stops[i - 1]!.at);
  });
});
