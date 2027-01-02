import type { ChartData, Gradient, LineDash, Rgba, ShapeObject } from '@ordo/domain';
import type { Ctx2D } from '../ctx.ts';
import type { FontEnv } from '../text/types.ts';
import { layoutChart, type Mark } from './layout.ts';

/*
 * The chart drawer (track K, `ShapeObject.chart`): the marks of `layout.ts` drawn under the shape's box and
 * rotation, at `scale` device px per logical px, in the chart's own palettes (`fills`, a
 * gradient spanning its mark's box; `lines` with their dash; `texts` through the installed font environment, so the faces goLive ships for a
 * chart's families, `extraFontFamilies`, are the ones drawn). A chart it does not draw (`chartLive`: a kind it lays
 * out, within one draw turn's `CHART_DRAW_COST`) returns
 * false and the shape draws its legacy rect, as 0.14.0 drew every chart.
 *
 * Part of the chart core (deepen 2, BND): it imports nothing at run time outside the core set (`core.test.ts`), and
 * takes what it needs of its host chunk (`ChartHost`: the colour and number readers, the dash patterns and
 * `chartLive`) from the glue (`index.ts`), so the page and every worker build share one copy (the `chartcore` chunk).
 */

/** What the drawer takes from the chunk that loads it (`index.ts` passes the renderer's own). */
export interface ChartHost {
  readonly rgbaCss: (c: Rgba | undefined) => string;
  readonly num: (v: unknown, lo: number, hi: number, dflt: number) => number;
  readonly dash: Readonly<Record<LineDash, readonly number[]>>;
  /**
   * `chartLive` (live.ts): whether the drawer draws this chart; `shadowed` (0.16.0 ET6): drawn with its shape's own
   * shadow, which counts double.
   */
  readonly live: (d: ChartData, shadowed?: boolean) => boolean;
  /**
   * d/svc 5a (`CHARTS_AHEAD_ON`, warm.ts): the memo of layouts made ahead, when on; absent, every draw lays its chart
   * out (0.15.0).
   */
  readonly layouts?: () => ChartLayouts | undefined;
  /**
   * 0.18 ET6 (`PROGRESS_LOOK_ON`, `@ordo/domain/progressLook.ts`): whether the shape's own `shadow` is drawn under the
   * chart's marks. Absent or false: not drawn, as 0.15.0.
   */
  readonly shadow?: boolean;
  /**
   * N7 (`CHART_LOOK_ON`, `@ordo/domain` fx016.ts): lay charts out as PowerPoint does (`layout.ts` `LayoutOptions`).
   * Absent or false: 0.16.0's layout.
   */
  readonly look?: boolean;
  /** `CHART_PPT_ON` (`@ordo/domain` chartPpt.ts): whether `d` is laid out at PowerPoint's measures (`ppt.ts`). */
  readonly ppt?: (d: ChartData) => boolean;
  /** Whether `d` is ordo's own progress chart, whose label says the amount before the goal (`goalLabelled`). */
  readonly goal?: (d: ChartData) => boolean;
  /** A palette gradient over the box (x, y, w, h); absent: its first stop, as before. */
  readonly gradient?: (
    ctx: Ctx2D,
    g: Gradient,
    x: number,
    y: number,
    w: number,
    h: number,
  ) => string | CanvasGradient;
}

/** Memoised layouts by clamped chart data: the box size, font generation and font strings they were made with. */
export type ChartLayouts = WeakMap<
  ChartData,
  { w: number; h: number; gen: number; fonts: string; marks: Mark[] | undefined }
>;

/** Layouts computed (`layoutChart` calls by the drawer): a count the warm tests read; never read by drawing. */
export const chartLayoutCount = { n: 0 };

/**
 * The marks of `d` in a `w` x `h` box, measured on `ctx` with `font` (the drawer's measure), from the memo when it has
 * them for this size, font generation and fonts, else laid out (and kept when the host has a memo).
 */
