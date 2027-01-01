import type { ChartData } from '@ordo/domain';
import { describe, expect, it } from 'vitest';
import { layoutChart, type Mark } from './layout.ts';
import { markerMarks, PPT_KINDS, pptScale, wrapLabel } from './ppt.ts';

/*
 * Charts at PowerPoint's own measures (`CHART_PPT_ON`). The numbers are read off PowerPoint for the web's pictures of
 * public test decks (px at 96 dpi; a logical px here is 2 / 3 of one).
 */
const PX = 1.5;
const F = 24 * PX;
const ink = { r: 0, g: 0, b: 0, a: 1 };
type Kind = ChartData['groups'][number]['kind'];
const measure = (t: string) => t.length * F * 0.507;
const chart = (kind: Kind, values: number[][], extra: Partial<ChartData> = {}): ChartData => ({
  unit: 2,
  categories: ['A', 'B', 'C', 'D'].slice(0, values[0]!.length),
  groups: [
    { kind, series: values.map((v, i) => ({ name: `Series ${i + 1}`, values: v, fill: i, line: 0 })) },
  ],
  axes: [
    { dim: 'x', kind: 'cat', pos: 'b', line: 0, majorTick: 'out' },
    { dim: 'y', kind: 'val', pos: 'l', line: 0, grid: 0, majorTick: 'out' },
  ],
  fills: [{ color: ink }, { color: ink }],
  lines: [{ width: 1.5, color: ink }],
  texts: [{ fontFamily: 'Calibri', fontSizePx: F, color: ink }],
  ...extra,
});
const lay = (d: ChartData, w = 640, h = 426.67) => layoutChart(d, w * PX, h * PX, measure, { ppt: true })!;
const points = (m: Mark): [number, number][] =>
  m.k === 'path'
    ? m.pts
    : m.k === 'rect'
      ? [
          [m.x, m.y],
          [m.x + m.w, m.y + m.h],
        ]
      : m.k === 'arc'
        ? [
            [m.cx - m.r, m.cy - m.r],
            [m.cx + m.r, m.cy + m.r],
          ]
        : [[m.x, m.y]];
const texts = (ms: Mark[]) => ms.flatMap((m) => (m.k === 'text' ? [m.text] : []));
const isRole = (m: Mark, role: string) => m.k !== 'text' && m.role === role;
const grid = (ms: Mark[]) =>
  ms.filter((m) => isRole(m, 'grid')).map((m) => points(m)[0]![1] / PX) as number[];
const numbers = (ms: Mark[]) => texts(ms).filter((t) => /^-?[\d.]+%?$/.test(t));

