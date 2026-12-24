import type { ShapeOption, SymbolStyle } from '../shapes.ts';

/** The rest of the patterns, symbols and symbol styles (shapes.ts), by the catalogue's families. */
export const MORE_SHAPES: Record<string, ShapeOption> = {
  // ---- Circles

  // Orbits
  orbits: {
    glsl: `
  vec3 s = vec3(0);
  for (int k = 0; k < 6; k++) {
    float K = float(k);
    vec2 q = rot(-.30+.13*K)*(p-vec2(uCx*.6, .0));
    float R = .13+.10*K;
    q.y *= 1.75-.10*K;
    float r = length(q), a = atan(q.y, q.x);
    float hd = fract(a/TAU-P5*float(1+k%2)+K*.37);
    s += mix(e, c, hd)*exp(-abs(r-R)*(150.-60.*hd))*(.05+.75*pow(hd, 7.));
  }
  return s;
`,
  },
  // Labyrinth
  labyrinth: {
    glsl: `
  vec2 q = p-vec2(uCx*.5, .0);
  float r = length(q)*21., k = floor(r), a = atan(q.y, q.x)/TAU+.5;
  vec3 h = h3(ivec3(int(k), 3, 15));
  float d = min(fract(r), 1.-fract(r));
  float gate = abs(fract(a-h.x+.5)-.5)*TAU*k;
  float ln = exp(-d*15.)*step(k, 9.5)*step(1., k+d);
  float w = fract(a-P5*2.-k*.21);
  float wall = exp(-abs(fract(a-h.y+.5)-.5)*TAU*max(k, 1.)*7.)*step(1., k)*step(k, 9.);
  return (mix(e, c, pow(w, 4.))*max(ln*sm(.35, .55, gate), wall*.9))*(.16+.7*pow(w, 5.));
`,
  },
  // Three rings, one shape
  trinity: {
    lib: true,
    glsl: `
  vec2 q = CC;
  float d = 9.;
  for (int i = 0; i < 3; i++) {
    float a = TAU*(float(i)/3.+.25);
    d = min(d, ring(q-.125*vec2(cos(a), sin(a)), .215));
  }
  vec3 f = vec3(0);
  LN(d)
`,
  },
  // Three-cornered knot
  triquetra: {
    lib: true,
    glsl: `
  vec2 q = CC*vec2(1., -1.);
  float d = 9.;
  for (int i = 0; i < 3; i++) {
    float a = TAU*(float(i)/3.+.25);
    vec2 v = q-.17*vec2(cos(a), sin(a));
    float dd = length(q-.17*vec2(cos(a+TAU/3.), sin(a+TAU/3.)))-.30,
      d2 = length(q-.17*vec2(cos(a-TAU/3.), sin(a-TAU/3.)))-.30;
    d = min(d, max(ring(v, .295), min(dd, d2)));
  }
  LN(d)
`,
  },
  // Two circles meeting
  vesica: {
    lib: true,
    glsl: `
  vec2 q = CC;
  float a = length(q-vec2(.17, 0))-.34, k = length(q+vec2(.17, 0))-.34;
  vec3 f = mix(b, e, .6)*FL(max(a, k))*.085*(.5+vn(p*2., P5, 7).x);
  return f+mix(e, c, .4)*GL(min(abs(a), abs(k)))*LI(p);
`,
  },
  // Circles upon circles
  flowerlife: {
    lib: true,
    glsl: `
  vec2 q = CC/.165;
  float d = 9.;
  vec2 g = vec2(q.x+q.y*.57735, q.y*1.1547);
  vec2 i = floor(g);
  for (int y = -1; y <= 2; y++) for (int x = -1; x <= 2; x++) {
    vec2 k = i+vec2(x, y);
    vec2 v = q-vec2(k.x-k.y*.5, k.y*.8660);
    d = min(d, abs(length(v)-1.));
  }
  return mix(e, c, .35)*GL(d*.165)*LI(p)*sm(.62, .18, length(CC));
`,
  },
  // Phases of the moon
  moons: {
    lib: true,
    glsl: `
  vec3 s = vec3(0);
  for (int i = 0; i < 7; i++) {
    float I = float(i)-3.;
    vec2 q = p-vec2(I*.235, .03-.018*I*I);
    float R = .082;
    float x = sign(I)*(4.-abs(I))*.56*R;
    float k = length(q)-R;
    float sh = I == 0. ? -9. : -(length(q-vec2(x, 0.))-R*1.02);
    float d = max(k, sh);
    s += mix(e, c, .4)*(FL(d)*.13*(.6+.7*vn(q*14., 0., 3).x)+GL(k)*.22);
  }
  return s*LI(p);
`,
  },
  // A halo of fine marks
  halo: {
    lib: true,
    glsl: `
  vec2 q = rot(TAU*P5)*CC;
  float r = length(q), a = atan(q.y, q.x);
  float n = abs(fract(a*90./TAU)-.5)*TAU/90.*r;
  float l = .05+.035*sin(a*5.);
  float d = max(n, abs(r-.36)-l);
  return mix(e, c, .4)*(GL(max(d, 0.))*1.1*exp(-abs(r-.36)*9.)+GL(r-.27)*.8)*LI(p);
`,
  },
  // A sundial
  sundial: {
    lib: true,
    glsl: `
  vec2 q = CC;
  float r = length(q), a = atan(q.y, q.x);
  float n = rep(a, TAU/24.)*r;
  float d = min(ring(q, .40), ring(q, .34));
  d = min(d, max(n, abs(r-.37)-.03));
  float g = atan(-uSun.y, -(uSun.x-uCx))+.0;
  float sh = abs(sin((a-g)*.5))*r;
  return mix(e, c, .4)*GL(d)*LI(p)+e*exp(-sh*26.)*sm(.34, .05, r)*.13+c*exp(-r*42.)*.15;
`,
  },
  // Rings off centre
  eccentric: {
    lib: true,
    glsl: `
  float d = 9.;
  vec2 q = CC;
  for (int i = 0; i < 9; i++) {
    float I = float(i), a = TAU*(P5+I*.028);
    d = min(d, ring(q-vec2(cos(a), sin(a))*(.030*I), .05+.047*I));
  }
  LN(d)
`,
  },
  // One great arc
  bigarc: {
    lib: true,
    glsl: `
  vec2 q = p-vec2(uCx*2.2, -1.25);
  float r = length(q)-1.42;
  return mix(e, c, .6)*(exp(-abs(r)*150.)*.38+exp(-max(r, 0.)*7.)*step(0., r)*.045
      +exp(-max(-r, 0.)*18.)*step(r, 0.)*.09)*exp(-abs(p.x-uCx*.4-.35*S(P5))*1.4);
`,
  },
  // Arcs broken into lengths
  arcs: {
    lib: true,
    glsl: `
  vec2 q = CC;
  float r = length(q), a = atan(q.y, q.x)/TAU+.5;
  float k = floor(r*17.);
  vec3 h = h3(ivec3(int(k), 3, 161));
  float f = abs(fract(r*17.)-.5)/17.;
  float s = mod(k, 2.) < 1. ? 1. : -1.;
  float w = fract(a+h.x+s*P5*(1.+floor(h.y*2.)));
  float L = .15+.55*h.z;
  float on = sm(0., .02, w)*sm(L, L-.12, w);
  return mix(e, c, h.y)*exp(-pow(f*95., 2.))*on*.36*step(1., k)*step(k, 10.);
`,
  },
  // A ring of beads
  beads: {
    lib: true,
    glsl: `
  vec2 q = rot(TAU*P5)*CC;
  float r = length(q), a = atan(q.y, q.x)/TAU;
  float n = 33.;
  float i = floor(a*n);
  vec2 k = fold(rot(-PI/n)*q, n)-vec2(.34, 0);
  float R = mod(i+17., 11.) < 1. ? .026 : .017;
  float d = length(k)-R;
  float li = .4+.7*sm(.6, 1., S(a-P6*2.));
  return (mix(b, e, .6)*FL(d)*.17+c*exp(-pow(length(k+vec2(.004, -.004))/(R*.45), 2.))*.25
      +e*exp(-max(d, 0.)*40.)*.05)*li+e*GL(r-.34)*.25;
`,
  },
  // A ring of rings
  ringrings: {
    lib: true,
    glsl: `
  vec2 q = rot(TAU*P5)*CC;
  vec2 k = fold(q, 12.);
  vec2 u = vec2(cos(TAU/12.), sin(TAU/12.))*.215;
  float d = min(ring(k-vec2(.215, 0), .165), min(ring(k-u, .165), ring(k-u*vec2(1, -1), .165)));
  d = min(d, ring(q, .385));
  return mix(e, c, .35)*GL(d)*.85*LI(p);
`,
  },
  // Discs of colour overlapping
  discs: {
    lib: true,
    glsl: `
  vec3 s = vec3(0);
  for (int i = 0; i < 6; i++) {
    vec3 h = h3(ivec3(i, 5, 163));
    vec2 v = p-vec2((h.x-.5)*1.5+.06*S(P5+h.z)+uCx*.3, (h.y-.5)*.7+.05*S(P6+h.x));
    float R = .11+.17*h.z;
    float d = length(v)-R;
    s += mix(b, mix(e, c, h.x), h.y)*(FL(d)*.050+exp(-abs(d)*150.)*.09);
  }
  return s;
`,
  },
  // Rings from two places
  ripplepair: {
    lib: true,
    glsl: `
  float s = 0.;
  for (int i = 0; i < 2; i++) {
    float I = float(i);
    vec2 q = p-vec2(uCx*.4+(I-.5)*.62, -.05+.12*I);
    float r = length(q);
    s += pow(.5+.5*sin(r*62.-TAU*P5*9.), 4.)*exp(-r*2.2);
  }
  return mix(e, c, s*.5)*s*.17*LI(p);
`,
  },

  // ---- Spirals

  // An even spiral
  archim: {
    lib: true,
    glsl: `
  vec2 q = CC;
  float r = length(q), a = atan(q.y, q.x)/TAU;
  float d = rep(r-.052*(a-P5), .052);
  return mix(e, c, .4)*GL(d)*LI(p)*sm(.50, .38, r);
`,
  },
  // The golden spiral
  golden: {
    lib: true,
    glsl: `
  vec2 q = p-vec2(uCx*.6+.06, -.04);
  float r = length(q)+1e-4, a = atan(q.y, q.x);
  float g = log(1.618)/(PI/2.);
  float k = (log(r/.36)-g*a)/(g*TAU);
  float d = abs(fract(k+.5)-.5)*g*TAU*r;
  float o_ = sm(.80, .55, r);
  vec2 v = abs(q);
  return mix(e, c, .45)*(exp(-d*150.)*.42+exp(-d*22.)*.09)*o_*LI(p)+e*GL(rep(a, PI/2.)*r)*.12*o_;
`,
  },
  // A double helix
  helix: {
    lib: true,
    glsl: `
  float x = p.x*1.0, ph = p.x*6.5-TAU*P5*2.;
  float A = .17;
  float y1 = A*sin(ph), y2 = -y1, z = cos(ph);
  float sl = sqrt(1.+pow(A*6.5*z, 2.));
  float d1 = abs(p.y-y1)/sl, d2 = abs(p.y-y2)/sl;
  float rg = rep(p.x, .0605);
  float in_ = step(abs(p.y), abs(y1));
  float zz = .55+.45*z;
  return mix(e, c, zz)*GL(d1)*(.35+.9*zz)+mix(c, e, zz)*GL(d2)*(1.25-.9*zz)
      +e*exp(-rg*260.)*in_*.13*LI(p)*1.4;
`,
  },
  // A nautilus
  nautilus: {
    lib: true,
    glsl: `
  vec2 q = p-vec2(uCx*.6+.05, -.02);
  float r = length(q)+1e-4, a = atan(q.y, q.x);
  float g = .176;
  float k = (log(r/.42)-g*a)/(g*TAU);
  float w = fract(k), turn = floor(k);
  float d = min(w, 1.-w)*g*TAU*r;
  float th = a+TAU*(-turn);
  float cu = abs(fract((a/TAU-.10*sin(w*PI))*15.)-.5)/15.*TAU*r;
  float o_ = sm(.02, -.13, k)*sm(.006, .02, r);
  return mix(e, c, .4)*(GL(d)+GL(cu*1.1)*.55)*o_*LI(p)+mix(b, e, .4)*o_*step(k, 0.)*.030;
`,
  },
  // Arms of a galaxy
  arms: {
    lib: true,
    glsl: `
  vec2 q = p-vec2(uCx*.6, .02);
  q = rot(-.4)*q;
  q.y *= 1.75;
  float r = length(q), a = atan(q.y, q.x);
  float k = .5+.5*cos(2.*a-log(r+.03)*5.2+TAU*P5*2.);
  float n = vn(q*9., P6, 7).x*.6+vn(q*22., P6, 7).y*.4;
  vec3 st = h3(ivec3(ivec2(floor(q*90.)), 167));
  return (mix(b, e, k)*pow(k, 2.)*(.25+1.1*n)*.17
      +c*pow(k, 3.)*step(.972, st.x)*exp(-pow(length(fract(q*90.)-.5)*3., 2.))*.45)*exp(-r*2.6)*sm(.0,
      .12, r)*1.5+c*exp(-r*r*140.)*.17;
`,
  },
  // Dots on a spiral
  dotspiral: {
    lib: true,
    glsl: `
  vec2 q = rot(TAU*P5)*CC;
  vec3 s = vec3(0);
  for (int i = 1; i < 64; i++) {
    float I = float(i), R = .052*sqrt(I);
    float a = I*2.39996;
    float d = length(q-R*vec2(cos(a), sin(a)));
    float z = .0045+.00015*I;
    s += mix(e, c, fract(I*.382))*exp(-pow(d/z, 2.))*(.20+.35*pow(.5+.5*S(I/34.-P6*3.), 2.));
  }
  return s;
`,
  },
  // A scroll of iron
  volute: {
    lib: true,
    glsl: `
  vec2 q = CC;
  vec3 s = vec3(0);
  float d = 9.;
  for (int i = 0; i < 2; i++) {
    float m = i == 0 ? 1. : -1.;
    vec2 v = (q-vec2(.155*m, .035*m))*m;
    v = rot(1.35)*v;
    float r = length(v)+1e-4, a = atan(v.y, v.x);
    float g = .16;
    float k = (log(r/.21)-g*a)/(g*TAU);
    float w = abs(fract(k+.5)-.5)*g*TAU*r;
    d = min(d, k < .12 ? w : 9.);
  }
  return mix(e, c, .4)*(exp(-d*130.)*.36+exp(-d*24.)*.08)*LI(p);
`,
  },
  // Lines drawn into a centre
  vortex: {
    lib: true,
    glsl: `
  vec2 q = p-vec2(uCx*.6, .02);
  float r = length(q)+1e-4, a = atan(q.y, q.x)/TAU;
  float k = a*22.+log(r)*3.6+P5*2.;
  float d = abs(fract(k)-.5)*r*TAU/22.*.9;
  float w = pow(.5+.5*S(log(r)*.9+a*3.-P6*3.), 2.);
  return mix(e, c, w)*GL(d)*sm(.02, .14, r)*exp(-r*1.3)*(.25+1.2*w);
`,
  },
  // A scroll unrolling
  unroll: {
    lib: true,
    glsl: `
  vec2 q = p-vec2(uCx*.4, .0);
  float d = 9.;
  for (int i = 0; i < 5; i++) {
    float I = float(i)-2.;
    float y = q.y-I*.040-.035*sin(q.x*3.+S(P5)*.5+I*.3);
    d = min(d, max(abs(y), abs(q.x)-.42));
  }
  for (int i = 0; i < 2; i++) {
    float m = i == 0 ? 1. : -1.;
    vec2 v = (q-vec2(.42*m, .035*sin(1.26*m+S(P5)*.5)))*vec2(m, m);
    float r = length(v)+1e-4, a = atan(v.y, v.x)/TAU;
    d = min(d, max(rep(r-.026*a, .026), r-.105));
  }
  LN(d)
`,
  },

  // ---- Tiles and polygons

  // Triangles
  triangles: {
    glsl: `
  vec2 q = mat2(1., 0., -.57735, 1.1547)*p*4.4;
  vec2 i = floor(q), f = fract(q);
  float up = step(f.x, f.y);
  vec3 h = h3(ivec3(ivec2(i), int(up)+50));
  float d = min(min(f.x, f.y), min(1.-max(f.x, f.y), abs(f.x-f.y)));
  float g = .5+.5*S(P5*float(2+int(h.x*4.))+h.y);
  return mix(b, e, h.z)*pow(g, 3.)*.85*(.6+.6*h.x)+c*exp(-d*60.)*.10;
`,
  },
  // Overlapping scales
  scales: {
    glsl: `
  vec3 s = vec3(0);
  vec2 q = p*vec2(5., 8.6);
  float t = 0.;
  for (int k = 0; k < 3; k++) {
    float K = float(k);
    float row = floor(q.y)+1.-K+0.;
    vec2 g = vec2(fract(q.x+.5*mod(row, 2.))-.5, (q.y-row)/1.72);
    float r = length(g);
    if (r < .58 && t < .5) {
      vec3 h = h3(ivec3(int(floor(q.x+.5*mod(row, 2.))), int(row), 14));
      float l = .35+.65*S(P5*3.+h.y+p.x*.4);
      s = mix(b, e, h.z)*(.25+.55*l)*sm(.0, .58, r)+c*exp(-abs(r-.54)*42.)*.34*(.4+l);
      t = 1.;
    }
  }
  return s*(.45+.7*vn(p*1.3, P6, 7).x);
`,
  },
  // Triangle within triangle
  nesttri: {
    lib: true,
    glsl: `
  vec2 q = rot(PI/6.)*(p-vec2(uCx*.6, -.04));
  float d = 9.;
  float R = .50;
  for (int i = 0; i < 6; i++) {
    float k = poly(rot(PI/2.+(float(i)*PI))*rot(-PI/6.)*q, 3., R);
    d = min(d, abs(k));
    R *= .5*1.12;
    if (i == 2) R *= .98;
  }
  return mix(e, c, .4)*GL(d)*LI(p);
`,
  },
  // Squares turning inward
  nestsq: {
    lib: true,
    glsl: `
  vec2 q = CC;
  float d = 9., R = .40;
  float a = .10+.03*S(P5);
  for (int i = 0; i < 13; i++) {
    vec2 v = rot(a*float(i))*q;
    d = min(d, abs(max(abs(v.x), abs(v.y))-R));
    R /= cos(a)+sin(a);
  }
  LN(d)
`,
  },
  // Eight-pointed star
  khatam: {
    lib: true,
    glsl: `
  vec2 q = rot(TAU*P5*.0+.02*S(P5))*CC;
  float R = .27;
  float s1 = max(abs(q.x), abs(q.y))-R, s2 = max(abs(q.x+q.y), abs(q.x-q.y))*.7071-R;
  float d = min(abs(s1), abs(s2));
  float o_ = min(s1, s2);
  d = min(d, abs(o_-.045));
  d = min(d, ring(q, .155));
  return mix(e, c, .4)*GL(d)*LI(p)+mix(b, e, .4)*FL(o_)*.03;
`,
  },
  // Stacked cubes
  cubes: {
    lib: true,
    glsl: `
  vec2 q = p*6.2+vec2(0, P5*0.);
  vec2 r = vec2(1., 1.7320);
  vec2 g1 = mod(q, r)-r*.5, g2 = mod(q-r*.5, r)-r*.5;
  vec2 g = dot(g1, g1) < dot(g2, g2) ? g1 : g2;
  vec2 id = q-g;
  vec3 h = h3(ivec3(ivec2(round(id*vec2(2., 1.1547))), 169));
  float a = atan(g.x, g.y)/TAU+.5;
  float f = floor(a*3.);
  float ed = min(rep(a-.0, 1./3.)*TAU*length(g), .5-max(abs(g.x), abs(g.x)*.5+abs(g.y)*.8660));
  float li = f < 1. ? .25 : f < 2. ? 1. : .55;
  float n = .35+.9*S(P6*2.+h.x)*.5+.4*h.y;
  return mix(b, e, li)*li*n*.085*sm(.0, .05, ed)+c*GL(ed/6.2)*.16*LI(p);
`,
  },
  // A prism
  prism: {
    lib: true,
    glsl: `
  vec2 q = p-vec2(uCx*.5, -.03);
  float k = poly(rot(PI/2.)*vec2(q.x, q.y)*vec2(1, 1), 3., .25);
  k = poly(rot(-PI/2.)*q, 3., .25);
  vec3 s = mix(e, c, .5)*GL(k)*.9+b*FL(k)*.035;
  float in_ = abs(q.y-.10*0.-(q.x+.10)*.30+.0);
  s += c*exp(-in_*150.)*step(q.x, -.075)*.26*exp(-abs(q.x)*.7);
  for (int i = 0; i < 5; i++) {
    float I = float(i);
    float y = q.y+.0-(q.x-.07)*(.10-.13*I)*1.-.012+.010*I;
    s += mix(e, mix(b, c, .5), fract(I*.37))*exp(-abs(y)*(46.-14.*min(q.x, 1.)))*sm(.05, .13, q.x)*.13
        *exp(-q.x*.7);
  }
  return s*(.6+.6*vn(p*2., P5, 7).x);
`,
  },
  // Star of David
  sixstar: {
    lib: true,
    glsl: `
  vec2 q = CC;
  float A = poly(rot(PI/2.)*q, 3., .33), B = poly(rot(-PI/2.)*q, 3., .33);
  float d = min(min(abs(A), abs(B)), min(abs(A+.022), abs(B+.022)));
  return mix(e, c, .4)*GL(d)*LI(p)+mix(b, e, .5)*FL(max(A, B))*.04;
`,
  },
  // Tiles of stars
  startile: {
    lib: true,
    glsl: `
  vec2 q = p*4.4+.1*S(P5);
  vec2 g = fract(q)-.5;
  float s = star(g, 8., .46, .62);
  float d = min(abs(s), abs(star(fract(q+.5)-.5, 4., .26, .55)))/4.4;
  vec3 h = h3(ivec3(ivec2(floor(q)), 171));
  return mix(e, c, .35)*GL(d)*.75*LI(p)+mix(b, e, h.x)*FL(s/4.4)*.07*pow(.5+.5*S(P6*3.+h.y), 2.);
`,
  },
  // Facets of a jewel
  facets: {
    lib: true,
    glsl: `
  vec2 q = CC;
  float r = length(q);
  vec2 k = fold(q, 8.);
  k.y = abs(k.y);
  float R = .40;
  float d = abs(k.x-R*.924);
  d = min(d, abs(k.x*.924+k.y*.383-R*.60));
  d = min(d, seg(k, vec2(R*.92, R*.38), vec2(R*.60, .0)));
  d = min(d, seg(k, vec2(R*.92, .0), vec2(R*.60, R*.0)));
  d = min(d, seg(k, vec2(R*.60, .0), vec2(R*.555, R*.23)));
  float in_ = step(k.x, R*.924);
  float f = floor(atan(q.y, q.x)/TAU*16.+.5);
  float gl = pow(.5+.5*S(f*.31+P5*3.), 3.);
  return mix(e, c, .4)*GL(d)*LI(p)+mix(b, c, gl)*in_*(.015+.09*gl)*step(R*.55, r);
`,
  },
  // Crosses fitting together
  plustile: {
    lib: true,
    glsl: `
  vec2 q = rot(.4636)*p*2.236*2.1;
  vec2 g = fract(q)-.5, i = floor(q);
  vec2 P = p*2.1*2.236;
  q = p*7.;
  vec2 k = floor(q);
  float m = mod(k.x+2.*k.y, 5.);
  vec2 c0 = m == 0. ? vec2(0) : m == 1. ? vec2(-1, 0) : m == 4. ? vec2(1, 0) : m == 2. ? vec2(0, -1) :
      vec2(0, 1);
  vec2 v = q-k-.5-c0;
  float s = min(max(abs(v.x)-1.5, abs(v.y)-.5), max(abs(v.x)-.5, abs(v.y)-1.5));
  vec3 h = h3(ivec3(ivec2(k+c0), 173));
  float gl = pow(.5+.5*S(P5*3.+h.x), 3.);
  return mix(e, c, .35)*GL(s/7.)*.8*LI(p)+mix(b, e, h.y)*gl*.075*sm(-.02, -.12, s);
`,
  },
  // Octagons and squares
  octagons: {
    lib: true,
    glsl: `
  vec2 q = p*4.6+vec2(.1*S(P5), 0.);
  vec2 g = abs(fract(q)-.5);
  float o_ = max(max(g.x, g.y)-.46, (g.x+g.y)*.7071-.46);
  vec2 k = abs(fract(q+.5)-.5);
  float sq = (k.x+k.y)*.7071-.185;
  vec3 h = h3(ivec3(ivec2(floor(q+.5)), 177));
  return mix(e, c, .35)*GL(min(abs(o_), abs(sq))/4.6)*.85*LI(p)+mix(e, c, h.x)*FL((sq+.03)/4.6)*.11*pow(.5
      +.5*S(P6*3.+h.y), 2.);
`,
  },
  // Herringbone
  herring: {
    lib: true,
    glsl: `
  vec2 q = rot(.785)*p*8.;
  vec2 i = floor(q);
  float m = mod(i.x-i.y, 4.);
  vec2 f = q-i;
  float d = m < 1. ? min(min(f.y, 1.-f.y), f.x) : m < 2. ? min(min(f.y, 1.-f.y), 1.-f.x) : m < 3. ?
      min(min(f.x, 1.-f.x), 1.-f.y) : min(min(f.x, 1.-f.x), f.y);
  vec2 id = m < 1. ? i : m < 2. ? i-vec2(1, 0) : m < 3. ? i-vec2(0, 1)+vec2(0, 1) : i+vec2(0, 1);
  vec3 h = h3(ivec3(ivec2(id), m < 2. ? 179 : 180));
  float gl = pow(.5+.5*S(P5*3.+h.x), 2.);
  return mix(b, e, h.y)*(.02+.075*gl)*sm(.02, .10, d)*(m < 2. ? 1. : .55)+c*GL(d/8.)*.10*LI(p);
`,
  },
  // Folded paper
  paperfold: {
    lib: true,
    glsl: `
  vec2 q = p*vec2(3.2, 2.6);
  vec2 i = floor(q), f = fract(q);
  bool u = mod(i.x+i.y, 2.) < 1.;
  float t = u ? f.x+f.y-1. : f.x-f.y;
  float s = t > 0. ? 1. : 0.;
  vec3 h = h3(ivec3(ivec2(i), 181+int(s)));
  float gl = .5+.5*S(P5*2.+h.x+.15*(f.x+f.y));
  float gr = u ? f.x : f.y;
  return mix(b, mix(e, c, h.z*.5), gl)*(.018+.085*gl*gl)*(.55+.6*gr);
`,
  },
  // Hexagon within hexagon
  hexrings: {
    lib: true,
    glsl: `
  vec2 q = rot(PI/6.+.05*S(P5))*CC;
  float k = poly(q, 6., 1.);
  float R = k+cos(PI/6.);
  float d = rep(R, .052);
  float i = floor(R/.052+.5);
  float w = pow(.5+.5*S(i*.11-P6*3.), 2.);
  return mix(e, c, w)*GL(d)*(.25+1.1*w)*sm(.50, .30, R)*step(.03, R);
`,
  },
  // Diamonds, large and small
  diamonds: {
    lib: true,
    glsl: `
  vec2 q = p*vec2(3.4, 2.1);
  q = vec2(q.x+q.y, q.x-q.y);
  vec2 i = floor(q), f = fract(q);
  vec3 h = h3(ivec3(ivec2(i), 183));
  if (h.x > .55) {
    f = fract(f*2.);
    h = h3(ivec3(ivec2(floor(q*2.)), 185));
  }
  float d = min(min(f.x, 1.-f.x), min(f.y, 1.-f.y));
  float gl = pow(.5+.5*S(P5*3.+h.y), 3.);
  return mix(b, e, h.z)*(.01+.09*gl)*sm(.03, .12, d)+mix(e, c, .4)*GL(d*.16)*.55*LI(p);
`,
  },

  // ---- Lines

  // Contour lines
  contour: {
    glsl: `
  vec3 w = vn(p*1.1, P5, 5);
  float n = vn(p*1.7+w.xy*1.2, P6, 5).x*11.;
  float d = abs(fract(n)-.5)/max(fwidth(n), .0001);
  float M = mod(floor(n), 4.) < 1. ? 1. : .45;
  return mix(e, c, .5)*sm(1.3, .2, d)*.42*M+b*fract(n)*.25;
`,
  },
  // Level lines
  levels: {
    lib: true,
    glsl: `
  float s = 0.;
  vec3 l = vec3(0);
  for (int i = 0; i < 11; i++) {
    float I = float(i);
    vec3 h = h3(ivec3(i, 7, 187));
    float y = -.46+.09*I+.05*(h.x-.5);
    float x = (p.x-(h.y-.5)*1.4-.10*S(P5+h.z))/(.35+.6*h.z);
    l += mix(e, c, h.x)*GL(p.y-y)*exp(-x*x*3.);
  }
  return l*.95;
`,
  },
  // Organ pipes
  pipes: {
    lib: true,
    glsl: `
  float X = (p.x-uCx*.4)*13.+.5;
  float i = floor(X), x = (fract(X)-.5);
  float H = .34-.030*abs(mod(i+5., 10.)-5.)*1.9+.02*hsh(i, 23.);
  float in_ = step(abs(p.x-uCx*.4), .62);
  float bd = sm(.46, .36, abs(x))*sm(.012, -.012, p.y-H);
  float sh = exp(-pow((x-.12)*7., 2.))*.8+.22;
  float gl = .35+.9*pow(.5+.5*S(P5*3.+hsh(i, 24.)), 2.);
  float mo = sm(.10, .05, length(vec2(x, (p.y-H+.36)*7.)));
  return in_*mix(b, c, sh*.6)*bd*sh*gl*.17*(1.-.8*mo)*sm(-.55, -.1, p.y+.1);
`,
  },
  // Wave upon wave
  wavestack: {
    lib: true,
    glsl: `
  vec3 s = vec3(0);
  for (int i = 0; i < 11; i++) {
    float I = float(i);
    float y = -.40+.075*I+.045*sin(p.x*(2.6+.12*I)+TAU*(P5+I*.07))+.02*sin(p.x*6.-TAU*(P6*2.-I*.11));
    float w = .5+.5*S(I*.09-P6*3.+p.x*.3);
    s += mix(e, c, w)*GL(p.y-y)*(.15+.85*w*w);
  }
  return s*.9;
`,
  },
  // A figure drawn by a pendulum
  lissajous: {
    lib: true,
    glsl: `
  vec2 q = CC;
  float d = 9.;
  vec2 a = vec2(0);
  float f = TAU*P5;
  for (int i = 0; i <= 90; i++) {
    float t = TAU*float(i)/90.;
    vec2 k = vec2(.44*sin(3.*t+f), .34*sin(2.*t));
    if (i > 0) d = min(d, seg(q, a, k));
    a = k;
  }
  LN(d)
`,
  },
  // Lines of music
  staves: {
    lib: true,
    glsl: `
  float x = p.x-uCx*.3;
  float w = .07*sin(x*2.6+TAU*P5)+.03*sin(x*5.1-TAU*P6);
  float y = p.y-w-.02;
  float sp = .030*(1.+.35*sin(x*1.4+1.));
  float d = 9.;
  for (int i = 0; i < 5; i++) d = min(d, abs(y-(float(i)-2.)*sp));
  vec3 s = mix(e, c, .3)*GL(d)*LI(p);
  for (int i = 0; i < 9; i++) {
    vec3 h = h3(ivec3(i, 9, 189));
    float X = -.78+.19*float(i)+.05*h.x;
    float W = .07*sin(X*2.6+TAU*P5)+.03*sin(X*5.1-TAU*P6)+.02;
    float S_ = .030*(1.+.35*sin(X*1.4+1.));
    vec2 v = rot(-.35)*(vec2(x-X, p.y-W-(floor(h.y*7.)-3.)*.5*S_));
    s += c*exp(-pow(length(v*vec2(.78, 1.15))/(.013), 4.))*.34*(.4+.8*h.z);
    s += e*exp(-abs(x-X-.011)*300.)*step(p.y-W-(floor(h.y*7.)-3.)*.5*S_, .085)*step(0., p.y-W
        -(floor(h.y*7.)-3.)*.5*S_)*.22;
  }
  return s;
`,
  },
  // Zigzags
  zigzag: {
    lib: true,
    glsl: `
  float t = abs(fract(p.x*1.9+uCx)-.5)*2.;
  float y = p.y-.16*t;
  float d = rep(y, .062);
  float i = floor(y/.062+.5);
  float w = pow(.5+.5*S(i*.13+P5*2.), 2.);
  return mix(e, c, w)*GL(d*.96)*(.12+1.05*w)*LI(p);
`,
  },
  // A braid
  braid: {
    lib: true,
    glsl: `
  vec3 s = vec3(0);
  float x = p.x*7.-TAU*P5;
  float d[3];
  float z[3];
  for (int i = 0; i < 3; i++) {
    float a = x+TAU*float(i)/3.;
    float y = .115*sin(a), sl = sqrt(1.+pow(.115*7.*cos(a), 2.));
    d[i] = abs(p.y-.01-y)/sl;
    z[i] = sin(2.*a);
  }
  for (int i = 0; i < 3; i++) {
    float hid = 0.;
    for (int j = 0; j < 3; j++) if (j != i && z[j] > z[i]) hid = max(hid, sm(.046, .036, d[j]));
    float bd = sm(.036, .024, d[i]);
    s += (mix(b, e, .5)*bd*.075*(.4+.9*vn(vec2(p.x*20., d[i]*160.), 0., 3).x)
        +mix(e, c, .4)*GL(d[i]-.031)*.8)*(1.-hid);
  }
  return s*LI(p)*1.1;
`,
  },
  // Knotwork
  knotwork: {
    lib: true,
    glsl: `
  vec2 q = rot(.785)*(p+vec2(.0, .01))*5.2;
  vec2 i = floor(q), f = fract(q)-.5;
  bool o_ = mod(i.x+i.y, 2.) < 1.;
  vec2 g = o_ ? f : f.yx;
  float a = abs(abs(g.x)-.23), k = abs(abs(g.y)-.23);
  float hid = sm(.17, .13, abs(abs(g.x)-.23));
  float over = GL(a/5.2*1.1-.012), und = GL(k/5.2*1.1-.012)*(1.-sm(.13, .11, a));
  return mix(e, c, .4)*(over+und)*.62*LI(p)*sm(.55, .25, abs(p.y));
`,
  },
  // Slanting lines
  diag: {
    lib: true,
    glsl: `
  vec2 q = rot(.62)*p;
  vec3 s = vec3(0);
  for (int k = 0; k < 2; k++) {
    float K = float(k);
    float X = q.x*(9.+7.*K)+K*3.;
    float i = floor(X);
    vec3 h = h3(ivec3(int(i), k, 191));
    float d = abs(fract(X)-.5-.5*(h.x-.5))/(9.+7.*K);
    float y = q.y-(h.y-.5)*1.5-.25*S(P5+h.z);
    s += mix(e, c, h.z)*GL(d)*exp(-pow(y/(.18+.35*h.z), 2.))*.9;
  }
  return s;
`,
  },
  // Curves made of straight lines
  stringart: {
    lib: true,
    glsl: `
  vec2 q = p-vec2(uCx*.4, -.02);
  q.x = abs(q.x);
  vec3 s = vec3(0);
  for (int i = 0; i <= 15; i++) {
    float t = float(i)/15.;
    vec2 a = vec2(.0, .44-.88*t*1.), k = vec2(.72*t, -.44);
    float d = seg(q, vec2(0, .46-.9*t), vec2(.74*t, -.44));
    float w = .5+.5*S(t-P5*2.);
    s += mix(e, c, w)*(exp(-d*300.)*.26+exp(-d*40.)*.03)*(.25+.9*w*w);
  }
  return s;
`,
  },
  // Into the distance
  tunnel: {
    lib: true,
    glsl: `
  vec2 q = p-vec2(uCx*.6, .02);
  float r = max(abs(q.x)*.62, abs(q.y));
  float z = log2(max(r, .004));
  float d = abs(fract(z*2.6-P5*2.)-.5)*r*.27;
  float cn = abs(abs(q.x)*.62-abs(q.y))*.85;
  return mix(e, c, .4)*(GL(d)*.9+GL(cn)*.7)*sm(.02, .12, r)*LI(p)+c*exp(-dot(q, q)*150.)*.13;
`,
  },
  // A fan of lines
  fan: {
    lib: true,
    glsl: `
  vec2 q = p-vec2(uCx*.8, -.62);
  float r = length(q), a = atan(q.x, q.y);
  float n = a*19.;
  float i = floor(n);
  vec3 h = h3(ivec3(int(i), 11, 193));
  float d = abs(fract(n)-.5)/19.*r;
  float w = pow(.5+.5*S(P5*2.+i*.07), 2.);
  return mix(e, c, w)*GL(d)*(.10+1.05*w)*sm(1.4, .35, abs(a))*exp(-r*.8)*1.5*(.5+.6*h.x);
`,
  },
  // Two fans crossing
  moire: {
    lib: true,
    glsl: `
  vec2 a = p-vec2(-.75, -.7), k = p-vec2(.75+.05*S(P5), -.7);
  float x = .5+.5*sin(atan(a.x, a.y)*120.), y = .5+.5*sin(atan(k.x, k.y)*120.);
  float m = x*y;
  return mix(e, c, m)*(pow(x, 6.)+pow(y, 6.))*.030+c*pow(m, 5.)*.13*LI(p);
`,
  },
  // Lines meeting far away
  road: {
    lib: true,
    glsl: `
  vec2 q = p-vec2(uCx*.8, .10);
  float y = -q.y;
  float X = q.x/max(y, .004);
  float d = rep(X-.0, .42)*max(y, 0.);
  float z = .10/max(y, .004);
  float h = abs(fract(z*1.6-P5*0.)-.5)/1.6*y*y/.10;
  float gr = sm(.0, .10, y);
  return (mix(e, c, .4)*GL(d*.9)*gr+e*GL(h)*.35*gr)*LI(p)+mix(e, c, .6)*GL(q.y)*exp(-abs(q.x)*2.2)*.9;
`,
  },
  // The shape of a sound
  soundwave: {
    lib: true,
    glsl: `
  float X = p.x*42.;
  float i = floor(X);
  float en = exp(-pow((p.x-uCx*.3)/.52, 2.));
  float A = (.05+.33*vn(vec2(i*.16, 1.), P5, 13).x*vn(vec2(i*.55, 5.), P6, 17).y*1.6)*en;
  float d = length(vec2((fract(X)-.5)/42., max(abs(p.y)-A, 0.)));
  return mix(e, c, exp(-abs(p.y)*7.))*(exp(-pow(d*260., 2.))*.24+exp(-d*60.)*.04);
`,
  },
  // A grid that bends
  warpgrid: {
    lib: true,
    glsl: `
  vec2 q = p-vec2(uCx*.6, .02);
  float r = length(q);
  q *= 1.-.42*exp(-r*r*9.)*(1.+.15*S(P5));
  q += .02*vec2(S(P5+q.y), S(P6+q.x));
  float d = min(rep(q.x, .075), rep(q.y, .075));
  return mix(e, c, exp(-r*4.))*GL(d)*.75*(.25+1.3*exp(-r*3.2))*LI(p)*1.2;
`,
  },

  // ---- Nature

  // A snowflake
  snowflake: {
    lib: true,
    glsl: `
  vec2 q = rot(.05*S(P5))*CC;
  vec2 k = fold(q, 6.);
  k.y = abs(k.y);
  float d = max(k.y, k.x-.40);
  for (int i = 0; i < 5; i++) {
    float x = .09+.065*float(i), l = .10-.03*abs(float(i)-1.6);
    d = min(d, seg(k, vec2(x, 0), vec2(x+l*.5, l*.866)));
  }
  d = min(d, abs(poly(q, 6., .07)));
  LN(d)
`,
  },
  // Veins of a leaf
  veins: {
    lib: true,
    glsl: `
  vec2 q = rot(.55)*(p-vec2(uCx*.6, .0));
  float u = (q.x+.46)/.92;
  float W = .21*pow(max(sin(PI*clamp(u, 0., 1.)), 0.), .75)*(1.15-.35*u);
  float o_ = step(0., u)*step(u, 1.);
  float d = max(abs(q.y), abs(q.x+.03)-.50);
  float d2 = abs(abs(q.y)-W);
  float k = q.x*9.-abs(q.y)*7.;
  float v = abs(fract(k)-.5)/11.4;
  float in_ = step(abs(q.y), W)*o_;
  return (mix(e, c, .4)*(GL(d)+(GL(d2)*.8*o_+GL(v)*.6*in_))+b*in_*.03)*LI(p);
`,
  },
  // A dandelion clock
  seedclock: {
    lib: true,
    glsl: `
  vec2 q = p-vec2(uCx*.7, .06);
  vec3 s = vec3(0);
  float r = length(q);
  for (int k = 0; k < 2; k++) {
    float n = k == 0 ? 22. : 15., R = k == 0 ? .27 : .17;
    vec2 v = fold(rot(float(k)*.2+.02*S(P5))*q, n);
    s += mix(e, c, .3)*GL(max(abs(v.y), v.x-R))*.55*step(.02, v.x);
    vec2 u = v-vec2(R, 0);
    float a = atan(u.y, u.x), ru = length(u);
    float f = pow(.5+.5*cos(a*9.), 8.);
    s += c*f*sm(.055, .0, ru)*step(-.6, cos(a))*.19;
  }
  s += e*GL(max(abs(q.x-.05*q.y*q.y), q.y))*.8+c*exp(-r*r*2600.)*.3;
  return s*LI(p);
`,
  },
  // A scallop shell
  shell: {
    lib: true,
    glsl: `
  vec2 q = p-vec2(uCx*.6, -.26);
  float r = length(q), a = atan(q.x, q.y);
  float R = .50*(1.-.10*a*a)*(1.+.022*abs(sin(a*7.5)));
  float in_ = sm(.004, -.004, r-R)*sm(1.12, 1.06, abs(a));
  float rib = rep(a, .209)*r;
  float gr = abs(fract(r*13.)-.5)/13.;
  float ed = max(r-R, abs(a)-1.10);
  return (mix(e, c, .4)*(GL(max(rib, 0.))*.75+GL(gr)*.22)*in_+mix(e, c, .4)*GL(r-R)*step(abs(a), 1.1)
      +b*in_*.03)*LI(p)*sm(.0, .06, r);
`,
  },
  // The fish
  fishsign: {
    lib: true,
    glsl: `
  vec2 q = p-vec2(uCx*.6, .0);
  q.x = -q.x;
  float d1 = max(abs(length(q-vec2(0, -.27))-.42), 0.), d2 = abs(length(q-vec2(0, .27))-.42);
  float s1 = step(0., q.y), x = q.x;
  float e1 = q.y > -.16 ? d1 : 9., e2 = q.y < .16 ? d2 : 9.;
  float lim = step(x, .47)*step(-.33, x)*(x > .30 ? sm(.155, .105, abs(q.y)) : 1.);
  float a = (q.y >= 0. || x > .30) ? d1 : 9., k = (q.y <= 0. || x > .30) ? d2 : 9.;
  return mix(e, c, .4)*(exp(-min(a, k)*140.)*.42+exp(-min(a, k)*24.)*.09)*lim*LI(p);
`,
  },
  // An ear of wheat
  wheatear: {
    lib: true,
    glsl: `
  vec2 q = rot(-.22+.02*S(P5))*(p-vec2(uCx*.6, -.46));
  q.x += .12*q.y*q.y;
  float d = max(abs(q.x), max(-q.y, q.y-.28));
  vec3 s = mix(e, c, .3)*GL(d)*.9;
  for (int i = 0; i < 7; i++) {
    float I = float(i);
    vec2 v = vec2(abs(q.x), q.y-.24-.052*I);
    float lf = leaf(rot(.55)*(v-vec2(.004, 0)), .095-.004*I, .022);
    s += mix(e, c, .4)*GL(lf)*.65+mix(b, e, .7)*FL(lf)*.05;
    s += e*GL(seg(v, vec2(.05, .075), vec2(.12, .28)))*.30;
  }
  return s*LI(p);
`,
  },
  // A rose drawn in one line
  rosecurve: {
    lib: true,
    glsl: `
  vec2 q = rot(TAU*P5)*CC;
  float r = length(q), a = atan(q.y, q.x);
  float d = 9.;
  for (int i = 0; i < 3; i++) {
    float R = .40-.09*float(i);
    float f = R*abs(cos(a*2.5+float(i)*.35));
    d = min(d, abs(r-f)/sqrt(1.+pow(2.5*R*sin(a*2.5+float(i)*.35)/max(r, .05), 2.)));
  }
  LN(d)
`,
  },
  // Patterns in still water
  interfere: {
    lib: true,
    glsl: `
  float s = 0.;
  for (int i = 0; i < 5; i++) {
    float a = TAU*(float(i)/5.+.05);
    s += sin(dot(p, vec2(cos(a), sin(a)))*44.+TAU*P5*2.*(mod(float(i), 2.) < 1. ? 1. : -1.));
  }
  s = s/5.;
  return mix(e, c, sm(.2, .7, s))*pow(sm(.0, .75, s), 2.)*.25*LI(p);
`,
  },
  // Gold in the cracks
  kintsugi: {
    lib: true,
    glsl: `
  vec2 q = p*1.5+vec2(uCx, 0.);
  q += .10*(vn(p*7., 0., 3).xy-.5);
  vec3 v = vor(q, .13);
  float w = .012+.020*vn(p*5., 0., 3).x;
  float gl = .35+1.1*pow(vn(p*2.+5., P5, 9).x, 2.)*1.6;
  return mix(e, c, .45)*(sm(w, w*.2, v.x*.5)*.30+exp(-v.x*13.)*.055)*gl+b*v.y*.022;
`,
  },
  // A web catching light
  webline: {
    lib: true,
    glsl: `
  vec2 q = p-vec2(uCx > 0. ? .40 : -.40, .16);
  q += .006*vec2(S(P5+q.y), S(P6+q.x));
  float r = length(q), a = atan(q.y, q.x);
  float n = 15., A = a*n/TAU+.12*sin(a*3.);
  float f = fract(A)-.5;
  float sp = (.5-abs(f))*TAU/n*r;
  float R = r*(1.-.15*(1.-4.*f*f));
  float k = log2(R+.05)*5.;
  float ri = (.5-abs(fract(k)-.5))*(R+.05)/5.*.7;
  float dw = pow(.5+.5*sin(a*61.+R*150.), 14.)*exp(-ri*380.);
  return mix(e, c, .3)*(exp(-sp*420.)*.22+exp(-ri*420.)*.18)*LI(p)+c*dw*.30*LI(p+2.);
`,
  },
  // A tree of light
  treeline: {
    lib: true,
    glsl: `
  vec2 q = p-vec2(uCx*.6, -.46);
  float d = tree(q, .27, .44, .010);
  return mix(e, c, .4)*(exp(-max(d, 0.)*190.)*.30+exp(-max(d, 0.)*26.)*.075)*LI(p)*1.2;
`,
  },
  // Ridge behind ridge
  ridges: {
    lib: true,
    glsl: `
  vec3 s = vec3(0);
  float cov = 1.;
  for (int i = 0; i < 15; i++) {
    float I = float(i);
    float en = exp(-pow((p.x-uCx*.4)/.34, 2.));
    float x = p.x*9.+I*3.7;
    float n = vn(vec2(x, I), P5, 5).x*.7+vn(vec2(x*2.6, I+9.), P6, 7).y*.4;
    float y = -.42+.053*I+en*.20*n*n+.006*n;
    float u = p.y-y;
    s += cov*mix(e, c, .35)*GL(max(u, 0.)+max(-u, 0.))*.95;
    cov *= sm(-.002, .004, u);
    if (cov < .01) break;
  }
  return s*sm(.85, .45, abs(p.x-uCx*.2))*LI(p);
`,
  },
  // A feather in line
  plumel: {
    lib: true,
    glsl: `
  vec2 q = rot(-.9+.03*S(P5))*(p-vec2(uCx*.6, .0));
  q.x += .22*q.y*q.y;
  float u = clamp(q.y+.45, 0., 1.)/.9;
  float W = .135*pow(max(sin(PI*pow(u*.95+.02, .75)), 0.), .65)*step(u, 1.);
  float br = abs(fract((q.y-abs(q.x)*.95)*30.)-.5)/41.;
  float in_ = step(abs(q.x), W);
  return mix(e, c, .4)*(GL(max(abs(q.x), abs(q.y+.05)-.52))+GL(br)*.62*in_)*LI(p);
`,
  },
  // Living cells
  cells: {
    lib: true,
    glsl: `
  vec2 q = p*3.1;
  vec3 v = vor(q, P5);
  vec2 k = q;
  return mix(e, c, .3)*exp(-pow((v.x-.13)*17., 2.))*.17*LI(p)+mix(b, e, v.y)*sm(.12, .5, v.x)*.055*(.4
      +v.z);
`,
  },

  // ---- Buildings

  // Under the dome
  domeribs: {
    lib: true,
    glsl: `
  vec2 q = p-vec2(uCx*.6, .03);
  float r = length(q), a = atan(q.y, q.x);
  float d = rep(a, TAU/24.)*r;
  float k = log2(r+.02);
  float ri = abs(fract(k*2.6)-.5)*(r+.02)/2.6*.69;
  float in_ = step(.085, r);
  return mix(e, c, .4)*(GL(d)*.75+GL(ri)*.55)*in_*exp(-r*.9)*LI(p)*1.2+c*GL(r-.085)*.9
      +e*sm(.085, .06, r)*.09;
`,
  },
  // Tracery
  tracery: {
    lib: true,
    glsl: `
  vec2 q = p-vec2(uCx*.5, -.06);
  float o_ = max(arch(q, .20), -q.y-.42);
  float d = abs(o_);
  d = min(d, max(ring(q-vec2(0, .165), .092), o_));
  vec2 k = fold(rot(PI/2.)*(q-vec2(0, .165)), 4.);
  d = min(d, max(ring(k-vec2(.042, 0), .036), 0.));
  vec2 v = vec2(abs(q.x)-.100, q.y+.02);
  float s2 = max(arch(v, .049), -q.y-.42);
  d = min(d, abs(s2));
  vec2 u = vec2(abs(v.x)-.049, v.y+.05);
  d = min(d, max(abs(v.x), max(v.y-.03, -q.y-.42)));
  return mix(e, c, .4)*GL(d)*LI(p)+b*FL(o_)*.03;
`,
  },
  // Arches in line
  arcadel: {
    lib: true,
    glsl: `
  float x = (fract(p.x*2.1+uCx)-.5)/2.1;
  float y = p.y-.02;
  float d = abs(rnd(vec2(x, y), .17, -.9));
  d = min(d, abs(rnd(vec2(x, y), .145, -.9)));
  vec2 q = vec2(abs(x)-.238, y+.02);
  d = min(d, max(abs(abs(q.x)-.045), abs(y+.01)-.012));
  d = min(d, abs(y-.235));
  d = min(d, abs(y-.26));
  LN(d)
`,
  },
  // Arch behind arch
  vaultline: {
    lib: true,
    glsl: `
  vec2 q = p-vec2(uCx*.6, -.14);
  vec3 s = vec3(0);
  for (int i = 0; i < 9; i++) {
    float z = fract(float(i)/9.+P5);
    float sc = .055*pow(14., z);
    float d = abs(rnd(q-vec2(0, .02), sc, -9.));
    d = max(d, -(q.y+sc*1.3));
    s += mix(c, e, z)*GL(d)*sm(.0, .12, z)*sm(1., .80, z);
  }
  return s*LI(p)*1.1+c*exp(-dot(q, q)*90.)*.10;
`,
  },
  // Cables of a bridge
  cables: {
    lib: true,
    glsl: `
  vec2 q = p-vec2(uCx*.8, -.22);
  float d = max(abs(abs(q.x)-.016), max(-q.y-.3, q.y-.62));
  float x = abs(q.x);
  float dk = abs(q.y+.0);
  vec3 s = mix(e, c, .4)*(GL(d)+GL(dk)*.8);
  for (int i = 0; i < 13; i++) {
    float I = float(i)+1.;
    float k = seg(vec2(x, q.y), vec2(.016, .60-.028*I), vec2(.10*I, 0.));
    float w = .5+.5*S(I*.08-P5*2.);
    s += mix(e, c, w)*(exp(-k*330.)*.22+exp(-k*40.)*.025)*(.25+.9*w);
  }
  return s*LI(p)*1.15;
`,
  },
  // Columns in line
  colline: {
    lib: true,
    glsl: `
  float x = (fract(p.x*2.3+.5+uCx*.3)-.5)/2.3;
  float d = 9.;
  for (int i = 0; i < 4; i++) d = min(d, max(abs(abs(x)-.012-.016*float(i)), abs(p.y+.04)-.36));
  d = min(d, max(abs(abs(p.y+.04)-.375), abs(x)-.080));
  d = min(d, max(abs(abs(p.y+.04)-.395), abs(x)-.092));
  d = min(d, abs(abs(p.y+.04)-.415));
  LN(d)
`,
  },
  // Door beyond door
  doorsl: {
    lib: true,
    glsl: `
  vec2 q = p-vec2(uCx*.6, -.04);
  vec3 s = vec3(0);
  for (int i = 0; i < 8; i++) {
    float z = fract(float(i)/8.+P5);
    float sc = .05*pow(16., z);
    float d = abs(max(abs(q.x)-sc*.52, abs(q.y)-sc));
    s += mix(c, e, z)*GL(d)*sm(.0, .1, z)*sm(1., .8, z);
  }
  return s*LI(p)*1.1+c*exp(-dot(q, q)*120.)*.12;
`,
  },
  // Steps rising
  steps: {
    lib: true,
    glsl: `
  vec2 q = p-vec2(uCx*.3, 0.);
  vec3 s = vec3(0);
  float k = (q.x+.75)/.115;
  float i = floor(k);
  float y = -.42+.062*i;
  float d = min(max(abs(q.y-y), 0.), abs(q.x+.75-.115*i)+max(max(y-.062-q.y, q.y-y), 0.));
  d = min(d, abs(q.x+.75-.115*(i+1.))+max(max(y-q.y, q.y-y-.062), 0.));
  float w = pow(.5+.5*S(i*.06-P5*3.), 3.);
  return mix(e, c, w)*GL(d)*(.25+1.1*w)+e*step(q.y, y)*exp(-(y-q.y)*9.)*.05*w;
`,
  },

  // ---- Signs

  // Cross within cross
  nestcross: {
    lib: true,
    glsl: `
  vec2 q = p-vec2(uCx*.6, .05);
  float k = min(max(abs(q.x)-.0, abs(q.y+.06)-.30), max(abs(q.x)-.20, abs(q.y-.07)));
  k = min(length(vec2(q.x, max(abs(q.y+.06)-.28, 0.))), length(vec2(max(abs(q.x)-.18, 0.), q.y-.07)));
  float d = rep(k-.012, .048);
  float i = floor((k-.012)/.048+.5);
  float w = pow(.5+.5*S(i*.12-P5*3.), 2.);
  return mix(e, c, w)*GL(d)*(.2+1.1*w)*exp(-k*3.2)*step(.0, k-.0)*1.1;
`,
  },
  // Chi-Rho
  chirho: {
    lib: true,
    glsl: `
  vec2 q = p-vec2(uCx*.6, .0);
  float d = max(abs(abs(q.x)-.014), abs(q.y)-.36);
  d = min(d, max(max(abs(length(q-vec2(.014, .255))-.105), 0.), -q.x+.014));
  vec2 v = rot(.72)*(q+vec2(0, .05)), u = rot(-.72)*(q+vec2(0, .05));
  d = min(d, max(abs(abs(v.x)-.014), abs(v.y)-.29));
  d = min(d, max(abs(abs(u.x)-.014), abs(u.y)-.29));
  d = min(d, ring(q, .43));
  LN(d)
`,
  },
  // Celtic cross
  celticc: {
    lib: true,
    glsl: `
  vec2 q = p-vec2(uCx*.6, .06);
  float w = .036;
  float a = min(max(abs(q.x)-w-.03*abs(q.y), max(q.y-.30, -q.y-.44)),
      max(abs(q.y)-w-.03*abs(q.x), abs(q.x)-.24));
  float rg = abs(length(q)-.165)-.018;
  float u = min(a, rg);
  float d = abs(u);
  d = min(d, max(ring(q, .030), 0.));
  return mix(e, c, .4)*GL(d)*LI(p)+b*FL(u)*.045;
`,
  },
  // Five crosses
  jerusalem: {
    lib: true,
    glsl: `
  vec2 q = p-vec2(uCx*.6, .02);
  float a = min(max(abs(q.x)-.020, abs(q.y)-.30), max(abs(q.y)-.020, abs(q.x)-.30));
  vec2 t = abs(q);
  t = t.x > t.y ? t : t.yx;
  a = min(a, max(abs(t.x-.30)-.020, t.y-.075));
  vec2 v = abs(q)-.165;
  float k = min(max(abs(v.x)-.013, abs(v.y)-.060), max(abs(v.y)-.013, abs(v.x)-.060));
  float u = min(a, k);
  return mix(e, c, .4)*GL(u)*LI(p)+mix(b, e, .5)*FL(u)*.055;
`,
  },
  // A crown in line
  crownl: {
    lib: true,
    glsl: `
  vec2 q = p-vec2(uCx*.6, -.06);
  float x = (q.x+.30)/.12;
  float i = clamp(floor(x), 0., 4.);
  float f = abs(x-i-.5)*2.;
  float H = .12+.13*(1.-.18*abs(i-2.));
  float y = mix(H, .03, pow(f, .75));
  float in_ = step(abs(q.x), .30);
  float d = abs(q.y-y)/sqrt(1.+9.*pow(H, 1.)*.8);
  d = in_ > .5 ? d : 9.;
  d = min(d, max(abs(abs(q.y+.12)-.022), abs(q.x)-.30));
  d = min(d, max(abs(abs(q.x)-.30), max(-q.y-.14, q.y-.03)));
  vec2 v = vec2((x-i-.5)*.12, q.y-H-.022);
  d = min(d, ring(v, .016)+(abs(x-2.5) > 2.5 ? 9. : 0.));
  vec2 g = vec2(rep(q.x, .10), q.y+.12);
  d = min(d, (g.x+abs(g.y)-.013)*.7+step(.29, abs(q.x))*9.);
  LN(max(d, 0.))
`,
  },
  // An anchor in line
  anchorl: {
    lib: true,
    glsl: `
  vec2 q = p-vec2(uCx*.6, .02);
  float d = ring(q-vec2(0, .29), .045);
  d = min(d, max(abs(abs(q.x)-.011), max(q.y-.245, -q.y-.27)));
  d = min(d, max(abs(abs(q.y-.17)-.010), abs(q.x)-.13));
  vec2 v = q-vec2(0, -.04);
  float a = atan(v.x, -v.y);
  d = min(d, max(abs(abs(length(v)-.25)-.010), (abs(a)-1.12)*.25));
  vec2 u = vec2(abs(q.x)-.225, q.y+.140);
  d = min(d, abs(max(abs(u.x)*1.1+(u.y)*.7-.045, -u.y-.02)));
  LN(d)
`,
  },
  // An open book
  bookl: {
    lib: true,
    glsl: `
  vec2 q = p-vec2(uCx*.6, -.03);
  float x = abs(q.x);
  vec3 s = vec3(0);
  for (int i = 0; i < 5; i++) {
    float I = float(i);
    float y = .16+.055*sin(min(x/.40, 1.)*PI*.95)*(1.-.12*I)-.014*I+.0;
    float d = max(abs(q.y-y), x-.40+.006*I);
    s += mix(e, c, .4)*GL(d)*(i == 0 ? 1. : .45);
  }
  float yb = -.20+.055*sin(min(x/.40, 1.)*PI*.95);
  float d = max(abs(q.y-yb), x-.40);
  d = min(d, max(x, abs(q.y+.02)-.18));
  d = min(d, max(abs(x-.40), abs(q.y+.02)-.18));
  for (int i = 0; i < 8; i++) {
    float I = float(i);
    float y = .115-.036*I+.055*sin(min(x/.40, 1.)*PI*.95);
    s += e*GL(max(abs(q.y-y), abs(x-.20)-.15+.05*hsh(I, 33.)))*.34;
  }
  s += mix(e, c, .4)*GL(d);
  float up = q.y-.16;
  return s*LI(p)+e*exp(-abs(q.x)*7.)*sm(.0, .05, up)*exp(-up*5.)*.09;
`,
  },
  // A small ship
  shipl: {
    lib: true,
    glsl: `
  vec2 q = p-vec2(uCx*.6+.03*S(P5), -.08+.010*S(P6*3.));
  q = rot(.03*S(P5*3.))*q;
  float h = -.10+.13*pow(abs(q.x)/.27, 2.);
  float d = max(abs(q.y-h+.09), abs(q.x)-.235);
  d = min(d, max(abs(q.y-.030), abs(q.x)-.27));
  d = min(d, seg(vec2(abs(q.x), q.y), vec2(.27, .030), vec2(.232, -.09)));
  d = min(d, seg(q, vec2(.0, .03), vec2(.0, .42)));
  float y = q.y;
  float bl = .20*(1.-pow((y-.40)/.30, 2.)*1.);
  d = min(d, max(abs(q.x-.02-.20*sqrt(max((.40-y)/.32, 0.))), max(y-.40, .08-y)));
  d = min(d, seg(q, vec2(.0, .08), vec2(.22, .08)));
  d = min(d, max(abs(q.x+.02+.14*sqrt(max((.34-y)/.26, 0.))), max(y-.34, .08-y)));
  d = min(d, seg(q, vec2(-.02, .08), vec2(-.16, .08)));
  vec3 s = mix(e, c, .4)*GL(d)*LI(p);
  for (int i = 0; i < 4; i++) {
    float I = float(i);
    float w = p.y+.20+.055*I+.012*sin(p.x*(11.-I)+TAU*(P5*4.+I*.3));
    s += e*GL(w)*exp(-pow((p.x-uCx*.6)/(.55-.07*I), 2.))*.45;
  }
  return s;
`,
  },
  // Alpha and omega
  alphaomega: {
    lib: true,
    glsl: `
  vec2 q = p-vec2(uCx*.4, .0);
  vec2 a = q+vec2(.27, 0);
  float d = min(seg(a, vec2(0, .20), vec2(-.15, -.20)), seg(a, vec2(0, .20), vec2(.15, -.20)));
  d = min(d, seg(a, vec2(-.09, -.05), vec2(.09, -.05)));
  vec2 o_ = q-vec2(.27, .02);
  float an = atan(o_.x, -o_.y);
  float R = ring(o_, .175)+max(.52-abs(an), 0.)*9.;
  d = min(d, R);
  vec2 v = vec2(abs(o_.x), o_.y);
  d = min(d, seg(v, vec2(.088, -.152), vec2(.088, -.215)));
  d = min(d, seg(v, vec2(.088, -.215), vec2(.175, -.215)));
  return mix(e, c, .4)*(exp(-abs(d)*150.)*.42+exp(-d*26.)*.09)*LI(p);
`,
  },
  // A star with a long tail
  gueststar: {
    lib: true,
    glsl: `
  vec2 q = p-vec2(uCx*.6, .16);
  float r = length(q);
  float x = abs(q.x), y = q.y < 0. ? -q.y*.42 : q.y*1.;
  float a = exp(-(x*y)*2600.)*exp(-max(x*6., y*5.));
  vec2 k = rot(.785)*q;
  float g = exp(-abs(k.x*k.y)*5200.)*exp(-r*17.);
  return c*(a*.36+g*.24)+e*exp(-r*7.)*.10+e*exp(-x*34.)*step(q.y, 0.)*exp(q.y*2.2)*.10
      +c*exp(-r*r*1500.)*.35;
`,
  },
  // Cup and bread
  cupandbread: {
    lib: true,
    glsl: `
  vec2 q = p-vec2(uCx*.6, -.08);
  float x = abs(q.x);
  float d = 9.;
  float w = .13*sqrt(max(1.-pow((.12-q.y)/.17, 2.), 0.));
  d = min(d, max(abs(x-w)*.8, max(q.y-.12, -q.y-.05)));
  d = min(d, max(abs(q.y-.12), x-.13));
  d = min(d, max(abs(x-.012-.03*exp(-pow((q.y+.13)/.022, 2.))), max(q.y+.048, -q.y-.22)));
  d = min(d, max(abs(x-.012-.10*pow(clamp((-.19-q.y)/.06, 0., 1.), 2.)), max(q.y+.19, -q.y-.25)));
  d = min(d, max(abs(q.y+.25), x-.112));
  vec2 v = q-vec2(0, .255);
  float k = ring(v, .092);
  d = min(d, k);
  d = min(d, min(max(abs(v.x), abs(v.y)-.05), max(abs(v.y), abs(v.x)-.05)));
  return mix(e, c, .4)*GL(d)*LI(p)+e*exp(-length(v)*9.)*.09;
`,
  },
  // A harp
  harpl: {
    lib: true,
    glsl: `
  vec2 q = p-vec2(uCx*.6, -.02);
  float d = 9.;
  vec2 a0 = vec2(-.20, -.32);
  vec2 ps = vec2(0);
  for (int i = 0; i <= 22; i++) {
    float t = float(i)/22.;
    vec2 k = t < .45 ? mix(vec2(-.02, -.34), vec2(.17, .26), t/.45)+vec2(.045*sin(PI*t/.45), 0.) :
        vec2(mix(.17, -.22, (t-.45)/.55), .26+.075*sin(TAU*(t-.45)/.55*.95)-.02*(t-.45));
    if (i > 0) d = min(d, seg(q, ps, k));
    ps = k;
  }
  d = min(d, seg(q, vec2(-.02, -.34), vec2(-.22, .25)));
  d = min(d, seg(q, vec2(-.07, -.36), vec2(.04, -.36)));
  vec3 s = mix(e, c, .4)*(exp(-d*150.)*.40+exp(-d*28.)*.08)*LI(p);
  for (int i = 1; i < 12; i++) {
    float t = float(i)/12.;
    vec2 a = mix(vec2(-.02, -.34), vec2(-.22, .25), t),
      k = vec2(mix(.16, -.20, t), .26+.075*sin(TAU*t*.95));
    k = mix(vec2(.02+.13*(1.-t), -.0), k, 1.);
    float g = pow(.5+.5*S(P5*5.+t*1.7), 4.);
    float w = seg(q, a, k);
    s += mix(e, c, g)*(exp(-w*420.)*.17+exp(-w*50.)*.02)*(.25+.9*g);
  }
  return s;
`,
  },
};

