import { MORE_SHADES } from './library/shades.ts';

/** The shadows: how much light gets through at `p`, 1 all of it to 0 none (`program.ts` SHADE multiplies the picture by it). */
export type ShadeOption = {
  /** How much of the shadow a strong light takes away, 0 to 1 (absent: `SHADE_FADE`). */
  fade?: number;
  /** It uses library/shared.ts. */
  lib?: true;
  helpers?: string;
  glsl: string;
};

/** `ShadeOption.fade` when an option gives none. */
export const SHADE_FADE = 0.42;

export const SHADES: Record<string, ShadeOption> = {
  ...MORE_SHADES,
  // Drifting cloud
  cloud: {
    glsl: `
  vec3 w = vn(p*1.2+7., P5, 7);
  float n = vn(p*1.7+w.xy*1.5+30., P6, 7).x*.65+vn(p*3.9+w.yz*1.8, P5, 9).y*.35;
  return sm(.34, .68, n+.12*uLev);
`,
  },
  // Storm front
  storm: {
    glsl: `
  vec2 q = p*vec2(.8, 2.2);
  vec3 w = vn(q*1.4, P5, 7);
  float n = ridge(q*1.6+w.xy*1.9, P6, 7)*.6+.4*vn(q*4.+w.yz*2., P5, 9).y;
  return sm(.26, .84, n-.30*p.y);
`,
  },
  // Broken cloud
  puffs: {
    glsl: `
  vec3 w = vn(p*2.6, P5, 7)-.5;
  float n = vn(p*3.2+w.xy*1.4+11., P6, 7).x*.6+vn(p*7.+w.yz, P5, 9).x*.4;
  return .06+.94*sm(.36, .56, n);
`,
  },
  // Bands of mist
  mist: {
    glsl: `
  float y = p.y+.10*(vn(p*vec2(.9, 2.), P5, 5).x-.5);
  float n = vn(vec2(p.x*.7, y*6.5), P6, 7).x;
  return .10+.90*sm(.30, .72, n+.25*p.y);
`,
  },
  // Rising smoke
  smoke: {
    glsl: `
  vec3 w = vn(p*vec2(2.2, 1.1)+3., P5, 9)-.5;
  vec2 q = p+w.xy*.45;
  vec3 z = vn(q*vec2(4., 1.7), P6, 11);
  return .10+.90*sm(.02, .30, abs(z.x+z.y*.5-.75));
`,
  },
  // Falling rain
  rain: {
    glsl: `
  vec2 q = rot(.14)*p;
  float t = 1.;
  for (int k = 0; k < 3; k++) {
    float K = float(k), f = 26.+22.*K;
    int c = int(floor(q.x*f));
    vec3 h = h3(ivec3(c, k, 9));
    float y = fract(q.y*(.7+.5*h.x)+h.y+P5*float(14+int(h.z*9.)+k*6));
    t *= 1.-(.75-.18*K)*sm(.5, .15, abs(fract(q.x*f)-.5))*sm(.0, .05, y)*sm(.42, .06, y)*step(.42, h.z);
  }
  return t*(.55+.45*vn(p*1.5, P6, 7).x);
`,
  },
  // Folds of cloth
  folds: {
    fade: 0,
    helpers: `
float folds(vec2 p, float fr) {
  vec3 w = vn(vec2(p.x*1.3, p.y*.55)+3., P5, 7)-.5;
  float x = p.x+w.x*.32+.035*p.y*sin(p.x*5.),
    a = x*fr+w.y*5.+.7*S(P6),
    f = .5+.5*sin(a+.55*sin(a)),
    g = .5+.5*sin(x*fr*2.76+w.z*6.+a*.5);
  return (.035+.62*pow(f, 2.1)*(.55+.45*g)+.05*g)*(.72+.28*sm(-.6, .5, p.y));
}
`,
    glsl: `
  float c = folds(p, 17.), w = vn(vec2(p.x*1.3, p.y*.55)+3., P5, 7).x-.5;
  float sx = uCx+.02*sin(p.y*6.+w*3.),
    op = sm(.55, 1., uLev),
    re = mix(.62, -.75, op),
    wd = (.002+.075*op)*sm(re, re+.9, p.y);
  float se = op <= 0. ? 0. : sm(1., .25, abs(p.x-sx)/max(wd, .0005))*sm(re, re+.12, p.y);
  float li = op*exp(-abs(abs(p.x-sx)-wd)*26.)*sm(re, re+.3, p.y);
  return min(c+.9*li*c+se*(1.-c), 1.);
`,
  },
  // Tents
  tents: {
    glsl: `
  float t = 1.;
  for (int k = 0; k < 3; k++) {
    float K = float(k);
    float f = 1.5+.5*K;
    vec2 q = vec2((fract(p.x*f*.5+.37*K)-.5)*2./f, p.y+.52-.10*(2.-K));
    float h = .40/f*1.35;
    float d = max(abs(q.x)*1.15+q.y-h, -q.y-.6);
    t *= 1.-(.42+.12*K)*sm(SB, -SB, d)*(1.-.35*sm(.0, .02, q.x));
  }
  return t;
`,
  },
  // Raised wings
  wings: {
    fade: 0.12,
    helpers: `
float wing(vec2 q, float n0, float rch) {
  float br = S(P5), t = 1.;
  q.y -= .006*br;
  float th = atan(q.y, q.x)+.012*br, R = length(q);
  for (int j = 0; j < 3; j++) {
    float J = float(j), n = j == 0 ? n0 : j == 1 ? n0+4. : n0+8.;
    float a = th*n/1.5708+.5*J+.12*sin(R*3.+J);
    float u = fract(a)*2.-1.;
    float reach = (j == 0 ? 1. : j == 1 ? .72 : .47)*rch*(1.+.15*sin(clamp((th-.12)/1.2, 0., 1.)*PI)
        -.14*sm(1., 1.57, th));
    float tip = reach-(j == 0 ? .085 : .06)*pow(abs(u), 2.2)-.012*u;
    float so = j == 0 ? .034 : .030;
    t *= 1.-(1.-sm(-so, so, R-tip))*(j == 0 ? .80 : .46)*mix(.80, 1., sm(-1., .8, u)*sm(1.02, .8, u));
  }
  return max(t, .03);
}
`,
    glsl: `
  vec2 q = vec2(1.16-abs(p.x), p.y+.62);
  return wing(q, 15., 1.13);
`,
  },
  // Wings overhead
  shelter: {
    fade: 0.12,
    helpers: `
float wing(vec2 q, float n0, float rch) {
  float br = S(P5), t = 1.;
  q.y -= .006*br;
  float th = atan(q.y, q.x)+.012*br, R = length(q);
  for (int j = 0; j < 3; j++) {
    float J = float(j), n = j == 0 ? n0 : j == 1 ? n0+4. : n0+8.;
    float a = th*n/1.5708+.5*J+.12*sin(R*3.+J);
    float u = fract(a)*2.-1.;
    float reach = (j == 0 ? 1. : j == 1 ? .72 : .47)*rch*(1.+.15*sin(clamp((th-.12)/1.2, 0., 1.)*PI)
        -.14*sm(1., 1.57, th));
    float tip = reach-(j == 0 ? .085 : .06)*pow(abs(u), 2.2)-.012*u;
    float so = j == 0 ? .034 : .030;
    t *= 1.-(1.-sm(-so, so, R-tip))*(j == 0 ? .80 : .46)*mix(.80, 1., sm(-1., .8, u)*sm(1.02, .8, u));
  }
  return max(t, .03);
}
`,
    glsl: `
  vec2 q = vec2(1.14-abs(p.x), .62-p.y);
  return wing(q, 15., 1.10);
`,
  },
  // Window frame
  window: {
    glsl: `
  vec2 q = p-vec2(uCx*.4, 0.);
  q.x += q.y*(-.55*uSun.x);
  q /= 1.05;
  float s = .012+.03*(.5-p.y)*.5;
  float f = 1.-sm(-s*2., s*2., box(q, vec2(.42, .60)));
  float b = min(abs(q.x)-.019, min(abs(q.y-.16)-.019, abs(q.y+.42)-.012));
  return mix(.10, 1., f*sm(-s, s, b))*(.8+.3*vn(p*2.2+5., P5, 7).x);
`,
  },
  // Gothic window
  gothic: {
    glsl: `
  vec2 q = p-vec2(uCx*.4, -.02);
  q.x += q.y*(-.35*uSun.x);
  float s = .008+.014*(.5-p.y);
  float o_ = max(arch(q-vec2(0, .02), .30), -q.y-.62);
  vec2 k = vec2(abs(q.x)-.145, q.y+.06);
  float i = min(max(arch(k, .115), -q.y-.60), length(q-vec2(0, .27))-.085);
  i = max(i, -(abs(q.y+.30)-.008));
  return mix(.05, 1., sm(s, -s, max(o_+.012, i)))*(.75+.35*vn(p*2.2+5., P5, 7).x);
`,
  },
  // A row of arches
  arcade: {
    glsl: `
  vec2 q = vec2((fract(p.x*1.75+.5+uCx*.2)-.5)/1.75, p.y-.02);
  q.x += 0.;
  float s = .010;
  float d = arch(q, .205);
  float fl = max(-.34-p.y, 0.);
  float in_ = sm(s, -s, d)*step(-.34, p.y);
  vec2 k = vec2((fract((p.x+fl*uSun.x*1.4)*1.75/(1.+fl*.9)+.5+uCx*.2)-.5)/1.75, 0.);
  float sh = sm(.02+fl*.1, -.02-fl*.1, abs(k.x)-.20)*step(p.y, -.34)*.75*dirt(p, -.22);
  return .05+.95*max(in_, sh);
`,
  },
  // City on a hill
  city: {
    glsl: `
  float hy = -.30+.16*exp(-pow((p.x-uCx)/.42, 2.));
  float t = 1.;
  for (int k = 0; k < 2; k++) {
    float K = float(k), f = 17.+9.*K;
    float x = p.x*f+K*.4;
    vec3 h = h3(ivec3(int(floor(x)), k, 17));
    float cen = exp(-pow((p.x-uCx)/.34, 2.));
    float H = hy+(.03+.13*h.x*h.x+.04*K)*cen;
    float win = step(.80, h3(ivec3(int(floor(x*3.)), int(floor(p.y*70.)), k+40)).x)*step(p.y, H-.012)
        *step(hy, p.y)*cen;
    t *= mix(1., .10+.75*win*(k == 0 ? 1. : 0.), sm(.008, -.008, p.y-H));
  }
  return t*mix(1., .25, sm(.030, -.030, p.y-hy));
`,
  },
  // Palm fronds
  palms: {
    glsl: `
  float t = 1.;
  for (int i = 0; i < 6; i++) {
    float I = float(i), si = i < 3 ? -1. : 1.;
    vec2 q = vec2(p.x*si+1.02, p.y-.50+.16*mod(I, 3.));
    q = rot(.34+.36*mod(I, 3.)+.03*S(P5+I*.17))*q;
    q.x /= 1.04-.08*mod(I, 3.);
    q.y += .30*q.x*q.x;
    float u = q.x, le = .23*sqrt(max(sin(PI*clamp(u, 0., 1.)), 0.))*(1.-.3*u);
    float k = abs(fract(u*17.-abs(q.y)*9.)-.5);
    float d = max(abs(q.y)-le, (k-.36*(1.-abs(q.y)/(le+.001)))*.06);
    d = min(d, abs(q.y)-.006);
    t *= 1.-.74*sm(SB, -SB*.7, d)*step(0., u)*step(u, 1.);
  }
  return t;
`,
  },
  // A vine
  vine: {
    glsl: `
  float t = 1.;
  for (int k = 0; k < 2; k++) {
    float K = float(k);
    vec2 q = k == 0 ? p : vec2(p.x+.4, p.y-.02);
    float y0 = (k == 0 ? .33 : -.35)+.055*sin(q.x*4.2+K*2.+.4*S(P5));
    float d = abs(q.y-y0)-.008;
    float x = q.x*6.5+K*.5;
    float i = floor(x);
    vec3 h = h3(ivec3(int(i), k, 33));
    float si = mod(i, 2.) < 1. ? 1. : -1.;
    vec2 c = vec2((i+.5-K*.5)/6.5, (k == 0 ? .33 : -.35)+.055*sin((i+.5-K*.5)/6.5*4.2+K*2.+.4*S(P5))
        +si*.058);
    vec2 v = rot(si*(.5+.5*h.x)+.10*S(P6+h.y))*(q-c);
    float a = atan(v.x, v.y*si);
    float lf = length(v)-.052*(1.+.28*cos(a*3.)+.10*cos(a*9.));
    d = min(d, lf);
    vec2 g = q-c-vec2(.02, -si*.115-.02);
    if (h.z > .62) {
      for (int m = 0; m < 6; m++) {
        float M = float(m);
        vec2 b = vec2((mod(M, 3.)-1.)*.019*(M < 3. ? 1. : .5), -.020*floor(M/3.)-.0);
        d = min(d, length(g-b)-.0125);
      }
    }
    t *= 1.-.88*sm(SB*.8, -SB*.6, d);
  }
  return t;
`,
  },
  // Reeds
  reeds: {
    glsl: `
  float t = 1.;
  for (int i = 0; i < 18; i++) {
    vec3 h = h3(ivec3(i, 4, 41));
    float x0 = -1.+2.*(float(i)+h.x)/18., H = .30+.50*h.y, y = (p.y+.55)/H;
    float x = x0+(.05+.10*h.z)*(h.x-.4)*y*y*2.+.018*S(P5*3.+h.z)*y*y;
    float w = .010*(1.-.65*y)+.012*sm(.72, .76, y)*sm(.99, .95, y);
    t *= 1.-(.55+.35*h.z)*sm(w+SB*.8, w-SB*.8, abs(p.x-x))*step(y, 1.);
  }
  return t;
`,
  },
  // Standing wheat
  wheat: {
    glsl: `
  float t = 1.;
  for (int i = 0; i < 22; i++) {
    vec3 h = h3(ivec3(i, 6, 43));
    float x0 = -1.+2.*(float(i)+h.x)/22., H = .42+.30*h.y, y = (p.y+.55)/H;
    float be = (.07*(h.x-.3)+.025*S(P5*2.+x0*.5))*y*y;
    float x = p.x-x0-be;
    float he = sm(.70, .74, y)*sm(1., .90, y);
    float k = abs(fract((y-.7)*22.-abs(x)*26.)-.5);
    float d = min(abs(x)-.0035, mix(9., abs(x)-.022*sin(PI*clamp((y-.70)/.31, 0., 1.))+.006*k,
        step(.001, he)));
    t *= 1.-(.60+.32*h.z)*sm(SB*.8, -SB*.7, d)*step(y, 1.);
  }
  return t;
`,
  },
  // Lilies
  lilies: {
    glsl: `
  float t = 1.;
  for (int i = 0; i < 9; i++) {
    vec3 h = h3(ivec3(i, 8, 47));
    float x0 = -.95+1.9*(float(i)+.5+.6*(h.x-.5))/9., H = .30+.32*h.y;
    float be = .06*(h.z-.5)+.012*S(P5*2.+h.z);
    float y = (p.y+.55)/H;
    float d = abs(p.x-x0-be*y*y)-.004;
    if (y > 1.) d = 9.;
    vec2 q = (p-vec2(x0+be, -.55+H))/(.075+.03*h.z);
    q = rot(-(h.z-.5)*1.1)*q;
    float u = clamp(q.y, 0., 1.);
    float w = .10+.62*pow(u, 1.8);
    float to = 1.-.22*abs(sin(q.x*4.6));
    d = min(d, max(abs(q.x)-w, max(-q.y, q.y-to))*.08);
    t *= 1.-(.62+.3*h.x)*sm(SB*.8, -SB*.8, d);
  }
  return t;
`,
  },
  // Rolling hills
  hills: {
    glsl: `
  float t = 1.;
  for (int k = 0; k < 4; k++) {
    float K = float(k);
    float h = -.12-.105*K+.16*(vn(vec2(p.x*(1.1+.35*K)+K*9., K), .0, 3).x-.5);
    t *= 1.-.50*sm(.012+.010*K, -.014, p.y-h);
  }
  return t;
`,
  },
  // Mountains
  peaks: {
    glsl: `
  float t = 1.;
  for (int k = 0; k < 4; k++) {
    float K = float(k), f = 1.5+.6*K;
    float n = 1.-abs(2.*vn(vec2(p.x*f+K*7., 3.), .0, 3).x-1.), m = vn(vec2(p.x*f*5.+K*7., 5.), .0, 3).x;
    float h = -.20-.115*K+.36*(n-.35)*(1.-.16*K)+.045*(m-.5);
    t *= 1.-(.46+.10*K)*sm(.016, -.014, p.y-h);
  }
  return t;
`,
  },
  // Walls of water
  canyon: {
    fade: 0.5,
    glsl: `
  float y = sm(.55, -.55, p.y);
  float w = vn(vec2(p.y*2.4, p.x < uCx*.3 ? 1. : 6.), P5, 7).x-.5;
  float g = .10+.12*uLev+.26*y*y+.10*w;
  float x = abs(p.x-uCx*.3);
  vec3 n = vn(vec2(x*7.-p.y*1.2, p.y*2.6)+w, P6, 19);
  float wall = .06+.34*pow(n.x, 2.)*exp(-(x-g)*2.2)+.35*exp(-abs(x-g-.01)*34.);
  return mix(clamp(wall, 0., 1.), 1., sm(g+.02, g-.03, x));
`,
  },
  // Rolling waves
  waves: {
    glsl: `
  float t = 1.;
  for (int k = 0; k < 6; k++) {
    float K = float(k);
    float h = .02-.10*K+(.012+.007*K)*sin(p.x*(11.-1.2*K)+TAU*P5*float(3+k)+K*2.)
        +(.010+.006*K)*sin(p.x*(5.-.4*K)-TAU*P6*float(2+k)+K);
    float u = p.y-h;
    t *= 1.-.46*sm(.006, -.010, u)*(1.-.55*exp(-max(-u, 0.)*26.));
  }
  return t;
`,
  },
  // Ripples
  ripple: {
    glsl: `
  vec2 q = (p-vec2(uCx, -.22))*vec2(1., 2.6);
  float r = length(q);
  return 1.-.80*pow(.5+.5*sin(r*34.-TAU*P5*9.), 2.)*exp(-r*1.3);
`,
  },
  // Into the deep
  deep: {
    glsl: `
  float n = vn(vec2(p.x*5.-uSun.x*p.y*2., 2.), P5, 9).x;
  return clamp(sm(-.75, .55, p.y+.25*(n-.5)), .03, 1.)*(.5+.6*n);
`,
  },
  // The mouth of a cave
  cave: {
    fade: 0,
    glsl: `
  vec2 q = p-vec2(uCx*.6, -.03);
  float a = atan(q.y, q.x);
  float n = vn(vec2(cos(a), sin(a))*1.5+4., .0, 3).x*.4+vn(vec2(cos(a), sin(a))*7.+4., .0, 3).x*.10;
  float R = .27+.10*n;
  float m = sm(.012, -.012, length(q*vec2(.92, 1.05))-R);
  vec2 k = q-vec2(-.20-.42*uLev, -.03);
  float st = length(k)-.315-.004*sin(atan(k.y, k.x)*9.);
  m *= sm(-.010, .014, st);
  float gr = max(-.24-p.y, 0.);
  m = max(m, sm(.10, -.10, abs(q.x+gr*uSun.x)-.17-gr*.9)*step(p.y, -.24)*.65*dirt(p, -.12)*exp(-gr*3.)
      *(.35+.65*uLev));
  return .025+.05*vn(p*6., .0, 3).x+.93*m+.16*exp(-abs(st)*30.)*sm(-.30, .32, k.x+k.y*.4);
`,
  },
};
