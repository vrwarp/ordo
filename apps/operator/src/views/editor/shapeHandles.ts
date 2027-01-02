import type { ShapeGeom, ShapeObject } from '@ordo/domain';
import { evalGuides } from '@ordo/renderer/geom/eval.ts';
import { BUILTIN_COUNT, type CompiledGeom, HANDLE_POLAR, HANDLE_STRIDE } from '@ordo/renderer/geom/ops.ts';
import { PRESET_GEOMS } from '@ordo/renderer/geom/presets.gen.ts';

/*
 * Track S (design-editor-tools §3.2 "Handle algorithm"): a preset shape's adjust handles, placed and dragged.
 * A preset's compiled handles (`CompiledGeom.h`, HANDLE_STRIDE numbers each: kind, ref1 min1 max1, ref2 min2
 * max2, pos x and pos y slots) are evaluated at the shape's box and adjust values with the renderer's own
 * evaluator, so a handle sits where the drawn shape puts it. A drag solves for the adjust values that bring
 * the handle to the pointer: per axis (XY) or angle then radius (polar), a 16-step search over the bounds and
 * a golden-section refine of the best bracket (at most 24 steps), repeated while the handle moves; values are
 * rounded and clamped to the bounds (which may depend on the other values) at the end. Angles past the
 * schema's ±1e7 go to `adjWide` with the clamped value beside them in `adj` (`storeAdj`). Pure; no warp or
 * renderer drawing code. Box-local logical px, before the box's rotation and flips.
 */

/** One adjust value a handle moves, and its bounds now. */
export interface HandleRef {
  readonly name: string;
  /** What the value follows: the handle's x or y (XY), or its radius or angle (polar). */
  readonly axis: 'x' | 'y' | 'r' | 'ang';
  readonly lo: number;
  readonly hi: number;
}

export interface ShapeHandle {
  /** The handle's index in the preset's handle list. */
  readonly index: number;
  readonly kind: 'xy' | 'polar';
  /** Where it is, box-local px. */
  readonly x: number;
  readonly y: number;
  /** The adjust values it moves (one or two). */
  readonly refs: readonly HandleRef[];
}

/** The widest an adjust value may be (`adj`); angles to ±21,600,000 are stored in `adjWide`. */
export const ADJ_LIMIT = 1e7;
export const ADJ_WIDE_LIMIT = 21_600_000;
/** Adjust pairs a shape stores at most (schema). */
const MAX_PAIRS = 10;
/** A full turn in 60,000ths of a degree: polar angles without bounds. */
const TURN = 21_600_000;
const SAMPLES = 16;
const REFINE_STEPS = 24;
const ROUNDS = 8;
/** Close enough: the handle is within this many px of the pointer. */
const DONE_PX = 0.25;

type Pairs = [string, number][];

const fin = (v: unknown, d = 0): number => (typeof v === 'number' && Number.isFinite(v) ? v : d);

/** The adjust pairs a geometry is drawn with: `adj`, with a pair of `adjWide` winning over its name (M9). */
export function effectiveAdj(g: Pick<ShapeGeom, 'adj' | 'adjWide'> | undefined): Pairs {
  const out: Pairs = [];
  for (const [n, v] of g?.adj ?? [])
    if (typeof n === 'string' && !out.some((p) => p[0] === n)) out.push([n, fin(v)]);
  for (const [n, v] of g?.adjWide ?? []) {
    if (typeof n !== 'string') continue;
    const i = out.findIndex((p) => p[0] === n);
    if (i >= 0) out[i] = [n, fin(v)];
    else out.push([n, fin(v)]);
  }
  return out.slice(0, MAX_PAIRS);
}

/**
 * Adjust pairs as the schema stores them: each value in `adj` within ±1e7; a value past that also in
 * `adjWide` (±21,600,000), with the clamped one in `adj` for older builds. At most 10 pairs of each.
 */
