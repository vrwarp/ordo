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
import { canPanOn, FINE, SWAYS } from './sways.ts';
import { SHAPES, SYMBOL_STYLES } from './shapes.ts';
import type { MotionScene } from './spec.ts';

/**
 * The fragment programs of a generated background (design/32), put together from the options (fields.ts,
 * lights.ts, shades.ts, shapes.ts, dusts.ts, finishes.ts). One program draws one layer, named by a key such as
 * `light/horizon`: a picture needs four to eight of them, and pictures that share an option share its program.
 *
 * Look 2 (`uLook`) draws the light alone first; `shine` finds its brightest parts and puts it on the picture with a core
 * there, `glow` draws what shines round all that is bright, `air` lays that on the picture, and the last pass (`lit`)
 * keeps the ground low and the words' place dark, and lets a light go far above both.
 */

/**
 * Look 2: how much a place is kept calm for the words, 0 to 1: `two` lines of them; how far it is from four wide ones
 * (`four`). With words at the top or bottom, four lines reach further into the picture than two.
 */
const WORDS = `uniform vec2 uWords;
float two(vec2 p) {
  return uWords.y*sm(.12, 0., length(max(abs(p-vec2(0., uWords.x))-vec2(.65, .095), 0.)));
}
float four(vec2 p) {
  return length(max(abs(p-vec2(0., uWords.x*.637))-vec2(.76, .19), 0.)*vec2(.4, 1.));
}
// where a light does not shine out: softer than those, so that no edge of them shows in it
float calm(vec2 p) {
  return uWords.y*sm(1., 0., length(max(abs(p-vec2(0., uWords.x*.637))-vec2(.50, .10), 0.)/vec2(.80, .22)));
}
`;

/** Every layer that works from the light: the place, the way to the light, and the palette's three colours. */
const HEAD = `
  vec2 p = pos(), d = p-uSun.xy;
  float r = length(d);
  vec3 c = pal(.95), e = pal(.62), b = pal(.5);
`;

/** Foreground layers (pattern, particles, symbol, grace) pick up the optional split-tone accent colour. */
const HEAD_ACC = `${HEAD}
  c = acc(c, .70);
  e = acc(e, .42);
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
  // Look 2: what is brighter than these formulas can tell is worked out one step darker, and brought back.
  return `vec3 b = texelFetch(uBelow, ivec2(gl_FragCoord.xy), 0).rgb*1.6, s = clamp(${s}, 0., 1.), r;
  float hi = uLook == 2 ? max(1., max(b.r, max(b.g, b.b))) : 1.;
  b = enc(b/hi);
  {${o.glsl}}
  r = clamp(r, 0., 1.);
  ${o.source === 'mask' ? 'r = mix(b, r, clamp(A, 0., 1.));' : ''}
  o = vec4(dec(r)*hi/1.6, 1);`;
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

/** Lights that lie on water below this height: they glitter by themselves, and haze would make them swell and fade. */
const WATERLINE: Record<string, string> = { moonpath: '-.10', river: 'uSun.y+.01' };

function light(k: string, symbol: string | undefined): string {
  const o = LIGHTS[k]!;
  const symbols = symbol ? SYMBOL_LIBRARY + symbolFn(symbol) + symbolFn(PLAIN[symbol] ?? symbol, 'symS') : '';
  return `${WORDS}${o.lib || symbol ? LIBRARY : ''}${o.lib ? LIGHT_LIBRARY : ''}${symbols}${o.helpers ?? ''}
