import { describe, expect, it } from 'vitest';
import { canvasFit, workArea } from '../src/views/editor/canvas/fit.ts';
import { ZOOMS, zoomBy, zoomOf, zoomValue } from '../src/views/editor/zoom.ts';

describe('the sizes of the slide in the editor', () => {
  it('steps through every size and stops at the ends; an older 100% is Fit', () => {
    let z = ZOOMS[0]![0];
    const seen = [z];
    for (let i = 0; i < 10; i++) {
      z = zoomBy(z, 1);
      if (seen.at(-1) !== z) seen.push(z);
    }
    expect(seen).toEqual(ZOOMS.map(([v]) => v));
    expect(zoomBy(0.5, -1)).toBe(0.5);
    expect(zoomBy(1, 1)).toBe(1.25);
    expect(zoomValue(1)).toBe('fit');
    for (const [v] of ZOOMS) expect(zoomOf(zoomValue(v))).toBe(v);
    expect(zoomOf('7')).toBe('fit');
  });
  it('a size past Fit is larger than its pane, with room round it to scroll to', () => {
    const pane = { w: 1000, h: 700 };
    const fit = canvasFit(pane, false, 'fit', 1)!;
    const two = canvasFit(pane, false, 2, 1)!;
    expect(two.w).toBeCloseTo(fit.w * 2);
    expect(workArea(pane, two)).toEqual({ x: 0, y: 0 });
    expect(workArea(pane, two, 48)).toEqual({ x: 48, y: 48 });
    expect(workArea(pane, fit, 48).y).toBeGreaterThan(48);
  });
});
