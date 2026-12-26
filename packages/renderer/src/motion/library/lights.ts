import type { LightOption } from '../lights.ts';

const PLUME = `
// Soft strokes that leave a root at 0,0 and bend on their way: a0 to a1 the angles they fan over, l their length, n how many.
float plume(vec2 q, float a0, float a1, float l, float n, float bend, float seed) {
  float R = length(q)+1e-4;
  float a = atan(q.y, q.x)+bend*R*R;
  float u = (a-a0)/(a1-a0);
  float sway = .5*(vn(vec2(u*2.+seed, R*1.4), P5, 5).x-.5);
  float k = u*n+sway;
  float i = floor(k), f = fract(k)-.5;
  float len = l*(.62+.38*sm(1.05, .25, abs(u-.55)*1.6))*(.86+.28*hsh(i+seed, 7.));
  float fold = pow(.5+.5*cos(6.2832*f), 1.4);
  float along = sm(.02, .34, R)*exp(-pow(R/len, 3.)*1.5);
  return fold*along*sm(-.16, .16, u)*sm(1.16, .84, u);
}
`;

/** The rest of the lights (`LIGHTS`), by the catalogue's families. */
export const MORE_LIGHTS: Record<string, LightOption> = {
  // ---- Glows

  // A glow low down
  lowglow: {
    core: 0,
    sun: (x) => [x * 0.5, -0.56, 0],
    lib: true,
    glsl: `
  float n = .6+.8*vn(p*1.8, P5, 7).x;
  s = (c*exp(-r*r*15.)*.22+e*exp(-length(d*vec2(.8, 1.2))*2.6)*.52*n+b*exp(-length(d*vec2(.45, 1.5))*2.)
      *.30)*L;
`,
  },
  // Light round the edge
  edge: {
    sun: () => [0, 0, 0],
    lib: true,
    glsl: `
  float k = length(p*vec2(.64, 1.12))+.16*(fb(p*1.6, P5)-.5);
  s = (e*pow(sm(.24, .72, k), 2.2)*.62+c*pow(sm(.46, .80, k), 3.)*.30+b*sm(.2, .7, k)*.10)*L;
`,
  },
  // A glow from each side
  twoglow: {
    sun: (x) => [-0.75, 0.05 + 0.2 * x, 0],
    lib: true,
    glsl: `
  vec2 u = p-vec2(.80, -.08-.2*uSun.y);
  float a = exp(-r*3.), k = exp(-length(u)*3.2);
  s = (e*a*.52+c*exp(-r*r*26.)*.18+pal(.36)*k*1.1+b*k*.30)*L*(.7+.6*vn(p*1.7, P5, 7).x);
`,
  },
  // Light coming down like mist
  topwash: {
    sun: (x) => [x * 0.5, 0.55, 0],
    lib: true,
    glsl: `
  float n = fb(vec2(p.x*1.5, p.y*2.4)+vec2(0, 0), P5);
  float y = .55-p.y+.34*(n-.5);
  s = (e*exp(-y*3.6)*.55+c*exp(-y*9.)*.26+b*exp(-y*1.9)*.13)*L*(.55+.55*exp(-abs(d.x)*1.1));
`,
  },
  // Light from one side
  sidewash: {
    sun: (x) => [x < 0 ? -1 : 1, 0.1, 0],
    lib: true,
    glsl: `
  float si = sign(uSun.x);
  float x = 1.-si*p.x+.30*(fb(p*1.5, P5)-.5);
  s = (e*exp(-x*2.3)*.62+c*exp(-x*5.5)*.30+b*exp(-x*1.2)*.12)*L;
`,
  },
  // Patches of light
  mottle: {
    core: 0.3,
    pace: 1,
    sun: () => [0, 0.1, 0],
    lib: true,
    glsl: `
  float n = fb(p*1.7+3., P5), m = vn(p*1.1+9., P6, 5).x;
  s = (e*pow(sm(.46, .80, n), 1.6)*.62+c*pow(sm(.60, .86, n), 2.)*.34+b*sm(.4, .8, m)*.10)*L;
`,
  },
  // A wide halo
  ringglow: {
    sun: (x) => [x * 0.4, 0.04, 0],
    lib: true,
    glsl: `
  float k = r-.30-.03*uLev+.02*(vn(p*3., P5, 7).x-.5);
  float n = .35+1.1*vn(normalize(d)*1.6+5., P6, 7).x;
  s = (c*exp(-abs(k)*44.)*.20+e*exp(-abs(k)*10.)*.30+b*exp(-max(k, 0.)*3.4)*step(0., k)*.13)*n*L;
`,
  },
  // The bright side of a great sphere
  limbside: {
    sun: (x) => [x < 0 ? -0.3 : 0.3, 0.05, 0],
    lib: true,
    glsl: `
  float si = sign(uSun.x);
  vec2 u = p-vec2(-si*1.05, -.06);
  float h = length(u)-1.32;
  float al = exp(-pow((p.y-.06)/(.26+.22*uLev), 2.));
  s = (c*exp(-max(h, 0.)*42.)*sm(-.010, .003, h)*(.04+al)*1.2+e*exp(-max(h, 0.)*7.)*sm(-.02, .02, h)*al
      *.34+b*exp(-max(-h, 0.)*9.)*step(h, 0.)*al*.12)*L;
`,
  },
  // Rings of light spreading out
  spreading: {
    sun: (x) => [x * 0.5, 0.05, 0],
    lib: true,
    glsl: `
  float s_ = 0.;
  for (int i = 0; i < 4; i++) {
    float z = fract(P5+float(i)/4.);
    float k = r-z*1.05;
    s_ += exp(-abs(k)*(26.-14.*z))*pow(1.-z, 1.4)*sm(.0, .12, z);
  }
  s = (mix(e, c, s_*.6)*s_*.26+c*exp(-r*r*70.)*.16+e*exp(-r*4.)*.16)*L;
`,
  },
  // Layers of evening colour
  layers: {
    sun: (x) => [x * 0.5, -0.2, 0],
    lib: true,
    glsl: `
  s = vec3(0);
  for (int i = 0; i < 6; i++) {
    float I = float(i);
    float y = -.42+.155*I+.035*sin(p.x*(1.3+.3*I)+TAU*(P5+I*.21));
    float u = p.y-y;
    s += pal(.42+.11*(5.-I))*exp(-max(u, 0.)*11.)*sm(-.05, .03, u)*(.26-.035*I);
  }
  s *= L*(.45+.75*exp(-abs(d.x)*1.2));
`,
  },
  // A light behind the clouds
  heartglow: {
    core: 0.4,
    sun: (x) => [x * 0.4, 0.14, 0],
    lib: true,
    glsl: `
  float n = fb(p*vec2(2., 3.2), P5), m = fb(p*vec2(4., 6.)+n*2., P6);
  float k = exp(-r*2.7);
  s = (e*k*pow(sm(.24, .84, n), 1.4)*.95+c*exp(-r*5.5)*pow(sm(.34, .88, m), 1.6)*.70+b*k*.10)*L;
`,
  },

  // ---- Beams

  // A single spotlight
  spot: {
    sun: (x) => [x * 0.7, 0.8, 0],
    glsl: `
  float a = abs(atan(d.x+.06*uSun.x, -d.y));
  vec2 q = (p-vec2(uSun.x*.92, -.36))*vec2(1., 3.2);
  float n = vn(p*vec2(4., 2.), P4, 9).x;
  s = (e*sm(.30, .06, a)*exp(-r*.85)*(.55+.6*n)*.62+mix(e, c, .5)*exp(-dot(q, q)*8.)*.75*dirt(p, -.10))*L;
`,
  },
  // A door ajar
  gap: {
    sun: (x) => [x * 0.5, 0, 0],
    glsl: `
  float w = .006+.030*uLev, x = abs(p.x-uCx);
  float fl = max(-.30-p.y, 0.);
  float sp = sm(w+fl*.9+.012+fl*.10, w+fl*.9-.012, x);
  s = (c*sm(w+.004, w-.004, x)*sm(-.31, -.29, p.y)*1.3+c*sp*step(p.y, -.30)*.5*exp(-fl*4.)
      +e*exp(-x*(8.-3.*uLev))*.42+b*exp(-x*2.6)*.35)*L;
`,
  },
  // Curtains of light
  curtain: {
    sun: (x) => [x * 0.5, 0.5, 0],
    glsl: `
  for (int k = 0; k < 4; k++) {
    float K = float(k);
    float x = -.75+.5*K+.12*S(P3+K*.27)+.05*sin(p.y*3.+K+TAU*P4);
    float u = p.x-x;
    s += mix(e, c, K/4.)*exp(-pow(u/(.05+.07*sm(.5, -.5, p.y)), 2.))*(.35
        +.5*vn(vec2(u*20., p.y*2.+K*7.), P5, 11).x)*.62*L*sm(-.75, .3, p.y);
  }
  s += b*.28*L;
`,
  },
  // Rays from below
  fanup: {
    sun: (x) => [x * 0.5, -0.62, 0],
    lib: true,
    glsl: `
  float n = pow(rays(d, 2.4), 1.3);
  s = (e*n*exp(-r*1.5)*.70+c*n*exp(-r*3.4)*.36+b*exp(-r*2.2)*.22)*L;
`,
  },
  // One narrow beam
  onebeam: {
    sun: (x) => [x * 0.7 + 0.02, 0.62, 0],
    lib: true,
    glsl: `
  float k = cone(d, .030, .055);
  float n = .55+.9*vr(vec2(p.x*7., p.y*2.2), P5, 10).x;
  s = (c*k*.62*n+e*cone(d, .10, .16)*.20+c*exp(-pow(d.x/.17, 2.)-pow((p.y+.50)/.045, 2.))*.34)*L*(.6
      +.5*exp(d.y*1.1));
`,
  },
  // Three beams
  threebeams: {
    sun: (x) => [x * 0.5, 0.64, 0],
    lib: true,
    glsl: `
  s = vec3(0);
  for (int i = 0; i < 3; i++) {
    float I = float(i)-1.;
    vec2 v = rot(-I*.30+.02*S(P5+I*.3))*(d-vec2(I*.10, 0.));
    float k = cone(v, .034, .085);
    s += (mix(e, c, .6)*k*.50+e*cone(v, .09, .2)*.09)*(.6+.8*vr(vec2(p.x*6.+I*4., p.y*2.), P6, 10).x);
  }
  s *= L*exp(d.y*.55);
`,
  },
  // Beams moving slowly across
  search: {
    sun: () => [0, -0.62, 0],
    lib: true,
    glsl: `
  s = vec3(0);
  for (int i = 0; i < 4; i++) {
    float I = float(i);
    vec2 o_ = vec2(-.60+.40*I, -.62);
    vec2 v = rot(.55*S(P5+I*.27))*(p-o_);
    v.y = -v.y;
    float k = cone(v, .022, .075);
    s += mix(e, c, .3+.2*I)*k*.34;
  }
  s *= L*(.65+.6*vn(p*2.6, P6, 9).x);
`,
  },
  // Beams from both corners
  corners: {
    sun: () => [0, 0.6, 0],
    lib: true,
    glsl: `
  s = vec3(0);
  for (int i = 0; i < 2; i++) {
    float m = i == 0 ? -1. : 1.;
    vec2 v = p-vec2(.95*m, .58);
    float a = atan(v.x*m*-1., -v.y);
    float q = length(v);
    float n = pow(vn(vec2(a*7.+float(i)*9., 2.), P5, sl(9)).x, 1.6);
    float w = exp(-pow((a-.95)/.42, 2.));
    vec3 bc = uLook == 2 && i == 1 ? acc(mix(e, c, .3), .80) : mix(e, c, .3);
    s += (bc*n*w*.80+b*w*.10)*exp(-q*1.25);
  }
  s *= L;
`,
  },
  // Through a row of high windows
  highrow: {
    sun: (x) => [x < 0 ? -0.6 : 0.6, 0.62, 0],
    lib: true,
    glsl: `
  float si = sign(uSun.x);
  vec2 u = rot(-.62*si)*p;
  float X = u.x*4.2+.5;
  float i = floor(X);
  float k = exp(-pow((fract(X)-.5)/.20, 2.));
  float n = vr(vec2(u.x*5., u.y*1.6), P5, 8).x;
  s = (mix(e, c, .45)*k*(uLook == 2 ? .62+.36*n : .35+.85*n)*.40+b*.05)*exp(-(.62-p.y)*1.25)*L*(.55+.65*hsh(i, 41.))*sm(1.25, .55,
      abs(p.x-si*.25));
`,
  },
  // A flat sheet of light
  sheet: {
    sun: (x) => [x * 0.7, 0.16, 0],
    lib: true,
    glsl: `
  float y = uSun.y-p.y;
  float z = .13/max(abs(y), .004);
  vec2 g = vec2((p.x-uSun.x)*z*2., z*2.);
  float n = fb(g, P5);
  float w = exp(-abs(y)*3.4);
  s = (mix(e, c, n)*pow(sm(.30, .74, n), 1.5)*w*.62*sm(.0, .05, abs(y))
      +c*exp(-abs(y)*70.)*exp(-abs(d.x)*1.5)*.34)*L*(y > 0. ? 1. : .55);
`,
  },
  // Fine threads of light coming down
  finefall: {
    core: 0.4,
    sun: (x) => [x * 0.6, 0.6, 0],
    lib: true,
    glsl: `
  s = vec3(0);
  for (int k = 0; k < 3; k++) {
    float K = float(k), f = 16.+13.*K;
    float X = p.x*f+K*3.;
    vec3 h = h3(ivec3(int(floor(X)), k, 201));
    float w = exp(-pow((fract(X)-.5)/.13, 2.));
    float y = fract(p.y*.55+h.x+P5*float(4+k));
    float g = pow(y, 2.5)*sm(1., .93, y);
    s += mix(e, c, h.y)*w*g*step(.35, h.z)*(.42-.08*K);
  }
  s *= L*(.25+1.1*exp(-abs(d.x)*1.6))*(.6+.6*p.y);
  s += e*exp(-r*2.6)*.18*L;
`,
  },
  // A lighthouse turning
  lighthouse: {
    sun: (x) => [x * 0.5, 0.1, 0],
    lib: true,
    glsl: `
  float a = atan(d.y*2.6, d.x);
  float t = TAU*P5;
  float k = pow(.5+.5*cos(a-t), 34.), q = pow(.5-.5*cos(a-t), 34.);
  float n = .6+.8*vn(p*2.4, P6, 9).x;
  s = ((c*k+e*q*.7)*exp(-r*1.15)*.60*n+c*exp(-r*r*900.)*.6+e*exp(-r*6.)*.24)*L;
`,
  },
  // Broad rays turning
  pinwheel: {
    sun: (x) => [x * 0.4, 0.06, 0],
    lib: true,
    glsl: `
  float a = atan(d.y, d.x);
  float n = .5+.5*sin(a*9.+TAU*P5*1.), m = .5+.5*sin(a*5.-TAU*P6*1.+1.);
  s = (mix(e, c, n*m)*pow(n*.6+m*.5, 3.)*exp(-r*2.)*.62*sm(.0, .10, r)+c*exp(-r*r*80.)*.20)*L;
`,
  },
  // A row of lamps above
  stagerow: {
    sun: () => [0, 0.6, 0],
    lib: true,
    glsl: `
  s = vec3(0);
  for (int i = 0; i < 7; i++) {
    float I = float(i)-3.;
    vec2 v = rot(-.05*I+.03*S(P5+I*.17))*(p-vec2(I*.29, .58));
    float g = .45+.75*pow(.5+.5*S(P6*2.+I*.21), 2.);
    float k = cone(v, .028, .16);
    s += (mix(e, c, .4)*k*.36+c*exp(-dot(v, v)*900.)*.5+e*exp(-length(v)*13.)*.14)*g;
  }
  s *= L*(.6+.7*vn(p*2.4, P5, 9).x);
`,
  },
  // A row of lamps on the floor
  floorrow: {
    sun: () => [0, -0.6, 0],
    lib: true,
    glsl: `
  s = vec3(0);
  for (int i = 0; i < 9; i++) {
    float I = float(i)-4.;
    vec2 v = p-vec2(I*.225, -.56);
    v.y = -v.y;
    float g = pow(.5+.5*S(P5*2.+I*.13), 2.);
    g = uLook == 2 ? .72+.38*g : .35+.85*g;
    s += (mix(e, c, .35)*cone(v, .026, .030)*.40*exp(v.y*1.7)+c*exp(-dot(v, v)*600.)*.42)*g;
  }
  s *= L;
`,
  },
  // Light through a gap in the roof
  through: {
    sun: (x) => [x * 0.6, 0.56, 0],
    lib: true,
    glsl: `
  float si = uSun.x < 0. ? -1. : 1.;
  vec2 v = rot(.46*si)*d;
  float k = exp(-pow(abs(v.x)/(.052+.05*max(-v.y, 0.)), 4.))*sm(.02, -.03, v.y);
  float n = vr(vec2(v.x*9., v.y*2.6), P5, 10).x*.7+vn(p*8., P6, 9).y*.4;
  s = (mix(e, c, .5)*k*(.28+.7*n)*.50*exp(v.y*.75)+e*exp(-r*5.)*.26)*L;
`,
  },

  // ---- Sky

  // The Milky Way
  milky: {
    sun: () => [0.1, 0.1, 0],
    lib: true,
    glsl: `
  vec2 q = rot(-.72)*p;
  float n = fb(q*vec2(2.2, 4.4), P5), dk = fb(q*vec2(3.2, 7.)+8., P6);
  float w = exp(-pow(q.y/(.15+.06*n), 2.));
  vec3 h = h3(ivec3(ivec2(floor(p*150.)), 203));
  float st = step(.985-.03*w, h.x)*exp(-pow(length(fract(p*150.)-.5)*2.6, 2.))*h.y;
  s = (mix(b, e, n)*w*(.14+.70*pow(n, 2.))*(1.-.85*sm(.5, .68, dk)*w)*.75+c*w*pow(n, 4.)*.55+c*st*.75)*L;
`,
  },
  // Clouds lit from beneath
  underlit: {
    core: 0.4,
    sun: (x) => [x * 0.6, -0.44, 0],
    lib: true,
    glsl: `
  float n = fb(vec2(p.x*1.5, p.y*4.5), P5), m = fb(vec2(p.x*1.5, (p.y-.055)*4.5), P5);
  float ed = clamp((n-m)*3.2+.15, 0., 1.);
  float g = exp(-abs(d.x)*1.1)*exp(-(p.y+.44)*1.5);
  s = (c*ed*ed*g*.62+e*ed*g*.52+b*n*g*.14+c*exp(-abs(d.y)*24.)*exp(-abs(d.x)*2.4)*.30)*L;
`,
  },
  // A cloud with a bright edge
  silver: {
    sun: (x) => [x * 0.4 + 0.1, 0.16, 0],
    lib: true,
    glsl: `
  vec2 q = p-vec2(uSun.x-.04, .04);
  float n = fb(p*3., P5)*.24+vn(p*8., P6, 7).x*.06;
  float k = length(q*vec2(.75, 1.25))-.17-n+.10;
  float ed = exp(-abs(k)*34.), ha = exp(-max(k, 0.)*4.2)*step(0., k);
  float ry = rays(d, 2.4);
  s = (c*ed*exp(-r*2.7)*.62+e*ha*exp(-r*1.6)*(.20+.75*ry)*.62)*sm(-.05, .01, k)*L;
`,
  },
  // A column of light above the sun
  sunpillar: {
    sun: (x) => [x * 0.6, -0.22, 0],
    lib: true,
    glsl: `
  float u = p.y+.24;
  float k = exp(-abs(d.x)*(24.-8.*uLev))*exp(-max(u, 0.)*2.1)*step(0., u);
  s = (c*k*.58+e*exp(-abs(d.x)*7.)*exp(-max(u, 0.)*2.8)*sm(-.02, .02, u)*.34+c*exp(-r*r*340.)*.5
      +e*exp(-abs(u)*12.)*exp(-abs(d.x)*2.)*.40+b*exp(-max(u, 0.)*2.4)*sm(-.02, .02, u)*.12)*L;
`,
  },
  // Sun with a ring round it
  sundogs: {
    sun: (x) => [x * 0.4, -0.02, 0],
    lib: true,
    glsl: `
  float k = r-.33;
  float sd = exp(-pow((abs(d.x)-.345)*24., 2.)-pow(d.y*19., 2.));
  float ar = exp(-abs(k)*30.)*(.45+.55*sm(-.1, .33, abs(d.y)));
  s = (c*exp(-r*r*170.)*.46+e*exp(-r*5.)*.30+e*ar*.24+(c*.7+e*.5)*sd*.40
      +e*exp(-abs(d.y)*60.)*exp(-abs(d.x)*2.)*.12+b*exp(-max(k, 0.)*4.)*step(0., k)*.10)*L*(.75
      +.4*vn(p*2.5, P5, 7).x);
`,
  },
  // A crescent moon
  crescentm: {
    sun: (x) => [x * 0.55, 0.18, 0],
    lib: true,
    glsl: `
  float k = length(d)-.090, q = length(d-vec2(.036, .020))-.080;
  float m = sm(.004, -.004, k)*sm(-.006, .010, q);
  s = (c*m*.95+pal(.35)*sm(.004, -.004, k)*.10+e*exp(-max(k, 0.)*7.)*.20
      +b*exp(-r*2.2)*.22*(.4+fb(p*2., P5)))*L;
`,
  },
  // A full moon in mist
  fullmoon: {
    sun: (x) => [x * 0.55, 0.14, 0],
    lib: true,
    glsl: `
  float k = r-.115;
  float cr = .72+.5*(fb(d*13.+4., 0.)-.3);
  float n = fb(vec2(p.x*1.6, p.y*5.), P5);
  float mi = sm(.36, .62, n)*.7;
  s = (mix(e, c, .75)*sm(.005, -.005, k)*cr*.60*(1.-.75*mi)+c*exp(-max(k, 0.)*13.)*step(0., k)*.16
      +e*exp(-r*3.)*(.14+.42*mi))*L;
`,
  },
  // A comet
  comet: {
    sun: (x) => [x * 0.45 - 0.24, -0.08, 0],
    lib: true,
    glsl: `
  vec2 v = rot(-.52)*d;
  float y = max(v.x, 0.);
  float w = .010+.13*y;
  float n = .55+.9*vn(vec2(y*4., v.y/w*1.8), P5, 9).x;
  float t = exp(-pow(v.y/w, 2.))*exp(-y*2.4)*step(0., v.x);
  vec2 u = rot(.16)*v;
  float t2 = exp(-pow(u.y/(.006+.035*y), 2.))*exp(-y*2.)*step(0., u.x);
  s = (c*exp(-r*r*3200.)*.9+c*exp(-r*20.)*.32+e*t*n*.46+b*t2*.42)*L;
`,
  },
  // Seven stars close together
  cluster: {
    sun: (x) => [x * 0.4, 0.12, 0],
    lib: true,
    helpers: `
vec2 n_(vec2 p) {
  return vn(p*2., P5, 5).xy*1.6;
}
`,
    glsl: `
  s = vec3(0);
  vec2 q = d*1.0;
  vec2 P[7] = vec2[7](vec2(0, 0), vec2(.11, .035), vec2(.20, -.025), vec2(.09, -.085), vec2(-.055, -.11),
      vec2(-.115, .02), vec2(.025, .13));
  for (int i = 0; i < 7; i++) {
    vec2 v = q-P[i]*1.15;
    float k = length(v), z = .55+.45*hsh(float(i), 43.);
    float t = .8+.2*S(P5*(5.+float(i))+z);
    s += (c*exp(-k*k*5200./z)*.85+c*exp(-abs(v.x*v.y)*30000.)*exp(-k*26.)*.24+e*exp(-k*13.)*.17)*z*t;
  }
  float n = fb(p*vec2(3., 4.4)+n_(p), P6);
  s += b*exp(-r*3.4)*pow(n, 1.6)*.75;
  s *= L;
`,
  },
  // Northern lights overhead
  overhead: {
    core: 0.4,
    sun: (x) => [x * 0.35, 0.14, 0],
    lib: true,
    glsl: `
  float a = atan(d.y, d.x);
  vec2 u = vec2(cos(a), sin(a));
  float n = vn(u*2.3+4., P5, 7).x*.6+vn(u*7.+9., P6, 9).y*.4;
  float R = .16+.30*vn(u*1.4+2., P6, 5).x;
  float k = r-R;
  float cu = exp(-max(k, 0.)*4.2)*pow(sm(-.17, .05, k), 1.6);
  s = (mix(c, e, sm(0., .25, k))*cu*pow(sm(.22, .86, n), 1.4)*.62+b*exp(-r*2.4)*.16)*L;
`,
  },
  // Light inside a far-off cloud
  stormglow: {
    core: 0,
    pace: 1.3,
    sun: (x) => [x * 0.5, 0.05, 0],
    lib: true,
    glsl: `
  float n = fb(p*vec2(1.9, 2.6), P5), m = fb(p*vec2(4.4, 5.4)+3., P6);
  float cl = sm(.36, .66, n);
  s = vec3(0);
  for (int i = 0; i < 4; i++) {
    vec3 h = h3(ivec3(i, 3, 205));
    vec2 v = p-vec2((h.x-.5)*1.3, (h.y-.5)*.5+.04);
    float g = pow(max(S(P5*3.+h.z), 0.), 2.);
    s += mix(e, c, .5)*exp(-dot(v, v)*13.)*g*cl*(.25+m)*.85;
  }
  s = (s+b*cl*m*.13)*L;
`,
  },
  // The morning star over dark land
  morningstar: {
    sun: (x) => [x * 0.5, 0.17, 0],
    lib: true,
    glsl: `
  float hy = -.27+.05*(vn(vec2(p.x*2.6, 1.), 0., 3).x-.5)+.02*vn(vec2(p.x*9., 4.), 0., 3).x;
  float u = p.y-hy;
  float st = exp(-r*r*2600.)*.95+exp(-abs(d.x*d.y)*15000.)*exp(-r*15.)*.26;
  s = (c*st+e*exp(-r*8.)*.18+(e*exp(-max(u, 0.)*8.)*.30+c*exp(-max(u, 0.)*24.)*.16)*exp(-abs(d.x)*1.1)
      *sm(-.004, .010, u)+b*exp(-max(u, 0.)*2.6)*sm(-.004, .01, u)*.13)*L;
`,
  },
  // The first bead after an eclipse
  bead: {
    sun: (x) => [x * 0.4, 0.06, 0],
    lib: true,
    glsl: `
  float R = .20, k = r-R;
  vec2 bd = vec2(.7, .62)*R*1.06;
  float a = dot(normalize(d), normalize(bd));
  float h = length(d-bd);
  s = (c*exp(-abs(k)*110.)*(.10+.60*pow(max(a*.5+.5, 0.), 5.))+c*exp(-h*h*620.)*.75
      +c*exp(-abs((d-bd).x*(d-bd).y)*3000.)*exp(-h*9.)*.26+e*exp(-max(k, 0.)*7.)*step(0., k)*.24*(.5
      +.9*rays(d, 2.8)))*L;
`,
  },
  // High clouds shining at night
  nightcloud: {
    sun: (x) => [x * 0.6, -0.18, 0],
    lib: true,
    glsl: `
  vec2 q = rot(-.12)*p;
  q.y += .07*sin(q.x*3.+TAU*P5);
  float w = vn(q*vec2(1.4, 3.), P6, 5).x;
  float f = .5+.5*sin(q.y*84.+7.*w+3.*sin(q.x*2.));
  float n = fb(vec2(q.x*2., q.y*8.), P5);
  float y = exp(-pow((p.y-.06)/.23, 2.));
  s = (mix(e, c, .6)*pow(f, 2.5)*n*y*.46+e*n*n*y*.34+b*exp(-(p.y+.55)*2.8)*.24)*L*(.5+.6*exp(-abs(d.x)));
`,
  },
  // The last light, going down
  greendusk: {
    sun: (x) => [x * 0.6, -0.33, 0],
    lib: true,
    glsl: `
  float u = p.y+.30;
  float bd = exp(-pow((u-.13)/.09, 2.)), b2 = exp(-pow((u-.36)/.17, 2.));
  s = (c*exp(-max(u, 0.)*19.)*.36+e*bd*.24+pal(.40)*b2*.62+b*b2*.08)*sm(-.012, .012, u)*(.35
      +.8*exp(-abs(d.x)*1.2))*L;
  s += e*exp(u*13.)*step(u, 0.)*exp(-abs(d.x)*3.)*.16*L*(.4+vn(vec2(p.x*5., p.y*60.), P5, 17).x);
`,
  },

  // ---- Water

  // Sun on small waves
  sparkle: {
    core: 0.5,
    pace: 2.2,
    sun: (x) => [x * 0.6, 0.3, 0],
    lib: true,
    glsl: `
  float y = .24-p.y;
  float z = .22/max(y, .012);
  // Look 2: smaller and more of them, so that no single one near us goes on and off.
  vec2 g = vec2((p.x-uSun.x*.5)*z*7., z*13.)*(uLook == 2 ? 2.2 : 1.);
  vec3 h = h3(ivec3(ivec2(floor(g)), 207));
  vec2 f = fract(g)-.5;
  float t = pow(max(S(P5*(uLook == 2 ? 4.+floor(h.x*5.) : 7.+floor(h.x*9.))+h.y), 0.), 6.);
  // Look 2: a glint ends before its cell does.
  float k = max(exp(-pow(length(f*vec2(1., 1.9)), 2.)*13.)-(uLook == 2 ? .04 : 0.), 0.)*t*step(.25, h.z);
  float pt = exp(-pow(d.x/(.16+.42*y), 2.));
  s = (c*k*(.25+pt)*.85+e*pt*.17*(.5+vn(vec2(p.x*z*3., z*8.), P5, sl(17)).x))*sm(.0, .03, y)
      *(uLook == 2 ? sm(13., 4., z) : sm(26., 7., z))*L
      +(e*exp(-abs(y)*13.)*exp(-abs(d.x)*1.8)*.34+c*exp(-abs(y)*60.)*exp(-abs(d.x)*3.)*.2)*L;
`,
  },
  // Light far down in water
  wellwater: {
    core: 0,
    sun: (x) => [x * 0.3, -0.1, 0],
    lib: true,
    glsl: `
  float n = .02*(vn(normalize(d)*2.4+3., P5, 7).x-.5);
  float k = r+n;
  float w = .5+.5*sin(k*64.-TAU*P6*7.+3.*vn(p*4., P5, 7).x);
  s = (c*exp(-k*k*60.)*.30+e*exp(-k*4.6)*(.22+.42*w)+b*exp(-k*2.2)*.20*w)*L;
`,
  },
  // Falling water, lit from behind
  fallslit: {
    pace: 2.6,
    sun: (x) => [x * 0.5, 0.06, 0],
    lib: true,
    glsl: `
  float n = vr(vec2(p.x*17., -p.y*1.5), P5, 26).x*.5+vr(vec2(p.x*38., -p.y*2.6), P6, 42).y*.5;
  float w = vn(vec2(p.x*3., 1.), P7, sl(5)).x;
  float g = exp(-pow(d.x/.44, 2.))*(.5+.5*exp(-r*1.4));
  s = (mix(e, c, n)*pow(sm(.28, .80, n), 1.6)*g*.78*(.45+w)+e*exp(-pow((p.y+.50)/.085, 2.))*g*.30*(.4
      +fb(p*5., P5))+b*g*.08)*L;
`,
  },
  // Rings on lit water
  ringlit: {
    core: 0.4,
    pace: 1.4,
    sun: (x) => [x * 0.5, 0.44, 0],
    lib: true,
    glsl: `
  float s_ = 0.;
  float y = .46-p.y;
  float z = .42/max(y, .05);
  vec2 g = vec2(p.x*z, z*1.15)*1.6;
  for (int j = 0; j < 3; j++) {
    vec2 q = g+float(j)*vec2(.37, .61);
    vec3 h = h3(ivec3(ivec2(floor(q)), 209+j));
    vec2 v = fract(q)-.5-.25*(h.xy-.5);
    float a = fract(P5*float(3+j)+h.z);
    float r_ = length(v);
    s_ += (exp(-pow((r_-a*.40)*26., 2.))+.6*exp(-pow((r_-a*.27)*26., 2.)))*(1.-a)
        *sm(.0, uLook == 2 ? .4 : .1, a)*sm(.46, .36, r_);
  }
  s = (mix(e, c, .5)*s_*.40+e*exp(-y*3.)*.24*(.5+vn(vec2(p.x*z*2., z*5.), P6, 11).x))*exp(-abs(d.x)*.9)
      *sm(.04, .12, y)*L;
`,
  },
  // Drops on a dark window
  glassdrops: {
    sun: () => [0.2, 0.1, 0],
    lib: true,
    glsl: `
  s = vec3(0);
  for (int k = 0; k < 3; k++) {
    float K = float(k), f = 6.+6.*K;
    vec2 q = p*f+K*4.;
    vec3 h = h3(ivec3(ivec2(floor(q)), 213+k));
    vec2 v = fract(q)-.25-.5*h.xy;
    float R = .09+.13*h.z;
    float dd = length(v*vec2(1., .88))/R;
    float g = pow(vn(floor(q)*.23+3., P5, 7).x, 1.5);
    s += mix(b, mix(e, c, h.y), g)*sm(1., .8, dd)*(.10+.65*sm(-.2, 1., -v.y/R)*sm(-.2, .6, dd))*g
        *step(.4, h.x)*.95;
  }
  vec2 u = p*1.7;
  s += mix(b, e, .4)*pow(vn(u+2., P6, 5).x, 3.)*.26;
  s *= L;
`,
  },
  // Light inside ice
  ice: {
    sun: (x) => [x * 0.5, -0.12, 0],
    lib: true,
    glsl: `
  vec2 w = (vn(p*3., 0., 3).xy-.5)*.5;
  vec3 v = vor(p*2.2+w, .21), u = vor(p*5.3-w, .4);
  float n = fb(p*2., P5);
  s = (c*exp(-v.x*26.)*.30+e*exp(-u.x*24.)*.10+mix(b, e, v.y)*n*n*.42+b*.03)*exp(-r*1.7)*1.4*L*(.55
      +.6*v.z);
`,
  },
  // Lights on a wet street
  wetstreet: {
    sun: () => [0, 0.06, 0],
    lib: true,
    glsl: `
  s = vec3(0);
  float y = .05-p.y;
  vec3 n = vn(vec2(p.x*5., p.y*19.), P5, 41), k = vn(vec2(p.x*9., p.y*52.), P6, 47);
  float wb = ((n.x-.5)*.14+(k.x-.5)*.03)*sm(.0, .30, y);
  float br = .45+1.1*sm(.28, .72, mix(n.y, k.y, .5));
  for (int i = 0; i < 15; i++) {
    vec3 h = h3(ivec3(i, 5, 217));
    // nine lamps that stand, and six lights that pass, three each way
    bool go = i > 8;
    float x0 = go ? -1.15+2.3*fract(h.x+(i%2 == 0 ? P7 : -P7)*float(2+i%3)) : -.95+1.9*(float(i)+h.x)/9.;
    float x = p.x-x0, u = p.y-(go ? .066+.012*h.y : .085+.09*h.x);
    float g = (.4+.6*h.y)*(go ? 1.15*sm(1.12, .8, abs(x0)) : .85+.3*S(P6*float(11+i)+h.z));
    vec3 C = mix(b, mix(e, c, h.y), h.z);
    float w = .012+.012*h.z;
    s += C*(exp(-pow((x+wb)/(w+.05*max(y, 0.)), 2.))*exp(-max(y, 0.)*(2.4+2.*h.x))*sm(-.004, .014, y)*.46*br
        +exp(-(x*x+u*u)*1700.)*.7+exp(-length(vec2(x, u))*16.)*.10)*g;
  }
  s *= L*.95;
`,
  },
  // A glowing line where the tide comes in
  tideline: {
    sun: (x) => [x * 0.5, -0.12, 0],
    lib: true,
    glsl: `
  float w = .09*sin(p.x*2.4+1.)+.05*(vn(vec2(p.x*3., 2.), P5, 7).x-.5)+.035*S(P5*3.);
  float u = p.y+.13-w;
  float fo = vn(vec2(p.x*15., u*30.), P5, 17).x;
  s = (c*exp(-abs(u)*46.)*(.18+.75*fo*fo)*.72+e*exp(-max(u, 0.)*9.)*step(0., u)*.22*(.3+fo)
      +b*exp(-max(-u, 0.)*5.)*step(u, 0.)*.10+c*exp(-abs(u-.13-.02*sin(p.x*5.))*60.)*fo*fo*.20)*L*(.35
      +.8*exp(-abs(d.x)*1.2));
`,
  },
  // Long swells of light
  swells: {
    sun: (x) => [x * 0.5, 0.3, 0],
    lib: true,
    glsl: `
  s = vec3(0);
  for (int i = 0; i < 5; i++) {
    float I = float(i);
    float y = .16-.14*I-.012*I*I+.05*sin(p.x*(2.4-.25*I)+I*2.+TAU*P5*(I < 2. ? 1. : 2.))
        +.02*sin(p.x*6.-TAU*P6+I);
    float u = p.y-y;
    s += (c*exp(-abs(u)*60.)*.22+mix(b, e, .5)*exp(-max(-u, 0.)*9.)*step(u, 0.)*.17)*(1.-.13*I)*(.3
        +vn(vec2(p.x*2.+I*4., I), P6, 7).x);
  }
  s *= L*(.4+.8*exp(-abs(d.x)));
`,
  },

  // ---- Fire

  // One candle
  candle: {
    sun: (x) => [x * 0.6, -0.22, 0],
    glsl: `
  float fl = .85+.3*(vn(vec2(1., 2.), P4, 97).x-.5);
  // Look 2: the flame stands lower, clear of the words, where it may shine.
  if (uLook == 2) r = length(d += vec2(0, .08));
  vec2 q = d;
  q.x += .012*S(P5*19.)*max(q.y, 0.)*8.;
  float w = .020*sm(.12, -.02, q.y)*sm(-.045, .0, q.y)+.0008;
  s = (c*exp(-pow(q.x/w, 2.))*step(-.045, q.y)*step(q.y, .12)*1.4+c*exp(-r*r*60.)*.35+e*exp(-r*3.4)*.62
      +b*exp(-r*1.3)*.4)*fl*L;
`,
  },
  // A bed of coals
  coals: {
    core: 0.3,
    pace: 2,
    sun: (x) => [x * 0.4, -0.42, 0],
    lib: true,
    glsl: `
  vec2 q = p*vec2(5.4, 9.);
  q += .35*(vn(q*2., 0., 3).xy-.5);
  vec3 v = vor(q, 0.);
  float g = pow(vn(p*2.6+3., P5, 9).x, 1.7)*1.5;
  // Look 2: they glow on, and never go out.
  if (uLook == 2) g = .25+.55*g;
  float y = p.y+.10+.06*sin(p.x*3.);
  float bd = sm(.04, -.16, y);
  s = (c*exp(-v.x*11.)*g*.50+e*g*(.18+.4*v.y)*.52*(1.-sm(.0, .5, v.x)*.6))*bd*exp(-abs(d.x)*1.1)
      +e*exp(-max(y, 0.)*5.)*sm(-.12, .06, y)*.20*exp(-abs(d.x)*1.3);
  s *= L;
`,
  },
  // Many candles
  candles: {
    sun: () => [0, -0.2, 0],
    lib: true,
    glsl: `
  s = vec3(0);
  for (int k = 0; k < 3; k++) {
    float K = float(k);
    float f = 6.5-1.5*K;
    float X = p.x*f+K*.37;
    float i = floor(X);
    vec3 h = h3(ivec3(int(i), k, 219));
    vec2 v = vec2((fract(X)-.3-.4*h.x)/f, p.y+.17+.13*K-.07*h.y);
    float z = .7+.25*K;
    v.x += .004*S(P5*17.+h.z)*max(v.y, 0.)*30.;
    float fl = exp(-pow(v.x/(.0065*z*(1.-min(v.y*9./z, .8))), 2.))*exp(-pow(v.y/(.024*z), 2.));
    float gl = exp(-length(v)*(17./z));
    s += (c*fl*1.1+e*gl*.22)*(.75+.35*h.z*S(P6*7.+h.y))+e*exp(-pow(v.x/.013, 2.))*sm(-.004, -.03, v.y)
        *exp(v.y*13.)*.22;
  }
  s *= L*.9;
`,
  },
  // Firelight on a wall
  hearth: {
    pace: 1.7,
    sun: (x) => [x * 0.5 + 0.0, -0.5, 0],
    lib: true,
    glsl: `
  float fk = .80+.20*vn(vec2(2., 3.), P5, 53).x+.12*S(P6*11.);
  float n = vn(p*2.+3., P5, 31).x, m = fb(p*4.6, 0.);
  s = (e*exp(-length(d*vec2(.8, 1.))*1.8)*(.30+.55*n)*1.15+c*exp(-r*4.0)*.55*n)*(.55+.75*m)*fk*L;
`,
  },
  // Two torches
  torches: {
    sun: () => [0, -0.05, 0],
    lib: true,
    glsl: `
  s = vec3(0);
  for (int i = 0; i < 2; i++) {
    float m = i == 0 ? -1. : 1.;
    vec2 v = p-vec2(m*.52, -.03);
    v.x += .05*max(v.y, 0.)*(vn(vec2(v.y*5., float(i)*4.), P5, 61).x-.5)*6.;
    float w = .032*pow(max(1.-v.y/.20, 0.), .8)*sm(-.045, .02, v.y);
    float n = vr(vec2(v.x*22.+float(i)*7., v.y*9.), P5, 60).x;
    float f = sm(w+.004, w*.1, abs(v.x))*step(v.y, .2)*sm(-.045, -.02, v.y);
    s += c*f*(.35+.65*n)*.80+e*exp(-length(v*vec2(1., .75))*5.6)*.42*(.8+.3*vn(vec2(1., m), P6, 43).x)
        +e*exp(-pow(v.x/.012, 2.))*sm(-.03, -.05, v.y)*sm(-.26, -.10, v.y)*.10;
  }
  s *= L*(.7+.6*fb(p*4., 0.));
`,
  },
  // Fire along the ground
  wallfire: {
    core: 0.6,
    pace: 3.6,
    sun: (x) => [x * 0.5, -0.5, 0],
    lib: true,
    glsl: `
  float w = vr(vec2(p.x*3., p.y*2.), P5, 24).y-.5;
  float n = vr(vec2(p.x*7.+w*2.4, p.y*2.6), P5, 36).x*.5+vr(vec2(p.x*16.+w*4., p.y*5.), P6, 60).y*.30
      +vn(vec2(p.x*2.3, 1.), P7, 9).x*.38;
  float y = p.y+.50;
  float f = clamp((n-y*1.9-.14)*1.5, 0., 1.);
  s = (mix(e, c, f)*pow(f, 1.7)*.95+e*exp(-y*3.2)*.22)*(.45+.7*exp(-abs(d.x)*1.2))*L;
`,
  },
  // Smoke with light under it
  smokelit: {
    core: 0.3,
    pace: 1.2,
    sun: (x) => [x * 0.4, -0.56, 0],
    lib: true,
    glsl: `
  vec3 w = vr(vec2(p.x*1.6, p.y*1.4), P6, 4);
  float n = vr(vec2(p.x*2.6+w.x*1.8, p.y*2.+w.y), P5, 7).x*.6+vr(vec2(p.x*6.+w.y*2., p.y*4.6), P5, 13).y
      *.4;
  float g = exp(-length(d*vec2(1.15, .75))*1.9);
  s = (mix(e, c, n)*pow(sm(.24, .92, n), 1.5)*g*1.05+b*g*.12)*L;
`,
  },
  // A ring of fire
  firering: {
    sun: (x) => [x * 0.35, 0.0, 0],
    lib: true,
    glsl: `
  float a = atan(d.y, d.x);
  vec2 u = normalize(d);
  float n = vn(u*3.4+vec2(5.), P5, 41).x*.55+vn(u*8.+9., P6, 59).y*.45;
  float k = r-.29;
  float o_ = exp(-max(k, 0.)*(30.-23.*n))*sm(-.022, .012, k);
  s = (mix(e, c, o_)*pow(o_, 1.6)*(.25+.75*n)*.72+e*exp(-abs(k)*7.)*.20)*L;
`,
  },
  // A lamp in a niche
  niche: {
    sun: (x) => [x * 0.55, -0.1, 0],
    lib: true,
    glsl: `
  vec2 q = d-vec2(0, .02);
  float a = rnd(q-vec2(0, .07), .135, -.19);
  float in_ = sm(.008, -.012, a);
  vec2 v = d;
  v.x += .02*max(v.y, 0.)*S(P5*19.);
  float fl = exp(-pow(v.x/(.010*(1.-min(v.y*9., .75))), 2.))*exp(-pow((v.y-.012)/.030, 2.));
  float dish = sm(.004, -.004, max(abs(v.y+.045)-.014, abs(v.x)-.052+.6*max(-v.y-.04, 0.)));
  s = (c*fl*1.1+(e*exp(-r*7.)*.62+c*exp(-r*17.)*.24)*in_*(1.-.85*dish)*(.65+.6*fb(p*9., 0.))
      +e*exp(-max(a, 0.)*7.)*.11*(1.-in_)*(.6+.7*fb(p*6., 0.)))*(.92+.10*S(P6*13.))*L;
`,
  },
  // An edge still burning
  emberedge: {
    sun: (x) => [x * 0.4, 0.05, 0],
    lib: true,
    glsl: `
  float n = .20*(vn(vec2(p.x*1.6+3., p.y*1.6), 0., 3).x-.5)+.08*(vn(p*6., 0., 3).y-.5)
      +.03*(vn(p*17., 0., 3).z-.5);
  float u = p.y+.02+.22*p.x*uSun.x+n+.05*S(P5);
  float g = pow(vn(p*5.+2., P5, 19).x, 1.6)*1.5;
  s = (c*exp(-abs(u)*110.)*(.15+.85*g)*.75+e*exp(-abs(u)*22.)*(.2+.8*g)*.36
      +e*exp(-max(u, 0.)*5.)*step(0., u)*.14)*L*(.4+.8*exp(-abs(d.x)*1.3));
`,
  },

  // ---- Windows and doors

  // Stained glass thrown on the floor
  floorglass: {
    core: 0.3,
    sun: (x) => [x < 0 ? -0.5 : 0.5, 0.55, 0],
    lib: true,
    glsl: `
  float y = .14-p.y;
  float z = .40/max(y, .03);
  vec2 q = vec2((p.x+uSun.x*.35)*z-uSun.x*.9*(z-1.), z*1.05);
  q *= 2.6;
  vec2 i = floor(q);
  vec3 h = h3(ivec3(ivec2(i), 221));
  vec2 f = fract(q);
  float d_ = min(min(f.x, 1.-f.x), min(f.y, 1.-f.y));
  float in_ = sm(1.75, 1.45, abs(q.x))*sm(1.6, 1.9, q.y)*sm(6.8, 5.6, q.y);
  s = (mix(pal(.30)*2., mix(e, c, h.y), h.x)*sm(.0, .10, d_)*in_*.44*(.5+.7*vn(p*3., P5, 9).x)
      +e*exp(-r*2.7)*.18+b*in_*.05)*L;
`,
  },
  // Light under a door
  underdoor: {
    sun: (x) => [x * 0.5, -0.24, 0],
    lib: true,
    glsl: `
  float w = .30;
  float x = max(abs(d.x)-w, 0.);
  float y = p.y+.24;
  float ft = sm(.0, .018, abs(d.x-.09-.02*S(P5))-.030)*sm(.0, .018, abs(d.x-.17-.02*S(P5))-.030);
  float t = max(-y, 0.);
  s = (c*exp(-pow(y/.0065, 2.))*step(x, .0)*.80*ft+mix(e, c, .4)*exp(-t*6.)*step(y, 0.)*sm(w+t*1.1+.02, w
      +t*1.1-.09, abs(d.x))*.46*mix(ft, 1., sm(.0, .22, t))+e*exp(-max(y, 0.)*13.)*step(0., y)*exp(-x*13.)
      *.15)*L;
`,
  },
  // Round the edge of a curtain
  curtainedge: {
    sun: (x) => [x * 0.6, 0.06, 0],
    lib: true,
    glsl: `
  vec2 q = abs(p-vec2(uSun.x, .02))-vec2(.30, .40);
  float k = max(q.x, q.y);
  float wv = .007*sin(p.y*17.+3.*sin(p.y*4.)+S(P5))+.004*sin(p.x*40.);
  k += wv;
  float n = .35+.9*vn(p*3.4, P6, 9).x;
  float fo = .5+.5*sin((p.x-uSun.x)*64.+2.*sin(p.y*3.));
  s = (c*exp(-abs(k)*120.)*.52*n+e*exp(-max(k, 0.)*8.)*step(0., k)*.24*n
      +mix(b, e, .5)*step(k, 0.)*(.030+.075*pow(fo, 2.))*(.4+n))*L;
`,
  },
  // Windows lit at night
  farwindows: {
    sun: () => [0, -0.05, 0],
    lib: true,
    glsl: `
  float X = p.x*13., Y = (p.y+.5)*13.;
  s = vec3(0);
  float bl = floor(X/4.);
  float H = 2.5+6.*hsh(bl, 47.);
  vec2 f = vec2(fract(X), fract(Y))-.5;
  vec3 h = h3(ivec3(int(floor(X)), int(floor(Y)), 223));
  float on = step(.60, h.x)*step(Y, H)*step(.6, mod(X, 4.));
  float g = pow(.5+.5*S(P5*2.+h.y), .6);
  s = mix(e, c, h.z)*on*g*(sm(.02, -.03, box(f, vec2(.24, .31)))*.36+exp(-length(f)*4.6)*.13);
  s += (e*exp(-(p.y+.5)*3.6)*.15+b*exp(-(p.y+.5)*2.)*.10);
  s *= L;
`,
  },
  // Light down through a skylight
  skylightb: {
    sun: (x) => [x * 0.5, 0.52, 0],
    lib: true,
    glsl: `
  vec2 v = d;
  v.x += v.y*.30*(uSun.x < 0. ? -1. : 1.)*-1.;
  float y = max(-d.y, 0.);
  float w = .13+.17*y;
  float k = sm(w+.02+.05*y, w-.05*y-.02, abs(v.x))*step(d.y, 0.);
  float br = sm(.0, .05+.03*y, abs(abs(v.x)/w-.36)*w-.004);
  float n = vr(vec2(p.x*4., p.y*2.), P5, 8).x*.6+vn(p*7., P6, 9).y*.4;
  s = (mix(e, c, .4)*k*mix(.55, 1., br)*(.25+.75*n)*.42*exp(-y*.95)+e*exp(-r*4.)*.20)*L;
`,
  },
  // A rose window, out of focus
  rosesoft: {
    sun: (x) => [x * 0.45, 0.1, 0],
    lib: true,
    glsl: `
  float a = atan(d.y, d.x);
  s = vec3(0);
  for (int k = 0; k < 3; k++) {
    float K = float(k);
    float n = k == 0 ? 6. : 12., R = k == 0 ? .095 : k == 1 ? .195 : .305;
    vec2 v = fold(rot(K*.26+.05*S(P5))*d, n);
    vec2 rd = rot(K*.26+.05*S(P5))*d;
    float i = mod(floor(atan(rd.y, rd.x)/TAU*n+.5)+n, n);
    float g = .45+.8*pow(.5+.5*S(P6*2.+hsh(i, 49.+K)), 2.);
    float dd = length(v-vec2(R, 0));
    float w = k == 2 ? .055 : .045;
    s += mix(pal(.34)*1.8, mix(e, c, hsh(i, 51.+K)), hsh(i, 53.+K))*exp(-pow(dd/w, 4.))*g*.33;
  }
  s += c*exp(-r*r*1100.)*.4+b*exp(-r*2.8)*.13;
  s *= L;
`,
  },
  // A tall window and its beam
  tallwindow: {
    sun: (x) => [x < 0 ? -0.62 : 0.62, 0.2, 0],
    lib: true,
    glsl: `
  float si = sign(uSun.x);
  vec2 q = d;
  float a = max(arch(q-vec2(0, .10), .055), -q.y-.26);
  float w = sm(.012, -.012, a)*sm(.002, .012, abs(q.x))*sm(.002, .012, abs(fract(q.y*9.)-.5)/9.);
  vec2 v = rot(-.50*si)*(d+vec2(.0, .02));
  v = vec2(v.y, v.x*-si);
  float x = -v.y*1.;
  vec2 u = rot(-.52*si)*d;
  float t = max(-u.x*si, 0.);
  float k = sm(.20+.10*t, .02, abs(u.y))*exp(-t*1.45)*step(0., -u.x*si);
  float n = .4+.8*vn(vec2(t*2., u.y*6.), P5, 9).x;
  s = (c*w*.58+mix(e, c, .3)*k*n*.30+e*exp(-r*3.6)*.18)*L;
`,
  },

  // ---- Soft colour

  // Ink in water
  ink: {
    core: 0.3,
    pace: 2.4,
    sun: () => [0, 0.1, 0],
    lib: true,
    glsl: `
  vec3 w = vn(p*1.3, P5, 5)-.5;
  // Look 2: each fold lies turned to the one before, or the squares of the noise show.
  if (uLook == 2) w = vn(rot(.7)*p*1.5, P5, 5)*.62+vn(rot(1.8)*p*2.7+3., P5, 5)*.38-.5;
  vec2 q = p+w.xy*.62;
  vec3 u = vn((uLook == 2 ? rot(1.2)*q : q)*2.3+4., P6, 5)-.5;
  q += u.yz*.36;
  float n = fb((uLook == 2 ? rot(2.3)*q : q)*2.4, P5);
  float k = pow(sm(.38, .78, n), 1.5);
  s = (mix(b, e, sm(.4, .8, vn(q*1.4, P6, 5).y))*k*.66+c*pow(sm(.56, .84, n), 2.)*.30)*L*(.4
      +.9*vn(p*1.1+7., P5, 5).x);
`,
  },
  // Colour spread out like a fan
  spread: {
    sun: (x) => [x * 0.5 - 0.55, 0.42, 0],
    lib: true,
    glsl: `
  float a = atan(d.y, d.x)+.62;
  float t = sm(-.36, .36, a+.05*(vn(p*2., P5, 7).x-.5));
  float w = exp(-pow(a/.32, 4.));
  s = pal(.30+.68*t)*w*(.42-.16*t)*exp(-r*.65)*sm(.02, .25, r)*(.65+.6*vn(vec2(a*9., 1.), P6, 9).x)*L
      +c*exp(-r*r*120.)*.3*L;
`,
  },
  // Oil on water
  oil: {
    core: 0.3,
    pace: 1.5,
    sun: () => [0, 0, 0],
    lib: true,
    glsl: `
  vec3 w = vn(p*1.2, P5, 5)-.5;
  float n = vn(p*1.6+w.xy*1.4, P6, 5).x+.4*vn(p*3.4+w.yz*2., P5, 7).y;
  float f = fract(n*3.4);
  float t = .5+.5*cos(TAU*f);
  s = pal(.28+.68*t)*(.05+.30*pow(t, 2.))*L*pow(vn(p*1.3+5., P6, 5).x, 1.3)*1.5;
`,
  },
  // Large soft discs
  bigdiscs: {
    sun: () => [0, 0.05, 0],
    lib: true,
    glsl: `
  s = vec3(0);
  for (int i = 0; i < 13; i++) {
    vec3 h = h3(ivec3(i, 7, 225)), g = h3(ivec3(i, 8, 225));
    vec2 v = p-vec2((h.x-.5)*1.9+.07*S(P5+h.z), (h.y-.5)*1.0+.06*S(P6+g.x));
    float R = .07+.13*h.z;
    float dd = length(v)/R;
    s += mix(b, mix(e, c, g.y), g.z)*sm(1., .93, dd)*(.055+.075*sm(.5, 1., dd))*(.45
        +.75*pow(.5+.5*S(P5*2.+g.x), 2.));
  }
  s *= L;
`,
  },
  // Colour drifting
  drift: {
    sun: () => [0, 0, 0],
    lib: true,
    glsl: `
  s = vec3(0);
  float W = 0.;
  for (int i = 0; i < 5; i++) {
    float I = float(i);
    vec3 h = h3(ivec3(i, 9, 227));
    vec2 c0 = vec2((h.x-.5)*1.7+.25*S(P5+h.z), (h.y-.5)*.9+.18*S(P6+h.x));
    float w = exp(-dot(p-c0, p-c0)*(9.+5.*h.y));
    s += pal(.28+.165*I)*w*(.56-.085*I);
  }
  s *= L*.92;
`,
  },
  // Fine threads flowing
  fibre: {
    sun: () => [0, 0, 0],
    lib: true,
    glsl: `
  vec3 w = vn(vec2(p.x*1.1, p.y*.8), P5, 5)-.5;
  float y = p.y+w.x*.50+.10*sin(p.x*2.+TAU*P6);
  s = vec3(0);
  for (int k = 0; k < 2; k++) {
    float K = float(k);
    float Y = (y+K*.013+w.y*.12*K)*(46.+27.*K);
    vec3 h = h3(ivec3(int(floor(Y)), k, 229));
    float l = exp(-pow((fract(Y)-.5)/.15, 2.));
    float t = pow(max(.5+.5*S(p.x*.45+h.x-P5*2.), 0.), 4.);
    s += mix(e, c, h.y)*l*(.05+.95*t)*(.30+.35*h.z);
  }
  s *= exp(-pow(y/.27, 2.))*.78*L;
`,
  },
  // Slow smoke with light in it
  smokeglow: {
    core: 0.3,
    sun: (x) => [x * 0.4, 0.05, 0],
    lib: true,
    glsl: `
  vec3 w = vn(p*1.7+2., P5, 5)-.5;
  vec2 q = p+w.xy*.55;
  float a = ridge(q*vec2(1.7, 2.3), P6, 5), k = ridge(q*vec2(3.6, 4.6)+w.yz, P5, 7);
  float n = a*a*.6+pow(k, 3.)*.45;
  s = (mix(e, c, k)*pow(n, 2.2)*.66+b*n*.10)*exp(-r*1.15)*1.25*L;
`,
  },
  // Fine curved trails
  trails: {
    core: 0.4,
    sun: () => [0, 0, 0],
    lib: true,
    glsl: `
  s = vec3(0);
  for (int i = 0; i < 15; i++) {
    vec3 h = h3(ivec3(i, 11, 231)), g = h3(ivec3(i, 12, 231));
    float R = .25+1.1*h.z*h.z;
    float an = TAU*h.x;
    vec2 c0 = vec2((g.x-.5)*1.5, (g.y-.5)*.9)+R*vec2(cos(an), sin(an));
    vec2 v = p-c0;
    float k = abs(length(v)-R);
    float a = atan(v.y, v.x)-an-PI;
    a = mod(a+PI, TAU)-PI;
    float ln = a*R;
    float hd = fract(g.z+P5*2.);
    float t = ln+.55-hd*1.3;
    float on = exp(-max(-t, 0.)*400.)*exp(-max(t, 0.)*4.5)*sm(.0, .1, hd)*sm(1., .75, hd);
    s += (mix(e, c, h.y)*exp(-k*260.)*.55+e*exp(-k*40.)*.06)*on*step(abs(ln), .9);
  }
  s = (s+b*exp(-length(p)*2.4)*.10)*L;
`,
  },
  // Soft upright stripes
  softstripes: {
    sun: (x) => [x * 0.5, 0.0, 0],
    lib: true,
    glsl: `
  float n = vn(vec2(p.x*2.6, p.y*.35), P5, 5).x*.6+vn(vec2(p.x*6.5, p.y*.5+3.), P6, 7).y*.4;
  float k = pow(sm(.34, .74, n), 1.4);
  s = (pal(.40+.5*vn(vec2(p.x*1.3, 2.), P6, 5).x)*k*.42+c*pow(k, 3.)*.14)*(.45+.65*exp(-abs(d.x)*1.4))
      *sm(-.75, .15, p.y+.25*n)*L;
`,
  },
  // Under wings of light
  underwings: {
    core: 0.5,
    pace: 2,
    sun: () => [0, 0.55, 0],
    lib: true,
    helpers: PLUME,
    glsl: `
  vec2 q = vec2(abs(p.x)+.04, -(p.y-.66));
  float si = p.x < 0. ? 2. : 9.;
  float br = .04*S(P5*4.);
  float w = plume(q, -.05, .92+br, 1.30, 6., .24, si);
  float v = plume(q, .02, .80+br, .82, 5., .30, si+4.);
  float n = .74+.5*(vn(p*1.5, P6, 5).x-.5);
  s = (mix(b, e, sm(.2, 1., length(q)))*w*.55+mix(e, c, .5)*v*.45)*n*L+e*exp(-length(q)*2.6)*.16*L;
`,
  },
};
