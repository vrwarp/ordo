import type { ChartData, Presentation, ShapeObject, Slide, SlideObject } from '@ordo/domain';
import { fontString } from '@ordo/renderer';
import { layoutChart, type Mark, type Measure } from '@ordo/renderer/chart/layout.ts';
import { withText } from './chart.ts';
import { withEverySlide } from './common.ts';

/*
 * The names under the columns (beside the bars) of a chart made in ordo: as large as all of them fit, whenever its
 * data, its kind or its size changes. The drawer breaks a name into lines and, left to itself, leaves names out as
 * PowerPoint does; here the chart is laid out with one size after the other until every name is there, and what is
 * found is stored on its category axis (`text`, and `skip: 1`: none left out). An imported chart keeps PowerPoint's rule.
 */

/** The sizes tried, largest first (logical px). */
const SIZES = [64, 56, 48, 42, 36, 32, 28, 24] as const;
/** How much of the chart the names may take: of its height under columns, of its width beside bars. */
const MOST = { under: 0.3, beside: 0.4 } as const;

let ctx: CanvasRenderingContext2D | null | undefined;
/** The widths of words in the chart's own styles; roughly without a canvas. */
function measureOf(d: ChartData): Measure {
  ctx ??= typeof document === 'undefined' ? null : document.createElement('canvas').getContext('2d');
  return (text, i) => {
    const t = d.texts[i] ?? d.texts[0]!;
    if (!ctx) {
      let em = 0;
      for (const ch of text) em += ch > '\u2e7f' ? 1 : 0.56;
      return em * t.fontSizePx;
    }
    ctx.font = fontString(
      {
        fontFamily: t.fontFamily,
        fontWeight: t.fontWeight ?? 400,
        fontStyle: t.fontStyle ?? 'normal',
      } as never,
      1,
      t.fontSizePx,
    );
    return ctx.measureText(text).width;
  };
}

type Name = { text: string; l: number; r: number; t: number; b: number };

/** `d` with its category axis set so, and where its names then are. */
function tried(d: ChartData, at: number, size: number, all: boolean, box: { w: number; h: number }) {
  const { text: _t, skip: _s, ...axis } = d.axes![at]!;
  // A style of their own, by which the names are told from the chart's other words.
  const own: ChartData = { ...d, texts: [...d.texts, { ...d.texts[0]!, fontSizePx: size }] };
  const style = d.texts.length;
  const shown: ChartData = {
    ...own,
    axes: d.axes!.map((a, i) => (i === at ? { ...axis, text: style, ...(all ? { skip: 1 } : {}) } : a)),
  };
  const m = measureOf(own);
  const names = (layoutChart(shown, box.w, box.h, m, { ppt: true }) ?? [])
    .filter((k): k is Extract<Mark, { k: 'text' }> => k.k === 'text' && k.style === style && !!k.text)
    .map((k): Name => {
      const w = m(k.text, style);
      const l = k.align === 'center' ? k.x - w / 2 : k.align === 'right' ? k.x - w : k.x;
      return { text: k.text, l, r: l + w, t: k.y - size * 0.95, b: k.y + size * 0.27 };
    });
  return { axis, names };
}

