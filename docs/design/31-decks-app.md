# Design 31: Decks, a second app for speakers (plan)

> The live lock in this document is gone: since 0.36.0 a service keeps the versions it began with and everything can be edited meanwhile ([ADR 0034](../adr/0034-pinned-versions.md)).

Packages and apps involved:

- `apps/operator`: a second entry, Decks, beside today's app; the editor told which app it is in.
- `apps/hub`: serves Decks on its own hostname; saves by slide and slide locks; later a Decks PIN, imports and
  saves during a service.
- `apps/output`: an audience window fed by Decks instead of by the hub.
- `packages/live-state`: a carry-over on `goLive`, a blank that restores (phase C).
- `packages/client`: `decks` as a role host.

Status: phases A and B are built (2026-12-24; §4.1, §4.2), without their gates: no trial with two people, no external scan,
no check in PowerPoint itself. Phase E is built (2026-12-25; §4.8), also without its gate. Of phase C, W7
and most of W9 are built; shows without the internet (W8) are built ([design/43](43-decks-without-the-internet.md)); so is "Download the original file"; so are Practice and handouts (W9). Of phase D, adding a
deck to a service (from Booth) and saving and importing during one ([design/39](39-rooms-and-versions.md)) and taking the result into it
([design/42](42-running-without-the-hub.md) step 7) are built; left is "The speaker drives" (W10). §4.9 has the order. The journeys J1 to J23 are in
[prd/11](../prd/11-presenting-decks.md). Code is named as it stands in 0.16.0. This replaces the first draft of
this document, which put a Present mode inside the operator app.

## 1. The shape

One hub serves two apps. **Booth** is today's ordo, at the same address and with the same screens. **Decks** is
new: a speaker writes a presentation and presents it. Both names are working names.

```
                 ┌────────────── hub ──────────────┐
                 │ decks, songs, media, fonts,     │
                 │ plans, the live service     │
                 └───────┬─────────────────┬───────┘
             op.<venue>  │                 │  decks.<venue>
                 ┌───────┴───────┐ ┌───────┴───────┐
                 │     Booth     │ │     Decks     │
                 │  run Sunday   │ │ write, present│
                 └───────┬───────┘ └───────┬───────┘
              the venue's screens    this computer's screens
```

|                                    | Booth                                                    | Decks                                                   |
| ---------------------------------- | -------------------------------------------------------- | ------------------------------------------------------- |
| Unit                               | A plan                                                   | A deck                                                  |
| Puts on screen                     | A **service**: Go live                                   | A **show**: Present                                     |
| Runs on                            | The hub                                                  | The computer that presents                              |
| Songs, plans, looks, outputs, MIDI | Yes                                                      | Not shown (a song can be copied into a deck, §4.8)      |
| Editing a deck                     | The editor                                               | The same editor, fewer panels                           |
| Page Down                          | Next item                                                | Next slide                                              |
| Sign-in                            | The booth's PIN, or a personal account with Booth access | A personal account; on a hub without accounts, the PINs |

### 1.1 Decided by the owner (2026-12-24)

1. A show belongs to the PC that presents it, not to the hub.
2. A speaker's own device may advance the slides of their part of a service.
3. The church's hub serves everyone, also away from the church. No hub is built into a desktop app.
4. Two apps, served by the same hub.
5. The first version of Decks has the editor.
6. Everyone who signs in to Decks sees every deck. No accounts and no private decks. **Changed the next day**: the owner asked
   for accounts, private files and teams, built as [design/34](34-accounts-and-access.md). It still holds on a hub with
   PINs only.
7. The first version is a small Google Slides: the editor first, presenting kept simple.
8. One person edits a slide at a time; if a lock is lost, both versions are kept (W4).
9. The team's weekly work comes first: reuse a deck, add a Bible passage, find an old slide, bring decks over from
   Google Slides, fix a slide from a phone or an iPad (W12).

### 1.2 Why the split is also the easier build

