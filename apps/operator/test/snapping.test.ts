import type { Box } from '@ordo/domain';
import { describe, expect, it } from 'vitest';
import { snapBox, snapPoint } from '../src/views/editor/snapping.ts';

const box = (x: number, y: number, w = 100, h = 100): Box => ({ x, y, w, h, rotation: 0 });
/** Off every edge and middle of the others, so that only the spaces are in line. */
const row = [box(103, 217), box(303, 217)];

describe('equal spaces (snapping.ts)', () => {
  it('next after two, before two, between two; across as well as down', () => {
    const turn = (b: Box): Box => ({ ...b, x: b.y, y: b.x, w: b.h, h: b.w });
    for (const down of [false, true]) {
      const t = down ? turn : (b: Box) => b;
      const go = (others: Box[], b: Box) => {
        const r = snapBox(t(b), others.map(t), 10);
        return { at: down ? r.y : r.x, gaps: r.guides.gaps?.filter((g) => g.axis === (down ? 'y' : 'x')) };
      };
      expect(go(row, box(508, 240))).toMatchObject({
        at: 503,
        gaps: [
          { from: 203, to: 303 },
          { from: 403, to: 503 },
        ],
      });
      expect(go([box(503, 217), box(703, 217)], box(296, 240)).at).toBe(303);
      expect(go([box(103, 217), box(703, 217)], box(408, 240))).toMatchObject({
        at: 403,
        gaps: [
          { from: 203, to: 403 },
          { from: 503, to: 703 },
        ],
      });
    }
  });
  it('not out of reach, in another row, or with what lies under it all; an edge in line goes first', () => {
    expect(snapBox(box(540, 240), row, 10).x).toBe(540);
    expect(snapBox(box(508, 640), row, 10)).toMatchObject({ x: 508, guides: { x: [] } });
    expect(snapBox(box(508, 640), row, 10).guides.gaps).toBeUndefined();
    expect(snapBox(box(508, 240), [...row, box(0, 0, 1920, 1080)], 10).x).toBe(503);
    // Something else has its left side at 505, as near as the space.
    expect(snapBox(box(508, 240), [...row, box(505, 800)], 10).x).toBe(505);
    // Two in one place are one neighbor.
    expect(snapBox(box(508, 240), [...row, ...row], 10).x).toBe(503);
  });
});

describe('a corner or a side dragged (snapPoint)', () => {
  const others = [box(700, 300, 200, 150)];
  it('goes to the edges and middles around it, a side only its own way', () => {
    expect(snapPoint({ x: 693, y: 452 }, others, { x: true, y: true }, 10)).toEqual({
      x: 700,
      y: 450,
      guides: { x: [700], y: [450] },
    });
    expect(snapPoint({ x: 693, y: 452 }, others, { x: true, y: false }, 10)).toMatchObject({
      x: 700,
      y: 452,
    });
    expect(snapPoint({ x: 640, y: 600 }, others, { x: true, y: true }, 10)).toMatchObject({ x: 640, y: 600 });
  });
  it('of something that keeps its shape goes along its diagonal, whichever corner it is', () => {
    for (const [fx, fy] of [
      [1, 1],
      [-1, 1],
      [1, -1],
      [-1, -1],
    ] as const) {
      const from = { x: 700 - fx * 400, y: 420 - fy * 250 };
      const to = { x: from.x + fx * 395, y: from.y + fy * 197.5 };
      const r = snapPoint({ x: to.x + 1, y: to.y - 2 }, others, { x: true, y: true, from, to }, 10);
      expect(r.guides.x.length + r.guides.y.length, `${fx},${fy}`).toBe(1);
      expect(Math.abs((r.x - from.x) / (r.y - from.y))).toBeCloseTo(2);
      if (r.guides.x.length) expect(r.x).toBeCloseTo(r.guides.x[0]!);
      else expect(r.y).toBeCloseTo(r.guides.y[0]!);
    }
  });
});
