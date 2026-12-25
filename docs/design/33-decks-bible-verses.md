# Design 33: Bible verses in Decks

Packages and apps involved:

- `apps/operator`: the slide canvas (a reference typed in a box), a passage row under the slide in place of
  `BibleDialog`, the splitter in `ops/bible.ts`.
- `packages/domain`: verse marks on a text object, kept in place by `textEdit.ts`; a table of paragraph starts.
- `apps/hub`: no new route. `bible.ts` keeps its keys, limits and cache.

Status: proposed (2026-12-25). It extends [design/31](31-decks-app.md) W12, which built the lookup, the first splitter
and the dialog, and journey J15 in [prd/11](../prd/11-presenting-decks.md). The owner settled §2 to §4 on a clickable
mockup with public-domain text. Nothing here is built.

## 1. What it is for

A speaker's three jobs, most frequent first:

1. **Add a verse** beside a point, without leaving the box they are typing in.
2. **Add a long reading** over several slides that look like the deck's other scripture slides.
3. **Fix the split** when a slide breaks in the wrong place.

A verse on a slide is **ordinary text**. Bold, colour, highlight, size and position are the editor's own tools, and
there is no formatting tool for verses only. What this design adds is that ordo knows where each verse begins, so
that verses can move between slides and formatting moves with them.

Out of scope: stepping through phrases without copying the slide. That is wanted for any text, not for verses, and
belongs with the reveal steps (design/31 W9 and §6, 10). Also out: suggested verses, search by words, two translations
side by side, verses in Booth.

## 2. A verse in a box

**When it is offered.** The box holds one reference and nothing else ("John 3:16", "jn 3 16", "Rom 8:28-39"), the
cursor is in it and typing has paused for about half a second. A reference after other words ("see Romans 8:28") is a
citation: nothing is offered.

**What is shown.**

- The words of the verse, faint, below what is typed. They are the exact words Tab will insert, in the chosen
  translation, or they are not shown. The cursor does not move.
- A label on the box's frame: **Turn into John 3:16** `Tab`, and **New slide** `Ctrl+Enter` (`⌘↵`). It is never wider
  than the box; under 240 px it goes below the box.
- Pointing at **New slide** shows the slide dashed in the slide list.

**What the keys do.**

| Key                 | Does                                                                                                     |
| ------------------- | -------------------------------------------------------------------------------------------------------- |
| `Tab`               | The box becomes the verse, with "— John 3:16 (ESV)" under it. The box is selected, with no cursor in it   |
| `Ctrl+Enter`, `⌘↵`  | The verse becomes a slide, or slides, after this one (§3), and the box keeps what was typed               |
| `Escape`            | The offer goes, and does not return until the words change                                               |
| anything else       | Types as usual                                                                                           |

Tab keeps its present meaning wherever there is no offer: a point in a list, a table cell, leaving the canvas.

**Too long for the box.** When the words would have to be drawn under 60 % of the box's size, Tab makes slides instead
and the label says so: **Romans 8:28–39: Make 4 slides** `Tab`.

**Afterwards.** While the box is selected its frame shows the translations and **Make it a slide**. Changing the
translation replaces the words. Bold and other formatting stay where the same words are found; if some is lost, or the
speaker had changed the words, a message says so and Undo brings them back.

**When there is nothing to show.** No key, no connection, an unknown verse or a limit reached: one quiet line under the
box gives the reason, and typing is never blocked.

## 3. A long reading

**Bible passage** opens a row under the slide. There is no dialog.

- **Passage** and **translation**. The new slides show as you type: dashed in the slide list, and one of them large.
- **−  4 slides  +**, from the fewest that stay readable to one a verse.
- **Like slide 3**: the look is copied from a slide in this deck that already holds a passage. The menu lists the others,
  and **Plain**, which is the deck's own quote layout.
- **By paragraph**: only when it would split differently (§5). It keeps the number of slides.
- **Add 4 slides** (`Enter`), **Cancel** (`Escape`). One undo step takes them all back.

Two things from the present dialog stay and are **not in the mockup**: **Paste the words**, for a translation no key
covers or a hub with no internet, and the links to API.Bible, esv.org and the copyright page, which the services
require (design/31 W12 "Duties").

## 4. Fixing the split

With a slide of a longer passage open, the bar under the slide has:

- **−  4 slides  +** spreads the whole passage again.
- **Move verse 4 to next slide** and **Bring verse 5 here**. At the last slide the first one makes a slide.
- **Split before "leadeth me…"** (`Ctrl+Enter`), when the cursor is in the words. This is the way to split inside a
  verse, which speakers sometimes want.
- Backspace at the start of a slide joins it to the one before.

Pointing at a button shows the result, with the words that would move faded. References follow by themselves
("Psalm 23:1–3"). Changed words and formatting are kept, because the slides are joined and cut again, never fetched
again.

## 5. Where a passage splits

Given a number of slides:

1. Break **between verses**. A single verse that does not fit a slide on its own is cut at a sentence, else a clause
   (`partsOf`, as today).
2. Share the **words evenly**, preferring to end a slide on a finished sentence.
3. Two chapters never share a slide, as today. (The mockup lets them.)

The number of slides, when nobody has chosen, is the fewest that draw the words at 92 % of the layout's size or larger.
Fewer can be asked for, down to 68 % (49 px of 72). This replaces today's splitter, which fills each slide in turn and
leaves a short one last.

