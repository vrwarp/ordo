/**
 * Charts drawn by ordo (design/27 §15 M9, track K of 0.15.0): a `c:chart` graphic frame read into a `ChartElement`
 * (`readChart`: the chart part's cached values, bounded by `CHART_READ_LIMITS`) and emitted as one
 * `ShapeObject.chart` over the legacy chart-area rect an older build draws (`emitChart`, written only when
 * `EmitOptions.m9Writes` has 'chart').
 *
 * Read only while charts are on (`SlideCtx.charts`: `ParseOptions.charts`, default `CHART_ON`, and the import writes
 * 'chart'); off, every chart frame stays a residual element as in 0.14.0 (LibreOffice's art, or `missing: ['chart']`
 * without LibreOffice). What is read: one chart group of `c:barChart`, `c:pieChart`, `c:doughnutChart` or
 * `c:lineChart` with its series (name, cached categories and values, solid fill or the theme's accents in order,
 * point fills, markers, data labels), the title, the legend, the category and value axes (deleted, min, max,
 * gridlines, number format) and the text sizes and colours (`c:txPr`, the theme's minor font). Anything else is not
 * read and the frame stays residual: 3-D (`c:view3D`, `c:bar3DChart`, ...), other kinds, combos, a secondary or date
 * axis, a series without a cache, an external or missing part, a part that does not parse. Manual layouts and a
 * reversed axis are not honoured (the drawer places the parts by its rules): approx, 'chart:layout', 'chart:axis'.
 * A cache cut at `CHART_READ_LIMITS` (more series, points or cells than read) is approx too, 'chart:cut': what the
 * file holds past the caps is not drawn, and the import says so (review finding correct-K-readChart-silent-truncation).
 *
 * Pure.
 */
import type { ChartData, Rgba, ShapeObject, SlideObject } from '@ordo/domain';
import { CHART_DRAW_COST, chartDrawCost } from '@ordo/domain/chartCost.ts';
import { type ColorCtx, colorIn, readColor } from './color.ts';
import { partOf, type SlideCtx, type Source } from './context.ts';
import { boxOf, type EmitCtx, ordo, writes } from './emit-ctx.ts';
import { lenPx } from './frame.ts';
import type { ChartElement, ElementBase } from './ir.ts';
import { relIdOf } from './opc.ts';
import { child, children, num, path, textOf, type XNode } from './xml.ts';

/** The converter's caps (`CHART_LIMITS` holds more; these keep one chart's work small). */
export const CHART_READ_LIMITS = { series: 32, points: 512, cells: 2_048, label: 255, title: 1_000 } as const;

type Group = ChartData['groups'][number];
type Series = Group['series'][number];
type Labels = NonNullable<Group['labels']>;
type Axis = NonNullable<ChartData['axes']>[number];
type Text = ChartData['texts'][number];

const KINDS: Record<string, Group['kind']> = {
  'c:barChart': 'bar',
  'c:pieChart': 'pie',
  'c:doughnutChart': 'doughnut',
  'c:lineChart': 'line',
};
/** Plot area children that are chart groups or axes ordo does not read: the frame stays residual. */
const OTHER_GROUPS = new Set([
  'c:bar3DChart',
  'c:pie3DChart',
  'c:line3DChart',
  'c:area3DChart',
  'c:surface3DChart',
  'c:surfaceChart',
  'c:areaChart',
  'c:scatterChart',
  'c:radarChart',
  'c:bubbleChart',
  'c:stockChart',
  'c:ofPieChart',
  'c:serAx',
  'c:dateAx',
]);
const POSITIONS = ['bestFit', 'ctr', 'inEnd', 'inBase', 'outEnd', 't', 'b', 'l', 'r'] as const;
const SYMBOLS = [
  'none',
  'circle',
  'square',
  'diamond',
  'triangle',
  'x',
  'star',
  'dash',
  'dot',
  'plus',
] as const;
const ACCENTS = ['accent1', 'accent2', 'accent3', 'accent4', 'accent5', 'accent6'];

const fin = (v: number | undefined, d: number) => (v !== undefined && Number.isFinite(v) ? v : d);
const clamp = (v: number, lo: number, hi: number) => Math.min(hi, Math.max(lo, v));
const val = (n: XNode | undefined) => n?.attrs.val;
const on = (n: XNode | undefined, d = false) => (n ? val(n) !== '0' && val(n) !== 'false' : d);
const scheme = (name: string): XNode => ({
  name: 'a:schemeClr',
  attrs: { val: name },
  children: [],
  text: '',
});

