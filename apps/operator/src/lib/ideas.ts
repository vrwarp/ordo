/**
 * What the finder has to show (design/32 "Finding one"): ideas with a name, each with many versions, and which of them
 * suit the words of a song. An idea is chosen by what the song says, its version by lot. Pure, offline, the same answer
 * for the same words and the same luck.
 */
import type { GeneratedSpec } from '@ordo/domain';
import { MOTION_RECIPE } from '@ordo/renderer/motion/size.ts';
import { themePoints, themesOf } from './themeWords.ts';

export type Feeling = 'quiet' | 'joy' | 'majesty' | 'sorrow';
/** Numbers from 0 up to 1. */
export type Luck = () => number;

/** The colours by what they feel like: ground, body and light. */
const COLORS: Record<Feeling, Record<string, GeneratedSpec['colors']>> = {
  quiet: {
    mint: ['#06241e', '#2c9a78', '#ffe0b8'],
    pearl: ['#1c2638', '#7088a8', '#ffecd0'],
    sage: ['#0c1c18', '#5a8a70', '#ffe8c0'],
    sand: ['#1c1626', '#a88860', '#ffeccc'],
    morning: ['#142850', '#6a78c8', '#ffc890'],
    lilac: ['#120a34', '#6a50b8', '#ffc0b0'],
    teal: ['#03181e', '#12707a', '#ffb888'],
    rosenight: ['#050a30', '#3040d0', '#ffa0a8'],
    sea: ['#021a30', '#0878a8', '#ffd0a0'],
    amber: ['#140c14', '#7a4a30', '#ffcf90'],
  },
  joy: {
    peach: ['#2a1426', '#d07860', '#ffe0a8'],
    sky: ['#0a1a4a', '#3a78d8', '#ffe2b0'],
    dayblue: ['#0c2450', '#5090d0', '#fff0c0'],
    coral: ['#200a28', '#c04858', '#ffc890'],
    gold: ['#160a20', '#9a5414', '#ffd880'],
    rosegold: ['#241018', '#b0606c', '#ffe0b8'],
    aqua: ['#062430', '#30a0a8', '#fff0c8'],
    forest: ['#04180e', '#107048', '#ffe08a'],
  },
  majesty: {
    honey: ['#1e1008', '#c07820', '#fff0b0'],
    violet: ['#140830', '#7848c8', '#ffd0e8'],
    dawn: ['#050c30', '#2c50d8', '#ff7a48'],
    jade: ['#04201c', '#108868', '#d8ffd0'],
    royal: ['#12062c', '#6a2c90', '#ffb070'],
    deep: ['#021a30', '#0878a8', '#ffd0a0'],
    ember: ['#14080c', '#a03c1c', '#ffc060'],
    dayblue: ['#0c2450', '#5090d0', '#fff0c0'],
  },
  sorrow: {
    steel: ['#080c18', '#34506e', '#f0c8a8'],
    silver: ['#10141c', '#606c80', '#f4f0ff'],
    plum: ['#12062c', '#6a2c90', '#ffb070'],
    pine: ['#04141a', '#185c58', '#ffc078'],
    wine: ['#1a0618', '#8a2444', '#ff9a5c'],
    embernight: ['#060a38', '#7c2844', '#ff9a40'],
    ember: ['#14080c', '#a03c1c', '#ffc060'],
  },
};
const ONLY: Record<string, string> = {
  green: 'mint sage teal forest jade pine aqua',
  warm: 'amber peach gold rosegold coral honey ember wine embernight sand royal plum',
  water:
    'mint pearl sage teal rosenight sea lilac morning sky dayblue aqua deep jade violet dawn steel silver pine plum',
  night:
    'rosenight sea teal lilac morning pearl sky dayblue violet dawn jade deep steel silver plum pine royal',
};
const ENERGY: Record<Feeling, [number, number]> = {
  quiet: [0.3, 0.45],
  joy: [0.5, 0.65],
  majesty: [0.45, 0.6],
  sorrow: [0.25, 0.38],
};
/**
 * name | subject | feelings (q j m s) | colours | what it is made of. A list with commas is a lot, "-" nothing.
 * side, near, far, edge, air: where the symbol stands; place: how large the shadow or the shape is that stands at a side.
 */