float rays(vec2 d, float f) {
  vec2 u = normalize(d);
  float n = sm(.28, .95, vn(u*f+20., P3, 5).x*.62+vn(u*f*2.3+40., P4, 7).y*.5);
  // Look 2: they run together well before they meet, or the light in the middle would have teeth.
  return uLook == 2 ? mix(.38, n, sm(.05, .24, length(d))) : n;
}
void main() {${HEAD}
  ${o.lib ? SOFT_EDGE : ''}
  // Look 2: a bright light turns pale by itself (lit), so one of the same kind of colour as its body is deeper here:
  // where it must stay dim it glows like an ember, and turns neither olive nor grey.
  if (uLook == 2) c = pal(mix(.95, .84, sm(.3, .9, dot(uP1.yz, uP2.yz)/(length(uP1.yz)*length(uP2.yz)+1e-4))));
  vec3 s = vec3(0);
  float L = .35+.95*uLev;
  ${o.glsl}
  s = max(s, 0.)*uAmt;
  // Haze drifts through the light. It travels, so no light grows brighter as a whole, and a core stays as it is.
  if (LIVELY == 1) {
    vec2 q = p.yx+.10*(vn(p*1.6+5., P6, 13).xy-.5);
    float hz = vr(q*vec2(1.9, 1.5)+3., P5, 13).x*.62+vr(q*vec2(4.1, 3.1)+9., P5, 31).y*.38;
    s *= mix(1., .35+1.05*sm(.22, .78, hz), sm(.05, .34, r)${k in WATERLINE ? `*sm(-.01, .12, p.y-(${WATERLINE[k]}))` : ''});
  }
  // Look 2 weighs it by the fourth power of its strength (WEIGH), three times as much so that a faint one is not lost;
  // 15: more would not fit in half floats.
  float t_ = min(3.*max(s.r, max(s.g, s.b)), 15.);
  o = vec4(s, uLook == 2 ? t_*t_*t_*t_ : 1.);
}`;
}

/** How much light a shadow gives to the blends that add light: enough to see, never a glare. */
const SHADE_LIGHT: Record<string, string> = { subtract: '.10', difference: '.10', reveal: '1.7' };

/** How far and in what way a shadow is out of its place at `p` (sways.ts). */
const SWAY = {
  solid: 'ps.x += uSway.z;',
  still: '',
  rooted: `
    float h = max(p.y+.5, 0.);
    ps.x += h*(1.7*uSway.x+.16*(vn(p*1.7+21., P6, 31).x-.5));`,
  hanging: `
    float h = .25+max(.5-p.y, 0.);
    ps += h*(vec2(1.5, .5)*uSway.xy+.18*(vn(p*1.7+21., P6, 31).xy-.5));`,
  cloth: `
    float h = .2+max(.5-p.y, 0.);
    ps += h*(vec2(.6, .1)*uSway.xy+vec2(.24, .10)*(vn(p*vec2(1.9, 1.1)+21., P6, 29).xy-.5));`,
  water: `
    ps += .10*(vn(p*2.1+21., P6, 31).xy-.5);`,
  flying: `
    ps += vec2(1., .5)*uSway.xy;`,
};

function shade(k: string, blend: string): string {
  const o = SHADES[k]!;
  const soft = !BLENDS[blend]!.gpu;
  const cover = 'mix(ti*.10, vec3(1), t)';
  const add = `mix(vec3(1), ti, .4)*A*${SHADE_LIGHT[blend] ?? '.16'}`;
  return `${reads(blend)}${o.lib ? LIBRARY + SHADE_LIBRARY : 'float SB;\n'}${o.helpers ?? ''}
