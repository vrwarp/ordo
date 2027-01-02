import { CHART_LIMITS, type ChartData, newId, type Rgba, type ShapeObject } from '@ordo/domain';
import { GOAL_LABEL_SEP } from '@ordo/domain/chartPpt.ts';
import { contrastRatio } from '../../../components/colorMath.ts';
import { named, withChosen, withoutChosen } from './chartColours.ts';
import { PROGRESS_DEFAULTS } from './shapes.ts';

/*
 * Track K (design-editor-tools §3.6, spec-K D6): the editor's chart ops, pure. A chart made here is the stored
 * `ShapeObject.chart` (no new field): one group, categories x series, its palettes indexed. The data grid is the
 * chart's categories (first column) and series (header row and values), bounded by `CHART_GRID`; switching the type
 * keeps the grid (every series is stored even where a pie draws only the first); the elements are the title, the
 * legend and the data labels. "Progress" (progress to goal) is a horizontal bar chart of two series, Goal and Raised, one over
 * the other (overlap 100), recognised by that shape (`chartKindOf`).
 */

/** The data grid's hard bounds (a paste past them keeps what fits and says so). */
export const CHART_GRID = { categories: 24, series: 8, label: 64, value: 1e12 } as const;
/** Lines and cells a paste reads at most before cutting. */
const PASTE = { lines: 200, cells: 32, chars: 200_000 } as const;

export const CHART_KINDS = ['column', 'bar', 'line', 'pie', 'progress'] as const;
export type ChartKind = (typeof CHART_KINDS)[number];

export const CHART_KIND_LABELS: Record<ChartKind, string> = {
  column: 'Column',
  bar: 'Bar',
  line: 'Line',
  pie: 'Pie',
  // One word for the concept on its two Insert paths (P8, ux-6): the Progress entry's tile says the same.
  progress: 'Progress',
};

export interface ChartGrid {
  categories: string[];
  series: { name: string; values: (number | null)[] }[];
}

export interface ChartColours {
  /** The first series' colour (the deck colour rule, `insertColours`). */
  fill: Rgba;
  /** Text and lines: white or black by the slide's background. */
  ink: Rgba;
}

const WHITE: Rgba = { r: 255, g: 255, b: 255, a: 1 };
const DARK: Rgba = { r: 17, g: 17, b: 17, a: 1 };
const rgb = (r: number, g: number, b: number): Rgba => ({ r, g, b, a: 1 });
/**
 * The series colours after the first, distinct from each other: light ones on a dark slide, where near black reads on
 * every one of them, and deep ones on a light slide, where white does.
 */
const LIGHT_PALETTE: readonly Rgba[] = [
  rgb(230, 160, 0),
  rgb(77, 182, 172),
  rgb(255, 138, 101),
  rgb(179, 157, 219),
  rgb(79, 195, 247),
  rgb(156, 204, 101),
  rgb(244, 143, 177),
  rgb(176, 190, 197),
];
const DEEP_PALETTE: readonly Rgba[] = [
  rgb(180, 83, 9),
  rgb(15, 118, 110),
  rgb(190, 18, 60),
  rgb(109, 40, 217),
  rgb(3, 105, 161),
  rgb(77, 124, 15),
  rgb(162, 28, 175),
  rgb(71, 85, 105),
];
/** The one palette of charts made before there were two. */
const FIRST_PALETTE: readonly Rgba[] = [
  rgb(230, 160, 0),
  rgb(44, 165, 141),
  rgb(228, 87, 46),
  rgb(126, 87, 194),
  rgb(41, 182, 246),
  rgb(156, 204, 101),
  rgb(236, 64, 122),
  rgb(120, 144, 156),
];
/** The palette for a slide whose text is `ink`. */
const paletteFor = (ink: Rgba) =>
  contrastRatio(ink, WHITE) < contrastRatio(ink, DARK) ? LIGHT_PALETTE : DEEP_PALETTE;

/**
 * Text styles: [0] axes and legend, [1] data labels, [2] title, [3] the progress value. Logical px (1920 canvas).
 * Projection-legible (design-editor-tools P9, §3.6; review finding ux-7): every one at least 32 pt, 64 px on the 1920
 * canvas (the editor's pt, as the callout words and the progress bar's label), so data labels are past §3.6's 48 px.
 * Text size is no draw unit: the cost caps (domain chartCost.ts) are unchanged.
 */
const SIZES = { axis: 64, label: 64, title: 80, progress: 96 } as const;

const DEFAULT_TITLE = 'Chart title';

const sameColour = (a: Rgba, b: Rgba) => a.r === b.r && a.g === b.g && a.b === b.b && a.a === b.a;

/** The fills: the deck colour first, then the palette without it (at least 8, so a pie's slices vary). */
function fillsFor(c: ChartColours, palette = paletteFor(c.ink)): ChartData['fills'] {
  return [c.fill, ...palette.filter((p) => !sameColour(p, c.fill))].map((color) => ({ color }));
}

/** A number as people type it ("1,234.5", "$40,000", "12%", "(5)"); null for anything else. */
export function numberOf(s: string): number | null {
  let t = String(s).trim().slice(0, 64);
  if (!t) return null;
  let neg = false;
  if (/^\(.*\)$/.test(t)) {
    neg = true;
    t = t.slice(1, -1);
  }
  t = t.replace(/[\s,$€£¥%]/g, '');
  if (!/^[-+]?(\d+\.?\d*|\.\d+)(e[-+]?\d+)?$/i.test(t)) return null;
  const v = Number(t);
  if (!Number.isFinite(v)) return null;
  return neg ? -v : v;
}

const cutLabel = (s: string, max: number = CHART_GRID.label) => String(s).slice(0, max);
const boundValue = (v: number | null | undefined) =>
  v === null || v === undefined || !Number.isFinite(v)
    ? null
    : Math.max(-CHART_GRID.value, Math.min(CHART_GRID.value, v));

/**
 * How far the grid of `g` may grow: `CHART_GRID`, or the grid's own size when it is larger (a chart imported with more
 * categories or series than the grid makes keeps them all: nothing stored is lost).
 */
