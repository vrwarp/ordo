import {
  isChordLine,
  type ParsedSong,
  parseLyrics,
  parseSectionLabel,
  type Presentation,
  songCredit,
  songFromParsed,
  type Theme,
} from '@ordo/domain';

/**
 * Lyrics pasted where there is no field for the title or the author (a phone): the lines before the first empty one
 * are the title and the author when they are one or two lines and no section, chords or ChordPro. The rest is read as
 * everywhere else (`parseLyrics`).
 */
export function readPastedSong(raw: string): ParsedSong {
  const text = raw.replace(/\r\n?/g, '\n').trim();
  const lines = text.split('\n').map((l) => l.trim());
  const gap = lines.indexOf('');
  const words = (l: string | undefined) =>
    !!l && !/^[[{(]/.test(l) && !parseSectionLabel(l) && !isChordLine(l);
  // A section or a ChordPro line first: there is no title, or `{title: …}` gives it.
  if (/^[[{(]/.test(lines[0]!) || parseSectionLabel(lines[0]!)) return parseLyrics(text);
  // `parseLyrics` takes a line that says who wrote it, however many there are.
  if (words(lines[0]) && lines[1] && songCredit(lines[1], true)) return parseLyrics(text);
  const titled = words(lines[0]) && (gap === 1 || gap === 2 || !!parseSectionLabel(lines[1] ?? ''));
  // The first line is sung, not a title: `parseLyrics` would take it for one.
  if (!titled) return { ...parseLyrics(`Untitled song\n\n${text}`), title: undefined };
  if (gap !== 2 || !words(lines[1])) return parseLyrics(text);
  const song = parseLyrics([lines[0]!, ...text.split('\n').slice(2)].join('\n'));
  return { ...song, author: song.author ?? lines[1]!.slice(0, 300) };
}

/** The song to save. */
export function pastedSong(raw: string, opts: { theme: Theme; linesPerSlide?: number }): Presentation {
  return songFromParsed(readPastedSong(raw), {
    ...opts,
    original: { name: 'Pasted text', text: raw },
    source: { kind: 'paste' },
  });
}
