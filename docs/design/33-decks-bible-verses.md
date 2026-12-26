# Design 33: Bible verses in Decks

Packages and apps involved:

- `apps/operator` (`src/views/editor`): `Verses.tsx` (the offer on a box, a verse's frame, the passage row, the split
  bar), `verseTools.ts` (what they do to the deck, and the previews), `bibleText.ts` (lookups), and the pure
  `ops/verseSplit.ts` and `ops/verses.ts`.
- `packages/domain`: `passage.ts`, the verse marks on a text object, kept in place by `textEdit.ts`.
- `apps/hub`: `bible.ts` also serves the WEB-P, whose text comes with ordo (§6). No new route; the keys, limits and
  cache of the other translations stay.

**WEB-P in this document is a Bible, not a picture**: the World English Bible, Protestant edition. It has nothing to do
with the WebP image format, which ordo also handles. §6 "Its name" says how code keeps the two apart.

Status: built (2026-12-25, 0.20.0). It extends [design/31](31-decks-app.md) W12, which built the lookup, the first splitter
and the dialog, and journey J15 in [prd/11](../prd/11-presenting-decks.md). The owner settled §3 to §5 on a clickable
mockup with public-domain text. §12 says where the build differs from the plan and what was not checked.

## 1. What it is for

Speakers put verses beside their points, put long readings on several slides, and move the breaks until they read well.
Today each verse means leaving the slide for a dialog, and a new slide in a look of its own; after that ordo offers no
help with it.

A verse on a slide is **ordinary text**. Bold, colour, highlight, size and position are the editor's own tools, and
there is no formatting tool for verses only. What this design adds is that ordo knows where each verse begins, so
that verses can move between slides and formatting moves with them.

## 2. The journeys

Four journeys, most important first, and two conditions that hold in all of them. The examples use the WEB-P and
`e2e/versedeck.ts`, and are tested in `e2e/decks-verses.spec.ts`. The owner ranked 25 candidate journeys on
2026-12-25. B1 to B4 are made of those ranked medium or higher that are about verses. The order is a judgement from
that ranking, not a count.

### B1. Put a verse beside my point

_Saturday night. The speaker is writing a slide called "What fills your mind shapes you". There is a line of their own on
it, and they want John 3:16 under it. They know the reference._

| The speaker                            | Decks                                                                                                                              |
| -------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------- |
| Clicks an empty box, types `john 3 16` | Shows the verse faintly under the typing, and **Turn into John 3:16 (WEB-P)** `Tab` on the frame                                   |
| Presses `Tab`                          | The box holds "For God so loved the world…" and "— John 3:16 (WEB-P)", in the box's own font, size and colour. The box is selected |
| Presses **ESV** on the frame           | The same box in the ESV                                                                                                            |
| Carries on with the next box           | Nothing to close or confirm                                                                                                        |

Variations:

- **Two or three verses on one slide.** The same again in another box; each keeps its own reference.
- **Parts of a chapter.** `heb 11:8,17` becomes one box with verses 8 and 17, their numbers shown, and "Hebrews 11:8, 17".
- **The translation in the reference.** `john 3:16 esv` looks this verse up in the ESV on `Tab`; `john 3:16 e` is
  enough. The next verse starts from the ESV.
- **Only a mention.** "see Romans 8:28" stays as typed, and nothing is offered.
- **Too long for the box.** `romans 8 28-39` offers **Make 4 slides** instead.
- **A slide of its own.** `Ctrl+Enter` makes the verse a new slide and leaves the box alone.
- **Changed their mind.** Undo gives back `john 3 16`, as typed.

**Good when:** nothing is touched but the keyboard after the click; it takes under three seconds from the last digit; the
speaker never restyles the verse.

### B2. Put a long reading on slides

_The passage for the message is Luke 1:26–38, too long for one slide. The deck already has a scripture slide the team
likes: a dark band with the reference, and the words beside it._

| The speaker                                                        | Decks                                                                            |
| ------------------------------------------------------------------ | -------------------------------------------------------------------------------- |
| Presses **Bible passage**, types `luke 1 26-38`                    | Four dashed slides in the list, looking like slide 3: 26–29, 30–33, 34–35, 36–38 |
| Looks through them; sees the angel's greeting run on into verse 29 | Shows whichever slide is pressed, large                                          |
| Presses **By paragraph**                                           | Still four slides: 26–28, 29–33, 34–37, 38                                       |
| Presses `Enter`                                                    | The slides are in the deck, each with its own reference. One Undo removes them   |

