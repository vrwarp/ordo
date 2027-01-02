/** Colours of a chart's series and slices, and charts after a change of theme or background (design/15 "Charts"). */
import {
  ChartData as Schema,
  type ChartData,
  Presentation,
  type Rgba,
  type ShapeObject,
  type Slide,
} from '@ordo/domain';
import { describe, expect, it } from 'vitest';
import { contrastRatio } from '../src/components/colorMath.ts';
import {
  gridOf,
  newChart,
  sliceFill,
  withElements,
  withGrid,
  withKind,
  withoutCategory,
  withoutSeries,
} from '../src/views/editor/ops/chart.ts';
import { colourRows, withRowColor } from '../src/views/editor/ops/chartColours.ts';
import { chartsAfter, chartsInTheme } from '../src/views/editor/ops/chartTheme.ts';
import { applyDeckLook, DEFAULT_LOOK, LOOK_PRESETS } from '../src/views/editor/ops/deckLook.ts';
import { layoutSlide } from '../src/views/editor/ops/layouts.ts';
import { readably } from '../src/views/editor/ops/readableText.ts';
import { setSlideColor } from '../src/views/editor/ops/slides.ts';

const c = (r: number, g: number, b: number): Rgba => ({ r, g, b, a: 1 });
const BLACK = c(0, 0, 0);
const WHITE = c(255, 255, 255);
const RED = c(200, 0, 40);
const COLOURS = { fill: c(40, 90, 200), ink: BLACK };
const grid = (series: number, rows = 4) => ({
  categories: Array.from({ length: rows }, (_, i) => `R${i + 1}`),
  series: Array.from({ length: series }, (_, j) => ({ name: `S${j + 1}`, values: Array(rows).fill(j + 1) })),
});
const chart = (kind: 'column' | 'bar' | 'line' | 'pie', series = 2, rows = 4): ChartData =>
  withGrid(newChart(kind, COLOURS, 'Inter').chart!, grid(series, rows));
const progress = () => newChart('progress', COLOURS, 'Inter', { goal: 100, raised: 40, prefix: '$' }).chart!;
const colors = (d: ChartData) => colourRows(d).map((r) => r.color);
const labelInk = (d: ChartData, i: number) => {
  const g = d.groups[0]!;
  const own = g.series[0]!.points?.find(([j]) => j === i)?.[1].labels;
  return d.texts[(own ?? g.labels)!.text ?? 0]!.color;
};

describe('a colour for a series', () => {
  it.each(['column', 'bar', 'line'] as const)('is its own in a %s chart, and goes back as it was', (kind) => {
    const d = chart(kind);
    const q = withRowColor(d, 1, RED);
    expect(colors(q)).toEqual([colors(d)[0], RED]);
    expect(colourRows(q).map((r) => r.chosen)).toEqual([false, true]);
    expect(Schema.parse(q)).toEqual(q);
    if (kind === 'line') {
      const s = q.groups[0]!.series[1]!;
      expect(q.lines[s.line!]!.color).toEqual(RED);
      const one = withRowColor(d, 0, RED);
      expect(one.fills[one.groups[0]!.series[0]!.marker!.fill!]!.color).toEqual(RED);
    }
    expect(withRowColor(q, 1, undefined)).toEqual(d);
  });

  it('leaves nothing behind while a picker is dragged', () => {
    let d = chart('column');
    const n = d.fills.length;
    for (let i = 0; i < 300; i++) d = withRowColor(d, 0, c(i % 256, 10, 10));
    expect(d.fills).toHaveLength(n + 1);
  });

  it('stays through new data, another kind and a series taken out', () => {
    const d = withRowColor(chart('column', 3), 1, RED);
    expect(colors(withGrid(d, { ...gridOf(d), categories: ['x', 'y', 'z', 'w'] }))[1]).toEqual(RED);
    expect(colors(withKind(d, 'line', COLOURS))[1]).toEqual(RED);
    expect(colors(withKind(withKind(d, 'pie', COLOURS), 'bar', COLOURS))[1]).toEqual(RED);
    expect(colors(withoutSeries(d, 0))[0]).toEqual(RED);
    const more = withGrid(d, grid(5));
    expect(colourRows(more).map((r) => r.chosen)).toEqual([false, true, false, false, false]);
    expect(new Set(colors(more).map((x) => JSON.stringify(x))).size).toBe(5);
  });

  it('of a progress chart has a label that reads on it', () => {
    for (const col of [c(250, 240, 120), c(20, 20, 60)])
      for (const row of [0, 1]) {
        const d = withRowColor(progress(), row, col);
        const label = d.groups[0]!.series[1]!.labels!;
        // 40 of 100: the label is beside the bar, on the track.
        if (row === 0) expect(contrastRatio(d.texts[label.text!]!.color, col)).toBeGreaterThanOrEqual(4.5);
        expect(colors(d)[row]).toEqual(col);
      }
    expect(withRowColor(withRowColor(progress(), 1, RED), 1, undefined)).toEqual(progress());
  });
});

