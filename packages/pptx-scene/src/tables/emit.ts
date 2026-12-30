import type { Fill, Frame, RunStyle, TableElement, TableLine, TextBody } from '../ir.ts';
import type { Log } from '../log.ts';
import type { RichText } from '../richtext.ts';
import type { Rgba as OrdoRgba, ShapeGeom, ShapeObject, SlideObject, TextObject } from '@ordo/domain';
import { apply, boxPx, lenPx, multiply } from '../frame.ts';
import { gridNum, gridObjects } from './grid.ts';
import { path } from '../xml.ts';
import { loSizePt } from './office-lines.ts';

/** Logical coordinates are bounded by the schema (`coord`). */
const MAX_COORD = 100_000;

/** What emitting a table needs of the slide's emission (`emit.ts`). */
export interface TableEmitCtx {
  frame: Frame;
  newId: () => string;
  log: Log;
  /** A cell's text as rich text (the slide's budget and the harness's LibreOffice policies applied). */
  cellText: (body: TextBody) => RichText | undefined;
  /** The legacy solid colour of a fill (`emit.ts` `legacyColor`). */
  color: (fill: Fill) => OrdoRgba | undefined;
  /**
   * The harness's LibreOffice policy (`EmitOptions.loCompat`): LibreOffice's columns and rows
   * (`TableElement.lo`).
   */
  lo?: boolean;
}

type Box = { x: number; y: number; w: number; h: number; rotation: number };

const bound = (v: number, lo: number, hi: number) =>
  Number.isFinite(v) ? Math.min(hi, Math.max(lo, v)) : Math.min(hi, Math.max(lo, 0));

function clampBox(b: Box): Box {
  return {
    x: bound(b.x, -MAX_COORD, MAX_COORD),
    y: bound(b.y, -MAX_COORD, MAX_COORD),
    w: bound(b.w, 0, MAX_COORD),
    h: bound(b.h, 0, MAX_COORD),
    rotation: bound(b.rotation, -36_000, 36_000),
  };
}

/**
 * A table's objects, appended to `out`: background, fills and lines (locked, role 'grid'; `gridObjects`),
 * then one text object per cell (role 'cell'). Returns the text objects (the slide's text budget counts
 * them). A table the classification made residual emits nothing: LibreOffice draws it into the art.
 */
