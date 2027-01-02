# Design 52: Slide thumbnails on the hub

Status: built (2027-01-02), all five steps of §9. §11 says what differs from the plan. `e2e/thumbnails.spec.ts` goes through it.

Packages and apps involved:

- `packages/domain`: the key of a thumbnail (`thumbs.ts`).
- `packages/renderer`: `text/fonts.ts`, fonts read when a slide needs them.
- `apps/hub`: `thumbs.ts` (a folder and its clean-up), three routes.
- `apps/operator`: `services/thumbs.ts` and `thumbStore.ts` (Booth and Decks), `thumbFill.ts` (the backfill), `lib/fontDemand.ts`, the worker.

It builds on the pictures of heavy slides ([design/29](29-prerender-and-limits.md) §1.3 and §1.4): a key of the same kind, the same holds during a
service, and the same computers that do the work.

## 1. The problem

Thumbnails are kept in the memory of the page (`MAX_ENTRIES`, 800). Each reload draws them again, and the worker reads every font of the
library before it draws the first. Measured on the owner's hub, 2027-01-02: 292 presentations, 3,256 slides, 3,706 font rows in 1,221 files,
and 5,151 font requests from the thumbnail worker for one load of Decks. Chrome refused 1,565 of them.

Reading 16 fonts at a time stopped the refusals. It reads no fewer.

## 2. What we want

- A slide is drawn once, by one computer, and every other one downloads the picture.
- A page whose thumbnails are all there reads no font for them.
- A thumbnail is never wrong: it is the right one, or the browser draws it as today.
- Nothing is made during a service, and nothing in a service waits for a thumbnail.

## 3. What is stored

One JPEG of 640 × 360 for a slide over a background. Grids show it smaller. At about 30 KB each (a guess, step 2 measures it) the owner's
library is about 100 MB.

**It is beside the presentation, not in it.** In the document, a redrawn thumbnail would be an edit: a new revision, a new "last edited", and a
conflict with whoever has the deck open. It goes when the presentation goes.

**The key** is the SHA-256 of all that decides the pixels, so a thumbnail is never out of date, only missing:

| Part                                | From                                                                       |
| ----------------------------------- | -------------------------------------------------------------------------- |
| The slide as shown                  | All of `dressedSlide` but its id, its notes and whether it is hidden       |
| Its pictures, and what is behind it | The files: the plan's background in Booth's grid, the deck's own elsewhere |
| Its fonts                           | The files of the families it uses, the deck's own ones too                 |
| The drawing version                 | `PRERENDER_VERSION`, which a test already guards                           |
| The thumbnail's own format          | `THUMB_VERSION`, for its size and quality                                  |

Only the font families a slide uses are in its key. A new font for one family makes the slides with that family missing, and no others.

