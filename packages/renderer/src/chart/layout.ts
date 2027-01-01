import type { ChartData } from '@ordo/domain';
import { autoScale, formatValue, niceScale } from './format.ts';
import { layoutPpt, PPT_KINDS } from './ppt.ts';
import { plot3d } from './ppt3d.ts';

/*
 * A chart's layout (track K, `ShapeObject.chart`): the marks a chart draws, in logical px from its box's corner, laid
 * out at draw time from the stored data (design/27 M9: every colour and text style resolved at import or by the
 * editor; the palettes `fills`, `lines`, `texts`, `fmts` are indexed). Pure: the text widths come from `measure`.
 *
 * What it lays out: the title (top), the legend (its side), the plot (what is left), a value axis rounded out to
 * round steps (`niceScale`) with its gridlines and labels, the category labels, and per group: bars (`bar`, columns
 * or horizontal bars; clustered, stacked or percent; gap and overlap as PowerPoint's), lines and areas (`line`,
 * `area`; a blank point breaks the line), pies and doughnuts (`pie`, `doughnut`: the first series, one slice a point,
 * from 12 o'clock plus `firstAngle`, clockwise), and data labels. Manual layouts (`at`) are not honoured: the parts
 * are placed by these rules. With `ppt` (the default build) `ppt.ts` lays the chart out instead, at PowerPoint's own
 * measures. Kinds it does not lay out (scatter, radar, bubble, stock) make the whole chart undrawn
 * (`chartDrawable` false), and so does work past `CHART_DRAW_MAX` points: the shape then draws its legacy rect.
 */

/** Points (series x values) a chart may hold to be drawn: past it, the legacy rect draws (spec-K §2). */
export const CHART_DRAW_MAX = 4_096;
/** Steps of a value axis drawn at most, and characters of a label drawn. */
const LABEL_CHARS = 64;

const DRAWN = new Set(['bar', 'line', 'area', 'pie', 'doughnut']);

export type MarkRole = 'data' | 'grid' | 'axis' | 'key' | 'area' | 'plot';

/** `shade`: how light a filled path is left (a solid's top and side), 1 as its fill. */
export type Mark =
  | { k: 'rect'; role: MarkRole; x: number; y: number; w: number; h: number; fill?: number; line?: number }
  | {
      k: 'path';
      role: MarkRole;
      pts: [number, number][];
      closed: boolean;
      fill?: number;
      line?: number;
      shade?: number;
    }
  | {
      k: 'arc';
      role: MarkRole;
      cx: number;
      cy: number;
      r: number;
      r0: number;
      a0: number;
      a1: number;
      fill?: number;
      line?: number;
    }
  | {
      k: 'text';
      text: string;
      x: number;
      y: number;
      style: number;
      align: 'left' | 'center' | 'right';
      base: 'top' | 'middle' | 'bottom' | 'alphabetic';
      bold?: boolean;
      /** Turned a quarter back round (x, y): an axis title up the side. */
      turn?: boolean;
    };

/** The width (logical px) of `text` in the chart's text style `style`. */
export type Measure = (text: string, style: number) => number;

type Group = ChartData['groups'][number];
type Series = Group['series'][number];

const fin = (v: unknown, d = 0): number => (typeof v === 'number' && Number.isFinite(v) ? v : d);
const clip = (s: string) => (s.length > LABEL_CHARS ? `${s.slice(0, LABEL_CHARS - 1)}…` : s);

/** Whether the chart is one ordo draws (`ppt`: by `ppt.ts`): every group of a drawn kind, at most `CHART_DRAW_MAX` points. */
export function chartDrawable(d: ChartData, ppt = false): boolean {
  if (d.view && !ppt) return false;
  if (!d.groups.length || !d.groups.every((g) => (ppt ? PPT_KINDS : DRAWN).has(g.kind))) return false;
  let points = 0;
  for (const g of d.groups) for (const s of g.series) points += s.values.length;
  return points <= CHART_DRAW_MAX;
}

/** A text style's size (logical px), bounded. */
function sizeOf(d: ChartData, style: number): number {
  return Math.min(400, Math.max(4, fin(d.texts[style]?.fontSizePx, 18)));
}

