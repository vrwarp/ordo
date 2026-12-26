/**
 * What a generated background can be about (design/32 "Finding one"): the themes a person can ask the finder for, and the
 * options that make a picture of each. Judged by eye from the drawn options, not by their names: "A flat sheet of light"
 * is a dark sea, and "Oil on water" has nothing of water. Then two people were shown sets without a word of what they
 * were: they knew every theme, and what they took for something else is told by no theme any more or only a hint.
 *
 * A picture is about a theme when a large part of it tells the theme at one look, in a small still too. The rest only has
 * to go with it. For the picker's search; the finder's own pictures are ideas.ts.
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
  /** Tells the theme. The ground, the grace note and the mirror only add to it: they are too faint alone. */
  shows: Keys;
  /** Of these, what tells it only in `colors`: in blue "A winding path" is a river, in brown a path. */
  inItsColors?: string;
  colors?: string;
};

const PARTS: Record<Theme, Parts> = {
  cross: {
    shows: {
      shade: 'crossslit slit thorns',
      shape: 'nestcross celticc jerusalem',
      symbol:
        'cross crossslim crossflared crossopen three threeslim threelow rugged ruggedcloth branches threerugged threeruggedrise threeruggedcloth thorns thornsround thornstwo thornsopen greek greekround threeleaning ruggedlean threeruggedlean',
      light: 'beams briar',
    },
  },
  light: {
    shows: {
      light:
        'behind shafts slant spot fanup onebeam threebeams corners highrow through horizon hill dusk sunpillar corona skylightb spread pinwheel pillar search lighthouse stagerow sundogs overhead greendusk tallwindow gap',
      shade: 'darkrays colonnade',
      shape: 'sunburst fan floor',
    },
    inItsColors: 'dusk',
    colors: 'goldLeaf honey saffron beeswax sunset amber lapis iris',
  },
  water: {
    shows: {
      light:
        'river path dusk moonpath sparkle surface glassdrops nightcloud sheet seabed underlit fallslit finefall tideline swells ringlit wellwater wetstreet',
      shade:
        'footpath islands ripple wavebands waves shoal drops caustic rain bridge pads stepping sandripple',
      shape: 'wheel ripplepair wavestack rings shipl',
      dust: 'bubbles pearls rain slantrain fish drops wind boats',
      symbol:
        'anchor anchorslim anchorcross anchorrope fishwhole rowing boat boatfull boatslant boatpaper fishing fishingnet fishingtwo',
      field: 'water strata',
    },
    inItsColors:
      'dusk sheet nightcloud seabed path wavebands caustic footpath stepping sandripple wavestack water strata underlit fallslit tideline swells waves wind rain slantrain drops',
    colors: 'cobalt azurite smalt frost jordan',
  },
  night: {
    shows: {
      light: 'star milky fullmoon moonpath morningstar aurora cluster comet corona limbside bead crescentm',
      shape: 'stars gueststar arms moons',
      dust: 'starturn starsout stars galaxy',
      symbol: 'star starfour stareight startail',
      shade: 'pierced starhole',
    },
  },
  fire: {
    shows: {
      light: 'candle fire flames wallfire candles coals torches lamps step seams niche firering',
      symbol: 'flamethree candle flame flamewithin lamplit lampone',
      dust: 'embers candlelift lanterns flames',
    },
    inItsColors: 'seams coals fire flames wallfire firering candlelift flame flamethree flamewithin embers',
    colors: 'saffron amber oilLamp vermilion cinnabar ember honey',
  },
  wind: {
    shows: {
      light: 'heartglow silver stormglow whirl',
      shade: 'wings shelter onewing birds geese eagle starlings cirrus swirlc sail storm veil2',
      dust: 'seeds birds feathers wind',
      symbol: 'dove dovebranch dovedown doveglide',
      field: 'clouds',
      shape: 'plumel',
    },
    inItsColors: 'heartglow',
    colors: 'smalt frost moonstone woad silver hyacinth lapis beeswax',
  },
  land: {
    shows: {
      light: 'path hill',
      field: 'ridges',
      shade:
        'peaks onepeak footpath cracked stacks stones sandripple cairn furrows flockhill camels shepherd threeway pines cypress hills dunes valley pebbles cliffs terraces vineyard floes stepping',
    },
    inItsColors: 'path footpath stepping sandripple cracked furrows vineyard',
    colors: 'wheat ochre terracotta clay amber honey beeswax rust',
  },
  growing: {
    shows: {
      shade:
        'palms vine reeds wheat lilies fern ivy olive willow bamboo birch grass meadow sunflowers dandelion blossom roots sprout barley leafveins kelp hanging grove branches branchwin furrows pads pines cypress vineyard',
      shape: 'veins seedclock wheatear rosecurve treeline',
      dust: 'petals leaves blossoms maples fans leafturn petalsout seeds butterflies clocks',
      symbol: 'tree treewide treeroots treewind',
    },
  },
  church: {
    shows: {
      light: 'tallwindow floorglass niche rosesoft curtainedge farwindows',
      shade:
        'gothic rose lancet2 lancet3 round1 round3 fanlight panes24 clere arcade columns nave temple steeple city window lancet panes9 halfcurtain branchwin smallhigh oculus shutters rainwin skylight venetian door fanvault dome coffers viaduct tower citywall roofs bedouin',
      shape: 'glass tracery arcadel vaultline colline',
    },
  },
  quiet: {
    shows: {
      light: 'corner breath lowglow twoglow topwash sidewash hearth drift',
    },
  },
};
/** The shadows that say nothing, and so are quiet too. */
const QUIET_SHADES = 'vignette lowdark lid';
/** A picture that moves more than this is not quiet. */
const STILL = 0.3;

const has = (keys: string | undefined, key: string) => !!keys && keys.split(' ').includes(key);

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

const LARGE = ['field', 'light', 'shade', 'shape', 'dust', 'symbol'] as const;
/** Whether the picture is about the theme, for everybody to see. */
export function hasTheme(spec: GeneratedSpec, theme: Theme): boolean {
  const { shows: tells, inItsColors, colors } = PARTS[theme];
  const told = LARGE.some((layer) => {
    const key = shows(spec, layer);
    if (!key || !has(tells[layer], key)) return false;
    return !has(inItsColors, key) || has(colors, paletteOf(spec.colors));
  });
  if (theme !== 'quiet' || !told) return told;
  // Quiet is what has nothing else in it.
  return (
    spec.energy <= STILL &&
    !shows(spec, 'shape') &&
    !shows(spec, 'symbol') &&
    !spec.dust &&
    (!spec.shade || has(QUIET_SHADES, spec.shade))
  );
}