Variations:

- **More or fewer.** **+** and **−** change the number of slides before adding.
- **Separate parts.** `heb 11:8-10, 17-19` makes two slides, 8–10 and 17–19.
- **No scripture slide in the deck yet.** The deck's own quote layout is used.
- **Another translation.** **Paste the words** takes text copied from elsewhere and splits it the same way.

**Good when:** a twelve-verse passage is in the deck in under fifteen seconds; the new slides cannot be told from the
team's own; most passages need no change to the split.

### B3. Fix where it splits

_Reading it through, the speaker wants "For nothing spoken by God is impossible" (verse 37) to finish the angel's answer,
and Mary's reply to stand alone._

| The speaker                                  | Decks                                                                                  |
| -------------------------------------------- | -------------------------------------------------------------------------------------- |
| Opens the slide with verses 34–35            | The bar has **− 4 slides +**, **Move verse 35 to next slide**, **Bring verse 36 here** |
| Points at **Bring verse 36 here**            | Shows the slide as it would be, the arriving words faded                               |
| Presses it, and then **Bring verse 37 here** | 34–37, and 38 on its own. Both references have changed to match                        |

Variations:

- **Inside a verse.** Click before a word and press `Ctrl+Enter`: the rest goes to a new slide. Backspace at its start
  brings it back.
- **The whole passage again.** **−** spreads it over three slides, evenly.
- **Words already bold or corrected** stay so, whichever slide they land on.

**Good when:** one verse moves with one press; references never have to be typed; nothing the speaker did to the words is
lost.

### B4. Work on the words of a verse

_The speaker wants "gave" to stand out, and to leave out the end of a long verse._

| The speaker                                                      | Decks                                                                                                      |
| ---------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------- |
| Selects a word, presses `Ctrl+B`, or picks a colour or highlight | The editor's usual tools; nothing is special about a verse                                                 |
| Deletes the end and types "…"                                    | Usual typing. The lower third shows the same shortened words                                               |
| Changes the translation afterwards                               | Bold stays where the same words are found. If their own changes are replaced, a message says so, with Undo |

**Good when:** no speaker has to learn anything for this one.

### Always: it works in our church, today

_A church has just installed ordo. No one has asked for a Bible key, and the building's internet is down._

`john 3 16` and `Tab` still gives the verse, in the WEB-P. A key adds the ESV and others, a word away. When the ESV cannot be
reached, a line under the box says so and offers **Use the WEB-P**; it is never swapped in unasked.

### Always: the publishers' rules are kept without the speaker thinking of them

Every verse carries its translation. Past 500 verses of one licensed translation, or half a book, Decks says so when the
verses are added; it does not stop the speaker. The church never runs out of lookups because someone typed slowly: typing
uses none (§9).

### Left for elsewhere

| Wish                                                                                                                                              | Where it goes                                   |
| ------------------------------------------------------------------------------------------------------------------------------------------------- | ----------------------------------------------- |
| Step through the phrases of a verse without copying the slide (often done)                                                                        | Its own design, for any text (design/31 §6, 10) |
| Put up a verse nobody planned, during a service                                                                                                   | Booth, later                                    |
| Search by words; paste an outline of many references; two translations side by side; check quotes for mistakes; change a whole deck's translation | Not planned: rare, or quicker another way       |

## 3. A verse in a box

