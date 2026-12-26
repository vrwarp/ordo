import type { Transition, TransitionStyle } from '@ordo/domain';
import { smoothstep } from './timing.ts';

/**
 * How one slide gives way to the next (design/36): the shapes and movements behind `TransitionStyle`, for both
 * compositors. The WebGPU pair shader has them as `FX_WGSL`, Canvas 2D as the path and strip functions here; the two
 * are the same formulas, checked against each other by the tests.
 *
 * A style travels to the render thread as one number, `fxCode`: 0 is the plain crossfade.
 *
 * Three families: MASKS choose, for each point, the old slide or the new one; MOVES slide one or both along; TURNS
 * place them as sheets in space. The masks also reveal single objects (`parts.ts`).
 */

export const FX_NONE = 0;
export const FX_BLACK = 1;
export const FX_WIPE = 2;
export const FX_SPLIT = 3;
export const FX_CIRCLE = 4;
export const FX_DIAMOND = 5;
export const FX_WEDGE = 6;
export const FX_WHEEL = 7;
export const FX_BLINDS = 8;
export const FX_STRIPS = 9;
export const FX_DISSOLVE = 10;
export const FX_PUSH = 11;
export const FX_COVER = 12;
export const FX_UNCOVER = 13;
export const FX_CUBE = 14;
export const FX_GALLERY = 15;
export const FX_FLIP = 16;

const KIND: Record<TransitionStyle['name'], number> = {
  black: FX_BLACK,
  wipe: FX_WIPE,
  split: FX_SPLIT,
  circle: FX_CIRCLE,
  diamond: FX_DIAMOND,
  wedge: FX_WEDGE,
  wheel: FX_WHEEL,
  blinds: FX_BLINDS,
  strips: FX_STRIPS,
  dissolve: FX_DISSOLVE,
  push: FX_PUSH,
  cover: FX_COVER,
  uncover: FX_UNCOVER,
  cube: FX_CUBE,
  gallery: FX_GALLERY,
  flip: FX_FLIP,
};

export const DIR_L = 0;
export const DIR_R = 1;
export const DIR_U = 2;
export const DIR_D = 3;
export const DIR_IN = 4;
export const DIR_OUT = 5;
const DIR = { l: DIR_L, r: DIR_R, u: DIR_U, d: DIR_D, in: DIR_IN, out: DIR_OUT } as const;

export type FxDir = keyof typeof DIR;
export const dirCode = (d: FxDir | undefined, fallback: number): number =>
  d ? (DIR[d] ?? fallback) : fallback;

/** The way a style goes when the slide does not say. */
const DEFAULT_DIR: Partial<Record<TransitionStyle['name'], number>> = {
  wipe: DIR_L,
  strips: DIR_L,
  blinds: DIR_U,
  push: DIR_R,
  cover: DIR_R,
  uncover: DIR_L,
  cube: DIR_R,
  gallery: DIR_R,
  flip: DIR_R,
};

/** A transition's style as one number for the render thread: kind × 8 + direction; 0 for a cut or a crossfade. */
export function fxCode(t: Transition | undefined): number {
  if (t?.kind !== 'crossfade' || !t.style) return 0;
  const kind = KIND[t.style.name];
  if (!kind) return 0;
  return kind * 8 + dirCode(t.style.dir, DEFAULT_DIR[t.style.name] ?? DIR_OUT);
}

export function fxKind(code: number): number {
  /* @hot */
  return code >> 3;
}
export function fxDir(code: number): number {
  /* @hot */
  return code & 7;
}

/** A crossfade code is any this build does not draw. */
export function validFx(code: unknown): number {
  return typeof code === 'number' && Number.isInteger(code) && code >= 8 && code < (FX_FLIP + 1) * 8
    ? code
    : 0;
}

/** Progress as the style moves: even for a mask or a fade through black, easing in and out for what travels. */
export function fxProgress(code: number, linear: number): number {
  /* @hot */
  const p = Math.min(1, Math.max(0, linear));
  return fxKind(code) >= FX_PUSH ? smoothstep(p) : p;
}

export const BLINDS = 6;
/** Cells across a dissolve; square, so the count down follows the shape. */
export const DISSOLVE_CELLS = 40;
/** Steps along a strips wipe. */
export const STRIPS = 16;

/** 0 to 1, evenly spread over the cells of a dissolve and the same on every screen. */
export function cellRank(x: number, y: number): number {
  /* @hot */
  const v = Math.sin(x * 12.9898 + y * 78.233) * 43758.5453;
  return v - Math.floor(v);
}

