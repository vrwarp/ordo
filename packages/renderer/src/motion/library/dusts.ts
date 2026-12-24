import type { DustOption } from '../dusts.ts';

/** The rest of the particles, their specks and the passing moments (dusts.ts), by the catalogue's families. */
export const MORE_DUSTS: Record<string, DustOption> = {
  // ---- Rising

  // Lanterns going up
  lanterns: {
    speck: 'lantern',
    drift: 'up',
    scales: [7, 4.6, 3.2, 2.1],
    radius: [0.08, 0.12],
    near: 0,
    sway: 0.08,
  },
  // Puffs of incense
  puffs: {
    speck: 'puff',
    drift: 'up',
    scales: [5, 3.6, 2.6, 1.9],
    radius: [0.26, 0.36],
    near: 0.5,
    sway: 0.1,
  },
  // Threads of smoke
  threads: {
    speck: 'thread',
    drift: 'up',
    scales: [6, 4.4, 3.2, 2.2],
    radius: [0.26, 0.36],
    near: 0.5,
    sway: 0.06,
    density: 0.5,
  },
  // Pearls
  pearls: {
    speck: 'pearl',
    drift: 'up',
    scales: [9, 6.5, 4.5, 3],
    radius: [0.1, 0.2],
    near: 0.3,
    sway: 0.1,
    density: 0.6,
  },
  // Small flames lifting
  candlelift: {
    speck: 'flame',
    drift: 'up',
    scales: [9, 6.4, 4.6, 3],
    radius: [0.12, 0.19],
    near: 0.3,
    twinkle: 9,
    sway: 0.1,
    density: 0.6,
  },

  // ---- Falling

  // Falling ash
  ash: {
    speck: 'flake',
    drift: 'down',
    scales: [14, 9, 6, 3.4],
    radius: [0.05, 0.11],
    near: 0.3,
    sway: 0.2,
    spin: 3,
  },
  // Gold leaf
  gold: {
    speck: 'foil',
    drift: 'down',
    scales: [13, 8.5, 5.6, 3.4],
    radius: [0.09, 0.17],
    near: 0.5,
    twinkle: 9,
    sway: 0.14,
    spin: 5,
  },
  // Feathers
  feathers: {
    speck: 'feather',
    drift: 'down',
    scales: [6, 4.2, 3, 2],
    radius: [0.17, 0.25],
    near: 0.4,
    sway: 0.18,
    spin: 1,
  },
  // Snow crystals
  crystals: {
    speck: 'crystal',
    drift: 'down',
    scales: [8, 5.6, 4, 2.6],
    radius: [0.15, 0.26],
    near: 0.2,
    sway: 0.14,
    spin: 2,
    density: 0.42,
  },
  // Snow on the wind
  snowdrift: {
    speck: 'gauss',
    drift: 'down',
    scales: [21, 14, 8.5, 4.4],
    radius: [0.05, 0.12],
    near: 0,
    sway: 0.12,
    speed: 2.6,
    tilt: 0.85,
  },
  // Blossom
  blossoms: {
    speck: 'blossom',
    drift: 'down',
    scales: [9, 6, 4.2, 2.7],
    radius: [0.12, 0.2],
    near: 0.3,
    sway: 0.2,
    spin: 3,
    density: 0.6,
  },
  // Autumn leaves
  maples: {
    speck: 'maple',
    drift: 'down',
    scales: [7, 5, 3.6, 2.4],
    radius: [0.15, 0.23],
    near: 0.3,
    sway: 0.22,
    spin: 2,
    density: 0.55,
  },
  // Fan-shaped leaves
  fans: {
    speck: 'fanleaf',
    drift: 'down',
    scales: [8, 5.6, 4, 2.6],
    radius: [0.13, 0.2],
    near: 0.3,
    sway: 0.2,
    spin: 2,
    density: 0.6,
  },
  // Slivers of glass
  shards: {
    speck: 'shard',
    drift: 'down',
    scales: [11, 7.6, 5.2, 3.2],
    radius: [0.1, 0.19],
    near: 0.2,
    sway: 0.08,
    spin: 3,
  },
  // Strips of paper
  paper: {
    speck: 'paper',
    drift: 'down',
    scales: [11, 7.5, 5.2, 3.2],
    radius: [0.11, 0.18],
    near: 0.2,
    sway: 0.16,
    spin: 4,
  },
  // Ribbons
  ribbons: {
    speck: 'ribbon',
    drift: 'down',
    scales: [6, 4.4, 3.2, 2.2],
    radius: [0.2, 0.32],
    near: 0.2,
    sway: 0.14,
    density: 0.42,
  },
  // Large drops
  drops: {
    speck: 'drop',
    drift: 'down',
    scales: [10, 7, 5, 3.2],
    radius: [0.1, 0.17],
    near: 0.2,
    sway: 0,
    speed: 2.6,
  },
  // Slanting rain
  slantrain: {
    speck: 'streak',
    drift: 'down',
    scales: [19, 13, 9, 5.4],
    radius: [0.05, 0.09],
    near: 0.2,
    sway: 0,
    speed: 8,
    tilt: 0.42,
  },
  // Grains of wheat
  grains: {
    speck: 'grain',
    drift: 'down',
    scales: [13, 9, 6.2, 3.8],
    radius: [0.09, 0.16],
    near: 0.3,
    sway: 0.1,
    spin: 3,
  },

  // ---- Passing across

  // Lines of wind
  wind: {
    speck: 'wisp',
    drift: 'across',
    scales: [7, 5, 3.4, 2.2],
    radius: [0.1, 0.16],
    near: 0.2,
    sway: 0.08,
    speed: 2.4,
  },
  // Birds passing
  birds: {
    speck: 'birdy',
    drift: 'across',
    scales: [9, 6.4, 4.6, 3],
    radius: [0.13, 0.22],
    near: 0.2,
    sway: 0.12,
    speed: 1.5,
    density: 0.45,
  },
  // Butterflies
  butterflies: {
    speck: 'flutter',
    drift: 'across',
    scales: [8, 5.6, 4, 2.7],
    radius: [0.13, 0.22],
    near: 0.3,
    sway: 0.26,
    density: 0.3,
    tilt: 0.2,
  },
  // Small fish
  fish: {
    speck: 'fish',
    drift: 'across',
    scales: [8, 5.6, 4, 2.7],
    radius: [0.14, 0.24],
    near: 0.2,
    sway: 0.1,
    speed: 1.4,
    density: 0.5,
  },
  // Dandelion clocks
  clocks: {
    speck: 'clock',
    drift: 'across',
    scales: [7, 5, 3.6, 2.4],
    radius: [0.15, 0.25],
    near: 0.3,
    sway: 0.14,
    density: 0.42,
    tilt: 0.3,
  },
  // Lights on water
  boats: {
    speck: 'boat',
    drift: 'across',
    scales: [8, 6, 4.4, 3.2],
    radius: [0.18, 0.26],
    near: 0,
    sway: 0.05,
    speed: 0.6,
    density: 0.75,
    low: true,
  },
  // Scraps of mist
  mist: {
    speck: 'puff',
    drift: 'across',
    scales: [4, 3, 2.2, 1.6],
    radius: [0.28, 0.36],
    near: 0.3,
    sway: 0.05,
    speed: 0.6,
  },

  // ---- Turning round

  // Stars turning
  starturn: {
    speck: 'star',
    drift: 'turn',
    scales: [30, 20, 12, 6.5],
    radius: [0.035, 0.1],
    near: 0,
    twinkle: 4,
  },
  // Gold dust turning
  goldturn: {
    speck: 'gauss',
    drift: 'turn',
    scales: [27, 18, 11, 6],
    radius: [0.06, 0.13],
    near: 0.6,
    sway: 0.1,
  },
  // Sparks circling
  emberturn: {
    speck: 'ember',
    drift: 'turn',
    scales: [14, 10, 7, 4.4],
    radius: [0.04, 0.08],
    near: 0.5,
    twinkle: 17,
    sway: 0.14,
  },
  // Leaves in a whirl
  leafturn: {
    speck: 'leaf',
    drift: 'turn',
    scales: [9, 6.4, 4.6, 3],
    radius: [0.12, 0.19],
    near: 0.3,
    sway: 0.16,
    spin: 2,
    density: 0.7,
  },

  // ---- Out from the light, or into it

  // Stars coming toward you
  starsout: {
    speck: 'star',
    drift: 'out',
    scales: [17, 12, 8.5, 6],
    radius: [0.045, 0.12],
    near: 0,
    twinkle: 3,
  },
  // Motes streaming from the light
  motesout: {
    speck: 'gauss',
    drift: 'out',
    scales: [12, 9, 6.4, 4.4],
    radius: [0.06, 0.14],
    near: 0.3,
    sway: 0.08,
  },
  // Petals opening outward
  petalsout: {
    speck: 'petal',
    drift: 'out',
    scales: [6.4, 5, 3.8, 2.8],
    radius: [0.13, 0.21],
    near: 0.2,
    sway: 0.1,
    spin: 2,
    density: 0.6,
  },
  // Gathered into the light
  gathered: {
    speck: 'gauss',
    drift: 'in',
    scales: [14, 10, 7, 4.8],
    radius: [0.05, 0.12],
    near: 0.4,
    sway: 0.08,
  },

  // ---- Staying where they are

  // Six-sided bokeh
  hex: {
    speck: 'hex',
    drift: 'still',
    scales: [6, 4, 2.7, 1.7],
    radius: [0.17, 0.28],
    near: 0.3,
    twinkle: 3,
  },
  // Glints
  glints: {
    speck: 'glint',
    drift: 'still',
    scales: [14, 9, 6, 3.6],
    radius: [0.14, 0.26],
    near: 0.4,
    twinkle: 13,
  },
  // Fireflies
  fireflies: {
    speck: 'gauss',
    drift: 'still',
    scales: [8, 5.4, 3.6, 2.3],
    radius: [0.05, 0.09],
    near: 0,
    twinkle: 19,
    sway: 0.3,
    blink: true,
  },
  // Small crosses
  crosses: {
    speck: 'plus',
    drift: 'still',
    scales: [11, 7.6, 5.4, 3.6],
    radius: [0.13, 0.22],
    near: 0.3,
    twinkle: 7,
    density: 0.4,
  },
  // Diamonds
  diamonds: {
    speck: 'diamond',
    drift: 'still',
    scales: [11, 7.6, 5.4, 3.6],
    radius: [0.12, 0.21],
    near: 0.3,
    twinkle: 9,
    density: 0.6,
  },
  // Small moons
  moons: {
    speck: 'moon',
    drift: 'still',
    scales: [9, 6.4, 4.6, 3.2],
    radius: [0.12, 0.21],
    near: 0.2,
    twinkle: 5,
    density: 0.42,
  },
  // Needles of frost
  needles: { speck: 'needle', drift: 'still', scales: [15, 10, 7, 4.4], radius: [0.16, 0.3], near: 0.3 },
  // Soft rings
  halos: {
    speck: 'halo',
    drift: 'still',
    scales: [5, 3.6, 2.6, 1.8],
    radius: [0.18, 0.32],
    near: 0.3,
    twinkle: 3,
    density: 0.5,
  },
};

