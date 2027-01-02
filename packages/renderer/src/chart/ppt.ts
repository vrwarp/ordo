import type { ChartData } from '@ordo/domain';
import { formatValue } from './format.ts';
import type { Mark, Measure } from './layout.ts';

/*
 * A chart laid out at PowerPoint's own measures (`CHART_PPT_ON`, docs/design/27 "Charts as PowerPoint draws them"),
 * in logical px from its box's corner. Every length here was read off PowerPoint for the web's pictures of the public
 * corpus (edge-cases#52-#56 and #89-#92, 18 pt Calibri text): those that belong to the frame are points (`d.unit` px),
 * those that belong to text are shares of its size.
 *
 * Kinds: bar (columns or horizontal; clustered, stacked, percent), line and area (standard, stacked, percent), pie and
 * doughnut, scatter, bubble, radar. Pure: text widths come from `measure`; every number out is finite; the work is
 * bounded by the points drawn (`CHART_DRAW_MAX`) and by `MAX_STEPS`.
 */

export type Group = ChartData['groups'][number];
type Series = Group['series'][number];
type Axis = NonNullable<ChartData['axes']>[number];
export type Rect = { x: number; y: number; w: number; h: number };
type Shape = Exclude<Mark, { k: 'text' }>;

/** The kinds this layout draws. */
export const PPT_KINDS: ReadonlySet<string> = new Set([
  'bar',
  'line',
  'area',
  'pie',
  'doughnut',
  'scatter',
  'bubble',
  'radar',
]);

const LABEL_CHARS = 64;
const MAX_STEPS = 14;
/** Points of the frame's margin: right of everything, left and top of a plot without labels there. */
const MARGIN = 10.6;
/** Points left of the value labels, and over the title's line. */
const EDGE = 6.45;
/** Points between the title's line and the plot (or its labels). */
const TITLE_GAP = 12.9;
/** Points under the category labels' last line. */
const FOOT = 7.2;
/** Line height, ascent and half a digit's height, in font sizes (Calibri's). */
const LINE = 1.221;
const ASCENT = 0.952;
const HALF_DIGIT = 0.29;
/** A tick mark's length and the gaps from an axis to its labels, in font sizes. */
const TICK = 0.32;
const GAP_X = 0.945;
const GAP_Y = 0.59;
/** A legend's rows, its square key, and the gaps around keys and line samples, in font sizes. */
const ROW = 1.545;
const KEY = 0.54;
const KEY_GAP = 0.255;
const KEY_ROOM = 1.785;
const SAMPLE = 1.27;
const SAMPLE_ROOM = 2.04;
/** The least room of a value-axis step up the side (of the plot) and across (of the frame), in font sizes. */
const STEP_UP = 1.4;
const STEP_SLACK = -0.6;
const STEP_ACROSS = 5.2;
const STEP_RADAR = 1.1;
/** A data label's insets, points. */
const INSET_X = 7.2;
const INSET_Y = 3.6;
/** A doughnut's radius over a pie's. */
const DOUGHNUT = 0.866;
const HEADROOM = 0.05;
/** The largest bubble's radius over an eighth of the room. */
const BUBBLE = 1.012;

/** The measures `ppt3d.ts` shares. */
export const PPT = { STEP_ACROSS, STEP_UP, STEP_SLACK, GAP_X, GAP_Y, LINE, ASCENT, HALF_DIGIT, TICK };

const fin = (v: unknown, d = 0): number => (typeof v === 'number' && Number.isFinite(v) ? v : d);
const clip = (s: string) => (s.length > LABEL_CHARS ? `${s.slice(0, LABEL_CHARS - 1)}…` : s);
export const isPie = (g: Group) => g.kind === 'pie' || g.kind === 'doughnut';
const round12 = (v: number) => (Number.isFinite(v) && v !== 0 ? Number(v.toPrecision(12)) : v);
const pick = (e: { fill?: number | undefined; line?: number | undefined }) => ({
  ...(e.fill !== undefined ? { fill: e.fill } : {}),
  ...(e.line !== undefined ? { line: e.line } : {}),
});
/** PowerPoint draws marks (tick, gap) for a label side by the axis's own tick style. */
const outside = (t: Axis['majorTick']) => t === 'out' || t === 'cross';
const inside = (t: Axis['majorTick']) => t === 'in' || t === 'cross';

type Scale = { min: number; max: number; step: number };

/**
 * An automatic value axis: from zero (or, when the data spans less than a sixth of its largest value, from half that
 * span below its smallest), 5 % of the span past the data, rounded out to the smallest 1, 2 or 5 times a power of ten
 * that leaves each step `room` steps or fewer. A fixed end or the axis's own unit is kept.
 */
export function pptScale(
  lo: number,
  hi: number,
  o: {
    room: number;
    percent?: boolean;
    min?: number | undefined;
    max?: number | undefined;
    major?: number | undefined;
    /** The range is of marks' edges (bubbles): zero is not forced in from a side they do not reach. */
    zero?: boolean;
    /** The smallest and largest value of the data itself (a stack's sums are not). */
    near?: boolean;
  },
): Scale {
  const own = (v: number | undefined) => (v !== undefined && Number.isFinite(v) ? v : undefined);
  const fMin = own(o.min);
  const fMax = own(o.max);
  let a = Math.max(-1e300, Math.min(1e300, fin(lo)));
  let b = Math.max(-1e300, Math.min(1e300, fin(hi)));
  if (a > b) [a, b] = [b, a];
  let bare = b;
  if (o.percent) {
    b = b > 0 ? 100 : 0;
    a = a < 0 ? -100 : 0;
  } else {
    const flat = o.near && a > 0 && (b - a) / b < 1 / 6 && b > a;
    const flatDown = o.near && b < 0 && (b - a) / -a < 1 / 6 && b > a;
    const half = (b - a) / 2;
    if (flat) a -= half;
    else if (a > 0) a = 0;
    if (flatDown) b += half;
    else if (b < 0) b = 0;
    const pad = (b - a) * HEADROOM;
    bare = b;
    if (b > 0 && Number.isFinite(pad)) b = Math.min(1e300, b + pad);
    if (a < 0 && !o.zero && Number.isFinite(pad)) a = Math.max(-1e300, a - pad);
  }
  if (fMin !== undefined) a = fMin;
  if (fMax !== undefined) b = fMax;
  if (!(b > a)) {
    if (fMax !== undefined && fMin === undefined) a = b - (Math.abs(b) || 1);
    else b = a + (Math.abs(a) || 1);
  }
  const span = Math.min(b / 2 - a / 2, 5e299) * 2;
  const room = Math.max(1, Math.min(MAX_STEPS, fin(o.room, 5)));
  const major = own(o.major);
  let step = major !== undefined && major > 0 ? major : 0;
  if (!step) {
    const e0 = Math.floor(Math.log10(span)) - 1;
    step = span;
    for (let i = 0; i < 12; i++) {
      const m = round12([1, 2, 5][i % 3]! * 10 ** (e0 + Math.floor(i / 3)));
      if (!Number.isFinite(m) || m <= 0) break;
      step = m;
      // What must fit is the whole steps the axis ends up with, not the values' range over the step.
      const from = fMin ?? Math.floor(a / m + 1e-9) * m;
      const to = fMax ?? Math.ceil((o.zero ? bare : b) / m - 1e-9) * m;
      if ((to - from) / m <= room + 1e-9) break;
    }
  }
  const down = () => fMin ?? round12(Math.floor(a / step + 1e-9) * step);
  const up = () => fMax ?? round12(Math.ceil(b / step - 1e-9) * step);
  for (let i = 0; i < 1100 && (up() - down()) / step > MAX_STEPS + 2 && Number.isFinite(step * 2); i++)
    step *= 2;
  let min = down();
  let max = up();
  if (!Number.isFinite(min)) min = a;
  if (!Number.isFinite(max)) max = b;
  if (!(max > min)) max = min + step;
  return { min: min === 0 ? 0 : min, max: max === 0 ? 0 : max, step };
}

export function ticksOf(s: Scale): number[] {
  const out: number[] = [];
  for (let i = 0; i <= MAX_STEPS + 3; i++) {
    const t = round12(s.min + i * s.step);
    if (t > s.max + s.step * 1e-6) break;
    out.push(t === 0 ? 0 : t);
  }
  return out;
}

