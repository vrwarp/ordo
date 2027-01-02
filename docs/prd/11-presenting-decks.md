# PRD 11: Presenting a deck, the way PowerPoint and Google Slides work

Status: proposed (2026-12-24). Nothing in this document is built. It records the journeys and what "done"
means for each; the plan to close the gaps is [design/31](../design/31-decks-app.md).

ordo was written for the booth: a volunteer runs a playlist that someone else prepared, on every screen of
the venue, and nothing may change under them. PowerPoint and Google Slides are used the other way around.
One person owns a deck, opens it, presses Present and drives it themselves, changes it until the last
minute, and sends it to other people afterward. This PRD lists the critical user journeys (CUJs) of that
way of working and says how far today's build carries each one.

The answer is a second app (owner, 2026-12-24). **Decks** is for speakers: write a deck, present it. **Booth** is
today's ordo, for the service. One hub serves both from one library. A deck belongs to somebody, who decides who sees
it ("Whose deck it is" below). Both names are working names.

## Two ways of working

|                          | A service (today, [prd/02](02-operator.md))       | A deck (this PRD)                                 |
| ------------------------ | ------------------------------------------------- | ------------------------------------------------- |
| Unit                     | A playlist of songs, media and decks              | One deck                                          |
| Who drives               | A booth volunteer, for other people               | The person who wrote it                           |
| Start                    | Build the playlist, Go live, Launch outputs       | Present                                           |
| What the driver looks at | The operator console: rundown, slide grid, layers | This slide, the next slide, my notes, the time    |
| Control                  | Space and arrows, Stream Deck, MIDI               | A clicker, the arrows, a click                    |
| Change                   | Locked while live                                 | Fix it and carry on                               |
| Content arrives          | Before the service                                | Whenever, also five minutes before                |
| Where a deck lives       | In the venue's library on the hub                 | A file or a link that travels                     |
| Screens                  | Every screen of the venue, each with its look     | One projector, a TV, or a window shared in a call |

Both stay. A venue that runs services keeps the service exactly as it is; the deck way of working is added
beside it, in its own app, and reuses the same engine (design/31 §1).

## Who

| Person          | Who they are                                                                                          |
| --------------- | ----------------------------------------------------------------------------------------------------- |
| Speaker         | Pastor, guest preacher, teacher, the person giving the announcements: writes the deck and presents it |
| Collaborator    | An admin or co-author who reviews, fixes and comments                                                 |
| Booth volunteer | Still runs the service, and hands one part of it to the speaker                                       |
| Room leader     | Leads a class or small group with a laptop and a TV: no booth, often away from the church             |
| Remote audience | People on a video call who see the slides through a shared window                                     |

## Whose deck it is

With accounts (owner, 2026-12-25; [prd/09](09-security-and-remote-prep.md), [ADR 0027](../adr/0027-owners-and-shares.md)):

- A deck made in Decks is its maker's and private. Nobody else sees it, admins and the booth included.
- The owner shares it with a person, a team, **Booth** or everyone in Decks, as "can view" (and comment) or "can edit". A folder's
  shares hold for everything in it. Whoever can edit it can share it too, and the owner is told ([prd/13](13-sharing.md)).
- Booth uses only what is shared with Booth. It gets the deck itself and not a copy, so a correction on Saturday night is in the
  service on Sunday. A deck that is no longer shared is left out, with a word about it, and never stops a service.
- Whoever can view a deck can make a copy, which is their own.
- A team is a list of people for sharing. Anyone with Decks makes one and manages it ([prd/12](12-teams.md)). Whoever joins gets the team's files, and whoever leaves loses them.
- When someone leaves the church, an admin hands their files to another person.
- What Booth makes is the church's. Songs, playlists, and shared media stay Booth's. Anyone with Decks can copy a song into a deck.
- Whoever administers the hub can read its files. The Share dialog notes this.

On a hub with PINs only, everyone sees every deck.

## The journeys at a glance

"Today" is the current build: **partly** (the pieces exist, the journey does not) or **blocked** (a rule
of the product refuses it). None of them works from end to end.

