import { TRANSITION_STYLES, type Transition } from '@ordo/domain';
import { describe, expect, it } from 'vitest';
import {
  DIR_IN,
  DIR_L,
  DIR_OUT,
  DIR_R,
  DIR_U,
  DIR_D,
  fxCode,
  fxDir,
  fxKind,
  FX_BLINDS,
  FX_CIRCLE,
  FX_CUBE,
  FX_DIAMOND,
  FX_DISSOLVE,
  FX_FLIP,
  FX_GALLERY,
  FX_PUSH,
  FX_SPLIT,
  FX_STRIPS,
  FX_UNCOVER,
  FX_WEDGE,
  FX_WHEEL,
  FX_WIPE,
  maskAt,
  maskPath,
  moveOffsets,
  turnPoint,
  turnSheet,
  validFx,
} from './transition-fx.ts';

/** A path that knows whether a point is in it, for the shapes `maskPath` makes. */
class Shapes {
  private readonly in: ((x: number, y: number) => boolean)[] = [];
  private pts: [number, number][] = [];
  private round = false;
  rect(x: number, y: number, w: number, h: number) {
    this.in.push((a, b) => a >= x && a < x + w && b >= y && b < y + h);
  }
  moveTo(x: number, y: number) {
    this.pts = [[x, y]];
  }
  lineTo(x: number, y: number) {
    this.pts.push([x, y]);
  }
  arc(cx: number, cy: number, r: number, a: number, b: number) {
    this.round = true;
    this.in.push((x, y) => {
      if (Math.hypot(x - cx, y - cy) >= r) return false;
      const t = (((Math.atan2(y - cy, x - cx) - a) % (2 * Math.PI)) + 2 * Math.PI) % (2 * Math.PI);
      return t < b - a;
    });
  }
  closePath() {
    if (this.round) return;
    const p = this.pts;
    this.in.push((x, y) => {
      let odd = false;
      for (let i = 0, j = p.length - 1; i < p.length; j = i++) {
        const [xi, yi] = p[i]!;
        const [xj, yj] = p[j]!;
        if (yi > y !== yj > y && x < ((xj - xi) * (y - yi)) / (yj - yi) + xi) odd = !odd;
      }
      return odd;
    });
  }
  has(x: number, y: number, evenOdd: boolean) {
    const n = this.in.filter((f) => f(x, y)).length;
    return evenOdd ? n % 2 === 1 : n > 0;
  }
}

const MASKS: [string, number, number[]][] = [
  ['wipe', FX_WIPE, [DIR_L, DIR_R, DIR_U, DIR_D]],
  ['split', FX_SPLIT, [DIR_IN, DIR_OUT, DIR_U]],
  ['circle', FX_CIRCLE, [DIR_IN, DIR_OUT]],
  ['diamond', FX_DIAMOND, [DIR_IN, DIR_OUT]],
  ['wedge', FX_WEDGE, [DIR_OUT]],
  ['wheel', FX_WHEEL, [DIR_OUT]],
  ['blinds', FX_BLINDS, [DIR_L, DIR_U]],
  ['strips', FX_STRIPS, [DIR_L, DIR_R]],
  ['dissolve', FX_DISSOLVE, [DIR_OUT]],
];

describe('the masks', () => {
  const W = 1920;
  const H = 1080;
  it('the path Canvas 2D clips by is the shape of the rule the shader follows', () => {
    for (const [name, kind, dirs] of MASKS)
      for (const dir of dirs)
        for (const p of [0.13, 0.5, 0.81]) {
          const s = new Shapes();
          const hole = maskPath(s as never, kind, dir, p, 0, 0, W, H);
          let off = 0;
          let n = 0;
          for (let y = 5.5; y < H; y += 13)
            for (let x = 5.5; x < W; x += 17) {
              n++;
              if (s.has(x, y, hole) !== maskAt(kind, dir, p, x / W, y / H, W / H)) off++;
            }
          expect(off / n, `${name} ${dir} at ${p}`).toBeLessThan(0.002);
        }
  });
  it('shows nothing of the new slide at the start, all of it at the end, and never less on the way', () => {
    for (const [name, kind, dirs] of MASKS)
      for (const dir of dirs) {
        let last = 0;
        for (let p = 0; p <= 1.0001; p += 0.1) {
          let n = 0;
          for (let y = 0.01; y < 1; y += 0.04)
            for (let x = 0.01; x < 1; x += 0.04) if (maskAt(kind, dir, p, x, y, 16 / 9)) n++;
          expect(n, `${name} ${dir} at ${p}`).toBeGreaterThanOrEqual(last);
          last = n;
        }
        expect(maskAt(kind, dir, 0, 0.5, 0.5, 1.78)).toBe(false);
        expect(last).toBe(625);
      }
  });
});

describe('the codes', () => {
  const t = (name: (typeof TRANSITION_STYLES)[number], dir?: 'l' | 'r'): Transition => ({
    kind: 'crossfade',
    ms: 1,
    style: { name, ...(dir ? { dir } : {}) },
  });
  it('every style has its own, that the render thread takes', () => {
    const codes = TRANSITION_STYLES.map((n) => fxCode(t(n)));
    expect(new Set(codes.map(fxKind)).size).toBe(TRANSITION_STYLES.length);
    for (const c of codes) expect(validFx(c)).toBe(c);
    expect(fxDir(fxCode(t('push', 'l')))).toBe(DIR_L);
  });
  it('a cut, a crossfade and a code of a newer build are a plain crossfade', () => {
    expect(fxCode({ kind: 'cut' })).toBe(0);
    expect(fxCode({ kind: 'crossfade', ms: 5 })).toBe(0);
    for (const v of [undefined, 3, 9999, 8.5, '16', Number.NaN]) expect(validFx(v)).toBe(0);
  });
});

describe('what travels and turns', () => {
  const o = new Float64Array(5);
  it('push moves both, uncover only the old one', () => {
    moveOffsets(FX_PUSH, DIR_R, 0.25, o);
    expect([...o.slice(0, 4)].map((v) => v + 0)).toEqual([-0.25, 0, 0.75, 0]);
    moveOffsets(FX_UNCOVER, DIR_U, 0.25, o);
    expect([...o.slice(0, 4)].map((v) => v + 0)).toEqual([0, -0.25, 0, 0]);
  });
  it('a turn starts with the old slide filling the frame and ends with the new one', () => {
    const q = new Float64Array(2);
    for (const kind of [FX_CUBE, FX_GALLERY, FX_FLIP])
      for (const [e, isNew] of [
        [0, false],
        [1, true],
      ] as const) {
        turnSheet(kind, DIR_R, e, isNew, o);
        expect(o[4]).toBeCloseTo(1);
        for (const u of [0, 1]) {
          turnPoint(o, u, q);
          expect(q[0]).toBeCloseTo(u - 0.5);
          expect(q[1]).toBeCloseTo(1);
        }
      }
  });
  it('the two faces of a cube share an edge all the way', () => {
    const a = new Float64Array(5);
    const p = new Float64Array(2);
    const q = new Float64Array(2);
    for (let e = 0.1; e < 1; e += 0.2) {
      turnSheet(FX_CUBE, DIR_R, e, false, a);
      turnSheet(FX_CUBE, DIR_R, e, true, o);
      turnPoint(a, 1, p);
      turnPoint(o, 0, q);
      expect(p[0]).toBeCloseTo(q[0]!);
      expect(p[1]).toBeCloseTo(q[1]!);
    }
  });
});