- **A show never meets the service.** The hub sends live state only to operators and outputs (design/15 "Live
  now"). Decks joins as an editor whatever PIN was used, so there is no service state to ignore, no hand-back
  and no conflict dialog. Inside Booth, a show would have needed the hold of design/17 with the hub connected.
- **Sessions do not mix.** The session cookie is set per hostname (`cookieOpts`, `apps/hub/src/routes.ts`), so
  signing in to Decks on a computer does not sign it in to Booth. (On the bare domain they share it: design/34 §3.1.)
- **Keys do not clash.** Decks has a key set of its own and Booth's is not touched.
- **Little moves.** The editor is about 38,500 lines and imports around 50 other modules of `apps/operator`.
  Decks is built from the same source tree, so none of it has to be extracted first.

## 2. How it is built

**One source tree, two entries.** `apps/operator` gets `decks.html` and `src/decks/` (its entry, shell, routes,
home and presenter view), built with today's `index.html` in the same Vite build. The rule that keeps the two
apart, checked by a test as `entry.test.ts` checks today's:

- `src/decks/` may import the shared parts: the editor, `components/`, `state/`, `services/`, the core worker.
- Nothing outside `src/decks/` imports from it.
- Decks never loads the live view, Settings, Setup or the control surfaces: a `DECKS_FORBIDDEN` list beside
  `COMPACT_FORBIDDEN` (`src/pageSets.ts`), enforced by `tools/bundle-report.mjs`.

**Served by the hub.** `appFor` (`apps/hub/src/static.ts`) maps the host label `decks`, and the path `/decks/`
where there is no domain (development, tests), to the operator's build with `decks.html` as its page. The host
allow-list already takes any label under the venue domain. A venue adds one reverse proxy entry on the NAS and
one hosts line (design/22); the wildcard certificate covers it.

**The core worker, with a show.** Today an editor core dispatches nothing. Decks starts it as an editor that may
run a show: `resolveLocal` (`core/engine.ts`) resolves a plan value holding the one deck, and the shared
reducer runs it in the worker. Nothing about a show is sent to the hub. The snapshot that lets a restarted core
resume a service lets it resume a show.

**The audience window is not one of the venue's outputs.** An output window signs in with that output's token,
and a newer window of the same output closes the older one (`bye 'superseded'`, `apps/hub/src/ws.ts`). A show
that used "Audience 1" from a living room would close the church's projector window. So Decks opens the output app
in a new **show mode**:

- No output id, no token and no hub socket. State, the Main look and the resolved deck come over the port the
  opener already hands an output (`acceptPorts`, `packages/client/src/fallback.ts`).
- Files come over that port too (`fallback.file`, as in degraded mode), or from the window's own cache.
- It is served at `decks.<venue>/output/`, the same origin as Decks. Chrome may then run both in one process,
  which the venue's outputs avoid on purpose (design/10). W5 measures it; if a busy presenter view costs frames,
  the window gets a hostname of its own.

**What a show keeps of the engine:** the reducer, arm and GO, the compositor, the fonts, the media transport.
**What it leaves out:** output telemetry on the hub, the program view, the stage, the lower-third looks and
pictures of heavy slides made during a show.

## 3. Workstreams

Sizes are Claude Code sessions, as in [milestones.md](../milestones.md), and are estimates.

### W1. The second front door

- `decks.html`, `src/decks/` with its shell and routes: `#/` (home), `#/edit/<id>`, `#/import`,
  `#/present/<id>`. `decks` joins `ROLE_LABEL` in `packages/client/src/env.ts`.
- Hub: `appFor`, the page's headers (the operator's, without HID and MIDI), the version guard as today.
- A service worker of its own set (`sw.js?set=decks`, as the phone has `set=compact`).
- Sign-in reuses `LoginView`. On a phone, Decks lists and searches decks and opens none until the phone launch
  ([design/28](28-mobile.md) §17.3). (The plan had previews here, as on Booth's phone pages; they were not built.)
- design/22 and deploy/README.md: the hostname.
- **Tests.** Hub routing by host and by path; the import rule; an e2e that signs in to both on one machine.
- **Size.** 3.

### W2. Home and import (J1, J8)

- Recent decks (this device's), folders and search. A deck is a presentation of kind `slides`; songs
  are not listed, and search does not find them.
- New (W3's starting decks), Import (.pptx, .pdf), and per deck: Present, Edit, Make a copy, Move, Remove… (Archive or Delete).
- Import reuses the browser parse and the import card (design/15 "PowerPoint imports"), without its LibreOffice
  and renderer choices.
- Imports run during a service too, since 0.36.0 (ADR 0034).
- **Size.** 2.

### W3. The editor for speakers, layouts and the deck look (J8)

- **Told which app it is in.** A context beside `EditorToolsContext` (`views/editor/editorTools.ts`). In Decks
  the editor leaves out: Lyric Script and song tools, lyric box and lyric themes, MIDI and lighting cues, the
  Bottom-Third Stream text, the stage lens and the four-screen tray. It gains Present. Booth's editor renders
  exactly as before; its existing tests hold that.
- **Layouts.** "New slide" offers Title, Title and points, Section, Quote or scripture, Picture with caption,
  Two columns and Blank. A layout is a pure function returning ordinary objects, each marked in `origin` as a
  placeholder, so "Apply to similar boxes…" works on a deck made in ordo. No schema change.
- **Deck look.** Fonts, colors and background changed in one place and applied to every placeholder box, as one
  undo step. A box restyled by hand keeps its own choice. An imported deck's boxes know their PowerPoint
  placeholders, so it works there too.
- **Starting decks.** Blank, Sermon, Announcements and Lesson, shipped as JSON and read through the importers'
  sanitize path.
- **Notes** open by default under the slide.
- **A deck in the live service** can be edited; the editor says that the service keeps an earlier version (ADR 0034).
- **Size.** 6.

### W4. Two people in one deck (J11)

- **Saves by itself**, two seconds after the last change, through an outbox like the plans'
  (`state/planOutbox.ts`). The Save button gives way to "Saved", "Saving…" and "Offline: not saved yet"; an
  unsaved draft survives a reload, as today (`draftJournal.ts`), and is saved then without a question unless somebody else
  changed the deck (design/15 "Unsaved drafts across tabs and reloads").
- **Saves by slide.** Today a save sends the whole presentation with its revision, and two people saving every
  few seconds would refuse each other. A new hub route saves one slide, so two people on different slides never
  collide; order, sections and the deck look keep the whole-deck save.
- **History stays readable.** One device's automatic saves within ten minutes fold into one revision.
- **Other people's changes** show in the open deck as they are saved.
- **Booth** keeps its Save button. A deck saved there arrives in Decks like any other save.

#### Slide locks (owner, 2026-12-24)

One person edits a slide at a time. The lock is a courtesy that prevents collisions; keeping both versions is what
prevents loss, so a lock that fails never costs work.

- **Getting it.** The first edit of a slide takes its lock; looking at a slide does not. Others see the holder's
  name on the slide's tile and the slide as last saved. A name is asked once per device.
- **Giving it up.** The holder moves to another slide, closes the deck, does nothing for a minute, or answers
  "Hand over" to someone who asked.
- **Taking it.** "Take over" works at once, without the holder's consent. A holder who is connected has their work
  saved first and is told who took the slide.
- **Losing the connection.** The lock stays for one minute after the hub last heard from the holder. Someone in a
  hurry takes it over meanwhile.
- **Both versions kept.** The holder's unsaved edits may come back after the slide was taken over or its lock ran
  out. If the slide did not change meanwhile, they save as usual. If it did, the version on the hub stays, and the
  returning one is added right after it as a hidden slide named for its author ("Slide 2, Maria's version"), so a
  show never presents the slide twice. If the slide was deleted, the returning version comes back hidden. Nothing
  is asked, and Decks merges nothing inside a slide.
- **Changes to the whole deck** (deck look, find and replace) warn when someone holds a slide and may go ahead.
  Adding and moving slides needs no lock; a slide someone holds cannot be deleted.
- **Booth** edits the same decks, so its editor shows and respects the locks too.
- Locks live in the hub's memory: a hub restart frees them all, and the rule above covers what follows. Their
  messages use the socket of the process that also runs the live service, so they are small, rate limited and
  dropped before anything live is late.
- **Tests.** Two browsers: take over while connected and while offline; back within the minute and after it; the
  hidden second version; a hub restart.
- **Size.** 7, locks included.

### W5. Present, the simple way (J1, J2, J3, J4, J13)

- **Start.** `startPresenting(id, slideId?)` saves the draft, then starts the show in the core, which goes to that slide at
  once. A show survives a restart of the core, as a held service does.
- **Where** (changed 2026-12-26): Present always fills the screen it is pressed on, as in Google Slides. The arrow beside it,
  and the ⋯ menu of a deck's card and of the tablet's toolbar, offer the other places; the choice is not remembered. Until
  then the first press asked and later ones repeated the answer, with no way to change it.
- **The audience window** (§2), three ways from that menu: on the other screen, full screen, when there is
  one (the Window Management API); in a window, for a call, which never goes full screen by itself; on this
  screen, full screen on the only one.
- **On this screen** (changed 2026-12-26) there is no second window: a browser does not let a new one fill the screen by
  itself. The slides' page lies in a frame over Decks' own page (`services/show.ts` `fillScreen`), which goes full screen in
  the click on Present. A click is Next; moving the mouse, or a touch, shows a bar that fades: previous, next, end. Escape, or leaving
  full screen in any way, ends the show, so a clicker whose start button sends Escape ends it too. There is no presenter
  view, which the slides would cover. A reload ends the show. The hub lets a page of its own origin frame the output app.
- **Sound** plays from the audience window through the computer's default output, without the venue's channel
  routing; the speaker's own page plays none.
  - A slide's video or sound that starts on click is played by Next, or a click on the slides (`state/mediaClick.ts`). The slide's own
    clicks (design/36) come first, in their order; then the video; then the sound; then the next slide. Each is played once by Next
    while its slide is up, and again when the slide comes up again (Back, a round of Repeat). Nothing waits for what would seem
    to do nothing: a muted sound, a file that was still processing when the show began. The presenter view says "Next plays the
    video". F8 plays it too. Booth's Next goes on at once.
  - A browser plays nothing before somebody clicks. The click on Present counts, also for a window or a frame it opens. Where
    none does (the slides' window or a room computer was loaded again), the slides and the presenter view say that the
    sound is blocked, and a click on the slides brings it (design/18).
- **On the speaker's own screen** Decks shows the slide on screen, its notes, "12 / 40", Previous, Next and End
  show. No next slide, strip or timers yet (W7).
- **Keys**, a constant of Decks: Page Down, Right, Down, Space, Enter and N are Next; Page Up, Left, Up, Backspace
  and P are Previous; Home and End are the first and last slide. During a show in two windows F5 and Escape do
  nothing, so a clicker's start button is harmless. Its blank button (the full stop, or B) makes the screen black (W7). In the editor F5
  presents and Shift+F5 presents from this slide. The audience window passes these keys to Decks over the port;
  a venue's output ignores keys, as today.
- **End show** returns to the editor on the slide shown last and closes the audience window; a show on this screen that was
  begun on Home returns there. When a window on another screen or for a call is closed the show goes on, and Decks
  offers to open it again.
- **From home** this works with the edit PIN: a show asks nothing of the hub but the library and its files.
- **Browsers.** Chrome and Edge on a computer. Others can edit; presenting there waits for a real test.
- **Tests.** An e2e with two browsers: a service on the hub and a show from Decks; the venue's outputs and the
  live sequence number do not move. Present from slide 3. Kill the hub during a show: it goes on. A soak of a
  show with the presenter view open.
- **Size.** 7. The first session is the proof: an editor core running a show in one tokenless window.

### W6. PDF and print (J12)

- A print page lays the deck out for the browser's own print dialog, which saves a PDF: slides, or slides with
  notes. Slides are pictures from the renderer, as the bake worker draws them; notes are real text.
- **Size.** 2.

### W7. The full presenter view, and a fix while it is up (J2, J3, J5)

- **Built so far:** the next slides under the controls (the next one always whole and no wider than the slide that is
  on, those after it cut off where the row ends), a grid of every slide to jump by (hidden ones too), the
  notes' size (A− and A+), and a line between the slide and the notes that is dragged. The browser remembers the
  line, the grid and the size (`presenterPrefs.ts`). The clock, the time since Present, a number then Enter, the time
  left of a video, black and **Update show** ([section 4.8](#48-black-and-update-show-as-built-2026-12-26)).
- Added to W5's view: the next slide, a notes size control, the time and the time since Present, a strip of every
  slide to jump by, the time left of a playing video. A number, then Enter, goes to that slide (`goToSlideItem`).
- **Black that comes back.** A new `toggleBlack` action on `B` and the full stop, which is a clicker's blank
  button: it hides every layer, stops nothing that plays, and pressed again shows the same picture. It is a new
  field of the live state, so every window updates with the release. Booth can map it; no key is mapped there by
  default.
- The deck stays editable during a show. The presenter view says "Deck changed" with **Update show**.
- Update resolves the deck again and applies `goLive { resolved, keep: true }`. The reducer then carries the
  layers, timers, sound and position onto the new cues (by slide), instead of starting empty.
- The slide on screen never changes by itself: the new version is used at the next slide change, or on "Show the
  new version now". A deleted slide stays up until the speaker moves on.
- **Tests.** Property tests of the carry-over against `checkInvariants`; an e2e that updates mid-show and never
  sees a clear frame.
- **Size.** 6.

### W8. A PIN for Decks, and shows without the internet (J13)

**The PIN for Decks was not built.** A person with Decks and without Booth is what it was meant to be
([design/34](34-accounts-and-access.md)): the hub leaves plans and the booth's settings out of what it sends them, and songs are only to copy.
"Before leaving" is built (2026-12-29, [design/43](43-decks-without-the-internet.md)); what follows is the plan it was made from.

- **Why.** Decks hides songs and plans, but the edit PIN typed at Booth's address still opens them. That is
  fine for the team and not for every group leader.
- **A Decks PIN.** A third role: read and write decks and media, present, import; no songs, plans, themes,
  fonts to delete, settings or live routes. The hub enforces it on every route and leaves songs out of the
  library it sends. It amends ADR 0010.
- **Before leaving.** "Keep on this computer" for a deck: the offline download of design/17 (`offlineDownload`),
  given one deck. The show then runs with no connection. It keeps what a show of the deck resolves to (`resolveShow`), so videos
  come along and "Repeat" (design/37 §5) works from it too. A drawn countdown (design/38) has two pictures and `manifestFiles` lists the
  one the screens need; its small picture for the presenter view and the slide list (`stillFile`) has to be added.
  A service on "This computer only" does the same for a plan, for those who have Booth (design/39 §4); a speaker with only Decks
  has nothing yet. Since 0.41.0 Booth has "Get ready" for every
  session to come (`core/ready.ts`) and cold-start tests (`e2e/venue-laptop.spec.ts`); Decks has neither. So W8 is that check and
  download for a deck, and the same cold start in Decks: that it opens, and knows who it is, on a computer that was off.
- **Size.** 4 and the decision record.

### W9. PowerPoint habits, and rehearsal (J9, J10, J12)

- **Reveal on import.** _Done in 0.30.0._ PowerPoint paragraph builds become progressive slides at import, each step
  recorded so a re-import does not double them.
- **Timed decks.** _Done in 0.30.0._ "Use slide timings" lets a `slides` deck advance by itself and stop at the end.
- **Practice** (called Rehearse in earlier drafts; Booth has a Rehearse of its own). _Built (2026-12-29)._ The presenter view with a clock
  and no audience window, for the journeys J10.1 to J10.6 of [prd/11](../prd/11-presenting-decks.md).
  - It is a show in everything but the window (`practiceShow`, `services/show.ts`): the same engine, keys, clicks, reload and sign-out.
    Nothing goes to the hub.
  - Back in the editor, Undo and the text box that was open are still there, unless somebody saved the deck meanwhile (design/15 "Unsaved
    drafts across tabs and reloads").
  - It runs a copy of the deck without the slides' own times, so every slide waits for the speaker.
  - The clock is a pure module (`decks/practiceTimes.ts`). It starts with the first slide, adds up second visits, and stands while paused.
    The run so far is in the tab's storage, so a page that is loaded again goes on, paused.
  - A narrow window and a phone (`MobilePresenterView.tsx`) show the same clock: the total in the top bar, with "Paused" below it in place of
    "Practice", and in a row of fixed height below the bar the time left, this slide's time, Start over and Pause or Resume.
  - The last whole run and the target of 50 decks stay on the device, as times under the person's scope and the deck's id.
  - "Use these times in the deck" is one ordinary save, so Version history takes it back.
- **Handouts** (three slides to a page with lines to write on, or six; prd/11 J12.1 to J12.3). Built 2026-12-30: `decks/PrintPage.tsx`.
- **Download the original file.** _Built (2026-12-29)._ An imported deck gives back its PowerPoint or PDF file byte for byte, under the deck's name
  and with the ending that kind of file needs (the hub keeps a show, a template and a macro deck as "pptx"; PowerPoint wants the right one).
  Offered to whoever may change the deck, since the file can have slides deleted before the deck was shown to others. The hub itself
  answers anyone who sees the deck, as for every file a deck names, and a copy keeps its source. A guest's browser keeps no original.
- **Size.** 7.

### W10. Sunday (J5, J6, J7)

- **Add to a service.** _Done, from Booth's side (design/34 §4.4)._ Share in Decks offers Booth, and the plan lists a person's own
  decks with "Share with Booth and add". Booth gets the deck itself and not a copy. Decks has no list of plans.
- **Edits and late decks during a service.** _Saving and importing: done in 0.36.0 (ADR 0034)._ A service keeps the versions it began
  with until whoever runs it takes the new one (next point).
- **Update to latest.** _Done in 0.41.0 (design/42 step 7), as "Add to this service" and "Replace"._ What is on the screens stays until the
  next GO, with the hub and without it. A saved deck still never does this by itself (owner, 2026-12-27).
- **The speaker drives.** Booth marks an item "Speaker drives" and shows a short code; the speaker enters it in
  Decks and gets the presenter view of W7 for that item. Decks sends "go to cue N, expecting M"; the booth computer
  decides, as for a Stream Deck press, and drops anything late, repeated or outside the item. Booth's keys always
  win, and one key takes the item back. Decks draws the slides from its own copy of the library, so it needs from
  the hub only the item's position. Only for a deck played by hand: a loop plays itself. The code
  belongs to one room's service (design/39 §4), and to a Shared one: "This computer only" takes no one else's presses. iPads that follow Booth (ADR 0038) are
  paired by a code already, and may not change slides; this would be the first that may. Reverses a "Not now" of design/28 §11.
- **Size.** 13 and two decision records.

### W11. Beyond the team (J11, J12, J13)

- Comments by slide; a link to one deck, capped, revocable and expiring (its own decision record and security
  review).
- PowerPoint export, as full-slide pictures with notes first; a deck file (`.ordo`) with its media and fonts, for
  a venue with its own hub.
- **Size.** 8.

### W12. The weekly work (J14 to J18)

- **Make a copy (J14).** The one way to copy a deck (it was two, with "Use again"; owner, 2026-12-24). Copies it as
  Duplicate does (`copyOf`), names it for the coming Sunday and opens it.
  Hidden second versions left by a lost lock are not copied. Size: under 1.
- **Slide from another deck (J16; now "Slides from a deck or file").** The search index gets an entry per slide beside its deck, for decks only; the
  results are slide pictures from the thumbnail worker, and adding one is `pasteSlides`. The slide keeps its
  own look, with its deck's background made its own. Restyling it on the way in was built and taken out (owner,
  2026-12-24): a small checkbox is missed, and the result was not liked. A button on slides that do not follow the
  deck's theme may come later. Size: 2.
- **From Google Slides (J17).** The importer is the PowerPoint one. New: a folder for the whole drop, one summary
  for all the decks, and a short guide in Decks. No connection to a Google
  account. Size: 1.
  - **Checked (2026-12-24)** on twenty of the team's own exports (872 slides, 2023 to 2026; the decks stay out of the
    repository). Every slide imports as editable objects, none as a picture, in 1 to 4 s a deck on the test machine.
    The fonts Google embeds are used. All 791 shown slides were drawn in a show window and looked at.
  - **Two import issues, noted for the separate import effort; Decks does not fix them** (owner, 2026-12-24):
    - _Titles far too small_, on about eight slides. The box has `<a:normAutofit fontScale="90000"/>` and ends in an
      empty paragraph. Google lets that empty line run out of the box; ordo finds that the text does not fit at the
      stored scale and shrinks all of it, the empty line included, to about a third. To reproduce: a title box
      8520600 x 572700 EMU, insets 91425, 28 pt, one line of text and one empty paragraph. Without the empty
      paragraph it draws at the right size. 28 of the 556 shrinking boxes with words end in an empty line. Where to
      look: `storedFitHolds` (`packages/renderer/src/text/rich.ts`) and `autofit` (`text/office.ts`).
    - _One word broken over two lines_, on a slide that four decks share: Oswald 28 pt, one word of 19 characters,
      box 3374700 x 708000 EMU, `wrap="square"`, `noAutofit`. Cause not known: another deck has the same box, font
      and size and keeps the word whole, so compare the Oswald faces the two decks embed first.
  - **Fonts the exports name and do not carry:** Proxima Nova (15 decks), Arial (14), Arima Madurai and Century
    Gothic (3 each), Comic Sans MS and Calibri. Drawn with a close or default font until matched or uploaded.
  - **Not checked:** against Google's own drawing (only against LibreOffice, which lacks the fonts), 26 animated GIFs
    in motion, and links, which are not imported.
- **What the decks say about the work.** 326 of the 872 slides (37%) are the same slide in two or more decks: the
  welcome, the rules, the gospel series, the section titles. Points are revealed by copying a slide and graying or
  adding lines. A link to a web countdown opens most recent decks. So, open for the owner (§6, 9 to 11): slides kept
  once and shared by every deck, a highlight step without copying the slide, and a countdown on a slide.
- **Bible passage (J15).** A reference reader ("Jn 3:16-18", "Psalm 23"), a scripture layout, and a splitter that
  fills slides by what fits, at verse ends first. The same splitter takes a pasted passage. `Slide.scripture`
  keeps the reference, so it can be changed later. The hub fetches the text when the slide is made and
  the slide keeps it, so presenting needs no internet. Size: 4 with two services.
  - **ESV** (the church's usual translation) from Crossway's own service, api.esv.org; API.Bible does not have it.
  - **NIV, NLT and NIrV** from API.Bible's free plan: non-commercial, three copyrighted Bibles, 5,000 calls a month.
    The account offers NIV and NIrV (owner, 2026-12-24); NLT is the third. Tyndale's own NLT service closes on 2027-01-01.
  - **Keys** are the church's own (neither service lets a key be shared), kept on the hub, never sent to a browser.
  - **Duties.** The translation's initials on each passage; a copyright page in Decks (`#/copyright`), linked from the
    home screen, the File menu and the passage picker, with a notice only for a service that has a key: Crossway's
    wording for the ESV, API.Bible's own `copyright` of each Bible for the others; at most half of a book of the ESV
    in one lookup and in the hub's short cache; on the free plan a visible
    "Bible text from API.Bible" with its link in Decks (under the passage picker, not on the slides); API.Bible's usage
    report (FUMS), sent by
    the hub; the words never changed by ordo.
  - **A passage in a slide is a quotation** (owner, 2026-12-24), so it stays in the deck like any other words and
    is not refreshed. To keep it one: the hub stores no licensed Bible text beyond a short cache of recent
    lookups (dropped within 14 days, never over 500 verses), and Decks warns when a deck passes 500 verses of one
    translation or half of a book, the publishers' usual limit for quoting without a license.
  - Read on 2026-12-24: api.esv.org, api.bible/terms-and-conditions, care.api.bible (articles 378, 384, 396, 401,
    405, 417), api.nlt.to.
  - **Since 0.20.0** verses go further (the World English Bible included with ordo, a reference typed in a box, a better split, no
    dialog): [design/33](33-decks-bible-verses.md).
- **iPad (J18).** Decks runs the editor on an iPad as Booth does; its touch checks run on Decks' pages too. Size: 1.
- **Phone (J18).** Its own launch since 2026-12-25 (owner), no longer a part of phase C: opening a deck, words with
  all text tools, photos, the order of slides, and drafts with Done kept on the hub. [design/28](28-mobile.md) §17.
  Larger than the size 3 this was planned with. No moving or adding of boxes at first.

### W14. Songs in a deck (J19 to J23)

Built (2026-12-25; §4.8). It takes back a part of W2: Decks still lists no songs, but a deck can take one in.

- **A copy that knows it is a song.** Adding a song makes ordinary slides, each with a new optional `Slide.song`: which
  song it came from and at what revision, which adding of it, and its section. It is the way of
  `Slide.scripture` (W12). A deck stays whole by itself, so presenting, exports, links, merging and slide locks need to
  know nothing of songs.
  - _Not a plain copy_: the grid could not name sections, and nothing could be changed for the whole song.
  - _Not a pointer to the library's song_: a change made for Sunday would show in Friday's deck unasked, and everything
    that reads a deck would have to follow pointers.
- **The order** is typed in codes, when the song is added and later in the editor, read by Booth's own
  `parseArrangement` (`lib/arrangement.ts`). The slides follow it, a repeated section written out each time; slides outside
  the song stay where they are. A section left out is hidden, not deleted. A code the song does not have is named, and
  nothing changes. A running show keeps its order until Update show (W7).
- **Repeats are the same by default** (owner, 2026-12-25). An edit of one goes to all of them at once: words, styling, and
  slides added to or deleted from the section.
  - _Said while it happens, never asked first_: a question before every edit would interrupt each typo fix. The slide's
    tile always says "Chorus · 1 of 3". From the first change until the slide is left, the slide on the canvas and the
    tiles of its repeats have a thick outline, and a note beside the slide says "Changing all 3 choruses · Only this one".
  - _The outline is amber_, with the note in the same color. Red marks what is live in Booth and reads as an error, and
    blue is the selection.
  - _Only this one_ gives the others back what they had before this edit and makes the whole section, not the one slide,
    a section of its own with the next free code (`freeCode`): `v1 c v2 c b c` becomes `v1 c v2 c b c2`. The note then
    offers "Make it match again". Each is one undo step.
  - _Slide locks (W4)_: an edit needs the locks of all the repeats it changes, so nobody else edits one meanwhile.
  - If the note is missed in use, asking first can replace it without a change to what is stored.
- **Sections the arrangement leaves out** come along `hidden`, each near its place in the song's own order and not all at
  the end: Next after a jump goes to the next slide that is not hidden, and must stay in the song.
- **The look**, for the whole song. The add dialog draws the song's first lyric slides in both looks, side by side, and a
  click on one adds it; there is no default (owner, 2026-12-25). _The song's look_: its background, and its words in their
  own style, because the two were chosen together. _The deck's theme_: the theme's background and text. The pictures are
  the thumbnail worker's, so a moving background shows as a still marked as moving. Either way another background can be
  picked for the whole song.
- **Backgrounds.** The song's background is written on each of its slides (`backgroundMediaId`); the reducer leaves a
  background alone while the next cue names the same one. To build:
  - The theme's solid backdrop (`backdrop`, `ops/deckLook.ts`) would cover it, so these slides have none.
  - Within one deck a background runs until a cue replaces or clears it. A slide outside a song with no background of
    its own must clear the song's, also when it is reached by a jump. Best worked out in `expandCues`, not stored.
  - A generated background is a still in a show today: `showConfig` (`apps/output/src/show-config.ts`) gives the
    window no `motion` setting. Pass the venue's on. Without WebGPU the still stays, as on any output (ADR 0023).
  - "Still backgrounds" among the Present options, for a weak laptop.
- **Credits** in small type on the song's first slide (`formatSongCredits`).
- **The grid** groups by song and section. Number keys for sections come later: W7 plans a number and Enter for slides,
  and `N`, `P` and `B` are taken.
- **Hide the words** reuses `toggleBlankText`. A theme's solid backdrop is part of the slide and would go with the words,
  so slides in the deck's theme need more than songs with a background.
- **The Decks PIN (W8)** leaves songs out of the library it sends. It would have to allow reading them; adding and
  changing them stays with Booth.
- **Tests.** A show whose background keeps its start time over Next, a jump and a hidden section, and is cleared by the
  slide after the song; a changed library song that leaves the deck as it was; an older build that opens the deck; an order typed twice that
  gives the first slides back; Only this one, and undo.
- **Size.** 8, a rough guess.

## 4. Phases

Phase A is a small Google Slides for the church's own team: write a deck, alone or together, and present it
simply (owner, 2026-12-24). What reaches beyond the team (B) comes before the better speaking tool (C), also
by the owner's choice.

| Phase | Outcome                                     | Workstreams   | Sessions | Gate                                                                                                                                                                      |
| ----- | ------------------------------------------- | ------------- | -------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| A     | A small Google Slides                       | W1 to W6, W12 | about 35 | Two people who use Google Slides make a deck together in Decks, one of them presents it with a clicker, without help; a service runs at the church meanwhile, undisturbed |
| B     | Beyond the team                             | W11           | about 8  | An external scan of a deck link; an exported deck opened in PowerPoint                                                                                                    |
| C     | A good tool to speak with, safe to hand out | W7, W8, W9    | about 20 | A group leader with the Decks PIN presents at home with the network off; an edit mid-show with no clear frame                                                             |
| D     | Sunday                                      | W10           | about 13 | A rehearsal service with a late deck, an edit and a handover; zero missed frames                                                                                          |
| E     | Songs in a deck                             | W14           | about 8  | A real youth night run by someone new to Decks: three songs, a repeated chorus, a skipped verse, a part that was not planned                                              |

E waits for nothing in C or D; when it comes is open (§6, 12).

The phone (W12) left phase C on 2026-12-25 and waits for nothing in C or D either: design/28 §17.2.

**Phase A, task by task.** It splits in two, so people can use it after the first half.

| #    | Task                                                                                         | Implements |
| ---- | -------------------------------------------------------------------------------------------- | ---------- |
| A1   | Proof: an editor core runs a show in a tokenless window, with a service live on the same hub | W5         |
| A2   | The `decks` host and path, the second entry, the import rule and bundle list                 | W1         |
| A3   | Shell, sign-in, service worker set, deployment docs                                          | W1         |
| A4   | Home, deck actions, import                                                                   | W2         |
| A5   | The editor told which app it is in; Booth's editor unchanged                                 | W3         |
| A6   | Layouts and starting decks                                                                   | W3         |
| A7   | Saves by itself, by slide; folded history; other people's changes                            | W4         |
| A8   | Present, start slide, the window choices, notes, keys, End show                              | W5         |
| A8b  | Make a copy, and the check of Google Slides exports                                          | W12        |
|      | **First usable version: one person writes and presents**                                     |            |
| A9   | Names and slide locks, in Decks and in Booth's editor                                        | W4         |
| A10  | Both versions kept after a lost lock                                                         | W4         |
| A11  | Deck look                                                                                    | W3         |
| A11b | Slide from another deck; Bible passage; folder import; iPad checks                           | W12        |
| A12  | PDF and print                                                                                | W6         |
| A13  | Two-app e2e, soak of a show, a trial with two real people                                    | all        |

### 4.1 A1, as built (2026-12-24)

[ADR 0021](../adr/0021-shows-on-the-presenting-pc.md). `LiveCore.startShow` (`lib/liveCore.ts`), the core's
`startShow` and `endShow` calls, `services/show.ts` (the window), `showWindowUrl` and `isShowWindow`
(`packages/client/src/env.ts`), the link's `hubless` option, `showConfig` (`apps/output/src/show-config.ts`) and
the `decks` label in the hub's `appFor`. No button starts it yet; `e2e/show.spec.ts` does, through the test hooks.

That test runs two browsers on one hub: a service on an audience output, and a show from an edit session at
`decks.<domain>`. It holds that:

- the show starts on the slide asked for, draws colors and an uploaded picture, and its URL has no token;
- the show's keys move nothing on the hub (the live sequence number stays), and the church's GO does not move the
  show; the church's window stays open and on the hub;
- the deck can be saved during its show, and the slide on screen does not change;
- with the hub killed, the show goes on.

Found on the way: "present from this slide" needs no new field on `goLive`; the core sends a GO to that slide
right after it. Left for A8: a core restart loses the show, the audience window's own keys, and the frame cost of
sharing an origin (nothing here measures it: the test machine has no GPU).

### 4.2 Phases A and B, as built (2026-12-24)

What differs from §3, and why:

- **W1.** `src/decks/` is kept apart by a source test (`apps/operator/test/decks-entry.test.ts`: Decks does not load the
  live view, Settings or Setup, and nothing outside imports Decks), not by a `DECKS_FORBIDDEN` bundle list.
- **W2.** On a hub with accounts Decks also lists a person's own songs while Booth does not have them, which are otherwise in no list at all.
- **W4, a deck that was left.** Unsaved work is saved from every page of Decks, not only from the deck's own (`decks/unsavedDecks.ts`): whoever
  goes home right after the last word loses nothing. Its card says "Not saved yet" until then. What cannot be saved by itself, because the deck is
  gone or may only be viewed now, is offered as a copy.
- **The connection is said where "Saved" is** (`state/hubSaid.ts`, `components/HubSaid.tsx`), three seconds after it went, so a hub that
  restarts says nothing. "Saved · Updates paused": no live updates, while the hub answers and decks are saved (design/17 "Decks
  without live updates"). "Offline" and "Offline · Not saved yet": no hub. A (?) beside the words opens a dialog on whether the
  work is safe, what still works and what to do, with "Try again now". While updates are paused the (?) stays through "Saving…". What is
  said when signed out and of a deck that is gone has no (?). One to look at only says "View only · Offline" or
  "View only · Updates paused", and its dialog how old what it shows may be. Home and the other pages say it in the top bar, in room that is always
  there; a tablet's editor hangs it under its full row. Nothing moves. Practice and the presenter view say nothing. A
  save that goes otherwise than the last answer of the hub has the hub asked at once. The phone's editor keeps its line (design/28 §17.8).
- **A page that could not be downloaded.** Decks' pages and windows come from the page registry's `chunk` (`decks/pages.tsx`, design/24), so
  Try again loads one again, or reloads Decks where the browser keeps the failure. It does not reload while a show is on, and says so; only the presenter
  view itself does, as a show cannot be driven without it, and only where the show goes on after a reload (another screen, a window, a TV). What is
  not saved is kept or asked about as at any reload.
- **W4, saves.** No route that saves one slide. A save sends the deck as before; one that meets another merges by slide
  and box (`merge.ts`) and, where both changed the same slide, keeps both versions (`ops/keepBoth.ts`). Automatic saves of
  one person within ten minutes fold into one revision on the hub (`?auto=1`).
- **W4, locks.** Over HTTP (`POST /presentations/:id/editing`, every 2 s, or 5 s alone in a deck), not over the socket: they
  run in the library process, so they cannot delay the live one. `apps/hub/src/editing.ts`, `state/slideLocks.ts`.
- **W5.** A show survives a reload of Decks: the core keeps its deck and state and takes the open window up again.
- **Links in notes.** Notes stay plain text; a link is a mark in it, `[words](https://…)`, and an address written out
  is a link as it stands (`domain/noteLinks.ts`). A PowerPoint file keeps the links of its
  notes. They open in a new tab from the presenter's screen, a shared deck, the printed page and a line under
  the notes field, and a PowerPoint export has them as links. The Stage screen shows only the words. "Link" by the notes
  (Ctrl/Cmd+K) makes one.
- **W6.** `#/print/<id>`: a page a slide, or a portrait page with the notes as text.
- **W11.** Comments and links: `apps/hub/src/sharing.ts`, [ADR 0022](../adr/0022-links-to-one-deck.md). A link looks or
  comments; it does not edit. PowerPoint export writes its own small package (`decks/pptxExport.ts`): a JPEG a slide, with
  the words as the picture's description and the notes as notes; a clip is its still picture. A deck file is a ZIP
  (`decks/deckFile.ts`) opened through the hub's ordinary uploads. A slide whose detail lives in files only this hub
  has (geometry files, slide files, page pictures) goes into it as a picture, and Decks says how many. Fonts a
  PowerPoint file brought for one deck are not passed on.
- **Settings → Decks** in Booth has what the hub decides for this app: whether guests may use it without signing in (Guest Decks,
  off by default, an admin's when there are accounts) and the church's keys for Bible passages.
- **W12, Bible.** No credits page: the translation's initials are on the slide, and the copyright line and the API.Bible link
  in the passage row. The cache holds at most 400 verses for 13 days.

Not checked: the Bible services with a real key; an iPad (the test machine has no WebKit); an exported file in PowerPoint
itself (LibreOffice and python-pptx open it); more than two people in a deck.

### 4.3 The look, after Google Slides (owner, 2026-12-24)

- **The editor on a computer** (`DecksHeader.tsx`): the title with a menu bar under it (File, Edit, View, Insert, Format,
  Slide, Arrange), one toolbar that shows the chosen object's own controls (in
  a second row where the window is too narrow for them), the slide strip with plain numbers on the
  left, and the notes as a plain page under the slide. Booth's toolbar is untouched. A tablet keeps the touch toolbar.
  With a menu open the pointer opens another once it has rested on its name for a moment, so that the way to an item may cross
  one; a click that follows at once keeps it open. Enter in the title gives the keys back to the slide, and so does a press on
  the canvas, by mouse, finger or script.
- **Home**: a strip to start a deck (Blank deck, Sermon, Announcements, Lesson; one click makes it), search in the
  top bar, and cards with Present, a menu and the number of slides shown, with the hidden ones beside it. Beside the strip's heading is **Open with presentation code** (`#/pair`), the same
  button the sign-in screen has: a room computer that somebody is signed in on takes a code too. A guest (Guest Decks) has it
  on the sign-in screen only.
- **Present on another computer (code)…** (`decks/guest/PairDialog.tsx`) is the shared dialog: Escape and the browser's Back close
  it, the focus stays in it and goes back to the button it was opened from. It closes when the page changes, as it is about the
  deck on that page.
- **Light and dark** follow the computer's setting (`decks/look.css`; every color is a token with both values, and
  `styles.test.ts` holds their contrast at 4.5:1). Presenting is always dark. Booth stays dark.
- **Layouts change a slide too**: Layout on the toolbar gives an existing slide another layout and keeps its words
  (`relayoutSlide`). Deck look is called **Theme**.
- **Touch handles** are drawn at 12 px and answer over 30 px, in Booth as well.

### 4.4 W13, everyday editing, as built (2026-12-24)

What people who come from Google Slides missed in the editor (owner, 2026-12-24). A stock photo search is left out for now.

- **Stored** (all optional, `schemas.ts`): `TextRun.link`, an object's `link` and `alt`, `ImageObject.adjust`,
  `Slide.layout`, and in `Presentation.meta` the deck's `layouts` and `guides`. Deck-wide data is in `meta` because an older hub
  refuses new keys beside it.
- **Layouts** (`domain/dressed.ts`, `ops/layouts.ts`). A slide stores only its own things. What the layout `every` and its own
  layout hold (a logo, a slide number) is put under them when it is drawn: `dressedSlide`. The live core, shared links,
  print, exports and previews are given dressed slides, so no drawing code knows of layouts. An edited layout moves the
  boxes of its slides wherever they still had its earlier value (`followLayouts`). A deck gets layouts of its own the first time
  someone edits them.
- **The slide master** (2027-01-01). Somebody who made templates never found the layouts. "Edit layouts (slide master)" is in the Slide menu
  and under the Layout and New slide pickers on a computer.
  - _Its background._ A background is each layout's and slide's own, never drawn from the master. A new one on "Every slide" goes to the layouts
    that show what is on every slide and still had the earlier one, from them to their slides, and to slides of no layout, such as imported ones
    (`followBackground`). One chosen for a slide or layout stays. A slide kept as a file, or as the picture of a page, is left alone.
    Opening the layouts changes nothing.
  - _Placeholders._ An ordinary text box on a layout is the same on every slide. One with `origin.ph` is filled in on each: "Add placeholder", or the
    box's check mark. The words a placeholder has on the layout are its prompt, and go to the slides as `TextObject.prompt` (at most
    200 characters). `withoutFrames` and `shownDeck` take the prompt out of whatever is shown, sent or exported.
  - _Names._ Each placeholder of a layout has its own `ph` (`body:k3x9a2c`), a copy too (`withOwnNames`): by it a slide's box is followed and words
    find their box again. A box made fixed keeps the name in `origin.role` (`was title`), and has it back when it is turned on again.
  - _The slides' boxes stay_ whatever becomes of the placeholder. A new one is on slides made from then on, and on those put in the layout again.
  - _The starting decks_ ask with prompts where they had filler. `starterDeck` is the picture on Home, `newStarterDeck` the deck.
- **Links** (`domain/links.ts` `safeLink`): web, mail and phone addresses, or `slide:<id>`; anything else is no link. In a show Decks sends
  the audience window where the links are, and that window opens them, since only a clicked page may. The shared page lays real
  links over its pictures, the PowerPoint file clear shapes. An import keeps links and descriptions; a link to a slide
  names its part until the slides have ids. The importer draws linked words as before, not in the theme's link color.
- **Spelling** (`src/spelling/`): nspell with US and British English in a worker; a word is right when either knows it, or
  `churchWords.ts` does. The dictionaries come from the hub, so no word leaves the computer. Added words stay on one computer.
- **Brightness and contrast** (`renderer/picture-adjust.ts`): one straight line per channel, drawn with blend modes, the same on the
  outputs, in thumbnails and exports. A playing clip is drawn as it is.
- **Tab while typing** goes to the slide's next text box, Shift+Tab to the one before (`tabTyping`, design/15 "Accessibility"); in a
  list it indents. It used to take the keys to the speaker notes while the caret stayed on the slide.
- **Words in a shape and QR codes** (2027-01-01, ADR 0043; in Booth too): design/15 "Words in a shape" and "QR codes".
- **Tab with nothing typed in** selects the slide's next thing, Shift+Tab the one before (`tabSelection`; design/15 "Accessibility").
- **Written bullets** ("• One") lose the bullet where they are pasted into a paragraph that has its own (`pasteRichText`; also in Booth).
- **Words pasted with an empty placeholder selected** go into it in its own formatting (`emptyPlaceholder`); with any other box
  selected they are a new box, as in Booth.
- **A new text box** shrinks its words to fit, as the boxes of the layouts do: + Text, words pasted on the slide, a special character and
  the phone's (`newText`'s `shrink`). Boxes from before stay as they are, and so do WordArt and Booth's.
- **Several slides** (`slidePicks.ts`), the grid, own guides, automatic lists (`autoList.ts`), Paint format, even spacing, special
  characters, the shortcut list (Ctrl+/) and picture descriptions are in Decks on a computer; Booth's editor keeps what it had.

### 4.5 Files from the computer, as built (2026-12-24)

- **Home** takes files dropped anywhere on it, into the folder that is open (`lib/fileDrop.ts`, `decks/importing.ts`). The hub files
  the deck itself (`folderId` of `POST /import/document`), so leaving the page changes nothing. Progress shows in a corner of
  whatever page is open (`ImportHost.tsx`), or on the Import page, whose folder starts as the one Home has open.
- **The editor** takes them too: a PowerPoint, PDF or deck file adds its slides after the open slide, or after the one it is
  dropped on, all selected. "Slides from a deck or file" (Insert, New slide) reads a file and offers its slides to choose from.
- **File → Import a deck…** in the editor opens a dialog over the deck (`ImportDialog.tsx`; it used to leave for the Import page): add
  every slide of the files after the open one, choose some of them, or import the files as new decks beside this one. A deck that
  somebody may only view offers only the last.
- Both read the file as a deck that is archived from the start (`aside=1`) and deleted afterward (`decks/slidesFrom.ts`). The
  fonts it brought along are given to the deck its slides joined (`POST /presentations/:id/fonts-from`).

### 4.6 Pasting from Google Slides (built 2026-12-24, taken out 2026-12-26)

Slides copied in Google Slides could be pasted into a deck. It was taken out: when Google Slides keeps a deck offline, as it can for
someone signed in, the clipboard has only `filesystem:` addresses for the pictures, which no other site can open. Slides without
their pictures were not worth the code. Decks come over as downloaded PowerPoint files instead.

### 4.7 Themes and layouts from a file (built 2026-12-25)

What an imported PowerPoint file brings along for new slides, as Google Slides shows it. Stored in `schemas.ts`, all optional.

- **`Presentation.meta.themes`**: a `DeckTheme` for each slide master: its name, the twelve theme colors as the file names them, and a
  `DeckLook` with the master's own mapping of text and background colors worked in. At most 20.
- **`Presentation.meta.layouts`** also holds the file's layouts. `DeckLayout.theme` names the theme; without one, or with one the deck
  has not, a layout is the deck's own. At most 240 in all. A longer list is dropped whole when it is read, so nothing may write one; an
  import keeps 232 at most, with room for "Every slide" and the ready-made ones.
- **A layout from a file** is a slide with `plain` set: first its background (`origin.role` `bg`, one object or a few, or
  `backgroundMediaId`), then the art of layout and master, empty text boxes with `origin.ph`, and picture places. A new slide takes the
  background and the boxes as its own (`backgroundOf`), and the art is drawn on it (`layoutArt`).
- **The Theme dialog** lists the deck's own themes first, then ready-made ones. "Use on every slide" stores the choice in `meta.look`,
  which from then on goes before `Slide.theme` for new slides and the picker's Theme row (`newSlideLook`, `themeColors`). Slides and
  layouts change where they still have what their own theme, or most of the deck, gave them; `meta.themes` stays, to be chosen again. What
  lies under each text box is looked at: words over a picture, or on a color the new one cannot be read on, keep theirs, and words of
  another color that the new background would hide take the new one. A theme a file has several times over is offered once. The switch
  over the layouts then reads "Layouts from": the deck is in the look that was chosen, whatever theme a layout came with.
- **`Slide.theme`** is on an imported slide, so that a new slide after it is offered that theme's layouts. An imported slide has no
  `Slide.layout`: its layout's art is among its own objects and would be drawn twice.
- **Ids** of themes and layouts are new with each import, so a slide pasted into another deck never finds a wrong theme there.
- **Size.** In 21 real decks the most is 9 themes and 116 layouts, whose slides take 0.2 to 0.35 MB. An import keeps all of it within
  1 MB (`DECK_THEMES_BYTES`), after its slides have their room: a layout is left out before a slide loses anything.
- **The import** (`packages/pptx-scene/src/layouts.ts`, `packages/importers/src/pptx-layouts.ts`) reads each layout as an empty slide on it,
  after the slides and apart from them: on the hub a pool task of its own (`pptx-layouts`), in the browser with the scene. Whatever fails
  there is an import without them. The date and footer are left out, the number is kept where slides of that master show it, and layouts
  that are the same are one. A layout with so much art that its boxes went past a slide's object budget is left out. The hub prepares the
  slides' pictures first, at the size the slides need, and those only layouts show from what is left of the picture budget. "Re-import
  from PowerPoint" leaves the deck's themes and layouts, and each slide's theme, as they are.
- **New slide and Layout** show the layouts of the open slide's theme (its own, else its layout's, else the first), with a switch when there
  are several. Tiles show the empty boxes and picture places; slides on a screen never do. A theme with no layouts gets the ready-made ones
  in its look. Layouts of no theme are "Basic layouts". An empty box on the canvas asks in the color of its words, or in black or white
  where that could not be read there, and in as many words as fit (`prompts.ts`).
- **Layout on an imported slide** drops the copies of the old layout's art and, unless the slide had its own, its background: the new layout
  draws its own. Words move to the new boxes in its style; what was styled by hand, pictures, and words found in no layout stay.
  Where a picture or shape of the slide's own covers the new background, a message says so.
- **The number on an imported slide** (`domain/dressed.ts` `numbered`, `liveNumbers`). A number that comes from the file's layout is
  stored as the file has it, `‹#›`, and the slide's place is put in wherever the slide is shown, so decks imported before this show it
  too. A slide's own number box (`sldNum`) follows the slide when it holds the slide's number at import; otherwise it stays as the file
  has it. Hidden slides count, as in the slide list, PowerPoint and Google Slides. A slide kept as a ready-made picture has its number
  written in at import, and keeps it when it moves (one imported before this shows the mark until the file is imported again). What is typed
  and what a service saves back (`domain/liveFixes.ts`) is the stored text, with the mark. Typing over a number makes it plain words.
- **"Every slide"** is added when the layouts are first edited or slide numbers are turned on, and the file's layouts then stop being
  `plain`, so it shows on slides old and new. Slide numbers replace a number box the file's layouts have.
- **A deck file** (`.ordo`) has the themes and layouts too.
- **Slides copied** to a deck without their layout take its art along as objects; within the same deck they keep the layout.
- **On screens**: `shownDeck` leaves themes and layouts out. An older build drops the new fields when it saves; the slides stay as they are.
- **Checked** in a browser with four real decks (4 to 8 themes), and by `e2e/decks-files.spec.ts` with a deck made in code.
- **Not done**: decks imported before this need a new import; a layout's date and footer; dark drawings (a picture or an outline) stay dark
  on a slide whose background a theme turns dark; fonts only a layout uses are not in the missing-fonts list.

### 4.8 W14, songs in a deck, as built (2026-12-25)

[ADR 0024](../adr/0024-songs-copied-into-decks.md). What differs from the plan in §3, and what is left:

- **What is stored**: `Slide.song` (`SongSlide`, `packages/domain/src/schemas.ts`): the song and its revision, which adding
  (`use`), which singing (`part`), the section's `code`, `label` and place in the song, and a `key` that a slide shares with
  its repeats. What a song is in the deck is always read from its slides (`views/editor/ops/deckSongs.ts`, pure).
- **Adding**: "Song" in the toolbar and in Insert (`views/editor/DeckSongs.tsx`, `lib/songVersions.ts`). Versions are the songs
  with the same title, brackets left out, or the same CCLI number; lines not in all of them are marked.
- **Changing**: a bar above a song's slide has its order, lines per slide, look and background. The look "of the song" is
  taken from the library again; words changed in the deck stay.
- **Lines per slide** (2027-01-01; `ops/deckLines.ts`, apart from Booth's re-flow, which stays strict): the slides of each section are
  cut anew from all their words. Every field of a slide is placed there once. A label, hot key, stream text and where the slide came
  from are in nobody's way; a slide that keeps just its words keeps its label, any other has none. A transition, time or
  animation only on the first slide stays there. Another setting that differs (also the background) leaves the section as it is, and
  the message has "Change anyway": the first slide's for all of it, a step of its own for Undo. A picture, video, shape, text box or sound of one
  slide's own, and slides only some of which are hidden, leave it too, without that button. A slide without words stays in its place. Where
  lines only have to be fewer, slides that differ are each cut for themselves, with what they have. Words in a box made for fewer
  lines get smaller where they would not fit.
- **Two languages** in two boxes are cut in step, where on every slide the lines of one go evenly into those of the other. Which boxes
  have words and which a church's name is told from the same place on the song's other slides. In the deck's theme both languages are
  in one box, so a later change of the lines there can part them; the lines chosen when the song is added, or before the look is
  changed, keep them together.
- **Checked** over the 78 songs of `reference/propresenter` (`test/deckLines.reference.test.ts`): a section stays in 10 of them at four
  lines, 2 for a background, 8 for content in files made to try ProPresenter out.
- **Repeats**: `followSongs` runs in the editor's `change`, beside `followLayouts`. Notes and whether a slide is hidden are each
  singing's own. A repeat deleted whole, a chorus pasted once more and a slide added to one are told apart by their keys.
- **Locks**: the hub still gives one lock to a page. A page takes a held slide's repeats as held too (`heldBy`), so two people
  starting on two repeats within the same two seconds can still clash; both versions are then kept, as for any slide.
- **Both versions of a repeat**: the version kept beside a slide is no part of the song, and no edit reaches it.
- **A hidden section** stands after the part before it in the song, never last, so Next from it stays in the song.
- **Backgrounds**: `expandCues` clears the song's background on slides after it that have none. A show's window gets the
  venue's motion setting in its address (`moving=1`), unless this computer chose "Still backgrounds" in the menu beside Present.
- **Hide words**: the key `W`, on either window, and a button. On a slide in the deck's theme the theme's background goes with
  the words, and the screen is black. Left open.
- **Left**: number keys for sections; the trial at a youth night (the gate); a generated background seen moving in a show on a
  real graphics card, and three songs on the church's laptop; the Decks PIN (W8) reading songs.

### 4.8 Black and Update show, as built (2026-12-26)

**Black** is `blackout` in the live state (`{k: 'blackout'}`, action `toggleBlack`). Each audience window lays a black cover over its
picture (`{t: 'cover'}` in `apps/output`); nothing under it is cleared or stopped. A Stage screen has none. Going to a slide lifts it, as
do Clear all, Logo and the end; a slide that turns by itself does not. A click within a slide lifts it too. Booth can map a key, and says so on the slide grid.

**Update show** is `goLive` with `keep` and `at`. The work is in `packages/live-state/src/carry.ts`:

- **Everything but the slide on air is the new version at once**, so windows prepare the next slides and files right away.
- **The slide on air is held** (`LiveState.held`): its slide as it was, and the cue number and `manifestId` it was drawn with. The renderer
  makes its keys from those, so no layer has a new key: nothing is drawn again, no video or sound starts over.
- **Going to any slide lets it go**, also to the same one, which is what "Show the new version now" does. That button is there only when
  the slide differs.
- **A deleted slide** gets a hidden place after the last slide, and `held.gone` says where it was. Next and Back go on from there. The grid,
  the count and typed numbers leave it out.
- **Clicks within the held slide** (design/36) are its own and go on; shown now, the newer slide comes with the clicks already made.
- **A sound from an earlier slide** goes on while the new deck still has it reaching this far, and stops otherwise.
- **Media and fonts** the held slide needs stay in the show's copy even when the new deck has them no longer.
- Services are not updated this way: it is a show's only, and what a service may change about itself waits while a slide is held.

### 4.8a A room computer that is out of reach (2026-12-31)

"Present on another computer" goes over the hub (`services/pairShow.ts`, `apps/output/src/pair-bus.ts`), and a phone sleeps, loses
the network or loads the page again in the middle of a talk. None of that ends the show in the room:

- **It catches up by itself.** What could not be sent is not sent late: with the connection back, the room is given the
  state as it is. A show's window that stopped waiting for its opener (5 s of silence) goes on with its next word.
- **A request is given up after a few seconds**, since over a connection that is gone it may get no answer for minutes.
- **The speaker is told.** The room computer says how it is every second. After 6 s without a word the presenter view says that
  it can't be reached and may show an older slide, until it is heard again. One that ended the session is "disconnected".
- **A reload takes the room up again**, from the show's mark in the tab. A clicker's keys from before are not done again.
- **End show** ends the pairing, and keeps trying for about a minute where the network is away.

### 4.8b More layouts and starting decks, as built (2027-01-01)

- **Five layouts more** (`ops/layouts.ts`): Image with text, Full-screen image, Big number, Steps (three) and Timeline (four points). Twelve
  in all, three in a row in the picker, two on a phone.
- **What a layout draws** (a step's number, the line of a timeline, the shade under a title on a picture) is stored on the slide, so an older
  build shows it too: an object with `origin` `{ src: 'ordo', role: 'deco' }` and no `ph` (`isLayoutPart`), its `shapeId` the step or point it
  is of. A screen shows it only beside words (`withoutFrames`). It takes the theme's first accent that can be read (`accentOf`), follows a change
  of theme, and goes when the slide gets another layout. An older build leaves it there then, and takes the new layouts for a blank one.
- **Layout** keeps every word: a list is shared out over steps and points, and a date joins what happened then ("1998: We moved here"). Words
  take the look of the layout they come to where they still had that of the one before. A picture goes from picture place to picture place.
- **A full-screen image** is the whole slide: what is on "Every slide" lies under it (`dressing`), and shows while there is no picture.
- **In ordo's templates** ([design/50](50-deck-templates.md)) each layout keeps clear of what is on every slide (`clear`, `on` in `ordoTemplates.ts`).
- **A deck that stores layouts of its own** (edited ones, or slide numbers) keeps the list it has; the new ones are not put into it.
- **Starting decks**: Worship night, Group night and Next steps too. All but Blank and Sermon store a theme (`meta.look`), each another one. What
  is filler is asked for and never on a screen (`newStarterDeck`). With templates of the church's own on Home, the last of these starters are
  only on the page of all templates, under "Simple starts". Speaker
  notes say where songs and passages come from. Next steps (ways to get involved; not about money) has no code but a marked place for one (`ops/qrPlace.ts`: a picture place with `ph`
  `qr`, "Add a QR code" on the slide); Insert, QR code fills it too.

### 4.8c Words that stay readable, as built (2027-01-01)

- **On another background color** words in the deck's own colors take a near white or near black in the same undo step where the theme's color
  could not be read, and the theme's again where it can (`ops/readableText.ts`, `readably` around the background's changes in
  `actions/slides.ts`). The two are colors that no palette offers (`lib/autoInk.ts`), and their last digits say which theme color they stand
  for: a white that a person chose is never taken for one, and nothing new is stored.
- **A new object** (text, WordArt, a shape, a line, a layout's placeholder) takes its color from what the design has where it is put, or in the
  middle of the slide before it is (`insertGround`, `colouredHere`): a light panel that a layout draws over a dark background counts, what someone put on the slide does not. New words
  have the theme's body color; where that could not be read, the theme's own dark or light text color that can; else the near white or near
  black (`newInk`). Words in such a theme text color are turned by a later background only where they could not be read on it.
- **Never touched**: a color someone chose, words of an imported slide, with a box of their own, or on a shape or picture.
- **Behind a picture, a video or a countdown** no color is guessed. Where the words are hard to read on what lies under them (the samples of the
  "Hard to read" hint) a message offers "Make it readable": dark or light where one of them reads on nearly all of it, else light with the
  outline and shadow. They go again with the picture.
- **A new background on "Every slide"** takes the words of the layouts and slides it reaches along (`followLayouts`, `painted`).
- Booth shares it, for slides in the deck's colors; songs are left alone.

### 4.8d Colors linked to the theme, as built (2027-01-02)

- **A color may name the theme color it is** (`Rgba.theme`: title, body, background, or a PowerPoint name such as `dk1` or `accent2`). Its value
  stays beside it and is all that is drawn, so screens, exports and older builds need to know nothing; one that does not know the name drops
  it. Nothing is rewritten in decks that are there: what has no link behaves as before.
- **What is linked**: new words and placeholders (to the body color, also where another stands in for it, §4.8c), new shapes and lines, and what is
  painted from the "Theme" row of the color picker. Any other color someone picks is its own; so are recent colors and the deck's.
- **Another theme** ("Use on every slide", `ops/themeLinks.ts` `followTheme`) gives each the new theme's color of that name, as see-through as it was:
  words and runs, fills, lines, gradients, tables, on slides and layouts. A ready-made theme has no light and dark colors of its own: its
  background and words are those. A look with colors of someone's own has no accents: linked accents then stay as they are.
- **What could be read stays readable**: words, lines and shapes that stood out and no longer would on what lies under them take another color of the
  theme that does, and keep their link. Words over a picture stay as they are. Words in a color of their own change only where a shape or
  background under them took a color that hides them.
- **Not linked yet**: colors of an imported file that were its theme's. Charts have rules of their own (`chartsInTheme`).

### 4.9 What is left, and in which order (2026-12-29)

**To build:**

1. **The speaker drives** (W10, J5). Still the largest, and still after rooms have carried a real Sunday. Nearer than it was, since the band's
   page ([design/44](44-the-bands-page.md)) has built parts of it:
   - a device that comes in with a code for one plan (`band_codes`), and a stream beside the screens' socket (`/band/live`);
   - a word that a device says and whoever runs the service makes part of it, with the hub or without (design/44 §4). That is "the booth
     computer decides". A band's guest may say nothing to everybody, so a speaker needs a code of a kind of its own;
   - the speaker's timer: an item's stage timer ([design/16](16-stage-display.md)) is what the presenter view should show.
   - What stays: iPads listen and do not command (ADR 0038, point 5). This changes that for one item, and needs its decision record.

**Being built elsewhere:** present on a TV with Google Cast from Decks (a draft pull request, off by default, not yet tried as a feature on a
real Chromecast). It is not part of the phases here.

**Smaller, when someone misses it:** clips and layouts of a guest's deck come along when it is accepted (its pictures do since 2026-12-29);
editable slides in the PowerPoint export; separate pictures of the slides (J12); names for versions (J11).

**By hand, and not by code.** Much was built in December that no real room has tried. These come before more of the same:

- the band's page on the band's own iPads: every ⚑ of [prd/16](../prd/16-charts.md#what-the-ipads-may-change), and three real songs imported and
  compared by eye (design/45), before the band moves its songs;
- a kept deck on a trip with a projector ([design/43](43-decks-without-the-internet.md)), and design/42 §7 on the laptop that goes along;
- the gates of phases A, B and E. Phase B's asks for a look at guests' access by somebody else; ours was on 2026-12-28 (design/34 §6).

**Done since the last list:** shows without the internet (W8), "Download the original file" (W9), a guest's pictures, Practice (W9).

## 5. What changes for Booth

- Phase A: the editor shows who holds a slide in Decks and does not let two people edit it. The live view, the
  outputs and the keys do not change.
- Phase C: an optional blank in the live state, with no key in Booth by default.
- Phase D: "Speaker drives" on an item, and going live again without clearing the screens.
- A shared editor means an editor change ships to both apps. Booth's editor e2e suite stays the gate for each.

## 6. Open questions

Each has a default the plan assumes. None blocks A1.

1. **Names.** _Default: Decks and Booth as working names; Booth keeps calling itself ordo on screen._
2. **When the Decks PIN comes.** _Default: phase C. Until then only people who may have the edit PIN use Decks._
3. **Announcement loops in Decks?** _Default: listed and presentable._ Since design/37 there are none: a loop is in a plan,
   and any deck can be presented with Repeat.
4. **What End show leaves.** _Default: the audience window closes._
5. **Update show: a button, or on every save?** _Default: a button._
6. **Reveal on import: always, or asked?** _Default: always, with "Show all lines at once" per slide._
7. **Presenting from an iPad.** _Default: edit and rehearse only._
8. **Bible translations.** ESV first, then NLT, NIrV and NIV (owner, 2026-12-24), through two services (W12). Text in
   a slide is a quotation.
9. **Shared slides.** Should the welcome, rules and gospel slides be kept in one place, so a change shows in every
   deck? _Default: no; "Slide from another deck" first._
10. **Highlighting a verse step by step** without copying the slide? _Default: with the reveal steps of W9._
11. **A countdown on a slide**, in place of the web page the decks link to? Built: [design/38](38-drawn-countdowns.md), Insert > Countdown.
12. **When songs come (W14)**, before phase C or after it? _Default: before; it needs nothing of C._
13. **Credits of a song**: small on its first slide, or a title slide? _Default: small on its first slide._

## 7. Risks

| Risk                                                                            | What limits it                                                                                                                                                                                                           |
| ------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| An editor change for speakers breaks Booth                                      | The app context defaults to today; both suites run on every pull request                                                                                                                                                 |
| A show closes or follows a venue output                                         | Show windows have no output id or token; a two-browser e2e                                                                                                                                                               |
| Decks and its audience window share a process and drop frames                   | Measured in W5; a hostname of its own is the way out                                                                                                                                                                     |
| Saving by itself loads the hub, or floods the history                           | One slide a save, two seconds apart; revisions folded                                                                                                                                                                    |
| Anyone can edit or delete anyone's deck                                         | With accounts, only whom the owner lets edit, and only the owner deletes (design/34). With PINs only it is accepted (§1.1, 6): revisions restore an edit; **Remove…** asks: Archive (restored from "Archived") or Delete |
| Presenting from Decks on the booth computer during a service covers the outputs | Decks on that PC warns when a service is live; the handover is the way there                                                                                                                                             |
| The plan grows into being PowerPoint                                            | prd/11 "Out of scope"                                                                                                                                                                                                    |

## 8. Documents to change with each phase (design/24)

| Phase | Documents                                                                                                                                                                        |
| ----- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| A     | Decision records (two apps, shows on the presenting PC, tokenless audience windows; saves by slide and slide locks); design/10, 11, 12, 13, 14, 15, 22 and 24; prd/03, 04 and 05 |
| B     | A record for deck links; prd/05 and 09; design/20 and 21                                                                                                                         |
| C     | A record amending ADR 0010; prd/09; design/12, 17, 19, 21 and 27 §9                                                                                                              |
| D     | Records amending ADR 0007 and 0015, and for the handover; prd/01 (non-goals) and 02; design/12, 13 and 28 §11                                                                    |
| E     | A record for songs copied into decks; design/11, 14 and 15                                                                                                                       |