| #   | Journey                                    | Who                        | Today   | Phase (design/31 §4)                  |
| --- | ------------------------------------------ | -------------------------- | ------- | ------------------------------------- |
| J1  | Present this deck now                      | Speaker                    | Partly  | A                                     |
| J2  | Run my talk from a presenter view          | Speaker                    | Partly  | A (simple), C                         |
| J3  | Drive it with a clicker                    | Speaker                    | Partly  | A, C (blank)                          |
| J4  | One screen, a mirrored TV or a video call  | Room leader, speaker       | Blocked | A                                     |
| J5  | Fix a slide and carry on                   | Speaker, collaborator      | Blocked | C (show), D (service)                 |
| J6  | The speaker drives their part of a service | Speaker, booth volunteer   | Partly  | D                                     |
| J7  | A deck arrives late                        | Guest speaker, booth       | Blocked | D                                     |
| J8  | Start a deck and build it with layouts     | Speaker                    | Partly  | A                                     |
| J9  | My PowerPoint behaves as it did            | Speaker                    | Partly  | C                                     |
| J10 | Practice without taking the screens        | Speaker                    | Built   | C                                     |
| J11 | Work on a deck together                    | Speaker, collaborator      | Partly  | A, B (comments, links)                |
| J12 | Hand the deck out                          | Speaker, collaborator      | Partly  | A (PDF), C (handouts), B (PowerPoint) |
| J13 | Present away from the church               | Room leader, guest speaker | Built   | A, C (offline), B (deck file)         |
| J14 | Reuse last week's deck                     | Speaker, collaborator      | Partly  | A                                     |
| J15 | Add a Bible passage                        | Speaker                    | Yes     | A                                     |
| J16 | Find a slide I made before                 | Speaker, collaborator      | Partly  | A                                     |
| J17 | Bring over our Google Slides               | Collaborator               | Partly  | A                                     |
| J18 | Fix a slide from a phone or an iPad        | Speaker, collaborator      | Partly  | A (iPad), design/28 §17 (phone)       |
| J19 | Add a song from the library                | Room leader, operator      | Blocked | E                                     |
| J20 | Make the song fit the room                 | Room leader, operator      | Blocked | E                                     |
| J21 | Follow the band                            | Room leader, operator      | Partly  | E                                     |
| J22 | The band sings a part that was not planned | Room leader, operator      | Blocked | E                                     |
| J23 | Hide the words, and bring them back        | Room leader, operator      | Blocked | E                                     |

## Presenting

### J1. Present this deck now

**Who and when.** The speaker, with the deck open in the editor or selected in the library: five minutes
before they speak, or at their desk with a second monitor.

**The journey.**

1. Press Present (F5), or "From this slide" (Shift+F5).
2. That slide is on the audience's screen within two seconds. Its window opens in the same click.
3. The presenter view (J2) takes the place of the editor on the speaker's own monitor.
4. End show returns to the editor on the slide shown last and closes the audience's window.

**Done when.** One action takes a deck to its first slide on screen; no playlist is made by hand; a show
starts on any slide; ending it lands on the same slide in the editor.

