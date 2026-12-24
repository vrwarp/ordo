import type { ChartData } from '@ordo/domain';

/*
 * N7 (`CHART_LOOK_ON`, `@ordo/domain` fx016.ts): synthetic charts that exercise every path the PowerPoint look
 * changes (horizontal bars and their order, a reversed category axis, the automatic value axis, line legend keys)
 * and some it must leave alone (pies, a fixed axis, the progress bar). `look-off.fixture.json` holds the marks
 * `layoutChart` gave for each before the change (0.16.0 d/fx at 9dbe5fef); with the switch off the layout must
 * give exactly those again.
 */

const white = { r: 255, g: 255, b: 255, a: 1 };
const fills = [
  { color: { r: 200, g: 0, b: 0, a: 1 } },
  { color: { r: 0, g: 120, b: 200, a: 1 } },
  { color: { r: 0, g: 160, b: 60, a: 1 } },
];
const lines = [
  { width: 4.5, color: { r: 200, g: 0, b: 0, a: 1 } },
  { width: 4.5, color: { r: 0, g: 120, b: 200, a: 1 } },
  { width: 1.5, color: { r: 217, g: 217, b: 217, a: 1 } },
];

/** A chart in the shape the converter writes: 18 pt text at 2 px a point, a category and a value axis. */
export const chartOf = (
  groups: ChartData['groups'],
  extra: Partial<ChartData> = {},
  dir: 'col' | 'bar' = 'col',
): ChartData => ({
  unit: 2,
  categories: ['Cat 1', 'Cat 2', 'Cat 3', 'Cat 4'],
  groups,
  fills,
  lines,
  texts: [{ fontFamily: 'Inter', fontSizePx: 36, color: white }],
  axes: [
    { dim: 'x', kind: 'cat', pos: dir === 'bar' ? 'l' : 'b' },
    { dim: 'y', kind: 'val', pos: dir === 'bar' ? 'b' : 'l', grid: 2 },
  ],
  legend: { pos: 'r', text: 0 },
  ...extra,
});

const three = [
  { name: 'Series 1', values: [4.3, 2.5, 3.5, 4.5], fill: 0 },
  { name: 'Series 2', values: [2.4, 4.4, 1.8, 2.8], fill: 1 },
  { name: 'Series 3', values: [2, 2, 3, 5], fill: 2 },
];

/** 0.5 em a character at the style's size. */
export const lookMeasure = (text: string) => text.length * 18;

/** The cases, by name: [chart, box width, box height]. */
export const LOOK_CASES: Record<string, [ChartData, number, number]> = {
  colClustered: [chartOf([{ kind: 'bar', dir: 'col', grouping: 'clustered', series: three }]), 960, 640],
  barClustered: [
    chartOf([{ kind: 'bar', dir: 'bar', grouping: 'clustered', series: three }], {}, 'bar'),
    960,
    640,
  ],
  barStackedSmall: [
    chartOf([{ kind: 'bar', dir: 'bar', grouping: 'stacked', overlap: 100, series: three }], {}, 'bar'),
    434,
    433,
  ],
  barPercentLegendBottom: [
    chartOf(
      [{ kind: 'bar', dir: 'bar', grouping: 'percent', overlap: 100, series: three }],
      { legend: { pos: 'b', text: 0 } },
      'bar',
    ),
    434,
    433,
  ],
  barReversed: [
    chartOf([{ kind: 'bar', dir: 'bar', grouping: 'clustered', series: three }], {
      axes: [
        { dim: 'x', kind: 'cat', pos: 'l', reverse: true },
        { dim: 'y', kind: 'val', pos: 'b', grid: 2 },
      ],
    }),
    960,
    640,
  ],
  colReversed: [
    chartOf([{ kind: 'bar', dir: 'col', grouping: 'clustered', series: three }], {
      axes: [
        { dim: 'x', kind: 'cat', pos: 'b', reverse: true },
        { dim: 'y', kind: 'val', pos: 'l', grid: 2 },
      ],
    }),
    960,
    640,
  ],
  barLabels: [
    chartOf(
      [
        {
          kind: 'bar',
          dir: 'bar',
          grouping: 'clustered',
          series: three.slice(0, 2),
          labels: { show: ['value'], pos: 'outEnd' },
        },
      ],
      {},
      'bar',
    ),
    960,
    640,
  ],
  line: [
    chartOf([
      {
        kind: 'line',
        series: [
          { name: 'Series 1', values: [4.3, 2.5, 3.5, 4.5], line: 0 },
          {
            name: 'Series 2',
            values: [2.4, 4.4, 1.8, 2.8],
            line: 1,
            marker: { symbol: 'square', size: 7, fill: 1 },
          },
        ],
      },
    ]),
    960,
    640,
  ],
  lineLegendTop: [
    chartOf([{ kind: 'line', series: [{ name: 'Series 1', values: [4.3, 2.5, 3.5, 4.5], line: 0 }] }], {
      legend: { pos: 't', text: 0 },
    }),
    960,
    640,
  ],
  area: [chartOf([{ kind: 'area', series: three.slice(0, 1) }]), 960, 640],
  negative: [
    chartOf([{ kind: 'bar', dir: 'col', series: [{ name: 'S', values: [-3.2, 7.9, 12, -0.5], fill: 0 }] }]),
    960,
    640,
  ],
  fixedAxis: [
    chartOf([{ kind: 'bar', dir: 'col', series: three }], {
      axes: [
        { dim: 'x', kind: 'cat', pos: 'b' },
        { dim: 'y', kind: 'val', pos: 'l', grid: 2, min: 0, max: 8 },
      ],
    }),
    960,
    640,
  ],
  progress: [
    chartOf(
      [
        {
          kind: 'bar',
          dir: 'bar',
          grouping: 'clustered',
          overlap: 100,
          gap: 30,
          series: [
            { name: 'Goal', values: [100_000], fill: 0 },
            { name: 'Raised', values: [40_000], fill: 1, labels: { show: ['value'], pos: 'inEnd' } },
          ],
        },
      ],
      {
        categories: ['Fund'],
        legend: undefined,
        axes: [
          { dim: 'x', kind: 'cat', pos: 'l', hidden: true },
          { dim: 'y', kind: 'val', pos: 'b', hidden: true, min: 0, max: 100_000 },
        ],
      },
    ),
    1200,
    200,
  ],
  pie: [
    chartOf([{ kind: 'pie', vary: true, series: [{ name: 'Sales', values: [8.2, 3.2, 1.4] }] }], {
      axes: undefined,
    }),
    960,
    640,
  ],
};
