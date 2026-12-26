import { type GeneratedSpec, GeneratedSpec as SpecSchema } from '@ordo/domain';
import { MOTION_SCENES, motionScene, presetSpec } from '@ordo/renderer/motion/index.ts';
import { PALETTE } from '@ordo/renderer/motion/palettes.ts';
import { MOTION_RECIPE } from '@ordo/renderer/motion/size.ts';
import { describe, expect, it } from 'vitest';
import { sameRecipe } from '../src/lib/generated.ts';
import {
  asOwn,
  families,
  freeName,
  isKnown,
  layerValue,
  MIX_LAYERS,
  mixName,
  type MixStart,
  NEW_MIX,
  type OptionLayer,
  suggestedName,
  surprise,
  upToDate,
  WORD_PLACES,
  withAccent,
  withAmount,
  withBlend,
  withDensity,
  withOption,
  withPan,
  withScale,
  withSpeed,
  withSwell,
  withTone,
  withWords,
  withZoneAmt,
} from '../src/lib/mixer.ts';

/* The mixer's rules (lib/mixer.ts): whatever is clicked, the recipe is one the hub keeps and the engine draws. */

const preset = (name: string) => presetSpec(MOTION_SCENES.find((s) => s.name === name)!);
const hill = preset('The Hill');

/** The hub keeps it as it is, and the screens know every option. */
function good(spec: GeneratedSpec, what: string): void {
  const parsed = SpecSchema.safeParse(JSON.parse(JSON.stringify(spec)));
  expect(parsed.success, what).toBe(true);
  expect(sameRecipe(parsed.data!, spec), what).toBe(true);
  expect(motionScene(spec), what).toBeDefined();
}

