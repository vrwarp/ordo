# Design 31: Present mode, a deck presented by its author (plan)

Packages and apps involved:

- `packages/live-state`: a start slide and a carry-over on `goLive`, a blank that restores, timed decks.
- `packages/domain`: the show key set, layouts, cue expansion for timings and reveal steps.
- `packages/surfaces`: the clicker's keys, a number typed before Enter.
- `apps/operator`: Present and End show, the presenter layout, Rehearse, Update show, print and export.
- `apps/output`: keys and clicks passed to the operator, windows that are not fullscreen.
- `apps/stage`: slide pictures and Next and Previous on the Lectern (phase C).
- `apps/hub`: saves beside a running service, imports during one, deck links, deck packages (phases C to E); Present for
  sessions without the operate PIN (phase B).

Status: proposed (2026-12-24). A plan, with nothing built. The journeys it serves, J1 to J13, are in
[prd/11](../prd/11-presenting-decks.md). Code is named as it stands in 0.16.0.

## 1. The idea

**A show is a service with one item, run by the computer that presents it.** Present mode is not a second
engine and not a build flag. It is four additions around the engine ordo has, and ways in and out for
decks:

| Addition      | What it is                                                                       | Journeys  |
| ------------- | -------------------------------------------------------------------------------- | --------- |
| A start       | Present: one action from a deck to its slide on the screens                      | J1, J4    |
| A view        | The presenter layout of the Live view: this slide, next, notes, time             | J2, J10   |
| A key set     | What a clicker sends, and keys that work from any ordo window                    | J3, J4    |
| Looser change | Update show: a deck edited beside a running show, taken over without a gap       | J5, J7    |
| In and out    | Layouts, builds and timings on the way in; print, files and links on the way out | J8 to J13 |

Everything a show puts on a screen still goes through the shared reducer, arm and GO, the service cache
and the fallback bus, so the measured properties of [prd/01](../prd/01-overview.md) (goals 1 to 3) carry
over, and a booth that never presses Present sees no change.

### 1.1 What is already there

More of this exists than the journeys' "Today" lines suggest. The plan leans on these:

| Already built                                                                               | Where                                                               | Used by |
| ------------------------------------------------------------------------------------------- | ------------------------------------------------------------------- | ------- |
| A service the PC runs by itself and **holds**: the hub is not asked and is not followed     | design/17 "Going live without the hub"; `liveCore.ts` `goLiveLocal` | W1, W5  |
| Go live prepared beside the running service, applied in one step                            | design/17, design/29 M8; `POST /live/prepare`                       | W5      |
| Files and fonts addressed by content, so going live again costs only what changed           | ADR 0007                                                            | W5, W6  |
| Skip an item, hide slides, fix words, reorder sections while live                           | ADR 0015                                                            | W5      |
| Editable PowerPoint import: notes, sections, hidden slides, fades, video and sound in place | design/27                                                           | J9      |
| "Split reveal into slides": progressive slides that share object ids                        | design/27 §9; `views/editor/ops/song.ts` `splitReveal`              | W9      |
| Speaker notes dock, Presenter Notes Studio, notes on the stage, the Pulpit Lectern          | design/15, design/16                                                | W2, W8  |
| Any slide drawn under any look at 1280 px by the thumbnail worker (the Stage lens)          | design/15 "Canvas-first layout"                                     | W2, W7  |
| 1920 and 3840 px pictures of a slide from the renderer's own `bakeSlide`                    | design/15 "The bake service"                                        | W11     |
| Outputs as floating windows on one screen ("Windowed Preview Mode")                         | `lib/screens.ts` `simulatedWindowFeatures`                          | W4      |
| Actions without a default key: `goToSlideItem`, `firstSlide`, `lastSlide`                   | `packages/live-state/src/actions.ts`                                | W3      |
| A three-way merge of two people's edits, by slide and by box                                | `views/editor/merge.ts`                                             | W10     |
| Sessions capped below full, checked on every route                                          | design/28 §3.2; `apps/hub/src/caps.ts`                              | W10     |
| A download of everything a playlist needs, for use without the hub                          | design/17 "Going live without the hub"; `OfflineControl.tsx`        | W12     |
| A PowerPoint writer in the dev dependencies (`pptxgenjs`, for fixtures)                     | `package.json`                                                      | W11     |

