/** What a phone says about a plan, and which files it keeps of one (design/28 §3.10, §17.8). */
import type { Font, Media, Playlist, Presentation } from '@ordo/domain';
import { describe, expect, it } from 'vitest';
import { beginsWithin, findingWords, LATE_MS, toCheck, venueToday } from '../src/lib/planWords.ts';
import { planFindings } from '../src/lib/planFindings.ts';
import { sortPlaylistsUpcoming } from '../src/lib/playlists.ts';
import { bytesOf, keptWhole, planFiles } from '../src/services/keepOffline.ts';

const file = (hash: string, bytes: number) => ({ hash, bytes, mime: 'x/y' });
const image = (id: string, bytes: number, state = 'ready') =>
  ({
    id,
    name: id,
    kind: 'image',
    state,
    original: file(`big-${id}`, bytes * 10),
    delivery: file(id, bytes),
  }) as unknown as Media;
const video = {
  id: 'vid',
  name: 'vid',
  kind: 'video',
  state: 'ready',
  original: file('vid-big', 9e8),
  delivery: file('vid-play', 5e8),
  poster: file('vid-still', 7),
} as unknown as Media;
const font = (family: string, hash: string, more: object = {}) =>
  ({ id: hash, family, weight: 400, file: file(hash, 100), ...more }) as unknown as Font;
const deck = {
  id: 'd',
  kind: 'deck',
  title: 'Deck',
  arrangements: [],
  backgroundMediaId: 'vid',
  sections: [
    {
      id: 's',
      slides: [
        {
          id: '1',
          objects: [
            { id: 'i', type: 'image', mediaId: 'pic' },
            { id: 't', type: 'text', text: 'a', style: { fontFamily: 'Lato' } },
          ],
        },
      ],
    },
  ],
} as unknown as Presentation;
const plan = {
  id: 'p',
  rev: 1,
  name: 'Sunday',
  items: [
    { id: 'a', kind: 'presentation', presentationId: 'd', backgroundMediaId: 'bg' },
    { id: 'b', kind: 'media', mediaId: 'pic' },
    { id: 'c', kind: 'presentation', presentationId: 'gone' },
  ],
} as unknown as Playlist;
const lib = {
  presentations: [deck],
  media: [image('pic', 3), image('bg', 5), image('other', 99), video],
  fonts: [
    font('Lato', 'lato'),
    font('Lato', 'lato-other', { scope: 'another-deck' }),
    font('Inter', 'inter'),
  ],
};

describe('a plan kept offline', () => {
  it('is its stills and its fonts, each once, and no video', () => {
    const files = planFiles(plan, lib);
    expect(files.map((f) => f.hash).sort()).toEqual(['bg', 'lato', 'pic', 'vid-still']);
    expect(bytesOf(files)).toBe(115);
  });

  it('is whole only with every file it needs now', () => {
    const files = planFiles(plan, lib);
    const hashes = files.map((f) => f.hash);
    expect(keptWhole(plan, files, { plans: {} })).toBeUndefined();
    expect(keptWhole(plan, files, { plans: { p: { hashes, bytes: 115 } } })).toBe(true);
    expect(keptWhole(plan, files, { plans: { p: { hashes: hashes.slice(1), bytes: 115 } } })).toBe(false);
    // Written down before the files came: a page that was closed meanwhile.
    expect(keptWhole(plan, files, { plans: { p: { hashes, bytes: 0 } } })).toBe(false);
  });
});

describe('the words about a plan', () => {
  const by =
    <T extends { id: string }>(l: T[]) =>
    (id: string) =>
      l.find((x) => x.id === id);

  const count = (media: Media[], fonts = lib.fonts) =>
    toCheck(planFindings(plan, { presentation: by(lib.presentations), media: by(media), fonts }));

  it('a font the library lacks counts, one drawn with a match does not', () => {
    expect(count(lib.media, [])).toBe(2);
    expect(count(lib.media, [font('Lato', 'x', { standIn: { family: 'Carlito' } })])).toBe(1);
  });

  it('counts what is to be looked at', () => {
    expect(count(lib.media)).toBe(1);
    const failed = [image('pic', 3, 'failed'), image('bg', 5), video];
    expect(count(failed)).toBeGreaterThan(1);
    expect(
      findingWords(
        { level: 'stop', itemId: 'b', what: 'media_failed', mediaId: 'pic', use: 'item' } as never,
        { media: by(failed) },
      ),
    ).toBe('The file “pic” could not be processed');
  });

  it('knows how soon the service begins at the venue', () => {
    const at = { serviceDate: '2026-12-27', serviceTime: '10:00' };
    const ten = Date.parse('2026-12-27T18:00:00Z');
    const zone = 'America/Los_Angeles';
    expect(beginsWithin(at, zone, LATE_MS, ten - 59 * 60_000)).toBe(true);
    expect(beginsWithin(at, zone, LATE_MS, ten - 61 * 60_000)).toBe(false);
    expect(beginsWithin(at, zone, LATE_MS, ten + 1000)).toBe(false);
    expect(beginsWithin({ serviceDate: at.serviceDate }, zone, LATE_MS, ten)).toBe(false);
    expect(venueToday(zone, Date.parse('2026-12-27T05:00:00Z'))).toBe('2026-12-26');
  });

  it('two services on one day come by their time', () => {
    const p = (name: string, serviceTime?: string) =>
      ({ name, serviceDate: '2026-12-27', serviceTime }) as Playlist;
    const list = [p('no time'), p('evening', '18:00'), p('morning', '09:30')];
    expect(sortPlaylistsUpcoming(list, '2026-12-26').map((x) => x.name)).toEqual([
      'morning',
      'evening',
      'no time',
    ]);
  });
});