/** A small palette of canonical entries (the index of an equal entry, else a new one; undefined when full). */
class Pal<T> {
  readonly items: T[] = [];
  private readonly keys = new Map<string, number>();
  private readonly max: number;
  constructor(max: number) {
    this.max = max;
  }
  add(v: T): number | undefined {
    const k = JSON.stringify(v);
    const hit = this.keys.get(k);
    if (hit !== undefined) return hit;
    if (this.items.length >= this.max) return undefined;
    this.items.push(v);
    this.keys.set(k, this.items.length - 1);
    return this.items.length - 1;
  }
}

/** A cache's points by index (`c:strCache`, `c:numCache`, the literals), at most `max`. */
function cachePoints(
  cache: XNode | undefined,
  max: number,
): { n: number; at: Map<number, string>; cut: boolean } | undefined {
  if (!cache) return undefined;
  const count = Math.floor(fin(num(val(child(cache, 'c:ptCount'))), 0));
  const n = clamp(count, 0, max);
  // More points than `max` (a count past it, or a point at or past it): the cache is cut, and the read says so.
  let cut = count > max;
  const at = new Map<number, string>();
  let seen = 0;
  let top = 0;
  for (const p of children(cache, 'c:pt')) {
    if (++seen > max * 2) {
      cut = true;
      break;
    }
    const i = num(p.attrs.idx);
    if (i !== undefined && Number.isInteger(i) && i >= max) cut = true;
    if (i === undefined || !Number.isInteger(i) || i < 0 || i >= max) continue;
    at.set(i, textOf(child(p, 'c:v')));
    top = Math.max(top, i + 1);
  }
  return { n: Math.max(n, top), at, cut };
}

/** The cache under a `c:cat`, `c:val` or `c:tx`: a reference's cache, or a literal. */
function cacheOf(n: XNode | undefined): XNode | undefined {
  if (!n) return undefined;
  return (
    path(n, 'c:numRef', 'c:numCache') ??
    path(n, 'c:strRef', 'c:strCache') ??
    path(n, 'c:multiLvlStrRef', 'c:multiLvlStrCache', 'c:lvl') ??
    child(n, 'c:numLit') ??
    child(n, 'c:strLit')
  );
}

interface Read {
  ctx: SlideCtx;
  /** Logical px per point. */
  unit: number;
  fills: Pal<ChartData['fills'][number]>;
  lines: Pal<ChartData['lines'][number]>;
  texts: Pal<Text>;
  fmts: Pal<string>;
  base: Text;
  approx: Set<string>;
  /** A line series' width (pt) when it gives none: its chart style's (N7 d, `chartLineWidthPt`), else 2.25. */
  lineWidthPt: number;
  /** N7 check (`CHART_AXIS_READ_ON`): a value axis's own major unit and crossing are read. */
  axisRead: boolean;
}

/**
 * N7 (d) (`CHART_LINE_STYLE_ON`): the width (pt) PowerPoint gives a line series without its own, by the chart's style
 * (`c:style`, as Office writes it in an `mc:Fallback` beside `c14:style`; absent: style 2): 0.75 pt times 3 for styles
 * 1-8 (the default style 2: 2.25 pt, as before), 5 for 9-24 and 33-48, 7 for 25-32 (the factors of LibreOffice `oox`
 * `objectformatter.cxx` `spLinearSeriesLines`; PowerPoint for the web draws style 18 at 3.75 pt). The base is a fixed
 * 0.75 pt, not the theme's subtle line (`a:lnStyleLst`'s first, 0.5 pt in Office 2013 and later themes): no PowerPoint
 * picture shows the width following the theme (every corpus chart deck's theme has 0.75 pt), and a theme-scaled base
 * would draw the default style 2 at 1.5 pt there, thinner than before. A style outside 1-48 is read as style 2.
 */
