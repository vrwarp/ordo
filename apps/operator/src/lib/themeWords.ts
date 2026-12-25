/**
 * What a song sings of (design/32 "Finding one"): from its words to the themes of the finder. Offline, by lists of
 * English words, for hymns as for modern songs. Whole words only: "sea" is not in "season". Pure.
 */
import { THEMES, type Theme } from './themes.ts';

/**
 * The words of each theme: first the ones that are a picture of it (3 points), then the ones that lean to it (2), then
 * the ones that only hint at it (1). A word may be in two themes. Left out are the words that every song has (heaven,
 * earth, day, holy, love) and the ones that mean something else as often: "well", "still", "deep", "rose", "spring".
 */
const WORDS: Record<Theme, readonly [picture: string, leaning: string, hint: string]> = {
  water: [
    `river rivers riverside stream streams sea seas seaside ocean oceans waves billow billows water waters flood floods
     flooding rain rains raining raindrops fountain fountains brook brooks waterbrooks waterfall waterfalls tide tides
     jordan deluge watery rivery baptize baptized baptise baptised baptism wellspring wells`,
    `wave fount shore shores seashore harbor harbour haven anchor anchored anchors sail sails sailing sailed ship ships
     boat drown drowned drowning showers lake pool springs galilee floodgates swim overflow overflowing outpouring downpour shoreline
     breakers current currents lighthouse`,
    `depths flow flows flowing thirst thirsty thirsting dew pilot sinking storm storms tempest crystal drink pour poured`,
  ],
  fire: [
    `fire fires flame flames flaming ember embers torch torches candle candles firelight
     wildfire fiery`,
    `burn burns burning burned kindle kindled ablaze blaze blazing spark sparks lamp lamps lantern lanterns refiner
     refiners furnace ignite ignited coal coals hearth pentecost`,
    `glow glowing consuming incense`,
  ],
  light: [
    `sunrise sunlight sunshine sunbeam sunbeams daybreak dawn dawns dawning daystar radiance radiant ray rays beam beams`,
    `light lights sun shine shines shining shone bright brighter brightest brightly brightness gleam gleams gleaming
     splendor splendour rainbow morning risen resurrection easter arose lighthouse`,
    `glory glorious noonday alleluia hallelujah majesty`,
  ],
  night: [
    `night nights midnight star stars starry starlight moon moonlight eventide twilight nightfall`,
    `evening darkness dark dusk sunset galaxy galaxies constellations universe planets bethlehem manger
     christmas noel`,
    `shadows gloom heavens asleep darkest shepherds`,
  ],
  wind: [
    `wind winds windy breeze breezes whirlwind wing wings dove doves`,
    `breath breathe breathes breathed breathing cloud clouds eagle eagles fly flies flying soar soars soaring gale gales
     blow blows blowing blew rushing storm storms stormy tempest banner banners sparrow bird birds feathers cloudy`,
    `sky skies air thunder thunders thunderclouds flown pentecost`,
  ],
  land: [
    `mountain mountains mountaintop mountaintops hill hills hillside valley valleys desert deserts wilderness canyon
     cliff cliffs`,
    `rock rocks mount peak peaks summit plains path paths pathway road roads highway sand sands fields pasture pastures
     prairie wasteland boulder`,
    `ground field land lands pilgrim pilgrims journey climb climbing trod footsteps canaan stone wander wandering`,
  ],
  growing: [
    `garden gardens flower flowers floweret flowerets lily lilies vine vines vineyard harvest sheaves wheat blossom
     blossoms leaf roses plants forest forests orchard woodland woodlands`,
    `leaves branch branches tree trees seed seeds seedtime fruit fruits fruitful bloom blooms blooming bud root roots
     rooted grain sow sowing sown reap reaping meadow meadows meads grass sharon eden ripe holly ivy wildflowers planted plough
     plow autumn leafy`,
    `grow grows growing green pasture pastures fields scatter palms`,
  ],
  cross: [
    `cross crosses calvary golgotha crucified crucify crucifixion gethsemane`,
    `nailed nail nails pierced thorn thorns blood slain bled bleed bleeding scars wounds wounded rugged crimson`,
    `died dying lamb sacrifice atonement atoning ransom ransomed passion scarlet spear`,
  ],
  church: [
    `church churches temple temples sanctuary cathedral altar altars chapel steeple tabernacle window windows fortress`,
    `house houses gate gates courts city cities zion jerusalem walls door doors tower towers bulwark stronghold mansion
     mansions tent tents palace pillars cornerstone foundation bells belfry castle`,
    `dwelling refuge shelter shield throne home build building built halls`,
  ],
  quiet: [
    `quiet quietly quietness silence silent silently stillness hush hushed calm calmly whisper whispers whispering
     tranquil serene`,
    `peace peaceful gentle gently soft softly tenderly slumber sleep sleeping lullaby sabbath solitude stilled`,
    `rest resting tender prayer kneel kneeling lowly weary comfort`,
  ],
};