export function emitTable(ctx: TableEmitCtx, e: TableElement, out: SlideObject[]): TextObject[] {
  if (e.support === 'residual') {
    ctx.log('table drawn by LibreOffice as an image');
    return [];
  }
  const f = ctx.frame;
  const lo = ctx.lo ? e.lo : undefined;
  const colsOf = lo?.cols ?? e.cols;
  const rowsOf = lo?.rows ?? e.rows;
  const xf = lo?.xf ?? e.xf;
  const W = colsOf.reduce((s, w) => s + w, 0);
  const H = rowsOf.reduce((s, h) => s + h, 0);
  if (!(W > 0) || !(H > 0)) return [];
  const xs = [0];
  for (const w of colsOf) xs.push(xs[xs.length - 1]! + w);
  const ys = [0];
  for (const h of rowsOf) ys.push(ys[ys.length - 1]! + h);
  const rect = (r0: number, r1: number, c0: number, c1: number): Box =>
    clampBox(
      boxPx(
        f,
        multiply(xf, [(xs[c1]! - xs[c0]!) / W, 0, 0, (ys[r1]! - ys[r0]!) / H, xs[c0]! / W, ys[r0]! / H]),
      ),
    );
  const origin = (role: string) => ({
    src: 'pptx',
    ...(Number.isInteger(e.shapeId) && e.shapeId > 0 ? { shapeId: Math.min(2_147_483_647, e.shapeId) } : {}),
    role,
    ...(e.group !== undefined ? { group: Math.min(100_000, Math.max(0, e.group)) } : {}),
  });
  const gridShape = (box: Box, kind: ShapeObject['shape'], fill: OrdoRgba | undefined): ShapeObject => ({
    id: ctx.newId(),
    type: 'shape',
    box,
    shape: kind,
    ...(fill ? { fill } : {}),
    opacity: 1,
    radius: 0,
    origin: origin('grid'),
    locked: true,
  });

  // The grid objects' sub-paths are in the table box's own space: unturned, from its top left corner.
  const table = rect(0, rowsOf.length, 0, e.cols.length);
  const turn = (table.rotation * Math.PI) / 180;
  const cos = Math.cos(turn);
  const sin = Math.sin(turn);
  const tcx = table.x + table.w / 2;
  const tcy = table.y + table.h / 2;
  /** Grid point (column edge, row edge) in slide px. */
  const page = (c: number, r: number): [number, number] => {
    const [x, y] = apply(xf, xs[c]! / W, ys[r]! / H);
    return [f.x0 + x * f.s, f.y0 + y * f.s];
  };
  /** A slide px point in the table box's space. */
  const inTable = (p: readonly [number, number]): [number, number] => {
    const dx = p[0] - tcx;
    const dy = p[1] - tcy;
    return [dx * cos + dy * sin + table.w / 2, -dx * sin + dy * cos + table.h / 2];
  };
  const grid = gridObjects(e.cells, e.lines);

  let gradients = false;
  const colorOf = (fill: Fill) => {
    if (fill.kind === 'gradient' || fill.kind === 'pattern') gradients = true;
    return ctx.color(fill);
  };
  if (e.background) {
    const c = colorOf(e.background);
    if (c) out.push(gridShape(table, 'rect', c));
  }
  // Fills: one object per fill, its runs as rects in the box of their bounds (turned as the table is).
  for (const g of grid.fills) {
    const c = colorOf(g.fill);
    if (!c) continue;
    const quads = g.paths.map((p) =>
      p.runs.map((run) =>
        [
          page(run.col, run.row),
          page(run.col + run.cols, run.row),
          page(run.col + run.cols, run.row + run.rows),
          page(run.col, run.row + run.rows),
        ].map(inTable),
      ),
    );
    let u0 = Number.POSITIVE_INFINITY;
    let v0 = Number.POSITIVE_INFINITY;
    let u1 = Number.NEGATIVE_INFINITY;
    let v1 = Number.NEGATIVE_INFINITY;
    for (const path of quads)
      for (const q of path)
        for (const [u, v] of q) {
          u0 = Math.min(u0, u);
          v0 = Math.min(v0, v);
          u1 = Math.max(u1, u);
          v1 = Math.max(v1, v);
        }
    if (!(u1 >= u0 && v1 >= v0)) continue;
    const cu = (u0 + u1) / 2 - table.w / 2;
    const cv = (v0 + v1) / 2 - table.h / 2;
    const box = clampBox({
      x: tcx + cu * cos - cv * sin - (u1 - u0) / 2,
      y: tcy + cu * sin + cv * cos - (v1 - v0) / 2,
      w: u1 - u0,
      h: v1 - v0,
      rotation: table.rotation,
    });
    const at = ([u, v]: [number, number]) => `${gridNum(u - u0)} ${gridNum(v - v0)}`;
    const paths: NonNullable<ShapeGeom['paths']> = g.paths.map((p, k) => ({
      d: quads[k]!.map((q) => `M ${at(q[0]!)} L ${at(q[1]!)} L ${at(q[2]!)} L ${at(q[3]!)} Z`).join(' '),
      w: box.w,
      h: box.h,
      stroke: false,
      ...(p.cont ? { cont: true } : {}),
    }));
    out.push({ ...gridShape(box, 'rect', c), geom: { paths } });
  }
  if (gradients) ctx.log('table cells filled with a gradient or pattern are drawn in one color');

  // Lines: one object per look, each run an open sub-path stretched at its ends by half the widest line
  // it meets there, so corners close. Its legacy shape is the table's outline in that line.
  let dashed = false;
  for (const g of grid.lines) {
    const color = ctx.color(g.line.fill);
    if (!color) continue;
    if (g.line.dash) dashed = true;
    const segment = (l: TableLine) => {
      /** The widest line of the other direction through edge `k` of this one. */
      const across = (k: number) => {
        let w = 0;
        for (const o of e.lines)
          if (o.dir !== l.dir && o.at === k && o.from <= l.at && l.at <= o.to) w = Math.max(w, o.line.width);
        return w;
      };
      const a = l.dir === 'h' ? page(l.from, l.at) : page(l.at, l.from);
      const b = l.dir === 'h' ? page(l.to, l.at) : page(l.at, l.to);
      const len = Math.hypot(b[0] - a[0], b[1] - a[1]);
      if (len > 0) {
        const ux = (b[0] - a[0]) / len;
        const uy = (b[1] - a[1]) / len;
        const e0 = lenPx(f, across(l.from)) / 2;
        const e1 = lenPx(f, across(l.to)) / 2;
        a[0] -= ux * e0;
        a[1] -= uy * e0;
        b[0] += ux * e1;
        b[1] += uy * e1;
      }
      const [u0, v0] = inTable(a);
      const [u1, v1] = inTable(b);
      return `M ${gridNum(u0)} ${gridNum(v0)} L ${gridNum(u1)} ${gridNum(v1)}`;
    };
    const paths: NonNullable<ShapeGeom['paths']> = g.paths.map((p) => ({
      d: p.runs.map(segment).join(' '),
      w: table.w,
      h: table.h,
      fill: 'none',
      ...(p.cont ? { cont: true } : {}),
    }));
    out.push({
      ...gridShape(table, 'rect', undefined),
      stroke: { width: bound(Math.max(lenPx(f, g.line.width), 0.5), 0, 500), color },
      geom: { paths },
    });
  }
  if (dashed) ctx.log('dashed table lines are drawn solid');

  const texts: TextObject[] = [];
  e.cells.forEach((c, i) => {
    const box = rect(c.row, c.row + c.rows, c.col, c.col + c.cols);
    const body = lo ? atLoSizes(c.text) : c.text;
    const rich = ctx.cellText(body) ?? emptyText(ctx, body);
    if (!rich) return;
    const o: TextObject = {
      id: ctx.newId(),
      type: 'text',
      box,
      text: rich.text,
      style: lo
        ? asLibreOffice(rich.style, lenPx(f, lo.spill[i] ?? 0), lenPx(f, lo.lift[i] ?? 0))
        : rich.style,
      opacity: 1,
      ...(rich.runs ? { runs: rich.runs } : {}),
      ...(rich.paras ? { paras: rich.paras } : {}),
      origin: origin('cell'),
    };
    out.push(o);
    texts.push(o);
  });
  return texts;
}