export function gridLimits(g: ChartGrid): { categories: number; series: number } {
  return {
    categories: Math.min(CHART_LIMITS.points, Math.max(CHART_GRID.categories, g.categories.length)),
    series: Math.min(CHART_LIMITS.series, Math.max(CHART_GRID.series, g.series.length)),
  };
}

type Group = ChartData['groups'][number];
export type Series = Group['series'][number];

/** Every series of a chart, bars and lines on the same axes alike, in the order of its groups. */
export const seriesOf = (d: ChartData): Series[] => d.groups.flatMap((g) => g.series);

/** `series` back in the groups they came from, a group with none left gone; the ones past them join the last group. */
function regroup(groups: ChartData['groups'], series: Series[]): ChartData['groups'] {
  let at = 0;
  const out = groups.map((g, i): Group => {
    const end = i === groups.length - 1 ? series.length : at + g.series.length;
    const mine = series.slice(at, end);
    at = end;
    return { ...g, series: mine };
  });
  const kept = out.filter((g) => g.series.length > 0);
  return kept.length ? kept : out.slice(0, 1);
}

/** The x values all the series of a scatter or bubble chart share, which its grid shows in place of categories. */
function sharedX(d: ChartData): Series['x'] {
  const series = seriesOf(d);
  const x = series[0]?.x;
  if (!x || d.categories?.length) return undefined;
  const first = JSON.stringify(x);
  return series.every((s) => JSON.stringify(s.x) === first) ? x : undefined;
}

/**
 * The chart's data grid: its categories (or shared x values) and every series, padded to the categories, exactly as
 * stored (no cut: the grid's bounds limit what is typed, pasted or added, never what a chart already holds).
 */
export function gridOf(d: ChartData): ChartGrid {
  const series = seriesOf(d);
  const x = sharedX(d);
  const n = Math.min(
    CHART_LIMITS.points,
    Math.max(d.categories?.length ?? 0, ...series.map((s) => s.values.length), 1),
  );
  // Deepen 1: the progress look's one category is its goal text, written by `withProgressLook` (the label reads
  // "value of category"); the grid shows it empty, so it is never typed over nor carried into another kind.
  const look = hasProgressLook(d);
  const categories = Array.from({ length: n }, (_, i) =>
    look ? '' : String((x ?? d.categories)?.[i] ?? ''),
  );
  return {
    categories,
    series: series.map((s, i) => ({
      name: String(s.name ?? `Series ${i + 1}`),
      values: categories.map((_, j) => {
        const v = s.values[j];
        return v === null || v === undefined || !Number.isFinite(v) ? null : v;
      }),
    })),
  };
}

/** What a chart already stores, so that the grid's bounds cut only what is new (typed or pasted). */
interface Stored {
  labels: ReadonlySet<string>;
  values: ReadonlySet<number>;
  /** A new label is cut at the grid's 64 characters, or at the longest one stored (an imported chart's own). */
  label: number;
}

function storedOf(g: ChartGrid = { categories: [], series: [] }): Stored {
  const labels = new Set([...g.categories, ...g.series.map((s) => s.name)]);
  const values = new Set<number>();
  for (const s of g.series) for (const v of s.values) if (v !== null) values.add(v);
  let label: number = CHART_GRID.label;
  for (const l of labels) label = Math.max(label, Math.min(CHART_LIMITS.label, l.length));
  return { labels, values, label };
}

/**
 * The grid within its bounds (at least one category and one series). What `was` already holds is kept as it is (its
 * labels and values, and as many categories and series as it has); only what is new is cut.
 */
function bounded(g: ChartGrid, was?: ChartGrid): ChartGrid {
  const st = storedOf(was);
  const limits = gridLimits(was ?? { categories: [], series: [] });
  const label = (s: string) => (st.labels.has(s) ? s : cutLabel(s, st.label));
  const value = (v: number | null | undefined) =>
    v !== null && v !== undefined && st.values.has(v) ? v : boundValue(v);
  const categories = (g.categories.length ? g.categories : ['']).slice(0, limits.categories).map(label);
  const series = (g.series.length ? g.series : [{ name: 'Series 1', values: [] }])
    .slice(0, limits.series)
    .map((s) => ({ name: label(s.name), values: categories.map((_, j) => value(s.values[j])) }));
  return { categories, series };
}

/** The value axis of a progress chart follows its goal (the first series' first value). */
function progressAxes(d: ChartData, goal: number | null): ChartData['axes'] {
  const max = goal !== null && goal > 0 ? goal : 1;
  return [
    { dim: 'x', kind: 'cat', pos: 'l', hidden: true },
    { dim: 'y', kind: 'val', pos: 'b', hidden: true, min: 0, max },
  ].map((a, i) => ({ ...(d.axes?.[i] ?? {}), ...a })) as ChartData['axes'];
}

/** `d` with the grid's data: each series keeps its look (fill, line, labels); a new one takes the next colour. */
export function withGrid(d: ChartData, grid: ChartGrid): ChartData {
  const g = bounded(grid, gridOf(d));
  const last = d.groups[d.groups.length - 1]!;
  const fills = Math.max(1, ownFills(d));
  const olds = seriesOf(d);
  const shared = sharedX(d);
  const x =
    shared &&
    g.categories.map((c, i) =>
      c === String(shared[i] ?? '') ? (shared[i] ?? null) : boundValue(numberOf(c)),
    );
  const n = g.categories.length;
  const series = g.series.map((s, i) => {
    const old = olds[i];
    const base: Series = old
      ? { ...old }
      : {
          values: [],
          fill: i % fills,
          ...(last.kind === 'line' ? { line: lineFor(d, i) } : {}),
          ...(olds[0]?.x ? { x: olds[0].x } : {}),
          ...(olds[0]?.size ? { size: olds[0].size } : {}),
        };
    if (base.points) base.points = base.points.filter(([j]) => j < n);
    if (x) base.x = x;
    else if (base.x) base.x = base.x.slice(0, n);
    // A new bubble is as large as the one before it.
    const size = base.size;
    if (size) base.size = Array.from({ length: n }, (_, j) => size[j] ?? size[size.length - 1] ?? 1);
    return { ...base, name: s.name, values: s.values };
  });
  // Categories placed by their dates keep their days only while the categories are the ones imported.
  const dated =
    d.axes?.some((a) => a.days) && JSON.stringify(d.categories ?? []) !== JSON.stringify(g.categories);
  let out: ChartData = {
    ...d,
    ...(dated ? { axes: d.axes!.map(({ days: _d, dayTicks: _t, ...a }) => a) } : {}),
    ...(x ? {} : { categories: g.categories }),
    groups: regroup(d.groups, series),
  };
  // A new slice takes the next of the chart's own colours, not one that was chosen for another.
  if (fills !== d.fills.length) out = slicesRead(named(out));
  if (chartKindOf(d) !== 'progress') return out;
  // Still the progress shape: its scale follows the goal. Grown past it (+ Row, + Series, a paste): a bar chart, as
  // the type switch makes one (visible axes, no scale pinned to the old goal), so later edits keep a usable chart.
  if (progressShaped(out)) {
    out.axes = progressAxes(d, g.series[0]?.values[0] ?? null);
    // 0.18 ET6: the goal text follows a goal edit (the label reads "raised of goal").
    return hasProgressLook(d) ? withProgressLook(out) : out;
  }
  const ink = d.texts[0]?.color ?? { r: 255, g: 255, b: 255, a: 1 };
  const fill = d.fills[1]?.color ?? d.fills[0]?.color ?? ink;
  return withKind(hasProgressLook(d) ? withoutLookLabels(out) : out, 'bar', { fill, ink });
}