const TABLE = `
Cross before the sun|cross|qjms||symbol=crossslim,cross,rugged,ruggedlean light=hill side
Cross at the last light|cross|qjms||symbol=crossslim,cross,rugged,ruggedlean light=dusk side
Cross in rays of light|cross|qjm||symbol=crossslim,cross,rugged light=behind side
Cross by the moonlit sea|cross|qms|water|symbol=crossslim,cross,rugged light=moonpath side
Cross under a star|cross|qjm||symbol=crossslim,cross light=star field=fall side
Cross in falling light|cross|qjm||symbol=crossslim,cross,rugged light=shafts side
Cross in the clouds|cross|qjms||symbol=crossslim,cross light=hill field=clouds side
Cross in the storm|cross|s||symbol=crossslim,cross,rugged,ruggedlean light=hill field=fall shade=storm side
Cross by the river|cross|qjm||symbol=crossslim,cross light=river side
Cross of light|cross|qjm||symbol=crossslim,cross,crossflared symbolStyle=clear,line,glow light=behind near
Three crosses far off|cross|qjms||symbol=threerugged,threeleaning,threeruggedrise,threelow light=greendusk far=.2
One cross far off|cross|qjms||symbol=cross,rugged,ruggedlean light=greendusk far=.26
Cross on the hills|cross|qjms||symbol=crossslim,cross,rugged shade=hills,dunes light=dusk field=fall far=.34
Cross by the water|cross|qjms|water|symbol=crossslim,cross,rugged symbolStyle=afloat light=dusk field=fall far=.42
Cross in the evening|cross|qs||symbol=crossslim,cross,rugged light=layers side
Cross before the northern lights|cross|m|night|symbol=crossslim,cross light=aurora field=void side
Cross at break of day|easter|jm||symbol=crossslim,cross light=horizon field=limb side
Cross with the cloth|easter|jm||symbol=ruggedcloth light=hill side
Three crosses at sunrise|easter|jm||symbol=threerugged,threeruggedcloth light=dusk field=rise far=.2
Breaking day|easter|jm||light=horizon field=limb
Sunrise|easter|jm||light=dusk field=rise shade=-,mist
Light through the gap|easter|jm||light=through field=void
River|water|qjms||light=river field=haze,rise
Under the surface|water|qjms|water|light=surface field=fall,haze
Long swells|water|qm||light=swells field=haze,fall
Moon on the sea|water|qms|water|light=moonpath field=void
Sun on the sea|water|j||light=moonpath field=rise,haze
Tide coming in|water|qj||light=tideline
Sheet of light on the sea|water|qm||light=sheet field=fall
Islands|water|q||light=dusk shade=islands field=fall
Lights on the water|water|q||light=wetstreet
Boat at the last light|water|qjs||symbol=boatslant,fishing symbolStyle=afloat light=dusk field=fall far=.22
Boat in the storm|water|s||symbol=boatslant symbolStyle=afloat light=dusk shade=storm field=fall far=.2
Star over the hills|night|qj||light=star shade=hills field=fall
Star over pines|night|q|night|light=star shade=pines field=fall
Star above the clouds|night|qm||light=star field=clouds
Crescent moon|night|q||light=crescentm field=clouds,fall shade=-,hills
Full moon in mist|night|qs||light=fullmoon field=clouds shade=-,storm
Northern lights|night|jm||light=aurora field=void
High clouds at night|night|qs|night|light=nightcloud
Dark before dawn|night|s||light=greendusk shade=storm field=fall
Ring of the eclipse|night|ms||light=corona,bead field=void
Light from above|light|jm||light=shafts field=haze,fall
Great rays|light|jm||light=behind shade=darkrays
Beams from both corners|light|m||light=corners
Three beams|light|m||light=threebeams field=haze,void
Beam across the dark|light|s||light=slant field=void
Column above the sun|light|jm||light=sunpillar field=fall
Edge of a great sphere|light|m||light=limbside field=void
Pillar of light|light|m||light=pillar
Slow breath|light|qj||light=breath
Low glow|light|qs||light=lowglow
Light from one side|light|qs||light=sidewash
Glow from each side|light|qj||light=twoglow
Light at the edges|light|qm||light=edge
Light like mist|light|q||light=topwash
Fold upon fold of hills|land|qjm||field=ridges light=dusk,behind,hill
Great mountains|land|m||shade=peaks light=dusk,behind,topwash
One great mountain|land|m||shade=onepeak light=dusk field=rise
Hills|land|qj||shade=hills light=dusk,behind field=haze,rise
Dunes|land|qs|warm|shade=dunes light=dusk,greendusk field=rise,fall
Between the cliffs|land|s||shade=cliffs light=behind
Deep valley|land|s||shade=valley light=topwash
Light through leaves|growing|qj|green|shade=willow,fern light=shafts,behind field=fall
Grass in the wind|growing|qj||shade=grass light=dusk field=rise
Standing corn|growing|jm|warm|shade=wheat,barley light=dusk field=rise
Meadow|growing|j||shade=meadow,lilies light=dusk field=rise
Spreading tree|growing|qj||symbol=treewide symbolStyle=stand light=greendusk field=fall,rise far=.42
Window beam|church|qj||light=tallwindow field=void
Skylight|church|qm||light=skylightb field=haze,void
Lamp in a niche|church|q|warm|light=niche field=void
Glass on the floor|church|jm||light=floorglass field=void
One candle|fire|qs|warm|light=candle
Many candles|fire|qj|warm|light=candles field=void
Flames|fire|m|warm|light=flames field=haze,void
Fire along the ground|fire|m|warm|light=wallfire field=void
Firelight|fire|qs|warm|light=hearth
Sea of cloud|wind|qjm||field=clouds light=behind,dusk,topwash
Layers of evening|wind|q||light=layers
Fine threads of wind|wind|qj||light=fibre
Hanging light|wind|q||light=curtain
Breaking clouds|wind|jm||field=clouds light=shafts
Bow in the clouds|wind|j|water|light=bow field=clouds
Ribbons|colour|qjm||light=ribbons
Drifting colours|colour|qjms||light=drift field=haze,void
Folds of cloth|colour|qjms||light=sidewash field=silk
Leaks of colour|colour|j||light=leaks
Soft stripes|colour|q||light=softstripes
Sheep on the hill|land|qj||shade=flockhill light=behind,dusk
Travellers|land|qms||shade=threeway,camels,walker light=dusk,behind field=fall
Someone in prayer|quiet|qs||shade=kneeling light=dusk,behind field=fall
People gathered|church|jm||shade=gather light=behind,shafts
Between columns|church|qm||shade=columns light=behind,shafts
Curtain drawn back|easter|jm||shade=parted light=behind
Canyon of light|land|ms||shade=canyon light=behind,topwash
Tents at evening|land|q||shade=tents light=dusk,star field=fall
Path through the hills|land|qj||shade=footpath light=behind,topwash
Stepping stones|water|q|water|shade=stepping light=behind,topwash
Ploughed field|growing|qj||shade=furrows,vineyard light=behind,dusk
Terraces|land|q||shade=terraces light=topwash,behind
Ripples in sand|land|qs|warm|shade=sandripple light=behind,topwash
Tall trees|growing|qm||shade=grove,bamboo light=behind,shafts
Cypresses|growing|qs||shade=cypress light=dusk,greendusk field=fall
Blossom branch|growing|qj||shade=blossom,branches light=behind,corner
Rings on the water|water|q|water|shade=ripple light=topwash,behind
Into the deep|water|s|water|shade=deep light=surface field=fall
Rain and light|water|s|water|shade=rain light=behind,topwash
Slow waves|water|qm|water|shade=wavebands light=behind,topwash
Smoke rising|fire|s|warm|shade=smoke light=behind
Gauze in the wind|wind|q||shade=gauze,veil2 light=behind,sidewash
Boats|water|qj||symbol=boat,boatfull,fishingnet,fishingtwo symbolStyle=afloat light=dusk field=fall far=.22
Trees in the wind|growing|qs||symbol=treewind,tree,bush symbolStyle=stand light=greendusk field=fall far=.4
Fan of light|light|jm||shape=fan light=lowglow
Fine rays|light|jm||shape=sunburst light=topwash
One great arc|light|qm||shape=bigarc light=topwash,lowglow
Level lines of light|water|q||shape=levels light=topwash
Joined stars|night|qj|night|shape=stars light=corner field=void
Rays from below|light|jm||light=fanup
Through high windows|church|jm||light=highrow
Morning star|night|qj||light=morningstar field=fall
Seven stars|night|q|night|light=cluster field=fall
Rings of light|light|qj||light=spreading,wellwater
Windows lit at night|night|q|warm|light=farwindows field=void
Light behind the clouds|wind|m||light=heartglow field=clouds
Lanterns going up|night|qj||dust=lanterns light=lowglow field=fall
Lamps out of focus|colour|j||dust=lamps,hex light=corner
Fireflies|growing|q||dust=fireflies light=lowglow,corner field=fall
Snow falling|wind|qj|water|dust=snow,crystals light=topwash
Sparks going up|fire|jm|warm|dust=embers light=lowglow field=fall
Shepherd at the side|land|qj||shade=shepherd light=dusk,behind place=.8
Lighthouse|water|qsj||shade=lighthouse light=dusk,behind field=fall place=.85
Church on the hill|church|qj||shade=steeple light=dusk,behind field=fall place=.75
A seedling|growing|qj||shade=sprout light=dusk,behind place=.9
A traveller|land|qs||shade=walker light=dusk,behind field=fall place=1.3
A bird over the sea|wind|jq||shade=eagle light=dusk,moonpath field=fall place=.8
Church windows|church|qm||shade=gothic,lancet3,round1 light=behind place=.95 dust=dust
Leaning window light|church|qj||shade=panes9,branchwin,skylight light=behind,sidewash place=.9
Deep dome|church|m||shade=dome light=behind place=1.2
Way out of the dark|easter|sm||shade=cave light=behind place=1.3 dust=dust
Great halo|light|qm||shape=halo light=corner,lowglow place=1.5
Orbits|night|qm|night|shape=orbits light=corner field=void place=1.3
Guiding star|night|qj|night|shape=gueststar light=lowglow field=void place=1.1
Tree of light|growing|jq||shape=treeline light=corner,lowglow place=1.1
Two circles of light|colour|qm||shape=vesica light=corner,lowglow place=1.6
Leaf of light|growing|qj||shape=veins light=corner,lowglow place=1.5
Spiral of light|colour|qj||shape=golden,nautilus light=corner,lowglow place=1.5
Galaxy|night|qm|night|shape=arms light=corner field=void place=1.8
Anchor|water|qsj|water|symbol=anchorslim symbolStyle=lost light=dusk,moonpath edge
Dove in the light|wind|qj||symbol=doveglide,dovedown symbolStyle=glow light=behind,shafts air
Lampstand|fire|qm|warm|symbol=lampstand,lampstraight symbolStyle=glow light=lowglow,corner edge
Tree with deep roots|growing|qms||symbol=treeroots,tree symbolStyle=lost,glow light=dusk,lowglow edge
Folded light|light|jm||light=ribbons,shafts mirror=sides
Light through a drop|water|qj||light=shafts,ribbons mirror=drop
Swirling light|colour|jm||light=ribbons,shafts mirror=swirl
Behind old glass|church|q||light=shafts,ribbons mirror=glass,reeded
Tilted horizon|land|js||light=dusk field=fall mirror=tilt
Wide ribbons|wind|qj||light=ribbons mirror=wide
Peaks of light|land|m||light=ribbons,shafts mirror=screen
Clouds and moonlight|night|qs|night|light=moonpath field=clouds
Sheep under a star|night|qj|night|shade=flockhill light=star field=fall
Sheep under the moon|night|q|night|shade=flockhill light=crescentm field=fall
Reeds at dusk|water|qs||shade=reeds,wheat light=dusk field=fall
Path to the light|land|jm||shade=footpath light=dusk field=rise
Snow at night|night|q|night|dust=snow light=fullmoon field=fall
Lanterns over the sea|night|jq||dust=lanterns light=dusk field=fall
Embers in the dark|fire|sm|warm|dust=embers light=lowglow field=void
Doors of light|easter|jm||shade=door light=behind place=1.2 dust=dust
`;

