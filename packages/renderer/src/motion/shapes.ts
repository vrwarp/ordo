import { MORE_SHAPES, MORE_SYMBOL_STYLES, MORE_SYMBOLS } from './library/shapes.ts';

/** The patterns drawn in light: `G(p, c, e, b)` answers the light to add at `p`. */
export type ShapeOption = {
  /** It uses library/shared.ts. */
  lib?: true;
  helpers?: string;
  glsl: string;
};

/** How a symbol is drawn: `d` is the distance to its edge (negative inside), `q` the place from its foot, `m` the answer. */
export type SymbolStyle = { blend: 'mul' | 'add' | 'reveal'; glsl: string };

export const SHAPES: Record<string, ShapeOption> = {
  ...MORE_SHAPES,
  // Rings on water
  rings: {
    glsl: `
  vec3 s = vec3(0);
  for (int k = 0; k < 3; k++) {
    float K = float(k);
    vec2 o_ = k == 0 ? vec2(uCx-.75, .42) : k == 1 ? vec2(uCx+.62, -.46) : vec2(uCx-.1, .72);
    float r = length((p-o_)*vec2(1., 1.12));
    float w = .5+.5*sin(r*(30.-4.*K)-TAU*P5*float(9-k*2));
    s += mix(b, c, .35+.2*K)*pow(w, 9.)*exp(-r*(1.5+.3*K))*.55;
  }
  return s;
`,
  },
  // Potter's wheel
  wheel: {
    glsl: `
  vec2 q = (p-vec2(uCx, -.30))*vec2(1., 1.75);
  q += .018*vec2(S(P5*2.), cos(TAU*P5*2.));
  float r = length(q), a = atan(q.y, q.x);
  float x = r*38.+.5*sin(a+TAU*P5*2.)+1.2*vn(vec2(r*7., 1.), P6, 5).x;
  float g = cos(x), li = dot(normalize(q), normalize(uSun.xy*vec2(1., 1.75)-vec2(uCx, -.3)));
  vec3 n = vn(rot(TAU*P5*2.)*q*vec2(9.), .0, 3);
  return (mix(b, e, .6)*(.16+.55*max(g*li, 0.))+c*pow(max(g*li, 0.), 6.)*.45)*sm(.98, .90, r)*(.6+.6*n.x);
`,
  },
  // A wheel in a wheel
  wheels: {
    glsl: `
  vec3 s = vec3(0);
  for (int k = 0; k < 4; k++) {
    float K = float(k);
    vec2 q = p-vec2(uCx*.6, .02);
    q = rot(K*PI/4.)*q;
    q.y /= .18+.80*abs(S(P5*.5+K*.23));
    float r = length(q), a = atan(q.y, q.x);
    float sp = abs(fract(a*18./TAU+P6*6.)-.5);
    s += mix(e, c, .3*K)*(exp(-abs(r-.36)*90.)*.40+exp(-abs(r-.33)*160.)*.22
        +exp(-abs(r-.345)*60.)*sm(.12, .04, sp)*.7);
  }
  return s*.8;
`,
  },
  // A golden street
  floor: {
    glsl: `
  float hz = .07, y = hz-p.y, z = .30/max(y, .004), sx = uSun.x*.7+uCx*.4, fl = sm(-.004, .050, y);
  vec2 q = vec2((p.x-uCx*.4)*z*2.7, z*3.1);
  int ro = int(floor(q.y));
  vec3 rh = h3(ivec3(0, ro, 31));
  float wd = .75+.8*rh.x, u = q.x/wd+rh.y*7.;
  vec3 h = h3(ivec3(int(floor(u)), ro, 32));
  vec2 f = vec2(fract(u), fract(q.y)), ed = min(f, 1.-f)*vec2(wd, 1.);
  float far = 1./(1.+z*z*.05);
  float jo = mix(1., min(sm(-.02, .13+z*.012, ed.x), sm(-.02, .15+z*z*.014, ed.y)), .80*far);
  vec3 n = vn(vec2(q.x*.8, q.y*.6), P6, 9)-.5, g = vn(vec2(q.x*2.6, q.y*9.), 0., 3)-.5;
  float dx = p.x-sx+(h.x-.5)*.34*far+n.x*.26*far+g.x*.05*far, wi = .070+.34*y;
  float sp = exp(-dx*dx/(wi*wi))*(.30+.70*exp(-y*4.2))*(.30+1.4*mix(.5, h.z*h.z*1.5, far))*(1.+1.1*n.y
      +.6*g.y*far);
  float br = exp(-abs(dx)*2.)*(.35+.65*exp(-y*5.))*(.45+1.1*mix(.5, h.y, far));
  float be = exp(-ed.y*44.)*step(.5, f.y)*far*sp;
  vec3 s = fl*(jo*(mix(e, c, sp*.9)*sp*.36+mix(b, e, .45)*br*.12));
  float U = max(-y, 0.), X = p.x-sx;
  return s+(c*exp(-U*19.)*exp(-X*X*7.)*.42+e*exp(-U*6.)*exp(-X*X*2.4)*.17)*(1.-.45*fl);
`,
  },
  // Neon grid
  grid: {
    glsl: `
  vec2 q = rot(.10*S(P5))*p*7.;
  vec2 f = .5-abs(fract(q)-.5);
  float d = min(f.x, f.y);
  float n = vn(p*2.2, P6, 9).x;
  return (c*exp(-d*70.)*.6+e*exp(-d*12.)*.28)*pow(n, 2.)*2.;
`,
  },
  // Honeycomb
  honey: {
    glsl: `
  vec2 q = p*5.6, r = vec2(1., 1.732), a = mod(q, r)-r*.5, d_ = mod(q-r*.5, r)-r*.5;
  vec2 g = dot(a, a) < dot(d_, d_) ? a : d_;
  vec2 id = q-g;
  float d = .5-max(abs(g.x), dot(abs(g), vec2(.5, .866)));
  vec3 h = h3(ivec3(ivec2(round(id*2.)), 9));
  float l = .5+.5*S(P5*float(2+int(h.x*4.))+h.y);
  return (mix(b, e, .4+.6*h.z)*pow(l, 2.)*.86*sm(.02, .10, d)*(.45+.9*sm(.5, .05, d))
      +c*exp(-abs(d-.03)*70.)*.22*(.3+l))*(.35+.9*vn(p*1.5, P6, 7).x);
`,
  },
  // Seed head
  seedhead: {
    glsl: `
  vec2 q = p-vec2(uCx, -.02);
  float cc = .0195*(1.+.05*S(P5));
  float r = length(q);
  float n0 = floor(pow(r/cc, 2.));
  float s = 0., s2 = 0.;
  int F[17] = int[17](0, 1, 2, 3, 5, 8, 13, 21, 34, 55, -1, -3, -5, -8, -13, -21, -34);
  for (int i = 0; i < 17; i++) for (int j = 0; j < 2; j++) {
    float n = n0+float(F[i])+(j == 0 ? 0. : 4.);
    if (n < 0. || n > 900.) continue;
    float R = cc*sqrt(n+.5), A = n*2.39996323+TAU*P6;
    vec2 k = q-R*vec2(cos(A), sin(A));
    float z = .0035+.0085*sm(.0, .55, R);
    float on = sm(.0, .12, (.14+.62*uLev)-R);
    s = max(s, exp(-dot(k, k)/(z*z))*on*(.35+.65*sm(.7, .0, R)));
    s2 += 0.;
  }
  return mix(e, c, sm(.55, .0, r))*s*1.1;
`,
  },
  // Rose of glass
  glass: {
    glsl: `
  vec2 q = p-vec2(uCx*.5, .0);
  float r = length(q)*1.02, a = atan(q.y, q.x)/TAU;
  float k = floor(pow(r, .8)*8.5), n = k < 1. ? 1. : k < 3. ? 8. : k < 5. ? 16. : 32.;
  float A = a*n+.5*mod(k, 2.);
  float u = fract(A), v = fract(pow(r, .8)*8.5);
  float d = min(min(u, 1.-u)*TAU*r/n, min(v, 1.-v)*.12);
  vec3 h = h3(ivec3(int(mod(floor(A), n)), int(k), 12));
  vec3 co = h.x < .45 ? b*1.5 : h.x < .8 ? e : c;
  float li = .35+1.1*exp(-length(p-uSun.xy)*1.6)+.35*S(P5*2.+h.y);
  return co*li*sm(.004, .012, d)*(.35+.65*h.z)*.72*sm(1.15, .2, r);
`,
  },
  // Living stones
  mosaic: {
    glsl: `
  vec3 v = vor(p*6.4+3., .0);
  vec3 co = v.y < .5 ? b*1.4 : v.y < .85 ? e : c;
  float li = .20+1.*pow(.5+.5*S(P5*3.+v.z), 3.)+.5*exp(-length(p-uSun.xy)*2.);
  return co*li*sm(.03, .09, v.x)*(.3+.7*v.z)*.46;
`,
  },
  // Woven threads
  threads: {
    glsl: `
  vec3 s = vec3(0);
  for (int k = 0; k < 16; k++) {
    float K = float(k);
    float y = .40*sin(p.x*(.9+.05*K)+TAU*P5+K*.42)*cos(p.x*.55-TAU*P6+K*.21)+(K-7.5)*.012;
    float u = abs(p.y-y);
    s += mix(e, c, fract(K*.37))*(exp(-u*300.)*.42+exp(-u*40.)*.035)*(.35
        +.65*vn(vec2(p.x*2., K), P4, 9).x);
  }
  return s;
`,
  },
  // Harp strings
  strings: {
    helpers: `
#define double_(k) float(37+(k)*3)
`,
    glsl: `
  vec3 s = vec3(0);
  for (int k = 0; k < 15; k++) {
    float K = float(k);
    float x0 = -.62+.088*K+uCx*.3;
    float am = pow(max(S(P5*float(3+(k*7)%5)+K*.13), 0.), 6.);
    float x = x0+.010*am*sin(PI*(p.y+.5))*S(P6*double_(k));
    float u = abs(p.x-x-.06*p.y);
    float to = .40-.021*K;
    s += mix(e, c, am)*(exp(-u*420.)*(.20+.8*am)+exp(-u*34.)*.10*am)*sm(to+.02, to-.02, p.y);
  }
  return s;
`,
  },
  // Joined stars
  stars: {
    glsl: `
  vec3 s = vec3(0);
  vec2 q = p*4.6;
  ivec2 i = ivec2(floor(q));
  vec2 f = fract(q);
  vec2 P[9];
  float H[9];
  int n = 0;
  for (int y = -1; y <= 1; y++) for (int x = -1; x <= 1; x++) {
    vec3 h = h3(ivec3(i+ivec2(x, y), 21));
    P[n] = vec2(x, y)+.5+.36*sin(TAU*(h.xy+vec2(P5, P6)))-f;
    H[n] = h.z;
    n++;
  }
  for (int k = 0; k < 9; k++) {
    float d = length(P[k]);
    s += c*exp(-d*d*700.)*(.3+1.4*H[k]);
    if (k != 4 && H[k]+H[4] > .75) {
      float L_ = length(P[k]-P[4]);
      s += e*exp(-seg(vec2(0), P[4], P[k])*95.)*.42*sm(1.5, .5, L_);
    }
  }
  s += e*(exp(-seg(vec2(0), P[1], P[3])*95.)+exp(-seg(vec2(0), P[1], P[5])*95.)
      +exp(-seg(vec2(0), P[7], P[3])*95.)+exp(-seg(vec2(0), P[7], P[5])*95.))*.0;
  return s*(.35+.9*vn(p*1.3, P4, 7).x);
`,
  },
  // A ladder of light
  ladder: {
    glsl: `
  float y = p.y+.55, w = .30*(1.-.60*y);
  float x = p.x-uCx*.8-.05*y;
  float ra = min(abs(x-w*.5), abs(x+w*.5));
  float k = -log2(1.22-y)*8.-P5*0.;
  float f = abs(fract(k+P5*6.)-.5);
  float in_ = step(abs(x), w*.5);
  float up = .35+.65*vn(vec2(1., p.y*2.), P6, 9).x;
  return (c*exp(-ra*190.)*.7+e*exp(-ra*24.)*.16+c*sm(.10, .03, f)*in_*.55+e*exp(-f*7.)*in_*.10)*up
      *sm(-.55, .2, p.y)*1.2+b*exp(-abs(x)*4.)*.18;
`,
  },
  // Fishing net
  net: {
    glsl: `
  vec2 q = p;
  q.y += .10*p.x*p.x+.03*S(P5+p.x*.4)+.02*S(P6*2.+p.x);
  q.x += .02*S(P5*2.+p.y);
  q = rot(.785)*q*8.;
  vec2 f = .5-abs(fract(q)-.5);
  float d = min(f.x, f.y), kn = length(f);
  float li = .25+1.*vn(p*1.7, P6, 9).x;
  return (mix(e, c, .5)*exp(-d*52.)*.34+c*exp(-kn*22.)*.8)*li;
`,
  },
  // Fine rays
  sunburst: {
    glsl: `
  vec2 q = p-uSun.xy;
  float r = length(q), a = atan(q.y, q.x);
  float n = .5+.5*sin(a*72.+TAU*P5*2.), m = .5+.5*sin(a*31.-TAU*P6*2.);
  return (c*pow(n, 10.)*.13+e*pow(m, 5.)*.14)*exp(-r*2.1)*sm(.07, .20, r)*(.4
      +1.2*vn(normalize(q)*3.+9., P3, 5).x);
`,
  },
};

