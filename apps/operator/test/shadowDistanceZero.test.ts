/**
 * Review editor-4 (ed1 EO-3, `SHADOW_ANGLE_ON`): the Distance control taken to 0 and back keeps the angle. A shadow
 * at 0 px stores dx = dy = 0 (no direction); the controls remember the last angle shown and the next non-zero
 * distance falls that way (`shadowDistanceWrite`), not 45 degrees.
 */
import type { Shadow } from '@ordo/domain';
import { describe, expect, it } from 'vitest';
import { shadowDistanceWrite, shadowPolar, withShadowPolar } from '../src/views/editor/effects.ts';

const base: Shadow = { color: { r: 0, g: 0, b: 0, a: 0.5 }, blur: 4, dx: 0, dy: 0 } as Shadow;

describe('shadow distance through 0 (editor-4)', () => {
  it('200 degrees, 10 px, to 0 and back to 10: still 200 degrees', () => {
    const s = withShadowPolar(base, { distance: 10, angle: 200 });
    const remembered = shadowPolar(s).angle;
    const zero = shadowDistanceWrite(s, 0, remembered);
    expect(shadowPolar(zero).distance).toBe(0);
    const back = shadowDistanceWrite(zero, 10, remembered);
    expect(shadowPolar(back).distance).toBeCloseTo(10, 2);
    expect(shadowPolar(back).angle).toBeCloseTo(200, 1);
  });
  it('a distance edit with a direction keeps it; no remembered angle at 0 px: 0.15.0 (down right)', () => {
    const s = withShadowPolar(base, { distance: 10, angle: 300 });
    expect(shadowPolar(shadowDistanceWrite(s, 20, 45)).angle).toBeCloseTo(300, 1);
    expect(shadowPolar(shadowDistanceWrite(base, 10, undefined)).angle).toBeCloseTo(45, 1);
  });
});
