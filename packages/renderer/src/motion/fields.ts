/** The grounds: how much colour the picture carries at `p`. `v` is shaped noise, `n` the noise, `w` its warp, `g` how near the light is. */
export const FIELDS: Record<string, string> = {
  // Colour haze
  haze: `.03+.30*v*(.25+1.2*g)+.07*g`,
  // Near black
  void: `.015+.07*v+.05*g`,
  // Lit from below
  rise: `.015+.42*sm(.30, -.62, p.y)*(.5+v)+.04*g`,
  // Lit from above
  fall: `.015+.42*sm(-.40, .62, p.y)*(.5+v)+.04*g`,
  // Milky band
  milky: `.015+.50*(.25+v)*pow(sm(.40, .0, abs(p.y*.86+p.x*.40-.04+w.z*.30)), 1.6)*(.5+n)+.04*g`,
  // Marble
  marble: `.03+.34*sm(.35, 1., 1.-abs(2.*vn(p*1.5+w.xy*2., P2, 7).z-1.))*(.35+v)+.10*v`,
  // Open plain
  plain: `mix(.015+.03*v, .05+.20*exp(-max(p.y-HY(p.x), 0.)*3.4)*(.30+g)+.10*v, sm(-.05, .04, p.y-HY(p.x)))`,
  // Below a horizon
  limb: `(.02+.20*v*(.3+g)+.05*g)*sm(-.05, .02, length(p-vec2(uSun.x*.35, -3.02))-2.66)`,
  // Water
  water: `.02+.55*pow(vn(vec2(p.x*1.1, p.y*7.)+w.xy*1.4, uPh[2], 9).x, 2.)*(.35+v)+.08*sm(-.5, .5, p.y)+.04*g`,
  // Layers of stone
  strata: `.02+.50*pow(vn(vec2(p.x*.6, p.y*11.+w.x*3.), uPh[2], 3).y, 2.)*(.45+v)+.04*g`,
  // Light in the middle
  middle: `.015+.33*exp(-dot(p*vec2(.80, 1.25), p*vec2(.80, 1.25))*7.)*(.62+.7*v)+.03*v`,
  // Light at the edges
  edges: `.015+.42*sm(.28, 1.02, length(p*vec2(1., 1.35)+w.xy*.24))*(.45+v)+.03*g`,
  // Light on a slope
  slope: `.015+.38*sm(-.42, .55, dot(p, vec2(.55, .62))+w.x*.36)*(.45+v)+.03*g`,
  // Soft blocks of colour
  blocks: `blocks(p, w, n)+.03*g`,
  // Sea of cloud
  clouds: `clouds(p, w)*(.55+.7*n)+.03*g`,
  // Slow smoke
  smoke: `.015+.44*smoke(p, w)*(.45+.9*n)+.03*g`,
  // Hanging cloth
  curtains: `.02+.36*cloth((p.x+w.x*.34)*11.+w.y*4.+p.y*.6)*(.40+.6*vn(vec2(p.x*3., p.y*.7), uPh[2], 5).x)*(.5+v)+.03*g`,
  // Folds of silk
  silk: `.02+.40*cloth(dot(p, vec2(4.2, 6.4))+w.x*8.+w.y*4.5)*(.35+v)+.05*n+.03*g`,
  // Rough linen (Look 2: organic slubbed weave that avoids 1/3-res grid aliasing)
  linen: `uLook == 2 ? .025+(.055*vn(vec2(p.x*1.8+w.x*.25, p.y*26.+w.y*.6), 0., 3).x+.055*vn(vec2(p.x*32.+w.y*.6, p.y*2.2+w.x*.25), 0., 3).y)*(.55+.95*v)+.16*v+.04*g : .02+(.13*vn(vec2(p.x*1.6, p.y*96.), 0., 3).x+.13*vn(vec2(p.x*120., p.y*2.), 0., 3).y)*(.45+1.1*v)+.09*v+.04*g`,
  // Ridges in haze
  ridges: `ridges(p)*(.65+.55*n)+.05*g`,
};

/** GLSL some grounds use. */
export const FIELD_LIBRARY = `
// folds: broad and soft on one side, narrow on the other
float cloth(float a) {
  float f = .5+.5*sin(a+.6*sin(a)), g = .5+.5*sin(a*2.7+1.);
  return pow(f, 2.2)*(.65+.35*g);
}
// two fields of colour with a band between them, their edges worn soft
float blocks(vec2 p, vec3 w, float n) {
  vec2 q = p+w.xy*.075;
  float k = .05*(n-.5), hi = sm(.090, -.085, box(q-vec2(0, .200), vec2(.62, .165))+k),
    lo = sm(.095, -.080, box(q+vec2(0, .195), vec2(.60, .155))-k);
  return .035+.27*hi*(.45+.9*n)+.14*lo*(.45+.9*(1.-n));
}
// wisps drawn out of one another
float smoke(vec2 p, vec3 w) {
  vec2 q = p*vec2(1.5, 1.1)+w.xy*1.7;
  vec3 k = vn(q*1.9+5., uPh[2], 7);
  float a = 1.-abs(2.*vn(q*2.1+k.xy*1.3, uPh[2], 7).x-1.), b = 1.-abs(2.*vn(q*4.3+k.yz*2.4+9., uPh[2], 9).y-1.);
  return pow(a*.62+b*.38, 3.2)*sm(.05, .75, k.z+.15);
}
// billows, one before the other, each lit along its top
float clouds(vec2 p, vec3 w) {
  float s = .03+.10*exp(-max(p.y-.10, 0.)*5.);
  for (int i = 0; i < 4; i++) {
    float I = float(i), f = 1.5+.35*I;
    vec3 k = vn(vec2(p.x*f+I*7.3+w.x*.5, I*3.1), uPh[2], 5), l = vn(vec2(p.x*f*3.3+I*2.7, p.y*3.+I), uPh[2], 7);
    float y = .13-.17*I+.30*(k.x-.5)+.085*(l.x-.5), u = y-p.y;
    s = mix(s, .07+.36*exp(-max(u, 0.)*8.5)*(.45+.55*l.y), sm(-.030, .045, u));
  }
  return s;
}
// hills behind hills: the far ones pale, each one paler at its foot
float ridges(vec2 p) {
  float s = .30*exp(-max(p.y-.06, 0.)*3.2);
  for (int i = 0; i < 5; i++) {
    float I = float(i), f = 1.1+.5*I;
    float y = .125-.125*I+.21*(vn(vec2(p.x*f+I*5.3, I), 0., 3).x-.5)+.060*(vn(vec2(p.x*f*3.1+I, I*2.), 0., 3).y-.5)
        +.014*(vn(vec2(p.x*f*11., I), 0., 3).z-.5);
    float u = y-p.y, t = 1.-I/5.;
    s = mix(s, .24*t*t*(.42+.90*sm(.0, .20, u))+.012, sm(-.006-.010*t, .006+.010*t, u));
  }
  return s;
}
`;