/** The symbols: the distance from `p` to a figure `h` high that stands at 0,0. */
export const SYMBOLS: Record<string, string> = {
  ...MORE_SYMBOLS,
  // Dove
  dove: `
  vec2 q = (p-vec2(-.02*h, .34*h))/h;
  q = rot(-.16)*q;
  const int N = 35;
  vec2 V[N] = vec2[N](vec2(-.47, -.01), vec2(-.41, .05), vec2(-.35, .085), vec2(-.28, .07),
      vec2(-.24, .10), vec2(-.285, .20), vec2(-.295, .31), vec2(-.25, .44), vec2(-.205, .35),
      vec2(-.155, .25), vec2(-.10, .36), vec2(-.01, .46), vec2(.13, .55), vec2(.135, .465),
      vec2(.205, .475), vec2(.19, .385), vec2(.255, .375), vec2(.22, .29), vec2(.275, .26),
      vec2(.21, .185), vec2(.19, .085), vec2(.29, .065), vec2(.43, .135), vec2(.455, .085),
      vec2(.50, .075), vec2(.495, .02), vec2(.52, -.015), vec2(.475, -.05), vec2(.40, -.065),
      vec2(.26, -.045), vec2(.13, -.115), vec2(-.03, -.145), vec2(-.18, -.12), vec2(-.30, -.06),
      vec2(-.40, -.035));
  float d = dot(q-V[0], q-V[0]), s = 1.;
  for (int i = 0, j = N-1; i < N; j = i, i++) {
    vec2 e = V[j]-V[i], w = q-V[i], b = w-e*clamp(dot(w, e)/dot(e, e), 0., 1.);
    d = min(d, dot(b, b));
    bvec3 c = bvec3(q.y >= V[i].y, q.y < V[j].y, e.x*w.y > e.y*w.x);
    if (all(c) || all(not(c))) s = -s;
  }
  return (s*sqrt(d)-.008)*h;
`,
  // Fishing boat
  fishing: `
  vec2 q = p/h;
  float x = q.x, sh = .085+.40*x*x+.10*x*x*x;
  float d = max(q.y-sh, max(abs(x+.01)-.52-.40*q.y, -q.y-.16))*.85;
  d = min(d, seg(q, vec2(.03, .05), vec2(.075, .98))-.016*(1.15-.6*q.y));
  return min(d, (seg(q, vec2(-.27, .78), vec2(.40, .86))-.016-.010*rn(x*9., 3.))*.7)*h;
`,
  // Tree of life
  tree: `
  return tree(p, .30*h, .56+.02*S(P5), .020*h);
`,
  // Thorn bush
  bush: `
  return bush(p, h);
`,
  // Rugged cross
  rugged: `
  return timber(p, h, 1.);
`,
  // Three rugged crosses
  threerugged: `
  return min(timber(p, 1.04*h, 1.), min(timber(p-vec2(.85*h, .025*h), .80*h, 2.6),
      timber(p+vec2(.74*h, -.010*h), .86*h, 4.3)));
`,
};