/** The line style of series `i` of a line chart: its fill's colour, 8 px (index into `d.lines`, added by withKind). */
function lineFor(d: ChartData, i: number): number {
  const n = d.lines.length;
  return n > 1 ? 1 + ((i % (n - 1)) as number) : 0;
}

/** The gallery kind a chart is, or undefined for one this editor did not make and cannot name. */
export function chartKindOf(d: ChartData): ChartKind | undefined {
  const g = d.groups[0];
  // A chart in three dimensions is none of them: choosing one draws it flat.
  if (!g || d.groups.length !== 1 || d.view) return undefined;
  if (g.kind === 'pie') return 'pie';
  if (g.kind === 'line') return 'line';
  if (g.kind !== 'bar') return undefined;
  if (progressShaped(d) && progressScaled(d)) return 'progress';
  return g.dir === 'bar' ? 'bar' : 'column';
}

/** One horizontal bar of two series over one another (overlap 100), one category: the shape a progress chart has. */
function progressShaped(d: ChartData): boolean {
  const g = d.groups[0];
  return (
    !!g &&
    d.groups.length === 1 &&
    g.kind === 'bar' &&
    g.dir === 'bar' &&
    g.overlap === 100 &&
    g.series.length === 2 &&
    (d.categories?.length ?? 0) <= 1
  );
}

/**
 * The axes only the editor gives a progress chart (`progressAxes`): both hidden, the value axis from 0 to the goal.
 * An imported chart of the same shape (a 'target vs actual' bullet chart, `c:overlap val="100"`) keeps its own axes
 * and so is a bar chart: an edit never hides them or pins its scale (review finding correct-K-imported-overlap-bar).
 */
function progressScaled(d: ChartData): boolean {
  const [cat, val] = d.axes ?? [];
  if (!cat || !val || (d.axes?.length ?? 0) !== 2) return false;
  if (cat.dim !== 'x' || cat.kind !== 'cat' || !cat.hidden) return false;
  if (val.dim !== 'y' || val.kind !== 'val' || !val.hidden || val.min !== 0) return false;
  const goal = d.groups[0]?.series[0]?.values[0];
  return val.max === (goal !== null && goal !== undefined && goal > 0 ? goal : 1);
}

function textStyles(family: string, ink: Rgba): ChartData['texts'] {
  const t = (fontSizePx: number, bold = false) => ({
    fontFamily: family.slice(0, 300) || 'Inter',
    fontSizePx,
    ...(bold ? { fontWeight: 700 } : {}),
    color: ink,
  });
  return [t(SIZES.axis), t(SIZES.label, true), t(SIZES.title, true), t(SIZES.progress, true)];
}

/** White or near black, whichever reads better on the worst of `fills`. */
function inkFor(fills: readonly Rgba[]): Rgba {
  const worst = (c: Rgba) => Math.min(...fills.map((f) => contrastRatio(c, f)));
  return worst(WHITE) >= worst(DARK) ? WHITE : DARK;
}

/** The least contrast a label has with the slice it is on. */
const SLICE_CONTRAST = 3.5;
/** What reads on a fill; one that the slide shows through has no colour of its own to read on. */
const readsOn = (ink: Rgba, fill: Rgba) => fill.a >= 0.9 && contrastRatio(ink, fill) >= SLICE_CONTRAST;
/** White or near black, whichever reads on more of `fills`, and then on the worst of them. */
function sliceInk(fills: readonly Rgba[]): Rgba {
  const good = (c: Rgba) => fills.filter((f) => readsOn(c, f)).length;
  const [w, k] = [good(WHITE), good(DARK)];
  return w === k ? inkFor(fills) : w > k ? WHITE : DARK;
}

/** The fills a pie of the chart takes: its own without those no label of one colour would read on, then a palette it does. */
function sliceFills(all: ChartData['fills']): ChartData['fills'] {
  // The see-through track of a progress chart is no slice's.
  const solid = all.filter((f) => f.color.a >= 0.9);
  const on = sliceInk((solid.length ? solid : all).map((f) => f.color));
  const own = solid.filter((f) => readsOn(on, f.color));
  const more = (on === WHITE ? DEEP_PALETTE : LIGHT_PALETTE).filter(
    (p) => readsOn(on, p) && !own.some((f) => sameColour(f.color, p)),
  );
  return own.length >= CHART_GRID.series ? own : [...own, ...more.map((color) => ({ color }))];
}

/** How many of the chart's fills are its own; the colours someone chose come after them (`chartColours.ts`). */
export const ownFills = (d: ChartData): number => d.fills.filter((f) => f.was === undefined).length;

/** Which fill slice `i` of a pie has. */
export const sliceFill = (d: ChartData, i: number): number =>
  d.groups[0]?.series[0]?.points?.find(([j]) => j === i)?.[1].fill ?? i % Math.max(1, d.fills.length);

