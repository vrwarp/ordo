/**
 * What a generated background can be about (design/32 "Finding one"): the themes a person can ask the finder for, and the
 * options that make a picture of each. Judged by eye from the drawn options, not by their names: "A flat sheet of light"
 * is a dark sea, and "Oil on water" has nothing of water. Then two people were shown sets without a word of what they
 * were: they knew every theme, and what they took for something else is told by no theme any more or only a hint.
 *
 * A picture is about a theme when a large part of it tells the theme at one look, in a small still too. The rest only has
 * to go with it. Pure; explore.ts puts the pictures together.
 */
import type { GeneratedSpec } from '@ordo/domain';
import { oklab } from '@ordo/renderer/motion/oklab.ts';
import { PALETTE } from '@ordo/renderer/motion/palettes.ts';
import { type OptionLayer, shows } from './mixer.ts';

/** In the order in which they are offered. */
export const THEMES = [
  'cross',
  'light',
  'water',
  'night',
  'fire',
  'wind',
  'land',
  'growing',
  'church',
  'quiet',
] as const;
export type Theme = (typeof THEMES)[number];

/** Keys of options by layer, with spaces between them. */
type Keys = Partial<Record<OptionLayer, string>>;
type Parts = {
  /** Tells the theme at one look. The ground, the grace note and the mirror only add to it: they are too faint alone. */
  tells: Keys;
  /**
   * Of these, what most people have in mind who ask for it: the first new picture has one until one was shown. Of water
   * that is a river; without this, sea, rain and boats came as often, and who looked for a river had to be lucky.
   */
  first?: Keys;
  /** Tells it too, but not to everybody or not in every picture: it counts where it is, and is not proposed for it. */
  hints?: Keys;
  /** Of all these, what tells it only in the first of its colours: in blue "A winding path" is a river, in brown a path. */
  inItsColors?: string;
  /**
   * Goes with it and says nothing else; one named twice comes twice as often. The lights here are wide and soft enough for
   * a shadow or a symbol before them.
   */
  suits: Keys;
  /** Its palettes; the first of the two lists comes more often. */
  colors: readonly [most: string, also: string];
  /** How its symbols are drawn. */
  styles?: string;
};

/** Goes with every theme: what a theme has on a layer it does not name. The particles are few: many hide the rest. */
export const ANY: Keys = {
  field: 'haze haze haze void middle edges slope rise fall marble',
  light: 'corner breath lowglow twoglow topwash sidewash hearth drift',
  shade: 'cloud mist bank vignette halfdark lowdark lid silk',
  dust: 'fireflies fireflies fireflies pollen dust',
  grace: 'ember emberrise emberthree firefly fireflies wander flare beneath heartbeat',
  finish: 'thin',
};