### 1.2 The rules that stand in the way

| Rule today                                                  | Where it is written                                         | Blocks   | Change                                                   |
| ----------------------------------------------------------- | ----------------------------------------------------------- | -------- | -------------------------------------------------------- |
| A deck reaches a screen only through a playlist and Go live | prd/02; `lib/startService.ts`                               | J1       | Present starts a show on this PC (W1)                    |
| A local service starts only when the hub is unreachable     | `LiveCore.goLiveLocal` (`lib/liveCore.ts`)                  | J1, J5   | A show is local on purpose (W1)                          |
| `goLive` starts from an empty state                         | The reducer's `goLive` (`packages/live-state/src/index.ts`) | J1, J5   | A start slide; a carry-over (W1, W5)                     |
| Page Down is Next item, F5 is Logo, Escape clears           | `DEFAULT_KEYMAP` (`packages/domain/src/defaults.ts`)        | J3       | A show key set (W3)                                      |
| No blank that puts everything back                          | `live-state` `clear('all')`, `setBlankText`                 | J3       | Blank to black, held (W3)                                |
| An output takes every key and ignores it                    | prd/04; the `keydown` listener of `apps/output/src/main.ts` | J3, J4   | It passes a short list to its opener (W3)                |
| Launch opens every enabled output, fullscreen               | `lib/screens.ts` `planLaunch`, `windowFeatures`             | J4       | A show's launch: what this computer has screens for (W4) |
| A deck in the live playlist cannot be saved (423)           | ADR 0007; `assertPresentationUnlocked` (hub `routes.ts`)    | J5, J7   | Record 3: saves beside a running service (W5)            |
| The live playlist is closed to new items, media and fonts   | ADR 0015                                                    | J5, J7   | Go live again with a carry-over (W5)                     |
| Imports are refused while a playlist is live                | `assertNotLive` (`apps/hub/src/routes.ts`)                  | J7       | Allowed from a device that runs no screens (W6)          |
| Only the venue PC controls a service                        | prd/01 non-goals; design/28 §11                             | J6       | Record 4: one item handed to the speaker (W8)            |
| One live state per hub, and no other way to run a deck      | design/11 "Live state"                                      | J10      | Rehearse on a reducer in the page (W7)                   |
| Builds are drawn final; timings count only in a loop        | design/27 §9; `expandCues` (`packages/domain/src/cues.ts`)  | J9       | Reveal on import; timed decks (W9)                       |
| A theme is a lyric theme                                    | `Theme` (`packages/domain/src/schemas.ts`)                  | J8       | Layouts and a deck look as editor operations (W9)        |
| Saving is a button; no presence, comments or deck links     | design/15; ADR 0010                                         | J11      | W10                                                      |
| No export                                                   | prd/05                                                      | J12, J13 | W11                                                      |
| Only the operate PIN can put a deck on a screen             | prd/09; design/15 "The edit profile"                        | J13      | Present without live control (W12)                       |

## 2. Decision 1: whose show is it?

Present can start a show in two ways. This is the first decision, because the rest of the plan follows from
it.