export function chartLineWidthPt(space: XNode): number {
  const alt = children(space, 'mc:AlternateContent').map((a) => path(a, 'mc:Fallback', 'c:style'));
  const n = num(val(child(space, 'c:style') ?? alt.find((x) => x !== undefined)));
  const style = n !== undefined && Number.isInteger(n) && n >= 1 && n <= 48 ? n : 2;
  const rel = style <= 8 ? 3 : style <= 24 ? 5 : style <= 32 ? 7 : 5;
  return 0.75 * rel;
}

function fillIx(r: Read, color: Rgba | null | undefined): number | undefined {
  return color && color.a > 0 ? r.fills.add({ color }) : undefined;
}

/** A `c:spPr`'s fill colour (a gradient's first stop); undefined: none given; null: `a:noFill`. */
function spFill(sp: XNode | undefined, color: ColorCtx): Rgba | null | undefined {
  if (!sp) return undefined;
  if (child(sp, 'a:noFill')) return null;
  const solid = child(sp, 'a:solidFill');
  const stop = path(sp, 'a:gradFill', 'a:gsLst', 'a:gs');
  const c = solid ? colorIn(solid, color) : stop ? colorIn(stop, color) : undefined;
  return c ? ordo(c) : undefined;
}

/** A `c:spPr`'s line as a palette index; undefined: none given and no fallback; null: no line. */
function spLine(r: Read, sp: XNode | undefined, fallback?: Rgba, widthPt = 0.75): number | null | undefined {
  const ln = child(sp, 'a:ln');
  if (ln && child(ln, 'a:noFill')) return null;
  const c = ln ? colorIn(child(ln, 'a:solidFill'), r.ctx.color) : undefined;
  const color = c ? ordo(c) : fallback;
  if (!color) return undefined;
  const w = ln?.attrs.w !== undefined ? clamp(fin(num(ln.attrs.w), 9525), 0, 1e7) / 12_700 : widthPt;
  return r.lines.add({ width: clamp(w * r.unit, 0, 1000), color }) ?? undefined;
}

/** The text style of a `c:txPr` or a rich text's first run, over the chart's base style. */
function textStyle(r: Read, txPr: XNode | undefined, over: Partial<Text> = {}): number {
  const def = path(txPr, 'a:p', 'a:pPr', 'a:defRPr') ?? path(txPr, 'a:p', 'a:r', 'a:rPr');
  const t: Text = { ...r.base, ...over };
  if (def) {
    const sz = num(def.attrs.sz);
    if (sz !== undefined && Number.isFinite(sz)) t.fontSizePx = clamp((sz / 100) * r.unit, 1, 1000);
    if (def.attrs.b === '1') t.fontWeight = 700;
    else if (def.attrs.b === '0') t.fontWeight = 400;
    if (def.attrs.i === '1') t.fontStyle = 'italic';
    const c = colorIn(child(def, 'a:solidFill'), r.ctx.color);
    if (c) t.color = ordo(c);
  }
  return r.texts.add(t) ?? 0;
}

function labelsOf(r: Read, n: XNode | undefined): Labels | undefined {
  if (!n || on(child(n, 'c:delete'))) return undefined;
  const show: Labels['show'] = [];
  if (on(child(n, 'c:showVal'))) show.push('value');
  if (on(child(n, 'c:showPercent'))) show.push('percent');
  if (on(child(n, 'c:showCatName'))) show.push('category');
  if (on(child(n, 'c:showSerName'))) show.push('series');
  if (!show.length) return undefined;
  const pos = val(child(n, 'c:dLblPos'));
  const sep = textOf(child(n, 'c:separator')).slice(0, 16);
  const nf = child(n, 'c:numFmt');
  const fmt =
    nf?.attrs.formatCode !== undefined && nf.attrs.sourceLinked !== '1'
      ? r.fmts.add(nf.attrs.formatCode.slice(0, 64))
      : undefined;
  const txPr = child(n, 'c:txPr');
  return {
    show,
    ...(pos && (POSITIONS as readonly string[]).includes(pos) ? { pos: pos as Labels['pos'] } : {}),
    ...(sep ? { sep } : {}),
    ...(fmt !== undefined ? { fmt } : {}),
    ...(txPr ? { text: textStyle(r, txPr) } : {}),
  };
}