describe("charts at PowerPoint's measures", () => {
  it('places the plot of a column chart as PowerPoint does, in its own px', () => {
    const ys = grid(lay(chart('bar', [[1, 3, 5]])));
    expect(Math.min(...ys)).toBeCloseTo(21, 0);
    expect(Math.max(...ys)).toBeCloseTo(426.67 - 53.2, 0);
    // A title takes its line and the space round it, the same on a small chart.
    const title = { text: 'Sales', style: 0 };
    for (const h of [426.67, 220]) {
      const base = Math.min(...grid(lay(chart('bar', [[1, 3, 5]]), 640, h)));
      const under = Math.min(...grid(lay(chart('bar', [[1, 3, 5]], { title }), 640, h)));
      expect(under - base).toBeCloseTo(8.6 + 1.221 * 24 + 17.2 - 14.1, 0);
    }
  });

  it("takes PowerPoint's steps at each size its pictures show", () => {
    const cases: [number[], number, string][] = [
      // [values, the chart's height in text sizes, the axis's highest labels]
      [[4.4, 2.4], 17.78, '5,4.5'],
      [[5, 3], 17.78, '6,5'],
      [[8.2, 3.2], 17.78, '9,8'],
      [[5, 3], 12.04, '6,5'],
      [[12.3, 3], 12.04, '15,10'],
      [[32, 12], 12.11, '40,30'],
    ];
    for (const [values, high, top] of cases) {
      // The small ones have no category labels.
      const d = chart('bar', [values]);
      if (high < 17) d.axes![0]!.labels = 'none';
      const seen = numbers(lay(d, 640, high * 24)).map(Number);
      const [a, b] = [...new Set(seen)].sort((x, y) => y - x);
      expect(`${a},${b}`, `${values} at ${high}`).toBe(top);
    }
  });

  it('counts whole steps, keeps an end the file sets, and never loops on odd ranges', () => {
    expect(pptScale(0, 4.4, { room: 10 })).toEqual({ min: 0, max: 5, step: 0.5 });
    expect(pptScale(0, 4.4, { room: 9.9 })).toEqual({ min: 0, max: 5, step: 1 });
    expect(pptScale(0, 100, { room: 5.1, percent: true })).toEqual({ min: 0, max: 100, step: 20 });
    expect(pptScale(2, 9, { room: 6, min: 1, max: 7 })).toMatchObject({ min: 1, max: 7 });
    for (const [a, b] of [
      [0, 0],
      [-1e300, 1e300],
      [Number.NaN, 5],
      [3, 3 + 1e-12],
      [5, -5],
    ]) {
      const s = pptScale(a!, b!, { room: 7 });
      expect(s.max > s.min && s.step > 0 && Number.isFinite(s.min + s.max + s.step), `${a}..${b}`).toBe(true);
    }
  });

  it("moves a bubble chart's ends out by its largest bubble", () => {
    const d = chart('bubble', [[2.7, 3.2, 0.8]], {
      axes: [
        { dim: 'x', kind: 'val', pos: 'b', line: 0, majorTick: 'out' },
        { dim: 'y', kind: 'val', pos: 'l', line: 0, grid: 0, majorTick: 'out' },
      ],
    });
    d.groups[0]!.series[0] = { ...d.groups[0]!.series[0]!, x: [0.7, 1.8, 2.6], size: [10, 4, 8] };
    const ms = lay(d, 423, 302);
    expect(numbers(ms).sort()).toEqual(['0', '0', '1', '1', '2', '2', '3', '3', '4', '4']);
    const r = ms.flatMap((m) => (m.k === 'arc' ? [m.r / PX] : []));
    expect(Math.max(...r)).toBeCloseTo(32.2, 0);
    // By area, not by width.
    expect(r[1]! / r[0]!).toBeCloseTo(Math.sqrt(0.4), 3);
  });

  it('sets dates on their own days, with the labels the reader chose', () => {
    const d = chart('line', [[4, 2, 3, 4]]);
    d.axes![0] = {
      ...d.axes![0]!,
      days: [0, 1, 11, 50],
      dayTicks: [
        [0, '1/1/69'],
        [31, '2/1/69'],
      ],
    };
    const ms = lay(d);
    expect(texts(ms)).toEqual(expect.arrayContaining(['1/1/69', '2/1/69']));
    const line = ms.find((m) => m.k === 'path' && m.role === 'data')!;
    const xs = points(line).map((p) => p[0]);
    expect((xs[1]! - xs[0]!) * 11).toBeCloseTo(xs[2]! - xs[0]!, 3);
    expect((xs[1]! - xs[0]!) * 50).toBeCloseTo(xs[3]! - xs[0]!, 3);
  });

  it('stacks lines and areas, fills a radar, and draws a line only between points it has', () => {
    const top = (d: ChartData) =>
      Math.min(...lay(d).flatMap((m) => (m.k === 'path' && m.role === 'data' ? m.pts.map((p) => p[1]) : [])));
    for (const kind of ['line', 'area'] as const) {
      const d = chart(kind, [
        [1, 2, 3],
        [3, 2, 1],
      ]);
      const flat = numbers(lay(d)).map(Number);
      d.groups[0]!.grouping = 'stacked';
      const up = numbers(lay(d)).map(Number);
      expect(Math.max(...up)).toBeGreaterThan(Math.max(...flat));
      expect(Number.isFinite(top(d))).toBe(true);
    }
    const radar = chart('radar', [[3, 2, 4, 1]]);
    radar.groups[0]!.style = 'filled';
    expect(lay(radar).some((m) => m.k === 'path' && m.role === 'data' && m.fill === 0)).toBe(true);
    const gap = chart('line', [[1, 2, 3, 4]]);
    gap.groups[0]!.series[0]!.values = [1, 2, null, 4];
    expect(lay(gap).filter((m) => m.k === 'path' && m.role === 'data')).toHaveLength(1);
  });

  it('keeps every mark finite for every kind, on odd data and any size', () => {
    const odd = [[], [0], [Number.NaN, 1], [1e300, -1e300], [null, null], Array(300).fill(2)] as number[][];
    for (const kind of PPT_KINDS)
      for (const values of odd)
        for (const [w, h] of [
          [640, 427],
          [1, 1],
          [0, 0],
          [30, 2000],
        ])
          for (const view of [undefined, { rotX: 15, rotY: 20 }, { rotX: -90, rotY: 200, right: true }]) {
            const d = chart(kind as Kind, [values], {
              ...(view ? { view } : {}),
              title: { text: 'T', style: 0 },
            });
            for (const m of layoutChart(d, w!, h!, measure, { ppt: true }) ?? [])
              expect(points(m).flat().every(Number.isFinite), `${kind} ${w}x${h}`).toBe(true);
          }
  });

  it('wraps a label at its words and cuts it at the lines it may take', () => {
    const m = (t: string) => t.length * 10;
    expect(wrapLabel('Series 2, Category 2, 4.4', 120, 6, m)).toEqual(['Series 2,', 'Category 2,', '4.4']);
    expect(wrapLabel('one two three four', 40, 2, m)).toHaveLength(2);
  });

  it('cuts a name that four lines do not hold, and keeps the names of the other columns', () => {
    const long =
      'Placeholder name that goes on for a good many more words than a column has any room for at all';
    const names = [long, 'Short', 'Two words', 'Last'];
    for (const view of [undefined, { rotX: 15, rotY: 20 }]) {
      const ms = lay(chart('bar', [[1, 2, 3, 4]], { categories: names, ...(view ? { view } : {}) }));
      const all = texts(ms);
      for (const t of names.slice(1)) expect(all.join(' '), t).toContain(t);
      expect(all.some((t) => t.startsWith('Placeholder'))).toBe(true);
      expect(all.filter((t) => t.endsWith('…'))).toHaveLength(1);
      // No line of it reaches over its neighbour: four columns share the chart.
      for (const t of all.filter((x) => long.includes(x.replace('…', '')) && !/^[\d.]+$/.test(x)))
        expect(measure(t), t).toBeLessThanOrEqual((640 * PX) / 4);
    }
  });

  it('still thins out names where a column holds no more than a few letters', () => {
    const names = Array.from({ length: 40 }, (_, i) => `Group${i + 1}`);
    const values = names.map((_, i) => i + 1);
    const all = texts(lay(chart('bar', [values], { categories: names }))).filter((t) =>
      t.startsWith('Group'),
    );
    expect(all.length).toBeLessThan(20);
    expect(all.filter((t) => t.includes('…'))).toEqual([]);
  });

  it('gives each slice of a pie a colour of its own, also where the chart holds a second series', () => {
    const fills = [0, 1, 2].map((v) => ({ color: { ...ink, r: v * 100 } }));
    for (const series of [
      [[1, 2, 3]],
      [
        [1, 2, 3],
        [3, 2, 1],
      ],
    ]) {
      const d = chart('pie', series, { fills, legend: { pos: 'r', text: 0 } });
      d.groups[0]!.vary = true;
      for (const ppt of [true, false]) {
        const ms = layoutChart(d, 640 * PX, 400 * PX, measure, { ppt })!;
        const of = (role: string) => ms.flatMap((m) => (m.k !== 'text' && m.role === role ? [m.fill] : []));
        expect(new Set(of('data')), `${series.length} series, slices`).toEqual(new Set([0, 1, 2]));
        expect(new Set(of('key')), `${series.length} series, legend`).toEqual(new Set([0, 1, 2]));
      }
    }
    // Columns of two series are told apart by series.
    const bars = chart(
      'bar',
      [
        [1, 2, 3],
        [3, 2, 1],
      ],
      { fills },
    );
    bars.groups[0]!.vary = true;
    const used = lay(bars).flatMap((m) => (m.k !== 'text' && m.role === 'data' ? [m.fill] : []));
    expect(new Set(used)).toEqual(new Set([0, 1]));
  });

  it('has a shape for every marker', () => {
    for (const s of ['circle', 'square', 'diamond', 'triangle', 'x', 'star', 'dash', 'dot', 'plus'] as const)
      expect(markerMarks(s, 10, 10, 8, { fill: 0, line: 0 }, 'data').length, s).toBeGreaterThan(0);
    expect(markerMarks('none', 10, 10, 8, { fill: 0 }, 'data')).toEqual([]);
  });
});