**Today.** A deck reaches a screen only as an item of a playlist: `goLive(playlistId)` is the one way to start
(`apps/operator/src/lib/startService.ts`). The library's row menu has Edit, Preview slides, Duplicate, Move to
folder, Add to playlist, Archive and Delete; the editor's top bar has no Present. The steps are: add the deck
to a playlist, open Playlists or Live, Go live, Launch outputs, press Space. A service starts with nothing on
screen and its first slide armed (the reducer's `goLive`), so "from this slide" is a second action. Go live
also locks the deck against editing until End service (ADR 0007).

### J2. Run my talk from a presenter view

**Who and when.** The speaker at a lectern with a laptop; the projector is the second screen.

**The journey.**

1. The laptop shows the slide that is on screen, large; the next slide, or the next line that will appear;
   this slide's notes at a size the speaker sets; the time of day and the time spent; "slide 12 of 40".
2. A strip of every slide allows a jump: click a slide, or type its number and Enter.
3. A slide with a video shows its play control and the time left.
4. Health is still there, small: the screen is connected, something is missing.

**Done when.** A speaker who knows PowerPoint's Presenter View finds current, next, notes and clock
without help; the notes read from one meter; nothing in the view is about playlists, layers or looks
unless something is wrong.

**Today.** The Live view is the operator console: the rundown, the slide grid, a 320x180 monitor per
output at 10 frames a second, the stage tools and the layer bar (prd/02). Notes are the fourth tab of the
stage tools (`LiveSpeakerNotesCard` in `apps/operator/src/views/live/StageTools.tsx`: this slide's notes
and 140 characters of the next slide's); the elapsed timer is in the Timers tab; there is no "12 of 40".
The Stage display and the Pulpit Lectern (`/stage?view=lectern`) show notes and the slides' words, not
their pictures: the stage app is DOM and CSS with no media (design/16), so a slide that is a chart or a
photograph shows as its first text box or as the deck's title.

### J3. Drive it with a clicker

**Who and when.** The speaker, walking, with a USB or Bluetooth presentation remote. To the computer it is
a keyboard.

**The journey.**

1. Forward and back move one slide (or one line of a reveal).
2. The blank button turns the screens black; pressed again, the same slide is back, its video where it
   was.
3. The remote's other buttons do no harm.
4. It works whether the presenter view or the audience's window has the keyboard focus.

**Done when.** A common remote (Logitech R400 class: Page Down, Page Up, a full stop or `B` for blank, F5
and Escape on its start button) works in a show without any setting.

**Today.** The default key map (`DEFAULT_KEYMAP`, `packages/domain/src/defaults.ts`) is the booth's:

- Page Down and Page Up are Next item and Previous item. In a service the forward button leaves the deck
  for the next playlist item.
- F5 is Logo and Escape is Clear slide, so a remote's start button puts the logo up and then clears the
  slide.
- A full stop and `B` are not mapped, and no action blanks the whole picture and puts it back: Clear all
  (F2 twice, or held) empties every layer and nothing restores them; Blank text (Shift+F1) restores the
  slide but leaves the background showing.
- Keys act only while the operator window has the focus ([prd/07](07-control-surfaces.md)), and an output
  window takes every key and ignores it (`apps/output/src/main.ts`).
- The digits jump within the current section, at once. "12, Enter" is not there, though its action exists
  without a key (`goToSlideItem`), as do `firstSlide` and `lastSlide`.

The key map can be edited (Settings, Keyboard), so a venue can remap Page Up and Page Down by hand, for the
booth as well.

### J4. One screen, a mirrored TV, or a video call

**Who and when.** A room leader whose laptop is mirrored to a TV; a speaker presenting to a call.

**The journey.**

1. With one screen: Present fills it with the slide. The arrows, Space, a click and the clicker work on
   it. Moving the mouse shows a small bar: previous, next, the slide list, notes in their own window, end.
2. For a call: "Present in a window" opens the audience's picture as an ordinary window or tab. The
   speaker shares that window in Meet, Zoom or Teams, with its sound, and keeps the presenter view to
   themselves.

**Done when.** A show runs on a computer with one display; exactly one audience window opens; no setup
page was visited.

**Today.** Launch opens every enabled output, and a fresh hub has five (Audience 1, Audience 2, Lobby,
Stream, Stage: `defaultOutputs` in `apps/hub/src/librarysettings.ts`). With one screen they all open on it
(`planLaunch`, `apps/operator/src/lib/screens.ts`), full screen above the operator, and they take no keys.
Setup has "Windowed Preview Mode" (960x540 floating windows, `ordo.simulatedWindows`), which a call can
share today; it is a switch per device, it opens every output, and each window shows "Enter full screen"
and goes full screen on a click or a key.

### J5. Fix a slide and carry on

**Who and when.** The speaker or a helper, with the show up or about to start.

**The journey.**

1. Open the deck, on this computer or another. Fix the typo, add a slide, swap a picture. Save.
2. The presenter view says the deck changed and offers Update show.
3. The audience keeps seeing the slide that is on screen. The new version is used from the next slide
   change; the slide on screen never changes by itself.
4. The position, the timer and playing sound stay as they are.

**Done when.** No black frame and no lost position; a change whose files are on the hub is usable within
five seconds of Update; an update is applied whole or not at all.

**Today.** A deck in the live playlist is locked: the hub refuses a save with 423
(`apps/hub/src/routes.ts`, ADR 0007). ADR 0015 lets the booth fix the words of a slide that is not on
screen, skip slides and items and reorder a song's sections; not a new slide, a picture or a layout. For
anything else: End service (every screen clears), edit, Go live again. Pressing Go live again during a
service is supported and is prepared beside the running one (design/17 "Going live beside the running
service"), but it starts over: the reducer's `goLive` begins from an empty state, so the screens clear and
the position is lost.

### J6. The speaker drives their part of a service

**Who and when.** The preacher, in a service the booth runs.

**The journey.**

1. The booth hands the sermon item to the speaker.
2. The speaker moves through it from the pulpit, with a clicker or with a tablet or laptop that shows the
   slide, the next slide, the notes and the time.
3. The booth sees who has control and takes it back with one key. The booth's own keys always win. The
   handover ends with the item.

**Done when.** The speaker cannot reach anything outside their item; a late or repeated press never moves
two slides; the booth's override is immediate.

**Today.** Only as a keyboard on the booth computer: a clicker whose receiver is plugged into it, in range, with
the operator window focused, and with J3's keys. From any other device nothing: the Lectern follows the
service and changes nothing on the hub (design/16). Live control from a second device is a non-goal of
[prd/01](01-overview.md) and a "Not now" of design/28 §11, which already names what it would need (requests
relayed to the booth computer's core, absolute, short-lived, scoped to one item).

### J7. A deck arrives late

**Who and when.** A guest speaker with a .pptx on a stick or in their mail. The service has started, or
the booth went live an hour ago for the rehearsal.

**The journey.**

1. The guest, on their own laptop or phone, or the booth, drops the file in.
2. It is imported as editable slides while the service runs. The screens are not disturbed.
3. The booth adds it to the running service after the current item. It shows as ready once its files are
   on the booth computer.
4. A missing font or a video still being converted is said in plain words; the deck can be shown anyway.

**Done when.** A 40-slide deck without video is ready in the running service within two minutes of the
drop; the outputs report zero missed frames meanwhile; nothing on a screen clears.

**Today.** The hub refuses imports while a playlist is live (`assertNotLive` in `apps/hub/src/routes.ts`:
"Imports are disabled while a playlist is live; end the service first"), and the browser does not parse a
deck meanwhile either (design/15 "PowerPoint imports"). The live playlist takes no new item, presentation,
media or font until End service and Go live again (ADR 0015). Fonts cannot be added or matched during a
service ([prd/05](05-library-media-import.md)).

## Preparing

### J8. Start a deck and build it with layouts

**Who and when.** A speaker writing a new talk in ordo, not importing one.

**The journey.**

1. New deck: pick a starting point (blank, sermon, announcements, lesson, worship night, group night, next steps).
2. New slide: pick a layout (title; title and points; section; quote or scripture; image with caption; image
   with text; full-screen image; two columns; big number; steps; timeline; blank) and type into its boxes.
3. Change the deck's look in one place (fonts, colors, background); every slide follows.
4. Reorder, duplicate, hide, group into sections; bring slides over from another deck.

**Done when.** A ten-slide talk with one consistent look is written without touching a position or a font
field, and a change of look needs no work slide by slide.

**Today.** "New slides" makes a deck of one section with one empty slide (`createPresentation`,
`apps/operator/src/views/library/PresentationsTab.tsx`). A theme is the lyric box and two text styles, for
songs (`Theme`, `packages/domain/src/schemas.ts`); a deck made in ordo has no layouts and no placeholders.
"New slide like this" copies the selected slide's boxes without their words, and "Apply to similar
boxes…" restyles boxes that came from a PowerPoint placeholder. The rest is there: text, pictures, video,
shapes, tables, WordArt, charts and effects (design/15); the slide list reorders, duplicates and hides;
slides copy between decks. A deck is 16:9, and 4:3 only as imported.

### J9. My PowerPoint behaves as it did

**Who and when.** A speaker who imports a deck they have presented before.

**The journey.**

1. Import the .pptx.
2. The points appear one click at a time, as they were built. Slides with timings move on by themselves.
   Hidden slides stay hidden. Notes, sections, videos and sounds are there.
3. Whatever was approximated is listed, slide by slide.

**Done when.** A deck with paragraph builds, a timed photo sequence and a click-to-play video runs in a
show as it did in PowerPoint, with the same number of clicks.

**Today.** Most of it: the editable import keeps notes, sections, hidden slides, fades, and video and
sound in place with a click or an automatic start, and lists what it approximated (design/27). Missing:

- Transitions and animations play as in the file, click for click (design/36). Morph and the showy ones become a crossfade; motion paths and most emphasis effects do not move, but keep their click;
  hyperlinks are not imported as links.

### J10. Practice without taking the screens

In the app this is **Practice**. Booth's "Rehearse" ([prd/16](16-charts.md), REH-1) is something else: the band and the booth run a whole
playlist in the room. Two features with one name would confuse anyone who uses both apps.

**Who and when.** The speaker, alone, at home or in the office the day before, on a laptop or an iPad.

**In all of them.** Practice opens on this device only: no audience window, nothing sent to the venue, nothing locked. The speaker sees
the presenter view (J2): this slide, what comes next, the notes. Slides wait for the speaker, even those with a time of their own;
otherwise nobody could practice taking longer. Whoever can open a deck can practice it. Phones are left out for now, as for presenting.

| #     | Journey                           | The question it answers                 |
| ----- | --------------------------------- | --------------------------------------- |
| J10.1 | Fit my talk into the time I have  | "I have 25 minutes. Am I over?"         |
| J10.2 | Find where the time goes          | "Which part do I cut?"                  |
| J10.3 | Get interrupted and carry on      | "The phone rang. Do I have to redo it?" |
| J10.4 | Do better than last time          | "Am I faster than yesterday?"           |
| J10.5 | Make the deck run at my pace      | "Can the slides turn by themselves?"    |
| J10.6 | Practice while church is going on | "Will anyone see this?"                 |

#### J10.1 Fit my talk into the time I have

1. The speaker picks Practice from the Present menu, in the editor or on a deck's card. A start page asks "How long do you have?" An empty
   answer is fine. The deck's last answer is filled in.
2. Start. The first slide and its notes are up and the clock runs from zero, not from when the page opened.
3. They speak and step through with a clicker, the keys or a touch. With a target, the time left is beside the clock. Past the target it says
   by how much, in red, and nothing else happens: no sound, no stop.
4. End practice shows the total, and how far over or under the target it was.

**Done when.** A speaker with 25 minutes knows, after one run, whether the talk fits and by how much it misses.

#### J10.2 Find where the time goes

1. The end page lists the slides that were shown, in deck order, each with its picture and its time. The longest stand out.
2. A slide shown twice has one row with both visits added up. Slides never shown, or only passed in under a second, are counted in one line.
3. "Edit" on a row opens the editor on that slide.

**Done when.** From the end page, the slide that took the longest is one click away from being edited.

#### J10.3 Get interrupted and carry on

1. Pause stops the clock, and the page says so for as long as it lasts. Slides can still be looked through; that costs no time. Resume goes on.
2. Start over sets everything to zero on the first slide.
3. A page that is reloaded, or that an iPad threw away, comes back on the same slide with the times so far, paused. The time it was gone is not
   counted.
4. The screen does not go dark while practicing, where the browser allows that.

**Done when.** A phone call in the middle costs no more than two touches, and the total is the time spent speaking.

#### J10.4 Do better than last time

1. When a deck was practiced before on this device, the end page says how the total compares: "1:20 shorter than last time".
2. The start page shows when that was and how long it took.

The last run through the whole deck stays on this device, as times only, for the person who made it. Nobody else is told that somebody practices, or how
long they take.

**Done when.** The speaker sees whether the cuts helped without having written anything down.

#### J10.5 Make the deck run at my pace

1. On the end page: "Use these times in the deck…". It says what that does, and asks: every slide that was shown moves on by itself after the
   time it took, in every show from Decks and in loops.
2. After a yes, each slide's "Moves on after" is what was measured. Slides that were not shown keep what they had. It is one version in the
   deck's history, so it can be taken back.
3. It is never the main button, and whoever may only view the deck does not get it: a deck that turns by itself is wrong for most talks.

**Done when.** A photo sequence with a spoken text runs by itself at the speed it was practiced, and nobody gets such a deck by accident.

#### J10.6 Practice while church is going on

1. A service is live at the venue with this same deck in it. The speaker for the evening practices at home.
2. The venue's slide stays where it is, no screen is added, the booth sees nothing new, and the deck can still be edited by others.
3. A deck kept on the computer can be practiced without the internet ([design/43](../design/43-decks-without-the-internet.md)).

**Done when.** With a service live, a whole practice leaves the venue's live state exactly as it was.

**What goes wrong**

| What goes wrong                               | How it shows                                              | The way back                                                                   |
| --------------------------------------------- | --------------------------------------------------------- | ------------------------------------------------------------------------------ |
| The speaker thinks people can see it          | "Only you can see this", for as long as the practice runs | -                                                                              |
| Forgot to resume after a pause                | "Paused" takes the place of the running clock, in amber   | Resume. The time in between is not made up                                     |
| Ended by mistake on slide 3                   | The end page says how many slides were not shown          | "Practice again". Only a run through every slide is remembered as the last one |
| Presses Present in the middle of a practice   | The show starts; the practice is over                     | The show matters more, so nothing asks                                         |
| The deck was changed by a co-author meanwhile | The practice stays with the deck as it began              | The next practice has the new one                                              |

**Built (2026-12-29)**, with one browser test for each journey (`e2e/decks-practice.spec.ts`). Not yet tried on a real iPad.

**Not in it.** Recording the voice, a practice shared with somebody, a history of more than one run, practicing on a phone.

### J11. Work on a deck together

**Who and when.** The speaker and a co-author; a pastor who reviews on a phone.

**The journey.**

1. Send a link to this deck: to view, to comment or to edit.
2. Both edit. Changes save by themselves and show on the other's screen within seconds. One person edits a
   slide at a time: the others see who, and can ask for it or take it over. If a connection drops and both
   changed a slide, both versions are kept.
3. The reviewer leaves a comment on slide 7; the author answers and resolves it.
4. History lists named versions; a restore is one click.

**Done when.** Two people finish a deck in one evening without a "someone else saved" dialog, and a
reviewer who has no PIN for the library has read and commented on it.

**Today (Decks).** Saves by itself, slide locks with Ask and Take over, both versions kept after a lost connection,
comments with answers, a link to look or to comment ([ADR 0022](../adr/0022-links-to-one-deck.md)), and sharing with
people and teams to view or to edit. Missing: a link that edits without an account, and names for versions. On a phone a link shows
every slide, and Decks opens a deck to change its words, photos and order ([prd/10](10-mobile.md)).

## Afterward and elsewhere

### J12. Hand the deck out

**Who and when.** The speaker or an admin before or after the service; a translator before it.

**The journey.** Download the deck as a PDF (slides, slides with notes, or handouts), as a PowerPoint
file, or as pictures; or get back the PowerPoint file that was imported.

**Done when.** A deck made in ordo opens in PowerPoint and in a PDF reader looking as the screens showed
it, and its notes are readable text.

**Today (Decks).** Print or PDF: slides, slides with notes, or handouts; a PowerPoint file whose slides are pictures and whose
notes are text, with its links to click; and the PowerPoint or PDF file that was imported, as it was. Missing: separate pictures,
and editable PowerPoint slides.

**Handouts** are several small slides on a sheet. They are for the people listening, so the speaker's notes are never on them.

| #     | Journey                              | The question it answers                  |
| ----- | ------------------------------------ | ---------------------------------------- |
| J12.1 | Give people something to write on    | "Can they take notes next to my slides?" |
| J12.2 | Put the whole talk on a few sheets   | "Do I have to print 30 pages?"           |
| J12.3 | Send the slides to whoever missed it | "Can I email this without my notes?"     |

#### J12.1 Give people something to write on

1. The speaker or an admin picks Print or save as PDF from the deck's File menu, then "Handout, 3 per page".
2. The page shows the sheets as they will print: three slides down the left, each with its number, and blank lines beside it.
3. Every sheet has the deck's title and "Page 2 of 5", so a dropped stack can be put back in order.
4. Print.

**Done when.** A listener can write beside the slide being talked about, on either Letter or A4 paper, and no slide is split between sheets.

#### J12.2 Put the whole talk on a few sheets

1. As above, with "Handout, 6 per page": two across and three down, read left to right.
2. Skipped slides are left out, and numbers count the slides that are there, as on the other printed pages.

**Done when.** A talk of 30 slides is 5 sheets.

#### J12.3 Send the slides to whoever missed it

1. As J12.1 or J12.2, with "Save as PDF" as the printer. The file is named after the deck.
2. The speaker emails it.

**Done when.** The PDF holds the slides and not one word of the speaker's notes, even when the notes were on the page a moment before.

**What goes wrong, and what happens.**

| What                               | Then                                                                   |
| ---------------------------------- | ---------------------------------------------------------------------- |
| The last sheet is not full         | It has only the slides that are left; no empty boxes                   |
| The deck's title is very long      | One line, cut short with "…"                                           |
| A slide builds up in steps         | It is there once, with everything on it, as on the other printed pages |
| Slides are dark                    | They print dark. There is no version that saves ink                    |
| The pictures are not all drawn yet | Print waits, and says how far it is                                    |

**Not in it:** four, two or nine to a sheet, landscape sheets, and a choice of what the heading says.

### J13. Present away from the church

**Who and when.** A small group leader at home with a laptop and a TV; a speaker who visits another venue.

**The journey.**

1. Sign in to the church's hub from the laptop, open the deck and press Present. The church's screens and
   its service are not touched.
2. Where the internet is poor: download the deck beforehand and present it without a connection.
3. For a venue with its own ordo: save the deck as one file, with its pictures, clips and fonts, and open
   it there.

**Done when.** A leader without the operate PIN presents a deck from home while a service runs at the
church, and neither affects the other; the same deck runs with the network off.

**Since.** Shows run on the presenting computer and touch nothing at the church. "Keep on this computer" takes a deck along and presents it with
the network off ([design/43](../design/43-decks-without-the-internet.md)), and a deck can be saved as one file. What follows is how it was before.

**Today.** The hub is reachable from home (prd/09), but only the operate PIN can go live, and doing so takes
the church's one live state. The edit PIN can prepare a deck and never show it. "Download for offline use"
covers a playlist, with the operate PIN. A deck has no file form of its own: backups are snapshots of the
whole library, and the importers read ProPresenter, SongSelect, PowerPoint and PDF.

## The weekly work

J14 to J18 are what the church's team does with slides most weeks (owner, 2026-12-24).

### J14. Reuse last week's deck

**The journey.** On last week's deck, "Make a copy". A copy opens, named for the coming Sunday, with the same look.
Change the title, the points and the passage; the old deck is untouched.

**Done when.** From last week's deck to a renamed copy open in the editor in two clicks, with nothing left of last
week's comments, history or live service.

**Today.** The library's Duplicate makes "Sermon (copy)" and stays on the list; open it, rename it and find the old
dates by hand (Find and replace works across the deck).

### J15. Add a Bible passage

**The journey.** Type "John 3:16-18" and choose a translation. The verses come as slides in the deck's own scripture
layout, split where they fit, with verse numbers and the reference. Pasting a passage from a Bible site gives the
same slides.

**Done when.** A six-verse passage becomes readable slides in under fifteen seconds, and changing the reference on
a slide replaces its text and keeps the look.

**Today.** A reference typed in a box becomes the verse with Tab, in the box's own look. **Bible passage** puts a long
reading on slides like the deck's own scripture slide, and the bar under one of them moves verses between slides. The
World English Bible comes with ordo; the ESV, NIV, NLT and NIrV need the church's keys, and words can be pasted. To
change a reference, type it again. [design/33](../design/33-decks-bible-verses.md) breaks this journey into four
(its §2).

### J16. Find a slide I made before

**The journey.** From inside a deck, "Slide from another deck". Type a few words; matching slides show as pictures,
newest deck first. Choose one or several; they are added after the current slide and keep their own look.

**Done when.** A slide remembered by a few of its words is in the current deck in under thirty seconds.

**Today.** The library's search reads slide text but answers with decks, not slides. Slides can be copied from one
deck and pasted into another once both are found.

### J17. Bring over our Google Slides

**The journey.** Download the decks from Google Slides as PowerPoint files, choose them all, and pick a folder. They
arrive as editable decks, with a list of what looks different.

**Done when.** Twenty decks come over in one sitting, and the team keeps using them without rebuilding a slide.

**Today.** Several PowerPoint files are imported at once into a chosen folder, as editable slides, with a report per
deck. Most animations do not come over. Imports are refused while a service is live.

### J18. Fix a slide from a phone or an iPad

**The journey.** Someone messages "the date on slide 4 is wrong". On an iPad, open the deck and change anything. On a
phone, open the slide, change its words, press Done.

**Done when.** A wrong word is fixed from a phone in under a minute, and the slide lock is respected.

**Today.** An iPad has the whole editor ([prd/03](03-editor.md) "On an iPad"). A phone opens
a deck, changes its words, photos, slides and boxes, and keeps the changes as a draft until Done (design/28 §17.8). It has
not been tried on a real phone yet.

## Songs in a deck

Built (2026-12-25, [design/31 §4.8](../design/31-decks-app.md)); not yet tried at a real gathering. "Today" below is how it was before. A youth group or small group meets with a laptop, a TV and a band or a guitar: a
welcome slide, three songs, a game, a short talk, one more song. The songs are in the hub already, from Sundays. Today
the team retypes them as slides or runs full presentation software. These journeys are the middle way. The operator is
someone at the laptop, often handed the job minutes before; the TV is taken to be a second screen.

### J19. Add a song from the library

**The journey.** From inside a deck, search for a song by its title or a line of it. Where the library has several
versions, they show side by side with their differences marked. Choose one, and its arrangement. The song goes in after
the open slide.

**Done when.** A song of the library is in the deck in under fifteen seconds, credits included, with nothing retyped.

**Today.** Decks never shows songs (design/31 W2), and "Slides from a deck or file" leaves them out. People copy the
words by hand.

### J20. Make the song fit the room

**The journey.**

1. Before the song goes in, it is shown side by side in both looks: its own (its background, still or moving, and its
   words in their own font and color) and the deck's theme. A click on one adds the song in it. Neither is chosen
   beforehand.
2. Either way another background can be chosen for the whole song, and the lines per slide changed. All of it can be
   changed later, for the whole song at once.
3. A moving background plays on across the song's slides, and across two songs that share it.
4. The order is typed, as in Booth: `v1 v2 c v3 v4 c b`, when the song is added or later. The song's slides follow. A
   section left out is hidden, not deleted (J22).
5. A section that repeats is the same everywhere. While one chorus is edited, it and the others are outlined and a note
   beside the slide says "Changing all 3 choruses", with "Only this one". That makes this chorus a section of its own,
   which the order shows as `c2`; "Make it match again" takes it back. No dialog interrupts the typing.

**Done when.** No lyric slide is styled by hand; the background never restarts within a song, however the operator
jumps about, and is gone on the first slide after it; nothing done in the deck changes the song that Sunday
uses; someone who edits a repeated chorus can say, without being told, which choruses changed.

**Today.** The live state keeps a background running while the slides name the same one, so the parts are there.
Nothing puts a song's background into a deck.

### J21. Follow the band

**The journey.** The presenter view's grid groups the slides by song and section, each with its name, and marks the one
that is on. The band repeats the chorus, skips a verse or goes back to the bridge: one click shows it, and Next
goes on from there.

**Done when.** Someone who has never seen Decks runs three songs while the band does all three, and never shows a wrong
section for more than a line.

**Today.** The grid has every slide and a click jumps to it, but the slides have only numbers.

### J22. The band sings a part that was not planned

It has happened: the deck was made from another version of the song, a slide was missing, and the library had it.

**The journey.** When the song is added, Decks says which of its sections the arrangement leaves out, and brings them
along hidden. Next passes over them. The grid shows them as not in the plan, and a click puts them on screen.

**Done when.** Any section of the library's version of the song is on screen in one click, without an edit during the
show.

**Today.** A deck has only what someone typed. Hidden slides already behave as this needs (skipped by Next, shown by a
click).

### J23. Hide the words, and bring them back

**The journey.** For an instrumental or a prayer, one key takes the words away and leaves the background moving. The same
key brings back the slide.

**Done when.** One key does both, and the screen never goes black in a song that has a background.

**Today.** Booth has it (Blank text, Shift+F1). Decks has no key for it.

### Left for later

- Swap one song for another in a copied deck, take the songs of a recent service, and present a song without a deck: not
  needed so far (owner, 2026-12-25).
- A song the library does not have is added in Booth.
- Chord charts, a stage screen and MIDI stay with Booth.

## What must hold for the booth

1. A service as prd/02 describes it keeps the same keys, the same console and the same lock. What Sunday gains
   (J5 to J7) is used only when the booth asks for it.
2. Goals 1 to 3 of prd/01 hold for a show: zero missed frames, a GO within two frames across the outputs,
   and a show that continues without the WAN and without the hub.
3. Nothing changes on a screen unless the person driving asked for it. An update never swaps the slide
   that is on screen.
4. The computer that drives the screens decides. A second device asks; it never commands.
5. One cue drives every output of a service (ADR 0011). A deck is not authored per screen, and a show has one
   audience screen, with the Main look.
6. A show never opens, closes or changes a window of the venue's outputs.

## Out of scope

- Motion paths, triggers, text by letter, and emphasis effects other than Spin (design/36 has what is drawn).
- Morph.
- Hyperlinks, action buttons and web content inside a slide.
- A laser pointer, a pen and zoom during a show.
- Audience questions, polls and live captions.
- Co-editing letter by letter, and two people in one slide.
- An ordo hosted for many venues, and an ordo that runs without a venue's hub.

## Acceptance

- A speaker who has never seen ordo presents an imported 30-slide deck from a laptop with one projector
  and a clicker, from a half-page card, without help (J1 to J4, J9).
- With a show up, a typo fixed in the editor is used from the next slide change, with no black frame and
  no lost position (J5).
- In a rehearsal service, a deck handed over after Go live is ready in the running service within two
  minutes, and the outputs' telemetry shows zero missed frames (J7).
- One real week: the team copies last week's deck, adds the passage, takes one slide from an old deck and fixes a
  word from an iPad, without going back to Google Slides (J14 to J18).
- One real youth night: three songs from the library, run by someone new to Decks, with nothing retyped (J19 to J22).
- The booth's rehearsal from the printed checklist passes unchanged, also while someone presents from Decks
  elsewhere.
