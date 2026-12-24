import { describe, expect, it } from 'vitest';
import { plateMae, plateSsim, reduce, scoreInk } from './ink.ts';
import { compositeOverPlate } from './png.ts';
import { computeSsim } from './score.ts';
import type { RgbaImage } from './types.ts';

type Rgb = [number, number, number];
const W = 1920;
const H = 1080;
const WHITE: Rgb = [255, 255, 255];

const blank = (): RgbaImage => ({ width: W, height: H, data: new Uint8Array(W * H * 4) });

function rect(img: RgbaImage, x: number, y: number, w: number, h: number, c: Rgb, a = 255): RgbaImage {
  for (let v = Math.max(0, y); v < Math.min(H, y + h); v++)
    for (let u = Math.max(0, x); u < Math.min(W, x + w); u++) img.data.set([...c, a], (v * W + u) * 4);
  return img;
}

/** Strokes of five letter-like glyphs in a 40×60 box. */
const GLYPHS: number[][][] = [
  [
    [0, 0, 12, 60],
    [28, 0, 12, 60],
    [12, 24, 16, 12],
  ],
  [
    [0, 0, 12, 60],
    [12, 0, 28, 12],
    [12, 24, 20, 12],
    [12, 48, 28, 12],
  ],
  [
    [0, 0, 12, 60],
    [12, 48, 28, 12],
  ],
  [
    [0, 0, 40, 12],
    [0, 48, 40, 12],
    [0, 12, 12, 36],
    [28, 12, 12, 36],
  ],
  [
    [14, 0, 12, 60],
    [0, 0, 40, 12],
  ],
];

/** Two centred lines of "text"; `hollow`: only a 3 px outline of each stroke; `turn`: written down the slide. */
function text(
  img: RgbaImage,
  o: { dx?: number; dy?: number; colour?: Rgb; hollow?: boolean; scale?: number; turn?: 90 | -90 } = {},
): RgbaImage {
  const k = o.scale ?? 1;
  const c = o.colour ?? WHITE;
  const put = (x: number, y: number, w: number, h: number, col: Rgb, a: number) => {
    let q = [x, y, w, h];
    if (o.turn === 90) q = [W / 2 + H / 2 - y - h, x - W / 2 + H / 2, h, w];
    if (o.turn === -90) q = [W / 2 - H / 2 + y, H / 2 + W / 2 - x - w, h, w];
    const [a0, b0, c0, d0] = q.map(Math.round) as [number, number, number, number];
    rect(img, a0, b0, c0, d0, col, a);
  };
  for (const [line, n] of [
    [0, 14],
    [1, 11],
  ] as const) {
    const left = W / 2 - (n * 54 * k) / 2 + (o.dx ?? 0);
    const top = H / 2 - 80 * k + line * 84 * k + (o.dy ?? 0);
    for (let i = 0; i < n; i++)
      for (const [x, y, w, h] of GLYPHS[(i * 7 + line) % 5]! as [number, number, number, number][]) {
        const X = left + (i * 54 + x) * k;
        const Y = top + y * k;
        put(X, Y, w * k, h * k, c, 255);
        if (o.hollow) put(X + 3, Y + 3, w * k - 6, h * k - 6, [0, 0, 0], 0);
      }
  }
  return img;
}

const band = (c: Rgb, a = 255) => {
  const img = blank();
  rect(img, W / 2 - 400, H / 2 - 90, 800, 76, c, a);
  rect(img, W / 2 - 320, H / 2 - 6, 640, 76, c, a);
  return img;
};

const whole = (a: RgbaImage, b: RgbaImage) =>
  computeSsim(compositeOverPlate(a, [0, 0, 0]), compositeOverPlate(b, [0, 0, 0]));
const score = (a: RgbaImage, b: RgbaImage) => scoreInk(a, b)!.score;

