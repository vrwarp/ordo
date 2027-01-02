import type { ShapeObject } from '@ordo/domain';
import { layoutChart } from '@ordo/renderer/chart/layout.ts';
import { describe, expect, it } from 'vitest';
import { newChart, withGrid, withKind } from '../src/views/editor/ops/chart.ts';
import { fitCharts, fittedNames, namesTooSmall } from '../src/views/editor/ops/chartFit.ts';

/** The names under the columns of a chart made in ordo (ops/chartFit.ts): every one shown, inside the chart. */

const colours = { fill: { r: 40, g: 90, b: 200, a: 1 }, ink: { r: 0, g: 0, b: 0, a: 1 } };
const BOX = { w: 1200, h: 700 };
const WORDS = {
  short: ['Mudstone', 'Sandstone', 'Regolith', 'Igneous', 'Basalt', 'Gypsum', 'Hematite', 'Olivine'],
  long: [
    'Control Si',
    'Perovskite Single',
    'Tandem Sample A',
    'Tandem Sample B',
    'Cadmium Telluride',
    'Gallium Arsenide',
    'Organic Blend',
    'Quantum Dots',
  ],
  chinese: [
    '春天的茶文化',
    '夏季采摘',
    '秋天的乌龙茶',
    '冬日围炉',
    '明前龙井',
    '武夷岩茶',
    '安溪铁观音',
    '云南普洱',
  ],
};
/** As wide as `chartFit.ts` takes them to be where there is no canvas. */
const em = (t: string) => [...t].reduce((n, c) => n + (c > '\u2e7f' ? 1 : 0.56), 0);

function named(names: string[], kind: 'column' | 'line' | 'bar' = 'column') {
  const d = newChart(kind, colours, 'Inter').chart!;
  return fittedNames(
    withGrid(d, { categories: names, series: [{ name: 'S', values: names.map((_, i) => i + 1) }] }),
    BOX,
  );
}
function drawn(d: NonNullable<ShapeObject['chart']>) {
  const style = d.axes![0]!.text ?? 0;
  const size = d.texts[style]!.fontSizePx;
  const values = new Set(['0', '1', '2', '3', '4', '5', '6', '8', '10']);
  return layoutChart(d, BOX.w, BOX.h, (t, s) => em(t) * d.texts[s]!.fontSizePx, { ppt: true })!.flatMap(
    (m) =>
      m.k === 'text' && m.style === style && !values.has(m.text) ? [{ ...m, w: em(m.text) * size }] : [],
  );
}

