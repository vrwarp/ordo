/**
 * Charts drawn by ordo (design/27 §15 M9, track K of 0.15.0): a `c:chart` graphic frame read into a `ChartElement`
 * (`readChart`: the chart part's cached values, bounded by `CHART_READ_LIMITS`) and emitted as one
 * `ShapeObject.chart` over the legacy chart-area rect an older build draws (`emitChart`, written only when
 * `EmitOptions.m9Writes` has 'chart').
 *
 * Read only while charts are on (`SlideCtx.charts`: `ParseOptions.charts`, default `CHART_ON`, and the import writes
 * 'chart'); off, every chart frame stays a residual element as in 0.14.0 (LibreOffice's art, or `missing: ['chart']`
 * without LibreOffice). What is read with `ParseOptions.chartPpt` (default `CHART_PPT_ON`): bars, lines, areas,
 * pies, doughnuts, scatters, bubbles and radars, stacked or not, bars with lines or areas on one pair of axes, and
 * bars, lines, areas and pies in three dimensions (`c:view3D`), with what the chart's style gives each part that sets
 * nothing of its own (`styleLook`), dates on their own days (`daysOf`) and layouts given from the edges. Not read, the
 * frame stays residual: surface, stock and pie-of-pie charts, cylinders, cones and pyramids, a secondary axis, a
 * series without a cache, an external or missing part, a part that does not parse. With it off: one group of bars,
 * lines, a pie or a doughnut, flat, and a manual layout or reversed axis is approx ('chart:layout', 'chart:axis').
 * A cache cut at `CHART_READ_LIMITS` (more series, points or cells than read) is approx too, 'chart:cut': what the
 * file holds past the caps is not drawn, and the import says so (review finding correct-K-readChart-silent-truncation).
 *
 * Pure.
 */
import type { ChartData, Rgba, ShapeObject, SlideObject } from '@ordo/domain';
import { CHART_DRAW_COST, chartDrawCost } from '@ordo/domain/chartCost.ts';
import { type ColorCtx, colorIn, fillOf, readColor, readFill, withPhClr } from './color.ts';
import { partOf, type SlideCtx, type Source } from './context.ts';
import { boxOf, type EmitCtx, ordo, writes } from './emit-ctx.ts';
import { lenPx } from './frame.ts';
import { gradientOf } from './geom.ts';
import type { ChartElement, ElementBase, Fill } from './ir.ts';
import { relIdOf } from './opc.ts';
import { readShadow } from './text.ts';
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
/** The kinds read too with `SlideCtx.chartPpt`. */
const PPT_KINDS: Record<string, Group['kind']> = {
  'c:areaChart': 'area',
  'c:scatterChart': 'scatter',
  'c:radarChart': 'radar',
  'c:bubbleChart': 'bubble',
};
/** The kinds with a third dimension read too with `SlideCtx.chartPpt`. */
const DEEP_KINDS: Record<string, Group['kind']> = {
  'c:bar3DChart': 'bar',
  'c:area3DChart': 'area',
  'c:line3DChart': 'line',
  'c:pie3DChart': 'pie',
};
/** `CHART_LIMITS.days` and `dayTicks`. */
const DATE_SPAN = 4_000;
const DATE_TICKS = 128;
const DAY = 86_400_000;
const EPOCH = Date.UTC(1899, 11, 30);
/** The markers PowerPoint gives series in turn. */
const AUTO_SYMBOLS = ['diamond', 'square', 'triangle', 'x', 'star', 'circle', 'plus', 'dot', 'dash'] as const;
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
/** The kinds that may share one pair of axes. */
const COMBINED: ReadonlySet<string> = new Set(['bar', 'line', 'area']);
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
  date1904?: boolean;
  /** The chart's width, logical px. */
  width: number;
  /** A line series' width (pt) when it gives none: its chart style's (N7 d, `chartLineWidthPt`), else 2.25. */
  lineWidthPt: number;
  /** `SlideCtx.chartPpt`: the chart's style (1-48), and what it gives parts that set nothing; absent: as before. */
  ppt?: {
    style: number;
    /** Series coloured in shades of one accent (1-6), or of the text colour (0); absent: an accent each. */
    fade?: number;
    series: number;
    /** The theme's fill a filled series takes (1 subtle, 3 intense). */
    fillIdx: number;
    markerPt: number;
    /** Axis lines and gridlines. */
    axis: Rgba;
  };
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

/** The chart's style number, 1-48 (2, the default, for none or one outside). */
function styleOf(space: XNode): number {
  const alt = children(space, 'mc:AlternateContent').map((a) => path(a, 'mc:Fallback', 'c:style'));
  const n = num(val(child(space, 'c:style') ?? alt.find((x) => x !== undefined)));
  return n !== undefined && Number.isInteger(n) && n >= 1 && n <= 48 ? n : 2;
}