export function storeAdj(pairs: readonly (readonly [string, number])[]): Pick<ShapeGeom, 'adj' | 'adjWide'> {
  const adj: Pairs = [];
  const wide: Pairs = [];
  for (const [n, raw] of pairs.slice(0, MAX_PAIRS)) {
    const v = Math.round(Math.min(ADJ_WIDE_LIMIT, Math.max(-ADJ_WIDE_LIMIT, fin(raw))));
    adj.push([n.slice(0, 16), Math.min(ADJ_LIMIT, Math.max(-ADJ_LIMIT, v))]);
    if (Math.abs(v) > ADJ_LIMIT) wide.push([n.slice(0, 16), v]);
  }
  return { ...(adj.length ? { adj } : {}), ...(wide.length ? { adjWide: wide } : {}) };
}

const withPair = (pairs: Pairs, name: string, v: number): Pairs => {
  const i = pairs.findIndex((p) => p[0] === name);
  if (i >= 0) {
    const out = pairs.slice();
    out[i] = [name, v];
    return out;
  }
  return pairs.length >= MAX_PAIRS ? pairs : [...pairs, [name, v]];
};

interface Ctx {
  readonly geom: CompiledGeom;
  readonly box: { w: number; h: number };
  readonly base: number;
}

function ctxOf(preset: string, w: number, h: number): Ctx | undefined {
  const geom = typeof preset === 'string' ? PRESET_GEOMS.get(preset) : undefined;
  if (!geom?.h?.length) return undefined;
  const box = { w: Math.max(1, Math.abs(fin(w, 1))), h: Math.max(1, Math.abs(fin(h, 1))) };
  return { geom, box, base: BUILTIN_COUNT + geom.k.length };
}

const slotVal = (vals: Float64Array, s: number, d: number) => (s >= 0 && s < vals.length ? vals[s]! : d);

/** The handle `i` at `pairs`: its position and its refs with their bounds now. */
function handleAt(c: Ctx, i: number, pairs: Pairs): ShapeHandle | undefined {
  const h = c.geom.h!;
  const at = i * HANDLE_STRIDE;
  if (at + HANDLE_STRIDE > h.length) return undefined;
  const vals = evalGuides(c.geom, c.box, pairs);
  const polar = h[at] === HANDLE_POLAR;
  const refs: HandleRef[] = [];
  for (const k of [0, 1]) {
    const ref = h[at + 1 + k * 3]!;
    const name = ref >= 0 ? c.geom.a[ref] : undefined;
    if (!name) continue;
    const axis = polar ? (k === 0 ? 'r' : 'ang') : k === 0 ? 'x' : 'y';
    const dLo = axis === 'ang' ? 0 : -ADJ_LIMIT;
    const dHi = axis === 'ang' ? TURN - 1 : ADJ_LIMIT;
    const a = slotVal(vals, h[at + 2 + k * 3]!, dLo);
    const b = slotVal(vals, h[at + 3 + k * 3]!, dHi);
    const lo = Math.max(-ADJ_WIDE_LIMIT, Math.min(a, b));
    const hi = Math.min(ADJ_WIDE_LIMIT, Math.max(a, b));
    refs.push({ name, axis, lo, hi });
  }
  return {
    index: i,
    kind: polar ? 'polar' : 'xy',
    x: slotVal(vals, h[at + 7]!, 0),
    y: slotVal(vals, h[at + 8]!, 0),
    refs,
  };
}

/** Every handle of a preset at a box and adjust pairs that moves at least one adjust value. */
export function shapeHandles(
  preset: string,
  w: number,
  h: number,
  pairs: readonly (readonly [string, number])[] = [],
): ShapeHandle[] {
  const c = ctxOf(preset, w, h);
  if (!c) return [];
  const p = pairs.slice(0, MAX_PAIRS).map(([n, v]): [string, number] => [n, fin(v)]);
  const out: ShapeHandle[] = [];
  const n = Math.floor(c.geom.h!.length / HANDLE_STRIDE);
  for (let i = 0; i < n; i++) {
    const hd = handleAt(c, i, p);
    if (hd?.refs.length) out.push(hd);
  }
  return out;
}

/** Bounds of an adjust value now: those of the first handle that moves it, else ±1e7. */
export function adjBounds(
  preset: string,
  w: number,
  h: number,
  pairs: readonly (readonly [string, number])[],
  name: string,
): [number, number] {
  for (const hd of shapeHandles(preset, w, h, pairs))
    for (const r of hd.refs) if (r.name === name) return [r.lo, r.hi];
  return [-ADJ_LIMIT, ADJ_LIMIT];
}

