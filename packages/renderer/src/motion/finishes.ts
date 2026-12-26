/**
 * The finishes: the last pass over the whole picture, `c` from the place `p`. `V(q)` is the finished colour at `q`,
 * `Tn(q)` its tone, 0 to 1 (`TOP` in look 2), `ink(t)` the palette at that tone, `tones(t, w)` the tone in steps
 * (program.ts).
 * The two hazes are not here: they soften the layers before the last pass (`HAZES`).
 */
export type FinishOption = {
  /** The picture is plainly made: symbols are drawn as flat figures, without mist or bark. */
  flat?: boolean;
  glsl: string;
};

/** The softening finishes: how far (the picture is 1 high) and with how many samples a pixel. */
export const HAZES: Record<string, { reach: number; samples: number }> = {
  thin: { reach: 0.0095, samples: 24 },
  haze: { reach: 0.021, samples: 56 },
};

export const FINISHES: Record<string, FinishOption> = {
  // Frosted glass
  frost: {
    glsl: `
  vec3 s = vec3(0);
  vec2 o_ = (vn(p*34., 0., 3).xy-.5)*.020+(vn(p*11., 0., 3).yz-.5)*.030;
  for (int i = 0; i < 8; i++) {
    float a = float(i)*2.39996;
    s += V(p+o_+vec2(cos(a), sin(a))*.016*sqrt(float(i)/8.));
  }
  c = s/8.*(.95+.10*vn(p*34., 0., 3).z);
`,
  },
  // Cel shading
  cel: {
    flat: true,
    glsl: `
  float t = Tn(p), w = max(fwidth(t), .002)*1.1;
  float k = tones(t, w);
  vec2 e = vec2(.0032, 0.);
  float g = length(vec2(Tn(p+e)-Tn(p-e), Tn(p+e.yx)-Tn(p-e.yx)));
  c = ink(k)*(1.-.75*sm(.10, .24, g));
`,
  },
  // Cut paper
  paper: {
    flat: true,
    glsl: `
  vec2 j = (vn(p*7., 0., 3).xy-.5)*.016+(vn(p*31., 0., 3).yz-.5)*.0045;
  vec2 q = p+j;
  float t = Tn(q), k = tones(t, .007);
  vec2 L = normalize(uSun.xy-p+1e-4);
  float sh = 0.;
  for (int i = 1; i <= 5; i++) sh += max(tones(Tn(q+L*.0042*float(i)), .012)-k, 0.);
  float hi = max(k-tones(Tn(q+L*.0028), .007), 0.);
  c = ink(k)*(1.-.62*sm(.0, .75, sh))*(.90+.20*vn(p*vec2(70., 210.), 0., 3).x
      +.10*(vn(p*330., 0., 3).y-.5))*(1.+hi*.8);
`,
  },
  // Woodcut
  wood: {
    flat: true,
    glsl: `
  float t = Tn(p+(vn(p*24., 0., 3).xy-.5)*.006);
  float R = (p.y+.13*p.x+.13*vn(p*1.3, 0., 3).x+.016*vn(p*5., 0., 3).y+.003*vn(p*22., 0., 3).z)*58.;
  float ln = abs(fract(R)-.5)*2.;
  float ro = (vn(p*vec2(58., 58.), 0., 3).x-.5)*.34+(vn(vec2(p.x*9., floor(R)), 0., 3).y-.5)*.36;
  float w = max(fwidth(R)*1.8, .08);
  float on = sm(-w, w, (t*1.34-.13)-ln-ro);
  on = mix(on, 0., sm(.17, .10, t));
  c = mix(ink(.07), ink(t < .42 ? .44 : t < .68 ? .64 : t < 1.2 ? .84 : 1.5), on);
`,
  },
  // Linocut
  lino: {
    flat: true,
    glsl: `
  vec2 q = p+(vn(p*16., 0., 3).xy-.5)*.012;
  float t = Tn(q), a = .10;
  float cut = sm(.34, .405, t+(vn(p*40., 0., 3).x-.5)*.05);
  vec2 g = rot(.5+1.2*vn(p*1.4, 0., 3).x)*p;
  float ch = sm(.78, .88, vn(g*vec2(15., 95.), 0., 3).y)*sm(.10, .32, t);
  float to = sm(.60, .66, t+(vn(p*40., 0., 3).y-.5)*.05);
  c = mix(ink(.10), ink(.55), max(cut, ch*.7));
  c = mix(c, ink(.86), to);
  c = mix(c, ink(1.5), sm(1.20, 1.22, t+(vn(p*40., 0., 3).z-.5)*.05));
  c *= .88+.24*vn(p*vec2(150., 150.), 0., 3).z;
`,
  },
  // Ink wash
  wash: {
    flat: true,
    glsl: `
  vec2 q = p+(vn(p*3.1, 0., 3).xy-.5)*.045+(vn(p*11., 0., 3).yz-.5)*.012;
  float t = (Tn(q)*2.+Tn(q+vec2(.012, .004))+Tn(q-vec2(.004, .012)))*.25;
  t += (vn(p*2.2+4., 0., 3).z-.5)*.10;
  float k = 0., ed = 0.;
  for (int i = 0; i < 4; i++) {
    float h = .17+.19*float(i);
    k += sm(h-.022, h+.022, t);
    ed += exp(-pow((t-h+.020)/.014, 2.));
  }
  k = (k+.35)/4.6;
  c = ink(mix(k, t, .35))*(1.-.30*ed)*(.86+.28*vn(p*88., 0., 3).x*vn(p*190., 0., 3).y*2.);
`,
  },
  // Charcoal
  coal: {
    flat: true,
    glsl: `
  float t = (Tn(p)+Tn(p+vec2(.008, .003))+Tn(p-vec2(.003, .008)))/3.;
  vec2 g = rot(.62)*p, h = rot(-.35)*p;
  float gr = vn(p*150., 0., 3).x*.55+vn(p*70., 0., 3).y*.45,
    st = vn(g*vec2(9., 165.), 0., 3).x*.6+vn(h*vec2(12., 140.), 0., 3).y*.4;
  float v = sm(-.20, .24, t*.98-.05-(gr*.42+st*.58)*.82);
  c = ink(.06+(.80+.6*sm(1.05, 1.5, t))*v*sm(.0, .5, t+.12));
`,
  },
  // Dry brush
  brush: {
    flat: true,
    glsl: `
  float n = vn(p*1.5, 0., 3).x, a = n*1.9-.75;
  vec2 D = vec2(cos(a), sin(a)), N = vec2(-D.y, D.x);
  float br = vn(vec2(dot(p, D)*7., dot(p, N)*105.), 0., 3).y;
  vec2 q = p+D*(vn(vec2(dot(p, D)*4., dot(p, N)*42.), 0., 3).x-.5)*.036;
  vec3 s = vec3(0);
  for (int i = -3; i <= 3; i++) s += V(q+D*float(i)*.0085);
  s /= 7.;
  float t = tone(s);
  c = mix(s, ink(tones(t, .05)), .45)*(.70+.62*br);
`,
  },
  // Halftone print
  dots: {
    flat: true,
    glsl: `
  const float F = 62.;
  vec2 g = rot(.42)*p*F, i = floor(g)+.5, f = g-i;
  float t = Tn(rot(-.42)*i/F), r = length(f), w = max(fwidth(g.x)*1.2, .06);
  float R = .72*sqrt(clamp(t*1.15-.06, 0., 1.));
  c = mix(ink(.10+.16*t), ink(.36+.52*t), sm(R+w, R-w, r));
`,
  },
  // Mosaic
  tess: {
    flat: true,
    glsl: `
  vec2 ce = vec2(uCx*.4, -1.25), q = p-ce;
  const float H = .0215;
  float k = floor(length(q)/H),
    n = max(floor(TAU*(k+.5)*1.0), 3.),
    a = atan(q.y, q.x)/TAU*n+.5*mod(k, 2.);
  vec3 h = h3(ivec3(int(mod(floor(a)+n, n)), int(k), 88));
  float A = (floor(a)+.5-.5*mod(k, 2.))/n*TAU;
  vec2 m = ce+(k+.5)*H*vec2(cos(A), sin(A));
  vec2 f = vec2(fract(a), fract(length(q)/H));
  f = min(f, 1.-f);
  float gp = .075+.075*h.x, w = .06;
  c = V(m);
  float t = tone(c);
  c = mix(c, ink(clamp(t+(h.y-.5)*.13, 0., TOP)), .7)*(.74+.52*h.z);
  c = mix(ink(.04), c, sm(gp-w, gp+w, min(f.x, f.y)));
`,
  },
  // Leaded glass
  lead: {
    flat: true,
    glsl: `
  vec2 g = p*9.;
  ivec2 i = ivec2(floor(g));
  vec2 f = fract(g), bm = vec2(0);
  float d1 = 9., d2 = 9.;
  vec3 id = vec3(0);
  for (int y = -1; y <= 1; y++) for (int x = -1; x <= 1; x++) {
    vec3 h = h3(ivec3(i+ivec2(x, y), 93));
    vec2 r = vec2(x, y)+.5+.40*(h.xy*2.-1.)-f;
    float d = dot(r, r);
    if (d < d1) {
      d2 = d1;
      d1 = d;
      bm = r;
      id = h;
    } else if (d < d2) d2 = d;
  }
  vec2 m = (g+bm)/9.;
  float e = sqrt(d2)-sqrt(d1);
  vec3 s = (V(m)*2.+V(m+vec2(.03, 0.))+V(m-vec2(.03, 0.))+V(m+vec2(0., .03))+V(m-vec2(0., .03)))/6.;
  float t = tone(s);
  c = ink(clamp(t+(id.z-.5)*.20, 0., TOP))*(.84+.32*vn(p*21., 0., 3).x);
  c *= .06+.94*sm(.045, .085, e);
`,
  },
  // Old fresco
  fresco: {
    flat: true,
    glsl: `
  vec2 q = p+(vn(p*9., 0., 3).xy-.5)*.014;
  float t = (Tn(q)+Tn(q+.006)+Tn(q-.006))/3.;
  float k = mix(tones(t, .045), t, .4);
  c = ink(k);
  float y = dot(c, vec3(.2126, .7152, .0722));
  c = mix(c, vec3(y), .34);
  float ps = vn(p*2.4+3., 0., 3).x*.6+vn(p*7., 0., 3).y*.4;
  c = mix(c, ink(.30), sm(.66, .74, ps+.10*(vn(p*42., 0., 3).z-.5))*.62);
  vec3 v = vor(p*3.1+(vn(p*8., 0., 3).xy-.5)*.35, 0.);
  c *= 1.-.45*sm(.020, .004, v.x)*sm(.35, .6, vn(p*2., 0., 3).z);
  c *= .82+.36*vn(p*110., 0., 3).x;
`,
  },
  // Woven cloth
  weave: {
    flat: true,
    glsl: `
  const float F = 118.;
  vec2 g = p*F, i = floor(g), f = fract(g)-.5;
  bool o_ = mod(i.x+i.y, 2.) < 1.;
  float t = Tn((i+.5)/F), k = mix(tones(t, .03), t, .3);
  float a = o_ ? f.y : f.x;
  c = ink(k)*(.42+.80*sqrt(max(1.-a*a*3.6, 0.)))*(o_ ? 1.06 : .90)*(.86
      +.28*h3(ivec3(ivec2(o_ ? i.y : i.x, o_ ? 3 : 4), 97)).x);
`,
  },
  // Soft vellum: warm translucent paper grain that stays calm under slow motion
  vellum: {
    glsl: `
  vec3 s = (V(p)*2.+V(p+vec2(.006, .002))+V(p-vec2(.006, .002))+V(p+vec2(.002, .006))+V(p-vec2(.002, .006)))/6.;
  float fibre = vn(p*vec2(55., 180.), 0., 3).x*.55+vn(p*vec2(170., 60.)+7., 0., 3).y*.45;
  float tooth = vn(p*28.+3., 0., 3).z;
  c = s*(.88+.18*fibre+.08*(tooth-.5));
`,
  },
};