/** `text` broken at spaces into lines at most `width` wide (a longer word stays whole), at most `max` lines. */
export function wrapLabel(text: string, width: number, max: number, m: (t: string) => number): string[] {
  const out: string[] = [];
  for (const part of text.split('\n')) {
    let line = '';
    for (const word of part.split(' ')) {
      const next = line ? `${line} ${word}` : word;
      if (line && m(next) > width && out.length < max - 1) {
        out.push(line);
        line = word;
      } else line = next;
    }
    out.push(line);
    if (out.length >= max) break;
  }
  return out.slice(0, max);
}

/** `t` with its end left out so that it is at most `width` wide. */
function cutTo(t: string, width: number, m: (t: string) => number): string {
  if (m(t) <= width) return t;
  const chars = Array.from(t);
  let low = 0;
  let high = chars.length - 1;
  while (low < high) {
    const mid = (low + high + 1) >> 1;
    if (m(`${chars.slice(0, mid).join('').trimEnd()}…`) <= width) low = mid;
    else high = mid - 1;
  }
  return `${chars.slice(0, low).join('').trimEnd()}…`;
}

/**
 * The names under the columns, broken into lines that a band of `width` holds. One that is too long for them is cut,
 * so that it does not take the others' room; a band too narrow for a few letters gives them as they are, to be thinned out.
 */
export function bandLabels(labels: readonly string[], width: number, m: (t: string) => number): string[][] {
  const lines = labels.map((t) => wrapLabel(t, width, 4, m));
  return m('nnnnnnnn') > width ? lines : lines.map((l) => l.map((t) => cutTo(t, width, m)));
}

/** The marker's outline round (x, y), `size` px across; `star`, `x` and `plus` are strokes. */
export function markerMarks(
  symbol: NonNullable<Series['marker']>['symbol'],
  x: number,
  y: number,
  size: number,
  look: { fill?: number | undefined; line?: number | undefined },
  role: 'data' | 'key',
): Shape[] {
  const r = size / 2;
  const poly = (pts: [number, number][]): Shape => ({ k: 'path', role, closed: true, pts, ...pick(look) });
  const strokes = (...ls: [number, number, number, number][]): Shape[] =>
    ls.map(([a, b, c, d]) => ({
      k: 'path',
      role,
      closed: false,
      pts: [
        [x + a * r, y + b * r],
        [x + c * r, y + d * r],
      ],
      ...pick({ line: look.line }),
    }));
  switch (symbol) {
    case 'none':
      return [];
    case 'circle':
      return [{ k: 'arc', role, cx: x, cy: y, r, r0: 0, a0: 0, a1: Math.PI * 2, ...pick(look) }];
    case 'diamond':
      return [
        poly([
          [x, y - r],
          [x + r, y],
          [x, y + r],
          [x - r, y],
        ]),
      ];
    case 'triangle':
      return [
        poly([
          [x, y - r],
          [x + r, y + r],
          [x - r, y + r],
        ]),
      ];
    case 'dash':
    case 'dot': {
      const w = symbol === 'dash' ? size : r;
      return [
        { k: 'rect', role, x: x - (symbol === 'dash' ? r : 0), y: y - r / 4, w, h: r / 2, ...pick(look) },
      ];
    }
    case 'x':
      return strokes([-1, -1, 1, 1], [-1, 1, 1, -1]);
    case 'plus':
      return strokes([-1, 0, 1, 0], [0, -1, 0, 1]);
    case 'star':
      return strokes([-1, -1, 1, 1], [-1, 1, 1, -1], [0, -1, 0, 1]);
    default:
      return [{ k: 'rect', role, x: x - r, y: y - r, w: size, h: size, ...pick(look) }];
  }
}

/** Steps a smoothed segment is drawn in. */
const SMOOTH = 8;
/** `pts` as a smooth curve through them (Catmull-Rom), as short lines. */
function smoothed(pts: [number, number][]): [number, number][] {
  if (pts.length < 3) return pts;
  const out: [number, number][] = [pts[0]!];
  for (let i = 0; i + 1 < pts.length; i++) {
    const p1 = pts[i]!;
    const p2 = pts[i + 1]!;
    const p0 = pts[i - 1] ?? p1;
    const p3 = pts[i + 2] ?? p2;
    for (let k = 1; k <= SMOOTH; k++) {
      const t = k / SMOOTH;
      const at = (j: 0 | 1) => {
        const a = p1[j];
        const b = p2[j];
        const c1 = (b - p0[j]) / 2;
        const c2 = (p3[j] - a) / 2;
        return a + c1 * t + (3 * (b - a) - 2 * c1 - c2) * t * t + (2 * (a - b) + c1 + c2) * t * t * t;
      };
      out.push([at(0), at(1)]);
    }
  }
  return out;
}

/** The layout's shared readings of one chart. */
export interface Cx {
  d: ChartData;
  /** Ordo's own progress chart: its label says the amount, then the goal (`goalLabelled`). */
  valueFirst?: boolean;
  W: number;
  H: number;
  out: Mark[];
  /** px of `v` points. */
  pt: (v: number) => number;
  m: (text: string, style: number) => number;
  size: (style: number) => number;
  style: (i: number | undefined) => number;
}

export function text(
  c: Cx,
  s: string,
  x: number,
  /** The digits' middle. */
  y: number,
  style: number,
  align: 'left' | 'center' | 'right',
  to: Mark[] = c.out,
): void {
  if (s)
    to.push({ k: 'text', text: s, x, y: y + c.size(style) * HALF_DIGIT, style, align, base: 'alphabetic' });
}

export function pointFill(d: ChartData, g: Group, s: Series, si: number, i: number): number | undefined {
  const own = s.points?.find((p) => p[0] === i)?.[1].fill;
  if (own !== undefined) return own;
  // A pie's slices always: what varies is the point, in a second ring too, where a chart of two series varies by series.
  const byPoint = g.series.length === 1 ? g.vary || isPie(g) : g.vary && isPie(g);
  if (byPoint && d.fills.length) return i % d.fills.length;
  return s.fill ?? (d.fills.length ? si % d.fills.length : undefined);
}

/** A line series' line; one with neither a line nor markers takes one from the palette. */
const lineOf = (d: ChartData, s: Series, si: number) =>
  s.line ?? (d.lines.length && (!s.marker || s.marker.symbol === 'none') ? si % d.lines.length : undefined);

/** Whether a series is drawn as a line (its legend key is a sample of it). */
const lined = (g: Group, solid = false) =>
  !solid && (g.kind === 'line' || (g.kind === 'radar' && g.style !== 'filled'));

type Entry = {
  text: string;
  sample: boolean;
  fill?: number | undefined;
  line?: number | undefined;
  round?: boolean;
  marker?: {
    symbol: NonNullable<Series['marker']>['symbol'];
    size: number;
    fill?: number | undefined;
    line?: number | undefined;
  };
};

function markerOf(c: Cx, s: Series): Entry['marker'] {
  const mk = s.marker;
  if (!mk || mk.symbol === 'none') return undefined;
  return {
    symbol: mk.symbol,
    size: Math.min(c.pt(72), c.pt(Math.max(2, mk.size))),
    fill: mk.fill,
    line: mk.line ?? (mk.symbol === 'x' || mk.symbol === 'plus' || mk.symbol === 'star' ? s.line : undefined),
  };
}

function entriesOf(c: Cx): Entry[] {
  const { d } = c;
  const out: Entry[] = [];
  const first = d.groups[0]!;
  if (d.groups.every(isPie) || (first.vary && first.series.length === 1 && d.groups.length === 1)) {
    const s = first.series[0]!;
    const cats = d.categories ?? [];
    const n = Math.min(64, Math.max(isPie(first) ? cats.length : 0, s.values.length));
    for (let i = 0; i < n; i++)
      out.push({ text: clip(cats[i] ?? String(i + 1)), sample: false, fill: pointFill(d, first, s, 0, i) });
    return out;
  }
  for (const g of d.groups)
    for (const [si, s] of g.series.entries()) {
      if (s.legend === false || out.length >= 64) continue;
      const name = clip(s.name ?? `Series ${si + 1}`);
      const marker = lined(g, !!d.view) || g.kind === 'scatter' ? markerOf(c, s) : undefined;
      if (lined(g, !!d.view))
        out.push({ text: name, sample: true, line: lineOf(d, s, si), ...(marker ? { marker } : {}) });
      else if (g.kind === 'scatter')
        out.push({ text: name, sample: s.line !== undefined, line: s.line, ...(marker ? { marker } : {}) });
      else
        out.push({
          text: name,
          sample: false,
          fill: s.fill ?? (d.fills.length ? si % d.fills.length : undefined),
          line: s.line,
          ...(g.kind === 'bubble' ? { round: true } : {}),
        });
    }
  return out;
}