/** How far along a wipe from side `dir` a point is, 0 where it starts. `u`, `v` 0..1 in the box. */
function along(dir: number, u: number, v: number): number {
  /* @hot */
  if (dir === DIR_R) return 1 - u;
  if (dir === DIR_U) return v;
  if (dir === DIR_D) return 1 - v;
  return u;
}

/**
 * Whether the new slide shows at (u, v) once a mask is `p` through: the rule both drawers follow, without the soft
 * edge. `aspect` is the box's width over its height.
 */
export function maskAt(kind: number, dir: number, p: number, u: number, v: number, aspect: number): boolean {
  if (p <= 0) return false;
  if (p >= 1) return true;
  const inward = dir === DIR_IN;
  const q = inward ? 1 - p : p;
  let inside: boolean;
  switch (kind) {
    case FX_WIPE:
      return along(dir, u, v) < p;
    case FX_SPLIT:
      inside = 2 * Math.abs((dir === DIR_U || dir === DIR_D ? v : u) - 0.5) < q;
      return inside !== inward;
    case FX_CIRCLE: {
      const x = (u - 0.5) * aspect;
      const y = v - 0.5;
      inside = Math.hypot(x, y) < q * Math.hypot(aspect / 2, 0.5);
      return inside !== inward;
    }
    case FX_DIAMOND:
      inside = Math.abs(u - 0.5) + Math.abs(v - 0.5) < q;
      return inside !== inward;
    case FX_WEDGE:
      return Math.abs(Math.atan2((u - 0.5) * aspect, 0.5 - v)) < p * Math.PI;
    case FX_WHEEL: {
      const a = Math.atan2((u - 0.5) * aspect, 0.5 - v);
      return (a < 0 ? a + 2 * Math.PI : a) < p * 2 * Math.PI;
    }
    case FX_BLINDS: {
      const t = (dir === DIR_L || dir === DIR_R ? u : v) * BLINDS;
      return t - Math.floor(t) < p;
    }
    case FX_STRIPS: {
      const s = along(dir === DIR_R || dir === DIR_D ? DIR_R : DIR_L, u, v);
      return (s + Math.floor(v * STRIPS) / STRIPS) / 2 < p;
    }
    case FX_DISSOLVE:
      return cellRank(Math.floor(u * DISSOLVE_CELLS), Math.floor((v * DISSOLVE_CELLS) / aspect)) < p;
    default:
      return false;
  }
}

type Path = Pick<
  CanvasRenderingContext2D | OffscreenCanvasRenderingContext2D,
  'moveTo' | 'lineTo' | 'arc' | 'rect' | 'closePath'
>;

/**
 * The shape `maskAt` describes, as a path over the box (x, y, w, h), for a clip. Returns whether the path is of the
 * points NOT in it (with the box itself in the path: clip even-odd).
 */
