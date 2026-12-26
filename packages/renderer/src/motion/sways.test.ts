import { describe, expect, it } from 'vitest';
import { optionKeys } from './options.page.test-util.ts';
import { PALETTE } from './palettes.ts';
import { SHADES } from './shades.ts';
import { MOTION_RECIPE } from './size.ts';
import { motionScene } from './spec.ts';
import { AIR, canPanOn, FINE, NAMED, SWAYS } from './sways.ts';

const scene = (shade: string | undefined, pan?: 'left' | 'right') =>
  motionScene({
    v: MOTION_RECIPE,
    field: 'fall',
    light: 'dusk',
    ...(shade ? { shade } : {}),
    ...(pan ? { pan } : {}),
    colors: PALETTE.iris,
    energy: 0.4,
    sun: 0.5,
    x: 0,
    seed: 7,
  })!;

describe('how a shadow moves as a whole (sways.ts)', () => {
  it('names only shadows there are', () => {
    const keys = new Set(optionKeys('shade'));
    expect(NAMED.filter((key) => !keys.has(key))).toEqual([]);
    expect([...FINE].filter((key) => SWAYS.has(key))).toEqual([]);
  });

  it('knows cloud, smoke and rain as shades.ts does', () => {
    expect([...AIR].sort()).toEqual(
      Object.keys(SHADES)
        .filter((key) => SHADES[key]!.air)
        .sort(),
    );
  });

  it('passes on and on only along what can be passed', () => {
    expect(canPanOn('arcade')).toBe(true);
    expect(canPanOn('city')).toBe(true);
    // A plant bends, a cloud drifts, a stair would be stretched, and no shadow is nothing to pass.
    for (const key of ['reeds', 'cloud', 'stairs', undefined]) expect(canPanOn(key)).toBe(false);
    expect(scene('arcade').pan).toBe(0);
    expect(scene('arcade', 'left').pan).toBe(1);
    expect(scene('arcade', 'right').pan).toBe(-1);
    // Kept from another shadow it does nothing.
    expect(scene('stairs', 'left').pan).toBe(0);
    expect(scene(undefined, 'left').pan).toBe(0);
  });
});