/** The default colour of series (or a varied point) `i`: the theme's accents in order, darker past the sixth. */
function accent(r: Read, i: number): Rgba | undefined {
  const c = readColor(scheme(ACCENTS[i % 6]!), r.ctx.color);
  if (!c) return undefined;
  const k = Math.floor(i / 6) % 3;
  const f = k === 0 ? 1 : k === 1 ? 0.6 : 0.8;
  return ordo({ r: c.r * f, g: c.g * f, b: c.b * f, a: c.a });
}

function readSeries(
  r: Read,
  ser: XNode,
  kind: Group['kind'],
  index: number,
  vary: boolean,
  cats: { value: string[] | undefined },
  cells: { n: number },
): Series | undefined {
  const values = cachePoints(cacheOf(child(ser, 'c:val')), CHART_READ_LIMITS.points);
  if (!values?.n) return undefined;
  const count = Math.min(values.n, CHART_READ_LIMITS.cells - cells.n);
  if (count <= 0) return undefined;
  if (values.cut || count < values.n) r.approx.add('chart:cut');
  cells.n += count;
  const vals: (number | null)[] = [];
  for (let i = 0; i < count; i++) {
    const s = values.at.get(i);
    const v = s === undefined || s.trim() === '' ? undefined : Number(s);
    vals.push(v !== undefined && Number.isFinite(v) && Math.abs(v) <= 1e300 ? v : null);
  }
  if (!cats.value) {
    const c = cachePoints(cacheOf(child(ser, 'c:cat')), CHART_READ_LIMITS.points);
    if (c?.cut) r.approx.add('chart:cut');
    if (c?.n) {
      const out: string[] = [];
      for (let i = 0; i < c.n; i++) out.push((c.at.get(i) ?? '').slice(0, CHART_READ_LIMITS.label));
      cats.value = out;
    }
  }
  const name = cachePoints(cacheOf(child(ser, 'c:tx')), 4)?.at.get(0) ?? textOf(path(ser, 'c:tx', 'c:v'));
  const sp = child(ser, 'c:spPr');
  const own = spFill(sp, r.ctx.color);
  const colour = own === null ? undefined : (own ?? accent(r, index));
  const s: Series = { values: vals };
  if (name) s.name = name.slice(0, CHART_READ_LIMITS.label);
  if (kind === 'line') {
    // A line series' colour is its line's (`a:ln`), else the accent; its width its own, else its chart style's (N7 d).
    const ln = spLine(r, sp, accent(r, index), r.lineWidthPt);
    if (ln !== null && ln !== undefined) s.line = ln;
    const m = child(ser, 'c:marker');
    const sym = val(child(m, 'c:symbol'));
    if (sym && (SYMBOLS as readonly string[]).includes(sym)) {
      const fill = fillIx(r, spFill(child(m, 'c:spPr'), r.ctx.color) ?? r.lines.items[s.line ?? -1]?.color);
      s.marker = {
        symbol: sym as (typeof SYMBOLS)[number],
        size: clamp(Math.round(fin(num(val(child(m, 'c:size'))), 5)), 2, 72),
        ...(fill !== undefined ? { fill } : {}),
      };
    }
    if (on(child(ser, 'c:smooth'))) s.smooth = true;
  } else {
    const fill = fillIx(r, colour);
    if (fill !== undefined) s.fill = fill;
    const ln = spLine(r, sp);
    if (ln !== null && ln !== undefined) s.line = ln;
  }
  // Point fills: a varied series' points (a pie's slices) in the accents, and every point's own `c:dPt`.
  const dpts = new Map<number, XNode>();
  for (const d of children(ser, 'c:dPt').slice(0, CHART_READ_LIMITS.points)) {
    const i = num(val(child(d, 'c:idx')));
    if (i !== undefined && Number.isInteger(i) && i >= 0 && i < count) dpts.set(i, d);
  }
  const points: NonNullable<Series['points']> = [];
  if (vary || dpts.size)
    for (let i = 0; i < count; i++) {
      const d = dpts.get(i);
      if (!d && !vary) continue;
      const f = d ? spFill(child(d, 'c:spPr'), r.ctx.color) : undefined;
      const fi = fillIx(r, f === null ? undefined : (f ?? (vary ? accent(r, i) : colour)));
      if (fi !== undefined) points.push([i, { fill: fi }]);
    }
  if (points.length) s.points = points;
  const labels = labelsOf(r, child(ser, 'c:dLbls'));
  if (labels) s.labels = labels;
  const code = textOf(path(child(ser, 'c:val'), 'c:numRef', 'c:numCache', 'c:formatCode')).slice(0, 64);
  if (code && code !== 'General') {
    const fi = r.fmts.add(code);
    if (fi !== undefined) s.fmt = fi;
  }
  return s;
}