export const MORE_SPECKS: Record<string, string> = {
  lantern: `
  vec2 q_ = v/rad;
  float w = .62+.16*q_.y;
  float bd = max(abs(q_.x)-w, abs(q_.y)-.95);
  m = sm(.10, -.05, bd)*(.35+.65*sm(.9, -1., q_.y))*.9+exp(-d*1.5)*.13;
  m *= k == 3 ? .6 : 1.;
`,
  puff: `
  vec2 u_ = v/rad+g.xy*9.;
  vec2 w_ = vn(u_*.9, P6, 7).xy-.5;
  float n_ = vn(rot(.5)*u_*1.1+w_*1.6, P5, 9).x*.65+vn(u_*2.3-w_, P5, 11).y*.35;
  m = exp(-d*d*2.6)*(.12+n_*n_*1.3)*(k == 0 ? .32 : k == 1 ? .28 : .20);
`,
  thread: `
  v /= rad;
  float x_ = v.x-.42*sin(v.y*3.2+TAU*(g.x+P6*2.))*(.35+.65*abs(v.y));
  m = exp(-pow(x_*10., 2.))*pow(max(1.-v.y*v.y, 0.), 1.5)*(k == 3 ? .38 : .80);
`,
  pearl: `
  m = (sm(1., .88, d)*(.07+.20*sm(.55, 1., d))+exp(-pow(length(v/rad-vec2(-.32, .36))*3.4, 2.))*.85)
      *(k == 3 ? .4 : 1.);
`,
  foil: `
  v = rot(TAU*(g.x+P6*SPIN))*v;
  float fl = S(P5*SPIN*2.+g.y);
  v.y /= .18+.82*abs(fl);
  m = sm(.06, -.04, (max(abs(v.x)+.2*v.y, abs(v.y)-.15*v.x)-rad*.62)/rad)*(.16+1.5*pow(max(fl, 0.), 5.));
  m *= k == 3 ? .5 : 1.;
`,
  feather: `
  v = rot(.5*S(P5+g.x)+1.2*(g.y-.5))*v;
  v.y += .9*v.x*v.x/rad*.35;
  vec2 q_ = v/rad;
  float w = .26*sqrt(max(1.-q_.x*q_.x, 0.))*(1.-.35*q_.x);
  float e_ = abs(q_.y)-w;
  m = sm(.03, -.05, e_)*step(abs(q_.x), 1.)*(.42+.35*abs(sin(q_.x*16.-abs(q_.y)*26.)))
      +exp(-abs(q_.y)*60.)*step(abs(q_.x), 1.1)*.4;
  m *= k == 3 ? .38 : .7;
`,
  crystal: `
  v = rot(TAU*(g.x+P6*SPIN))*v;
  vec2 w_ = fold(v/rad, 6.);
  w_.y = abs(w_.y);
  float e_ = min(w_.y, min(seg(w_, vec2(.42, 0), vec2(.66, .28)), seg(w_, vec2(.68, 0), vec2(.84, .17))));
  m = (sm(.13, .03, e_)*.62+exp(-d*d*9.)*.3)*sm(1., .88, w_.x)*(k == 3 ? .55 : 1.);
`,
  blossom: `
  v = rot(TAU*(g.x+P6*SPIN))*v;
  float fl = .45+.55*abs(S(P5*SPIN+g.y));
  v.y /= fl;
  float R_ = length(v)/rad/(.60+.40*sqrt(abs(cos(atan(v.y, v.x)*2.5))));
  m = sm(1., .86, R_)*(.35+.65*sm(.08, .6, R_))*(k == 3 ? .38 : .68);
`,
  maple: `
  v = rot(TAU*(g.x+P6*SPIN))*v;
  float fl = .35+.65*abs(S(P5*SPIN+g.y));
  v.y /= fl;
  float a_ = atan(v.x, v.y);
  float R_ = length(v)/rad/((.36+.64*pow(abs(cos(a_*2.5)), 1.4))*(1.-.35*sm(2., 3.14, abs(a_))));
  m = sm(1., .80, R_)*(.55+.45*sm(.0, .06, abs(v.x)/rad))*(k == 3 ? .38 : .66);
`,
  fanleaf: `
  v = rot(TAU*(g.x+P6*SPIN))*v;
  float fl = .35+.65*abs(S(P5*SPIN+g.y));
  v.y /= fl;
  v.y += rad*.45;
  float a_ = atan(v.x, v.y), R_ = length(v)/rad;
  m = (sm(1.02, .90, abs(a_))*sm(1.35, 1.25, R_/(1.-.20*sm(.10, .0, abs(a_))))*(.50
      +.50*pow(.5+.5*cos(a_*24.), 2.))*.70+exp(-pow(v.x/rad*22., 2.))*step(-.5*rad, v.y)*step(v.y, 0.)*.4)
      *(k == 3 ? .4 : .9);
`,
  shard: `
  v = rot(TAU*(g.x+P6*SPIN))*v/rad;
  float e_ = max(max(dot(v, vec2(.86, .50)), dot(v, vec2(-.75, .45+.4*g.z))), -v.y*.9)-.42;
  m = sm(.05, -.05, e_)*(.12+1.05*pow(abs(S(P5*SPIN+g.y+.12*v.x)), 4.))*(k == 3 ? .4 : .9);
`,
  paper: `
  v = rot(TAU*(g.x+P6*SPIN))*v/rad;
  float fl = abs(S(P5*SPIN+g.y));
  v.y /= .14+.86*fl;
  m = sm(.04, -.08, box(v, vec2(.80, .34)))*(.18+.60*fl)*(k == 3 ? .4 : 1.);
`,
  ribbon: `
  v = rot(.7*(g.x-.5))*v/rad;
  float t_ = v.y*3.6+TAU*(g.y+P6*3.);
  float x_ = v.x-.40*sin(t_), w_ = .16*abs(cos(t_))+.035;
  m = sm(w_+.07, w_-.03, abs(x_))*sm(1., .8, abs(v.y))*(.25+.55*w_/.19)*(k == 3 ? .4 : .95);
`,
  drop: `
  v /= rad;
  float w_ = v.y > -.42 ? .40*pow(max((1.-v.y)/1.42, 0.), 1.7) :
      .40*sqrt(max(1.-pow((v.y+.42)/.52, 2.), 0.));
  m = sm(.06, -.05, abs(v.x)-w_)*step(abs(v.y), 1.)*(.22+.60*sm(.25, -.35, v.x+v.y+.45))*(k == 3 ? .4 :
      1.);
`,
  grain: `
  v = rot(TAU*(g.x+P6*SPIN))*v/rad;
  float e_ = ell(v, vec2(.42, .96));
  m = sm(.05, -.12, e_)*(.40+.60*sm(.02, .16, abs(v.x)))*(k == 3 ? .42 : .80);
`,
  wisp: `
  v.y += .05*sin(v.x*7.+TAU*g.x);
  m = exp(-pow(v.y/(rad*.07), 2.))*pow(max(1.-pow(v.x/.40, 2.), 0.), 2.)*(k == 3 ? .35 : .6);
`,
  birdy: `
  v /= rad;
  float x_ = abs(v.x);
  float y_ = v.y-(.34+.22*S(P5*29.+g.x))*sin(min(x_, 1.)*2.4)+.10;
  m = sm(.17, .05, abs(y_)+.11*x_)*step(x_, 1.)*(k == 3 ? .45 : .75);
`,
  flutter: `
  v = rot(.9*(g.x-.5)+.3*S(P5*3.+g.z))*v/rad;
  v.x = abs(v.x)/(.35+.65*abs(S(P6*13.+g.y)));
  float e_ = min(ell(rot(-.7)*(v-vec2(.42, .32)), vec2(.50, .32)),
      ell(rot(.6)*(v-vec2(.32, -.32)), vec2(.34, .24)));
  m = sm(.05, -.06, e_)*(.45+.55*sm(-.02, -.14, e_))*(k == 3 ? .4 : .70);
`,
  fish: `
  v /= rad;
  v.y += .09*sin(v.x*3.+TAU*(P5*21.+g.x))*(1.-v.x);
  float e_ = min(ell(v-vec2(.12, 0), vec2(.68, .27)), max(abs(v.y)-.62*abs(v.x+.50)-.03, abs(v.x+.76)
      -.22));
  m = sm(.05, -.08, e_)*(.40+.5*sm(-.3, .25, v.y))*(k == 3 ? .4 : .80);
`,
  clock: `
  float a_ = atan(v.y, v.x);
  m = (pow(.5+.5*cos(a_*15.), 4.)*sm(.1, .9, d)*sm(1., .92, d)*.40+exp(-d*d*50.)*.75
      +exp(-pow((d-.88)*13., 2.))*pow(.5+.5*cos(a_*15.), 2.)*.45)*(k == 3 ? .5 : .9);
`,
  boat: `
  v /= rad;
  float x_ = v.x+.05*max(v.y, 0.)*S(P5*13.+g.x);
  m = exp(-pow(x_*8.5, 2.)-pow((v.y-.22)*4.2, 2.))*1.5+exp(-dot(v, v)*3.)*.20
      +sm(.05, -.03, max(abs(v.y+.16)-.09, abs(v.x)-.30+.7*max(-v.y-.08, 0.)))*.24
      +exp(-pow(v.x*7., 2.))*exp(-pow((v.y+.62)*4., 2.))*.42*(.5+.5*sin(v.y*34.+TAU*P5*7.));
  m *= k == 3 ? .8 : 1.;
`,
  hex: `
  vec2 h_ = abs(v)/rad;
  float e_ = max(h_.x*.866+h_.y*.5, h_.y);
  m = sm(.90, .84, e_)*(.32+.40*sm(.45, .88, e_))*(k == 0 ? .9 : k == 1 ? .7 : k == 2 ? .45 : .22);
`,
  glint: `
  float q_ = abs(v.x*v.y)/(rad*rad);
  m = exp(-q_*150.)*exp(-d*d*4.5)*1.5;
  m *= k == 3 ? .7 : 1.;
`,
  plus: `
  v /= rad;
  float e_ = min(max(abs(v.x)-.10, abs(v.y)-.95), max(abs(v.y-.28)-.10, abs(v.x)-.60));
  m = sm(.12, -.03, e_)*.70+exp(-d*2.6)*.10;
  m *= k == 3 ? .6 : 1.;
`,
  diamond: `
  float e_ = abs(v.x)/rad*1.45+abs(v.y)/rad;
  m = sm(1., .88, e_)*(.16+.60*sm(-.2, .2, (v.x*.8+v.y)/rad))*(k == 3 ? .4 : .95);
`,
  moon: `
  v = rot(.5)*v/rad;
  m = (sm(1., .90, d)*sm(.76, .90, length(v-vec2(.40, .16)))*.85+exp(-d*2.)*.05)*(k == 3 ? .5 : 1.);
`,
  needle: `
  v = rot(TAU*g.x)*v/rad;
  m = (exp(-pow(v.x*17., 2.))*sm(1., .1, abs(v.y))+exp(-pow(v.y*20., 2.))*sm(.4, .0, abs(v.x))*.5)*pow(.5
      +.5*S(P5*(5.+floor(g.z*9.))+g.y), 3.)*(k == 3 ? .7 : 1.3);
`,
  halo: `
  m = (exp(-pow((d-.80)*8., 2.))*.42+sm(1., .6, d)*.05)*(k == 0 ? .9 : k == 1 ? .7 : k == 2 ? .5 : .3);
`,
};