export function chartMarks(
  h: ChartHost,
  ctx: Ctx2D,
  d: ChartData,
  w: number,
  hh: number,
  env: FontEnv,
  font: (style: number) => string,
): Mark[] | undefined {
  const memo = h.layouts?.();
  let fonts = '';
  if (memo) {
    for (let i = 0; i < d.texts.length; i++) fonts += `${font(i)}\n`;
    const hit = memo.get(d);
    if (hit && hit.w === w && hit.h === hh && hit.gen === env.generation && hit.fonts === fonts)
      return hit.marks;
  }
  chartLayoutCount.n++;
  const marks = layoutChart(
    d,
    w,
    hh,
    (text, style) => {
      ctx.font = font(style);
      return ctx.measureText(text).width;
    },
    h.ppt?.(d) ? { ppt: true, ...(h.goal?.(d) ? { valueFirst: true } : {}) } : h.look ? { look: true } : {},
  );
  memo?.set(d, { w, h: hh, gen: env.generation, fonts, marks });
  return marks;
}

/** The drawer's per-draw font strings by style (memoised for the one draw). */
function fontsOf(h: ChartHost, d: ChartData, env: FontEnv): (style: number) => string {
  const fonts = new Map<number, string>();
  return (style: number) => {
    let f = fonts.get(style);
    if (f === undefined) {
      f = fontOf(h, d, style, env);
      fonts.set(style, f);
    }
    return f;
  };
}

/** d/svc 5a: lay a chart shape out into the memo ahead of its draw (warm.ts `chartWarmers`); nothing when not drawn. */
export function warmChartWith(h: ChartHost, ctx: Ctx2D, o: ShapeObject, env: FontEnv): void {
  const d = o.chart;
  if (!d || !h.live(d, shadowOf(h, o) !== undefined) || !h.layouts?.()) return;
  chartMarks(h, ctx, d, o.box.w, o.box.h, env, fontsOf(h, d, env));
}

/** The shape's own shadow when the drawer draws it (the host's switch and a shadow of some alpha), else undefined. */
function shadowOf(h: ChartHost, o: ShapeObject): ShapeObject['shadow'] {
  const sh = h.shadow ? o.shadow : undefined;
  return sh && sh.color.a > 0 ? sh : undefined;
}

function fontOf(h: ChartHost, d: ChartData, style: number, env: FontEnv): string {
  const t = d.texts[style] ?? d.texts[0]!;
  const size = Math.min(400, Math.max(4, t.fontSizePx));
  return env.font({
    family: t.fontFamily,
    fallbacks: t.fallbackFonts ?? [],
    weight: h.num(t.fontWeight, 1, 1000, 400),
    italic: t.fontStyle === 'italic',
    smallCaps: false,
    sizePx: size,
    script: '',
  });
}

function setLine(h: ChartHost, ctx: Ctx2D, d: ChartData, i: number | undefined): boolean {
  const l = i === undefined ? undefined : d.lines[i];
  if (!l || !(l.color.a > 0)) return false;
  const w = Math.max(0.5, h.num(l.width, 0, 200, 1));
  ctx.lineWidth = w;
  ctx.strokeStyle = h.rgbaCss(l.color);
  ctx.lineCap = l.cap === 'round' ? 'round' : l.cap === 'square' ? 'square' : 'butt';
  ctx.lineJoin = l.join === 'bevel' ? 'bevel' : l.join === 'miter' ? 'miter' : 'round';
  ctx.setLineDash((h.dash[l.dash ?? 'solid'] ?? []).map((v) => v * w));
  return true;
}

