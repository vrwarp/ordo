import { MORE_DUSTS, MORE_GRACES, MORE_SPECKS } from './library/dusts.ts';

/**
 * The drifting specks: four sheets of cells at different depths, near ones large and few. Every cell holds one
 * speck, so a sheet that moves by whole cells in a period closes on itself.
 */
export type DustOption = {
  speck: string;
  /** 'turn' goes round the middle; 'out' and 'in' stream from the light and into it. */
  drift: 'still' | 'up' | 'down' | 'across' | 'turn' | 'out' | 'in';
  /** Cells across the picture's height, far sheet first. */
  scales: readonly [number, number, number, number];
  /** The smallest and the largest speck, in cells. */
  radius: readonly [number, number];
  /** 0: the same everywhere; 1: only near the light. */
  near: number;
  twinkle?: number;
  sway?: number;
  spin?: number;
  speed?: number;
  /** How many of the cells hold a speck, 1 the usual number. */
  density?: number;
  /** The way they fall leans by this angle. */
  tilt?: number;
  /** Off most of the time, like a firefly. */
  blink?: true;
  /** In the lower part of the picture only. */
  low?: true;
};

export const DUSTS: Record<string, DustOption> = {
  ...MORE_DUSTS,
  // Stars
  stars: {
    speck: 'star',
    drift: 'still',
    scales: [34, 22, 13, 6.5],
    radius: [0.035, 0.1],
    near: 0,
    twinkle: 5,
  },
  // Crowded sky
  galaxy: {
    speck: 'star',
    drift: 'still',
    scales: [52, 38, 24, 12],
    radius: [0.05, 0.13],
    near: 0,
    twinkle: 4,
  },
  // Dust
  dust: { speck: 'disc', drift: 'up', scales: [15, 9, 5, 2.3], radius: [0.05, 0.15], near: 1 },
  // Embers
  embers: {
    speck: 'ember',
    drift: 'up',
    scales: [17, 11, 7, 4],
    radius: [0.03, 0.075],
    near: 0.8,
    twinkle: 23,
    sway: 0.16,
    speed: 2,
  },
  // Sparks
  sparks: {
    speck: 'streak',
    drift: 'up',
    scales: [13, 9, 6, 4],
    radius: [0.05, 0.09],
    near: 0.4,
    twinkle: 31,
    sway: 0.05,
    speed: 5,
  },
  // Snow
  snow: {
    speck: 'gauss',
    drift: 'down',
    scales: [17, 11, 6.5, 3],
    radius: [0.05, 0.12],
    near: 0,
    sway: 0.18,
    speed: 1.6,
  },
  // Rain of light
  rain: {
    speck: 'streak',
    drift: 'down',
    scales: [15, 10, 7, 4.4],
    radius: [0.07, 0.12],
    near: 0.2,
    sway: 0,
    speed: 9,
  },
  // Petals
  petals: {
    speck: 'petal',
    drift: 'down',
    scales: [9, 6, 4.2, 2.6],
    radius: [0.1, 0.17],
    near: 0.3,
    sway: 0.2,
    spin: 4,
  },
  // Leaves
  leaves: {
    speck: 'leaf',
    drift: 'down',
    scales: [8, 5.5, 3.8, 2.4],
    radius: [0.12, 0.19],
    near: 0.3,
    sway: 0.22,
    spin: 3,
  },
  // Seeds on the wind
  seeds: {
    speck: 'seed',
    drift: 'across',
    scales: [8, 5.4, 3.7, 2.4],
    radius: [0.14, 0.22],
    near: 0.3,
    sway: 0.12,
    spin: 1,
  },
  // Pollen
  pollen: {
    speck: 'gauss',
    drift: 'across',
    scales: [24, 15, 9, 4.6],
    radius: [0.05, 0.11],
    near: 0.7,
    sway: 0.14,
  },
  // Lamps out of focus
  lamps: {
    speck: 'bokeh',
    drift: 'still',
    scales: [6, 4, 2.7, 1.7],
    radius: [0.16, 0.27],
    near: 0.3,
    twinkle: 3,
  },
  // Bubbles
  bubbles: {
    speck: 'ring',
    drift: 'up',
    scales: [12, 8, 5, 2.8],
    radius: [0.1, 0.18],
    near: 0.3,
    sway: 0.12,
    speed: 1.4,
  },
  // Manna
  manna: {
    speck: 'flake',
    drift: 'down',
    scales: [26, 17, 11, 6],
    radius: [0.08, 0.15],
    near: 0.3,
    sway: 0.1,
    spin: 1,
  },
  // Tongues of fire
  flames: {
    speck: 'flame',
    drift: 'still',
    scales: [7, 4.8, 3.4, 2.3],
    radius: [0.15, 0.23],
    near: 0.2,
    twinkle: 17,
  },
};