const FEELINGS: Record<string, Feeling> = { q: 'quiet', j: 'joy', m: 'majesty', s: 'sorrow' };
export type Idea = {
  name: string;
  /** Its subject: a theme, 'easter' or 'colour'. */
  kind: string;
  feels: Feeling[];
  only?: string;
  parts: [string, string[]][];
  /** What it looks like from afar: two of one look do not stand side by side. */
  look: string;
};
export const IDEAS: Idea[] = TABLE.trim()
  .split('\n')
  .map((line) => {
    const [name, kind, feels, only, made] = line.split('|') as [string, string, string, string, string];
    const parts = made.split(' ').map((x): [string, string[]] => {
      const [k, v] = x.split('=') as [string, string | undefined];
      return [k, (v ?? '').split(',')];
    });
    const part = (k: string) => parts.find((x) => x[0] === k)?.[1].join();
    const look = part('shade') ?? part('shape') ?? part('dust') ?? part('light') ?? '';
    return { name, kind, feels: [...feels].map((c) => FEELINGS[c]!), only: only || undefined, parts, look };
  });

const any = <T>(list: readonly T[], luck: Luck): T => list[Math.floor(luck() * list.length)]!;
const round = (n: number, by = 100) => Math.round(n * by) / by;
/** Shadows that have no foot on the ground, and windows, which the light must be behind. */
const AIRY = /^(eagle|rose|dome|cave|skylight|panes9|branchwin)$/;
const WINDOW = /^(gothic|lancet3|round1|rose|panes9|branchwin|skylight|dome|cave|door)$/;

