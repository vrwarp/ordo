import { describe, expect, it } from 'vitest';
import type { Ctx2D } from '../ctx.ts';
import { paintedBounds } from './pictures.ts';

/*
 * Judge-pilot fix 1 (0.16.0, fx-combos p12 / bt3-inflate-outline): a bent text drawn from its glyph outlines
 * (`WARP_OUTLINE_ON`, warp-core.ts `drawOutline`) strokes its outline pass as a path (`ctx.stroke()`). The bounding
 * context of `paintedBounds` had no `stroke`: the call threw inside the warp painter, which drew that run's outline
 * plain (flat `strokeText`) instead, so the picture's rect and the object's reach held the flat outline, not the bent
 * one, and a picture copy (every draw after the first) cut the bent outline at that rect. A stroked path reaches half
 * its line width past its points (a miter join up to the miter limit times that), under the transform.
 */

const measure = { measureText: () => ({ width: 0 }) } as unknown as Ctx2D;
const ID = { a: 1, b: 0, c: 0, d: 1, e: 0, f: 0 };

function strokedSquare(c: Ctx2D, lineWidth: number, join: CanvasLineJoin = 'round'): void {
  c.lineWidth = lineWidth;
  c.lineJoin = join;
  c.beginPath();
  c.moveTo(100, 100);
  c.lineTo(200, 100);
  c.lineTo(200, 150);
  c.lineTo(100, 150);
  c.closePath();
  c.stroke();
}

describe('paintedBounds of a stroked path (judge-pilot fix 1)', () => {
  it('bounds a stroked path by its points grown by half the line width (round join), plus the AA margin', () => {
    const b = paintedBounds(measure, ID, undefined, (c) => strokedSquare(c, 16));
    // 8 px half width times the bound's stretch at the identity (|col 1| + |col 2| = 2), 2 px antialiasing.
    expect(b).toEqual({ x0: 82, y0: 82, x1: 218, y1: 168 });
  });

  it('grows a miter join by the miter limit and scales the width with the transform', () => {
    const miter = paintedBounds(measure, ID, undefined, (c) => {
      c.miterLimit = 2;
      strokedSquare(c, 16, 'miter');
    });
    expect(miter).toEqual({ x0: 66, y0: 66, x1: 234, y1: 184 });
    const twice = paintedBounds(measure, { a: 2, b: 0, c: 0, d: 2, e: 0, f: 0 }, undefined, (c) =>
      strokedSquare(c, 16),
    );
    // Points at 200..400 x 200..300 device px; half width 8 logical px, the bound's stretch (|col 1| + |col 2|) 4.
    expect(twice).toEqual({ x0: 166, y0: 166, x1: 434, y1: 334 });
  });

  it('keeps the shadow of a stroked path and the clip it is drawn under', () => {
    const b = paintedBounds(measure, ID, undefined, (c) => {
      c.shadowOffsetX = 20;
      strokedSquare(c, 4);
    });
    expect(b).toEqual({ x0: 94, y0: 93, x1: 227, y1: 157 });
    const clipped = paintedBounds(measure, ID, undefined, (c) => {
      c.beginPath();
      c.rect(0, 0, 150, 1000);
      c.clip();
      strokedSquare(c, 16);
    });
    expect(clipped).toEqual({ x0: 82, y0: 82, x1: 152, y1: 168 });
  });

  it('a filled path still bounds by its points alone', () => {
    const b = paintedBounds(measure, ID, undefined, (c) => {
      c.lineWidth = 16;
      c.beginPath();
      c.moveTo(100, 100);
      c.lineTo(200, 150);
      c.lineTo(100, 150);
      c.closePath();
      c.fill();
    });
    expect(b).toEqual({ x0: 98, y0: 98, x1: 202, y1: 152 });
  });
});
