import { describe, expect, it } from 'vitest';
import { parseLyrics, songFromParsed } from './lyrics.ts';
import { sectionChart } from './songChart.ts';
import {
  doubtfulLines,
  lineIsChords,
  lineIsWords,
  mergeSong,
  sameSong,
  syllables,
  toNextSyllable,
  withChartOf,
} from './songMerge.ts';

const cut = (t: string) => {
  const s = syllables(t);
  return s.map((a, i) => t.slice(a, s[i + 1]).trim());
};

describe('syllables', () => {
  it('breaks words near enough for a chord', () => {
    expect(cut('attendeth my way')).toEqual(['at', 'ten', 'deth', 'my', 'way']);
    expect(cut('grace that saved')).toEqual(['grace', 'that', 'saved']);
    expect(cut('奇異 恩典')).toEqual(['奇', '異', '恩', '典']);
  });
  it('moves a chord that slipped into a syllable', () => {
    const l = {
      text: 'Amazing grace',
      chords: [
        { at: 2, c: 'G' },
        { at: 8, c: 'C' },
      ],
    };
    expect(toNextSyllable(l).chords).toEqual([
      { at: 3, c: 'G' },
      { at: 8, c: 'C' },
    ]);
  });
});

describe('one press for a line', () => {
  it('chords into the words under them', () => {
    expect(lineIsChords('Verse 1\nA\nGrace and peace', 1)).toBe('Verse 1\n[A]Grace and peace');
    expect(lineIsChords('Am   Fz\nHow sweet', 0)).toBe('[Am]How s[Fz]weet');
  });
  it('and words that look like chords', () => {
    const text = lineIsWords('{title: x}\nVerse 1\nA D G\nsung', 2);
    const p = parseLyrics(text);
    expect(p.sections[0]!.stanzas).toEqual([['A D G', 'sung']]);
    expect(parseLyrics(lineIsChords(text, 2)).sections[0]!.chart![0]!.chords).toHaveLength(3);
  });
});

const slides = `{title: It Is Well}
Verse 1
When peace like a river attendeth my way
When sorrows like sea billows roll

Chorus
It is well with my soul`;
const chart = `{title: It is well (Hymn)}
{key: D}
{ccli: 25376}
Intro
[D] | [G]

Verse 1
When [D]peace like a [G]river attendeth my [D]way
When [Bm]sorrow like [E]sea billows [A]roll

Chorus
It is [D]well with my [G]soul`;

it('lines to look at', () => {
  expect(doubtfulLines('Verse 1\nG H D\nAmazing grace\nAm\nsung')).toEqual([
    { n: 1, text: 'G H D', as: 'words' },
    { n: 3, text: 'Am', as: 'words' },
  ]);
});

describe('a chart for a song that is there', () => {
  const p = songFromParsed(parseLyrics(slides));
  const f = parseLyrics(chart);
  it('is recognised by its number, then its title', () => {
    expect(sameSong([p], f)).toBe(p);
    const other = { ...p, title: 'Else', meta: { ...p.meta, ccli: '25376' } };
    expect(sameSong([p, other], f)).toBe(other);
    expect(sameSong([{ ...p, meta: { ...p.meta, ccli: '1' } }], f)).toBeUndefined();
  });
  it('keeps the slides, and asks about words that differ', () => {
    const m = mergeSong(p, f);
    expect(m.added.map((s) => s.label)).toEqual(['Intro']);
    expect(m.clashes).toEqual([
      expect.objectContaining({
        here: 'When sorrows like sea billows roll',
        file: 'When sorrow like sea billows roll',
      }),
    ]);
    const kept = withChartOf(p, f, m);
    expect(kept.sections[0]!.slides).toEqual(p.sections[0]!.slides);
    expect(kept.arrangements[0]!.sectionIds).toHaveLength(3);
    expect(kept.meta.key).toBe('D');
    const l = sectionChart(kept.sections[0]!)[1]!;
    expect(l.text).toBe('When sorrows like sea billows roll');
    expect(l.chords.map((c) => l.text.slice(c.at, c.at + 3))).toEqual(['sor', 'sea', 'rol']);
    const taken = withChartOf(p, f, m, new Set(m.clashes));
    expect(sectionChart(taken.sections[0]!)[1]!.text).toBe('When sorrow like sea billows roll');
  });
});
