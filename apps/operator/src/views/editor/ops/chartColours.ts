import type { ChartData, Rgba } from '@ordo/domain';
import { CHART_LIMITS } from '@ordo/domain';
import {
  chartKindOf,
  hasProgressLook,
  ownFills,
  type Series,
  seriesOf,
  slicesRead,
  withPoint,
  withProgressLook,
  withText,
} from './chart.ts';
import { contrastRatio } from '../../../components/colorMath.ts';

/*
 * The colours someone chose for a chart's series, or for the slices of a pie. Each is a fill (and for a line also a
 * line) after the chart's own, and says with `was` which of those it stands in for: that is how it goes back, and how a
 * change of theme knows what to leave. An imported chart is as its file has it until a colour is chosen.
 */

/** Chosen colours by the place of their series, and by that of their slice. */
export type Chosen = { series: Map<number, Rgba>; slices: Map<number, Rgba> };

/** Whether every point of the chart's first series has a colour of its own: a pie, or a bar chart whose file says so. */
export function bySlice(d: ChartData): boolean {
  const g = d.groups[0];
  const pie = g?.kind === 'pie' || g?.kind === 'doughnut';
  return !!g && (g.series.length === 1 || pie) && (pie || !!g.vary);
}

const same = (a: Rgba, b: Rgba) => a.r === b.r && a.g === b.g && a.b === b.b && a.a === b.a;

/** `d` with `fn` on its `i`th series, whichever group it is in. */
function onSeries(d: ChartData, i: number, fn: (s: Series) => Series): ChartData {
  let at = -1;
  return {
    ...d,
    groups: d.groups.map((g) => ({ ...g, series: g.series.map((s) => (++at === i ? fn(s) : s)) })),
  };
}

/** The place in `list` of `color` standing in for entry `was`: after the others, or none when there is no more room. */
function place<T extends { color: Rgba; was?: number | undefined }>(
  list: readonly T[],
  was: number,
  color: Rgba,
  max: number,
  like: T,
): { list: T[]; at: number } | undefined {
  const had = list.findIndex((x) => x.was === was && same(x.color, color));
  if (had >= 0) return { list: [...list], at: had };
  if (list.length >= max) return undefined;
  return { list: [...list, { ...like, color, was }], at: list.length };
}

/** `d` with every series and slice naming the fill it has, so that more fills after the chart's own change none of them. */
export function named(d: ChartData): ChartData {
  const n = ownFills(d);
  if (!n) return d;
  const slices = bySlice(d);
  return seriesOf(d).reduce((q, s, i) => {
    const t = s.fill === undefined ? onSeries(q, i, (x) => ({ ...x, fill: i % n })) : q;
    if (i || !slices) return t;
    return onSeries(t, 0, (x) =>
      s.values.reduce<Series>(
        (y, _v, j) =>
          j < n ? y : withPoint(y, j, (p) => (p.fill === undefined ? { ...p, fill: j % n } : p)),
        x,
      ),
    );
  }, d);
}

type At = { fill?: number; line?: number; marker?: number };
/** Where a series' or slice's own colours are in the chart's lists, whatever was chosen for it. */
const original = (d: ChartData, at: At): At => {
  const back = (list: readonly { was?: number | undefined }[], i: number | undefined) =>
    i === undefined ? undefined : (list[i]?.was ?? i);
  const [fill, line, marker] = [back(d.fills, at.fill), back(d.lines, at.line), back(d.fills, at.marker)];
  return {
    ...(fill === undefined ? {} : { fill }),
    ...(line === undefined ? {} : { line }),
    ...(marker === undefined ? {} : { marker }),
  };
};

/** The labels inside what they say the value of take a colour that reads on `color`, where theirs does not. */
function labelOn(d: ChartData, labels: Series['labels'], color: Rgba): { d: ChartData; text?: number } {
  const style = labels && d.texts[labels.text ?? 0];
  if (!labels?.show.length || !style || !/^(ctr|inEnd|inBase)$/.test(labels.pos ?? '')) return { d };
  if (contrastRatio(style.color, color) >= 3.5) return { d };
  const ink = [
    { r: 255, g: 255, b: 255, a: 1 },
    { r: 17, g: 17, b: 17, a: 1 },
  ].sort((a, b) => contrastRatio(b, color) - contrastRatio(a, color))[0]!;
  const made = withText(d, { ...style, color: ink });
  return { d: made.d, text: made.at };
}