function styleIx(d: ChartData, i: number | undefined): number {
  return i !== undefined && i >= 0 && i < d.texts.length ? i : 0;
}

const isPie = (g: Group) => g.kind === 'pie' || g.kind === 'doughnut';

/** The fill of point `i` of series `s` (the point's own, else varied by point, else the series'). */
function pointFill(d: ChartData, g: Group, s: Series, si: number, i: number): number | undefined {
  const own = s.points?.find((p) => p[0] === i)?.[1].fill;
  if (own !== undefined) return own;
  // A pie's slices always: what varies is the point, in a second ring too, where a chart of two series varies by series.
  const byPoint = g.series.length === 1 ? g.vary || isPie(g) : g.vary && isPie(g);
  if (byPoint && d.fills.length) return i % d.fills.length;
  return s.fill ?? (d.fills.length ? si % d.fills.length : undefined);
}

/** The labels a series shows (its own, else its group's): what to show and where. */
function labelsOf(g: Group, s: Series) {
  const l = s.labels ?? g.labels;
  return l?.show.length ? l : undefined;
}

function labelText(
  d: ChartData,
  l: NonNullable<ReturnType<typeof labelsOf>>,
  v: number,
  pct: number | undefined,
  cat: string,
  name: string,
  fmt: number | undefined,
): string {
  const code = d.fmts?.[l.fmt ?? fmt ?? -1];
  const parts: string[] = [];
  for (const what of l.show) {
    if (what === 'value') parts.push(formatValue(v, code));
    else if (what === 'percent' && pct !== undefined) parts.push(formatValue(pct, '0%'));
    else if (what === 'category' && cat) parts.push(cat);
    else if (what === 'series' && name) parts.push(name);
  }
  return clip(parts.filter(Boolean).join(l.sep ?? ', '));
}

/**
 * How the layout draws (`ChartHost.look`). `look` (N7, `CHART_LOOK_ON`, injected by the glue: the core imports no
 * switch): the layout as PowerPoint draws it (horizontal bars bottom-up, a reversed category axis honoured and its
 * value axis on the far side, the automatic value axis by `autoScale` with the axis's own major unit and a percent
 * group's range kept beside other groups, a line sample as a line series' legend key). Absent or false: 0.16.0's marks.
 */
export type LayoutOptions = {
  look?: boolean;
  /** `CHART_PPT_ON`: at PowerPoint's own measures (`ppt.ts`), every kind it draws; over `look`. */
  ppt?: boolean;
  /** With `ppt`: ordo's own progress chart, whose label says the amount before the goal (`goalLabelled`). */
  valueFirst?: boolean;
};

/** N7: a line series' legend sample is this many key sizes long. */
const SAMPLE_KEYS = 1.5;
/**
 * N7: the label spacing PowerPoint keeps between value-axis steps, in label heights (`autoScale`'s room): about 1.87
 * up the side of a column chart, 4.9 across under a bar chart, measured on the chart's box (PowerPoint for the web's
 * pictures of edge-cases#52-#56 and #89).
 */
const STEP_LABELS_UP = 1.87;
const STEP_LABELS_ACROSS = 4.9;

/**
 * The marks of `d` in a `w` x `h` box, bottom first; undefined when it is not drawn (`chartDrawable`). Every number is
 * finite, every mark inside the box but labels that the data puts past it.
 */