/** A cell's text at the sizes LibreOffice lays it out at (`loSizePt`), end marks included. */
export function atLoSizes(body: TextBody): TextBody {
  const at = (s: RunStyle): RunStyle => ({ ...s, sizePt: loSizePt(s.sizePt) });
  return {
    ...body,
    paras: body.paras.map((p) => ({
      ...p,
      end: at(p.end),
      runs: p.runs.map((r) => ({ ...r, style: at(r.style) })),
    })),
  };
}

/**
 * A cell's style as LibreOffice draws its text (`TableElement.lo`): let `spill` px into its top and bottom
 * margins where the row is shorter than the text (centred text into both alike, top-anchored text into the
 * bottom one, bottom-anchored into the top one), then moved `lift` px up (down when negative). The box is
 * unchanged; margins stay at least 0, and what does not fit shrinks.
 *
 * Centred text sits at the middle of its margins, so it moves by half of what its margins' difference moves:
 * where a margin would go below 0 (a cell with no top margin, `marT="0"`, lifted), the other one takes the
 * whole difference, so the text still moves the full `lift` and stays centred under the spill (the inner
 * height shrinks below the text, which then overflows both ways alike, as LibreOffice draws it).
 */
export function asLibreOffice(style: TextObject['style'], spill: number, lift: number): TextObject['style'] {
  const ins = style.insets;
  if (!ins || (!(spill > 0) && !lift)) return style;
  let { t, b } = ins;
  if (style.valign === 'middle') {
    // The text's top is (h + t - b - text) / 2: keep b - t at its lifted value, the sum as small as allowed.
    const d = b - t + 2 * lift;
    const sum = Math.max(t + b - Math.max(0, spill), Math.abs(d));
    return { ...style, insets: { ...ins, t: (sum - d) / 2, b: (sum + d) / 2 } };
  }
  if (spill > 0) {
    if (style.valign === 'bottom') t -= spill;
    else b -= spill;
  }
  t -= lift;
  b += lift;
  return { ...style, insets: { ...ins, t: Math.max(0, t), b: Math.max(0, b) } };
}

/**
 * An empty cell's text object, to type into: the box style of its end mark (the same fields a cell with a
 * character in that style gets), no text.
 */
function emptyText(ctx: TableEmitCtx, body: TextBody): RichText | undefined {
  const p = body.paras[0];
  if (!p) return undefined;
  const probe = ctx.cellText({
    ...body,
    paras: [{ ...p, runs: [{ kind: 'text', text: 'x', style: p.end }] }],
  });
  return probe ? { text: '', style: probe.style } : undefined;
}