export const PARTS: Record<Theme, Parts> = {
  cross: {
    tells: {
      shade: 'crossslit',
      shape: 'nestcross celticc jerusalem',
      symbol:
        'cross crossslim crossflared crossopen three threeslim threelow rugged ruggedcloth branches threerugged threeruggedrise threeruggedcloth thorns thornsround thornstwo thornsopen',
    },
    hints: {
      light: 'beams briar',
      shade: 'slit thorns',
      symbol: 'greek greekround threeleaning ruggedlean threeruggedlean',
    },
    suits: {
      field: `${ANY.field} ridges`,
      light: `${ANY.light} behind behind shafts slant dusk hill hill hill hill`,
      shade: 'cloud mist bank vignette silk hills dunes storm',
      dust: `${ANY.dust} stars`,
      grace: `${ANY.grace} crosslight ray shaft shafts sweep horizon`,
    },
    colors: [
      'wine vigil sackcloth oilLamp midnight ember fig frankincense',
      'tyrian murex madder cinnabar scarlet pomegranate terracotta sunset rust clay ochre lapis indigo',
    ],
    styles: 'lost glow lost clear',
  },
  light: {
    tells: {
      light:
        'behind shafts slant spot fanup onebeam threebeams corners highrow through horizon hill dusk sunpillar corona skylightb spread pinwheel',
      shade: 'darkrays',
      shape: 'sunburst',
    },
    hints: {
      light: 'pillar search lighthouse stagerow sundogs overhead greendusk tallwindow gap',
      shade: 'colonnade',
      shape: 'fan floor',
    },
    inItsColors: 'dusk',
    suits: {
      light: `${ANY.light} behind`,
      dust: `${ANY.dust} dust pollen`,
      grace: `${ANY.grace} ray raystwo fan rayturn shaft shafts sweep halo horizon crosslight`,
    },
    colors: [
      'goldLeaf honey saffron beeswax sunset amber lapis iris',
      'galilee frost adventRose cobalt azurite brass ochre frankincense amethyst hyacinth vermilion emerald tidepool wine indigo',
    ],
  },
  water: {
    tells: {
      light: 'river river river path path dusk moonpath sparkle surface glassdrops nightcloud',
      shade: 'footpath islands ripple wavebands',
      shape: 'wheel ripplepair wavestack',
      dust: 'bubbles pearls rain slantrain fish',
      symbol: 'anchor anchorslim anchorcross anchorrope fishwhole rowing boat boatfull boatslant boatpaper',
    },
    first: { light: 'river path' },
    hints: {
      field: 'water strata',
      light: 'sheet seabed underlit fallslit finefall tideline swells ringlit wellwater wetstreet',
      shade: 'waves shoal drops caustic rain bridge pads stepping sandripple',
      shape: 'rings shipl',
      dust: 'drops wind boats',
      symbol: 'fishing fishingnet fishingtwo',
    },
    inItsColors:
      'dusk sheet nightcloud seabed path wavebands caustic footpath stepping sandripple wavestack water strata underlit fallslit tideline swells waves wind rain slantrain drops',
    suits: {
      field: 'haze haze void rise fall water strata ridges',
      light: `${ANY.light} dusk moonpath behind`,
      shade: 'mist bank vignette lowdark lid waves deep hills lighthouse',
      dust: 'fireflies fireflies bubbles pearls fish',
      grace:
        'ember firefly flare beneath ringsthree ripplesmeet drop firstdrops wave washin bubble bubbles fishbelow shoal glints ring swell',
      mirror: 'water glass',
    },
    colors: [
      'cobalt azurite smalt frost jordan',
      'midnight moonstone indigo lapis galilee woad malachite verdigris tidepool',
    ],
    styles: 'afloat afloat clear glow',
  },
  night: {
    tells: {
      light: 'star milky fullmoon moonpath morningstar aurora cluster comet',
      shape: 'stars gueststar',
      dust: 'starturn starsout stars galaxy',
      symbol: 'star starfour stareight',
    },
    hints: {
      light: 'corona limbside bead crescentm',
      shade: 'pierced starhole',
      shape: 'arms moons',
      symbol: 'startail',
    },
    suits: {
      field: 'haze haze void void middle edges fall',
      light: 'corner corner breath lowglow topwash drift aurora fullmoon horizon',
      shade: `${ANY.shade} hills hills peaks onepeak valley dunes pines cypress city tents camels shepherd threeway`,
      dust: 'stars stars glints fireflies',
      grace: `${ANY.grace} meteor meteors grazer comet stars brighten joined northern stardust leadingstar traveller`,
      mirror: 'water',
    },
    colors: [
      'lapis midnight indigo iris cobalt smalt murex vigil',
      'azurite moonstone frost woad amethyst hyacinth silver galilee',
    ],
    styles: 'glow clear',
  },
  fire: {
    tells: {
      light: 'candle candle fire fire fire flames flames flames wallfire candles coals torches lamps',
      symbol: 'flamethree candle',
    },
    hints: {
      light: 'step seams niche firering',
      dust: 'embers candlelift lanterns flames',
      symbol: 'flame flamewithin lamplit lampone',
    },
    inItsColors: 'seams coals fire flames wallfire firering candlelift flame flamethree flamewithin embers',
    suits: {
      field: `${ANY.field} smoke`,
      light: 'lowglow lowglow hearth hearth breath edge drift sidewash',
      shade: 'vignette lowdark lid mist',
      dust: 'fireflies',
      grace: `${ANY.grace} candle lanterns sparksup flamewakes tongues coals emberloop emberfall spark`,
    },
    colors: [
      'saffron amber oilLamp vermilion cinnabar ember honey',
      'rust madder goldLeaf beeswax ochre terracotta',
    ],
    styles: 'burn burn glow',
  },
  wind: {
    tells: {
      light: 'heartglow',
      shade: 'wings shelter onewing birds geese eagle',
      dust: 'seeds birds',
      symbol: 'dove dovebranch dovedown doveglide',
    },
    hints: {
      field: 'clouds',
      light: 'silver stormglow whirl',
      shade: 'starlings cirrus swirlc sail storm veil2',
      shape: 'plumel',
      dust: 'feathers wind',
    },
    inItsColors: 'heartglow',
    suits: {
      field: 'haze haze void rise fall clouds clouds',
      light: `${ANY.light} behind behind shafts dusk stormglow fullmoon slant`,
      shade: `${ANY.shade} hills`,
      grace: `${ANY.grace} feather feathers gust seed seeds ribbon bird birds swallows dovepasses gossamer`,
      mirror: 'glass',
    },
    colors: [
      'smalt frost moonstone woad silver hyacinth lapis beeswax',
      'cobalt azurite heather pearl galilee wheat sage coral',
    ],
    styles: 'glow clear',
  },
  land: {
    tells: {
      light: 'path',
      field: 'ridges',
      shade:
        'peaks onepeak footpath cracked stacks stones sandripple cairn furrows flockhill camels shepherd threeway pines cypress',
    },
    hints: { light: 'hill', shade: 'hills dunes valley pebbles cliffs terraces vineyard floes stepping' },
    inItsColors: 'path footpath stepping sandripple cracked furrows vineyard',
    suits: {
      field: 'haze haze void rise fall middle ridges',
      light: `${ANY.light} behind behind fullmoon`,
      shade: 'mist vignette lowdark lid cloud',
      dust: 'fireflies',
      grace: `${ANY.grace} pathlit footsteps horizon gust bird birds flock sweep`,
    },
    colors: [
      'wheat ochre terracotta clay amber honey beeswax rust',
      'olive sage moss jasper cedar brass oilLamp frankincense heather vermilion ember coral sunset smalt woad',
    ],
  },
  growing: {
    tells: {
      shade:
        'palms vine reeds wheat lilies fern ivy olive willow bamboo birch grass meadow sunflowers dandelion blossom roots sprout barley leafveins kelp hanging',
      shape: 'veins seedclock wheatear rosecurve treeline',
      dust: 'petals leaves blossoms maples fans leafturn petalsout',
      symbol: 'tree treewide treeroots treewind',
    },
    hints: {
      shade: 'grove branches branchwin furrows pads pines cypress vineyard',
      dust: 'seeds butterflies clocks',
    },
    suits: {
      light: `${ANY.light} behind behind shafts slant`,
      shade: `${ANY.shade} hills`,
      grace: `${ANY.grace} petals gust seed seeds butterfly petal leaf`,
    },
    colors: [
      'wheat malachite olive cedar emerald moss jasper honey',
      'beeswax goldLeaf saffron amber brass ochre adventRose wine fig pomegranate sunset coral verdigris jordan sage',
    ],
    styles: 'stand lost glow',
  },
  church: {
    tells: {
      light: 'tallwindow',
      shade:
        'gothic rose lancet2 lancet3 round1 round3 fanlight panes24 clere arcade columns nave temple steeple city',
      shape: 'glass tracery arcadel vaultline',
    },
    hints: {
      light: 'floorglass niche rosesoft curtainedge farwindows',
      shade:
        'window lancet panes9 halfcurtain branchwin smallhigh oculus shutters rainwin skylight venetian door fanvault dome coffers viaduct tower citywall roofs bedouin',
      shape: 'colline',
    },
    suits: {
      light: `${ANY.light} behind behind shafts slant slant corners threebeams skylightb veil`,
      grace: `${ANY.grace} windowlight glints ray shaft shafts sweep door prism halo`,
    },
    colors: [
      'amber ochre indigo wine frankincense iris stone vigil lapis',
      'moonstone beeswax goldLeaf honey wheat oilLamp tyrian murex amethyst adventRose fig madder pomegranate terracotta rust verdigris emerald clay sackcloth pearl bone silver',
    ],
  },
  quiet: {
    tells: { light: 'corner breath lowglow twoglow topwash sidewash hearth drift' },
    suits: {
      field: 'haze haze haze void middle slope rise fall',
      shade: 'vignette lowdark lid',
      dust: '',
      grace: `${ANY.grace} emberfall twins brighten traveller ray sweep halo horizon feather petal gossamer`,
      finish: 'thin haze',
    },
    colors: [
      'smalt moonstone galilee vigil hyacinth sage heather',
      'frankincense lapis midnight indigo azurite frost woad beeswax wheat oilLamp amethyst iris fig verdigris cedar jordan tidepool linen stone pearl silver',
    ],
  },
};