|                                             | On this PC (a held local service)                        | On the hub (a playlist made for the deck, then Go live) |
| ------------------------------------------- | -------------------------------------------------------- | ------------------------------------------------------- |
| The deck while it is shown                  | Stays editable: the hub was never asked                  | Locked (423) until End, unless record 3 lands first     |
| Two rooms presenting at once                | Yes: each PC holds its own show                          | No: a hub has one live state                            |
| Update show (J5)                            | Resolve again on the PC, apply with the carry-over       | The same, through the hub, and record 3                 |
| The hub or the WAN drops                    | Nothing to hand over: the PC already has the show        | The fallback bus takes over, as today                   |
| A stage screen or lectern on another device | Cannot follow: it has no opener (design/17)              | Follows                                                 |
| "Live now" on iPads and phones              | Not shown                                                | Shown                                                   |
| Skips and hotfixes kept after the show      | No (they were the PC's)                                  | Yes (ADR 0015 writes them back)                         |
| Code today                                  | `goLiveLocal` hands over to the hub when it is connected | Works                                                   |

**Decided (owner, 2026-12-24): a show belongs to the PC that presents it.** It is the mental model of
PowerPoint ("the show runs on my computer"), it leaves the hub's one live slot to the venue's service, and it
reaches J5 without touching ADR 0007. The words then stay apart: **Go live** runs the venue's service on the hub,
**Present** runs a show on this computer. A deck that must be on a lectern across the room, or that belongs
to a service, goes into the service (J6, J7).

Two things to prove before building on it (one session, phase A's first task):

1. A held local service started while the hub is connected: the operator keeps its hub socket for the
   library, files and program views, and the windows ignore the hub's live state (the hold exists for a hub
   that returns mid-service; here the hub never left).
2. What a show's windows need from the hub. Today an output authenticates with its own token and reads its
   configuration from the hub (`GET /output/config`, `loadConfig` in `apps/output/src/link-core.ts`). On the
   venue PC that is unchanged. For a room laptop (W12's "present" capability) the window should take its
   look and its files from the operator over the port, as it takes files in degraded mode (`fallback.file`),
   so that it needs no token.

### 2.1 Decision records this plan needs

Numbers are given when each is written (design/24: a deviation from a design document comes with its ADR).

| #   | Record                                 | Says                                                                                                            | Changes                         | Phase |
| --- | -------------------------------------- | --------------------------------------------------------------------------------------------------------------- | ------------------------------- | ----- |
| 1   | A show runs on the PC that presents it | Present starts a held local service with the hub connected; an output passes a short list of keys to its opener | design/17, prd/04               | A     |
| 2   | Go live again keeps what is on screen  | `goLive` with a carry-over; the slide on screen never changes by itself                                         | design/11 "Live state"          | B     |
| 3   | Saves beside a running service         | An operate session may save a deck or playlist the live service uses; imports from devices that run no screens  | ADR 0007, ADR 0015              | C     |
| 4   | One item handed to the speaker         | Scoped, short-lived requests from a second device, decided by the venue PC                                      | prd/01 non-goals, design/28 §11 | C     |
| 5   | A link to one deck                     | Capped, scoped, revocable tokens beside the two PINs                                                            | ADR 0010                        | D     |

## 3. Workstreams

Each names what changes, where, and what proves it. Sizes are Claude Code sessions, as in
[milestones.md](../milestones.md).

### W1. Present: a show from one deck (J1)

- **Start.** `presentDeck(presentationId, slideId?)` beside `startService` (`lib/startService.ts`): saves
  the deck's unsaved draft, builds a playlist value with that one item in memory (nothing is stored on the
  hub) and starts a held local service from it. `LiveCore.goLiveLocal` (`lib/liveCore.ts`) gets a `show`
  option that skips "the socket came back: the hub resolves it", and `resolveLocal` (`core/engine.ts`) takes
  a playlist value as well as an id.
- **From this slide.** The `goLive` event carries an optional `start: { slideId }`. The reducer arms that
  slide's cue instead of the first one (`packages/live-state/src/index.ts`), and the core sends the GO once
  the state is applied. A GO to a slide that is not armed yet already holds until it is (prd/02 "Arming").
- **Screens.** Present is a click, so it may open windows. With none open it runs the show's launch (W4);
  with the venue's windows open it uses them.
- **When the hub's service is live.** An operate session mirrors it, so Present is replaced by "Add to the
  running service…" (W6) and never replaces a service. A second room that presents during a service waits
  for W12's present capability.
- **End show.** One confirmation; the screens clear to black or to the logo (`settings.general`, a new
  key); the editor opens on the slide shown last.
- **Where.** `Present ▾` in the editor's top bar (From the start F5, From this slide Shift+F5, In a window,
  Rehearse), on a library row and in its menu, and on the Previews page. In the editor the keys belong to
  `editorKeys.ts`; on the Live page F5 stays the booth's.
- **Readiness.** The checks behind `PlaylistReadinessStrip` run on the one item and show as a line in the
  menu ("1 video is still being converted: its slide shows its poster").