/** An entry's key, its middle at `y`, ending where its text starts at `tx`. */
function pushKey(c: Cx, e: Entry, tx: number, y: number, size: number, marker = true): void {
  if (e.sample) {
    const w = SAMPLE * size;
    if (e.line !== undefined)
      c.out.push({
        k: 'path',
        role: 'key',
        closed: false,
        line: e.line,
        pts: [
          [tx - w, y],
          [tx, y],
        ],
      });
    if (e.marker && marker)
      c.out.push(...markerMarks(e.marker.symbol, tx - w / 2, y, e.marker.size, e.marker, 'key'));
    return;
  }
  const k = KEY * size;
  const x = tx - KEY_GAP * size - k;
  if (e.marker) c.out.push(...markerMarks(e.marker.symbol, x + k / 2, y, e.marker.size, e.marker, 'key'));
  else if (e.round) c.out.push(...markerMarks('circle', x + k / 2, y, k, e, 'key'));
  else if (e.fill !== undefined || e.line !== undefined)
    c.out.push({ k: 'rect', role: 'key', x, y: y - k / 2, w: k, h: k, ...pick(e) });
}

/** Lays the legend out at its side of `area`; what is left of `area` for the plot. */
function legend(c: Cx, area: Rect): Rect {
  const { d } = c;
  const lg = d.legend;
  const entries = lg ? entriesOf(c) : [];
  if (!lg || !entries.length) return area;
  const st = c.style(lg.text);
  const F = c.size(st);
  const keyW = (e: Entry) => (e.sample ? SAMPLE * F : (KEY + KEY_GAP) * F);
  const room = entries.some((e) => e.sample) ? SAMPLE_ROOM * F : KEY_ROOM * F;
  const widths = entries.map((e) => c.m(e.text, st));
  const row = ROW * F;
  const at = lg.at;
  const side = lg.pos === 'r' || lg.pos === 'l' || lg.pos === 'tr';
  if (side) {
    if (stackedUp(d)) {
      entries.reverse();
      widths.reverse();
    }
    const fit = Math.max(1, Math.floor(area.h / row));
    const shown = entries.slice(0, fit);
    const tw = Math.min(area.w / 2, Math.max(...widths));
    const kw = Math.max(...entries.map(keyW));
    let tx = lg.pos === 'l' ? area.x + kw : area.x + area.w - tw;
    let y = lg.pos === 'tr' ? area.y + row / 2 : area.y + area.h / 2 - ((shown.length - 1) * row) / 2;
    if (at) {
      tx = at.x * c.W + kw;
      y = at.y * c.H + ((at.h ?? (shown.length * row) / c.H) * c.H) / 2 - ((shown.length - 1) * row) / 2;
    }
    for (const e of shown) {
      pushKey(c, e, tx, y, F);
      text(c, e.text, tx, y, st, 'left');
      y += row;
    }
    if (lg.overlay) return area;
    const took = tw + room;
    if (lg.pos === 'l')
      return { ...area, x: area.x + took + F * 0.3, w: Math.max(0, area.w - took - F * 0.3) };
    return { ...area, w: Math.max(0, area.w - took) };
  }
  // Rows of entries across, centred.
  const gap = F * 0.75;
  const rows: { from: number; to: number; w: number }[] = [];
  let from = 0;
  let w = 0;
  for (const [i, e] of entries.entries()) {
    const own = keyW(e) + widths[i]!;
    if (i > from && w + gap + own > area.w) {
      rows.push({ from, to: i, w });
      from = i;
      w = own;
    } else w += (i > from ? gap : 0) + own;
  }
  rows.push({ from, to: entries.length, w });
  const shown = rows.slice(0, 4);
  const h = shown.length * row;
  let y = (at ? at.y * c.H : lg.pos === 't' ? area.y : area.y + area.h - h) + row / 2;
  for (const r of shown) {
    let x = at ? at.x * c.W : Math.max(0, area.x + (area.w - r.w) / 2);
    for (let i = r.from; i < r.to; i++) {
      const e = entries[i]!;
      const tx = x + keyW(e);
      pushKey(c, e, tx, y, F);
      text(c, e.text, tx, y, st, 'left');
      x = tx + widths[i]! + gap;
    }
    y += row;
  }
  if (lg.overlay) return area;
  const took = h + F * 0.4;
  return { ...area, y: lg.pos === 't' ? area.y + took : area.y, h: Math.max(0, area.h - took) };
}

/** Horizontal clustered bars that run bottom-up: a side legend lists their series top-down. */
function stackedUp(d: ChartData): boolean {
  return (
    d.groups.some(
      (g) => g.kind === 'bar' && g.dir === 'bar' && g.grouping !== 'stacked' && g.grouping !== 'percent',
    ) && catAxisOf(d)?.reverse !== true
  );
}

export const catAxisOf = (d: ChartData) => d.axes?.find((a) => a.kind !== 'val' && !a.set);

/** The marks of `d` in a `W` x `H` box at PowerPoint's measures. The caller checks the kinds and the points. */
export function layoutPpt(
  d: ChartData,
  W: number,
  H: number,
  measure: Measure,
  /** Plots a chart with a third dimension (`ppt3d.ts`). */
  deep?: (c: Cx, area: Rect) => void,
  valueFirst = false,
): Mark[] {
  const c: Cx = {
    d,
    valueFirst,
    W,
    H,
    out: [],
    pt: (v) => v * d.unit,
    m: (t, s) => Math.max(0, Math.min(100_000, fin(measure(t, s)))),
    size: (s) => Math.min(400, Math.max(4, fin(d.texts[s]?.fontSizePx, 18))),
    style: (i) => (i !== undefined && i >= 0 && i < d.texts.length ? i : 0),
  };
  if (d.area && (d.area.fill !== undefined || d.area.line !== undefined))
    c.out.push({ k: 'rect', role: 'area', x: 0, y: 0, w: W, h: H, ...pick(d.area) });
  // A margin never takes more than a tenth of a small chart's side.
  const mx = Math.min(c.pt(MARGIN), W / 10);
  const my = Math.min(c.pt(MARGIN), H / 10);
  let top = my;
  const title = d.title;
  let titled = 0;
  if (title?.text.trim()) {
    const st = c.style(title.style);
    const F = c.size(st);
    const lines = wrapLabel(title.text.trim(), W * 0.8, 6, (t) => c.m(t, st));
    const y0 = title.at ? title.at.y * H : Math.min(c.pt(EDGE), H / 10);
    const w = Math.max(...lines.map((l) => c.m(l, st)));
    for (const [i, l] of lines.entries())
      c.out.push({
        k: 'text',
        text: l,
        x: title.at ? title.at.x * W + w / 2 : W / 2,
        y: y0 + (ASCENT + i * LINE) * F,
        style: st,
        align: 'center',
        base: 'alphabetic',
      });
    if (!title.overlay) {
      titled = Math.min(H / 2, y0 + lines.length * LINE * F + Math.min(c.pt(TITLE_GAP), H / 10)) - top;
      if (title.at && title.at.y > 0.3) titled = 0;
      titled = Math.max(0, titled);
      top += titled;
    }
  }
  const area = legend(c, { x: mx, y: top, w: Math.max(0, W - 2 * mx), h: Math.max(0, H - my - top) });
  const g = d.groups[0]!;
  if (d.view && deep) deep(c, area);
  else if (d.groups.every(isPie)) pie(c, g, area);
  else if (g.kind === 'radar') radar(c, area);
  else axes(c, area, titled, my);
  return c.out;
}

function plotBox(c: Cx, r: Rect): void {
  const b = c.d.plot?.box;
  if (b && (b.fill !== undefined || b.line !== undefined))
    c.out.push({ k: 'rect', role: 'plot', ...r, ...pick(b) });
}

/** The plot's own place when the chart gives one: its inner box, or the box its labels are in too. */
function ownPlot(c: Cx): { rect: Rect; inner: boolean } | undefined {
  const at = c.d.plot?.at;
  if (!at || !(at.w > 0) || !(at.h > 0)) return undefined;
  return { rect: { x: at.x * c.W, y: at.y * c.H, w: at.w * c.W, h: at.h * c.H }, inner: at.inner };
}