type Point = NonNullable<Series['points']>[number];
/** `s` with what `fn` makes of point `i`; a point with nothing of its own is not kept. */
export function withPoint(s: Series, i: number, fn: (p: Point[1]) => Point[1]): Series {
  const { points, ...rest } = s;
  const own = Object.fromEntries(
    Object.entries(fn(points?.find(([j]) => j === i)?.[1] ?? {})).filter(([, v]) => v !== undefined),
  ) as Point[1];
  const out = (points ?? []).filter(([j]) => j !== i);
  if (Object.keys(own).length) out.push([i, own]);
  out.sort(([a], [b]) => a - b);
  return out.length ? { ...rest, points: out } : rest;
}

/**
 * A pie with its labels in the one colour that reads on its slices; a slice of a chosen colour that this one does not
 * read on has its label in the other.
 */
export function slicesRead(d: ChartData): ChartData {
  const g = d.groups[0];
  if (g?.kind !== 'pie' || !g.labels || !d.fills.length) return d;
  const n = Math.max(1, d.categories?.length ?? 0);
  const fills = Array.from({ length: n }, (_, i) => d.fills[sliceFill(d, i)] ?? d.fills[0]!);
  const own = fills.filter((f) => f.was === undefined);
  const on = sliceInk((own.length ? own : fills).map((f) => f.color));
  const style = d.texts[g.labels.text ?? 1] ?? d.texts[1] ?? d.texts[0]!;
  const base = d.texts[1] ?? style;
  let out = withText(d, { ...base, color: on });
  const labels = { ...g.labels, text: out.at };
  let first = g.series[0];
  fills.forEach((f, i) => {
    if (!first) return;
    const other = f.was !== undefined && !readsOn(on, f.color) ? inkFor([f.color]) : on;
    const mine = first.points?.find(([j]) => j === i)?.[1].labels;
    // A label that was given its own colour here, and no more than that.
    const ours = !!mine && JSON.stringify({ ...mine, text: 0 }) === JSON.stringify({ ...g.labels, text: 0 });
    if (other !== on) {
      out = withText(out.d, { ...base, color: other });
      const text = out.at;
      first = withPoint(first, i, (p) => ({ ...p, labels: { ...labels, text } }));
      out = { ...out, d: { ...out.d, groups: [{ ...g, series: [first, ...g.series.slice(1)] }] } };
    } else if (ours) first = withPoint(first, i, ({ labels: _l, ...p }) => p);
  });
  return {
    ...out.d,
    groups: [
      { ...g, labels, series: first ? [first, ...g.series.slice(1)] : g.series },
      ...d.groups.slice(1),
    ],
  };
}

/** The text styles `textStyles` gives a chart; the ones after them are for one use each (`withText`). */
const BASE_TEXTS = 4;

/** `d` with a text style of its own like `like`, and its place; a style nothing uses any more makes room for it. */
export function withText(d: ChartData, like: ChartData['texts'][number]): { d: ChartData; at: number } {
  const same = JSON.stringify(like);
  const had = d.texts.findIndex((t) => JSON.stringify(t) === same);
  if (had >= 0) return { d, at: had };
  const used = new Set<unknown>();
  JSON.stringify({ ...d, texts: [] }, (k, v) => {
    if (k === 'text' || k === 'style') used.add(v);
    return v;
  });
  const free = d.texts.findIndex((_, i) => i >= BASE_TEXTS && !used.has(i));
  const at = free >= 0 ? free : d.texts.length;
  if (at >= CHART_LIMITS.texts) return { d, at: 0 };
  const texts = [...d.texts];
  texts[at] = like;
  return { d: { ...d, texts }, at };
}

/** What a progress chart's label is at most wide on the chart as it is made (1200 px), and a bold character's share of its size. */
const PROGRESS_ROOM = 1100;
const BOLD_CHAR = 0.62;

/**
 * A progress chart with its label where it can be read: on the raised bar once that is half the track, else beside it on
 * the track, in the colour that reads there, and no larger than its longest word has room for.
 */
function placedLabel(d: ChartData): ChartData {
  const g = d.groups[0];
  const [goalS, raisedS] = g?.series ?? [];
  if (!g || !goalS || !raisedS?.labels) return d;
  const goal = goalS.values[0] ?? 0;
  const share = goal > 0 ? Math.max(0, Math.min(1, (raisedS.values[0] ?? 0) / goal)) : 0;
  const inside = share >= 0.5;
  const fill = d.fills[raisedS.fill ?? 1]?.color ?? WHITE;
  const base = d.texts[3] ?? d.texts[raisedS.labels.text ?? 0] ?? d.texts[0];
  if (!base) return d;
  const words = [d.categories?.[0] ?? '', groupedAmount(raisedS.values[0] ?? 0) + progressPrefixOf(d)];
  const chars = Math.max(...words.flatMap((w) => w.split(' ')).map((w) => w.length));
  const size = Math.floor((Math.max(share, 1 - share) * PROGRESS_ROOM) / (Math.max(1, chars) * BOLD_CHAR));
  const track = d.fills[goalS.fill ?? 0];
  const styled = withText(d, {
    ...base,
    fontSizePx: Math.max(32, Math.min(base.fontSizePx, size)),
    color: inside
      ? inkFor([fill])
      : track?.was !== undefined && track.color.a >= 0.9
        ? inkFor([track.color])
        : (d.texts[0]?.color ?? base.color),
  });
  const labels = {
    ...raisedS.labels,
    pos: inside ? ('inEnd' as const) : ('outEnd' as const),
    text: styled.at,
  };
  return { ...styled.d, groups: [{ ...g, series: [goalS, { ...raisedS, labels }] }, ...d.groups.slice(1)] };
}

/** Whether Progress shows less than chart `d` holds: it is two numbers, the first two of the first row. */
export function progressDrops(d: ChartData): boolean {
  const g = gridOf(d);
  return g.categories.length > 1 || g.series.length > 2;
}

/**
 * `d` as a chart of `kind`, keeping its grid (series, categories, values), title and colours; Progress keeps two
 * numbers of it (`progressDrops`).
 */
export function withKind(from: ChartData, kind: ChartKind, colours: ChartColours): ChartData {
  const { d, chosen } = withoutChosen(from);
  // A slice's colour is that slice's; a series keeps its own in every kind.
  return withChosen(remade(d, kind, colours), { series: chosen.series, slices: new Map() });
}