/**
 * Phrases that say more, or something else, than their words do: they are read first, and their words count no more.
 * The song's marks and line ends part them. `~` in one is any one word.
 */
const PHRASES: readonly (readonly [phrases: string, says: Partial<Record<Theme, number>>])[] = [
  // Not water, though they sound like it; and wells and springs that are.
  ['wells up | well up | well done | all is well', {}],
  ['well of | the well | a well | deep well | living well | wells of | springing up o well', { water: 3 }],
  ['spring of | springs of | a spring | living spring | flowing spring | spring up', { water: 2 }],
  ['well beloved | shore to shore | sea to sea | sea to shining sea | land and sea | sea and land', {}],
  [
    'the deep | mighty deep | ocean deep | oceans deep | deeps | deep calls to deep | deep calleth',
    { water: 3 },
  ],
  ['still waters | quiet waters | waters still', { water: 3, quiet: 2 }],
  ['showers of blessing | mercy drops', { water: 3 }],
  // Blood that flows is the cross, not a river.
  [
    'fountain filled with blood | precious fountain | healing stream | precious is the flow | crimson flow | cleansing flow',
    { cross: 3, water: 1 },
  ],
  [
    'cleansing stream | cleansing fountain | crimson tide | crimson flood | sacred flood',
    { cross: 2, water: 2 },
  ],
  // Still, as in quiet.
  [
    'be still | peace be still | still my soul | o be still | still small voice | still and know',
    { quiet: 3 },
  ],
  ['prince of peace | god of peace | peace on earth', { quiet: 1 }],
  ['hour of prayer | place of prayer | the rest of | rest of my | rest on | rest upon', { quiet: 1 }],
  // Light that weighs little, light that is lit, and light on a word.
  [
    'burden is light | burdens are light | burden light | burdens light | yoke is light | light as | light and momentary | light affliction | light afflictions | light of heart | travel light | in light of',
    {},
  ],
  ['light the fire | light a fire | light the flame | light a candle | light the candles', { fire: 3 }],
  ['morning star | bright and morning star', { night: 2, light: 2 }],
  ['every morning | morning by morning | this morning | good morning', { light: 1 }],
  ['he rose | christ rose | rose again | rose from | rose up | rose victorious', { light: 2 }],
  ['empty tomb | empty grave | up from the grave | stone was rolled | stone is rolled', { light: 2 }],
  // Nights that are only a time.
  [
    'day and night | night and day | night or day | day or night | day or by night | day and by night | all night | tonight',
    {},
  ],
  ['silent night', { night: 3, quiet: 2 }],
  ['dark and stormy | dark as | darkness of my | out of darkness | from darkness', { night: 1 }],
  // The Spirit is wind, a dove and fire; in "Father, Son and Holy Spirit" only a name.
  [
    'son and spirit | and holy spirit | and holy ghost | and the holy spirit | and the holy ghost | spirit and truth | poor in spirit',
    {},
  ],
  [
    'holy spirit | holy ghost | spirit of god | spirit of the living god | spirit of the lord | come spirit | spirit divine | heavenly dove',
    { wind: 2, fire: 1 },
  ],
  ['cloud of witnesses | blow the trumpet | blow ye the trumpet | blow the horn | blow your', {}],
  ['shadow of ~ wings | shelter of ~ wings | under ~ wings', { wind: 3, quiet: 1 }],
  ['shadow of death', { land: 1, night: 1 }],
  // The rock that a house stands on is still a rock; the hill of the cross is both.
  ['rock of ages | solid rock | cleft of the rock | cleft of a rock | rock that is higher', { land: 3 }],
  ['christ the solid rock', { land: 3 }],
  [
    'hill far away | hill of calvary | calvarys hill | calvarys mountain | mount calvary | mount of calvary',
    { cross: 3, land: 1 },
  ],
  ['promised land | higher ground | dry land | dry ground', { land: 2 }],
  ['sinking sand', { land: 2 }],
  // Flowers, not rising; leaving, not leaves; a dying light, not a plant.
  ['a rose | the rose | rose of sharon | rose eer blooming', { growing: 3 }],
  [
    'never leaves | leaves me | leaves us | leaves the ninety | he leaves | who leaves | that leaves | leaves behind',
    {},
  ],
  ['grow dim | grow strangely dim | grow weary | grow old | grows dim | grow cold | grow faint', {}],
  ['abrahams seed | davids seed | womans seed | chosen seed | seed of', {}],
  ['thorns infest', { growing: 1 }],
  ['harvest home', { growing: 4 }],
  // The tree that is the cross.
  [
    'on a tree | on the tree | on that tree | to the tree | to a tree | upon the tree | upon a tree | cursed tree | accursed tree',
    { cross: 3 },
  ],
  ['crown of thorns | thorns compose', { cross: 3 }],
  ['power in the blood | washed in the blood', { cross: 3 }],
  // To go over, not to bear.
  [
    'to cross | i cross | ill cross | we cross | well cross | you cross | they cross | will cross | shall cross | can cross | cross over | cross jordan',
    {},
  ],
  ['wounded spirit | wounded heart | broken and wounded', {}],
  // Any church will do for God's house.
  ['house of god | house of the lord | house of worship | house of prayer | courts of praise', { church: 3 }],
  ['city of god | holy city | city on a hill', { church: 3 }],
  ['come home | going home | take me home | bring me home | coming home', { church: 1 }],
];

