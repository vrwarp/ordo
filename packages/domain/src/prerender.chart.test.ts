/**
 * Track K (spec-K D3): the picture key and the chart switch. With `CHART_ON` on, a shape that holds `chart` is drawn
 * by the chart drawer, so its drawn part carries `chartDraw: 1`: a picture baked by a build that drew the legacy rect
 * (0.14.0, or this build with the switch off) never matches the on key, and never stands in. With the switch off the
 * drawn part is 0.14.0's, byte for byte. A slide without a chart keeps its key either way. Injected, never edited.
 */
import { describe, expect, it } from 'vitest';
import { drawnPart, type PictureInputs, pictureSource, prerenderKey, standbyId } from './prerender.ts';
import type { ChartData, ShapeObject, Slide } from './schemas.ts';

const box = { x: 100, y: 100, w: 1200, h: 700, rotation: 0 };
const data: ChartData = {
  unit: 2,
  categories: ['A', 'B', 'C'],
  groups: [{ kind: 'bar', dir: 'col', series: [{ name: 'Giving', values: [3, 5, 2], fill: 0 }] }],
  fills: [{ color: { r: 200, g: 0, b: 0, a: 1 } }],
  lines: [],
  texts: [{ fontFamily: 'Inter', fontSizePx: 36, color: { r: 255, g: 255, b: 255, a: 1 } }],
};
const shape = (extra: Partial<ShapeObject> = {}): ShapeObject => ({
  id: 'c',
  type: 'shape',
  box,
  shape: 'rect',
  opacity: 1,
  radius: 0,
  ...extra,
});
const slide = (o: ShapeObject): Slide => ({ id: 's', objects: [o] });
const inputs = (charts?: boolean): PictureInputs => ({
  mediaFile: () => undefined,
  fonts: [],
  ...(charts === undefined ? {} : { charts }),
});
const src = (s: Slide, charts?: boolean) => pictureSource(s, [], inputs(charts));
const key = (s: Slide, charts?: boolean) => prerenderKey(src(s, charts));

describe('the picture key and the chart switch (track K)', () => {
  const chart = slide(shape({ chart: data }));
  const rect = slide(shape());

  it('off: the drawn part is the object as 0.14.0 keys it (no marker)', () => {
    const part = drawnPart(chart, [], { charts: false }).objects[0]!;
    expect(part).not.toHaveProperty('chartDraw');
    const { id: _id, ...rest } = chart.objects[0]!;
    expect(part).toEqual(rest);
  });

  it('on: a chart shape carries chartDraw 1, so an off (legacy rect) picture never matches nor stands in', () => {
    expect(drawnPart(chart, [], { charts: true }).objects[0]).toMatchObject({ chartDraw: 1, chart: data });
    expect(key(chart, true)).not.toBe(key(chart, false));
    expect(standbyId(src(chart, true))).not.toBe(standbyId(src(chart, false)));
  });

  it('on: every data edit re-keys the slide', () => {
    const edited = slide(shape({ chart: { ...data, categories: ['A', 'B', 'D'] } }));
    expect(key(edited, true)).not.toBe(key(chart, true));
  });

  it('a slide without a chart keeps its key either way', () => {
    expect(key(rect, true)).toBe(key(rect, false));
    expect(drawnPart(rect, [], { charts: true })).toEqual(drawnPart(rect, [], { charts: false }));
  });

  it('never changes the slide it reads', () => {
    const s = slide(shape({ chart: data }));
    key(s, true);
    expect(s.objects[0]).not.toHaveProperty('chartDraw');
  });
});
