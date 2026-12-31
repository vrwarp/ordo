# Design 37: Loops in the playlist

Status: built (2026-12-27), all of it in one change; §6 and §8 say where that differs from the plan. The owner decided on 2026-12-27 that a loop holds decks, videos and pictures,
exists only in a playlist, that the announcement loops in the library become ordinary decks, and that a show from Decks can repeat (§5).
§10 lists what is still open.

## 1. In short

- **A loop is a playlist item that holds decks, videos and pictures.** It plays them one after the other and starts over.
  Slides and pictures move on by time, a video when it ends.
- **A deck is only a deck.** The type "Announcement loop" goes away. Any deck can be in a loop, and be presented by hand in
  the same service, with no copy.
- **Existing loops keep playing.** Each becomes a deck, and each playlist item that shows one becomes a loop holding it (§6).
  Without the second half, a prepared pre-service loop would stop on its first slide.
- **The engine was nearly there.** A loop already was "all slides of one playlist item". An item with several decks needed few
  changes in the live state; videos some more (§4). Most of the work was in the places that look for decks in a playlist (§7) and in the upgrade.

## 2. Why

`Presentation.kind` is `song`, `slides` or `loop`. The first two say what a thing is, the third how it is played. So:

- A deck made as slides cannot become a loop. The way back exists only for a loop that came from PowerPoint ("Treat as slides").
- A deck cannot loop before the service and be clicked through in it, except as a copy.
- All announcements have to be in one deck. Two decks in a row are two loops, and the first never ends by itself.
- Music and countdown are already on the playlist item, the timing is in the deck.

### Playlist only

|         | Because                                                                                                                                                                    |
| ------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| For     | The library gets no new kind of thing: no page, sharing, history or trash for it. A change for Sunday cannot alter Wednesday. Duplicating a playlist brings the loop along |
| Against | Three prepared services have three loops to change. A finished announcement can live on in one of them. A loop cannot be found in the library                              |

A change inside a deck still reaches every loop that holds it. "Copy a loop from another playlist" (§5) softens the rest.
Saved loops can be added later on top of this; taking them away again would be hard.

### Not chosen

- _A switch on the deck._ Small, but one deck still could not be both, and a loop would still be one deck.
- _A mark on neighbouring presentation items ("these three loop")._ An older version would at least show the decks. But music
  and countdown would have no owner, dragging one item out would split the loop, and the live state's rule "an item is one
  loop" (`autoAdvance`, Next, Prev) would have to be rewritten.

## 3. What is stored

A new kind in `PlaylistItem` (`packages/domain/src/schemas.ts`):

```ts
{
  id: Id;
  kind: 'loop';
  title?: string;            // "Before the service"; absent: the deck's title, or "Loop" with several
  entries: LoopEntry[];      // at most 50; may be empty while it is being built
  defaultSlideMs: number;    // for slides and pictures without a time of their own; new loops: 8000
  audioMediaId?: Id;         // these four as on a presentation item, once for the whole loop
  countdownTimer?: TimerSpec;
  trigger?: ItemAction[];     // what happens as it starts (design/47)
  transition?: Transition;
  showMedia?: boolean;
  skipped?: boolean;
}

type LoopEntry = LoopDeck | LoopMedia;

type LoopDeck = {
  id: Id;                    // unique in the playlist, among items too
  kind: 'presentation';
  presentationId: Id;
  arrangementId?: Id;        // these as on a presentation item, for this deck
  sections?: Id[];
  hiddenSlides?: Id[];
  backgroundMediaId?: Id;
  keepBackground?: boolean;
};

type LoopMedia = {
  id: Id;
  kind: 'media';
  mediaId: Id;               // a video or a picture
  durationMs?: number;       // pictures only
  audio?: { pairId?: Id; gainDb?: number }; // as on a media item
};
```

- **Entries of several kinds from the start.** An older version drops an item it cannot read, so videos added later would
  cost it the whole loop.

- **References, no copies.** The same deck may be in a loop twice, and elsewhere in the playlist.
- **Not in a loop:** songs (their words would be missing on the Stage and the streams), other loops, timers, actions, headers and
  audio files (the loop has its music). A video **on a slide** works as today: the slide moves on by its time, whether the
  video has ended or not.
- **`Slide.durationMs` stays in the deck.** The slide's own time wins over the loop's. It already has a second meaning: where
  a playlist item plays its clicks, and in every show from Decks, the slide moves on by it (design/36, `Cue.advanceMs`). The
  field therefore appears on every deck, as "Moves on after … seconds", empty for "the loop's time, or by hand".