function remade(from: ChartData, kind: ChartKind, colours: ChartColours): ChartData {
  // Deepen 1: leaving the progress look, its "value of goal" label is not carried to the new kind's labels.
  const d = kind !== 'progress' && hasProgressLook(from) ? withoutLookLabels(from) : from;
  const grid = gridOf(from);
  const old = d.groups[0]!;
  const olds = seriesOf(d);
  const own = old.labels ?? olds.find((s) => s.labels)?.labels;
  // A progress chart's label is made for its bar, and a pie's for its slices; another kind's are in the chart's own style.
  const plain = d.texts[1];
  const made = d.texts[own?.text ?? 0];
  const fitted =
    !!plain &&
    (chartKindOf(from) === 'progress' ||
      (old.kind === 'pie' &&
        JSON.stringify({ ...made, color: 0 }) === JSON.stringify({ ...plain, color: 0 })));
  const labels = own && fitted ? { ...own, text: 1 } : own;
  const ink = d.texts[0]?.color ?? colours.ink;
  const fills = d.fills.length >= 8 ? d.fills : fillsFor(colours);
  const lineColours = fills.slice(0, CHART_GRID.series).map((f) => f.color);
  const lines: ChartData['lines'] = [
    { width: 2, color: { ...ink, a: 0.35 } },
    ...lineColours.map((color) => ({ width: 8, color, cap: 'round' as const, join: 'round' as const })),
  ];
  const keep = { ...d, fills, lines };
  const series = grid.series.map((s, i) => ({
    name: s.name,
    values: s.values,
    fill: olds[i]?.fill ?? i % fills.length,
    ...(kind === 'line'
      ? {
          line: 1 + (i % lineColours.length),
          marker: { symbol: 'circle' as const, size: 6, fill: i % fills.length },
        }
      : {}),
  }));
  const valAxis = {
    dim: 'y' as const,
    kind: 'val' as const,
    pos: (kind === 'bar' ? 'b' : 'l') as 'b' | 'l',
    grid: 0,
  };
  const catAxis = { dim: 'x' as const, kind: 'cat' as const, pos: (kind === 'bar' ? 'l' : 'b') as 'b' | 'l' };
  // Another kind is drawn flat, on its own axes.
  const { axes: _axes, plot: _plot, view: _view, ...rest } = keep;
  switch (kind) {
    case 'pie':
      return slicesRead({
        ...rest,
        fills: sliceFills(fills),
        categories: grid.categories,
        groups: [
          { kind: 'pie', vary: true, series, ...(labels ? { labels: { ...labels, pos: 'ctr' } } : {}) },
        ],
        ...(d.legend ? {} : { legend: { pos: 'r', text: 0 } }),
      });
    case 'line':
      return {
        ...rest,
        categories: grid.categories,
        groups: [{ kind: 'line', series, ...(labels ? { labels: { ...labels, pos: 't' } } : {}) }],
        axes: [catAxis, valAxis],
      };
    case 'progress': {
      const goal = grid.series[0]?.values[0] ?? 100_000;
      const raised = grid.series[1]?.values[0] ?? grid.series[0]?.values[1] ?? 0;
      const muted = { ...ink, a: 0.25 };
      const fillsP = [{ color: muted }, ...fills.filter((f) => !sameColour(f.color, muted))].slice(0, 128);
      const out: ChartData = {
        ...rest,
        fills: fillsP,
        texts: d.texts.length >= 4 ? d.texts : textStyles(d.texts[0]?.fontFamily ?? 'Inter', ink),
        categories: [grid.categories[0] ?? ''],
        groups: [
          {
            kind: 'bar',
            dir: 'bar',
            grouping: 'clustered',
            overlap: 100,
            gap: 30,
            series: [
              { name: 'Goal', values: [goal], fill: 0 },
              {
                name: 'Raised',
                values: [raised],
                fill: 1,
                labels: { show: ['value'], pos: 'inEnd', text: 3, ...(d.fmts?.length ? { fmt: 0 } : {}) },
              },
            ],
          },
        ],
        axes: [],
        fmts: d.fmts?.length ? d.fmts : ['#,##0'],
      };
      out.axes = progressAxes(out, goal);
      const { legend: _legend, ...noLegend } = out;
      return placedLabel(noLegend);
    }
    default: {
      const out: ChartData = {
        ...rest,
        categories: grid.categories,
        groups: [
          {
            kind: 'bar',
            dir: kind === 'bar' ? 'bar' : 'col',
            grouping: 'clustered',
            // A progress chart's two amounts stand over columns wide enough for them.
            gap: chartKindOf(from) === 'progress' ? 30 : 80,
            series,
            ...(labels ? { labels: { ...labels, pos: 'outEnd' } } : {}),
          },
        ],
        axes: [catAxis, valAxis],
      };
      if (chartKindOf(d) === 'progress' && !out.legend) out.legend = { pos: 'b', text: 0 };
      return out;
    }
  }
}

/** Which of the elements the chart shows. */
export function chartElements(d: ChartData): { title: boolean; legend: boolean; labels: boolean } {
  const g = d.groups[0];
  return {
    title: !!d.title?.text,
    legend: !!d.legend,
    labels: !!g && (!!g.labels?.show.length || g.series.some((s) => !!s.labels?.show.length)),
  };
}

/** `d` with the elements set as asked (those not named are left as they are). */
export function withElements(
  d: ChartData,
  on: { title?: boolean; legend?: boolean; labels?: boolean },
): ChartData {
  let out: ChartData = { ...d };
  const titleStyle = d.texts.length > 2 ? 2 : 0;
  if (on.title === true && !d.title) out.title = { text: DEFAULT_TITLE, style: titleStyle };
  if (on.title === false) {
    const { title: _t, ...rest } = out;
    out = rest;
  }
  if (on.legend === true && !d.legend) out.legend = { pos: d.groups[0]?.kind === 'pie' ? 'r' : 'b', text: 0 };
  if (on.legend === false) {
    const { legend: _l, ...rest } = out;
    out = rest;
  }
  if (on.labels !== undefined && out.groups[0]) {
    const g = out.groups[0];
    const style = d.texts.length > 1 ? 1 : 0;
    const pos = g.kind === 'pie' ? 'ctr' : g.kind === 'line' ? 't' : 'outEnd';
    const series = g.series.map((s) => {
      const { labels: _x, ...rest } = s;
      // A slice's label of a colour of its own goes with the others.
      return (rest.points ?? []).reduce(
        (t: Series, [i, p]) =>
          p.labels && g.labels && p.labels.text !== undefined
            ? withPoint(t, i, ({ labels: _l, ...own }) => own)
            : t,
        rest,
      );
    });
    const { labels: _g, ...group } = g;
    out = {
      ...out,
      groups: [
        on.labels
          ? { ...group, series, labels: { show: ['value'], pos, text: style } }
          : { ...group, series },
        ...out.groups.slice(1),
      ],
    };
    if (on.labels) out = slicesRead(out);
  }
  return out;
}