export const words = (keys: string | undefined): string[] => (keys ? keys.split(' ') : []);

const HORIZON =
  'dusk moonpath hill sunpillar horizon path river nightcloud greendusk wetstreet morningstar sparkle';
const ANCHORS = 'anchor anchorslim anchorcross anchorrope';
const BOATS = 'rowing boat boatfull boatslant boatpaper';
/**
 * What does not go together, whatever the theme: what stands first with any of the rest. Water seen from above or from
 * below has no horizon and no shore, one horizon is enough, a river is lost on a ground that is water itself, and what is
 * small or faint behind particles. A symbol does not stand before figures, nor a candle before a candle.
 */
const CLASHES = (
  [
    [
      { dust: 'fish bubbles pearls' },
      {
        field: 'ridges',
        light: HORIZON,
        shade: 'hills lighthouse',
        symbol: BOATS,
        mirror: 'water',
      },
    ],
    [{ shade: 'wavebands caustic ripple pads stepping sandripple footpath' }, { light: HORIZON }],
    [
      { field: 'ridges' },
      { shade: 'wavebands caustic ripple islands lighthouse', shape: 'wheel ripplepair wavestack' },
    ],
    [{ mirror: 'water' }, { light: `${HORIZON} ringlit surface`, symbol: ANCHORS }],
    [{ light: 'river path' }, { field: 'water strata' }],
    [{ light: 'river path dusk moonpath sparkle tallwindow' }, { dust: 'pollen dust mist' }],
    [{ dust: 'pollen dust fireflies' }, { light: 'heartglow', shade: 'birds geese' }],
    [{ shade: 'lighthouse' }, { symbol: `${ANCHORS} ${BOATS} fishwhole` }],
    [{ symbol: 'thorns thornsround thornstwo thornsopen' }, { light: 'hill' }],
    [
      { symbol: 'star starfour stareight startail' },
      { light: 'star fullmoon comet', shade: 'pines cypress city tents camels shepherd threeway' },
    ],
    [
      { symbol: 'flame flamethree flamewithin candle lamplit lampone' },
      { light: 'candle candles fire flames wallfire firering lamps niche torches' },
    ],
  ] satisfies [Keys, Keys][]
).map((sides) =>
  sides.map((keys: Keys) =>
    Object.entries(keys).map(([layer, its]) => [layer as OptionLayer, new Set(words(its))] as const),
  ),
);
export const clashes = (parts: { [layer in OptionLayer]?: string }): boolean =>
  CLASHES.some((sides) => sides.every((side) => side.some(([layer, keys]) => keys.has(parts[layer]!))));