type Labels = NonNullable<Series['labels']>;
export const labelsOf = (g: Group, s: Series): Labels | undefined => {
  const l = s.labels ?? g.labels;
  return l?.show.length ? l : undefined;
};

export function labelText(
  c: Cx,
  l: Labels,
  v: number,
  pct: number | undefined,
  cat: string,
  s: Series,
  size?: number,
): string {
  const code = c.d.fmts?.[l.fmt ?? s.fmt ?? -1];
  const parts: string[] = [];
  // PowerPoint's own order, whatever the list's: series, category, value, percent. A progress chart's: amount, goal.
  if (c.valueFirst && cat) return [formatValue(v, code), cat].join(l.sep ?? ', ').slice(0, 200);
  if (l.show.includes('series') && s.name) parts.push(s.name);
  if (l.show.includes('category') && cat) parts.push(cat);
  if (l.show.includes('value')) parts.push(formatValue(v, code));
  if (l.show.includes('size') && size !== undefined) parts.push(formatValue(size, undefined));
  if (l.show.includes('percent') && pct !== undefined)
    parts.push(formatValue(pct, l.fmt !== undefined && code?.includes('%') ? code : '0%'));
  return parts
    .filter(Boolean)
    .join(l.sep ?? ', ')
    .slice(0, 200);
}

/** The most lines a data label is broken into. */
const LABEL_LINES = 6;

/** A data label block against (x, y): `ax` -1 left of it, 0 centred on it, 1 right of it; `ay` -1 above, 1 below. */
export function dataLabel(
  c: Cx,
  l: Labels,
  s: string,
  x: number,
  y: number,
  ax: -1 | 0 | 1,
  ay: -1 | 0 | 1,
  to: Mark[],
  key?: { fill?: number | undefined; line?: number | undefined },
): void {
  if (!s) return;
  const st = c.style(l.text);
  const F = c.size(st);
  const lines = wrapLabel(s, c.W / 5, LABEL_LINES, (t) => c.m(t, st));
  const w = Math.max(...lines.map((t) => c.m(t, st)));
  const kw = key ? (KEY + 0.45) * F : 0;
  const h = lines.length * LINE * F;
  const cx = x + ax * (c.pt(INSET_X) + (w + kw) / 2) + kw / 2;
  const cy = y + ay * (c.pt(INSET_Y) + h / 2);
  for (const [i, t] of lines.entries())
    text(c, t, cx, cy + (i - (lines.length - 1) / 2) * LINE * F, st, 'center', to);
  if (key) {
    const k = KEY * F;
    to.push({
      k: 'rect',
      role: 'key',
      x: cx - w / 2 - kw,
      y: cy - h / 2 + (LINE * F - k) / 2,
      w: k,
      h: k,
      ...pick(key),
    });
  }
}

function pie(c: Cx, g: Group, area0: Rect): void {
  const s = g.series[0]!;
  const own = ownPlot(c);
  const area = own?.rect ?? area0;
  plotBox(c, area);
  const vals = s.values.map((v) => Math.max(0, fin(v)));
  const sum = vals.reduce((a, b) => a + b, 0);
  const l = labelsOf(g, s);
  const out = l?.pos === 'outEnd';
  let most = 0;
  for (let i = 0; i < vals.length; i++)
    most = Math.max(most, fin(s.points?.find((p) => p[0] === i)?.[1].explode ?? s.explode));
  const lab = out ? c.size(c.style(l.text)) * LINE + c.pt(INSET_Y) : 0;
  const r =
    (Math.max(0, Math.min(area.w, area.h) / 2 - lab) / (1 + most)) *
    (g.kind === 'doughnut' && !own ? DOUGHNUT : 1);
  if (!(sum > 0) || !(r > 0)) return;
  const cx = area.x + area.w / 2;
  const cy = area.y + area.h / 2;
  const r0 = g.kind === 'doughnut' ? (r * Math.min(90, Math.max(1, fin(g.hole, 50)))) / 100 : 0;
  let a = -Math.PI / 2 + (fin(g.firstAngle) * Math.PI) / 180;
  const labels: Mark[] = [];
  for (const [i, v] of vals.entries()) {
    if (!(v > 0)) continue;
    const span = (v / sum) * Math.PI * 2;
    const mid = a + span / 2;
    const p = s.points?.find((q) => q[0] === i)?.[1];
    const push = fin(p?.explode ?? s.explode) * r;
    const fill = pointFill(c.d, g, s, 0, i);
    const x0 = cx + Math.cos(mid) * push;
    const y0 = cy + Math.sin(mid) * push;
    c.out.push({
      k: 'arc',
      role: 'data',
      cx: x0,
      cy: y0,
      r,
      r0,
      a0: a,
      a1: a + span,
      ...pick({ fill, line: p?.line ?? s.line }),
    });
    if (l) {
      const at = out ? r + lab * 0.6 : r0 ? (r + r0) / 2 : l.pos === 'ctr' ? r / 2 : r * 0.72;
      const t = labelText(c, l, v, v / sum, c.d.categories?.[i] ?? '', s);
      const side = out ? (Math.cos(mid) > 0.3 ? 1 : Math.cos(mid) < -0.3 ? -1 : 0) : 0;
      dataLabel(
        c,
        l,
        t,
        x0 + Math.cos(mid) * at - side * c.pt(INSET_X),
        y0 + Math.sin(mid) * at,
        side,
        0,
        labels,
        l.key ? { fill } : undefined,
      );
    }
    a += span;
  }
  c.out.push(...labels);
}

const seg = (
  role: 'grid' | 'axis',
  line: number | undefined,
  x0: number,
  y0: number,
  x1: number,
  y1: number,
): Shape[] =>
  line === undefined
    ? []
    : [
        {
          k: 'path',
          role,
          closed: false,
          line,
          pts: [
            [x0, y0],
            [x1, y1],
          ],
        },
      ];

function radar(c: Cx, area0: Rect): void {
  const { d } = c;
  const g = d.groups[0]!;
  const own = ownPlot(c);
  const area = own?.rect ?? area0;
  const cat = catAxisOf(d);
  const val = d.axes?.find((a) => a.kind === 'val');
  const cats = d.categories ?? [];
  const n = Math.min(1024, Math.max(3, cats.length, ...g.series.map((s) => s.values.length)));
  const cs = c.style(cat?.text);
  const CF = c.size(cs);
  const vs = c.style(val?.text);
  const VF = c.size(vs);
  const showCat = !cat?.hidden && (cat?.labels ?? 'nextTo') !== 'none';
  const names = showCat ? Array.from({ length: n }, (_, i) => clip(cats[i] ?? '')) : [];
  const widest = Math.max(0, ...names.map((t) => c.m(t, cs)));
  const roomY = showCat ? CF * 1.29 : 0;
  const roomX = showCat ? widest + CF * 0.25 : 0;
  const R = Math.max(
    0,
    own?.inner ? Math.min(area.w, area.h) / 2 : Math.min(area.h / 2 - roomY, area.w / 2 - roomX),
  );
  if (!(R > 0)) return;
  const x = area.x + area.w / 2;
  const y = area.y + area.h / 2;
  let lo = 0;
  let hi = 0;
  for (const s of g.series)
    for (const v of s.values) {
      lo = Math.min(lo, fin(v));
      hi = Math.max(hi, fin(v));
    }
  const scale = pptScale(lo, hi, {
    room: R / (VF * STEP_RADAR),
    min: val?.min,
    max: val?.max,
    major: val?.major,
  });
  const ticks = ticksOf(scale);
  const at = (i: number, v: number): [number, number] => {
    const f = ((Math.min(scale.max, Math.max(scale.min, v)) - scale.min) / (scale.max - scale.min)) * R;
    const a = -Math.PI / 2 + (i / n) * Math.PI * 2;
    return [x + Math.cos(a) * f, y + Math.sin(a) * f];
  };
  const spokes: Shape[] = [];
  const line = val?.hidden ? undefined : val?.line;
  if (line !== undefined)
    for (let i = 0; i < Math.min(n, 128); i++) {
      const p = at(i, scale.max);
      spokes.push(...seg('axis', line, x, y, p[0], p[1]));
    }
  if (val?.grid !== undefined)
    for (const t of ticks.slice(1))
      c.out.push({
        k: 'path',
        role: 'grid',
        closed: true,
        line: val.grid,
        pts: Array.from({ length: n }, (_, i) => at(i, t)),
      });
  const filled = g.style === 'filled';
  if (!filled) c.out.push(...spokes);
  const markers: Shape[] = [];
  for (const [si, s] of g.series.entries()) {
    const pts: [number, number][] = [];
    for (let i = 0; i < n; i++) {
      const v = s.values[i];
      if (typeof v === 'number' && Number.isFinite(v)) pts.push(at(i, v));
      else if (d.blanks === 'zero' || filled) pts.push(at(i, scale.min));
    }
    if (pts.length < 2) continue;
    c.out.push({
      k: 'path',
      role: 'data',
      closed: true,
      pts,
      ...(filled
        ? pick({ fill: pointFill(d, g, s, si, -1), line: s.line })
        : pick({ line: lineOf(d, s, si) })),
    });
    const mk = filled ? undefined : markerOf(c, s);
    if (mk) for (const p of pts) markers.push(...markerMarks(mk.symbol, p[0], p[1], mk.size, mk, 'data'));
  }
  c.out.push(...markers);
  if (filled) c.out.push(...spokes);
  if (!val?.hidden && (val?.labels ?? 'nextTo') !== 'none') {
    const fmt = d.fmts?.[val?.fmt ?? g.series[0]?.fmt ?? -1];
    const gap = outside(val?.majorTick) ? GAP_X * VF : VF * (GAP_X - TICK);
    for (const t of ticks) text(c, formatValue(t, fmt), x - gap, at(0, t)[1], vs, 'right');
  }
  for (const [i, t] of names.entries()) {
    if (!t) continue;
    const a = -Math.PI / 2 + (i / n) * Math.PI * 2;
    const cos = Math.cos(a);
    const sin = Math.sin(a);
    const px = x + cos * R;
    const py = y + sin * R;
    if (Math.abs(cos) < 0.05) text(c, t, px, py + (sin < 0 ? -CF * 0.83 : CF * 0.92), cs, 'center');
    else
      text(
        c,
        t,
        px + Math.sign(cos) * CF * 0.2,
        py + (sin > 0.05 ? CF * 0.1 : 0),
        cs,
        cos > 0 ? 'left' : 'right',
      );
  }
}

