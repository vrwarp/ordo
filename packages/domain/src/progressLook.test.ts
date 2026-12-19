/** 0.18 ET6: the picture key marks a chart shape drawn with its own shadow (`PROGRESS_LOOK_ON`, `chartShadow: 1`). */
import { describe, expect, it } from 'vitest';
import { drawnPart, pictureSource, prerenderKey } from './prerender.ts';
import { PROGRESS_LOOK_ON } from './progressLook.ts';
import type { ChartData, ShapeObject, Slide } from './schemas.ts';

const data: ChartData = {
  unit: 2,
  categories: ['Raised'],
  groups: [{ kind: 'bar', dir: 'row', series: [{ name: 'Raised', values: [40_000], fill: 0 }] }],
  fills: [{ color: { r: 200, g: 0, b: 0, a: 1 } }],
  lines: [],
  texts: [{ fontFamily: 'Inter', fontSizePx: 64, color: { r: 255, g: 255, b: 255, a: 1 } }],
};
const shadow = { dx: 0, dy: 4, blur: 12, color: { r: 0, g: 0, b: 0, a: 0.6 } };
const shape = (extra: Partial<ShapeObject> = {}): ShapeObject => ({
  id: 'c',
  type: 'shape',
  box: { x: 100, y: 100, w: 1200, h: 300, rotation: 0 },
  shape: 'rect',
  opacity: 1,
  radius: 0,
  ...extra,
});
const slide = (o: ShapeObject): Slide => ({ id: 's', objects: [o] });
const mark = (o: ShapeObject, progressLook?: boolean) =>
  drawnPart(slide(o), [], progressLook === undefined ? {} : { progressLook }).objects[0]!.chartShadow;
const key = (o: ShapeObject, progressLook?: boolean) =>
  prerenderKey(
    pictureSource(slide(o), [], {
      mediaFile: () => undefined,
      fonts: [],
      ...(progressLook === undefined ? {} : { progressLook }),
    }),
  );

describe('PROGRESS_LOOK_ON in the picture key', () => {
  it('is a build constant (on)', () => {
    expect(PROGRESS_LOOK_ON).toBe(true);
  });
  it('marks a chart with a shadow, with the switch on only', () => {
    expect(mark(shape({ chart: data, shadow }), true)).toBe(1);
    expect(mark(shape({ chart: data, shadow }), false)).toBeUndefined();
    expect(mark(shape({ chart: data, shadow }))).toBe(PROGRESS_LOOK_ON ? 1 : undefined);
  });
  it('no mark without a shadow, nor on a plain shape with a shadow', () => {
    expect(mark(shape({ chart: data }), true)).toBeUndefined();
    expect(mark(shape({ shadow }), true)).toBeUndefined();
  });
  it('no mark while charts are off (the chart is its legacy rect)', () => {
    expect(
      drawnPart(slide(shape({ chart: data, shadow })), [], { charts: false, progressLook: true }).objects[0]!
        .chartShadow,
    ).toBeUndefined();
  });
  it('keys differ either way round for a shadowed chart; the same for one without', () => {
    expect(key(shape({ chart: data, shadow }), true)).not.toBe(key(shape({ chart: data, shadow }), false));
    expect(key(shape({ chart: data }), true)).toBe(key(shape({ chart: data }), false));
  });
});