export function layoutChart(
  d: ChartData,
  w0: number,
  h0: number,
  measure: Measure,
  opts: LayoutOptions = {},
): Mark[] | undefined {
  if (!chartDrawable(d, opts.ppt)) return undefined;
  const look = opts.look === true;
  const W = Math.max(0, Math.min(100_000, fin(w0)));
  const H = Math.max(0, Math.min(100_000, fin(h0)));
  if (opts.ppt) return layoutPpt(d, W, H, measure, plot3d, opts.valueFirst);
  const out: Mark[] = [];
  const m = (text: string, style: number) => Math.max(0, Math.min(100_000, fin(measure(text, style))));
  if (d.area && (d.area.fill !== undefined || d.area.line !== undefined))
    out.push({ k: 'rect', role: 'area', x: 0, y: 0, w: W, h: H, ...d.area });
  const pad = Math.min(W, H) * 0.03;
  let top = pad;
  let bottom = H - pad;
  let left = pad;
  let right = W - pad;

  // Title.
  if (d.title?.text.trim()) {
    const st = styleIx(d, d.title.style);
    const size = sizeOf(d, st);
    out.push({
      k: 'text',
      text: clip(d.title.text.trim()),
      x: W / 2,
      y: top,
      style: st,
      align: 'center',
      base: 'top',
    });
    if (!d.title.overlay) top += size * 1.4;
  }

  // Legend entries: a pie's categories, else the series shown in the legend.
  const groups = d.groups;
  const pieOnly = groups.every(isPie);
  const cats = d.categories ?? [];
  const entries: Entry[] = [];
  if (d.legend) {
    if (pieOnly) {
      const g = groups[0]!;
      const s = g.series[0]!;
      const n = Math.max(cats.length, s.values.length);
      for (let i = 0; i < Math.min(n, 64); i++)
        entries.push({ text: clip(cats[i] ?? String(i + 1)), fill: pointFill(d, g, s, 0, i) });
    } else
      for (const g of groups)
        for (const [si, s] of g.series.entries())
          if (s.legend !== false && entries.length < 64)
            entries.push(
              look && g.kind === 'line'
                ? sampleEntry(d, s, si)
                : {
                    text: clip(s.name ?? `Series ${si + 1}`),
                    ...(g.kind === 'line'
                      ? { line: s.line ?? 0 }
                      : { fill: s.fill ?? (d.fills.length ? si % d.fills.length : undefined) }),
                  },
            );
  }
  if (entries.length && d.legend) {
    const st = styleIx(d, d.legend.text);
    const size = sizeOf(d, st);
    const key = size * 0.8;
    const gap = size * 0.6;
    const keyW = (e: Entry) => (e.sample ? key * SAMPLE_KEYS : key);
    const widths = entries.map((e) => keyW(e) + size * 0.3 + m(e.text, st));
    const side = d.legend.pos === 'r' || d.legend.pos === 'l' || d.legend.pos === 'tr';
    // N7: a side legend lists bottom-up horizontal bars' series top-down, as they stack (PowerPoint, edge-cases#52).
    if (look && side && !pieOnly && barsRunUp(d)) entries.reverse();
    if (look && side && !pieOnly && barsRunUp(d)) widths.reverse();
    if (side) {
      const colW = Math.min((right - left) / 2, Math.max(...widths));
      const lineH = size * 1.4;
      const total = entries.length * lineH;
      const x = d.legend.pos === 'l' ? left : right - colW;
      let y = (top + bottom) / 2 - total / 2;
      for (const e of entries) {
        if (e.sample) pushSample(out, e, x, y + lineH / 2, keyW(e));
        else out.push({ k: 'rect', role: 'key', x, y: y + (lineH - key) / 2, w: key, h: key, ...pick(e) });
        out.push({
          k: 'text',
          text: e.text,
          x: x + keyW(e) + size * 0.3,
          y: y + lineH / 2,
          style: st,
          align: 'left',
          base: 'middle',
        });
        y += lineH;
      }
      if (!d.legend.overlay) {
        if (d.legend.pos === 'l') left += colW + gap;
        else right -= colW + gap;
      }
    } else {
      const total = widths.reduce((a, b) => a + b, 0) + gap * (entries.length - 1);
      let x = Math.max(left, (left + right) / 2 - total / 2);
      const y = d.legend.pos === 't' ? top : bottom - size * 1.2;
      for (const [i, e] of entries.entries()) {
        if (e.sample) pushSample(out, e, x, y + size * 0.6, keyW(e));
        else out.push({ k: 'rect', role: 'key', x, y: y + size * 0.6 - key / 2, w: key, h: key, ...pick(e) });
        out.push({
          k: 'text',
          text: e.text,
          x: x + keyW(e) + size * 0.3,
          y: y + size * 0.6,
          style: st,
          align: 'left',
          base: 'middle',
        });
        x += widths[i]! + gap;
      }
      if (!d.legend.overlay) {
        if (d.legend.pos === 't') top += size * 1.6;
        else bottom -= size * 1.6;
      }
    }
  }

  const plot = { x: left, y: top, w: Math.max(0, right - left), h: Math.max(0, bottom - top) };
  if (d.plot?.box && (d.plot.box.fill !== undefined || d.plot.box.line !== undefined))
    out.push({ k: 'rect', role: 'plot', ...plot, ...d.plot.box });
  if (pieOnly) layoutPie(d, groups[0]!, plot, out);
  else layoutAxes(d, plot, m, out, look ? { w: W, h: H } : undefined);
  return out;
}