/** A value range per category of a stacked or percent group, or of plain series. */
export function rangeOf(
  groups: Group[],
  n: number,
): { lo: number; hi: number; near: boolean; percent: boolean } {
  let lo = Number.POSITIVE_INFINITY;
  let hi = Number.NEGATIVE_INFINITY;
  let near = true;
  let percent = groups.length > 0;
  for (const g of groups) {
    const stacked = g.grouping === 'stacked' || g.grouping === 'percent';
    if (g.grouping !== 'percent') percent = false;
    if (!stacked) {
      if (g.kind === 'area') near = false;
      for (const s of g.series)
        for (const v of s.values)
          if (typeof v === 'number' && Number.isFinite(v)) {
            lo = Math.min(lo, v);
            hi = Math.max(hi, v);
          }
      continue;
    }
    near = false;
    const sums = stackSums(g, n);
    for (let i = 0; i < n; i++) {
      const [pos, neg, tot] = sums[i]!;
      const k = g.grouping === 'percent' ? (tot > 0 ? 100 / tot : 0) : 1;
      if (g.kind === 'bar') {
        hi = Math.max(hi, pos * k);
        lo = Math.min(lo, neg * k);
      } else {
        // Lines and areas add up in order, whatever the sign.
        let run = 0;
        for (const s of g.series) {
          run += fin(s.values[i]);
          hi = Math.max(hi, run * k);
          lo = Math.min(lo, run * k);
        }
      }
    }
  }
  return { lo: Number.isFinite(lo) ? lo : 0, hi: Number.isFinite(hi) ? hi : 0, near, percent };
}

/** Per category: the sum of the positive values, of the negative ones, and of all their sizes. */
export function stackSums(g: Group, n: number): [number, number, number][] {
  const out: [number, number, number][] = Array.from({ length: n }, () => [0, 0, 0]);
  for (const s of g.series)
    for (let i = 0; i < n; i++) {
      const v = fin(s.values[i]);
      const e = out[i]!;
      if (v >= 0) e[0] += v;
      else e[1] += v;
      e[2] += Math.abs(v);
    }
  return out;
}

/** One axis of the plot, whichever way it runs. */
interface Dim {
  ax: Axis | undefined;
  /** A value scale, or `n` categories. */
  scale?: Scale;
  ticks: number[];
  n: number;
  /** Categories: points at the bands' middles, else at their ends (area charts). */
  between: boolean;
  /** A date axis: the day each category stands on, of `n` days, and the days that have a tick and a label. */
  days?: { at: number[]; ticks: number[] };
  labels: string[];
  st: number;
  F: number;
  show: boolean;
  flip: boolean;
}

/** The share of the axis (0 its start, 1 its end) where value or category `v` lies. */
function share(a: Dim, v: number): number {
  let f: number;
  if (a.scale)
    f = (Math.min(a.scale.max, Math.max(a.scale.min, v)) - a.scale.min) / (a.scale.max - a.scale.min);
  else {
    const u = a.days ? (a.days.at[v] ?? 0) : v;
    f = a.between ? (u + 0.5) / a.n : a.n > 1 ? u / (a.n - 1) : 0.5;
  }
  return a.flip ? 1 - f : f;
}

/** Where label `i` of an axis stands. */
function placeOf(a: Dim, i: number): number {
  if (a.scale) return share(a, a.ticks[i]!);
  if (!a.days) return share(a, i);
  const t = a.days.ticks[i]!;
  const f = a.between ? (t + 0.5) / a.n : a.n > 1 ? t / (a.n - 1) : 0.5;
  return a.flip ? 1 - f : f;
}

/** The share of `along` where the axis that crosses it stands (`crosses` is stored on the crossing axis). */
function crossing(along: Dim, crossed: Dim): number {
  const how = crossed.ax?.crosses;
  let f: number;
  if (along.scale) {
    const { min, max } = along.scale;
    const at = crossed.ax?.crossesAt;
    const v = how === 'max' ? max : how === 'min' ? min : at !== undefined ? at : 0;
    return share(along, v);
  }
  f = how === 'max' ? 1 : 0;
  if (along.flip) f = 1 - f;
  return f;
}