describe('a colour for a slice', () => {
  it('has a label that reads on it, leaves the other labels, and goes back', () => {
    const d = chart('pie', 1);
    for (const col of [WHITE, BLACK, RED, c(250, 220, 90), c(128, 128, 128)]) {
      const q = withRowColor(d, 2, col);
      expect(colors(q)).toEqual(colors(d).map((x, i) => (i === 2 ? col : x)));
      expect(contrastRatio(labelInk(q, 2), col)).toBeGreaterThanOrEqual(3.5);
      expect(labelInk(q, 0)).toEqual(labelInk(d, 0));
      expect(Schema.parse(q)).toEqual(q);
      const back = withRowColor(q, 2, undefined);
      expect({ ...back, texts: 0 }).toEqual({ ...d, texts: 0 });
    }
  });

  it('moves with its row, and no new slice takes it', () => {
    const d = withRowColor(chart('pie', 1, 12), 3, RED);
    const plain = chart('pie', 1, 12);
    expect(colors(d).map((x, i) => (i === 3 ? 0 : x))).toEqual(
      colors(plain).map((x, i) => (i === 3 ? 0 : x)),
    );
    expect(colors(withoutCategory(d, 0))[2]).toEqual(RED);
    const more = withGrid(d, grid(1, 15));
    expect(colourRows(more).filter((r) => r.chosen)).toHaveLength(1);
    expect(more.fills[sliceFill(more, 14)]!.was).toBeUndefined();
  });

  it('has no label where the labels are off', () => {
    const q = withElements(withRowColor(chart('pie', 1), 1, WHITE), { labels: false });
    expect(JSON.stringify(q.groups)).not.toContain('"labels"');
  });
});

describe('an imported chart', () => {
  const file: ChartData = {
    unit: 2,
    categories: ['a', 'b'],
    fills: [{ color: c(68, 114, 196) }, { color: c(237, 125, 49) }],
    lines: [],
    texts: [{ fontFamily: 'Calibri', fontSizePx: 24, color: WHITE }],
    groups: [
      {
        kind: 'bar',
        dir: 'col',
        series: [
          { values: [1, 2], fill: 0, labels: { show: ['value'], pos: 'ctr', text: 0 } },
          { values: [2, 1], fill: 1 },
        ],
      },
    ],
  };
  it('changes only the series whose colour was chosen, with its label readable, and goes back', () => {
    const q = withRowColor(file, 0, c(250, 230, 120));
    expect(q.groups[0]!.series[1]).toEqual(file.groups[0]!.series[1]);
    expect(
      contrastRatio(q.texts[q.groups[0]!.series[0]!.labels!.text!]!.color, c(250, 230, 120)),
    ).toBeGreaterThan(4);
    expect(colors(withRowColor(q, 0, undefined))).toEqual(colors(file));
  });
  it('is left as it is by a theme', () => {
    const o = {
      ...newChart('column', COLOURS, 'Inter'),
      chart: file,
      origin: { src: 'pptx', role: 'chart' },
    };
    const p = deck([
      { ...layoutSlide('blank', DEFAULT_LOOK), objects: [...layoutSlide('blank', DEFAULT_LOOK).objects, o] },
    ]);
    expect((first(chartsInTheme(applyDeckLook(p, night))).objects.at(-1) as ShapeObject).chart).toEqual(file);
  });
});

const deck = (slides: Slide[]): Presentation =>
  Presentation.parse({
    id: 'd',
    rev: 1,
    title: 'D',
    kind: 'slides',
    meta: { tags: [] },
    sections: [{ id: 's', label: '', short: '', slides }],
    arrangements: [],
    themeId: 't',
    archived: false,
    source: { kind: 'manual' },
  });
