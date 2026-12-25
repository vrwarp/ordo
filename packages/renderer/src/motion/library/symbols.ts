/**
 * The symbols: nineteen figures, each drawn in four ways. Every one answers the distance from `p` to a figure `h`
 * high that stands at 0,0; negative inside. shapes.ts `SYMBOL_STYLES` says how the figure appears in the picture.
 */

/** GLSL only the symbols share, after `LIBRARY` (shared.ts). */
export const SYMBOL_LIBRARY = `
// a union with a soft corner
float smn(float a, float b, float k) {
  float t = max(k-abs(a-b), 0.)/k;
  return min(a, b)-t*t*k*.25;
}
// a line that grows from wa to wb thick
float taper(vec2 q, vec2 a, vec2 b, float wa, float wb) {
  vec2 k = q-a, d = b-a;
  float u = clamp(dot(k, d)/dot(d, d), 0., 1.);
  return length(k-d*u)-mix(wa, wb, u);
}
float slim(vec2 p, float h) {
  vec2 q = p/h;
  return min(box(q-vec2(0, .5), vec2(.020, .5)), box(q-vec2(0, .70), vec2(.225, .019)))*h;
}
// the fish of two arcs, in the middle, its nose to the left; two is the lower arc's line
float ichthys(vec2 q, float one, float two) {
  const float a = .62, R = .86;
  float d = min(abs(length(q-vec2(0, -a))-R)-one, abs(length(q-vec2(0, a))-R)-two);
  return max(max(d, abs(q.y)-.25), max(-q.x-.605, q.x-.80));
}
float flm(vec2 q, float ph) {
  q.x += .05*sin(q.y*7.+ph);
  float w = .27*sqrt(max(1.-pow(q.y/.30, 2.), 0.));
  if (q.y > 0.) w = .27*pow(max(1.-q.y/.68, 0.), 1.25);
  return max(abs(q.x)-w, max(-q.y-.30, q.y-.68))*.7;
}
// the boat of the lake: its hull, and with the mast and the yard, the sail furled
float hull(vec2 q) {
  float x = q.x, sh = .085+.40*x*x+.10*x*x*x;
  return max(q.y-sh, max(abs(x+.01)-.52-.40*q.y, -q.y-.16))*.85;
}
float fisher(vec2 q) {
  float d = min(hull(q), seg(q, vec2(.03, .05), vec2(.075, .98))-.016*(1.15-.6*q.y));
  return min(d, (seg(q, vec2(-.27, .78), vec2(.40, .86))-.016-.010*rn(q.x*9., 3.))*.7);
}
float sloop(vec2 q) {
  return max(max(length(q-vec2(0, .62))-.60, q.y-.22), abs(q.x)-.50);
}
// a cloth over the arms of a hewn cross
float drape(vec2 p, float h) {
  vec2 q = p/h;
  float u = 1.-pow(q.x/.25, 2.);
  float d = max(abs(q.y-.775+.15*u+.006*rn(q.x*30., 2.))-.026-.030*max(u, 0.), abs(q.x)-.25);
  vec2 l = q+vec2(.235, 0.), r = q-vec2(.235, 0.);
  d = min(d, max(abs(l.x+.012*sin(q.y*11.))-.046-.020*sin(q.y*8.+1.), max(q.y-.79, .33+.35*l.x-q.y)));
  return min(d, max(abs(r.x+.010*sin(q.y*12.+2.))-.040-.018*sin(q.y*9.), max(q.y-.79, .45-.40*r.x-q.y)))*h*.8;
}
// n strands twisted round, each with thorns L long
float thorny(vec2 q, int n, float R0, float L, float w) {
  float a = atan(q.y, q.x), r = length(q), d = 9.;
  for (int i = 0; i < n; i++) {
    float I = float(i), R = R0+.036*sin(a*(4.+I)+I*2.1), N = 5.+I;
    d = min(d, abs(r-R)-w);
    float f = (fract(a*N/TAU+I*.29)-.5)*TAU/N*r, s = i%2 == 0 ? 1. : -1., u = (r-R)*s;
    d = min(d, max(abs(f-u*.35)-.016*(1.-u/L), max(-u, u-L)));
  }
  return d;
}
// one thorny stem on a circle round k's middle
float cane(vec2 k, float R0, float n, float s) {
  float a = atan(k.y, k.x), r = length(k), R = R0+.010*sin(a*9.+n), u = (r-R)*s;
  float f = (fract(a*n/TAU)-.5)*TAU/n*r;
  return min(abs(r-R)-.013*(.65+.35*k.x/R0), max(abs(f-u*.5)-.015*(1.-u/.085), max(-u, u-.085)));
}
float lampfoot(vec2 q) {
  float d = length((q-vec2(0, .20))*vec2(1., 1.3))-.036;
  d = min(d, max(q.x-.03-.16*pow(max(.13-q.y, 0.)/.13, 2.), max(-q.y, q.y-.13)));
  return min(d, box(q-vec2(0, .010), vec2(.21, .012)));
}
`;