function readAxis(r: Read, ax: XNode, kind: Axis['kind']): Axis {
  const scaling = child(ax, 'c:scaling');
  const min = num(val(child(scaling, 'c:min')));
  const max = num(val(child(scaling, 'c:max')));
  const posV = val(child(ax, 'c:axPos'));
  const a: Axis = {
    dim: kind === 'val' ? 'y' : 'x',
    kind,
    pos: posV === 'b' || posV === 't' || posV === 'r' ? posV : 'l',
  };
  if (on(child(ax, 'c:delete'))) a.hidden = true;
  if (min !== undefined && Number.isFinite(min) && Math.abs(min) <= 1e300) a.min = min;
  if (max !== undefined && Number.isFinite(max) && Math.abs(max) <= 1e300) a.max = max;
  if (val(child(scaling, 'c:orientation')) === 'maxMin') {
    a.reverse = true;
    r.approx.add('chart:axis');
  }
  const grid = child(ax, 'c:majorGridlines');
  if (grid) {
    const g = spLine(r, child(grid, 'c:spPr'), { r: 217, g: 217, b: 217, a: 1 });
    if (g !== null && g !== undefined) a.grid = g;
  }
  const line = spLine(r, child(ax, 'c:spPr'));
  if (line !== null && line !== undefined) a.line = line;
  const nf = child(ax, 'c:numFmt');
  if (nf?.attrs.formatCode && nf.attrs.sourceLinked !== '1') {
    const fi = r.fmts.add(nf.attrs.formatCode.slice(0, 64));
    if (fi !== undefined) a.fmt = fi;
  }
  if (val(child(ax, 'c:tickLblPos')) === 'none') a.labels = 'none';
  if (r.axisRead && kind === 'val') {
    // N7 check: PowerPoint's steps (its own unit) and where it crosses the category axis (min or max; autoZero is the
    // default and not written).
    const major = num(val(child(ax, 'c:majorUnit')));
    if (major !== undefined && Number.isFinite(major) && major > 0 && major <= 1e300) a.major = major;
    const crosses = val(child(ax, 'c:crosses'));
    if (crosses === 'min' || crosses === 'max') a.crosses = crosses;
  }
  const txPr = child(ax, 'c:txPr');
  if (txPr) a.text = textStyle(r, txPr);
  return a;
}

