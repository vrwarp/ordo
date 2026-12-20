/** 0.18 ET6: the progress chart's look in the editor (ops/chart.ts): goal label, outlined track, shadow over photos. */
import { ShapeObject as ShapeSchema } from '@ordo/domain';
import { formatValue } from '@ordo/renderer/chart/format.ts';
import { describe, expect, it } from 'vitest';
import {
  chartKindOf,
  gridOf,
  hasProgressLook,
  newChart,
  PROGRESS_LABEL_SEP,
  progressLabelFmt,
  progressPrefixOf,
  withGrid,
  withKind,
  withoutSeries,
  withProgressLook,
} from '../src/views/editor/ops/chart.ts';

const colours = { fill: { r: 230, g: 160, b: 0, a: 1 }, ink: { r: 255, g: 255, b: 255, a: 1 } };
/** The Raised label as the renderer writes it (layout.ts labelText: the shown parts joined by the separator). */
const labelOf = (o: ReturnType<typeof newChart>) => {
  const d = o.chart!;
  const r = d.groups[0]!.series[1]!;
  const l = r.labels!;
  const parts = l.show.map((w) =>
    w === 'value'
      ? formatValue(r.values[0]!, d.fmts?.[l.fmt ?? 0])
      : w === 'category'
        ? d.categories![0]
        : '',
  );
  return parts.join(l.sep ?? ', ');
};

describe('the progress look', () => {
  it('label "$40,000 of $100,000"; prefix round trip; still a progress chart', () => {
    const o = newChart('progress', colours, 'Inter', { goal: 100_000, raised: 40_000, prefix: '$' });
    expect(labelOf(o)).toBe('$40,000 of $100,000');
    expect(progressPrefixOf(o.chart!)).toBe('$');
    expect(chartKindOf(o.chart!)).toBe('progress');
    expect(hasProgressLook(o.chart!)).toBe(true);
    expect(ShapeSchema.safeParse(o).success).toBe(true);
  });
  it('other prefixes: €, none, quotes and backslashes are escaped', () => {
    expect(
      labelOf(newChart('progress', colours, 'Inter', { goal: 250_000, raised: 90_000, prefix: '€' })),
    ).toBe('€90,000 of €250,000');
    expect(labelOf(newChart('progress', colours, 'Inter', { goal: 10, raised: 3, prefix: '' }))).toBe(
      '3 of 10',
    );
    const odd = newChart('progress', colours, 'Inter', { goal: 10, raised: 3, prefix: 'a"b\\c' });
    expect(labelOf(odd)).toBe('a"b\\c3 of a"b\\c10');
    expect(progressPrefixOf(odd.chart!)).toBe('a"b\\c');
    expect(progressLabelFmt('$')).toBe('\\$#,##0');
  });
  it('a goal edit in the grid rewrites the goal text', () => {
    const o = newChart('progress', colours, 'Inter', { goal: 100_000, raised: 40_000, prefix: '$' });
    const g = gridOf(o.chart!);
    g.series[0]!.values[0] = 150_000;
    const d = withGrid(o.chart!, g);
    expect(labelOf({ ...o, chart: d })).toBe('$40,000 of $150,000');
  });
  it('the track is outlined once', () => {
    const o = newChart('progress', colours, 'Inter', { goal: 100, raised: 40, prefix: '$' });
    const d = o.chart!;
    const goal = d.groups[0]!.series[0]!;
    expect(goal.line).toBeDefined();
    expect(d.lines[goal.line!]!.width).toBe(6);
    const again = withGrid(d, gridOf(d));
    expect(again.lines.length).toBe(d.lines.length);
    expect(d.groups[0]!.series[1]!.labels?.sep).toBe(PROGRESS_LABEL_SEP);
  });
  it('shadow only when given (over a photo); 0.15.0 progress chart without the form unchanged', () => {
    const shadow = { dx: 0, dy: 4, blur: 12, color: { r: 0, g: 0, b: 0, a: 0.6 } };
    expect(newChart('progress', colours, 'Inter', { goal: 1, raised: 0, prefix: '', shadow }).shadow).toEqual(
      shadow,
    );
    expect(newChart('progress', colours, 'Inter', { goal: 1, raised: 0, prefix: '' }).shadow).toBeUndefined();
    const plain = newChart('progress', colours, 'Inter');
    expect(hasProgressLook(plain.chart!)).toBe(false);
  });
});

/*
 * Deepen 1 (d/ed2): the goal text lives in the progress chart's one category (the label is "value <sep> category"), so
 * it must not leak: the data grid never shows it as a row label to type over, and a chart that stops being progress
 * (a type switch, a grid grown past one row) neither keeps it as a category nor keeps "value of category" labels.
 */
