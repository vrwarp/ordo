/**
 * What the WebGPU compositor (gpu.ts) compiles, and how it lays its uniforms out: the WGSL of every pipeline, their names
 * in that order, and the float offsets of a layer's slot. The struct in the shaders and the offsets say the same thing.
 */
import { PART_SHADER } from './gpu-parts.ts';
import { PLANE_HAS_OVER, PLANE_VIDEO } from './scene.ts';
import { FX_PAIR_WGSL, FX_WGSL } from './transition-fx.ts';

export const UNIFORM_SLOT_BYTES = 256;
export const UNIFORM_SLOT_FLOATS = UNIFORM_SLOT_BYTES / 4;
/**
 * struct U { rectA, rectB, p, color, planeA: array<vec4f, 4>, planeB: array<vec4f, 4>, overA, overB }:
 * 14 x vec4f. rectA/B: the source's rect (a bitmap's or a scene base's sprite rect, a fitted video);
 * overA/B: a scene's over rect. p: x the crossfade mix, y the alpha, z/w the composite scale of source A/B (a
 * bitmap's `Stack.scale`; 1 otherwise).
 */
export const UNIFORM_SIZE = 256;
/** Float offsets inside a layer's uniform slot. */
export const U_RECT_A = 0;
export const U_RECT_B = 4;
export const U_P = 8;
export const U_COLOR = 12;
export const U_PLANE_A = 16;
export const U_PLANE_B = 32;
export const U_OVER_A = 48;
export const U_OVER_B = 52;
/** How a slide gives way to the next (transition-fx.ts): kind, direction, progress; then the frame's size. */
export const U_FX = 56;
export const TEST_SLOT = 5;
/** Slots of the slide's own picture under its moving parts, one a stack. */
export const COMPOSE_SLOT = 6;
export const SLOTS = 8;

/** Source kinds, in pipeline index order: single k, pair ka * 3 + kb. */
type SrcKind = 't' | 'e' | 'v';
export const KINDS: readonly SrcKind[] = ['t', 'e', 'v'];
export const K_T = 0;
export const K_E = 1;
export const K_V = 2;
/** Bindings a source of each kind takes (v: base, over, video). */
export const BINDINGS = [1, 1, 3];

/** Pipeline labels in compile order: 3 singles, 9 pairs, solid, and the opaque single t (no blending). */
export const PIPELINES: readonly string[] = [
  ...KINDS.map((k) => `single-${k}`),
  ...KINDS.flatMap((a) => KINDS.map((b) => `pair-${a}${b}`)),
  'solid',
  'replace-t',
  'part',
];

/** Draws the middle of a video frame onto one pixel (`sampleFrame`). */
export const SAMPLE_FRAME = /* wgsl */ `
@group(0) @binding(0) var smp: sampler;
@group(0) @binding(1) var tex: texture_external;
@vertex fn vs(@builtin(vertex_index) i: u32) -> @builtin(position) vec4f {
  return vec4f(select(-1., 3., i == 1u), select(-1., 3., i == 2u), 0., 1.);
}
@fragment fn fs() -> @location(0) vec4f {
  return vec4f(textureSampleBaseClampToEdge(tex, smp, vec2f(.5)).rgb, 1.);
}`;

const COMMON = /* wgsl */ `
struct U {
  rectA: vec4f,
  rectB: vec4f,
  p: vec4f,
  color: vec4f,
  planeA: array<vec4f, 4>,
  planeB: array<vec4f, 4>,
  overA: vec4f,
  overB: vec4f,
  fx: vec4f,
  size: vec4f,
};
@group(0) @binding(0) var<uniform> u: U;

@vertex fn vs(@builtin(vertex_index) i: u32) -> @builtin(position) vec4f {
  var pos = array<vec2f, 3>(vec2f(-1.0, -1.0), vec2f(3.0, -1.0), vec2f(-1.0, 3.0));
  return vec4f(pos[i], 0.0, 1.0);
}

fn uvIn(pos: vec2f, r: vec4f) -> vec3f {
  let uv = (pos - r.xy) / max(r.zw, vec2f(1.0));
  let inside = select(0.0, 1.0, all(uv >= vec2f(0.0)) && all(uv <= vec2f(1.0)));
  return vec3f(clamp(uv, vec2f(0.0), vec2f(1.0)), inside);
}

// A layer texture holds its content at its frame position: sampled in frame coordinates, masked to the
// content's rect by the caller (a texel centre maps to itself, so nothing outside the rect is filtered in).
fn frameUv(pos: vec2f, t: texture_2d<f32>) -> vec2f {
  return pos / vec2f(textureDimensions(t));
}

// A bitmap uploaded at its frame offset r.xy and drawn sc times its size (r.zw is the drawn size; B1 pictures
// decoded at 1920 on a wider window, Q110.c): the texture point of pos, clamped to the bitmap's texel centres so
// the linear sample never reads past its edge (the texture is not cleared outside it). At sc 1 a fragment centre
// inside the rect maps to itself (frameUv), so a 1:1 bitmap samples exactly as before.
fn bitmapUv(pos: vec2f, r: vec4f, sc: f32, t: texture_2d<f32>) -> vec2f {
  let s = max(sc, 1.0);
  let size = max(r.zw / s, vec2f(1.0));
  let p = clamp((pos - r.xy) / s, vec2f(0.5), max(size - vec2f(0.5), vec2f(0.5)));
  return (r.xy + p) / vec2f(textureDimensions(t));
}
`;