/**
 * What a chart's style gives the parts that set nothing (ECMA-376 part 1, 21.2.2.227; the sizes measured on PowerPoint
 * for the web's pictures of styles 2 and 18): one of eight colour schemes, and by the band of eight the theme's subtle
 * or intense fill, its effect and the marker's size.
 */
function styleLook(ctx: SlideCtx, space: XNode, series: number): NonNullable<Read['ppt']> {
  const style = styleOf(space);
  const band = Math.floor((style - 1) / 8);
  const colour = ((style - 1) % 8) + 1;
  // The text colour a little over half way to white: #868686 on black, as PowerPoint's pictures have it.
  const text = readColor(scheme('tx1'), ctx.color) ?? { r: 0, g: 0, b: 0, a: 1 };
  const lift = (v: number) => Math.round(v + (255 - v) * (134 / 255));
  return {
    style,
    ...(colour === 1 ? { fade: 0 } : colour > 2 ? { fade: colour - 2 } : {}),
    series,
    fillIdx: band === 2 || band === 3 || band === 5 ? 3 : 1,
    markerPt: [5, 7, 9, 11, 7, 9][band]!,
    axis: ordo({ r: lift(text.r), g: lift(text.g), b: lift(text.b), a: 1 }),
  };
}

/** The effect (the theme's style matrix) of a chart style's filled marks: none for the plain bands. */
const effectIdx = (style: number) => [0, 1, 2, 3, 0, 3][Math.floor((style - 1) / 8)]!;

/** The shadow a chart style draws its filled marks with, or undefined. */
function styleShadow(ctx: SlideCtx, style: number): ChartData['effect'] {
  const e = ctx.theme.effects[effectIdx(style) - 1];
  const sh = readShadow(path(e, 'a:effectLst', 'a:outerShdw'), ctx.color);
  if (!sh || !(sh.color.a > 0)) return undefined;
  const at = (sh.dir * Math.PI) / 180;
  const dist = clamp(lenPx(ctx.frame, sh.dist), 0, 1000);
  return {
    dx: Math.round(Math.cos(at) * dist * 100) / 100,
    dy: Math.round(Math.sin(at) * dist * 100) / 100,
    blur: Math.round(clamp(lenPx(ctx.frame, sh.blur), 0, 1000) * 100) / 100,
    color: ordo(sh.color),
  };
}

const tinted = (name: string, how: string, v: number): XNode => ({
  ...scheme(name),
  children: [{ name: how, attrs: { val: String(v) }, children: [], text: '' }],
});

/** A palette fill of what a fill element gives (a gradient whole); undefined: nothing drawn. */
function addFill(r: Read, f: Fill | undefined): number | undefined {
  if (!f || f.kind === 'none') return undefined;
  if (f.kind === 'gradient') {
    const gradient = gradientOf(f, 0, r.ctx.log);
    const first = f.stops[0]?.color;
    if (gradient && first) return r.fills.add({ color: ordo(first), gradient });
  }
  const c =
    f.kind === 'solid'
      ? f.color
      : f.kind === 'pattern'
        ? f.fg
        : f.kind === 'gradient'
          ? f.stops[0]?.color
          : undefined;
  return fillIx(r, c ? ordo(c) : undefined);
}

/** The fill of a filled series, point or marker of colour `c` without its own: the theme's, as its style says. */
function styleFillIx(r: Read, c: Rgba | undefined): number | undefined {
  const el = c && r.ppt ? r.ctx.theme.fills[r.ppt.fillIdx - 1] : undefined;
  return c && el ? (addFill(r, fillOf(el, withPhClr(r.ctx.color, c))) ?? fillIx(r, c)) : fillIx(r, c);
}

/** A bubble drawn as a ball (`c:bubble3D`): light from above left over the colour, dark at its rim. */
function ballFill(r: Read, c: Rgba | undefined): number | undefined {
  if (!c) return undefined;
  const mix = (to: number, k: number): Rgba => ({
    r: Math.round(c.r + (to - c.r) * k),
    g: Math.round(c.g + (to - c.g) * k),
    b: Math.round(c.b + (to - c.b) * k),
    a: c.a,
  });
  return r.fills.add({
    color: c,
    gradient: {
      kind: 'radial',
      center: { x: 0.42, y: 0.32 },
      stops: [
        { at: 0, color: mix(255, 0.45) },
        { at: 0.14, color: mix(255, 0.12) },
        { at: 0.35, color: mix(0, 0.12) },
        { at: 0.6, color: mix(0, 0.42) },
        { at: 0.85, color: mix(0, 0.8) },
        { at: 1, color: mix(0, 0.65) },
      ],
    },
  });
}

/** The own fill of a `c:spPr` as a palette index; undefined: none given; null: no fill. */
function ownFill(r: Read, sp: XNode | undefined): number | null | undefined {
  if (!r.ppt) {
    const c = spFill(sp, r.ctx.color);
    return c === undefined || c === null ? c : fillIx(r, c);
  }
  const f = readFill(sp, r.ctx.color);
  if (!f) return undefined;
  return f.kind === 'none' ? null : (addFill(r, f) ?? null);
}