export const MORE_SYMBOLS: Record<string, string> = {
  // Cross
  cross: `
  return cross_(p, h);
`,
  // Three crosses
  three: `
  return min(cross_(p, h), min(cross_(p-vec2(.78*h, .02*h), .74*h),
      cross_(p+vec2(.78*h, -.02*h), .74*h)));
`,
  // Celtic cross
  celtic: `
  return min(cross_(p, h), abs(length(p-vec2(0, .68*h))-.185*h)-.032*h);
`,
  // Equal-armed cross
  greek: `
  p.y -= .5*h;
  return min(box(p, vec2(.075*h, .46*h)), box(p, vec2(.46*h, .075*h)));
`,
  // Tau
  tau: `
  return min(box(p-vec2(0, h*.45), vec2(.055*h, h*.45)), box(p-vec2(0, h*.93), vec2(.34*h, .06*h)));
`,
  // Chi-Rho
  chirho: `
  float d = box(p-vec2(0, .5*h), vec2(.035*h, .5*h));
  vec2 q = p-vec2(.035*h, .80*h);
  d = min(d, max(abs(length(q)-.155*h)-.035*h, -q.x));
  q = p-vec2(0, .42*h);
  d = min(d, min(box(rot(.72)*q, vec2(.035*h, .44*h)), box(rot(-.72)*q, vec2(.035*h, .44*h))));
  return d;
`,
  // Anchor
  anchor: `
  float d = box(p-vec2(0, .45*h), vec2(.035*h, .42*h));
  d = min(d, abs(length(p-vec2(0, .93*h))-.07*h)-.025*h);
  d = min(d, box(p-vec2(0, .74*h), vec2(.20*h, .032*h)));
  vec2 q = p-vec2(0, .36*h);
  d = min(d, max(abs(length(q)-.32*h)-.038*h, q.y+.06*h));
  vec2 k = vec2(abs(q.x)-.33*h, q.y+.04*h);
  return min(d, max(abs(k.x)+k.y*.55-.055*h, -k.y-.09*h));
`,
  // Ichthys
  fish: `
  vec2 q = p-vec2(0, .5*h);
  float a = .62*h, R = .86*h;
  float d = min(abs(length(q-vec2(0, -a))-R), abs(length(q-vec2(0, a))-R))-.022*h;
  d = max(d, abs(q.y)-.25*h);
  return max(d, max(-q.x-.605*h, q.x-.80*h));
`,
  // Flame
  flame: `
  vec2 q = (p-vec2(0, .30*h))/h;
  q.x += .05*sin(q.y*7.+TAU*P4*9.);
  float w = .27*sqrt(max(1.-pow(q.y/.30, 2.), 0.));
  if (q.y > 0.) w = .27*pow(max(1.-q.y/.68, 0.), 1.25);
  float d = abs(q.x)-w;
  d = max(d, max(-q.y-.30, q.y-.68));
  float iw = .10*pow(max(1.-max(q.y+.05, 0.)/.34, 0.), 1.2)*sm(-.28, -.10, q.y);
  return d*h*.7;
`,
  // Star of Bethlehem
  star: `
  vec2 q = (p-vec2(0, .62*h))/h;
  float a = .018/(abs(q.x)+.022)-.0,
    d = min(max(abs(q.x)-.045*max(1.-abs(q.y)/(q.y < 0. ? .62 : .38), 0.), abs(q.y)
        -(q.y < 0. ? .62 : .38)), max(abs(q.y)-.045*max(1.-abs(q.x)/.30, 0.), abs(q.x)-.30));
  q = rot(.785)*q;
  d =
      min(d, min(max(abs(q.x)-.035*max(1.-abs(q.y)/.17, 0.), abs(q.y)-.17),
      max(abs(q.y)-.035*max(1.-abs(q.x)/.17, 0.), abs(q.x)-.17)));
  return d*h*.9;
`,
  // Trinity knot
  trinity: `
  vec2 q = (p-vec2(0, .42*h))/h;
  float d = 9.;
  for (int i = 0; i < 3; i++) {
    vec2 k = rot(TAU*float(i)/3.)*q;
    d = min(d, abs(max(length(k-vec2(.26, .13))-.42, length(k-vec2(-.26, .13))-.42))-.020);
  }
  return min(d, abs(length(q)-.30)-.014)*h;
`,
  // Crown
  crown: `
  vec2 q = p/h;
  float x = abs(q.x);
  float t = abs(fract(q.x*2.5+.5)*2.-1.);
  float top = .30+.42*(1.-t)*(1.-.0*x);
  float d = max(max(x-.60-.10*q.y, q.y-top), .10-q.y);
  for (int i = -1; i <= 1; i++) d = min(d, length(q-vec2(float(i)*.40, .78))-.045);
  return min(d, max(abs(x)-.56, abs(q.y-.04)-.035))*h*.55;
`,
  // Boat
  boat: `
  vec2 q = p/h;
  float d = max(length(q-vec2(0, .62))-.60, q.y-.22);
  d = max(d, abs(q.x)-.50+.0);
  d = min(d, box(q-vec2(-.03, .58), vec2(.012, .40)));
  vec2 s_ = q-vec2(.01, .28);
  d = min(d, max(max(-s_.x, -s_.y), s_.x*1.45+s_.y-.64)*.6);
  vec2 t = vec2(-q.x-.07, q.y-.28);
  return min(d, max(max(-t.x, -t.y), t.x*2.1+t.y-.50)*.5)*h;
`,
  // Lampstand
  lampstand: `
  return lampstand(p, h);
`,
  // Cup
  chalice: `
  vec2 q = p/h;
  float d = max(length((q-vec2(0, .86))*vec2(1., .82))-.32, q.y-.88);
  d = min(d, box(q-vec2(0, .33), vec2(.032, .25)));
  d = min(d, length((q-vec2(0, .36))*vec2(1., 1.5))-.075);
  return min(d, max(length((q-vec2(0, -.02))*vec2(1., 2.2))-.26, -q.y))*h;
`,
  // Crown of thorns
  thorns: `
  vec2 q = (p-vec2(0, .5*h))/h;
  q.y *= 1.55;
  float a = atan(q.y, q.x), r = length(q), d = 9.;
  for (int i = 0; i < 4; i++) {
    float I = float(i), R = .42+.036*sin(a*(4.+I)+I*2.1), N = 5.+I;
    d = min(d, abs(r-R)-.0105);
    float f = (fract(a*N/TAU+I*.29)-.5)*TAU/N*r, s = i%2 == 0 ? 1. : -1., u = (r-R)*s;
    d = min(d, max(abs(f-u*.35)-.016*(1.-u/.12), max(-u, u-.12)));
  }
  return d*h*.65;
`,
};

