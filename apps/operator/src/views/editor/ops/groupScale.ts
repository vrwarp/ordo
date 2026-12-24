import type { ShapeObject, SlideObject, TableData, TextObject } from '@ordo/domain';

/*
 * 0.18 ES4 (`GROUP_SCALE_ON`): a corner resize of a whole group scales what is drawn inside its members too, not
 * only their boxes (`transformGroup` with `scaleContent`): text sizes, insets, outline and stroke widths, shadows,
 * glows, soft edges, corner radii, a table's cell text and lines, a chart's text sizes and lines. Only stored
 * fields change values; no schema change.
 *
 * Rounding: font sizes to 1 px, never below 12 px (6 pt on the 2 px/pt canvas) unless they were smaller already;
 * other lengths to 0.5 px, never below 0; every value inside its schema bound.
 */

/** The smallest font size a shrink makes (logical px). */
export const MIN_SCALED_FONT_PX = 12;
const LENGTH_MAX = 100_000;

/** A font size `f` times `k`, rounded to 1 px, at least `MIN_SCALED_FONT_PX` (or `f` when it was smaller). */
export function scaleFont(f: number, k: number, max = 5000): number {
  const v = Math.round(f * k);
  return Math.min(max, Math.max(Math.min(f, MIN_SCALED_FONT_PX), v));
}

/** A length times `k`, rounded to 0.5 px, at least 0. */
export function scaleLength(v: number, k: number): number {
  return Math.min(LENGTH_MAX, Math.max(0, Math.round(v * k * 2) / 2));
}
/** A signed offset times `k`, rounded to 0.5 px. */
function scaleOffset(v: number, k: number): number {
  return Math.max(-LENGTH_MAX, Math.min(LENGTH_MAX, Math.round(v * k * 2) / 2));
}

type Shadow = { dx: number; dy: number; blur: number };
const shadowed = <T extends Shadow>(s: T | undefined, k: number): T | undefined =>
  s ? { ...s, dx: scaleOffset(s.dx, k), dy: scaleOffset(s.dy, k), blur: scaleLength(s.blur, k) } : s;
const insetsOf = <T extends { l: number; t: number; r: number; b: number }>(i: T | undefined, k: number) =>
  i
    ? { ...i, l: scaleLength(i.l, k), t: scaleLength(i.t, k), r: scaleLength(i.r, k), b: scaleLength(i.b, k) }
    : i;
function widthOf<T extends { width: number }>(w: T, k: number): T;
function widthOf<T extends { width: number }>(w: T | undefined, k: number): T | undefined;
function widthOf<T extends { width: number }>(w: T | null | undefined, k: number): T | null | undefined;
function widthOf<T extends { width: number }>(w: T | null | undefined, k: number): T | null | undefined {
  return w ? { ...w, width: scaleLength(w.width, k) } : w;
}
const glowOf = <T extends { radius: number }>(g: T | undefined, k: number) =>
  g ? { ...g, radius: scaleLength(g.radius, k) } : g;

/** Drop keys whose value is `undefined` that `o` did not have (keeps objects equal to their stored form). */
function tidy<T extends object>(next: T, was: object): T {
  for (const key of Object.keys(next) as (keyof T)[])
    if (next[key] === undefined && !(key in was)) delete next[key];
  return next;
}

/** Letter spacing (px, the schema's ±1000) times `k`, rounded to 0.5 px. */
const spacingOf = (v: number, k: number) => Math.max(-1000, Math.min(1000, Math.round(v * k * 2) / 2));

type Para = NonNullable<NonNullable<TextObject['paras']>[number]>;
/** Review editor-5: a paragraph's px lengths (indents, spacing before/after, line spacing) times `k`. */
function scalePara(p: Para | null, k: number): Para | null {
  if (!p) return p;
  return tidy(
    {
      ...p,
      indentPx: p.indentPx === undefined ? undefined : scaleOffset(p.indentPx, k),
      firstLinePx: p.firstLinePx === undefined ? undefined : scaleOffset(p.firstLinePx, k),
      spaceBeforePx: p.spaceBeforePx === undefined ? undefined : scaleLength(p.spaceBeforePx, k),
      spaceAfterPx: p.spaceAfterPx === undefined ? undefined : scaleLength(p.spaceAfterPx, k),
      lineSpacingPx: p.lineSpacingPx === undefined ? undefined : scaleLength(p.lineSpacingPx, k),
    },
    p,
  );
}

/** A run's (or a table's run style's) own px lengths times `k`: outline width, letter spacing, shadow. */
function scaleRun<
  R extends { outline?: { width: number } | null; letterSpacing?: number; shadow?: Shadow | null },