Slides drawn in a look (the editor's previews, the settings) are not stored. Booth's grid draws slides as authored, so it needs none of them.

## 4. Who draws them

The hub cannot draw. Two kinds of computer do:

**Booth backfills.** Whenever no service is on, an open Booth asks the hub what is missing and makes it, one slide at a time, until nothing is. It
does so while somebody works in Booth too (owner, 2027-01-02). This is the
main source, and the only one for slides nobody has looked at.

- **Which computers**: those that may make pictures today (`realGate`): a desktop browser, not a phone or an iPad.
- **When not**: a service is live, Go live was pressed or is being prepared, or this computer holds the service. The slide in
  hand is finished and not sent. It starts again 2 minutes after End service.
- **Turning it off**: a switch in Booth's settings, "Make thumbnails in the background", on by default and for that computer only: a slow one can
  be spared while another does the work. Off, Booth still draws and uploads what it shows.
- **What is on the screen first**: a thumbnail somebody is looking at is drawn before the next one of the backfill.
- **Heavy slides first**: while a picture the screens use is being made, no thumbnail is.
- **The order**: the next plan; then the cover of each deck; then the rest, last edited first.
- **Two Booths** ask again every 200 slides. At worst both draw the same few, and the hub keeps the first.

**Anyone who may edit the deck gives what they drew.** When Booth or Decks on a desktop draws a thumbnail because it was missing, it uploads it. So
a deck edited in Decks has its new thumbnails at once, with no Booth open. An unsaved change is drawn and not uploaded.

Booth backfills only what its session may see. The private decks of a person are filled by that person's own browser.

**Complete or nothing.** A thumbnail is uploaded only when every picture and font it needs was there. One drawn with a fallback font is shown and not
stored. A slide that fails three times is left until it changes.

## 5. Showing one

1. In memory, as today.
2. Kept on this computer (the browser's Cache API, at most 5,000, some 150 MB; the first that came go first).
3. On the hub.
4. Drawn here, as today.

A missing one costs one small request and is then drawn. While a service is live Booth skips step 3 when the hub does not answer within 300 ms,
and it has the thumbnails of the next plan on its disk before the service: the backfill fetches them.

What is kept on a computer shows what is in the decks. Signing out clears it with the other copies (`state/copies.ts`).

## 6. The hub

A folder for each presentation, `thumbs/<presentation>/<key>.jpg` in the data folder. Nothing is in the database, so there is no migration and
an older ordo does not notice; and nothing is in the content store, so no backup, no collection and no service's file list has them. The file's
date is when it was last asked for, to the day.

| Route                                | Who         | What                                                                                  |
| ------------------------------------ | ----------- | ------------------------------------------------------------------------------------- |
| `GET /presentations/:id/thumbs/:key` | May view it | The JPEG; 204 when there is none, which is no error: a page asks for many             |
| `PUT /presentations/:id/thumbs/:key` | May edit it | At most 512 KB, exactly 640 × 360; the first one stays; 503 `paused_during_service`   |
| `POST /thumbs/missing`               | Full access | Of these keys, by presentation, which are not here; only of decks the caller may edit |

**The clean-up**, once a day and never during a service: a thumbnail not asked for in 60 days goes, and over 2 GB in all the longest unasked go first. Hub
health has their size (`thumbBytes`).

## 7. Fonts

Needed with or without the rest, because the first drawing of each slide and every edit still need it.

- The worker starts with no fonts. For each slide it reads the families the slide uses, and of those the files whose characters it has
  (`unicodeRange`). Every weight of a family is read, so that the browser chooses the nearest as today.
- A slide waits for its own fonts only. A font that fails to load does not hold up the others.
- What a slide needs is read from the slide: every string of it may be a family, and every character may be text. A family that is asked for all
  the same while it is drawn (`FontHost.missed`) is read then, and the slide is drawn again. So a wrong guess costs time, never a wrong letter.
- The page itself read 1,108 font files too. Its canvas reads a family when it first draws it. In an editor all the others follow a moment later,
  because any of them may be chosen and measured at once. The font picker's are read by the browser as their rows are shown.
- The worker that makes pictures of heavy slides still reads the whole library. It runs only where there is such a slide.

## 8. Accepted limits

1. **Booth on an iPad**: shows thumbnails and makes none. Its browser stops work in the background.
2. **Old revisions** (History): drawn in the browser as today, not backfilled.
3. **No Booth computer on all week**: thumbnails then come only from those who open a deck.

## 9. The steps

Each can ship alone.

| Step | What                                            | Done when                                                                                   |
| ---- | ----------------------------------------------- | ------------------------------------------------------------------------------------------- |
| 1    | Fonts when needed (§7)                          | A Decks Home of Latin decks reads no Chinese font; thumbnails match today's pixel for pixel |
| 2    | The key, the table and the routes; Decks covers | A second computer shows Home without drawing or reading a font                              |
| 3    | Booth's grid, the plans and the editor's list   | Booth reloads with the hub away and shows the plan's thumbnails                             |
| 4    | The backfill                                    | A library of 3,256 slides fills by itself, and stops at once on Go live                     |
| 5    | The clean-up and the numbers in hub health      | A deleted deck leaves no file                                                               |

Measured with 3,240 font rows and 12 decks in different families (Chromium, one machine): 108 font files read and 1.4 s from sign-in to all
covers when nothing was kept; no font and 0.9 s when they were. The owner's hub had 5,151 font requests for one load before.

## 10. What could go wrong

- **A wrong thumbnail for everybody.** One bad upload would be seen by all. The key, "complete or nothing" and the limit to those who may edit the deck are
  against it. The folder can be emptied at any time; it fills again.
- **A new drawing version makes every thumbnail missing at once.** Pages draw what they show, as today, and the backfill does the rest.
- **The backfill slows Booth.** One slide at a time in a worker, with a pause between two, and what is on the screen goes first. Step 4 measures it with
  somebody at work in the editor. Where a computer is too slow all the same, the switch turns it off (§4).

## 11. What differs from the plan

- **A folder, not a table** (§6).
- **The page's thumbnails are all 640 × 360**, where they were 320 or 480 wide, so that one drawing does for every list.
- **A service does not end the worker**, which also draws what Booth shows. It is given nothing more, and the slide in hand is not sent.
- **The editor still reads the whole library**, after its deck's own fonts (§7).
- **Nothing is backfilled in the browser tests** of other things: in test mode only with `&thumbFill=1`.