- **`Presentation.kind: 'loop'` and `Presentation.loop` can still be read, and are never written again** (§6).

## 4. Playing it

`expandCues` turns a loop into the cues of all its entries, in order, all with the loop's `itemId` and `itemIndex`.

What then works unchanged, because the live state goes by `itemIndex`: moving on and starting over (`autoAdvance`), Next to
the item after the loop, Prev to the one before, stepping back to its first slide, and the armed cue that stays while the
loop turns. The countdown and lighting of the loop start once, on entering it, and not at each entry.

What needs care:

| Point                     | What happens                                                                                                                                                                                                                                             |
| ------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Which entry a cue is from | Cues get `entryId` (the `LoopEntry.id`)                                                                                                                                                                                                                  |
| Background                | Today it is cleared on entering an item whose slide has none. Inside a loop that must happen on entering each **deck**, or a deck without a background shows the one of the deck before. The rule (`clearOnEntry`) compares `entryId` where there is one |
| Section positions         | `arrangementPos` counts on through the decks. Counted per deck, two "section 1" would be taken for the same one (`sectionsOfItem`, section lighting)                                                                                                     |
| Music                     | Runs to the last cue of the loop, not of the deck. A slide with its own sound interrupts it, as today. For videos see below                                                                                                                              |
| Hidden slides             | Skipped. A deck with nothing to show is passed over; a loop with nothing to show at all is not armed                                                                                                                                                     |
| Clicks on slides          | Ignored, slides come up complete, as in loops today                                                                                                                                                                                                      |
| One slide in all          | It is gone to again each time, as today                                                                                                                                                                                                                  |

### Videos and pictures

- **A picture** moves on by its own time, else the loop's. **A video** plays once and moves on when it ends; its library setting
  "Loop" does not count here.
- **After the last entry** comes the first. Today a video's end goes on to whatever cue follows (`media.ended`, `onEnd: 'advance'`),
  so it would leave the loop, or stay on its last frame at the end of the playlist. In a loop it takes the next cue of the item, as
  `autoAdvance` does.
- **If nobody says that it has ended.** The report comes from the output that plays the sound (the audio master, adr/0008),
  because only the screen that plays the video knows when it really is over: it may start late, stall, or be paused. When that
  screen is closed, cannot play the file, or no output is the audio master, no report comes and the loop would stand still. So a video in a
  loop also has a latest time: its length plus 2 s, or 10 minutes where the length is not known. It is the cue's `autoAdvanceMs`,
  counted from `startedAt` and not while paused. `autoAdvance` looks only at the slide layer today and must learn this. Whichever
  comes first moves on; a report that comes after that is refused as stale already (`hub/src/live.ts`),
  because it names another cue. A loop of a single video has the same cue every round, so there the report must also say which
  start it belongs to (`startedAt`), or a late one would cut the next round short.
- **Sound.** A video with sound pauses the loop's music, and the next entry lets it go on from there. Music does not stop dead: it
  fades out over `AudioSettings.musicFadeMs` (4 s, one setting for the church) when a video makes it wait, the loop is left, **Stop
  audio** is pressed or the service ends. Only its own source fades (`AudioEngine.fadeSource`), so a video that begins is heard whole;
  Clear all fades every sound over 500 ms as before. The state for that exists
  (`paused` with `positionMs`, as F8 uses it); new is only who asks for it. Music that the operator paused stays paused. A video that has no
  sound, or is turned down to nothing, leaves the music alone. Several songs one after the other are [design/41](41-music-playlists.md).
- **A file that is missing or failed** is left out of the loop with a line, as a deck is.

### On the screens

The owner's choice of 2026-11-10 (prd/04, #17) is unchanged: Audience shows the loop, the Stage "Service starting soon", the
lower-third streams nothing.

Today the drawers ask whether the **deck** is a loop. That must become whether the **cue** is in one, since the same deck may
be shown by hand later. A cue is in a loop exactly when it has `autoAdvanceMs`, videos too; no new mark is needed. The places are
`planFrame` (`renderer/src/plan.ts`, which passes `presentationKind: 'loop'` on), `currentText` and `upNext`
(`apps/stage/src/model.ts`) and `shouldAutoClearCountdown` (`live-state/src/countdown.ts`). The Stage's label is the loop's title.
During a video the slide layer is empty, so the Stage must take "in a loop" from the live cue and not from the slide. Streams show
a video of the loop only where `showMedia` is set and the look allows it, as for a media item.

### During the service

- **Hide a slide** works for a deck in a loop, for the announcement that is out of date on the day. The command keeps its form
  and takes the `LoopDeck.id` as `itemId`. It is refused today while a slide's sound plays in the item. The loop's music counts
  as one, so that check must be narrowed to sounds that belong to a slide, or it would refuse exactly when it is needed.