- **Tests.** Reducer tests for the start slide; `apps/operator/test/liveCore.test.ts` for a show with the
  hub connected; `e2e/present.spec.ts`: Present from slide 3, slide 3 is on the output; edit the deck while
  the show is up (no 423); End show.
- **Size.** 3 sessions, the first of them the proof of §2.

### W2. The presenter layout (J2)

- A layout of `#/live`, not a new route (design/30 §2 rule 1). `LiveView` shows it for a show and offers
  `Console | Presenter` in the top bar for a service too; the choice is kept per device.
- **Regions.** The slide on screen, drawn by the thumbnail worker at up to 1280 px as the Stage lens draws
  it, with the output's own 320x180 picture beside it as proof of what the room sees; the next slide, or
  "next: line 3 of 5" inside a reveal (W9); the notes, with the formatting of `LiveSpeakerNotesCard` and a
  size control; the clock, the time since Present (the elapsed timer that `timerStart` already runs) and
  "12 / 40"; a strip of the deck's `SlideThumb`s (click is GO, hidden slides dimmed); Previous, Next,
  Black, the media transport when the slide has a clip, End show.
- The top bar's health, cache and red states stay as they are (design/15 "Error budgets").
- **Tests.** Component tests; an e2e that steps with Space and reads the notes and the count; the style
  test's 34 px floor for the live-fire controls (design/30 §3.2).
- **Size.** 2 sessions.

### W3. A clicker, and keys from any window (J3)

- **A show key set.** `settings.showKeymap`, read by the keyboard driver while the presenter layout is
  showing; the booth's `settings.keymap` is untouched. Defaults: Page Down, Right, Down, Space, Enter and N
  are Next; Page Up, Left, Up, Backspace and P are Previous; `B` and a full stop are Black; Home and End
  are `firstSlide` and `lastSlide`; F5, Shift+F5 and Escape do nothing during a show, so a remote's start
  button is harmless.
- **A number, then Enter.** In the show key set the driver (`packages/surfaces/src/keyboard.ts`) keeps typed
  digits for 1.5 s and Enter dispatches `goToSlideItem` with them.
- **Black that comes back.** A new action `toggleBlack`. `setBlankText` already clears the slide layer and
  restores the slide with its media; the new hold also covers the background, media and props layers while
  it is on, and stops nothing that plays. It needs a field in the live state, so it is a release of every
  window (`APP_VERSION`), and both compositors and the stage draw it.
- **Keys from an output window.** The output sends an allow-listed key (the show key set's actions, no
  others) to its opener over the port it already has (ADR 0003), and the operator's host dispatches it as
  a keyboard action. Off for a service by default (prd/04: outputs ignore the keyboard), on for a show.
- **Docs.** prd/02 (keys), prd/04 (output window behaviour), prd/07, design/19, the printed checklist.
- **Tests.** `packages/surfaces` unit and fuzz tests; an e2e that presses Page Down in the output window.
- **Size.** 3 sessions.

### W4. One screen, windows and calls (J4)

- **A show's launch.** `planLaunch` gets a show plan: where the hub's outputs match this computer's
  screens, launch as today; otherwise open **one** audience window with the Main look, fullscreen on a
  second screen if there is one, else according to the choice made in the Present menu.
- **Present in a window.** An ordinary resizable 16:9 window, or a tab so that a call can share it with
  its sound (the audio engine runs in the output window, ADR 0008). It reuses `simulatedWindowFeatures`;
  the device-wide "Windowed Preview Mode" switch in Setup becomes this per-show choice. A window opened
  this way does not ask for fullscreen and does not take a click or a key as a reason to enter it
  (`apps/output/src/main.ts`).
- **Present on this screen.** Fullscreen on the only screen. The window passes keys (W3) and takes a
  click as Next; moving the mouse shows a bar that fades: previous, next, the slide list, notes in a
  window, end. Escape leaves fullscreen and shows "Back to the show / End show".
- **Tests.** An e2e project with one screen: one window opens; keys in it advance; a windowed output never
  goes fullscreen.
- **Size.** 2 sessions.

### W5. Update show: change it while it is up (J5)

