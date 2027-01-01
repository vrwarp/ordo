/** Lyrics pasted on a phone (src/lib/pastedSong.ts): read as on the computer, on slides of 1920×1080. */
import { DEFAULT_THEME } from '@ordo/domain';
import { describe, expect, it } from 'vitest';
import { pastedSong, readPastedSong } from '../src/lib/pastedSong.ts';

const song = (raw: string) => pastedSong(raw, { theme: DEFAULT_THEME });
const labels = (raw: string) => readPastedSong(raw).sections.map((s) => s.label);

describe('a song pasted on a phone', () => {
  it('takes the title and the author from the two lines on top', () => {
    const p = song('Great Is Thy Faithfulness\nThomas Chisholm\n\nVerse 1\nOne\nTwo\nThree');
    expect(p.title).toBe('Great Is Thy Faithfulness');
    expect(p.meta.author).toBe('Thomas Chisholm');
    expect(p.sections.map((s) => s.label)).toEqual(['Verse 1']);
    expect(p.sections[0]!.slides.map((s) => s.objects.map((o) => (o.type === 'text' ? o.text : '')))).toEqual(
      [['One\nTwo'], ['Three']],
    );
  });

  it('takes the lines that say who wrote it, one or several', () => {
    const one = readPastedSong('My Song\nWords and Music by Somebody\n\nVerse 1\nOne');
    expect([one.title, one.author]).toEqual(['My Song', 'Somebody']);
    const two = readPastedSong('My Song\nWords by Ann Example\nMusic by Bo Example\n\nVerse 1\nOne');
    expect([two.title, two.author]).toEqual(['My Song', 'Words by Ann Example | Music by Bo Example']);
    expect(two.sections.map((s) => s.label)).toEqual(['Verse 1']);
  });

  it('draws its words in the theme’s lyric box', () => {
    for (const s of song('Title\n\nVerse 1\nOne\nTwo\nThree').sections[0]!.slides) {
      expect(s.objects[0]!.box).toEqual(DEFAULT_THEME.lyricBox);
      expect(s.lyricObjectId).toBe(s.objects[0]!.id);
    }
  });

  it('keeps a chorus that comes again once, and sings it twice', () => {
    const p = song('Title\n\nVerse 1\nOne\n\nChorus\nSing\n\nVerse 2\nTwo\n\nChorus\nSing');
    expect(p.sections.map((s) => s.label)).toEqual(['Verse 1', 'Chorus', 'Verse 2']);
    const by = new Map(p.sections.map((s) => [s.id, s.label]));
    expect(p.arrangements[0]!.sectionIds.map((id) => by.get(id))).toEqual([
      'Verse 1',
      'Chorus',
      'Verse 2',
      'Chorus',
    ]);
  });

  it('takes chords out of the words', () => {
    const p = readPastedSong(
      'Title\nSomebody\n\nVerse 1\n[G]Amazing [C]grace\n\nChorus\nG      C\nHow sweet the sound',
    );
    expect(p.author).toBe('Somebody');
    expect(p.sections.map((s) => s.stanzas)).toEqual([[['Amazing grace']], [['How sweet the sound']]]);
  });

  it('never takes a line that is sung for the title, or a section for the author', () => {
    const plain = readPastedSong('One\nTwo\nThree\n\nFour');
    expect(plain.title).toBeUndefined();
    expect(plain.sections.flatMap((s) => s.stanzas.flat())).toEqual(['One', 'Two', 'Three', 'Four']);
    expect(song('One\nTwo\nThree').title).toBe('Untitled song');
    expect(readPastedSong('One\nTwo').sections[0]!.stanzas).toEqual([['One', 'Two']]);
    const bare = readPastedSong('Title\nVerse 1\n\nOne');
    expect([bare.title, bare.author]).toEqual(['Title', undefined]);
    expect(readPastedSong('Title\nVerse 1\nOne\nTwo').title).toBe('Title');
    expect(labels('Chorus\nSing')).toEqual(['Chorus']);
    expect(readPastedSong('{title: Mine}\n{artist: Me}\n\n[G]One').title).toBe('Mine');
  });
});
