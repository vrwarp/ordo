import type { ChartData } from '@ordo/domain';
import { formatValue } from './format.ts';
import type { Mark } from './layout.ts';
import {
  bandLabels,
  catAxisOf,
  type Cx,
  dataLabel,
  type Group,
  isPie,
  labelsOf,
  labelText,
  pointFill,
  PPT,
  pptScale,
  type Rect,
  rangeOf,
  stackSums,
  text,
  ticksOf,
  wrapLabel,
} from './ppt.ts';

/**
 * Charts with a third dimension (`ChartData.view`, a c:view3D): a box of categories, values and depth seen by the
 * file's camera, for columns and bars, areas and ribbons, and a tilted disc for pies. Faces are plain paths with a
 * `shade`, painted from the back.
 *
 * The camera and the box are PowerPoint for the web's, fitted on its pictures of three area charts (to 0.3 px at
 * 96 dpi): the box turns by the file's own angles round its middle and is seen from 247 / 261 of the content's height
 * over twice the tangent of a quarter of the perspective; a row of depth is one category deep, and the box is the
 * content's height over the root of twice its rows. Right-angled axes, bars, ribbons and pies follow the same box
 * without pictures to measure them by.
 */

type P3 = [number, number, number];
type P2 = [number, number];

const SHADE_TOP = 0.78;
const SHADE_SIDE = 0.68;
const DEG = Math.PI / 180;
const EYE = 247 / 261;
/** px at 96 dpi kept free beside the box. */
const SIDE_ROOM = 2.3;
const MAX_CATS = 512;
/** The box's height a step of the value axis needs, in text sizes. */
const STEP_UP = 2;

const fin = (v: unknown, d = 0): number => (typeof v === 'number' && Number.isFinite(v) ? v : d);
const face = (pts: P2[], fill: number, shade?: number): Mark => ({
  k: 'path',
  role: 'data',
  closed: true,
  pts,
  fill,
  ...(shade !== undefined ? { shade } : {}),
});
const line = (role: 'grid' | 'axis', l: number, pts: P2[]): Mark => ({
  k: 'path',
  role,
  closed: false,
  pts,
  line: l,
});

/** Plots chart `c.d` in `area` in three dimensions. */
export function plot3d(c: Cx, area: Rect): void {
  if (c.d.groups.every(isPie)) disc(c, area);
  else box3d(c, area);
}

/** Points of a box of `w` x `h` x `d` round its middle, turned and seen as the file says; x right, y up, z out. */
function camera(v: NonNullable<ChartData['view']>, content: number): (p: P3) => { p: P2; z: number } {
  const ry = turn(v.rotY) * DEG;
  const rx = Math.max(-90, Math.min(90, fin(v.rotX))) * DEG;
  if (v.right) {
    // Right-angled axes: the front stays square and depth goes back at a slant.
    return ([x, y, z]) => ({ p: [x - z * Math.sin(ry), -(y - z * Math.sin(rx))], z });
  }
  const persp = Math.max(0, Math.min(240, fin(v.persp, 30)));
  const q = persp > 0.5 ? (2 * Math.tan((persp / 4) * DEG)) / Math.max(1, content * EYE) : 0;
  return ([x, y, z]) => {
    const X = x * Math.cos(ry) - z * Math.sin(ry);
    const Z = x * Math.sin(ry) + z * Math.cos(ry);
    const Y = y * Math.cos(rx) - Z * Math.sin(rx);
    const deep = y * Math.sin(rx) + Z * Math.cos(rx);
    const k = 1 / Math.max(0.2, 1 - deep * q);
    return { p: [X * k, -Y * k], z: deep };
  };
}

/** A turn round the upright, -180..180. */
const turn = (v: number | undefined) => ((((fin(v) + 180) % 360) + 360) % 360) - 180;

