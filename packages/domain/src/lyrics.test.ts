import { describe, expect, it } from 'vitest';
import {
  formatSongCredits,
  formatSongStreamCredits,
  isChordLine,
  isTitleSectionId,
  isTitleSlideId,
  nextFreeLabel,
  parseLyrics,
  parseSectionLabel,
  sectionSlideTexts,
  songBlankSection,
  songFromParsed,
  titleSectionId,
  titleSlideId,
  withSongTitleSlide,
} from './lyrics.ts';
import { expandCues } from './cues.ts';

describe('parseSectionLabel', () => {
  it('recognises labels and short forms', () => {
    expect(parseSectionLabel('Verse 1')).toEqual({ label: 'Verse 1', short: 'V1' });
    expect(parseSectionLabel('[Chorus]')).toEqual({ label: 'Chorus', short: 'C' });
    expect(parseSectionLabel('C2:')).toEqual({ label: 'Chorus 2', short: 'C2' });
    expect(parseSectionLabel('Pre-Chorus')).toEqual({ label: 'Pre-Chorus', short: 'PC' });
    expect(parseSectionLabel('{c: Bridge}')).toEqual({ label: 'Bridge', short: 'B' });
    expect(parseSectionLabel('Amazing grace')).toBeNull();
  });

  it('accepts misc, letter suffixes, parentheses and repeat markers (item 22)', () => {
    expect(parseSectionLabel('Misc 1')).toEqual({ label: 'Misc 1', short: 'M1' });
    expect(parseSectionLabel('Verse 1a')).toEqual({ label: 'Verse 1a', short: 'V1a' });
    expect(parseSectionLabel('V2B')).toEqual({ label: 'Verse 2b', short: 'V2b' });
    expect(parseSectionLabel('(Chorus)')).toEqual({ label: 'Chorus', short: 'C' });
    expect(parseSectionLabel('Chorus x2')).toEqual({ label: 'Chorus', short: 'C', repeat: 2 });
    expect(parseSectionLabel('Chorus (x3)')).toEqual({ label: 'Chorus', short: 'C', repeat: 3 });
    expect(parseSectionLabel('[Bridge 2 x2]')).toEqual({ label: 'Bridge 2', short: 'B2', repeat: 2 });
    expect(parseSectionLabel('Bridge 2x')).toEqual({ label: 'Bridge', short: 'B', repeat: 2 });
    expect(parseSectionLabel('Tag (repeat)')).toEqual({ label: 'Tag', short: 'T', repeat: 2 });
    expect(parseSectionLabel('Verse 1:')).toEqual({ label: 'Verse 1', short: 'V1' });
    // Lyrics that merely end in a repeat marker are not labels.
    expect(parseSectionLabel('Sing it again x2')).toBeNull();
    expect(parseSectionLabel('x2')).toBeNull();
    expect(parseSectionLabel('Choruses')).toBeNull();
  });

  it('numbers the next free label', () => {
    expect(nextFreeLabel('Chorus', ['Verse 1', 'Chorus'])).toBe('Chorus 2');
    expect(nextFreeLabel('Chorus', ['Chorus', 'Chorus 2', 'Chorus 3'])).toBe('Chorus 4');
    expect(nextFreeLabel('Verse', ['Verse 1', 'Verse 2a', 'Chorus'])).toBe('Verse 3');
    expect(nextFreeLabel('Verse', [])).toBe('Verse 1');
  });
});

describe('isChordLine', () => {
  it('needs two chord tokens unless the file is a chord chart (item 36)', () => {
    expect(isChordLine('G   C   D')).toBe(true);
    expect(isChordLine('| G | C |')).toBe(true);
    expect(isChordLine('A')).toBe(false);
    expect(isChordLine('Am')).toBe(false);
    expect(isChordLine('A', true)).toBe(true);
    expect(isChordLine('G C Hello')).toBe(false);
    expect(isChordLine('   ')).toBe(false);
  });
});

