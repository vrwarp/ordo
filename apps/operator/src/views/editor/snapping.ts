import { type Box, LOGICAL_HEIGHT, LOGICAL_WIDTH } from '@ordo/domain';

/** A space between two things, as wide as another beside it: along `axis` from `from` to `to`, across it at `at`. */
export type Gap = { axis: 'x' | 'y'; at: number; from: number; to: number };
/** The lines shown while something is moved, resized or drawn, and the equal spaces. */
export type Guides = { x: number[]; y: number[]; gaps?: Gap[] };
export type SnapResult = { x: number; y: number; guides: Guides };

/** Lines a box can snap to: canvas edges and centre plus every other object's edges and centre. */
export function snapTargets(others: Box[]): Guides {
  const x = [0, LOGICAL_WIDTH / 2, LOGICAL_WIDTH];
  const y = [0, LOGICAL_HEIGHT / 2, LOGICAL_HEIGHT];
  for (const b of others) {
    x.push(b.x, b.x + b.w / 2, b.x + b.w);
    y.push(b.y, b.y + b.h / 2, b.y + b.h);
  }
  return { x, y };
}

function bestOffset(edges: number[], lines: number[], threshold: number): { delta: number; line?: number } {
  let best: { delta: number; line?: number } = { delta: 0 };
  let bestAbs = threshold + 1e-9;
  for (const e of edges) {
    for (const l of lines) {
      const d = l - e;
      if (Math.abs(d) < bestAbs) {
        bestAbs = Math.abs(d);
        best = { delta: d, line: l };
      }
    }
  }
  return best;
}

/** Of a slide's very many objects, the first ones. */
const MOST = 400;
/** Spaces this near each other are equal. */
const SAME = 0.5;

/**
 * Where `box` goes along `axis` to stand as far from its neighbors in that row (column) as they do from each other:
 * between two, or as the next after two. And the spaces that are equal where it stands now.
 */
function spacing(box: Box, others: readonly Box[], axis: 'x' | 'y', threshold: number) {
  const [pos, size, cross, depth] =
    axis === 'x' ? (['x', 'w', 'y', 'h'] as const) : (['y', 'h', 'x', 'w'] as const);
  const lo = (b: Box) => b[pos];
  const hi = (b: Box) => b[pos] + b[size];
  // Beside it: those that reach into its row; a line across the slide or what lies under it all is no neighbor.
  const row = others
    .slice(0, MOST)
    .filter((b) => b[size] > 0 && b[cross] < box[cross] + box[depth] && b[cross] + b[depth] > box[cross]);
  const before = (at: number): Box | undefined =>
    row.reduce<Box | undefined>((m, b) => (hi(b) <= at && (!m || hi(b) > hi(m)) ? b : m), undefined);
  const after = (at: number): Box | undefined =>
    row.reduce<Box | undefined>((m, b) => (lo(b) >= at && (!m || lo(b) < lo(m)) ? b : m), undefined);
  const l = before(lo(box) + threshold);
  const r = after(hi(box) - threshold);
  const ll = l && before(lo(l));
  const rr = r && after(hi(r));
  const ways: { to: number; gaps: [number, number][] }[] = [];
  if (l && r) {
    const to = (hi(l) + lo(r) - box[size]) / 2;
    if (to > hi(l))
      ways.push({
        to,
        gaps: [
          [hi(l), to],
          [to + box[size], lo(r)],
        ],
      });
  }
  if (l && ll && lo(l) > hi(ll)) {
    const to = hi(l) + lo(l) - hi(ll);
    ways.push({
      to,
      gaps: [
        [hi(ll), lo(l)],
        [hi(l), to],
      ],
    });
  }
  if (r && rr && lo(rr) > hi(r)) {
    const to = lo(r) - (lo(rr) - hi(r)) - box[size];
    ways.push({
      to,
      gaps: [
        [to + box[size], lo(r)],
        [hi(r), lo(rr)],
      ],
    });
  }
  let best: number | undefined;
  for (const w of ways) {
    const d = w.to - lo(box);
    if (Math.abs(d) <= threshold && (best === undefined || Math.abs(d) < Math.abs(best))) best = d;
  }
  const at = box[cross] + box[depth] / 2;
  const gaps = ways
    .filter((w) => Math.abs(w.to - lo(box)) <= SAME)
    .flatMap((w) => w.gaps.map(([from, to]): Gap => ({ axis, at, from, to })));
  return { delta: best, gaps };
}

