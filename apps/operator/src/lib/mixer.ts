import type { GeneratedSpec } from '@ordo/domain';
import { MOTION_CATALOG, type MotionFamilies, optionName } from '@ordo/renderer/motion/catalog.ts';
import { PALETTE, PALETTE_GROUPS, paletteName } from '@ordo/renderer/motion/palettes.ts';
import { MOTION_RECIPE } from '@ordo/renderer/motion/size.ts';
import { sameRecipe } from './generated.ts';

/**
 * The mixer's rules (design/32 "The mixer"): what a recipe is made of, and what changes with an option so that the
 * result still makes sense. Pure; the page is views/editor/GeneratedMixer.tsx.
 */

/** The layers with a list of options, by their field in the recipe; `none` names the choice to leave one out. */
export type OptionLayer =
  | 'field'
  | 'light'
  | 'shade'
  | 'shape'
  | 'dust'
  | 'symbol'
  | 'grace'
  | 'mirror'
  | 'finish';
export type MixLayer = 'colors' | OptionLayer | 'place';
export type BlendField = 'shadeBlend' | 'shapeBlend' | 'dustBlend';

export const MIX_LAYERS: readonly { id: MixLayer; name: string; none?: string }[] = [
  { id: 'colors', name: 'Colours' },
  { id: 'field', name: 'Ground' },
  { id: 'light', name: 'Light', none: 'No light' },
  { id: 'shade', name: 'Shadow', none: 'No shadow' },
  { id: 'shape', name: 'Pattern', none: 'No pattern' },
  { id: 'dust', name: 'Particles', none: 'No particles' },
  { id: 'symbol', name: 'Symbol', none: 'No symbol' },
  { id: 'grace', name: 'Grace note', none: 'No grace note' },
  { id: 'mirror', name: 'Mirror', none: 'No mirror' },
  { id: 'finish', name: 'Finish', none: 'No finish' },
  { id: 'place', name: 'Movement and place' },
];

/** The blend of a layer: its field, and what the engine does without one. */
export const LAYER_BLEND: Partial<Record<MixLayer, { field: BlendField; plain: string }>> = {
  shade: { field: 'shadeBlend', plain: 'mul' },
  shape: { field: 'shapeBlend', plain: 'add' },
  dust: { field: 'dustBlend', plain: 'add' },
};

export const families = (layer: OptionLayer | 'symbolStyle' | 'blend'): MotionFamilies =>
  MOTION_CATALOG[layer];

/** Where the words may stand on the picture (`GeneratedSpec.words`); the middle is not written. */
export const WORD_PLACES = [
  ['middle', 'In the middle'],
  ['top', 'At the top'],
  ['bottom', 'At the bottom'],
  ['none', 'No words over it'],
] as const;

/** The recipe as a new one is drawn: the mixer shows an older background in today's light. The library keeps the old. */
export const upToDate = (spec: GeneratedSpec): GeneratedSpec =>
  spec.v < MOTION_RECIPE ? { ...spec, v: MOTION_RECIPE } : spec;

/**
 * Whether this version can draw the recipe. The renderer's `motionScene` says it too, but brings all the shaders into
 * the page; this goes by the names of the options.
 */
export function isKnown(spec: GeneratedSpec): boolean {
  const has = (layer: Parameters<typeof families>[0], key: string | undefined) =>
    key === undefined || families(layer).some(([, list]) => list.some(([k]) => k === key));
  return (
    (spec.v === 1 || spec.v === MOTION_RECIPE) &&
    (
      [
        'field',
        'light',
        'shade',
        'shape',
        'dust',
        'symbol',
        'symbolStyle',
        'grace',
        'mirror',
        'finish',
      ] as const
    ).every((layer) => has(layer, spec[layer])) &&
    (['shadeBlend', 'shapeBlend', 'dustBlend'] as const).every((blend) => has('blend', spec[blend])) &&
    (!spec.symbolStyle || !!spec.symbol) &&
    ['none', 'ground', 'air'].includes(spec.shadow ?? 'none') &&
    WORD_PLACES.some(([key]) => key === (spec.words ?? 'middle'))
  );
}

/** Where a new mix starts: a quiet glow with a little dust, so that every layer added shows. */
export const NEW_MIX: GeneratedSpec = {
  v: MOTION_RECIPE,
  field: 'haze',
  light: 'behind',
  dust: 'dust',
  colors: PALETTE.lapis,
  energy: 0.25,
  sun: 0.3,
  x: 0,
  seed: 1,
};