export const MORE_SYMBOL_STYLES: Record<string, SymbolStyle> = {
  // Weathered wood
  timber: {
    blend: 'mul',
    glsl: `
  vec2 Ls = normalize(uSun.xy-p);
  float up = step(abs(q.x), .075*h);
  vec2 g = up > .5 ? q.xy : q.yx;
  g /= h;
  float n = vn(vec2(g.x*95., g.y*7.)+3., 0., 3).x, k = vn(vec2(g.x*210., g.y*13.)+9., 0., 3).y;
  float gr = .35+.75*n*n+.35*(k-.5), lit = clamp((sym(q+Ls*.011, h)-d)/.011, 0., 1.)*sm(-.014, -.001, d);
  float ne = exp(-length(uSun.xy-p)*4.6), mist = sm(.16*h, -.02*h, q.y);
  float in_ = .030+.050*gr+lit*(.10+.26*gr)*(.35+ne)+.20*ne+.10*mist;
  m = vec3(mix(in_, 1., sm(-a*1.0, a*1.5, d)));
`,
  },
  // Drawn in light
  line: {
    blend: 'add',
    glsl: `
  m = c*(exp(-abs(d)*230.)*.55+exp(-abs(d)*26.)*.09)*(.5+.8*uLev);
`,
  },
  // The dark between
  gapc: {
    blend: 'mul',
    glsl: `
  m = vec3(mix(.03, 1.+1.5*exp(-max(d, 0.)*9.), sm(-a*2., a*2., d)));
`,
  },
  // A great shadow
  great: {
    blend: 'mul',
    glsl: `
  m = vec3(mix(.16, 1., sm(-.028, .050, d)));
`,
  },
  // Made of stars
  stars: {
    blend: 'add',
    glsl: `
  vec2 q = p*34.;
  vec3 h_ = h3(ivec3(ivec2(floor(q)), 8));
  vec2 k = (fract(q)-.2-.6*h_.xy);
  m = c*exp(-dot(k, k)*70.)*(.25+1.3*h_.z)*sm(.012, -.004, d)*(.4+.9*uLev)*(.7+.3*S(P5*7.+h_.x));
`,
  },
  // Lit from one side
  rim: {
    blend: 'add',
    glsl: `
  vec2 g = vec2(dFdx(d), dFdy(d));
  g /= length(g)+1e-5;
  m = mix(e, c, .6)*exp(-abs(d+.004)*150.)*(.12+max(dot(g, normalize(uSun.xy-p)), 0.))*.9*(.5+.7*uLev);
`,
  },
  // On fire
  burn: {
    blend: 'add',
    glsl: `
  m = vec3(0);
  for (int i = 0; i < 6; i++) {
    float I = float(i),
      n = vr(vec2(p.x*17.+I*.4, p.y*6.), P4, 130).x,
      k = vr(vec2(p.x*31., p.y*10.+I), P3, 200).y;
    float D = sym(q-vec2((n-.5)*.018*I, .017*I*(.4+n)), h);
    m += mix(c, e, I/6.)*sm(.006, -.010, D)*(1.-I/6.5)*(.35+.9*k)*.36;
  }
  m = (m+e*exp(-max(d, 0.)*9.)*.10)*(.45+.8*uLev);
`,
  },
  // A faint watermark
  water: {
    blend: 'add',
    glsl: `
  m = mix(b, c, .35)*sm(.010, -.010, d)*.055*(.7+.6*uLev);
`,
  },
  // Like clear glass
  clear: {
    blend: 'reveal',
    glsl: `
  m = vec3(sm(a*2., -a*2., d)*1.6+exp(-abs(d)*160.)*1.2);
`,
  },
};
