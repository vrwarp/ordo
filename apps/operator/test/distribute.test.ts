/**
 * ed1 EO-5 (`MULTI_PANEL_ON`): align to each other and distribute, pure (views/editor/placement.ts). Units are what
 * moves together: a group (`origin.group`) is one unit; a unit is measured by its bounds as drawn (rotated boxes
 * by their turned bounds). Distribute keeps the first and last unit, makes the gaps between unit edges equal, and
 * only moves (sizes kept, a locked object too). Red first.
 */
import type { SlideObject } from '@ordo/domain';
import { describe, expect, it } from 'vitest';
import { boundsOf, groupBox } from '../src/views/editor/ops/group.ts';
import { alignToSelection, distribute, movedBy, selectionUnits } from '../src/views/editor/placement.ts';

const rect = (id: string, x: number, y: number, w = 100, h = 100, over: object = {}): SlideObject =>
  ({
    id,
    type: 'shape',
    shape: 'rect',
    box: { x, y, w, h, rotation: 0 },
    opacity: 1,
    radius: 0,
    ...over,
  }) as SlideObject;

const apply = (objects: SlideObject[], moves: Map<string, { dx: number; dy: number }>) =>
  objects.map((o) => {
    const m = moves.get(o.id);
    return m ? movedBy(o, m.dx, m.dy) : o;
  });
const gapsX = (objects: SlideObject[]) => {
  const us = selectionUnits(objects)
    .map((u) => groupBox(u)!)
    .map((b) => boundsOf(b))
    .sort((a, b) => a.x0 - b.x0);
  return us.slice(1).map((b, i) => b.x0 - us[i]!.x1);
};

describe('distribute and align to each other (EO-5)', () => {
  it('equal gaps between unit edges; the first and last stay', () => {
    const objs = [rect('a', 0, 0), rect('b', 130, 50, 60), rect('c', 500, 20, 200)];
    const out = apply(objs, distribute(objs, 'x'));
    const g = gapsX(out);
    expect(Math.abs(g[0]! - g[1]!)).toBeLessThan(1e-9);
    expect(out[0]!.box).toEqual(objs[0]!.box);
    expect(out[2]!.box).toEqual(objs[2]!.box);
    // Only moved: sizes and the other axis kept.
    expect(out[1]!.box.w).toBe(60);
    expect(out[1]!.box.y).toBe(50);
  });
  it('a rotated unit is measured by its drawn bounds', () => {
    const objs = [
      rect('a', 0, 0),
      rect('b', 200, 0, 200, 20, { box: { x: 200, y: 0, w: 200, h: 20, rotation: 90 } }),
      rect('c', 800, 0),
    ];
    const out = apply(objs, distribute(objs, 'x'));
    const g = gapsX(out);
    expect(Math.abs(g[0]! - g[1]!)).toBeLessThan(1e-9);
  });
  it('a group counts as one unit and moves together', () => {
    const g = { origin: { src: 'pptx', group: 7 } };
    const objs = [
      rect('a', 0, 0),
      rect('g1', 300, 0, 50, 50, g),
      rect('g2', 360, 0, 50, 50, g),
      rect('c', 900, 0),
    ];
    expect(selectionUnits(objs)).toHaveLength(3);
    const moves = distribute(objs, 'x');
    expect(moves.get('g1')).toEqual(moves.get('g2'));
    const out = apply(objs, moves);
    expect(out[2]!.box.x - out[1]!.box.x).toBe(60);
    const gg = gapsX(out);
    expect(Math.abs(gg[0]! - gg[1]!)).toBeLessThan(1e-9);
  });
  it('fewer than three units: nothing moves', () => {
    expect(distribute([rect('a', 0, 0), rect('b', 300, 0)], 'x').size).toBe(0);
  });
  it('a locked object keeps its size', () => {
    const objs = [rect('a', 0, 0), rect('l', 120, 0, 300, 80, { locked: true }), rect('c', 900, 0)];
    const out = apply(objs, distribute(objs, 'x'));
    expect(out[1]!.box.w).toBe(300);
    expect(out[1]!.box.h).toBe(80);
  });
  it('align to each other: left edges meet the selection’s left; bottom edges its bottom', () => {
    const objs = [rect('a', 50, 0), rect('b', 300, 200, 40, 40), rect('c', 10, 90)];
    const left = apply(objs, alignToSelection(objs, 'left'));
    expect(left.map((o) => o.box.x)).toEqual([10, 10, 10]);
    const bottom = apply(objs, alignToSelection(objs, 'bottom'));
    expect(bottom.map((o) => o.box.y + o.box.h)).toEqual([240, 240, 240]);
    const cx = apply(objs, alignToSelection(objs, 'cx'));
    const mid = (o: SlideObject) => o.box.x + o.box.w / 2;
    expect(new Set(cx.map(mid)).size).toBe(1);
  });
});