/** A recipe without the fields named, and without those set to undefined: a stored recipe has no empty fields. */
function without(spec: GeneratedSpec, ...keys: (keyof GeneratedSpec)[]): GeneratedSpec {
  const out = { ...spec };
  for (const k of Object.keys(out) as (keyof GeneratedSpec)[])
    if (keys.includes(k) || out[k] === undefined) delete out[k];
  return out;
}

/** Where a symbol stands when it is not on the plain: in the middle of the picture, large enough to see. */
const FREE_SYMBOL = { y: -0.32, height: 0.64 };

/**
 * The recipe with option `key` of `layer`, or without that layer. The plain is a light and a ground that belong
 * together, and its symbol stands on the hill; anywhere else a symbol floats in the picture.
 */
export function withOption(spec: GeneratedSpec, layer: OptionLayer, key: string | undefined): GeneratedSpec {
  if (key === undefined) {
    if (layer === 'field') return spec;
    const blend = LAYER_BLEND[layer]?.field;
    if (layer === 'symbol') return without(spec, 'symbol', 'symbolStyle', 'shadow', 'y', 'height');
    const rest = without(spec, layer, ...(blend ? [blend] : []));
    return layer === 'light' && spec.light === 'hill' ? offHill(rest) : rest;
  }
  // Where a shadow or a pattern stands was chosen for that very one.
  const from = layer === 'shade' || layer === 'shape' ? without(spec, 'place') : spec;
  const next: GeneratedSpec = { ...from, [layer]: key };
  if (layer === 'light' && key === 'hill') return without({ ...next, field: 'plain' }, 'y', 'height');
  if (layer === 'light' && spec.light === 'hill') return offHill(next);
  if (layer === 'symbol' && !spec.symbolStyle)
    return spec.light === 'hill'
      ? { ...next, symbolStyle: 'stand', shadow: 'ground' }
      : { ...next, symbolStyle: 'glow', ...FREE_SYMBOL };
  return next;
}

function offHill(spec: GeneratedSpec): GeneratedSpec {
  const next = { ...without(spec, 'shadow'), field: spec.field === 'plain' ? 'haze' : spec.field };
  return next.symbolStyle ? { ...next, ...FREE_SYMBOL } : next;
}

/** The recipe with how a layer meets the picture; the plain way is not written. */
export function withBlend(spec: GeneratedSpec, layer: MixLayer, blend: string): GeneratedSpec {
  const b = LAYER_BLEND[layer];
  if (!b) return spec;
  return blend === b.plain ? without(spec, b.field) : { ...spec, [b.field]: blend };
}

const paletteOf = (colors: GeneratedSpec['colors']) =>
  (Object.keys(PALETTE) as (keyof typeof PALETTE)[]).find((id) =>
    PALETTE[id].every((c, i) => c === colors[i]?.toLowerCase()),
  );

/** The option of a layer that the picture shows: on the plain a recipe may hold a symbol that it does not. */
export const shows = (spec: GeneratedSpec | undefined, layer: OptionLayer): string | undefined =>
  layer === 'symbol' && !spec?.symbolStyle ? undefined : spec?.[layer];

/** What the recipe has on a layer, in words, for the list of layers. */
export function layerValue(spec: GeneratedSpec, layer: MixLayer): string {
  if (layer === 'colors') {
    const id = paletteOf(spec.colors);
    return id ? paletteName(id) : 'Your own';
  }
  if (layer === 'place') return spec.energy < 0.2 ? 'Barely moves' : spec.energy < 0.6 ? 'Slow' : 'Lively';
  const key = shows(spec, layer);
  return key ? optionName(layer, key) : 'None';
}

/** A name for a mix that has none yet. */
export function mixName(spec: GeneratedSpec): string {
  const what = (['symbol', 'light', 'shade', 'shape', 'dust'] as const).find((l) => shows(spec, l));
  return `${what ? layerValue(spec, what) : layerValue(spec, 'field')}, ${layerValue(spec, 'colors')}`;
}

/** `name`, or with the first number that makes it new among `taken`. */
export function freeName(name: string, taken: readonly string[]): string {
  if (!taken.includes(name)) return name;
  let n = 2;
  while (taken.includes(`${name} ${n}`)) n++;
  return `${name} ${n}`;
}

