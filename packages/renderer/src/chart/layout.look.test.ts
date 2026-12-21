import { describe, expect, it } from 'vitest';
import { CHART_LOOK_ON } from '@ordo/domain/fx016.ts';
import { layoutChart, type Mark } from './layout.ts';
import offMarks from './look-off.fixture.json' with { type: 'json' };
import { LOOK_CASES, lookMeasure } from './look.test-util.ts';

/*
 * N7 (`CHART_LOOK_ON`, default on): the chart layout as PowerPoint draws it. Horizontal bars run bottom-up (the first
 * category and the first series lowest, OOXML's `orientation minMax`), a reversed category axis (`maxMin`) runs the
 * other way, the automatic value axis has PowerPoint's headroom and major unit, and a line series' legend key is a
 * line sample. Off: the marks of before, exactly (`look-off.fixture.json`).
 */

type Rect = Extract<Mark, { k: 'rect' }>;
type Text = Extract<Mark, { k: 'text' }>;
type Path = Extract<Mark, { k: 'path' }>;
const on = (name: keyof typeof LOOK_CASES) => {
  const [d, w, h] = LOOK_CASES[name]!;
  return layoutChart(d, w, h, lookMeasure, { look: true })!;
};
const bars = (m: Mark[]) => m.filter((x): x is Rect => x.k === 'rect' && x.role === 'data');
const texts = (m: Mark[]) => m.filter((x): x is Text => x.k === 'text');
const keys = (m: Mark[]) => m.filter((x) => x.k !== 'text' && x.role === 'key');
const legend = (m: Mark[]) => texts(m).filter((t) => t.text.startsWith('Series'));
/** The value-axis labels, in drawing order. */
const valueLabels = (m: Mark[], horizontal: boolean) =>
  texts(m)
    .filter((t) => (horizontal ? t.base === 'top' && t.align === 'center' : t.align === 'right'))
    .filter((t) => /^-?[\d.,]+%?$/.test(t.text))
    .map((t) => t.text);
/** Bars by series then category, as the layout pushes them (`k` series of `n` categories). */
const at = (b: Rect[], n: number, si: number, ci: number) => b[si * n + ci]!;

describe('N7 chart look: the switch', () => {
  it('is on by default (a fix)', () => {
    expect(CHART_LOOK_ON).toBe(true);
  });

  it('off: every case lays out exactly as before the change', () => {
    const want = offMarks as unknown as Record<string, Mark[] | undefined>;
    for (const [name, [d, w, h]] of Object.entries(LOOK_CASES))
      expect(layoutChart(d, w, h, lookMeasure, { look: false }), name).toEqual(want[name]);
  });
});

describe('N7 (a): horizontal bars run bottom-up, a reversed category axis top-down', () => {
  it('minMax: the first category lowest, the first series lowest in each category', () => {
    const b = bars(on('barClustered'));
    expect(b).toHaveLength(12);
    for (let ci = 0; ci < 3; ci++) expect(at(b, 4, 0, ci).y).toBeGreaterThan(at(b, 4, 0, ci + 1).y);
    for (let ci = 0; ci < 4; ci++) {
      expect(at(b, 4, 0, ci).y).toBeGreaterThan(at(b, 4, 1, ci).y);
      expect(at(b, 4, 1, ci).y).toBeGreaterThan(at(b, 4, 2, ci).y);
    }
    // Category labels follow their bars: the first one lowest.
    const cat = texts(on('barClustered')).filter((t) => t.text.startsWith('Cat'));
    expect(cat.map((t) => t.text)).toEqual(['Cat 1', 'Cat 2', 'Cat 3', 'Cat 4']);
    expect(cat[0]!.y).toBeGreaterThan(cat[3]!.y);
    // Bars stay in the plot (no band shifted out of it).
    const ys = b.map((r) => r.y);
    const top = Math.min(...ys);
    const bottom = Math.max(...b.map((r) => r.y + r.h));
    expect(top).toBeGreaterThan(0);
    expect(bottom).toBeLessThan(640);
  });

  it('minMax: a side legend lists the series top-down as the bars stack (last series first)', () => {
    expect(legend(on('barClustered')).map((t) => t.text)).toEqual(['Series 3', 'Series 2', 'Series 1']);
    // A legend under the plot keeps the series order.
    expect(legend(on('barPercentLegendBottom')).map((t) => t.text)).toEqual([
      'Series 1',
      'Series 2',
      'Series 3',
    ]);
  });

  it('maxMin on horizontal bars: the first category on top, the first series on top', () => {
    const b = bars(on('barReversed'));
    for (let ci = 0; ci < 3; ci++) expect(at(b, 4, 0, ci).y).toBeLessThan(at(b, 4, 0, ci + 1).y);
    for (let ci = 0; ci < 4; ci++) expect(at(b, 4, 0, ci).y).toBeLessThan(at(b, 4, 2, ci).y);
    expect(legend(on('barReversed')).map((t) => t.text)).toEqual(['Series 1', 'Series 2', 'Series 3']);
  });

  it('maxMin on columns: the first category on the right, the first series rightmost in it', () => {
    const b = bars(on('colReversed'));
    for (let ci = 0; ci < 3; ci++) expect(at(b, 4, 0, ci).x).toBeGreaterThan(at(b, 4, 0, ci + 1).x);
    for (let ci = 0; ci < 4; ci++) expect(at(b, 4, 0, ci).x).toBeGreaterThan(at(b, 4, 2, ci).x);
    // Plain columns are unchanged in order: left to right.
    const c = bars(on('colClustered'));
    expect(at(c, 4, 0, 0).x).toBeLessThan(at(c, 4, 0, 1).x);
    expect(at(c, 4, 0, 0).x).toBeLessThan(at(c, 4, 1, 0).x);
  });

  it('data labels sit at their own bar', () => {
    const m = on('barLabels');
    const b = bars(m);
    const labels = texts(m).filter((t) => t.align === 'left' && t.base === 'middle' && /^\d/.test(t.text));
    expect(labels).toHaveLength(8);
    for (const [i, l] of labels.entries()) expect(l.y).toBeCloseTo(b[i]!.y + b[i]!.h / 2, 6);
  });

  it('the progress bar (one category, overlap 100) draws as before', () => {
    const [d, w, h] = LOOK_CASES.progress!;
    expect(bars(on('progress'))).toEqual(bars(layoutChart(d, w, h, lookMeasure, { look: false })!));
  });
});

