/**
 * What each idea of the finder shows and what it can stand for in a song: name | picture | meanings. Searches look in it,
 * and the numbers in ideaVectors.bin are made from it: `node tools/idea-vectors.ts` after every change here.
 */
import { IDEAS } from './ideas.ts';

const ABOUT = `
Cross before the sun|A dark cross with the sun behind it|Jesus died for us, saved by grace
Cross at the last light|A cross on a dusky evening sky|Good Friday, he gave his life, sorrow at the cross
Cross in rays of light|A cross with rays of light around it|the power of the cross, victory over sin
Cross by the moonlit sea|A cross beside a moonlit sea|mercy as deep as the ocean, forgiven at night
Cross under a star|A cross below a single star|from the manger to the cross, the Saviour came to earth
Cross in falling light|A cross in light falling from above|forgiveness poured out, the Father's love in giving his Son
Cross in the clouds|A cross in high clouds|lifted up, the exalted Saviour
Cross in the storm|A cross under dark storm clouds|the suffering of Jesus, nailed and wounded, the sky went dark
Cross by the river|A cross beside a shining river|washed clean, baptism, cleansing blood
Cross of light|A cross made of bright light|the glory of the cross, salvation
Three crosses far off|Three small crosses on a far hill|Calvary, Golgotha, the crucifixion, Good Friday
One cross far off|One small cross far away|come to the cross, surrender, looking to Jesus
Cross on the hills|A cross on rolling hills|the old rugged cross on a hill
Cross by the water|A cross reflected in still water|baptism, buried with Christ
Cross in the evening|A cross on a calm evening sky|remembering his death, communion, his body and blood
Cross before the northern lights|A cross in front of green northern lights|the wonder of the cross, majesty and sacrifice
Cross at break of day|A cross at daybreak|he is risen, death is defeated, Easter
Cross with the cloth|A cross with a white cloth hung over it|the empty cross, Easter, risen Lord
Three crosses at sunrise|Three crosses at sunrise|Easter morning, from death to life
Breaking day|The first light over the edge of the earth|a new day, resurrection morning, new life
Sunrise|The sun coming up|new mercies every morning, a new beginning, joy in the morning
Light through the gap|A narrow gap of light opening in the dark|the stone rolled away, freedom from prison, a way opens
River|A shining river flowing|living water, river of life, streams of grace
Under the surface|Under water, looking up to the light|going under in baptism, immersed in love
Long swells|Long ocean waves rolling|the ocean of God's love, wave after wave of mercy
Moon on the sea|Moonlight on a dark sea|night by the ocean, still waters
Sun on the sea|Sunlight sparkling on the sea|a bright summer day at the beach
Tide coming in|Waves coming in on the shore|the beach, love rolling over me
Sheet of light on the sea|A wide shining sea|vast and endless ocean, the sea like glass before the throne
Islands|Dark islands in a calm sea|distant shores, the ends of the earth
Lights on the water|City lights reflected on wet ground|a street after rain, the city at night
Boat at the last light|A sailing boat at sunset|crossing over, the voyage of life, going home
Boat in the storm|A small boat in a storm at sea|Jesus calms the storm, fear, keep my eyes on you above the waves
Star over the hills|A bright star over hills|Bethlehem, Christmas, the birth of Jesus
Star over pines|A star over pine trees|Christmas eve, winter forest at night
Star above the clouds|A star above the clouds|high above everything, heaven
Crescent moon|A thin moon in the night sky|a quiet night, going to sleep, evening prayer
Full moon in mist|A full moon behind mist|a lonely night, longing
Northern lights|Green northern lights in the sky|the wonder of creation, God's glory in the heavens
High clouds at night|Clouds drifting across a night sky|sleepless night, waiting for God
Dark before dawn|A dark sky with the first light low down|grief, a long night of weeping, waiting for hope
Ring of the eclipse|A black sun with a burning ring|the sky turned dark, God's awesome power
Light from above|Beams of light coming down from above|God's presence comes down, heaven opens, blessing
Great rays|Great rays of light spreading out|glory, majesty, the King of kings
Beams from both corners|Two beams of light crossing|stage lights, celebration, loud praise
Three beams|Three beams of light|the Trinity, Father Son and Holy Spirit, holy holy holy
Beam across the dark|One beam of light through darkness|light shines in the darkness, rescued from the dark
Column above the sun|A tall column of light over the sun|God Most High, exalted
Edge of a great sphere|The bright edge of a planet|creator of the universe, the whole world in his hands
Pillar of light|A tall pillar of light|God leads his people, pillar of fire by night
Slow breath|A warm light that slowly swells and fades|breathe, the breath of life, at rest
Low glow|A soft low glow|quiet background, dim and calm
Light from one side|Soft light from one side|gentle, simple, plain
Glow from each side|A warm glow from both sides|warm and friendly, welcome
Light at the edges|Light around the edges, the middle dark|surrounded by God, you are all around me, protected
Light like mist|Pale soft light like mist|tenderness, God is gentle and near
Fold upon fold of hills|Layers of blue hills into the distance|God's faithfulness from generation to generation
Great mountains|High mountain peaks|God is strong and mighty, faith moves mountains
One great mountain|One huge mountain|God is my rock and fortress, unshakable, unchanging
Hills|Gentle hills|the countryside, lift my eyes to the hills
Dunes|Sand dunes in the desert|wilderness, thirsty, a dry and weary land
Between the cliffs|Between high dark cliffs|hide me in the rock, refuge, shelter
Deep valley|A deep dark valley|the valley of the shadow of death, funeral, suffering
Light through leaves|Sunlight through green leaves|garden, summer, refreshing shade
Grass in the wind|Grass moving in the wind|green pastures, life is short like grass
Standing corn|Ripe grain in a field|harvest, thanksgiving, daily bread, God provides
Meadow|A meadow with wild flowers|spring, lilies of the field, do not worry
Spreading tree|A wide spreading tree|family, growing strong over many years
Window beam|Light through a tall window|a quiet chapel, alone with God
Skylight|Light through an opening in the roof|the holy place, temple
Lamp in a niche|A small lamp in a stone wall|watching and praying through the night
Glass on the floor|Coloured light from stained glass on the floor|traditional church, cathedral
One candle|One burning candle|candlelight, vigil, remembering someone who died, Advent
Many candles|Many burning candles|candlelight service, Christmas eve, all saints
Flames|Bright flames|Pentecost, tongues of fire, holy fire, passion
Fire along the ground|A line of fire along the ground|revival, spread like wildfire
Firelight|Warm light of a fireplace|home, cosy, fellowship around the fire
Sea of cloud|Above a sea of clouds|flying high, heaven, above it all
Layers of evening|Bands of evening colour in the sky|the end of the day, evening service, closing blessing
Fine threads of wind|Thin threads blowing in the wind|the Holy Spirit moves like wind, a breeze
Hanging light|Soft hanging curtains of light|sacred stillness, holy presence
Breaking clouds|Clouds opening and sunlight breaking through|breakthrough, the trouble is over, heavens open
Bow in the clouds|A rainbow in the clouds|God keeps his promise, Noah, covenant
Ribbons|Flowing ribbons of colour|dancing, praise, movement
Drifting colours|Soft colours slowly drifting|plain abstract background, no picture
Folds of cloth|Soft folds of cloth|robe of righteousness, silk, elegant
Leaks of colour|Bright spots of warm colour|cheerful, happy, fun, youth
Soft stripes|Soft stripes of colour|simple pattern, neutral
Sheep on the hill|Sheep on a hillside|the Lord is my shepherd, his flock
Travellers|People travelling through the land|wise men, pilgrims, Epiphany, mission, following God together
Someone in prayer|A person kneeling|prayer, confession, humble before God, surrender
People gathered|A crowd of people together|church family, unity, fellowship, all nations worship
Between columns|Light between tall columns|temple, courts of the Lord, enter his gates
Curtain drawn back|A curtain opening to the light|the veil was torn, open access to God
Canyon of light|Light in a deep canyon|God makes a way, passing through
Tents at evening|Tents in the evening|God dwells with his people, strangers and pilgrims on earth
Path through the hills|A path through hills|follow Jesus, the journey of faith, guide me
Stepping stones|Stones across the water|step by step, trust, walking by faith
Ploughed field|Rows in a ploughed field|sowing and working for the kingdom, vineyard
Terraces|Curved terraces on a hillside|patient work, farming
Ripples in sand|Fine ripples in sand|footprints, time passing
Tall trees|Tall forest trees|trees of the forest sing, standing tall
Cypresses|Dark cypress trees at evening|cemetery, garden of Gethsemane, mourning
Blossom branch|A branch in blossom|spring, beauty, wedding, new life
Rings on the water|Rings spreading on still water|be still, peace, calm soul
Into the deep|Deep dark water|overwhelmed, drowning, out of the depths I cry
Rain and light|Rain with light in it|showers of blessing, tears, rain down on us
Slow waves|Slow heavy waves|the sea roars, strength
Smoke rising|Smoke rising in light|incense, prayers rising to God, offering
Gauze in the wind|Thin white cloth moving in the wind|tender, bride, wedding veil
Boats|Fishing boats on the water|disciples called, fishers of men, Galilee
Trees in the wind|Trees bending in the wind|autumn, change, standing through trials
Fan of light|A fan of light rays|celebration, praise, shining
Fine rays|Fine sun rays in every direction|bright joy, sunshine, shout for joy
One great arc|One large arc of light|eternal, from everlasting to everlasting
Level lines of light|Level bright lines|calm horizon, order, balance
Joined stars|Stars joined by lines|God counts the stars, promise to Abraham
Rays from below|Rays of light going up|lift up your hands, lift his name high
Through high windows|Light through a row of high windows|congregation, sanctuary, worship in church
Morning star|A bright star before dawn|Jesus the bright morning star, Advent, he is coming
Seven stars|A small group of stars|the night sky, heavens declare
Rings of light|Rings of light spreading out|the good news spreads, outward to the world
Windows lit at night|Lit windows of houses at night|the town, neighbours, home, community
Light behind the clouds|Light behind dark clouds|God hidden, trust when I cannot see
Lanterns going up|Paper lanterns rising into the night|remembering loved ones, letting go, new year
Lamps out of focus|Blurred round lights|party, concert, modern, city lights
Fireflies|Little lights over the grass at night|summer evening, childlike wonder, children
Snow falling|Falling snow|winter, white as snow, pure, Christmas
Sparks going up|Sparks flying up|excitement, energy, set me on fire
Shepherd at the side|A shepherd with a staff|the good shepherd, he looks for the lost sheep, Psalm 23
Lighthouse|A lighthouse at the sea|God guides me home, safe harbour, warning light
Church on the hill|A small church on a hill|village church, come to church, Sunday
A seedling|A small green plant growing from the soil|new life, faith like a mustard seed, growth, patience
A traveller|One person walking|the prodigal son, lonely journey, wandering, pilgrim
A bird over the sea|A bird flying over the sea|freedom, wings like eagles, fly away
Church windows|Pointed church windows|old hymn, traditional, reverence
Leaning window light|Window light on a wall|quiet morning, devotion at home
Deep dome|Looking up into a great dome|cathedral, holiness, splendour
Way out of the dark|Looking out of a dark cave to the light|the empty tomb, set free from the grave
Great halo|A great ring of light|holy, crown, King on his throne
Orbits|Planets circling on their paths|the universe, space, God holds all things
Guiding star|A large star with rays|wise men follow the star, Epiphany, guidance
Tree of light|A tree drawn in lines of light|Christmas tree, tree of life
Two circles of light|Two circles of light overlapping|marriage, wedding, two become one, heaven meets earth
Leaf of light|The veins of a leaf, shining|God made every small thing, creation, nature
Spiral of light|A golden spiral|perfect design, the creator's order, mystery
Galaxy|A turning galaxy|outer space, the universe, how great God is
Anchor|An anchor by the sea|hope that holds firm, steadfast, secure
Dove in the light|A white dove in light|Holy Spirit, peace, baptism of Jesus, Pentecost
Lampstand|A tall lamp burning|keep the lamp burning, be ready, your word is a lamp
Tree with deep roots|A tree with deep roots|rooted in Christ, planted by the water, firm foundation
Folded light|Mirrored sheets of light|shining splendour, modern
Light through a drop|Light bending as in a drop of water|clear, fresh, dew, pure
Swirling light|Light turning in a swirl|energy, movement, the Spirit stirring
Behind old glass|Light through ribbed glass|now we see dimly as through a glass
Tilted horizon|A tilted horizon at sunset|restless, turned upside down
Wide ribbons|Wide bands of soft light flowing|gentle flow, carried along
Peaks of light|Mirrored peaks of light|crystal, mountain top experience
Clouds and moonlight|Moonlight between clouds|a peaceful night, God watches over me
Sheep under a star|Sheep under a bright star|shepherds in the fields, Christmas night, angels
Sheep under the moon|Sheep sleeping under the moon|safe and cared for at night, lullaby
Reeds at dusk|Reeds by the water at dusk|a lake in the evening, a bruised reed he will not break
Path to the light|A path leading to the rising sun|heaven is our home, future hope, walking in the light
Snow at night|Snow falling under the moon|silent night, Christmas eve, winter night
Lanterns over the sea|Lanterns floating over the sea|prayers sent up, farewell
Embers in the dark|Glowing embers in the dark|a small flame still burning, do not lose hope, rekindle
Doors of light|A door opening into light|come in, open the gates, Jesus is the door, new start
`;
const about = new Map(
  ABOUT.trim()
    .split('\n')
    .map((line) => {
      const [name, picture, meanings] = line.split('|') as [string, string, string];
      return [name, { picture, meanings }] as const;
    }),
);
/** The texts of an idea that the model compares with: its name, all of it, and every part by itself. */
export const textsOf = (name: string): string[] => {
  const { picture, meanings } = about.get(name)!;
  return [name, `${picture}. ${meanings}`, picture, ...meanings.split(', ')];
};

const PLAIN = new Set(
  'the a an and or of in on to is are be i me my you your it its with for from by at as we our us he his him this that will so all am was not no o oh'.split(
    ' ',
  ),
);
const wordsOf = (text: string) =>
  new Set(
    (text.toLowerCase().match(/[a-z]+/g) ?? [])
      .filter((w) => !PLAIN.has(w))
      .map((w) => w.replace(/(ing|ed|es|s|ly)$/, '')),
  );
const known = IDEAS.map((i) =>
  wordsOf([i.name, about.get(i.name)!.picture, about.get(i.name)!.meanings].join(' ')),
);
const often = new Map<string, number>();
for (const words of known) for (const w of words) often.set(w, (often.get(w) ?? 0) + 1);

/** How well each idea has the very words of `text`: 1 for the best, 0 for none of them. */
export function sameWords(text: string): number[] {
  const asked = [...wordsOf(text)];
  const all = known.map(
    (words) =>
      asked.reduce((sum, w) => sum + (words.has(w) ? Math.log(1 + IDEAS.length / often.get(w)!) : 0), 0) /
      Math.sqrt(words.size),
  );
  const most = Math.max(...all) || 1;
  return all.map((n) => n / most);
}
