/** A song that belongs to nobody, for the tests: chords in brackets, before the syllable they stand over. */
export type Section = { name: string; lines: string[] };
export const SONG: { title: string; key: string; tempo: number; sections: Section[] } = {
  title: 'Amazing Grace',
  key: 'G',
  tempo: 72,
  sections: [
    { name: 'Intro', lines: ['[G] / / / [C] / / / [G] / / / [D] / / /'] },
    {
      name: 'Verse 1',
      lines: [
        'A[G]mazing grace, how [C]sweet the [G]sound',
        'That saved a wretch like [D]me',
        'I [G]once was lost, but [C]now am [G]found',
        'Was [Em]blind, but [D]now I [G]see',
      ],
    },
    {
      name: 'Verse 2',
      lines: [
        "'Twas [G]grace that taught my [C]heart to [G]fear",
        'And grace my fears re[D]lieved',
        'How [G]precious did that [C]grace ap[G]pear',
        'The [Em]hour I [D]first be[G]lieved',
      ],
    },
    { name: 'Instrumental', lines: ['[G] / / / [C] / / / [Em] / / / [D] / / /'] },
    {
      name: 'Verse 3',
      lines: [
        'Through [G]many dangers, [C]toils and [G]snares',
        'I have already [D]come',
        "'Tis [G]grace hath brought me [C]safe thus [G]far",
        'And [Em]grace will [D]lead me [G]home',
      ],
    },
    { name: 'Ending', lines: ['[C] / / / [G] / / / [D] / / / [G]'] },
  ],
};

/** A line in pieces: each chord with the words up to the next one. */
export function piecesOf(line: string): { chord: string; words: string }[] {
  const out: { chord: string; words: string }[] = [];
  for (const m of line.matchAll(/(?:\[([^\]]*)\])?([^[]*)/g))
    if (m[0]) out.push({ chord: m[1] ?? '', words: m[2] ?? '' });
  return out;
}
