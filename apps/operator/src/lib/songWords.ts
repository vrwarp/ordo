import { firstText, type Presentation } from '@ordo/domain';
import { type Reading, readSong } from './ideas.ts';
import type { Theme } from './themes.ts';
import { themesOf } from './themeWords.ts';

/** What the finder knows of the song that a background is looked for. */
export type SongWords = {
  id: string;
  /** Its first lines, to be shown over the picture. */
  lines: string[];
  /** The themes that it sings of most, two at most. */
  sung: Theme[];
  /** What its pictures are chosen by. */
  read: Reading;
  /** Its verses, each once, for what it means. */
  verses: string[];
};

/** Two lines of a hymn; more would not fit over the picture. */
const FITS = 70;

/** The model reads no further than about this many words. */
const LONG = 85;
/** A text in pieces that the model reads to the end. */
const pieces = (text: string) => {
  const words = text.split(/\s+/).filter(Boolean);
  return Array.from({ length: Math.ceil(words.length / LONG) }, (_, i) =>
    words.slice(i * LONG, (i + 1) * LONG).join(' '),
  );
};

/** Of a song only: a sermon has something of every theme. */
export function songWords(p: Presentation | undefined): SongWords | undefined {
  if (p?.kind !== 'song') return undefined;
  const slides = p.sections.flatMap((s) => s.slides.map(firstText)).filter((t) => t.trim());
  const [first, second] = (slides[0] ?? '').split('\n').filter((line) => line.trim());
  const text = [p.title, ...slides].join('\n');
  return {
    id: p.id,
    lines: first && second && first.length + second.length <= FITS ? [first, second] : [first ?? p.title],
    sung: themesOf(text).slice(0, 2),
    read: readSong(p.title, slides.join('\n')),
    verses: [...new Set(p.sections.flatMap((s) => pieces(s.slides.map(firstText).join('\n'))))],
  };
}
