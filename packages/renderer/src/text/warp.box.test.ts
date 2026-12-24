import { DEFAULT_LYRIC_STYLE, type TextObject, type TextWarpPreset } from '@ordo/domain';
import { describe, expect, it } from 'vitest';
import { clearWarpMemo, warpArcs } from '../geom/textwarp.ts';
import { traceCtx } from '../trace.test-util.ts';
import { LEGACY_FONT_ENV } from './fonts.ts';
import { paintRich } from './paint.ts';
import { clampTextObject, layoutRich } from './rich.ts';
import { testMeasurer } from './test-util.ts';
import { makeWarpPainter } from './warp.ts';

/*
 * 0.16.0 BT2 (WARP_BOX_ON, injected as `makeWarpPainter({ box })`): the Boxed look on bent text. The box is the
 * rectangle bounding the warped ink grown by the insets (the warp painter's `box` hook), not the flat layout's ink box;
 * flat text keeps its box. Read from the box's path (the first `rect`/`roundRect` of the draw) on a recording context.
 */

const BOX = { x: 200, y: 100, w: 1200, h: 450, rotation: 0 };
const fill = { color: { r: 0, g: 0, b: 255, a: 1 }, radius: 0 };
function obj(preset: TextWarpPreset | undefined): TextObject {
  return clampTextObject({
    id: 't',
    type: 'text',
    box: BOX,
    text: 'Rejoice',
    style: {
      ...DEFAULT_LYRIC_STYLE,
      fontFamily: 'Golden',
      fontSizePx: 120,
      fill,
      insets: { l: 10, t: 10, r: 10, b: 10 },
    },
    opacity: 1,
    ...(preset ? { warp: { preset } } : {}),
  });
}

/** The box `paintRich` fills first: [x, y, w, h] of its first rect, logical px (scale 1, no rotation). */
function boxOf(o: TextObject, box: boolean): number[] {
  clearWarpMemo();
  const ctx = traceCtx(3840, 2160);
  const l = layoutRich(testMeasurer(), o, LEGACY_FONT_ENV);
  paintRich(ctx, o, l, 1, LEGACY_FONT_ENV, { painter: makeWarpPainter({ box }), pictures: false });
  const r = ctx.trace.find((e) => e[0] === 'call' && (e[1] === 'rect' || e[1] === 'roundRect'));
  return (r?.slice(2, 6) ?? []) as number[];
}

describe('BT2: the Boxed look on bent text', () => {
  it('review editor-6: a draw at another scale first does not change the box a later draw gets', () => {
    const o = obj('textArchUp');
    const l = layoutRich(testMeasurer(), o, LEGACY_FONT_ENV);
    const painter = makeWarpPainter({ box: true });
    const drawAt = (s: number) => {
      const ctx = traceCtx(3840, 2160);
      paintRich(ctx, o, l, s, LEGACY_FONT_ENV, { painter, pictures: false });
      const r = ctx.trace.find((e) => e[0] === 'call' && (e[1] === 'rect' || e[1] === 'roundRect'));
      return ((r?.slice(2, 6) ?? []) as number[]).map((v) => v / s);
    };
    clearWarpMemo();
    const fresh = drawAt(2);
    clearWarpMemo();
    drawAt(0.125);
    expect(drawAt(2)).toEqual(fresh);
  });

  it('switch on: a warped object’s box bounds the warp’s area (Inflate fills its box), grown by the insets', () => {
    const on = boxOf(obj('textInflate'), true);
    const off = boxOf(obj('textInflate'), false);
    expect(on).not.toEqual(off);
    // Inflate's ink spans the box's width: the box reaches the object box's sides plus the 10 px insets, within 1 px.
    expect(Math.abs(on[0]! - (BOX.x - 10))).toBeLessThanOrEqual(1);
    expect(Math.abs(on[0]! + on[2]! - (BOX.x + BOX.w + 10))).toBeLessThanOrEqual(1);
    // and lies within the warp's hull grown by the insets.
    const hull = warpArcs('textInflate', BOX.w, BOX.h)!.arcs.flatMap((a) => Array.from(a.xy));
    const ys = hull.filter((_, i) => i % 2 === 1);
    expect(on[1]!).toBeGreaterThanOrEqual(BOX.y + Math.min(...ys) - 10 - 1);
    expect(on[1]! + on[3]!).toBeLessThanOrEqual(BOX.y + Math.max(...ys) + 10 + 1);
  });

  it('switch on: an arch’s box covers the letters turned along the arc', () => {
    const on = boxOf(obj('textArchUp'), true);
    const off = boxOf(obj('textArchUp'), false);
    expect(on).not.toEqual(off);
    expect(on[2]!).toBeGreaterThan(off[2]!);
  });

  it('flat text keeps its box (same calls) with the switch on', () => {
    expect(boxOf(obj(undefined), true)).toEqual(boxOf(obj(undefined), false));
  });
});
