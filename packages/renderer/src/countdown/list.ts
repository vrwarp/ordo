/**
 * The countdown timers by name (design/38), without their drawing: what the pages that offer them carry. The order is
 * the gallery's. `id` is what a stored timer names (`CountdownSpec.scene`), so it never changes; a new timer gets a new
 * one.
 */
export type CountdownInfo = { id: string; name: string; about: string; end: string };
export type CountdownCollection = { name: string; timers: readonly CountdownInfo[] };

const t = (id: string, name: string, about: string, end: string): CountdownInfo => ({ id, name, about, end });

export const COUNTDOWNS: readonly CountdownCollection[] = [
  {
    name: 'Youth group',
    timers: [
      t(
        'sketchbook',
        'Sketchbook',
        'A bare page. A pencil draws a landscape while the time runs.',
        'The paint goes on, and the numerals fly off as birds.',
      ),
      t(
        'firstlight',
        'First light',
        'Numerals as tall as towers before dawn. Light climbs them as the time runs.',
        'The sun rises between them.',
      ),
      t(
        'stars',
        'Count the stars',
        'A night sky turns about the numerals, and more stars come out with every minute.',
        'Every star’s trail closes into a circle.',
      ),
      t(
        'moon',
        'Moon on the water',
        'A print in two inks. The moon crosses the sky once.',
        'The numerals go down into the sea.',
      ),
    ],
  },
  {
    name: 'Young professionals',
    timers: [
      t(
        'departures',
        'Departures',
        'A split-flap board that says hello while it counts.',
        'The whole board turns over to a picture.',
      ),
      t(
        'afterhours',
        'After hours',
        'An office block at night. The numerals are lit windows, and people go home around them.',
        'The last lights go off, and we find out where everybody went.',
      ),
      t(
        'linemap',
        'Line map',
        'A transit map. Six trains set out from the edges when the time starts.',
        'All of them pull in at the same station, on time.',
      ),
      t(
        'coldbrew',
        'Cold brew',
        'Milk goes slowly into coffee and finds its way around the numerals.',
        'It takes them along and stirs in.',
      ),
    ],
  },
  {
    name: 'Contemporary worship',
    timers: [
      t(
        'opening',
        'The opening',
        'A bare wall, and one cut of light coming down it for as long as the time runs.',
        'The light reaches the ground and opens to a cross.',
      ),
      t(
        'candlelight',
        'Candlelight',
        'One small flame in the dark is passed from person to person.',
        'Everyone raises their candle a little, together.',
      ),
      t(
        'dome',
        'The dome',
        'Blue mosaic. Gold stars are set into it ring by ring.',
        'A gold cross stands where the numerals were.',
      ),
      t(
        'glass',
        'Colored glass',
        'Sun through a colored window, falling on a wall. It draws together as the time runs.',
        'The light settles into the shape of the window.',
      ),
    ],
  },
  {
    name: 'Minimalist',
    timers: [
      t(
        'tide',
        'Tide line',
        'Two colors and one edge, which rises through the numerals.',
        'They flatten into a horizon.',
      ),
      t(
        'paper',
        'White on white',
        'White paper on white paper, read by its shadow, which goes round like a sundial’s.',
        'The numerals sink into the sheet.',
      ),
      t(
        'dots',
        'Two dots',
        'Only the colon moves: its upper dot takes the whole time to come down.',
        'The dots meet and open over everything.',
      ),
      t(
        'line',
        'One line',
        'Every numeral is one length of thread that bends into the next.',
        'All of it is pulled into one straight line.',
      ),
    ],
  },
  {
    name: 'Maximalist',
    timers: [
      t(
        'bloom',
        'Full bloom',
        'A dark garden. Flowers open from the edges inward.',
        'They open over the numerals too.',
      ),
      t(
        'rose',
        'Rose window',
        'Stained glass in the dark. Light finds one piece after another.',
        'The numerals turn into glass, and the whole rose is lit.',
      ),
      t(
        'quilt',
        'Quilt',
        'One hundred and forty-four patches, sewn on one at a time.',
        'They turn over, and together they are a single star.',
      ),
      t(
        'marquee',
        'Marquee',
        'Stripes, stars and light bulbs that flicker on round the frame.',
        'The numerals burst into confetti, and the star takes the stage.',
      ),
    ],
  },
];

export const ALL_COUNTDOWNS: readonly CountdownInfo[] = COUNTDOWNS.flatMap((c) => c.timers);
export const countdownInfo = (id: string): CountdownInfo | undefined =>
  ALL_COUNTDOWNS.find((x) => x.id === id);

/**
 * The moment of a countdown's still, for lists and exports: its beginning, the whole length to go. One to a time of day
 * shows that time, its hours and minutes as the numerals: how long it runs for is known only once it is up.
 */
export function stillMoment(c: { lengthMs?: number; timeOfDay?: string }): {
  leftMs: number;
  totalMs: number;
  sinceMs: number;
} {
  const [h = 0, m = 0] = (c.timeOfDay ?? '').split(':').map(Number);
  const ms = c.lengthMs ?? ((h * 60 + m) * 1000 || 3_600_000);
  return { leftMs: ms, totalMs: ms, sinceMs: 0 };
}