export function maskPath(
  ctx: Path,
  kind: number,
  dir: number,
  p: number,
  x: number,
  y: number,
  w: number,
  h: number,
): boolean {
  /* @hot */
  const inward = dir === DIR_IN;
  const q = inward ? 1 - p : p;
  const cx = x + w / 2;
  const cy = y + h / 2;
  switch (kind) {
    case FX_WIPE:
      if (dir === DIR_R) ctx.rect(x + w * (1 - p), y, w * p, h);
      else if (dir === DIR_U) ctx.rect(x, y, w, h * p);
      else if (dir === DIR_D) ctx.rect(x, y + h * (1 - p), w, h * p);
      else ctx.rect(x, y, w * p, h);
      return false;
    case FX_SPLIT:
      if (inward) ctx.rect(x, y, w, h);
      if (dir === DIR_U || dir === DIR_D) ctx.rect(x, cy - (h * q) / 2, w, h * q);
      else ctx.rect(cx - (w * q) / 2, y, w * q, h);
      return inward;
    case FX_CIRCLE: {
      if (inward) ctx.rect(x, y, w, h);
      const r = q * Math.hypot(w / 2, h / 2);
      ctx.moveTo(cx + r, cy);
      ctx.arc(cx, cy, r, 0, 2 * Math.PI);
      return inward;
    }
    case FX_DIAMOND:
      if (inward) ctx.rect(x, y, w, h);
      ctx.moveTo(cx, cy - h * q);
      ctx.lineTo(cx + w * q, cy);
      ctx.lineTo(cx, cy + h * q);
      ctx.lineTo(cx - w * q, cy);
      ctx.closePath();
      return inward;
    case FX_WEDGE:
    case FX_WHEEL: {
      const r = Math.hypot(w, h);
      const top = -Math.PI / 2;
      ctx.moveTo(cx, cy);
      if (kind === FX_WEDGE) ctx.arc(cx, cy, r, top - p * Math.PI, top + p * Math.PI);
      else ctx.arc(cx, cy, r, top, top + p * 2 * Math.PI);
      ctx.closePath();
      return false;
    }
    case FX_BLINDS:
      for (let i = 0; i < BLINDS; i++)
        if (dir === DIR_L || dir === DIR_R) ctx.rect(x + (i * w) / BLINDS, y, (w * p) / BLINDS, h);
        else ctx.rect(x, y + (i * h) / BLINDS, w, (h * p) / BLINDS);
      return false;
    case FX_STRIPS:
      for (let i = 0; i < STRIPS; i++) {
        const s = Math.min(1, Math.max(0, 2 * p - i / STRIPS));
        if (s <= 0) continue;
        if (dir === DIR_R || dir === DIR_D)
          ctx.rect(x + w * (1 - s), y + (i * h) / STRIPS, w * s, h / STRIPS);
        else ctx.rect(x, y + (i * h) / STRIPS, w * s, h / STRIPS);
      }
      return false;
    case FX_DISSOLVE: {
      const c = w / DISSOLVE_CELLS;
      const rows = Math.ceil(h / c);
      for (let j = 0; j < rows; j++) {
        // Neighbours in a row as one rectangle: fewer edges, no hairlines between them.
        let from = -1;
        for (let i = 0; i <= DISSOLVE_CELLS; i++) {
          const on = i < DISSOLVE_CELLS && cellRank(i, j) < p;
          if (on && from < 0) from = i;
          else if (!on && from >= 0) {
            ctx.rect(x + from * c, y + j * c, (i - from) * c, Math.min(c, h - j * c));
            from = -1;
          }
        }
      }
      return false;
    }
  }
  ctx.rect(x, y, w, h);
  return false;
}

/** Whether a kind chooses between the slides point by point. */
export function isMask(kind: number): boolean {
  /* @hot */
  return kind >= FX_WIPE && kind <= FX_DISSOLVE;
}

/**
 * Where a moving slide is, as offsets of its own size: out = [oldX, oldY, newX, newY]. `cover` leaves the old one
 * where it is, `uncover` the new one.
 */
export function moveOffsets(kind: number, dir: number, e: number, out: Float64Array): void {
  /* @hot */
  // The side the new slide comes from; what leaves goes the other way, but for `uncover`, which leaves by its side.
  const sx = dir === DIR_R ? 1 : dir === DIR_L ? -1 : 0;
  const sy = dir === DIR_D ? 1 : dir === DIR_U ? -1 : 0;
  out[0] = kind === FX_PUSH ? -sx * e : kind === FX_UNCOVER ? sx * e : 0;
  out[1] = kind === FX_PUSH ? -sy * e : kind === FX_UNCOVER ? sy * e : 0;
  out[2] = kind === FX_UNCOVER ? 0 : sx * (1 - e);
  out[3] = kind === FX_UNCOVER ? 0 : sy * (1 - e);
}

/** How far the viewer stands from a turning sheet, in frame widths. */
export const TURN_DISTANCE = 1.8;

/**
 * A turning slide as a sheet seen from above, in frame widths: out = [cx, cz, ux, uz, shade], its centre, the way
 * its width runs, and how lit it is (0: turned away, not drawn). The viewer is at z = -TURN_DISTANCE; at z = 0,
 * facing them, the sheet fills the frame.
 */
export function turnSheet(kind: number, dir: number, e: number, isNew: boolean, out: Float64Array): void {
  /* @hot */
  const s = dir === DIR_L ? -1 : 1;
  let cx = 0;
  let cz = 0;
  let a = 0;
  let shade = 1;
  const swell = Math.sin(e * Math.PI);
  if (kind === FX_CUBE) {
    a = ((isNew ? 1 - e : -e) * Math.PI) / 2;
    // A cube half a frame deep behind the screen, pulled back while it turns so its edge stays in the frame.
    cx = 0.5 * Math.sin(a);
    cz = 0.5 - 0.5 * Math.cos(a) + 0.32 * swell;
    shade = 0.35 + 0.65 * Math.cos(a);
  } else if (kind === FX_GALLERY) {
    const t = isNew ? 1 - e : e;
    a = (isNew ? 1 : -1) * t * 0.9;
    cx = (isNew ? 1 : -1) * t * 1.08;
    cz = t * 0.55 + 0.12 * swell;
    shade = 1 - 0.45 * t;
  } else {
    a = (isNew ? 1 - e : -e) * Math.PI;
    cz = 0.25 * swell;
    shade = Math.cos(a) > 0 ? 0.45 + 0.55 * Math.cos(a) : 0;
  }
  out[0] = s * cx;
  out[1] = cz;
  out[2] = Math.cos(a);
  out[3] = s * Math.sin(a);
  out[4] = shade;
}