/** Small letters without accents; a bar where a mark or a line end parts the words. "O'er" is "oer". */
const plain = (text: string) =>
  text
    .normalize('NFD')
    .replace(/[\u0300-\u036f'’‘`]/g, '')
    .toLowerCase()
    .replace(/[^\p{L}\s-]+|\n+/gu, ' | ')
    .replace(/[\s-]+/g, ' ');

const list = (words: string) => words.split(/\s+/).filter(Boolean);

const OF_WORD = new Map<string, [Theme, number][]>();
for (const theme of THEMES)
  WORDS[theme].forEach((words, tier) => {
    for (const word of list(words))
      OF_WORD.set(word, [...(OF_WORD.get(word) ?? []), [theme, 3 - tier] as [Theme, number]]);
  });

const OF_PHRASE = PHRASES.flatMap(([phrases, says]) =>
  phrases.split(' | ').map((phrase) => ({ phrase, says: Object.entries(says) as [Theme, number][] })),
).sort((a, b) => b.phrase.length - a.phrase.length);
/** All the phrases as one expression, the longest first; the place of the group that matched is the phrase's. */
const PHRASE = new RegExp(
  `(?<= )(?:${OF_PHRASE.map(({ phrase }) => `(${phrase.replaceAll('~', '[^ |]+')})`).join('|')})(?= )`,
  'g',
);

type Found = { theme: Theme; points: number; words: string[] };

/** Every theme with the words that speak of it. A word that comes again adds a third of its points, up to twice them. */
function found(text: string): Found[] {
  const by = new Map<Theme, Map<string, { points: number; times: number }>>();
  const count = (what: string, says: readonly [Theme, number][]) => {
    for (const [theme, points] of says) {
      const words = by.get(theme) ?? new Map<string, { points: number; times: number }>();
      by.set(theme, words.set(what, { points, times: (words.get(what)?.times ?? 0) + 1 }));
    }
  };
  const rest = ` ${plain(text)} `.replace(PHRASE, (phrase: string, ...groups: unknown[]) => {
    count(phrase, OF_PHRASE[groups.findIndex((g) => g !== undefined)]!.says);
    return '|';
  });
  for (const word of rest.split(' ')) count(word, OF_WORD.get(word) ?? []);
  return [...by]
    .map(([theme, words]) => ({
      theme,
      points: [...words.values()].reduce((sum, w) => sum + w.points * Math.min(2, 1 + (w.times - 1) / 3), 0),
      words: [...words.keys()],
    }))
    .sort((a, b) => b.points - a.points || THEMES.indexOf(a.theme) - THEMES.indexOf(b.theme));
}

/** So many points make a verse and its refrain speak of a theme, and so many make it what they are about. */
const SPOKEN = 2;
const ABOUT = 5;
/** The words of a verse and a refrain. A longer text has more words in passing, and needs more points. */
const VERSE = 80;
const enough = (points: number, text: string) =>
  points * Math.sqrt(Math.max(1, (text.match(/\S+/g)?.length ?? 0) / VERSE));

/** The themes the text speaks of, the best first; none for a text without any. Also for a word somebody typed. */
export const themesOf = (text: string): Theme[] =>
  found(text)
    .filter((f) => f.points >= enough(SPOKEN, text))
    .map((f) => f.theme);

/** The theme the text is clearly about, if there is one: the first of `themesOf`. A word in passing is not enough. */
export function themeOf(text: string): Theme | undefined {
  const [best] = found(text);
  return best && best.points >= enough(ABOUT, text) ? best.theme : undefined;
}

/** For the tests and for tuning: what was found, and by which words. */
export const themeReport = (text: string): string =>
  found(text)
    .map((f) => `${f.theme} ${Math.round(f.points * 10) / 10} (${f.words.join(', ')})`)
    .join('; ');