/** The chart of a graphic frame, or undefined when ordo does not draw it (the frame stays residual). */
export function readChart(
  ctx: SlideCtx,
  frame: XNode,
  from: Source,
  base: ElementBase,
): ChartElement | undefined {
  if (!ctx.charts) return undefined;
  const rid = relIdOf(path(frame, 'a:graphic', 'a:graphicData', 'c:chart'));
  const source = partOf(ctx, from);
  if (!rid || source === undefined) return undefined;
  const rel = ctx.pkg.rel(source, rid);
  if (!rel || rel.external) return undefined;
  let space: XNode | undefined;
  try {
    space = ctx.pkg.xml(rel.target);
  } catch {
    ctx.log('a chart part that cannot be read is drawn by LibreOffice');
    return undefined;
  }
  if (space?.name !== 'c:chartSpace') return undefined;
  const chart = child(space, 'c:chart');
  const plot = child(chart, 'c:plotArea');
  if (!plot || child(chart, 'c:view3D')) return undefined;
  let groupNode: XNode | undefined;
  let kind: Group['kind'] | undefined;
  const valAxes: XNode[] = [];
  const catAxes: XNode[] = [];
  for (const n of plot.children) {
    if (OTHER_GROUPS.has(n.name)) return undefined;
    const k = KINDS[n.name];
    if (k) {
      if (groupNode) return undefined; // a combo, or a second group on a secondary axis
      groupNode = n;
      kind = k;
    } else if (n.name === 'c:valAx') valAxes.push(n);
    else if (n.name === 'c:catAx') catAxes.push(n);
  }
  if (!groupNode || !kind || valAxes.length > 1 || catAxes.length > 1) return undefined;

  const unit = clamp(lenPx(ctx.frame, 12_700), 0.01, 100);
  const tx1 = readColor(scheme('tx1'), ctx.color);
  const base0: Text = {
    fontFamily: (ctx.theme.minor.latin || 'Calibri').slice(0, 300),
    fontSizePx: clamp(10 * unit, 1, 1000),
    color: ordo(tx1 ?? { r: 0, g: 0, b: 0, a: 1 }),
  };
  const r: Read = {
    ctx,
    unit,
    fills: new Pal(128),
    lines: new Pal(64),
    texts: new Pal(16),
    fmts: new Pal(16),
    base: base0,
    approx: new Set(),
    lineWidthPt: ctx.chartLineStyle ? chartLineWidthPt(space) : 2.25,
    axisRead: ctx.chartAxisRead === true,
  };
  // The chart space's text is the base of every other style ([0]).
  const baseIx = textStyle(r, child(space, 'c:txPr'));
  r.base = r.texts.items[baseIx] ?? base0;

  const isPie = kind === 'pie' || kind === 'doughnut';
  const serNodes = children(groupNode, 'c:ser');
  const vary = on(child(groupNode, 'c:varyColors'), isPie) && (isPie || serNodes.length === 1);
  const cats: { value: string[] | undefined } = { value: undefined };
  const cells = { n: 0 };
  const series: Series[] = [];
  for (const [i, ser] of serNodes.entries()) {
    if (series.length >= CHART_READ_LIMITS.series || cells.n >= CHART_READ_LIMITS.cells) {
      // Series left unread: the chart is drawn without them, and the read says so.
      r.approx.add('chart:cut');
      break;
    }
    const s = readSeries(r, ser, kind, i, vary, cats, cells);
    if (!s) return undefined; // a series without a cache: LibreOffice draws it from its workbook
    series.push(s);
  }
  if (!series.length) return undefined;
  const g: Group = { kind, series };
  if (kind === 'bar') {
    g.dir = val(child(groupNode, 'c:barDir')) === 'bar' ? 'bar' : 'col';
    const grouping = val(child(groupNode, 'c:grouping'));
    g.grouping = grouping === 'stacked' ? 'stacked' : grouping === 'percentStacked' ? 'percent' : 'clustered';
    g.gap = clamp(fin(num(val(child(groupNode, 'c:gapWidth'))), 150), 0, 500);
    const overlap = num(val(child(groupNode, 'c:overlap')));
    if (overlap !== undefined && Number.isFinite(overlap)) g.overlap = clamp(overlap, -100, 100);
  } else if (kind === 'line') {
    const grouping = val(child(groupNode, 'c:grouping'));
    if (grouping === 'stacked' || grouping === 'percentStacked') return undefined;
  } else {
    const first = num(val(child(groupNode, 'c:firstSliceAng')));
    if (first !== undefined && Number.isFinite(first)) g.firstAngle = clamp(first, 0, 360);
    if (kind === 'doughnut') g.hole = clamp(fin(num(val(child(groupNode, 'c:holeSize'))), 50), 10, 90);
  }
  if (vary) g.vary = true;
  const gl = labelsOf(r, child(groupNode, 'c:dLbls'));
  if (gl) g.labels = gl;

  const data: ChartData = { unit, groups: [g], fills: [], lines: [], texts: [] };
  if (cats.value) data.categories = cats.value;
  if (!isPie) {
    const axes: Axis[] = [];
    if (catAxes[0]) axes.push(readAxis(r, catAxes[0], 'cat'));
    if (valAxes[0]) axes.push(readAxis(r, valAxes[0], 'val'));
    if (axes.length) data.axes = axes;
  }
  // The title: its rich text, else (one series, the title not deleted) the series' name, as PowerPoint shows it.
  const title = child(chart, 'c:title');
  if (title) {
    const rich = path(title, 'c:tx', 'c:rich');
    const paras = children(rich, 'a:p')
      .slice(0, 16)
      .map((p) =>
        children(p, 'a:r')
          .slice(0, 64)
          .map((run) => textOf(child(run, 'a:t')))
          .join(''),
      );
    const text = (rich ? paras.join('\n') : series.length === 1 ? (series[0]!.name ?? '') : '').slice(
      0,
      CHART_READ_LIMITS.title,
    );
    if (text.trim()) {
      const style = textStyle(r, rich ?? child(title, 'c:txPr'), {
        fontSizePx: clamp(r.base.fontSizePx * 1.4, 1, 1000),
      });
      data.title = { text, style, ...(on(child(title, 'c:overlay')) ? { overlay: true } : {}) };
    }
    if (path(title, 'c:layout', 'c:manualLayout')) r.approx.add('chart:layout');
  }
  const legend = child(chart, 'c:legend');
  if (legend) {
    const pos = val(child(legend, 'c:legendPos'));
    const txPr = child(legend, 'c:txPr');
    data.legend = {
      pos: pos === 'l' || pos === 't' || pos === 'b' || pos === 'tr' ? pos : 'r',
      text: txPr ? textStyle(r, txPr) : baseIx,
      ...(on(child(legend, 'c:overlay')) ? { overlay: true } : {}),
    };
    if (path(legend, 'c:layout', 'c:manualLayout')) r.approx.add('chart:layout');
  }
  if (path(plot, 'c:layout', 'c:manualLayout')) r.approx.add('chart:layout');
  const spaceSp = child(space, 'c:spPr');
  const areaFill = fillIx(r, spFill(spaceSp, ctx.color));
  const areaLine = spLine(r, spaceSp);
  if (areaFill !== undefined || (areaLine !== null && areaLine !== undefined))
    data.area = {
      ...(areaFill !== undefined ? { fill: areaFill } : {}),
      ...(areaLine !== null && areaLine !== undefined ? { line: areaLine } : {}),
    };
  const plotFill = fillIx(r, spFill(child(plot, 'c:spPr'), ctx.color));
  if (plotFill !== undefined) data.plot = { box: { fill: plotFill } };
  const blanks = val(child(chart, 'c:dispBlanksAs'));
  if (blanks === 'zero' || blanks === 'span') data.blanks = blanks;

  data.fills = r.fills.items;
  data.lines = r.lines.items;
  data.texts = r.texts.items.length ? r.texts.items : [base0];
  if (r.fmts.items.length) data.fmts = r.fmts.items;
  // Review finding K-chart-draw-unbudgeted-on-GO-turn: a chart the drawer would not draw in one turn (past
  // `CHART_DRAW_COST`), or one past what the slide's charts may cost together (`SlideCtx.chartBudget`), stays
  // LibreOffice's picture, one drawImage, as 0.14.0 drew every chart.
  const cost = chartDrawCost(data);
  if (cost > CHART_DRAW_COST || (ctx.chartBudget && cost > ctx.chartBudget.left)) {
    ctx.log('a chart with too much to draw at once is drawn by LibreOffice');
    return undefined;
  }
  if (ctx.chartBudget) ctx.chartBudget.left -= cost;
  const approx = [...r.approx];
  return {
    ...base,
    kind: 'chart',
    data,
    part: rel.target,
    cells: cells.n,
    support: approx.length ? 'approx' : 'native',
    ...(approx.length ? { reasons: approx, approx } : {}),
  };
}

/**
 * A chart element's object: the chart shape over its legacy chart-area rect (what an older build draws: the chart
 * space's own fill when it has one), origin role 'chart', not locked. Nothing without 'chart' in the import's fields
 * (`readChart` reads none then).
 */
export function emitChart(ctx: EmitCtx, e: ChartElement, out: SlideObject[]): void {
  if (!writes(ctx, 'chart')) {
    ctx.log('a chart is not drawn');
    return;
  }
  const area = e.data.area?.fill !== undefined ? e.data.fills[e.data.area.fill]?.color : undefined;
  const o: ShapeObject = {
    id: ctx.newId(),
    type: 'shape',
    box: boxOf(ctx, e.xf),
    shape: 'rect',
    ...(area ? { fill: area } : {}),
    opacity: 1,
    radius: 0,
    origin: {
      src: 'pptx',
      ...(Number.isInteger(e.shapeId) && e.shapeId > 0
        ? { shapeId: Math.min(2_147_483_647, e.shapeId) }
        : {}),
      role: 'chart',
      ...(e.group !== undefined ? { group: Math.min(100_000, Math.max(0, e.group)) } : {}),
    },
    chart: e.data,
  };
  out.push(o);
}