/**
 * One version of the idea in this feeling, everything by lot. No colour of `not`, and of two colours the one that
 * `shown` has less often.
 */
export function version(
  idea: Idea,
  feeling: Feeling,
  luck: Luck,
  not: readonly string[] = [],
  shown: ReadonlyMap<string, number> = new Map(),
): GeneratedSpec {
  const feel = idea.feels.includes(feeling) ? feeling : any(idea.feels, luck);
  const allowed = idea.only && ONLY[idea.only]!.split(' ');
  const all = Object.entries(COLORS[feel]);
  const suits = all.filter(([name]) => !allowed || allowed.includes(name));
  const list = (suits.length ? suits : all).map(([, colors]) => colors);
  const free = list.filter((c) => !not.includes(c[1]));
  const [one, two] = [any(free.length ? free : list, luck), any(free.length ? free : list, luck)];
  const colors = (shown.get(two[1]) ?? 0) < (shown.get(one[1]) ?? 0) ? two : one;
  const [lo, hi] = ENERGY[feel];
  const side = luck() < 0.5 ? -1 : 1;
  const s: GeneratedSpec = {
    v: MOTION_RECIPE,
    finish: 'haze',
    field: 'haze',
    colors: [...colors],
    energy: round(lo + luck() * (hi - lo)),
    sun: round(0.5 + side * (0.1 + luck() * 0.22)),
    x: 0,
    seed: Math.floor(luck() * 1e4),
  };
  const symbol = (x: number, y: number, height: number, sun: number, style = 'lost') =>
    Object.assign(s, { symbolStyle: s.symbolStyle ?? style, x, y, height, sun });
  for (const [k, options] of idea.parts) {
    const o = any(options, luck);
    if (k === 'side') symbol(side * (0.56 + luck() * 0.08), -0.5, 0.96, 0.5 + side * 0.15);
    else if (k === 'near') symbol(side * (0.56 + luck() * 0.08), -0.4, 0.85, 0.5 + side * 0.15);
    else if (k === 'edge')
      symbol(side * (0.6 + luck() * 0.06), -0.36, 0.68, 0.5 + side * (luck() * 0.3 - 0.1));
    else if (k === 'air')
      symbol(side * (0.58 + luck() * 0.06), -0.12 + luck() * 0.1, 0.32 + luck() * 0.08, 0.5 + side * 0.2);
    else if (k === 'far') {
      const y = s.symbolStyle === 'afloat' ? -0.22 : s.light === 'dusk' ? -0.28 : -0.305;
      const x = side * (0.5 + luck() * 0.12);
      symbol(x, y, Number(o) * (0.9 + luck() * 0.25), 0.5 + side * (luck() * 0.36 - 0.26), 'stand');
    } else if (k === 'place') {
      const size = Number(o) * (0.92 + luck() * 0.16);
      const shade = s.shade ?? '';
      const y = shade === 'eagle' ? 0.12 : shade && !AIRY.test(shade) ? -0.5 + 0.5 * size : 0;
      s.place = [round(side * (0.56 + luck() * 0.08)), round(y, 1000), round(size)];
      s.sun = 0.5 + (WINDOW.test(shade) ? side * 0.3 : -side * (0.05 + luck() * 0.2));
    } else if (o !== '-') Object.assign(s, { [k]: o });
  }
  for (const k of ['x', 'y', 'sun', 'height'] as const) if (s[k] !== undefined) s[k] = round(s[k]);
  return s;
}

