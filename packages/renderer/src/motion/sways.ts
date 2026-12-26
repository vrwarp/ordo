/**
 * How a shadow moves as a whole, by what it is. `rooted` bends from the ground up, `hanging` from the top
 * down, `cloth` hangs and billows, `water` wavers, `flying` glides. What is not here is solid (a building, a hill, a
 * person): the view pans along it, and it never bends. The `still` ones frame the picture or fill it. Cloud, smoke and
 * rain (`air`) move by themselves.
 */
type Sway = 'rooted' | 'hanging' | 'cloth' | 'water' | 'flying' | 'still';
const OF: Record<Sway, string> = {
  rooted:
    'reeds wheat lilies fern bamboo grass meadow sunflowers dandelion sprout barley pines cypress grove kelp',
  hanging: 'branches canopy palms vine ivy olive willow blossom hanging thorns',
  cloth:
    'folds drape parted linen torn silk pleats lace fringe sackcloth banner sail stripes hem veil2 hammock bedouin',
  water: 'waves caustic ripple deep drops pads shoal',
  flying: 'birds starlings geese eagle butterflies',
  still: 'vignette halfdark lowdark lid slot upright pool eclipse hornet stipple',
};
export const SWAYS = new Map(
  (Object.keys(OF) as Sway[]).flatMap((how) => OF[how].split(' ').map((key) => [key, how] as const)),
);

/**
 * Along what is solid the view pans back and forth or, where the recipe gives a way (`pan`), on and on. These are one
 * thing, or a few: they come round again, after so many heights of the picture.
 */
const ROUND = new Map<string, number>(
  [
    'strokes circles window gothic rose blinds lancet lancet2 lancet3 round1 round3 oculus trefoil quatre cinque fanlight',
    'panes9 panes24 skylight mandorla slit keyhole starhole shutters halfcurtain branchwin rainwin venetian smallhigh',
    'crossslit door gate city temple tower lighthouse irongate gap ruin sheepfold steeple rope roots onepeak delta valley',
    'islands stacks stones cairn flockhill camels plume hands walker shepherd threeway kneeling procession',
  ].flatMap((keys) => keys.split(' ').map((key) => [key, 2.2] as const)),
);
// Four of its arches: its floor is drawn in perspective and would stretch.
ROUND.set('arcade', 4 / 1.75);

/**
 * After how many heights a shadow comes round again. A wall or hills would not have to, but the clock of the screens is a
 * large number, and a place that far away is more than the graphics card can tell apart.
 */
export const roundOf = (shade: string): number => ROUND.get(shade) ?? 40;

/** Drawn in perspective or round a middle: far from there they are stretched out of shape, so never on and on. */
const BOUND = new Set(
  (
    'pierced spiral stairs colonnade nave dome coffers spiralstair rafters well vineyard leafveins treerings canyon cave ' +
    'footpath cliffs cracked floes stepping sandripple furrows wings shelter onewing web'
  ).split(' '),
);

/** Cloud, smoke and rain (`air` of shades.ts): they drift by themselves. */
export const AIR = new Set(
  'cloud storm puffs mist smoke rain cirrus mackerel bank breakc dawnline swirlc darkrays squall wavebands marblev gauze falls'.split(
    ' ',
  ),
);

/** Whether the view may pan on and on along this shadow. */
export const canPanOn = (shade: string | undefined): boolean =>
  shade !== undefined && !AIR.has(shade) && !SWAYS.has(shade) && !BOUND.has(shade);

/** Solid shadows with edges as hard or parts as small as a dot of the picture (program.ts smooths them). */
export const FINE = new Set(
  'city slats scallops basket shutters gap topo spiralstair rose terraces columns fanvault'.split(' '),
);

/** Every shadow named here, for the test that they exist. */
export const NAMED = [...SWAYS.keys(), ...ROUND.keys(), ...BOUND, ...AIR, ...FINE];
