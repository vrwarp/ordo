/**
 * The grace notes: a rare small thing that passes once, about every two minutes. `v` is how far it has come (0 to 1,
 * in nineteen seconds), `a` and `b` are random numbers of this time, `c`, `e` and `b_` the palette's light, body and
 * middle, `at(w, h)` a slow way across; `m` is the light to add. It comes and goes softly by itself (engine.ts).
 */

/** GLSL the grace notes share. */
export const GRACE_LIBRARY = `
// to one side or the other
#define SI (a < .5 ? 1. : -1.)
// a number for thing i of several, new every time
float hs(float i, float k) {
  return h3(ivec3(int(i), int(k)+int(uGr.x*991.), 71)).x;
}
// a point of light with its glow
float pt(vec2 q) {
  float l = dot(q, q);
  return exp(-l*9000.)*2.2+exp(-sqrt(l)*34.)*.22;
}
// a line of light
float ln(float d) {
  return exp(-abs(d)*300.)*.6+exp(-abs(d)*34.)*.11;
}
// comes at x, stays, and is gone at y
float win(float t, float x, float y) {
  float w = (y-x)*.35;
  return sm(x, x+w, t)*sm(y, y-w, t);
}
float bell(float x, float w) {
  return exp(-x*x/(w*w));
}
// the distance to an oval, below 0 inside
float oval(vec2 p, vec2 r) {
  return (length(p/r)-1.)*min(r.x, r.y);
}
// the figures below are 1 inside, soft at the edge, about 1 long
float petal_(vec2 q, float turn, float flip) {
  q = rot(turn)*q;
  q.y /= .35+.65*abs(cos(flip));
  return sm(1., .7, length(q*vec2(1., 1.5)));
}
float leaf_(vec2 q, float turn, float flip) {
  q = rot(turn)*q;
  q.y /= .3+.7*abs(cos(flip));
  float d = max(length(q-vec2(0, .62))-1.18, length(q+vec2(0, .62))-1.18);
  return sm(.05, -.1, d)*(.65+.35*sm(.02, .12, abs(q.y)));
}
float feather_(vec2 q) {
  q.y += .24*q.x*q.x;
  float u = clamp(q.x*.5+.5, 0., 1.), w = .23*pow(sin(PI*pow(u, .72)), .75);
  float barb = .62+.38*sin(q.x*21.-abs(q.y)*30.);
  return sm(.05, -.07, abs(q.y)-w)*step(abs(q.x), 1.)*.42*barb
      +exp(-abs(q.y)*46.)*sm(-.9, -.6, q.x)*step(q.x, 1.32)*.42;
}
float bird_(vec2 q, float f) {
  float y = q.y-(.35+.30*f)*sin(min(abs(q.x), 1.)*2.6)*.8;
  return sm(.18, .05, abs(y)+.08*abs(q.x))*sm(1.05, .95, abs(q.x));
}
// a flame that stands at 0,0, 1 high
float flame_(vec2 q, float t) {
  q.x += .10*sin(q.y*5.-t)*q.y;
  float w = q.y < .28 ? .21*sqrt(max(1.-pow((q.y-.28)/.28, 2.), 0.)) : .21*pow(max(1.-(q.y-.28)/.72, 0.), 1.2);
  return sm(.05, -.16, abs(q.x)-w)*step(0., q.y)*sm(1., .86, q.y)+exp(-length((q-vec2(0, .3))*vec2(1.5, 1.))*4.5)*.22;
}
// the feathered seed of a dandelion, its seed hanging
float seed_(vec2 q) {
  float t = atan(q.x, q.y), l = length(q);
  return step(abs(t), 1.25)*sm(1., .85, l)*pow(.5+.5*cos(t*13.), 4.)*(.25+.55*l)
      +exp(-dot(q+vec2(0, .60), q+vec2(0, .60))*70.)+exp(-abs(q.x)*34.)*step(-.6, q.y)*step(q.y, 0.)*.45;
}
float meteor_(vec2 q, vec2 u) {
  float l = dot(q, u), n = dot(q, vec2(-u.y, u.x));
  return exp(-abs(n)*420.)*exp(l*7.)*step(l, 0.)*1.1+exp(-dot(q, q)*9000.)*2.;
}
float bubble_(vec2 q) {
  float d = length(q);
  return exp(-pow((d-.85)*8., 2.))*.5+exp(-pow(length(q-vec2(-.35, .4))*7., 2.))*.8;
}
float lantern_(vec2 q) {
  return sm(.12, -.05, max(abs(q.x)-.62-.16*q.y, abs(q.y)-.95))*(.4+.6*sm(.9, -1., q.y))+exp(-length(q)*.9)*.2;
}
`;