/** The sample grid a new chart of `kind` starts from. */
function sample(kind: ChartKind): ChartGrid {
  if (kind === 'progress')
    return {
      categories: [''],
      series: [
        { name: 'Goal', values: [PROGRESS_DEFAULTS.goal] },
        { name: 'Raised', values: [PROGRESS_DEFAULTS.raised] },
      ],
    };
  return {
    categories: ['First', 'Second', 'Third'],
    series: [
      { name: kind === 'pie' ? 'Share' : 'Series 1', values: kind === 'pie' ? [50, 30, 20] : [4, 7, 5] },
    ],
  };
}

/** A new chart of `kind` with sample data, 1200 x 700 at the slide centre, over a legacy rect without a fill. */
export function newChart(
  kind: ChartKind,
  colours: ChartColours,
  fontFamily: string,
  /** 0.18 ET6/ET7: a progress chart from the Title / Goal / Raised / Prefix form, in the progress look; `shadow` over photos. */
  progress?: { title?: string; goal: number; raised: number; prefix: string; shadow?: ShapeObject['shadow'] },
): ShapeObject {
  const base: ChartData = {
    unit: 2,
    groups: [{ kind: 'bar', dir: 'col', series: [{ values: [1], fill: 0 }] }],
    fills: fillsFor(colours),
    lines: [{ width: 2, color: { ...colours.ink, a: 0.35 } }],
    texts: textStyles(fontFamily, colours.ink),
    fmts: ['#,##0'],
  };
  let chart = withKind(withGrid(base, sample(kind)), kind, colours);
  const title = progress?.title?.trim();
  if (title) chart = { ...chart, title: { text: title.slice(0, 200), style: 2 } };
  if (kind === 'progress' && progress) {
    const goal = Math.max(0, progress.goal);
    const raised = Math.max(0, progress.raised);
    chart = withProgressLook(
      withGrid(chart, {
        categories: [''],
        series: [
          { name: 'Goal', values: [goal] },
          { name: 'Raised', values: [raised] },
        ],
      }),
      progress.prefix,
    );
  } else if (kind === 'pie') chart = withElements(chart, { labels: true });
  return {
    id: newId(),
    type: 'shape',
    box: { x: 360, y: 190, w: 1200, h: 700, rotation: 0 },
    shape: 'rect',
    opacity: 1,
    radius: 0,
    chart,
    ...(kind === 'progress' && progress?.shadow ? { shadow: progress.shadow } : {}),
  };
}

// ---- 0.18 ET6: the progress look (goal label "$X of $Y", outlined track, shadow over photos) ----------------------

/** The shadow a progress chart takes over a picture or video (as the shape bar's), and from its Shadow box. */
export const PROGRESS_SHADOW = { dx: 0, dy: 4, blur: 12, color: { r: 0, g: 0, b: 0, a: 0.6 } };

/** The Raised label's separator: the value, then the goal (the category text). The drawer knows the label by it. */
export const PROGRESS_LABEL_SEP = GOAL_LABEL_SEP;
/** The track's outline width (logical px). */
export const PROGRESS_OUTLINE_PX = 6;
/** The prefix before numbers, at most this many characters (as the shape bar's form, ops/shapes.ts PREFIX_MAX). */
const PREFIX_CHARS = 8;

/** `v` with grouping, at most 2 decimals (trailing zeros dropped), as a label writes the goal. */
function groupedAmount(v: number): string {
  const r = Math.round(v * 100) / 100;
  const [i, f] = String(Math.abs(r)).split('.');
  const int = (i ?? '0').replace(/\B(?=(\d{3})+(?!\d))/g, ',');
  return `${r < 0 ? '-' : ''}${int}${f ? `.${f}` : ''}`;
}

/** A prefix as it may stand: no control characters, at most 8 characters. */
function cleanPrefix(prefix: string): string {
  return (
    String(prefix ?? '')
      // biome-ignore lint/suspicious/noControlCharactersInRegex: control characters are removed on purpose
      .replace(/[\u0000-\u001f\u007f]/g, '')
      .slice(0, PREFIX_CHARS)
  );
}

/**
 * The Raised value's number format with `prefix` before the number: each prefix character escaped with a backslash
 * (the format's literal), then `#,##0`. A prefix the format cannot hold within its 64 characters is left out.
 */
export function progressLabelFmt(prefix: string): string {
  const p = cleanPrefix(prefix);
  const lit = [...p].map((ch) => `\\${ch}`).join('');
  const code = `${lit}#,##0`;
  return code.length <= 64 ? code : '#,##0';
}

/** The prefix a progress chart's label format holds (`progressLabelFmt`'s escaped literal, or a quoted one). */
export function progressPrefixOf(d: ChartData): string {
  const code = d.fmts?.[0] ?? '';
  let out = '';
  for (let i = 0; i < code.length && out.length < PREFIX_CHARS; i++) {
    const ch = code[i]!;
    if (ch === '\\') {
      out += code[i + 1] ?? '';
      i++;
    } else if (ch === '"') {
      const end = code.indexOf('"', i + 1);
      out += code.slice(i + 1, end < 0 ? code.length : end);
      i = end < 0 ? code.length : end;
    } else break;
  }
  return out.slice(0, PREFIX_CHARS);
}

/** Whether `d` wears the progress look (its Raised label reads "value of goal"). */
export function hasProgressLook(d: ChartData): boolean {
  const raised = d.groups[0]?.series[1];
  return chartKindOf(d) === 'progress' && raised?.labels?.sep === PROGRESS_LABEL_SEP;
}