const LAYERS = ['light', 'shade', 'shape', 'dust', 'symbol', 'mirror'] as const;
const SET_BY = { side: 'lost', near: '', edge: '', air: '', far: 'stand' } as const;
/** The idea that a recipe is a version of; undefined for one of the mixer. */
export function ideaOf(spec: GeneratedSpec): Idea | undefined {
  return IDEAS.find((idea) => {
    const has = new Map(idea.parts);
    const fits = (k: 'field' | (typeof LAYERS)[number], none: string) =>
      (has.get(k) ?? [none]).includes(spec[k] ?? '-');
    const style = has.get('symbolStyle');
    const stands = Object.keys(SET_BY).some((k) => has.has(k));
    return (
      fits('field', 'haze') &&
      LAYERS.every((k) => fits(k, '-')) &&
      (!style || style.includes(spec.symbolStyle ?? '')) &&
      (!has.has('side') || spec.y === -0.5) &&
      (!has.has('far') || (spec.height ?? 1) < 0.55) &&
      (stands || !spec.symbol) &&
      has.has('place') === !!spec.place
    );
  });
}

/** Words that name a picture, with the ideas that show it: the rarer picture first, as of two equal ones the first is taken. */
const PICTURES: [string, RegExp, string[], RegExp?][] = [
  ['an anchor', /\banchor(s|ed)?\b/gi, ['Anchor']],
  ['a lighthouse', /\blighthouse\b/gi, ['Lighthouse']],
  ['the rainbow', /\brainbow\b/gi, ['Bow in the clouds']],
  [
    'a shepherd',
    /\b(shepherds?|sheep|flocks?|pastures?)\b/gi,
    ['Shepherd at the side', 'Sheep on the hill', 'Sheep under the moon', 'Sheep under a star'],
  ],
  [
    'snow',
    /\bsnow\b/gi,
    ['Snow falling', 'Snow at night'],
    /\b(white|whiter|stains?|stained|crimson|scarlet|washed|blood)\b/i,
  ],
  [
    'a lamp',
    /\b(lamp|lamps|lampstand|candles?)\b/gi,
    ['Lampstand', 'One candle', 'Many candles', 'Lamp in a niche'],
  ],
  [
    'a boat',
    /\b(boats?|ships?|sails?|captain)\b/gi,
    ['Boats', 'Boat at the last light', 'Boat in the storm'],
  ],
  [
    'the desert',
    /\b(deserts?|wilderness)\b/gi,
    ['Dunes', 'Ripples in sand', 'Travellers', 'Tents at evening'],
  ],
  [
    'the harvest',
    /\b(harvest|wheat|corn|sheaves|sow)\b/gi,
    ['Standing corn', 'Ploughed field', 'Reeds at dusk'],
  ],
  ['a seed', /\b(seeds?|soil|sprouts?|grow|grows)\b/gi, ['A seedling', 'Ploughed field']],
  [
    'flowers',
    /\b(flowers?|lil(y|ies)|bloom|blossoms?|roses|meadows?)\b/gi,
    ['Blossom branch', 'Meadow', 'Light through leaves'],
  ],
  ['the fields', /\b(grass|fields?|reeds?)\b/gi, ['Grass in the wind', 'Meadow', 'Reeds at dusk']],
  [
    'a tree',
    /\b(trees?|forest|woods|woodlands|branches|roots|leaves|vine|garden|gardens)\b/gi,
    [
      'Spreading tree',
      'Tree with deep roots',
      'Trees in the wind',
      'Tall trees',
      'Tree of light',
      'Leaf of light',
      'Light through leaves',
    ],
  ],
  ['a bird', /\b(birds?|dove|sparrows?|eagles?)\b/gi, ['A bird over the sea', 'Dove in the light']],
  [
    'the moon',
    /\b(moon|moonlight)\b/gi,
    [
      'Moon on the sea',
      'Crescent moon',
      'Full moon in mist',
      'Clouds and moonlight',
      'Cross by the moonlit sea',
    ],
  ],
  ['rain', /\b(rain|raining)\b/gi, ['Rain and light', 'Bow in the clouds', 'Breaking clouds']],
  ['the veil', /\b(veil|curtain)\b/gi, ['Curtain drawn back', 'Folds of cloth']],
  ['a door', /\b(doors?|gates?)\b/gi, ['Doors of light', 'Light through the gap']],
  ['prayer', /\b(kneel(ing)?|pray(er|ing)?)\b/gi, ['Someone in prayer']],
  [
    'the valley',
    /\bvalleys?\b/gi,
    ['Deep valley', 'Canyon of light', 'Between the cliffs', 'Path through the hills'],
  ],
  [
    'the stars',
    /\b(stars?|galax(y|ies)|starry|starlight)\b/gi,
    [
      'Star over the hills',
      'Star over pines',
      'Star above the clouds',
      'Joined stars',
      'Morning star',
      'Seven stars',
      'Galaxy',
      'Guiding star',
      'Sheep under a star',
      'Cross under a star',
    ],
  ],
  [
    'fire',
    /\b(fires?|flames?|flaming|furnace|burning|embers)\b/gi,
    [
      'One candle',
      'Many candles',
      'Flames',
      'Fire along the ground',
      'Firelight',
      'Sparks going up',
      'Embers in the dark',
      'Smoke rising',
    ],
  ],
  ['a river', /\b(rivers?|streams?|brook)\b/gi, ['River', 'Cross by the river']],
  [
    'a storm',
    /\b(storms?|tempests?|thunders?|lightning|hurricane)\b/gi,
    [
      'Boat in the storm',
      'Cross in the storm',
      'Breaking clouds',
      'Light behind the clouds',
      'High clouds at night',
      'Rain and light',
    ],
  ],
  [
    'mountains',
    /\b(mountains?|mountaintop|hills?|summit)\b/gi,
    [
      'Great mountains',
      'One great mountain',
      'Fold upon fold of hills',
      'Hills',
      'Cross on the hills',
      'Star over the hills',
      'Path through the hills',
    ],
  ],
  [
    'the waves',
    /\b(waves?|billows|tides?|shore|shoreline)\b/gi,
    ['Slow waves', 'Long swells', 'Tide coming in', 'Cross by the water', 'Lighthouse'],
  ],
  [
    'the sea',
    /\b(seas?|oceans?)\b/gi,
    [
      'Sun on the sea',
      'Moon on the sea',
      'Sheet of light on the sea',
      'Under the surface',
      'Long swells',
      'A bird over the sea',
      'Lanterns over the sea',
      'Islands',
      'Boats',
    ],
  ],
  [
    'the clouds',
    /\bclouds?\b/gi,
    [
      'Sea of cloud',
      'Breaking clouds',
      'Light behind the clouds',
      'Star above the clouds',
      'Cross in the clouds',
    ],
  ],
  [
    'the morning',
    /\b(dawn|sunrise|morning)\b/gi,
    ['Sunrise', 'Breaking day', 'Cross at break of day', 'Morning star', 'Dark before dawn'],
  ],
];

