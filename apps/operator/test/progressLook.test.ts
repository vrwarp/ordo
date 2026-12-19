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