describe('the names under the columns', () => {
  for (const [what, all] of Object.entries(WORDS))
    for (let n = 3; n <= 8; n++)
      it(`${n} ${what} names are all there, in the chart and apart`, () => {
        for (const kind of ['column', 'line'] as const) {
          const names = all.slice(0, n);
          const marks = drawn(named(names, kind));
          // With many of them a word wider than its column loses its end; Chinese has no spaces to break at.
          const text = marks.map((m) => m.text).join('');
          if (n < (what === 'chinese' ? 7 : 8))
            expect(text.replace(/\s/g, '')).toBe(names.join('').replace(/\s/g, ''));
          for (const name of names) expect(text).toContain([...name][0]);
          for (const m of marks) {
            expect(m.x - m.w / 2).toBeGreaterThanOrEqual(-1);
            expect(m.x + m.w / 2).toBeLessThanOrEqual(BOX.w + 1);
            for (const o of marks)
              if (o !== m && o.y === m.y) expect(Math.abs(o.x - m.x)).toBeGreaterThanOrEqual((o.w + m.w) / 2);
          }
        }
      });

  it('names that fit keep the size of the other words; the size comes back when they fit again', () => {
    const few = named(['A', 'B', 'C']);
    expect(few.axes![0]!.text).toBeUndefined();
    const many = named(WORDS.long);
    expect(many.texts[many.axes![0]!.text!]!.fontSizePx).toBeLessThan(64);
    const back = fittedNames(
      withGrid(many, { categories: ['A', 'B'], series: [{ name: 'S', values: [1, 2] }] }),
      BOX,
    );
    expect(back.axes![0]!.text).toBeUndefined();
  });
  it('24 categories may leave names out, and none leaves the chart', () => {
    const d = named(Array.from({ length: 24 }, (_, i) => `Category ${i + 1}`));
    const marks = drawn(d);
    expect(marks.length).toBeGreaterThan(2);
    for (const m of marks) expect(m.x + m.w / 2).toBeLessThanOrEqual(BOX.w + 1);
  });
  it('beside bars too; a pie and a progress chart have no names to fit', () => {
    const bar = named(WORDS.long, 'bar');
    expect(bar.axes![0]!.skip).toBe(1);
    const pie = withKind(bar, 'pie', colours);
    expect(fittedNames(pie, BOX)).toBe(pie);
    const goal = newChart('progress', colours, 'Inter', { goal: 10, raised: 4, prefix: '' }).chart!;
    expect(fittedNames(goal, BOX)).toBe(goal);
  });
  it('an edit fits the charts it changed, by data or by size, and never an imported one', () => {
    const o = newChart('column', colours, 'Inter');
    const long = withGrid(o.chart!, {
      categories: WORDS.long,
      series: [{ name: 'S', values: WORDS.long.map((_, i) => i) }],
    });
    const deck = (x: ShapeObject) =>
      ({ meta: {}, sections: [{ slides: [{ id: 's', objects: [x] }] }] }) as unknown as Parameters<
        typeof fitCharts
      >[0];
    const first = (p: ReturnType<typeof deck>) => p.sections[0]!.slides[0]!.objects[0] as ShapeObject;
    const fitted = first(fitCharts(deck(o), deck({ ...o, chart: long })));
    expect(fitted.chart!.axes![0]!.skip).toBe(1);
    const size = (x: ShapeObject) => x.chart!.texts[x.chart!.axes![0]!.text!]!.fontSizePx;
    const wide = first(fitCharts(deck(fitted), deck({ ...fitted, box: { ...fitted.box, w: 1900 } })));
    expect(size(wide)).toBeGreaterThan(size(fitted));
    const moved = { ...fitted, box: { ...fitted.box, x: 5 } };
    expect(first(fitCharts(deck(fitted), deck(moved)))).toBe(moved);
    const origin = { src: 'pptx' };
    const theirs = { ...o, origin, chart: long };
    expect(first(fitCharts(deck({ ...o, origin }), deck(theirs)))).toBe(theirs);
  });
});

describe('names too small to read from far away', () => {
  const named = (kind: 'column' | 'bar' | 'line', names: string[], box = { w: 1200, h: 700 }) => {
    const ink = { r: 0, g: 0, b: 0, a: 1 };
    const d = newChart(kind, { fill: { r: 40, g: 90, b: 200, a: 1 }, ink }, 'Inter').chart!;
    return fittedNames(
      withGrid(d, { categories: names, series: [{ name: 'S', values: names.map(() => 1) }] }),
      box,
    );
  };
  const many = (n: number, name: string) => Array.from({ length: n }, (_, i) => `${name} ${i + 1}`);
  it('are told of, and names of a fair size are not', () => {
    expect(namesTooSmall(named('column', ['First', 'Second', 'Third']))).toBe(false);
    expect(namesTooSmall(named('column', ['Mudstone', 'Sandstone', 'Regolith', 'Igneous']))).toBe(false);
    expect(namesTooSmall(named('column', many(20, 'Neighborhood group')))).toBe(true);
    expect(namesTooSmall(named('line', many(24, 'Neighborhood group')))).toBe(true);
    expect(namesTooSmall(named('bar', many(24, 'Group')))).toBe(true);
    expect(namesTooSmall(named('bar', many(5, 'Neighborhood group')))).toBe(false);
  });
  it('have nothing to do with a pie, or a chart not laid out here', () => {
    const c = { fill: { r: 40, g: 90, b: 200, a: 1 }, ink: { r: 0, g: 0, b: 0, a: 1 } };
    expect(namesTooSmall(newChart('pie', c, 'Inter').chart!)).toBe(false);
    expect(namesTooSmall(newChart('column', c, 'Inter').chart!)).toBe(false);
  });
});