/**
 * The plane of a scene (scene.ts, PLANE_FLOATS floats as 4 x vec4f: [a b c d] [e f u0 v0] [u1 v1 mask rx]
 * [ry opacity aa flags]), the same maths as planeSample: returns the video UV at device point `pos` and
 * its weight (mask coverage within the source, anti-aliased over `aa` device px, times opacity).
 */
const PLANE = /* wgsl */ `
fn ramp(d: f32, w: f32) -> f32 {
  if (w <= 0.0) { return select(0.0, 1.0, d >= 0.0); }
  return clamp(d / w + 0.5, 0.0, 1.0);
}

fn ellipseCov(p: vec2f, o: vec2f, r: vec2f, m: vec4f, aa: f32) -> f32 {
  let q = (p - o) / r;
  let g = length(q);
  if (g < 1e-6) { return 1.0; }
  let k = q / (r * g);
  let grad = length(vec2f(k.x * m.x + k.y * m.y, k.x * m.z + k.y * m.w));
  if (grad > 0.0) { return ramp((1.0 - g) / grad, aa); }
  return select(0.0, 1.0, g <= 1.0);
}

fn planeSample(pos: vec2f, pl: array<vec4f, 4>) -> vec3f {
  let m = pl[0];
  let u = m.x * pos.x + m.z * pos.y + pl[1].x;
  let v = m.y * pos.x + m.w * pos.y + pl[1].y;
  let uv0 = pl[1].zw;
  let span = pl[2].xy - uv0;
  let t = uv0 + vec2f(u, v) * span;
  let aa = pl[3].z;
  let du = length(m.xz);
  let dv = length(m.yw);
  let gu = abs(span.x) * du;
  let gv = abs(span.y) * dv;
  var fu = -1.0;
  var fv = -1.0;
  var su = -1.0;
  var sv = -1.0;
  if (du > 0.0) { fu = min(u, 1.0 - u) / du; }
  if (dv > 0.0) { fv = min(v, 1.0 - v) / dv; }
  if (gu > 0.0) { su = min(t.x, 1.0 - t.x) / gu; }
  if (gv > 0.0) { sv = min(t.y, 1.0 - t.y) / gv; }
  let kind = pl[2].z;
  let rad = vec2f(pl[2].w, pl[3].x);
  let src = ramp(su, aa) * ramp(sv, aa);
  var w = 0.0;
  if (kind > 0.5 && kind < 1.5) {
    w = min(ellipseCov(vec2f(u, v), vec2f(0.5), vec2f(0.5), m, aa), src);
  } else if (kind > 1.5 && kind < 2.5 && rad.x > 0.0 && rad.y > 0.0 &&
             (u < rad.x || u > 1.0 - rad.x) && (v < rad.y || v > 1.0 - rad.y)) {
    let o = vec2f(select(1.0 - rad.x, rad.x, u < rad.x), select(1.0 - rad.y, rad.y, v < rad.y));
    w = min(ellipseCov(vec2f(u, v), o, rad, m, aa), src);
  } else {
    w = ramp(min(fu, su), aa) * ramp(min(fv, sv), aa);
  }
  return vec3f(clamp(t, vec2f(0.0), vec2f(1.0)), w * pl[3].y);
}
`;