function box3d(c: Cx, area: Rect): void {
  const { d } = c;
  const view = d.view!;
  const groups = d.groups.filter((g) => g.kind === 'bar' || g.kind === 'area' || g.kind === 'line');
  const g = groups[0];
  if (!g) return;
  const across = g.kind === 'bar' && g.dir === 'bar';
  const vals = (d.axes ?? []).filter((a) => a.kind === 'val' && !a.set);
  const va = vals[0];
  const ca = catAxisOf(d);
  const vst = c.style(va?.text);
  const cst = c.style(ca?.text);
  const VF = c.size(vst);
  const CF = c.size(cst);
  const showV = !!va && !va.hidden && va.labels !== 'none';
  const showC = !!ca && !ca.hidden && ca.labels !== 'none';
  const n = Math.min(
    MAX_CATS,
    Math.max(1, d.categories?.length ?? 0, ...g.series.map((s) => s.values.length)),
  );
  const range = rangeOf([g], n);
  const stacked = g.grouping === 'stacked' || g.grouping === 'percent';
  const deep = !stacked && (g.kind !== 'bar' || g.grouping === 'standard');
  const k = g.series.length;
  const rows = deep ? k : 1;
  const scale = pptScale(range.lo, range.hi, {
    room: across ? c.W / (VF * PPT.STEP_ACROSS) : area.h / Math.sqrt(2 * rows) / (VF * STEP_UP),
    percent: range.percent,
    min: va?.min,
    max: va?.max,
    major: va?.major,
    near: false,
  });
  const ticks = ticksOf(scale);
  const share = (v: number) => {
    const f = (Math.min(scale.max, Math.max(scale.min, v)) - scale.min) / (scale.max - scale.min);
    return va?.reverse ? 1 - f : f;
  };
  const fmt = d.fmts?.[va?.fmt ?? g.series[0]?.fmt ?? -1];
  const vText = ticks.map((t) =>
    range.percent ? formatValue(t / 100, fmt?.includes('%') ? fmt : '0%') : formatValue(t, fmt),
  );
  const cText = Array.from({ length: n }, (_, i) =>
    (d.categories?.[i] ?? (d.categories?.length ? '' : String(i + 1))).slice(0, 64),
  );

  const inRow = deep || stacked ? 1 : k;
  const gap = Math.min(5, Math.max(0, fin(g.gap, 150) / 100));
  const gapDeep = Math.min(5, Math.max(0, fin(g.gapDepth, 150) / 100));
  // A row's depth in categories: the marks' own depth (a bar is as deep as it is wide) with the gap round it.
  const barShare = g.kind === 'bar' ? 1 / (inRow + gap) : 1 / (1 + gapDeep);
  const rowShare = barShare * (1 + gapDeep) * (Math.max(20, Math.min(2000, fin(view.depth, 100))) / 100);

  // ── The box's size: as wide as the area lets it be, its height by its rows ──
  const wideV = showV ? Math.max(0, ...vText.map((t) => c.m(t, vst))) : 0;
  const wideC = showC ? Math.max(0, ...cText.map((t) => c.m(t, cst))) : 0;
  const px = c.pt(0.75);
  const sideLabel = across ? (showC ? wideC + CF * PPT.GAP_X : 0) : showV ? wideV + VF * PPT.GAP_X : 0;
  const left = area.x + Math.max(0, sideLabel - 5.6 * px) + SIDE_ROOM * px;
  const right = area.x + area.w - SIDE_ROOM * px;
  const footF = across ? VF : CF;
  const foot = (across ? showV : showC) ? footF * (PPT.GAP_Y + PPT.LINE) : 0;
  const availW = Math.max(1, right - left);
  const availH = Math.max(1, area.h - foot);
  const see = camera(view, area.h);
  const dims = (w: number): P3 => {
    let h = (area.h / Math.sqrt(2 * rows)) * (view.right ? 1.2 : 1);
    if (view.height !== undefined) h = w * Math.max(0.05, Math.min(5, view.height / 100));
    const cat = (across ? h : w) / n;
    return [w, h, Math.min(cat * rowShare * rows, area.w * 4)];
  };
  const cornersOf = ([w, h, dp]: P3) => {
    const out: P2[] = [];
    for (const x of [-1, 1])
      for (const y of [-1, 1])
        for (const z of [-1, 1]) out.push(see([(x * w) / 2, (y * h) / 2, (z * dp) / 2]).p);
    return out;
  };
  const spanOf = (pts: P2[], i: 0 | 1): [number, number] => [
    Math.min(...pts.map((p) => p[i])),
    Math.max(...pts.map((p) => p[i])),
  ];
  let lo = 1;
  let hi = availW * 1.5;
  for (let i = 0; i < 30; i++) {
    const mid = (lo + hi) / 2;
    const [a, b] = spanOf(cornersOf(dims(mid)), 0);
    if (b - a > availW) hi = mid;
    else lo = mid;
  }
  let [w, h, dp] = dims(lo);
  let [t0, t1] = spanOf(cornersOf([w, h, dp]), 1);
  for (let i = 0; i < 8 && t1 - t0 > availH; i++) {
    const f = availH / (t1 - t0);
    [w, h, dp] = view.height !== undefined ? [w * f, h * f, dp * f] : [w, h * f, dp];
    [t0, t1] = spanOf(cornersOf([w, h, dp]), 1);
  }
  const [l0, l1] = spanOf(cornersOf([w, h, dp]), 0);
  const ox = (left + right) / 2 - (l0 + l1) / 2;
  const oy = area.y + availH / 2 - (t0 + t1) / 2;
  /** Shares of the box: along x and up y from 0 to 1, and depth from the front (0) to the back (1). */
  const at = (x: number, y: number, z: number): P2 => {
    const { p } = see([(x - 0.5) * w, (y - 0.5) * h, (0.5 - z) * dp]);
    return [p[0] + ox, p[1] + oy];
  };

  // ── Walls: the gridlines on the side and back walls, the floor's edge ──
  const turned = turn(view.rotY);
  const wall = turned >= 0 ? 0 : 1;
  const above = fin(view.rotX) >= 0;
  if (va?.grid !== undefined)
    for (const t of ticks) {
      const f = share(t);
      if (across)
        c.out.push(
          line('grid', va.grid, [at(f, above ? 0 : 1, 0), at(f, above ? 0 : 1, 1), at(f, above ? 1 : 0, 1)]),
        );
      else c.out.push(line('grid', va.grid, [at(wall, f, 0), at(wall, f, 1), at(1 - wall, f, 1)]));
    }
  const floor = across ? va : ca;
  const upright = across ? ca : va;
  if (floor && !floor.hidden && floor.line !== undefined)
    c.out.push(line('axis', floor.line, [at(wall, 0, 0), at(1 - wall, 0, 0), at(1 - wall, 0, 1)]));
  if (upright && !upright.hidden && upright.line !== undefined) {
    c.out.push(line('axis', upright.line, [at(0, 0, wall), at(0, 1, wall)]));
    if (!across && (va?.majorTick === 'out' || va?.majorTick === 'cross'))
      for (const t of ticks) {
        const [x, y] = at(0, share(t), wall);
        c.out.push(
          line('axis', upright.line, [
            [x - PPT.TICK * VF, y],
            [x, y],
          ]),
        );
      }
  }

  // ── The data, from the back row to the front ──
  const labels: Mark[] = [];
  const zero = share(Math.min(scale.max, Math.max(scale.min, 0)));
  const sums = g.grouping === 'percent' ? stackSums(g, n) : undefined;
  const value = (v: number, i: number) => {
    if (!sums) return v;
    const all = sums[i]?.[2] ?? 0;
    return all > 0 ? (v / all) * 100 : 0;
  };
  const row = 1 / rows;
  const flipC = ca?.reverse === true;
  const depthOf = (r: number): [number, number] => {
    const own = row / (1 + gapDeep);
    const z0 = r * row + (row - own) / 2;
    return [z0, z0 + own];
  };
  const seriesRow = (si: number) =>
    deep ? (d.axes?.some((a) => a.kind === 'cat' && a.set === 1 && a.reverse) ? rows - 1 - si : si) : 0;
  const order = g.series.map((_, si) => si).sort((a, b) => seriesRow(b) - seriesRow(a));

  if (g.kind === 'bar') {
    const pos = new Array<number>(n).fill(0);
    const neg = new Array<number>(n).fill(0);
    const bars: { i: number; slot: number; from: number; to: number; r: number; si: number; raw: number }[] =
      [];
    for (const [si, s] of g.series.entries())
      for (let i = 0; i < n; i++) {
        const raw = s.values[i];
        if (typeof raw !== 'number' || !Number.isFinite(raw)) continue;
        const v = value(raw, i);
        const run = v >= 0 ? pos : neg;
        const from = stacked ? run[i]! : 0;
        if (stacked) run[i] = from + v;
        bars.push({ i, slot: stacked || deep ? 0 : si, from, to: from + v, r: seriesRow(si), si, raw });
      }
    // Later ones cover earlier ones: from the back, then toward the side that is nearer, then up the stack.
    const near = (b: (typeof bars)[number]) => {
      const u = (b.i * inRow + b.slot) * (flipC ? -1 : 1);
      return across || turned >= 0 ? u : -u;
    };
    bars.sort((a, b) => b.r - a.r || near(a) - near(b) || a.si - b.si);
    const barW = 1 / n / (inRow + gap);
    for (const b of bars) {
      let u = b.i / n + (gap * barW) / 2 + b.slot * barW;
      if (flipC) u = 1 - u - barW;
      const a0 = stacked ? share(b.from) : zero;
      const a1 = share(b.to);
      const v0 = Math.min(a0, a1);
      const v1 = Math.max(a0, a1);
      const [z0, z1] = depthOf(b.r);
      const s = g.series[b.si]!;
      const fill = pointFill(d, g, s, b.si, b.i);
      if (fill === undefined) continue;
      const [x0, x1, y0, y1] = across ? [v0, v1, u, u + barW] : [u, u + barW, v0, v1];
      block(c, at, x0, x1, y0, y1, z0, z1, fill, turned >= 0, above);
      const l = labelsOf(g, s);
      if (l) {
        const all = sums?.[b.i]?.[2] ?? 0;
        const say = labelText(
          c,
          l,
          b.raw,
          all > 0 ? Math.abs(b.raw) / all : undefined,
          d.categories?.[b.i] ?? '',
          s,
        );
        const mid = stacked || l.pos === 'ctr';
        const p = mid
          ? at((x0 + x1) / 2, (y0 + y1) / 2, z0)
          : across
            ? at(x1, (y0 + y1) / 2, z0)
            : at((x0 + x1) / 2, y1, z0);
        dataLabel(c, l, say, p[0], p[1], mid || !across ? 0 : 1, mid || across ? 0 : -1, labels, undefined);
      }
    }
  } else {
    const between = va?.between ?? g.kind === 'line';
    const X = (i: number) => {
      const f = between ? (i + 0.5) / n : n > 1 ? i / (n - 1) : 0.5;
      return flipC ? 1 - f : f;
    };
    const base = new Array<number>(n).fill(0);
    const layers = g.series.map((s) => {
      const from = [...base];
      const to = Array.from({ length: n }, (_, i) => {
        const v = value(fin(s.values[i]), i);
        const top = stacked ? base[i]! + v : v;
        if (stacked) base[i] = top;
        return top;
      });
      return { from, to };
    });
    // A stack's strips lie under the fronts of the layers above them, so all strips go first.
    const passes = stacked ? (['strip', 'front'] as const) : (['both'] as const);
    for (const pass of passes)
      for (const si of order) {
        const s = g.series[si]!;
        const { from, to } = layers[si]!;
        const [z0, z1] = depthOf(seriesRow(si));
        const ribbon = g.kind === 'line';
        const fill = ribbon ? (s.fill ?? si % Math.max(1, d.fills.length)) : pointFill(d, g, s, si, -1);
        if (fill === undefined || n < 2) continue;
        if (pass !== 'front')
          for (let j = 0; j < n - 1; j++) {
            const i = turned >= 0 !== flipC ? j : n - 2 - j;
            if (ribbon && (typeof s.values[i] !== 'number' || typeof s.values[i + 1] !== 'number')) continue;
            const q: P2[] = [
              at(X(i), share(to[i]!), z0),
              at(X(i + 1), share(to[i + 1]!), z0),
              at(X(i + 1), share(to[i + 1]!), z1),
              at(X(i), share(to[i]!), z1),
            ];
            const seen = area2(q) * (flipC ? -1 : 1) < 0;
            if (ribbon) c.out.push(face(q, fill, seen ? 0.92 : SHADE_SIDE));
            else if (seen) c.out.push(face(q, fill, SHADE_TOP));
          }
        if (ribbon || pass === 'strip') continue;
        const end = turned >= 0 !== flipC ? n - 1 : 0;
        const low = (i: number) => (stacked ? share(from[i]!) : zero);
        if (turned !== 0)
          c.out.push(
            face(
              [
                at(X(end), low(end), z0),
                at(X(end), share(to[end]!), z0),
                at(X(end), share(to[end]!), z1),
                at(X(end), low(end), z1),
              ],
              fill,
              SHADE_SIDE,
            ),
          );
        const front: P2[] = to.map((v, i) => at(X(i), share(v), z0));
        for (let i = n - 1; i >= 0; i--) front.push(at(X(i), low(i), z0));
        c.out.push(face(front, fill));
      }
  }

  // ── Labels ──
  if (across ? showV : showC) {
    const count = across ? ticks.length : n;
    const mid = (i: number) =>
      across
        ? share(ticks[i]!)
        : g.kind === 'bar' || (va?.between ?? g.kind === 'line')
          ? (i + 0.5) / n
          : n > 1
            ? i / (n - 1)
            : 0.5;
    const st = across ? vst : cst;
    const m = (t: string) => c.m(t, st);
    const band = Math.max(1, w / Math.max(1, across ? count - 1 : n));
    const all = across ? vText : cText;
    const names = across ? undefined : bandLabels(all, band, m);
    let lines = all.map((t, i) => (m(t) > band ? (names?.[i] ?? wrapLabel(t, band, 4, m)) : [t]));
    const wide = Math.max(0, ...lines.flat().map(m));
    const skip = Math.max(1, ca?.skip ?? Math.ceil(wide / band - 0.02));
    if (skip > 1) lines = all.map((t) => [t]);
    for (let i = 0; i < count; i += across ? 1 : skip) {
      const f = mid(i);
      const p = at(!across && flipC ? 1 - f : f, 0, 0);
      for (const [j, t] of lines[i]!.entries())
        text(
          c,
          t,
          p[0],
          p[1] + (PPT.GAP_Y + PPT.ASCENT - PPT.HALF_DIGIT + j * PPT.LINE) * footF,
          st,
          'center',
        );
    }
  }
  if (across ? showC : showV)
    for (const [i, t] of (across ? cText : vText).entries()) {
      const f = across ? (i + 0.5) / n : share(ticks[i]!);
      const p = at(0, across && flipC ? 1 - f : f, wall);
      text(c, t, p[0] - PPT.GAP_X * (across ? CF : VF), p[1], across ? cst : vst, 'right');
    }
  c.out.push(...labels);
}