const DATE_CODE = /[dmy]/i;
const MONTHS = 'January February March April May June July August September October November December'.split(
  ' ',
);
const DAYS = 'Sunday Monday Tuesday Wednesday Thursday Friday Saturday'.split(' ');

/** A spreadsheet's day number written by a date format code; undefined when the code is not a date's. */
export function dateText(v: string, code: string, date1904 = false): string | undefined {
  const n = Number(v);
  const plain = code.split(';')[0]!.replace(/\[[^\]]*\]/g, '');
  const bare = plain.replace(/"[^"]*"/g, '').replace(/\\./g, '');
  if (!v.trim() || !Number.isFinite(n) || n < 0 || n > 2_958_465) return undefined;
  if (!DATE_CODE.test(bare) || /[0#?hs]/i.test(bare)) return undefined;
  const t = new Date(Date.UTC(1899, 11, 30) + (Math.floor(n) + (date1904 ? 1462 : 0)) * 86_400_000);
  const y = t.getUTCFullYear();
  const m = t.getUTCMonth();
  const d = t.getUTCDate();
  return plain.replace(/"([^"]*)"|\\(.)|(y+|m+|d+)/gi, (_, q?: string, esc?: string, tok?: string) => {
    if (tok === undefined) return q ?? esc ?? '';
    const k = tok.length;
    const two = (x: number) => String(x).padStart(2, '0');
    if (/^y/i.test(tok)) return k > 2 ? String(y) : two(y % 100);
    if (/^m/i.test(tok))
      return k > 4
        ? MONTHS[m]![0]!
        : k === 4
          ? MONTHS[m]!
          : k === 3
            ? MONTHS[m]!.slice(0, 3)
            : k === 2
              ? two(m + 1)
              : String(m + 1);
    const day = DAYS[t.getUTCDay()]!;
    return k > 3 ? day : k === 3 ? day.slice(0, 3) : k === 2 ? two(d) : String(d);
  });
}

/** Whether a 3-D group's marks are plain boxes (cylinders, cones and pyramids stay LibreOffice's). */
function solidShapes(node: XNode): boolean {
  const box = (n: XNode) => {
    const s = val(child(n, 'c:shape'));
    return s === undefined || s === 'box';
  };
  return box(node) && children(node, 'c:ser').every(box);
}

/** A 3-D chart's camera (`c:view3D`), with PowerPoint's defaults for what it leaves out. */
function viewOf(n: XNode | undefined, kind: Group['kind']): NonNullable<ChartData['view']> {
  const v = (k: string, lo: number, hi: number) => {
    const f = num(val(child(n, k)));
    return f !== undefined && Number.isFinite(f) ? clamp(f, lo, hi) : undefined;
  };
  const height = v('c:hPercent', 5, 500);
  const depth = v('c:depthPercent', 20, 2000);
  const right = on(child(n, 'c:rAngAx'));
  return {
    rotX: v('c:rotX', -90, 90) ?? (kind === 'pie' ? 30 : 15),
    rotY: v('c:rotY', 0, 360) ?? (kind === 'pie' ? 0 : 20),
    ...(right ? { right } : { persp: v('c:perspective', 0, 240) ?? 30 }),
    ...(depth !== undefined ? { depth } : {}),
    ...(height !== undefined ? { height } : {}),
  };
}

/** A date axis's steps PowerPoint may take, in days, months and years: [unit, how many]. */
const DATE_STEPS: [unit: 'd' | 'm' | 'y', n: number][] = [
  ['d', 1],
  ['d', 2],
  ['d', 7],
  ['d', 14],
  ['m', 1],
  ['m', 2],
  ['m', 3],
  ['m', 6],
  ['y', 1],
  ['y', 2],
  ['y', 5],
  ['y', 10],
];

/**
 * Each category's day from the first, and the days with a tick and a label: every `c:majorUnit`, else the first step
 * whose labels fit. Null when they are not days in order, or span more than ordo places.
 */
