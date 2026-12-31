import { describe, expect, it } from 'vitest';
import { proposedMarks } from './band.ts';
import { chordFromNumber, chordNumber, isChordNumber, MAJOR_KEYS, MINOR_KEYS, parseKey } from './chords.ts';
import { parseLyrics, parseSectionLabel } from './lyrics.ts';

/** Laid out as SongSelect prints a song with numbers; the words are in the public domain. */
const SHEET = `Amazing Grace
John Newton | Edwin Excell
(original key: G)
Key - A | Tempo - 81 | Time - 4/4

VERSE 1
1                 5
Amazing grace how sweet the sound
           6m           4      1
That saved a wretch     like - ly    me

INSTRUMENTAL
|  1  5  |  6m  4  |  1  5  |  6m  4  |

CHORUS
1            5
   I once was lost but now
6m            4              (1)  (To Br.)
   Was blind but now I see

TURNAROUND / OUTRO
|  1  |  1  |  1  |  1  |  (1)

BRIDGE
4
   Praise God praise God
(REPEAT)

CCLI Song # 22025
© Public Domain
For use solely with the SongSelect® Terms of Use. All rights reserved. www.ccli.com
CCLI License # 000000
`;
const section = (s: ReturnType<typeof parseLyrics>, label: string) =>
  s.sections.find((x) => x.label === label)!;
const inline = (l: { text: string; chords: readonly { at: number; c: string }[] }) =>
  [...l.chords].reverse().reduce((t, c) => `${t.slice(0, c.at)}[${c.c}]${t.slice(c.at)}`, l.text);

describe('chords as numbers', () => {
  it('are told from counts', () => {
    for (const s of ['1', '6m', '6m7', '4sus', 'b7', '5/7', '(1)', '57', '2m7(b5)'])
      expect(isChordNumber(s), s).toBe(true);
    for (const s of ['12', '8', '0', '4/4', 'Am', '1st', '', '1/8', '15'])
      expect(isChordNumber(s), s).toBe(false);
  });
  it('are the chord of a key, and back', () => {
    expect(chordFromNumber('6m', parseKey('A')!)).toBe('F#m');
    expect(chordFromNumber('(5/7)', parseKey('A')!)).toBe('(E/G#)');
    expect(chordFromNumber('b7', parseKey('D')!)).toBe('C');
    expect(chordFromNumber('6m', parseKey('Em')!)).toBe('Em');
    for (const k of [...MAJOR_KEYS, ...MINOR_KEYS])
      for (const n of ['1', '2m7', '3m', '4', '5/7', '6m', 'b7', '#4'])
        expect(chordNumber(chordFromNumber(n, parseKey(k)!), parseKey(k)!), `${n} in ${k}`).toBe(n);
  });
});

describe('a SongSelect sheet with numbers', () => {
  const s = parseLyrics(SHEET);
  it('gives its key, tempo, time and authors', () => {
    expect(s).toMatchObject({
      title: 'Amazing Grace',
      author: 'John Newton, Edwin Excell',
      key: 'A',
      tempo: 81,
      time: '4/4',
      ccli: '22025',
      numbers: 'keyed',
    });
    expect(s.keyGuessed).toBeUndefined();
    expect(s.flat).toBeUndefined();
  });
  it('puts nothing but words on the slides', () => {
    expect(s.sections.map((x) => [x.label, x.stanzas])).toEqual([
      ['Verse 1', [['Amazing grace how sweet the sound', 'That saved a wretch likely me']]],
      ['Instrumental', []],
      ['Chorus', [['I once was lost but now', 'Was blind but now I see']]],
      ['Ending', []],
      ['Bridge', [['Praise God praise God']]],
    ]);
  });
  it('has the chords over their words, in the key of the sheet', () => {
    expect(section(s, 'Verse 1').chart!.map(inline)).toEqual([
      '[A]Amazing grace how [E]sweet the sound',
      'That saved [F#m]a wretch [D]like[A]ly me',
    ]);
    expect(section(s, 'Instrumental').chart!.map((l) => l.chords.map((c) => c.c).join(' '))).toEqual([
      'A E F#m D A E F#m D',
    ]);
    expect(section(s, 'Ending').chart![0]!.chords).toHaveLength(5);
  });
  it('keeps the directions for the band', () => {
    expect(section(s, 'Chorus').chart!.at(-1)).toMatchObject({ note: 'To Br.', chords: [] });
    expect(section(s, 'Chorus').chart!.at(-2)!.chords.at(-1)!.c).toBe('(A)');
    expect(section(s, 'Bridge').chart!.at(-1)).toMatchObject({ note: 'REPEAT' });
  });
  it('without a key is in the one a person says', () => {
    const none = SHEET.replace(/^Key - .*\n/m, '').replace(/^\(original.*\n/m, '');
    expect(parseLyrics(none)).toMatchObject({ key: 'C', numbers: 'noKey' });
    const g = parseLyrics(none, 'G');
    expect(g).toMatchObject({ key: 'G', numbers: 'noKey' });
    expect(section(g, 'Instrumental').chart![0]!.chords[2]!.c).toBe('Em');
  });
  it('says when the spaces are gone', () => {
    const copied = parseLyrics(SHEET.replace(/^ +/gm, '').replace(/ {2,}/g, ' '));
    expect(copied.flat).toBe(true);
    expect(section(copied, 'Verse 1').stanzas[0]![0]).toBe('Amazing grace how sweet the sound');
  });
  it('reads the same sheet with letters', () => {
    const l = parseLyrics(
      'Song\nAnn | Bo\nKey - A | Tempo - 81 | Time - 4/4\n\nVERSE 1\nA       E\nWe de - clare it',
    );
    expect(l).toMatchObject({ title: 'Song', author: 'Ann, Bo', key: 'A', tempo: 81, time: '4/4' });
    expect(l.numbers).toBeUndefined();
    expect(l.sections.map((x) => x.stanzas)).toEqual([[['We declare it']]]);
  });
});

describe('numbers that are no chords', () => {
  it('leaves numbered verses and counting as they are', () => {
    const hymn = parseLyrics('Hymn\n\nVerse 1\n1\nAmazing grace\n\nVerse 2\n2\nTwas grace');
    expect(hymn.numbers).toBeUndefined();
    const count = parseLyrics('Kids\n\nVerse 1\n1 2 3 4\nJesus loves us more\n5 6 7\nAll the way to heaven');
    expect(count.numbers).toBeUndefined();
    expect(count.sections[0]!.stanzas[0]).toHaveLength(4);
  });
});

describe('a heading with two names', () => {
  it('is one section', () => {
    expect(parseSectionLabel('TURNAROUND / OUTRO')).toEqual({ label: 'Ending', short: 'E' });
    expect(parseSectionLabel('Bridge / Tag x2')).toEqual({ label: 'Bridge', short: 'B', repeat: 2 });
    expect(parseSectionLabel('Bridge / of sighs')).toBeNull();
  });
  it('marks its place on a PDF', () => {
    const sections = [{ id: 'e', label: 'Ending', short: 'E', lines: [] }];
    expect(proposedMarks({ found: [{ text: 'TURNAROUND / OUTRO', page: 0, y: 0.1 }] }, sections)).toEqual([
      { section: 'e', page: 0, y: 0.1 },
    ]);
  });
});