/** Twice a polygon's signed area (its winding on the screen). */
function area2(p: P2[]): number {
  let a = 0;
  for (let i = 0; i < p.length; i++) {
    const [x0, y0] = p[i]!;
    const [x1, y1] = p[(i + 1) % p.length]!;
    a += x0 * y1 - x1 * y0;
  }
  return a;
}

/** A bar: its top (or underside), the side that shows, and its front. */
function block(
  c: Cx,
  at: (x: number, y: number, z: number) => P2,
  x0: number,
  x1: number,
  y0: number,
  y1: number,
  z0: number,
  z1: number,
  fill: number,
  rightSeen: boolean,
  topSeen: boolean,
): void {
  const y = topSeen ? y1 : y0;
  const x = rightSeen ? x1 : x0;
  c.out.push(
    face([at(x0, y, z0), at(x1, y, z0), at(x1, y, z1), at(x0, y, z1)], fill, SHADE_TOP),
    face([at(x, y0, z0), at(x, y1, z0), at(x, y1, z1), at(x, y0, z1)], fill, SHADE_SIDE),
    face([at(x0, y0, z0), at(x1, y0, z0), at(x1, y1, z0), at(x0, y1, z0)], fill),
  );
}

/** A pie as a tilted disc: its wall where it faces out, then its top. */
function disc(c: Cx, area: Rect): void {
  const { d } = c;
  const g: Group = d.groups[0]!;
  const s = g.series[0]!;
  const vals = s.values.map((v) => Math.max(0, fin(v)));
  const sum = vals.reduce((a, b) => a + b, 0);
  if (!(sum > 0)) return;
  const tilt = Math.max(10, Math.min(90, Math.abs(fin(d.view!.rotX, 30)))) * DEG;
  const flat = Math.sin(tilt);
  const thick = 0.24 * Math.cos(tilt) * Math.max(0.05, Math.min(5, fin(d.view!.height, 100) / 100));
  const push = (i: number) => Math.min(4, fin(s.points?.find((p) => p[0] === i)?.[1].explode ?? s.explode));
  const most = Math.max(0, ...vals.map((_, i) => push(i)));
  const R = Math.min(area.w / 2, area.h / (2 * flat + thick / (1 + most))) / (1 + most);
  if (!(R > 0)) return;
  const cx = area.x + area.w / 2;
  const cy = area.y + (area.h - R * thick) / 2;
  const deep = R * thick;
  let a = -Math.PI / 2 + (fin(g.firstAngle) + fin(d.view!.rotY)) * DEG;
  const parts = vals.map((v, i) => {
    const a0 = a;
    a += (v / sum) * Math.PI * 2;
    return { i, v, a0, a1: a, mid: (a0 + a) / 2 };
  });
  const labels: Mark[] = [];
  const l = labelsOf(g, s);
  for (const p of [...parts].sort((q, r) => Math.sin(q.mid) - Math.sin(r.mid))) {
    if (!(p.v > 0)) continue;
    const fill = pointFill(d, g, s, 0, p.i);
    if (fill === undefined) continue;
    const x = cx + Math.cos(p.mid) * push(p.i) * R;
    const y = cy + Math.sin(p.mid) * push(p.i) * R * flat;
    const on = (t: number, down = 0): P2 => [x + Math.cos(t) * R, y + Math.sin(t) * R * flat + down];
    const arc = (from: number, to: number, down = 0): P2[] => {
      const k = Math.max(2, Math.ceil(((to - from) / Math.PI) * 48));
      return Array.from({ length: k + 1 }, (_, j) => on(from + ((to - from) * j) / k, down));
    };
    if (most > 0)
      for (const t of [p.a0, p.a1])
        c.out.push(face([[x, y], on(t), on(t, deep), [x, y + deep]], fill, SHADE_SIDE));
    // The wall shows where the rim faces down the screen (sine above 0), turn by turn.
    for (let turnNo = -1; turnNo <= 2; turnNo++) {
      const from = Math.max(p.a0, turnNo * 2 * Math.PI);
      const to = Math.min(p.a1, turnNo * 2 * Math.PI + Math.PI);
      if (to - from > 1e-6)
        c.out.push(face([...arc(from, to), ...arc(from, to, deep).reverse()], fill, SHADE_SIDE));
    }
    c.out.push(face([[x, y], ...arc(p.a0, p.a1)], fill));
    if (l) {
      const out = l.pos === 'outEnd';
      const r = out ? 1.12 : l.pos === 'ctr' ? 0.5 : 0.72;
      const say = labelText(c, l, p.v, p.v / sum, d.categories?.[p.i] ?? '', s);
      dataLabel(
        c,
        l,
        say,
        x + Math.cos(p.mid) * R * r,
        y + Math.sin(p.mid) * R * flat * r,
        0,
        0,
        labels,
        undefined,
      );
    }
  }
  c.out.push(...labels);
}