/** The distance `d` from `q` to a closed outline of straight edges. */
const outline = (points: string) => `
  const int N = ${points.split('vec2(').length - 1};
  vec2 V[N] = vec2[N](${points});
  float d = dot(q-V[0], q-V[0]), s = 1.;
  for (int i = 0, j = N-1; i < N; j = i, i++) {
    vec2 e = V[j]-V[i], w = q-V[i], b = w-e*clamp(dot(w, e)/dot(e, e), 0., 1.);
    d = min(d, dot(b, b));
    bvec3 c = bvec3(q.y >= V[i].y, q.y < V[j].y, e.x*w.y > e.y*w.x);
    if (all(c) || all(not(c))) s = -s;
  }
  d = s*sqrt(d);
`;

const DOVE = `
  vec2 q = (p-vec2(-.02*h, .34*h))/h;
  q = rot(-.16)*q;${outline(`vec2(-.47, -.01), vec2(-.41, .05), vec2(-.35, .085), vec2(-.28, .07),
      vec2(-.24, .10), vec2(-.285, .20), vec2(-.295, .31), vec2(-.25, .44), vec2(-.205, .35),
      vec2(-.155, .25), vec2(-.10, .36), vec2(-.01, .46), vec2(.13, .55), vec2(.135, .465),
      vec2(.205, .475), vec2(.19, .385), vec2(.255, .375), vec2(.22, .29), vec2(.275, .26),
      vec2(.21, .185), vec2(.19, .085), vec2(.29, .065), vec2(.43, .135), vec2(.455, .085),
      vec2(.50, .075), vec2(.495, .02), vec2(.52, -.015), vec2(.475, -.05), vec2(.40, -.065),
      vec2(.26, -.045), vec2(.13, -.115), vec2(-.03, -.145), vec2(-.18, -.12), vec2(-.30, -.06),
      vec2(-.40, -.035)`)}`;

const ANCHOR = `
  float d = box(p-vec2(0, .45*h), vec2(.035*h, .42*h));
  d = min(d, abs(length(p-vec2(0, .93*h))-.07*h)-.025*h);
  d = min(d, box(p-vec2(0, .74*h), vec2(.20*h, .032*h)));
  vec2 q = p-vec2(0, .36*h);
  d = min(d, max(abs(length(q)-.32*h)-.038*h, q.y+.06*h));
  vec2 k = vec2(abs(q.x)-.33*h, q.y+.04*h);
  d = min(d, max(abs(k.x)+k.y*.55-.055*h, -k.y-.09*h));
`;

const CUP = `
  float d = max(length((q-vec2(0, .86))*vec2(1., .82))-.32, q.y-.88);
  d = min(d, box(q-vec2(0, .33), vec2(.032, .25)));
  d = min(d, length((q-vec2(0, .36))*vec2(1., 1.5))-.075);
  d = min(d, max(length((q-vec2(0, -.02))*vec2(1., 2.2))-.26, -q.y));
`;

const THREE_RUGGED = `min(timber(p, 1.04*h, 1.), min(timber(p-vec2(.85*h, .025*h), .80*h, 2.6),
      timber(p+vec2(.74*h, -.010*h), .86*h, 4.3)))`;