describe("the goal text stays the progress look's own", () => {
  const look = () =>
    newChart('progress', colours, 'Inter', { goal: 100_000, raised: 40_000, prefix: '$' }).chart!;
  it('the grid shows an empty row label, and an edit there leaves the label "$X of $Y"', () => {
    const d = look();
    const g = gridOf(d);
    expect(g.categories).toEqual(['']);
    g.categories[0] = 'typed';
    const o = newChart('progress', colours, 'Inter', { goal: 100_000, raised: 40_000, prefix: '$' });
    expect(labelOf({ ...o, chart: withGrid(d, g) })).toBe('$40,000 of $100,000');
  });
  it('a type switch to any other kind keeps neither the goal text nor "value of category" labels', () => {
    for (const kind of ['column', 'bar', 'line', 'pie'] as const) {
      const d = withKind(look(), kind, colours);
      expect(chartKindOf(d), kind).toBe(kind);
      expect(d.categories, kind).toEqual(['']);
      const labels = [d.groups[0]!.labels, ...d.groups[0]!.series.map((s) => s.labels)].filter(Boolean);
      for (const l of labels) {
        expect(l!.show, kind).not.toContain('category');
        expect(l!.sep, kind).toBeUndefined();
      }
    }
  });
  it('back to progress from the switch wears the look again with the same prefix', () => {
    const back = withProgressLook(withKind(withKind(look(), 'column', colours), 'progress', colours), '$');
    expect(hasProgressLook(back)).toBe(true);
    expect(back.categories).toEqual(['$100,000']);
  });
  it('a grid grown past one row (a bar chart now) keeps no goal text and no "of" labels', () => {
    const d = look();
    const g = gridOf(d);
    g.categories.push('Next');
    for (const s of g.series) s.values.push(5);
    const grown = withGrid(d, g);
    expect(chartKindOf(grown)).toBe('bar');
    expect(grown.categories).toEqual(['', 'Next']);
    for (const s of grown.groups[0]!.series) expect(s.labels?.sep).toBeUndefined();
    expect(grown.groups[0]!.labels?.sep).toBeUndefined();
  });
  it('removing either series (a bar chart now) keeps no goal text and no "of" labels, also after row labels', () => {
    for (const i of [0, 1]) {
      const cut = withoutSeries(look(), i);
      expect(chartKindOf(cut), `remove ${i}`).toBe('bar');
      expect(cut.categories, `remove ${i}`).toEqual(['']);
      const labelsOf = (d: typeof cut) =>
        [d.groups[0]!.labels, ...d.groups[0]!.series.map((s) => s.labels)].filter(Boolean);
      for (const l of labelsOf(cut)) {
        expect(l!.show, `remove ${i}`).not.toContain('category');
        expect(l!.sep, `remove ${i}`).toBeUndefined();
      }
      const named = withGrid(cut, {
        categories: ['Q1', 'Q2'],
        series: [{ name: 'S', values: [40_000, 50_000] }],
      });
      for (const l of labelsOf(named)) {
        expect(l!.show, `remove ${i}, rows`).not.toContain('category');
        expect(l!.sep, `remove ${i}, rows`).toBeUndefined();
      }
    }
  });
  it('a plain (0.15.0) progress chart keeps its own category in the grid and on a switch', () => {
    const plain = newChart('progress', colours, 'Inter').chart!;
    const cat = plain.categories?.[0] ?? '';
    expect(gridOf(plain).categories[0]).toBe(cat);
    expect(withKind(plain, 'column', colours).categories?.[0]).toBe(cat);
  });
});

describe('currency prefixes (unit)', () => {
  const label = (goal: number, raised: number, prefix: string) =>
    labelOf(newChart('progress', colours, 'Inter', { goal, raised, prefix }));
  it.each([
    ['$', '$1,250 of $10,000'],
    ['€', '€1,250 of €10,000'],
    ['£', '£1,250 of £10,000'],
    ['', '1,250 of 10,000'],
    ['CHF ', 'CHF 1,250 of CHF 10,000'],
    ['R$', 'R$1,250 of R$10,000'],
  ])('prefix case %# reads as written and round-trips', (prefix, want) => {
    expect(label(10_000, 1_250, prefix)).toBe(want);
    const d = newChart('progress', colours, 'Inter', { goal: 10_000, raised: 1_250, prefix }).chart!;
    expect(progressPrefixOf(d)).toBe(prefix);
  });
  it('a prefix is cut to 8 characters and control characters are dropped', () => {
    const d = newChart('progress', colours, 'Inter', { goal: 10, raised: 1, prefix: 'ABCDEFGHIJ' }).chart!;
    expect(progressPrefixOf(d)).toBe('ABCDEFGH');
    const c = newChart('progress', colours, 'Inter', { goal: 10, raised: 1, prefix: '$\u0007\n' }).chart!;
    expect(progressPrefixOf(c)).toBe('$');
  });
  it('a goal with cents is written with them; a prefix change rewrites both numbers', () => {
    const o = newChart('progress', colours, 'Inter', { goal: 1234.5, raised: 1, prefix: '$' });
    expect(o.chart!.categories).toEqual(['$1,234.5']);
    const e = { ...o, chart: withProgressLook(o.chart!, '€') };
    expect(labelOf(e)).toBe('€1 of €1,234.5');
  });
});