float T(vec2 p) {${o.glsl}}
// How much light is let through at \`ps\`, under cloud that lets through \`cl\`.
float L(vec2 ps, float cl) {
  ${
    canPanOn(k)
      ? `float W = uSway.w, R = ps.x-uCx, seam = 0.;
  if (W > 0.) {
    R = mod(R+W*.5, W)-W*.5;
    seam = sm(W*.5-.33, W*.5, R);
  }
  float tt = T(vec2(R+uCx-uPlace.x, ps.y-uPlace.y)/uPlace.z);
  // Where it comes round again its two ends lie over each other.
  if (seam > 0.) tt = mix(tt, T(vec2(R-W+uCx-uPlace.x, ps.y-uPlace.y)/uPlace.z), seam);`
      : 'float tt = T((ps-uPlace.xy)/uPlace.z);'
  }
  float t = mix(1., clamp(tt, 0., 1.), uDepth)*cl;
  // Look 2: no sun shines through what is solid.
  ${o.air ? '' : 'if (uLook == 2) t *= sm(.17, .45, t);'}
  return t;
}
void main() {
  vec2 p = pos();
  vec2 ps = vec2((p.x-uCx)/uScale+uCx, p.y/uScale);
  ${o.lib ? SOFT_EDGE : `SB = ${softEdge('ps')};`}
  ${o.air ? '' : `if (LIVELY == 1) {${SWAY[SWAYS.get(k) ?? 'solid']}}`}
  float cl = 1.;
  ${
    !['solid', 'still'].includes(SWAYS.get(k) ?? 'solid') || o.air
      ? ''
      : `// Cloud passes over the light that falls through it or on it.
  if (LIVELY == 1) cl = mix(.68, 1., sm(.1, .75, vr(p.yx*vec2(1.2, .85)+vec2(6.+.3*p.x+.3*vn(p*1.3, P6, 9).x, 0.), P5, 7).x));`
  }
  ${
    FINE.has(k)
      ? `// Its edges are hard: moving, they would jump from dot to dot, so each dot is the mean of four places in it.
  float t = 0.;
  int n = LIVELY == 1 ? 4 : 1;
  for (int i = 0; i < n; i++) {
    float I = float(i);
    vec2 at = n == 1 ? vec2(0.) : vec2(I*.375-.5625, mod(I*2.+floor(I*.5), 4.)*.25-.375)/(uRes.y*uScale);
    t += L(ps+at, cl);
  }
  t /= float(n);`
      : 'float t = L(ps, cl);'
  }
  float A = 1.-t;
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
void main() {${HEAD_ACC}
  vec2 ps = vec2((p.x-uCx)/uScale+uCx, p.y/uScale);
  ${o.lib ? SOFT_EDGE : ''}
  vec3 l = max(G((ps-uPlace.xy)/uPlace.z, c, e, b), 0.)*(.40+.85*uLev)*uAmt;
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
void main() {${HEAD_ACC}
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
  l *= ${z.near === 1 ? '.12+1.25*near' : `mix(1., .25+1.4*near, ${fl(z.near)})`}*uAmt;
  ${lightOut(blend)}
}`;
}

function symbol(k: string, style: string): string {
  const isMul = SYMBOL_STYLES[style]!.blend === 'mul';
  // EDGE: how bright the light shines round a silhouette. A bush is all edges and would be one light patch.
  return `#define EDGE ${k.startsWith('bush') || k === 'bramble' ? '0.' : '.25'}
${LIBRARY}${SYMBOL_LIBRARY}${symbolFn(k)}
void main() {${HEAD_ACC}
  float h = uSym.z;
  vec2 q = p-uSym.xy;
  ${style === 'great' ? 'q.x += q.y*(-.5*uSun.x);' : ''}
  float d_ = sym(q, h);
  {
    float d = d_, a = 1.4/uRes.y;
    vec3 m;
    ${SYMBOL_STYLES[style]!.glsl}
    // Look 2: a light so much brighter shines through less of what stands before it.
    ${isMul ? 'if (uLook == 2) m = m*m*sm(vec3(.2), vec3(.7), m); m = mix(vec3(1.), m, uAmt);' : 'm *= uAmt;'}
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
void main() {${HEAD_ACC}
  vec3 m = vec3(0), b_ = b;
  float a = uGr.x, v = uGr.z;
  {
    float b = uGr.y;
    ${GRACES[k]}
  }
  o = vec4(m*uGr.w*uAmt, 1);
}`;
}

/** The picture under a pass, read at a place `q`, never past its edge. */
const BELOW = `uniform sampler2D uBelow;
vec4 under(vec2 q) {
  return max(texture(uBelow, clamp(vec2(q.x*uRes.y/uRes.x, q.y)+.5, .003, .997)), 0.);
}
vec3 below(vec2 q) {
  return under(q).rgb;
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
  o = vec4(mix(below(p), s/w, uAmt), 1);
}`;
}

/** What look 2 reads: exact numbers on phones too, where a `sampler2D` alone may be rough. */
const FROM = `uniform highp sampler2D uBelow, uAlso;
`;

/** Look 2: a small copy of the picture, for the two passes after it. The blend 'subtract' can leave less than no light. */
const SMALL = `${FROM}
void main() {
  vec2 z = .25/uRes, q = gl_FragCoord.xy/uRes;
  o = (max(texture(uBelow, q+z), 0.)+max(texture(uBelow, q-z), 0.)
      +max(texture(uBelow, q+vec2(z.x, -z.y)), 0.)+max(texture(uBelow, q-vec2(z.x, -z.y)), 0.))*.25;
}`;

/**
 * Look 2: how strong the light is, for `shine`: the fourth root of the mean of t^4 (`light`) over the picture, in which
 * the strongest parts count most; and how much more of it than elsewhere stands behind the words.
 */
const WEIGH = `${FROM}
${WORDS}
void main() {
  ivec2 z = textureSize(uBelow, 3);
  float M = 0., H = 0., N = 1e-4;
  for (int y = 0; y < z.y; y++) for (int x = 0; x < z.x; x++) {
    float a = texelFetch(uBelow, ivec2(x, y), 3).a,
      w = calm(((vec2(x, y)+.5)/vec2(z)-.5)*vec2(16./9., 1.));
    M += a;
    H += a*w;
    N += w;
  }
  M = M/float(z.x*z.y)+1e-6;
  o = vec4(sqrt(sqrt(M)), H/N/M, 0, 1);
}`;

/**
 * Look 2: puts the light on the picture. How bright its parts are is told by the light itself: what stands out of its
 * strength over the picture becomes a core. So a faint light has one as well as a strong one, a small sun has a bright
 * one, and an even glow has none. `uCore`: how much of a core the light is given (lights.ts).
 */
const SHINE = `${FROM}
${WORDS}
uniform float uCore, uSwell;
void main() {
  vec3 s = texelFetch(uBelow, ivec2(gl_FragCoord.xy), 0).rgb;
  vec4 w = texelFetch(uAlso, ivec2(0), 0);
  float t = max(s.r, max(s.g, s.b))+1e-5, k = max(3.*t/max(w.x, .06)-1.6, 0.);
  k *= k;
  // The more of the light stands behind the words, the less all of it shines, so that no edge runs through it.
  k = uCore*32.*k/(k+9.)*exp2(-1.5*calm(raw()))/(1.+uWords.y*1.5*w.y);
  float sw = uSwell > .5 ? mix(.55, 1.22, uLev) : 1.;
  o = vec4(s*(1.+k/t)*sw, 1);
}`;

/**
 * Look 2: the glow round what is bright, small and soft (engine.ts `GLOW_DIVIDE`): the picture on coarser and coarser
 * grids, each read smoothly. The fourth number: how bright it is in a wide round about.
 */
const GLOW = `${FROM}
vec3 soft(int l) {
  vec2 z = vec2(textureSize(uBelow, l)), q = gl_FragCoord.xy/uRes*z-.5, i = floor(q), f = q-i, g = 1.-f,
    a = g*g*g/6., b = 2./3.-.5*f*f*(2.-f), c = 2./3.-.5*g*g*(2.-g), d = f*f*f/6.,
    A = a+b, B = c+d, x = (i-.5+b/A)/z, y = (i+1.5+d/B)/z;
  float n = float(l);
  return (textureLod(uBelow, x, n).rgb*A.x+textureLod(uBelow, vec2(y.x, x.y), n).rgb*B.x)*A.y
      +(textureLod(uBelow, vec2(x.x, y.y), n).rgb*A.x+textureLod(uBelow, y, n).rgb*B.x)*B.y;
}
void main() {
  vec3 a = soft(4);
  o = vec4(soft(1)*.32+soft(2)*.26+soft(3)*.22+a*.20, dot(a, vec3(.2126, .7152, .0722)));
}`;

/** Look 2: lays the glow on the picture. It lies in the air behind what stands dark before a light. */
const AIR = `${FROM}
uniform float uSwell;
void main() {
  vec4 g = texture(uAlso, gl_FragCoord.xy/uRes);
  vec3 c = max(texelFetch(uBelow, ivec2(gl_FragCoord.xy), 0).rgb, 0.);
  float y = dot(c, vec3(.2126, .7152, .0722))+.004;
  float bloom = uSwell > .5 ? .36*mix(.65, 1.10, uLev) : .36;
  o = vec4(c+bloom*g.rgb*y/(y+.35*g.a), g.a);
}`;

/**
 * The last pass, at full size: darker edges, a quieter lyric pocket (`uZoneMode`, `uZone`), and either the dark
 * ceiling (`uCeil`, luminance) so white text always reads or parchment light mode (`uTone > 0.5`) with a brightness
 * floor so dark text always reads; then the finish blended by `uAmt`, and sRGB with dithering grain.
 */
const finish = (k: string | undefined) => `${BELOW}${WORDS}
uniform float uCeil, uZone, uGrain, uTone;
const vec3 Y = vec3(.2126, .7152, .0722);
vec3 srgb(vec3 c) {
  c = clamp(c, 0., 1.);
  return mix(12.92*c, 1.055*pow(c, vec3(1./2.4))-.055, step(.0031308, c));
}
// Look 2, once for all the places a finish asks for at this pixel: how near it is to two lines of words (0 to 1), how far
// from four, and how calm it is
float T_, F_, Q;
// Look 2: the most light: little behind the words, somewhat more behind four lines of them (softer by w), free elsewhere
float most(float w) {
  return exp2(mix(mix(2.6, -1.62, uWords.y*sm(w, 0., F_)), -2.45, T_));
}
// Look 2: light as the screen shows it, each colour levelling off on its own: gold turns to pale yellow, not to grey
vec3 show(vec3 c) {
  c = 1.+.5*c;
  return 1.-1./(c*c);
}
vec3 lit(vec2 p) {
  vec4 g = under(p);
  vec3 c = g.rgb;
  if ((uMirror == 1 || uMirror == 4) && p.y < -.16) c *= .62;
  c *= 1.-.36*sm(.35, 1.1, length(p*vec2(.85, 1.15)));
  vec2 q = (p-vec2(0., uWords.x))/vec2(.85, .30);
  c *= 1.-.32*uWords.y*exp(-dot(q, q));
  float y = dot(c, Y)+1e-5;
  // More colour, most in what is pale and not bright: gold that must stay dim is amber, not olive, and no moon is grey.
  c = max(mix(vec3(y), c, 1.+sm(.01, .12, y)*(.12+.38*min(c.r, min(c.g, c.b))/(max(c.r, max(c.g, c.b))+1e-5))), 0.);
  // What only the ground, shades and patterns give stays low everywhere; a light may go on from there.
  float l = max(y-.2, 0.), k = .08, C = mix(.23, .165, max(Q, sm(.2, .6, g.a))), z = y;
  if (y > k) z = k+(C-k)*(1.-exp(-(y-k)/(C-k)));
  // The eye gets used to much light in one place: a wide one shines less than a small one.
  l *= l/(l+.5)/(1.+g.a*g.a*8.)*(1.-.8*Q);
  float M = max(most(.15+.18*sm(.2, 1., g.a))-z, 1e-3);
  z += l*M/(l+M);
  // What is bright turns pale; what is not keeps its colour, or orange would come out as olive.
  c /= y;
  return mix(c*show(vec3(z)), show(mix(c, vec3(1), .7*sm(.3, 1.8, z))*z), sm(.12, .30, z));
}
vec3 V(vec2 p) {
  if (uLook == 2) return lit(p);
  vec3 c = below(p);
  if ((uMirror == 1 || uMirror == 4) && p.y < -.16) c *= .62;
  c *= 1.-.42*sm(.35, 1.1, length(p*vec2(.85, 1.15)));
  c *= 1.-uZone*.42*exp(-pow(length((p-vec2(0., uWords.x))/vec2(.62, .24)), 4.));
  float y = dot(c, Y), k = uCeil*.45;
  if (y > k) {
    float z = k+(uCeil-k)*(1.-exp(-(y-k)/(uCeil-k)));
    c *= z/y;
    y = z;
  }
  return max(mix(vec3(y), c, 1.+.22*sm(.02, .16, y)), 0.);
}
// the tone (ink) of a colour, and the highest there is: in look 2 the brightest light has one more than the ground
const float TOP = uLook == 2 ? 1.65 : 1.;
float tone(vec3 c) {
  return sqrt(clamp(dot(c, Y)/uCeil, 0., TOP*TOP));
}
float Tn(vec2 q) {
  return tone(V(q));
}
vec3 ink(float t) {
  vec3 k = pal(.04+.92*t);
  return k*(uCeil*t*t)/max(dot(k, Y), 1e-4);
}
float tones(float t, float w) {
  return .11+.17*sm(.20-w, .20+w, t)+.19*sm(.38-w, .38+w, t)+.20*sm(.57-w, .57+w, t)+.22*sm(.78-w, .78+w, t)
      +(uLook == 2 ? .6*sm(1.22-w, 1.22+w, t) : 0.);
}
void main() {
  vec2 p = raw();
  vec3 c;
  if (uLook == 2) {
    T_ = two(p);
    F_ = four(p);
    Q = calm(p);
  }
  {${k ? FINISHES[k]!.glsl : '\n  c = V(p);\n'}}
  ${k ? 'if (uAmt < .999) c = mix(V(p), c, uAmt);' : ''}
  // Without a finish look 2 needs no limit here: lit() has kept it.
  float top = uLook == 2 ? ${k ? 'show(vec3(most(.2))).x' : '1.'} : uCeil;
  float z = dot(c, Y);
  if (z > top) c *= top/z;
  if (uTone > .5) {
    vec3 lab = toLab(c);
    float t = pow(clamp(sqrt(max(dot(c, Y), 0.)/max(uLook == 2 ? .28 : uCeil, 1e-4)), 0., 1.), .82);
    vec3 baseHue = mix(uP2, uP1, .32);
    float zm = uZone*exp(-pow(length((p-vec2(0., uWords.x))/vec2(.68, .22)), 4.));
    float L = mix(.955, .695, t*.92);
    L = mix(L, max(L, .91), zm*.65);
    vec2 ab = mix(baseHue.yz*.30, lab.yz*.88, sm(.05, .75, t));
    ab *= 1.-zm*.32;
    c = clamp(lin(vec3(L, ab)), 0., 1.);
    float yl = dot(c, Y);
    float floorY = mix(.48, .64, zm);
    if (yl < floorY) c = mix(c, vec3(.93, .91, .87), clamp((floorY-yl)/max(.91-yl, 1e-3), 0., 1.));
  }
  vec3 n = vec3(pcg(uvec3(gl_FragCoord.xy, uint(uGrain))))/4294967295.;
  o = vec4(srgb(c)+(n.x+n.y-1.)*1.3/255., 1);
}`;

const LOOK_2: Record<string, string> = { small: SMALL, weigh: WEIGH, shine: SHINE, glow: GLOW, air: AIR };

/** The full source of a program, from its key (`programKeys`). */
export function programSource(key: string): string {
  const [name, look = '1'] = key.split('@') as [string, string?];
  const [kind, a = '', b = ''] = name.split('/') as [string, ...string[]];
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
                    : (LOOK_2[kind] ?? finish(a || undefined));
  // `@3` is look 2 with the movement of recipes from version 3 on.
  const lively = look === '3';
  return `#version 300 es\n#define uLook ${lively ? 2 : look}\n#define LIVELY ${lively ? 1 : 0}\n${COMMON}\n${body}`;
}

/** The programs a picture is drawn with, in drawing order, the finish last. */
export function programKeys(s: MotionScene): string[] {
  const keys = [`field/${s.field}`];
  // The light over the plain holds the symbol's shadow on the ground, so its program holds the symbol.
  if (s.light) keys.push(s.onHill ? `light/${s.light}/${s.symbol}` : `light/${s.light}`);
  if (s.light && s.look === 2) keys.push('small/light', 'weigh', 'shine');
  if (s.shade) keys.push(`shade/${s.shade}/${s.shadeBlend}`);
  if (s.shape) keys.push(`shape/${s.shape}/${s.shapeBlend}`);
  if (s.symbolStyle) keys.push(`symbol/${s.symbol}/${s.symbolStyle}`);
  if (s.dust) keys.push(`dust/${s.dust}/${s.dustBlend}`);
  if (s.grace) keys.push(`grace/${s.grace}`);
  if (s.haze) keys.push(`haze/${s.haze}`);
  if (s.look === 2) keys.push('small/all', 'glow', 'air');
  keys.push(s.finish ? `finish/${s.finish}` : 'finish');
  // Look 2 has programs of its own, and those of look 1 stay as they were.
  if (s.look === 1) return keys;
  return keys.map((k) => `${k}@${s.lively && /^(light|shade)\//.test(k) ? 3 : 2}`);
}