const first = (p: Presentation) => p.sections[0]!.slides[0]!;
const night = { ...DEFAULT_LOOK, ...LOOK_PRESETS.find((x) => x.name === 'Night')!.look };
const withChart = (d: ChartData) => {
  const s = layoutSlide('title', DEFAULT_LOOK, { title: 'T', subtitle: 'S' });
  return deck([
    { ...s, objects: [...s.objects, { ...newChart('column', COLOURS, 'Inter'), chart: d }] },
    layoutSlide('points', DEFAULT_LOOK, { title: 'T', body: 'B' }),
  ]);
};
const chartIn = (p: Presentation) => (first(p).objects.at(-1) as ShapeObject).chart!;

describe('a chart made in ordo', () => {
  const kinds = [chart('column', 3), chart('line', 3), chart('pie', 1), progress()];
  it('takes the next theme’s automatic colours, its words read there, and a chosen colour stays', () => {
    for (const d of kinds)
      for (const look of LOOK_PRESETS.map((x) => ({ ...DEFAULT_LOOK, ...x.look }))) {
        const q = chartIn(chartsInTheme(applyDeckLook(withChart(withRowColor(d, 1, RED)), look)));
        for (const i of [0, 2])
          expect(contrastRatio(q.texts[i]!.color, look.background)).toBeGreaterThanOrEqual(4.5);
        const rows = colourRows(q);
        expect(rows[1]).toMatchObject({ color: RED, chosen: true });
        if (d !== kinds[3] && d !== kinds[2])
          expect(contrastRatio(rows[0]!.color, look.background)).toBeGreaterThanOrEqual(3);
      }
  });
  it('is the same again after the theme and back', () => {
    for (const d of kinds) {
      // As it is made on this slide.
      const made = chartsInTheme(applyDeckLook(withChart(d), DEFAULT_LOOK));
      const back = chartsInTheme(applyDeckLook(chartsInTheme(applyDeckLook(made, night)), DEFAULT_LOOK));
      // A text style nothing uses any more may stay behind.
      const shown = (x: ChartData) => ({
        ...x,
        texts: x.texts.slice(0, 4),
        label: x.groups[0]!.labels && labelInk(x, 0),
      });
      const bare = (x: ChartData) => JSON.stringify(shown(x)).replace(/"text":\d+/g, '');
      expect(bare(chartIn(back))).toBe(bare(chartIn(made)));
    }
  });
  it('of colours that are not ordo’s own keeps them, and only its words change', () => {
    const own = { ...chart('column'), fills: [RED, c(1, 2, 3), c(9, 9, 90)].map((color) => ({ color })) };
    const q = chartIn(chartsInTheme(applyDeckLook(withChart(own), night)));
    expect(q.fills).toEqual(own.fills);
    expect(q.texts[0]!.color).toEqual(WHITE);
  });
  it('made with the palette of before follows the theme too', () => {
    const old = {
      ...chart('column'),
      fills: [
        COLOURS.fill,
        c(230, 160, 0),
        c(44, 165, 141),
        c(228, 87, 46),
        c(126, 87, 194),
        c(41, 182, 246),
        c(156, 204, 101),
        c(236, 64, 122),
        c(120, 144, 156),
      ].map((color) => ({ color })),
    };
    const q = chartIn(chartsInTheme(applyDeckLook(withChart(old), night)));
    expect(q.fills[0]!.color).not.toEqual(old.fills[0]!.color);
  });
  it('has words that read on another background of its slide, and as before when that goes back', () => {
    const p = chartsInTheme(applyDeckLook(withChart(kinds[0]!), DEFAULT_LOOK));
    const paint = (q: Presentation, color: Rgba) =>
      chartsAfter(q, readably((x) => setSlideColor(x, first(x).id, color, 'slide'))(q));
    const navy = paint(p, c(10, 16, 40));
    expect(chartIn(navy).texts[0]!.color).toEqual(WHITE);
    expect(contrastRatio(colors(chartIn(navy))[0]!, c(10, 16, 40))).toBeGreaterThanOrEqual(3);
    const back = chartIn(paint(navy, WHITE));
    expect([back.fills, back.lines, back.texts[0]]).toEqual([
      chartIn(p).fills,
      chartIn(p).lines,
      chartIn(p).texts[0],
    ]);
  });
});
