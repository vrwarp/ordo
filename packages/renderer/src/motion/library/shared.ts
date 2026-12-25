/**
 * GLSL the library's options share (`lib` in lights.ts, shades.ts, shapes.ts; dusts.ts). A distance below 0 is
 * inside a figure; `DK` and `LT` turn one into a dark figure or an opening in the dark, with the soft edge `SB`,
 * which program.ts sets first (`SOFT_EDGE`): softer in some places than in others, as real shadows are.
 */
export const LIBRARY = `
float SB;
#define DK(d) sm(-SB*.7,SB,d)
#define LT(d) sm(SB*.5,-SB*.6,d)
float ell(vec2 p, vec2 r) {
  return (length(p/r)-1.)*min(r.x, r.y);
}
vec2 fold(vec2 p, float n) {
  float a = atan(p.y, p.x), w = TAU/n;
  a = mod(a+w*.5, w)-w*.5;
  return length(p)*vec2(cos(a), sin(a));
}
float rnd(vec2 q, float w, float y0) {
  return max(q.y > 0. ? length(q)-w : abs(q.x)-w, y0-q.y);
}
float gab(vec2 q, float w, float h) {
  return max(abs(q.x)*h/w+q.y-h, -q.y)*w/length(vec2(w, h));
}
float leaf(vec2 q, float l, float w) {
  float u = clamp(q.y/l, 0., 1.);
  return max(abs(q.x)-w*sin(PI*pow(u, .8)), max(-q.y, q.y-l));
}
float star(vec2 p, float n, float R, float k) {
  vec2 q = fold(rot(PI/2.)*p, n);
  q.y = abs(q.y);
  vec2 a = vec2(R, 0), b = R*k*vec2(cos(PI/n), sin(PI/n)), e = b-a, w = q-a;
  return (e.x*w.y-e.y*w.x)*-1./length(e);
}
float hsh(float i, float k) {
  return h3(ivec3(int(i), int(k), 57)).x;
}
float fig(vec2 q) {
  float d = length((q-vec2(0, .90))*vec2(1.1, .9))-.075;
  float w = .085+.10*sm(.80, .0, q.y)-.05*sm(.72, .86, q.y);
  return min(d, max(abs(q.x)-w, max(-q.y, q.y-.82)));
}
float bird(vec2 q, float f) {
  float x = min(abs(q.x), 1.1);
  return max(abs(q.y-f*sin(x*2.5)*.7)-.13*(1.1-x), abs(q.x)-1.05);
}
float fernd(vec2 q, float L, float w, float n) {
  float u = clamp((q.y-abs(q.x)*.5)/L, 0., 1.), W = w*pow(1.-u, .62)*sm(.02, .34, u)*1.1+.003;
  float k = abs(fract(u*n)-.5);
  return min(max(abs(q.x)-W, (k-.33)*L/n), max(abs(q.x)-.004, max(-q.y, q.y-L)));
}
`;

/** For the shadows: `VR` uneven light, `W0` the place `q` on a wall the light meets aslant. */
export const SHADE_LIBRARY = `
#define VR (.75+.35*vn(p*2.2+5.,P5,7).x)
#define W0 vec2 q=p-vec2(uCx*.4,0.);q.x+=q.y*(-.30*uSun.x);
`;

/** For the patterns: `GL` a line of light, `LN` a pattern of such lines, `FL` a filled figure, `CC` the place from the middle. */
export const SHAPE_LIBRARY = `
#define GL(d) (exp(-abs(d)*230.)*.40+exp(-abs(d)*30.)*.10)
#define LI(p) (.16+1.15*vn((p)*1.7+3.,P6,7).x)
#define LN(d) return mix(e,c,.40)*GL(d)*LI(p);
#define FL(d) sm(SB*.6,-SB*.6,d)
#define CC (p-vec2(uCx*.6,.02))
float rep(float x, float w) {
  return abs(fract(x/w+.5)-.5)*w;
}
float ring(vec2 q, float R) {
  return abs(length(q)-R);
}
float poly(vec2 q, float n, float R) {
  vec2 k = fold(q, n);
  return k.x-R*cos(PI/n);
}
`;

/** For the lights: `fb` cloudy noise, `cone` a beam that opens downwards. */
export const LIGHT_LIBRARY = `
float fb(vec2 p, float ph) {
  return vn(p, ph, 5).x*.55+vn(p*2.3+7., ph, 7).y*.30+vn(p*5.1+3., ph, 9).z*.15;
}
float cone(vec2 v, float w, float g) {
  float y = max(-v.y, 0.);
  return exp(-pow(v.x/(w+g*y), 2.))*w/(w+g*y*.55)*sm(.0, .03, y);
}
`;
