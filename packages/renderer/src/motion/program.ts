import { COMMON } from './common.ts';
import { DUSTS, type DustOption, GRACES, SPECKS } from './dusts.ts';
import { FIELDS } from './fields.ts';
import { LIGHTS } from './lights.ts';
import { SHADES } from './shades.ts';
import { SHAPES, SYMBOLS, SYMBOL_STYLES } from './shapes.ts';
import type { MotionScene } from './spec.ts';

/**
 * The fragment programs of a generated background (design/31), put together from the options (fields.ts,
 * lights.ts, shades.ts, shapes.ts, dusts.ts). One program draws one layer, named by a key such as
 * `light/horizon`: a picture needs four to eight of them, and pictures that share an option share its program.
 */

/** Every layer that works from the light: the place, the way to the light, and the palette's three colours. */
const HEAD = `
  vec2 p = pos(), d = p-uSun.xy;
  float r = length(d);
  vec3 c = pal(.95), e = pal(.62), b = pal(.5);
`;

/** A layer of light `l` added to the picture; 'reveal' brightens what is there instead (gl.DST_COLOR, engine.ts). */
const lightOut = (blend: string) =>
  blend === 'reveal' ? 'o = vec4(vec3(max(l.r, max(l.g, l.b)))*5., 1);' : 'o = vec4(l, 1);';

const symbolFn = (k: string) => `float sym(vec2 p, float h) {${SYMBOLS[k]}}\n`;

function field(k: string): string {
  return `void main() {
  vec2 p = pos();
  float d = length(p-uSun.xy);
  vec3 w = vn(p*1.15+3., uPh[0], 5)-.5;
  float n = vn(p*1.35+w.xy*1.7, uPh[1], 5).x*.66+vn(p*2.6+w.yz*2.2+9., uPh[2], 7).y*.34;
  float g = exp(-d*1.55), v = pow(sm(.22, .86, n), 1.5);
  float k = ${FIELDS[k]};
  o = vec4(pal(k*(.82+.3*uLev)), 1);
}`;
}

function light(k: string, symbol: string | undefined): string {
  const o = LIGHTS[k]!;
  return `${symbol ? symbolFn(symbol) : ''}${o.helpers ?? ''}
float rays(vec2 d, float f) {
  vec2 u = normalize(d);
  return sm(.28, .95, vn(u*f+20., P3, 5).x*.62+vn(u*f*2.3+40., P4, 7).y*.5);
}
void main() {${HEAD}
  vec3 s = vec3(0);
  float L = .35+.95*uLev;
  ${o.glsl}
  o = vec4(max(s, 0.), 1);
}`;
}

function shade(k: string): string {
  const o = SHADES[k]!;
  return `${o.helpers ?? ''}
float SB;
float T(vec2 p) {${o.glsl}}
void main() {
  vec2 p = pos();
  SB = .005+.024*sm(.25, .80, vn(p*1.25+9., P5, 5).x);
  float t = mix(1., clamp(T(p), 0., 1.), uDepth);
  vec3 ti = pal(.42);
  ti /= max(max(ti.r, ti.g), max(ti.b, 1e-3));
  o = vec4(mix(ti*.10, vec3(1), t), 1);
}`;
}

function shape(k: string, blend: string): string {
  const o = SHAPES[k]!;
  return `${o.helpers ?? ''}
vec3 G(vec2 p, vec3 c, vec3 e, vec3 b) {${o.glsl}}
void main() {${HEAD}
  vec3 l = max(G(p, c, e, b), 0.)*(.40+.85*uLev);
  ${lightOut(blend)}
}`;
}

/** Cells a sheet moves in one round of its phase, far sheet first, before `DustOption.speed`. */
const DUST_CELLS = [16, 12, 10, 8] as const;

/** A number as GLSL writes a float. */
const fl = (n: number) => n.toFixed(4);