export const GRACES: Record<string, string> = {
  // An ember crosses
  ember: `
  vec2 q = p-at(.9, .34);
  m = c*(exp(-dot(q, q)*9000.)*2.2+exp(-length(q)*34.)*.22);
`,
  // A shooting star
  meteor: `
  float t = clamp((v-.35)/.3, 0., 1.);
  vec2 h = vec2(mix(-.6, .5, a)+t*.75, .44-.12*b-t*.32);
  vec2 q = p-h;
  vec2 u = normalize(vec2(.75, -.32));
  float l = dot(q, u), n = dot(q, vec2(-u.y, u.x));
  m = c*(exp(-abs(n)*420.)*exp(l*7.)*step(l, 0.)*1.1+exp(-dot(q, q)*9000.)*2.)*sin(PI*t);
`,
  // One ray swells
  ray: `
  vec2 q = p-uSun.xy;
  float an = mix(-2.6, -.5, a);
  vec2 u = vec2(cos(an), sin(an));
  m = e*exp(-abs(dot(q, vec2(-u.y, u.x)))*20.)*step(0., dot(q, u))*exp(-length(q)*1.2)*.6;
`,
  // A ring opens
  ring: `
  float r = length((p-vec2((a-.5)*1.1, -.2+.4*b))*vec2(1., 1.5));
  m = c*exp(-abs(r-v*.8)*70.)*(1.-v)*.55;
`,
  // Two embers circle
  twins: `
  vec2 o_ = at(.7, .2);
  vec2 k = .045*vec2(cos(v*22.), sin(v*22.));
  vec2 q = p-o_-k, w = p-o_+k;
  m = c*(exp(-dot(q, q)*9000.)+exp(-dot(w, w)*9000.))*1.8+e*(exp(-length(q)*34.)+exp(-length(w)*34.))*.2;
`,
  // A glint
  glint: `
  vec2 q = p-vec2((a-.5)*1.4, (b-.3)*.6);
  m = c*(exp(-abs(q.x)*200.)*exp(-abs(q.y)*18.)+exp(-abs(q.y)*200.)*exp(-abs(q.x)*18.)
      +exp(-dot(q, q)*3000.))*1.1;
`,
  // A feather falls
  feather: `
  vec2 q = p-vec2((a-.5)*1.2+.12*sin(v*13.), .55-1.1*v);
  m = c*feather_(rot(.7*cos(v*13.))*q/.085);
`,
  // A petal falls
  petal: `
  vec2 q = p-vec2((a-.5)*1.2+.16*sin(v*9.), .55-1.1*v);
  q = rot(v*7.)*q/.030;
  q.y /= .35+.65*abs(cos(v*11.));
  m = mix(e, c, .6)*sm(1., .7, length(q*vec2(1., 1.5)))*.7;
`,
  // A leaf crosses
  leaf: `
  vec2 q = p-at(.95, .4)-vec2(0, .05*sin(v*15.));
  q = rot(v*9.)*q/.036;
  q.y /= .3+.7*abs(cos(v*13.));
  float d = max(length(q-vec2(0, .62))-1.18, length(q+vec2(0, .62))-1.18);
  m = mix(e, c, .4)*sm(.05, -.1, d)*.65;
`,
  // A bird passes
  bird: `
  vec2 q = (p-vec2(mix(-1., 1., v)*(a < .5 ? 1. : -1.), .18+.2*b+.03*sin(v*9.)))/.040;
  float f = .35+.30*sin(v*60.);
  float y = q.y-f*sin(min(abs(q.x), 1.)*2.6)*.8;
  m = c*sm(.18, .05, abs(y)+.08*abs(q.x))*sm(1.05, .95, abs(q.x))*.7;
`,
  // A firefly
  firefly: `
  vec2 q = p-vec2((a-.5)*1.2+.10*sin(v*8.), (b-.6)*.6+.07*cos(v*11.));
  float l = pow(.5+.5*sin(v*32.), 3.);
  m = c*(exp(-dot(q, q)*7000.)*2.+exp(-length(q)*22.)*.25)*l;
`,
  // A slow comet
  comet: `
  vec2 q = p-vec2(mix(-.8, .8, v)*(a < .5 ? 1. : -1.), .28+.12*b);
  float si = a < .5 ? 1. : -1.;
  q = rot(si*.28)*q;
  m = c*exp(-dot(q, q)*5000.)*1.8+mix(b_, c, .4)*exp(-abs(q.y)*(60.+200.*exp(q.x*si*3.)))*exp(q.x*si*3.2)
      *step(q.x*si, 0.)*.6;
`,
  // Light sweeps past
  sweep: `
  float x = mix(-1.3, 1.3, v)*(a < .5 ? 1. : -1.);
  float u = p.x-x+.45*p.y;
  m = mix(b_, e, .6)*exp(-u*u*22.)*.40;
`,
  // A bubble rises
  bubble: `
  vec2 q = (p-vec2((a-.5)*1.2+.03*sin(v*14.), -.6+1.2*v))/.045;
  float d = length(q);
  m = c*(exp(-pow((d-.85)*8., 2.))*.5+exp(-pow(length(q-vec2(-.35, .4))*7., 2.))*.8);
`,
  // A burst of sparks
  spark: `
  vec2 o_ = vec2((a-.5)*1.1, (b-.4)*.5);
  float t = 1.-(1.-v)*(1.-v);
  for (int i = 0; i < 15; i++) {
    float I = float(i), k = TAU*(I+.7*hs(I, 1.))/15.;
    vec2 q = p-o_-vec2(cos(k), sin(k))*t*(.06+.19*hs(I, 2.))+vec2(0, .10*v*v);
    m += mix(e, c, hs(I, 3.))*(exp(-dot(q, q)*(12000.+16000.*hs(I, 4.)))*2.2+exp(-length(q)*60.)*.10)*(1.05-v);
  }
`,
  // The horizon warms
  horizon: `
  float x = p.x-(a-.5)*1.1;
  m = (c*exp(-abs(p.y+.42)*34.)+e*exp(-abs(p.y+.42)*8.)*.6)*exp(-x*x*5.)*.5;
`,
  // A halo breathes
  halo: `
  float r = length(p-uSun.xy);
  m = mix(e, c, .4)*exp(-abs(r-.22-.10*v)*22.)*.42;
`,
  // A lantern goes up
  lantern: `
  vec2 q = (p-vec2((a-.5)*1.2+.04*sin(v*7.), -.55+1.05*v))/.030;
  float w = .62+.16*q.y;
  m = mix(e, c, .4)*(sm(.12, -.05, max(abs(q.x)-w, abs(q.y)-.95))*(.4+.6*sm(.9, -1., q.y))
      +exp(-length(q)*.9)*.2);
`,
  // A wave of light
  wave: `
  float y = mix(-.65, .65, v)+.04*sin(p.x*5.+v*6.);
  m = e*(exp(-abs(p.y-y)*60.)*.5+exp(-max(y-p.y, 0.)*7.)*step(p.y, y)*.16);
`,
  // Stars wake
  stars: `
  vec2 o_ = vec2((a-.5)*1.2, (b-.4)*.6);
  float w = exp(-pow((length(p-o_)-v*.6)*7., 2.));
  for (int i = 0; i < 2; i++) {
    vec2 q = rot(.5+float(i))*p*(19.+11.*float(i));
    vec3 h = h3(ivec3(ivec2(floor(q)), 77+i));
    vec2 k = fract(q)-.2-.6*h.xy;
    m += c*exp(-dot(k, k)*(70.+60.*h.y))*pow(h.z, 5.)*w*2.;
  }
`,
  // Small lights
  // An ember rises
  emberrise: `
  vec2 q = p-vec2((a-.5)*1.1+.055*sin(v*17.)+.018*sin(v*43.), mix(-.56, .50, v));
  m = mix(e, c, .7)*pt(q)*(.75+.25*sin(v*90.+a*6.));
`,
  // Three embers drift
  emberthree: `
  for (int i = 0; i < 3; i++) {
    float I = float(i);
    vec2 q = p-at(.8, .28)-vec2(SI*(-.085*I+.03*sin(v*8.+I*2.4)), .055*sin(v*6.5+I*2.1));
    m += mix(e, c, .9-.25*I)*pt(q*(1.+.25*I));
  }
`,
  // An ember draws a loop
  emberloop: `
  for (int i = 0; i < 16; i++) {
    float I = float(i), t = v-.0065*I;
    vec2 q = p-vec2((a-.5)*.9+.17*sin(t*11.), (b-.5)*.4+.085*sin(t*22.));
    m += (i == 0 ? c*pt(q) : mix(e, c, .4)*exp(-dot(q, q)*5200.)*.55*(1.-I/16.));
  }
`,
  // An ember falls and goes out
  emberfall: `
  vec2 q = p-vec2((a-.5)*1.1+SI*.35*v+.02*sin(v*19.), .42-.30*v-.62*v*v);
  m = mix(c, e, v)*pt(q)*(1.1-v)*1.5;
`,
  // Fireflies answer each other
  fireflies: `
  for (int i = 0; i < 6; i++) {
    float I = float(i), f = hs(I, 3.);
    vec2 o_ = vec2((hs(I, 1.)-.5)*1.3+.05*sin(v*7.+I), (hs(I, 2.)-.62)*.6+.04*cos(v*9.+I*2.));
    vec2 q = p-o_;
    m += c*(exp(-dot(q, q)*8000.)*2.+exp(-length(q)*24.)*.24)*pow(max(sin(v*26.+TAU*f), 0.), 4.);
  }
`,
  // Glints one after another
  glints: `
  for (int i = 0; i < 5; i++) {
    float I = float(i);
    vec2 q = p-vec2((I-2.)*.27*SI+.08*(hs(I, 1.)-.5), (b-.45)*.4+.24*(hs(I, 2.)-.5));
    m += c*(exp(-abs(q.x)*240.-abs(q.y)*22.)+exp(-abs(q.y)*240.-abs(q.x)*22.)+exp(-dot(q, q)*3600.))
        *bell(v-.27-.105*I, .075)*1.2;
  }
`,
  // A soft light wanders
  wander: `
  vec2 q = p-vec2((a-.5)*.8+.34*sin(v*4.+b*6.), (b-.5)*.3+.15*cos(v*5.3+a*6.));
  float l = dot(q, q);
  m = mix(e, c, .4)*exp(-l*70.)*.32+e*exp(-l*11.)*.13;
`,
  // A small flame is lit
  candle: `
  vec2 q = p-vec2((a-.5)*1.1, -.36+.10*b);
  float g = sm(.0, .45, v), f = 1.+.05*sin(v*70.)+.03*sin(v*113.);
  m = mix(e, c, .55)*flame_(q/(.15*g*f+.01), v*60.)*.85+e*exp(-length(q-vec2(0, .04))*5.)*.20*g*f;
`,

  // In the sky
  // Three shooting stars
  meteors: `
  vec2 u = normalize(vec2(SI*.75, -.32));
  for (int i = 0; i < 3; i++) {
    float I = float(i), t = clamp((v-.24-.15*I)/.24, 0., 1.);
    vec2 h = vec2(SI*(-.55+.34*hs(I, 1.)+.30*I-.15+t*.55), .47-.16*hs(I, 2.)-t*.235);
    m += mix(e, c, .5+.5*hs(I, 3.))*meteor_(p-h, u)*sin(PI*t);
  }
`,
  // A meteor skims the horizon
  grazer: `
  vec2 h = vec2(mix(-1.05, 1.05, v)*SI, -.12+.16*b+.07*v), u = normalize(vec2(SI, .035));
  float l = dot(p-h, u), n = dot(p-h, vec2(-u.y, u.x));
  m = mix(e, c, .6)*exp(-abs(n)*(150.+260.*exp(l*4.)))*exp(l*2.6)*step(l, 0.)*.75
      +c*exp(-dot(p-h, p-h)*7000.)*1.8;
`,
  // One star grows bright
  brighten: `
  vec2 q = p-vec2((a-.5)*1.2, .12+.26*b);
  float g = bell(v-.5, .20), k = 60.-34.*g;
  m = c*(exp(-dot(q, q)*5200.)*2.+(exp(-abs(q.x)*420.-abs(q.y)*k*.42)+exp(-abs(q.y)*420.-abs(q.x)*k*.55))*g)
      +e*exp(-length(q)*11.)*.30*g;
`,
  // Stars are joined
  joined: `
  vec2 P[6];
  for (int i = 0; i < 6; i++) {
    float I = float(i);
    P[i] = vec2(SI*(-.40+.155*I)+(a-.5)*.5+.06*(hs(I, 1.)-.5), .10+.10*b+.26*(hs(I, 2.)-.5));
  }
  for (int i = 0; i < 6; i++) {
    float g = sm(.0, .5, v*8.5-float(i)-.6);
    vec2 q = p-P[i];
    m += c*(exp(-dot(q, q)*9000.)*1.6+exp(-length(q)*40.)*.18)*g;
    if (i < 5) m += e*ln(seg(p, P[i], mix(P[i], P[i+1], clamp(v*8.5-float(i)-1., 0., 1.))+1e-4))*.55*g;
  }
`,
  // Two stars meet
  meeting: `
  vec2 o_ = vec2((a-.5)*.9, .08+.22*b);
  float t = pow(max(1.-v/.52, 0.), 1.4);
  vec2 q = p-o_-vec2(.75, .16)*t, w = p-o_+vec2(.80, -.05)*t, k = p-o_;
  float g = sm(.42, .56, v);
  m = c*pt(q)+mix(e, c, .5)*pt(w)*(1.-g)
      +c*g*(exp(-abs(k.x)*300.-abs(k.y)*14.)+exp(-abs(k.y)*300.-abs(k.x)*18.)+exp(-length(k)*13.)*.3);
`,
  // A crescent shows
  crescent: `
  vec2 q = rot(SI*.5)*(p-vec2((a-.5)*1.1, .14+.20*b+.05*v))/.085;
  float k = max(length(q)-1., .97-length(q-vec2(-.42*SI, .14)));
  m = mix(e, c, .75)*(sm(.10, -.12, k)*.75+exp(-max(length(q)-.8, 0.)*1.7)*.10);
`,
  // Northern lights stir
  northern: `
  float x = p.x-(a-.5)*.5, y0 = .04+.055*sin(x*4.3+v*5.)+.028*sin(x*9.-v*7.), u = p.y-y0;
  float s = .35+.65*vn(vec2(x*17.+v*3., v*5.), 0., 3).x, t = .5+.5*vn(vec2(x*3.-v*4., 4.), 0., 3).y;
  m = mix(mix(e, c, .3), b_, sm(.0, .34, u))*exp(-max(u, 0.)*5.2)*sm(-.035, .02, u)*s*t*exp(-x*x*2.2)*.62;
`,
  // Far lightning
  farflash: `
  float g = bell(v-.42, .045)+.55*bell(v-.53, .035)+.75*bell(v-.70, .05);
  vec2 q = p-vec2((a-.5)*1.2, .06+.16*b);
  vec3 w = vn(q*2.1+a*20., 0., 3);
  float n = vn(q*vec2(1.7, 2.6)+w.xy*1.5+b*20., 0., 3).x*.68+vn(q*4.3+w.yz*2.1, 0., 3).y*.32;
  m = mix(e, c, .45)*exp(-dot(q*vec2(.8, 1.6), q*vec2(.8, 1.6))*5.)*(.18+.95*sm(.30, .85, n))*g*.52;
`,
  // A light crosses high up
  traveller: `
  vec2 q = p-vec2(mix(-1., 1., v)*SI, .26+.14*b+.05*v*(1.-v)*4.);
  m = c*(exp(-dot(q, q)*16000.)*1.7+exp(-length(q)*60.)*.16);
`,
  // Star dust drifts over
  stardust: `
  vec2 g = rot(SI*.30)*p;
  float y = g.y-.10-.16*(b-.5)-.05*sin(g.x*4.+v*3.), x = g.x-mix(-.7, .7, v)*SI;
  float w = exp(-y*y*60.)*exp(-x*x*3.4);
  for (int i = 0; i < 2; i++) {
    vec2 q = rot(.6+float(i))*(g+vec2(v*(.10+.07*float(i))*SI, 0))*(27.+15.*float(i));
    vec3 h = h3(ivec3(ivec2(floor(q)), 79+i));
    vec2 k = fract(q)-.2-.6*h.xy;
    m += c*exp(-dot(k, k)*(46.+50.*h.x))*pow(h.z, 7.)*w*1.9;
  }
  m += e*w*.10;
`,

  // Rays and beams
  // Two rays cross
  raystwo: `
  float g = .13*sin(v*4.);
  vec2 k = p-vec2((a-.5)*.7-.62, .62), l = p-vec2((a-.5)*.7+.62, .62);
  vec2 u = normalize(vec2(.62+g, -.80)), w = normalize(vec2(-.62+g, -.80));
  float x = dot(k, vec2(-u.y, u.x)), y = dot(l, vec2(-w.y, w.x));
  m = e*exp(-x*x*420.)*exp(-length(k)*.9)*.42+mix(e, c, .4)*exp(-y*y*420.)*exp(-length(l)*.9)*.42;
`,
  // Rays open like a fan
  fan: `
  float t = atan(d.x, -d.y)-(a-.5)*.7, w = .10+1.25*sm(.05, .8, v);
  float s = pow(.5+.5*cos(t*(17.-7.*v)), 3.);
  m = mix(e, c, .3)*s*sm(w, w*.5, abs(t))*exp(-r*1.55)*sm(.0, .12, r)*.55;
`,
  // One ray turns
  rayturn: `
  float t = atan(d.x, -d.y)-SI*mix(-1.2, 1.2, v);
  t = mod(t+PI, TAU)-PI;
  m = mix(e, c, .3)*(exp(-t*t*190.)*.52+exp(-abs(t)*7.)*.08)*exp(-r*1.15)*sm(.0, .1, r);
`,
  // A shaft comes down
  shaft: `
  float x = p.x-(a-.5)*1.1-.22*SI*(p.y+.4), y = .56-1.15*sm(.0, .5, v);
  float w = .040+.028*(.5-p.y);
  m = mix(e, c, .35)*sm(y-.12, y+.12, p.y)*(exp(-pow(x/w, 2.))*.42+exp(-abs(x)*13.)*.10)
      +c*exp(-pow(x/(w*1.6), 2.))*exp(-abs(p.y+.47)*20.)*sm(.42, .56, v)*.30;
`,
  // Shafts one after another
  shafts: `
  for (int i = 0; i < 6; i++) {
    float I = float(i), x = p.x-SI*(-.66+.265*I)-(hs(I, 1.)-.5)*.10-.24*(p.y+.2);
    float w = .022+.034*hs(I, 2.)+.024*(.5-p.y);
    m += mix(b_, mix(e, c, .4), hs(I, 3.))*exp(-pow(x/w, 2.))*bell(v-.24-.105*I, .10)*sm(-.62, .4, p.y)*.62;
  }
`,
  // The light of a window crosses
  windowlight: `
  vec2 q = p-vec2(mix(-.85, .85, v)*SI, -.06+.12*(b-.5));
  q.x += .42*SI*q.y;
  vec2 k = vec2(abs(q.x)-.076, abs(abs(q.y)-.105)-.0);
  float f = max(abs(k.x)-.066, abs(k.y)-.096), so = .024+.018*v;
  m = mix(e, c, .45)*sm(so, -so, f)*(.30+.16*vn(q*9., 0., 3).x);
`,
  // A door of light opens
  door: `
  float x = abs(p.x-(a-.5)*1.), w = .003+.082*sm(.12, .62, v), y = p.y+.16;
  float f = max(x-w, max(-y, y-.36)), up = sm(-.012, .012, y);
  float fl = max(-y, 0.), sp = exp(-pow(x/(w+.02+fl*.9), 2.))*exp(-fl*6.);
  float gl = exp(-length(max(vec2(x-w, abs(y-.18)-.18), 0.))*13.);
  m = mix(e, c, .7)*sm(.014, -.014, f)*.50+mix(e, c, .3)*gl*.17*up+e*sp*.42*(1.-up);
`,
  // A far beam turns
  lighthouse: `
  vec2 q = p-vec2((a-.5)*1.1, -.17+.08*b);
  float t = v*13.*SI, x = q.x*sign(cos(t)), k = abs(cos(t));
  float w = .006+.13*max(x, 0.)*(1.3-k);
  float be = exp(-pow(q.y/w, 2.))*sm(.0, .02, x)*exp(-x*(1.2+3.2*(1.-k)))*(.25+.75*k);
  m = mix(e, c, .5)*be*.42+c*(exp(-dot(q, q)*9000.)*1.2+exp(-length(q)*16.)*.55*pow(max(sin(t), 0.), 14.));
`,
  // The light flares
  flare: `
  float g = bell(v-.5, .17);
  m = (c*exp(-abs(d.y)*110.)*exp(-abs(d.x)*2.6)*.85+e*exp(-abs(d.y)*22.)*exp(-abs(d.x)*3.6)*.30
      +mix(e, c, .4)*exp(-r*7.)*.45)*g;
`,
  // A band of three colours
  prism: `
  float u = dot(p, normalize(vec2(1., .42*SI)))-mix(-.95, .95, v)*SI-.05*sin(p.y*3.);
  m = (b_*bell(u+.075, .055)+e*bell(u, .050)+c*bell(u-.070, .045)*.8)*.42*(.6+.4*vn(p*2.2, 0., 3).x);
`,
  // A line of light is drawn
  linedrawn: `
  float x = p.x-(a-.5)*.5, y = p.y-(b-.62)*.55, w = .78*sm(.05, .72, v);
  m = mix(e, c, .5)*ln(y)*sm(w+.004, w-.10, abs(x))*.95
      +c*(pt(vec2(x-w, y))+pt(vec2(x+w, y)))*.6*(1.-sm(.6, .75, v));
`,
  // Warmth from below
  beneath: `
  float x = p.x-(a-.5)*.9, n = vn(vec2(p.x*2.4+a*9., p.y*3.-v*2.5), 0., 3).x;
  m = mix(b_, e, .7)*exp(-(p.y+.5)*(4.6-1.8*bell(v-.5, .2)))*(.35+.9*n)*exp(-x*x*1.5)*.58;
`,
  // Light runs round the edge
  frame: `
  vec2 q = .5*vec2(uRes.x/uRes.y, 1.)-abs(p);
  float k = min(q.x, q.y), t = atan(p.y*1.5, p.x)-SI*(v*7.5+a*6.);
  t = mod(t+PI, TAU)-PI;
  float g = exp(-t*t*2.6)+.35*exp(-pow(mod(t+TAU, TAU)-PI, 2.)*2.6);
  m = (c*exp(-k*70.)*.75+e*exp(-k*15.)*.34)*g;
`,

  // Rings and waves
  // Rings follow each other
  ringsthree: `
  float l = length((p-vec2((a-.5)*1.1, -.22+.36*b))*vec2(1., 1.5));
  for (int i = 0; i < 4; i++) {
    float t = v*1.35-.17*float(i);
    m += mix(c, e, float(i)/4.)*exp(-abs(l-t*.75)*75.)*max(1.-t, 0.)*sm(.0, .06, t)*.5;
  }
`,
  // A ring leaves the light
  ringsun: `
  float R = .05+1.05*v, w = .012+.05*v;
  m = mix(c, e, v)*(exp(-pow((r-R)/w, 2.))*.42+exp(-abs(r-R)*14.)*.10)*(1.1-v);
`,
  // Two ripples meet
  ripplesmeet: `
  vec2 k = vec2(1., 1.7);
  float l = length((p-vec2(-.42+.2*a, -.10))*k), n = length((p-vec2(.42-.2*b, -.02))*k), R = v*1.15;
  float x = cos((l-R)*62.)*exp(-pow((l-R+.10)*7., 2.)), y = cos((n-R)*62.)*exp(-pow((n-R+.10)*7., 2.));
  m = mix(e, c, .45)*pow(max(x+y, 0.), 2.)*.30*(1.15-v);
`,
  // A drop falls
  drop: `
  vec2 o_ = vec2((a-.5)*1.1, -.20+.10*b);
  float t = clamp(v/.34, 0., 1.), y = mix(.56, o_.y, t*t);
  vec2 q = p-vec2(o_.x, y);
  m = c*exp(-pow(q.x*230., 2.))*exp(-pow((q.y-.018)*38., 2.))*1.3*(1.-sm(.325, .345, v));
  float l = length((p-o_)*vec2(1., 2.4)), g = max(v-.34, 0.);
  for (int i = 0; i < 3; i++) {
    float R = (g-.05*float(i))*.95;
    m += mix(c, e, .35*float(i))*exp(-abs(l-R)*80.)*step(0., R)*max(1.-R*2.2, 0.)*.55;
  }
  m += c*exp(-l*30.)*bell(v-.36, .035)*.7;
`,
  // First drops of rain
  firstdrops: `
  for (int i = 0; i < 9; i++) {
    float I = float(i), t = (v-.12-.075*I)*2.6, y = -.42+.50*hs(I, 2.);
    if (t < 0. || t > 1.) continue;
    float l = length((p-vec2((hs(I, 1.)-.5)*1.5, y))*vec2(1., 2.3))*(1.5+1.6*(y+.42));
    m += c*(exp(-abs(l-t*.30)*95.)+.5*exp(-abs(l-t*.18)*95.))*(1.-t)*.60;
  }
`,
  // A wave washes in
  washin: `
  float n = vn(vec2(p.x*2.2+a*9., v*2.), 0., 3).x-.5, k = vn(vec2(p.x*9.+a*5., v*3.), 0., 3).y-.5;
  float y = -.58+.46*sin(PI*sm(.05, 1., v))+.10*n+.022*k, u = y-p.y;
  vec3 w = vn(vec2(p.x*5., u*9.)+a*9., 0., 3);
  float fo = 1.-abs(2.*vn(vec2(p.x*7., u*19.)+w.xy*2.2, 0., 3).x-1.);
  m = c*(exp(-abs(u)*70.)*.50+exp(-max(u, 0.)*13.)*sm(.0, .02, u)*.30*pow(fo, 3.5))
      +b_*sm(-.004, .012, u)*exp(-max(u, 0.)*4.)*.16;
`,
  // Waves come from both sides
  bothsides: `
  float x = abs(p.x-(a-.5)*.4)+.035*sin(p.y*6.+v*5.), y = .95-1.0*sm(.0, .62, v);
  float g = sm(.55, .70, v);
  m = e*(exp(-abs(x-y)*48.)*.45+exp(-max(x-y, 0.)*6.)*step(y, x)*.15)*(1.-g)
      +mix(e, c, .5)*exp(-pow(p.x-(a-.5)*.4, 2.)*vec2(26.).x)*exp(-abs(p.y)*1.6)*.36*g*(1.7-1.*v);
`,
  // A wake spreads
  wake: `
  vec2 h = vec2(mix(-.85, .75, v)*SI, -.14+.14*b), q = (p-h)*vec2(-SI, 2.6);
  float x = max(q.x, 0.), w = abs(abs(q.y)-x*.36);
  float s = .55+.45*sin(x*70.+abs(q.y)*42.);
  m = c*exp(-w*(80.-46.*sm(.0, .9, x)))*exp(-x*2.1)*step(0., q.x)*.50
      +e*step(abs(q.y), x*.36)*exp(-x*3.4)*s*.16*step(0., q.x)+c*exp(-dot(q, q)*2600.)*.9;
`,
  // The light beats like a heart
  heartbeat: `
  float g = bell(v-.30, .030)*.7+bell(v-.38, .040)+bell(v-.62, .030)*.7+bell(v-.70, .040);
  float t = v < .5 ? v-.33 : v-.65, R = .06+2.2*max(t, 0.);
  m = mix(e, c, .4)*exp(-r*5.)*g*.50+e*exp(-abs(r-R)*26.)*step(0., t)*exp(-t*13.)*.34;
`,
  // A spiral unwinds
  spiral: `
  vec2 q = p-vec2((a-.5)*.9, (b-.5)*.3);
  float l = length(q), t = atan(q.y, q.x)*SI/TAU, u = fract(log(l+.004)*.62-t+v*1.6);
  float w = min(u, 1.-u)*l*6.;
  m = mix(c, e, sm(.0, .4, l))*(exp(-w*42.)*.42+exp(-w*9.)*.07)*sm(.10+.48*v, .02+.30*v, l)*sm(.0, .02, l);
`,
  // An arc is drawn
  arcdrawn: `
  vec2 q = p-vec2((a-.5)*.7, -.52);
  float R = .62+.12*b, l = length(q), t = atan(q.x*SI, q.y), h = -1.35+2.7*sm(.05, .78, v);
  vec2 k = q-R*vec2(sin(h)*SI, cos(h));
  m = mix(e, c, .4)*ln(l-R)*sm(h, h-.12, t)*exp((t-h)*.55)*1.05+c*pt(k)*.9;
`,
  // A bow in the cloud
  bow: `
  vec2 q = p-vec2((a-.5)*.6, -.66);
  float l = length(q)-.80-.08*b, n = vn(p*2.1+a*9., 0., 3).x;
  m = (b_*bell(l+.055, .034)+e*bell(l, .034)+c*bell(l-.055, .032)*.7)*sm(-.42, .05, p.y)*(.25+.9*n)*.42;
`,
  // A circle is drawn
  circledrawn: `
  vec2 q = p-vec2((a-.5)*.9, (b-.5)*.24);
  float l = length(q), t = fract(atan(q.x, q.y)*SI/TAU), h = sm(.08, .74, v);
  float w = 1.+1.5*sin(t*PI), n = exp(-abs(l-.205)*330./w)*.70+exp(-abs(l-.205)*30.)*.10;
  vec2 k = q-.205*vec2(sin(TAU*h)*SI, cos(TAU*h));
  m = mix(e, c, .5)*n*mix(sm(h, h-.03, t)*sm(.0, .03, t), 1., sm(.97, 1., h))+c*pt(k)*.8*(1.-sm(.70, .80, v));
`,
  // A broad swell passes
  swell: `
  float u = dot(p, normalize(vec2(1.*SI, .55)))-mix(-1.15, 1.15, v)+.07*sin(dot(p, vec2(-1.6, 3.))+a*6.);
  m = mix(b_, e, .6)*(bell(u, .10)*.38+bell(u+.27, .085)*.24+bell(u+.50, .07)*.14)
      +c*exp(-abs(u-.055)*44.)*.13;
`,

  // On the wind
  // Two feathers fall
  feathers: `
  for (int i = 0; i < 2; i++) {
    float I = float(i), t = v-.16*I;
    vec2 q = p-vec2((a-.5)*.9+.34*(I-.5)+.12*sin(t*12.+I*2.), .55-1.15*t);
    m += mix(e, c, 1.-.4*I)*feather_(rot(.7*cos(t*12.+I*2.))*q/(.080-.022*I));
  }
`,
  // A handful of petals
  petals: `
  for (int i = 0; i < 9; i++) {
    float I = float(i), k = hs(I, 1.), t = v*(1.05+.4*k)-.16*hs(I, 2.);
    vec2 q = p-vec2((a-.5)*.9+.7*(hs(I, 3.)-.5)*(.35+v)+.10*sin(t*10.+I), .58-1.12*t);
    m += mix(e, c, k)*petal_(q/(.019+.013*k), t*7.+I, t*12.+I*2.)*.72;
  }
`,
  // Leaves in a gust
  gust: `
  for (int i = 0; i < 9; i++) {
    float I = float(i), k = hs(I, 1.), t = v*1.5-.25-.22*hs(I, 2.);
    vec2 q = p-vec2(SI*mix(-1., 1., t), -.22+.44*hs(I, 3.)+.15*sin(t*7.+k*5.)+.10*t);
    m += mix(e, c, .7*k)*leaf_(q/(.020+.014*k), t*11.*SI+I, t*17.+I*2.)*.62;
  }
`,
  // A seed on the wind
  seed: `
  vec2 q = p-vec2(mix(-.85, .85, v)*SI, -.10+.26*b+.10*sin(v*7.)+.12*v);
  m = mix(e, c, .7)*seed_(rot(.30*sin(v*9.)-.25*SI)*q/.062)*.75;
`,
  // Seeds are blown away
  seeds: `
  for (int i = 0; i < 10; i++) {
    float I = float(i), k = hs(I, 1.), t = max(v-.10-.16*hs(I, 2.), 0.)*(1.1+.5*k);
    vec2 q = p-vec2(SI*(-.72+1.75*t), -.36+.55*t*(.4+hs(I, 3.))+.05*sin(t*11.+I));
    m += mix(e, c, k)*seed_(rot(.35*sin(t*9.+I)-.45*SI)*q/(.026+.016*k))*sm(.0, .08, t)*.62;
  }
`,
  // One large snowflake
  snowflake: `
  vec2 q = rot(v*2.4*SI)*(p-vec2((a-.5)*1.1+.06*sin(v*9.), .56-1.12*v))/.062;
  float t = atan(q.y, q.x), l = length(q);
  t = abs(mod(t+PI/6., PI/3.)-PI/6.);
  vec2 k = l*vec2(cos(t), sin(t));
  float f = min(k.y, seg(k, vec2(.42, 0), vec2(.66, .22)));
  f = max(min(min(f, seg(k, vec2(.68, 0), vec2(.86, .15))), abs(k.x-.20)), k.x-1.);
  m = c*(sm(.055, .0, f)*.62*step(l, 1.02)+exp(-l*2.6)*.16);
`,
  // Bubbles rise together
  bubbles: `
  for (int i = 0; i < 7; i++) {
    float I = float(i), k = hs(I, 1.), t = v*(1.3-.35*k)-.14*hs(I, 2.);
    vec2 q = p-vec2((a-.5)*1.+.42*(hs(I, 3.)-.5)+.022*sin(t*17.+I), -.60+1.22*t);
    m += mix(e, c, .5+.5*k)*bubble_(q/(.014+.028*k))*.9;
  }
`,
  // Lanterns go up
  lanterns: `
  for (int i = 0; i < 8; i++) {
    float I = float(i), k = hs(I, 1.), t = v*(.75+.45*k)-.10*hs(I, 2.);
    vec2 q = p-vec2((I-3.5)*.20+.10*(hs(I, 3.)-.5)+.03*sin(t*7.+I), -.58+1.12*t);
    m += mix(e, c, .4)*lantern_(q/(.010+.014*k))*(.55+.45*k);
  }
`,
  // A ribbon drifts past
  ribbon: `
  float x = (p.x-mix(-.75, .75, v)*SI)*SI, t = v*9.;
  float y = p.y-.10*(b-.5)-.085*sin(x*6.5-t)-.030*sin(x*13.+t*.6);
  float tw = cos(x*5.2+t*.8), w = .004+.034*abs(tw);
  m = mix(e, c, .3+.5*sm(-.4, .8, tw))*(sm(w, w-.012, abs(y))*(.20+.22*abs(tw))+exp(-abs(abs(y)-w)*230.)*.30)
      *sm(.52, .30, abs(x));
`,
  // A thread of gossamer
  gossamer: `
  float x = p.x-(a-.5)*.4, y = p.y-(b-.45)*.4-.10*x*SI-.055*sin(x*3.1+v*6.)-.016*sin(x*9.-v*9.);
  float g = .10+1.5*bell(x-mix(-.8, .8, v)*SI, .13)+.6*bell(x-mix(-.8, .8, v)*SI+.4, .06);
  m = c*(exp(-abs(y)*520.)*.55+exp(-abs(y)*60.)*.06)*g*sm(.86, .60, abs(x));
`,
  // A thread of smoke rises
  incense: `
  float y = p.y+.56, h = 1.05*sm(.0, .55, v), x0 = (a-.5)*1.;
  for (int i = 0; i < 3; i++) {
    float I = float(i);
    float x = p.x-x0-y*y*.20*sin(y*8.-v*13.+I*1.9)-.035*y*sin(y*21.-v*19.+I);
    float w = .0035+.055*y*y;
    m += mix(e, c, .4*I)*exp(-pow(x/w, 2.))*.16/(.6+y*1.1)*sm(h, h-.35, y)*step(0., y);
  }
`,
  // A winged seed spins down
  wingedseed: `
  float t = v*70.;
  vec2 q = (p-vec2((a-.5)*1.1+.05*sin(v*8.), .55-1.12*v))/.056;
  float f = cos(t), x = q.x*sign(f), w = abs(f)+.10;
  float u = clamp(x/w, 0., 1.6);
  float bl = sm(.05, -.06, abs(q.y-.16*u)-.17*sin(PI*min(u/1.6, 1.))-.03)*step(0., x)*sm(1.6, 1.5, x/w);
  m = mix(e, c, .5)*(bl*(.35+.35*abs(f))+exp(-dot(q, q)*30.)*1.2+exp(-length(q)*1.8)*.10);
`,

  // Living things
  // Birds in a line
  birds: `
  vec2 h = vec2(mix(-.95, 1.05, v)*SI, .16+.16*b+.05*v);
  for (int i = 0; i < 9; i++) {
    float I = float(i), k = floor((I+1.)/2.), s = mod(I, 2.) < .5 ? 1. : -1.;
    vec2 q = p-h-vec2(-SI*.078*k, s*.032*k+.004*sin(v*21.+I));
    m += c*bird_(q/.026, sin(v*62.+k*.8))*.58;
  }
`,
  // A flock turns
  flock: `
  vec2 h = vec2((a-.5)*.7+.32*sin(v*5.), .08+.14*b+.10*cos(v*7.));
  for (int i = 0; i < 34; i++) {
    float I = float(i), k = hs(I, 1.), t = v*6.*SI+TAU*hs(I, 2.);
    float R = .05+.17*sqrt(k);
    vec2 o_ = R*vec2(cos(t)*1.5, .62*sin(t+.9*sin(v*8.)))*(1.+.35*sin(v*9.+I*.2));
    vec2 q = (p-h-o_)*vec2(1., 1.9);
    m += mix(e, c, hs(I, 3.))*exp(-dot(q, q)*26000.)*(.45+.55*sin(t+v*11.))*1.2;
  }
  m = max(m, 0.);
`,
  // A dove passes
  dovepasses: `
  vec2 q = (p-vec2(mix(-.95, .95, v)*SI, .02+.24*b+.03*sin(v*11.)))/.085;
  q.x *= SI;
  float f = sin(v*46.), g = f*.55+.25;
  float k = oval(rot(.10)*q, vec2(.52, .135));
  k = min(k, length(q-vec2(.50, .10))-.105);
  k = min(k, max(abs(q.y+.05-.10*q.x)-.05+.16*(q.x+.45), max(q.x+.35, -q.x-.92)));
  vec2 w = q-vec2(.08, .06);
  float u = clamp(w.y/(g*1.30), 0., 1.);
  k = min(k, max(abs(w.x+.30*u*u)-.27*(1.-u*.80), max(-w.y*sign(g), abs(w.y)-abs(g)*1.30)));
  m = c*(sm(.09, -.08, k)*.52+exp(-length(q)*1.7)*.07);
`,
  // A butterfly
  butterfly: `
  vec2 q = p-vec2((a-.5)*.9+.30*sin(v*5.+1.)+.02*sin(v*37.), (b-.55)*.4+.13*sin(v*9.)+.02*sin(v*51.));
  q = rot(.5*sin(v*7.))*q/.040;
  float f = .22+.78*abs(sin(v*44.)), x = abs(q.x)/f;
  float k = min(oval(rot(-.75)*(vec2(x, q.y)-vec2(.52, .42)), vec2(.62, .38)),
      oval(rot(.55)*(vec2(x, q.y)-vec2(.40, -.40)), vec2(.44, .32)));
  m = mix(e, c, .5)*(sm(.08, -.10, k)*(.34+.30*sm(-.05, -.28, k))+sm(.10, .02, abs(q.x))*step(abs(q.y), .5)*.5);
`,
  // A moth circles the light
  moth: `
  float t = v*13.*SI, R = .13+.045*sin(v*19.);
  vec2 q = p-clamp(uSun.xy, vec2(-.65, -.28), vec2(.65, .26))-vec2(cos(t)*R*1.35, sin(t)*R+.02*sin(v*47.));
  float f = .30+.70*abs(sin(v*120.));
  vec2 k = rot(t)*q/.017;
  m = mix(e, c, .7)*(sm(.25, -.25, oval(vec2(abs(k.x)/f-.55, k.y), vec2(.62, .50)))*.75+exp(-length(q)*46.)*.12);
`,
  // A fish glimmers below
  fishbelow: `
  vec2 q = p-vec2(mix(-.95, .95, v)*SI, -.24+.12*b+.035*sin(v*8.));
  q.x *= SI;
  q /= .115;
  q.y -= .10*sin(q.x*2.6-v*46.)*sm(.9, -1., q.x);
  float k = abs(q.y)-.27*sqrt(max(1.-pow((q.x-.10)/.90, 2.), 0.))*sm(-1., .3, q.x);
  k = min(max(k, abs(q.x-.10)-.90), max(abs(q.y)-.10-.42*max(-q.x-.72, 0.), max(q.x+.70, -q.x-1.10)));
  float s = .5+.5*sin(q.x*16.+sin(q.y*13.)*1.4);
  m = mix(e, c, .45)*sm(.10, -.10, k)*(.22+.24*s*sm(-.25, .2, q.y+.1))+e*exp(-length(q)*1.3)*.05;
`,
  // A shoal turns and glitters
  shoal: `
  vec2 h = vec2(mix(-.55, .55, v)*SI, -.14+.10*b+.08*sin(v*6.));
  float t = .55*sin(v*7.);
  for (int i = 0; i < 30; i++) {
    float I = float(i);
    vec2 o_ = vec2((hs(I, 1.)-.5)*.62, (hs(I, 2.)-.5)*.30)*(1.+.25*sin(v*8.+I));
    vec2 q = rot(-t*SI)*(p-h-o_-.012*vec2(sin(v*17.+I), cos(v*13.+I*2.)));
    m += mix(e, c, hs(I, 3.))*exp(-pow(q.x/.017, 2.)-pow(q.y/.0045, 2.))
        *(.14+1.1*pow(max(sin(v*24.+o_.x*9.+I*.35), 0.), 5.));
  }
`,
  // Two swallows
  swallows: `
  for (int i = 0; i < 2; i++) {
    float I = float(i), t = v*7.5+I*.8;
    vec2 o_ = vec2(.56*sin(t*.9+a*6.), .10+.20*sin(t*1.7+b*6.)), n = vec2(.504*cos(t*.9+a*6.), .34*cos(t*1.7+b*6.));
    vec2 q = p-o_;
    n = normalize(n);
    // seen from below, n the way it flies: two swept wings, a slim body, a forked tail
    q = vec2(abs(dot(q, vec2(-n.y, n.x))), dot(q, n))/.045;
    float f = .80+.20*sin(v*50.+I*2.), x = q.x/f, w = clamp(x, 0., 1.);
    float k = max(abs(q.y-.16*sin(w*2.4)+.62*w*w)-.17*pow(1.-w, .7), x-1.);
    k = min(k, oval(q-vec2(0, .02), vec2(.10, .42)));
    k = min(k, max(abs(q.x-.05-.26*max(-q.y-.35, 0.))-.045, max(-q.y-.95, q.y+.2)));
    m += c*sm(.08, -.06, k)*.60;
  }
`,

  // Fire
  // Sparks go up
  sparksup: `
  for (int i = 0; i < 16; i++) {
    float I = float(i), k = hs(I, 1.), t = (v-.05-.5*hs(I, 2.))*(2.+k);
    if (t < 0. || t > 1.) continue;
    vec2 q = p-vec2((a-.5)*1.+(hs(I, 3.)-.5)*.34*(.35+t)+.02*sin(t*19.+I), -.54+(.55+.45*k)*(1.-(1.-t)*(1.-t)));
    m += mix(c, e, t)*(exp(-dot(q, q)*15000.)*2.+exp(-length(q)*60.)*.12)*(1.-t);
  }
`,
  // A ring of sparks
  sparkring: `
  vec2 o_ = vec2((a-.5)*.9, (b-.5)*.3);
  float R = .04+.27*sm(.05, 1., v);
  for (int i = 0; i < 20; i++) {
    float I = float(i), t = TAU*(I/20.+.018*(hs(I, 1.)-.5))+v*4.*SI;
    vec2 q = p-o_-R*(1.+.12*(hs(I, 2.)-.5))*vec2(cos(t), sin(t));
    m += mix(e, c, hs(I, 3.))*(exp(-dot(q, q)*16000.)*1.8+exp(-length(q)*55.)*.10)*(.6+.4*sin(v*40.+I*2.));
  }
`,
  // A flame wakes
  flamewakes: `
  vec2 q = p-vec2((a-.5)*1., -.50);
  float g = sm(.05, .5, v), h = .06+.36*g*(1.+.04*sin(v*80.));
  m = e*flame_(q/h, v*70.)*.42+c*flame_((q-vec2(0, .02*g))/(h*.58), v*70.+1.)*.40+e*exp(-length(q)*3.4)*.18*g;
`,
  // Coals glow and fade
  coals: `
  float x = p.x-(a-.5)*.9, y = p.y+.5, h = .07+.07*vn(vec2(p.x*4., a*9.), 0., 3).x;
  vec3 w = vn(vec2(p.x*8., y*17.)+a*30., 0., 3), k = vn(vec2(p.x*13., y*30.)+w.xy*1.3+b*30., 0., 3);
  float g = .5+.5*sin(w.z*9.+v*15.), n = .3+1.1*vn(vec2(p.x*3.-v*2., v*3.), 0., 3).y;
  m = mix(e, c, g*.55*k.x)*pow(sm(.25, .85, k.x*.6+w.x*.4), 1.5)*(.25+.95*g)*n*sm(h+.05, h-.07, y)*exp(-x*x*2.2)*.80
      +e*exp(-y*7.)*exp(-x*x*2.2)*n*.20;
`,
  // Tongues of fire
  tongues: `
  for (int i = 0; i < 9; i++) {
    float I = float(i), k = hs(I, 1.);
    vec2 q = p-vec2((I-4.)*.165+.07*(hs(I, 2.)-.5), .06+.24*hs(I, 3.)-.0*k);
    float g = win(v, .10+.05*I*(a < .5 ? 1. : .6), .95);
    if (g > 0.) m += mix(e, c, .3+.4*k)*flame_(q/((.055+.035*k)*(.4+.6*g)), v*60.+I*2.)*g*.62;
  }
`,
  // A spark runs along a thread
  sparkruns: `
  float x = p.x*SI, y = p.y-(b-.5)*.4-.06*sin(x*5.+a*6.)-.02*sin(x*13.), h = mix(-.92, .92, v), u = h-x;
  vec2 q = vec2(x-h, p.y-(b-.5)*.4-.06*sin(h*5.+a*6.)-.02*sin(h*13.));
  m = mix(c, e, sm(.0, .3, u))*ln(y)*step(0., u)*exp(-u*4.2)*1.3+c*pt(q)*1.2;
  for (int i = 0; i < 7; i++) {
    float I = float(i), t = fract(v*9.+I/7.);
    vec2 k = q+t*vec2(.05+.03*hs(I, 1.), (hs(I, 2.)-.35)*.11)+vec2(0, .06*t*t);
    m += e*exp(-dot(k, k)*30000.)*(1.-t)*1.5;
  }
`,
  // A fountain of sparks
  fountain: `
  vec2 o_ = vec2((a-.5)*1., -.42);
  for (int i = 0; i < 26; i++) {
    float I = float(i), t = fract(v*5.+hs(I, 1.)), n = floor(v*5.+hs(I, 1.));
    float s = (hs(I, 2.+n)-.5)*.42, u = .78+.34*hs(I, 9.+n);
    vec2 q = p-o_-vec2(s*t, u*t-.98*t*t);
    m += mix(c, e, t)*exp(-dot(q, q)*19000.)*(1.-t*t)*1.5;
  }
  m += e*exp(-length((p-o_)*vec2(1.6, 1.))*8.)*.20;
`,

  // Signs
  // A cross of light
  crosslight: `
  vec2 q = p-vec2((a-.5)*1., -.20+.10*b);
  float k = cross_(q, .40), g = .75+.25*sin(PI*v);
  m = (mix(e, c, .6)*sm(.020, -.020, k)*.26+mix(e, c, .4)*exp(-max(k, 0.)*24.)*.20
      +e*exp(-length(q-vec2(0, .27))*7.)*.14)*g;
`,
  // A fish is drawn
  fishdrawn: `
  vec2 q = (p-vec2((a-.5)*.8, (b-.5)*.3))*vec2(SI, 1.)/.34;
  float x = clamp(q.x, -.605, .76), y = sqrt(.7396-x*x)-.62, f = sqrt(1.-x*x/.7396)*.34;
  float s = -.605+1.365*sm(.08, .42, v), t = -.605+1.365*sm(.40, .74, v);
  float k = length(vec2((q.x-x)*.34, abs(q.y-y)*f)), l = length(vec2((q.x-x)*.34, abs(q.y+y)*f));
  m = mix(e, c, .5)*(ln(k)*sm(s+.002, s-.07, q.x)+ln(l)*sm(t+.002, t-.07, q.x))*sm(.785, .70, q.x)*1.1;
  vec2 h = v < .41 ? vec2(s, sqrt(.7396-s*s)-.62) : vec2(t, .62-sqrt(.7396-t*t));
  m += c*pt((q-h)*.34)*.8*(1.-sm(.72, .78, v));
`,
  // A crown glimmers
  crownglimmer: `
  vec2 q = (p-vec2((a-.5)*.9, (b-.5)*.3))/.20;
  float t = abs(fract(q.x*1.25+.5)*2.-1.), y = -.22+.62*(1.-t)*(1.-.15*abs(q.x));
  float k = min(abs(q.y-y)*.55, abs(q.y+.46)), in_ = sm(1.02, .96, abs(q.x)-.10*q.y);
  k = min(k, abs(abs(q.x)-.97-.10*q.y)+step(.05, q.y)+step(q.y, -.46));
  m = mix(e, c, .4)*(exp(-k*46.)*.34+exp(-k*8.)*.05)*in_;
  for (int i = 0; i < 5; i++) {
    float I = float(i);
    vec2 g = q-vec2((I-2.)*.4, i%2 == 0 ? .42 : -.46);
    if (i%2 == 1) g = q-vec2((I-2.)*.4, -.46);
    float s = bell(v-.28-.10*I, .055);
    m += c*s*(exp(-abs(g.x)*46.-abs(g.y)*7.)+exp(-abs(g.y)*46.-abs(g.x)*7.)+exp(-dot(g, g)*160.))*.9;
  }
`,
  // A star leads the way
  leadingstar: `
  float t = sm(.0, .60, v);
  vec2 h = vec2(SI*mix(-.90, .28, t), .30+.05*b-.05*t), q = p-h;
  float g = sm(.55, .72, v), w = .010+.030*max(-q.y, 0.);
  m = c*(pt(q)+(exp(-abs(q.x)*330.-abs(q.y)*24.)+exp(-abs(q.y)*330.-abs(q.x)*30.))*.7)
      +mix(e, c, .3)*exp(-pow(q.x/w, 2.))*step(q.y, 0.)*exp(q.y*1.5)*g*.34
      +e*exp(-abs(q.y-.02*q.x)*60.)*exp(-max(-q.x*SI, 0.)*5.)*step(q.x*SI, 0.)*(1.-g)*.16;
`,
  // A path lights up
  pathlit: `
  float hz = .04+.08*b, y = max(hz-p.y, 0.), z = .30/max(y, .006);
  float x = p.x-(a-.5)*.7-SI*y*(.9*sin(z*.62+.6)+.25*sin(z*1.7)), w = .23*y+.002;
  float h = mix(.7, 11., sm(.05, .75, v)), n = .45+.9*vn(vec2(x*z*2.4, z*1.6)+a*9., 0., 3).x;
  m = (mix(e, c, .35)*sm(w, w*.35, abs(x))*n*.34+e*exp(-abs(x)/(w*2.))*.09)*sm(.0, .02, y)
      *sm(h, h*.66, z)*(.45+.9*bell(z-h*.75, h*.35));
`,
  // Footsteps appear
  footsteps: `
  for (int i = 0; i < 11; i++) {
    float I = float(i), z = 1.+.36*I, s = mod(I, 2.) < .5 ? 1. : -1.;
    vec2 o_ = vec2((a-.5)*.6+SI*(-.34+.060*I)+s*.048/z*1.3, .13-.60/z);
    vec2 q = (p-o_)*z/vec2(.030, .034);
    q.x -= .30*q.y*SI*.4;
    float k = min(oval(q-vec2(0, .25), vec2(.62, .85)), oval(q-vec2(0, -.95), vec2(.46, .42)));
    float g = sm(.0, .06, v-.06-.058*I)*(1.-.55*sm(.1, .5, v-.06-.058*I));
    m += mix(e, c, .5)*(sm(.18, -.20, k)*.55+exp(-length(q)*1.1)*.10)*g;
  }
`,
  // Rungs of light, going up
  rungs: `
  float x0 = (a-.5)*1., y = p.y+.52, w = .115-.062*y, x = p.x-x0-.05*SI*y;
  float ra = abs(abs(x)-w);
  float h = 1.12*sm(.02, .80, v), k = -log2(1.55-y)*7., f = abs(fract(k)-.5)/7.*(1.55-y)*.69;
  float g = sm(h, h-.03, y)*step(0., y)*(.35+.9*exp(-(h-y)*5.));
  m = (mix(e, c, .4)*(exp(-ra*330.)*.34+exp(-ra*36.)*.05)
      +c*(exp(-f*260.)*.55+exp(-f*36.)*.10)*sm(w+.004, w-.006, abs(x)))*g;
`,
  // A string sounds
  stringsounds: `
  float x = clamp((p.x-(a-.5)*.3)/.72, -1., 1.), y = p.y-(b-.5)*.44-.05*SI*x;
  float t = max(v-.18, 0.), A = .040*exp(-t*3.6)*sm(.0, .012, t);
  float s = cos(PI*x*.5), k = A*(s+.35*sin(PI*x)*cos(t*31.)), u = abs(y);
  float bl = u < abs(k) ? .16+.5*exp(-(abs(k)-u)*170.) : 0.;
  m = mix(e, c, .5)*(exp(-abs(u-abs(k))*420.)*.55+bl+exp(-u*22.)*.10)*sm(1., .86, abs(x))
      +c*exp(-length(vec2(p.x-(a-.5)*.3-.20*SI, y))*26.)*bell(v-.19, .03)*.7;
`,
};