/** Where a sheet's upright line `u` (0..1 of its width) is drawn: out = [x from the middle in frame widths, enlargement]. */
export function turnPoint(sheet: Float64Array, u: number, out: Float64Array): void {
  /* @hot */
  const x = sheet[0]! + (u - 0.5) * sheet[2]!;
  const z = sheet[1]! + (u - 0.5) * sheet[3]!;
  const near = TURN_DISTANCE / Math.max(0.05, z + TURN_DISTANCE);
  out[0] = x * near;
  out[1] = near;
}

/** Softness of a mask's edge in the shader, as a share of the way it goes. */
const SOFT = 0.05;

/**
 * The same in WGSL: `fxMask`, how much of the new slide shows at `uv`. `fx` = kind, direction, progress (as `fxProgress`); `size` the box in pixels.
 */
export const FX_WGSL = /* wgsl */ `
fn fxAlong(dir: f32, uv: vec2f) -> f32 {
  if (dir > 2.5) { return 1.0 - uv.y; }
  if (dir > 1.5) { return uv.y; }
  if (dir > 0.5) { return 1.0 - uv.x; }
  return uv.x;
}
fn fxEdge(d: f32, p: f32) -> f32 {
  // d runs 0..1; the soft edge starts before 0 and ends past 1, so nothing is left at either end.
  let s = ${SOFT};
  return clamp((p * (1.0 + s) - d) / s, 0.0, 1.0);
}
fn fxMask(fx: vec4f, uv: vec2f, size: vec2f) -> f32 {
  let kind = fx.x;
  let dir = fx.y;
  let p = fx.z;
  if (p <= 0.0) { return 0.0; }
  if (p >= 1.0) { return 1.0; }
  let aspect = size.x / max(size.y, 1.0);
  let c = uv - vec2f(0.5);
  let inward = dir > 3.5 && dir < 4.5;
  let pi = 3.14159265;
  if (kind < 2.5) { return fxEdge(fxAlong(dir, uv), p); }
  if (kind < 5.5) {
    var d = 0.0;
    if (kind < 3.5) { d = 2.0 * abs(select(c.x, c.y, dir > 1.5 && dir < 3.5)); }
    else if (kind < 4.5) { d = length(vec2f(c.x * aspect, c.y)) / length(vec2f(aspect * 0.5, 0.5)); }
    else { d = abs(c.x) + abs(c.y); }
    return fxEdge(select(d, 1.0 - d, inward), p);
  }
  if (kind < 7.5) {
    let a = atan2(c.x * aspect, -c.y);
    if (kind < 6.5) { return fxEdge(abs(a) / pi, p); }
    return fxEdge(select(a, a + 2.0 * pi, a < 0.0) / (2.0 * pi), p);
  }
  if (kind < 8.5) { return fxEdge(fract(select(uv.y, uv.x, dir < 1.5) * ${BLINDS}.0), p); }
  if (kind < 9.5) {
    let s = select(uv.x, 1.0 - uv.x, (dir > 0.5 && dir < 1.5) || (dir > 2.5 && dir < 3.5));
    return select(0.0, 1.0, (s + floor(uv.y * ${STRIPS}.0) / ${STRIPS}.0) * 0.5 < p);
  }
  let cell = floor(vec2f(uv.x, uv.y / aspect) * ${DISSOLVE_CELLS}.0);
  return select(0.0, 1.0, fract(sin(cell.x * 12.9898 + cell.y * 78.233) * 43758.5453) < p);
}
`;

/**
 * Two slides mixed by `fx`, for the pair shader; needs `FX_WGSL` and its `sample_srcA`, `sample_srcB`. Where a side
 * is sampled is in xy, how much of it shows in z, how lit it is in w.
 */