- **Skip** skips the whole loop. Entries are not added, moved or taken out while live, as with items today.
- **Go live** leaves out a deck that Booth may not have or that is gone, and the loop goes on with the others. The message
  names the loop and which row. A loop that has lost all its entries is left out itself.

## 5. What people see

**Playlist editor**

- "Add loop" beside the other things to add. It opens empty: "Drag decks, videos and pictures here".
- The loop is a row that opens and closes, with its entries indented under it. They are dragged in, out and around, and the
  same is in the menus for touch and keyboard ("Move into loop…", "Take out of the loop").
- The menu of a deck has **"Play as a loop"**, which puts a loop around it. A loop of one deck has "Play by hand", which undoes
  that. This asks first when music, a countdown or lighting would be lost.
- The line under the title says "Loop · 3 decks, 1 video · 1:52 a round".
- Its settings: title, default time, music, countdown, lighting, transition. A deck in it has order, hidden slides and background, a video its
  sound, a picture its time.
- **"Copy a loop from another playlist…"** in the add menu, latest services first.

**Live.** One group for the loop with a small heading for each entry. The progress on the current slide stays.

**Library and Decks.** "New announcement loop" goes, and so do the type's name and icon. The Presentation panel loses its Loop
section. Lower-third text can be edited in every deck, with the note that it does not show while the deck is in a loop.

**Presenting from Decks.** The Present menu gets **"Repeat on this screen"**, and the same for the other screen and for a window: the deck plays by time and starts over, for a screen in the lobby
for instance. It is for that one show and is not stored, so a loop still exists only in a playlist. Loops can be presented from
Decks today; without this they would stop at the last slide once they are decks. A show already is a playlist of one item made
on the spot (`resolveShow`, `apps/operator/src/core/deckShows.ts`), so with Repeat that item is a loop holding the deck, with 8 s
for slides without a time of their own. As in every loop, clicks on slides are ignored.

**Phones and view level.** Everybody sees the loop with its entries. A phone may order the entries and hide slides. It may not
change timing, music, countdown or lighting (`capfields.ts`), nor add or remove a loop, as with timers and headers today.

**PowerPoint.** A deck that PowerPoint loops comes in as a deck, with its times. "Treat as slides", "Keep as a loop" and their
banner go. The import report says: "PowerPoint plays this deck as a loop. To do the same, add it to a playlist and choose Play
as a loop."

## 6. Moving over

One step in the hub, all or nothing (`writeTx`), done once and noted in `meta`:

1. Each `presentation` item that shows one, in every playlist **and every playlist version kept**, becomes a `loop` item
   (table below). `rev` goes up by one, so an open tab with the old playlist gets the usual conflict and cannot undo it.
2. Each library loop, those in the trash too, becomes `slides`, without `loop`. Slides, times, owner, shares and pictures are not touched.

