import { CHART_ON } from '@ordo/domain/charts.ts';
import { m9Chart } from '@ordo/domain/m9.test-util.ts';
import { describe, expect, it } from 'vitest';
import '../index.ts';
import { shapeDrawerRegistered, shapeDrawersWanted } from '../shape.ts';

/** The renderer's index (outputs, stage, thumbnails, editor) registers the chart loader exactly while CHART_ON. */
describe('the renderer index and the chart loader', () => {
  it('a chart shape wants the chart drawer exactly when charts are on', () => {
    const chart = { type: 'shape', chart: m9Chart() };
    expect(shapeDrawerRegistered('chart')).toBe(false);
    expect(shapeDrawersWanted([chart]).includes('chart')).toBe(CHART_ON);
  });
});