function daysOf(
  r: Read,
  ax: XNode,
  cats: { value: string[] | undefined; raw?: string[] },
  s: Series,
): Pick<Axis, 'days' | 'dayTicks'> | null {
  const raw = (cats.raw ?? []).slice(0, Math.max(1, s.values.length));
  const at = raw.map((v) => (v.trim() ? Math.floor(Number(v)) : Number.NaN));
  const base = val(child(ax, 'c:baseTimeUnit')) ?? 'days';
  if (
    !at.length ||
    base !== 'days' ||
    at.some((v, i) => !Number.isFinite(v) || v < 0 || (i > 0 && v < at[i - 1]!))
  )
    return null;
  const first = at[0]!;
  const span = at[at.length - 1]! - first;
  if (span < 1 || span > DATE_SPAN || first > 2_900_000) return null;
  const code = child(ax, 'c:numFmt')?.attrs.formatCode ?? 'm/d/yy';
  const label = (day: number) =>
    dateText(String(first + day), code.slice(0, 64), r.date1904) ??
    cats.value?.[at.indexOf(first + day)] ??
    '';
  const stepped = (unit: 'd' | 'm' | 'y', n: number): number[] => {
    const out: number[] = [];
    const from = new Date(EPOCH + first * DAY);
    for (let i = 0; out.length <= DATE_TICKS; i++) {
      const day =
        unit === 'd'
          ? i * n
          : Math.round(
              (Date.UTC(
                from.getUTCFullYear() + (unit === 'y' ? i * n : 0),
                from.getUTCMonth() + (unit === 'm' ? i * n : 0),
                from.getUTCDate(),
              ) -
                EPOCH) /
                DAY,
            ) - first;
      if (day > span) break;
      out.push(day);
    }
    return out;
  };
  const own = num(val(child(ax, 'c:majorUnit')));
  const unit = val(child(ax, 'c:majorTimeUnit')) ?? 'days';
  // The labels that fit: about half an em a letter, and an em between two.
  const letters = Math.max(1, label(0).length);
  const room = Math.max(1, (r.width * 0.75) / (r.base.fontSizePx * (letters * 0.5 + 1)));
  let ticks: number[] | undefined;
  if (own !== undefined && own >= 1 && Number.isFinite(own))
    ticks = stepped(
      unit === 'months' ? 'm' : unit === 'years' ? 'y' : 'd',
      Math.min(10_000, Math.round(own)),
    );
  else for (const [u, n] of DATE_STEPS) if ((ticks = stepped(u, n)).length <= room) break;
  if (!ticks || ticks.length > DATE_TICKS) return null;
  return { days: at.map((v) => v - first), dayTicks: ticks.map((t) => [t, label(t)]) };
}

/** Whether days run evenly (or there is one): a date axis then stands as a category axis. */
function evenDays(vals: readonly string[]): boolean {
  const n = vals.map(Number);
  if (vals.some((v) => !v.trim()) || n.some((v) => !Number.isFinite(v))) return false;
  const step = n.length > 1 ? n[1]! - n[0]! : 1;
  return step > 0 && n.every((v, i) => i === 0 || v - n[i - 1]! === step);
}

/** A manual layout's box when it is given from the chart's edges; undefined: none; null: one ordo does not follow. */
function manualBox(
  n: XNode | undefined,
): { x: number; y: number; w?: number; h?: number; inner: boolean } | null | undefined {
  const m = path(n, 'c:layout', 'c:manualLayout');
  if (!m) return undefined;
  const v = (k: string) => {
    const f = num(val(child(m, k)));
    return f !== undefined && Number.isFinite(f) && f >= -1 && f <= 2 ? f : undefined;
  };
  const x = v('c:x');
  const y = v('c:y');
  const w = v('c:w');
  const h = v('c:h');
  if (val(child(m, 'c:xMode')) !== 'edge' || val(child(m, 'c:yMode')) !== 'edge') return null;
  if (x === undefined || y === undefined) return null;
  const edgeW = val(child(m, 'c:wMode')) === 'edge';
  const edgeH = val(child(m, 'c:hMode')) === 'edge';
  return {
    x,
    y,
    ...(w !== undefined ? { w: edgeW ? w - x : w } : {}),
    ...(h !== undefined ? { h: edgeH ? h - y : h } : {}),
    inner: val(child(m, 'c:layoutTarget')) === 'inner',
  };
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
  if (r.ppt && on(child(n, 'c:showBubbleSize'))) show.push('size');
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
    ...(r.ppt && on(child(n, 'c:showLegendKey')) ? { key: true } : {}),
    ...(fmt !== undefined ? { fmt } : {}),
    ...(txPr ? { text: textStyle(r, txPr) } : {}),
  };
}

/** The default colour of series (or a varied point) `i`: the theme's accents in order, darker past the sixth. */
function accent(r: Read, i: number): Rgba | undefined {
  const fade = r.ppt?.fade;
  if (fade !== undefined) {
    // One colour in shades across the series, dark to light (LibreOffice's -70 % to 70 %).
    const v = -70 + (140 * (i + 1)) / (Math.max(r.ppt!.series, i + 1) + 1);
    const base = fade ? ACCENTS[fade - 1]! : 'tx1';
    const how = v < 0 ? 'a:shade' : 'a:tint';
    const shaded = readColor(tinted(base, how, Math.round((100 - Math.abs(v)) * 1000)), r.ctx.color);
    return shaded ? ordo(shaded) : undefined;
  }
  const c = readColor(scheme(ACCENTS[i % 6]!), r.ctx.color);
  if (!c) return undefined;
  const k = Math.floor(i / 6) % 3;
  const f = k === 0 ? 1 : k === 1 ? 0.6 : 0.8;
  return ordo({ r: c.r * f, g: c.g * f, b: c.b * f, a: c.a });
}