/** The value of adjust `name` as the shape draws it (its pair, else the preset's default). */
export function adjValue(
  preset: string,
  w: number,
  h: number,
  pairs: readonly (readonly [string, number])[],
  name: string,
): number {
  const c =
    ctxOf(preset, w, h) ??
    (() => {
      const geom = PRESET_GEOMS.get(preset);
      return geom
        ? {
            geom,
            box: { w: Math.max(1, Math.abs(w)), h: Math.max(1, Math.abs(h)) },
            base: BUILTIN_COUNT + geom.k.length,
          }
        : undefined;
    })();
  if (!c) return 0;
  const i = c.geom.a.indexOf(name);
  if (i < 0) return 0;
  const vals = evalGuides(
    c.geom,
    c.box,
    pairs.map(([n, v]): [string, number] => [n, fin(v)]),
  );
  return vals[c.base + i] ?? 0;
}

/** argmin of `f` over [lo, hi]: 16 samples (and `cur`), then a golden-section refine of the best bracket. */
function minimise(f: (v: number) => number, lo: number, hi: number, cur: number): number {
  let best = Math.min(hi, Math.max(lo, cur));
  let bestF = f(best);
  if (!(hi > lo)) return lo;
  const step = (hi - lo) / SAMPLES;
  let at = -1;
  for (let i = 0; i <= SAMPLES; i++) {
    const v = lo + step * i;
    const fv = f(v);
    if (fv < bestF) {
      best = v;
      bestF = fv;
      at = i;
    }
  }
  const centre = at >= 0 ? lo + step * at : best;
  let a = Math.max(lo, centre - step);
  let b = Math.min(hi, centre + step);
  const g = (Math.sqrt(5) - 1) / 2;
  let x1 = b - g * (b - a);
  let x2 = a + g * (b - a);
  let f1 = f(x1);
  let f2 = f(x2);
  for (let k = 0; k < REFINE_STEPS; k++) {
    if (f1 <= f2) {
      b = x2;
      x2 = x1;
      f2 = f1;
      x1 = b - g * (b - a);
      f1 = f(x1);
    } else {
      a = x1;
      x1 = x2;
      f1 = f2;
      x2 = a + g * (b - a);
      f2 = f(x2);
    }
  }
  const v = f1 <= f2 ? x1 : x2;
  return Math.min(f1, f2) < bestF ? v : best;
}

/**
 * The adjust pairs that bring handle `index` closest to `target` (box-local px): solved within the handle's
 * bounds, rounded, clamped. Pairs not moved by the handle are kept. Unknown preset or handle: `pairs` as given.
 */
export function dragHandle(
  preset: string,
  w: number,
  h: number,
  pairs: readonly (readonly [string, number])[],
  index: number,
  target: { x: number; y: number },
): [string, number][] {
  const c = ctxOf(preset, w, h);
  let p: Pairs = pairs.slice(0, MAX_PAIRS).map(([n, v]): [string, number] => [n, fin(v)]);
  const start = c ? handleAt(c, index, p) : undefined;
  if (!c || !start?.refs.length) return p;
  const tx = fin(target.x, start.x);
  const ty = fin(target.y, start.y);
  const dist = (hd: ShapeHandle | undefined, axis: HandleRef['axis']) =>
    !hd
      ? Number.POSITIVE_INFINITY
      : axis === 'x'
        ? Math.abs(hd.x - tx)
        : axis === 'y'
          ? Math.abs(hd.y - ty)
          : Math.hypot(hd.x - tx, hd.y - ty);
  // Polar: the angle first (it says where around the centre), then the radius.
  const order = [...start.refs].sort((a, b) => (a.axis === 'ang' ? -1 : b.axis === 'ang' ? 1 : 0));
  for (let round = 0; round < ROUNDS; round++) {
    for (const ref of order) {
      const now = handleAt(c, index, p);
      const r = now?.refs.find((x) => x.name === ref.name) ?? ref;
      const cur = adjValue(preset, w, h, p, ref.name);
      const v = minimise(
        (x) => dist(handleAt(c, index, withPair(p, ref.name, x)), ref.axis),
        r.lo,
        r.hi,
        cur,
      );
      p = withPair(p, ref.name, v);
    }
    const hd = handleAt(c, index, p);
    if (hd && Math.hypot(hd.x - tx, hd.y - ty) <= DONE_PX) break;
  }
  // Whole numbers (as decks store them), within the bounds the other values give (twice: they may depend
  // on each other).
  for (let pass = 0; pass < 2; pass++) {
    const hd = handleAt(c, index, p);
    for (const r of hd?.refs ?? []) {
      const v = Math.round(adjValue(preset, w, h, p, r.name));
      p = withPair(p, r.name, Math.min(Math.floor(r.hi), Math.max(Math.ceil(r.lo), v)));
    }
  }
  return p;
}