/** The box a mark covers: what its gradient spans. */
function boxOf(m: Exclude<Mark, { k: 'text' }>): [number, number, number, number] {
  if (m.k === 'rect') return [m.x, m.y, m.w, m.h];
  const xs: number[] = [];
  const ys: number[] = [];
  if (m.k === 'path')
    for (const [x, y] of m.pts) {
      xs.push(x);
      ys.push(y);
    }
  else {
    // A slice: its corners, and the circle's extremes it passes.
    const at = (r: number, a: number) => {
      xs.push(m.cx + Math.cos(a) * r);
      ys.push(m.cy + Math.sin(a) * r);
    };
    for (const a of [m.a0, m.a1]) {
      at(m.r, a);
      at(m.r0, a);
    }
    const q = Math.PI / 2;
    for (let i = Math.ceil(m.a0 / q); i * q < m.a1 && xs.length < 16; i++) at(m.r, i * q);
  }
  const x = xs.reduce((a, b) => Math.min(a, b), Number.POSITIVE_INFINITY);
  const y = ys.reduce((a, b) => Math.min(a, b), Number.POSITIVE_INFINITY);
  return [
    x,
    y,
    xs.reduce((a, b) => Math.max(a, b), Number.NEGATIVE_INFINITY) - x,
    ys.reduce((a, b) => Math.max(a, b), Number.NEGATIVE_INFINITY) - y,
  ];
}

function setFill(h: ChartHost, ctx: Ctx2D, d: ChartData, m: Exclude<Mark, { k: 'text' }>): boolean {
  const f = m.fill === undefined ? undefined : d.fills[m.fill];
  if (!f || !(f.color.a > 0)) return false;
  const b = f.gradient && h.gradient ? boxOf(m) : undefined;
  ctx.fillStyle =
    b?.every(Number.isFinite) && b[2] > 0 && b[3] > 0
      ? h.gradient!(ctx, f.gradient!, ...b)
      : h.rgbaCss(f.color);
  return true;
}

/** `s`: device px per logical px. */
/** PowerPoint's pixel at 96 dpi, in logical px (2 a point): the grid its thin chart lines stand on. */
const PPT_PX = 1.5;

/** The kinds PowerPoint draws without their style's shadow. */
const FLAT: ReadonlySet<string> = new Set(['area', 'pie', 'doughnut']);

/**
 * A level or upright line on whole pixels, a whole number of them wide, as PowerPoint draws gridlines and axes; other
 * lines as they are. `at` is the chart's corner; undefined for a turned chart.
 */
function strokeLine(
  ctx: Ctx2D,
  m: Exclude<Mark, { k: 'text' }>,
  at: { x: number; y: number } | undefined,
): void {
  const [a, b] = m.k === 'path' && m.pts.length === 2 ? m.pts : [];
  const level = a && b && Math.abs(a[1] - b[1]) < 1e-6;
  const upright = a && b && Math.abs(a[0] - b[0]) < 1e-6;
  if (!at || !a || !b || (m.role !== 'grid' && m.role !== 'axis') || level === upright) {
    ctx.stroke();
    return;
  }
  const wide = Math.max(1, Math.round(ctx.lineWidth / PPT_PX)) * PPT_PX;
  const snap = (v: number, o: number) =>
    Math.floor((v + o - wide / 2) / PPT_PX + 0.5) * PPT_PX + wide / 2 - o;
  ctx.lineWidth = wide;
  ctx.beginPath();
  ctx.moveTo(upright ? snap(a[0], at.x) : a[0], level ? snap(a[1], at.y) : a[1]);
  ctx.lineTo(upright ? snap(b[0], at.x) : b[0], level ? snap(b[1], at.y) : b[1]);
  ctx.stroke();
}