describe('charts in three dimensions', () => {
  it("sees a stacked area chart's box from PowerPoint's own camera", () => {
    // The wall and floor corners of its picture of a 287 x 289 px chart, px from the chart's corner.
    const seen = {
      frontTop: [57.9, 46.6],
      backTop: [75, 40],
      farTop: [269.3, 51.1],
      frontLow: [63, 223.1],
      nearLow: [254.2, 247.4],
      farLow: [264.5, 234],
    };
    const d = chart('area', [
      [32, 32, 28, 12, 15],
      [12, 12, 12, 21, 28],
    ]);
    d.groups[0]!.grouping = 'stacked';
    d.axes = [
      { dim: 'x', kind: 'cat', pos: 'b', line: 0, labels: 'none' },
      { dim: 'y', kind: 'val', pos: 'l', line: 0, grid: 0, majorTick: 'out', between: false },
    ];
    d.categories = ['1', '2', '3', '4', '5'];
    d.view = { rotX: 15, rotY: 20, persp: 30 };
    const ms = lay(d, 287.3, 288.9);
    expect(numbers(ms)).toEqual(['0', '20', '40', '60']);
    const lines = ms.flatMap((m) => (m.k === 'path' && m.role === 'grid' ? [m.pts] : []));
    const floor = ms.flatMap((m) =>
      m.k === 'path' && m.role === 'axis' && m.pts.length === 3 ? [m.pts] : [],
    )[0]!;
    const [a, b, c] = lines[lines.length - 1]!;
    const near = (p: [number, number] | undefined, want: number[]) => {
      expect(Math.abs(p![0] / PX - want[0]!)).toBeLessThan(2);
      expect(Math.abs(p![1] / PX - want[1]!)).toBeLessThan(2);
    };
    near(a, seen.frontTop);
    near(b, seen.backTop);
    near(c, seen.farTop);
    near(floor[0], seen.frontLow);
    near(floor[1], seen.nearLow);
    near(floor[2], seen.farLow);
  });

  it("shades a solid's top and side, and covers the back rows with the front ones", () => {
    const d = chart('bar', [
      [3, 1],
      [2, 4],
    ]);
    d.groups[0]!.grouping = 'standard';
    d.view = { rotX: 15, rotY: 20, right: true };
    const faces = lay(d).flatMap((m) => (m.k === 'path' && m.role === 'data' ? [m] : []));
    expect(faces).toHaveLength(12);
    expect(new Set(faces.map((m) => m.shade)).size).toBe(3);
    expect(faces.slice(0, 6).every((m) => m.fill === 1)).toBe(true);
    expect(faces.slice(6).every((m) => m.fill === 0)).toBe(true);
  });

  it('tilts a pie, with a wall only where its rim faces out', () => {
    const d = chart('pie', [[1, 1]], { view: { rotX: 30, rotY: 0, persp: 30 } });
    delete d.axes;
    d.groups[0]!.vary = true;
    const faces = lay(d).flatMap((m) => (m.k === 'path' && m.role === 'data' ? [m] : []));
    expect(faces.filter((m) => m.shade === undefined)).toHaveLength(2);
    expect(faces.filter((m) => m.shade !== undefined)).toHaveLength(2);
    const tops = faces.filter((m) => m.shade === undefined).flatMap((m) => m.pts);
    const wide = Math.max(...tops.map((p) => p[0])) - Math.min(...tops.map((p) => p[0]));
    const high = Math.max(...tops.map((p) => p[1])) - Math.min(...tops.map((p) => p[1]));
    expect(high / wide).toBeCloseTo(0.5, 2);
  });
});
