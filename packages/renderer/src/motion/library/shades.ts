import type { ShadeOption } from '../shades.ts';

/** A limb from a to b, ra to rb thick; and two parts grown together. */
const LIMBS = `
float cap(vec2 p, vec2 a, vec2 b, float ra, float rb) {
  vec2 q = p-a, d = b-a;
  float h = clamp(dot(q, d)/dot(d, d), 0., 1.);
  return length(q-d*h)-mix(ra, rb, h);
}
float su(float a, float b, float k) {
  float h = max(k-abs(a-b), 0.)/k;
  return min(a, b)-h*h*k*.25;
}
`;

/** One side of a closed outline: the squared distance so far, and on which side of the outline q is. */
const OUTLINE = `
void side(vec2 q, vec2 a, vec2 b, inout float d, inout float s) {
  vec2 e = b-a, w = q-a, v = w-e*clamp(dot(w, e)/dot(e, e), 0., 1.);
  d = min(d, dot(v, v));
  bvec3 k = bvec3(q.y >= a.y, q.y < b.y, e.x*w.y > e.y*w.x);
  if (all(k) || all(not(k))) s = -s;
}
`;

/** One wing: `wings`, `shelter` and `onewing`. */
export const WING = `${LIMBS}
// Its shoulder stands at 0,0 and it opens towards +x: the arm bends towards W on its way to T, the end of the hand; the
// feathers' angle and length from the shoulder (x) to the tip (y); k half a feather's width. Three rows, each lying
// over the one before.
vec2 arm(vec2 W, vec2 T, float u) {
  return u*(2.*(1.-u)*W+u*T);
}
float wing(vec2 q, vec2 W, vec2 T, vec2 a, vec2 l, float k) {
  float br = .07*S(P5*5.), b = 9.;
  vec2 A = arm(W, T, 0.);
  for (int i = 1; i < 7; i++) {
    vec2 B = arm(W, T, float(i)/6.);
    b = min(b, cap(q, A, B, k*(1.31-.16*float(i)), k*(1.15-.16*float(i))));
    A = B;
  }
  if (b > max(l.x, l.y)+k) return 1.;
  // from the front to the back, until nothing more shows: c what is left to see
  float t = 1.-sm(.55*k, -.45*k, b), c = t;
  t = .045*(1.-t);
  vec2 d0 = vec2(cos(a.x), sin(a.x)), d1 = vec2(cos(a.y+br), sin(a.y+br));
  for (int j = 2; j >= 0; j--) {
    int N = j == 0 ? 18 : j == 1 ? 14 : 11;
    float row = j == 0 ? 1. : j == 1 ? .58 : .32;
    for (int i = N-1; i >= 0 && c > .02; i--) {
      float u = (float(i)+.25*float(j))/(float(N)-.5);
      float L = mix(l.x, l.y, sm(.0, .85, u))*(1.-.10*sm(.88, 1., u))*row;
      vec2 v = q-arm(W, T, .04+.96*u);
      if (dot(v, v) > 1.5*L*L) continue;
      float g = u*(.72+.28*u);
      vec2 d = normalize(mix(d0, d1, g+.6*g*(1.-g)*(1.-2.*g)));
      float x = dot(v, d)/L, y = dot(v, vec2(-d.y, d.x))+.07*L*x*x;
      if (x < -.1 || abs(y) > 1.4*k) continue;
      float w = k*(j == 0 ? 1. : .92)*(.62+.38*sm(.0, .45, x))*sqrt(max(1.-pow(max(x-.62, 0.)/.38, 2.), 0.));
      float o = sm(.3*k, -.3*k, x < 1. ? abs(y)-w : length(vec2((x-1.)*L, y)))*sm(-.06, .04, x);
      t += c*o*(j == 0 ? 1. : .85)*((.05+.17*sm(.25, 1., x))*(.45+.9*sm(.1, -1., y/k))+.05*sm(.10, .0, abs(y)/k)*x);
      c *= 1.-o;
    }
  }
  return t+c;
}
`;