/**
 * A progress chart in the 0.18 look: the Raised label reads "<prefix><raised> of <prefix><goal>" (the value in the
 * label format, the goal in the one category's text, joined by the label's separator: fields 0.15.0 draws the same
 * way), and the Goal track is outlined (a `lines` entry, added once). Other charts: `d` itself.
 */
export function withProgressLook(d: ChartData, prefix = progressPrefixOf(d)): ChartData {
  if (chartKindOf(d) !== 'progress') return d;
  const g = d.groups[0]!;
  const [goalS, raisedS] = g.series as [
    ChartData['groups'][number]['series'][number],
    ChartData['groups'][number]['series'][number],
  ];
  const goal = goalS.values[0] ?? 0;
  const p = cleanPrefix(prefix);
  const fmts = [progressLabelFmt(p), ...(d.fmts ?? []).slice(1)];
  const ink = d.texts[0]?.color ?? { r: 255, g: 255, b: 255, a: 1 };
  const outline = { width: PROGRESS_OUTLINE_PX, color: { ...ink, a: 1 } };
  let lines = d.lines;
  let at = lines.findIndex((l) => l.width === outline.width && sameColour(l.color, outline.color));
  if (at < 0 && lines.length < 64) {
    lines = [...lines, outline];
    at = lines.length - 1;
  }
  const series = [
    at >= 0 ? { ...goalS, line: at } : goalS,
    {
      ...raisedS,
      labels: {
        ...(raisedS.labels ?? {}),
        show: ['value', 'category'] as ('value' | 'category')[],
        sep: PROGRESS_LABEL_SEP,
        fmt: 0,
      },
    },
  ];
  return placedLabel({
    ...d,
    fmts,
    lines,
    categories: [`${p}${groupedAmount(goal)}`],
    groups: [{ ...g, series }, ...d.groups.slice(1)],
  });
}

/** Whether "Before numbers" is offered: a progress chart in the look, or labels that still have the format it gave them. */
export function hasPrefix(d: ChartData): boolean {
  if (hasProgressLook(d)) return true;
  const g = d.groups[0];
  const labels = g?.labels ?? g?.series.find((s) => s.labels)?.labels;
  return labels?.fmt === 0 && /^(?:\\.)*#,##0$/s.test(d.fmts?.[0] ?? '');
}

/** `d` with `prefix` before its numbers. */
export const withPrefix = (d: ChartData, prefix: string): ChartData =>
  hasProgressLook(d)
    ? withProgressLook(d, prefix)
    : { ...d, fmts: [progressLabelFmt(prefix), ...(d.fmts ?? []).slice(1)] };

/**
 * `d` with the progress look's label parts taken off its series (the category, the " of " separator), so a chart
 * that stops being progress labels its values only, as a 0.15.0 progress chart's Raised series did.
 */
function withoutLookLabels(d: ChartData): ChartData {
  const g = d.groups[0];
  if (!g) return d;
  const series = g.series.map((s) => {
    if (!s.labels || s.labels.sep !== PROGRESS_LABEL_SEP) return s;
    const { sep: _sep, ...rest } = s.labels;
    const show = rest.show.filter((w) => w !== 'category');
    return { ...s, labels: { ...rest, show: show.length ? show : (['value'] as typeof show) } };
  });
  return { ...d, groups: [{ ...g, series }, ...d.groups.slice(1)] };
}

/** Tab- or comma-separated text (a spreadsheet's copy) as rows of cells; quotes as spreadsheets write them. */
export function parsePaste(text: string): string[][] {
  const src = String(text).slice(0, PASTE.chars).replace(/\r\n?/g, '\n');
  const lines = src.split('\n');
  while (lines.length && lines[lines.length - 1] === '') lines.pop();
  const sep = lines.some((l) => l.includes('\t')) ? '\t' : ',';
  const rows: string[][] = [];
  for (const line of lines.slice(0, PASTE.lines)) {
    const cells: string[] = [];
    let cur = '';
    let quoted = false;
    for (let i = 0; i < line.length && cells.length < PASTE.cells; i++) {
      const ch = line[i]!;
      if (quoted) {
        if (ch === '"' && line[i + 1] === '"') {
          cur += '"';
          i++;
        } else if (ch === '"') quoted = false;
        else cur += ch;
      } else if (ch === '"' && cur === '') quoted = true;
      else if (ch === sep) {
        cells.push(cur);
        cur = '';
      } else cur += ch;
    }
    if (cells.length < PASTE.cells) cells.push(cur);
    rows.push(cells.map((c) => c.trim()));
  }
  return rows;
}

/**
 * The grid with `cells` pasted from cell (`row`, `col`): row 0 is the header (series names), column 0 the categories,
 * so a whole table pasted at (0, 0) replaces the grid. The grid grows to hold what is pasted, up to its bounds; `cut`
 * says something past them was left out.
 */
export function pasteGrid(
  grid: ChartGrid,
  at: { row: number; col: number },
  cells: readonly (readonly string[])[],
): { grid: ChartGrid; cut: boolean } {
  const row0 = Math.max(0, Math.floor(at.row));
  const col0 = Math.max(0, Math.floor(at.col));
  const whole = row0 === 0 && col0 === 0;
  const limits = gridLimits(grid);
  let categories = whole ? [] : [...grid.categories];
  let series = whole ? [] : grid.series.map((s) => ({ name: s.name, values: [...s.values] }));
  let cut = false;
  for (const [i, line] of cells.entries()) {
    const r = row0 + i;
    if (r > limits.categories) {
      cut = true;
      break;
    }
    for (const [j, cell] of line.entries()) {
      const c = col0 + j;
      if (c > limits.series) {
        cut = true;
        continue;
      }
      if (r === 0 && c === 0) continue;
      while (r > 0 && categories.length < r) categories.push('');
      while (c > 0 && series.length < c) series.push({ name: `Series ${series.length + 1}`, values: [] });
      if (r === 0) series[c - 1]!.name = cutLabel(cell);
      else if (c === 0) categories[r - 1] = cutLabel(cell);
      else series[c - 1]!.values[r - 1] = boundValue(numberOf(cell));
    }
  }
  if (!categories.length) categories = [...grid.categories];
  if (!series.length) series = grid.series.map((s) => ({ name: s.name, values: [...s.values] }));
  return { grid: bounded({ categories, series }, grid), cut };
}

