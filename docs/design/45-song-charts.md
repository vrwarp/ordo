# Design 45: Songs with chords

**Status: built.** This is how release A of [prd/16](../prd/16-charts.md) is built. The band's own page is [design/44](44-the-bands-page.md).

## One set of words

The slides own the words. A section also has `chart`, a list of lines:

| Field    | What it is                                                                                                            |
| -------- | --------------------------------------------------------------------------------------------------------------------- |
| `text`   | The words of a whole line **as they were when the chords were placed**                                                |
| `chords` | `{ at, c }`: a chord, and the character of `text` it stands before. `*text` is said over the words and is not a chord |
| `bars`   | The line has bars to play and no words                                                                                |
| `note`   | A direction that always holds                                                                                         |
| `key`    | The song is in this key from here on                                                                                  |

`sectionChart(section)` (`packages/domain/src/songChart.ts`) puts the chords over the words the slides have **now**. It compares the two
texts word by word, a Chinese character counting as a word:

- a word that stayed takes its chords along; so does one that was exchanged for another;
- a chord whose word is gone goes to the nearest word that stayed, marked `check`;
- lines are the chart's, wherever slides break them. A new line of words is a line of its own.

So no editor needs to know about chords. The song script, a phone, a live fix, a merge and an older app all change words, and none of them can
lose a chord. A fuzz test holds that every word is shown once and every chord is still there after any edit.

The other way, chords as marks in the slide's text, would have put them one mistake away from the screen, and every text tool would have had
to keep them.

**A band-only section** is a section with a chart and no slides. There is nothing of it that a screen could show, so no rule has to keep it
away.

`Section.chords`, from imports before this, has the names of the chords and not their places. Nothing reads it. Such a song gets its
chart by being imported again.

**Older versions.** An older hub drops the fields it does not know (`chart`, `meta.time`, `meta.capo`) and refuses nothing. Going back to an
older version and saving a song there therefore loses that song's chords.

## Keys

`packages/domain/src/chords.ts` reads a chord as root, quality and bass. In another key the root and the bass move by letter and by half
steps, so that F♯ in G is A♯ in B and D in E♭. B♯, F♭ and double signs are never written, and E♯ and C♭ only in keys that have them. What
is not understood stays as it was typed and is underlined.

A section's chords are in the key the song has reached by then, in the order the sections are written (`startKeys`). All keys of a song move
together.

Numbers count from the major key; in a minor key from its relative major, so Em in E minor is `6m`.

## Reading files

`parseLyrics` reads all of these, for pasting, for files and for the hub's import:

- ChordPro: directives with `:` or a space, `label="…"`, `{start_of_…}` and the short forms, grids, `{chorus}`, `{meta: …}`, `{time}`,
  `{capo}`, a second `{key}`, comments with `#`. Tabs are left out.
- What WorshipTools documents beyond it: `{comment: Verse 1}` for headings, `{flow: V1 C V2}`, `{keychange: D}`, `{direction: …}`.
- Chords on a line over the words, by column, with spaces or tabs. A chord over a gap belongs to the next word.
- SongSelect's printed sheet: `Key - A | Tempo - 81 | Time - 4/4`, with "original key" left out; a direction behind the chords, `(To Br.)`;
  `(REPEAT)`; a heading with two names, `TURNAROUND / OUTRO`; and words it pulls apart to make room, `de - clare`.
- Chords as numbers (`1`, `6m`, `5/7`), over the words, in bars or in brackets. They are kept as letters in the key of the file, so that
  everything else works as with letters, and whoever wants numbers chooses them. `hasNumbers` says when numbers are chords: verses are numbered
  too. With no key in the file, the New song window asks for it.

Text copied out of a PDF has lost its spaces, and with them where the chords stand. The New song window says so. SongSelect's ChordPro file of the
same song has them.

If the file names no key, `guessKey` proposes one, and the New song window asks. A file with no chords gives the same song as before.

**This was built from published format descriptions, not from the church's files.** Follow-up: three real songs from WorshipTools or
SongSelect, imported and compared by eye, before the band moves its songs (IN-5).

Sources: [ChordPro directives](https://www.chordpro.org/chordpro/chordpro-directives/),
[WorshipTools directives](https://www.worshiptools.com/en-us/docs/125-cp-directives),
[OnSong's ChordPro](https://onsongapp.com/docs/features/formats/chordpro).

## Showing them

`apps/operator/src/components/SongChart.tsx`, with its own styles and strings. It is on a song's page on a phone (**Chords**), in the song
script on a computer or an iPad (**Chords**), and `SongLines` alone is in the New song window. Key, capo and numbers there are for looking and
are not kept. A person's own settings are on the band's page.

## Editing and PDFs

A song's **Chart** window in Booth has three parts: the chart as each will see it, **Edit chords**, and **PDFs**. A chord is put over a syllable, moved a
letter at a time or dragged, and typed. Bars, directions, a section for the band only and a change of key are made there too. The file a song came
in with is kept, so its chart can be read again. A PDF has its key, its crop and which sections are on which part of a page, so that it turns with
the band. A newer version of a PDF takes the place of the old one for whoever had chosen it (`SongPdf.first`).

The key, tempo, order, leader and notes of a song in one plan are `band` on the item of the plan. The song keeps its own.

## Tests

`songChart.test.ts`, `lyrics.test.ts`, `lyrics.fuzz.test.ts`, `e2e/song-charts.spec.ts` and `e2e/worship-songs.spec.ts`.