/** The recipe with the words at `place`. */
export const withWords = (spec: GeneratedSpec, place: string): GeneratedSpec =>
  place === 'middle' ? without(spec, 'words') : { ...spec, words: place };

/** What the mixer was opened with: a scene of the list, a mix of the library, or a new one. */
export type MixStart = { from: 'scene' | 'mine' | 'new'; name: string; spec: GeneratedSpec };

/** A changed recipe is its own: it no longer stands for the scene it was made from. Changed back, it does again. */
export function asOwn(spec: GeneratedSpec, start: MixStart): GeneratedSpec {
  const own = without(spec, 'preset');
  return sameRecipe(own, without(start.spec, 'preset')) ? start.spec : own;
}

/** The name offered for the recipe; the user may write another. */
export function suggestedName(spec: GeneratedSpec, start: MixStart, taken: readonly string[]): string {
  if (start.from !== 'new' && sameRecipe(spec, start.spec)) return start.name;
  // Another light in other colours is not that background any more.
  const kin =
    spec.light === start.spec.light || JSON.stringify(spec.colors) === JSON.stringify(start.spec.colors);
  if (start.from === 'new' || !kin) return freeName(mixName(spec), taken);
  return freeName(start.from === 'scene' ? `${start.name}, my version` : start.name, taken);
}

/** Blends that behave with any picture under them; the others are for a deliberate choice. */
export const SAFE = {
  shade: ['mul', 'mul', 'mul', 'soft', 'overlay', 'burn'],
  shape: ['add', 'add', 'screen', 'dodge', 'reveal'],
  dust: ['add', 'add', 'screen', 'reveal'],
};

/** Grounds that stay behind any light; the others are for a deliberate choice, and the calm one comes most often. */
export const GROUNDS = [
  ...['haze', 'haze', 'haze', 'void', 'middle', 'edges', 'slope', 'rise', 'fall'],
  ...['milky', 'clouds', 'smoke', 'marble', 'curtains', 'silk', 'ridges', 'water'],
];

/** Mirrors that leave the picture one picture, without a figure in its middle. */
export const MIRRORS = [
  'water',
  'overhead',
  'sides',
  'both',
  'slant',
  'glass',
  'ripples',
  'lens',
  'tilt',
  'swirl',
];
/** And the finishes: the ones that leave the picture calm. */
export const FINISHES = ['thin', 'haze', 'frost'];

/**
 * A mix nobody chose: any light and colours, some of the other layers and never all of them at once. `random` gives
 * numbers from 0 to 1.
 */
export function surprise(random: () => number = Math.random): GeneratedSpec {
  const any = <T>(list: readonly T[]): T =>
    list[Math.min(list.length - 1, Math.floor(random() * list.length))]!;
  const odds = (p: number) => random() < p;
  const option = (layer: OptionLayer) => any(families(layer).flatMap(([, list]) => list.map(([key]) => key)));
  const two = (n: number) => Math.round(n * 100) / 100;

  const light = option('light');
  let spec: GeneratedSpec = {
    v: MOTION_RECIPE,
    field: light === 'horizon' ? 'limb' : any(GROUNDS),
    colors: PALETTE[any(PALETTE_GROUPS.flatMap(([, ids]) => ids))],
    energy: two(0.05 + random() * 0.55),
    sun: two(0.1 + random() * 0.8),
    x: two(random() * 0.6 - 0.3),
    seed: Math.floor(random() * 10_000),
  };
  spec = withOption(spec, 'light', light);
  const shade = odds(0.55);
  if (shade) spec = withBlend(withOption(spec, 'shade', option('shade')), 'shade', any(SAFE.shade));
  // A pattern and a shadow together are often too much.
  const shape = odds(shade ? 0.15 : 0.55);
  if (shape) spec = withBlend(withOption(spec, 'shape', option('shape')), 'shape', any(SAFE.shape));
  if (odds(0.65)) spec = withBlend(withOption(spec, 'dust', option('dust')), 'dust', any(SAFE.dust));
  if (light === 'hill' ? odds(0.6) : !shape && odds(0.15))
    spec = withOption(spec, 'symbol', option('symbol'));
  if (odds(0.5)) spec = withOption(spec, 'grace', option('grace'));
  if (odds(0.1)) spec = withOption(spec, 'mirror', any(MIRRORS));
  if (odds(0.25)) spec = withOption(spec, 'finish', any(FINISHES));
  return spec;
}