describe('scoreInk', () => {
  const ref = text(blank());

  it('is 1 for the same picture and nothing for two empty ones', () => {
    const s = scoreInk(ref, text(blank()))!;
    expect(s.score).toBeCloseTo(1, 5);
    expect(s.offset).toEqual([0, 0, 0, 0]);
    expect(scoreInk(blank(), blank())).toBeUndefined();
  });

  it('is 0 for missing and for uncalled-for text, which whole-slide SSIM hardly notices', () => {
    expect(whole(ref, blank())).toBeGreaterThan(0.9);
    expect(score(ref, blank())).toBe(0);
    expect(score(blank(), ref)).toBe(0);
  });

  // The defects the first import of the corpus had, against an error nobody would call one.
  it('scores the known defects far below a 2 px shift', () => {
    const shifted = score(ref, text(blank(), { dx: 2 }));
    expect(shifted).toBeGreaterThan(0.75);

    const defects = {
      whiteBandBehindWhiteText: score(ref, text(band(WHITE))),
      whiteBandBehindColouredText: score(
        text(blank(), { colour: [40, 90, 200] }),
        text(band(WHITE), { colour: [40, 90, 200] }),
      ),
      solidInsteadOfHollow: score(text(blank(), { hollow: true }), ref),
      hollowInsteadOfSolid: score(ref, text(blank(), { hollow: true })),
      turnedTheOtherWay: score(text(blank(), { turn: 90 }), text(blank(), { turn: -90 })),
      notTurned: score(text(blank(), { turn: 90 }), ref),
    };
    for (const [name, s] of Object.entries(defects)) expect(s, name).toBeLessThan(0.6);
    for (const [name, s] of Object.entries(defects)) expect(shifted - s, name).toBeGreaterThan(0.25);
  });

  it('sees a wrong text colour, though every pixel of ink is in place', () => {
    const s = scoreInk(ref, text(blank(), { colour: [0, 0, 0] }))!;
    expect(s.iou).toBe(1);
    expect(s.box).toBe(1);
    expect(s.score).toBeLessThan(0.6);
  });

  it('falls with the distance and the size error', () => {
    const at = (o: Parameters<typeof text>[1]) => score(ref, text(blank(), o));
    expect(at({ dy: 4 })).toBeGreaterThan(at({ dy: 12 }));
    expect(at({ dy: 12 })).toBeGreaterThan(at({ dy: 60 }));
    expect(at({ scale: 1.05 })).toBeGreaterThan(at({ scale: 1.4 }));
  });

  it('gives the ink box offsets in slide px', () => {
    expect(scoreInk(ref, text(blank(), { dx: 10, dy: -6 }))!.offset).toEqual([10, -6, 10, -6]);
  });

  it('sees text over an opaque ground only when given the ground', () => {
    const ground = () => rect(blank(), 0, 0, W, H, [20, 60, 40]);
    const a = text(ground());
    expect(scoreInk(a, ground(), ground())!.score).toBe(0);
    expect(scoreInk(a, text(ground()), ground())!.score).toBeCloseTo(1, 5);
    // By alpha alone the whole slide is ink.
    expect(scoreInk(a, ground())!.iou).toBe(1);
    expect(scoreInk(ground(), ground(), ground())).toBeUndefined();
  });

  it("finds computeSsim's whole-slide number without compositing", () => {
    const b = text(band([200, 30, 90], 128), { dx: 3 });
    const got = plateSsim(reduce(ref), reduce(b));
    const white = computeSsim(compositeOverPlate(ref, WHITE), compositeOverPlate(b, WHITE));
    expect(Math.abs(got.black - whole(ref, b))).toBeLessThan(2e-4);
    expect(Math.abs(got.white - white)).toBeLessThan(2e-4);
  });

  it('measures differences within and outside boxes', () => {
    const m = plateMae(reduce(rect(blank(), 0, 0, 960, H, WHITE)), reduce(blank()), [
      { x: 0, y: 0, w: 960, h: H },
      { x: 960, y: 0, w: 960, h: H },
    ]);
    expect(m).toEqual({ all: 0.5, alpha: 0.5, outside: 0, boxes: [1, 0] });
  });

  it('refuses pictures of another size', () => {
    const small = { width: 960, height: 540, data: new Uint8Array(960 * 540 * 4) };
    expect(() => scoreInk(small, small)).toThrow(/1920×1080/);
  });
});

describe('faint text on an opaque ground', () => {
  const ground = () => rect(blank(), 0, 0, W, H, [40, 40, 40]);
  const faint = (d: number, dx = 0) => rect(ground(), 400 + dx, 300, 300, 60, [40, 40 + d, 40 + d]);

  it('is ink when nothing on the slide is stronger, and scored like any other', () => {
    expect(scoreInk(faint(20), faint(20), ground())?.score).toBeCloseTo(1);
    expect(scoreInk(faint(20), ground(), ground())?.score).toBe(0);
    // One side a little below the usual threshold, the other a little above it.
    expect(scoreInk(faint(26), faint(22), ground())!.score).toBeGreaterThan(0.8);
    expect(scoreInk(faint(20), faint(20, 280), ground())!.score).toBeLessThan(0.3);
  });
  it('is not an edge of the ground drawn a little to the side', () => {
    const icon = (level: number) => {
      const p = rect(ground(), 800, 400, 280, 280, [104, 104, 104]);
      return rect(p, 798, 400, 2, 280, [level, level, level]);
    };
    expect(scoreInk(icon(70), icon(40), icon(40))).toBeUndefined();
  });
  it('is not ink beside strong text, nor when it is noise', () => {
    const strong = rect(ground(), 100, 100, 200, 60, WHITE);
    const more = rect(rect(ground(), 100, 100, 200, 60, WHITE), 900, 800, 200, 60, [40, 55, 55]);
    expect(scoreInk(strong, more, ground())!.refBox).toEqual(scoreInk(strong, more, ground())!.candBox);
    expect(scoreInk(faint(4), ground(), ground())).toBeUndefined();
  });
});
