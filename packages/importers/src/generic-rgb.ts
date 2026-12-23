import type { Rgba } from '@ordo/domain';

/**
 * macOS's Generic RGB profile to sRGB: gamma 1.8, then between the two sets of primaries (both in D50). RTF from
 * Cocoa and from ProPresenter for Windows names its text colours in it (`\csgenericrgb`), and ProPresenter
 * converts them when it draws: (30, 44, 49) is (39, 58, 64) on its slides. Greys move too, white and black do not.
 */
const TO_SRGB = [
  [1.02528, -0.02638, 0.00114],
  [0.01936, 0.94794, 0.03271],
  [-0.00177, -0.00152, 1.00299],
] as const;

/** `r`, `g` and `b` within 0..1. */
export function genericRgb(r: number, g: number, b: number): Omit<Rgba, 'a'> {
  const linear = [r, g, b].map((v) => Math.max(0, Math.min(1, v)) ** 1.8);
  const [x, y, z] = TO_SRGB.map((row) => {
    const v = row.reduce((sum, k, i) => sum + k * linear[i]!, 0);
    const s = v <= 0.0031308 ? 12.92 * v : 1.055 * v ** (1 / 2.4) - 0.055;
    return Math.round(Math.max(0, Math.min(1, s)) * 255);
  });
  return { r: x!, g: y!, b: z! };
}