/**
 * WGSL declarations and `sample_<name>(pos, rect, scale)` of one source, from binding `b`; `scale` (a bitmap's
 * composite scale, `Stack.scale`) is read by bitmaps only.
 */
function sourceDecl(kind: SrcKind, name: string, b: number, plane: string, over: string): string {
  if (kind === 't')
    return `
@group(0) @binding(${b}) var ${name}: texture_2d<f32>;
fn sample_${name}(pos: vec2f, r: vec4f, sc: f32) -> vec4f {
  let q = uvIn(pos, r);
  return textureSampleLevel(${name}, samp, bitmapUv(pos, r, sc, ${name}), 0.0) * q.z;
}`;
  if (kind === 'e')
    return `
@group(0) @binding(${b}) var ${name}: texture_external;
fn sample_${name}(pos: vec2f, r: vec4f, sc: f32) -> vec4f {
  let q = uvIn(pos, r);
  let c = textureSampleBaseClampToEdge(${name}, samp, q.xy);
  return vec4f(c.rgb * c.a, c.a) * q.z;
}`;
  // Scene: c = base; if (video present) c = video over c; if (has over) c = over over c.
  return `
@group(0) @binding(${b}) var ${name}_base: texture_2d<f32>;
@group(0) @binding(${b + 1}) var ${name}_over: texture_2d<f32>;
@group(0) @binding(${b + 2}) var ${name}_video: texture_external;
fn sample_${name}(pos: vec2f, r: vec4f, sc: f32) -> vec4f {
  let q = uvIn(pos, r);
  let pl = u.${plane};
  let flags = u32(pl[3].w + 0.5);
  var c = textureSampleLevel(${name}_base, samp, frameUv(pos, ${name}_base), 0.0) * q.z;
  if ((flags & ${PLANE_VIDEO}u) != 0u) {
    let s = planeSample(pos, pl);
    let t = textureSampleBaseClampToEdge(${name}_video, samp, s.xy);
    let vc = vec4f(t.rgb * t.a, t.a) * s.z;
    c = vc + c * (1.0 - vc.a);
  }
  if ((flags & ${PLANE_HAS_OVER}u) != 0u) {
    let qo = uvIn(pos, u.${over});
    let o = textureSampleLevel(${name}_over, samp, frameUv(pos, ${name}_over), 0.0) * qo.z;
    c = o + c * (1.0 - o.a);
  }
  return c;
}`;
}

function singleShader(kind: SrcKind): string {
  return `${COMMON}${kind === 'v' ? PLANE : ''}
@group(0) @binding(1) var samp: sampler;
${sourceDecl(kind, 'srcA', 2, 'planeA', 'overA')}
@fragment fn fs(@builtin(position) pos: vec4f) -> @location(0) vec4f {
  return sample_srcA(pos.xy, u.rectA, u.p.z) * u.p.y;
}`;
}

function pairShader(a: SrcKind, b: SrcKind): string {
  return `${COMMON}${a === 'v' || b === 'v' ? PLANE : ''}
@group(0) @binding(1) var samp: sampler;
${FX_WGSL}
${sourceDecl(a, 'srcA', 2, 'planeA', 'overA')}
${sourceDecl(b, 'srcB', 2 + BINDINGS[KINDS.indexOf(a)]!, 'planeB', 'overB')}
${FX_PAIR_WGSL}
@fragment fn fs(@builtin(position) pos: vec4f) -> @location(0) vec4f {
  if (u.fx.x > 0.5) { return fxMix(u.fx, pos.xy, u.size.xy, u.rectA, u.rectB, u.p.zw) * u.p.y; }
  let ca = sample_srcA(pos.xy, u.rectA, u.p.z);
  let cb = sample_srcB(pos.xy, u.rectB, u.p.w);
  return mix(ca, cb, u.p.x) * u.p.y;
}`;
}

const SOLID_SHADER = `${COMMON}
@fragment fn fs() -> @location(0) vec4f { return u.color; }`;

/** The WGSL of every pipeline, in PIPELINES order (exported for tests); replace-t is single-t unblended. */
export function pipelineSources(): string[] {
  return [
    ...KINDS.map((k) => singleShader(k)),
    ...KINDS.flatMap((a) => KINDS.map((b) => pairShader(a, b))),
    SOLID_SHADER,
    singleShader('t'),
    PART_SHADER,
  ];
}