>(r: R, k: number): R {
  return tidy(
    {
      ...r,
      outline: r.outline ? widthOf(r.outline, k) : r.outline,
      letterSpacing: r.letterSpacing === undefined ? undefined : spacingOf(r.letterSpacing, k),
      shadow: r.shadow ? shadowed(r.shadow, k) : r.shadow,
    },
    r,
  );
}

function scaleText(o: TextObject, k: number): TextObject {
  const st = o.style;
  const style = tidy(
    {
      ...st,
      fontSizePx: scaleFont(st.fontSizePx, k),
      letterSpacing: st.letterSpacing === undefined ? undefined : spacingOf(st.letterSpacing, k),
      padding: scaleLength(st.padding ?? 0, k),
      insets: insetsOf(st.insets, k),
      outline: widthOf(st.outline, k),
      shadow: shadowed(st.shadow, k),
      glow: glowOf(st.glow, k),
      fill: st.fill ? { ...st.fill, radius: scaleLength(st.fill.radius ?? 0, k) } : st.fill,
    },
    st,
  ) as TextObject['style'];
  // Review editor-5: a run's own px spacing and shadow scale with the text as its outline does.
  const runs = o.runs?.map((r) => scaleRun(r, k)) as TextObject['runs'];
  const paras = o.paras?.map((p) => scalePara(p, k)) as TextObject['paras'];
  return tidy({ ...o, style, runs, paras }, o);
}

function scaleTable(t: TableData, k: number): TableData {
  const base = tidy(
    {
      ...t.base,
      fontSizePx: scaleFont(t.base.fontSizePx, k),
      insets: insetsOf(t.base.insets, k),
      letterSpacing: t.base.letterSpacing === undefined ? undefined : spacingOf(t.base.letterSpacing, k),
    },
    t.base,
  ) as TableData['base'];
  // Deepen 1 (review editor-5): a cell's own paragraphs and the run styles' px spacing, as a text box's.
  const runStyles = t.runStyles?.map((r) => scaleRun(r, k));
  const cells = t.cells.map((c) =>
    c.paras ? { ...c, paras: c.paras.map((p) => scalePara(p, k)) as typeof c.paras } : c,
  );
  const styles = t.styles?.map((c) =>
    tidy(
      {
        ...c,
        fontSizePx: c.fontSizePx === undefined ? undefined : scaleFont(c.fontSizePx, k, 1000),
        insets: insetsOf(c.insets, k),
      },
      c,
    ),
  );
  const lineStyles = t.lineStyles?.map((l) => ({ ...l, width: scaleLength(l.width, k) }));
  return tidy({ ...t, base, styles, lineStyles, runStyles, cells }, t);
}

function scaleShape(o: ShapeObject, k: number): ShapeObject {
  const next: ShapeObject = tidy(
    {
      ...o,
      stroke: widthOf(o.stroke, k),
      radius: scaleLength(o.radius ?? 0, k),
      shadow: shadowed(o.shadow, k),
      glow: glowOf(o.glow, k),
      softEdge: o.softEdge === undefined ? undefined : scaleLength(o.softEdge, k),
    } as ShapeObject,
    o,
  );
  if (o.table) next.table = scaleTable(o.table, k);
  if (o.chart)
    next.chart = {
      ...o.chart,
      texts: o.chart.texts.map((t) => ({ ...t, fontSizePx: scaleFont(t.fontSizePx, k, 1000) })),
      lines: o.chart.lines.map((l) => ({ ...l, width: scaleLength(l.width, k) })),
    };
  return next;
}

/**
 * `o` with its content scaled by `k` (a uniform corner resize of its group). `o` itself for k = 1 or a
 * non-finite or non-positive k. The box is not touched (the group transform sets it).
 */
export function scaleContent(o: SlideObject, k: number): SlideObject {
  if (!(k > 0) || !Number.isFinite(k) || k === 1) return o;
  if (o.type === 'text') return scaleText(o, k);
  if (o.type === 'shape') return scaleShape(o, k);
  return tidy(
    {
      ...o,
      radius: scaleLength(o.radius ?? 0, k),
      shadow: shadowed(o.shadow, k),
      softEdge: o.softEdge === undefined ? undefined : scaleLength(o.softEdge, k),
    },
    o,
  );
}

/** The uniform scale of a group transform from `from` to `to`, or `undefined` when it is not uniform. */
export function uniformScale(
  from: { w: number; h: number },
  to: { w: number; h: number },
): number | undefined {
  if (!from.w || !from.h) return undefined;
  const kx = Math.abs(to.w / from.w);
  const ky = Math.abs(to.h / from.h);
  return Math.abs(kx - ky) < 1e-3 ? (kx + ky) / 2 : undefined;
}