export function addCategory(g: ChartGrid): ChartGrid {
  if (g.categories.length >= CHART_GRID.categories) return g;
  return bounded({ categories: [...g.categories, ''], series: g.series }, g);
}

export function addSeries(g: ChartGrid): ChartGrid {
  if (g.series.length >= CHART_GRID.series) return g;
  return bounded(
    {
      categories: g.categories,
      series: [...g.series, { name: `Series ${g.series.length + 1}`, values: [] }],
    },
    g,
  );
}

export function removeCategory(g: ChartGrid, i: number): ChartGrid {
  if (g.categories.length <= 1 || i < 0 || i >= g.categories.length) return g;
  return {
    categories: g.categories.filter((_, j) => j !== i),
    series: g.series.map((s) => ({ ...s, values: s.values.filter((_, j) => j !== i) })),
  };
}

/**
 * `withGrid` for a row (category) removed at `i`: each series' per-point overrides (`points`, keyed by category index)
 * move down with their points and the removed point's own are dropped, as `withoutSeries` does for series (review
 * finding correct-K-remove-row-misaligns-point-overrides).
 */
export function withoutCategory(d: ChartData, i: number): ChartData {
  const grid = gridOf(d);
  if (!d.groups.length || grid.categories.length <= 1 || i < 0 || i >= grid.categories.length) return d;
  const without = <T>(xs: T[]) => xs.filter((_, j) => j !== i);
  const series = seriesOf(d).map((s) => {
    const out = { ...s };
    if (s.x) out.x = without(s.x);
    if (s.size) out.size = without(s.size);
    if (s.points)
      out.points = s.points
        .filter(([j]) => j !== i)
        .map(([j, p]): NonNullable<Series['points']>[number] => [j > i ? j - 1 : j, p]);
    return out;
  });
  const kept = { ...d, groups: regroup(d.groups, series) };
  return withGrid(kept, removeCategory(grid, i));
}

export function removeSeries(g: ChartGrid, i: number): ChartGrid {
  if (g.series.length <= 1 || i < 0 || i >= g.series.length) return g;
  return { categories: g.categories, series: g.series.filter((_, j) => j !== i) };
}

/**
 * `withGrid` for a series removed at `i`: the remaining series keep their own looks (withGrid matches by index, so
 * the removed one's look is dropped first).
 */
export function withoutSeries(d: ChartData, i: number): ChartData {
  if (seriesOf(d).length <= 1) return d;
  // Deepen 1 (ed2-1): a removed series ends the progress shape, and once one is gone `hasProgressLook` can no longer
  // tell, so the look's label parts (category, " of ") come off before the series does.
  const from = hasProgressLook(d) ? withoutLookLabels(d) : d;
  let at = -1;
  const groups = from.groups.map((g) => ({
    ...g,
    series: g.series.filter(() => {
      at++;
      return at !== i;
    }),
  }));
  const kept = { ...from, groups: groups.filter((g) => g.series.length > 0) };
  return withGrid(kept, removeSeries(gridOf(d), i));
}

// ---- the colours a chart is made in ---------------------------------------------------------------------------

/** The fills ordo gives charts made in `c`, by the ways a chart comes to them: one of each kind, and a pie's kept in another. */
function madeFills(c: ChartColours): ChartData['fills'][] {
  const all = [fillsFor(c), fillsFor(c, FIRST_PALETTE)];
  const pies = all.map(sliceFills);
  return [...all, ...pies, sliceFills(paletteFor(c.ink).map((color) => ({ color })))];
}
const sameFills = (a: ChartData['fills'], b: ChartData['fills']) =>
  a.length === b.length && a.every((f, i) => !f.gradient && sameColour(f.color, b[i]!.color));

/** `d`, without chosen colours, as it would be made in `c`: undefined when its fills are not ones ordo gives. */
function refilled(d: ChartData, c: ChartColours): ChartData['fills'] | undefined {
  const ink = d.texts[0]?.color;
  if (!ink) return undefined;
  const track = sameColour(d.fills[0]?.color ?? ink, { ...ink, a: 0.25 });
  const own = track ? d.fills.slice(1) : d.fills;
  const first = own[0]?.color;
  if (!first) return undefined;
  const was = madeFills({ fill: first, ink });
  const at = was.findIndex((f) => sameFills(own, f));
  if (at < 0) return undefined;
  const pie = at >= 2;
  const fills = pie ? sliceFills(fillsFor(c)) : fillsFor(c);
  return track ? [{ color: { ...c.ink, a: 0.25 } }, ...fills] : fills;
}

/**
 * Chart `d`, made in ordo, in the colours `c` of another theme or background: its words and lines in `c.ink`, and with
 * `fills` the colours ordo gave it in those it would give now. One that someone chose stays, and so do all in a chart whose
 * colours are not ordo's own: only its words and lines change.
 */
export function inColours(d: ChartData, c: ChartColours, fills = true): ChartData {
  const { d: own, chosen } = withoutChosen(d);
  const ink = own.texts[0]?.color;
  if (!ink) return d;
  const next = fills ? refilled(own, c) : undefined;
  const to = (x: Rgba): Rgba => {
    if (sameColour({ ...x, a: 1 }, { ...ink, a: 1 })) return { ...c.ink, a: x.a };
    const at = next ? own.fills.findIndex((f) => sameColour(f.color, x)) : -1;
    return (at >= 0 && next?.[at]?.color) || x;
  };
  let out: ChartData = {
    ...own,
    fills: next ?? own.fills.map((f) => (f.color.a < 1 ? { ...f, color: to(f.color) } : f)),
    lines: own.lines.map((l) => ({ ...l, color: to(l.color) })),
    texts: own.texts.map((t, i) => (i < BASE_TEXTS || sameColour(t.color, ink) ? { ...t, color: c.ink } : t)),
  };
  out = withChosen(out, chosen);
  const g = out.groups[0];
  if (chartKindOf(out) === 'progress')
    out = hasProgressLook(out) ? withProgressLook(out) : g?.series[1]?.labels ? placedLabel(out) : out;
  else out = slicesRead(out);
  return JSON.stringify(out) === JSON.stringify(d) ? d : out;
}
