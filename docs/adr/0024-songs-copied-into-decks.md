# ADR 0024: A song goes into a deck as a copy that knows it is a song

## Context

A small gathering runs its songs from Decks (prd/11 J19 to J23). The words are in the library already. A deck needs them as
slides it can present, export, share and lock like any other, and the presenter needs to find "the chorus" while the band
plays. Sunday's song must not change because of Friday's deck, nor the other way around.

## Decision

1. **A copy.** Adding a song makes ordinary slides in the deck. Nothing done to them reaches the library, and a later change
   of the library's song does not reach the deck.
2. **Each slide says what it is a copy of** (`Slide.song`): the song and its revision, which adding of it, which singing of
   which section. It is optional and read leniently, so an older build shows the deck and only loses the marks on a save.
   No list of songs is stored beside the slides: a second record could disagree with them.
3. **Repeats are written out and kept the same.** An edit of one chorus changes all of them, said while it happens. "Only this
   one" makes it a section of its own. The editor does this when it changes the draft; the hub knows nothing of it.
4. **A section the order leaves out stays in the deck, hidden.**
5. **A background ends with its song.** A deck with songs clears a song's background on the first slide without one. Worked out
   when the show is made (`expandCues`), not stored. Decks without songs, and the booth's playlists of songs, are unchanged.

## Consequences

- Presenting, exports, deck links, merging and history needed no change.
- A mistake fixed in the library has to be fixed in each deck too. The stored revision allows an "update" later.
- Two pages that start on two repeats in the same moment can clash, as each page holds one slide; both versions are kept.

## Alternatives

- **A pointer to the library's song**: a change made for Sunday would appear in Friday's deck unasked, and everything that reads
  a deck would follow pointers.
- **A plain copy**: the grid could not name sections, and nothing could be changed for the whole song at once.
- **Asking before each edit of a repeat**: it would interrupt every typo fix.