/** Series `i` in `color`; without one, in the chart's own again. */
export function withSeriesColor(from: ChartData, i: number, color: Rgba | undefined): ChartData {
  const d = named(from);
  const s = seriesOf(d)[i];
  if (!s) return from;
  const own = original(d, { fill: s.fill, line: s.line, marker: s.marker?.fill } as At);
  let out = d;
  let to = own;
  if (color) {
    const fill = place(d.fills, own.fill ?? 0, color, CHART_LIMITS.fills, { color });
    const line =
      own.line === undefined || !/^(line|scatter|radar)$/.test(kindOf(d, i))
        ? undefined
        : place(d.lines, own.line, color, CHART_LIMITS.lines, d.lines[own.line]!);
    if (!fill) return from;
    out = { ...d, fills: fill.list, ...(line ? { lines: line.list } : {}) };
    const marker =
      own.marker === undefined
        ? undefined
        : place(out.fills, own.marker, color, CHART_LIMITS.fills, { color });
    if (marker) out = { ...out, fills: marker.list };
    to = {
      ...own,
      fill: fill.at,
      ...(line ? { line: line.at } : {}),
      ...(marker ? { marker: marker.at } : {}),
    };
  }
  out = onSeries(out, i, (x) => ({
    ...x,
    fill: to.fill,
    ...(to.line === undefined ? {} : { line: to.line }),
    ...(x.marker && to.marker !== undefined ? { marker: { ...x.marker, fill: to.marker } } : {}),
    // A column with a colour of its own in the file takes the series' too.
    ...(color && x.points
      ? { points: x.points.map(([j, { fill: _f, ...p }]) => [j, p] as const) as Series['points'] }
      : {}),
  }));
  if (color && chartKindOf(out) !== 'progress') {
    const g = out.groups.find((y) => y.series.includes(seriesOf(out)[i]!));
    const labels = s.labels ?? g?.labels;
    const on = labelOn(out, labels, color);
    if (labels && on.text !== undefined)
      out = onSeries(on.d, i, (x) => ({ ...x, labels: { ...labels, text: on.text } }));
  }
  return tidy(hasProgressLook(out) ? withProgressLook(out) : out);
}
const kindOf = (d: ChartData, i: number): string => {
  let at = 0;
  for (const g of d.groups) {
    at += g.series.length;
    if (i < at) return g.kind;
  }
  return '';
};

/** Slice `i` of the chart's first series in `color`; without one, in the chart's own again. */
export function withSliceColor(from: ChartData, i: number, color: Rgba | undefined): ChartData {
  const d = named(from);
  const n = ownFills(d);
  const s = d.groups[0]?.series[0];
  if (!s || !n || i < 0 || i >= s.values.length) return from;
  const now = s.points?.find(([j]) => j === i)?.[1].fill ?? i % n;
  const was = d.fills[now]?.was ?? now;
  if (!color) {
    const plain = i < n && was === i;
    return tidy(
      slicesRead(
        onSeries(d, 0, (x) => withPoint(x, i, ({ fill: _f, ...p }) => (plain ? p : { ...p, fill: was }))),
      ),
    );
  }
  const fill = place(d.fills, was, color, CHART_LIMITS.fills, { color });
  if (!fill) return from;
  const out = onSeries({ ...d, fills: fill.list }, 0, (x) =>
    withPoint(x, i, (p) => ({ ...p, fill: fill.at })),
  );
  const g = out.groups[0]!;
  if (g.labels && !s.labels) return tidy(slicesRead(out));
  const labels = s.points?.find(([j]) => j === i)?.[1].labels ?? s.labels;
  const on = labelOn(out, labels ?? undefined, color);
  return tidy(
    labels && on.text !== undefined
      ? onSeries(on.d, 0, (x) => withPoint(x, i, (p) => ({ ...p, labels: { ...labels, text: on.text } })))
      : out,
  );
}