const SONGSELECT = `Great Song Title

Verse 1
Line one of verse
Line two of verse
Line three of verse
Line four of verse

Chorus
Chorus line one
Chorus line two

Verse 2
Second verse one
Second verse two

Chorus
Chorus line one
Chorus line two

CCLI Song # 1234567
Some Writer
© 2020 Some Publisher
For use solely with the SongSelect® Terms of Use. All rights reserved. www.ccli.com
CCLI License # 99999`;

describe('parseLyrics', () => {
  it('parses a SongSelect text export', () => {
    const s = parseLyrics(SONGSELECT);
    expect(s.title).toBe('Great Song Title');
    expect(s.ccli).toBe('1234567');
    expect(s.copyright).toContain('2020 Some Publisher');
    expect(s.sections.map((x) => x.label)).toEqual(['Verse 1', 'Chorus', 'Verse 2']);
    expect(s.order).toEqual(['Verse 1', 'Chorus', 'Verse 2', 'Chorus']);
    expect(s.sections[0]!.stanzas[0]).toHaveLength(4);
  });

  it('keeps the first line of the words when a person gave the title', () => {
    const sung = (text: string, title?: string) =>
      parseLyrics(text, undefined, title).sections.flatMap((s) => s.stanzas.flat());
    const words = 'Placeholder line one\nPlaceholder line two\nPlaceholder line three';
    expect(sung(words, 'My Song')).toEqual(words.split('\n'));
    expect(sung(`\n${words}`, 'My Song')).toEqual(words.split('\n'));
    expect(sung(words, 'Placeholder line one')).toEqual(words.split('\n'));
    expect(sung('Placeholder line one\n\nPlaceholder line two', 'My Song')).toHaveLength(2);
    const chart = parseLyrics('G      C\nPlaceholder line one', undefined, 'My Song');
    expect(chart.sections[0]!.chart![0]!.chords.map((c) => c.c)).toEqual(['G', 'C']);
    // No title given: the first line is the title, as before.
    expect(sung(words)).toEqual(words.split('\n').slice(1));
    expect(sung(words, '  ')).toEqual(words.split('\n').slice(1));
  });

  it('leaves a title line off the slides when the title was given too', () => {
    for (const title of ['Great Song Title', 'Great Song (our way)']) {
      const s = parseLyrics(SONGSELECT, undefined, title);
      expect(s.order).toEqual(['Verse 1', 'Chorus', 'Verse 2', 'Chorus']);
      expect(s.sections[0]!.stanzas[0]![0]).toBe('Line one of verse');
    }
    const s = parseLyrics('Great song title\n\nPlaceholder line one', undefined, 'Great Song Title');
    expect(s.sections.map((x) => x.stanzas)).toEqual([[['Placeholder line one']]]);
  });

  it('parses ChordPro and strips chords', () => {
    const s = parseLyrics(`{title: Song}
{artist: Someone}
{ccli: 555}
{c: Verse 1}
[G]Amazing [C]grace how [G]sweet
That saved a wretch
{c: Chorus}
[D]My chains are gone`);
    expect(s.title).toBe('Song');
    expect(s.author).toBe('Someone');
    expect(s.ccli).toBe('555');
    expect(s.sections[0]!.stanzas[0]).toEqual(['Amazing grace how sweet', 'That saved a wretch']);
    expect(s.sections[0]!.chart?.[0]?.chords.map((c) => c.c)).toEqual(['G', 'C', 'G']);
    expect(s.sections[1]!.label).toBe('Chorus');
  });

  it('drops chord-only lines', () => {
    const s = parseLyrics('Verse 1\nG   C   D\nHello world');
    expect(s.sections[0]!.stanzas).toEqual([['Hello world']]);
    expect(s.sections[0]!.chart).toEqual([
      {
        text: 'Hello world',
        chords: [
          { at: 0, c: 'G' },
          { at: 4, c: 'C' },
          { at: 8, c: 'D' },
        ],
      },
    ]);
  });

  it('keeps single-letter lyric lines unless the file has bracket chords (item 36)', () => {
    const plain = parseLyrics('Verse 1\nA\nmighty fortress is our God');
    expect(plain.sections[0]!.stanzas).toEqual([['A', 'mighty fortress is our God']]);
    expect(plain.sections[0]!.chart).toBeUndefined();
    const chart = parseLyrics('Verse 1\nA\n[D]mighty fortress is our God');
    expect(chart.sections[0]!.stanzas).toEqual([['mighty fortress is our God']]);
    expect(chart.sections[0]!.chart).toEqual([
      { text: '', chords: [{ at: 0, c: 'A' }], bars: true },
      { text: 'mighty fortress is our God', chords: [{ at: 0, c: 'D' }] },
    ]);
  });

  it('understands ChordPro short section directives (item 36)', () => {
    const s = parseLyrics(`{sov}
first verse
{eov}
{soc}
the chorus
{eoc}
{sov}
second verse
{eov}
{sob}
bridge line
{eob}
{soc}
the chorus
{eoc}`);
    expect(s.sections.map((x) => x.label)).toEqual(['Verse 1', 'Chorus', 'Verse 2', 'Bridge']);
    expect(s.order).toEqual(['Verse 1', 'Chorus', 'Verse 2', 'Bridge', 'Chorus']);
  });

  it('promotes a repeated label with different lyrics to the next free number (item 6)', () => {
    const s = parseLyrics(`Verse 1
one
two

Chorus
sing
loud

Verse 2
three

Chorus
sing
loud

Chorus
something
new

Chorus
sing
loud

Chorus
something
new`);
    expect(s.sections.map((x) => x.label)).toEqual(['Verse 1', 'Chorus', 'Verse 2', 'Chorus 2']);
    expect(s.sections[3]!.stanzas).toEqual([['something', 'new']]);
    expect(s.sections[3]!.short).toBe('C2');
    expect(s.order).toEqual(['Verse 1', 'Chorus', 'Verse 2', 'Chorus', 'Chorus 2', 'Chorus', 'Chorus 2']);
    // A repeat of an identical stanza differing only in case or spacing is still a repeat.
    const t = parseLyrics('Chorus\nSing  loud\n\nChorus\nsing loud');
    expect(t.sections).toHaveLength(1);
    expect(t.order).toEqual(['Chorus', 'Chorus']);
  });

  it('promotes a repeated numbered label and keeps its chords', () => {
    const s = parseLyrics('Verse 1\n[G]alpha\n\nVerse 2\nbeta\n\nVerse 1\n[C]gamma');
    expect(s.sections.map((x) => x.label)).toEqual(['Verse 1', 'Verse 2', 'Verse 3']);
    expect(s.sections[2]!.chart?.[0]?.chords).toEqual([{ at: 0, c: 'C' }]);
    expect(s.order).toEqual(['Verse 1', 'Verse 2', 'Verse 3']);
  });

  it('expands a repeat marker in the order', () => {
    const s = parseLyrics('Verse 1\na\n\nChorus x2\nb\n\nVerse 2\nc\n\n(Chorus)');
    expect(s.sections.map((x) => x.label)).toEqual(['Verse 1', 'Chorus', 'Verse 2']);
    expect(s.order).toEqual(['Verse 1', 'Chorus', 'Chorus', 'Verse 2', 'Chorus']);
    const labels = songFromParsed(s).arrangements[0]!.sectionIds;
    expect(labels).toHaveLength(5);
  });

  describe('credit lines', () => {
    const body = 'Verse 1\nPlaceholder line one\nPlaceholder line two\n\nVerse 2\nPlaceholder line three';
    const sung = ['Placeholder line one', 'Placeholder line two', 'Placeholder line three'];
    const read = (text: string) => {
      const s = parseLyrics(text);
      return { ...s, words: s.sections.flatMap((x) => x.stanzas.flat()) };
    };
    const TAIL = 'CCLI Song # 1234567\n© 2020 Some Publisher\nCCLI License # 99999';

    it.each([
      ['Words and Music by Somebody', 'Somebody'],
      ['Words & Music by Ann Example and Bo Example', 'Ann Example and Bo Example'],
      ['Written by Ann Example', 'Ann Example'],
      ['By Ann Example', 'Ann Example'],
      ['Written By Somebody', 'Somebody'],
      ['WORDS AND MUSIC BY ANN EXAMPLE', 'ANN EXAMPLE'],
      ['Words: Ann Example, 1850', 'Words: Ann Example, 1850'],
      ['Words by Ann Example\nMusic by Bo Example', 'Words by Ann Example | Music by Bo Example'],
      ['Ann Example | Bo Example', 'Ann Example | Bo Example'],
      ['Author: Ann Example', 'Ann Example'],
    ])('under the title: %s', (line, author) => {
      for (const text of [`My Song\n${line}\n\n${body}`, `My Song\n\n${line}\n${body}`]) {
        const s = read(text);
        expect([s.title, s.author]).toEqual(['My Song', author]);
        expect(s.order).toEqual(['Verse 1', 'Verse 2']);
        expect(s.words).toEqual(sung);
      }
    });

    it.each([
      ['Fake Author | Another Fake', 'Fake Author | Another Fake'],
      ['Written by Ann Example', 'Ann Example'],
      ['Words and Music by Ann Example', 'Ann Example'],
    ])('over the CCLI line: %s', (line, author) => {
      for (const gap of ['\n', '\n\n']) {
        const s = read(`My Song\n\n${body}${gap}${line}\n${TAIL}`);
        expect([s.author, s.ccli, s.copyright]).toEqual([author, '1234567', '2020 Some Publisher']);
        expect(s.words).toEqual(sung);
      }
      const s = read(`My Song\n\n${body}\n\n${line}\n© 2020 Some Publisher`);
      expect([s.author, s.copyright]).toEqual([author, '2020 Some Publisher']);
      expect(s.words).toEqual(sung);
    });

    it('takes the copyright too, and keeps who is named in both places', () => {
      const s = read(
        `My Song\n© 2019 Some Publisher\nWords by Ann Example\n\n${body}\n\nCCLI Song # 1234567\nBo Example`,
      );
      expect([s.author, s.copyright]).toEqual(['Bo Example | Words by Ann Example', '2019 Some Publisher']);
      expect(
        read(`{title: My Song}\nWritten by Ann Example\n{c: Verse 1}\nPlaceholder line one`),
      ).toMatchObject({
        author: 'Ann Example',
        order: ['Verse 1'],
      });
      expect(read(`Words and Music by Ann Example\n\n${body}`)).toMatchObject({
        author: 'Ann Example',
        words: sung,
      });
    });

    it.each([
      'Ann Example',
      'Written by Your hand',
      'Written By Your Hand',
      'Music by Night',
      'WRITTEN BY HAND',
      'Music by the river',
      'Words and music by the river',
      'By the river',
      'Words are not enough',
      'Written on a wall',
      'Placeholder one, music and words',
      'Somebody | somewhere',
    ])('keeps what could be sung: %s', (line) => {
      expect(read(`My Song\n\n${line}\n\n${body}`).words).toEqual([line, ...sung]);
      const end = read(`My Song\n\n${body}\n${line}\n${TAIL}`);
      expect(end.words).toEqual([...sung, line]);
      expect(end.author).toBeUndefined();
    });

    it('is one in brackets, and over the title, and not with chords', () => {
      expect(read(`My Song\n(Words & Music by Ann Example)\n\n${body}`)).toMatchObject({
        title: 'My Song',
        author: 'Ann Example',
        order: ['Verse 1', 'Verse 2'],
      });
      expect(read(`Words and Music by Ann Example\nMy Song\n\n${body}`)).toMatchObject({
        title: 'My Song',
        author: 'Ann Example',
        words: sung,
      });
      const s = read(`My Song\n\nMusic: [G]fills the [C]air\n\n${body}`);
      expect(s.author).toBeUndefined();
      expect(s.words).toEqual(['Music: fills the air', ...sung]);
    });

    it('leaves the verses their numbers when other words stand before them', () => {
      const s = read(`My Song\nAnn Example\n\n${body}`);
      expect(s.sections.map((x) => x.label)).toEqual(['Intro', 'Verse 1', 'Verse 2']);
      const names = (t: string) => read(t).sections.map((x) => x.label);
      expect(names('{title: T}\nPlaceholder\n\n{sov}\nOne\n{eov}')).toEqual(['Intro', 'Verse 1']);
      expect(names('My Song\nPlaceholder\n\nVerse 1\na\n\nIntro\nb')).toEqual(['Misc', 'Verse 1', 'Intro']);
      expect(names('My Song\n\nPlaceholder\n\nChorus\nb')).toEqual(['Verse 1', 'Chorus']);
    });

    it('keeps a last line with capitals all over', () => {
      for (const line of ['Written By Placeholder Alone', 'Written by Placeholder', 'By Placeholder Alone'])
        expect(read(`My Song\n\n${body}\n${line}\n${TAIL}`).words).toEqual([...sung, line]);
    });

    it('stops at a dozen', () => {
      const s = read(`My Song\n${'Words by Ann Example\n'.repeat(60)}Placeholder line one`);
      expect(s.words).toHaveLength(49);
    });

    it('leaves a credit-like line in the middle, and a title, alone', () => {
      expect(read('My Song\n\nVerse 1\nWritten by Ann\nPlaceholder line one').words).toHaveLength(2);
      expect(read(`Words by Heart\n\n${body}`)).toMatchObject({ title: 'Words by Heart', words: sung });
      expect(read(`My Song\nBy Placeholder Hand\nPlaceholder line one`).words).toHaveLength(2);
    });
  });

  it('treats unlabelled text as Verse 1', () => {
    const s = parseLyrics('\n\n\nfirst\nsecond\n\nthird');
    expect(s.sections[0]!.label).toBe('Verse 1');
  });
});

