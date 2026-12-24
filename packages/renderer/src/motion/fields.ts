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
};