describe("N7 (b): the automatic value axis has PowerPoint's headroom and major unit", () => {
  it('columns 960x640, data up to 5: 0 to 6 by 1 (edge-cases#54/4, #55/1)', () => {
    expect(valueLabels(on('colClustered'), false)).toEqual(['0', '1', '2', '3', '4', '5', '6']);
  });

  it('horizontal bars 960x640, data up to 5: 0 to 6 by 2 (edge-cases#52/1)', () => {
    expect(valueLabels(on('barClustered'), true)).toEqual(['0', '2', '4', '6']);
  });

  it('small stacked horizontal bars, sums up to 12.3: 0 to 20 by 10 (edge-cases#53/2)', () => {
    expect(valueLabels(on('barStackedSmall'), true)).toEqual(['0', '10', '20']);
  });

  it('percent stays 0 to 100 %, by 50 % on a small horizontal chart (edge-cases#53/2)', () => {
    expect(valueLabels(on('barPercentLegendBottom'), true)).toEqual(['0%', '50%', '100%']);
  });

  it('negative values get headroom below too', () => {
    expect(valueLabels(on('negative'), false)).toEqual([
      '-4',
      '-2',
      '0',
      '2',
      '4',
      '6',
      '8',
      '10',
      '12',
      '14',
    ]);
  });

  it("an axis's own min and max are kept", () => {
    const l = valueLabels(on('fixedAxis'), false);
    expect(l[0]).toBe('0');
    expect(l[l.length - 1]).toBe('8');
  });
});

describe('N7 (c): a line series has a line sample as its legend key', () => {
  it('a line, in the series line, with its marker when the series has one; no hollow square', () => {
    const m = on('line');
    const k = keys(m);
    const samples = k.filter((x): x is Path => x.k === 'path');
    expect(samples.map((p) => p.line)).toEqual([0, 1]);
    for (const p of samples) {
      expect(p.pts).toHaveLength(2);
      expect(p.pts[0]![1]).toBeCloseTo(p.pts[1]![1], 9);
      expect(p.pts[1]![0] - p.pts[0]![0]).toBeGreaterThan(36);
    }
    const marks = k.filter((x): x is Rect => x.k === 'rect');
    expect(marks).toHaveLength(1);
    expect(marks[0]!.fill).toBe(1);
    const p1 = samples[1]!;
    expect(marks[0]!.x + marks[0]!.w / 2).toBeCloseTo((p1.pts[0]![0] + p1.pts[1]![0]) / 2, 6);
    expect(marks[0]!.y + marks[0]!.h / 2).toBeCloseTo(p1.pts[0]![1], 6);
    // The text starts past the sample.
    const t = legend(m);
    expect(t[0]!.x).toBeGreaterThan(samples[0]!.pts[1]![0]);
  });

  it('a legend above the plot too', () => {
    const k = keys(on('lineLegendTop'));
    expect(k.map((x) => x.k)).toEqual(['path']);
  });

  it('bar series keep their square key', () => {
    expect(keys(on('colClustered')).every((x) => x.k === 'rect' && x.fill !== undefined)).toBe(true);
  });
});