function paint(
  h: ChartHost,
  ctx: Ctx2D,
  d: ChartData,
  m: Exclude<Mark, { k: 'text' }>,
  s: number,
  at?: { x: number; y: number },
): void {
  ctx.beginPath();
  if (m.k === 'rect') ctx.rect(m.x, m.y, m.w, m.h);
  else if (m.k === 'path') {
    const [first, ...rest] = m.pts;
    if (!first) return;
    ctx.moveTo(first[0], first[1]);
    for (const [x, y] of rest) ctx.lineTo(x, y);
    if (m.closed) ctx.closePath();
  } else {
    if (m.r0 > 0) {
      ctx.arc(m.cx, m.cy, m.r, m.a0, m.a1, false);
      ctx.arc(m.cx, m.cy, m.r0, m.a1, m.a0, true);
    } else {
      ctx.moveTo(m.cx, m.cy);
      ctx.arc(m.cx, m.cy, m.r, m.a0, m.a1, false);
    }
    ctx.closePath();
  }
  const effect =
    d.effect &&
    h.ppt &&
    !d.view &&
    !FLAT.has(d.groups[0]?.kind ?? '') &&
    (m.role === 'data' || m.role === 'key')
      ? d.effect
      : undefined;
  if (setFill(h, ctx, d, m)) {
    if (effect) {
      // The chart style's shadow, of filled marks only (device px: a canvas shadow is not transformed).
      ctx.shadowColor = h.rgbaCss(effect.color);
      ctx.shadowBlur = h.num(effect.blur, 0, 1000, 0) * s;
      ctx.shadowOffsetX = h.num(effect.dx, -1000, 1000, 0) * s;
      ctx.shadowOffsetY = h.num(effect.dy, -1000, 1000, 0) * s;
    }
    ctx.fill();
    if (m.k === 'path' && m.shade !== undefined && m.shade < 1) {
      ctx.fillStyle = `rgba(0,0,0,${1 - Math.max(0, m.shade)})`;
      ctx.fill();
    }
    if (effect) {
      ctx.shadowColor = 'rgba(0,0,0,0)';
      ctx.shadowBlur = 0;
      ctx.shadowOffsetX = 0;
      ctx.shadowOffsetY = 0;
    }
  }
  if (setLine(h, ctx, d, m.line)) strokeLine(ctx, m, at);
}

/**
 * Draws a clamped chart shape with host `h`'s readers; false (nothing drawn) when ordo does not draw this chart, and
 * the shape draws its legacy rect (`index.ts` `drawChart`: the renderer's host and font environment).
 */
export function drawChartWith(
  h: ChartHost,
  ctx: Ctx2D,
  o: ShapeObject,
  scale: number,
  env: FontEnv,
): boolean {
  const d = o.chart;
  const sh = shadowOf(h, o);
  if (!d || !h.live(d, sh !== undefined)) return false;
  const box = o.box;
  const font = fontsOf(h, d, env);
  const marks = chartMarks(h, ctx, d, box.w, box.h, env, font);
  if (!marks) return false;
  const opacity = h.num(o.opacity, 0, 1, 1);
  if (opacity <= 0) return true;
  const s = h.num(scale, 0.01, 8, 1);
  ctx.save();
  if (box.rotation) {
    const cx = (box.x + box.w / 2) * s;
    const cy = (box.y + box.h / 2) * s;
    ctx.translate(cx, cy);
    ctx.rotate((box.rotation * Math.PI) / 180);
    ctx.translate(-cx, -cy);
  }
  ctx.translate(box.x * s, box.y * s);
  ctx.scale(s, s);
  ctx.globalAlpha *= opacity;
  // 0.18 ET6: the shape's shadow under every mark (device px: a canvas shadow is not transformed); reset by restore.
  if (sh) {
    ctx.shadowColor = h.rgbaCss(sh.color);
    ctx.shadowBlur = h.num(sh.blur, 0, 1000, 0) * s;
    ctx.shadowOffsetX = h.num(sh.dx, -1000, 1000, 0) * s;
    ctx.shadowOffsetY = h.num(sh.dy, -1000, 1000, 0) * s;
  }
  for (const m of marks) {
    if (m.k !== 'text') {
      paint(h, ctx, d, m, s, h.ppt?.(d) && !box.rotation ? box : undefined);
      continue;
    }
    const t = d.texts[m.style] ?? d.texts[0]!;
    if (!(t.color.a > 0) || !m.text) continue;
    ctx.font = font(m.style);
    ctx.fillStyle = h.rgbaCss(t.color);
    ctx.textAlign = m.align;
    ctx.textBaseline = m.base;
    if (m.turn) {
      ctx.save();
      ctx.translate(m.x, m.y);
      ctx.rotate(-Math.PI / 2);
      ctx.fillText(m.text, 0, 0);
      ctx.restore();
    } else ctx.fillText(m.text, m.x, m.y);
  }
  ctx.restore();
  return true;
}