/**
 * Handles are hidden when the box's shorter side on screen is smaller than this many times what a handle keeps clear of
 * an anchor: there is no room between the anchors then (48 px with a mouse, 118 px under a finger).
 */
const MIN_BOX_REACHES = 3.2;

/** A handle as the canvas shows it: at (x, y), which is (dx, dy) from where its adjust values put it. */
export interface ShownHandle extends ShapeHandle {
  readonly dx: number;
  readonly dy: number;
}

/** A resize box's anchors: its corners and edge middles. */
export function anchorPoints(w: number, h: number): { x: number; y: number }[] {
  const out: { x: number; y: number }[] = [];
  for (const ax of [0, 0.5, 1])
    for (const ay of [0, 0.5, 1]) if (ax !== 0.5 || ay !== 0.5) out.push({ x: ax * w, y: ay * h });
  return out;
}

/**
 * The handles shown on screen at `scale` (screen px per logical px): none when the box is too small
 * on screen to hold one between its anchors. One whose hit area (`hitPx`) would overlap a resize anchor's (`anchorPx`, at the
 * corners and edge middles) is shown moved towards the box's middle until it is clear: hiding it, as 0.18 did,
 * lost it in the middle of a drag, with no way to take it back.
 */
export function shownHandles(
  handles: readonly ShapeHandle[],
  w: number,
  h: number,
  scale: number,
  hitPx: number,
  anchorPx: number,
): ShownHandle[] {
  const s = fin(scale, 0);
  const bw = Math.abs(fin(w)) * s;
  const bh = Math.abs(fin(h)) * s;
  const reach = (hitPx + anchorPx) / 2;
  if (!(s > 0) || Math.min(bw, bh) < reach * MIN_BOX_REACHES) return [];
  const anchors = anchorPoints(bw, bh);
  const free = (x: number, y: number) =>
    anchors.every((a) => Math.max(Math.abs(x - a.x), Math.abs(y - a.y)) >= reach);
  const shown = handles.map((hd): ShownHandle => {
    const x = hd.x * s;
    const y = hd.y * s;
    const far = Math.hypot(bw / 2 - x, bh / 2 - y);
    for (let d = 0; d < far; d++) {
      const px = x + ((bw / 2 - x) / far) * d;
      const py = y + ((bh / 2 - y) / far) * d;
      if (free(px, py))
        return d === 0
          ? { ...hd, dx: 0, dy: 0 }
          : { ...hd, x: px / s, y: py / s, dx: (px - x) / s, dy: (py - y) / s };
    }
    return { ...hd, dx: 0, dy: 0 };
  });
  return apart(shown, bw / s, bh / s, s, hitPx, free);
}

/** How near two handles' middles may come: this part of a handle's hit area (14 px with a mouse, its drawn size). */
const APART = 0.7;

/**
 * `shown` with none on top of another, where only the upper could be taken hold of: a later one moves aside to the
 * nearest clear place, towards the box's middle first. `free`: where on screen a handle may stand.
 */
