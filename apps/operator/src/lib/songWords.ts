import { firstText, type Presentation } from '@ordo/domain';
import type { Theme } from './themes.ts';
import { themeOf, themesOf } from './themeWords.ts';

/** What the finder knows of the song that a background is looked for. */
export type SongWords = {
  id: string;
  /** Its first lines, to be shown over the picture. */
  lines: string[];
  /** The themes that it sings of most, two at most, and the one that it is clearly about. */
  sung: Theme[];
  about?: Theme;
};

/** Two lines of a hymn; more would not fit over the picture. */
const FITS = 70;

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
    about: themeOf(text),
  };
}
