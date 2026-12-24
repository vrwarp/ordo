import { BLENDS, type BlendOption } from './blends.ts';
import { COMMON } from './common.ts';
import { DUSTS, type DustOption, SPECKS } from './dusts.ts';
import { FIELD_LIBRARY, FIELDS } from './fields.ts';
import { FINISHES, HAZES } from './finishes.ts';
import { GRACE_LIBRARY, GRACES } from './library/graces.ts';
import { LIBRARY, LIGHT_LIBRARY, SHADE_LIBRARY, SHAPE_LIBRARY } from './library/shared.ts';
import { SYMBOL_LIBRARY, SYMBOLS } from './library/symbols.ts';
import { LIGHTS } from './lights.ts';
import { SHADES } from './shades.ts';
import { SHAPES, SYMBOL_STYLES } from './shapes.ts';
import type { MotionScene } from './spec.ts';

/**
 * The fragment programs of a generated background (design/31), put together from the options (fields.ts,
 * lights.ts, shades.ts, shapes.ts, dusts.ts, finishes.ts). One program draws one layer, named by a key such as
 * `light/horizon`: a picture needs four to eight of them, and pictures that share an option share its program.
 */

/** Every layer that works from the light: the place, the way to the light, and the palette's three colours. */
const HEAD = `
  vec2 p = pos(), d = p-uSun.xy;
  float r = length(d);
  vec3 c = pal(.95), e = pal(.62), b = pal(.5);
`;

/** The softness of an edge (`SB`), from place to place; `at` is where it is asked. */
const softEdge = (at: string) => `.005+.024*sm(.25, .80, vn(${at}*1.25+9., P5, 5).x)`;
/** The library's options ask in pixels, so that a mirror does not mirror the softness. */
const SOFT_EDGE = `SB = ${softEdge('gl_FragCoord.xy/uRes.y')};`;

/** Writes the layer as its blend `k` takes it (blends.ts), from the expressions of its four kinds of source. */
function out(k: string, from: Record<BlendOption['source'], string>): string {
  const o: BlendOption = BLENDS[k]!;
  const s = from[o.source];
  if (o.gpu) return o.gpu === 'screen' ? `o = vec4(min(${s}, 1.), 1);` : `o = vec4(${s}, 1);`;
  return `vec3 b = enc(texelFetch(uBelow, ivec2(gl_FragCoord.xy), 0).rgb*1.6), s = clamp(${s}, 0., 1.), r;
  {${o.glsl}}
  r = clamp(r, 0., 1.);
  ${o.source === 'mask' ? 'r = mix(b, r, clamp(A, 0., 1.));' : ''}
  o = vec4(dec(r)/1.6, 1);`;
}
/** What a blend that reads the picture below needs before `main`. */
const reads = (k: string) => (BLENDS[k]!.gpu ? '' : 'uniform sampler2D uBelow;\n');

/** A layer of light `l` on the picture; 'reveal' brightens what is there instead (engine.ts `blend`). */
function lightOut(k: string): string {
  const top = 'max(l.r, max(l.g, l.b))';
  const soft = !BLENDS[k]!.gpu;
  return `float A = 1.-exp(-7.*${top});
  vec3 K_ = ${k === 'reveal' ? `vec3(${top})*5.` : 'l'};
  {${out(k, {
    light: soft ? 'enc(K_)' : 'K_',
    cover: '1./(1.+7.*l)',
    grey: '.5+.5*l/(.35+l)',
    mask: `enc(l/max(${top}, 1e-4))`,
  })}}`;
}

const symbolFn = (k: string, name = 'sym') => `float ${name}(vec2 p, float h) {${SYMBOLS[k]}}\n`;
/** The shadow in the air asks a symbol twelve times a pixel: those that take long throw that of a plainer one. */
const PLAIN: Record<string, string> = {
  rugged: 'cross',
  ruggedcloth: 'cross',
  ruggedlean: 'cross',
  branches: 'cross',
  threerugged: 'three',
  threeruggedcloth: 'three',
  threeruggedlean: 'three',
  threeruggedrise: 'three',
  dovebranch: 'dove',
  treeroots: 'tree',
  lamplit: 'lampstand',
};

