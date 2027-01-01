/**
 * 0.18 ET6 (PROGRESS_LOOK_ON, ADR 0006 compat row): a chart shape drawn with its own shadow carries `chartShadow` in
 * its key row's sig while the switch is on, so a build that does not draw a chart's shadow (0.15.0, or the switch off)
 * never reuses a row computed with it; the pool's key task keys it without the shadow when given `progressLook: false`.
 * A chart without a shadow keeps 0.15.0's sig. The switch is injected, never edited.
 */
import type { Slide } from '@ordo/domain';
import { pictureSource, prerenderKey } from '@ordo/domain/prerender.ts';
import { describe, expect, it } from 'vitest';
import { sigMarks } from '../src/prerenderkeys.ts';
import { prerenderKeysTask } from '../src/slidetasks.ts';
import { bigSlide, rect } from './prerender-helpers.ts';

const box = (x: number, y: number, w: number, h: number) => ({ x, y, w, h, rotation: 0 });
const ink = { r: 0, g: 0, b: 0, a: 1 };
const chartOf = (shadow: boolean): Slide => {
  const s = bigSlide('c', 4, 'c');
  return {
    ...s,
    objects: [
      ...s.objects,
      rect('chart', box(300, 200, 800, 300), {
        chart: {
          unit: 2,
          categories: ['Raised'],
          groups: [{ kind: 'bar', dir: 'bar', series: [{ values: [1], fill: 0 }] }],
          fills: [{ color: ink }],
          lines: [],
          texts: [{ fontFamily: 'Inter', fontSizePx: 36, color: ink }],
        },
        ...(shadow ? { shadow: { dx: 0, dy: 4, blur: 12, color: { r: 0, g: 0, b: 0, a: 0.6 } } } : {}),
      } as never),
    ],
    prerender: { why: ['chosen'], live: ['lyric'] },
    draw: 'picture',
  };
};
const keyOf = (s: Slide, progressLook?: boolean) =>
  prerenderKey(
    pictureSource(s, s.prerender?.live ?? [], {
      mediaFile: () => undefined,
      fonts: [],
      ...(progressLook === undefined ? {} : { progressLook }),
    }),
  );

describe('PROGRESS_LOOK_ON in the key rows', () => {
  it('a shadowed chart carries chartShadow in its sig while on; a chart without a shadow does not', () => {
    // N7's chartLook (CHART_LOOK_ON, default on) marks this bar chart too; it is off here, where the shadow is the subject.
    // So does chartPpt (CHART_PPT_ON).
    const sw = { chartLook: false, chartPpt: false };
    expect(sigMarks(chartOf(true), sw)).toEqual({ drawn: ['chartDraw', 'chartShadow'] });
    expect(sigMarks(chartOf(true), { ...sw, progressLook: false })).toEqual({ drawn: ['chartDraw'] });
    expect(sigMarks(chartOf(false), sw)).toEqual({ drawn: ['chartDraw'] });
    expect(sigMarks(chartOf(true), {})).toEqual({
      drawn: ['chartDraw', 'chartFit', 'chartLook', 'chartPpt', 'chartShadow'],
    });
  });
  it('the keys task keys without the shadow when told the switch is off', () => {
    const s = chartOf(true);
    const run = (o: { progressLook?: false }) =>
      prerenderKeysTask({ slides: [{ slideId: s.id, standIn: s, media: {} }], fonts: [], ...o }).keys[0];
    expect(run({ progressLook: false })).toMatchObject({ key: keyOf(s, false) });
    expect(run({})).toMatchObject({ key: keyOf(s) });
    expect(keyOf(s, false)).not.toBe(keyOf(s, true));
  });
});
