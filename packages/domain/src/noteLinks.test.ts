import { describe, expect, it } from 'vitest';
import { cutNotes, noteLink, noteParts, withoutNoteLinks } from './noteLinks.ts';
import { formatStageNotesPlain, parseStageNoteLine } from './stageNotes.ts';

const URL = 'https://docs.example.org/sheet/d/1/edit#gid=0';

describe('links in speaker notes', () => {
  it('are kept as a mark, or as they stand when the words say the address', () => {
    expect(noteLink('Master Calendar', URL)).toBe(`[Master Calendar](${URL})`);
    expect(noteLink('  [the] list ', 'https://a.org/x_(y)')).toBe('  [(the) list](https://a.org/x_%28y%29) ');
    expect(noteLink(`Directory: ${URL}`, URL)).toBe(`Directory: ${URL}`);
    expect(noteLink('x', 'javascript:alert(1)')).toBe('x');
    expect(noteLink('x', 'slide:abc')).toBe('x');
    expect(noteLink(' ', URL)).toBe(' ');
  });
  it('keep every word of a long passage', () => {
    const long = 'word '.repeat(80).trim();
    const kept = noteLink(long, URL);
    expect(kept).toContain(`](${URL})`);
    expect(withoutNoteLinks(kept)).toBe(long);
    expect(noteLink('**', URL)).toBe('**');
  });
  it('are cut whole, and nothing else goes with them', () => {
    const mark = `[Go](${URL})`;
    expect(cutNotes(`Aside [ then ${mark} on`, 17)).toBe('Aside [ then ');
    expect(cutNotes(`Aside [ then ${mark}`, 10)).toBe('Aside [ th');
    expect(cutNotes(mark, 500)).toBe(mark);
  });
  it('may have brackets in their address, and end before the sentence does', () => {
    expect(noteParts('[Foo](https://a.org/Foo_(bar)) x')).toEqual([
      { text: 'Foo', link: 'https://a.org/Foo_(bar)' },
      { text: ' x' },
    ]);
    const link = (t: string) => noteParts(t).find((p) => p.link)?.link;
    expect(link('(See https://x.com/page.)')).toBe('https://x.com/page');
    expect(link('(see https://x.com/a_(b)).')).toBe('https://x.com/a_(b)');
    expect(noteParts('[**a** b](https://x.com/)').map((p) => [p.text, p.link, !!p.highlight])).toEqual([
      ['a', 'https://x.com/', true],
      [' b', 'https://x.com/', false],
    ]);
    expect(noteParts('2 ** 3', { marks: true })).toEqual([{ text: '2 ** 3' }]);
  });
  it('are read fast from hostile notes', () => {
    for (const t of ['[', '[a](https://', '[a](https://x(', 'https://))))', '](', '[a](https://x()']) {
      const t0 = performance.now();
      noteParts(t.repeat(Math.ceil(10_000 / t.length)));
      expect(performance.now() - t0).toBeLessThan(1000);
    }
  });
  it('are pieces of the notes, beside highlights and cues', () => {
    expect(noteParts(`See **the [Calendar](${URL}) now** - (${URL}). [PAUSE]`)).toEqual([
      { text: 'See ' },
      { text: 'the ', highlight: true },
      { text: 'Calendar', link: URL, highlight: true },
      { text: ' now', highlight: true },
      { text: ' - (' },
      { text: URL, link: URL },
      { text: '). [PAUSE]' },
    ]);
    expect(noteParts('[bad](javascript:alert(1))')).toEqual([{ text: '[bad](javascript:alert(1))' }]);
  });
  it('show their words on the Stage screen, not as a cue', () => {
    expect(parseStageNoteLine(`[Calendar](${URL}) - use CE [PAUSE]`).tokens).toEqual([
      { kind: 'text', text: 'Calendar - use CE ' },
      { kind: 'cue', text: 'PAUSE' },
    ]);
    expect(parseStageNoteLine(`[Calendar](${URL})`)).toEqual({
      plain: false,
      bullet: false,
      tokens: [{ kind: 'text', text: 'Calendar' }],
    });
    expect(formatStageNotesPlain(`- **x** [Calendar](${URL})`)).toBe('• x Calendar');
    expect(withoutNoteLinks('[PAUSE] (now)')).toBe('[PAUSE] (now)');
  });
});
