import {
  type Cue,
  DEFAULT_THEME,
  parseLyrics,
  type Presentation,
  type Slide,
  songFromParsed,
} from '@ordo/domain';
import { describe, expect, it } from 'vitest';
import { gridGroups } from '../src/decks/songGrid.ts';
import { compareVersions, findSongs, versionsOf } from '../src/lib/songVersions.ts';

const song = (title: string, words: string, extra: Partial<Presentation> = {}): Presentation => ({
  ...songFromParsed(parseLyrics(words), { title, theme: DEFAULT_THEME }),
  ...extra,
});
const a = song('Grace', 'Verse 1\nHow sweet the sound\nthat saved');
const b = song('Grace (Youth)', 'Verse 1\nHow sweet, the sound\nthat found\n\nBridge\nmy chains');
const c = song('Other', 'Verse 1\nsweet and the how of sound');

describe('finding a song', () => {
  it('looks in titles and words, a line as it is sung first', () => {
    expect(findSongs([c, b, a], 'how sweet the sound').map((s) => s.title)).toEqual([
      'Grace',
      'Grace (Youth)',
      'Other',
    ]);
    expect(findSongs([a, { ...b, archived: true }], 'grace')).toEqual([a]);
    expect(findSongs([{ ...a, kind: 'slides' }], '')).toEqual([]);
  });

  it('knows its versions by title or CCLI number and marks the lines they do not share', () => {
    const d = song('Amazing', 'Verse 1\nx', { meta: { tags: [], ccli: '7' } });
    const e = song('Zing', 'Verse 1\ny', { meta: { tags: [], ccli: '7' } });
    expect(versionsOf([a, b, c, d, e], a)).toEqual([a, b]);
    expect(versionsOf([a, b, c, d, e], e)).toEqual([e, d]);
    const [one, two] = compareVersions([a, b]);
    expect(one![0]!.lines.map((l) => l.only)).toEqual([false, true]);
    expect(two!.map((s) => s.lines.map((l) => l.only))).toEqual([[false, true], [true]]);
  });
});

describe('the grid of a show', () => {
  it('groups a song by its sections and numbers the slides through', () => {
    const tag = (part: string, label: string) => ({
      ...{ of: 's', rev: 1, title: 'Grace', use: 'u', key: part, code: label, n: 0 },
      part,
      label,
    });
    const slides = [
      { id: '1' },
      { id: '2', song: tag('p1', 'Verse 1') },
      { id: '3', song: tag('p1', 'Verse 1') },
      { id: '4', song: tag('p2', 'Bridge') },
      { id: '5' },
    ] as Slide[];
    const cues = slides.map((s, index) => ({
      index,
      kind: 'slide',
      slideId: s.id,
      ...(s.id === '4' ? { hidden: true } : {}),
    })) as unknown as Cue[];
    const g = gridGroups(cues, slides);
    expect(g.map((x) => x.song)).toEqual([undefined, 'Grace', undefined]);
    expect(g[1]!.parts.map((x) => [x.label, x.hidden, x.tiles.map((t) => t.n)])).toEqual([
      ['Verse 1', false, [2, 3]],
      ['Bridge', true, [4]],
    ]);
    expect(g[2]!.tiles[0]!.n).toBe(5);
  });
});
