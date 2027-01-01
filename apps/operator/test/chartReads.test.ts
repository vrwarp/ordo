import type { ChartData } from '@ordo/domain';
import { goalLabelled } from '@ordo/domain/chartPpt.ts';
import { layoutChart, type Mark } from '@ordo/renderer/chart/layout.ts';
import { describe, expect, it } from 'vitest';
import {
  type ChartColours,
  gridOf,
  hasPrefix,
  newChart,
  progressPrefixOf,
  withElements,
  withGrid,
  withKind,
  withPrefix,
  withProgressLook,
} from '../src/views/editor/ops/chart.ts';

/** What a chart made in ordo says, and that it can be read: the progress label's order, and labels on their colours. */

const colours: ChartColours = {
  fill: { r: 40, g: 90, b: 200, a: 1 },
  ink: { r: 0, g: 0, b: 0, a: 1 },
};
const marksOf = (d: ChartData) =>
  layoutChart(d, 1200, 700, (t, s) => t.length * 0.58 * (d.texts[s]?.fontSizePx ?? 64), {
    ppt: true,
    valueFirst: goalLabelled(d),
  })!;
const words = (d: ChartData) =>
  marksOf(d)
    .filter((m): m is Extract<Mark, { k: 'text' }> => m.k === 'text')
    .map((m) => m.text)
    .join(' ');
const progress = (raised: number, title = '', c = colours) =>
  newChart('progress', c, 'Inter', { title, goal: 100_000, raised, prefix: '$' }).chart!;

describe('the progress label as it is drawn', () => {
  it('says the amount, then the goal, with a title and without', () => {
    expect(words(progress(40_000))).toBe('$40,000 of $100,000');
    expect(words(progress(40_000, 'Roof'))).toBe('Roof $40,000 of $100,000');
  });
  it('one made before the fix reads right as it is stored', () => {
    const d = progress(40_000, 'Building fund');
    const g = d.groups[0]!;
    const was: ChartData = {
      ...d,
      groups: [
        {
          ...g,
          series: [
            g.series[0]!,
            {
              ...g.series[1]!,
              labels: { show: ['value', 'category'], sep: ' of ', pos: 'inEnd', text: 3, fmt: 0 },
            },
          ],
        },
      ],
    };
    expect(words(was)).toBe('Building fund $40,000 of $100,000');
  });
  it('follows Edit data', () => {
    const d = progress(40_000);
    const g = gridOf(d);
    g.series[1]!.values[0] = 75_000;
    expect(words(withGrid(d, g))).toBe('$75,000 of $100,000');
  });
  it('a PowerPoint chart with the category and the value in its labels keeps the category first', () => {
    const d = progress(40_000);
    const g = d.groups[0]!;
    for (const theirs of [
      { ...d, axes: d.axes!.map((a) => ({ ...a, hidden: false })) },
      { ...d, groups: [{ ...g, overlap: 0 }] },
      {
        ...d,
        groups: [
          {
            ...g,
            series: g.series.map((s) => (s.labels ? { ...s, labels: { ...s.labels, sep: '; ' } } : s)),
          },
        ],
      },
    ]) {
      expect(goalLabelled(theirs)).toBe(false);
      expect(words(theirs)).toMatch(/\$100,000(;| of) \$40,000/);
    }
  });
  it('has no title unless one is given', () => {
    expect(progress(1).title).toBeUndefined();
    expect(progress(1, '  Roof ').title?.text).toBe('Roof');
  });
  it('is no larger than the bar, or the track beside it, has room for', () => {
    for (const raised of [0, 400_000, 500_000, 1_000_000_000]) {
      const d = newChart('progress', colours, 'Inter', { goal: 1_000_000_000, raised, prefix: 'CHF ' })
        .chart!;
      for (const m of marksOf(d))
        if (m.k === 'text') {
          const w = m.text.length * 0.58 * d.texts[m.style]!.fontSizePx;
          expect(m.x - w / 2).toBeGreaterThan(0);
          expect(m.x + w / 2).toBeLessThan(1200);
        }
    }
  });
});

describe('a progress chart as another kind', () => {
  it('keeps its prefix, which can still be changed, and labels there is room for', () => {
    const col = withKind(progress(40_000, 'Roof'), 'column', colours);
    expect(hasPrefix(col)).toBe(true);
    expect(col.groups[0]!.labels).toMatchObject({ show: ['value'], pos: 'outEnd' });
    const size = col.texts[col.groups[0]!.labels!.text!]!.fontSizePx;
    expect(size).toBe(64);
    const bars = marksOf(col).filter((m) => m.k === 'rect' && m.role === 'data');
    expect(Math.min(...bars.map((m) => (m.k === 'rect' ? m.w : 0)))).toBeGreaterThan(370);
    expect(words(withPrefix(col, '€'))).toContain('€40,000');
    expect(hasPrefix(withPrefix(col, ''))).toBe(true);
    // And its labels are clear of the title.
    const texts = marksOf(col).filter((m) => m.k === 'text');
    const title = texts.find((m) => m.text === 'Roof')!;
    for (const m of texts) if (m.text.startsWith('$')) expect(m.y - size).toBeGreaterThan(title.y);
    expect(progressPrefixOf(withProgressLook(withKind(col, 'progress', colours)))).toBe('$');
  });
  it('another chart has no prefix to change', () => {
    expect(hasPrefix(newChart('column', colours, 'Inter').chart!)).toBe(false);
    expect(hasPrefix(withElements(newChart('column', colours, 'Inter').chart!, { labels: true }))).toBe(
      false,
    );
  });
});
