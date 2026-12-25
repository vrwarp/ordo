/**
 * How a shadow, a pattern or the particles meet the picture under them. `source` is what the layer hands over:
 * 'light' the light it adds (black: nothing), 'cover' what it lets through (white: all), 'grey' the same round a
 * middle grey, 'mask' a colour where the layer is. Those with `gpu` are the graphics card's own blending; the
 * others work `r` out of the picture below `b` and the source `s`, both as a screen shows them.
 */
export type BlendOption = {
  source: 'light' | 'cover' | 'grey' | 'mask';
  gpu?: 'mul' | 'sub' | 'add' | 'screen' | 'reveal';
  glsl?: string;
};

export const BLENDS: Record<string, BlendOption> = {
  // Multiply. Natural shadow. Keeps the colour.
  mul: { source: 'cover', gpu: 'mul' },
  // Burn. Deep and saturated. Eats the darks.
  burn: {
    source: 'cover',
    glsl: `
  s = .52+.48*s;
  r = 1.-(1.-b)/max(s, .02);
`,
  },
  // Linear burn. Harder than burn, less colour.
  lburn: {
    source: 'cover',
    glsl: `
  s = .42+.58*s;
  r = b+s-1.;
`,
  },
  // Darken. Keeps whichever is darker.
  darken: {
    source: 'cover',
    glsl: `
  r = min(b, s*s*.62);
`,
  },
  // Divide. Shadow turns to glare.
  divide: {
    source: 'cover',
    glsl: `
  r = b/max(s, .08);
`,
  },
  // Subtract. Cuts to flat black.
  subtract: { source: 'light', gpu: 'sub' },
  // Overlay. More contrast, darks stay dark.
  overlay: {
    source: 'grey',
    glsl: `
  r = mix(2.*b*s, 1.-2.*(1.-b)*(1.-s), step(.5, b));
`,
  },
  // Soft light. A gentle overlay.
  soft: {
    source: 'grey',
    glsl: `
  r = (1.-2.*s)*b*b+2.*s*b;
`,
  },
  // Hard light. Like a direct lamp.
  hard: {
    source: 'grey',
    glsl: `
  r = mix(2.*b*s, 1.-2.*(1.-b)*(1.-s), step(.5, s));
`,
  },
  // Vivid light. Burn below, dodge above.
  vivid: {
    source: 'grey',
    glsl: `
  s = .5+(s-.5)*.55;
  r = mix(1.-(1.-b)/max(2.*s, .02), b/max(2.*(1.-s), .02), step(.5, s));
`,
  },
  // Linear light. Strong and flat.
  linear: {
    source: 'grey',
    glsl: `
  s = .5+(s-.5)*.40;
  r = b+2.*s-1.;
`,
  },
  // Pin light. Replaces only the extremes.
  pin: {
    source: 'grey',
    glsl: `
  s = mix(s, s*s*2., step(s, vec3(.5)));
  r = max(min(b, 2.*s), 2.*s-1.);
`,
  },
  // Add. Light on light.
  add: { source: 'light', gpu: 'add' },
  // Screen. Light that levels off.
  screen: { source: 'light', gpu: 'screen' },
  // Lighten. Keeps whichever is lighter.
  lighten: {
    source: 'light',
    glsl: `
  r = max(b, s);
`,
  },
  // Dodge. Brightens what is already lit.
  dodge: {
    source: 'light',
    glsl: `
  r = b/max(1.-s, .05);
`,
  },
  // Reveal. Shows only where light falls.
  reveal: { source: 'light', gpu: 'reveal' },
  // Difference. Flips where bright meets bright.
  difference: {
    source: 'light',
    glsl: `
  r = abs(b-s);
`,
  },
  // Exclusion. A softer difference.
  exclusion: {
    source: 'light',
    glsl: `
  r = b+s-2.*b*s;
`,
  },
  // Reflect. Polished highlights.
  reflect: {
    source: 'mask',
    glsl: `
  r = b*b/max(1.-s*.8, .05);
`,
  },
  // Freeze. Cold, crushed shadow.
  freeze: {
    source: 'mask',
    glsl: `
  r = 1.-(1.-b)*(1.-b)/max(s, .05);
`,
  },
  // Invert. Negative, inside the shape only.
  invert: {
    source: 'mask',
    glsl: `
  r = (1.-b)*.62;
`,
  },
  // Hue. Changes colour, not brightness.
  hue: {
    source: 'mask',
    glsl: `
  vec3 B = toLab(dec(b)), Z = toLab(dec(s));
  r = enc(max(lin(vec3(B.x, normalize(Z.yz+1e-5)*max(length(B.yz), .05))), 0.));
`,
  },
  // Drain colour. Greys what it covers.
  drain: {
    source: 'mask',
    glsl: `
  vec3 B = toLab(dec(b));
  r = enc(max(lin(vec3(B.x, B.yz*.08)), 0.));
`,
  },
  // Tint. Dyes what it covers.
  tint: {
    source: 'mask',
    glsl: `
  vec3 B = toLab(dec(b)), Z = toLab(dec(s));
  r = enc(max(lin(vec3(B.x, Z.yz*1.25)), 0.));
`,
  },
  // Luminosity. Borrows brightness, keeps colour.
  lumin: {
    source: 'mask',
    glsl: `
  vec3 B = toLab(dec(b)), Z = toLab(dec(s));
  r = enc(max(lin(vec3(Z.x, B.yz)), 0.));
`,
  },
};
