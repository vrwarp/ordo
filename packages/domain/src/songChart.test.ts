import fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import {
  capoShapes,
  chordNumber,
  guessKey,
  keyAt,
  keyName,
  parseChord,
  parseKey,
  transposeChord,
} from './chords.ts';
import { lyricSlide, parseLyrics, songFromParsed } from './lyrics.ts';
import { Presentation, type Section } from './schemas.ts';
import {
  chartColumns,
  chartGroups,
  isBandOnly,
  readChart,
  sectionChart,
  songInKey,
  type ShownLine,
} from './songChart.ts';

const key = (s: string) => parseKey(s)!;
const move = (from: string, to: string, chords: string) =>
  chords
    .split(' ')
    .map((c) => transposeChord(c, key(from), key(to)))
    .join(' ');
/** A line as ChordPro, to read a result at a glance; `!` marks a chord to be looked at. */
const inline = (l: ShownLine): string =>
  chartColumns(l)
    .map((c) => (c.chord ? `[${c.chord.c}${c.chord.check ? '!' : ''}]` : '') + c.words)
    .join('');
const section = (words: string[], chart?: string[]): Pick<Section, 'slides' | 'chart'> => {
  const s: Pick<Section, 'slides' | 'chart'> = { slides: words.map((w) => lyricSlide(w)) };
  if (chart) s.chart = parseLyrics(`{title: x}\nVerse 1\n${chart.join('\n')}`).sections[0]!.chart;
  return s;
};