function axes(c: Cx, area0: Rect, titled: number, my: number): void {
  const { d } = c;
  const groups = d.groups.filter((g) => !isPie(g) && g.kind !== 'radar');
  if (!groups.length) return;
  const xy = groups.every((g) => g.kind === 'scatter' || g.kind === 'bubble');
  const across = !xy && groups.some((g) => g.kind === 'bar' && g.dir === 'bar');
  const vals = (d.axes ?? []).filter((a) => a.kind === 'val' && !a.set);
  const valAx = xy ? (vals.find((a) => a.dim === 'y') ?? vals[1]) : vals[0];
  const otherAx = xy ? vals.find((a) => a !== valAx) : catAxisOf(d);
  const cats = d.categories ?? [];
  const n = Math.max(1, cats.length, ...groups.flatMap((g) => g.series.map((s) => s.values.length)));
  const shown = (a: Axis | undefined) => !a?.hidden && (a?.labels ?? 'nextTo') !== 'none';

  // ── Scales ──
  const vst = c.style(valAx?.text);
  const ost = c.style(otherAx?.text);
  const VF = c.size(vst);
  const OF = c.size(ost);
  const foot = (F: number, lines: number) => GAP_Y * F + LINE * F * lines + Math.min(c.pt(FOOT), c.H / 10);
  // The height a value axis up the side has, as if untitled (PowerPoint picks its steps before the title takes room).
  const tall =
    area0.h +
    titled -
    (shown(valAx) ? VF * HALF_DIGIT : 0) -
    (shown(otherAx) ? foot(OF, 1) - my : shown(valAx) ? VF * HALF_DIGIT : 0);
  const inside0 = (v: number) =>
    v < 0 && shown(otherAx) && (otherAx?.labels ?? 'nextTo') === 'nextTo' ? 1.33 : 0;
  // Below-zero values take the labels under the zero line into the plot, which is then taller.
  const upRoom = (from: number) => ((tall + inside0(from) * OF) / VF + STEP_SLACK) / STEP_UP;
  const acrossRoom = (F: number) => c.W / (F * STEP_ACROSS);
  const range = rangeOf(groups, n);
  let lo = range.lo;
  let hi = range.hi;
  let oScale: Scale | undefined;
  let biggest = 0;
  let maxR = 0;
  if (xy) {
    let xl = Number.POSITIVE_INFINITY;
    let xh = Number.NEGATIVE_INFINITY;
    for (const g of groups)
      for (const s of g.series) {
        for (let i = 0; i < s.values.length; i++) {
          const x = xOf(s, i);
          if (x === undefined) continue;
          xl = Math.min(xl, x);
          xh = Math.max(xh, x);
        }
        for (const z of s.size ?? []) biggest = Math.max(biggest, fin(z));
      }
    if (!Number.isFinite(xl)) {
      xl = 0;
      xh = 1;
    }
    const bubbles = groups.some((g) => g.kind === 'bubble');
    maxR = bubbles
      ? (Math.max(0, Math.min(area0.w, c.H - 2 * OF)) / 8) * BUBBLE * fin(groups[0]!.scale, 1)
      : 0;
    const across1 = (from: number, to: number) =>
      pptScale(from, to, {
        room: acrossRoom(OF),
        min: otherAx?.min,
        max: otherAx?.max,
        major: otherAx?.major,
        near: !bubbles,
        zero: bubbles,
      });
    oScale = across1(xl, xh);
    if (bubbles && biggest > 0) {
      // Bubbles reach past their middles: the ends move out by the largest one's radius, in the values of the axes
      // that fit the points alone. The headroom is the points' (`reach`), so it is not added again.
      const ys = pptScale(lo, hi, {
        room: upRoom(lo),
        min: valAx?.min,
        max: valAx?.max,
        major: valAx?.major,
      });
      const label = shown(valAx) ? c.m(formatValue(ys.max, undefined), vst) * 1.5 + GAP_X * VF : 0;
      const kx = (oScale.max - oScale.min) / Math.max(1, area0.w - label);
      const ky = (ys.max - ys.min) / Math.max(1, tall);
      const reach = (from: number, to: number, r: number): [number, number] => {
        const top = to + (to - Math.min(0, from)) * HEADROOM + r;
        return [from - r, top / (1 + HEADROOM)];
      };
      const [xa, xb] = reach(xl, xh, maxR * kx);
      oScale = across1(xa, xb + Math.min(0, xa) * (HEADROOM / (1 + HEADROOM)));
      const [ya, yb] = reach(lo, hi, maxR * ky);
      lo = ya;
      hi = yb + Math.min(0, ya) * (HEADROOM / (1 + HEADROOM));
    }
  }
  const vScale = pptScale(lo, hi, {
    room: across ? acrossRoom(VF) : upRoom(lo),
    percent: range.percent,
    min: valAx?.min,
    max: valAx?.max,
    major: valAx?.major,
    near: xy ? maxR === 0 : range.near,
    zero: maxR > 0,
  });
  const fmtOf = (a: Axis | undefined, s: Series | undefined) => d.fmts?.[a?.fmt ?? s?.fmt ?? -1];
  const vFmt = fmtOf(valAx, groups[0]!.series[0]);
  const vTicks = ticksOf(vScale);
  const val: Dim = {
    ax: valAx,
    scale: vScale,
    ticks: vTicks,
    n: 0,
    between: false,
    labels: vTicks.map((t) =>
      range.percent ? formatValue(t / 100, vFmt?.includes('%') ? vFmt : '0%') : formatValue(t, vFmt),
    ),
    st: vst,
    F: VF,
    show: shown(valAx),
    flip: valAx?.reverse === true,
  };
  const between = xy
    ? false
    : groups.some((g) => g.kind === 'bar') || (valAx?.between ?? !groups.every((g) => g.kind === 'area'));
  const oTicks = oScale ? ticksOf(oScale) : [];
  const dayAt = !xy && otherAx?.days?.length ? otherAx.days : undefined;
  const dayTicks = dayAt ? (otherAx?.dayTicks ?? []) : [];
  const dayText = new Map(dayTicks);
  const slots = dayAt ? Math.max(1, ...dayAt.map((v) => v + 1)) : n;
  const other: Dim = {
    ax: otherAx,
    ...(oScale ? { scale: oScale } : {}),
    ticks: oTicks,
    n: slots,
    between,
    ...(dayAt ? { days: { at: dayAt, ticks: dayTicks.map((t) => t[0]) } } : {}),
    labels: oScale
      ? oTicks.map((t) => formatValue(t, d.fmts?.[otherAx?.fmt ?? -1]))
      : dayAt
        ? dayTicks.map((t) => clip(dayText.get(t[0]) ?? ''))
        : Array.from({ length: n }, (_, i) => clip(cats[i] ?? (cats.length ? '' : String(i + 1)))),
    st: ost,
    F: OF,
    show: shown(otherAx),
    flip: otherAx?.reverse === true,
  };
  // The axis along the bottom and the one up the side; the side's shares run upward.
  const bx = across ? val : other;
  const sy = across ? other : val;

  // ── The plot's box ──
  let area = area0;
  const titles: Mark[] = [];
  area = axisTitle(c, sy.ax, area, true, titles);
  area = axisTitle(c, bx.ax, area, false, titles);
  const own = ownPlot(c);
  if (own && !own.inner) area = own.rect;
  const atX = crossing(bx, sy);
  const atY = crossing(sy, bx);
  // Labels keep to their side: beside the axis, or at the plot's low or high end.
  const sideOf = (a: Dim, cross: number, other: Dim): { at: number; far: boolean } => {
    const l = a.ax?.labels ?? 'nextTo';
    const far0 =
      other.flip && a.ax?.crosses !== 'max' ? cross >= 1 - 1e-9 : a.ax?.crosses === 'max' && !other.flip;
    if (l === 'low') return { at: other.flip ? 1 : 0, far: other.flip };
    if (l === 'high') return { at: other.flip ? 0 : 1, far: !other.flip };
    return { at: cross, far: far0 };
  };
  const sideL = sideOf(sy, atX, bx);
  const baseL = sideOf(bx, atY, sy);
  const width = (a: Dim) => Math.max(0, ...a.labels.map((t) => c.m(t, a.st)));
  const gapX = (a: Dim) =>
    (a.ax?.majorTick === 'out' || a.ax?.majorTick === 'cross' ? GAP_X : GAP_X - TICK) * a.F;
  const edge = Math.min(c.pt(EDGE), c.W / 20);
  const mx = area0.x;
  const sideW = sy.show ? Math.min(area.w / 2, width(sy)) : 0;
  const sideNeed = sy.show ? sideW + gapX(sy) - (mx - edge) : 0;
  // Labels centred on the ends of a value axis (or of points at the ends) overhang the plot.
  const overhang = (a: Dim, end: 0 | 1) => {
    if (!a.show || (a.between && !a.scale)) return 0;
    const i = end !== (a.flip ? 1 : 0) ? a.labels.length - 1 : 0;
    return c.m(a.labels[i] ?? '', a.st) / 2;
  };
  const span = (
    from: number,
    to: number,
    cross: number,
    far: boolean,
    need: number,
    lowPad: number,
    highPad: number,
  ) => {
    // [from, to] with pads at both ends, and `need` between the labels' axis (at share `cross`) and their side.
    let a = from + lowPad;
    let b = to - highPad;
    if (need > 0) {
      if (!far && cross < 1) a = Math.max(a, (from + need - cross * b) / (1 - cross));
      else if (far && cross > 0) b = Math.min(b, (to - need - (1 - cross) * a) / cross);
    }
    return b > a ? [a, b] : [a, a];
  };
  const [x0, x1] = span(
    area.x,
    area.x + area.w,
    sideL.at,
    sideL.far,
    sideNeed,
    overhang(bx, 0),
    overhang(bx, 1),
  ) as [number, number];
  // The categories' labels along the bottom are broken into lines their band holds, or thinned out.
  const bandW =
    (x1 - x0) / (bx.scale ? Math.max(1, bx.ticks.length - 1) : bx.between ? bx.n : Math.max(1, bx.n - 1));
  let lines: string[][] = bx.labels.map((t) => [t]);
  let skip = bx.ax?.skip ?? 1;
  if (bx.show && !bx.scale && !bx.days) {
    const m = (t: string) => c.m(t, bx.st);
    if (bx.labels.some((t) => m(t) > bandW)) {
      lines = bandLabels(bx.labels, bandW, m);
      const wide = Math.max(0, ...lines.flat().map(m));
      if (bx.ax?.skip === undefined) skip = Math.max(1, Math.ceil(wide / Math.max(1, bandW) - 0.02));
      if (skip > 1) lines = bx.labels.map((t) => [t]);
      if (skip > 1 && bx.ax?.skip === undefined)
        skip = Math.max(1, Math.ceil(Math.max(0, ...bx.labels.map(m)) / Math.max(1, bandW) - 0.02));
    }
  }
  const deep = bx.show ? Math.max(1, ...lines.map((l) => l.length)) : 0;
  const footNeed = bx.show ? foot(bx.F, deep) - Math.min(my, foot(bx.F, 1)) : 0;
  const half = sy.show && (sy.scale || !sy.between) ? sy.F * HALF_DIGIT : 0;
  // Upward: shares from the bottom (0) to the top (1), so the span is mirrored.
  const [b0, b1] = span(-(area.y + area.h), -area.y, baseL.at, baseL.far, footNeed, half, half) as [
    number,
    number,
  ];
  let plot: Rect = { x: x0, y: -b1, w: x1 - x0, h: b1 - b0 };
  if (own?.inner) plot = own.rect;
  plotBox(c, plot);
  const X = (f: number) => plot.x + f * plot.w;
  const Y = (f: number) => plot.y + plot.h - f * plot.h;

  // ── Gridlines ──
  const marksOf = (a: Dim): number[] => {
    if (a.scale) return a.ticks.map((t) => share(a, t));
    if (a.days) return a.days.ticks.map((t) => (a.between ? t / a.n : a.n > 1 ? t / (a.n - 1) : 0.5));
    const k = a.between ? a.n + 1 : a.n;
    const every = a === bx ? Math.max(1, skip) : 1;
    const out: number[] = [];
    for (let i = 0; i < k && out.length < 1025; i += every)
      out.push(a.between ? i / a.n : a.n > 1 ? i / (a.n - 1) : 0.5);
    return out;
  };
  for (const f of bx.ax?.grid !== undefined ? marksOf(bx) : [])
    c.out.push(...seg('grid', bx.ax!.grid, X(f), plot.y, X(f), plot.y + plot.h));
  for (const f of sy.ax?.grid !== undefined ? marksOf(sy) : [])
    c.out.push(...seg('grid', sy.ax!.grid, plot.x, Y(f), plot.x + plot.w, Y(f)));

  // ── Data under the axis lines ──
  const labels: Mark[] = [];
  const over: Shape[] = [];
  const under = c.out.length;
  /** The point of category (or x value) `u` and value `v`. */
  const P = (u: number, v: number): [number, number] => {
    const a = share(other, u);
    const b = share(val, v);
    return across ? [X(b), Y(a)] : [X(a), Y(b)];
  };
  const zero = Math.min(
    vScale.max,
    Math.max(vScale.min, valAx && otherAx?.crossesAt !== undefined ? otherAx.crossesAt : 0),
  );
  for (const g of groups) if (g.kind === 'area') areas(c, g, n, P, zero, labels);
  for (const g of groups) if (g.kind === 'bar') bars(c, g, n, { across, other, val, plot, zero }, labels);
  for (const g of groups) if (g.kind === 'bubble') bubbles(c, g, P, biggest, maxR, plot, labels);
  for (const g of groups) if (g.kind === 'line' || g.kind === 'scatter') linesOf(c, g, n, P, over, labels);

  // Bubbles go over the axes, as lines and markers do.
  if (maxR > 0) over.push(...(c.out.splice(under) as Shape[]));

  // ── Axis lines, tick marks and labels ──
  const tick = TICK;
  if (bx.ax && !bx.ax.hidden && bx.ax.line !== undefined) {
    const y = Y(atY);
    c.out.push(...seg('axis', bx.ax.line, plot.x, y, plot.x + plot.w, y));
    const t = bx.ax.majorTick;
    const down = baseL.far ? -1 : 1;
    if (outside(t) || inside(t))
      for (const f of marksOf(bx))
        c.out.push(
          ...seg(
            'axis',
            bx.ax.line,
            X(f),
            y - (inside(t) ? down * tick * bx.F : 0),
            X(f),
            y + (outside(t) ? down * tick * bx.F : 0),
          ),
        );
  }
  if (sy.ax && !sy.ax.hidden && sy.ax.line !== undefined) {
    const x = X(atX);
    c.out.push(...seg('axis', sy.ax.line, x, plot.y, x, plot.y + plot.h));
    const t = sy.ax.majorTick;
    const back = sideL.far ? 1 : -1;
    if (outside(t) || inside(t))
      for (const f of marksOf(sy))
        c.out.push(
          ...seg(
            'axis',
            sy.ax.line,
            x - (inside(t) ? back * tick * sy.F : 0),
            Y(f),
            x + (outside(t) ? back * tick * sy.F : 0),
            Y(f),
          ),
        );
  }
  c.out.push(...over);
  if (bx.show) {
    const y = Y(baseL.at);
    const first = baseL.far
      ? y - (GAP_Y + LINE - ASCENT + HALF_DIGIT) * bx.F - (deep - 1) * LINE * bx.F
      : y + (GAP_Y + ASCENT - HALF_DIGIT) * bx.F;
    for (const [i, ls] of lines.entries()) {
      if (!bx.scale && i % Math.max(1, skip)) continue;
      const x = X(placeOf(bx, i));
      for (const [k, t] of ls.entries()) text(c, t, x, first + k * LINE * bx.F, bx.st, 'center');
    }
  }
  if (sy.show) {
    const x = X(sideL.at) + (sideL.far ? gapX(sy) : -gapX(sy));
    const every = sy.scale ? 1 : (sy.ax?.skip ?? Math.max(1, Math.ceil((sy.n * sy.F) / Math.max(1, plot.h))));
    for (const [i, t] of sy.labels.entries()) {
      if (i % every) continue;
      text(c, t, x, Y(placeOf(sy, i)), sy.st, sideL.far ? 'left' : 'right');
    }
  }
  // An axis title stands at its plot's middle.
  for (const t of titles)
    if (t.k === 'text')
      c.out.push(t.turn ? { ...t, y: plot.y + plot.h / 2 } : { ...t, x: plot.x + plot.w / 2 });
  c.out.push(...labels);
}