const FEEL: Record<Feeling, RegExp> = {
  joy: /\b(joy\w*|glad\w*|rejoic\w*|sing\w*|sang|happy|dance|praise\w*|morning|laugh\w*|bright\w*|hallelujah|alleluia)\b/gi,
  majesty:
    /\b(holy|almighty|king\w*|throne\w*|glor\w*|power\w*|might\w*|majest\w*|reign\w*|crown\w*|great\w*|awesome|worthy|lord of)\b/gi,
  sorrow:
    /\b(sorrow\w*|tears?|weep\w*|die[ds]?|dying|death|blood|pain\w*|grief\w*|griefs|sin\w*|suffer\w*|darkness|darkens|helpless|fail|lost|alone|guilt\w*|wounded)\b/gi,
  quiet:
    /\b(peace\w*|rest\w*|still|quiet\w*|calm\w*|abide|gentle|soft\w*|silent|tender\w*|comfort\w*|near\w*|sleep\w*|evening|eventide|prayer)\b/gi,
};
const EASTER = /\b(grave|graves|tomb|risen|rising|rose|resurrect\w*|alive|raised|sunrise|rolled)\b/gi;
/** Words of light, life and victory: what the song overcomes is not what it feels. */
const OVER =
  /\b(light|lights|free|freedom|alive|risen|rise|rising|rose|resurrection|hope|hallelujah|alleluia|glorious|day|joy\w*|promise|shine\w*|victory|overcome\w*|rescued?|redeem\w*|salvation|saves?|ransom\w*|awake|dawn|triumph\w*|conquer\w*|breakthrough|defeat|chosen|strength|strong|sword|armies|trumpet|stronger|safe)\b/gi;
