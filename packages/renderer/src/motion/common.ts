/**
 * GLSL every program of a generated background starts with (program.ts): the noise, the palette, the picture's
 * coordinates and the few drawing helpers more than one option uses. Short names on purpose: the options are
 * formulas, read next to their picture.
 *
 * `p` is the place on the picture: 0,0 the middle, y -.5 to .5, x wider by the frame's shape. `uPh` are the eight
 * phases (0 to 1, engine.ts `PERIODS`): every movement goes round with one of them and closes on itself. `uMirror`
 * is the place of the scene's mirror in `MIRRORS` (spec.ts). `uLook` is a constant of the program: 1, or 2, the new light.
 */
export const COMMON = `precision highp float;
precision highp int;
uniform vec2 uRes;
uniform float uPh[8], uLev, uDepth, uCx, uFlat, uAmt, uScale, uAcc;
uniform vec3 uP0, uP1, uP2, uP3, uSun, uSym;
uniform vec3 uPlace;
uniform vec4 uSway;
uniform int uSeed, uMirror, uCast;
out vec4 o;
#define TAU 6.2831853
#define PI 3.14159265
#define sm smoothstep
#define P2 uPh[2]
#define P3 uPh[3]
#define P4 uPh[4]
#define P5 uPh[5]
#define P6 uPh[6]
#define P7 uPh[7]
#define S(x) sin(TAU*(x))
uvec3 pcg(uvec3 v) {
  v = v*1664525u+1013904223u;
  v.x += v.y*v.z;
  v.y += v.z*v.x;
  v.z += v.x*v.y;
  v ^= v >> 16u;
  v.x += v.y*v.z;
  v.y += v.z*v.x;
  v.z += v.x*v.y;
  return v;
}
vec3 h3(ivec3 c) {
  return vec3(pcg(uvec3(c+ivec3(uSeed, uSeed*7, 0))))*(1./4294967295.);
}
vec2 qf(vec2 f) {
  return f*f*f*(f*(f*6.-15.)+10.);
}
// noise that evolves with a phase and closes on itself, so the phase can wrap unseen
vec3 vn(vec2 p, float ph, int n) {
  float z = ph*float(n);
  ivec2 i = ivec2(floor(p));
  if (uLook == 2 && ph > 0.) {
    // Look 2: each corner changes at a time of its own. If all did at once, they would all be halfway at once, and
    // everything drawn with the noise would grow brighter and darker together.
    ivec4 x = i.xxxx+ivec4(0, 1, 0, 1), y = i.yyyy+ivec4(0, 0, 1, 1);
    vec4 t = z+fract(vec4(x&1023)*.7548777+vec4(y&1023)*.5698403), j = floor(t), m = t-j, N = vec4(n);
    ivec4 a = ivec4(j-N*step(N, j)), b = ivec4(j+1.-N*step(N, j+1.));
    m *= m*(3.-2.*m);
    vec2 f = qf(fract(p));
    return mix(mix(mix(h3(ivec3(x.x, y.x, a.x)), h3(ivec3(x.x, y.x, b.x)), m.x),
        mix(h3(ivec3(x.y, y.y, a.y)), h3(ivec3(x.y, y.y, b.y)), m.y), f.x),
        mix(mix(h3(ivec3(x.z, y.z, a.z)), h3(ivec3(x.z, y.z, b.z)), m.z),
        mix(h3(ivec3(x.w, y.w, a.w)), h3(ivec3(x.w, y.w, b.w)), m.w), f.x), f.y);
  }
  int k = int(floor(z)), a = k%n, b = (k+1)%n;
  vec2 f = qf(fract(p));
  float w = fract(z);
  w = w*w*(3.-2.*w);
  return mix(mix(mix(h3(ivec3(i, a)), h3(ivec3(i+ivec2(1, 0), a)), f.x),
      mix(h3(ivec3(i+ivec2(0, 1), a)), h3(ivec3(i+ivec2(1), a)), f.x), f.y),
      mix(mix(h3(ivec3(i, b)), h3(ivec3(i+ivec2(1, 0), b)), f.x),
      mix(h3(ivec3(i+ivec2(0, 1), b)), h3(ivec3(i+ivec2(1), b)), f.x), f.y), w);
}
// Look 2: how often a phase the strength of a light may change. Seldom, or it seems to grow bright by itself.
int sl(int n) {
  return uLook == 2 ? max(n/3, 2) : n;
}
// noise that rises M cells per phase
vec3 vr(vec2 p, float ph, int M) {
  p.y -= ph*float(M);
  ivec2 i = ivec2(floor(p));
  vec2 f = qf(fract(p));
  int a = ((i.y%M)+M)%M, b = (a+1)%M;
  return mix(mix(h3(ivec3(i.x, a, 91)), h3(ivec3(i.x+1, a, 91)), f.x),
      mix(h3(ivec3(i.x, b, 91)), h3(ivec3(i.x+1, b, 91)), f.x), f.y);
}
float ridge(vec2 p, float ph, int n) {
  return 1.-abs(2.*vn(p, ph, n).x-1.);
}
mat2 rot(float a) {
  float c = cos(a), s = sin(a);
  return mat2(c, s, -s, c);
}
float box(vec2 p, vec2 b) {
  vec2 d = abs(p)-b;
  return length(max(d, 0.))+min(max(d.x, d.y), 0.);
}
float seg(vec2 p, vec2 a, vec2 b) {
  vec2 q = p-a, d = b-a;
  return length(q-d*clamp(dot(q, d)/dot(d, d), 0., 1.));
}
float arch(vec2 q, float w) {
  return q.y > 0. ? max(length(q-vec2(w, 0))-2.*w, length(q+vec2(w, 0))-2.*w) : abs(q.x)-w;
}
// cells: x distance to the nearest edge, yz a hash of the cell
vec3 vor(vec2 p, float ph) {
  ivec2 i = ivec2(floor(p));
  vec2 f = fract(p);
  float a = 9., b = 9.;
  vec3 id = vec3(0);
  vec2 m = vec2(0);
  for (int y = -1; y <= 1; y++) for (int x = -1; x <= 1; x++) {
    vec3 h = h3(ivec3(i+ivec2(x, y), 5));
    vec2 r = vec2(x, y)+.5+.38*sin(TAU*(h.xy+ph))-f;
    float d = dot(r, r);
    if (d < a) {
      b = a;
      a = d;
      id = h;
    } else if (d < b) b = d;
  }
  return vec3(sqrt(b)-sqrt(a), id.yz);
}
vec3 lin(vec3 c) {
  float l = c.x+.3963377774*c.y+.2158037573*c.z,
    m = c.x-.1055613458*c.y-.0638541728*c.z,
    s = c.x-.0894841775*c.y-1.291485548*c.z;
  l *= l*l;
  m *= m*m;
  s *= s*s;
  return max(vec3(0), vec3(4.0767416621*l-3.3077115913*m+.2309699292*s, -1.2684380046*l+2.6097574011*m
      -.3413193965*s, -.0041960863*l-.7034186147*m+1.707614701*s));
}
vec3 toLab(vec3 c) {
  vec3 q = pow(max(vec3(.4122214708*c.r+.5363325363*c.g+.0514459929*c.b, .2119034982*c.r+.6806995451*c.g
      +.1073969566*c.b, .0883024619*c.r+.2817188376*c.g+.6299787005*c.b), 1e-7), vec3(1./3.));
  return vec3(.2104542553*q.x+.793617785*q.y-.0040720468*q.z, 1.9779984951*q.x-2.428592205*q.y
      +.4505937099*q.z, .0259040371*q.x+.7827717662*q.y-.808675766*q.z);
}
// the palette at t. Look 2: half way from a cold colour to a warm one it keeps some of their colour, not grey
vec3 pal(float t) {
  t = clamp(t, 0., 1.);
  vec3 a = t < .5 ? uP0 : uP1, b = t < .5 ? uP1 : uP2;
  t = t < .5 ? t*2. : t*2.-1.;
  vec3 c = mix(a, b, t);
  if (uLook == 2) c.yz /= .35+.65*length(c.yz)/max(mix(length(a.yz), length(b.yz), t), 1e-4);
  return lin(c);
}
vec3 acc(vec3 base, float m) {
  return uAcc > 0. ? mix(base, lin(uP3), m * uAcc) : base;
}
vec2 raw() {
  vec2 p = gl_FragCoord.xy/uRes-.5;
  p.x *= uRes.x/uRes.y;
  return p;
}
vec2 pos() {
  vec2 p = raw();
  if (uMirror == 1 || uMirror == 4) {
    if (p.y < -.16) {
      float d = -.16-p.y;
      p.x += (.004+.05*d)*sin(d*90./(1.+d*4.)+TAU*P5*9.);
      p.y = -.32-p.y;
    }
    if (uMirror == 4) p.x = abs(p.x);
  } else if (uMirror == 2) p.x = abs(p.x);
  else if (uMirror == 3) p = abs(p);
  else if (uMirror >= 5 && uMirror <= 7 || uMirror == 11 || uMirror == 12) {
    float n = uMirror == 5 ? 6. : uMirror == 6 ? 8. : uMirror == 7 ? 12. : uMirror == 11 ? 3. : 5.,
      a = atan(p.x, p.y), r = length(p), w = TAU/n;
    if (uMirror < 11) a = PI/2.-a;
    a = abs(mod(a+w*.5, w)-w*.5);
    p = uMirror < 11 ? r*vec2(cos(a), sin(a)) : r*vec2(sin(a), cos(a));
  } else if (uMirror == 8) p += .016*vec2(sin(p.y*17.+TAU*P5*5.), sin(p.x*15.+TAU*P6*5.));
  else if (uMirror == 9) {
    float r = length(p);
    p *= .72+.42*r*r;
  } else if (uMirror == 10) p = rot(.22)*p*.94;
  else if (uMirror == 13) {
    float u = max(p.y-.15, 0.);
    p.x += .05*u*sin(u*60./(1.+u*4.)-TAU*P5*7.);
    p.y -= 2.*u;
  } else if (uMirror == 14) {
    const vec2 n = vec2(-.42262, .90631);
    p -= 2.*min(dot(p, n), 0.)*n;
  } else if (uMirror == 15) p.x = 1.7*(abs(mod(p.x+.22, .88)-.44)-.22);
  else if (uMirror == 16) {
    float x = p.x/.058, i = floor(x)+.5;
    p.x = .058*(i-2.4*(x-i));
  } else if (uMirror == 17) {
    float r = length(p);
    p += p/(r+.03)*.017*sin(r*46.-TAU*P5*11.)*sm(.0, .12, r);
  } else if (uMirror == 18) p = rot(1.7*exp(-dot(p, p)*6.))*p;
  else if (uMirror == 19) {
    float r = length(p)/.44;
    if (r < 1.) p *= .34+.66*pow(r, 2.2);
  } else if (uMirror == 20) p *= vec2(.27, 1.08);
  return p;
}
vec3 enc(vec3 c) {
  return pow(clamp(c, 0., 1.), vec3(1./2.2));
}
vec3 dec(vec3 c) {
  return pow(clamp(c, 0., 1.), vec3(2.2));
}
float cross_(vec2 p, float h) {
  return min(box(p-vec2(0, h*.5), vec2(.05*h, h*.5)), box(p-vec2(0, h*.68), vec2(.29*h, .05*h)));
}
float tree(vec2 q, float len, float an, float th) {
  float d = 9., s = 1.;
  for (int i = 0; i < 8; i++) {
    d = min(d, (length(q-vec2(0, clamp(q.y, 0., len)))-th)/s);
    q.y -= len;
    q.x = abs(q.x);
    q = rot(an)*q;
    q *= 1.36;
    s *= 1.36;
  }
  return d;
}
float lampstand(vec2 p, float h) {
  vec2 q = p/h;
  q.x = abs(q.x);
  float d = max(q.x-.017, max(-q.y, q.y-.93));
  vec2 c = q-vec2(0, .90);
  for (int i = 1; i < 4; i++) {
    float R = .155*float(i);
    d = min(d, max(abs(length(c)-R)-.0135, c.y));
    d = min(d, length(q-vec2(0, .90-R))-.030);
    vec2 m = c-R*vec2(.7071, -.7071);
    d = min(d, length(m)-.023);
  }
  for (int i = 0; i < 4; i++) {
    float y = q.y-.90, x = abs(q.x-.155*float(i));
    d = min(d, max(x-.016-.42*max(y, 0.), max(-y-.02, y-.055)));
  }
  d = min(d, length((q-vec2(0, .20))*vec2(1., 1.3))-.036);
  d = min(d, max(q.x-.03-.16*pow(max(.13-q.y, 0.)/.13, 2.), max(-q.y, q.y-.13)));
  return min(d, box(q-vec2(0, .010), vec2(.21, .012)))*h;
}
float bush(vec2 p, float h) {
  vec2 q = p/h;
  q += vec2(.030*sin(q.y*11.+1.)+.012*sin(q.y*27.), .022*sin(q.x*10.+2.));
  float d = 9.;
  for (int k = 0; k < 6; k++) {
    float K = float(k), A = -1.12+.45*K+.10*sin(K*4.1), L = .205+.030*sin(K*2.7+.5);
    vec2 u = rot(-A)*(q-vec2(.018*(K-2.5), 0.));
    float s = 1.;
    for (int i = 0; i < 6; i++) {
      float I = float(i);
      d = min(d, (length(u-vec2(0, clamp(u.y, 0., L)))-.0165*(1.-.30*u.y/L))/s);
      u.y -= L*(.86+.10*sin(I*3.+K));
      u.x = abs(u.x+.012*sin(K+I*2.));
      u = rot(.40+.09*sin(K*1.9+I*1.3))*u;
      u *= 1.42;
      s *= 1.42;
    }
  }
  return d*h;
}
float dirt(vec2 p, float hz) {
  float z = .30/max(hz-p.y, .012), f = 1./(1.+z*z*.05);
  vec2 g = vec2(p.x*z, z);
  return .34
      +1.32*mix(.5, sm(.22, .80, vn(g*vec2(1.7, 1.4), 0., 3).x*.60+vn(g*vec2(4.6, 3.6)+5., 0., 3).y*.40),
      f);
}
float rn(float t, float s) {
  return sin(t+s)*.55+sin(t*2.37+s*1.7)*.30+sin(t*5.3+s*3.1)*.15;
}
// one hewn cross: nothing straight, nothing square. s makes each one its own
float timber(vec2 p, float h, float s) {
  vec2 q = rot(.030*sin(s*5.1))*(p/h);
  float y = q.y;
  float w = .047*(1.13-.24*y)*(1.+.13*rn(y*13., s)+.05*rn(y*47., s*2.)), x = q.x-.011*rn(y*4.2, s+2.);
  float d = max(abs(x)-w, max(-y-.03, y-1.-.45*x-.012*rn(x*60., s)));
  vec2 c = rot(.045*sin(s*3.7+1.))*(q-vec2(.008*sin(s), .70+.02*sin(s*2.3)));
  float t = .041*(1.+.14*rn(c.x*15., s+4.)+.05*rn(c.x*51., s))*(1.-.12*abs(c.x));
  float yy = c.y+.012*rn(c.x*5., s+1.)+.05*c.x*c.x;
  float e = max(abs(yy)-t, max(c.x-.292-.02*sin(s*7.)-.10*yy, -c.x-.280+.02*sin(s*4.)+.08*yy));
  d = min(d, e*.9);
  d = min(d, max(abs(abs(q.x+yy*.8)-.004)-.034, abs(yy)-t-.008)*.9);
  d = min(d, (length((q-vec2(.012*sin(s*9.), -.030))*vec2(.62, 1.))-.062-.010*rn(q.x*30., s))*.8);
  return d*h*.92;
}
#define HY(x) (-.2+.045*exp(-pow(((x)-uCx)/.34,2.))+.0030*rn((x)*41.,2.)+.0012*rn((x)*173.,5.))
#define HF .5
#define HH 3.3
`;