**When it is offered.** The box holds one reference and nothing else ("John 3:16", "jn 3 16", "Rom 8:28-39", "Heb 11:8-10,
17-19", "John 3:16 ESV"), the
cursor is in it. A reference after other words ("see Romans 8:28") is a
citation: nothing is offered. `parseBibleRef` reads only one unbroken range today, and has to learn the space, the comma
and the translation.

**What is shown.**

- The words of the verse, faint, below what is typed. They are only ever the WEB-P, which is free and instant: no
  earlier choice changes that. The cursor does not move.
- A tag, **WEB-P preview**, just after the typing, so that nobody takes those words for another version.
- A label on the box's frame: **Turn into John 3:16 (WEB-P)** `Tab`, and **New slide** `Ctrl+Enter` (`⌘↵`). It is never wider
  than the box; under 240 px it goes below the box.
- Pointing at **New slide** shows the slide dashed in the slide list.
- Where words are typed in the side panel (a tablet), the same offer stands on the selected box, its two parts as
  buttons.

**Which version Tab gives** (owner, 2026-12-26). The one typed after the reference, else the one used last on this
computer, at first the WEB-P. Used means put on a slide, chosen on a verse's frame, or picked in **Bible passage**. The label always names
it, and says **Look up** only where Tab uses one of the month's lookups:

| Typed                        | List                          | Label                                 |
| ---------------------------- | ----------------------------- | ------------------------------------- |
| `john 3:4`, nothing used yet |                               | **Turn into John 3:4 (WEB-P)** `Tab`  |
| `john 3:4` and a space       | Every version, how to type it | The same                              |
| `john 3:4 n`                 | NIV, NIrV                     | **Look up John 3:4 in the NIV** `Tab` |
| `john 3:4 niv`               |                               | The same                              |
| `john 3:5`, after that       |                               | **Look up John 3:5 in the NIV** `Tab` |
| `john 3:5 w`                 | WEB-P                         | **Turn into John 3:5 (WEB-P)** `Tab`  |

- **The list** is how people find out that a version can be typed. It stands under the cursor, marks the one Tab gives,
  and each line can be pressed, which puts that version in. The first that fits what is typed is the one Tab gives. After
  `john 3` and a space it waits for a letter, because a verse may follow. With no key there is one version and no list.
- While the ESV is looked up the label says **Looking up…**. The WEB-P words stay until the ESV's take their place.
- Where a service gave nothing, **Use the WEB-P** is for that verse only and does not change what Tab gives next.
- In a narrow box the reference is cut short, never the version, and **New slide** goes first, below 440 px.
- Two versions of a verse in one box are out of scope.

**What the keys do.**

| Key                | Does                                                                                                      |
| ------------------ | --------------------------------------------------------------------------------------------------------- |
| `Tab`              | The box becomes the verse, with "— John 3:16 (WEB-P)" under it. The box is selected, with no cursor in it |
| `Ctrl+Enter`, `⌘↵` | The verse becomes a slide, or slides, after this one (§4), and the box keeps what was typed               |
| `Escape`           | The offer goes, and does not return until the words change                                                |
| anything else      | Types as usual                                                                                            |

Tab keeps its present meaning wherever there is no offer: a point in a list, a table cell, leaving the canvas.

**Too long for the box.** When the words would have to be drawn under 60 % of the box's size, Tab makes slides instead
and the label says so: **Romans 8:28–39 (WEB-P): Make 4 slides** `Tab`.

**Afterwards.** While the box is selected its frame shows the translations and **Make it a slide**. Changing the
translation is one lookup and replaces the words, and the next verse starts from it. Bold and other formatting stay where the same words are found; if some is lost, or the
speaker had changed the words, a message says so and Undo brings them back.

**When there is nothing to show.** An unknown verse, or no connection or a limit reached for a translation that is looked
up: one quiet line under the box gives the reason, and typing is never blocked. Where the WEB-P has the verse, the line
offers it: **Use the WEB-P**. ordo never changes the translation by itself.

## 4. A long reading

**Bible passage** opens a row under the slide. There is no dialog.

- **Passage** and **translation**. In the WEB-P the new slides show as you type: dashed in the slide list, and one of
  them large. The row opens with the version used last, in a box or here, at first the WEB-P, and one can be
  typed after the reference too. In one that is looked up, nothing
  is asked for while typing: the button says **Look up in the ESV**, and `Enter` once gets the words and again adds the slides.
  Picking a translation for a reference already typed looks it up at once.
- **−  4 slides  +**, from the fewest that stay readable to one a verse.
- **Like slide 3**: the look is copied from a slide in this deck that already holds a passage. The menu lists the others,
  and **Plain**, which is the deck's own quote layout.
- **By paragraph**: only when it would split differently (§7). It keeps the number of slides.
- **Add 4 slides** (`Enter`), **Cancel** (`Escape`). One undo step takes them all back.

Two things from the present dialog stay and are **not in the mockup**: **Paste the words**, for a translation ordo
does not have, and the links to API.Bible, esv.org and the copyright page, which the services
require (design/31 W12 "Duties").

## 5. Fixing the split

With a slide of a longer passage open, the bar under the slide has:

- **−  4 slides  +** spreads the whole passage again.
- **Move verse 4 to next slide** and **Bring verse 5 here**. At the last slide the first one makes a slide.
- **Split before "leadeth me…"** (`Ctrl+Enter`), when the cursor is in the words. This is the way to split inside a
  verse, which speakers sometimes want.
- Backspace at the start of a slide joins it to the one before.

Pointing at a button shows the result, with the words that would move faded. References follow by themselves
("Psalm 23:1–3"). Changed words and formatting are kept, because the slides are joined and cut again, never fetched
again.

## 6. Translations

| Translation    | Where the words come from      | Needs            |
| -------------- | ------------------------------ | ---------------- |
| **WEB-P**      | Included with ordo, on the hub | Nothing          |
| ESV            | api.esv.org (design/31 W12)    | The church's key |
| NIV, NLT, NIrV | API.Bible (design/31 W12)      | The church's key |

**The WEB-P is included** (owner, 2026-12-25): the whole Bible, 66 books, in modern English and in the public domain. So:

- Verses work on the first day, before anyone has added a key, and on a hub with no internet.
- It uses up no lookups and has no limit on verses: it is left out of the 500-verse warning, the half-a-book rule and
  the cache.
- The translation list always has it, and it is what a typed reference gives (§9). Slides say "(WEB-P)".
- The public demo, where lookups are turned off today, can use it.

**The text.** Taken from eBible.org's USFM of the updated 66-book edition (`engwebp`) by a script kept in the repository,
with the source's date recorded. Footnotes and cross-references are left out; paragraph starts and lines of poetry are
kept. About 4.1 MB, 1.2 MB compressed. It stays on the hub, and a passage reaches Decks through the same route as the
others. "World English Bible" is eBible.org's trademark, and it asks that a changed text not carry the name: ordo ships
the words as they are. A few verses other Bibles number are empty in it (Acts 8:37, for one) and are skipped.

W12 says the hub stores no Bible text of its own. That stays true of the licensed translations, and only of them.

**Its name.** ordo already uses `webp` for pictures (file types, uploads, conversions), so:

| Where                                    | Written                                                                |
| ---------------------------------------- | ---------------------------------------------------------------------- |
| Code, file names, the stored translation | `web-protestant`, `webProtestant`. Never `webp`, in any case           |
| Data files                               | `web-protestant.json`. Never a name that ends in `.webp`               |
| Lists and settings                       | "WEB-P · World English Bible, Protestant edition", never "WEB-P" alone |
| Slides, beside a reference               | "John 3:16 (WEB-P)"                                                    |
| Documents and commit messages            | The full name at first use                                             |

So the stored translation and the label people read are separate for this one, where "ESV" serves as both. Only the
label map knows the word "WEB-P". A search of the code for `webp` finds pictures and that one line.

**What must change with it.** `BibleDialog` takes an empty translation list to mean "no keys", and shows pasting and the
note about adding keys. With the WEB-P the list is never empty, so these must ask `configured` instead. The copyright
page stays tied to the keys; the WEB-P needs no notice.

## 7. Where a passage splits

Given a number of slides:

1. Break **between verses**. A single verse that does not fit a slide on its own is cut at a sentence, else a clause
   (`partsOf`, as today).
2. Share the **words evenly**, preferring to end a slide on a finished sentence.
3. Where verses are skipped ("Hebrews 11:8–10, 17–19"), break there first, as long as there are slides enough. (The
   mockup does not.) Parts that share a slide run on, with their numbers shown; ordo adds no "…".
4. Two chapters never share a slide, as today. (The mockup lets them.)

The number of slides, when nobody has chosen, is the fewest that draw the words at 92 % of the layout's size or larger.
Fewer can be asked for, down to 68 % (49 px of 72). This replaces today's splitter, which fills each slide in turn and
leaves a short one last.

**By paragraph** instead makes as few breaks as it can inside a paragraph, then shares the paragraphs, then the words.
The services' plain text does not reliably mark paragraphs and `readVerses` does not keep them, so the starts come from
the WEB-P's, for every translation. A translation's own paragraphs may differ.

**Why even words is the default.** Both rules were run on 18 passages that real speakers had split over slides, 8 of the
owner's and 10 from the sermon decks in `reference/`, with each speaker's own number of slides and the WEB-P's
words:

| Rule             | Same break | Same or one verse off |
| ---------------- | ---------- | --------------------- |
| Even words       | 24 of 35   | 31 of 35              |
| Paragraphs first | 19 of 35   | 30 of 35              |

The rules agreed on 10 passages; of the other 8, even words was closer on 7. Eleven weights between the two did no
better overall. It is a small sample. The cost is known: 1 Corinthians 13 in the KJV breaks inside verses 4 to 7 unless
**By paragraph** is pressed.

## 8. What is stored

On the text object, all optional; an older build drops it and keeps the words:

```ts
passage?: {
  id: Id;                    // the same on every slide of one reading
  translation: string;       // "ESV", "web-protestant" (§6)
  book: string;
  provider: string;          // "ordo" (the WEB-P), "esv.org", "api.bible", "pasted"
  fetchedAt: string;
  reading?: boolean;         // its slides were made for it, so it can be spread again; absent: a verse in someone's box
  split?: 'paragraphs';      // absent: even words
  made?: string;             // a hash of the words as ordo wrote them: tells whether anybody changed them
  end: number;               // where the passage ends in the text; the line with its reference stands after it
  marks: { at: number; digits: number; chapter: number; verse: number; para?: 1 | 2 }[];
};
```

`at` is where a verse begins in `text`, `digits` the length of its number when shown. The marks move with the words as
`runs` do, in `editText`, `replaceText` and `joinText` (`packages/domain/src/textEdit.ts`), so every way of editing is
covered in one place. The reference is worked out from the first and last mark, not stored. The words "John 3:16 (ESV)"
in a caption are updated only while they still read as ordo wrote them.

It is on the box because a verse can stand beside a point, and a slide can hold two. `Slide.scripture` stays for older
builds; its readers (lower thirds, stage, notes) ask `scriptureOf`, which takes the words from the box.

**This also mends a fault (found by reading, not reproduced).** `Slide.scripture.text` is written once, by
`passageSlides`, and no edit updates it. The lower third draws that copy (`packages/renderer/src/text2d.ts`), so a verse
corrected on its slide would still show the old words there.

**Removing it.** Delete every word of the verse, or paste over it, and the marks go, and with them the verse tools.
Duplicating a slide gives the copy a new `id`, so that the two are not spread as one reading.

## 9. Lookups, limits and speed

- **The rule: typing never uses a lookup** (owner, 2026-12-26). The other translations can only be asked for so many times
  a month (API.Bible: 5,000 calls for the whole church; esv.org has limits of its own), and a half-typed reference is
  itself a reference: "John 3:1" on the way to "John 3:16". A pause cannot tell the two apart.
- **The WEB-P is on the hub**, so it is asked for with each key typed and is there almost at once, with no pause.

  | What the speaker does                                     | WEB-P           | ESV, NIV, NLT, NIrV |
  | --------------------------------------------------------- | --------------- | ------------------- |
  | Types a reference, in a box or in the passage row         | Shown at once   | No lookup           |
  | Names a version after it (`john 3:16 esv`)                | Shown at once   | None until `Tab`    |
  | `Tab` or `Ctrl+Enter` on **Look up John 3:16 in the ESV** |                 | One                 |
  | Presses it on a verse's frame, or picks it in the row     | At once         | One                 |
  | Presses `Enter` in the row                                | Adds the slides | One; again adds     |

  Each separate part ("Hebrews 11:8, 17") is a call of its own. Repeats are answered from Decks' memory and the hub's
  cache. In 0.20.0 the translation used last was looked up after half a second's pause, and with a key the ESV came
  first.
- **Copyright.** Unchanged from W12: initials with every passage, at most half a book of the ESV, the 500-verse warning
  (`overQuoted`, which must count verses in boxes too), and words never changed by ordo.
- **Offline.** Slides keep their words, so presenting needs no connection. Adding one from the WEB-P needs the hub only;
  the other translations need the hub to reach the internet.
- **Speed.** The mockup's first version froze for almost 7 s on Psalm 119: it measured every range of verses anew for each
  plan. Measurements must be shared between plans and the size found by halving (1.4 s in the mockup, then under 0.1 s).
  Target: no pause over 100 ms, so a long passage is measured in slices, or by canvas text as `lineCount` does.

## 10. Building it

Each step can ship alone.

| Step | What                                                                                 | Size |
| ---- | ------------------------------------------------------------------------------------ | ---- |
| V0   | The WEB-P on the hub, in today's dialog and in the demo                              | 1    |
| V1   | `passage` with its marks, kept through every edit; `Slide.scripture` written from it | 2    |
| V2   | References in parts; the new splitter, behind today's dialog                         | 1    |
| V3   | A verse in a box: the offer, Tab, Ctrl+Enter, the frame's translations               | 3    |
| V4   | The passage row, "Like slide 3", pasting; `BibleDialog` goes                         | 2    |
| V5   | Fixing the split                                                                     | 2    |

V0 needs none of the others, and is useful by itself. V3 to V5 rest on V1. V3 is the one speakers will feel most.

**Done when** the journeys of §2 can be done as written, by hand and in an e2e test each, and:

- On a new hub with no keys and no internet, "john 3 16" and Tab gives the verse in the WEB-P.
- A `web-protestant` passage and a `.webp` picture on the same slide both save, reopen, export and draw.
- The WEB-P's text in ordo equals the source's, verse by verse, in a test over all 66 books.
- Tab in a list and in a table does what it did.
- Undo after each action gives back the deck exactly, words, formatting and reference.
- Property tests: after any run of edits every mark still stands before its own verse; spreading a passage over any
  number of slides and joining it again gives the same words and runs.
- Psalm 119 previews with no pause over 100 ms.
- The keys, the row and the previews work with a screen reader and at 390 px wide; Booth's editor suite is unchanged.

**Built.** All of it, V0 to V5, in one change. The tests are `packages/domain/src/passage.test.ts` (marks through any
edits), `apps/operator/test/verses.test.ts` (the split, moves and joins, translations), `apps/hub/test/bible.test.ts`
(the whole WEB-P) and `e2e/decks-verses.spec.ts` (a test or two for each journey).

## 11. Open questions

1. **iPad.** There is no Tab or Ctrl+Enter without a keyboard. _Default: the label's two parts are buttons._
2. **A tie-in with PowerPoint files.** Text imported or pasted with a reference beside it has no marks. _Default: no
   verse tools there; the passage can be added again._
3. **A verse added by Tab: with its number?** _Default: no number for one verse, numbers for several, as in the mockup._
4. **How slides look alike.** "Like slide 3" copies that slide's boxes, art and background. _Default: the first slide in
   the deck that holds a passage, or Plain when there is none._
5. **The KJV too?** The mockup has it, and it could be included in the same way. In the United Kingdom its printing is
   a Crown right. _Default: no; the WEB-P is enough._
6. **The short name on slides.** Settled 2026-12-26: "(WEB-P)", because "WEBP" reads as the image format. "(WEB)" would be
   wrong: the classic World English Bible has different words in about a quarter of its verses. Slides made before keep
   "(WEBP)" until their verse is changed, and ordo reads both.

## 12. As built

Where the build differs from the plan above:

- **Paragraph starts** come with each verse from the hub, for every translation, so the browser holds no table of them.
- **`Slide.scripture` is not rewritten on every edit.** The words are read from the box when they are wanted. That
  leaves no second copy to go stale, which was the fault in §8.
- **No offer in a title, a subtitle or a reference's own box** of a layout: "John 3:16" is what belongs there.
- **Make 4 slides empties the box**, or removes one the speaker drew, because its words are now on the slides.
  **New slide** leaves it alone.
- **A slide counts as a scripture slide** when it was made here, or has a box with only a reference and a box of words
  with room for three lines. One line with a reference typed under it is a point, not a passage.
- **Tab pressed before the words have arrived** is remembered, and done when they come.
- **The split bar has no By paragraph.** A reading keeps the way it was split when **−** and **+** spread it again.

Not checked: the ESV, NIV, NLT and NIrV with a real key; a real iPad; a screen reader (the names and live messages are
there, but nobody has listened to them).