Two steps. The first leaves ADR 0007 alone, because a show (W1) never locked anything.

**W5a. A show on this PC.**

- The deck stays editable while it is shown. The editor's banner says what is on screen ("On screen now:
  slide 7. Changes are used after Update show."), and the presenter layout shows "Deck changed: Update
  (3 slides)".
- Update resolves the playlist again on the PC and applies `goLive { resolved, keep: true }`. With `keep`
  the reducer builds the new state from the old one instead of from `initialState()`: layers, props,
  timers, messages and sound stay; `live`, `armed` and the cue indices inside the layers are mapped onto the
  new cues by item, slide and occurrence, as `item.arrange` already re-expands and remaps (ADR 0015).
- **The slide on screen.** If it changed, the screens keep the picture they have until the next GO, and
  the presenter layout offers "Show the new version of this slide". If it was deleted, it stays up and
  Next goes to the slide that now follows its place.
- New pictures and clips fill the caches as after any goLive; a GO to a slide whose files are still on the
  way holds, as today. A heavy slide edited during a show has no picture (the bake never runs during a
  service, design/15) and is drawn live, which is the existing fallback (ADR 0017).
- **Tests.** Property tests of the carry-over against `checkInvariants`; a core restart between the save
  and the update; an e2e that adds a slide and fixes a word during a show, presses Update, and samples the
  output's pixels throughout (the helpers of `e2e/png.ts`): the clear colour is never seen.
- **Size.** 3 sessions.

**W5b. A service on the hub (record 3, amending ADR 0007 and ADR 0015).**

