# Design 41: Music playlists

Status: built (2026-12-28). Not yet heard on the booth computer. The decisions are in [ADR 0036](../adr/0036-music-playlists.md).
Builds on loops ([design/37](37-playlist-loops.md)).

## 1. In short

- **A music playlist is songs in an order**, kept in Library > Music and used again from week to week. It starts over after its last
  song and can be shuffled.
- **A loop plays one**, in place of the single sound file it could play before (which it still can).
- **Pre-service and Post-service are loops that come ready made** in a playlist's "Loops, timers…" tab.
- **Live shows the song, its time left and the next one**, with **Next song**, **Fade out music** and **Play music**.

## 2. Library > Music

Seen by who may operate. Three columns: the music playlists, the songs of the open one, and the sound files to add from. Files from the
computer are uploaded and added in one step. Songs are put in order by dragging or by their menu. Every change is saved as it is made:
there is no Save button to forget, and History… brings an earlier version back, without the songs that were deleted since.

Deleting a sound file names the music playlists it is in. Deleting a music playlist names the playlists that play it.

## 3. In a playlist

- **Add Pre-service** puts a loop at the top: the countdown to the service's time, and the music playlist if there is only one.
- **Add Post-service** puts one at the end, with the music and no countdown. One slide is enough.
- **Background music** of a loop: none, a music playlist, or only one song.
- **The music carries on through the next item**: off unless chosen, and no further than that one item. Skipped items do not count.
- **Stage screen**: "Service starting soon", or no words (`LoopItem.part`, `after`). After a service nothing is about to start.

A song that is missing or failed is left out with a warning, and the others play. A music playlist that is gone leaves the loop silent.
The readiness strip says so before the service.

## 4. In the service

| What happens                    | The music                                                                        |
| ------------------------------- | -------------------------------------------------------------------------------- |
| A song ends                     | The next begins; after the last, the first                                       |
| Another announcement            | Is not touched                                                                   |
| A video with sound              | Fades out and waits, then goes on where it was. The slide's own video counts too |
| The loop is left                | Fades out over the church's time (4 s), or carries on through the next item      |
| Going back to the loop          | Comes back on the song it was playing, where it was                              |
| Next song                       | The next begins while the one before fades                                       |
| Fade out music, then Play music | Out until Play music or until the loop is entered again; then where it was       |
| End service                     | Fades out                                                                        |

**A running service keeps the songs it began with.** A change in the Library is heard from the next Go live.

## 5. How it works

- **The library's music playlists are the settings document `music`** (`MusicPlaylist[]`). It has merging by id, history and the offline
  copy already. Outputs do not get it: a service has its songs in its loops.
- **`withMusic` copies the songs into the loop at Go live** (`LoopItem.music`), so that the live state has everything and a fallback
  computer needs nothing more.
- **The state holds a number, not a list**: `AudioContent.song` counts on from 0 and `seed` is the number to shuffle by. `songAt(list,
  song, seed)` is pure, so the hub, the screens and the pages agree on the song and the next one without asking.
- **`LiveState.music` keeps the place** of each loop's music when it stops, whatever stopped it.
- **Who moves on**: the audio master's `audio.ended`, which names the start it belongs to (`startedAt`), so that a late one cannot skip a
  song. Is there none, because the window is closed or cannot play the file, the hub moves on 1.5 s after the song's length
  (`songDue`). The fallback computer does the same.
- **Only the audio master downloads the songs**, and it has the next one ready before it is needed.

## 6. Out of ProPresenter

**The audio playlists** are in the file `Audio` of ProPresenter's `Playlists` folder. In the import they become music playlists, with the
songs in their order. A playlist in a folder has the folder in its name.

- **A song whose file is not in the import** is looked for among the library's sound files by its name. Is it not there either, it keeps its
  place and waits: `songs[].file` is the file's name, and `mediaId` is no media. A service skips it, as any song that is missing. The import
  card and Library > Music list these files and take them; which song a file is for is known by its name.
- **Imported again**, what was changed here stays and what is new there comes (`mergeById`, with the last import as the base).
- It needs somebody who runs services, as the rest of the Configuration does: the music is in the settings.

**What plays it** is a slide's macro, or an action of the slide. The hub looks for music that starts before the first song or after the last
(`loopOffers`), and the import card offers the loop that does the same: the decks, videos and pictures after the start up to the first
song, header or empty slide, with the macro's countdown. **Nothing is changed until somebody takes the offer**: the import cannot know that
the slides may turn by themselves.

- A slide that shows nothing and only starts the music is left out; the lighting it sends is the loop's.
- Is something between the loop and what clears the audio, such as a slide for the lights, the music carries on through it.
- An offer that was taken, or whose items are gone, is not made again.
- A slide whose macro or action starts music, or clears the audio, does the same here (§7), in a loop or not. A music playlist that ordo
  does not have is in the log.
- A deck that was imported before gets this in its place, once each time it is another in ProPresenter; it is no copy for that.

## 7. A slide or an item that starts music, or fades it out

`Slide.onShow` and, on a deck, video, picture or timer, `PlaylistItem.onShow`: what comes with it as it goes live. It has `music`: `{ play }`
a music playlist, or `{ fade }`. It is a place for more of the kind, such as a slide that starts a stage timer.

- **It plays on, whatever is shown**, until something fades it, another playlist or a loop with its own music begins, or the service ends.
  Clear slide leaves it. Next song and Fade out music are as in a loop.
- **A slide's goes each time it is shown, an item's once as the item is entered.** Where both have one, the slide's goes.
- **The same playlist again goes on.** Going back to the slide does not start it over. Faded out before that, it begins at its first song.
- **A video with sound has it wait** (`Cue.holdsMusic`), also a video that is an item, and it goes on with what comes next.
- **In a loop with music of its own**, a slide that starts another is passed over; one that fades has the loop's music stay out until the
  loop is left.
- **A slide's own sound** gives way to the music it starts: one thing is heard at a time.
- A service has the playlists its slides and items start in `playlist.music`; of the church's others nothing is downloaded. An update of the
  show goes on with the song, also where the slide that started it is gone.
- A phone does not change it, and a deck from a guest comes without it.

## 8. Left for later

- Starting and fading music from any item or slide.