export const SYMBOLS: Record<string, string> = {
  // Cross
  cross: `
  return cross_(p, h);
`,
  // Slender cross
  crossslim: `
  return slim(p, h);
`,
  // Flared cross
  crossflared: `
  vec2 q = p/h;
  float y = q.y-.68, u = y > 0. ? y/.32 : y/.68;
  float d = max(abs(q.x)-.030-.036*u*u, max(-q.y, q.y-1.));
  return min(d, max(abs(y)-.030-.036*pow(q.x/.29, 2.), abs(q.x)-.29))*h*.95;
`,
  // Open cross
  crossopen: `
  vec2 q = p/h;
  float d = min(box(q-vec2(0, .29), vec2(.036, .29)), box(q-vec2(0, .885), vec2(.036, .115)));
  return min(d, box(vec2(abs(q.x)-.19, q.y-.675), vec2(.11, .036)))*h;
`,
  // Three crosses
  three: `
  return min(cross_(p, h), min(cross_(p-vec2(.78*h, .02*h), .74*h),
      cross_(p+vec2(.78*h, -.02*h), .74*h)));
`,
  // Three slender crosses
  threeslim: `
  return min(slim(p, h), min(slim(p-vec2(.56*h, 0.), .82*h), slim(p+vec2(.56*h, 0.), .82*h)));
`,
  // Three leaning crosses
  threeleaning: `
  return min(cross_(p, h), min(cross_(rot(.13)*(p-vec2(.68*h, 0.)), .76*h),
      cross_(rot(-.10)*(p+vec2(.70*h, 0.)), .80*h)));
`,
  // One high cross, two low
  threelow: `
  return min(cross_(p, h), min(cross_(p-vec2(.50*h, 0.), .46*h), cross_(p+vec2(.50*h, 0.), .46*h)));
`,
  // Equal-armed cross
  greek: `
  p.y -= .5*h;
  return min(box(p, vec2(.075*h, .46*h)), box(p, vec2(.46*h, .075*h)));
`,
  // Equal-armed cross, rounded
  greekround: `
  vec2 q = p/h-vec2(0, .5);
  return smn(seg(q, vec2(0, -.40), vec2(0, .40))-.062, seg(q, vec2(-.40, 0), vec2(.40, 0))-.062, .13)*h;
`,
  // Cross of four petals
  greekpetals: `
  vec2 k = fold(p/h-vec2(0, .5), 4.);
  return leaf(vec2(k.y, k.x-.035), .46, .12)*h*.8;
`,
  // Cross between four stones
  greekstones: `
  vec2 q = p/h-vec2(0, .5), i = sign(q);
  vec2 k = rot(.05*i.x+.035*i.y)*(abs(q)-vec2(.275+.008*i.y, .270));
  k += .006*vec2(rn(k.y*23., i.x), rn(k.x*21., i.y));
  return (box(k, vec2(.155+.012*i.x*i.y, .160))-.040)*h;
`,
  // Anchor
  anchor: `${ANCHOR}
  return d;
`,
  // Slender anchor
  anchorslim: `
  vec2 q = p/h, k = q-vec2(0, .36);
  float d = min(box(q-vec2(0, .45), vec2(.017, .43)), abs(length(q-vec2(0, .935))-.052)-.013);
  d = min(d, box(q-vec2(0, .77), vec2(.15, .014)));
  d = min(d, max(abs(length(k)-.335)-.019*(1.-.9*pow(abs(k.x)/.335, 4.))-.004, k.y+.03));
  k = vec2(abs(k.x)-.333, k.y+.03);
  return min(d, max(abs(k.x)+k.y*.45-.030, -k.y-.035))*h;
`,
  // Anchor cross
  anchorcross: `
  vec2 q = p/h, k = q-vec2(0, .345);
  float d = min(box(q-vec2(0, .52), vec2(.036, .48)), box(q-vec2(0, .76), vec2(.235, .034)));
  d = min(d, max(abs(length(k)-.31)-.036, k.y+.07));
  k = vec2(abs(k.x)-.315, k.y+.05);
  return min(d, max(abs(k.x)+k.y*.55-.055, -k.y-.08))*h;
`,
  // Anchor and rope
  anchorrope: `${ANCHOR}
  d /= h;
  q = p/h;
  float t = q.y*12.+.9, c = cos(t);
  float e = max(abs(q.x-.135*sin(t))/sqrt(1.+2.6*c*c)-.017, max(.10-q.y, q.y-.84));
  e = min(e, seg(q, vec2(.105, .10), vec2(.30, .035))-.017);
  if (c > 0.) d = max(d, .015-e);
  return min(d, e)*h;
`,
  // Ichthys
  fish: `
  return ichthys((p-vec2(0, .5*h))/h, .022, .022)*h;
`,
  // Ichthys, brushed
  fishbrushed: `
  vec2 q = p/h-vec2(0, .5);
  q += .007*vec2(rn(q.y*17., 1.), rn(q.x*11., 4.));
  float w = .008+.036*sm(-.64, .05, q.x)*sm(.92, .30, q.x);
  return ichthys(q, w, w*.55+.004*rn(q.x*31., 2.))*h;
`,
  // Whole fish
  fishwhole: `
  vec2 q = p/h-vec2(0, .5);
  float l = length(q+vec2(0, .62)), k = length(q-vec2(0, .62)), t = q.x-.70-.45*abs(q.y);
  float d = max(max(l, k)-.86, q.x-.60);
  d = min(d, max(max(max(.86-l, .86-k), abs(q.y)-.235), max(.55-q.x, t)));
  return max(d, .024-length(q-vec2(-.37, .030)))*h;
`,
  // Two fish
  fishtwo: `
  vec2 q = p/h-vec2(.02, .5), k = vec2(-q.x, q.y);
  return min(ichthys((q-vec2(-.06, .21))/.70, .028, .028), ichthys((k-vec2(-.06, -.21))/.70, .028, .028))*h*.70;
`,
  // Dove
  dove: `${DOVE}
  return (d-.008)*h;
`,
  // Dove with an olive branch
  dovebranch: `${DOVE}
  vec2 k = q-vec2(.50, -.035);
  float b = seg(k, vec2(0), vec2(.055, -.090))-.006;
  b = min(b, seg(k, vec2(.055, -.090), vec2(.065, -.195))-.005);
  b = min(b, leaf(rot(1.9)*(k-vec2(.025, -.045)), .11, .023));
  b = min(b, leaf(rot(-2.3)*(k-vec2(.040, -.070)), .10, .022));
  b = min(b, leaf(rot(2.1)*(k-vec2(.058, -.120)), .11, .023));
  b = min(b, leaf(rot(-2.5)*(k-vec2(.060, -.145)), .10, .022));
  b = min(b, leaf(rot(3.05)*(k-vec2(.065, -.185)), .10, .021));
  return min(d-.008, b*.8)*h;
`,
  // Dove coming down
  dovedown: `
  vec2 q = p/h;
  q.x = abs(q.x);${outline(`vec2(-.3, .02), vec2(0, .02), vec2(.016, .070), vec2(.050, .095), vec2(.063, .145),
      vec2(.055, .195), vec2(.090, .235), vec2(.17, .270), vec2(.31, .350), vec2(.45, .485), vec2(.555, .640),
      vec2(.615, .815), vec2(.545, .755), vec2(.540, .815), vec2(.470, .720), vec2(.455, .780), vec2(.385, .680),
      vec2(.365, .735), vec2(.300, .625), vec2(.275, .675), vec2(.215, .565), vec2(.185, .605), vec2(.130, .500),
      vec2(.092, .530), vec2(.082, .640), vec2(.160, .880), vec2(.108, .850), vec2(.080, .910), vec2(.040, .865),
      vec2(0, .925), vec2(-.3, .925)`)}
  return (d-.008)*h;
`,
  // Gliding dove
  doveglide: `
  vec2 q = p/h-vec2(.02, .02);${outline(`vec2(.52, .545), vec2(.455, .585), vec2(.385, .600), vec2(.315, .580),
      vec2(.245, .565), vec2(.215, .665), vec2(.150, .790), vec2(.040, .905), vec2(-.120, .985),
      vec2(-.085, .905), vec2(-.145, .890), vec2(-.075, .815), vec2(-.125, .785), vec2(-.045, .725),
      vec2(-.085, .685), vec2(-.020, .635), vec2(-.045, .565), vec2(-.200, .505), vec2(-.330, .475),
      vec2(-.545, .490), vec2(-.485, .435), vec2(-.555, .395), vec2(-.465, .375), vec2(-.500, .315),
      vec2(-.320, .370), vec2(-.150, .370), vec2(-.160, .270), vec2(-.225, .150), vec2(-.330, .040),
      vec2(-.225, .065), vec2(-.225, .010), vec2(-.130, .100), vec2(-.105, .050), vec2(-.030, .165),
      vec2(.000, .130), vec2(.055, .260), vec2(.090, .365), vec2(.240, .420), vec2(.360, .490),
      vec2(.440, .530)`)}
  return (d-.008)*h;
`,
  // Flame
  flame: `
  return flm((p-vec2(0, .30*h))/h, TAU*P4*9.)*h;
`,
  // Three flames
  flamethree: `
  vec2 q = p/h;
  float t = TAU*P4*9.;
  float d = flm((q-vec2(0, .285))/.95, t)*.95;
  d = min(d, flm((q-vec2(.33, .18))/.60, t+2.)*.60);
  return min(d, flm((q-vec2(-.32, .195))/.65, t+4.)*.65)*h;
`,
  // A flame within a flame
  flamewithin: `
  vec2 q = p/h;
  float t = TAU*P4*9.;
  float d = max(flm(q-vec2(0, .30), t), -flm((q-vec2(0, .285))/.76, t)*.76);
  return min(d, flm((q-vec2(0, .235))/.44, t+.6)*.44)*h;
`,
  // Candle
  candle: `
  vec2 q = p/h;
  float d = max(abs(q.x)-.098-.006*rn(q.y*9., 2.), max(-q.y, q.y-.56-.10*q.x-.012*rn(q.x*30., 1.)));
  d = min(d, seg(q, vec2(-.088, .54), vec2(-.100, .39))-.016);
  d = min(d, seg(q, vec2(0, .55), vec2(.004, .625))-.006);
  return min(d, flm((q-vec2(0, .735))/.38, TAU*P4*9.)*.38)*h;
`,
  // Star of Bethlehem
  star: `
  vec2 q = (p-vec2(0, .62*h))/h;
  float d = min(max(abs(q.x)-.045*max(1.-abs(q.y)/(q.y < 0. ? .62 : .38), 0.), abs(q.y)
        -(q.y < 0. ? .62 : .38)), max(abs(q.y)-.045*max(1.-abs(q.x)/.30, 0.), abs(q.x)-.30));
  q = rot(.785)*q;
  d =
      min(d, min(max(abs(q.x)-.035*max(1.-abs(q.y)/.17, 0.), abs(q.y)-.17),
      max(abs(q.y)-.035*max(1.-abs(q.x)/.17, 0.), abs(q.x)-.17)));
  return d*h*.9;
`,
  // Four-pointed star
  starfour: `
  return star((p/h-vec2(0, .5))*vec2(1.22, 1.), 4., .5, .24)*h*.8;
`,
  // Eight-pointed star
  stareight: `
  vec2 q = p/h-vec2(0, .5);
  return min(star(q, 4., .5, .25), star(rot(PI/4.)*q, 4., .34, .30))*h;
`,
  // Star with a tail
  startail: `
  vec2 q = p/h, k = q-vec2(.27, .70);
  float d = min(star(k, 4., .30, .27), star(rot(PI/4.)*k, 4., .19, .32));
  k.y += .55*k.x*k.x;
  d = min(d, taper(k, vec2(-.06, .0), vec2(-.92, -.13), .030, .002)*.8);
  d = min(d, taper(k, vec2(-.05, -.05), vec2(-.74, -.27), .022, .002)*.8);
  return min(d, taper(k, vec2(-.05, .05), vec2(-.66, .02), .018, .002)*.8)*h;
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
  // Trinity knot, open
  trinityopen: `
  vec2 q = (p-vec2(0, .40*h))/h/1.08;
  float d = 9.;
  for (int i = 0; i < 3; i++) {
    vec2 k = rot(TAU*float(i)/3.)*q;
    d = min(d, abs(max(length(k-vec2(.26, .13))-.42, length(k-vec2(-.26, .13))-.42))-.030);
  }
  return d*h;
`,
  // Three rings
  trinityrings: `
  vec2 q = p/h-vec2(0, .45), C[3];
  float R[3], d = 9.;
  for (int i = 0; i < 3; i++) {
    float a = PI/2.+TAU*float(i)/3.;
    C[i] = vec2(cos(a), sin(a));
    R[i] = abs(length(q-C[i]*.195)-.275)-.024;
  }
  for (int i = 0; i < 3; i++) {
    int j = (i+1)%3, k = (i+2)%3;
    float e = R[i];
    // under the next ring where they meet outside, under the one before where they meet inside
    if (dot(q, -C[k]) > .12) e = max(e, .016-R[j]);
    if (dot(q, -C[j]) < .12) e = max(e, .016-R[k]);
    d = min(d, e);
  }
  return d*h;
`,
  // Trefoil
  trefoil: `
  vec2 q = p/h-vec2(0, .44);
  float o = 9.;
  for (int i = 0; i < 3; i++) {
    float a = PI/2.+TAU*float(i)/3.;
    o = min(o, length(q-vec2(cos(a), sin(a))*.215)-.265);
  }
  return min(abs(o)-.024, abs(o+.075)-.010)*h;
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
  // Low crown
  crownlow: `
  vec2 q = p/h-vec2(0, .12);
  q.y -= .10*q.x*q.x;
  float t = abs(fract(q.x*4.2+.5)*2.-1.);
  float d = max(max(abs(q.x)-.64-.12*q.y, q.y-.24-.24*pow(1.-t, 1.4)), .13-q.y)*.55;
  return min(d, max(abs(q.x)-.63, abs(q.y-.055)-.032))*h;
`,
  // Arched crown
  crownarched: `
  vec2 q = p/h, k = q-vec2(0, .24);
  float d = max(abs(q.x)-.42-.10*q.y, abs(q.y-.10-.05*q.x*q.x)-.075);
  float up = .02-k.y;
  d = min(d, max(abs(ell(k, vec2(.46, .44)))-.030, up));
  d = min(d, max(abs(ell(k, vec2(.19, .44)))-.024, up));
  d = min(d, length(q-vec2(0, .725))-.048);
  return min(d, cross_(q-vec2(0, .75), .25))*h;
`,
  // Crown of rays
  crownrays: `
  vec2 q = p/h, k = q-vec2(0, -.28);
  float a = atan(k.x, k.y), R = length(k), i = clamp(floor(a/.165+.5), -4., 4.);
  float L = mod(abs(i), 2.) < .5 ? 1.24 : .98, u = clamp((R-.52)/(L-.52), 0., 1.);
  float d = max(abs(a-.165*i)*R-.042*(1.-u), max(.52-R, R-L));
  return min(d, max(abs(R-.43)-.050, abs(a)-.79))*h*.9;
`,
  // Fishing boat
  fishing: `
  return fisher(p/h)*h;
`,
  // Rowing boat
  rowing: `
  vec2 q = p/h/1.28-vec2(0, .10);
  float x = q.x-.02, y = .165+.42*x*x+.10*x*x*x, o = 9.;
  float d = max(length((q-vec2(.02, .70))*vec2(.90, 1.))-.70, q.y-y);
  // the plank below the edge, and a seat's height of shade
  float g = max((x+.67)*(.69-x)/.46, 0.);
  d = max(d, .0050*min(g*4., 1.)-abs(q.y-y+.050*g));
  for (int i = 0; i < 2; i++) {
    vec2 k = q-vec2(.25-.40*float(i), y*0.);
    o = min(o, seg(k, vec2(.155, .375), vec2(-.150, -.010))-.0095);
    o = min(o, taper(k, vec2(-.125, .020), vec2(-.236, -.118), .0090, .026));
  }
  // the oars pass in front, with a little light round them
  return min(max(d, .013-o), o)*h*1.28;
`,
  // Boat with its net up
  fishingnet: `
  vec2 q = p/h;
  float x = q.x-.055, u = x/.40;
  float in_ = max(max(-x, x-.36-.05*q.y), max(q.y-.83-.05*u, .20+.16*u*(1.-u)*2.-q.y));
  vec2 f = .5-abs(fract(rot(.70+.12*sin(q.y*4.))*q/.085)-.5);
  return min(fisher(q), max(in_, min(f.x, f.y)*.085-.0065))*h;
`,
  // Two fishing boats
  fishingtwo: `
  vec2 q = p/h;
  float d = fisher((q-vec2(-.22, 0))/.84)*.84;
  return min(d, fisher((vec2(.58-q.x, q.y-.10))/.44)*.44)*h;
`,
  // Boat
  boat: `
  vec2 q = p/h;
  float d = min(sloop(q), box(q-vec2(-.03, .58), vec2(.012, .40)));
  vec2 s_ = q-vec2(.01, .28);
  d = min(d, max(max(-s_.x, -s_.y), s_.x*1.45+s_.y-.64)*.6);
  vec2 t = vec2(-q.x-.07, q.y-.28);
  return min(d, max(max(-t.x, -t.y), t.x*2.1+t.y-.50)*.5)*h;
`,
  // Boat with a full sail
  boatfull: `
  vec2 q = p/h;
  float d = min(sloop(q), box(q-vec2(0, .60), vec2(.012, .40)));
  float u = clamp((q.y-.32)/.56, 0., 1.);
  float e = max(abs(q.x)-.27-.075*sin(PI*u)-.03*(1.-u), max(.31+.10*(1.-pow(q.x/.34, 2.))-q.y, q.y-.87));
  d = min(d, e*.8);
  return min(d, seg(q, vec2(-.33, .895), vec2(.33, .895))-.013)*h;
`,
  // Boat with a slanting sail
  boatslant: `
  vec2 q = p/h;
  float d = min(sloop(q), seg(q, vec2(.03, .20), vec2(-.01, .82))-.013);
  d = min(d, seg(q, vec2(-.44, .34), vec2(.30, 1.))-.012);
  float u = (q.x+.05)/.36;
  float e = dot(q-vec2(-.40, .345), normalize(vec2(-.66, .74)));
  e = max(e, max(.33+.09*(1.-u*u)-q.y, q.x-.29-.05*sin(PI*clamp((q.y-.3)/.7, 0., 1.))));
  return min(d, max(e*.9, -.42-q.x))*h;
`,
  // Paper boat
  boatpaper: `
  vec2 q = p/h/1.12;
  float x = abs(q.x), y = .26+.24*x;
  float d = max((x-.33-.62*q.y)*.85, max(-q.y, (q.y-y)*.95));
  d = min(d, max((x-.54*(.82-q.y))*.88, y+.018-q.y));
  if (q.y < .26) d = max(d, .006-abs(x*.72+q.y-.262));
  return d*h*1.12;
`,
  // Tree of life
  tree: `
  return tree(p, .30*h, .56+.02*S(P5), .020*h);
`,
  // Spreading tree
  treewide: `
  return tree(p*vec2(.76, 1.04), .275*h, .66+.02*S(P5), .024*h);
`,
  // Tree with deep roots
  treeroots: `
  vec2 q = p-vec2(0, .30*h);
  float d = tree(q, .220*h, .57+.02*S(P5), .017*h);
  return min(d, tree(vec2(q.x*.58, .03*h-q.y), .090*h, .72, .011*h));
`,
  // Tree in the wind
  treewind: `
  vec2 q = p;
  q.x -= .42*q.y*q.y/h*(1.+.05*S(P5*3.));
  return tree(q, .29*h, .50, .020*h)*.75;
`,
  // Thorn bush
  bush: `
  return bush(p, h);
`,
  // Low thorn bush
  bushlow: `
  return bush(p*vec2(.74, 1.30), h)*.74;
`,
  // Thorn bush in the wind
  bushwind: `
  vec2 q = p/h+vec2(.13, .0);
  float d = 9., g = 1.+.07*S(P5*3.);
  // the whole bush gives way, more the higher it is
  vec2 b = rot(1.12*g*pow(min(length(q), .80), 1.35))*q*.88;
  for (int k = 0; k < 5; k++) {
    float K = float(k), A = -.40+.30*K+.05*sin(K*4.1), L = .250-.012*K, s = 1.;
    vec2 u = rot(-A)*(b-vec2(.013*(2.-K), .004*abs(K-2.)));
    for (int i = 0; i < 5; i++) {
      float I = float(i);
      d = min(d, (length(u-vec2(0, clamp(u.y, 0., L)))-.0175*(1.-.30*clamp(u.y/L, 0., 1.)))/s);
      u.y -= L*(.84+.10*sin(I*3.+K));
      u.x = abs(u.x+.004*sin(K+I*2.));
      u = rot(.34+.07*sin(K*1.9+I*1.3))*u;
      u *= 1.42;
      s *= 1.42;
    }
  }
  d *= .72;
  // and a few leaves are gone with it
  d = min(d, leaf(rot(1.25)*(q-vec2(.80, .66)), .085, .023));
  d = min(d, leaf(rot(1.80)*(q-vec2(.94, .44)), .070, .020));
  return min(d, leaf(rot(.95)*(q-vec2(1.02, .74)), .060, .017))*h;
`,
  // Bramble
  bramble: `
  vec2 q = p/h;
  float d = cane(q-vec2(-.04, .0), .53, 17., 1.);
  d = min(d, max(cane(q-vec2(.42, .02), .88, 27., 1.), q.x-.38-.2*q.y));
  d = min(d, cane(q-vec2(.20, -.02), .30, 11., 1.));
  return max(d, -q.y)*h*.8;
`,
  // Lampstand
  lampstand: `
  return lampstand(p, h);
`,
  // Lampstand with straight arms
  lampstraight: `
  vec2 q = p/h;
  q.x = abs(q.x);
  float d = min(lampfoot(q), max(q.x-.016, max(-q.y, q.y-.93)));
  for (int i = 0; i < 4; i++) {
    float R = .165*float(i), y = q.y-.90, x = abs(q.x-R);
    if (i > 0) {
      d = min(d, seg(q, vec2(0, .90-1.12*R), vec2(R, .90))-.0125);
      d = min(d, length(q-vec2(0, .90-1.12*R))-.026);
    }
    d = min(d, max(x-.012-.50*max(y+.02, 0.), max(-y-.03, y-.045)));
  }
  return d*h;
`,
  // Lampstand, lit
  lamplit: `
  vec2 q = p/h;
  float d = lampstand(p, .84*h)/h, x = abs(q.x), t = TAU*P4*9.;
  float i = clamp(floor(x/.1302+.5), 0., 3.);
  return min(d, flm((vec2(x-.1302*i, q.y-.875))/.155, t+i*2.)*.155)*h;
`,
  // A lamp on a stand
  lampone: `
  vec2 q = p/h, k = vec2(abs(q.x), q.y);
  float d = min(lampfoot(k), max(k.x-.019, max(-q.y, q.y-.62)));
  d = min(d, max(k.x-.10, abs(q.y-.615)-.012));
  d = min(d, max(ell(q-vec2(0, .715), vec2(.215, .088)), q.y-.735));
  d = min(d, taper(q, vec2(.13, .690), vec2(.300, .752), .040, .017));
  d = min(d, taper(q, vec2(-.16, .705), vec2(-.265, .740), .030, .016));
  return min(d, flm((q-vec2(.305, .840))/.22, TAU*P4*9.)*.22)*h;
`,
  // Cup
  chalice: `
  vec2 q = p/h;${CUP}
  return d*h;
`,
  // Wide cup
  cupwide: `
  vec2 q = p/h;
  float d = max(ell(q-vec2(0, .76), vec2(.47, .33)), q.y-.76-.02*q.x*q.x);
  d = min(d, max(abs(q.x)-.028-.8*pow(max(q.y-.30, 0.), 2.), max(.08-q.y, q.y-.48)));
  d = min(d, ell(q-vec2(0, .30), vec2(.066, .036)));
  return min(d, max(ell(q, vec2(.27, .125)), -q.y))*h;
`,
  // Cup and bread
  cupbread: `
  vec2 q = p/h/.80;${CUP}
  vec2 k = q-vec2(0, 1.02);
  float b = max(length(k)-.205, .022-d);
  b = max(b, .010-min(max(abs(k.x), abs(k.y)-.12), max(abs(k.y), abs(k.x)-.12)));
  return min(d, b)*h*.80;
`,
  // Clay cup
  cupclay: `
  vec2 q = p/h;
  float y = q.y/.80, w = .185+.135*sm(-.02, .42, y)-.035*sm(.45, .80, y)+.030*sm(.82, 1., y)+.006*rn(q.y*11., 2.);
  float d = max(abs(q.x+.006*rn(q.y*6., 5.))-w, max(-q.y, q.y-.80-.008*rn(q.x*7., 1.)))*.9;
  return max(d, .006-abs(q.y-.585-.012*q.x*q.x-.004*rn(q.x*9., 3.)))*h;
`,
  // Rugged cross
  rugged: `
  return timber(p, h, 1.);
`,
  // Leaning rugged cross
  ruggedlean: `
  return timber(rot(.17)*p, h, 2.6);
`,
  // Rugged cross with a cloth
  ruggedcloth: `
  return min(timber(p, h, 1.), drape(p, h));
`,
  // Cross of two branches
  branches: `
  vec2 q = p/h;
  float y = q.y, w = .034-.014*y+.004*rn(y*31., 2.);
  float d = max(abs(q.x-.020*rn(y*4.2, 1.))-w, max(-y-.02, y-1.-.6*q.x));
  vec2 c = rot(-.07)*(q-vec2(.005, .70));
  c.y -= .016*rn(c.x*7., 3.);
  d = min(d, max(abs(c.y)-.026+.030*abs(c.x), abs(c.x+.01)-.30-.5*c.y));
  d = min(d, taper(q, vec2(.01, .36), vec2(.11, .48), .011, .004));
  d = min(d, taper(q, vec2(.0, .87), vec2(-.085, .96), .010, .004));
  d = min(d, taper(q, vec2(.17, .69), vec2(.235, .79), .010, .003));
  d = min(d, taper(q, vec2(-.16, .71), vec2(-.225, .625), .010, .003));
  c = q-vec2(.0, .70);
  return min(d, min(box(rot(.80)*c, vec2(.013, .062)), box(rot(-.74)*c, vec2(.012, .060)))-.004)*h*.9;
`,
  // Three rugged crosses
  threerugged: `
  return ${THREE_RUGGED};
`,
  // Three rugged crosses, leaning
  threeruggedlean: `
  return min(timber(rot(-.05)*p, h, 2.6), min(timber(rot(.17)*(p-vec2(.62*h, 0.)), .74*h, 1.),
      timber(rot(-.15)*(p+vec2(.66*h, 0.)), .80*h, 5.2)));
`,
  // Three rugged crosses on a rise
  threeruggedrise: `
  float x = p.x/h;
  float g = .17*exp(-x*x*2.6)+.012*rn(x*9., 1.)*exp(-x*x)+.004*rn(x*41., 2.)-.032;
  float d = max(p.y-g*h, -p.y)*.85;
  d = min(d, timber(p-vec2(.02*h, .15*h), .86*h, 1.));
  return min(d, min(timber(p-vec2(.52*h, .075*h), .60*h, 2.6), timber(p-vec2(-.46*h, .085*h), .64*h, 4.3)));
`,
  // Three rugged crosses, one with a cloth
  threeruggedcloth: `
  return min(${THREE_RUGGED}, drape(p, 1.04*h));
`,
  // Crown of thorns
  thorns: `
  vec2 q = (p-vec2(0, .5*h))/h;
  q.y *= 1.55;
  return thorny(q, 4, .42, .12, .0105)*h*.65;
`,
  // Crown of thorns, face on
  thornsround: `
  return thorny((p-vec2(0, .5*h))/h, 4, .385, .115, .0115)*h*.8;
`,
  // Two thorn branches
  thornstwo: `
  vec2 q = (p-vec2(0, .5*h))/h;
  q.y *= 1.35;
  float a = atan(q.y, q.x), r = length(q), d = 9.;
  for (int i = 0; i < 2; i++) {
    float s = i == 0 ? 1. : -1., R = .41+.058*s*sin(a*4.+.6), u = (r-R)*s;
    float f = (fract(a*8./TAU+float(i)*.43)-.5)*TAU/8.*r;
    d = min(d, abs(r-R)-.017);
    d = min(d, max(abs(f-u*.4)-.021*(1.-u/.17), max(-u, u-.17)));
  }
  return d*h*.65;
`,
  // Open crown of thorns
  thornsopen: `
  vec2 q = rot(.35)*(p-vec2(0, .48*h))/h;
  q.y *= 1.12;
  float a = atan(q.y, q.x), r = length(q), d = 9.;
  for (int i = 0; i < 4; i++) {
    // every strand ends where it likes, and stands off a little there
    float I = float(i), k = .55+.26*I, e = sm(.8, .0, abs(a)-k)*(I-1.2)*.05;
    float R = .40+e+.030*sin(a*(4.+I)+I*2.1), N = 6.+I, s = i%2 == 0 ? 1. : -1., u = (r-R)*s;
    float f = (fract(a*N/TAU+I*.29)-.5)*TAU/N*r;
    float t = min(abs(r-R)-.0115, max(abs(f-u*.4)-.016*(1.-u/.12), max(-u, u-.12)));
    d = min(d, max(t, (k-abs(a))*r));
  }
  return d*h*.7;
`,
};