/** `d` without the chosen colours nothing has any more; the others keep their order after the chart's own. */
function tidy(d: ChartData): ChartData {
  const used = { fills: new Set<number | undefined>(), lines: new Set<number | undefined>() };
  for (const s of seriesOf(d)) {
    used.fills.add(s.fill).add(s.marker?.fill);
    used.lines.add(s.line).add(s.marker?.line);
    for (const [, p] of s.points ?? []) {
      used.fills.add(p.fill).add(p.marker?.fill);
      used.lines.add(p.line).add(p.marker?.line);
    }
  }
  const kept = <T extends { was?: number | undefined }>(list: readonly T[], has: Set<number | undefined>) => {
    const to = new Map<number, number>();
    const out = list.filter((x, i) => {
      if (x.was !== undefined && !has.has(i)) return false;
      to.set(i, to.size);
      return true;
    });
    return { out, at: (i: number | undefined) => (i === undefined ? undefined : (to.get(i) ?? i)) };
  };
  const [f, l] = [kept(d.fills, used.fills), kept(d.lines, used.lines)];
  if (f.out.length === d.fills.length && l.out.length === d.lines.length) return d;
  type Refs = { fill?: number | undefined; line?: number | undefined; marker?: Series['marker'] };
  const moved = <T extends Refs>(x: T): T => ({
    ...x,
    ...(x.fill === undefined ? {} : { fill: f.at(x.fill) }),
    ...(x.line === undefined ? {} : { line: l.at(x.line) }),
    ...(x.marker
      ? {
          marker: {
            ...x.marker,
            ...(x.marker.fill === undefined ? {} : { fill: f.at(x.marker.fill) }),
            ...(x.marker.line === undefined ? {} : { line: l.at(x.marker.line) }),
          },
        }
      : {}),
  });
  return {
    ...d,
    fills: f.out,
    lines: l.out,
    groups: d.groups.map((g) => ({
      ...g,
      series: g.series.map((s) => ({
        ...moved(s),
        ...(s.points
          ? { points: s.points.map(([i, p]): NonNullable<Series['points']>[number] => [i, moved(p)]) }
          : {}),
      })),
    })),
  };
}

/** What someone chose, and the chart as it is without. */
export function withoutChosen(d: ChartData): { d: ChartData; chosen: Chosen } {
  const chosen: Chosen = { series: new Map(), slices: new Map() };
  if (![...d.fills, ...d.lines].some((x) => x.was !== undefined)) return { d, chosen };
  const pick = (i: number | undefined) =>
    i !== undefined && d.fills[i]?.was !== undefined ? d.fills[i]!.color : undefined;
  seriesOf(d).forEach((s, i) => {
    const c = pick(s.fill);
    if (c) chosen.series.set(i, c);
  });
  for (const [i, p] of d.groups[0]?.series[0]?.points ?? []) {
    const c = pick(p.fill);
    if (c) chosen.slices.set(i, c);
  }
  let out = d;
  for (const i of chosen.slices.keys()) out = withSliceColor(out, i, undefined);
  for (const i of chosen.series.keys()) out = withSeriesColor(out, i, undefined);
  return { d: out, chosen };
}

/** `d` with `chosen` again, where it still has the series and slices they are of. */
export function withChosen(d: ChartData, chosen: Chosen): ChartData {
  let out = d;
  for (const [i, c] of chosen.series) out = withSeriesColor(out, i, c);
  if (bySlice(out)) for (const [i, c] of chosen.slices) out = withSliceColor(out, i, c);
  return out;
}

/** A row of the Colors list: a series, or a slice. */
export type ColourRow = { name: string; color: Rgba; chosen: boolean };
export function colourRows(d: ChartData): ColourRow[] {
  const at = (i: number | undefined): Omit<ColourRow, 'name'> => {
    const f = d.fills[i ?? 0];
    return { color: f?.color ?? { r: 128, g: 128, b: 128, a: 1 }, chosen: f?.was !== undefined };
  };
  const n = Math.max(1, d.fills.length);
  if (bySlice(d)) {
    const s = d.groups[0]!.series[0]!;
    return s.values.map((_v, i) => ({
      name: d.categories?.[i]?.trim() || `Row ${i + 1}`,
      ...at(s.points?.find(([j]) => j === i)?.[1].fill ?? i % n),
    }));
  }
  return seriesOf(d).map((s, i) => {
    const line =
      /^(line|scatter|radar)$/.test(kindOf(d, i)) && s.line !== undefined ? d.lines[s.line] : undefined;
    return {
      name: s.name?.trim() || `Series ${i + 1}`,
      ...(line ? { color: line.color, chosen: line.was !== undefined } : at(s.fill ?? i % n)),
    };
  });
}
/** A row's colour, by what the chart's rows are. */
export const withRowColor = (d: ChartData, i: number, color: Rgba | undefined): ChartData =>
  bySlice(d) ? withSliceColor(d, i, color) : withSeriesColor(d, i, color);