/** A legend entry: a key (a filled square, or with `sample` a line sample with its marker) and its text. */
type Entry = {
  text: string;
  fill?: number;
  line?: number;
  sample?: boolean;
  marker?: { size: number; fill?: number; line?: number };
};

/** N7: a line series' legend entry: a line sample in its line, with its marker when it has one. */
function sampleEntry(d: ChartData, s: Series, si: number): Entry {
  const line = s.line ?? (d.lines.length ? si % d.lines.length : undefined);
  const mk = s.marker && s.marker.symbol !== 'none' ? s.marker : undefined;
  return {
    text: clip(s.name ?? `Series ${si + 1}`),
    sample: true,
    ...(line !== undefined ? { line } : {}),
    ...(mk
      ? {
          marker: {
            size: Math.min(40, Math.max(2, mk.size) * d.unit),
            ...pick({ fill: mk.fill ?? s.fill, line: mk.line ?? line }),
          },
        }
      : {}),
  };
}

/** N7: a line sample `w` long from (x, y), its marker at its middle. */
function pushSample(out: Mark[], e: Entry, x: number, y: number, w: number): void {
  if (e.line !== undefined)
    out.push({
      k: 'path',
      role: 'key',
      closed: false,
      line: e.line,
      pts: [
        [x, y],
        [x + w, y],
      ],
    });
  const mk = e.marker;
  if (mk) {
    const cx = x + w / 2;
    out.push({
      k: 'rect',
      role: 'key',
      x: cx - mk.size / 2,
      y: y - mk.size / 2,
      w: mk.size,
      h: mk.size,
      ...pick(mk),
    });
  }
}

/** The category axis (the first not on the secondary set). */
const catAxisOf = (d: ChartData) => d.axes?.find((a) => a.kind !== 'val' && !a.set);

/** N7: whether the chart's bars are horizontal and run bottom-up (the category axis `minMax`, PowerPoint's default). */
function barsRunUp(d: ChartData): boolean {
  return d.groups.some((g) => g.kind === 'bar' && g.dir === 'bar') && catAxisOf(d)?.reverse !== true;
}

function pick(e: { fill?: number; line?: number }): { fill?: number; line?: number } {
  return {
    ...(e.fill !== undefined ? { fill: e.fill } : {}),
    ...(e.line !== undefined ? { line: e.line } : {}),
  };
}

function layoutPie(
  d: ChartData,
  g: Group,
  plot: { x: number; y: number; w: number; h: number },
  out: Mark[],
): void {
  const s = g.series[0];
  if (!s) return;
  const vals = s.values.map((v) => Math.max(0, fin(v)));
  const sum = vals.reduce((a, b) => a + b, 0);
  const l = labelsOf(g, s);
  const outside = l && (l.pos === 'outEnd' || l.pos === 'bestFit');
  const r = Math.max(0, (Math.min(plot.w, plot.h) / 2) * (outside ? 0.78 : 0.95));
  const cx = plot.x + plot.w / 2;
  const cy = plot.y + plot.h / 2;
  const r0 = g.kind === 'doughnut' ? (r * Math.min(90, Math.max(10, fin(g.hole, 50)))) / 100 : 0;
  if (!(sum > 0) || !(r > 0)) return;
  let a = -Math.PI / 2 + (fin(g.firstAngle) * Math.PI) / 180;
  const cats = d.categories ?? [];
  const labels: Mark[] = [];
  for (const [i, v] of vals.entries()) {
    if (!(v > 0)) continue;
    const span = (v / sum) * Math.PI * 2;
    const fill = pointFill(d, g, s, 0, i);
    out.push({ k: 'arc', role: 'data', cx, cy, r, r0, a0: a, a1: a + span, ...pick({ fill, line: s.line }) });
    if (l) {
      const mid = a + span / 2;
      const at = outside ? r * 1.12 : r0 ? (r + r0) / 2 : r * 0.62;
      const text = labelText(d, l, v, v / sum, cats[i] ?? '', s.name ?? '', s.fmt);
      const x = cx + Math.cos(mid) * at;
      const y = cy + Math.sin(mid) * at;
      if (text)
        labels.push({
          k: 'text',
          text,
          x,
          y,
          style: styleIx(d, l.text),
          align: outside ? (Math.cos(mid) >= 0 ? 'left' : 'right') : 'center',
          base: 'middle',
        });
    }
    a += span;
  }
  out.push(...labels);
}

