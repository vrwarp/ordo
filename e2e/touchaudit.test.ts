/**
 * Review finding ux-8: the touch audit measures the gaps between adjacent targets (design-editor-tools P6: 44 px
 * targets with 8 px gaps on a coarse pointer). The pure part, `boxGap` and `gapMisses`, against hand-made boxes.
 */
import { describe, expect, it } from 'vitest';
import { boxGap, gapMisses, type TargetBox } from './touchaudit.ts';

const box = (what: string, x: number, y: number, w = 44, h = 44): TargetBox => ({ what, x, y, w, h });

describe('gaps between touch targets', () => {
  it('measures side by side, stacked, diagonal, touching and overlapping boxes', () => {
    expect(boxGap(box('a', 0, 0), box('b', 52, 0))).toBe(8);
    expect(boxGap(box('a', 0, 0), box('b', 0, 48))).toBe(4);
    expect(boxGap(box('a', 0, 0), box('b', 50, 60))).toBe(16);
    expect(boxGap(box('a', 0, 0), box('b', 44, 0))).toBe(0);
    expect(boxGap(box('a', 0, 0), box('b', 20, 20))).toBe(0);
  });
  it('flags adjacent pairs under 8 px only, and not targets far apart', () => {
    const grid = [box('r1c1', 0, 0), box('r1c2', 48, 0), box('r2c1', 0, 52), box('far', 300, 300)];
    expect(gapMisses('grid', grid)).toEqual([{ where: 'grid', a: 'r1c1', b: 'r1c2', gap: 4 }]);
    expect(gapMisses('ok', [box('a', 0, 0), box('b', 52, 0), box('c', 0, 52)])).toEqual([]);
  });
});