export const FX_PAIR_WGSL = /* wgsl */ `
fn fxSheet(fx: vec4f, isNew: bool, pos: vec2f, size: vec2f) -> vec4f {
  let e = fx.z;
  let pi = 3.14159265;
  let s = select(1.0, -1.0, fx.y < 0.5);
  let swell = sin(e * pi);
  var cx = 0.0;
  var cz = 0.0;
  var a = 0.0;
  var shade = 1.0;
  if (fx.x < 14.5) {
    a = select(-e, 1.0 - e, isNew) * pi * 0.5;
    cx = 0.5 * sin(a);
    cz = 0.5 - 0.5 * cos(a) + 0.32 * swell;
    shade = 0.35 + 0.65 * cos(a);
  } else if (fx.x < 15.5) {
    let t = select(e, 1.0 - e, isNew);
    let q = select(-1.0, 1.0, isNew);
    a = q * t * 0.9;
    cx = q * t * 1.08;
    cz = t * 0.55 + 0.12 * swell;
    shade = 1.0 - 0.45 * t;
  } else {
    a = select(-e, 1.0 - e, isNew) * pi;
    cz = 0.25 * swell;
    shade = select(0.0, 0.45 + 0.55 * cos(a), cos(a) > 0.0);
  }
  let ux = cos(a);
  let uz = s * sin(a);
  cx = s * cx;
  let D = ${TURN_DISTANCE};
  let x = pos.x / size.x - 0.5;
  // Edge on, or turned away: not there. No early return, for the derivatives below.
  let raw = D * ux - x * uz;
  let there = select(0.0, 1.0, raw > 1e-4 && shade > 0.0);
  let det = max(raw, 1e-4);
  let k = ((cz + D) * ux - cx * uz) / det;
  let u = (x * (cz + D) - D * cx) / det + 0.5;
  let v = (pos.y / size.y - 0.5) * k + 0.5;
  // One pixel of smooth edge.
  let px = max(fwidth(u), 1e-5);
  let py = max(fwidth(v), 1e-5);
  let edge = clamp(min(u, 1.0 - u) / px + 0.5, 0.0, 1.0) * clamp(min(v, 1.0 - v) / py + 0.5, 0.0, 1.0);
  return vec4f(clamp(u, 0.0, 1.0) * size.x, clamp(v, 0.0, 1.0) * size.y, edge * there * select(0.0, 1.0, k > 0.0), shade);
}
fn fxInside(p: vec2f, size: vec2f) -> f32 {
  return select(0.0, 1.0, all(p >= vec2f(0.0)) && all(p < size));
}
fn fxMix(fx: vec4f, pos: vec2f, size: vec2f, rectA: vec4f, rectB: vec4f, scales: vec2f) -> vec4f {
  let kind = fx.x;
  var a = vec4f(pos, 1.0, 1.0);
  var b = vec4f(pos, 1.0, 1.0);
  if (kind < 1.5) {
    a.z = max(0.0, 1.0 - 2.0 * fx.z);
    b.z = max(0.0, 2.0 * fx.z - 1.0);
  } else if (kind < 10.5) {
    b.z = fxMask(fx, pos / size, size);
    a.z = 1.0 - b.z;
  } else if (kind < 13.5) {
    var side = vec2f(0.0);
    if (fx.y < 0.5) { side.x = -1.0; } else if (fx.y < 1.5) { side.x = 1.0; }
    else if (fx.y < 2.5) { side.y = -1.0; } else { side.y = 1.0; }
    if (kind < 11.5) {
      a = vec4f(pos + side * fx.z * size, 1.0, 1.0);
      b = vec4f(pos - side * (1.0 - fx.z) * size, 1.0, 1.0);
      a.z = fxInside(a.xy, size);
      b.z = fxInside(b.xy, size);
    } else if (kind < 12.5) {
      b = vec4f(pos - side * (1.0 - fx.z) * size, 1.0, 1.0);
      b.z = fxInside(b.xy, size);
      a.z = 1.0 - b.z;
    } else {
      a = vec4f(pos - side * fx.z * size, 1.0, 1.0);
      a.z = fxInside(a.xy, size);
      b.z = 1.0 - a.z;
    }
  } else {
    a = fxSheet(fx, false, pos, size);
    b = fxSheet(fx, true, pos, size);
  }
  let ca = sample_srcA(a.xy, rectA, scales.x);
  let cb = sample_srcB(b.xy, rectB, scales.y);
  return vec4f(ca.rgb * a.w, ca.a) * a.z + vec4f(cb.rgb * b.w, cb.a) * b.z;
}
`;