- The hub accepts a save of a deck or playlist that the live service uses, from an operate session. The
  running service keeps its frozen copy. Edit sessions and phones stay locked (ADR 0015's single writer).
- ADR 0015's write-backs (a hotfix, hidden slides, a section order) are applied to the newest revision as
  operations, not as a copy of the live state, so they do not undo an edit made beside them.
- Update is Go live again with `keep`, prepared beside the running service (`POST /live/prepare`, built).
  The hub's lock set (`LiveService.locks`) follows the new copy.
- **Risk.** The largest of the plan: the reducer, the hub's journal, adoption after an outage (`adopt`),
  and the chaos specs all meet here. Its gate is a rehearsal (§4).
- **Size.** 4 sessions and the record.

### W6. A deck that arrives late (J7)

- **Import during a service.** `assertNotLive` becomes a rule on who asks: an import whose deck was parsed
  in the browser (`clientScene`, design/15 "PowerPoint imports") by a device that runs no screens is
  accepted; its heavy follow-ups (LibreOffice, clips that need a transcode) wait for End service under the
  pacing that exists (`apps/hub/src/pacing.ts`, `Job.waiting`). A clip that only needs a remux (ADR 0016)
  is light and runs. The venue PC itself still does not parse during a service.
- **Into the running service.** With W5b the booth adds the item to the live playlist and presses Update.
  The live rundown gets "+ Add item" while live, and a toast when a deck arrives ("New deck from the
  lectern laptop: add after this item").
- **Fonts.** A face the deck names and the hub lacks is drawn with its fallback and said in the item's
  readiness line; matching or downloading fonts stays closed during a service (prd/05).
- **Tests.** A soak with an import in the middle (`tools/soak`); an e2e that imports during a service and
  goes to the new deck without a clear frame.
- **Size.** 3 sessions, after W5b.

### W7. Rehearse (J10)

- A rehearsal is not a service and not a show. `#/rehearse/<presentation>` runs `@ordo/live-state` in the
  page on a playlist resolved from the device's own copy of the library, and feeds the presenter layout
  (W2); the slides are drawn by the thumbnail worker. No core authority, no window, nothing sent to the
  hub, so it is open to the edit profile and to an iPad (`lib/route.ts` `allowedForRole`). A clip shows its
  poster.
- **Timings.** The time on each slide is kept; the end shows the total and the slowest slides, and "Keep
  as slide timings" writes `Slide.durationMs` (W9).
- **Size.** 2 sessions, after W2.

### W8. The speaker's part of a service (J6; record 4)

Reverses a "Not now" of design/28 §11, along the lines that section sets out.

- **The grant.** The booth marks an item "Speaker drives". The operator shows a short code; the Lectern
  (`/stage?view=lectern`, on the stage output's link) enters it. The grant is in the live state, names one
  item and ends when the live cue leaves it or the booth takes it back (one key, and a chip in the top
  bar while it holds).
- **Requests, not commands.** The Lectern sends "go to cue N, expecting M to be live" with a short expiry.
  The hub relays it to the venue PC's core, which decides it as it decides a Stream Deck press. A request
  outside the item, late, or with the wrong expectation is dropped. The booth's keys always win.
- **Pictures on the Lectern.** The stage app draws words only (design/16). For a granted item the venue PC
  uploads the thumbnails it has already drawn for the slide grid, and the Lectern shows the current and
  the next one beside the notes.
- **Gate.** A rehearsal with output telemetry and with a booth volunteer pressing keys against the
  speaker's.
- **Size.** 5 sessions and the record.

### W9. A deck that behaves: builds, timings, layouts (J8, J9)

- **Reveal on import.** The open round "B4-c1" of design/27 §9: paragraph builds (`p:bldP`) become
  progressive slides at import. Each step records the deck slide it came from and its step number in
  `Slide.pptx`, so a re-import keeps the steps together instead of doubling them.
- **Steps that stay together.** The editor treats slides that share their object ids as one slide with
  steps: one tile with "1/4" in the slide list and the strip, and an edit of the words rebuilds the
  steps. A text box gets "Reveal one line per click" as a switch.
- **Timed decks.** A deck gets "Use slide timings" (`Presentation.meta`): `expandCues` then sets
  `autoAdvanceMs` for a `slides` deck too, and auto-advance stops on the last slide instead of wrapping
  (`packages/domain/src/cues.ts`, the reducer's `autoAdvance`). A loop keeps its own rules for the Stage
  and the Bottom-Third Stream (prd/04).
- **Layouts.** "New slide ▾" offers Title, Title and points, Section, Quote or scripture, Picture with
  caption, Two columns and Blank. A layout is a pure function that returns ordinary objects
  (`views/editor/ops/layouts.ts`, new), each marked as a placeholder in `origin` as an imported box is, so
  "Apply to similar boxes…" works on a deck made in ordo. No schema change.
- **A deck look.** "Deck look…" sets the title and body fonts, the colours and the background, and
  rewrites every placeholder box through the same operation, as one undo step.
- **New deck.** "New slides" opens a small gallery of starting decks shipped as JSON and read through the
  importers' sanitize path.
- **Size.** 6 sessions.

### W10. Working together (J11)

- **Saving by itself.** A deck's draft is saved two seconds after the last change, through an outbox like
  the playlists' (`state/playlistOutbox.ts`). The hub folds one device's automatic saves within ten
  minutes into one revision, so History stays readable and the revision store does not grow with every
  pause in typing; the Save button becomes "Name this version".
- **Meeting every few seconds.** When a `library.delta` brings someone else's save of the open deck, the
  editor merges it into the draft at once with the merge it already runs on a 409. The conflict dialog
  stays for the same box changed twice.
- **Who is here.** A message on the library process's socket, coalesced per presentation: names per
  device, asked once ("Maria's iPad"). Not on the live process.
- **Comments.** A table beside the presentation (not in its JSON, not in its revisions): slide, optional
  object, text, by, when, resolved. A Comments tab in the drawer, a count on the slide tile. A light
  session (a phone) may comment.
- **A link to one deck (record 5, amending ADR 0010).** A long random token gives a capped session scoped to
  that presentation: view, or view and comment. It can be revoked and it expires. This is a new way into
  a public hub and gets the security review of design/21.
- **Size.** 7 sessions and the record.

### W11. Out of ordo: paper, files, packages (J12, J13)

- **The original file.** A deck imported from PowerPoint or PDF offers "Download the original", with the
  count of slides edited since the import (`Slide.pptx.digest`).
- **Print and PDF.** `#/print/<presentation>` lays the deck out for the browser's own print dialog, which
  saves a PDF: full-page slides, slides with notes, or three or six to a page. Slides are pictures from
  the bake worker; notes are real text. No new dependency.
- **Pictures.** A zip of one PNG per slide at 1920 px.
- **PowerPoint.** First a deck of full-slide pictures with notes, hidden flags and sections: exact, not
  editable. Then text boxes and pictures as native objects for the slides that are only that. The writer
  is new (`packages/pptx-write`), or `pptxgenjs` promoted from the dev dependencies.
- **A deck package.** `.ordo`: one zip of the presentation, its media, fonts, slide files and geometry
  files by hash. `GET /presentations/:id/package` writes it; the import reads it as untrusted input, like
  any deck. It carries a deck between hubs.
- **Docs.** prd/05 ("Export to PPTX is not in scope" goes), design/20.
- **Size.** 2 sessions for the original and print; 5 for the rest.

### W12. The church's hub, wherever the deck is presented (J13)

The hub already answers on a public address (prd/09), so a room or a living room needs no hub of its own.

- **Present without live control.** A show only reads the library and its files, so it does not need the
  operate PIN, which also drives the venue's service. An edit session on a desktop browser that can open
  windows may Present. Today the edit role gets the edit profile, which opens no windows and runs no
  service (design/15), so that profile gains the show and nothing else: the hub keeps refusing its live
  commands. The windows are fed over the port (§2, item 2) and need no output token.
- **While a service runs at the church.** An edit session does not mirror the hub's live state, so its show
  and the service do not meet. A deck the service uses can be presented; it cannot be edited until End
  service (W5b).
- **Before leaving.** "Download for offline use" for one deck: the playlist editor's download (design/17)
  pointed at a show's one-item playlist, and offered to these sessions too.
- **What the edit PIN still opens.** It cannot touch the screens at the church, but it can change every song
  and playlist. A group leader who should only present needs a narrower sign-in (§5, question 14).
- **Tests.** An e2e with two browsers: a service on the hub, a show from an edit session; the venue's
  outputs and `live.seq` do not change. The show continues with the network off.
- **Size.** 4 sessions.

A hub inside the desktop shell, for people with no venue, was considered and dropped (§5, question 11).

## 4. Phases

Each phase ends with something a person can do that they could not before. Order within a phase is a
dependency order.

| Phase | Outcome                               | Workstreams                                  | Sessions | Gate                                                                                                                                                                                 |
| ----- | ------------------------------------- | -------------------------------------------- | -------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| A     | A speaker runs their own deck         | W1, W2, W3, W4                               | about 10 | A speaker alone: laptop, projector, clicker, an imported deck with a video; a 60-minute soak of a show                                                                               |
| B     | The deck is theirs, wherever they are | W12, then W5a, W7, W9, W11 (original, print) | about 17 | A group leader away from the church presents a deck from its hub while a service runs there; an edit during a show with no clear frame; a rehearsal on an iPad during a live service |
| C     | Inside a service                      | W5b, W6, W8                                  | about 12 | A rehearsal service: a late deck, an update, a hand-over; zero missed frames                                                                                                         |
| D     | Together                              | W10                                          | about 7  | Two editors for an evening; an external scan of a deck link                                                                                                                          |
| E     | Decks that travel                     | W11 (files, package)                         | about 5  | A deck from one hub presented at a venue whose hub never saw it                                                                                                                      |

Phase A starts with record 1 and leaves ADR 0007, 0010 and 0015 as they are. What it adds to stored or
sent data is small: the settings' show key set, a `start` on the `goLive` event and the live state's blank
hold. Phases B, C and D each start with their record (§2.1).

**Phase A, task by task.**

| #   | Task                                                                                    | Implements |
| --- | --------------------------------------------------------------------------------------- | ---------- |
| A1  | Proof: a held local service with the hub connected, on the venue PC and with one window | §2         |
| A2  | `presentDeck`, the start slide on `goLive`, End show                                    | W1         |
| A3  | Present in the editor, the library and Previews; readiness line; `e2e/present.spec.ts`  | W1         |
| A4  | The presenter layout: slide, next, notes, time, count                                   | W2         |
| A5  | The slide strip, the media transport, Console and Presenter switch                      | W2         |
| A6  | The show key set, a number then Enter, Settings page                                    | W3         |
| A7  | `toggleBlack`: reducer, outputs, stage, Stream Deck key                                 | W3         |
| A8  | Keys and clicks from an output window                                                   | W3, W4     |
| A9  | A show's launch; Present in a window; Present on this screen                            | W4         |
| A10 | Rehearsal, soak, the half-page speaker card, prd/02, prd/04, prd/07 and the checklist   | all        |

## 5. Decisions for the owner

Each open one has a default the plan assumes; the owner's answers are marked.

1. **Whose show is it?** The PC's (a held local service) or the hub's. **Decided 2026-12-24: the
   presenting PC's (§2).**
2. **The words.** "Present" and "End show" for a deck, "Go live" and "End service" for a playlist.
   _Default: those._
3. **Where the clicker's keys apply.** Only in the presenter layout, or as a venue-wide choice for the
   booth as well. _Default: only in the presenter layout._
4. **Keys from an output window during a service.** _Default: off; on for a show._
5. **Update: a button, or by itself on every save?** _Default: a button, and the slide on screen never
   changes without one._
6. **Who may edit a deck that a running service uses?** _Default: operate sessions only (W5b)._
7. **Imports during a service** from devices that run no screens. _Default: yes, heavy work held._
8. **Handing an item to the speaker's device.** It reverses a "Not now". **Decided 2026-12-24:
   yes.** Assumed still: in phase C, behind a setting, after its rehearsal.
9. **What End show leaves on the screens.** Black, the logo, or the last slide. _Default: black._
10. **Deck links and comments** without accounts: are names per device enough? _Default: yes._
11. **ordo with no venue hub.** Is that a product ordo wants to be? **Decided 2026-12-24: no. The
    church's hub serves everyone, also away from the church (W12); no hub is built into the desktop
    shell.**
12. **PowerPoint export as pictures first.** _Default: yes; native objects later._
13. **Reveal on import.** On by default for every deck, or asked at import? _Default: on, with "Show all
    lines at once" per slide._
14. **A present-only sign-in.** A third PIN that can look and Present but not edit (it amends ADR 0010), or
    the edit PIN for anyone who presents? _Default: the edit PIN first; a third PIN if people outside the
    team present._

## 6. Risks

| Risk                                                                              | What limits it                                                                                     |
| --------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------- |
| Two ways to be on screen confuse a volunteer                                      | Present is not offered while a service runs here; the top bar says "SHOW on this PC", not "ON AIR" |
| A held show hides the hub's service from that PC, and the show from everyone else | By design (design/17 "The hold"); the booth's PC does not Present during a service                 |
| The carry-over breaks a reducer invariant, or adoption after an outage            | Property tests against `checkInvariants`; the chaos specs run with an update in the middle         |
| The clicker's keys undo booth habits                                              | A separate key set, read only in the presenter layout                                              |
| A late import slows the hub during a service                                      | Parsed on the guest's device; heavy jobs held; a soak with an import                               |
| A deck link is a new door on a public hostname                                    | Capped, scoped, revocable, expiring tokens; rate limits; the review of design/21                   |
| The plan grows into "being PowerPoint"                                            | prd/11 "Out of scope": no motion effects, no other transitions, no ink, no polls                   |
| Automatic saves flood the revisions                                               | Folded per device and ten minutes                                                                  |

## 7. Documents to change with each phase (design/24)

| Phase | Documents                                                                                                                                                                                                        |
| ----- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| A     | Record 1, prd/02 (Present, the presenter layout, keys), prd/04 (output window behaviour), prd/07, design/11 (live state), design/13, design/15, design/17 (a local service on purpose), design/19, the checklist |
| B     | Record 2, prd/09 (who may Present), design/21, design/17 (offline shows), prd/03 (layouts, steps, timed decks), prd/05 (print, the original file), design/27 §9, design/15                                       |
| C     | Records 3 and 4, prd/01 (non-goals), prd/09, design/12, design/16, design/21, design/28 §11                                                                                                                      |
| D     | Record 5, prd/09, design/12, design/21                                                                                                                                                                           |
| E     | prd/05 (export), design/20                                                                                                                                                                                       |