function dust(k: string, blend: string): string {
  const z: DustOption = DUSTS[k]!;
  const star = z.speck === 'star';
  const across = z.drift === 'across';
  const cells = DUST_CELLS.map((n) => Math.max(1, Math.round(n * (z.speed ?? 1))));
  const move =
    z.drift === 'still'
      ? 'q += vec2(cos(TAU*uPh[7]), sin(TAU*uPh[7]))*.05*(4.-K);'
      : `q.y ${z.drift === 'down' ? '+=' : '-='} ph*float(M);`;
  const sway =
    z.sway !== 0 && !star
      ? `ctr.x += ${fl(z.sway ?? 0.1)}*S(P3*${z.drift === 'still' ? '3.' : '2.'}+g.y)*(1.-2.*rad);`
      : '';
  const colour = star
    ? 'mix(c, vec3(dot(c, vec3(.33))), .25+.6*g.y)'
    : z.speck === 'ember' || z.speck === 'flame'
      ? 'mix(e, c, .35+.5*g.y)'
      : 'mix(e, c, g.y)';
  return `#define SPIN ${fl(z.spin ?? 0)}
uniform float uDens;
void main() {${HEAD}
  vec3 l = vec3(0);
  float SC[4] = float[4](${z.scales.map(fl).join(', ')});
  int MM[4] = int[4](${cells.join(', ')});
  for (int k = 0; k < 4; k++) for (int j = 0; j < 2; j++) {
    float K = float(k), sc = SC[k];
    int M = MM[k];
    float ph = uPh[k == 0 ? 5 : k == 1 ? 6 : k == 2 ? 7 : 2];
    vec2 q = p*sc+float(j)*.5+K*7.3;
    ${across ? 'q = q.yx;' : ''}
    ${move}
    ivec2 i = ivec2(floor(q));
    vec2 f = fract(q);
    ivec3 id = ivec3(i.x, ${z.drift === 'still' ? 'i.y' : '((i.y%M)+M)%M'}, k*2+j+11);
    vec3 h = h3(id), g = h3(id+ivec3(0, 0, 50));
    float rad = mix(${fl(z.radius[0])}, ${fl(z.radius[1])}, g.x${star ? '*g.x' : ''})${z.speck === 'disc' ? '*(1.+K*.5)' : ''};
    vec2 ctr = mix(vec2(rad+.12), vec2(1.-rad-.12), h.xy);
    ${sway}
    vec2 v = f-ctr;
    ${across ? 'v = v.yx;' : ''}
    float d = length(v)/rad;
    float on = sm(h.z-.06, h.z+.06, uDens*${star ? '1.' : '.8'}*(k == 3 ? ${star ? '.22' : '.5'} : 1.))*step(.001, uDens);
    if (on <= 0.) continue;
    float m = 0.;
    {${SPECKS[z.speck]}}
    m *= ${z.twinkle ? `.72+.28*S(P5*(3.+floor(g.y*${z.twinkle}.))+g.z)` : '.55+.45*S(P4*2.+g.z)'};
    l += ${colour}*m*on;
  }
  float near = exp(-r*1.7);
  l *= ${z.near === 1 ? '.12+1.25*near' : `mix(1., .25+1.4*near, ${fl(z.near)})`};
  ${lightOut(blend)}
}`;
}

function symbol(k: string, style: string): string {
  return `${symbolFn(k)}
void main() {${HEAD}
  float h = uSym.z;
  vec2 q = p-uSym.xy;
  float d_ = sym(q, h);
  {
    float d = d_, a = 1.4/uRes.y;
    vec3 m;
    ${SYMBOL_STYLES[style]!.glsl}
    o = vec4(m, 1);
  }
}`;
}

function grace(k: string): string {
  return `uniform vec4 uGr;
vec2 at(float w, float h) {
  return vec2(mix(-w, w, uGr.z)*(uGr.x < .5 ? 1. : -1.), mix(-h, h, uGr.y)+.16*uGr.z);
}
void main() {${HEAD}
  vec3 m = vec3(0);
  float v = uGr.z;
  {
    float b = uGr.y;
    ${GRACES[k]}
  }
  o = vec4(m*uGr.w, 1);
}`;
}

