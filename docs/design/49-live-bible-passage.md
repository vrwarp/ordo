# Design 49: a Bible passage during a service

Status: built (2027-01-01, 0.50.0). The owner settled it on a clickable mockup.

Packages and apps involved:

- `packages/domain`: `LivePassage` and the events (`live.ts`), and `livePassage.ts` (`passageView`).
- `packages/live-state`: `passage.ts`, a part of the reducer.
- `packages/renderer` (`planFrame`), `apps/stage` (`link-core.ts`): what the screens draw.
- `apps/operator`: `views/live/BibleDialog.tsx`, `services/passage.ts`, the **Bible** button in `LayerBar.tsx`.
- The lookups, the translations and where a passage splits are [design/33](33-decks-bible-verses.md)'s, unchanged.

## 1. What it is for

The speaker says "turn to Romans 8", and it is not in the playlist. Whoever runs Booth presses **Bible** (F6) beside **Blank
slide**, types `rom 8 28-39` and presses Enter. Pressed again, the slide from before is there.

It works as Blank slide does: a cover, not a place in the service. Until now a verse was found in "Find a song or verse"
([design/42](42-running-without-the-hub.md) step 8), which put it in as an item shown once: saved in the library, sent with a new copy of
the whole service, and followed by the slide from its beginning. That window finds songs alone now.

## 2. The window

It covers the playlist and the slides and leaves the monitors and the bottom bar free.

| You do                   | The window shows                                              | The screens show |
| ------------------------ | ------------------------------------------------------------- | ---------------- |
| Type `rom 8 28-39`       | The words at once: **Romans 8:28–39 (WEB-P preview)**         | The slide        |
| Tab                      | The words in the church's translation, in parts               | The slide        |
| Enter, or click a card   | That part, marked **On air**. From a preview: looked up first | That part        |
| Browse                   | Other parts. The one on air keeps its red edge                | No change        |
| Next, Space, Stream Deck | The next part, in the middle. Past the last one it stays      | The next part    |
| Bible, Escape, close     | It closes                                                     | The slide        |

- **Looking is never showing.** A swipe, a drag, ‹ and ›, the arrow keys and the verse buttons only move the carousel. A card is
  put on the screens by a click on it, or Enter for the one in the middle. ‹ and › are for a mouse; a touch screen has none.
- **The title** is what ordo understood and the translation of the words shown, so a wrong book is seen before anybody else
  sees it. Under it stands what a click will do.
- **The translation**: the one typed after the reference, else the one used last on this computer. Typing asks for the WEB-P alone,
  which is free; the others count their lookups (design/33 §9). A translation that does not answer changes nothing on the screens, says why
  and offers the WEB-P. It is never swapped in unasked.
- **Another translation while it is up** keeps the verse, not the number of the part: the parts may be others.
- **Opened again** in the same service it has the last passage that was shown, at its last part and not on the screens, with what was
  typed selected: typing replaces it. A reload of the page keeps it; End service forgets it. On a touch screen nothing is
  selected, since the keyboard would cover the cards.
- **After Enter** the focus is on the carousel, so that Space is Next again and a clicker writes nothing into the field.
- Closing it takes the passage off: none is left up without the way back in sight. Another computer that runs the service, or this
  one after a reload, has the button and a line above the slides.

## 3. The live state

`LiveState.passage` holds the passage's slides, the part that is up and since when. It is no cue, and `live`, `armed`, `step` and the layers
stay as they are: clicks made on the slide are still made, a video plays on and a loop turns under it, as under Black.

- `passage.show` puts one up, in the place of another. It ends Black and the logo, as going to a slide does.
- `passage.part`, and `next` and `prev` while one is up, turn its parts. GO does too, unless the operator armed another slide.
- `passage.end` takes it off. The slide comes in with its transition, and its time in a loop starts anew.
- Going to a slide, Blank slide, Hold blank, Clear all and End service end it.

The slides travel in the event, as the hub knows nothing of them, and a live message is 64 KB at most (`apps/hub/src/ws.ts`). So the
marks that only the editor reads are left out, and a passage that is larger all the same is refused with a word about it.

`passageView(state)` is the state with the passage's parts as its cues. `planFrame`, the stage and Booth's monitors draw from it, so each
look treats a passage as any slide with words: the stage has the next part, the lobby and the stream their band. The background is the
service's. Health and pre-rendered pictures go on telling of the live cue. In a rehearsal the audience's screens do not show it.

## 4. How it looks

The words are as a song's are (the text of the church's default theme) over the background that runs, the reference under them. A font
the service was not sent is replaced by Inter: screens get fonts when a service goes live.

## 5. The key

F6 did nothing before. A keymap saved by an older version is given it once, if F6 is still free (`Library.bibleKey`).

## 6. Left for later

- References in the notes that can be pressed.
- A list of earlier passages, two translations side by side, and "read on" past the end.
- **By paragraph** (design/33 §7) as a choice here.
- The same in a show from Decks.

## 7. Tests

`packages/live-state/src/passage.test.ts`, `packages/renderer/src/plan.test.ts`, `apps/stage/src/link-core.test.ts`,
`apps/operator/test/passage.test.ts`, `e2e/live-bible.spec.ts`, and J8 in `e2e/journeys.spec.ts` for a hub that is away. The NIV's answers in
the tests are made up; no lookup with a real key was tried.