/** The numbers of a cache's first `count` points; null where it has none. */
function numbersOf(at: Map<number, string>, count: number): (number | null)[] {
  const out: (number | null)[] = [];
  for (let i = 0; i < count; i++) {
    const s = at.get(i);
    const v = s === undefined || s.trim() === '' ? undefined : Number(s);
    out.push(v !== undefined && Number.isFinite(v) && Math.abs(v) <= 1e300 ? v : null);
  }
  return out;
}

function readSeries(
  r: Read,
  ser: XNode,
  kind: Group['kind'],
  index: number,
  vary: boolean,
  cats: { value: string[] | undefined; raw?: string[] },
  cells: { n: number },
  /** Series without markers of their own have PowerPoint's (`SlideCtx.chartPpt`). */
  auto = false,
  /** Drawn as faces, not lines: a filled radar, a 3-D chart's ribbons. */
  filled = false,
): Series | undefined {
  const xy = kind === 'scatter' || kind === 'bubble';
  const values = cachePoints(cacheOf(child(ser, xy ? 'c:yVal' : 'c:val')), CHART_READ_LIMITS.points);
  if (!values?.n) return undefined;
  const count = Math.min(values.n, CHART_READ_LIMITS.cells - cells.n);
  if (count <= 0) return undefined;
  if (values.cut || count < values.n) r.approx.add('chart:cut');
  cells.n += count;
  const vals = numbersOf(values.at, count);
  if (!cats.value && !xy) {
    const cache = cacheOf(child(ser, 'c:cat'));
    const c = cachePoints(cache, CHART_READ_LIMITS.points);
    if (c?.cut) r.approx.add('chart:cut');
    if (c?.n) {
      const raw: string[] = [];
      for (let i = 0; i < c.n; i++) raw.push((c.at.get(i) ?? '').slice(0, CHART_READ_LIMITS.label));
      const code = r.ppt && cache?.name === 'c:numCache' ? textOf(child(cache, 'c:formatCode')) : '';
      cats.value = code ? raw.map((v) => dateText(v, code.slice(0, 64), r.date1904) ?? v) : raw;
      cats.raw = raw;
    }
  }
  const name = cachePoints(cacheOf(child(ser, 'c:tx')), 4)?.at.get(0) ?? textOf(path(ser, 'c:tx', 'c:v'));
  const sp = child(ser, 'c:spPr');
  const own = ownFill(r, sp);
  const s: Series = { values: vals };
  if (xy) {
    const x = cachePoints(cacheOf(child(ser, 'c:xVal')), CHART_READ_LIMITS.points);
    // Texts as x values stand at 1, 2, 3 … (PowerPoint).
    const xs = x?.n ? numbersOf(x.at, count) : undefined;
    if (xs?.some((v) => v !== null)) s.x = xs;
    if (kind === 'bubble') {
      const z = cachePoints(cacheOf(child(ser, 'c:bubbleSize')), CHART_READ_LIMITS.points);
      s.size = z?.n ? numbersOf(z.at, count) : vals.map(() => 1);
    }
  }
  if (name) s.name = name.slice(0, CHART_READ_LIMITS.label);
  const strokes = kind === 'scatter' || ((kind === 'line' || kind === 'radar') && !filled);
  if (strokes) {
    // A line series' colour is its line's (`a:ln`), else the accent; its width its own, else its chart style's (N7 d).
    const ln = spLine(r, sp, accent(r, index), r.lineWidthPt);
    if (ln !== null && ln !== undefined) s.line = ln;
    const m = child(ser, 'c:marker');
    const given = val(child(m, 'c:symbol'));
    const sym = r.ppt && (!given || given === 'auto') ? (auto ? AUTO_SYMBOLS[index % 9] : undefined) : given;
    if (sym && (SYMBOLS as readonly string[]).includes(sym)) {
      const msp = child(m, 'c:spPr');
      const fill = r.ppt
        ? (ownFill(r, msp) ?? (child(msp, 'a:noFill') ? undefined : styleFillIx(r, accent(r, index))))
        : fillIx(r, spFill(msp, r.ctx.color) ?? r.lines.items[s.line ?? -1]?.color);
      const drawn = sym === 'x' || sym === 'star' || sym === 'plus';
      const ml = r.ppt ? spLine(r, msp, drawn ? accent(r, index) : undefined) : undefined;
      s.marker = {
        symbol: sym as (typeof SYMBOLS)[number],
        size: clamp(Math.round(fin(num(val(child(m, 'c:size'))), r.ppt?.markerPt ?? 5)), 2, 72),
        ...(fill !== undefined ? { fill } : {}),
        ...(ml !== undefined && ml !== null ? { line: ml } : {}),
      };
    }
    if (on(child(ser, 'c:smooth'))) s.smooth = true;
  } else {
    const fill =
      own === null
        ? undefined
        : (own ??
          (kind === 'bubble' && r.ppt && on(child(ser, 'c:bubble3D'))
            ? ballFill(r, accent(r, index))
            : styleFillIx(r, accent(r, index))));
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
      const f = d ? ownFill(r, child(d, 'c:spPr')) : undefined;
      const fi = f === null ? undefined : (f ?? (vary ? styleFillIx(r, accent(r, i)) : s.fill));
      const pl = d && r.ppt ? spLine(r, child(d, 'c:spPr')) : undefined;
      const explode = d && r.ppt ? num(val(child(d, 'c:explosion'))) : undefined;
      if (fi !== undefined || pl || explode)
        points.push([
          i,
          {
            ...(fi !== undefined ? { fill: fi } : {}),
            ...(pl !== undefined && pl !== null ? { line: pl } : {}),
            ...(explode !== undefined && explode > 0 ? { explode: clamp(explode / 100, 0, 4) } : {}),
          },
        ]);
    }
  if (points.length) s.points = points;
  const all = r.ppt ? num(val(child(ser, 'c:explosion'))) : undefined;
  if (all !== undefined && all > 0) s.explode = clamp(all / 100, 0, 4);
  const labels = labelsOf(r, child(ser, 'c:dLbls'));
  if (labels) s.labels = labels;
  const code = textOf(
    path(child(ser, xy ? 'c:yVal' : 'c:val'), 'c:numRef', 'c:numCache', 'c:formatCode'),
  ).slice(0, 64);
  if (code && code !== 'General') {
    const fi = r.fmts.add(code);
    if (fi !== undefined) s.fmt = fi;
  }
  return s;
}