/** The picture under a pass, read at a place `q`, never past its edge. */
const BELOW = `uniform sampler2D uBelow;
vec3 below(vec2 q) {
  return max(texture(uBelow, clamp(vec2(q.x*uRes.y/uRes.x, q.y)+.5, .003, .997)).rgb, 0.);
}
`;

/**
 * Thin haze: the finished layers softened, at the layers' own size (a third of the picture's height at medium
 * quality), and enlarged by the last pass. Softening every pixel of the full picture cost three times the rest of
 * the frame.
 */
const HAZE = `${BELOW}
void main() {
  vec2 p = raw();
  vec3 s = vec3(0);
  float w = 0.;
  for (int i = 0; i < 24; i++) {
    float f = (float(i)+.5)/24., a = float(i)*2.39996, k = exp(-2.2*f);
    s += below(p+vec2(cos(a), sin(a))*sqrt(f)*.0095)*k;
    w += k;
  }
  o = vec4(s/w, 1);
}`;

/**
 * The last pass, at full size: darker edges, a quieter middle for the words, and the ceiling no part of the
 * picture may pass (`uCeil`, luminance), so white text always reads. Then sRGB, with noise under one step of the
 * screen's levels, so slow gradients show no bands.
 */
const FINISH = `${BELOW}
uniform float uCeil, uZone, uGrain;
vec3 srgb(vec3 c) {
  c = clamp(c, 0., 1.);
  return mix(12.92*c, 1.055*pow(c, vec3(1./2.4))-.055, step(.0031308, c));
}
void main() {
  const vec3 Y = vec3(.2126, .7152, .0722);
  vec2 p = raw();
  vec3 c = below(p);
  if (uWater == 1 && p.y < -.16) c *= .62;
  c *= 1.-.42*sm(.35, 1.1, length(p*vec2(.85, 1.15)));
  c *= 1.-uZone*.42*exp(-pow(length(p/vec2(.62, .24)), 4.));
  float y = dot(c, Y), k = uCeil*.45;
  if (y > k) {
    float z = k+(uCeil-k)*(1.-exp(-(y-k)/(uCeil-k)));
    c *= z/y;
    y = z;
  }
  c = max(mix(vec3(y), c, 1.+.22*sm(.02, .16, y)), 0.);
  float z = dot(c, Y);
  if (z > uCeil) c *= uCeil/z;
  vec3 n = vec3(pcg(uvec3(gl_FragCoord.xy, uint(uGrain))))/4294967295.;
  o = vec4(srgb(c)+(n.x+n.y-1.)*1.3/255., 1);
}`;

/** The full source of a program, from its key (`programKeys`). */
export function programSource(key: string): string {
  const [kind, a = '', b = ''] = key.split('/');
  const body =
    kind === 'field'
      ? field(a)
      : kind === 'light'
        ? light(a, b || undefined)
        : kind === 'shade'
          ? shade(a)
          : kind === 'shape'
            ? shape(a, b)
            : kind === 'dust'
              ? dust(a, b)
              : kind === 'symbol'
                ? symbol(a, b)
                : kind === 'grace'
                  ? grace(a)
                  : kind === 'haze'
                    ? HAZE
                    : FINISH;
  return `#version 300 es\n${COMMON}\n${body}`;
}

/** The programs a picture is drawn with, in drawing order, `finish` last. */
export function programKeys(s: MotionScene): string[] {
  const keys = [`field/${s.field}`];
  // The light over the plain holds the symbol's shadow on the ground, so its program holds the symbol.
  if (s.light) keys.push(s.onHill ? `light/${s.light}/${s.symbol}` : `light/${s.light}`);
  if (s.shade) keys.push(`shade/${s.shade}`);
  if (s.shape) keys.push(`shape/${s.shape}/${s.shapeBlend}`);
  if (s.symbolStyle) keys.push(`symbol/${s.symbol}/${s.symbolStyle}`);
  if (s.dust) keys.push(`dust/${s.dust}/${s.dustBlend}`);
  if (s.grace) keys.push(`grace/${s.grace}`);
  if (s.haze) keys.push('haze');
  keys.push('finish');
  return keys;
}