**By paragraph** instead makes as few breaks as it can inside a paragraph, then shares the paragraphs, then the words.
The services' plain text does not reliably mark paragraphs and `readVerses` does not keep them, so the starts come from
the World English Bible's (public domain): a table of 28 KB, 8 KB compressed, used for every translation. A
translation's own paragraphs may differ.

**Why even words is the default.** Both rules were run on 18 passages that real speakers had split over slides, 8 of the
owner's and 10 from the sermon decks in `reference/`, with each speaker's own number of slides and the World English
Bible's words:

| Rule             | Same break  | Same or one verse off |
| ---------------- | ----------- | --------------------- |
| Even words       | 24 of 35    | 31 of 35              |
| Paragraphs first | 19 of 35    | 30 of 35              |

The rules agreed on 10 passages; of the other 8, even words was closer on 7. Eleven weights between the two did no
better overall. It is a small sample. The cost is known: 1 Corinthians 13 in the KJV breaks inside verses 4 to 7 unless
**By paragraph** is pressed.

## 6. What is stored

On the text object, all optional; an older build drops it and keeps the words:

```ts
passage?: {
  id: Id;                    // the same on every slide of one reading
  translation: string;       // "ESV"
  book: string;
  provider: string;          // "esv.org", "api.bible", "pasted"
  fetchedAt: string;
  split?: 'paragraphs';      // absent: even words
  marks: { at: number; digits: number; chapter: number; verse: number }[];
};
```

`at` is where a verse begins in `text`, `digits` the length of its number when shown. The marks move with the words as
`runs` do, in `editText`, `replaceText` and `joinText` (`packages/domain/src/textEdit.ts`), so every way of editing is
covered in one place. The reference is worked out from the first and last mark, not stored. The words "John 3:16 (ESV)"
in a caption are updated only while they still read as ordo wrote them.

It is on the box because a verse can stand beside a point, and a slide can hold two. `Slide.scripture` stays for its
readers and is written from the box on every change of its words.

**This also mends a fault (found by reading, not reproduced).** `Slide.scripture.text` is written once, by
`passageSlides`, and no edit updates it. The lower third draws that copy (`packages/renderer/src/text2d.ts`), so a verse
corrected on its slide would still show the old words there.

**Removing it.** Delete every word of the verse, or paste over it, and the marks go, and with them the verse tools.
Duplicating a slide gives the copy a new `id`, so that the two are not spread as one reading.

## 7. Lookups, limits and speed

- **When.** Only for a whole, valid reference, after the pause, once for each reference and translation; the hub's cache
  answers repeats. A half-typed reference is itself a reference ("John 3:1" on the way to "John 3:16"), so the pause
  matters: API.Bible allows 5,000 calls a month. Count the calls in the first weeks, and if they run high, fetch on Tab
  and leave the faint words out for API.Bible's translations. Check esv.org's own rate before building.
- **Copyright.** Unchanged from W12: initials with every passage, at most half a book of the ESV, the 500-verse warning
  (`overQuoted`, which must count verses in boxes too), and words never changed by ordo.
- **Offline.** Slides keep their words, so presenting needs no connection. Adding a verse does, or a paste.
- **Speed.** The mockup's first version froze for almost 7 s on Psalm 119: it measured every range of verses anew for each
  plan. Measurements must be shared between plans and the size found by halving (1.4 s in the mockup, then under 0.1 s).
  Target: no pause over 100 ms, so a long passage is measured in slices, or by canvas text as `lineCount` does.

## 8. Building it

Each step can ship alone.

| Step | What                                                                                   | Size |
| ---- | -------------------------------------------------------------------------------------- | ---- |
| V1   | `passage` with its marks, kept through every edit; `Slide.scripture` written from it   | 2    |
| V2   | The new splitter and the paragraph table, behind today's dialog                        | 1    |
| V3   | A verse in a box: the offer, Tab, Ctrl+Enter, the frame's translations                 | 3    |
| V4   | The passage row, "Like slide 3", pasting; `BibleDialog` goes                           | 2    |
| V5   | Fixing the split                                                                       | 2    |

V1 comes first because V3 to V5 rest on it. V3 is the one speakers will feel most.

**Done when**

- "john 3 16" and Tab, in an empty box, gives the verse and its reference in under three seconds, on a warm connection.
- "see Romans 8:28" offers nothing. Tab in a list and in a table does what it did.
- Undo after each action gives back the deck exactly, words, formatting and reference.
- Property tests: after any run of edits every mark still stands before its own verse; spreading a passage over any
  number of slides and joining it again gives the same words and runs.
- A word bold in verse 2 is still bold after verse 2 moves and after − and +.
- A verse corrected on its slide shows corrected in the lower third.
- Psalm 119 previews with no pause over 100 ms.
- The keys, the row and the previews work with a screen reader and at 390 px wide; Booth's editor suite is unchanged.

## 9. Open questions

1. **iPad.** There is no Tab or Ctrl+Enter without a keyboard. _Default: the label's two parts are buttons._
2. **A tie-in with PowerPoint files.** Text imported or pasted with a reference beside it has no marks. _Default: no
   verse tools there; the passage can be added again._
3. **A verse added by Tab: with its number?** _Default: no number for one verse, numbers for several, as in the mockup._
4. **How slides look alike.** "Like slide 3" copies that slide's boxes, art and background. _Default: the first slide in
   the deck that holds a passage, or Plain when there is none._