const TICKS = ['none', 'in', 'out', 'cross'];

/** What an axis draws as PowerPoint does: its default line, tick marks, label side, crossing and title. */
function readAxisLook(r: Read, ax: XNode, a: Axis, grey: Rgba): void {
  const line = spLine(r, child(ax, 'c:spPr'), grey);
  if (line === null || line === undefined) delete a.line;
  else a.line = line;
  const tick = val(child(ax, 'c:majorTickMark')) ?? 'cross';
  if (TICKS.includes(tick) && tick !== 'none') a.majorTick = tick as Axis['majorTick'];
  const at = val(child(ax, 'c:tickLblPos'));
  if (at === 'low' || at === 'high') a.labels = at;
  const crosses = val(child(ax, 'c:crosses'));
  if (crosses === 'min' || crosses === 'max') a.crosses = crosses;
  const crossesAt = num(val(child(ax, 'c:crossesAt')));
  if (crossesAt !== undefined && Number.isFinite(crossesAt) && Math.abs(crossesAt) <= 1e300)
    a.crossesAt = crossesAt;
  if (val(child(ax, 'c:crossBetween')) === 'midCat') a.between = false;
  else if (child(ax, 'c:crossBetween')) a.between = true;
  const skip = num(val(child(ax, 'c:tickLblSkip')));
  if (skip !== undefined && Number.isInteger(skip) && skip >= 1 && skip <= 1000) a.skip = skip;
  if (val(child(child(ax, 'c:scaling'), 'c:logBase'))) r.approx.add('chart:axis');
  const title = child(ax, 'c:title');
  const rich = path(title, 'c:tx', 'c:rich');
  const text = children(rich, 'a:p')
    .slice(0, 4)
    .map((p) =>
      children(p, 'a:r')
        .slice(0, 64)
        .map((run) => textOf(child(run, 'a:t')))
        .join(''),
    )
    .join(' ')
    .slice(0, CHART_READ_LIMITS.label);
  if (text.trim()) a.title = { text, style: textStyle(r, rich, { fontWeight: 700 }) };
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
    if (!r.ppt) r.approx.add('chart:axis');
  }
  const grid = child(ax, 'c:majorGridlines');
  if (grid) {
    const g = spLine(r, child(grid, 'c:spPr'), r.ppt?.axis ?? { r: 217, g: 217, b: 217, a: 1 });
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
  if (r.ppt) readAxisLook(r, ax, a, r.ppt.axis);
  const txPr = child(ax, 'c:txPr');
  if (txPr) a.text = textStyle(r, txPr);
  return a;
}