/** An axis's title at its side of `area` (turned up the side); what is left of `area`. */
function axisTitle(c: Cx, ax: Axis | undefined, area: Rect, side: boolean, to: Mark[]): Rect {
  const t = ax?.title?.text.trim();
  if (!ax || !t || ax.hidden) return area;
  const st = c.style(ax.title!.style);
  const F = c.size(st);
  const room = LINE * F + F * 0.4;
  const far = side ? ax.pos === 'r' : ax.pos === 't';
  const base = {
    k: 'text' as const,
    text: clip(t),
    style: st,
    align: 'center' as const,
    base: 'middle' as const,
  };
  if (side) {
    to.push({
      ...base,
      x: far ? area.x + area.w - (LINE * F) / 2 : area.x + (LINE * F) / 2,
      y: 0,
      turn: true,
    });
    return { ...area, x: far ? area.x : area.x + room, w: Math.max(0, area.w - room) };
  }
  to.push({ ...base, x: 0, y: far ? area.y + (LINE * F) / 2 : area.y + area.h - (LINE * F) / 2 });
  return { ...area, y: far ? area.y + room : area.y, h: Math.max(0, area.h - room) };
}

/** A scatter or bubble point's x: its own, else its place in the list (1 first). */
function xOf(s: Series, i: number): number | undefined {
  if (!s.x) return i + 1;
  const x = s.x[i];
  return typeof x === 'number' && Number.isFinite(x) ? x : undefined;
}

/** A bubble's radius: its area by its size, the largest at `maxR`. */
function bubbleR(s: Series, i: number, biggest: number, maxR: number): number {
  const z = fin(s.size?.[i], 0);
  return z > 0 && biggest > 0 ? Math.sqrt(z / biggest) * maxR : 0;
}

type Place = (u: number, v: number) => [number, number];

