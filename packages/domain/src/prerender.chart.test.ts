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

describe('the picture key and CHART_LOOK_ON (N7: the chart drawn as PowerPoint draws it)', () => {
  type L = { chartLook?: boolean; charts?: boolean };
  const lKey = (s: Slide, sw: L) =>
    prerenderKey(pictureSource(s, [], { mediaFile: () => undefined, fonts: [], ...sw }));
  const lPart = (s: Slide, sw: L) => drawnPart(s, [], sw).objects[0];
  const bars = slide(shape({ chart: data }));
  const pie = slide(
    shape({ chart: { ...data, groups: [{ kind: 'pie', vary: true, series: [{ values: [3, 5, 2] }] }] } }),
  );

  it('a chart with axes keys anew with the switch on (its order, axis and legend keys change)', () => {
    expect(lKey(bars, { chartLook: true })).not.toBe(lKey(bars, { chartLook: false }));
    expect(lPart(bars, { chartLook: true })).toMatchObject({ chartDraw: 1, chartLook: 1 });
    expect(lPart(bars, { chartLook: false })).not.toHaveProperty('chartLook');
  });

  it('a pie keeps its key; with charts off nothing is marked', () => {
    expect(lKey(pie, { chartLook: true })).toBe(lKey(pie, { chartLook: false }));
    expect(lPart(bars, { charts: false, chartLook: true })).not.toHaveProperty('chartLook');
  });
});

describe("the picture key and CHART_PPT_ON (a chart laid out at PowerPoint's measures)", () => {
  type P = { chartPpt?: boolean; charts?: boolean };
  const pKey = (s: Slide, sw: P) =>
    prerenderKey(pictureSource(s, [], { mediaFile: () => undefined, fonts: [], ...sw }));
  const pPart = (s: Slide, sw: P) => drawnPart(s, [], sw).objects[0];
  const bars = slide(shape({ chart: data }));
  const pie = slide(
    shape({ chart: { ...data, groups: [{ kind: 'pie', vary: true, series: [{ values: [3, 5, 2] }] }] } }),
  );
  const { title: _t, legend: _l, ...plain } = data;
  const goal = slide(
    shape({
      chart: {
        ...plain,
        groups: [{ kind: 'bar', dir: 'bar', overlap: 100, series: [{ values: [9] }, { values: [4] }] }],
        axes: [
          { dim: 'x', kind: 'cat', pos: 'l', hidden: true },
          { dim: 'y', kind: 'val', pos: 'b', hidden: true, min: 0, max: 9 },
        ],
      },
    }),
  );

  it('every chart keys anew with the switch on, but the progress bar, which keeps its layout', () => {
    for (const s of [bars, pie]) {
      expect(pKey(s, { chartPpt: true })).not.toBe(pKey(s, { chartPpt: false }));
      expect(pPart(s, { chartPpt: true })).toMatchObject({ chartPpt: 1 });
    }
    expect(pKey(goal, { chartPpt: true })).toBe(pKey(goal, { chartPpt: false }));
    expect(pPart(bars, { charts: false, chartPpt: true })).not.toHaveProperty('chartPpt');
  });

  it('a progress chart with its goal in the label is keyed apart, with a title and without; no other chart is', () => {
    const own = goal.objects[0] as ShapeObject;
    const c = own.chart!;
    const g = c.groups[0]!;
    const labels = { show: ['value', 'category'] as ('value' | 'category')[], sep: ' of ' };
    const said = { ...c, groups: [{ ...g, series: [g.series[0]!, { ...g.series[1]!, labels }] }] };
    const part = (chart: typeof c) => pPart(slide({ ...own, chart }), {});
    expect(part(said)).toMatchObject({ chartPpt: 1, chartGoal: 1 });
    expect(part({ ...said, title: { text: 'Roof', style: 0 } })).toMatchObject({ chartPpt: 1, chartGoal: 1 });
    expect(part(c)).not.toHaveProperty('chartGoal');
    for (const s of [bars, pie]) expect(pPart(s, {})).not.toHaveProperty('chartGoal');
    // A PowerPoint chart shows its axes, or has another separator.
    const axes = c.axes!.map((a) => ({ ...a, hidden: false }));
    expect(part({ ...said, axes })).not.toHaveProperty('chartGoal');
  });
});
