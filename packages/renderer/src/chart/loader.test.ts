import { m9Chart } from '@ordo/domain/m9.test-util.ts';
import { describe, expect, it } from 'vitest';
import { loadShapeDrawers, shapeDrawerRegistered, shapeDrawersWanted } from '../shape.ts';
import { registerChartLoader } from './loader.ts';

/*
 * The chart drawer's loader (track K, spec-K D2/D4), the switch injected both ways. This file imports neither the
 * renderer's index nor the bake, so no host has registered a loader yet.
 */
const chart = {
  id: 'c',
  type: 'shape',
  box: { x: 0, y: 0, w: 10, h: 10, rotation: 0 },
  shape: 'rect',
  opacity: 1,
  radius: 0,
  chart: m9Chart(),
};

describe('the chart loader', () => {
  it('off: registers nothing, so a chart shape wants no drawer and keeps its legacy rect (0.14.0)', () => {
    const off = registerChartLoader(false);
    expect(shapeDrawersWanted([chart])).toEqual([]);
    off();
  });

  it('on: a chart shape wants the chart drawer, loaded once, lazily', async () => {
    const off = registerChartLoader(true);
    expect(shapeDrawerRegistered('chart')).toBe(false);
    expect(shapeDrawersWanted([chart])).toEqual(['chart']);
    expect(await loadShapeDrawers([chart])).toBe(true);
    expect(shapeDrawerRegistered('chart')).toBe(true);
    expect(shapeDrawersWanted([chart])).toEqual([]);
    off();
  });
});