describe('slides and arrangements', () => {
  it('chunks stanzas by lines per slide', () => {
    expect(sectionSlideTexts({ label: 'V', short: 'V', stanzas: [['a', 'b', 'c', 'd', 'e']] }, 2)).toEqual([
      'a\nb',
      'c\nd',
      'e',
    ]);
  });

  it('builds a song whose default arrangement repeats sections in order', () => {
    const p = songFromParsed(parseLyrics(SONGSELECT), { linesPerSlide: 2 });
    expect(p.sections).toHaveLength(3);
    const labels = p.arrangements[0]!.sectionIds.map((id) => p.sections.find((s) => s.id === id)!.label);
    expect(labels).toEqual(['Verse 1', 'Chorus', 'Verse 2', 'Chorus']);
    const cues = expandCues({
      playlist: {
        id: 'pl',
        rev: 1,
        name: 'x',
        items: [{ id: 'i1', kind: 'presentation', presentationId: p.id }],
      },
      presentations: { [p.id]: p },
      media: {},
    });
    // V1 has 4 lines -> 2 slides, chorus 1 slide, V2 1 slide, chorus 1 slide
    expect(cues.map((c) => c.sectionShort)).toEqual(['V1', 'V1', 'C', 'V2', 'C']);
    expect(cues.map((c) => c.arrangementPos)).toEqual([0, 0, 1, 2, 3]);
  });

  it('recognises Blank and Turnaround section headers and creates empty Blank sections', () => {
    expect(parseSectionLabel('Blank')).toEqual({ label: 'Blank', short: 'BLK' });
    expect(parseSectionLabel('[Blank 2]')).toEqual({ label: 'Blank 2', short: 'BLK2' });
    expect(parseSectionLabel('Turnaround')).toEqual({ label: 'Blank', short: 'BLK' });
    const blank = songBlankSection();
    expect(blank.short).toBe('BLK');
    expect(blank.slides).toHaveLength(1);
    expect(blank.slides[0]!.objects[0]?.type === 'text' ? blank.slides[0]!.objects[0].text : '').toBe('');
    const blank2 = songBlankSection(undefined, 'Blank 2', 'BLK2');
    expect(blank2.label).toBe('Blank 2');
    expect(blank2.short).toBe('BLK2');
  });

  it('formats CCLI credits and materializes optional song title slides idempotently', () => {
    const p = songFromParsed(parseLyrics(SONGSELECT), { linesPerSlide: 2, titleSlide: true });
    expect(p.meta.titleSlide).toBe(true);
    expect(
      formatSongCredits(
        { tags: [], author: 'Some Writer', copyright: '© 2020 Some Publisher', ccli: '1234567' },
        '99999',
      ),
    ).toBe('Some Writer\n© 2020 Some Publisher · CCLI Song #1234567 · CCLI License #99999');
    expect(formatSongCredits({ tags: [], author: 'Writer', copyright: '2024 Pub', ccli: '555' })).toBe(
      'Writer\n© 2024 Pub · CCLI Song #555',
    );
    expect(formatSongStreamCredits({ tags: [], author: 'Writer', ccli: '555' }, '888')).toBe(
      'Writer · CCLI #555 · Lic #888',
    );

    const withTitle = withSongTitleSlide(p, { ccliLicense: '99999' });
    expect(isTitleSectionId(titleSectionId(p.id))).toBe(true);
    expect(isTitleSlideId(titleSlideId(p.id))).toBe(true);
    expect(withTitle.sections[0]?.id).toBe(titleSectionId(p.id));
    expect(withTitle.sections[0]?.short).toBe('TTL');
    expect(withTitle.arrangements[0]?.sectionIds[0]).toBe(titleSectionId(p.id));

    // Idempotent when applied twice:
    const twice = withSongTitleSlide(withTitle, { ccliLicense: '99999' });
    expect(twice.sections.filter((s) => isTitleSectionId(s.id))).toHaveLength(1);
    expect(twice.arrangements[0]?.sectionIds.filter((id) => isTitleSectionId(id))).toHaveLength(1);

    // Stripped cleanly when toggled off:
    const stripped = withSongTitleSlide({ ...withTitle, meta: { ...withTitle.meta, titleSlide: false } });
    expect(stripped.sections.some((s) => isTitleSectionId(s.id))).toBe(false);
    expect(stripped.arrangements[0]?.sectionIds.some((id) => isTitleSectionId(id))).toBe(false);

    // expandCues includes TTL and Blank steps in cue sequence:
    const blank = songBlankSection();
    const pWithBlank = {
      ...p,
      sections: [...p.sections, blank],
      arrangements: [
        {
          ...p.arrangements[0]!,
          sectionIds: [...p.arrangements[0]!.sectionIds, blank.id],
        },
      ],
    };
    const cues = expandCues({
      playlist: {
        id: 'pl',
        rev: 1,
        name: 'x',
        items: [{ id: 'i1', kind: 'presentation', presentationId: pWithBlank.id }],
      },
      presentations: { [pWithBlank.id]: pWithBlank },
      media: {},
    });
    expect(cues.map((c) => c.sectionShort)).toEqual(['TTL', 'V1', 'V1', 'C', 'V2', 'C', 'BLK']);

    // Custom arrangement placement (Blank -> Title -> Verse 1...) is preserved:
    const pBlankFirst = {
      ...p,
      sections: [...p.sections, blank],
      arrangements: [
        {
          ...p.arrangements[0]!,
          sectionIds: [blank.id, titleSectionId(p.id), ...p.arrangements[0]!.sectionIds],
        },
      ],
    };
    const cuesBlankFirst = expandCues({
      playlist: {
        id: 'pl',
        rev: 1,
        name: 'x',
        items: [{ id: 'i1', kind: 'presentation', presentationId: pBlankFirst.id }],
      },
      presentations: { [pBlankFirst.id]: pBlankFirst },
      media: {},
    });
    expect(cuesBlankFirst.map((c) => c.sectionShort)).toEqual(['BLK', 'TTL', 'V1', 'V1', 'C', 'V2', 'C']);
  });
});