export const SYMBOL_STYLES: Record<string, SymbolStyle> = {
  ...MORE_SYMBOL_STYLES,
  // Silhouette
  stand: {
    blend: 'mul',
    glsl: `
  m = vec3(mix(.04+sm(.012, .0, -d)*sm(.5, .0, abs(p.x-uSun.x))*EDGE, 1., sm(-a, a, d)));
`,
  },
  // Half lost in the light
  lost: {
    blend: 'mul',
    glsl: `
  float ne = exp(-length(uSun.xy-p)*4.2),
    fo = vn(p*2.3+uSym.xy*5., P5, 5).x,
    so = .0045+.012*sm(.30, .80, fo);
  vec2 wq = q+(vn(p*15., 0., 3).xy-.5)*.007;
  float D = sym(wq, h);
  float sg = (.95-.62*ne)*(.62+.38*sm(.75, .35, fo));
  m = vec3(1.-sg*sm(so, -so*.85, D)-.16*sg*exp(-max(D, 0.)*26.)*(1.-sm(so, -so, D)));
  m = mix(m, vec3(1.-.985*sm(.004, -.003, sym(q+(vn(p*22., 0., 3).xy-.5)*.004, h))), uFlat);
`,
  },
  // Afloat, with a reflection
  afloat: {
    blend: 'mul',
    glsl: `
  vec2 u = rot(.020*S(P6*9.))*(q-vec2(0, .016*h*S(P5*11.)));
  float wy = h*(.018*S(q.x/h*1.3+P5*13.)+.010*S(q.x/h*2.9-P6*17.));
  float fg = mix(.80-.30*vn(vec2(p.x*3., p.y*9.), P5, 7).x, 1., uFlat),
    ab = sm(-.0035, .0055, sym(u, h)),
    up = sm(-.012*h, .016*h, q.y-wy),
    dn = max(wy-q.y, 0.)/h;
  float ri = (vn(vec2(p.x*7., q.y*70./(1.+dn)), P4, 83).x-.5)*h*(.05+.42*dn);
  float re = 1.-sm(-.03*h, (.03+.10*dn)*h, sym(vec2(q.x+ri, (wy-q.y)*1.25+.01*h), h));
  re *= exp(-dn*2.4)*(.35+.8*vn(vec2(p.x*11., q.y*120.), P5, 97).y);
  m = vec3(mix(1.-.86*clamp(re, 0., 1.), 1.-(1.-ab)*(1.03-.42*(1.-uFlat)*sm(.0, .9, q.y/h))*fg*1.12, up));
`,
  },
  // Soft glow
  glow: {
    blend: 'add',
    glsl: `
  m = mix(e, c, .4)*(exp(-max(d, 0.)*16.)*.16+sm(a, -a, d)*.16)*(.5+.8*uLev);
`,
  },
};
