import { DEFAULT_LYRIC_STYLE, type TextObject } from '@ordo/domain';
import { GLOW_REDUCED_BLUR_ON } from '@ordo/domain/fx016.ts';
import { describe, expect, it } from 'vitest';
import { traceCtx, traceDigest } from '../trace.test-util.ts';
import { LEGACY_FONT_ENV } from './fonts.ts';
import {
  castReducedGlow,
  coverOf,
  GLOW_REDUCED,
  glowReducedBlur,
  glowReduction,
  setGlowReducedBlur,
} from './glowBlur.ts';
import * as paint from './paint.ts';
import type { Bounds } from './pictures.ts';
import { clampTextObject, layoutRich } from './rich.ts';
import { testMeasurer } from './test-util.ts';

/*
 * Judge-40 check gochk-2 (GLOW_REDUCED_BLUR_ON, default on) in node: the reduction a glow's blur gets, the disjoint
 * rects its enlargement draws, and that nothing is reduced where no real canvas is (node, a recording context: the
 * glow is drawn as before). The pixels are checked in glow-reduced.browser.test.ts.
 */

describe('the reduced glow blur (GLOW_REDUCED_BLUR_ON)', () => {
  it('is on by default, injected by its setter (also from paint.ts) and restored', () => {
    expect(GLOW_REDUCED_BLUR_ON).toBe(true);
    expect(glowReducedBlur()).toBe(true);
    const restore = paint.setGlowReducedBlur(false);
    expect(glowReducedBlur()).toBe(false);
    expect(paint.glowReducedBlur()).toBe(false);
    restore();
    expect(glowReducedBlur()).toBe(true);
    setGlowReducedBlur(true)();
    expect(glowReducedBlur()).toBe(true);
  });

  it('reduces by 1/2 from a shadowBlur of 20 device px, by 1/4 from 64; a smaller glow keeps the full resolution', () => {
    expect(GLOW_REDUCED.minBlur).toBe(10);
    expect(GLOW_REDUCED.minBlur4).toBe(16);
    // A radius-10 glow: at 1920 (scale 1) full resolution, at 3840 (scale 2) 1/2.
    expect(glowReduction(10)).toBe(1);
    expect(glowReduction(19.9)).toBe(1);
    expect(glowReduction(20)).toBe(2);
    expect(glowReduction(40)).toBe(2);
    expect(glowReduction(63.9)).toBe(2);
    expect(glowReduction(64)).toBe(4);
    expect(glowReduction(200)).toBe(4);
  });

  it('covers the union of rects with disjoint rects, each pixel once', () => {
    let seed = 7;
    const rnd = (n: number) => {
      seed = (seed * 1103515245 + 12345) & 0x7fffffff;
      return seed % n;
    };
    for (let round = 0; round < 50; round++) {
      const rs: Bounds[] = [];
      for (let i = 0; i < 1 + rnd(12); i++) {
        const x0 = rnd(60);
        const y0 = rnd(60);
        rs.push({ x0, y0, x1: x0 + 1 + rnd(30), y1: y0 + 1 + rnd(30) });
      }
      const want = new Uint8Array(100 * 100);
      for (const r of rs)
        for (let y = r.y0; y < r.y1; y++) for (let x = r.x0; x < r.x1; x++) want[y * 100 + x] = 1;
      const got = new Uint8Array(100 * 100);
      for (const r of coverOf(rs)) {
        expect(r.x1).toBeGreaterThan(r.x0);
        expect(r.y1).toBeGreaterThan(r.y0);
        for (let y = r.y0; y < r.y1; y++) for (let x = r.x0; x < r.x1; x++) got[y * 100 + x] = got[y * 100 + x]! + 1;
      }
      expect(Math.max(...got)).toBeLessThanOrEqual(1);
      expect([...got]).toEqual([...want]);
    }
    // Rects in a row join into one band: a line of letters is one or a few rects, not one a letter.
    expect(
      coverOf([
        { x0: 0, y0: 0, x1: 10, y1: 10 },
        { x0: 8, y0: 0, x1: 20, y1: 10 },
      ]),
    ).toEqual([{ x0: 0, y0: 0, x1: 20, y1: 10 }]);
  });

  it('draws nothing reduced on a context that is not a real canvas (node, a recorder): the caller draws as before', () => {
    const ctx = traceCtx(3840, 2160);
    let cast = 0;
    expect(castReducedGlow(ctx, 20, '#ffd200', {}, () => cast++)).toBe(false);
    expect(cast).toBe(0);
    expect(ctx.trace).toEqual([]);
  });

  it('switch on or off, a glowing outlined text draws the same calls on a recording context (scales 1 and 2)', () => {
    const o: TextObject = clampTextObject({
      id: 't',
      type: 'text',
      box: { x: 100, y: 100, w: 1200, h: 400, rotation: 0 },
      text: 'Glow\naround',
      style: {
        ...DEFAULT_LYRIC_STYLE,
        outline: { width: 8, color: { r: 220, g: 20, b: 20, a: 1 } },
        glow: { radius: 10, color: { r: 255, g: 210, b: 0, a: 0.8 } },
      },
      opacity: 1,
    });
    const l = layoutRich(testMeasurer(), o, LEGACY_FONT_ENV);
    for (const scale of [1, 2]) {
      const drawn = (sw: boolean) => {
        const restore = setGlowReducedBlur(sw);
        try {
          const ctx = traceCtx(3840, 2160);
          paint.paintRich(ctx, o, l, scale, LEGACY_FONT_ENV, { pictures: false });
          return traceDigest(ctx.trace);
        } finally {
          restore();
        }
      };
      expect(drawn(true)).toBe(drawn(false));
    }
  });
});