/**
 * Snap a moving box (its proposed x, y) to the nearest target line on each axis within `threshold`
 * logical px. Returns the snapped position and the guide lines that matched.
 */
export function snapBox(box: Box, others: Box[], threshold = 8): SnapResult {
  const t = snapTargets(others);
  const bx = bestOffset([box.x, box.x + box.w / 2, box.x + box.w], t.x, threshold);
  const by = bestOffset([box.y, box.y + box.h / 2, box.y + box.h], t.y, threshold);
  // An edge in line goes before an equal space, unless that is nearer by far.
  const on = (b: typeof bx, gap: number | undefined) =>
    gap === undefined || (b.line !== undefined && Math.abs(b.delta) <= Math.abs(gap) + 2)
      ? b
      : { delta: gap };
  const sx = on(bx, spacing(box, others, 'x', threshold).delta);
  const sy = on(by, spacing(box, others, 'y', threshold).delta);
  const at = { ...box, x: box.x + sx.delta, y: box.y + sy.delta };
  const gaps = [...spacing(at, others, 'x', threshold).gaps, ...spacing(at, others, 'y', threshold).gaps];
  return {
    x: at.x,
    y: at.y,
    guides: {
      x: 'line' in sx && sx.line !== undefined ? [sx.line] : [],
      y: 'line' in sy && sy.line !== undefined ? [sy.line] : [],
      ...(gaps.length ? { gaps } : {}),
    },
  };
}

/**
 * A corner or a side dragged to `p`, put on the nearest line: along `x`, `y` or both (a side goes one way). `from`:
 * the corner across from it, when the two keep their direction (an object that keeps its shape).
 */
export function snapPoint(
  p: { x: number; y: number },
  others: Box[],
  along: { x: boolean; y: boolean; from?: { x: number; y: number }; to?: { x: number; y: number } },
  threshold = 8,
): SnapResult {
  const t = snapTargets(others);
  const { from, to } = along;
  if (from && to) {
    const d = { x: to.x - from.x, y: to.y - from.y };
    const n = d.x * d.x + d.y * d.y;
    if (!(n > 0)) return { ...p, guides: { x: [], y: [] } };
    // Where the corner is drawn: on the way from the one across, as far as the pointer.
    const k = ((p.x - from.x) * d.x + (p.y - from.y) * d.y) / n;
    const q = { x: from.x + d.x * k, y: from.y + d.y * k };
    const bx = bestOffset([q.x], t.x, threshold);
    const by = bestOffset([q.y], t.y, threshold);
    const way =
      bx.line !== undefined &&
      d.x &&
      (by.line === undefined || !d.y || Math.abs(bx.delta) <= Math.abs(by.delta))
        ? { k: (bx.line - from.x) / d.x, guides: { x: [bx.line], y: [] } }
        : by.line !== undefined && d.y
          ? { k: (by.line - from.y) / d.y, guides: { x: [], y: [by.line] } }
          : undefined;
    return way
      ? { x: from.x + d.x * way.k, y: from.y + d.y * way.k, guides: way.guides }
      : { ...q, guides: { x: [], y: [] } };
  }
  const bx = along.x ? bestOffset([p.x], t.x, threshold) : { delta: 0 };
  const by = along.y ? bestOffset([p.y], t.y, threshold) : { delta: 0 };
  return {
    x: p.x + bx.delta,
    y: p.y + by.delta,
    guides: {
      x: 'line' in bx && bx.line !== undefined ? [bx.line] : [],
      y: 'line' in by && by.line !== undefined ? [by.line] : [],
    },
  };
}