type Axis = NonNullable<ChartData['axes']>[number];

function layoutAxes(
  d: ChartData,
  plot0: { x: number; y: number; w: number; h: number },
  m: Measure,
  out: Mark[],
  /** N7 (`LayoutOptions.look`): the chart's box, when laid out as PowerPoint does; absent: 0.16.0's layout. */
  look?: { w: number; h: number },
): void {
  const groups = d.groups.filter((g) => !isPie(g));
  const horizontal = groups.some((g) => g.kind === 'bar' && g.dir === 'bar');
  const cats = d.categories ?? [];
  const n = Math.max(1, cats.length, ...groups.flatMap((g) => g.series.map((s) => s.values.length)));
  const valAxis: Axis | undefined = d.axes?.find((a) => a.kind === 'val' && !a.set);
  const catAxis: Axis | undefined = catAxisOf(d);

  // The value range: stacked groups sum per category (positives up, negatives down); percent groups are 0..100.
  let lo = 0;
  let hi = 0;
  const percent = groups.some((g) => g.grouping === 'percent');
  // N7: beside other groups, the percent groups' range is kept apart (covered by the axis without headroom).
  const mixed = look !== undefined && percent && groups.some((g) => g.grouping !== 'percent');
  let pLo = 0;
  let pHi = 0;
  for (const g of groups) {
    if (g.grouping === 'stacked' || g.grouping === 'percent') {
      for (let i = 0; i < n; i++) {
        let pos = 0;
        let neg = 0;
        let tot = 0;
        for (const s of g.series) {
          const v = fin(s.values[i]);
          if (v >= 0) pos += v;
          else neg += v;
          tot += Math.abs(v);
        }
        if (g.grouping === 'percent') {
          if (tot > 0) {
            pos = (pos / tot) * 100;
            neg = (neg / tot) * 100;
          }
        }
        if (mixed && g.grouping === 'percent') {
          pHi = Math.max(pHi, pos);
          pLo = Math.min(pLo, neg);
          continue;
        }
        hi = Math.max(hi, pos);
        lo = Math.min(lo, neg);
      }
    } else
      for (const s of g.series)
        for (const v of s.values) {
          const x = fin(v);
          hi = Math.max(hi, x);
          lo = Math.min(lo, x);
        }
  }
  const scale = look
    ? autoScale(lo, hi, {
        fixedMin: valAxis?.min,
        fixedMax: valAxis?.max,
        // The room the axis has: its box side over PowerPoint's spacing of its labels (N7).
        maxSteps: horizontal
          ? look.w / (sizeOf(d, styleIx(d, valAxis?.text)) * STEP_LABELS_ACROSS)
          : look.h / (sizeOf(d, styleIx(d, valAxis?.text)) * STEP_LABELS_UP),
        percent: groups.every((g) => g.grouping === 'percent'),
        // A percent group's shares beside other groups: 0..100 (-100) covered as it is.
        unpadded: mixed ? [pLo < 0 ? -100 : 0, pHi > 0 ? 100 : 0] : undefined,
        major: valAxis?.major,
      })
    : niceScale(lo, hi, valAxis?.min, valAxis?.max);
  const valFmt = d.fmts?.[valAxis?.fmt ?? groups[0]?.series[0]?.fmt ?? -1] ?? (percent ? '0"%"' : undefined);
  const ticks: number[] = [];
  for (let t = scale.min, i = 0; t <= scale.max + scale.step * 1e-9 && i <= 13; t += scale.step, i++)
    ticks.push(t);

  // Room for the axis labels.
  const vStyle = styleIx(d, valAxis?.text);
  const cStyle = styleIx(d, catAxis?.text);
  const vSize = sizeOf(d, vStyle);
  const cSize = sizeOf(d, cStyle);
  const showVal = !valAxis?.hidden && (valAxis?.labels ?? 'nextTo') !== 'none';
  const showCat = !catAxis?.hidden && (catAxis?.labels ?? 'nextTo') !== 'none';
  const valLabels = showVal ? ticks.map((t) => formatValue(t, valFmt)) : [];
  const catLabels = showCat ? Array.from({ length: n }, (_, i) => clip(cats[i] ?? '')) : [];
  const plot = { ...plot0 };
  // N7: the value axis crosses at the first category (autoZero), so a reversed category axis takes it to the far side:
  // above horizontal bars, right of columns (PowerPoint); crossing at the maximum category keeps it near.
  const valFar = look !== undefined && catAxis?.reverse === true && valAxis?.crosses !== 'max';
  if (!horizontal) {
    if (showVal) {
      const w = Math.min(plot.w / 3, Math.max(0, ...valLabels.map((t) => m(t, vStyle))) + vSize * 0.5);
      if (!valFar) plot.x += w;
      plot.w -= w;
    }
    if (showCat && catLabels.some(Boolean)) plot.h -= cSize * 1.4;
  } else {
    if (showCat && catLabels.some(Boolean)) {
      const w = Math.min(plot.w / 3, Math.max(0, ...catLabels.map((t) => m(t, cStyle))) + cSize * 0.5);
      plot.x += w;
      plot.w -= w;
    }
    if (showVal) {
      if (valFar) plot.y += vSize * 1.4;
      plot.h -= vSize * 1.4;
    }
  }
  plot.w = Math.max(0, plot.w);
  plot.h = Math.max(0, plot.h);
  const span = scale.max - scale.min;
  /** A value's position along the value axis (px from the plot's corner, y down for columns). */
  const vpos = (v: number) => {
    const f = (Math.min(scale.max, Math.max(scale.min, v)) - scale.min) / span;
    return horizontal ? plot.x + f * plot.w : plot.y + plot.h - f * plot.h;
  };
  const band = (horizontal ? plot.h : plot.w) / n;
  // N7: PowerPoint runs horizontal bars bottom-up (`minMax`) and a reversed category axis (`maxMin`) the other way.
  const flip = look !== undefined && (horizontal ? catAxis?.reverse !== true : catAxis?.reverse === true);
  /** The start of category i's band along the category axis. */
  const cpos = (i0: number) => {
    const i = flip ? n - 1 - i0 : i0;
    return horizontal ? plot.y + i * band : plot.x + i * band;
  };

  // Gridlines and value labels.
  if (valAxis?.grid !== undefined)
    for (const t of ticks) {
      const p = vpos(t);
      out.push({
        k: 'path',
        role: 'grid',
        closed: false,
        line: valAxis.grid,
        pts: horizontal
          ? [
              [p, plot.y],
              [p, plot.y + plot.h],
            ]
          : [
              [plot.x, p],
              [plot.x + plot.w, p],
            ],
      });
    }
  if (showVal)
    for (const [i, t] of ticks.entries()) {
      const p = vpos(t);
      out.push(
        horizontal
          ? valFar
            ? {
                k: 'text',
                text: valLabels[i]!,
                x: p,
                y: plot.y - vSize * 0.2,
                style: vStyle,
                align: 'center',
                base: 'bottom',
              }
            : {
                k: 'text',
                text: valLabels[i]!,
                x: p,
                y: plot.y + plot.h + vSize * 0.2,
                style: vStyle,
                align: 'center',
                base: 'top',
              }
          : valFar
            ? {
                k: 'text',
                text: valLabels[i]!,
                x: plot.x + plot.w + vSize * 0.3,
                y: p,
                style: vStyle,
                align: 'left',
                base: 'middle',
              }
            : {
                k: 'text',
                text: valLabels[i]!,
                x: plot.x - vSize * 0.3,
                y: p,
                style: vStyle,
                align: 'right',
                base: 'middle',
              },
      );
    }
  if (catAxis?.line !== undefined && !catAxis.hidden) {
    const z = vpos(Math.max(scale.min, Math.min(scale.max, 0)));
    out.push({
      k: 'path',
      role: 'axis',
      closed: false,
      line: catAxis.line,
      pts: horizontal
        ? [
            [z, plot.y],
            [z, plot.y + plot.h],
          ]
        : [
            [plot.x, z],
            [plot.x + plot.w, z],
          ],
    });
  }
  if (showCat)
    for (const [i, t] of catLabels.entries()) {
      if (!t) continue;
      const c = cpos(i) + band / 2;
      out.push(
        horizontal
          ? {
              k: 'text',
              text: t,
              x: plot.x - cSize * 0.3,
              y: c,
              style: cStyle,
              align: 'right',
              base: 'middle',
            }
          : {
              k: 'text',
              text: t,
              x: c,
              y: plot.y + plot.h + cSize * 0.2,
              style: cStyle,
              align: 'center',
              base: 'top',
            },
      );
    }

  const labels: Mark[] = [];
  const zero = vpos(Math.max(scale.min, Math.min(scale.max, 0)));
  // Bars first (all bar groups share the band), then areas and lines on top.
  const ordered = [
    ...groups.filter((g) => g.kind === 'bar'),
    ...groups.filter((g) => g.kind === 'area'),
    ...groups.filter((g) => g.kind === 'line'),
  ];
  for (const g of ordered) {
    if (g.kind === 'bar') {
      const stacked = g.grouping === 'stacked' || g.grouping === 'percent';
      const k = g.series.length;
      const gap = Math.min(5, Math.max(0, fin(g.gap, 150) / 100));
      const overlap = stacked ? 1 : Math.min(1, Math.max(-1, fin(g.overlap) / 100));
      const slots = stacked ? 1 : k - (k - 1) * overlap;
      const barW = band / Math.max(0.01, slots + gap);
      const step = barW * (1 - overlap);
      // Series by series (a later series is drawn over an earlier one), stacked per category.
      const posAt = new Array<number>(n).fill(0);
      const negAt = new Array<number>(n).fill(0);
      const totAt = new Array<number>(n).fill(0);
      if (g.grouping === 'percent')
        for (const s of g.series) for (let i = 0; i < n; i++) totAt[i]! += Math.abs(fin(s.values[i]));
      for (const [si, s] of g.series.entries()) {
        for (let i = 0; i < n; i++) {
          const tot = totAt[i]!;
          const raw = s.values[i];
          if (raw === null || raw === undefined || !Number.isFinite(raw)) continue;
          const v = g.grouping === 'percent' ? (tot > 0 ? (raw / tot) * 100 : 0) : raw;
          let a: number;
          let b: number;
          if (stacked) {
            if (v >= 0) {
              a = vpos(posAt[i]!);
              posAt[i]! += v;
              b = vpos(posAt[i]!);
            } else {
              a = vpos(negAt[i]!);
              negAt[i]! += v;
              b = vpos(negAt[i]!);
            }
          } else {
            a = zero;
            b = vpos(v);
          }
          // N7: flipped, the first series is the one at the band's far end (lowest of a bottom-up bar group). One slot a
          // band (stacked, or overlap 100 as the progress bar) is centred either way: placed as before, to the bit.
          const c0 =
            flip && !stacked && step !== 0
              ? cpos(i) + band - (gap * barW) / 2 - si * step - barW
              : cpos(i) + (gap * barW) / 2 + (stacked ? 0 : si * step);
          const fill = pointFill(d, g, s, si, i);
          const own = s.points?.find((p) => p[0] === i)?.[1].line ?? s.line;
          const r = horizontal
            ? { x: Math.min(a, b), y: c0, w: Math.abs(b - a), h: barW }
            : { x: c0, y: Math.min(a, b), w: barW, h: Math.abs(b - a) };
          out.push({ k: 'rect', role: 'data', ...r, ...pick({ fill, line: own }) });
          const l = labelsOf(g, s);
          if (l) {
            const text = labelText(
              d,
              l,
              raw,
              tot > 0 ? Math.abs(raw) / tot : undefined,
              cats[i] ?? '',
              s.name ?? '',
              s.fmt,
            );
            const st = styleIx(d, l.text);
            const sz = sizeOf(d, st);
            const where = l.pos ?? (stacked ? 'ctr' : 'outEnd');
            const up = horizontal ? b >= a : b <= a;
            // The label's place along the value axis, and its anchor.
            const endOut = horizontal ? b + (up ? sz * 0.3 : -sz * 0.3) : b + (up ? -sz * 0.2 : sz * 0.2);
            const endIn = horizontal ? b + (up ? -sz * 0.3 : sz * 0.3) : b + (up ? sz * 0.2 : -sz * 0.2);
            const inBase = a + (b - endIn);
            const at =
              where === 'ctr'
                ? (a + b) / 2
                : where === 'inEnd'
                  ? endIn
                  : where === 'inBase'
                    ? inBase
                    : endOut;
            const mid = c0 + barW / 2;
            if (text)
              labels.push(
                horizontal
                  ? {
                      k: 'text',
                      text,
                      x: at,
                      y: mid,
                      style: st,
                      base: 'middle',
                      align:
                        where === 'ctr'
                          ? 'center'
                          : (where === 'outEnd' || where === 'inBase') === up
                            ? 'left'
                            : 'right',
                    }
                  : {
                      k: 'text',
                      text,
                      x: mid,
                      y: at,
                      style: st,
                      align: 'center',
                      base:
                        where === 'ctr'
                          ? 'middle'
                          : (where === 'outEnd' || where === 'inBase') === up
                            ? 'bottom'
                            : 'top',
                    },
              );
          }
        }
      }
      continue;
    }
    // Lines and areas: a point at each band's centre; a blank point breaks the line (spans it with `blanks` 'span').
    for (const [si, s] of g.series.entries()) {
      const pieces: [number, number][][] = [[]];
      for (let i = 0; i < n; i++) {
        const raw = s.values[i];
        const ok = raw !== null && raw !== undefined && Number.isFinite(raw);
        const v = ok ? (raw as number) : d.blanks === 'zero' ? 0 : undefined;
        if (v === undefined) {
          if (d.blanks !== 'span' && pieces[pieces.length - 1]!.length) pieces.push([]);
          continue;
        }
        const c = cpos(i) + band / 2;
        const p = vpos(v);
        pieces[pieces.length - 1]!.push(horizontal ? [p, c] : [c, p]);
        const l = labelsOf(g, s);
        if (l && ok) {
          const text = labelText(d, l, v, undefined, cats[i] ?? '', s.name ?? '', s.fmt);
          const st = styleIx(d, l.text);
          if (text)
            labels.push({
              k: 'text',
              text,
              x: horizontal ? p : c,
              y: horizontal ? c : p - sizeOf(d, st) * 0.4,
              style: st,
              align: 'center',
              base: 'bottom',
            });
        }
      }
      const line = s.line ?? (d.lines.length ? si % d.lines.length : undefined);
      for (const pts of pieces) {
        if (!pts.length) continue;
        if (g.kind === 'area') {
          if (pts.length < 2) continue;
          const first = pts[0]!;
          const last = pts[pts.length - 1]!;
          const base: [number, number][] = horizontal
            ? [
                [zero, last[1]],
                [zero, first[1]],
              ]
            : [
                [last[0], zero],
                [first[0], zero],
              ];
          out.push({
            k: 'path',
            role: 'data',
            closed: true,
            pts: [...pts, ...base],
            ...pick({ fill: pointFill(d, g, s, si, -1), line: s.line }),
          });
        } else if (pts.length >= 2)
          out.push({ k: 'path', role: 'data', closed: false, pts, ...pick({ line }) });
        const marker = s.marker;
        if (g.kind === 'line' && marker && marker.symbol !== 'none') {
          const size = Math.min(40, Math.max(2, marker.size) * d.unit);
          for (const [x, y] of pts)
            out.push({
              k: 'rect',
              role: 'data',
              x: x - size / 2,
              y: y - size / 2,
              w: size,
              h: size,
              ...pick({ fill: marker.fill ?? s.fill, line: marker.line ?? line }),
            });
        }
      }
    }
  }
  out.push(...labels);
}