/** The value-axis labels (numbers, with a % or not), wherever they sit. */
const numbers = (m: Mark[]) => texts(m).filter((t) => /^-?[\d.,]+%?$/.test(t.text));
const withAxes = (
  name: keyof typeof LOOK_CASES,
  axes: NonNullable<Parameters<typeof layoutChart>[0]['axes']>,
) => {
  const [d, w, h] = LOOK_CASES[name]!;
  return layoutChart({ ...d, axes }, w, h, lookMeasure, { look: true })!;
};

describe("N7 (b): the axis's own major unit", () => {
  it('horizontal bars with c:majorUnit 1: 0 to 6 by 1, though the room would take 2', () => {
    const m = withAxes('barClustered', [
      { dim: 'x', kind: 'cat', pos: 'l' },
      { dim: 'y', kind: 'val', pos: 'b', grid: 2, major: 1 },
    ]);
    expect(numbers(m).map((t) => t.text)).toEqual(['0', '1', '2', '3', '4', '5', '6']);
  });

  it('columns with c:majorUnit 2: 0 to 6 by 2', () => {
    const m = withAxes('colClustered', [
      { dim: 'x', kind: 'cat', pos: 'b' },
      { dim: 'y', kind: 'val', pos: 'l', grid: 2, major: 2 },
    ]);
    expect(numbers(m).map((t) => t.text)).toEqual(['0', '2', '4', '6']);
  });
});

describe('N7 (a): a reversed category axis moves the value axis to the far side, as PowerPoint does', () => {
  it('horizontal bars, maxMin: the value labels above the plot', () => {
    const m = on('barReversed');
    const top = Math.min(...bars(m).map((r) => r.y));
    const v = numbers(m);
    expect(v.map((t) => t.text)).toEqual(['0', '2', '4', '6']);
    for (const t of v) {
      expect(t.y, t.text).toBeLessThan(top);
      expect(t.base).toBe('bottom');
    }
  });

  it('columns, maxMin: the value labels right of the plot', () => {
    const m = on('colReversed');
    const right = Math.max(...bars(m).map((r) => r.x + r.w));
    const v = numbers(m);
    expect(v.map((t) => t.text)).toEqual(['0', '1', '2', '3', '4', '5', '6']);
    for (const t of v) {
      expect(t.x, t.text).toBeGreaterThan(right);
      expect(t.align).toBe('left');
    }
  });

  it('the value axis crossing at the maximum category stays on the near side', () => {
    const m = withAxes('barClustered', [
      { dim: 'x', kind: 'cat', pos: 'l', reverse: true },
      { dim: 'y', kind: 'val', pos: 'b', grid: 2, crosses: 'max' },
    ]);
    const bottom = Math.max(...bars(m).map((r) => r.y + r.h));
    for (const t of numbers(m)) expect(t.y, t.text).toBeGreaterThan(bottom);
  });

  it('not reversed: the value labels where they were (below horizontal bars, left of columns)', () => {
    const b = on('barClustered');
    const bottom = Math.max(...bars(b).map((r) => r.y + r.h));
    for (const t of numbers(b)) expect(t.y).toBeGreaterThan(bottom);
    const c = on('colClustered');
    const left = Math.min(...bars(c).map((r) => r.x));
    for (const t of numbers(c)) expect(t.x).toBeLessThan(left);
  });
});

describe('N7 (b): a percent-stacked group beside a line group', () => {
  it('the axis stays 0 to 100 % when the line stays under it (no headroom past 100 %)', () => {
    const [d, w, h] = LOOK_CASES.colClustered!;
    const mixed = {
      ...d,
      groups: [
        {
          kind: 'bar' as const,
          dir: 'col' as const,
          grouping: 'percent' as const,
          overlap: 100,
          series: d.groups[0]!.series,
        },
        { kind: 'line' as const, series: [{ name: 'Share', values: [45, 60, 30, 50], line: 0 }] },
      ],
    };
    const m = layoutChart(mixed, w, h, lookMeasure, { look: true })!;
    expect(numbers(m).map((t) => t.text)).toEqual(['0%', '20%', '40%', '60%', '80%', '100%']);
  });
});
