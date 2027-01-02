import type { Rgba } from '@ordo/domain';
import { contrastRatio } from '../components/colorMath.ts';

/**
 * The colours words in the deck's own colours take where those could not be read on the slide's background
 * (`readableText.ts`): a near white and a near black that no palette offers, so that a colour a person chose, white
 * included, is never taken for one. Which theme colour it stands for is in its blue.
 */
export type InkRole = 'title' | 'body' | 'accent';
const ROLES: readonly InkRole[] = ['title', 'body', 'accent'];
const ink = (base: number, role: InkRole): Rgba => ({
  r: base,
  g: base,
  b: base + 1 + ROLES.indexOf(role),
  a: 1,
});

/** The theme colour that `c` stands for, when it is one of these. */
export function autoRole(c: Rgba | undefined): InkRole | undefined {
  if (!c || c.r !== c.g || (c.r !== 250 && c.r !== 20)) return undefined;
  return ROLES[c.b - c.r - 1];
}

/** The one of the two that is read better on every colour of `on`. */
export function autoInk(role: InkRole, on: readonly Rgba[]): Rgba {
  const worst = (c: Rgba) => Math.min(...on.map((bg) => contrastRatio(c, bg)));
  const [light, dark] = [ink(250, role), ink(20, role)];
  return worst(light) >= worst(dark) ? light : dark;
}