/** The rest of the shadows (`SHADES`), by the catalogue's families. */
export const MORE_SHADES: Record<string, ShadeOption> = {
  // ---- Sky

  // A dark disc
  eclipse: {
    fade: 0,
    glsl: `
  float r = length(p-uSun.xy);
  return mix(.02, 1., sm(.160, .172, r));
`,
  },
  // High thin cloud
  cirrus: {
    air: true,
    lib: true,
    glsl: `
  vec2 q = rot(.35)*p;
  vec3 w = vn(q*vec2(1.2, 3.), P5, 5)-.5;
  vec2 k = q+w.xy*vec2(.10, .30);
  float n = vn(rot(.10)*k*vec2(1.9, 9.), P6, 7).x*.40+vn(rot(-.13)*k*vec2(3.1, 17.)+4., P5, 7).y*.32
      +vn(rot(.05)*k*vec2(6., 41.)+8., P6, 9).z*.28;
  return .12+.88*sm(.60, .38, n);
`,
  },
  // Mackerel sky
  mackerel: {
    air: true,
    lib: true,
    glsl: `
  vec2 q = rot(-.22)*p;
  vec3 w = vn(q*1.6, P5, 5)-.5;
  vec2 k = q*vec2(6., 12.)+w.xy*3.;
  k.x += .5*mod(floor(k.y), 2.);
  vec3 h = vn(k, P6, 5);
  float b = length((fract(k)-.5)*vec2(.8, 1.));
  return .12+.88*sm(.22, .50, b+.45*(h.x-.4)+.35*w.z);
`,
  },
  // Cloud bank below
  bank: {
    air: true,
    lib: true,
    glsl: `
  float n = vn(vec2(p.x*2.1, P5*0.+1.), P5, 5).x*.22+vn(p*vec2(5., 5.), P6, 7).y*.13
      +vn(p*13., P5, 9).z*.045;
  float y = p.y+.38-n;
  return mix(.10+.30*sm(-.4, .0, y), 1., sm(-.03, .10, y));
`,
  },
  // A gap in the cloud
  breakc: {
    air: true,
    lib: true,
    glsl: `
  vec3 w = vn(p*2.2, P5, 7)-.5;
  vec2 q = (p-vec2(uCx*.6+.03*S(P6), .10))*vec2(1., 1.55);
  float r = length(q)+.22*w.x+.09*(vn(p*6., P6, 9).x-.5);
  return .07+.10*vn(p*3., P6, 7).x+.86*sm(.30+.10*uLev, .12, r);
`,
  },
  // Cloud down to one bright line
  dawnline: {
    air: true,
    lib: true,
    glsl: `
  float w = .05*(vn(vec2(p.x*1.6, 2.), P5, 5).x-.5);
  float y = p.y+.20-w, h = .035+.05*uLev;
  float n = .05*(vn(p*vec2(4., 9.), P6, 7).x-.5);
  return .05+.10*vn(p*vec2(1.5, 5.), P6, 7).y+.88*sm(h+.05, h-.01, abs(y+n));
`,
  },
  // Cloud turning on itself
  swirlc: {
    air: true,
    lib: true,
    glsl: `
  vec2 q = p-vec2(uCx*.6, .05);
  float r = length(q);
  vec2 k = rot(3.4*exp(-r*2.4)+TAU*P5)*q;
  float n = vn(k*vec2(2.4, 6.), P6, 7).x*.6+vn(k*vec2(6., 13.), P6, 9).y*.4;
  return .08+.92*sm(.36, .66, n+.25*exp(-r*7.));
`,
  },
  // Rays of shadow
  darkrays: {
    air: true,
    lib: true,
    glsl: `
  vec2 q = p-uSun.xy;
  vec2 u = normalize(q);
  float n = vn(u*4.+20., P3, 5).x*.6+vn(u*11.+40., P4, 7).y*.4;
  return mix(1., .10+.90*sm(.40, .60, n), sm(.04, .30, length(q)));
`,
  },
  // A squall far off
  squall: {
    air: true,
    lib: true,
    glsl: `
  float x = p.x-uCx*.8;
  float to = .22+.07*(vn(vec2(p.x*3., 1.), P5, 5).x-.5);
  float cl = sm(to-.06, to+.05, p.y+.05*(vn(p*5., P6, 7).x-.5));
  float st = vn(vec2((p.x+p.y*.22)*13., p.y*.8+P5*0.), P6, 7).x;
  float col = exp(-pow((x+p.y*.22)/.34, 2.));
  return (1.-.72*cl)*(1.-.85*col*sm(.2, .65, st)*(1.-cl));
`,
  },

  // ---- Soft shapes

  // Dark all round
  vignette: {
    lib: true,
    glsl: `
  vec2 q = p-vec2(uCx*.5, .0);
  float n = .10*(vn(p*1.6, P5, 7).x-.5);
  return .04+.96*sm(.62, .16, length(q*vec2(.72, 1.))+n);
`,
  },
  // Half in the dark
  halfdark: {
    lib: true,
    glsl: `
  float a = .35+.05*S(P5);
  float x = dot(p-vec2(uCx*.6, 0.), vec2(cos(a), sin(a)))*(uSun.x < 0. ? 1. : -1.);
  return .05+.95*sm(-.14, .18, -x+.04*(vn(p*2., P6, 7).x-.5));
`,
  },
  // Dark ground
  lowdark: {
    lib: true,
    glsl: `
  float n = .10*(vn(vec2(p.x*1.2, 1.), P5, 5).x-.5);
  return .05+.95*sm(-.34, .16, p.y+n);
`,
  },
  // Dark above
  lid: {
    lib: true,
    glsl: `
  float n = .12*(vn(vec2(p.x*1.1, 4.), P5, 5).x-.5);
  return .05+.95*sm(.34, -.14, p.y+n);
`,
  },
  // A bright band across
  slot: {
    lib: true,
    glsl: `
  float a = -.10+.04*S(P5);
  float y = dot(p-vec2(0., .02), vec2(sin(a), cos(a)));
  return .05+.95*sm(.20+.05*uLev, .07, abs(y))*VR;
`,
  },
  // A bright band upright
  upright: {
    lib: true,
    glsl: `
  float x = p.x-uCx*.8+.03*sin(p.y*3.+S(P5));
  return .05+.95*sm(.21+.05*uLev, .06, abs(x))*VR;
`,
  },
  // A pool of light
  pool: {
    lib: true,
    glsl: `
  vec2 q = (p-vec2(uCx*.8+.02*S(P5), -.06))*vec2(1., 1.5);
  return .05+.95*sm(.40, .17, length(q)+.05*(vn(p*3., P6, 7).x-.5));
`,
  },
  // Little crescents
  crescents: {
    lib: true,
    glsl: `
  vec2 q = p*7.+vec2(.15*S(P5), .1*S(P6));
  float t = 0.;
  for (int j = 0; j < 2; j++) {
    vec2 g = q+.5*float(j);
    vec3 h = h3(ivec3(ivec2(floor(g)), 143+j));
    vec2 v = fract(g)-.5-.35*(h.xy-.5);
    float R = .14+.10*h.z;
    t += sm(.05, -.03, max(length(v)-R, R*.92-length(v-R*vec2(.42, .26))))*step(.25, h.x);
  }
  return .10+.90*min(t, 1.)*(.35+.9*vn(p*1.7, P5, 7).x);
`,
  },
  // Pierced lantern
  pierced: {
    lib: true,
    glsl: `
  vec2 q = p-vec2(uCx*.5, -.05);
  float r = length(q), a = atan(q.y, q.x);
  float k = log2(r+.03)*2.6-.0, ro = floor(k);
  float n = 18.;
  float A = a*n/TAU+.5*mod(ro, 2.)+P5*1.;
  vec2 v = vec2((fract(A)-.5)*TAU*r/n, (fract(k)-.5)*(r+.03)*.27)/(r+.03)*5.6;
  float d = mod(ro, 2.) < 1. ? star(v, 6., .62, .50) : max(abs(v.x)*1.3, abs(v.y)*.8)
      +.5*(abs(v.x)+abs(v.y))-.55;
  return .06+.94*sm(.10, -.08, d)*sm(.05, .12, r);
`,
  },
  // Slow bands
  wavebands: {
    air: true,
    lib: true,
    glsl: `
  float y = p.y+.07*sin(p.x*3.+TAU*P5)+.05*sin(p.x*5.3-TAU*P6);
  float f = .5+.5*sin(y*27.);
  return .10+.88*pow(f, 1.5)*(.6+.5*vn(p*1.5, P6, 7).x);
`,
  },
  // Chevrons
  chevrons: {
    lib: true,
    glsl: `
  float y = p.y*7.+abs(fract(p.x*1.6+uCx)-.5)*5.5+.15*S(P5);
  float f = abs(fract(y)-.5);
  return mix(.12, 1., sm(.17, .29, f))*VR;
`,
  },
  // Scalloped rows
  scallops: {
    lib: true,
    glsl: `
  vec2 q = p*vec2(6., 10.);
  float t = .5;
  for (int k = 0; k < 2; k++) {
    float row = floor(q.y)+1.-float(k);
    vec2 g = vec2(fract(q.x+.5*mod(row, 2.))-.5, (q.y-row)*.6);
    float r = length(g);
    if (r < .56) {
      t = .12+.80*abs(fract(r*4.6)-.5)*2.;
      t *= sm(.56, .52, r);
      break;
    }
  }
  return t*(.5+.65*vn(p*1.5, P5, 7).x);
`,
  },
  // Marble veins
  marblev: {
    air: true,
    lib: true,
    glsl: `
  vec3 w = vn(p*1.4, P5, 5)-.5;
  vec2 q = p+w.xy*.55;
  float a = ridge(rot(.6)*q*vec2(1.6, 3.), P6, 5), b = ridge(rot(.3)*q*vec2(4., 6.5)+w.yz*2., P6, 5);
  return 1.-.85*sm(.86, .99, a)-.42*sm(.88, 1., b)*vn(p*2., 0., 3).x-.18*vn(p*2.6, P5, 7).x;
`,
  },
  // Wood grain
  woodgrain: {
    lib: true,
    glsl: `
  vec2 q = p*vec2(1., 5.5);
  q.y += 1.3*vn(vec2(p.x*1.1, p.y*1.8)+uCx, 0., 3).x;
  vec2 k = (p-vec2(uCx*.8, -.08))*vec2(1., 3.);
  float kn = exp(-dot(k, k)*17.);
  q.y += kn*1.3*sign(k.y+.0001)*sm(.0, .25, abs(k.y));
  float f = fract(q.y*3.4);
  float fi = vn(vec2(p.x*7., p.y*170.), 0., 3).x;
  return (.16+.66*pow(f, .8)*sm(1., .9, f))*(.72+.4*fi)*(.7+.4*vn(p*1.4, P5, 7).x);
`,
  },
  // Contours of a hill
  topo: {
    lib: true,
    glsl: `
  float n = vn(p*1.5+3., P5, 3).x+.35*vn(p*3.4, P6, 3).y;
  float k = n*8.;
  float f = fract(k);
  float st = floor(k);
  return .10+.75*sm(.0, .10, f)*mix(1., .55, f)*(.35+.65*fract(st*.37));
`,
  },
  // Broad brush strokes
  strokes: {
    lib: true,
    glsl: `
  float t = 1.;
  for (int i = 0; i < 9; i++) {
    vec3 h = h3(ivec3(i, 41, 145));
    vec2 q = rot((h.x-.5)*.9)*(p-vec2((h.y-.5)*1.2, -.45+.11*float(i)));
    float br = vn(vec2(q.x*2.5, q.y*70.), 0., 3).x;
    float w = .055+.045*h.z;
    float d = max(abs(q.y+.03*sin(q.x*3.+h.x*6.))-w, abs(q.x)-.45-.35*h.z-.10*br);
    t *= 1.-(.30+.40*h.z)*sm(.02, -.03, d)*sm(.12, .50, br+.35*(1.-abs(q.y)/w));
  }
  return t;
`,
  },
  // Pencil hatching
  hatch: {
    lib: true,
    glsl: `
  float n = vn(p*1.4+4., P5, 5).x*.6+vn(p*3., P6, 7).y*.4+.25*exp(-length(p-uSun.xy)*2.);
  float a = abs(fract((rot(.6)*p).y*34.+.5*vn(p*7., 0., 3).x)-.5),
    b = abs(fract((rot(-.5)*p).y*31.+.5*vn(p*7., 0., 3).y)-.5);
  float t = mix(.25, 1., sm(.10, .22, a+(n-.45)*.9))*mix(.30, 1., sm(.10, .22, b+(n-.30)*.9));
  return t;
`,
  },
  // Stippling
  stipple: {
    lib: true,
    glsl: `
  vec2 q = p*34.;
  float n = vn(p*1.5+2., P5, 5).x*.7+vn(p*3.4, P6, 7).y*.3+.30*exp(-length(p-uSun.xy)*2.);
  float t = 1.;
  for (int j = 0; j < 2; j++) {
    vec2 g = q+.5*float(j);
    vec3 h = h3(ivec3(ivec2(floor(g)), 147+j));
    t *= 1.-.85*sm(.34, .20, length(fract(g)-.5-.4*(h.xy-.5))/(.45+1.2*max(.62-n, 0.))+.35*h.z*0.)
        *step(n, .35+.45*h.z);
  }
  return t;
`,
  },
  // A great spiral
  spiral: {
    lib: true,
    glsl: `
  vec2 q = p-vec2(uCx*.5, .02);
  float r = length(q), a = atan(q.y, q.x)/TAU;
  float f = abs(fract(log2(r+.015)*1.25-a+P5)-.5);
  return .08+.92*sm(.10, .32, f+.06*(vn(p*3., P6, 7).x-.5));
`,
  },
  // Overlapping circles
  circles: {
    lib: true,
    glsl: `
  float t = 1.;
  for (int i = 0; i < 7; i++) {
    vec3 h = h3(ivec3(i, 43, 149));
    vec2 c = vec2((h.x-.5)*1.7+.05*S(P5+h.z), (h.y-.5)*.9+.04*S(P6+h.x));
    t *= 1.-.42*sm(.02, -.02-.05*h.z, length(p-c)-.13-.17*h.z);
  }
  return t;
`,
  },
  // Broken light
  splitk: {
    lib: true,
    glsl: `
  vec3 v = vor(p*1.9+uCx, P5);
  return (.08+.92*v.y)*sm(.0, .05, v.x)*(.75+.35*v.z);
`,
  },
  // Rings round the light
  hornet: {
    lib: true,
    glsl: `
  vec2 q = p-uSun.xy;
  float r = length(q)+.010*vn(p*9., 0., 3).x;
  float f = abs(fract(r*17.)-.5);
  float w = .06+.34*sm(.0, .9, r);
  return mix(.12, 1., sm(w-.05, w+.07, f));
`,
  },

  // ---- Windows

  // Rose window
  rose: {
    glsl: `
  vec2 q = p-vec2(uCx*.5, .02);
  float r = length(q), a = atan(q.y, q.x);
  float n = 12., u = abs(fract(a*n/TAU)-.5)*TAU/n*r;
  float ba = min(min(abs(r-.13), abs(r-.27)), abs(r-.415))-.008;
  ba = min(ba, max(.0*r+(TAU/n*.5*r-u)-.006, .13-r));
  vec2 k = rot(-(floor(a*n/TAU)+.5)*TAU/n)*q;
  float pe = length(k-vec2(.315, 0))-.058;
  float g = max(-ba, r-.42);
  g = r > .27 ? max(pe, -(abs(pe)-.0)) : g;
  return mix(.04, 1., sm(.007, -.007, g))*(.75+.4*vn(p*2.2, P5, 7).x);
`,
  },
  // Slatted light
  blinds: {
    glsl: `
  vec2 q = rot(-.10-.18*uSun.x)*p;
  float f = fract(q.y*9.+.12*S(P5));
  return .08+.92*sm(.0, .14, f)*sm(.64, .50, f)*sm(.72, .55, abs(q.x-uCx*.5));
`,
  },
  // Diamond lattice
  trellis: {
    glsl: `
  vec2 q = rot(.785)*(p+vec2(.02*S(P5), 0.))*4.6;
  vec2 f = abs(fract(q)-.5);
  return .08+.92*sm(.030, .075, min(.5-f.x, .5-f.y))*(.75+.35*vn(p*2., P6, 7).x);
`,
  },
  // Leaded glass
  leaded: {
    glsl: `
  vec3 v = vor(p*4.2+3., .0);
  return (.03+.97*sm(.025, .07, v.x))*(.35+.75*v.y);
`,
  },
  // One tall lancet
  lancet: {
    lib: true,
    glsl: `
  W0 return .04+.96*LT(max(arch(q-vec2(0, .20), .055), -q.y-.5))*VR;
`,
  },
  // Two lancets
  lancet2: {
    lib: true,
    glsl: `
  W0 q.x = abs(q.x)-.125;
  return .04+.96*LT(max(arch(q-vec2(0, .16), .052), -q.y-.45))*VR;
`,
  },
  // Three lancets
  lancet3: {
    lib: true,
    glsl: `
  W0 float m = step(abs(q.x), .11);
  q.x = abs(q.x)-.22*(1.-m);
  return .04+.96*LT(max(arch(q-vec2(0, .12+.13*m), .046), -q.y-.45))*VR;
`,
  },
  // Round-headed window
  round1: {
    lib: true,
    glsl: `
  W0 return .04+.96*LT(max(rnd(q-vec2(0, .12), .17, -.52), .010-min(abs(q.x), abs(q.y+.02))))*VR;
`,
  },
  // Three round arches
  round3: {
    lib: true,
    glsl: `
  W0 float m = step(abs(q.x), .17);
  q.x = abs(q.x)-.33*(1.-m);
  return .04+.96*LT(rnd(q-vec2(0, .05+.10*m), .105+.03*m, -.60))*VR;
`,
  },
  // Round window
  oculus: {
    lib: true,
    glsl: `
  W0 return .04+.96*LT(max(length(q-vec2(0, .08))-.27, .010-min(abs(q.x), abs(q.y-.08))))*VR;
`,
  },
  // Trefoil
  trefoil: {
    lib: true,
    glsl: `
  W0 q.y -= .02;
  vec2 k = fold(rot(PI/2.)*q, 3.);
  return .04+.96*LT(min(length(k-vec2(.145, 0))-.135, length(q)-.07))*VR;
`,
  },
  // Quatrefoil
  quatre: {
    lib: true,
    glsl: `
  W0 q = abs(q-vec2(0, .05));
  q = q.x > q.y ? q : q.yx;
  return .04+.96*LT(min(length(q-vec2(.155, 0))-.145, length(q)-.10))*VR;
`,
  },
  // Cinquefoil
  cinque: {
    lib: true,
    glsl: `
  W0 vec2 k = fold(rot(PI/2.)*(q-vec2(0, .05)), 5.);
  return .04+.96*LT(max(length(k-vec2(.18, 0))-.115, -(length(q-vec2(0, .05))-.055)))*VR;
`,
  },
  // Fanlight
  fanlight: {
    lib: true,
    glsl: `
  W0 q.y += .16;
  float r = length(q), a = atan(q.y, q.x);
  float d = max(r-.42, -q.y);
  float s = abs(fract(a/PI*7.)-.5)*PI/7.*r;
  d = max(d, -min(.5*PI/7.*r-s-.008, abs(r-.13)-.008));
  return .04+.96*LT(max(d, .0))*0.+.04+.96*LT(d)*VR;
`,
  },
  // Nine panes
  panes9: {
    lib: true,
    glsl: `
  W0 q = rot(.06)*q;
  vec2 g = abs(fract(q/.21+.5)-.5)*.21;
  return .04+.96*LT(max(max(abs(q.x), abs(q.y))-.315, max(g.x, g.y)-.092))*VR;
`,
  },
  // Small leaded panes
  panes24: {
    lib: true,
    glsl: `
  W0 vec2 g = abs(fract(q/vec2(.075, .095)+.5)-.5)*vec2(.075, .095);
  float d = max(rnd(q-vec2(0, .14), .225, -.62), max(g.x-.033, g.y-.043));
  return .04+.96*LT(d)*(.45+.55*h3(ivec3(ivec2(floor(q/vec2(.075, .095)+.5)), 37)).x)*VR;
`,
  },
  // High clerestory
  clere: {
    lib: true,
    glsl: `
  float x = (fract(p.x*3.1+.5+uCx)-.5)/3.1;
  return .05+.95*max(LT(rnd(vec2(x, p.y-.30), .085, -.16)), .40*LT(rnd(vec2(x+.02, p.y+.18), .10, -.16))
      *exp(-abs(p.x-uCx)*.8))*VR;
`,
  },
  // Skylight on a wall
  skylight: {
    lib: true,
    glsl: `
  vec2 q = rot(.38)*(p-vec2(uCx*.6, .02));
  q.x += q.y*.32;
  return .05+.95*LT(max(box(q, vec2(.34, .22)), .008-abs(abs(q.x)-.115)))*VR;
`,
  },
  // Almond of light
  mandorla: {
    lib: true,
    glsl: `
  W0 return .04+.96*LT(max(length(q-vec2(.20, .02))-.44, length(q+vec2(.20, -.02))-.44))*(.55
      +.6*vn(p*3., P5, 7).x);
`,
  },
  // Arrow slit
  slit: {
    lib: true,
    glsl: `
  W0 return .035+.965*LT(min(box(q-vec2(0, .02), vec2(.013, .40)), box(q-vec2(0, .10), vec2(.085, .013))))
      *VR;
`,
  },
  // Keyhole
  keyhole: {
    lib: true,
    glsl: `
  W0 return .03
      +.97*LT(min(length(q-vec2(0, .13))-.115, max(abs(q.x)-.045-.16*max(.10-q.y, 0.),
      max(q.y-.13, -q.y-.27))))*VR;
`,
  },
  // Star-shaped window
  starhole: {
    lib: true,
    glsl: `
  W0 return .04+.96*LT(max(star(q-vec2(0, .04), 8., .36, .62), -(length(q-vec2(0, .04))-.05)))*VR;
`,
  },
  // Half-open shutters
  shutters: {
    lib: true,
    glsl: `
  W0 float x = abs(q.x), o_ = .10+.10*uLev;
  float sl = abs(fract((q.y+x*.12)*15.)-.5);
  float d = x < o_ ? abs(q.y)-.42 : max(abs(q.y)-.44+.12*(x-o_), max(x-o_-.20, (sl-.17)*.06));
  d = abs(x-o_) < .010 ? .02 : d;
  return .05+.95*LT(d)*VR;
`,
  },
  // Curtain half across
  halfcurtain: {
    lib: true,
    glsl: `
  W0 float d = max(box(q, vec2(.40, .44)), .009-min(abs(q.x-.02), abs(q.y-.10)));
  float cu = sm(-.12, .02, q.x-.10*sin(q.y*2.+S(P5)*.3));
  float f = .30+.25*sin(q.x*70.+3.*sin(q.y*3.));
  return .04+.96*LT(d)*mix(f, 1., cu)*VR;
`,
  },
  // Window with a branch across it
  branchwin: {
    lib: true,
    glsl: `
  W0 float d = max(box(q, vec2(.36, .46)), .010-min(abs(q.x), abs(q.y-.08)));
  vec2 k = rot(1.15+.02*S(P5))*(p-vec2(uCx*.4-.62, -.16));
  float t = tree(k, .30, .50, .022);
  return .05+.95*LT(d)*mix(.18, 1., DK(t))*VR;
`,
  },
  // Paper screen
  shoji: {
    lib: true,
    glsl: `
  vec2 q = p-vec2(uCx*.3, 0.);
  float x = fract(q.x/.62)*.62-.31;
  vec2 g = abs(fract(vec2(x, q.y)/vec2(.145, .18)+.5)-.5)*vec2(.145, .18);
  float d = max(abs(x)-.29, max(g.x-.066, g.y-.083));
  return .10+.80*LT(d)*(.55+.55*vn(p*1.4, P6, 7).x)+.05*vn(p*60., 0., 3).x;
`,
  },
  // Carved star lattice
  lattice8: {
    lib: true,
    glsl: `
  vec2 q = (p-vec2(.01*S(P5), 0.))*5.2, g = fract(q)-.5;
  float d = min(star(g, 8., .40, .68), star(fract(q+.5)-.5, 4., .20, .55))/5.2;
  return .07+.93*LT(d)*(.40+.85*vn(p*1.5, P6, 7).x);
`,
  },
  // Glass blocks
  glassblock: {
    lib: true,
    glsl: `
  vec2 q = p*7.+vec2(uCx, 0.), g = fract(q)-.5;
  vec3 h = h3(ivec3(ivec2(floor(q)), 61));
  float d = max(abs(g.x), abs(g.y))-.45;
  return .06+.94*sm(.03, -.03, d)*(.35+.65*h.x)*(.65+.35*sm(.5, .0, length(g-.25*(h.yz-.5))));
`,
  },
  // Rain on the window
  rainwin: {
    lib: true,
    glsl: `
  W0 float d = max(box(q, vec2(.44, .46)), .009-abs(q.x));
  float t = 1.;
  for (int k = 0; k < 2; k++) {
    float K = float(k), f = 17.+14.*K;
    vec3 h = h3(ivec3(int(floor(p.x*f)), k, 83));
    float x = fract(p.x*f)-.5+.22*sin(p.y*(9.+9.*h.x)+h.y*9.);
    float y = fract(p.y*.7+h.y+P5*float(3+int(h.z*4.)));
    t *= 1.-.5*sm(.16, .04, abs(x))*sm(.0, .02, y)*sm(.55, .0, y)*step(.35, h.x);
  }
  return .05+.95*LT(d)*t*VR;
`,
  },
  // Tall window, low blinds
  venetian: {
    lib: true,
    glsl: `
  W0 float bl = sm(.02, .05, q.y+.04-.12*uLev), f = abs(fract(q.y*21.)-.5);
  return .05+.95*LT(max(box(q, vec2(.24, .47)), .0-min(abs(q.x)-.007, 1.)))*mix(1., .22
      +.78*sm(.30, .18, f), bl)*VR;
`,
  },
  // One small high window
  smallhigh: {
    lib: true,
    glsl: `
  vec2 q = p-vec2(uCx*.8, .30);
  float w = LT(max(box(q, vec2(.075, .10)), .006-min(abs(q.x), abs(q.y))));
  vec2 k = p-vec2(uCx*.8-.9*uSun.x, -.22);
  k.x += k.y*.5;
  return .03+.97*max(w, .42*LT(max(box(k, vec2(.13, .12)), .010-min(abs(k.x), abs(k.y)))));
`,
  },
  // A cross cut in the wall
  crossslit: {
    lib: true,
    glsl: `
  W0 return .035+.965*LT(cross_(rot(.012)*(q+vec2(0, .36)), .78))*VR;
`,
  },

  // ---- Buildings

  // An open door
  door: {
    fade: 0.2,
    glsl: `
  float fl = max(-.26-p.y, 0.), c = uCx*.7-fl*uSun.x*.8, w = .115+.05*uLev+fl*.35;
  float up = sm(.006, -.006, box(p-vec2(uCx*.7, .02), vec2(.115+.05*uLev, .285)));
  float lo = sm(.012+fl*.08, -.012-fl*.08, abs(p.x-c)-w)*step(p.y, -.26)*.8*dirt(p, -.14);
  return .04+.96*max(up, lo);
`,
  },
  // Narrow gate
  gate: {
    fade: 0,
    glsl: `
  float fl = max(-.32-p.y, 0.), w = .018+.05*uLev, x = abs(p.x-uCx*.5);
  float pan = min(abs(fract((x-w)*3.6)-.5)*.6+.0, 1.);
  float t = .035+.05*sm(.02, .06, pan)*step(-.32, p.y);
  return max(t, sm(.008+fl*.10, -.008-fl*.05, x-w-fl*.8));
`,
  },
  // Steps going up
  stairs: {
    glsl: `
  float y = .60-p.y, k = log2(y+.20)*6.5+.05*S(P5);
  float f = fract(k), wd = .22+.75*y;
  float t = mix(.16, .95, sm(.42, .50, f)*sm(1., .97, f));
  return mix(.04, t, sm(wd, wd-.05-.1*y, abs(p.x-uCx*(1.-y*.8))));
`,
  },
  // Columns
  columns: {
    lib: true,
    glsl: `
  float x = (fract(p.x*1.7+.5+uCx*.3)-.5)/1.7;
  float w = .075-.008*sm(-.5, .4, p.y)+.028*sm(.36, .42, p.y)+.022*sm(-.40, -.45, p.y);
  float fl = .10*sin(x*150.);
  return mix((.10+.22*sm(.06, -.05, x*sign(uSun.x+.001)))*(1.+fl), 1., DK(w-abs(x)))*VR;
`,
  },
  // Long shadows of columns
  colonnade: {
    lib: true,
    glsl: `
  float y = .62-p.y, x = (p.x-uSun.x*1.4)/y*1.3+uCx;
  float f = abs(fract(x*2.2)-.5);
  return .10+.90*mix(1., sm(.21, .27+.05*y, f), sm(.50, .30, p.y))*sm(1.6, .2, abs(p.x-uCx));
`,
  },
  // Down the nave
  nave: {
    lib: true,
    glsl: `
  vec2 v = p-vec2(uCx*.5, -.04);
  float r = max(abs(v.x)*1.25, v.y > 0. ? length(v*vec2(1.25, .9)) : -v.y*1.3);
  float z = log2(max(r, .02))*2.6;
  float f = fract(z);
  return .05+.95*(.16+.50*sm(.30, .38, f)*sm(.98, .90, f)*exp(-r*1.6)
      +1.*LT(max(arch(v-vec2(0, .02), .035), -v.y-.09)));
`,
  },
  // Fan vault
  fanvault: {
    lib: true,
    glsl: `
  vec2 q = vec2((fract(p.x*.9+.5+uCx*.3)-.5)/.9, .60-p.y);
  float t = 1.;
  for (int k = 0; k < 2; k++) {
    vec2 v = q-vec2(k == 0 ? -.555 : .555, 1.02);
    float a = atan(v.x, -v.y), r = length(v);
    float rb = abs(fract(a*7.)-.5)/7.*r;
    t *= 1.-.72*sm(.012, .002, abs(rb-.0))*step(r, 1.05)-.55*sm(.010, .002, abs(fract(r*4.5)-.5)/4.5)
        *step(r, 1.05);
  }
  return clamp(t, .0, 1.)*(.35+.65*vn(p*1.7, P5, 7).x+.1);
`,
  },
  // Under a dome
  dome: {
    lib: true,
    glsl: `
  vec2 q = p-vec2(uCx*.5, .04);
  float r = length(q), a = atan(q.y, q.x);
  float oc = sm(.115, .10, r);
  float rb = abs(fract(a*16./TAU)-.5)*TAU/16.*r, ri = abs(fract(log2(r+.02)*2.5)-.5);
  float cof = sm(.010, .028, rb*.9-.02*r)*sm(.10, .18, .5-ri);
  float bm = exp(-pow(length(q-uSun.xy*.55)*2.6, 2.));
  return .05+.95*max(oc, (.12+.75*bm)*(.35+.65*cof)*step(.13, r));
`,
  },
  // Coffered ceiling
  coffers: {
    lib: true,
    glsl: `
  vec2 q = p-vec2(uCx*.4, .0);
  q /= 1.+.45*p.y;
  vec2 g = abs(fract(q*3.6)-.5);
  float d = max(g.x, g.y);
  return .10+.90*(sm(.44, .41, d)*(.35+.65*sm(.18, .42, d+.10*(fract(q.x*3.6)-.5)*sign(uSun.x)))+.0)*VR;
`,
  },
  // Spiral stair from above
  spiralstair: {
    lib: true,
    glsl: `
  vec2 q = p-vec2(uCx*.5, .02);
  float r = length(q), a = atan(q.y, q.x)/TAU;
  float k = a*16.+log(r+.06)*3.2;
  float f = fract(k);
  return .05+.95*sm(.085, .10, r)*(.16+.84*pow(f, 1.7))*exp(-r*.9)+.85*sm(.08, .05, r);
`,
  },
  // Bridge arches
  bridge: {
    lib: true,
    glsl: `
  float y = p.y+.02;
  float x = (fract(p.x*1.25+.5+uCx*.4)-.5)/1.25;
  float d = max(-(length(vec2(x, (y+.16)*.95))-.30), max(y-.20, -y-.16));
  d = min(d, max(max(abs(abs(x)-.40)-.10, y+.1), -y-.6));
  float re = y < -.18 ? .65+.35*sin(p.y*90.+4.*sin(p.x*9.+TAU*P5*3.)) : 1.;
  return mix(.10, 1., DK(d))*re;
`,
  },
  // Aqueduct
  viaduct: {
    lib: true,
    glsl: `
  float t = 1.;
  for (int k = 0; k < 2; k++) {
    float K = float(k), f = k == 0 ? 2.1 : 4.6;
    float y = k == 0 ? p.y+.22 : p.y-.13;
    float x = (fract(p.x*f+.5+uCx)-.5)/f, w = k == 0 ? .170 : .075;
    float H = k == 0 ? .24 : .15;
    float d = max(-rnd(vec2(x, y), w, -1.), max(y-H, -y-(k == 0 ? .6 : .12)));
    t *= mix(.16, 1., DK(d));
  }
  return t;
`,
  },
  // Temple front
  temple: {
    lib: true,
    glsl: `
  vec2 q = p-vec2(uCx*.5, -.08);
  float d = gab(q-vec2(0, .21), .52, .15);
  d = min(d, box(q-vec2(0, .185), vec2(.50, .022)));
  float x = (fract(q.x/.155+.5)-.5)*.155;
  d = min(d, max(max(abs(x)-.030, abs(q.x)-.49), max(q.y-.17, -q.y-.27)));
  d = min(d, box(q+vec2(0, .36), vec2(.56, .08)));
  return mix(.10, 1., DK(d));
`,
  },
  // Roofs of a village
  roofs: {
    lib: true,
    glsl: `
  float t = 1.;
  for (int k = 0; k < 3; k++) {
    float K = float(k), f = 3.4-.7*K;
    float X = p.x*f+K*.41;
    vec3 h = h3(ivec3(int(floor(X)), k, 67));
    vec2 q = vec2(fract(X)-.5, (p.y+.20+.13*K-.06*h.x)*f);
    float d = q.y > 0. ? gab(q, .50+.06*h.y, .30+.25*h.z) : abs(q.x)-.46;
    d = min(d, box(q-vec2(.18, .26), vec2(.05, .14+.1*h.x)));
    t *= mix(.52-.10*K, 1., DK(d/f));
  }
  return t;
`,
  },
  // A strong tower
  tower: {
    lib: true,
    glsl: `
  vec2 q = p-vec2(uCx*.8, -.55);
  float d = max(abs(q.x)-.115-.025*sm(.2, .0, q.y), max(-q.y, q.y-.72));
  d = min(d, max(abs(q.x)-.145, abs(q.y-.735)-.035));
  d = min(d, max(max(abs(q.x)-.145, abs(q.y-.79)-.028), .25*(abs(fract(q.x*13.8+.5)-.5)-.26)*.2));
  float w = box(q-vec2(0, .52), vec2(.013, .045));
  float h = p.y+.40-.05*vn(vec2(p.x*2., 1.), 0., 3).x;
  return mix(.08, 1., min(DK(d), 1.))*mix(.25, 1., DK(h))+.55*LT(w);
`,
  },
  // Lighthouse
  lighthouse: {
    lib: true,
    glsl: `
  vec2 q = p-vec2(uCx*.8, -.42);
  float d = max(abs(q.x)-.062+.030*q.y, max(-q.y, q.y-.56));
  d = min(d, box(q-vec2(0, .565), vec2(.068, .010)));
  d = min(d, max(abs(q.x)-.034, abs(q.y-.62)-.05));
  d = min(d, gab(q-vec2(0, .665), .05, .05));
  float rk = p.y+.36-.12*exp(-pow((p.x-uCx*.8)*3., 2.))-.03*vn(vec2(p.x*9., 1.), 0., 3).x;
  return mix(.08, 1., DK(min(d, rk)))+.8*LT(box(q-vec2(0, .625), vec2(.022, .028)));
`,
  },
  // Rafters of a barn
  rafters: {
    lib: true,
    glsl: `
  vec2 q = p-vec2(uCx*.4, .62);
  float a = abs(q.x)*.75+q.y;
  float f = abs(fract(q.x*4.6)-.5);
  float d = min((.5-f)/4.6-.012, abs(a)-.05);
  d = min(d, abs(fract(a*2.3+.5)-.5)/2.3-.009);
  return mix(.10, 1., sm(.0, .018, d))*sm(-.9, .1, -abs(q.x)+.4)*VR;
`,
  },
  // Light through barn boards
  slats: {
    lib: true,
    glsl: `
  float X = p.x*8.5+.25*uSun.x*p.y*8.;
  vec3 h = h3(ivec3(int(floor(X)), 2, 69));
  float g = min(fract(X), 1.-fract(X));
  float w = .03+.07*h.x*h.x;
  float kn = length((vec2(fract(X)-.3-.4*h.y, p.y-h.z*.9+.45))*vec2(1., 8.5))-.05;
  return .045+.955*max(sm(w, w*.3, g), .8*sm(.03, -.03, kn)*step(.5, h.x))*VR;
`,
  },
  // Picket fence
  fence: {
    lib: true,
    glsl: `
  float X = p.x*7.5+uCx;
  vec3 h = h3(ivec3(int(floor(X)), 4, 71));
  vec2 q = vec2(fract(X)-.5, (p.y+.06+.012*h.x)*7.5);
  q.x += .05*(h.y-.5)*q.y;
  float d = max(abs(q.x)-.27, q.y-1.+abs(q.x)*1.6)/7.5;
  d = min(d, min(abs(p.y+.12)-.018, abs(p.y+.36)-.018));
  return mix(.10, 1., DK(d));
`,
  },
  // Iron gate
  irongate: {
    lib: true,
    glsl: `
  vec2 q = p-vec2(uCx*.5, .0);
  float to = .30-.55*q.x*q.x*1.5+.10*sm(.05, .0, abs(q.x));
  float x = (fract(q.x*11.)-.5)/11.;
  float d = max(abs(x)-.0055, q.y-to-.03);
  d = min(d, abs(q.y-to)-.007);
  d = min(d, abs(q.y+.05)-.007);
  d = min(d, length(vec2(x, (q.y-to-.045)*.6))-.012);
  vec2 k = vec2((fract(q.x*5.5)-.5)/5.5, q.y+.13);
  d = min(d, abs(length(k)-.055)-.005);
  return mix(.12, 1., DK(d));
`,
  },
  // Pergola beams
  pergola: {
    lib: true,
    glsl: `
  vec2 q = rot(.30+.25*uSun.x)*p;
  float a = abs(fract(q.y*5.2+.06*S(P5))-.5), b = abs(fract(q.x*1.5+uCx)-.5);
  float t = mix(.14, 1., sm(.20, .27, a))*mix(.25, 1., sm(.08, .11, b));
  return t*(.55+.55*vn(p*2.6, P6, 9).x);
`,
  },
  // An old wall
  bricks: {
    lib: true,
    glsl: `
  vec2 q = p*vec2(5., 11.);
  float ro = floor(q.y);
  q.x += .5*mod(ro, 2.)+.15*hsh(ro, 3.);
  vec3 h = h3(ivec3(int(floor(q.x)), int(ro), 73));
  vec2 f = min(fract(q), 1.-fract(q));
  float jo = min(f.x/5., f.y/11.);
  float li = exp(-length(p-uSun.xy)*1.5);
  return clamp((.10+.40*h.x+.25*h.y*li)*sm(.002, .012, jo)*(.5+1.3*li)*(.7+.5*vn(p*9., 0., 3).x), 0., 1.);
`,
  },
  // Broken wall
  gap: {
    lib: true,
    glsl: `
  float e = uCx*.5+.16*(vn(vec2(p.y*3., 2.), 0., 3).x-.5);
  vec2 q = p*vec2(8., 13.);
  float ro = floor(q.y);
  q.x += .5*mod(ro, 2.);
  vec3 h = h3(ivec3(int(floor(q.x)), int(ro), 75));
  float w = .13+.10*(p.y+.5)+.05*uLev;
  float d = w-abs((floor(q.x)+.5-.5*mod(ro, 2.))/8.-e)+.05*(h.x-.5);
  vec2 f = min(fract(q), 1.-fract(q));
  return mix(.05+.09*h.y*sm(.0, .10, min(f.x, f.y*.7)), 1., sm(.012, -.012, -d));
`,
  },
  // A ruined arch
  ruin: {
    lib: true,
    glsl: `
  vec2 q = p-vec2(uCx*.6, -.06);
  float n = .06*(vn(q*6., 0., 3).x-.5)+.02*(vn(q*19., 0., 3).y-.5);
  float a = length(q-vec2(0, .02));
  float ring = q.y > .02 ? abs(a-.33)-.065 : abs(abs(q.x)-.33)-.065;
  float cu = min(q.x-.02-.5*(q.y-.30), q.y+.06-.25*(q.x-.3))+n*2.2;
  ring = max(ring, cu);
  float gr = q.y+.42+.08*sin(q.x*3.);
  return mix(.09, 1., DK(min(ring+n, gr+n)));
`,
  },
  // Looking up from a well
  well: {
    lib: true,
    glsl: `
  vec2 q = p-vec2(uCx*.4, .05);
  float r = length(q);
  float n = .012*vn(normalize(q)*4.+9., 0., 3).x;
  float k = log2(r+.02)*5.;
  vec2 f = vec2(fract(atan(q.y, q.x)/TAU*22.+.5*mod(floor(k), 2.)), fract(k));
  float jo = min(min(f.x, 1.-f.x)*2., min(f.y, 1.-f.y));
  return .03+.97*max(sm(.20+n, .18+n, r), sm(.05, .16, jo)*.45*exp(-(r-.19)*5.)*step(.19, r));
`,
  },
  // Gate of a fold
  sheepfold: {
    lib: true,
    glsl: `
  float y = p.y+.10;
  float X = p.x*9.;
  vec3 h = h3(ivec3(int(floor(X)), int(floor(y*13.)), 77));
  float to = .02+.03*vn(vec2(p.x*4., 1.), 0., 3).x;
  float gp = abs(p.x-uCx*.6)-.12;
  float d = max(y-to, -gp);
  float st = .10+.10*h.x;
  float bars = max(gp, abs(abs(y+.13)-.055)-.009);
  float gr = y+.36;
  return mix(st, 1., DK(d))*mix(.25, 1., DK(bars))*mix(.35, 1., DK(gr));
`,
  },
  // A steeple
  steeple: {
    lib: true,
    glsl: `
  vec2 q = p-vec2(uCx*.8, -.52);
  float d = max(abs(q.x)-.085, max(-q.y, q.y-.42));
  d = min(d, gab(q-vec2(0, .42), .11, .42));
  d = min(d, gab(q-vec2(.19, .20), .24, .14));
  d = min(d, max(abs(q.x-.19)-.20, q.y-.20));
  d = min(d, cross_(q-vec2(0, .82), .10));
  d = max(d, -max(arch(q-vec2(0, .33), .016), .27-q.y));
  float gr = q.y-.06-.03*sin(p.x*3.);
  return mix(.09, 1., DK(min(d, gr)));
`,
  },
  // Watchtowers on a wall
  citywall: {
    lib: true,
    glsl: `
  float y = p.y+.14;
  float x = (fract(p.x*1.1+.5+uCx*.4)-.5)/1.1;
  float cr = step(.5, fract(p.x*14.))*.022;
  float d = y-.05-cr;
  d = min(d, max(abs(x)-.085, y-.20-step(.5, fract(x*21.+.5))*.028));
  return mix(.10+.08*vn(p*vec2(9., 16.), 0., 3).x, 1., DK(d));
`,
  },

  // ---- Cloth

  // Swags of drapery
  drape: {
    glsl: `
  vec2 q = vec2((fract(p.x*.72+.5+uCx*.3)-.5)/.72, p.y);
  float w = vn(p*1.4, P5, 7).x-.5;
  float a = (.60-q.y)/(1.16-pow(q.x*1.42, 2.)*1.1);
  float f = .5+.5*sin(a*25.+w*3.+.6*S(P6));
  return mix(.05+.62*pow(f, 2.)*sm(1.1, .1, a), 1., sm(.84, .94, a+w*.05));
`,
  },
  // Curtains drawn back
  parted: {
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
  float x = abs(p.x-uCx*.4), g = .10+.26*uLev+.16*pow(sm(.5, -.6, p.y), 2.);
  return mix(folds(p, 24.), 1., 1.-sm(g-.015, g+.05, x));
`,
  },
  // Linen weave
  linen: {
    glsl: `
  vec2 q = rot(.03)*p*105.;
  vec3 w = vn(p*2., P5, 5);
  float a = sin(q.x+w.x*3.)*.5+.5, b = sin(q.y+w.y*3.)*.5+.5;
  return (.30+.35*max(a, b)+.35*a*b)*(.35+.75*sm(.25, .75, vn(p*1.3+4., P6, 7).x));
`,
  },
  // Torn in two
  torn: {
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
  float e = uCx+.20*(vn(vec2(p.y*2.2, 1.), P5, 3).x-.5)+.07*(vn(vec2(p.y*9., 4.), P6, 3).x-.5)
      +.025*(vn(vec2(p.y*31., 8.), P6, 2).x-.5),
    g = .015+.17*uLev*sm(-.75, .6, p.y);
  return mix(folds(p, 30.)*.6, 1., sm(g+.012, g-.010, abs(p.x-e)));
`,
  },
  // Silk
  silk: {
    glsl: `
  vec2 q = rot(.5)*p;
  vec3 w = vn(q*1.1, P5, 5);
  float f = .5+.5*sin(q.y*9.+w.x*7.+2.*sin(q.x*2.+w.y*3.));
  return .06+.90*pow(f, 1.6)*(.55+.55*w.z);
`,
  },
  // Fine pleats
  pleats: {
    lib: true,
    glsl: `
  float x = p.x*34.+2.2*vn(vec2(p.x*2., p.y*.7), P5, 7).x+p.y*1.5;
  float f = fract(x/PI);
  return .08+.80*pow(f, 1.4)*sm(1., .93, f)*(.5+.6*vn(p*vec2(2., .8), P6, 7).x);
`,
  },
  // Lace
  lace: {
    lib: true,
    glsl: `
  vec2 q = p*6.5;
  q.x += .5*mod(floor(q.y), 2.);
  vec2 g = fract(q)-.5;
  float r = length(g), a = atan(g.y, g.x);
  float fl = abs(r-.26-.07*cos(a*8.))-.035;
  float ho = min(fl, min(r-.07, abs(fract((q.x+q.y)*2.5)-.5)*.35-.03+step(r, .40)));
  return .12+.88*sm(-.02, .06, ho)*(.35+.80*vn(p*1.4, P6, 7).x);
`,
  },
  // A fringe
  fringe: {
    lib: true,
    glsl: `
  float y = p.y-.10-.05*sin(p.x*2.+S(P5)*.4);
  float X = p.x*26.+1.5*sin(p.y*5.+floor(p.x*26.)*1.7+S(P5*2.));
  float f = abs(fract(X)-.5);
  float th = mix(.12, 1., sm(.20, .32, f+.10*sm(-.1, -.4, y)));
  return y > 0. ? .10+.10*vn(p*vec2(60., 60.), 0., 3).x :
      mix(th, 1., sm(-.30, -.42-.05*hsh(floor(X), 5.), y));
`,
  },
  // Sackcloth
  sackcloth: {
    lib: true,
    glsl: `
  vec2 q = rot(-.05)*p*58.;
  q += 1.1*(vn(p*7., 0., 3).xy-.5);
  float a = abs(fract(q.x)-.5)+.14*vn(vec2(floor(q.x), p.y*9.), 0., 3).x,
    b = abs(fract(q.y)-.5)+.14*vn(vec2(p.x*9., floor(q.y)), 0., 3).y;
  return .06+.94*sm(.36, .52, min(a, b))*(.35+.9*vn(p*1.4, P5, 7).x)+.10*max(a, b);
`,
  },
  // Gauze moving
  gauze: {
    air: true,
    lib: true,
    glsl: `
  float t = 0.;
  for (int k = 0; k < 3; k++) {
    float K = float(k);
    vec3 w = vn(vec2(p.x*1.1+K*4., p.y*.5), P5, 5+2*k)-.5;
    t += pow(.5+.5*sin((p.x+w.x*.55)*(10.+4.*K)+w.y*6.+K), 3.);
  }
  return .20+.26*t;
`,
  },
  // Banners hanging
  banner: {
    lib: true,
    glsl: `
  float X = p.x*2.4+.5+uCx;
  float i = floor(X);
  vec2 q = vec2((fract(X)-.5)/2.4+.012*sin(p.y*5.+i*2.+S(P5)*.8), p.y);
  float L = -.12-.12*hsh(i, 7.);
  float d = max(abs(q.x)-.125, L-.09+abs(abs(q.x)-.0)*-.55*0.+abs(q.x)*.7-q.y+.0);
  float f = .12+.10*sin(q.x*40.+i);
  return mix(f, 1., DK(d))*VR;
`,
  },
  // A great sail
  sail: {
    lib: true,
    glsl: `
  vec2 q = rot(-.07)*(p-vec2(uCx*.5, -.02));
  float bl = .16*(1.-pow(q.y/.42, 2.));
  float d = max(abs(q.y)-.40, max(-q.x-.33+bl*.3, q.x-.30-bl));
  float se = abs(fract(q.x*6.+q.y*q.y*.8)-.5);
  float f = .16+.30*sm(.5, -.3, q.x)+.10*sm(.05, .0, se)*0.-.08*sm(.06, .0, se);
  d = min(d, box(q-vec2(-.02, -.02), vec2(.008, .60)));
  return mix(f, 1., DK(d));
`,
  },
  // Ropes
  rope: {
    lib: true,
    glsl: `
  float t = 1.;
  for (int k = 0; k < 6; k++) {
    float K = float(k);
    float x0 = -.80+.32*K+.10*hsh(K, 9.);
    float x = p.x-x0-.05*sin(p.y*2.+K)-.03*S(P5+K*.17)*(.5-p.y);
    float tw = abs(fract((p.y+x*2.)*22.)-.5);
    t *= mix(.10+.30*tw, 1., DK(abs(x)-.012-.004*tw));
  }
  return t;
`,
  },
  // A knotted net
  knots: {
    lib: true,
    glsl: `
  vec2 q = p;
  q += .03*vec2(S(P5+p.y*.4), S(P6+p.x*.4));
  q = rot(.785)*q*4.2;
  vec2 g = .5-abs(fract(q)-.5);
  float d = min(min(g.x, g.y)-.030-.02*vn(q*3., 0., 3).x, length(g)-.095)/4.2;
  return mix(.14, 1., DK(d));
`,
  },
  // Striped shawl
  stripes: {
    lib: true,
    glsl: `
  float x = p.x+.06*sin(p.y*3.+S(P5)*.5)+.10*(vn(p*1.2, P6, 5).x-.5);
  float X = (x-uCx)*9.;
  float b = sm(.10, .16, abs(fract(X)-.5))*sm(.05, .09, abs(fract(X*3.)-.5)
      +.10*step(1.5, mod(floor(X), 3.)));
  return (.12+.80*b)*(.45+.65*vn(vec2(p.x*7., p.y*.8), P5, 7).x);
`,
  },
  // Patchwork
  quilt: {
    lib: true,
    glsl: `
  vec2 q = rot(.12)*p*3.6;
  vec3 h = h3(ivec3(ivec2(floor(q)), 79));
  vec2 f = fract(q);
  float d = min(min(f.x, 1.-f.x), min(f.y, 1.-f.y));
  float st = h.y < .33 ? abs(fract((f.x+f.y)*3.)-.5) : h.y < .66 ? abs(fract(length(f-.5)*5.)-.5) :
      abs(fract(f.x*4.)-.5);
  return (.14+.55*h.x+.25*sm(.2, .3, st))*sm(.0, .05, d)*(.6+.5*vn(p*2., P6, 7).x);
`,
  },
  // Basket weave
  basket: {
    lib: true,
    glsl: `
  vec2 q = rot(.785)*p*6.;
  vec2 i = floor(q), f = fract(q)-.5;
  bool o_ = mod(i.x+i.y, 2.) < 1.;
  float a = o_ ? f.x : f.y, b = o_ ? f.y : f.x;
  return (.08+.70*sqrt(max(1.-a*a*3.9, 0.))*(.55+.45*abs(b)*2.)*sm(.05, .20, abs(fract(a*3.+.5)-.5)+.1))
      *(.5+.7*vn(p*1.4, P5, 7).x);
`,
  },
  // The hem of a robe
  hem: {
    lib: true,
    glsl: `
  float w = .03*sin(p.x*7.+S(P5)*.7)+.05*sin(p.x*2.3+1.);
  float y = p.y+.10-w;
  float f = .10+.42*pow(.5+.5*sin(p.x*22.+3.*sin(p.x*5.)+p.y*3.), 2.)*sm(.6, -.1, y);
  float b = sm(.012, .0, abs(y-.055)-.010);
  return mix(mix(f, .05, b), 1., sm(.004, -.012-SB, y));
`,
  },
  // A veil with light at its edge
  veil2: {
    lib: true,
    glsl: `
  float x = p.x-uCx+.12*sin(p.y*2.2+S(P5)*.4)+.04*sin(p.y*7.);
  float f = .5+.5*sin(x*30.+4.*sin(x*4.+p.y));
  return mix((.10+.30*f)*(.5+.7*exp(-max(-x, 0.)*2.5)), 1., sm(-.01, .05, x));
`,
  },
  // Cloth slung low
  hammock: {
    lib: true,
    glsl: `
  float y = p.y-.36+.62*exp(-pow((p.x-uCx*.5)*1.25, 2.))*(1.+.03*S(P5));
  float f = .5+.5*sin(atan(p.x-uCx*.5, .75-p.y)*30.);
  return mix(.10+.45*pow(f, 2.)*sm(.0, .5, y), 1., sm(.01, -.015-SB, y));
`,
  },
  // Tent flap open
  bedouin: {
    lib: true,
    glsl: `
  vec2 q = p-vec2(uCx*.6, -.55);
  float w = (.10+.12*uLev)*(1.-pow(clamp(q.y/.95, 0., 1.), 1.6))*1.7;
  float d = abs(q.x)-w;
  float f = .5+.5*sin(atan(q.x, 1.1-q.y)*46.);
  return mix(.06+.26*pow(f, 2.)*exp(-max(d, 0.)*2.), 1., LT(d));
`,
  },

  // ---- Growing

  // Bare branches
  branches: {
    glsl: `
  vec2 q = p-vec2(uCx > 0. ? .98 : -.98, -.60);
  q = rot(uCx > 0. ? .34 : -.34)*q;
  float d = tree(q, .40, .50+.018*S(P5), .019);
  return mix(.10, 1., sm(-SB*.7, SB, d));
`,
  },
  // Tall trees
  grove: {
    glsl: `
  float t = 1.;
  for (int k = 0; k < 3; k++) {
    float K = float(k), f = 3.+1.7*K;
    float x = p.x*f+K*.37;
    vec3 h = h3(ivec3(int(floor(x)), k, 23));
    float w = (.06+.10*h.x)*(1.1-.16*K);
    float u = abs(fract(x)-.5-(h.y-.5)*.4+.02*sin(p.y*6.+h.z*9.))-w*(1.-.25*p.y);
    t *= 1.-(.72-.20*K)*sm(.03, -.02, u);
  }
  return t*(.7+.4*vn(p*vec2(2., 3.), P5, 7).x);
`,
  },
  // Light through leaves
  canopy: {
    glsl: `
  float s = 0.;
  for (int k = 0; k < 3; k++) {
    float K = float(k), f = 3.4+2.6*K;
    vec2 q = p*f+K*5.+.12*vec2(S(P5+K*.3), S(P6+K*.2));
    vec3 h = h3(ivec3(ivec2(floor(q)), k+70));
    vec2 c = .3+.4*h.xy;
    float R = .20+.26*h.z;
    s += sm(R, R*.62, length(fract(q)-c))*(.75-.15*K)*step(.25, h.z);
  }
  return .08+min(s, 1.)*.92*(.6+.5*vn(p*1.6, P5, 7).x);
`,
  },
  // Tangle of thorns
  thorns: {
    glsl: `
  float t = 1.;
  for (int k = 0; k < 4; k++) {
    float K = float(k);
    vec2 q = rot(-.5+K*.62)*p;
    q.y -= .30-.2*K;
    float y = .10*sin(q.x*3.1+K*1.7+.25*S(P5))+.03*sin(q.x*8.+K);
    float u = q.y-y;
    float x = q.x*8.+K*.3;
    float f = fract(x)-.5, si = mod(floor(x), 2.) < 1. ? 1. : -1.;
    float d = min(abs(u)-.0075, max((abs(f+u*si*2.2)-.13*(1.-u*si/.075))*.10, -u*si));
    t *= 1.-.80*sm(SB*.8, -SB*.6, d);
  }
  return t;
`,
  },
  // Ferns
  fern: {
    lib: true,
    glsl: `
  float t = 1.;
  for (int i = 0; i < 7; i++) {
    vec3 h = h3(ivec3(i, 3, 85));
    float I = float(i);
    vec2 q = p-vec2(-.80+.27*I+.10*(h.x-.5), -.60);
    float A = (I-3.)*.13+(h.x-.5)*.5+.025*S(P5+h.y);
    q = rot(-A)*q;
    q.x += (A > 0. ? -.42 : .42)*q.y*q.y;
    float d = fernd(q, .74+.40*h.y, .135, 19.);
    t *= 1.-(.50+.35*h.z)*(1.-DK(d));
  }
  return t;
`,
  },
  // Ivy round the edge
  ivy: {
    lib: true,
    glsl: `
  vec2 q = p*7.5;
  float t = 1.;
  float ed = sm(.20, .62, max(abs(p.x)*.62, abs(p.y))+.10*(vn(p*3., 0., 3).x-.5));
  for (int y = -1; y <= 1; y++) for (int x = -1; x <= 1; x++) {
    vec2 i = floor(q)+vec2(x, y);
    vec3 h = h3(ivec3(ivec2(i), 87));
    vec2 v = rot(h.x*6.28+.06*S(P5+h.y))*(q-i-.2-.6*h.yz);
    float a = atan(v.x, v.y);
    float d = length(v)-.52*(1.+.24*cos(a*5.)+.10*cos(a))*(.7+.4*h.z);
    t *= 1.-.78*step(h.x*.9+.05, ed*1.1)*sm(SB*6., -SB*5., d);
  }
  return max(t, .04);
`,
  },
  // Olive branches
  olive: {
    lib: true,
    glsl: `
  float t = 1.;
  for (int k = 0; k < 3; k++) {
    float K = float(k);
    vec2 q = rot(-.35+.30*K+.02*S(P5+K*.3))*(p-vec2(uCx > 0. ? .95 : -.95, .42-.28*K))*vec2(uCx > 0. ?
        -1. : 1., 1.);
    float y = q.y+.12*q.x*q.x+.02*sin(q.x*9.);
    float d = max(abs(y)-.006, max(-q.x, q.x-.95));
    float x = q.x*13.;
    for (int j = -1; j <= 1; j++) {
      float i = floor(x)+float(j);
      if (i < 1. || i > 12.) continue;
      float si = mod(i, 2.) < 1. ? 1. : -1.;
      vec2 v = vec2(q.x-(i+.5)/13., y);
      v = rot(si*(1.05-.03*i)+PI*(.5-.5*si)*0.)*vec2(v.x*si, v.y);
      v = si > 0. ? v : vec2(v.x, v.y);
      d = min(d, leaf(vec2(v.y*si, v.x*si).yx, .115, .021));
    }
    t *= 1.-.80*(1.-DK(d));
  }
  return t;
`,
  },
  // Willow
  willow: {
    lib: true,
    glsl: `
  float t = 1.;
  for (int k = 0; k < 3; k++) {
    float K = float(k), f = 9.+4.*K;
    float X = p.x*f+K*.4+.5*sin(p.y*2.+K+TAU*P5)*(.6-p.y)*.7;
    vec3 h = h3(ivec3(int(floor(X)), k, 91));
    float x = fract(X)-.5-.15*(h.x-.5);
    float L = -.50+.55*h.y;
    float lf = abs(fract(p.y*13.+h.z+abs(x)*1.4)-.5);
    float d = min(abs(x)-.03, max(abs(x)-.26*sm(.05, .4, lf), 0.));
    t *= 1.-(.42+.12*K)*sm(.12, -.06, d)*sm(L-.06, L+.06, p.y);
  }
  return t;
`,
  },
  // A line of pines
  pines: {
    lib: true,
    glsl: `
  float t = 1.;
  for (int k = 0; k < 3; k++) {
    float K = float(k), f = 5.2-1.3*K;
    float X = p.x*f+K*.33;
    vec3 h = h3(ivec3(int(floor(X)), k, 93));
    vec2 q = vec2(fract(X)-.5-.16*(h.x-.5), (p.y+.46+.05*K)*f);
    float H = 1.5+.9*h.y+.3*K;
    float u = q.y/H;
    float w = .36*(1.-u)*(.62+.38*fract(-u*7.));
    float d = max(abs(q.x)-w-.015, q.y-H)/f;
    t *= 1.-(.44+.14*K)*(1.-DK(d));
  }
  return t;
`,
  },
  // Cypresses
  cypress: {
    lib: true,
    glsl: `
  float t = 1.;
  for (int i = 0; i < 7; i++) {
    vec3 h = h3(ivec3(i, 9, 95));
    float x0 = -.85+.28*float(i)+.10*h.x, H = .45+.42*h.y;
    vec2 q = p-vec2(x0, -.42-.02*h.z);
    q.x += .008*S(P5+h.z)*q.y*6.;
    float u = clamp(q.y/H, 0., 1.);
    float w = .052*pow(sin(PI*pow(u*.96+.03, .62)), .8)*(1.+.12*sin(q.y*70.+h.x*9.));
    float d = max(abs(q.x)-w, max(-q.y-.02, q.y-H));
    t *= 1.-(.55+.30*h.z)*(1.-DK(d));
  }
  return t*mix(.35, 1., DK(p.y+.40-.03*sin(p.x*3.)));
`,
  },
  // Bamboo
  bamboo: {
    lib: true,
    glsl: `
  float t = 1.;
  for (int k = 0; k < 3; k++) {
    float K = float(k), f = 4.6+1.6*K;
    float X = p.x*f+K*.37+.10*(p.y+.5)*sin(K+1.)+.05*S(P5+K*.2)*(p.y+.5);
    vec3 h = h3(ivec3(int(floor(X)), k, 97));
    float x = fract(X)-.5-.4*(h.x-.5);
    float n = abs(fract(p.y*(2.6+h.y)+h.z)-.5);
    float d = (abs(x)-(.085-.016*K)*(1.+.18*sm(.46, .5, n)))/f;
    float gp = sm(.485, .495, n);
    t *= 1.-(.70-.17*K)*(1.-DK(d))*(1.-.6*gp);
  }
  for (int i = 0; i < 10; i++) {
    vec3 h = h3(ivec3(i, 11, 97));
    vec2 v = rot(1.9+1.1*h.z+.05*S(P5+h.x))*(p-vec2((h.x-.5)*1.9, h.y-.35));
    t *= 1.-.55*(1.-DK(leaf(v, .19, .020)));
  }
  return t;
`,
  },
  // Birch trunks
  birch: {
    lib: true,
    glsl: `
  float t = 1.;
  for (int k = 0; k < 2; k++) {
    float K = float(k), f = 2.7+1.9*K;
    float X = p.x*f+K*.45;
    vec3 h = h3(ivec3(int(floor(X)), k, 99));
    float x = fract(X)-.5-.36*(h.x-.5)+.05*sin(p.y*3.+h.y*9.);
    float w = .085+.05*h.z;
    float d = (abs(x)-w)/f;
    float ma = sm(.60, .70, vn(vec2(x*7.+h.x*9., p.y*24.), 0., 3).x);
    t *= mix(1., .30+.30*sm(-w, w, x*sign(uSun.x+.01))-.24*ma, 1.-DK(d));
  }
  return max(t, .04);
`,
  },
  // Long grass
  grass: {
    lib: true,
    glsl: `
  float t = 1.;
  for (int i = 0; i < 34; i++) {
    vec3 h = h3(ivec3(i, 13, 101));
    float x0 = -1.+2.*(float(i)+h.x)/34., H = .20+.40*h.y*h.y+.12*h.z, y = (p.y+.55)/H;
    if (y > 1.) continue;
    float x = x0+(h.z-.5)*.34*y*y+.022*S(P5*2.+x0*.4)*y*y;
    t *= 1.-(.45+.40*h.z)*sm(SB, -SB*.4, abs(p.x-x)-.0085*(1.-y));
  }
  return t*mix(.30, 1., sm(-.58, -.34, p.y));
`,
  },
  // Wild flowers
  meadow: {
    lib: true,
    glsl: `
  float t = 1.;
  for (int i = 0; i < 20; i++) {
    vec3 h = h3(ivec3(i, 15, 103));
    float x0 = -1.+2.*(float(i)+h.x)/20., H = .22+.45*h.y;
    vec2 q = p-vec2(x0, -.55);
    float be = .05*(h.z-.5)+.014*S(P5*2.+h.x);
    float u = q.y/H;
    float d = max(abs(q.x-be*u*u)-.0030, max(-q.y, q.y-H));
    vec2 v = q-vec2(be, H);
    float a = atan(v.y, v.x), r = length(v);
    float R = .020+.022*h.z;
    d = min(d, r-R*(.75+.25*cos(a*(h.x > .5 ? 6. : 5.)+h.z*6.)));
    t *= 1.-(.50+.36*h.x)*(1.-DK(d));
  }
  return t;
`,
  },
  // Heavy flower heads
  sunflowers: {
    lib: true,
    glsl: `
  float t = 1.;
  for (int i = 0; i < 6; i++) {
    vec3 h = h3(ivec3(i, 17, 105));
    float x0 = -.80+.32*float(i)+.12*(h.x-.5), H = .42+.34*h.y;
    vec2 q = p-vec2(x0, -.55);
    float be = .07*(h.z-.5)+.010*S(P5+h.x);
    float u = q.y/H;
    float d = max(abs(q.x-be*u*u)-.006, max(-q.y, q.y-H));
    vec2 v = (q-vec2(be, H))*vec2(1., 1.25);
    float a = atan(v.y, v.x), r = length(v);
    d = min(d, r-.058-.030*abs(sin(a*9.)));
    d = min(d, leaf(rot(-1.+.3*h.x)*(q-vec2(be*.2, H*.45)), .13, .035));
    t *= 1.-(.58+.28*h.z)*(1.-DK(d));
  }
  return t;
`,
  },
  // A seed clock
  dandelion: {
    lib: true,
    glsl: `
  vec2 q = p-vec2(uCx*.9, .06);
  float r = length(q), a = atan(q.y, q.x);
  float k = abs(fract(a*26./TAU)-.5)*TAU/26.*r;
  float d = min(r-.028, max(k-.0016, r-.23));
  vec2 v = fold(q, 26.)-vec2(.225, 0);
  float tu = abs(fract(atan(v.y, v.x+.02)*2.6)-.5)*.02;
  d = min(d, max(tu-.0015, max(length(v)-.045, -v.x-.002)));
  d = min(d, max(abs(q.x-.05*q.y*q.y-.0)-.0045, q.y));
  return mix(.18, 1., sm(-SB*.4, SB*.7, d));
`,
  },
  // Blossom
  blossom: {
    lib: true,
    glsl: `
  vec2 q = p-vec2(uCx > 0. ? 1.0 : -1.0, .10);
  q.x *= uCx > 0. ? -1. : 1.;
  float t = 1.;
  for (int k = 0; k < 3; k++) {
    float K = float(k);
    vec2 v = rot(.30-.34*K+.015*S(P5+K*.2))*q;
    float y = v.y+.10*sin(v.x*2.6+K)+.012*sin(v.x*19.);
    float d = max(abs(y)-.012*(1.2-v.x), v.x-1.15);
    float X = v.x*11.+K;
    vec3 h = h3(ivec3(int(floor(X)), k, 107));
    vec2 f = vec2((fract(X)-.5)/11., y-.055*(h.x-.5)*2.);
    float a = atan(f.y, f.x);
    d = min(d, length(f)-.034*(.72+.28*cos(a*5.+h.y*6.))*step(.25, h.z)*step(1., X)*step(v.x, 1.1));
    t *= 1.-.74*(1.-DK(d));
  }
  return t;
`,
  },
  // Roots
  roots: {
    lib: true,
    glsl: `
  vec2 q = vec2(p.x-uCx*.5, -(p.y-.52));
  q.x += .03*sin(q.y*11.)+.015*sin(q.y*29.+1.);
  float d = tree(q, .22, .62, .030);
  return mix(.14, 1., DK(d));
`,
  },
  // A seedling
  sprout: {
    lib: true,
    glsl: `
  vec2 q = p-vec2(uCx*.8, -.38);
  q.x += .012*S(P5)*q.y*3.;
  float H = .34+.10*uLev;
  float d = max(abs(q.x-.05*sin(q.y*5.))-.0075, max(-q.y, q.y-H));
  vec2 v = q-vec2(.05*sin(H*5.), H-.01);
  d = min(d, min(leaf(rot(.95)*v, .20, .050), leaf(rot(-1.05)*v, .17, .044)));
  d = min(d, q.y+.005-.03*(vn(vec2(p.x*7., 1.), 0., 3).x)+.04*abs(q.x));
  return mix(.10, 1., DK(d));
`,
  },
  // Bowed barley
  barley: {
    lib: true,
    glsl: `
  float t = 1.;
  for (int i = 0; i < 18; i++) {
    vec3 h = h3(ivec3(i, 19, 109));
    float x0 = -1.05+2.1*(float(i)+h.x)/18., H = .45+.25*h.y;
    float si = 1.;
    vec2 q = p-vec2(x0, -.56);
    float bw = .10+.06*h.z+.012*S(P5*2.+x0*.3);
    float u = clamp(q.y/H, 0., 1.);
    float d = max(abs(q.x-bw*pow(u, 3.)*si)-.0028, max(-q.y, q.y-H));
    vec2 v = rot(1.0+.5*h.z)*(q-vec2(bw*si, H));
    float hh = .15;
    float w = .011*sin(PI*clamp(v.y/hh, 0., 1.))*(1.+.35*sin(v.y*150.));
    d = min(d, max(abs(v.x)-w, max(-v.y, v.y-hh)));
    float aw = max(abs(abs(v.x)-.10*v.y)-.0012, max(-v.y, v.y-.23));
    d = min(d, aw);
    t *= 1.-(.48+.34*h.z)*(1.-DK(d));
  }
  return t;
`,
  },
  // Rows of vines
  vineyard: {
    lib: true,
    glsl: `
  float z = .40/max(.20-p.y, .02);
  float X = (p.x-uCx*.5)*z*2.1;
  float f = abs(fract(X)-.5);
  float n = vn(vec2(floor(X)*3.+p.x*z*8., z*7.), 0., 3).x;
  float t = mix(.16, 1., sm(.16, .30, f+.22*(n-.5)));
  return p.y > .19 ? mix(.6, 1., sm(.0, .10, p.y-.20)) : mix(t, .75, sm(2., 9., z));
`,
  },
  // One leaf, very close
  leafveins: {
    lib: true,
    glsl: `
  vec2 q = rot(.7)*(p-vec2(uCx*.4, 0.));
  float a = abs(q.y);
  float k = q.x*5.2-a*4.6;
  float v = abs(fract(k)-.5)/5.2;
  float d = min(a-.012*(1.2-q.x), .5/5.2-v-.004);
  float ne = vor(q*17., 0.).x;
  return (.20+.55*vn(p*1.6, P5, 7).x)*(.62+.38*sm(.0, .10, ne))+.55*sm(.014, .0, d);
`,
  },
  // Lily pads
  pads: {
    lib: true,
    glsl: `
  vec2 q = (p+vec2(.03*S(P5), .02*S(P6)))*vec2(3.2, 5.4);
  float t = 1.;
  for (int y = -1; y <= 1; y++) for (int x = -1; x <= 1; x++) {
    vec2 i = floor(q)+vec2(x, y);
    vec3 h = h3(ivec3(ivec2(i), 111));
    vec2 v = rot(h.x*6.28)*(q-i-.25-.5*h.yz);
    float a = abs(atan(v.y, v.x));
    float d = max(length(v)-.30-.16*h.x, .0-(a-.20)*length(v));
    t *= 1.-.80*step(.38, h.z)*sm(SB*4., -SB*3., d);
  }
  return t;
`,
  },
  // Kelp
  kelp: {
    lib: true,
    glsl: `
  float t = 1.;
  for (int k = 0; k < 9; k++) {
    float K = float(k);
    vec3 h = h3(ivec3(k, 21, 113));
    float x = p.x-(-.95+.24*K)-.10*sin(p.y*3.4+K*1.7+TAU*P5)-.03*sin(p.y*8.+TAU*P6+K);
    float s = mod(floor(p.y*8.+h.x*3.), 2.) < 1. ? 1. : -1.;
    vec2 v = vec2(x*s, fract(p.y*8.+h.x*3.)/8.);
    float d = min(abs(x)-.005, leaf(rot(-.95)*(v-vec2(0, .01)), .115, .020));
    t *= 1.-(.40+.38*h.z)*(1.-DK(d))*sm(.55, .10, p.y-.6*h.y);
  }
  return t;
`,
  },
  // Hanging greenery
  hanging: {
    lib: true,
    glsl: `
  float t = 1.;
  for (int k = 0; k < 2; k++) {
    float K = float(k), f = 8.+3.*K;
    float X = p.x*f+K*.5;
    vec3 h = h3(ivec3(int(floor(X)), k, 115));
    float L = .42-.52*h.y*h.y-.06*K;
    float x = fract(X)-.5+.10*S(P5+h.x)*(.5-p.y);
    vec2 g = vec2(x, (fract(p.y*17.+h.z)-.5)*f/17.);
    float si = mod(floor(p.y*17.+h.z), 2.) < 1. ? 1. : -1.;
    float d = min(abs(x)-.018, length((g-vec2(.10*si, 0.))*vec2(1., 1.25))-.13);
    t *= 1.-(.66-.16*K)*sm(.05, -.05, d)*sm(L-.02, L+.03, p.y);
  }
  return t;
`,
  },
  // Rings of a tree
  treerings: {
    lib: true,
    glsl: `
  vec2 q = p-vec2(uCx*.6, -.02);
  float a = atan(q.y, q.x);
  float r = length(q)*(1.+.10*sin(a*2.+1.)+.05*sin(a*3.))+.012*vn(q*5., 0., 3).x;
  float k = r*30.+1.5*vn(vec2(r*9., 1.), 0., 3).x;
  float f = .5+.5*cos(k*TAU*.5);
  float cr = sm(.016, .0, abs(sin(a*3.5+.8))*r)*sm(.02, .3, r)*.5;
  return (.16+.62*pow(f, .7)*(1.-cr))*mix(1., .0, sm(.50, .53, r))+sm(.52, .56, r)*.9;
`,
  },

  // ---- Land and water

  // Water light
  caustic: {
    glsl: `
  vec3 w = vn(p*1.7, P5, 7);
  float a = ridge(p*3.4+w.xy*1.5, P6, 17), b = ridge(p*5.2+w.yz*1.7+5., P5, 19);
  return .14+.86*sm(.35, 1., pow(max(a, b*.92), 3.));
`,
  },
  // A path through hills
  footpath: {
    glsl: `
  float hz = .06;
  float z = .36/max(hz-p.y, .01);
  float x = (p.x-uCx*.5)*z-1.1*sin(z*.62+.4);
  float r = sm(.62, .50, abs(x))*step(p.y, hz);
  float h = vn(vec2(p.x*2.4, 1.), .0, 3).x*.10;
  return p.y > hz ? (p.y < hz+h ? .22 : 1.) : mix(.14+.10*vn(vec2(p.x*z, z*2.), .0, 3).x, 1., r);
`,
  },
  // Dunes
  dunes: {
    lib: true,
    glsl: `
  float t = 1.;
  for (int k = 0; k < 4; k++) {
    float K = float(k);
    float x = p.x*(1.+.25*K)+K*.7;
    float h = -.06-.13*K+.10*sin(x*2.3+K*2.)+.05*abs(sin(x*1.7+K));
    float u = p.y-h;
    float ri = .5+.5*sin((p.y*60.+18.*sin(x*2.+K))*(1.-.12*K));
    t *= mix(.62-.09*K+.06*ri*sm(-.25, .0, u), 1., sm(-.010-.006*K, .010+.006*K, u));
  }
  return t;
`,
  },
  // Between two cliffs
  cliffs: {
    lib: true,
    glsl: `
  float s = sign(p.x-uCx*.4), x = abs(p.x-uCx*.4);
  float e = .16+.20*(p.y+.5)+.10*(vn(vec2(p.y*2.4, s*3.), 0., 3).x-.5)
      +.05*(vn(vec2(p.y*8., s*5.), 0., 3).x-.5);
  float st = .08+.16*pow(vn(vec2(x*3., p.y*19.), 0., 3).x, 2.)*exp(-(x-e)*3.);
  return mix(1., st, sm(-SB, SB, x-e));
`,
  },
  // Cracked earth
  cracked: {
    lib: true,
    glsl: `
  float z = .50/max(.42-p.y, .05);
  vec2 q = vec2(p.x*z, z)*vec2(4.6, 5.);
  vec3 v = vor(q+.35*(vn(q*2., 0., 3).xy-.5), 0.);
  float d = sm(.03, .12, v.x);
  return p.y > .38 ? .9 : (.06+.94*d)*(.35+.5*v.y+.2*vn(q*5., 0., 3).x)*mix(1., .8, sm(3., 8., z));
`,
  },
  // One mountain
  onepeak: {
    lib: true,
    glsl: `
  float x = p.x-uCx*.6;
  float n = .05*(vn(vec2(p.x*5., 1.), 0., 3).x-.5)+.022*(vn(vec2(p.x*17., 3.), 0., 3).x-.5);
  float h = .24-.95*pow(abs(x), .92)+n;
  h = max(h, -.36+.10*vn(vec2(p.x*2., 7.), 0., 3).x);
  float u = p.y-h;
  float ri = vn(vec2(x*7.+u*4., u*7.), 0., 3).x;
  return mix(.10+.30*sm(-.35, .0, u)*sm(.40, .70, ri)*step(0., x*sign(uSun.x+.01)+.02), 1., DK(u));
`,
  },
  // Terraced fields
  terraces: {
    lib: true,
    glsl: `
  float n = vn(p*vec2(1.3, 2.)+vec2(uCx, 0.), 0., 3).x*.7+vn(p*vec2(3., 5.), 0., 3).y*.14-p.y*.9;
  float k = n*9.;
  float f = fract(k);
  return mix(.95, .12+.70*pow(f, 1.2)*sm(.0, .06, f)*(.5+.6*h3(ivec3(int(floor(k)), 1, 129)).x),
      sm(.34, .26, p.y+.10*vn(vec2(p.x*2., 1.), 0., 3).x));
`,
  },
  // A river finding the sea
  delta: {
    lib: true,
    glsl: `
  vec2 q = vec2(p.x-uCx*.5, .52-p.y);
  q.x += .10*sin(q.y*5.)*q.y+.03*sin(q.y*13.);
  float d = tree(q, .30, .36, .026);
  float w = vn(p*5., 0., 3).x;
  return .14+.10*w+.80*sm(SB*.9, -SB, d-.008*w);
`,
  },
  // A deep valley
  valley: {
    lib: true,
    glsl: `
  float t = 1.;
  for (int k = 0; k < 5; k++) {
    float K = float(k);
    float s = mod(K, 2.) < 1. ? 1. : -1.;
    float x = (p.x-uCx*.4)*s;
    float h = .30-.13*K-(.95-.08*K)*max(.42-.03*K-x, 0.)+.05*(vn(vec2(p.x*4.+K*5., K), 0., 3).x-.5);
    t *= mix(.60-.05*K, 1., sm(-.012-.005*K, .012+.005*K, p.y-h));
  }
  return t;
`,
  },
  // Islands
  islands: {
    lib: true,
    glsl: `
  float hz = -.06;
  float t = 1.;
  for (int i = 0; i < 5; i++) {
    vec3 h = h3(ivec3(i, 31, 131));
    float x = p.x-(-.70+.36*float(i)+.14*(h.x-.5));
    float w = .10+.13*h.y, H = .05+.13*h.z;
    float y0 = hz-.035*float((i*3)%5);
    float pr = H*sm(w, 0., abs(x))*(1.+.35*(vn(vec2(p.x*13., h.x*9.), 0., 3).x-.5));
    float up = max(p.y-y0-pr, y0-p.y);
    float dn = max(y0-p.y-pr*1.3*(1.+.2*sin(p.y*140.+TAU*P5*5.)), p.y-y0);
    t *= mix(.36, 1., DK(up))*mix(.62, 1., DK(dn));
  }
  return t;
`,
  },
  // Sea stacks
  stacks: {
    lib: true,
    glsl: `
  float t = 1.;
  for (int i = 0; i < 4; i++) {
    vec3 h = h3(ivec3(i, 33, 133));
    float x = p.x-(-.62+.42*float(i)+.16*(h.x-.5));
    float H = .16+.42*h.y, w = .055+.05*h.z;
    float y = p.y+.26;
    float n = .030*(vn(vec2(p.y*8., float(i)*3.+sign(x)), 0., 3).x-.5);
    float d = max(abs(x)-w*(1.15-.45*y/H)-n, max(-y-.02, y-H-.05*(vn(vec2(p.x*9., h.x*7.), 0., 3).x-.5)
        +.6*abs(x+.02*(h.z-.5))));
    t *= mix(.26, 1., DK(d));
  }
  float w = p.y+.26+.006*sin(p.x*30.+TAU*P5*4.);
  return t*mix(.45+.25*vn(vec2(p.x*4., p.y*34.), P5, 9).x, 1., DK(w));
`,
  },
  // Ice breaking up
  floes: {
    lib: true,
    glsl: `
  float z = .45/max(.34-p.y, .05);
  vec2 q = vec2(p.x*z, z)*2.6+vec2(.10*S(P5), 0.);
  vec3 v = vor(q, P6);
  float g = sm(.06, .14, v.x-.05*uLev);
  float fa = sm(5.5, 2.6, z);
  return mix(.60+.25*sm(.27, .36, p.y), mix(.07, .35+.60*v.y, g)*(.8+.3*vn(q*5., 0., 3).x), fa);
`,
  },
  // Stepping stones
  stepping: {
    lib: true,
    glsl: `
  float z = .36/max(.24-p.y, .03);
  float x = (p.x-uCx*.4)*z-.35*sin(z*1.3);
  float i = floor(z*2.4);
  vec2 v = vec2(x-.12*(hsh(i, 15.)-.5), (fract(z*2.4)-.5)/2.4);
  float r = length(v*vec2(1., 1.15))-.155-.03*hsh(i, 16.)-.012*sin(atan(v.y, v.x)*3.+i);
  float w = .10+.16*pow(vn(vec2(p.x*z*2., z*5.), P5, 17).x, 2.);
  return p.y > .22 ? .5+.4*sm(.2, .5, p.y) : mix(w, .95, sm(.02, -.02, r))*mix(1., .7, sm(3., 9., z));
`,
  },
  // Pebbles
  pebbles: {
    lib: true,
    glsl: `
  vec2 q = rot(.3)*p*5.6;
  vec3 v = vor(q, 0.);
  vec3 k = vor(q*2.3+9., 0.);
  float a = sm(.05, .34, v.x);
  return (.05+.85*a*(.35+.65*v.y)*(.75+.5*(vn(q*6., 0., 3).x-.5))+.12*sm(.05, .3, k.x)*(1.-a))*(.55
      +.6*vn(p*1.6, P5, 7).x);
`,
  },
  // Ripples in sand
  sandripple: {
    lib: true,
    glsl: `
  float z = .55/max(.50-p.y, .06);
  vec2 q = vec2(p.x*z, z);
  float n = vn(q*2., 0., 3).x*2.2+vn(q*5., 0., 3).y*.5;
  float k = q.y*11.+q.x*2.6+n*1.7;
  float f = fract(k);
  return mix(.50, .10+.85*sm(.0, .62, f)*sm(1., .86, f), sm(3.6, 1.6, z))*(.5+.6*vn(p*1.5, P6, 7).x);
`,
  },
  // Standing stones
  stones: {
    lib: true,
    glsl: `
  float hy = -.24+.04*sin(p.x*2.+1.);
  float t = DK(p.y-hy);
  for (int i = 0; i < 7; i++) {
    vec3 h = h3(ivec3(i, 35, 135));
    float x0 = -.72+.24*float(i)+.06*(h.x-.5);
    vec2 q = rot((h.y-.5)*.16)*(p-vec2(x0, -.26));
    float H = .20+.20*h.z, w = .042+.022*h.x;
    float d = max(abs(q.x)-w*(1.1-.35*q.y/H)-.004*sin(q.y*17.+h.x*9.), max(-q.y, q.y-H+1.1*q.x*(h.y-.5)));
    t = min(t, DK(d));
  }
  return .11+.89*t;
`,
  },
  // A cairn
  cairn: {
    lib: true,
    glsl: `
  vec2 q = p-vec2(uCx*.8, -.38);
  float d = 9., y = 0.;
  for (int i = 0; i < 6; i++) {
    vec3 h = h3(ivec3(i, 37, 137));
    float I = float(i), b = .062-.008*I, w = .165-.024*I+.02*h.x;
    d = min(d, ell(rot((h.y-.5)*.14)*(q-vec2(.035*(h.z-.5), y+b)), vec2(w, b)));
    y += b*1.86;
  }
  return mix(.11, 1., min(DK(d), DK(q.y-.01-.03*sin(p.x*3.))));
`,
  },
  // A ploughed field
  furrows: {
    lib: true,
    glsl: `
  float hz = .10+.02*sin(p.x*2.);
  float z = .32/max(hz-p.y, .012);
  float X = (p.x-uCx*.8)*z*3.4+.10*sin(z*3.);
  float f = fract(X);
  float n = vn(vec2(X*4., z*20.), 0., 3).x;
  return p.y > hz ? .95 : mix(.10+.75*sm(.0, .5, f)*sm(1., .8, f)*(.6+.6*n), .42, sm(2.5, 9., z));
`,
  },
  // Rain on a pond
  drops: {
    lib: true,
    glsl: `
  float t = 0.;
  for (int k = 0; k < 3; k++) {
    float K = float(k);
    vec2 q = p*vec2(2.1+.7*K, 4.4+1.4*K)+K*3.7;
    for (int j = 0; j < 2; j++) {
      vec2 g = q+.5*float(j);
      vec3 h = h3(ivec3(ivec2(floor(g)), 139+k*2+j));
      vec2 v = fract(g)-.5-.2*(h.xy-.5);
      float a = fract(P5*float(5+k*2)+h.z);
      float r = length(v);
      t += sm(.045, .0, abs(r-a*.44))*(1.-a)*sm(.0, .08, a)*step(.3, h.x)
          +.45*sm(.04, .0, abs(r-a*.30))*(1.-a)*step(.3, h.x);
    }
  }
  return 1.-.82*min(t, 1.);
`,
  },
  // Behind a waterfall
  falls: {
    air: true,
    lib: true,
    glsl: `
  vec3 w = vn(vec2(p.x*3., p.y*.8), P5, 7)-.5;
  float n = vr(vec2(p.x*16.+w.x*3., -p.y*1.6), P5, 30).x*.55+vr(vec2(p.x*37., -p.y*2.8), P6, 46).y*.45;
  float g = sm(.0, .5, abs(p.x-uCx*.5)-.05);
  return (.10+.90*sm(.30, .72, n+.18-.22*g))*(.7+.4*w.y);
`,
  },

  // ---- Creatures

  // A single wing
  onewing: {
    fade: 0.12,
    helpers: WING,
    glsl: `
  return wing(p-vec2(-.84, -.40), vec2(.30, .66), vec2(.74, .72), vec2(-1.25, .26), vec2(.46, .90), .060);
`,
  },
  // Birds far off
  birds: {
    glsl: `
  float t = 1.;
  for (int i = 0; i < 13; i++) {
    vec3 h = h3(ivec3(i, 2, 31));
    float I = float(i);
    float sc = .022+.035*h.z;
    vec2 c = vec2(uCx*.6+(h.x-.5)*1.25+.10*S(P5+h.y), .10+(h.y-.5)*.52+.04*S(P6+h.x));
    vec2 q = (p-c)/sc;
    q.x *= 1.;
    float f = .35+.28*S(P5*31.+h.z*3.);
    float y = q.y-f*sin(min(abs(q.x), 1.)*2.6)*.8+.15;
    t *= 1.-.92*sm(.16, .06, abs(y)+.10*abs(q.x))*sm(1.05, .95, abs(q.x));
  }
  return t;
`,
  },
  // A great flock
  starlings: {
    lib: true,
    glsl: `
  float t = 1.;
  vec2 c = vec2(uCx*.4+.12*S(P5), .08+.06*S(P6));
  for (int k = 0; k < 3; k++) {
    float K = float(k), f = 26.+12.*K;
    vec2 q = p*f+K*3.+vec2(1.2*S(P5+K*.2), .8*S(P6+K*.3));
    vec3 h = h3(ivec3(ivec2(floor(q)), 117+k));
    vec2 u = (p-c)*vec2(1., 1.9);
    float w = .5+.5*sin(atan(u.y, u.x)*2.+TAU*P5);
    float den = exp(-pow(length(u)/(.30+.22*w), 3.))*(.35+.9*vn(p*4.+c*3., P6, 9).x);
    vec2 v = fract(q)-.2-.6*h.xy;
    t *= 1.-.80*step(1.-den, h.z)*sm(.26, .08, length(v*vec2(.7, 1.5)));
  }
  return t;
`,
  },
  // Geese in a V
  geese: {
    lib: true,
    glsl: `
  float t = 1.;
  vec2 c = vec2(uCx*.5+.10*S(P5), .20+.03*S(P6));
  for (int i = 0; i < 13; i++) {
    float I = float(i)-6.;
    vec2 q = (p-c-vec2(I*.075+.008*sin(I*4.), -.045*abs(I)+.006*sin(I*7.)))/.030;
    float d = bird(q, .42+.26*S(P5*29.+fract(I*.37)))*.030;
    t *= 1.-.85*sm(.006, -.003, d);
  }
  return t;
`,
  },
  // One bird, high up
  eagle: {
    lib: true,
    glsl: `
  vec2 q = (p-vec2(uCx*.7+.14*S(P5), .12+.07*cos(TAU*P5)))/.21;
  q = rot(.18*cos(TAU*P5)+.10)*q;
  float x = abs(q.x);
  float y = q.y-.22*sin(min(x, 1.)*2.2)+.05;
  float w = .125*(1.-.55*x)+.02;
  float fi = .05*sm(.72, 1., x)*step(.0, sin(x*60.+q.y*20.));
  float d = max(abs(y)-w+fi, x-1.05);
  d = min(d, ell(q-vec2(0, -.02), vec2(.085, .26)));
  d = min(d, max(abs(q.x)-.06-.30*max(-q.y-.16, 0.), abs(q.y+.27)-.12));
  return mix(.10, 1., DK(d*.21));
`,
  },
  // Butterflies
  butterflies: {
    lib: true,
    glsl: `
  float t = 1.;
  for (int i = 0; i < 8; i++) {
    vec3 h = h3(ivec3(i, 23, 119)), g = h3(ivec3(i, 24, 119));
    vec2 c = vec2((h.x-.5)*1.7+.08*S(P5+h.y), (h.y-.5)*.8+.06*S(P6*2.+h.x));
    vec2 q = rot((g.x-.5)*1.6+.2*S(P5*3.+g.y))*(p-c)/(.045+.055*g.z);
    q.x = abs(q.x)/(.42+.58*abs(S(P6*11.+g.z)));
    float d = min(ell(rot(-.7)*(q-vec2(.50, .34)), vec2(.52, .33)),
        ell(rot(.6)*(q-vec2(.38, -.34)), vec2(.36, .26)));
    d = min(d, ell(q, vec2(.05, .42)));
    t *= 1.-(.50+.35*g.x)*sm(.10, -.08, d);
  }
  return t;
`,
  },
  // A shoal of fish
  shoal: {
    lib: true,
    glsl: `
  float t = 1.;
  for (int k = 0; k < 2; k++) {
    float K = float(k), f = 4.6+2.6*K;
    vec2 q = vec2(p.x*f+P5*float(6)*1., p.y*f*1.7+.8*sin(p.x*3.+K+TAU*P6));
    q.x += .5*mod(floor(q.y), 2.);
    ivec2 id = ivec2(int(mod(floor(q.x), 6.)), int(floor(q.y)));
    vec3 h = h3(ivec3(id, 121+k));
    vec2 v = fract(q)-.5-.22*(h.xy-.5);
    v.y += .05*sin(v.x*7.+TAU*(P5*17.+h.x));
    v.x = -v.x;
    float d = min(ell(v, vec2(.25, .12)), max(abs(v.y)-.55*abs(v.x+.20)-.02, abs(v.x+.31)-.09));
    float en = exp(-pow(length((p-vec2(uCx*.4, .0))*vec2(.8, 1.7))/.42, 4.));
    t *= 1.-(.68-.2*K)*step(.25, h.z)*en*sm(.05, -.03, d);
  }
  return t;
`,
  },
  // Sheep on a hill
  flockhill: {
    lib: true,
    glsl: `
  float hy = -.16+.10*sin(p.x*1.9+.8)+.03*sin(p.x*4.3);
  float t = mix(.20, 1., DK(p.y-hy));
  for (int i = 0; i < 9; i++) {
    vec3 h = h3(ivec3(i, 25, 123));
    float x0 = -.80+1.6*fract(float(i)*.618+.1*h.x)+.006*S(P5+h.x);
    float y0 = -.16+.10*sin(x0*1.9+.8)+.03*sin(x0*4.3);
    vec2 q = (p-vec2(x0, y0+.024))/(.050+.018*h.y);
    q.x *= h.z > .5 ? 1. : -1.;
    float d = ell(q-vec2(0, .42), vec2(.92, .62));
    d = min(d, ell(rot(-.6)*(q-vec2(1.05, .52)), vec2(.32, .19)));
    d = min(d, max(min(abs(abs(q.x)-.55), abs(abs(q.x)-.30))-.055, max(q.y-.1, -q.y-.62)));
    t *= mix(.25, 1., sm(-.08, .16, d));
  }
  return t;
`,
  },
  // A caravan
  camels: {
    lib: true,
    glsl: `
  float hy = -.20+.05*sin(p.x*2.3)+.02*sin(p.x*5.);
  float t = mix(.16, 1., DK(p.y-hy));
  for (int i = 0; i < 6; i++) {
    float I = float(i);
    float x0 = uCx*.3-.50+.20*I+.03*sin(I*5.);
    float y0 = -.20+.05*sin(x0*2.3)+.02*sin(x0*5.);
    vec2 q = (p-vec2(x0, y0))/.090;
    float d = ell(q-vec2(0, .78), vec2(.52, .22));
    d = min(d, ell(q-vec2(-.03, 1.02), vec2(.24, .24)));
    d = min(d, seg(q, vec2(.42, .80), vec2(.72, .72))-.08);
    d = min(d, seg(q, vec2(.72, .72), vec2(.86, 1.20))-.065);
    d = min(d, ell(q-vec2(.97, 1.24), vec2(.17, .075)));
    float w = .08*S(P5*7.+I*.2);
    d = min(d, min(seg(q, vec2(.36, .70), vec2(.36+w, .0)), seg(q, vec2(-.38, .70), vec2(-.38-w, .0)))
        -.045);
    d = min(d, min(seg(q, vec2(.28, .70), vec2(.28-w, .0)), seg(q, vec2(-.30, .70), vec2(-.30+w, .0)))
        -.045);
    if (mod(I, 2.) < 1.) d = min(d, fig((q-vec2(-.02, 1.12))/.62)*.62);
    t *= mix(.14, 1., sm(-.03, .06, d));
  }
  return t;
`,
  },
  // One great feather
  plume: {
    lib: true,
    glsl: `
  vec2 q = rot(-1.05+.03*S(P5))*(p-vec2(uCx*.5, -.02));
  q.x += .22*q.y*q.y;
  float u = clamp((q.y+.50), 0., 1.);
  float w = .15*pow(sin(PI*pow(u*.94+.03, .75)), .7);
  float br = abs(fract((q.y-abs(q.x)*.9)*34.)-.5);
  float cut = .05*step(.965, hsh(floor((q.y-abs(q.x)*.9)*17.), 13.));
  float d = max(abs(q.x)-w+cut, abs(q.y)-.50);
  d = min(d, max(abs(q.x)-.006, abs(q.y+.05)-.55));
  return mix(.20+.22*sm(.2, .4, br)+.25*sm(.008, .0, abs(q.x)-.002), 1., DK(d));
`,
  },
  // A web with dew on it
  web: {
    lib: true,
    glsl: `
  vec2 q = p-vec2(uCx > 0. ? .42 : -.42, .18);
  q += .006*vec2(S(P5+q.y), S(P6+q.x));
  float r = length(q), a = atan(q.y, q.x);
  float n = 17., A = a*n/TAU+.12*sin(a*3.);
  float f = fract(A)-.5;
  float sp = (.5-abs(f))*TAU/n*r;
  float R = r*(1.+.16*(1.-4.*f*f)*-1.);
  float k = log2(R+.05)*6.;
  float ri = (.5-abs(fract(k)-.5))*(R+.05)/6.*.7;
  float d = min(sp, ri+step(.95, r)*.1);
  return mix(.24, 1., sm(.0005, .0060, d));
`,
  },

  // ---- People

  // A gathered people
  gather: {
    glsl: `
  float t = 1.;
  for (int k = 0; k < 3; k++) {
    float K = float(k), f = 7.-1.6*K;
    float x = p.x*f+K*.43;
    float i = floor(x);
    vec3 h = h3(ivec3(int(i), k, 61));
    vec2 q = vec2(fract(x)-.5-(h.x-.5)*.25, (p.y+.33+.075*K-.035*h.y+.004*S(P5*3.+h.z))*f);
    float d = min(length(q*vec2(1.1, .9))-.17, max(length((q+vec2(0, .72))*vec2(1., 1.05))-.50, -9.));
    t *= 1.-(.55+.18*K)*sm(.05, -.02, d);
  }
  return t;
`,
  },
  // Hands lifted
  hands: {
    lib: true,
    fade: 0.2,
    helpers: `${LIMBS}${OUTLINE}
// Three hands as outlines, the wrist at 0,0, the thumb towards -x: open, half turned with the fingers curved, and
// from the side.
const vec2 HN[96] = vec2[96](
  vec2(-.33, .529), vec2(-.316, .557), vec2(-.285, .562), vec2(-.266, .547), vec2(-.243, .491),
  vec2(-.216, .495), vec2(-.206, .524), vec2(-.228, .864), vec2(-.207, .889), vec2(-.173, .889),
  vec2(-.154, .869), vec2(-.139, .812), vec2(-.114, .809), vec2(-.103, .962), vec2(-.081, .99),
  vec2(-.051, .993), vec2(-.027, .975), vec2(-.001, .85), vec2(.02, .859), vec2(.04, .939), vec2(.068, .95),
  vec2(.096, .936), vec2(.116, .755), vec2(.139, .758), vec2(.167, .814), vec2(.211, .803), vec2(.191, .498),
  vec2(.198, .321), vec2(.14, .06), vec2(.147, -.086), vec2(.125, -.14), vec2(-.002, -.161), vec2(-.097, -.15),
  vec2(-.138, -.131), vec2(-.146, -.103), vec2(-.132, -.022), vec2(-.22, .094), vec2(-.258, .173),
  vec2(-.31, .366), vec2(-.24, .567), vec2(-.194, .51), vec2(-.175, .526), vec2(-.167, .707),
  vec2(-.137, .857), vec2(-.107, .87), vec2(-.053, .855), vec2(-.024, .945), vec2(.004, .966),
  vec2(.044, .952), vec2(.065, .89), vec2(.115, .921), vec2(.152, .912), vec2(.164, .881), vec2(.142, .746),
  vec2(.167, .737), vec2(.215, .774), vec2(.238, .763), vec2(.247, .738), vec2(.168, .488), vec2(.166, .28),
  vec2(.119, .046), vec2(.125, -.102), vec2(.096, -.148), vec2(-.024, -.16), vec2(-.099, -.146),
  vec2(-.122, -.125), vec2(-.115, -.029), vec2(-.218, .136), vec2(-.27, .374), vec2(-.278, .547),
  vec2(-.229, .358), vec2(-.236, .557), vec2(-.21, .579), vec2(-.176, .572), vec2(-.142, .464),
  vec2(-.125, .454), vec2(-.106, .463), vec2(-.018, .845), vec2(.033, .96), vec2(.071, .981), vec2(.088, .954),
  vec2(.095, .865), vec2(.114, .857), vec2(.16, .869), vec2(.186, .837), vec2(.111, .448), vec2(.129, .264),
  vec2(.115, -.001), vec2(.132, -.091), vec2(.122, -.115), vec2(-.006, -.136), vec2(-.096, -.129),
  vec2(-.134, -.113), vec2(-.141, -.084), vec2(-.122, .042), vec2(-.196, .22));
const int HK[4] = int[4](0, 39, 70, 96);
// everything of a person is measured in heads
float hand(vec2 q, int k) {
  q /= .82;
  vec2 c = abs(q-vec2(-.05, .44))-vec2(.40, .60);
  if (max(c.x, c.y) > .1) return max(c.x, c.y)*.82;
  float d = 99., s = 1.;
  for (int i = HK[k], j = HK[k+1]-1; i < HK[k+1]; j = i, i++) side(q, HN[i], HN[j], d, s);
  return (s*sqrt(d)-.006)*.82;
}
// an arm lifted from the shoulder at 0,0 by the elbow E to the wrist H
float arm(vec2 q, vec2 E, vec2 H, int k) {
  float d = cap(q, vec2(-.10, -.16), E, .26, .165);
  vec2 m = mix(E, H, .28), u = normalize(H-E);
  d = su(d, cap(q, E, m, .162, .162), .14);
  d = su(d, cap(q, m, H, .162, .102), .10);
  vec2 v = q-H;
  if (dot(v, v) > 1.4) return d;
  v = vec2(v.x*u.y-v.y*u.x, dot(v, u));
  return su(d, hand(rot(-.05)*v, k), .05);
}
// someone from behind, the shoulders at y 0 and the head on them; long hair for h > .5
float person(vec2 q, float h) {
  float d = su(ell(q-vec2(0, .90), vec2(.325, .455)), cap(q, vec2(0, .60), vec2(0, .1), .17, .21), .10);
  if (h > .5) d = su(d, cap(q, vec2(0, .92), vec2(0, .32), .37, .36), .05);
  vec2 a = vec2(abs(q.x), q.y);
  d = su(d, cap(a, vec2(0, .02), vec2(.66, -.24), .24, .30), .26);
  return su(d, cap(a, vec2(.45, -.5), vec2(.62, -5.), .48, .60), .30);
}
`,
    glsl: `
  float t = 1.;
  // the row behind, in the haze: one place after another, some with an arm lifted
  vec2 q = vec2(p.x+.03, p.y+.335)/.060;
  float c = floor(q.x/2.05), d = 9.;
  for (int j = -1; j < 2; j++) {
    vec3 h = h3(ivec3(int(c)+j, 41, 77));
    vec2 v = q-vec2((c+float(j)+.5)*2.05+.5*(h.x-.5), .9*(h.y-.5));
    v.x -= .10*S(P5*2.+h.z)*(v.y+1.);
    d = min(d, person(v, h.z));
    if (h.x > .45) {
      float s = h.y < .5 ? 1. : -1.;
      vec2 a = vec2(v.x*s-.74, v.y+.12);
      d = min(d, arm(a, vec2(.24+.2*h.z, .84), vec2(.26+.4*h.z+.12*S(P6*4.+h.x), 1.86), h.z > .6 ? 2 : 1));
    }
  }
  t = mix(.58, 1., sm(-.11, .11, su(d, q.y+.55, .5)));
  // four in front
  d = 9.;
  for (int i = 0; i < 4; i++) {
    float I = float(i), z = i == 1 ? .118 : .108;
    vec3 h = h3(ivec3(i, 5, 19));
    vec2 v = (p-vec2(i == 0 ? -.68 : i == 1 ? -.13 : i == 2 ? .33 : .76, i == 1 ? -.450 : -.485+.03*h.x))/z;
    v.x -= .05*S(P5*3.+h.y)*(v.y+1.5);
    if (abs(v.x) > 2.6 || v.y > 3.4) continue;
    d = min(d, person(v, i == 0 || i == 3 ? 1. : 0.));
    float w = .07*S(P6*5.+h.z), k = .07*S(P7*6.+h.x);
    vec2 a = vec2(abs(v.x)-.74, v.y+.12);
    bool right = v.x > 0.;
    if (i == 1) d = min(d, arm(a, vec2(.56+k, .78), vec2(.80+k+w, 1.90), 0));
    if (i == 0 && right) d = min(d, arm(a, vec2(.30, .92), vec2(.36+w, 2.02), 1));
    if (i == 2 && right) d = min(d, arm(a, vec2(.16, .94), vec2(.14+w, 2.02), 2));
    if (i == 3 && !right) d = min(d, arm(a, vec2(.46, .80), vec2(.66+w, 1.90), 0));
  }
  return t*mix(.13, 1., sm(-.065, .065, d));
`,
  },
  // One figure, a long way off
  walker: {
    lib: true,
    glsl: `
  float hz = -.22+.02*sin(p.x*2.);
  vec2 q = (p-vec2(uCx*.8, -.225))/.17;
  float d = fig(q)*.17;
  vec2 k = p-vec2(uCx*.8, -.225);
  k.x += k.y*uSun.x*2.2;
  float sh = max(abs(k.x)-.016-.03*max(-k.y, 0.), k.y);
  return mix(.10, 1., DK(d))*mix(.42, 1., sm(-.03, .05, p.y-hz))*mix(1., .45, LT(sh)*exp(k.y*4.));
`,
  },
  // A shepherd
  shepherd: {
    lib: true,
    glsl: `
  float hy = -.30+.06*sin(p.x*1.6+1.);
  vec2 q = (p-vec2(uCx*.7, -.27))/.46;
  float d = fig(q);
  d = min(d, seg(q, vec2(.05, .62), vec2(.22, .60))-.028);
  d = min(d, seg(q, vec2(.235, .0), vec2(.235, 1.08))-.0125);
  vec2 k = q-vec2(.180, 1.08);
  d = min(d, max(abs(length(k)-.055)-.0125, -k.y));
  d = min(d, seg(q, vec2(.125, 1.08), vec2(.128, 1.02))-.0125);
  return mix(.10, 1., min(DK(d*.46), DK(p.y-hy)));
`,
  },
  // Three travellers
  threeway: {
    lib: true,
    glsl: `
  float hy = -.26+.03*sin(p.x*2.+.4);
  float t = 1.;
  for (int i = 0; i < 3; i++) {
    float I = float(i);
    vec2 q = (p-vec2(uCx*.5+(I-1.)*.115+.01*I*I, -.265+.006*S(P5*9.+I*.3)))/(.30+.02*sin(I*3.));
    float d = fig(q);
    d = min(d, I == 1. ? seg(q, vec2(-.02, .55), vec2(-.20, .70))-.03 : 9.);
    if (I == 2.) d = min(d, seg(q, vec2(.20, .0), vec2(.17, .86))-.014);
    t = min(t, DK(d*.30));
  }
  return mix(.10, 1., min(t, DK(p.y-hy)));
`,
  },
  // Someone kneeling
  kneeling: {
    lib: true,
    fade: 0.2,
    helpers: `${LIMBS}${OUTLINE}
// Someone kneeling, sitting on the heels, bowed over the lifted hands: the outline, in heads, the ground at y 0.
const vec2 KN[61] = vec2[61](
  vec2(-2.09, .08), vec2(-2.07, .14), vec2(-1.97, .24), vec2(-1.49, .43), vec2(-1.42, .49), vec2(-1.42, .59),
  vec2(-1.50, .95), vec2(-1.45, 1.49), vec2(-1.28, 1.94), vec2(-1.03, 2.34), vec2(-.66, 2.69),
  vec2(-.12, 2.99), vec2(-.08, 3.05), vec2(.01, 3.29), vec2(.21, 3.48), vec2(.31, 3.52), vec2(.42, 3.52),
  vec2(.55, 3.47), vec2(.69, 3.39), vec2(.78, 3.29), vec2(.83, 3.18), vec2(.81, 3.06), vec2(.76, 2.92),
  vec2(.68, 2.82), vec2(.50, 2.69), vec2(.36, 2.63), vec2(.17, 2.60), vec2(.11, 2.55), vec2(.09, 2.37),
  vec2(.03, 2.11), vec2(.13, 1.86), vec2(.20, 1.84), vec2(.53, 2.23), vec2(.72, 2.64), vec2(.81, 2.73),
  vec2(.85, 2.69), vec2(.86, 2.60), vec2(.76, 2.17), vec2(.68, 2.06), vec2(.42, 1.55), vec2(.31, 1.40),
  vec2(.21, 1.34), vec2(.10, 1.33), vec2(-.13, 1.44), vec2(-.17, 1.41), vec2(-.18, 1.33), vec2(-.15, 1.15),
  vec2(-.07, 1.05), vec2(.02, 1.01), vec2(.45, .92), vec2(.62, .81), vec2(.75, .68), vec2(.80, .56),
  vec2(.81, .41), vec2(.77, .25), vec2(.70, .10), vec2(.60, .04), vec2(.44, .01), vec2(-.29, -.02),
  vec2(-1.70, 0), vec2(-2.00, .03));
float kneeler(vec2 q) {
  vec2 c = abs(q-vec2(-.6, 1.75))-vec2(1.6, 1.9);
  if (max(c.x, c.y) > .6) return max(c.x, c.y);
  float d = 99., s = 1.;
  for (int i = 0, j = 60; i < 61; j = i, i++) side(q, KN[i], KN[j], d, s);
  return s*sqrt(d);
}
`,
    glsl: `
  // small, on a hill, with the light behind
  float x = p.x-uSun.x*.9;
  vec2 q = vec2(x, p.y+.318)/.074;
  float b = S(P5*8.);
  q.x += .035*b*sm(.8, 3.2, q.y);
  q.y /= 1.+.010*b*sm(.6, 2.6, q.y);
  float g = p.y+.318+.16*x*x+.006*sin(x*9.+1.)+.004*vn(p*vec2(9., 2.), P6, 5).x;
  float d = min(kneeler(q+vec2(-.45, .17))*.074, g);
  // what is far from the way between the light and them is darker
  float far = cap(p, uSun.xy, vec2(uSun.x*.9, -.15), 0., 0.);
  return mix(.09, 1., sm(-SB*.7, SB*.7, d))*(1.-.42*sm(.16, .85, far));
`,
  },
  // A procession
  procession: {
    lib: true,
    glsl: `
  float hy = -.24+.08*sin(p.x*1.5+.6);
  float t = DK(p.y-hy)*.86+.14, li = 0.;
  for (int i = 0; i < 11; i++) {
    vec3 h = h3(ivec3(i, 29, 127));
    float x0 = -.90+.18*float(i)+.05*(h.x-.5);
    float y0 = -.24+.08*sin(x0*1.5+.6);
    vec2 q = (p-vec2(x0, y0-.01+.003*S(P5*11.+h.x)))/(.165+.03*h.y);
    t = min(t, .13+.87*DK(fig(q)*.17));
    vec2 v = q-vec2(.22, .70);
    t = min(t, .2+.8*DK((seg(q, vec2(.05, .60), vec2(.22, .62))-.025)*.17));
    li += exp(-dot(v, v)*60.);
  }
  return min(t+li, 1.);
`,
  },
};