export const MORE_GRACES: Record<string, string> = {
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
  q = rot(.7*cos(v*13.))*q/.075;
  q.y += .3*q.x*q.x;
  float w = .26*sqrt(max(1.-q.x*q.x, 0.));
  m = c*(sm(.04, -.05, abs(q.y)-w)*step(abs(q.x), 1.)*(.35+.25*abs(sin(q.x*14.-abs(q.y)*22.)))
      +exp(-abs(q.y)*50.)*step(abs(q.x), 1.1)*.4);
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
  m = vec3(0);
  for (int i = 0; i < 9; i++) {
    float I = float(i)*.698+a*6.;
    vec2 q = p-o_-vec2(cos(I), sin(I)-.6*v)*v*(.10+.08*fract(float(i)*.37));
    m += c*exp(-dot(q, q)*14000.)*(1.-v)*2.;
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
  vec2 q = p*26.;
  vec3 h = h3(ivec3(ivec2(floor(q)), 77));
  vec2 k = fract(q)-.2-.6*h.xy;
  vec2 o_ = vec2((a-.5)*1.2, (b-.4)*.6);
  m = c*exp(-dot(k, k)*60.)*step(.6, h.z)*exp(-pow((length(p-o_)-v*.6)*7., 2.))*1.6;
`,
};