describe('chords in other keys (SONG-7)', () => {
  it('spells a chord as the new key does', () => {
    expect(move('G', 'B', 'G C D/F# Em7 F Am7')).toBe('B E F#/A# G#m7 A C#m7');
    expect(move('G', 'Ab', 'G C D/F# Em7')).toBe('Ab Db Eb/G Fm7');
    expect(move('D', 'Eb', 'D F#m G A/C# Bm')).toBe('Eb Gm Ab Bb/D Cm');
    expect(move('C', 'Gb', 'C F G Am')).toBe('Gb Cb Db Ebm');
    expect(move('C', 'F#', 'C F G Am')).toBe('F# B C# D#m');
    expect(move('Em', 'F#m', 'Em C G D B7')).toBe('F#m D A E C#7');
  });
  it('never writes B#, Fb or a double sign', () => {
    const roots = [
      'C',
      'C#',
      'Db',
      'D',
      'D#',
      'Eb',
      'E',
      'F',
      'F#',
      'Gb',
      'G',
      'G#',
      'Ab',
      'A',
      'A#',
      'Bb',
      'B',
    ];
    for (const from of roots.filter((r) => !['D#', 'G#', 'A#'].includes(r)))
      for (const to of roots.filter((r) => !['D#', 'G#', 'A#'].includes(r)))
        for (const c of roots) {
          const out = transposeChord(c, key(from), key(to));
          if (from !== to) expect(out, `${c} from ${from} to ${to}`).not.toMatch(/B#|Fb|##|bb/);
          // the same distance, whatever the name
          const step = (a: string, b: string) => (pitchOf(b) - pitchOf(a) + 12) % 12;
          expect(step(from, c)).toBe(step(to, out));
        }
  });
  it('comes back as it was', () => {
    const chords = 'G C D Em Am7 Bm D/F# Cmaj7 Gsus4 A7';
    for (const k of ['Ab', 'A', 'Bb', 'B', 'C', 'Db', 'D', 'Eb', 'E', 'F', 'F#'])
      expect(move(k, 'G', move('G', k, chords))).toBe(chords);
  });
  it('knows what bands write, and leaves the rest alone (SONG-9)', () => {
    for (const c of [
      'G',
      'Bbmaj7',
      'F#m7b5',
      'Csus2',
      'G2',
      'A7sus4',
      'Dadd9',
      'E7(#9)',
      'C°',
      'Am7/G',
      'Bb/D',
      'Gmaj7(add13)',
    ])
      expect(parseChord(c), c).not.toBeNull();
    for (const c of ['Be', 'Coda', 'Add', 'Drums', 'H', 'Glory', 'Dim', ''])
      expect(parseChord(c), c).toBeNull();
    expect(move('G', 'A', 'Riff1 N.C. (G)')).toBe('Riff1 N.C. (A)');
  });
  it('writes numbers', () => {
    expect(
      'G C D/F# Em7 F B7'
        .split(' ')
        .map((c) => chordNumber(c, key('G')))
        .join(' '),
    ).toBe('1 4 5/7 6m7 b7 37');
    expect(
      'Em C G D'
        .split(' ')
        .map((c) => chordNumber(c, key('Em')))
        .join(' '),
    ).toBe('6m 4 1 5');
  });
  it('offers the capos with easy shapes first', () => {
    expect(capoShapes(key('B')).slice(0, 3)).toEqual([
      { capo: 2, reads: 'A', easy: true },
      { capo: 4, reads: 'G', easy: true },
      { capo: 7, reads: 'E', easy: true },
    ]);
    expect(keyName(keyAt(key('F#m'), -2))).toBe('Em');
  });
  it('guesses a key from the chords', () => {
    expect(guessKey(['G', 'C', 'G', 'D', 'G'])).toBe('G');
    expect(guessKey(['Em', 'C', 'G', 'D', 'Em'])).toBe('Em');
    expect(guessKey(['D', 'A', 'Bm', 'G'])).toBe('D');
    expect(guessKey([])).toBeUndefined();
  });
});
const pitchOf = (n: string) => {
  const p = [9, 11, 0, 2, 4, 5, 7][n.charCodeAt(0) - 65]!;
  return (p + (n[1] === '#' ? 1 : n[1] === 'b' ? 11 : 0)) % 12;
};

describe('chords over the words the slides have now (SONG-1 to SONG-3)', () => {
  const chart = ['A[G]mazing grace, how [C]sweet the [G]sound', 'That saved a wretch like [D]me'];
  it('shows whole lines, wherever a slide breaks them', () => {
    const s = section(['Amazing grace,\nhow sweet the sound', 'That saved a wretch like me'], chart);
    expect(sectionChart(s).map(inline)).toEqual(chart);
  });
  it('follows a word that was corrected or added', () => {
    const s = section(['Amazing grace, oh how sweet a sound\nThat saved a soul like me'], chart);
    expect(sectionChart(s).map(inline)).toEqual([
      'A[G]mazing grace, oh how [C]sweet a [G]sound',
      'That saved a soul like [D]me',
    ]);
  });
  it('keeps a chord whose word is gone, and marks it (SONG-2)', () => {
    const s = section(['Amazing grace, how sweet\nThat saved a wretch like me'], chart);
    const lines = sectionChart(s).map(inline);
    expect(lines.join('')).toContain('[G!]');
    expect(lines.join('').match(/\[/g)).toHaveLength(4);
  });
  it('loses no chord when every word is new, or gone', () => {
    for (const words of [['La la la'], [''], ['x y z', 'a b c d e f g h i j k l m n o p q r s t']]) {
      const got = sectionChart(section(words, chart)).flatMap((l) => l.chords);
      expect(got.map((c) => c.c).sort()).toEqual(['C', 'D', 'G', 'G']);
    }
  });
  it('gives a new line of words a line of its own', () => {
    const s = section(['Amazing grace, how sweet the sound\nHallelujah\nThat saved a wretch like me'], chart);
    expect(sectionChart(s).map(inline)).toEqual([chart[0], 'Hallelujah', chart[1]]);
  });
  it('stands over Chinese characters (SONG-6)', () => {
    const s = section(['奇異的恩典 何等甘甜'], ['奇異[G]恩典 何等[C]甘甜']);
    expect(sectionChart(s).map(inline)).toEqual(['奇異的[G]恩典 何等[C]甘甜']);
  });
  it('keeps bars and directions between the lines they were between', () => {
    const s = section(
      ['One two\nthree four'],
      ['[G]One two', '[C] / / / [D] / / /', '{direction: Drums in}', 'three [G]four'],
    );
    expect(sectionChart(s).map((l) => l.note ?? inline(l))).toEqual([
      '[G]One two',
      '[C]/ / / [D]/ / /',
      'Drums in',
      'three [G]four',
    ]);
    s.slides = [lyricSlide('One two'), lyricSlide('three and four')];
    expect(sectionChart(s).map((l) => l.note ?? inline(l))).toEqual([
      '[G]One two',
      '[C]/ / / [D]/ / /',
      'Drums in',
      'three and [G]four',
    ]);
  });
  it('is the words alone for a section without chords', () => {
    expect(sectionChart(section(['One\ntwo']))).toEqual([
      { text: 'One', chords: [] },
      { text: 'two', chords: [] },
    ]);
  });
});

describe('any edit of the words (fuzz)', () => {
  const word = fc.constantFrom('la', 'grace', 'the', 'sweet', '奇異', 'O', 'the,');
  const lines = fc.array(
    fc.array(word, { minLength: 1, maxLength: 6 }).map((w) => w.join(' ')),
    {
      minLength: 1,
      maxLength: 6,
    },
  );
  it('shows every word there is once, in order, and every chord there was', () => {
    fc.assert(
      fc.property(lines, lines, fc.array(fc.nat(30), { maxLength: 12 }), (old, now, at) => {
        const chart = old.map((text) => ({ text, chords: [] as { at: number; c: string }[] }));
        at.forEach((n, i) => {
          const l = chart[n % chart.length]!;
          l.chords.push({ at: n % (l.text.length + 1), c: `C${i}` });
        });
        for (const l of chart) l.chords.sort((a, b) => a.at - b.at);
        const got = sectionChart({ slides: [lyricSlide(now.join('\n'))], chart });
        const flat = (xs: string[]) => xs.join('').replace(/\s/g, '');
        expect(flat(got.map((l) => l.text))).toBe(flat(now));
        expect(got.flatMap((l) => l.chords.map((c) => c.c)).sort()).toEqual(at.map((_, i) => `C${i}`).sort());
        for (const l of got) {
          for (const c of l.chords) expect(c.at).toBeLessThanOrEqual(l.text.length);
          expect(
            chartGroups(l)
              .flat()
              .map((x) => x.words)
              .join(''),
          ).toBe(l.text);
        }
      }),
      { numRuns: 400 },
    );
  });
});

describe('how a person reads it', () => {
  const lines = sectionChart(section(['One two\nthree'], ['[G]One [D/F#]two', '{keychange: A}', '[A]three']));
  const read = (r: Parameters<typeof readChart>[2]) =>
    readChart(lines, key('G'), r).map((l) => l.key ?? inline(l));
  it('in another key, with the change of key inside it (SONG-8)', () => {
    expect(read({ key: key('Bb') })).toEqual(['[Bb]One [F/A]two', 'C', '[C]three']);
    expect(read({})).toEqual(['[G]One [D/F#]two', 'A', '[A]three']);
  });
  it('with a capo, and as numbers', () => {
    expect(read({ key: key('B'), capo: 4 })).toEqual(['[G]One [D/F#]two', 'A', '[A]three']);
    expect(read({ key: key('B'), as: 'numbers' })).toEqual(['[1]One [5/7]two', 'Db', '[1]three']);
  });
  it('writes the key that was chosen, of two names', () => {
    expect(read({ key: key('Gb') })[0]).toBe('[Gb]One [Db/F]two');
    expect(read({ key: key('F#') })[0]).toBe('[F#]One [C#/E#]two');
  });
});

describe('files (IN-1)', () => {
  const WANT = ['A[G]mazing grace, how [C]sweet the [G]sound', 'That saved a wretch like [D]me'];
  const chartOf = (text: string, label = 'Verse 1') =>
    parseLyrics(text)
      .sections.find((s) => s.label === label)
      ?.chart?.map((l) => inline(l));

  it('ChordPro with comments for headings, as SongSelect and WorshipTools write them', () => {
    const text = `{title: Amazing Grace}
{author: John Newton}
{key: G}
{tempo: 72}
{time: 3/4}
{capo: 2nd fret}
{flow: I V1 C V1 C C}
{ccli: 22025}

{comment: Intro}
[G] | [C] | [G] | [D]

{comment: Verse 1}
${WANT.join('\n')}
{direction: Repeat x2}

{comment: Chorus}
[G]My chains are [C]gone`;
    const p = parseLyrics(text);
    expect(p).toMatchObject({
      key: 'G',
      tempo: 72,
      time: '3/4',
      capo: 2,
      ccli: '22025',
      author: 'John Newton',
    });
    expect(p.sections.map((s) => s.label)).toEqual(['Intro', 'Verse 1', 'Chorus']);
    expect(p.order).toEqual(['Intro', 'Verse 1', 'Chorus', 'Verse 1', 'Chorus', 'Chorus']);
    expect(chartOf(text)?.slice(0, 2)).toEqual(WANT);
    expect(inline(p.sections[0]!.chart![0]!)).toBe('[G]| [C]| [G]| [D]');
    const song = songFromParsed(p);
    // The intro is the band's only: it has a chart and no slide.
    expect(song.sections.map(isBandOnly)).toEqual([true, false, false]);
    expect(song.sections.map((s) => s.slides.length)).toEqual([0, 1, 1]);
    expect(song.arrangements[0]!.sectionIds).toHaveLength(6);
    // It is stored, and read again, as it is.
    expect(Presentation.parse(JSON.parse(JSON.stringify(song))).sections).toEqual(song.sections);
  });

  it('chords on a line over the words, with spaces or a tab', () => {
    expect(
      chartOf(`Amazing Grace

Verse 1
 G                   C         G
Amazing grace, how   sweet the sound
                         D
That saved a wretch like me`),
    ).toEqual(WANT);
    expect(chartOf('T\n\nVerse 1\nG\tC\nOne two three')).toEqual(['[G]One two [C]three']);
  });
  it('a chord past the end of the words stays at the end', () => {
    expect(chartOf('T\n\nVerse 1\nG          C  D\nOne two')).toEqual(['[G]One two[C][D]']);
  });

  it('the environments of ChordPro, with a grid and a tab', () => {
    const text = `{title: T}
# a remark
{start_of_verse: label="Verse 1"}
${WANT.join('\n')}
{end_of_verse}
{start_of_grid label="Intro"}
| G . . . | C . D . |
{end_of_grid}
{soc}
[C]La la
{eoc}
{sot}
e|--0--2--|
{eot}
{chorus}`;
    const p = parseLyrics(text);
    expect(p.sections.map((s) => s.label)).toEqual(['Verse 1', 'Intro', 'Chorus']);
    expect(p.order).toEqual(['Verse 1', 'Intro', 'Chorus', 'Chorus']);
    expect(chartOf(text)).toEqual(WANT);
    expect(chartOf(text, 'Intro')).toEqual(['| [G]. . . | [C]. [D]. |']);
    expect(p.sections[2]!.stanzas).toEqual([['La la']]);
    expect(p.key).toBe('G');
    expect(p.keyGuessed).toBe(true);
  });

  it('a chord alone on its line, where letters are not names of sections', () => {
    expect(chartOf('{comment: Verse 1}\n[G]One two\n[C]')).toEqual(['[G]One two', '[C]']);
    expect(parseLyrics('[V1]\nOne [G]two\n[C]\nLa la').order).toEqual(['Verse 1', 'Chorus']);
  });
  it('a chord it does not know keeps its place, and words said over the line are no chord', () => {
    expect(chartOf('{comment: Verse 1}\n[G]One [Hx7]two [*Rit.]three')).toEqual([
      '[G]One [Hx7]two [*Rit.]three',
    ]);
  });
  it('leaves words without chords as they were', () => {
    const p = songFromParsed(parseLyrics('T\n\nVerse 1\nA\nBe still\n\nChorus\nGo'));
    expect(p.sections.every((s) => !('chart' in s))).toBe(true);
    expect(p.meta.key).toBeUndefined();
  });
});

describe('a song that gets another key of its own', () => {
  const p = {
    meta: { key: 'D', tags: [] },
    sections: [
      {
        id: 'v',
        chart: [
          {
            text: 'When peace',
            chords: [
              { at: 0, c: 'D' },
              { at: 5, c: 'A/C#' },
            ],
          },
          { text: 'said', chords: [{ at: 0, c: '*soft' }] },
          {
            text: 'up',
            key: 'E',
            chords: [
              { at: 0, c: 'E' },
              { at: 1, c: 'C#m' },
            ],
          },
        ],
      },
    ],
  } as unknown as Presentation;
  it('moves the chords and the later key, and leaves the words', () => {
    const q = songInKey(p, 'Bb');
    expect(q.meta.key).toBe('Bb');
    expect(q.sections[0]!.chart!.map((l) => l.chords.map((c) => c.c))).toEqual([
      ['Bb', 'F/A'],
      ['*soft'],
      ['C', 'Am'],
    ]);
    expect(q.sections[0]!.chart![2]!.key).toBe('C');
    expect(q.sections[0]!.chart!.map((l) => l.text)).toEqual(['When peace', 'said', 'up']);
  });
  it('without a key of its own only the key is set', () => {
    expect(songInKey({ ...p, meta: { tags: [] } } as never, 'G').sections).toBe(p.sections);
  });
});
