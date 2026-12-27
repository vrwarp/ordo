import type { Scene } from './scene.ts';
import { firstLight } from './scenes/firstlight.ts';
import { bloom, marquee, quilt, rose } from './scenes/maximal.ts';
import { dots, line, paper, tide } from './scenes/minimal.ts';
import { moon } from './scenes/moon.ts';
import { afterHours, coldBrew, departures, lineMap } from './scenes/professionals.ts';
import { sketchbook } from './scenes/sketchbook.ts';
import { stars } from './scenes/stars.ts';
import { candles, dome, glass, opening } from './scenes/worship.ts';

/** The drawing of each timer of `list.ts`. Made anew for every painter: a scene remembers what it has drawn. */
export const SCENES: Readonly<Record<string, () => Scene>> = {
  sketchbook,
  firstlight: firstLight,
  stars,
  moon,
  departures,
  afterhours: afterHours,
  linemap: lineMap,
  coldbrew: coldBrew,
  opening,
  candlelight: candles,
  dome,
  glass,
  tide,
  paper,
  dots,
  line,
  bloom,
  rose,
  quilt,
  marquee,
};