/** Grief itself, which keeps its weight. */
const GRIEF =
  /\b(sorrow\w*|tears?|weep\w*|grief\w*|pain\w*|suffer\w*|helpless|wounded|hurt\w*|mourn\w*|lonely)\b/gi;
const GRIEF_ONLY = /\b(hurt\w*|mourn\w*|lonely)\b/gi;
const TITLE_GRIEF = /\b(sorrows?|tears|weep\w*|grief|hurts?|mourning|wounded)\b/gi;

/** What the finder reads in a song. */
export type Reading = {
  /** Its subjects with their weight from 0 to 1, the strongest first. */
  kinds: [string, number][];
  /** Its feelings with their weight, the strongest first; all alike when it has no word of any. */
  feels: [Feeling, number][];
  /** The pictures that it names, by their names in `PICTURES`: those of the title first. */
  pictures: string[];
  /** So many of them are in the title. */
  titled: number;
  /** How much better than usual each idea fits what the song means, in the order of `IDEAS`; without the model none. */
  fits?: number[];
};

/** The first so many of `PICTURES` tell more of a song than a storm or the sea, which many have. */
const RARE = 13;

export function readSong(title: string, text: string): Reading {
  const count = (re: RegExp, of = text) => (of.match(re) ?? []).length;
  const points = new Map<string, number>(themePoints(text));
  let kinds: string[] = themesOf(text).slice(0, 3);
  const easter = count(EASTER) * 2.5;
  if (easter) {
    points.set('easter', easter);
    kinds = [...kinds, 'easter'].sort((a, b) => points.get(b)! - points.get(a)!).slice(0, 3);
  }
  const feel = { quiet: count(FEEL.quiet), joy: count(FEEL.joy), majesty: count(FEEL.majesty), sorrow: 0 };
  const over = count(OVER);
  const grief = count(GRIEF);
  const dark = Math.max(0, count(FEEL.sorrow) - (grief - count(GRIEF_ONLY)));
  feel.sorrow = grief * 0.85 ** over + dark * 0.5 ** over + 1.5 * count(TITLE_GRIEF, title);
  feel.joy += 0.6 * over + 1.5 * count(FEEL.joy, title);
  feel.majesty += 1.5 * count(FEEL.majesty, title);
  feel.quiet += 1.5 * count(FEEL.quiet, title);
  const feels = (Object.entries(feel) as [Feeling, number][])
    .filter((x) => x[1] >= 0.3)
    .sort((a, b) => b[1] - a[1])
    .slice(0, 2)
    .map(([f, n], _, all): [Feeling, number] => [f, n / all[0]![1]]);
  const named = PICTURES.map(([name, re, , not], at) => {
    const titled = count(re, title) > 0;
    return {
      name,
      titled,
      points:
        not?.test(text) && !titled ? 0 : count(re) && count(re) + (titled ? 3 : 0) + (at < RARE ? 1.5 : 0),
    };
  })
    .filter((x) => x.points)
    .sort((a, b) => b.points - a.points)
    .slice(0, 2)
    .sort((a, b) => Number(b.titled) - Number(a.titled));
  return {
    kinds: kinds.map((k) => [k, Math.min(1, 0.35 + (0.65 * (points.get(k) ?? 5)) / 5)]),
    feels: feels.length
      ? feels
      : [
          ['quiet', 1],
          ['joy', 1],
          ['majesty', 1],
        ],
    pictures: named.map((x) => x.name),
    titled: named.filter((x) => x.titled).length,
  };
}
/** What the song is read as when there is none. */
export const NO_SONG: Reading = readSong('', '');