/** Numbers from 0 to 1, the same each run. */
function numbers(seed: number): () => number {
  let a = seed;
  return () => {
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

const optionLayers = MIX_LAYERS.map((l) => l.id).filter(
  (l): l is OptionLayer => l !== 'colors' && l !== 'place',
);

describe('the light and the words', () => {
  it('shows an older background in the new light, and leaves its own recipe as it was', () => {
    const old = { ...hill, v: 1 };
    expect(upToDate(old)).toEqual({ ...hill, v: MOTION_RECIPE });
    expect(old.v).toBe(1);
    expect(upToDate(hill)).toBe(hill);
    for (const v of [1, 2, MOTION_RECIPE]) expect(motionScene({ ...hill, v })).toBeDefined();
    expect(motionScene({ ...hill, v: MOTION_RECIPE + 1 })).toBeUndefined();
  });

  it('keeps where the words stand, and does not write down the middle', () => {
    for (const [place] of WORD_PLACES) good(withWords(NEW_MIX, place), place);
    expect(withWords(withWords(NEW_MIX, 'top'), 'middle')).toEqual(NEW_MIX);
    expect(motionScene({ ...NEW_MIX, words: 'later' })).toBeUndefined();
  });
});

describe('whether a recipe is known', () => {
  const both = (spec: GeneratedSpec) => {
    expect(isKnown(spec), JSON.stringify(spec)).toBe(motionScene(spec) !== undefined);
    return isKnown(spec);
  };

  it('is answered as the engine answers it: every option, one nobody knows, and any mix', () => {
    const options = [...optionLayers, 'symbolStyle', 'shadeBlend', 'shapeBlend', 'dustBlend'] as const;
    let n = 0;
    for (const field of options) {
      const list = field.endsWith('Blend') ? 'blend' : (field as OptionLayer);
      for (const [key] of families(list).flatMap(([, all]) => all)) {
        expect(both({ ...NEW_MIX, symbol: 'cross', [field]: key })).toBe(true);
        n++;
      }
      // Of a later version, of another layer, and a word every object of the page has.
      for (const key of ['later', field === 'light' ? 'gothic' : 'hill', 'constructor'])
        expect(both({ ...NEW_MIX, symbol: 'cross', [field]: key })).toBe(false);
    }
    expect(n).toBeGreaterThan(500);
    for (const shadow of ['none', 'ground', 'air']) expect(both({ ...hill, shadow })).toBe(true);
    expect(both({ ...hill, shadow: 'later' })).toBe(false);
    expect(both({ ...NEW_MIX, symbolStyle: 'glow' })).toBe(false);
    for (const v of [1, 2, MOTION_RECIPE]) expect(both({ ...hill, v })).toBe(true);
    expect(both({ ...hill, v: MOTION_RECIPE + 1 })).toBe(false);
    for (const scene of MOTION_SCENES) expect(both(presetSpec(scene))).toBe(true);
    const random = numbers(11);
    for (let i = 0; i < 2000; i++) expect(both(surprise(random))).toBe(true);
  });
});

describe('choosing an option', () => {
  it('gives a good recipe for every option, on a new mix and on the plain', () => {
    let n = 0;
    for (const from of [NEW_MIX, hill])
      for (const layer of optionLayers)
        for (const [key] of families(layer).flatMap(([, list]) => list)) {
          const spec = withOption(from, layer, key);
          expect(spec[layer]).toBe(key);
          good(spec, `${layer}/${key}`);
          n++;
        }
    expect(n).toBeGreaterThan(1000);
  });

  it('leaves a layer out with all that belongs to it', () => {
    let spec = withBlend(withOption(NEW_MIX, 'shade', 'gothic'), 'shade', 'burn');
    expect(spec).toMatchObject({ shade: 'gothic', shadeBlend: 'burn' });
    spec = withOption(spec, 'shade', undefined);
    expect(Object.keys(spec)).not.toContain('shade');
    expect(Object.keys(spec)).not.toContain('shadeBlend');
    spec = withOption(withOption(NEW_MIX, 'symbol', 'anchor'), 'symbol', undefined);
    expect(sameRecipe(spec, NEW_MIX)).toBe(true);
    // There is always a backdrop.
    expect(withOption(NEW_MIX, 'field', undefined)).toBe(NEW_MIX);
  });

  it('puts the ground under the plain’s sun and takes it away with it', () => {
    const plain = withOption(withOption(NEW_MIX, 'light', 'hill'), 'symbol', 'cross');
    expect(plain).toMatchObject({ field: 'plain', symbol: 'cross', symbolStyle: 'stand', shadow: 'ground' });
    expect(Object.keys(plain)).not.toContain('y');
    const away = withOption(plain, 'light', 'aurora');
    expect(away).toMatchObject({ field: 'haze', light: 'aurora', symbol: 'cross' });
    expect(away.height).toBeGreaterThan(0.4);
    expect(Object.keys(away)).not.toContain('shadow');
    expect(withOption(plain, 'light', undefined).field).toBe('haze');
  });

  it('shows a symbol as soon as it is chosen, and keeps how it appears for the next one', () => {
    const glow = withOption(NEW_MIX, 'symbol', 'dove');
    expect(glow.symbolStyle).toBe('glow');
    expect(withOption({ ...glow, symbolStyle: 'line' }, 'symbol', 'fish').symbolStyle).toBe('line');
  });

  it('does not write the plain way to blend', () => {
    const spec = withOption(NEW_MIX, 'shape', 'rings');
    expect(withBlend(spec, 'shape', 'add')).toEqual(spec);
    expect(withBlend(withBlend(spec, 'shape', 'screen'), 'shape', 'add')).toEqual(spec);
    expect(withBlend(spec, 'light', 'screen')).toBe(spec);
  });
});

describe('whose it is, and its name', () => {
  const start: MixStart = { from: 'scene', name: 'The Hill', spec: hill };

  it('stands for its scene only while nothing is changed', () => {
    const changed = asOwn({ ...hill, energy: 0.9 }, start);
    expect(changed).not.toHaveProperty('preset');
    expect(asOwn({ ...changed, energy: hill.energy }, start)).toBe(hill);
    const mine: MixStart = { from: 'mine', name: 'Harvest', spec: NEW_MIX };
    expect(asOwn({ ...NEW_MIX }, mine)).toBe(NEW_MIX);
  });

  it('offers a name that is not taken', () => {
    const later = asOwn({ ...hill, sun: 0.7 }, start);
    expect(suggestedName(hill, start, ['The Hill'])).toBe('The Hill');
    expect(suggestedName(later, start, [])).toBe('The Hill, my version');
    expect(suggestedName(later, start, ['The Hill, my version'])).toBe('The Hill, my version 2');
    // Another light in other colours has nothing of the scene left.
    const other = asOwn({ ...withOption(hill, 'light', 'aurora'), colors: PALETTE.iris }, start);
    expect(suggestedName(other, start, [])).toBe(mixName(other));
    expect(freeName('a', ['a', 'a 2', 'a 3'])).toBe('a 4');
  });

  it('says what each layer has', () => {
    expect(layerValue(hill, 'symbol')).toBe('Rugged cross');
    expect(layerValue(hill, 'shade')).toBe('None');
    expect(layerValue(hill, 'colors')).toBe('Vermilion');
    expect(layerValue({ ...hill, colors: ['#000000', '#111111', '#ffffff'] }, 'colors')).toBe('Your own');
    expect(mixName(NEW_MIX)).toBe('Light behind, Lapis');
  });
});

describe('Surprise me', () => {
  it('gives a good recipe every time, and seldom the same', () => {
    const random = numbers(1);
    const seen = new Set<string>();
    for (let i = 0; i < 2000; i++) {
      const spec = surprise(random);
      good(spec, JSON.stringify(spec));
      expect(spec).not.toHaveProperty('preset');
      if (spec.light === 'hill') expect(spec.field).toBe('plain');
      // Never every layer at once: words have to be read on it.
      expect(!(spec.shade && spec.shape && spec.dust && spec.symbolStyle)).toBe(true);
      seen.add(JSON.stringify(spec));
    }
    expect(seen.size).toBeGreaterThan(1990);
  });

  it('works at both ends of the random numbers', () => {
    good(
      surprise(() => 0),
      'all 0',
    );
    good(
      surprise(() => 0.9999999),
      'all 1',
    );
  });
});

describe('artist controls (strength, accent, tone, swell, speed/density, scale, zone)', () => {
  it('writes non-default values cleanly and omits defaults so recipes stay minimal', () => {
    let s = withAmount(NEW_MIX, 'light', 0.45);
    expect(s.lightAmt).toBe(0.45);
    good(s, 'lightAmt');
    s = withAmount(s, 'light', 1);
    expect(s).not.toHaveProperty('lightAmt');

    s = withScale(withAccent(withTone(withSwell(NEW_MIX, true), 'light'), '#f59e0b'), 1.5);
    expect(s).toMatchObject({ swell: true, tone: 'light', accent: '#f59e0b', scale: 1.5 });
    expect(layerValue(s, 'colors')).toBe('Lapis (light)');
    expect(layerValue(s, 'place')).toContain('Swell');
    good(s, 'rich artist mix');

    s = withScale(withAccent(withTone(withSwell(s, false), 'dark'), undefined), 1);
    expect(s).not.toHaveProperty('swell');
    expect(s).not.toHaveProperty('tone');
    expect(s).not.toHaveProperty('accent');
    expect(s).not.toHaveProperty('scale');
  });

  it('lets a building or a landscape pass on and on, to either side', () => {
    let s = withPan(withOption(NEW_MIX, 'shade', 'arcade'), 'left');
    expect(s.pan).toBe('left');
    good(s, 'to the left');
    expect(withPan(s, 'right').pan).toBe('right');
    expect(withPan(s, undefined)).not.toHaveProperty('pan');
    s = withOption(s, 'shade', undefined);
    expect(s).not.toHaveProperty('pan');
    good(s, 'without a shadow');
  });

  it('decouples speed and particle density and clears per-layer controls when removing a layer', () => {
    let s = withDensity(withSpeed(withAmount(NEW_MIX, 'dust', 0.3), 0.92), 0.8);
    expect(s).toMatchObject({ speed: 0.92, density: 0.8, dustAmt: 0.3 });
    expect(layerValue(s, 'place')).toBe('Upbeat');
    good(s, 'speed + density');
    s = withOption(s, 'dust', undefined);
    expect(s).not.toHaveProperty('dust');
    expect(s).not.toHaveProperty('dustAmt');
    expect(s).not.toHaveProperty('density');
  });

  it('handles word-pocket placement and pocket strength cleanly', () => {
    let s = withZoneAmt(withWords(NEW_MIX, 'bottom'), 0.4);
    expect(s).toMatchObject({ words: 'bottom', zoneAmt: 0.4 });
    good(s, 'bottom words');
    s = withWords(s, 'none');
    expect(s.words).toBe('none');
    expect(s).not.toHaveProperty('zoneAmt');
    s = withWords(s, 'middle');
    expect(s).not.toHaveProperty('words');
  });
});