/** `d` with its names at the largest size they all fit in, or as it is when it has none to fit. */
export function fittedNames(d: ChartData, box: { w: number; h: number }): ChartData {
  const g = d.groups[0];
  const at = d.axes?.findIndex((a) => a.kind === 'cat' && !a.set) ?? -1;
  const axis = d.axes?.[at];
  if (!g || !axis || axis.hidden || d.view || (g.kind !== 'bar' && g.kind !== 'line')) return d;
  const names = (d.categories ?? []).map((c) => c.trim()).filter(Boolean);
  if (!names.length || !d.texts[0]) return d;
  const beside = g.kind === 'bar' && g.dir === 'bar';
  const base = d.texts[0];
  const words = names.join('').replace(/\s/g, '');
  const sizes = SIZES.filter((s) => s < base.fontSizePx);
  sizes.unshift(base.fontSizePx as (typeof sizes)[number]);
  const fits = (size: number, all: boolean, cut: boolean): boolean => {
    const { names: ns } = tried(d, at, size, all, box);
    if (!ns.length) return false;
    if (ns.some((n) => n.l < -1 || n.r > box.w + 1 || n.b > box.h + 1)) return false;
    if (ns.some((a, i) => ns.slice(i + 1).some((b) => a.l < b.r && b.l < a.r && a.t < b.b && b.t < a.b)))
      return false;
    if (!all) return true;
    // Every name whole, or with its end left out.
    if (
      !cut &&
      ns
        .map((n) => n.text)
        .join('')
        .replace(/\s/g, '') !== words
    )
      return false;
    if (cut) return true;
    const room = beside
      ? Math.max(...ns.map((n) => n.r - n.l)) / box.w
      : (Math.max(...ns.map((n) => n.b)) - Math.min(...ns.map((n) => n.t))) / box.h;
    return room <= (beside ? MOST.beside : MOST.under);
  };
  const least = sizes.at(-1)!;
  const size = sizes.find((s) => fits(s, true, false));
  const all = size !== undefined || fits(least, true, true);
  const px = size ?? (all ? least : (sizes.find((s) => s <= 32 && fits(s, false, false)) ?? least));
  const { text: _t, skip: _s, ...bare } = axis;
  const set = (x: ChartData, a: typeof axis): ChartData => ({
    ...x,
    axes: x.axes!.map((o, i) => (i === at ? a : o)),
  });
  const plain = set(d, bare);
  let out = plain;
  if (px !== base.fontSizePx) {
    const own = withText(plain, { ...base, fontSizePx: px });
    out = set(own.d, { ...bare, text: own.at });
  }
  if (all) out = set(out, { ...out.axes![at]!, skip: 1 });
  return JSON.stringify(out) === JSON.stringify(d) ? d : out;
}

/**
 * Whether the names of chart `d`, made in ordo, came out too small to read from far away: at the smallest size, with their
 * ends cut, or some of them left out.
 */
export function namesTooSmall(d: ChartData): boolean {
  const g = d.groups[0];
  const axis = d.axes?.find((a) => a.kind === 'cat' && !a.set);
  if (!g || !axis || axis.hidden || d.view || (g.kind !== 'bar' && g.kind !== 'line')) return false;
  const size = axis.text === undefined ? undefined : d.texts[axis.text]?.fontSizePx;
  return size !== undefined && (size <= SIZES.at(-1)! || (axis.skip === undefined && size <= 32));
}

/** What of a chart its names' room depends on: of the values, only how long the numbers up the side get. */
function shapeOf(d: ChartData): string {
  const reach = (vs: readonly (number | null)[]) => {
    const ns = vs.filter((v): v is number => v !== null);
    return [Math.max(0, ...ns), Math.min(0, ...ns)].map((v) => String(Math.round(v)).length);
  };
  return JSON.stringify({
    ...d,
    groups: d.groups.map((g) => ({ ...g, series: g.series.map((s) => ({ ...s, values: reach(s.values) })) })),
  });
}

export const chartMade = (o: SlideObject): o is ShapeObject & { chart: ChartData } =>
  o.type === 'shape' && !!o.chart && (o.origin?.src ?? 'ordo') === 'ordo';

/** `next` with the names of every chart made in ordo that the edit gave other data, another kind or another size. */
export function fitCharts(was: Presentation, next: Presentation): Presentation {
  if (was.sections === next.sections) return next;
  const before = new Map(was.sections.flatMap((sec) => sec.slides).map((s) => [s.id, s]));
  return withEverySlide(next, (s: Slide): Slide => {
    const old = before.get(s.id);
    if (!old || old === s || old.objects === s.objects || !s.objects.some(chartMade)) return s;
    const objects = s.objects.map((o) => {
      if (!chartMade(o)) return o;
      const o0 = old.objects.find((x) => x.id === o.id);
      if (o0?.type === 'shape' && o0.chart && o0.box.w === o.box.w && o0.box.h === o.box.h) {
        if (o0.chart === o.chart || shapeOf(o0.chart) === shapeOf(o.chart)) return o;
      }
      const chart = fittedNames(o.chart, o.box);
      return chart === o.chart ? o : { ...o, chart };
    });
    return objects.some((o, i) => o !== s.objects[i]) ? { ...s, objects } : s;
  });
}
