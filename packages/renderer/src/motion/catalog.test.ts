import { describe, expect, it } from 'vitest';
import { BLENDS } from './blends.ts';
import { MOTION_CATALOG, type MotionFamilies, optionName } from './catalog.ts';
import { DUSTS, SPECKS } from './dusts.ts';
import { FIELDS } from './fields.ts';
import { FINISHES, HAZES } from './finishes.ts';
import { GRACES } from './library/graces.ts';
import { SYMBOLS } from './library/symbols.ts';
import { LIGHTS } from './lights.ts';
import { PALETTE, PALETTE_GROUPS, paletteName } from './palettes.ts';
import { SHADES } from './shades.ts';
import { SHAPES, SYMBOL_STYLES } from './shapes.ts';
import { MIRRORS } from './spec.ts';

const drawn = {
  field: FIELDS,
  light: LIGHTS,
  shade: SHADES,
  shape: SHAPES,
  dust: DUSTS,
  symbol: SYMBOLS,
  symbolStyle: SYMBOL_STYLES,
  grace: GRACES,
  mirror: Object.fromEntries(MIRRORS.slice(1).map((m) => [m, true])),
  finish: { ...HAZES, ...FINISHES },
  blend: BLENDS,
} satisfies Record<keyof typeof MOTION_CATALOG, object>;

const options = (layer: keyof typeof MOTION_CATALOG) =>
  (MOTION_CATALOG[layer] as MotionFamilies).flatMap(([, list]) => list);

describe('the names of the options (catalog.ts)', () => {
  for (const layer of Object.keys(drawn) as (keyof typeof drawn)[])
    it(`${layer}: lists every option the engine draws, once, and no other`, () => {
      const keys = options(layer).map(([key]) => key);
      expect(new Set(keys).size).toBe(keys.length);
      expect([...keys].sort()).toEqual(Object.keys(drawn[layer]).sort());
      // A recipe takes these words only (domain `MotionOption`), and the list tells two options apart by name.
      expect(keys.filter((k) => !/^[a-z][a-z0-9-]{0,39}$/.test(k))).toEqual([]);
      const names = options(layer).map(([, name]) => name);
      expect(names.filter((n, i) => !n || names.indexOf(n) !== i)).toEqual([]);
    });

  it('says what each blend does', () => {
    expect(options('blend').filter(([, , note]) => !note)).toEqual([]);
  });

  it('names an option, and one it does not know by its key', () => {
    expect(optionName('light', 'hill')).toBe('Sun over a plain');
    expect(optionName('light', 'later')).toBe('later');
  });

  it('has a drawing for every speck a particle is made of', () => {
    expect(Object.values(DUSTS).filter((d) => !Object.hasOwn(SPECKS, d.speck))).toEqual([]);
  });
});

describe('the palettes', () => {
  it('are each in one family', () => {
    const listed = PALETTE_GROUPS.flatMap(([, ids]) => ids);
    expect([...listed].sort()).toEqual(Object.keys(PALETTE).sort());
    expect(listed).toHaveLength(60);
  });

  it('have readable names', () => {
    expect(paletteName('lapis')).toBe('Lapis');
    expect(paletteName('adventRose')).toBe('Advent rose');
  });
});