function field(k: string): string {
  return `${FIELD_LIBRARY}
void main() {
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
  const symbols = symbol ? SYMBOL_LIBRARY + symbolFn(symbol) + symbolFn(PLAIN[symbol] ?? symbol, 'symS') : '';
  return `${o.lib || symbol ? LIBRARY : ''}${o.lib ? LIGHT_LIBRARY : ''}${symbols}${o.helpers ?? ''}
float rays(vec2 d, float f) {
  vec2 u = normalize(d);
  return sm(.28, .95, vn(u*f+20., P3, 5).x*.62+vn(u*f*2.3+40., P4, 7).y*.5);
}
void main() {${HEAD}
  ${o.lib ? SOFT_EDGE : ''}
  vec3 s = vec3(0);
  float L = .35+.95*uLev;
  ${o.glsl}
  o = vec4(max(s, 0.), 1);
}`;
}

/** How much light a shadow gives to the blends that add light: enough to see, never a glare. */
const SHADE_LIGHT: Record<string, string> = { subtract: '.10', difference: '.10', reveal: '1.7' };

function shade(k: string, blend: string): string {
  const o = SHADES[k]!;
  const soft = !BLENDS[blend]!.gpu;
  const cover = 'mix(ti*.10, vec3(1), t)';
  const add = `mix(vec3(1), ti, .4)*A*${SHADE_LIGHT[blend] ?? '.16'}`;
  return `${reads(blend)}${o.lib ? LIBRARY + SHADE_LIBRARY : 'float SB;\n'}${o.helpers ?? ''}
float T(vec2 p) {${o.glsl}}
void main() {
  vec2 p = pos();
  ${o.lib ? SOFT_EDGE : `SB = ${softEdge('p')};`}
  float t = mix(1., clamp(T(p), 0., 1.), uDepth), A = 1.-t;
  vec3 ti = pal(.42);
  ti /= max(max(ti.r, ti.g), max(ti.b, 1e-3));
  ${out(blend, {
    cover: soft ? `enc(${cover})` : cover,
    light: soft ? `enc(${add})` : add,
    grey: 'mix(vec3(.5), vec3(.10), A)',
    mask: `enc(pal(${blend === 'hue' || blend === 'tint' ? '.98' : '.62'}))`,
  })}
}`;
}

function shape(k: string, blend: string): string {
  const o = SHAPES[k]!;
  return `${reads(blend)}${o.lib ? LIBRARY + SHAPE_LIBRARY : ''}${o.helpers ?? ''}
vec3 G(vec2 p, vec3 c, vec3 e, vec3 b) {${o.glsl}}
void main() {${HEAD}
  ${o.lib ? SOFT_EDGE : ''}
  vec3 l = max(G(p, c, e, b), 0.)*(.40+.85*uLev);
  ${lightOut(blend)}
}`;
}

/** Cells a sheet moves in one round of its phase, far sheet first, before `DustOption.speed`. */
const DUST_CELLS = [16, 12, 10, 8] as const;

/** A number as GLSL writes a float. */
const fl = (n: number) => n.toFixed(4);

/** The ways of `DustOption.drift` that go round or stream, told apart where a speck's place is worked out. */
const STREAMS = { out: '-', in: '+' } as const;

function dust(k: string, blend: string): string {
  const z: DustOption = DUSTS[k]!;
  const star = z.speck === 'star';
  const across = z.drift === 'across';
  const turn = z.drift === 'turn';
  const stream = z.drift === 'out' || z.drift === 'in' ? STREAMS[z.drift] : undefined;
  const cells = DUST_CELLS.map((n) => Math.max(1, Math.round(n * (z.speed ?? 1))));
  const place = turn ? '(rot(-an)*(p-vec2(uCx*.5, .02)))' : z.tilt ? `(rot(${fl(z.tilt)})*p)` : 'p';
  const move =
    turn || stream
      ? ''
      : z.drift === 'still'
        ? 'q += vec2(cos(TAU*P7), sin(TAU*P7))*.05*(4.-K);'
        : `q.y ${z.drift === 'down' ? '+=' : '-='} ph*float(M);`;
  const sway =
    z.sway !== 0 && !star
      ? `ctr.x += ${fl(z.sway ?? 0.1)}*S(P3*${z.drift === 'still' ? '3.' : '2.'}+g.y)*(1.-2.*rad);`
      : '';
  const upright = turn
    ? 'v = rot(an)*v;'
    : z.tilt && z.speck !== 'streak'
      ? `v = rot(${fl(-z.tilt)})*v;`
      : '';
  const colour = star
    ? 'mix(c, vec3(dot(c, vec3(.33))), .25+.6*g.y)'
    : z.speck === 'ember' || z.speck === 'flame' || z.speck === 'lantern'
      ? 'mix(e, c, .35+.5*g.y)'
      : 'mix(e, c, g.y)';
  // The cells of a stream lie in rings round the light, each twice as far as wide: no speck changes its shape.
  const ringed = stream
    ? `int NN[4] = int[4](${z.scales.map((n) => Math.round(n * 3)).join(', ')});
  vec2 pc = p-uSun.xy;
  float lr = length(pc)+1e-4, la = atan(pc.y, pc.x)/TAU;`
    : '';
  return `#define SPIN ${fl(z.spin ?? 0)}
uniform float uDens;
${reads(blend)}${LIBRARY}
void main() {${HEAD}
  vec3 l = vec3(0);
  ${ringed}
  float SC[4] = float[4](${z.scales.map(fl).join(', ')});
  int MM[4] = int[4](${cells.join(', ')});
  for (int k = 0; k < 4; k++) for (int j = 0; j < 2; j++) {
    float K = float(k), sc = SC[k];
    int M = MM[k];
    float ph = uPh[k == 0 ? 5 : k == 1 ? 6 : k == 2 ? 7 : 2];
    ${turn ? 'float an = TAU*ph;' : ''}
    vec2 q = ${place}*sc+float(j)*.5+K*7.3;
    ${across ? 'q = q.yx;' : ''}
    ${
      stream
        ? `int N = NN[k];
    q = vec2(la*float(N), log(lr)*float(N)/TAU+K*7.3)+float(j)*.5;
    q.y ${stream}= ph*float(M);`
        : ''
    }
    ${move}
    ivec2 i = ivec2(floor(q));
    vec2 f = fract(q);
    ivec3 id = ivec3(${stream ? '((i.x%N)+N)%N' : 'i.x'},
        ${z.drift === 'still' || turn ? 'i.y' : '((i.y%M)+M)%M'}, k*2+j+11);
    vec3 h = h3(id), g = h3(id+ivec3(0, 0, 50));
    float rad = mix(${fl(z.radius[0])}, ${fl(z.radius[1])}, g.x${star ? '*g.x' : ''})${z.speck === 'disc' ? '*(1.+K*.5)' : ''};
    vec2 ctr = mix(vec2(rad+.12), vec2(1.-rad-.12), h.xy);
    ${sway}
    ${z.blink ? 'ctr.y += .22*S(P4*2.+g.x);' : ''}
    vec2 v = f-ctr;
    ${across ? 'v = v.yx;' : ''}
    ${upright}
    float d = length(v)/rad;
    float on = sm(h.z-.06, h.z+.06, uDens*${star ? '1.' : fl(0.8 * (z.density ?? 1))}*(k == 3 ? ${star ? '.22' : '.5'} : 1.))
        *step(.001, uDens)${stream ? '*sm(.02, .16, lr)' : ''}${z.low ? '*sm(-.02, -.14, p.y)' : ''};
    if (on <= 0.) continue;
    float m = 0.;
    {${SPECKS[z.speck]}}
    m *= ${
      z.blink
        ? `pow(max(S(P5*${z.twinkle}.+g.z), 0.), 2.)*1.6`
        : z.twinkle
          ? `.72+.28*S(P5*(3.+floor(g.y*${z.twinkle}.))+g.z)`
          : '.55+.45*S(P4*2.+g.z)'
    };
    l += ${colour}*m*on;
  }
  float near = exp(-r*1.7);
  l *= ${z.near === 1 ? '.12+1.25*near' : `mix(1., .25+1.4*near, ${fl(z.near)})`};
  ${lightOut(blend)}
}`;
}

function symbol(k: string, style: string): string {
  // EDGE: how bright the light shines round a silhouette. A bush is all edges and would be one light patch.
  return `#define EDGE ${k.startsWith('bush') || k === 'bramble' ? '0.' : '.25'}
${LIBRARY}${SYMBOL_LIBRARY}${symbolFn(k)}
void main() {${HEAD}
  float h = uSym.z;
  vec2 q = p-uSym.xy;
  ${style === 'great' ? 'q.x += q.y*(-.5*uSun.x);' : ''}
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
${GRACE_LIBRARY}
void main() {${HEAD}
  vec3 m = vec3(0), b_ = b;
  float a = uGr.x, v = uGr.z;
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
 * A haze: the finished layers softened, at the layers' own size (a third of the picture's height at medium
 * quality), and enlarged by the last pass. Softening every pixel of the full picture cost three times the rest of
 * the frame.
 */
function haze(k: string): string {
  const { reach, samples } = HAZES[k]!;
  return `${BELOW}
void main() {
  vec2 p = raw();
  vec3 s = vec3(0);
  float w = 0.;
  for (int i = 0; i < ${samples}; i++) {
    float f = (float(i)+.5)/${samples}., a = float(i)*2.39996, k = exp(-2.2*f);
    s += below(p+vec2(cos(a), sin(a))*sqrt(f)*${reach})*k;
    w += k;
  }
  o = vec4(s/w, 1);
}`;
}

/**
 * The last pass, at full size: darker edges, a quieter middle for the words, and the ceiling no part of the
 * picture may pass (`uCeil`, luminance), so white text always reads; then the finish, if it has one. Then sRGB,
 * with noise under one step of the screen's levels, so slow gradients show no bands.
 */
const finish = (k: string | undefined) => `${BELOW}
uniform float uCeil, uZone, uGrain;
const vec3 Y = vec3(.2126, .7152, .0722);
vec3 srgb(vec3 c) {
  c = clamp(c, 0., 1.);
  return mix(12.92*c, 1.055*pow(c, vec3(1./2.4))-.055, step(.0031308, c));
}
vec3 V(vec2 p) {
  vec3 c = below(p);
  if ((uMirror == 1 || uMirror == 4) && p.y < -.16) c *= .62;
  c *= 1.-.42*sm(.35, 1.1, length(p*vec2(.85, 1.15)));
  c *= 1.-uZone*.42*exp(-pow(length(p/vec2(.62, .24)), 4.));
  float y = dot(c, Y), k = uCeil*.45;
  if (y > k) {
    float z = k+(uCeil-k)*(1.-exp(-(y-k)/(uCeil-k)));
    c *= z/y;
    y = z;
  }
  return max(mix(vec3(y), c, 1.+.22*sm(.02, .16, y)), 0.);
}
float Tn(vec2 q) {
  return sqrt(clamp(dot(V(q), Y)/uCeil, 0., 1.));
}
vec3 ink(float t) {
  vec3 k = pal(.04+.92*t);
  return k*(uCeil*t*t)/max(dot(k, Y), 1e-4);
}
float tones(float t, float w) {
  return .11+.17*sm(.20-w, .20+w, t)+.19*sm(.38-w, .38+w, t)+.20*sm(.57-w, .57+w, t)+.22*sm(.78-w, .78+w, t);
}
void main() {
  vec2 p = raw();
  vec3 c;
  {${k ? FINISHES[k]!.glsl : '\n  c = V(p);\n'}}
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
          ? shade(a, b)
          : kind === 'shape'
            ? shape(a, b)
            : kind === 'dust'
              ? dust(a, b)
              : kind === 'symbol'
                ? symbol(a, b)
                : kind === 'grace'
                  ? grace(a)
                  : kind === 'haze'
                    ? haze(a)
                    : finish(a || undefined);
  return `#version 300 es\n${COMMON}\n${body}`;
}

/** The programs a picture is drawn with, in drawing order, the finish last. */
export function programKeys(s: MotionScene): string[] {
  const keys = [`field/${s.field}`];
  // The light over the plain holds the symbol's shadow on the ground, so its program holds the symbol.
  if (s.light) keys.push(s.onHill ? `light/${s.light}/${s.symbol}` : `light/${s.light}`);
  if (s.shade) keys.push(`shade/${s.shade}/${s.shadeBlend}`);
  if (s.shape) keys.push(`shape/${s.shape}/${s.shapeBlend}`);
  if (s.symbolStyle) keys.push(`symbol/${s.symbol}/${s.symbolStyle}`);
  if (s.dust) keys.push(`dust/${s.dust}/${s.dustBlend}`);
  if (s.grace) keys.push(`grace/${s.grace}`);
  if (s.haze) keys.push(`haze/${s.haze}`);
  keys.push(s.finish ? `finish/${s.finish}` : 'finish');
  return keys;
}
