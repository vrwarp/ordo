import { MORE_LIGHTS } from './library/lights.ts';

/** The lights: a light adds `s`, linear colour, to the picture. `c` is the palette's pale end, `e` its warm middle,
 * `b` its body, `d` and `r` the way and the distance from the light, `L` its strength (`program.ts` LIGHT). */
export type LightOption = {
  /** Where the light stands for a place `x` (-1 left to 1 right) of the light on its arc; `a` is how high it is, `cx` the symbol's x. */
  sun: (x: number, a: number, cx: number) => readonly [number, number, number];
  /** It uses library/shared.ts. */
  lib?: true;
  helpers?: string;
  /** Look 2: how slowly it moves, for a light whose bright parts would change fast: more is slower (engine.ts `PACE`). */
  pace?: number;
  /** Look 2: how much of a core its brightest parts are given, 1 if not told (program.ts `SHINE`): none in the air of a room. */
  core?: number;
  glsl: string;
};

export const LIGHTS: Record<string, LightOption> = {
  ...MORE_LIGHTS,
  // Horizon of a world
  horizon: {
    sun: (x) => [x * 0.62, -0.4, 0],
    glsl: `
  float h = length(p-vec2(uSun.x*.35, -3.02))-2.66;
  float al = exp(-pow((p.x-uSun.x)/(.42+.5*uLev), 2.));
  float ed = exp(-max(h, 0.)*(46.-20.*uLev))*sm(-.008, .003, h),
    ha = exp(-max(h, 0.)*(5.4-1.9*uLev))*sm(-.02, .02, h);
  float ry = rays(p-vec2(uSun.x, -.62), 3.2);
  s = c*ed*(.05+al)*1.9*L+c*exp(-max(h, 0.)*13.)*sm(-.02, .02, h)*al*.32*L
      +b*ha*(.12+.88*al)*(.35+1.3*ry)*1.1*L;
`,
  },
  // Far glow
  corner: {
    core: 0,
    sun: (x, a) => [x * 0.95, 0.35 + 0.2 * a, 0],
    glsl: `
  s = e*exp(-r*2.4)*.28*L;
`,
  },
  // Pillar
  pillar: {
    sun: (x, a) => [(x < 0 ? -1 : 1) * (0.44 - 0.1 * a) * Math.min(1, Math.abs(x) * 4), 0.25, 0],
    glsl: `
  float x = uSun.x+.03*sin(TAU*P3+p.y*2.2), w = .062+.05*uLev+.035*p.y;
  vec3 n = vn(vec2((p.x-x)*6., p.y*1.5), P4, sl(7)), m = vn(vec2((p.x-x)*15., p.y*2.6)+n.xy*2.4, P5, sl(9));
  float q = (p.x-x+(n.x-.5)*.16)/w,
    co = exp(-q*q*1.1),
    wi = exp(-abs(q)*.55),
    bo = .18+2.4*pow(m.x*.6+n.y*.55, 2.2);
  s = (c*co*co*bo*.50+e*co*bo*.42+b*wi*.42*(.35+n.z))*L*mix(.35, 1.1, sm(-.65, .45, p.y));
`,
  },
  // Light behind
  behind: {
    core: 0.5,
    sun: (x, a) => [x * 0.5, 0.4 + 0.06 * a, 0],
    glsl: `
  float ry = rays(d, 2.6);
  // Look 2: a glow in the middle, and rays only further out.
  if (uLook == 2) ry = mix(.38, ry, sm(.12, .40, r));
  s = (c*exp(-r*r*9.)*.26+e*exp(-r*1.9)*(.18+.95*ry)*.58+b*exp(-r*1.1)*.25)*(.45+.6*uLev);
`,
  },
  // Sun over a plain
  hill: {
    sun: (x, a, cx) => {
      const y = 5.6 + 8.5 * a ** 4;
      return [cx + x * 0.34, -0.2 + ((y - 1) * 0.5) / 12, y];
    },
    glsl: `
  float hy = HY(p.x), up = p.y-hy;
  vec2 cs = vec2(uCx, HY(uCx)-HF/6.);
  vec3 sky, gr;
  float ry = rays(d, 2.3);
  sky = c*exp(-r*7.5)*.52+e*exp(-r*2.9)*(.46+.34*ry)*.62+c*exp(-max(up, 0.)*20.)*exp(-abs(d.x)*3.2)*.34;
  float gz = HF/max(-up, .004), gx = p.x*gz/HF, Lz = 12., Lx = uSun.x*Lz/HF, Ly = uSun.z;
  vec2 gg = vec2(gx, min(gz, 16.));
  float f1 = 1./(1.+gz*gz*.012),
    n1 = vn(gg*vec2(.55, .40), 0., 3).x,
    n2 = vn(gg*vec2(1.5, 1.)+7., 0., 3).y,
    N = vn(vec2(p.x*1.7+uCx, p.y*5.)+2., P5, 5).x*.65+vn(vec2(p.x*4., p.y*13.), P6, 5).y*.35,
    hn = vn(vec2(p.x*2.6, 3.), 0., 3).x-.5;
  float gl = exp(-abs(d.x)*2.)*(.05+1.*exp(min(up, 0.)*8.5))*(.45+1.10*N);
  if (uCast == 2) {
    float jt = vec3(pcg(uvec3(gl_FragCoord.xy, 3))).x/4294967295., m = 1.;
    for (int i = 1; i <= 12; i++) {
      float t = (float(i)-jt)/13.;
      vec2 q = mix(p, uSun.xy, t)-cs;
      // No figure is further than this from its own middle.
      if (length(q-vec2(0, HH*HF/12.)) < HH*HF/4.2)
        m = min(m, sm(-.004, .012+.05*t*r, symS(q, HH*HF/6.)));
    }
    sky *= mix(.18, 1., m);
  }
  if (uCast > 0 && gz < Lz-.1) {
    float of = clamp((6.-gz)*.6, 0., 1.);
    gz += ((n1-.5)*.9+(n2-.5)*.4)*of;
    gx += ((n2-.5)*.30+(n1-.5)*.24)*of;
    float t = 6./(Lz-gz);
    if (t < 1. && t > 0.) {
      vec2 h = vec2(Lx+t*(gx-Lx)-uCx*12., Ly*(1.-t));
      float fa = max(6.-gz, 0.);
      gl *= 1.-(1.-sm(-.05-.02*fa-.0006*gz*gz, .07+.075*fa+.0013*gz*gz, sym(h, HH)))*.90*exp(-fa*.13);
    }
  }
  sky += e*exp(-abs(up)*13.)*exp(-abs(d.x)*2.4)*.20;
  float hw = .010+.034*sm(.0, .7, abs(d.x));
  s = mix(mix(e, c, .4)*gl*.72, sky, sm(-hw*1.3, hw, up+.030*hn))*L;
`,
  },
  // Behind cloth
  veil: {
    sun: (x) => [x * 0.55, 0.18, 0],
    glsl: `
  float op = sm(.55, 1., uLev);
  s = (b*(.30+.5*exp(-r*1.3))+e*exp(-r*2.2)*.75)*(.45+.75*uLev)
      +c*op*(.75*exp(-abs(p.x-uCx)*14.)*sm(-1.1, .5, p.y)+.10*exp(-length(p-vec2(uCx, .6))*2.2));
`,
  },
  // Dusk on a flat horizon
  dusk: {
    sun: (x, a) => [x * 0.6, -0.24 + 0.1 * a, 0],
    glsl: `
  float u = p.y+.24;
  float dt = u < 0. ? dirt(p, -.236) : 1.;
  s = dt*(c*exp(-abs(u)*(u < 0. ? 26. : 13.))*exp(-abs(d.x)*1.7)*.75
      +e*exp(-max(u, 0.)*4.4)*sm(-.03, .02, u)*.46*(.3+exp(-abs(d.x)*1.3))+b*exp(-abs(u)*5.)*.22
      +c*exp(-r*13.)*.6)*L;
`,
  },
  // Aurora (Look 2: higher silky curtains without bottom-edge hotspot or harsh vertical banding)
  aurora: {
    sun: (x) => [x * 0.5, 0.3, 0],
    glsl: `
  for (int k = 0; k < 3; k++) {
    float K = float(k);
    vec3 w = vn(vec2(p.x*1.2+K*5.3, K*3.), P3, 5);
    if (uLook == 2) {
      float y0 = .02+.13*K+.18*(w.x-.5)+.04*sin(p.x*2.4+TAU*P5+K);
      float u = p.y-y0;
      float q = vn(vec2(p.x*3.6+w.y*3.2, K*9.+u*.6), P4, sl(9)).x*.68
          +vn(vec2(p.x*8.5+w.z*3.5, K*4.), P6, sl(11)).y*.32;
      vec3 topC = k == 2 ? acc(b*1.6, .65) : b*1.6;
      s += mix(e, topC, sm(0., .42, u))*exp(-max(u, 0.)*(4.2-1.4*uLev))*sm(-.08, .05, u)*pow(q, 1.55)*1.25*L
          *(k == 1 ? 1. : .65);
      s += c*exp(-abs(u)*18.)*pow(q, 1.6)*.22*L;
    } else {
      float y0 = -.24+.15*K+.34*(w.x-.5)+.05*sin(p.x*3.+TAU*P5+K);
      float u = p.y-y0;
      float q = vn(vec2(p.x*8.+w.y*5., K*9.+u*.8), P4, sl(11)).x*.65+vn(vec2(p.x*22.+w.z*6., K*4.), P6, sl(13)).y
          *.35;
      s += mix(e, b*1.7, sm(0., .45, u))*exp(-max(u, 0.)*(4.6-1.6*uLev))*sm(-.045, .03, u)*pow(q, 2.2)*1.5*L
          *(k == 1 ? 1. : .6);
      s += c*exp(-abs(u)*34.)*pow(q, 2.)*.30*L;
    }
  }
`,
  },
  // Shafts from above
  shafts: {
    sun: (x, _a) => [x * 0.9, 0.62, 0],
    glsl: `
  vec2 q = rot(.42*uSun.x)*p;
  float n = vn(vec2(q.x*4.6, 1.), P3, sl(7)).x*.6+vn(vec2(q.x*12., 4.), P4, sl(9)).y*.4;
  s = (mix(e, c, .35)*pow(n, 4.2)*1.8*sm(-.75, .6, p.y)+b*sm(-.4, .7, p.y)*.20)*L;
`,
  },
  // Two beams that cross (Look 2: second beam picks up optional split-tone accent)
  beams: {
    sun: (x, _a) => [x * 0.3, 0.15, 0],
    glsl: `
  float k = sm(.35, .75, .5-.5*cos(TAU*P3));
  float a1 = mix(.62, 0., k), a2 = mix(-.5, 0., k);
  vec2 q = d;
  float n1 = dot(q, vec2(cos(a1), sin(a1))), n2 = dot(q, vec2(-sin(a2), cos(a2)));
  float f = .55+.45*vn(p*3., P4, 9).x;
  vec3 c2 = uLook == 2 ? acc(c, .70) : c, e2 = uLook == 2 ? acc(e, .75) : e;
  s = (c*exp(-n1*n1*900.)*.42+c2*exp(-n2*n2*900.)*.42+e*exp(-abs(n1)*15.)*.34+e2*exp(-abs(n2)*15.)*.34)*f*exp(-r*.9)
      *L+c*exp(-r*r*70.)*.5*L*(.3+.7*k);
`,
  },
  // Seven lamps
  lamps: {
    sun: (x, _a, cx) => [cx + x * 0.05, 0.055, 0],
    glsl: `
  float H = .50, y0 = -.43;
  vec2 q = p-vec2(uSun.x, y0);
  float dd = lampstand(q, H), ins = sm(.0015, -.0015, dd), rd = sqrt(clamp(-dd/.0075, 0., 1.));
  float li = 0.;
  for (int k = 0; k < 7; k++) {
    float K = float(k)-3.;
    vec2 v = q-vec2(K*.155*H, .968*H);
    float fl = .86+.28*(vn(vec2(K*3., 3.), P4, 89).x-.5);
    float ph = P5*13.+K*.37;
    v.x -= (.0045*S(ph)+.003*S(P6*21.+K*.61))*max(v.y, 0.)/.03;
    float u = v.y/.074,
      w = u < .28 ? .0140*sqrt(max(1.-pow((u-.28)/.40, 2.), 0.)) :
          .0140*pow(max(1.-(u-.28)/(.72*fl), 0.), 1.15);
    float in_ = step(-.10, u)*sm(1., .80, u);
    float bo = sm(.0035, -.0035, abs(v.x)-w)*in_,
      co = sm(.004, -.003, abs(v.x)-w*.52)*in_*sm(.85, .35, u);
    float R = length(v-vec2(0, .020));
    s += (e*bo*.85+c*co*1.1)*fl+(c*exp(-R*R*900.)*.16+e*exp(-R*15.)*.145)*fl;
    li += exp(-length(q-vec2(K*.155*H, .97*H))*7.)*fl;
  }
  float sh = exp(-abs(q.x)*2.2)*sm(-.02, .0, -q.y)*exp(q.y*14.);
  s += ins*(mix(b, e, .75)*.17*li*(.30+.70*rd)+c*pow(rd, 3.)*.12*li)*exp((q.y-.95*H)*6.5)*(.6
      +.7*vn(q*9., P5, 5).x);
  s += e*exp(-length((q-vec2(0, .80*H))*vec2(1., 1.15))*3.3)*.10+b*exp(-r*1.5)*.18;
  s *= L;
`,
  },
  // Ring of an eclipse
  corona: {
    sun: (x, a) => [x * 0.5, 0.1 + 0.08 * a, 0],
    glsl: `
  float ry = rays(d, 3.4), R = .17;
  s = (c*exp(-abs(r-R)*(r < R ? 120. : 26.))*.8*(.55+.6*ry)+e*exp(-max(r-R, 0.)*4.6)*sm(R-.01, R+.01, r)
      *(.10+1.2*ry*ry)*.8)*L;
`,
  },
  // Beam across a room
  slant: {
    sun: (x, _a) => [x < 0 ? -0.9 : 0.9, 0.6, 0],
    glsl: `
  vec2 q = rot(uSun.x > 0. ? -.62 : .62)*p;
  float n = vn(vec2(q.x*7., q.y*1.2), P4, 9).x;
  s = (mix(e, c, .35)*sm(.27, .13, abs(q.x+.04))*(.30+.75*n)*sm(-.95, .6, q.y)*.64
      +b*exp(-abs(q.x)*3.6)*.20)*L;
`,
  },
  // Ribbons
  ribbons: {
    sun: (x) => [x * 0.5, 0.1, 0],
    glsl: `
  for (int k = 0; k < 5; k++) {
    float K = float(k);
    float y = .20*sin(p.x*1.5+K*.55+TAU*P3)+.09*sin(p.x*3.1+K*.9+TAU*P4*2.)+(K-2.)*.075;
    float u = p.y-y;
    float br = .4+.6*vn(vec2(p.x*1.4, K), P5, 7).x;
    s += mix(b*1.3, c, K/5.)*(exp(-abs(u)*60.)*.30+exp(-max(u, 0.)*9.)*sm(-.012, .006, u)*.20)*br*L;
  }
`,
  },
  // Light on the sea floor
  seabed: {
    core: 0.4,
    pace: 2.1,
    sun: (x) => [x * 0.6, 0.5, 0],
    glsl: `
  vec3 w = vn(p*1.6, P3, sl(7));
  float a = pow(ridge(p*3.+w.xy*1.6, P4, sl(17)), 5.), q = pow(ridge(p*4.6+w.yz*1.8+7., P5, sl(19)), 6.);
  s = (mix(e, c, .4)*(a+q)*.40+b*.09)*sm(-.95, .7, p.y+.25*w.x)*L;
`,
  },
  // Under the surface
  surface: {
    pace: 1.4,
    sun: (x) => [x * 0.5, 0.45, 0],
    glsl: `
  float z = .42/(.70-p.y);
  vec2 q = vec2(d.x*z*2.4, z*4.4);
  vec3 w = vn(q*.8, P3, sl(9));
  float a = pow(ridge(q+w.xy*1.3, P4, sl(19)), 4.);
  float sh = vn(vec2(p.x*5.+uSun.x*p.y*3., 1.), P5, sl(9)).x;
  s = (c*a*sm(-.15, .5, p.y)*.48+e*pow(sh, 3.)*.9*sm(-.7, .55, p.y)*exp(-abs(d.x)*1.2)
      +b*sm(-.4, .75, p.y)*.20)*L;
`,
  },
  // Flames rising
  flames: {
    core: 0.6,
    pace: 3,
    sun: (x) => [x * 0.4, -0.45, 0],
    glsl: `
  float h = (p.y+.54)/(.40+.46*uLev);
  vec3 w = vr(vec2(p.x*2.1, p.y*1.3), P2, 26)-.5;
  vec2 q = p+vec2(w.x*.26*(.3+h), 0.);
  float n = vr(vec2(q.x*5., q.y*1.7), P3, 38).x*.50+vr(vec2(q.x*11.+w.y*3., q.y*3.4), P4, 74).y*.34
      +vr(vec2(q.x*24., q.y*7.), P5, 150).z*.16;
  float v = sm(.10, 1.05, n*1.75-h*.95);
  s = (mix(e, c, v)*v*v*(1.1-.4*h)+e*exp(-max(h, 0.)*2.2)*.22+b*exp(-max(h, 0.)*1.2)*.35)*L;
`,
  },
  // A single fire
  fire: {
    sun: (x, _a, cx) => [cx + x * 0.04, -0.16, 0],
    glsl: `
  float y0 = -.42;
  vec2 q = p-vec2(uCx, y0);
  vec3 w = vr(vec2(p.x*2.6, p.y*1.5), P2, 26)-.5;
  vec2 k = q+vec2(w.x*.13*sm(.05, .6, q.y), 0.);
  float n = vr(vec2(k.x*7., k.y*2.6), P3, 42).x*.52+vr(vec2(k.x*15.+w.y*3., k.y*5.), P4, 86).y*.32
      +vr(vec2(k.x*31., k.y*10.), P5, 150).z*.16;
  float x_ = k.x/.45, top = .55*(1.-x_*x_*.85)+.03, hh = q.y/max(top, .03);
  float v = sm(.30, 1.20, n*2.05+.40-hh*(.80-.22*uLev)-.60*pow(abs(x_), 3.))*sm(1.12, .60, abs(x_)
      +.25*(n-.5))*sm(-.02, .05, q.y+.05*n);
  float co = exp(-length((q-vec2(0, .13))*vec2(1.9, 2.6)));
  float un = max(-q.y, 0.),
    gr = step(q.y, 0.)*exp(-un*7.)*exp(-pow(q.x/(.36+un*1.6), 2.))*(.45
        +1.1*vn(vec2(p.x*7., un*40.), 0., 3).x);
  s =
      (mix(e, c, v*co)*v*(.20+.26*co*v)
      +mix(e, c, .4)*exp(-dot((q-vec2(0, .17))*vec2(1., 1.25), (q-vec2(0, .17))*vec2(1., 1.25))*11.)*.17
      +e*exp(-length((q-vec2(0, .20))*vec2(1., .9))*4.)*.20+b*exp(-r*1.7)*.26+e*gr*.26*dirt(p, .02))*L;
`,
  },
  // Woven briar
  briar: {
    sun: (x, a, cx) => [cx + x * 0.95, 0.02 + 0.34 * a, 0],
    helpers: `
vec3 bc(float t, float K) {
  float ph = K*1.0472+t*(4.+mod(K*2., 3.))+.7*sin(t*2.+K*2.3),
    rh = .027+.010*sin(t*3.+K*1.7),
    R = .265+.008*sin(t*2.+K)+rh*cos(ph);
  vec3 P = vec3(R*cos(t), rh*sin(ph), R*sin(t));
  return vec3(P.x, P.y*.88+P.z*.47, P.y*.47-P.z*.88);
}
`,
    glsl: `
  vec2 ce = vec2(uCx, -.12), q = (p-ce)*.86;
  float t0 = atan(q.y/.47, q.x), z = -9., mk = 0.;
  vec3 Ld = normalize(vec3(uSun.xy-ce, .26)), co = vec3(0), wood = mix(b, e, .5);
  float px = 1.05/uRes.y;
  // The branches lie inside this box: outside it nothing below draws, and most of the picture is outside.
  if (abs(q.x) < .45 && abs(q.y) < .31) {
    for (int k = 0; k < 6; k++) {
      float K = float(k), t = t0;
      for (int i = 0; i < 3; i++) {
        vec3 C = bc(t, K);
        vec2 D = (bc(t+.01, K).xy-C.xy)*100.;
        t += clamp(dot(q-C.xy, D)/dot(D, D), -.3, .3);
      }
      vec3 C = bc(t, K);
      vec2 D = normalize(bc(t+.01, K).xy-C.xy), N = vec2(-D.y, D.x);
      float ra = .0098+.0022*sin(K*2.+1.)+.0013*sin(t*23.+K*5.)+.0009*sin(t*57.+K),
        u = dot(q-C.xy, N)/ra,
        cv = sm(1.+px/ra, 1.-px/ra, abs(u))*step(abs(dot(q-C.xy, D)), .02);
      if (cv > 0.) {
        float nz = sqrt(max(1.-u*u, 0.)), Z = C.z+nz*ra;
        float bk = .55+.75*vn(vec2(t*42.+K*9., u*2.2+K*5.), 0., 3).x*vn(vec2(t*13., u*5.+K*3.), 0., 3).y
            *1.7;
        float la = max(dot(vec3(N*u, nz), Ld), 0.), ao = sm(-.034, .022, Z+.265*sin(t)*.88);
        vec3 w = (wood*(.018+.52*la*bk)+c*pow(la, 5.)*.13*bk)*mix(.22, 1., ao)*mix(.30, 1.,
            sm(-.26, .12, C.z));
        if (Z > z) {
          co = mix(co, w, cv);
          z = mix(z, Z, step(.5, cv));
          mk = max(mk, cv);
        }
      }
      for (int j = -1; j <= 1; j++) {
        float ix = floor(t0/TAU*7.+.5)+float(j);
        vec3 h = h3(ivec3(int(mod(ix+70., 7.)), k, 71));
        float tt = (ix+(h.x-.5)*.85)/7.*TAU;
        vec3 T_ = bc(tt, K);
        vec2 O = normalize(T_.xy*vec2(1., 2.1));
        if (h.z > .70) O = -O;
        O = rot((h.y-.5)*2.5)*O;
        float le = .042+.066*fract(h.z*7.31),
          y = dot(q-T_.xy, O)/le,
          x = dot(q-T_.xy, vec2(-O.y, O.x))+.012*(h.x-.5)*y*y,
          w = .0074*pow(max(1.-y, 0.), .85)+.0003;
        float c2 = step(-.04, y)*sm(1., .93, y)*sm(w+px, w-px, abs(x)), Z = T_.z+.010+.012*y*(h.x-.3);
        if (c2 > 0. && Z > z-.004) {
          float v = clamp(x/w, -1., 1.);
          float la = max(dot(vec3(vec2(-O.y, O.x)*v, sqrt(1.-v*v)), Ld), 0.);
          vec3 wd = (wood*(.022+.50*la)+mix(e, c, y)*pow(la, 3.)*.20)*mix(.34, 1., sm(-.26, .12, T_.z));
          co = mix(co, wd, c2);
          mk = max(mk, c2);
          if (c2 > .5) z = Z;
        }
      }
    }
  }
  vec2 g = p-ce-vec2(-(uSun.x-uCx)*.10, -.035);
  float rg = abs(length(g*vec2(1., 2.0))-.265);
  vec3 bg = e*exp(-length((p-mix(ce, uSun.xy, .35)+vec2(0, .10))*vec2(1., 2.1))*3.)*.105*(1.
      -.72*exp(-rg*rg*700.))+b*exp(-r*1.8)*.10;
  float fd = clamp(dot(normalize(q*vec2(1., 1.6)+1e-4), normalize(Ld.xy+vec2(0, -.35)))*.5+.5, 0., 1.);
  fd = mix(.025+pow(fd, 2.6)*1.15*(.55+.75*vn(p*3.4, P4, 7).x), .42+.75*fd, uFlat);
  s = mix(bg*(1.-.35*mk), bg*.25+co*2.7*fd, mk*sm(.0, .25, fd))*L;
`,
  },
  // Nebula
  nebula: {
    pace: 1.1,
    sun: (x) => [x * 0.6, 0.2, 0],
    glsl: `
  vec3 w = vn(p*1.3, P3, 5);
  vec3 n = vn(p*2.1+w.xy*2.4, P4, 7), m = vn(p*4.4+n.xy*2., P5, 9);
  float en = exp(-length((p-vec2(uCx, .02))*vec2(.8, 1.2))*1.7);
  s = (b*2.6*pow(n.x, 2.2)*(.5+m.x)+e*pow(n.y, 3.4)*2.*m.y+c*pow(n.x*n.z*1.5, 4.)*1.4)*en*L;
`,
  },
  // Colour leaks at the edges
  leaks: {
    core: 0.4,
    sun: (x) => [x, 0.2, 0],
    glsl: `
  float n = vn(vec2(p.y*1.4, 1.), P4, 7).x;
  s = (e*exp(-pow((p.x-.95)/(.22+.24*n), 2.))*(.5+.5*S(P3))+c*exp(-pow((p.x-1.0)/(.10+.10*n), 2.))*.6
      +b*1.5*exp(-pow((p.x+.98)/(.42-.2*n), 2.))*(.7+.3*S(P5))+mix(e, b, .5)*exp(-pow((p.y+.62)/.22, 2.))
      *(.4+.4*S(P6+.3)))*L;
`,
  },
  // Molten seams
  seams: {
    core: 0.4,
    pace: 2.6,
    sun: (x) => [x * 0.5, -0.1, 0],
    glsl: `
  vec3 w = vn(p*1.5, P3, 7);
  float n = ridge(p*2.1+w.xy*2.4, P4, 9), m = ridge(p*4.6+w.yz*2.8, P5, 11);
  float h = .35+.9*vn(p*1.1+4., P6, 5).x;
  s = (c*pow(n, 16.)*1.+e*pow(n, 7.)*.54+e*pow(m, 12.)*.30+b*pow(n, 2.)*.28)*h*L;
`,
  },
  // River of light
  river: {
    sun: (x) => [x * 0.5, 0.16, 0],
    glsl: `
  // Look 2: the water ends where the light stands.
  float hz = uLook == 2 ? uSun.y+.01 : .17, z = .42/max(hz-p.y, .012);
  float x = (p.x-uSun.x*.6)*z-.95*sin(z*.75+.6)-.5*sin(z*.33);
  // Look 2: it flows towards us.
  float gl = uLook == 2 ? vr(vec2(x*2.6, -z*7.), P4, 37).x : vn(vec2(x*2.6, z*7.-0.), P4, 29).x;
  float be = step(p.y, hz)*exp(-x*x*2.1)*(.35+1.1*pow(gl, 2.))*exp(-z*.07);
  s = (mix(e, c, .45)*be*.75+c*exp(-length((p-vec2(uSun.x*.6, hz))*vec2(1., 2.4))*7.)*.7
      +e*exp(-abs(p.y-hz)*9.)*.24)*L;
`,
  },
  // A single star
  star: {
    sun: (x, a) => [x * 0.62, 0.2 + 0.1 * a, 0],
    glsl: `
  float tw = .85+.15*S(P5*11.);
  s =
      (c*exp(-r*30.)*1.8*tw+c*(exp(-abs(d.x)*190.)*exp(-abs(d.y)*(6.-2.*uLev))
      +exp(-abs(d.y)*190.)*exp(-abs(d.x)*9.))*.8*tw+e*exp(-r*3.6)*.34+b*exp(-r*1.4)*.22)*L;
`,
  },
  // A slow breath
  breath: {
    core: 0,
    sun: (x, a) => [x * 0.55, 0.06 * a, 0],
    glsl: `
  float R = .27+.055*S(P3*6.)+.10*uLev;
  s = (e*exp(-pow(r/R, 2.))*.42+c*exp(-pow(r/(R*.5), 2.))*.22+b*exp(-pow(r/(R*2.), 2.))*.4)*L;
`,
  },
  // Moon on the water
  moonpath: {
    sun: (x, a) => [x * 0.6, 0.2 + 0.1 * a, 0],
    glsl: `
  float hz = -.10, y = hz-p.y, Y = max(y, 0.);
  vec3 w = vn(p*vec2(1.3, 2.4)+3., P3, 5)-.5;
  float cl = vn(vec2(p.x*1.7, p.y*6.5)+w.xy*1.6, P2, 5).x*.62+vn(vec2(p.x*4.6, p.y*15.)+w.yz*2., P5, 7).y
      *.38,
    ve = uLook == 2 ? .60+.65*sm(.25, .75, cl) : .30+1.15*sm(.25, .75, cl);
  float R = length(d+w.xy*.006), mo = exp(-R*R*620.);
  vec3 sk = c*mo*.34*(uLook == 2 ? .85+.15*ve : ve)+c*exp(-r*11.)*.20*ve+e*exp(-r*3.4)*.25*(.35+.75*ve)
      +b*exp(-r*1.3)*.13*ve;
  float t = 1./(Y+.045), fa = sm(.004, .075, Y);
  vec2 u = vec2(p.x*t, t);
  float sw, am;
  // Look 2: the swell comes towards us, and only a little of it is in the glitter. The moon is steady, so its path is.
  if (uLook == 2) {
    sw = vr(vec2(u.x*.9, -u.y*1.1), P3, 13).x*.6+vr(vec2(u.x*2.1+3., -u.y*2.7), P4, 31).y*.4;
    am = .78+.25*sw;
  } else {
    sw = vn(vec2(u.x*.9, u.y*1.1), P3, 17).x*.6+vn(vec2(u.x*2.1+3., u.y*2.7), P4, 31).y*.4;
    am = .25+1.3*sw*sw*2.;
  }
  float g1 = pow(ridge(vec2(u.x*3.4, u.y*4.2)+sw*1.4, P4, 47), 9.),
    g2 = pow(ridge(vec2(u.x*8., u.y*8.6)+sw*2., P5, 71), 9.),
    g3 = pow(vn(vec2(u.x*21., u.y*17.), P6, 113).x, 5.);
  float gl = g1*(uLook == 2 ? .25 : .40)+g2*.75+g3*1.5;
  // Look 2: a long path of even glints, none of them so bright that it would shine like a lamp of its own.
  if (uLook == 2) gl = 1.6*gl/(1.+.75*gl);
  gl = mix(.16, gl, fa)*am;
  float wi = .050+.40*Y,
    pa = exp(-d.x*d.x/(wi*wi))+.10*exp(-abs(d.x)*1.6);
  vec3 se = (mix(e, c, .75)*gl*pa*.62+b*(.05+.16*sw*sw)*exp(-abs(d.x)*.9))*mix(.55, 1., fa)*(1.
      -(uLook == 2 ? .55*sm(.14, .42, Y) : .88*sm(.10, .38, Y+.10*(sw-.5))));
  float ms = exp(-abs(y+.004)*(y > 0. ? 24. : 13.))*(.55+.9*vn(vec2(p.x*2.2, y*9.), P5, 7).z);
  s = (mix(sk, se, sm(-.012, .014, y))*(1.-.55*ms)+e*ms*.17*(.35+exp(-abs(d.x)*1.9)))*L;
`,
  },
  // Bow in the clouds
  bow: {
    sun: (x) => [x * 0.5, -0.5, 0],
    glsl: `
  float R = length(p-vec2(uSun.x*.35, -.62)),
    u = (R-.80)/.050,
    f = (.45+.75*vn(p*1.6, P4, 7).x)*sm(-.55, -.05, p.y);
  s = ((e*exp(-pow(u-1.1, 2.)*1.6)+c*exp(-u*u*1.6)*.7+b*2.2*exp(-pow(u+1.1, 2.)*1.6))*.62*f
      +b*sm(.86, .4, R)*.35)*L;
`,
  },
  // Whirlwind
  whirl: {
    sun: (x, _a) => [x * 0.4, 0.05, 0],
    glsl: `
  vec2 u = rot(log(r+.04)*2.3+TAU*P3)*normalize(d);
  float n = vn(u*2.4+20., P4, 7).x*.55+vn(u*6.+40.+r*2., P5, 9).y*.45;
  s = (e*pow(n, 3.)*1.7*exp(-r*1.5)+c*pow(n, 7.)*3.*exp(-r*2.2)+c*exp(-r*16.)*.6+b*exp(-r*1.4)*.3)*L;
`,
  },
  // A winding path
  path: {
    sun: (x, _a) => [x * 0.5, -0.34, 0],
    glsl: `
  float hz = .13, z = .30/max(hz-p.y, .008), x0 = uSun.x;
  float x = (p.x-x0)*z-.80*(sin(z*.9-.55))*sm(.6, 2.2, z);
  float n = vn(vec2(p.x*z*4., z*9.), P6, 3).x;
  float way = sm(.40, .27, abs(x))*step(p.y, hz)*exp(-max(z-.62, 0.)*.62);
  vec2 q = d*vec2(1., 2.3);
  s = (mix(e, c, .4)*way*(.35+.75*n)*.72+e*exp(-dot(q, q)*15.)*.45*(.6+.6*n)+b*exp(-r*1.9)*.32)*L;
`,
  },
  // Light for the next step
  step: {
    sun: (x, _a) => [x * 0.5, -0.17, 0],
    glsl: `
  float hz = .12, z = .30/max(hz-p.y, .012), Z0 = .62;
  float X = d.x*z, D2 = X*X*1.3+(z-Z0)*(z-Z0)*.9, fl = .90+.22*(vn(vec2(5., 2.), P4, 89).x-.5);
  float cu = .30*sin((z-Z0)*.95),
    w = .30+.05*(vn(vec2(1., z*5.), 0., 3).x-.5),
    pa = sm(w+.16, w-.14, abs(X-cu));
  float st = dirt(p, hz), ro = .16*st;
  float ir = 1./pow(1.+D2*34., 1.6), ah = exp(-max(z-Z0, 0.)*1.15)*sm(.0, .5, z-Z0+.3)*step(p.y, hz);
  s = mix(e, c, .30*ir)*ir*mix(ro, st, pa)*.62*fl*step(p.y, hz)+e*ah*pa*st*.075*exp(-abs(X-cu)*1.5);
  vec2 q = d;
  q.x -= .006*S(P5*17.)*max(q.y+.02, 0.)*20.;
  float u = (q.y+.022)/.062,
    wd = u < .28 ? .0125*sqrt(max(1.-pow((u-.28)/.40, 2.), 0.)) : .0125*pow(max(1.-(u-.28)/(.72*fl), 0.),
        1.15);
  s += c*exp(-dot(q*vec2(2.3, 1.), q*vec2(2.3, 1.))*2600.)*.95*fl+(c*exp(-r*r*700.)*.20+e*exp(-r*11.)*.17
      +b*exp(-r*2.6)*.22)*fl;
  s *= L;
`,
  },
  // Anamorphic flare: crisp horizontal cinema streak with secondary lens ghosts
  anamorphic: {
    core: 0.45,
    sun: (x, a) => [x * 0.65, 0.08 + 0.14 * a, 0],
    glsl: `
  vec2 q = d;
  float sw = .014+.010*uLev+.004*S(P3);
  float core = exp(-abs(q.y)/sw)*exp(-abs(q.x)*1.10);
  float wide = exp(-abs(q.y)/(sw*2.4))*exp(-abs(q.x)*.65);
  float ghost = exp(-length((q-vec2(-.36*sign(uSun.x+.01), 0.))*vec2(4.5, 11.)))*.28
      +exp(-length((q-vec2(.28*sign(uSun.x+.01), 0.))*vec2(6., 14.)))*.22;
  float n = .78+.32*vn(vec2(q.x*3.5, q.y*8.+3.), P4, 7).x;
  vec3 hi = pal(.98), lo = pal(.38);
  float fr = exp(-abs(q.y-.016)/(sw*1.6))*exp(-abs(q.x)*1.05);
  float fr2 = exp(-abs(q.y+.016)/(sw*1.6))*exp(-abs(q.x)*1.05);
  s = (c*core*.72+e*wide*.28+hi*(fr*.22+ghost)+lo*fr2*.22+c*exp(-r*r*28.)*.38)*n*L;
`,
  },
  // Prismatic light leak: diagonal spectral dispersion with optional accent highlight
  prismleak: {
    sun: (x, a) => [x * 0.72, 0.24 + 0.18 * a, 0],
    glsl: `
  vec2 u = rot(.36+.14*S(P3))*d;
  vec3 w = vn(u*1.8+4., P4, 7)-.5;
  float x = u.x+w.x*.18;
  float r1 = exp(-pow((x+.10)/(.13+.05*uLev), 2.));
  float r2 = exp(-pow(x/(.16+.05*uLev), 2.));
  float r3 = exp(-pow((x-.10)/(.13+.05*uLev), 2.));
  float fade = exp(-abs(u.y)*1.20)*(.65+.55*vn(u*2.4+9., P5, 7).y);
  vec3 c1 = pal(.30), c2 = pal(.68), c3 = acc(pal(.96), .75);
  s = (c1*r1*.56+c2*r2*.62+c3*r3*.58)*fade*L;
`,
  },
  // Dual stage wash: two opposing concert washes sweeping softly through haze (second beam picks up accent)
  stagewash: {
    sun: (x, a) => [x * 0.55, 0.34 + 0.12 * a, 0],
    glsl: `
  vec2 L1 = vec2(-.82+.18*uSun.x, .58), L2 = vec2(.82+.18*uSun.x, .58);
  vec2 d1 = p-L1, d2 = p-L2;
  float a1 = atan(d1.y, d1.x), a2 = atan(d2.y, d2.x);
  float t1 = -.58+.16*S(P3), t2 = -PI+.58-.16*S(P4);
  float w = .24+.12*uLev;
  float b1 = exp(-pow((a1-t1)/w, 2.))*exp(-length(d1)*.85);
  float b2 = exp(-pow((a2-t2)/w, 2.))*exp(-length(d2)*.85);
  float haze = .55+.65*vn(p*2.1+vec2(0., P5*2.), P5, 7).x;
  vec3 beam2 = acc(mix(e, c, .55), .85);
  s = (e*b1*.68+beam2*b2*.66+mix(c, beam2, .45)*(b1*b2)*.55)*haze*L;
`,
  },
  // Silk caustics: smooth organic liquid-light ribbons drifting without sharp edges
  silkcaustics: {
    sun: (x, a) => [x * 0.5, 0.22 + 0.15 * a, 0],
    glsl: `
  vec3 w = vn(p*1.6+2., P3, 7)-.5;
  vec2 q = p*2.2+w.xy*1.15;
  float a = ridge(q, P4, 7), b_ = ridge(q*1.45+w.yz*.9+7., P5, 9);
  float rib = pow(a*.55+b_*.45, 3.2);
  float glow = .45+.75*exp(-r*1.5);
  s = (e*rib*.72+c*pow(rib, 2.2)*.65+b*a*.16)*glow*L;
`,
  },
};