/** The palette nearest to these colours, so that colours of one's own have a theme too. */
function paletteOf(colors: GeneratedSpec['colors']): string {
  const at = colors.join().toLowerCase();
  let id = PALETTE_ID.get(at);
  if (id === undefined) {
    const far = (other: GeneratedSpec['colors']) => {
      const [a, b] = [oklab(colors[1]), oklab(other[1])];
      return Math.hypot(a[0]! - b[0]!, a[1]! - b[1]!, a[2]! - b[2]!);
    };
    id = Object.entries(PALETTE).sort(([, a], [, b]) => far(a) - far(b))[0]![0];
  }
  return id;
}
const PALETTE_ID = new Map(Object.entries(PALETTE).map(([id, colors]) => [colors.join(), id]));

/** For each option, as "light moonpath", the themes it tells, and those of which it does so only in their colours. */
export const TOLD_BY = new Map<string, { always: Theme[]; inColors: Theme[] }>();
for (const theme of THEMES) {
  const { tells, hints = {}, inItsColors } = PARTS[theme];
  for (const [layer, keys] of [...Object.entries(tells), ...Object.entries(hints)])
    for (const key of new Set(words(keys))) {
      const told = TOLD_BY.get(`${layer} ${key}`) ?? { always: [], inColors: [] };
      told[words(inItsColors).includes(key) ? 'inColors' : 'always'].push(theme);
      TOLD_BY.set(`${layer} ${key}`, told);
    }
}

const COLORS = new Map(THEMES.map((t) => [t, PARTS[t].colors.map((ids) => new Set(words(ids)))]));
export const suitsColors = (theme: Theme, colors: GeneratedSpec['colors']): boolean =>
  COLORS.get(theme)!.some((ids) => ids.has(paletteOf(colors)));
/** Whether they are of the first of its colours, which some options need to tell it. */
export const inItsColors = (theme: Theme, colors: GeneratedSpec['colors']): boolean =>
  COLORS.get(theme)![0]!.has(paletteOf(colors));

const LARGE = ['field', 'light', 'shade', 'shape', 'dust', 'symbol'] as const;
/** The layers that tell the theme in this picture. */
export function tellersOf(spec: GeneratedSpec, theme: Theme): OptionLayer[] {
  return LARGE.filter((layer) => {
    const told = TOLD_BY.get(`${layer} ${shows(spec, layer)}`);
    return (
      told?.always.includes(theme) || (told?.inColors.includes(theme) && inItsColors(theme, spec.colors))
    );
  });
}

/** Whether the picture is about the theme, for everybody to see. */
export function hasTheme(spec: GeneratedSpec, theme: Theme): boolean {
  const told = tellersOf(spec, theme).length > 0;
  if (theme !== 'quiet' || !told) return told;
  // Quiet is what has nothing else in it.
  return (
    spec.energy <= STILL &&
    !shows(spec, 'shape') &&
    !shows(spec, 'symbol') &&
    !spec.dust &&
    (!spec.shade || words(PARTS.quiet.suits.shade).includes(spec.shade))
  );
}
/** A picture that moves more than this is not quiet. */
export const STILL = 0.3;