function bubbles(
  c: Cx,
  g: Group,
  P: Place,
  biggest: number,
  maxR: number,
  _plot: Rect,
  labels: Mark[],
): void {
  for (const [si, s] of g.series.entries())
    for (let i = 0; i < s.values.length; i++) {
      const x = xOf(s, i);
      const v = s.values[i];
      const r = bubbleR(s, i, biggest, maxR);
      if (x === undefined || typeof v !== 'number' || !(r > 0)) continue;
      const [px, py] = P(x, v);
      const fill = pointFill(c.d, g, s, si, i);
      c.out.push({
        k: 'arc',
        role: 'data',
        cx: px,
        cy: py,
        r,
        r0: 0,
        a0: 0,
        a1: Math.PI * 2,
        ...pick({ fill, line: s.line }),
      });
      const l = labelsOf(g, s);
      if (l)
        dataLabel(
          c,
          l,
          labelText(c, l, v, undefined, formatValue(x, undefined), s, fin(s.size?.[i])),
          px,
          py,
          0,
          0,
          labels,
        );
    }
}

function areas(c: Cx, g: Group, n: number, P: Place, zero: number, labels: Mark[]): void {
  const stacked = g.grouping === 'stacked' || g.grouping === 'percent';
  const tot = g.grouping === 'percent' ? stackSums(g, n) : undefined;
  let below = new Array<number>(n).fill(0);
  for (const [si, s] of g.series.entries()) {
    const now = below.map((b, i) => {
      const v = fin(s.values[i]);
      const t = tot?.[i]?.[2] ?? 0;
      return stacked ? b + (tot ? (t > 0 ? (v / t) * 100 : 0) : v) : v;
    });
    const pts: [number, number][] = now.map((v, i) => P(i, v));
    if (stacked && si > 0) for (let i = n - 1; i >= 0; i--) pts.push(P(i, below[i]!));
    else pts.push(P(n - 1, zero), P(0, zero));
    if (n > 1)
      c.out.push({
        k: 'path',
        role: 'data',
        closed: true,
        pts,
        ...pick({ fill: pointFill(c.d, g, s, si, -1), line: s.line }),
      });
    const l = labelsOf(g, s);
    if (l)
      for (let i = 0; i < n; i++) {
        const raw = s.values[i];
        if (typeof raw !== 'number') continue;
        const [x, y1] = P(i, now[i]!);
        const y0 = P(i, stacked ? below[i]! : zero)[1];
        dataLabel(
          c,
          l,
          labelText(c, l, raw, undefined, c.d.categories?.[i] ?? '', s),
          x,
          (y0 + y1) / 2,
          0,
          0,
          labels,
        );
      }
    below = now;
  }
}

function linesOf(c: Cx, g: Group, n: number, P: Place, over: Shape[], labels: Mark[]): void {
  const { d } = c;
  const xy = g.kind === 'scatter';
  const stacked = !xy && (g.grouping === 'stacked' || g.grouping === 'percent');
  const tot = g.grouping === 'percent' ? stackSums(g, n) : undefined;
  const run = new Array<number>(n).fill(0);
  for (const [si, s] of g.series.entries()) {
    const pieces: [number, number][][] = [[]];
    const pts: { p: [number, number]; i: number; v: number }[] = [];
    const count = xy ? s.values.length : n;
    for (let i = 0; i < count; i++) {
      const raw = s.values[i];
      const ok = typeof raw === 'number' && Number.isFinite(raw);
      const x = xy ? xOf(s, i) : i;
      const v = ok ? raw : d.blanks === 'zero' || stacked ? 0 : undefined;
      if (v === undefined || x === undefined) {
        if (d.blanks !== 'span' && pieces[pieces.length - 1]!.length) pieces.push([]);
        continue;
      }
      let at = v;
      if (stacked) {
        const t = tot?.[i]?.[2] ?? 0;
        run[i]! += tot ? (t > 0 ? (v / t) * 100 : 0) : v;
        at = run[i]!;
      }
      const p = P(x, at);
      pieces[pieces.length - 1]!.push(p);
      if (ok) pts.push({ p, i, v });
    }
    const line = xy ? s.line : lineOf(d, s, si);
    if (line !== undefined)
      for (const piece of pieces)
        if (piece.length > 1)
          over.push({
            k: 'path',
            role: 'data',
            closed: false,
            pts: s.smooth ? smoothed(piece) : piece,
            line,
          });
    const mk = markerOf(c, s);
    if (mk) for (const { p } of pts) over.push(...markerMarks(mk.symbol, p[0], p[1], mk.size, mk, 'data'));
    const l = labelsOf(g, s);
    if (l)
      for (const { p, i, v } of pts) {
        const cat = xy ? formatValue(xOf(s, i)!, undefined) : (d.categories?.[i] ?? '');
        const ax = l.pos === 'l' ? -1 : l.pos === 't' || l.pos === 'b' || l.pos === 'ctr' ? 0 : 1;
        const ay = l.pos === 't' ? -1 : l.pos === 'b' ? 1 : 0;
        dataLabel(c, l, labelText(c, l, v, undefined, cat, s), p[0], p[1], ax, ay, labels);
      }
  }
}

function bars(
  c: Cx,
  g: Group,
  n: number,
  f: { across: boolean; other: Dim; val: Dim; plot: Rect; zero: number },
  labels: Mark[],
): void {
  const { across, other, val, plot, zero } = f;
  const stacked = g.grouping === 'stacked' || g.grouping === 'percent';
  const k = g.series.length;
  const gap = Math.min(5, Math.max(0, fin(g.gap, 150) / 100));
  const overlap = Math.min(1, Math.max(-1, fin(g.overlap, stacked ? 100 : 0) / 100));
  const band = 1 / Math.max(1, other.n);
  const barW = band / Math.max(0.01, k - (k - 1) * overlap + gap);
  const step = barW * (1 - overlap);
  const tot = g.grouping === 'percent' ? stackSums(g, n) : undefined;
  const pos = new Array<number>(n).fill(0);
  const neg = new Array<number>(n).fill(0);
  for (const [si, s] of g.series.entries()) {
    const l = labelsOf(g, s);
    for (let i = 0; i < n; i++) {
      const raw = s.values[i];
      if (typeof raw !== 'number' || !Number.isFinite(raw)) continue;
      const t = tot?.[i]?.[2] ?? 0;
      const v = tot ? (t > 0 ? (raw / t) * 100 : 0) : raw;
      let from = zero;
      let to = v;
      if (stacked) {
        const at = v >= 0 ? pos : neg;
        from = at[i]!;
        to = from + v;
        at[i] = to;
      }
      const a = share(val, from);
      const b = share(val, to);
      // The bar's place in its band, along the category axis.
      let u = (other.days?.at[i] ?? i) * band + (gap * barW) / 2 + si * step;
      if (other.flip) u = 1 - u - barW;
      const r: Rect = across
        ? {
            x: plot.x + Math.min(a, b) * plot.w,
            y: plot.y + plot.h - (u + barW) * plot.h,
            w: Math.abs(b - a) * plot.w,
            h: barW * plot.h,
          }
        : {
            x: plot.x + u * plot.w,
            y: plot.y + plot.h - Math.max(a, b) * plot.h,
            w: barW * plot.w,
            h: Math.abs(b - a) * plot.h,
          };
      const fill = pointFill(c.d, g, s, si, i);
      const line = s.points?.find((p) => p[0] === i)?.[1].line ?? s.line;
      c.out.push({ k: 'rect', role: 'data', ...r, ...pick({ fill, line }) });
      if (!l) continue;
      const say = labelText(c, l, raw, t > 0 ? Math.abs(raw) / t : undefined, c.d.categories?.[i] ?? '', s);
      const where = l.pos ?? (stacked ? 'ctr' : 'outEnd');
      // Up or right of the bar's start; down or left for a negative one.
      const dir = b >= a ? 1 : -1;
      const start = where === 'inBase' ? a : b;
      const lean = where === 'ctr' ? 0 : where === 'inEnd' ? -dir : dir;
      const key = l.key ? { fill } : undefined;
      if (across) {
        const x = where === 'ctr' ? r.x + r.w / 2 : plot.x + start * plot.w;
        dataLabel(c, l, say, x, r.y + r.h / 2, lean as -1 | 0 | 1, 0, labels, key);
      } else {
        const y = where === 'ctr' ? r.y + r.h / 2 : plot.y + plot.h - start * plot.h;
        dataLabel(c, l, say, r.x + r.w / 2, y, 0, -lean as -1 | 0 | 1, labels, key);
      }
    }
  }
}