/** The ideas that show a picture of `Reading.pictures`. */
export const showing = (picture: string): Idea[] => {
  const names = PICTURES.find((p) => p[0] === picture)?.[2] ?? [];
  return IDEAS.filter((i) => names.includes(i.name));
};
/** Whether an idea is about this theme of the finder's buttons. */
export const isAbout = (idea: Idea, theme: string): boolean =>
  idea.kind === theme ||
  (theme === 'cross' && idea.name.includes('ross')) ||
  (theme === 'light' && idea.kind === 'easter' && !idea.name.includes('ross')) ||
  (theme === 'quiet' && idea.feels.includes('quiet') && ['colour', 'light', 'wind'].includes(idea.kind));

export type Wants = {
  read: Reading;
  /** Only these. */
  theme?: string;
  /** How often each idea was seen in this search. */
  seen?: ReadonlyMap<Idea, number>;
  /** Ideas that songs before this one got. */
  recent?: ReadonlySet<Idea>;
  /** What was liked in this search. */
  liked?: readonly Idea[];
  /** How near each idea is to what was searched for: then only this counts, and what was seen. */
  asked?: readonly number[];
  /** A new search: the pictures that the song names come first. */
  first?: boolean;
};
/** So many of one subject at most stand in a set that nobody asked for. */
const MOST = 3;

/** `count` ideas and the feeling each is shown in, each unlike those before it; `have` are in the set already. */
export function chooseIdeas(
  want: Wants,
  count: number,
  luck: Luck,
  have: readonly Idea[] = [],
): { idea: Idea; feel: Feeling }[] {
  const { read, theme, seen, recent, asked, liked = [] } = want;
  const place = new Map(IDEAS.map((i, k) => [i, k]));
  const lot = new Map(IDEAS.map((i) => [i, luck()]));
  const lots = new Map(read.feels.map(([f]) => [f, luck()]));
  const out: { idea: Idea; feel: Feeling }[] = [];
  const worth = (i: Idea) => {
    const at = read.kinds.findIndex(([k]) => k === i.kind);
    const [feel, f] = read.feels
      .map(([k, n]): [Feeling, number] => [k, i.feels.includes(k) ? 2 * n : 0])
      .sort(
        (a, b) =>
          b[1] - a[1] || ((lots.get(a[0])! + lot.get(i)!) % 1) - ((lots.get(b[0])! + lot.get(i)!) % 1),
      )[0]!;
    const plain = i.kind === 'colour' || i.kind === 'light' ? 0.6 : 0;
    let v = (at < 0 ? plain : (2 - 0.4 * at) * read.kinds[at]![1]) + (f || -1);
    v += read.fits ? read.fits[place.get(i)!]! + 0.3 * lot.get(i)! : 0.6 * lot.get(i)!;
    if (asked) v = 12 * asked[place.get(i)!]!;
    const alike = [...have, ...out.map((x) => x.idea)].filter((o) => o.kind === i.kind).length;
    if (read.fits && !theme && !asked && alike > 1) v -= 0.6 * (alike - 1);
    if (alike >= MOST && !theme && !asked && !liked.length) v -= 9;
    for (const o of [...have, ...out.map((x) => x.idea)])
      v -= (o.kind === i.kind && !theme && !asked ? 0.55 : 0) + (o.look === i.look ? (asked ? 0.3 : 0.8) : 0);
    if (recent?.has(i)) v -= 0.8;
    v -= (asked ? 20 : 3) * (seen?.get(i) ?? 0);
    if (liked.some((l) => l.kind === i.kind)) v += 1.2;
    if (liked.some((l) => l.look === i.look)) v += 0.6;
    return { feel: f ? feel : i.feels[0]!, v };
  };
  const take = (list: readonly Idea[]) => {
    let best: { idea: Idea; feel: Feeling; v: number } | undefined;
    for (const idea of list) {
      if (have.includes(idea) || out.some((x) => x.idea === idea)) continue;
      const w = worth(idea);
      if (!best || w.v > best.v) best = { idea, ...w };
    }
    if (best) out.push({ idea: best.idea, feel: best.feel });
  };
  const all = theme ? IDEAS.filter((i) => isAbout(i, theme)) : IDEAS;
  if (want.first && !theme && !asked) {
    const pictures = read.pictures.map(showing);
    const show = (list: Idea[]) =>
      out.length < count && !out.some((x) => list.includes(x.idea)) && take(list);
    pictures.slice(0, read.titled).forEach(show);
    if (!out.length) take(all);
    pictures.forEach(show);
  }
  while (out.length < count) {
    const before = out.length;
    take(all);
    if (out.length === before) take(IDEAS);
  }
  return out;
}