| In the item                                                          | Goes to                                         |
| -------------------------------------------------------------------- | ----------------------------------------------- |
| `id`, `skipped`, music, countdown, lighting, transition, `showMedia` | The loop. The same `id` keeps what refers to it |
| Arrangement, order, hidden slides, background, `keepBackground`      | Its one entry (id: the item's id and `-1`)      |
| `clicks`                                                             | Dropped; it had no effect in a loop             |
| The deck's default time                                              | `defaultSlideMs`                                |

A loop that is in no playlist loses its default time and nothing else. Times set on single slides stay in the deck.

**When.** After a backup of its own; without one it does not start. Never while a service is live: it then waits for the end.
Until it has run, everything plays as before, because the old form is still understood.

**The old form can come back later**, so reading it stays:

| From where                                                                  | What happens                                                                                                                                                                                                                                                                                                           |
| --------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| A running service, its snapshot, or the booth computer's offline copy       | Played as it is. `expandCues` keeps the rule for `kind: 'loop'`, and the drawers go by the cue                                                                                                                                                                                                                         |
| An older tab, a draft on the hub, an older version of a deck being restored | The hub turns `loop` into `slides` when it saves                                                                                                                                                                                                                                                                       |
| Playlist changes made offline before the upgrade                            | Merged with the new playlist (`playlistMerge.ts`): a change to an item that is a loop now goes to the loop or its deck. An item **added** offline that shows a former loop stays a deck played by hand; the menu makes a loop of it. A table of former loops was planned for this case and left out as too much for it |
| A backup from before                                                        | The step runs again, as its note in `meta` is not in the backup                                                                                                                                                                                                                                                        |

**Going back to an older version.** A version that does not know the item leaves it out of the service with one line, and
refuses to save that playlist. No deck is lost, but the loop would be missing on Sunday. Two releases were planned, the first of
which only plays loops, so that one could go back to it. It became one: **going back means restoring the backup from before the
upgrade**, which the hub makes by itself, or making the loops again. `LIBRARY_FORMAT` is not raised: it is for data that an older
version would give away or destroy.

## 7. Finding the decks of a playlist

This is where the mistakes will be. About 80 lines in 40 files ask `item.kind === 'presentation'`, and nearly all of them
would silently pass over a loop. The compiler does not notice. For example:

| Where                                                         | If forgotten                                               |
| ------------------------------------------------------------- | ---------------------------------------------------------- |
| `withoutDecks` (`hub/src/liveview.ts`), `enforce.ts`          | A deck not shared with Booth is shown                      |
| `playlistPresentationIds`, `libproc.ts`, `resolve.ts`         | Going live without the deck                                |
| `keepOffline.ts`, `bakePlan.ts`                               | It is missing when the network is gone, or has no pictures |
| `hooks.ts`                                                    | A deck on the screens can be edited as if it were not      |
| `waitingDrafts.ts`, `planReadiness`                           | No warning before the service                              |
| `boothDeck.ts`, the question before deleting                  | "Not in any playlist"                                      |
| Demo's `hub.ts`, `sectionSplits` in `routes.ts`, `imports.ts` | Dangling ids                                               |

Media are found more safely: the hub collects every `mediaId` in a playlist, whatever it is in (`mediaIdsIn`). But `planReadiness` and
the operator's lists look at media items only, and need the entries too.

So first of all, with no change in behaviour, `packages/domain` gets

```ts
/** Every deck an item shows, in order: its own, or those of a loop. `entryId` is the item's id outside a loop. */
export function decksOf(item: PlaylistItem): readonly DeckUse[];
/** The item with each deck replaced, or taken out (undefined). */
export function mapDecks(item: PlaylistItem, fn: (d: DeckUse) => DeckUse | undefined): PlaylistItem;
```

and these places use them. Both also accept a stored playlist that has not been validated, which the hub reads. A test looks
through the sources for `kind === 'presentation'` on playlist items and allows only a list of files, each with its reason.

## 8. Building it

The plan was four steps, each of them fit to be released. They were built in this order and came in one change, so there is no
switch (`PLAYLIST_LOOPS_ON`).

1. **`decksOf`** everywhere, with its test. Nothing changes.
2. **Playing.** The schema, `expandCues`, the live state, drawers, Stage, hub checks and offline copy.
3. **Making.** Playlist editor, live view, phones, Repeat in Decks.
4. **Moving over** (§6), with the type removed from the library, import and Decks, and the demo's welcome loop made anew.

The decision is [ADR 0032](../adr/0032-loops-in-the-playlist.md).

## 9. Tests

- **Same as before.** For random libraries, playlists and hidden slides: the cues of a converted playlist equal those from before,
  but for `entryId`. This is the most important one; it covers the upgrade and playing at once.
- **Upgrade.** Twice changes nothing more. Stopped in the middle changes nothing. During a service it waits. Without a backup it
  does not run. Old playlist versions, drafts, offline changes and old backups (§6), one test each.
- **Live state.** Three decks with one hidden and one empty; a deck without a background after one with; music over a whole
  round; the same deck twice in the loop and once by hand after it.
- **Videos.** As the last entry; as the only one; no report, a late one, and one for a video already left; paused by the operator for longer
  than its length; music paused and resumed, also over the start of a new round; a silent video leaves the music alone.
- **Screens.** That last case on Audience, Stage and stream: words absent in the loop, present after it. Pictures kept per slide
  must not be mixed up.
- **Access.** A stranger's deck in a loop is left out and named to nobody (`private.test.ts`); all decks left out.
- **Compatibility.** The previous release's schemas leave out the item and keep the rest of the playlist.
- **Repeat.** A show from Decks starts over after the last slide, and the next show of the same deck does not.
- **End to end.** `loop-navigation.spec.ts` with three decks; `pptx-loop.spec.ts` for the new import; making a loop by drag, touch
  and keyboard. A soak with a loop running for an hour (not done yet).

## 10. Open

Each has a default, which is built unless the owner says otherwise.

1. **The words on the Stage.** "Service starting soon" is wrong after the service. _Default: unchanged._ Settled in
   [design/41](41-music-playlists.md): a loop for after the service shows no words there.
2. **An end date for an announcement**, so that it drops out by itself. _Default: not in this design._ It would remove most of what
   speaks against playlist-only (§2).