/** One speck: `d` is the distance from its middle in radii, `v` the way, `m` the answer. */
export const SPECKS: Record<string, string> = {
  ...MORE_SPECKS,
  star: `
  m = (exp(-d*d*2.6)+.10*exp(-d*1.1)*sm(.9, .0, length(f-ctr)*2.))*(.10+1.6*pow(g.z, 4.))*(k == 0 ? .75 :
      k == 1 ? 1. : k == 2 ? 1.6 : 2.2);
`,
  disc: `
  float so = k < 2 ? .85 : .55;
  m = sm(1., 1.-so, d)*(k == 0 ? .75 : k == 1 ? .85 : k == 2 ? .42 : .10);
`,
  ember: `
  m = (exp(-d*d*3.)*1.9+exp(-d*1.4)*.16*sm(.5, .1, length(v)))*(k == 3 ? .7 : 1.);
`,
  streak: `
  v.x += v.y*.05;
  m = exp(-pow(v.x/(rad*.16), 2.))*exp(-pow(v.y/(rad*2.4), 2.))*(k == 3 ? .55 : 1.);
`,
  gauss: `
  m = exp(-d*d*2.2)*(k == 3 ? .45 : k == 2 ? .8 : 1.1);
`,
  petal: `
  v = rot(TAU*(g.x+P6*SPIN))*v;
  float fl = .35+.65*abs(S(P5*SPIN+g.y));
  v.y /= fl;
  float w = sqrt(max(1.-pow(v.x/rad, 2.), 0.))*(.62+.34*v.x/rad);
  m = sm(1., .72, abs(v.y)/(rad*w+1e-4))*step(abs(v.x), rad)*(.45+.55*fl)*(k == 3 ? .38 : .72);
`,
  leaf: `
  v = rot(TAU*(g.x+P6*SPIN))*v;
  float fl = .30+.70*abs(S(P5*SPIN+g.y));
  v.y /= fl;
  float e_ = max(length(v-vec2(0, rad*.62))-rad*1.18, length(v+vec2(0, rad*.62))-rad*1.18)/rad;
  m = sm(.03, -.10, e_)*(.55+.45*sm(.02, .10, abs(v.y)/rad))*(k == 3 ? .36 : .66);
`,
  seed: `
  v = rot(.35+.4*S(P6+g.x))*v;
  float a_ = atan(v.x, v.y), R_ = length(v);
  float fan = step(abs(a_), 1.25)*sm(rad, rad*.9, R_)*pow(.5+.5*cos(a_*13.), 5.)*(.35+.65*R_/rad);
  m = fan*.42+exp(-pow(length(v+vec2(0, rad*.55))/(rad*.10), 2.))*.9
      +exp(-abs(v.x)/(rad*.03))*step(-rad*.55, v.y)*step(v.y, 0.)*.5;
  m *= k == 3 ? .55 : .95;
`,
  bokeh: `
  m = sm(1., .93, d)*(.32+.40*sm(.5, 1., d))*(k == 0 ? .9 : k == 1 ? .7 : k == 2 ? .45 : .22);
`,
  ring: `
  m = (exp(-pow((d-.82)*9., 2.))*.65+.07*sm(1., .8, d)
      +.9*exp(-pow(length(v-rad*vec2(-.35, .40))/(rad*.13), 2.)))*(k == 3 ? .4 : .85);
`,
  flake: `
  v = rot(TAU*(g.x+P6*SPIN))*v;
  m = sm(1., .55, length(v*vec2(1., 1.4+g.y))/rad*(1.+.22*sin(atan(v.y, v.x)*5.+g.z*9.)))*(k == 3 ? .32 :
      .62);
`,
  flame: `
  vec2 q_ = v/rad;
  q_.x += .16*sin(q_.y*4.+TAU*(P5*31.+g.x))*sm(-.4, 1., q_.y);
  float w = q_.y < -.35 ? .46*sqrt(max(1.-pow((q_.y+.35)/.55, 2.), 0.)) :
      .46*pow(max(1.-(q_.y+.35)/1.55, 0.), 1.2);
  float e_ = abs(q_.x)-w;
  m = (sm(.05, -.30, e_)*.95+exp(-d*1.6)*.10)*(k == 3 ? .55 : 1.);
`,
};

/** A rare small thing that passes once: `v` is how far it has come (0 to 1), `a` and `b` random numbers, `m` the answer. */
export const GRACES: Record<string, string> = {
  ...MORE_GRACES,
  // An ember crosses
  ember: `
  vec2 q = p-at(.9, .34);
  m = c*(exp(-dot(q, q)*9000.)*2.2+exp(-length(q)*34.)*.22);
`,
};
