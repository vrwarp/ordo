import { describe, expect, it } from 'vitest';
import type { ImageObject } from '@ordo/domain';
import { clampObject, clampReflection } from './clamp.ts';
import { EFFECT_COST, effectArea, hasPart, withoutPart } from './geom/cost.ts';
import { hasPictureEffects, pictureShape, pictureTarget } from './picture.ts';

/**
 * B5 Part B: a picture's reflection and inner shadow (`ImageObject.reflection`, `innerShadow`), clamped, keyed,
 * weighed and switched (`PICTURE_FX_ON`, injected here both ways; a test never edits the constant).
 */
const reflection = { dist: 4, blur: 6, stA: 0.5, stPos: 0, endA: 0, endPos: 0.35 };
const innerShadow = { dx: 0, dy: 8, blur: 10, color: { r: 0, g: 0, b: 0, a: 0.6 } };
const image = (extra: Partial<ImageObject> = {}): ImageObject => ({
  id: 'p',
  type: 'image',
  box: { x: 100, y: 100, w: 600, h: 300, rotation: 0 },
  mediaId: 'm',
  fit: 'stretch',
  opacity: 1,
  radius: 0,
  ...extra,
});

describe('clampReflection', () => {
  it('bounds lengths and shares; drops a non-finite value or one that shows nothing', () => {
    expect(clampReflection({ ...reflection, dist: 1e9, blur: -3, stA: 2 })).toEqual({
      ...reflection,
      dist: 500,
      blur: 0,
      stA: 1,
    });
    expect(clampReflection({ ...reflection, endPos: Number.NaN })).toBeUndefined();
    expect(clampReflection({ ...reflection, endPos: 0 })).toBeUndefined();
    expect(clampReflection({ ...reflection, stA: 0, endA: 0 })).toBeUndefined();
    expect(clampReflection('x')).toBeUndefined();
  });

  it('clampObject keeps both, bounded, on a picture', () => {
    const o = clampObject(
      image({ reflection: { ...reflection, dist: 900 }, innerShadow: { ...innerShadow, blur: 1e6 } }),
    ) as ImageObject;
    expect(o.reflection).toEqual({ ...reflection, dist: 500 });
    expect(o.innerShadow).toEqual({ ...innerShadow, blur: 500 });
  });
});

describe('pictureShape and hasPictureEffects with the switch on and off', () => {
  it('on: both fields are effects', () => {
    const s = pictureShape(image({ reflection, innerShadow }), true);
    expect(s).toEqual({ reflection, innerShadow });
    expect(hasPictureEffects(s)).toBe(true);
    expect(hasPictureEffects(pictureShape(image({ reflection }), true))).toBe(true);
    expect(hasPictureEffects(pictureShape(image({ innerShadow }), true))).toBe(true);
    // An inner shadow without alpha draws nothing.
    const clear = { ...innerShadow, color: { ...innerShadow.color, a: 0 } };
    expect(hasPictureEffects(pictureShape(image({ innerShadow: clear }), true))).toBe(false);
  });

  it('off: the stored fields are ignored (the picture draws as today)', () => {
    expect(pictureShape(image({ reflection, innerShadow }), false)).toBeUndefined();
    expect(pictureTarget(image({ innerShadow }), 1, false)).toEqual(pictureTarget(image(), 1, false));
  });

  it('the prepared target holds the inner shadow (its key changes), not the reflection', () => {
    const plain = pictureTarget(image(), 1, true)!;
    const inner = pictureTarget(image({ innerShadow }), 1, true)!;
    expect(inner.key).not.toBe(plain.key);
    expect(inner.shape?.innerShadow).toEqual(innerShadow);
    expect(pictureTarget(image({ reflection }), 1, true)!.key).toBe(plain.key);
  });
});

describe('the effect budget and the legacy copy', () => {
  it('effectArea counts the reflection below the box and the inner shadow', () => {
    const none = effectArea(image());
    expect(none).toBe(0);
    const inner = effectArea(image({ innerShadow }));
    expect(inner).toBeGreaterThan(0);
    const refl = effectArea(image({ reflection }));
    expect(refl).toBeGreaterThan(0);
    // The reflection's layer covers a share of the box's height below it: less than a full box.
    const box = (600 * 300) / (1920 * 1080);
    expect(refl).toBeLessThan(box * 1.01);
    expect(EFFECT_COST.slide).toBe(10);
  });

  it('a reflection weighs EFFECT_COST.reflection (2) times its layer: drawn near full resolution', () => {
    // bench:picfx (2026-12-16, 2 CPUs): per slide area its layer counts, a full-width reflected photo cost about
    // twice a shadow (cold 34 against 17 ms at 1920; 71 against 28 ms at 3840; warm 45 against 26 ms at 3840): a
    // shadow's layer is reduced by its blur, a reflection's only by BLUR_MAX_PIXELS.
    expect(EFFECT_COST.reflection).toBe(2);
    const reach = 3 * 6 * (1 / Math.sqrt(6)) + 2;
    const layer = ((600 + 2 * reach) * (0.35 * 300 + 2 * reach)) / (1920 * 1080);
    expect(effectArea(image({ reflection }))).toBeCloseTo(EFFECT_COST.reflection * layer, 6);
    // With another effect, the reflection's own weight is added to theirs.
    const shadow = { dx: 0, dy: 0, blur: 0, color: { r: 0, g: 0, b: 0, a: 1 } };
    expect(effectArea(image({ reflection, shadow }))).toBeCloseTo(
      effectArea(image({ shadow })) + EFFECT_COST.reflection * layer,
      6,
    );
  });

  it('withoutPart(effects) strips both, and hasPart sees them', () => {
    const o = image({ reflection, innerShadow });
    expect(hasPart(o, 'effects')).toBe(true);
    const copy = withoutPart(o, 'effects');
    expect(copy).not.toHaveProperty('reflection');
    expect(copy).not.toHaveProperty('innerShadow');
  });
});