function apart(
  shown: readonly ShownHandle[],
  w: number,
  h: number,
  s: number,
  hitPx: number,
  free: (x: number, y: number) => boolean,
): ShownHandle[] {
  const gap = hitPx * APART;
  const out: ShownHandle[] = [];
  const clear = (x: number, y: number) => out.every((o) => Math.hypot(o.x * s - x, o.y * s - y) >= gap);
  for (const hd of shown) {
    const x = hd.x * s;
    const y = hd.y * s;
    let at: { x: number; y: number } | undefined;
    if (!clear(x, y)) {
      const to = Math.atan2((h * s) / 2 - y, (w * s) / 2 - x);
      for (let ring = 1; ring <= 3 && !at; ring++)
        for (let k = 0; k < 16 && !at; k++) {
          // Towards the middle, then a step to either side of that, and so on round.
          const a = to + (Math.ceil(k / 2) * (k % 2 ? 1 : -1) * Math.PI) / 8;
          const q = { x: x + Math.cos(a) * gap * ring * 1.05, y: y + Math.sin(a) * gap * ring * 1.05 };
          if (clear(q.x, q.y) && free(q.x, q.y)) at = q;
        }
    }
    out.push(
      at ? { ...hd, x: at.x / s, y: at.y / s, dx: hd.dx + (at.x - x) / s, dy: hd.dy + (at.y - y) / s } : hd,
    );
  }
  return out;
}

/** Handle sizes on screen (§3.2): drawn 14 px; hit 44 px under a finger, 20 px with a mouse. */
export const HANDLE_DRAWN_PX = 14;
export const HANDLE_HIT_FINE_PX = 20;
export const HANDLE_HIT_COARSE_PX = 44;
/** The Transformer's anchors: about 10 px with a mouse, 30 px under a finger (SlideCanvas `touchAnchor`). */
export const ANCHOR_FINE_PX = 10;
export const ANCHOR_COARSE_PX = 30;

/** The hit areas on screen of a handle and of a resize anchor, for a finger or a mouse. */
export interface HandleSizes {
  readonly hit: number;
  readonly anchor: number;
}
export const handleSizes = (coarse: boolean): HandleSizes =>
  coarse
    ? { hit: HANDLE_HIT_COARSE_PX, anchor: ANCHOR_COARSE_PX }
    : { hit: HANDLE_HIT_FINE_PX, anchor: ANCHOR_FINE_PX };

/**
 * The handles a preset shape shows on the canvas at `scale` (screen px per logical px): placed from the pairs
 * it is drawn with (`adjWide` winning), at the box the renderer draws (`clampBox`: a zero, negative or
 * non-finite side draws nothing, so it shows no handle), kept clear of the anchors as `shownHandles` says for the pointer.
 */
export function canvasHandles(
  o: ShapeObject,
  scale: number,
  coarse: boolean,
  /** Whether it has a resize box round it; one without has its handles where they are, at any size. */
  boxed = true,
): ShownHandle[] {
  const preset = o.geom?.preset;
  const w = o.box?.w;
  const h = o.box?.h;
  if (typeof preset !== 'string' || !(Number.isFinite(w) && w > 0 && Number.isFinite(h) && h > 0)) return [];
  const { hit, anchor } = handleSizes(coarse);
  if (!boxed) {
    const all = shapeHandles(preset, w, h, effectiveAdj(o.geom)).map((hd) => ({ ...hd, dx: 0, dy: 0 }));
    return scale > 0 ? apart(all, w, h, scale, hit, () => true) : all;
  }
  return shownHandles(shapeHandles(preset, w, h, effectiveAdj(o.geom)), w, h, scale, hit, anchor);
}

/**
 * The Konva Group props of a shape's handle frame: box-local px mapped as the renderer places a box
 * (`placeBox`: flipped about the box's centre, rotated about it). Konva applies translate(x, y), rotate,
 * scale, translate(-offset), the same order.
 */
export function handleFrame(o: Pick<ShapeObject, 'box' | 'flipH' | 'flipV'>): {
  x: number;
  y: number;
  offsetX: number;
  offsetY: number;
  rotation: number;
  scaleX: number;
  scaleY: number;
} {
  const b = o.box;
  return {
    x: b.x + b.w / 2,
    y: b.y + b.h / 2,
    offsetX: b.w / 2,
    offsetY: b.h / 2,
    rotation: b.rotation ?? 0,
    scaleX: o.flipH ? -1 : 1,
    scaleY: o.flipV ? -1 : 1,
  };
}
