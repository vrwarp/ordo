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

describe('what stands before the first label', () => {
  const song = (top: string) => parseLyrics(`${top}\n\nVerse 1\nFirst words\n\nVerse 2\nSecond words\n`);

  it('a credit is who wrote it, and the verses keep their numbers', () => {
    for (const [line, author] of [
      ['Words and Music by Somebody', 'Somebody'],
      ['(Words & Music by Somebody Else)', 'Somebody Else'],
      ['Lyrics: Ann\nMusic: Ben', 'Ann, Ben'],
    ] as const) {
      const s = song(`My Title\n${line}`);
      expect(s.title).toBe('My Title');
      expect(s.author).toBe(author);
      expect(s.sections.map((x) => [x.label, x.stanzas.flat()])).toEqual([
        ['Verse 1', ['First words']],
        ['Verse 2', ['Second words']],
      ]);
    }
  });

  it('other words stay, under a name that the text gives to nothing else', () => {
    const s = song('My Title\nSome line nobody named');
    expect(s.sections.map((x) => x.label)).toEqual(['Intro', 'Verse 1', 'Verse 2']);
    expect(s.sections[0]!.stanzas).toEqual([['Some line nobody named']]);
    expect(parseLyrics('My Title\n\nFirst words\n\nChorus\nSing').sections.map((x) => x.label)).toEqual([
      'Verse 1',
      'Chorus',
    ]);
  });

  it('reads credits with brackets in them, before the title, and beside an author that is known', () => {
    expect(song('My Title\nMusic by Ann (ASCAP)').author).toBe('Ann (ASCAP)');
    const first = song('Words by A\nMusic by B\nText: C\nMy Title');
    expect([first.title, first.author, first.sections.length]).toEqual(['My Title', 'A, B, C', 2]);
    expect(song('{title: T}\n{artist: Ann}\nMusic: Ben').author).toBe('Ann, Ben');
  });

  it('takes no words for a credit: not without a label, and not with chords', () => {
    const s = parseLyrics('My Title\n\nMusic by the river\nFlows along\n\nSecond');
    expect(s.author).toBeUndefined();
    expect(s.sections[0]!.stanzas.flat()).toEqual(['Music by the river', 'Flows along', 'Second']);
    const c = song('My Title\n\nMusic: [G]fills the [C]air');
    expect(c.author).toBeUndefined();
    expect(c.sections[0]!.stanzas).toEqual([['Music: fills the air']]);
  });

  it('counts the names that directives give, and finds a free one when all are taken', () => {
    const names = (t: string) => parseLyrics(t).sections.map((x) => x.label);
    expect(names('{title: T}\nSome words\n\n{sov}\nOne\n{eov}')).toEqual(['Intro', 'Verse 1']);
    expect(names('My Title\nSome words\n\nVerse 1\na\n\nIntro\nb\n\nMisc\nc')).toEqual([
      'Misc 2',
      'Verse 1',
      'Intro',
      'Misc',
    ]);
  });

  it('a line of a verse that speaks of music is not a credit', () => {
    const s = parseLyrics('My Title\n\nVerse 1\nMusic by the river\n');
    expect(s.author).toBeUndefined();
    expect(s.sections[0]!.stanzas).toEqual([['Music by the river']]);
  });
});