/** One chart group of the plot area; undefined when a series has no cache, or the group is one ordo does not draw. */
function readGroup(
  r: Read,
  node: XNode,
  kind: Group['kind'],
  cats: { value: string[] | undefined; raw?: string[] },
  cells: { n: number },
  before: number,
): Group | undefined {
  const isPie = kind === 'pie' || kind === 'doughnut';
  const serNodes = children(node, 'c:ser');
  const vary = on(child(node, 'c:varyColors'), isPie) && (isPie || serNodes.length === 1);
  const style = val(child(node, 'c:radarStyle'));
  const auto =
    kind === 'scatter' ||
    (kind === 'radar' && style === 'marker') ||
    (kind === 'line' && on(child(node, 'c:marker')));
  const series: Series[] = [];
  for (const [i, ser] of serNodes.entries()) {
    if (before + series.length >= CHART_READ_LIMITS.series || cells.n >= CHART_READ_LIMITS.cells) {
      // Series left unread: the chart is drawn without them, and the read says so.
      r.approx.add('chart:cut');
      break;
    }
    const idx = r.ppt ? num(val(child(ser, 'c:idx'))) : undefined;
    const index = idx !== undefined && Number.isInteger(idx) && idx >= 0 && idx < 256 ? idx : before + i;
    const s = readSeries(
      r,
      ser,
      kind,
      index,
      vary && kind !== 'scatter' && kind !== 'line',
      cats,
      cells,
      auto,
      style === 'filled' || node.name === 'c:line3DChart',
    );
    if (!s) return undefined; // a series without a cache: LibreOffice draws it from its workbook
    series.push(s);
  }
  if (!series.length) return undefined;
  const g: Group = { kind, series };
  const grouping = val(child(node, 'c:grouping'));
  const stack = grouping === 'stacked' ? 'stacked' : grouping === 'percentStacked' ? 'percent' : undefined;
  if (kind === 'bar') {
    g.dir = val(child(node, 'c:barDir')) === 'bar' ? 'bar' : 'col';
    g.grouping = stack ?? (r.ppt && grouping === 'standard' ? 'standard' : 'clustered');
    g.gap = clamp(fin(num(val(child(node, 'c:gapWidth'))), 150), 0, 500);
    const overlap = num(val(child(node, 'c:overlap')));
    if (overlap !== undefined && Number.isFinite(overlap)) g.overlap = clamp(overlap, -100, 100);
  } else if (kind === 'line' || kind === 'area') {
    if (stack && !r.ppt) return undefined;
    if (stack) g.grouping = stack;
  } else if (kind === 'radar') {
    if (style === 'filled') g.style = 'filled';
  } else if (kind === 'bubble') {
    const scale = num(val(child(node, 'c:bubbleScale')));
    if (scale !== undefined && Number.isFinite(scale) && scale !== 100) g.scale = clamp(scale / 100, 0, 3);
  } else if (isPie) {
    const first = num(val(child(node, 'c:firstSliceAng')));
    if (first !== undefined && Number.isFinite(first)) g.firstAngle = clamp(first, 0, 360);
    if (kind === 'doughnut') g.hole = clamp(fin(num(val(child(node, 'c:holeSize'))), 50), 10, 90);
  }
  const deep = r.ppt ? num(val(child(node, 'c:gapDepth'))) : undefined;
  if (deep !== undefined && Number.isFinite(deep)) g.gapDepth = clamp(deep, 0, 500);
  if (vary) g.vary = true;
  const gl = labelsOf(r, child(node, 'c:dLbls'));
  if (gl) g.labels = gl;
  return g;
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
  const viewNode = child(chart, 'c:view3D');
  if (!plot || (viewNode && ctx.chartPpt !== true)) return undefined;
  const ppt = ctx.chartPpt === true;
  let solid = false;
  let serLabels = false;
  const groupNodes: { node: XNode; kind: Group['kind'] }[] = [];
  const valAxes: XNode[] = [];
  const catAxes: XNode[] = [];
  for (const n of plot.children) {
    const deep = ppt ? DEEP_KINDS[n.name] : undefined;
    if (deep) solid = true;
    const k = KINDS[n.name] ?? deep ?? (ppt ? PPT_KINDS[n.name] : undefined);
    if (k) {
      if (groupNodes.length && !ppt) return undefined; // a combo, or a second group on a secondary axis
      groupNodes.push({ node: n, kind: k });
    } else if (n.name === 'c:valAx') valAxes.push(n);
    else if (n.name === 'c:catAx' || (ppt && n.name === 'c:dateAx')) catAxes.push(n);
    else if (n.name === 'c:serAx' && ppt) {
      // The depth axis: its labels are not drawn.
      if (!on(child(n, 'c:delete')) && val(child(n, 'c:tickLblPos')) !== 'none') serLabels = true;
    } else if (OTHER_GROUPS.has(n.name)) return undefined;
  }
  const kind = groupNodes[0]?.kind;
  const groupNode = groupNodes[0]?.node;
  if (!groupNode || !kind) return undefined;
  const xyChart = kind === 'scatter' || kind === 'bubble';
  if (solid && (groupNodes.length > 1 || !solidShapes(groupNode))) return undefined;
  // Several groups only as bars, lines and areas on one pair of axes.
  if (groupNodes.length > 1 && (groupNodes.length > 4 || groupNodes.some((g) => !COMBINED.has(g.kind))))
    return undefined;
  if (valAxes.length > (xyChart ? 2 : 1) || catAxes.length > (xyChart ? 0 : 1)) return undefined;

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
    width: lenPx(ctx.frame, Math.hypot(base.xf[0], base.xf[1])),
    ...(ppt
      ? {
          ppt: styleLook(
            ctx,
            space,
            groupNodes.reduce((n, g) => n + children(g.node, 'c:ser').length, 0),
          ),
          date1904: on(child(space, 'c:date1904')),
        }
      : {}),
  };
  // The chart space's text is the base of every other style ([0]).
  const baseIx = textStyle(r, child(space, 'c:txPr'));
  r.base = r.texts.items[baseIx] ?? base0;

  const isPie = kind === 'pie' || kind === 'doughnut';
  const cats: { value: string[] | undefined; raw?: string[] } = { value: undefined };
  const cells = { n: 0 };
  const groups: Group[] = [];
  let read = 0;
  for (const one of groupNodes) {
    const g = readGroup(r, one.node, one.kind, cats, cells, read);
    if (!g) return undefined;
    read += g.series.length;
    groups.push(g);
  }
  const series = groups[0]!.series;
  // A date axis stands as categories when its days run evenly; else each category goes on its own day.
  const dates =
    catAxes[0]?.name === 'c:dateAx' && !evenDays(cats.raw ?? [])
      ? daysOf(r, catAxes[0], cats, series[0]!)
      : undefined;
  if (dates === null || (dates && solid)) return undefined;
  if (serLabels) r.approx.add('chart:axis');

  const data: ChartData = { unit, groups, fills: [], lines: [], texts: [] };
  if (solid) data.view = viewOf(viewNode, kind);
  if (cats.value) data.categories = cats.value;
  if (!isPie) {
    const axes: Axis[] = [];
    if (catAxes[0]) axes.push({ ...readAxis(r, catAxes[0], 'cat'), ...dates });
    for (const n of valAxes) {
      const a = readAxis(r, n, 'val');
      if (xyChart && (a.pos === 'b' || a.pos === 't')) a.dim = 'x';
      axes.push(a);
    }
    if (xyChart && axes.length === 2 && axes[0]!.dim === axes[1]!.dim) return undefined;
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
        fontSizePx: clamp(
          r.ppt
            ? path(space, 'c:txPr', 'a:p', 'a:pPr', 'a:defRPr')?.attrs.sz
              ? r.base.fontSizePx * 1.2
              : 18 * unit
            : r.base.fontSizePx * 1.4,
          1,
          1000,
        ),
        ...(r.ppt ? { fontWeight: 700 } : {}),
      });
      data.title = { text, style, ...(on(child(title, 'c:overlay')) ? { overlay: true } : {}) };
    }
    const at = ppt ? manualBox(title) : null;
    if (at && data.title) data.title.at = { x: at.x, y: at.y };
    if (at === null && path(title, 'c:layout', 'c:manualLayout')) r.approx.add('chart:layout');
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
    const at = ppt ? manualBox(legend) : null;
    if (at)
      data.legend.at = {
        x: at.x,
        y: at.y,
        ...(at.w !== undefined ? { w: at.w } : {}),
        ...(at.h !== undefined ? { h: at.h } : {}),
      };
    if (at === null && path(legend, 'c:layout', 'c:manualLayout')) r.approx.add('chart:layout');
  }
  const plotAt = ppt ? manualBox(plot) : null;
  if (plotAt && plotAt.w !== undefined && plotAt.h !== undefined && plotAt.w > 0 && plotAt.h > 0)
    data.plot = { at: { x: plotAt.x, y: plotAt.y, w: plotAt.w, h: plotAt.h, inner: plotAt.inner } };
  else if (path(plot, 'c:layout', 'c:manualLayout')) r.approx.add('chart:layout');
  const spaceSp = child(space, 'c:spPr');
  const areaFill = ownFill(r, spaceSp) ?? undefined;
  const areaLine = spLine(r, spaceSp);
  if (areaFill !== undefined || (areaLine !== null && areaLine !== undefined))
    data.area = {
      ...(areaFill !== undefined ? { fill: areaFill } : {}),
      ...(areaLine !== null && areaLine !== undefined ? { line: areaLine } : {}),
    };
  const plotFill = ownFill(r, child(plot, 'c:spPr')) ?? undefined;
  const plotLine = r.ppt ? spLine(r, child(plot, 'c:spPr')) : undefined;
  if (plotFill !== undefined || (plotLine !== null && plotLine !== undefined))
    data.plot = {
      ...data.plot,
      box: {
        ...(plotFill !== undefined ? { fill: plotFill } : {}),
        ...(plotLine !== null && plotLine !== undefined ? { line: plotLine } : {}),
      },
    };
  const effect = r.ppt && !solid ? styleShadow(ctx, r.ppt.style) : undefined;
  if (effect) data.effect = effect;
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
