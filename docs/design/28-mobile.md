# Design 28: ordo on phones

> The live lock in this document is gone: since 0.36.0 a service keeps the versions it began with and everything can be edited meanwhile ([ADR 0034](../adr/0034-pinned-versions.md)).

Packages and apps involved:

- `apps/operator`: a compact layout of the edit profile, phone-first views, drafts and a phone cache.
- `apps/hub`: session caps, two small socket messages, preview renditions, plan revisions, pacing of
  jobs and uploads while live, upload hygiene.
- `packages/domain`: per-service fields on plan items, `updatedBy`, `Plan.serviceTime`,
  `Media.preview`, plan operations, plan readiness.
- `packages/protocol`: the `venue` and `library.poke` messages.
- `e2e`: phone projects in WebKit and Chromium.

Status: **P0 ("A phone is safe to sign in") is built and integrated** (2026-11-14, alongside M9 at the owner's
request, on `p0/integrate` from `d0f49cb`): the hub lane (`p0/hub`, merged in `057a53e`), the code split and
the compact shell (`p0/client`, merged in `24ceacb`), and the integration's wiring after them (the protocol's cap
types in the client, the phone specs against the real hub, refusals watched on every compact route), then
repaired after its review (§16 "Repair round 1"). §16 "P0 as built" says what each part does and where it
departs from this text; §9 says where each exit criterion is
checked. Left of P0: the rehearsal gate (a rehearsal service with real outputs and phones; the Phones switch
stays off until it passes, owner question 11) and the device checks (the keyboard open, VoiceOver and TalkBack,
Safari's Request Desktop Website on a real iPhone). P1 to P3 are proposed. The design was proposed
(2026-11-07) and revised against main `bd9dbcd` (2026-11-13). It was written after three competing proposals, a synthesis and a completeness review of that synthesis against the
code at `8ea4456` (§15 lists what the review changed), then revised against main after the owner's PRs #2 to
#25, the last of them #24's canvas-first editor (§16 lists what the revision changed). File and line
references are to `bd9dbcd` unless they name another commit. Mockups of the key screens are in
[28-mobile/](28-mobile/): static HTML in the operator's colors, rendered with Playwright at 390x844 (iPhone)
and 360x800 (Android), at 2x; 05, 06 and 08 were redrawn for the revision. `00-today-phones.png` and
`00-today-ipad.png` there are screenshots of main's own build (§Today).

**Revised 2026-12-25 (owner): a new order, with Decks.** This design was written for what is now Booth, before
Decks ([design/31](31-decks-app.md)) and accounts ([design/34](34-accounts-and-access.md)). Phone editing now
starts in Decks, Booth's lyrics follow, then plans, and what is for musicians comes last. §17 has the new order,
the Decks part and what it changes here; where an earlier section differs, §17 wins. P1 to P3 stay the names of
the parts designed below, not the order they are built in. Steps 0 to 5 of §17 are built (§17.8, §17.10); none of it
has been tried on a real phone.

The church's tech lead set the scope: **a phone is used outside the service**. What matters is to **view the
library** (songs, presentations, plans, media, with search and slide previews as they will look) and to
make **light changes** (fix a typo or a lyric line, reorder or add a song to a plan, change an arrangement,
hide or duplicate a slide, swap a background or picture from the camera roll, add an announcement slide
from a template, edit a stage note), safely, from home or anywhere, over the public hostname. Live control,
a phone remote, GO or Next on a phone, a confidence or stage view on a phone and an audience lyrics feed
are out of scope (§11). The Live now indicator and the lock of the live plan's presentations stay.

**The rule volunteers can repeat: a phone can look at everything and change a little. It never changes
what is live.**

**Words.** The phone speaks the owner's words, as the booth computer does. **Audience**, **Stage** and
**Bottom-Third Stream** are what a screen is for (the role badges and add buttons of Setup's **Screens**
page, `apps/operator/src/views/settings/OutputsPage.tsx:282-286`, `:601-612`). The **Banner** is the
lower-third layer the volunteer sends during a service (`views/live/LayerBar.tsx:91-97`, F3); phones never
show or send it. **Screens** and **Setup** are booth computer pages a phone never opens. The **Lyric Script** is
the words view of a song (`views/editor/EditorView.tsx:657`; "Script" on the touch toolbar, `:553`). Looks
keep the names the church gives them: a new library has Main, Lobby / overflow, Livestream (key) and Stage
(`packages/domain/src/defaults.ts:81`, `:96`, `:117`, `:128`), and #24's Stage lens names its pills after
them (`EditorView.tsx:978-1004`). So a phone captions a preview by role, then look ("Bottom-Third Stream ·
Livestream (key)"), and repeats the Lyric Script's own tags ("3 lines: too long for the livestream (2 lines)",
`views/editor/SongReflowEditor.tsx:455-468`).

## Today

Measured on main's build (`bd9dbcd`, 2026-11-13) with Playwright: WebKit with the iPhone 13 descriptor at
390x844, Chromium with touch at 360x800 (`?profile=edit`, as §8's Android project), and WebKit with the iPad
Pro 11 descriptor at 834x1194 and 1194x834. Each device signed in with the operate PIN while a service was
live, then opened the Library, the Previews page, a six-slide imported deck and a song. All four have a
coarse pointer, so the editor keeps its docked layout (#24's canvas-first layout is for a fine pointer only).
The numbers replace the measurements of 2026-11-07 (8ea4456), which predate the flex shell and #24.

<img src="28-mobile/00-today-phones.png" width="780" alt="Main's build on phones: the deck editor on an iPhone with a 160x90 slide and a toolbar running off the edge, the Lyric Script with text fields 18 px wide, and the Library on Android panned sideways with the top bar cut off">

<img src="28-mobile/00-today-ipad.png" width="780" alt="Main's build on an iPad: in portrait the docked editor with the Find card covering the toolbar's Arrange, Find and History buttons; in landscape three columns with the 4-screen tray open">

- **The shell.** A phone that signs in gets the edit profile (design/15 "Capability profile"), with the
  iPad's views. `.app` is a flex column that clips (`apps/operator/src/styles.css:329-334`), `.page` is the
  only scroller (`:397-403`), every route sets `app-route-<name>` (`apps/operator/src/App.tsx:162`) and the
  editor's page does not scroll (`styles.css:969-971`). The page therefore no longer grows to the nav's width
  (446 to 759 px on 2026-11-07): it keeps the screen's width and the nav is cut instead. The edit-profile
  nav (`views/Nav.tsx:76-99`) needs 767 px; at 390 and 360 px, Settings, the Live now chip (it starts at
  x 408), the role tag and Sign out are past the right edge, with nothing to scroll. On both iPads it fits.
- **Library.** A coarse pointer up to 1000 px keeps a 180 px folder column (`styles.css:1619-1621`), which
  leaves 210 px for the rows at 390 px. A row's title column is squeezed to nothing beside the kind tag,
  Edit, Archive and Delete (`views/library/PresentationsTab.tsx:288-345`), and the tab row (Presentations,
  Media, Themes, Fonts, Import, `views/library/LibraryView.tsx:7-13`) runs off the edge. The search field is
  focused on open (`PresentationsTab.tsx:241`, at least 240 px wide); in Chromium at 360 px this pans the
  library pane sideways and the folder column slides off the left edge. The document itself never scrolls
  sideways anymore (`scrollX` stays 0). Themes (`#/library/themes`) opens on a phone.
- **The editor on a deck.** Touch keeps the docked layout: `showProps = coarse || drawerOpen`, and
  `canvas-first` is set only for a fine pointer (`EditorView.tsx:523`, `:527`). Up to 1000 px wide the grid
  is `220px 1fr`, with the panel in a 42% row under the stage (`styles.css:1639-1658`). At 390 px the stage
  column is 170 px wide (140 px at 360) and the slide is drawn at the 160x90 minimum (`SlideCanvas.tsx:460-466`;
  at 360 px it is wider than its column), with handles over the whole slide. #24's Stage lens dock takes
  57 px under it and the docked panel 349 px (331 px). The touch toolbar (`EditorView.tsx:530-611`) needs
  699 px: Add, Arrange, Find… and History (and Redo at 360 px) are off-screen, and so is the lens dock's
  "All 4 screens". Reaching an off-screen control (a keyboard's focus, a test's scroll into view) scrolls the
  whole editor sideways, as the top bar did in a 1024 px window (`e2e/editor-fit.spec.ts`).
- **Songs** open on the canvas on a coarse pointer (`EditorView.tsx:549`, `:557`, `:854`), so a phone gets
  the 160x90 slide first. Switched to the Lyric Script, each slide's text field is 18 px wide: the "Screen
  Previews" column ("Live preview across Audience, Stage, and Stream") keeps its width and the script gets
  what is left.
- **Find** is a non-modal card fixed at the top right, 324 px wide (`styles.css:2733-2747`). On every touch
  size it covers the toolbar's Find… and History (x 50-374 at 390 px, 20-344 at 360, 494-818 at 834, 854-1178
  at 1194), so the toolbar cannot close it; its own ✕ and Escape can.
- **History** is #24's visual revision dialog, 760 px wide (`views/editor/RevisionsDialog.tsx:106`), inside
  the dialogs' `min-width: 380px` (`styles.css:418-428`). It fits both iPads; at 360 px it is 380 px wide and
  10 px of each side is cut off. Each selected revision is fetched whole (`:59`) and draws up to 12
  thumbnails at 320 px (`:17`, `:173`).
- **Touch targets.** 23 controls of the docked editor are under 44 px on touch, because #24's class rules come
  after the coarse 44 px rule (`styles.css:1414-1435`) and win: the selected slide card's Duplicate, + Like
  and Visible (22 px, `:2717-2721`), the lens pills (24 px, `:2586-2596`), the panel's Object, Slide and
  Presentation tabs (24 px), the section move and delete buttons (22 px), the align bar (26 px), the paint
  tabs (26 px, `:2419-2430`) and the Lyric Script's arrangement pills (22 px, `:2810-2829`). This is one of
  #24's regressions (`e2e/ipad/touch-targets.spec.ts`); §16 says which track fixes it.
- **iPad.** Portrait (834x1194): a 220 px slide list, a 614 px stage column with the slide at 590x332, the
  57 px lens dock and a 489 px docked panel below. The 4-screen tray is closed in portrait; opening it
  shrinks the canvas pane from 551 to 389 px. Landscape (1194x834): 240, 654 and 300 px columns, the slide
  at 630x354, the tray open by default (162 px, `EditorView.tsx:161`, `:482`). An iPad with a Magic Keyboard
  or a mouse reports a fine pointer with hover (`lib/capabilities.ts:56`, `:79-83`) and so gets the
  desktop's canvas-first editor, whose top bar needs about 1,250 px (`e2e/editor-fit.spec.ts`).
- **The bundle.** The operator's initial chunk is 1,713.5 KB (535.2 KB gzip; 1,713.3 and 535.1 KB at #24's
  merge, `1764e05`), and nothing in the editor is lazy (§7). Measured again on `d0f49cb` before P0: 1,710.9
  kB (537.1 KB gzip); a phone's first load (sign in, the Library, 3 s idle) 778.9 KB gzip with the
  thumbnail worker. After P0's code split: 502.1 KB (159.2 KB gzip), a phone's first load 262.5 KB gzip
  (§7, §16 "P0 as built").
- With the operate PIN a phone gets an operate session. The edit profile never offers live control, but
  the hub accepts `live.event` from any operate socket (`apps/hub/src/ws.ts:416-418` refuses only `edit`)
  and `POST /live/events` from any operate cookie. _Fixed by P0 (hub): a phone signs in with `cap: 'light'`
  and gets an edit session with that cap whatever PIN matched; the cap is checked before the role at every
  route and on the socket (§3.2)._
- "Remember this device" is ticked by default (`apps/operator/src/views/auth/LoginView.tsx:12`; ticked on
  all four devices), so a phone keeps a one-year device cookie and 12-hour sessions
  (`apps/hub/src/routes.ts:360-366`). _Fixed by P0 (hub): a capped sign-in ignores `remember`, clears the
  device cookie and forgets its row; its session lasts an hour, sliding._
- Offline, the app opens the library copy with the last role from `localStorage`, with no PIN and no time
  limit (`apps/operator/src/state/session.ts:23-48`). Sign-out does not clear IndexedDB.
- PRD 01 lists a phone or tablet remote as a non-goal and, with this design, phones for the week as a
  persona (PRD 10).

## What this design does

A church's week on a phone is mostly looking things up: what is in Sunday's plan, which arrangement and
key, what a slide will look like on the big screen, whether the video is ready. The rest is small fixes
that today wait until someone is at a computer: a typo found at rehearsal, a song swapped, the photo from
Saturday's event. Planning Center already owns schedules, charts and rehearsal audio (PRD 01
"Non-goals"); what only ordo can show is the slides as the screens will show them, and what only ordo can
change is its own library.

So the phone gets the library and the plans with true previews, and a short list of light edits, each an
operation the editor already has. It runs in the operator app's edit profile with a layout made for one
thumb, under a session the hub caps so that a lost phone can neither drive a service nor delete anything.
Every change is reversible, conflicts with the booth computer and the iPad are merged or re-applied, and the
design protects the **next** service as well as the current one: a phone edit can make the next Go live
fail just as surely as a live command could break the current one, so readiness is checked and shown.

## Decisions

1. **The phone is for the week.** Library viewing and light edits. Beyond the Live now indicator, which
   names the live plan and how many presentations it locks, nothing on a phone reads or writes live state.
2. **Host: the operator app's edit profile on `op.`**, with a compact layout. No new app, hostname, origin
   or DSM rule. The editor store, operations, three-way merge, locks, revisions, thumbnail worker, look
   previews, IndexedDB library copy, search index and resumable uploads exist and run in WebKit
   (design/15 "iPad editing"). A second editor would be a second save path with its own bugs.
3. **Compact layout = not the full profile, and a small viewport**: `profile !== 'full'` and (width under
   700 CSS px or height under 500). It picks components and CSS only. The booth computer can never get it, however
   small its window, and `profileFor` is unchanged.
4. **Phone-first views over the shared stores**: four tabs (Plans, Library, Media, More), list then detail,
   bottom sheets for every dialog. A detail screen replaces the tab bar with its own action bar, so the
   thumb zone never stacks three bars.
5. **No canvas editing on a phone.** The light edits are words, stage notes, hide, duplicate, order,
   arrangement, background or picture swap and template fill: existing pure operations through the same
   editor store, one undo step each. Main opens a song on the canvas on a coarse pointer
   (`EditorView.tsx:854`); the compact layout routes songs and decks to the words editor (§2.7) and never
   mounts `SlideCanvas`, #24's floating bar or its Tune drawer. _Revised 2026-12-25: still so at the Decks launch,
   whose light edits add text formatting and a photo's crop, position and rotation (§17.3); moving, resizing and
   adding boxes come later, with a design of their own._
6. **The hub caps phone sessions.** A phone signs in with `cap: 'light'` whatever PIN matched: the edit
   role minus deletes, fonts, themes and theme revisions, imports, folders, settings, show-control and
   playback fields (`Slide.midiCues` and the lighting triggers beside it: `Slide.midi`, `Section.midi`, a plan
   item's and a media item's `midi`; a plan item's `audioMediaId` and `countdownTimer`)
   and every operate and live route. A `view` cap refuses every write. Capped sessions are never
   remembered. Every route declares the lowest cap it accepts and new routes refuse capped sessions until
   they say otherwise. _Revised 2027-01-02: a phone may import a document as a new deck (§17.11)._
7. **Presentation edits save on a tap**, create a revision each time and keep the undo stack across saves.
   Drafts are written to the phone as you type. _Revised 2026-12-25: a phone's changes are a draft kept on the hub
   until Done (§17.4)._
8. **Plan edits are operations saved at once**, with Undo. On a 409 they are re-applied to the fresh plan
   by item id. Plans get revisions and History, like presentations.
9. **"For this service" is one plan write.** A plan item can carry its own section order
   (`sections`), slides hidden in this service (`hiddenSlides`) and a background that overrides every slide
   (`backgroundMediaId`, made a true override). One write, one lock, nothing added to the song.
10. **Song-wide changes say so.** Fixing words, hiding everywhere, duplicating a slide and a background on
    all slides change the song in every plan. The phone names how many plans use it and asks for a second
    tap when there is more than one. Typo fixes are song-wide by intent.
11. **Announcement templates are presentations tagged `template`.** (As built, a template has a mark of its own
    and not a tag: [design/50](50-deck-templates.md) §3.) "Add from template" copies a template
    slide into this service's own announcements deck, never into a shared loop without asking.
12. **Live safety stays the hub's**: the 423 lock on the live plan and its presentations, and the copy
    frozen at goLive. The phone adds no live path. Live now is a small push with the plan's name and lock
    count, never slide text.
13. **Protect the next service.** A readiness check per plan (missing items, media not ready, fonts, text
    that does not fit, changes since the booth computer downloaded for offline use) shows on the phone and in the
    booth computer's plan editor. Media that is not ready cannot be attached within 12 hours of a plan's
    service time. Uploads stop when the NAS's free space falls below a floor.
14. **Phones never slow a service, by a measured budget.** Capped sockets get a sequence number instead of
    the library delta, Live now is pushed rather than polled, heavy jobs and large uploads wait while live,
    writes have a byte budget, and the rehearsal gate measures the live process with phones in use.
15. **Offline reading with an expiry.** The library copy and a bounded preview cache stay readable for 14
    days after the last signed-in contact. Sign-out, a changed PIN and a revoked pass wipe them. Edits made
    offline are drafts; nothing is sent without a tap; plans are read-only offline.
16. **Previews from the shared rasterizer**, through #24's Stage lens (`SingleLookStagePreview`) at the
    tile's width, with small preview renditions and fonts loaded by family and script. Where WebKit breaks a
    line differently from the booth computer's Chrome, the preview says so.
17. **Uploads from the camera roll** go into an Inbox, with location data removed from every stored file,
    orientation applied, and the screen kept awake while they run.
18. **Credentials by phase**: PINs with caps (P0 to P2), an optional view PIN for musicians (P1), and
    passkey-backed device passes (P3, ADR 0015), issued from the iPad or the booth computer, never while live. _Revised
    2026-12-25: signing in with Google (design/34) does what most of the passes were for; view-only access for
    musicians is still to be designed (§17.2, step 5)._
19. **The booth computer hears about phone edits in its plan editor**: marks and readiness, never next to Go
    live, never modal, never taking focus.
20. **Languages and right to left from the first phone screen**, and search folds every combining mark.
21. **Reuse #24's pieces, not its layout.** The words editor reuses the Lyric Script's operations (split at
    the caret, Auto-split into 2-line slides, the stream tag, arrangement steps) once they write through
    `editText`; previews reuse the Stage lens; History reuses the visual history within byte caps. A phone
    never shows the floating bar, the Tune drawer, PaintPopover or the docked panel, and every control it
    shows is at least 44 px.

## 1. Who and why

### 1.1 People

| Person                                  | Credential (phase)                        | On the phone, outside the service                                                                                                                               | Never by accident                                           |
| --------------------------------------- | ----------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------- | ----------------------------------------------------------- |
| **Maria, worship leader**               | Edit PIN (P0-P2), edit pass (P3)          | Build and reorder Sunday's plan, add a song and pick its order for this service, fix a lyric found at rehearsal, paste a new song, swap a background for Sunday | Change a song in every plan when she meant this Sunday      |
| **Daniel, pastor**                      | Edit PIN, edit pass                       | Check that the sermon deck from his laptop looks right, fix a verse typo, hide a slide he will skip, write stage notes                                          | Lose a typed note; edit the deck during the service         |
| **Sam (keys), Jo (vocals), musicians**  | View PIN (P1), view pass (P3)             | This Sunday's order, keys and arrangements, the words by section, any song in the library                                                                       | Change anything; see the pastor's notes                     |
| **Priya, tech volunteer**               | Edit PIN, edit pass                       | Check slides on every screen (Audience, Bottom-Third Stream, Stage), see whether a video is ready, fix a typo while preparing                                   | Touch Setup, Screens, looks or PINs from a phone            |
| **The tech lead**                       | Operate PIN on the PC and iPad; edit pass | Everything Priya does; issue and revoke passes from the iPad; read who changed what in History                                                                  | Give a phone the operate role, an output URL or a stage URL |
| **Ben, communications**                 | Edit pass, or upload pass (P3)            | Add Saturday's picnic slide from a template with a photo from his camera roll; upload event photos to the Inbox                                                 | Browse or change the rest of the library (upload pass)      |
| **Leila, interpreter**                  | View PIN, view pass                       | Read the week's songs and sermon slides ahead of time, right-to-left paragraphs shown correctly                                                                 | n/a                                                         |
| **The volunteer at the booth computer** | Operate PIN, booth computer only          | Sees phone changes and readiness in the plan editor before the service                                                                                          | Be surprised by a change made at 9:55                       |
| **Congregation and visitors**           | none                                      | Not served (audience feed: §11)                                                                                                                                 | n/a                                                         |

### 1.2 The week

| When                      | What happens on phones                                                                                                                                                                |
| ------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Sunday after End service  | Locks lift. A change kept during the service offers itself ("Amazing Grace can be saved now"). Large uploads that waited start. Deferred transcodes run.                              |
| Monday                    | Maria fixes the two typos the band noticed. Each save is a revision.                                                                                                                  |
| Tuesday to Thursday       | Maria fills next Sunday's plan: adds songs, picks their order for this service, reorders. Musicians open the plan and rehearse from the words.                                        |
| Friday                    | Daniel uploads the sermon deck from his laptop, checks it on his phone and hides slide 12 for this service. Ben adds the picnic announcement from a template with a photo.            |
| Saturday                  | Priya checks the slides on the Bottom-Third Stream. The booth computer downloads the plan for offline use. Readiness says "Ready" or names what to fix.                               |
| Sunday before the service | Phones can still edit the plan until it goes live. Within 60 minutes of its service time they warn first, and the booth computer's plan editor marks what changed since its download. |
| During the service        | Phones can read everything. The live plan and its presentations are locked; other plans can still be edited. Transcodes wait and uploads over 25 MB wait.                             |

## 2. Surfaces per phase

### 2.1 Map

Booth's surfaces, by the part that designs them. The order they are built in is §17.2, and Decks' are in §17.3.

| Surface                                            | Route (hash)                         | Who      | Phase |
| -------------------------------------------------- | ------------------------------------ | -------- | ----- |
| Shell: Live now strip, tab bar, sheets, sign-in    | all, `#/login`                       | everyone | P0    |
| Plans (home) and Plan (read, with readiness)       | `#/plans`, `#/plan/<id>` (new)       | everyone | P1    |
| Library with search and filters (rows open a view) | `#/library`                          | everyone | P1    |
| Song or deck: words and slide previews             | `#/view/<presentationId>` (new)      | everyone | P1    |
| Slide preview on every screen (the Stage lens)     | `#/previews/<id>/<slideId>`          | everyone | P1    |
| Media grid                                         | `#/library/media`                    | everyone | P1    |
| More: this phone, offline copy, language, sign out | `#/more` (new)                       | everyone | P1    |
| Words editor (the Lyric Script's operations)       | `#/edit/<presentationId>` (compact)  | `light`  | P2    |
| Plan editing                                       | `#/plans/<id>` (compact)             | `light`  | P2    |
| Picture or background, camera roll upload          | sheet in a song, deck or plan        | `light`  | P2    |
| New song from text, add from template              | sheets in Library and Plan           | `light`  | P2    |
| History and conflicts                              | sheets                               | `light`  | P2    |
| Phones (passes) on the iPad and the booth computer | `#/settings/phones` (regular layout) | operate  | P3    |

On the compact layout Setup (`#/setup`), Screens and the other settings pages (`#/settings/*`), Themes,
Fonts and Import (`#/library/themes`, `#/library/fonts`, `#/library/import`) and the live view (`#/live`)
go to the Library (P0). `allowedForRole` (`lib/route.ts:91-101`) stays the role guard: Setup (and its old
alias `#/checklist`) is for the operate role on the full profile only, and the edit profile allows only the
settings pages in `EDIT_PROFILE_SETTINGS` (`:84`); the compact layout narrows that to none. The output
services (`useLaunch`, `OutputWindows`) stay out of the compact bundle; edit sessions get no tokens anyway,
so nothing could open.

Status (P0, as built by the code split): `pageFor` and `compactRedirect` (`lib/route.ts`) decide these
redirects during render on the compact layout and on any phone (Request Desktop Website included), by
replace, before any page's chunk is requested; `#/edit/<id>` goes to `#/previews/<id>` until P1's `#/view`.
The rows marked P1 and later are not built.

### 2.2 The shell (P0)

- **Live now strip**, pinned under the top safe area (`--safe-top`), outside anything that scrolls or clips.
  It shows only while the venue is live or its state is unknown: "Live at the venue: Sunday Service · 6
  presentations locked", or "Live status unknown". A dot, a word and a color together. It comes from the `venue`
  push (§3.3), and never carries a cue label or slide text: today's chip shows `liveLabel`, the live cue's
  label, which is the first text of the live slide (`packages/domain/src/cues.ts:45`, `:62-65`; sent by `GET
/live/summary`, `apps/hub/src/routes.ts:253`; shown by `views/Nav.tsx:15-34`), and that does not reach a
  phone. Nor does the strip use `health.summary`, which the hub sends only to operate sockets at hello
  (`apps/hub/src/ws.ts:404`). Tapping it opens a sheet: "A service is running at the venue. Sunday Service and
  its 6 presentations are locked until it ends. You can look at everything here."
- **Freshness line**, under the strip when needed: "Offline · copy from Thu 21:14" or "Can't reach ordo ·
  copy from Thu 21:14".
- **Tab bar**: Plans, Library, Media, More; 56 px plus `--safe-bottom`; labels under icons; no gesture
  needed. Detail screens hide it and show their action bar (Edit, Save, Use this) in its place.
- **Sheets** for every dialog: full width from the bottom, full height under 500 px tall, primary button
  at the bottom, no fixed `min-width`. Focus moves into the sheet and returns on close; the page behind is
  `inert`; Escape and the VoiceOver escape gesture close it.
- **Back** is a button at the top left of a detail screen and also the browser's back (hash routes), so the
  iOS edge swipe works.
- **The shell is the flex column main already has.** The 2026-11-07 root fix
  (`.app { grid-template-columns: minmax(0, 1fr) }`) no longer applies: `.app` is a flex column that clips,
  `.page` is the one scroller and routes are told apart by `app-route-<name>` (§Today). The compact layout
  replaces the top nav, which needs 767 px, with the tab bar; gives every flex child of the shell and the bars
  `min-width: 0`; keeps `.page` as the only scroller, with each pane's `scrollLeft` at 0 after a field is
  focused; sizes `.app` to `100dvh` so the bars sit above Safari's toolbar; and pads the bars with
  `--safe-top` and `--safe-bottom`. Because the document never scrolls, iOS does not collapse its address bar
  when the list scrolls; detail screens hide the tab bar instead (§3.11). No autofocus on a coarse pointer
  (today `PresentationsTab.tsx:241`).
- **Touch targets**: every control of the compact layout is at least 44 px, checked by the layout test
  (§8). The docked editor's controls under 44 px on the iPad are #24's regressions, fixed in the same PR
  (§16), not by this design.
- **Sign-in**: the PIN keypad as today, no "Remember this device", the request carries `cap` (§3.2), and one
  line under it: "On a phone you can change songs and plans. Services are run from a computer or iPad." Locked out (429): "Too many wrong PINs from this network. Try again at 21:40. Everyone on the same
  Wi-Fi may share this wait."

Status (P0, as built by the compact shell): the compact frame is its own chunk (`apps/operator/src/views/compact/`,
`PAGES.compact`, the compact first load's start module), which only the compact layout loads, so the booth computer
and the iPad's regular layout never fetch it. `CompactFrame` renders the top block (padded by `--safe-top`) with
the header (`[data-compact-header]`: the tab's name, or the plan's or presentation's name with a 44 px Back,
`[data-back]`, that is the browser's own back when the previous screen is the one it leads to, else the parent
by replace), `.page` as the one scroller (`overflow-x: hidden`; a detail screen padded by `--safe-bottom`) and
`nav.tabbar` (Plans, Library, Media and a More button that opens a sheet; `aria-current="page"` on the active
tab; 56 px plus `--safe-bottom`; labels under the mockups' icons; hidden on a detail screen). More holds the
venue's host, "Signed in on this phone", About the demo (with its Reset) on the Pages demo, the version and Sign
out, which asks about unsaved changes first as the full page does (`state/guardedLogout.ts`).
`src/compact.css` holds every rule, each under `html[data-layout="compact"]` (`.app` at `100dvh`, `min-width: 0`
on the bars' children, toasts above the tab bar with a 44 px close, cards no wider than the screen, 44 px
controls, `-apple-system-body` on the root under `@supports`, sizes in `rem`, logical properties only).

What each tab opens in P0 (owner question 6's minimum, read-only, all in the compact chunk; P1's Plans, Plan,
Library with bottom search, Song or deck and Media grid replace them): **Library** (`#/library`,
`LibraryP0`) a search field at the top, never focused on open, and the presentations the core's index finds
(archived ones left out), each a 56 px row (title, "Live · locked" for the live plan's, kind and author) that
opens its previews; **Media** (`#/library/media`, `MediaP0`) the media by name (import pictures left out) with
its still, state in words and kind, a tap opening the preview as a sheet; **Plans** (`#/plans`,
`PlansP0`) the plans in the booth computer's order (`sortPlansUpcoming`: the next service first, past ones after,
marked "(past)") with date and item count and "Live at the venue" on the live one, and a plan
(`#/plans/<id>`) its numbered items, a presentation linking to its previews (the Live now strip above names
the live plan); a presentation's previews (`#/previews/<id>[/<slide>]`,
`PreviewP0`) one slide at a time under every look (`LookPreviews` as it is, its loop rules and
`bottomThirdText` included), Previous and Next replacing the history entry, "Slide 3 of 8". No compact screen
offers a write in P0 (no Edit, New, Upload, Rename, Delete or Archive) and none reaches the editor but
`LookPreviews` (`apps/operator/test/compactImports.test.ts`); `PlansView` and `PreviewsView` left the
compact path (`COMPACT_LAZY` is empty).

The Live now strip in P0 (`[data-live-strip]`, `views/compact/LiveNow.tsx`, its text from the pure
`lib/liveStrip.ts`) comes from the 8 s `/live/summary` poll the iPad already runs (`lib/venueLive.ts`, visible
pages only, and at once on `pageshow`, a restored page included, and on `online`), not yet from the `venue`
push: P1 swaps the source behind `liveStrip`'s input, which takes the plan's name and its locked ids only and has
no field for a cue label, so the live slide's text never reaches the strip (the hub also leaves `liveLabel` out
for capped sessions, §3.4). The poll's status is `unknown` until its first answer and `failing` after two failed
polls; then, and offline, the strip says "Live status unknown" and the sheet says why. A tap opens the Live
sheet, which closes when the service ends. The freshness line (`[data-freshness]`, `lib/freshness.ts`) shows 5 s after the hub link drops, at once on
an offline start, with the time of the last contact (`localStorage` `ordo.op.lastContact`, written when the link
goes down and on `pagehide` while connected), or "copy on this phone" without one. A session that started
offline counts as offline only until the core reaches the hub again (the session store keeps 'offline' until a
reload); the P0 bodies say "The library is not on this phone yet: it loads when ordo can be reached." rather
than an empty state while nothing has loaded.

### 2.3 Plans and Plan (P1)

<img src="28-mobile/01-plans-android.png" width="260" alt="Plans home on an Android phone: the next plan with its readiness, then the plans coming up">

- **Plans** lists by `serviceDate` and the new `serviceTime`, in the venue's time zone
  (`settings.general.timeZone`, `apps/hub/src/hub.ts:52-59`), not the phone's: the next plan as a card,
  then the coming ones, then earlier ones folded, then plans without a date under "Other plans". Two
  plans on one date are ordered by time, then name. (Today `nextSunday()` computes in UTC,
  `apps/operator/src/views/plans/PlansView.tsx:128-132`; P1 fixes it.)
- The card shows the items in one line, **readiness** in words ("Ready", or "1 to check: Offering video is
  still processing"), "Kept offline (8.2 MB)" and when it last changed.
- **Plan** (read): one 64 px row per item with its number, a small first-slide preview, the title and one
  secondary line: for a song its order for this service as short labels ("V1 V2 V3 V4", `arrangementLabel`
  in `lib/arrangement.ts`) and its key; for a deck its kind and slide count; for media its length and
  state ("Processing"); for a timer or an action its label. The readiness block sits at the top and lists
  each finding with the item it belongs to (§5.2). A live plan says "Live at the venue" and can be
  edited too: the service keeps the version it began with (design/39 §6).
- Built from the library copy by a pure `planView(plan, presentations, media)` and
  `planReadiness(...)` in `packages/domain`, so the phone and the booth computer agree.

### 2.4 Library and search (P1)

<img src="28-mobile/02-library.png" width="260" alt="Library on an iPhone during a service: the Live now strip, filter chips, songs with their keys and orders, locked songs marked, search at the bottom">
<img src="28-mobile/03-search.png" width="260" alt="Search for grace: title matches, lyric matches with the matching line, and a picture, with the search field above the keyboard">

- Filter chips: All, Songs (`kind: song`), Sermons and slides (`slides`), Announcements (`loop`), Templates,
  Archived (the last two off by default). Folders appear as a chip row only when the library uses them.
- Rows of 64 px: a preview, the title, one secondary line (key and order, or kind and slide count).
  Presentations in the live plan carry a lock and the word "Live".
- **A row opens the view, not the editor.** On the compact layout a row opens `#/view/<id>` (§2.5); Edit
  is an action of that screen, for `light` sessions only. Today every row has an Edit link to
  `#/edit/<id>` (`PresentationsTab.tsx`), a click on the row shows its slides beside the list and a
  double-click opens the editor. On a
  phone that row is the kind tag and three buttons with no title (§Today).
- **No Themes, Fonts or Import tab** on the compact layout (`LibraryView.tsx:7-13`). Theme saves and
  restores (`/themes/*`, `apps/hub/src/routes.ts:547-588`) and "Set as default" (a `settings.general`
  write, `ThemesTab.tsx:96`) are refused for `light` (§3.2), and a `view` session reads themes only as the
  previews need them.
- **Search sits at the bottom**, above the tab bar, where the thumb is; it is never focused on open. Results
  update per keystroke from the core worker's index, which holds titles, full lyrics, CCLI numbers, tags
  and authors (`apps/operator/src/lib/search.ts`). A match in the words shows the matching line with its
  section ("V2: 'Twas grace that taught my heart to fear"). Templates are left out unless their chip is on.
- `normalize` (`search.ts:6-13`) strips only U+0300 to U+036F, then turns every other non-letter into a
  space, so a vocalised Arabic or Hebrew word is split and an unvocalised query misses it. P1 strips
  `\p{Mn}` after NFD, before the punctuation step: one rule for every script, no range lists.
- `[+]` (P2, `light`) opens "New song from text".
- Empty results say what to try: "No songs match 'gracce'. Check the spelling, or search the words."

### 2.5 Song or deck, and slide previews (P1)

<img src="28-mobile/04-song.png" width="260" alt="Amazing Grace opened from Sunday's plan: its order for this service, verse 5 not used, and slide previews in two columns">
<img src="28-mobile/05-slide-looks.png" width="260" alt="One slide on every screen: look pills as in the Stage lens, the Audience screen with the Main look, two Bottom-Third Stream previews (Lobby / overflow, and Livestream (key) over the simulated camera), the Stage screen with the next slide and the stage note">

- **Words** (default for songs): section headings, then each slide's readable text (`readableText`,
  `packages/domain/src/readable.ts`), one block per paragraph with `dir="auto"`, in the order of the plan it
  was opened from (else the first arrangement). Hidden slides are marked, stage notes show under their
  slide. This is the musicians' rehearsal view and costs no rendering.
- **Slides** (default for decks): previews in two columns in portrait, three or four in landscape, labeled
  by section and number with tags in words: "Hidden in this service", "Hidden everywhere", "Video",
  "PowerPoint picture", "Doesn't fit" (the editor's overflow check, `views/editor/textFit.ts`). Previews
  draw as they scroll into view (§3.8).
- **Two kinds of hidden.** `Slide.hidden` hides a slide in every service: the editor's menus and Slide panel call
  it "Hide slide" / "Show slide", and its tag is "Hidden". Per-service hiding (`PlanItem.hiddenSlides`, P2)
  has "in this service" in its words on the phone, whose two menu items read "Hide in this service" and "Hide
  everywhere".
- Opened from a plan, the header shows that plan's order for this service as chips; tapping a chip scrolls
  to the section.
- **Slide preview: #24's Stage lens on a phone.** A row of pills like the lens dock's (All screens, then
  one per look, `EditorView.tsx:978-1004`), 44 px tall, above the previews. Each preview is what
  `SingleLookStagePreview` draws (`views/editor/LookPreviews.tsx:127-200`) at the tile's CSS width ×
  min(devicePixelRatio, 2), at most 720 px, not the editor's 1280 px (`:146`). Captions give the role, then
  the look: Audience · Main full width; Bottom-Third Stream · Lobby / overflow; Bottom-Third Stream ·
  Livestream (key) composited over the made-up camera picture with its 'Show key color' toggle (`:56-117`; a key
  look is drawn with a transparent clear and PNG, `apps/operator/src/workers/thumb.worker.ts:176-178`, not on
  a flat key color); and Stage with the next slide **in this plan's order** (today the lens and the tray
  follow the first arrangement; the preview job gets the plan's order) and the stage note. Previous and Next
  buttons at the bottom; a horizontal swipe as a shortcut, mirrored in right to left, which never takes over
  a pinch zoom. A video background shows its poster and "Play video (12 MB)".
- **The screens' own rules.** The jobs carry `presentationKind` (`lookPreviewJob`, `LookPreviews.tsx:29-53`),
  so the shared renderer applies the lyric-only rule as the screens do
  (`packages/renderer/src/text2d.ts:682-705`): `Slide.bottomThirdText` wins on the Bottom-Third Stream (empty
  text: nothing), a scripture slide shows its reference and text, and during a loop the lobby and the stream
  show nothing while the Stage shows "Service Starting Soon". That is the owner's choice for loops, so the
  preview says it in words: "Loops show nothing on the Bottom-Third Stream". The Stage screen lays itself out
  in `apps/stage` (the notes region, loop standby and the next item, `apps/stage/src/model.ts:176-186`,
  `:309`, `:339`); the Stage preview follows that model, not only the rasterizer's stage look. Stored looks
  keep their own settings (a library from before #16 may hide notes); the preview follows the look as stored.
- A slide set to show its PowerPoint picture (`Slide.pptx.show`) says "This slide shows a picture of the
  PowerPoint slide; text changes would not show on the screens" (design/15 "PowerPoint imports").
- `⋯` holds Add to a plan…, Copy link (a `#/view/<id>` link that works only for signed-in people) and
  Archive (`light`).

### 2.6 Media (P1; upload in P2)

- A three-column grid of preview renditions with filters Pictures, Videos, Backgrounds, From phones and, for
  editors, Inbox. A tile that is not ready says so in words: "Processing", "Waiting for the service to
  end", "Failed: tap for details".
- A tile opens a sheet: name, size, where it is used (`presentationsUsing`,
  `apps/operator/src/lib/mediaUse.ts:21`), "Use as background…" (§2.9) and, for an Inbox item, Approve
  (removes the `inbox` tag).
- Upload (P2) is the primary button at the bottom (§3.9).

### 2.7 Fixing words: the words editor (P2)

_Since 2026-12-25 this is step 2 of §17.2, for Booth's songs. §17.6 says how the Lyric Script moves to a phone and
what of this section waits: the order of a song (step 3) and everything that writes a plan (step 4)._

<img src="28-mobile/06-fix-lyric.png" width="260" alt="Words editor for Amazing Grace: this service's order as steps with remove buttons and + Step, verse 1 with four lines, the caret after line two, a '4 lines, Clips 2-line Stream' warning, Split here and Auto-split buttons, and the save bar with undo">

- **The Lyric Script's operations in a phone's layout.** The desktop already has a words editor for songs:
  #24's Lyric Script (`views/editor/SongReflowEditor.tsx`, "Script" on touch). A phone cannot use the
  component itself: it opens after the canvas on a coarse pointer, and at 390 px its text fields are 18 px
  wide (§Today). The phone gets its own layout over the same store and the same operations, so a phone and
  the booth computer get the same results:
  - **Split here** at the caret (Alt+Enter with a keyboard, as in the Lyric Script, `:553-557`).
  - **Auto-split (2 lines)** for a slide of more than two lines (`:120-131`, `:470-481`).
  - **The stream tag**: "✓ 2 lines", or "4 lines: too long for the livestream (2 lines)" (`:455-468`). It counts lines and
    measures nothing; the fit check below measures.
  - **Arrangement steps**: the section chips with × and + Step (`:285-327`). Opened from a plan they edit
    that plan's order for this service (`PlanItem.sections`, one plan write, §3.5); opened from the
    Library they edit the song's default arrangement (`arrangements[0]`, as `setArrangementSections` does,
    `:34-44`) under the "Used in 3 plans" line.
- **They must write through `editText` first.** On main the Lyric Script shows each slide's `firstText`,
  which writes automatic numbers and bullets into the text (`SongReflowEditor.tsx:425`), and stores the
  field back with `{ ...o, text }` over unchanged runs and paragraph styles (`:46-55`, `:142`); #24's three
  split paths cut that labeled text and build the new slides as plain text (`:76-131`), and Split at the
  caret falls back to the text's middle, cutting a word in two (`e2e/editor-script.spec.ts`). editor-fixes (PR #23) fixes this
  in `views/editor/songScript.ts`: the field shows the lyric object's own text (`scriptText`), typing goes
  through `editText` placed by the caret (`typeScript`; an unchanged value records no undo step), every
  split cuts that raw text through the domain's slide split (`splitSlidePieces` in `views/editor/ops.ts`),
  keeping runs, numbering and bold on their letters, and a split without a caret does nothing
  (`caretPieces`). The phone's words editor (P2) is built on that, not on today's writes.
- **No canvas, floating bar or drawer.** The phone never mounts `SlideCanvas`, `FloatingContextBar` or the
  Tune drawer, and shows a small preview per slide instead (below).
- A view of the same `useEditor` store as the canvas editor (`views/editor/editorStore.ts`): `change(fn)`
  with a pure operation, `undo`, `redo` (200 steps, `editorStore.ts:94`), `save()` with the 409 merge. No
  new save path exists for phones.
- **Text**: one textarea per text box: the lyric box (`Slide.lyricObjectId`) for songs, each unlocked text
  box for decks, labeled by its first words. Typing applies `editText` (`packages/domain/src/textEdit.ts:52`),
  which keeps runs and paragraph styles. Textareas are 16 px or larger (no focus zoom) and `dir="auto"`,
  so adding an Arabic translation line under each English line works as typed. The slide menu has "Split
  here" (at the caret) and "Merge with next".
- **Show control stays put.** A slide with MIDI cues or a lighting trigger (`Slide.midiCues` and `Slide.midi`,
  `packages/domain/src/schemas.ts:565`; they fire the lighting desk and the console) keeps them on its first
  piece when split, and cannot be
  duplicated or merged away on a phone: a copy would fire twice. Its menu says "This slide sends lighting
  cues. Change it on a computer." The hub enforces the same (§3.2). On main `cloneSlide`
  (`views/editor/ops.ts:100-121`) copies them into every copy, so Duplicate and Split lyrics repeat a slide's
  cues, and so does every Lyric Script split once it uses the domain's split; the phone's operations drop
  them from the new pieces.
- **The header says the scope**: "Used in 3 plans. Word changes apply to all of them." Fixing a typo
  everywhere is the point; the line keeps it from being a surprise.
- **Find and replace** in the header `⋯`: the existing `findReplace` (`views/editor/ops/slides.ts:184`),
  matches listed by slide before "Replace all 3".
- **Slide menu**: Hide in this service (when opened from a plan; a plan write, §3.7), Hide everywhere
  (`hideSlide`, `ops/slides.ts:212`; second tap when the song is in more than one plan), Duplicate
  (`duplicateSlide`, `views/editor/ops.ts:123`; the same rule), Move up, Move down, Background… and Replace
  picture… (§2.9), Notes for the stage screen.
- **Stage notes**: a textarea for `Slide.notes`, with a read-only line saying whether the Stage look shows
  notes (`PropsRule.notes`, design/16 "Notes region"; on by default in new libraries since #16, a stored
  look keeps its own); looks are settings and stay off the phone.
- **What the Bottom-Third Stream shows** (decks, optional): a one-line field for `Slide.bottomThirdText`
  (`schemas.ts:538`), the editor's "Show on Bottom-Third Stream" (`views/editor/SlidePanel.tsx:112`), with
  its preview.
- **Fit**: about 150 ms after the last keystroke the slide's small preview redraws in the thumbnail worker,
  and the overflow check marks a box whose text no longer fits: "This line will be cut on the screen.
  Shorten it, or fix the box on a computer."
- **Save bar**: Undo and Redo (typing in one field coalesces into one step, as the editor does), the state
  in words ("Unsaved · 1 change", "Saving…", "Saved · revision 14", "Not saved: no connection. Your change
  is kept on this phone."), and Save. After a save the undo stack stays, so Undo is one more save, as a new
  revision.
- **Drafts** are written to the phone 1 s after each change and on `pagehide` and `visibilitychange`
  (§3.6), because iOS and Android can discard a background tab without any event. Leaving with unsaved
  changes asks "Save / Keep as draft / Discard".
- **Read-only cases**: a slide that is a picture of a PowerPoint slide ("Edit it on a computer"), a deck
  above the presentation size budget (`packages/domain/src/size.ts:24`): "This deck is too large to edit on
  a phone (6.1 MB). Its words can still be read."

### 2.8 Plan editing (P2)

_Since 2026-12-25 this is step 4 of §17.2: it starts with the plan revisions, because plans have no history yet._

<img src="28-mobile/07-plan-reorder.png" width="260" alt="Plan editing: Be Thou My Vision being dragged up by its grip, move buttons on each row, an Add button at the bottom">

- Reorder with the existing pointer `Sortable` (grip, 300 ms hold, auto-scroll; a canceled touch puts it
  back; design/15 "Touch") and with move buttons on each row, so VoiceOver, TalkBack and Switch Control
  users reorder without dragging.
- **Add** opens a sheet with library search, songs first, templates left out; choosing a song asks for its
  order for this service (a saved arrangement, or pick sections) and adds it after the selected row.
- **Row menu**: Order for this service…, Hide slides in this service…, Background for this service…
  (§2.9), Remove (with Undo). Transitions, media playback fields and the item's service settings stay on a
  computer: music for the item (`audioMediaId`) and its countdown (`countdownTimer`). The phone shows them as words
  ("Music: Prelude · countdown to 10:00") and the hub refuses changes to them from a capped session (§3.2).
- **Copy plan for a new date** (in the plan's `⋯`): a new plan with the same items and the next service
  date.
- Every change is one operation saved at once (§3.7), shown in an Undo bar for 10 s and kept in History, so
  the 10 s are never the only chance.
- A live plan is read-only. Within 60 minutes of its service time (§3.12) the first change asks once: "This
  service starts at 10:00. The volunteer may already have checked these slides. Change anyway?"

### 2.9 Picture or background from the library or the camera roll (P2)

<img src="28-mobile/08-photo-background.png" width="260" alt="Background sheet for Amazing Grace: for this service, a photo from the camera roll uploading with location removed, a preview on the Audience screen covering every slide, Use this waiting for the upload">

- Three scopes, with **This service** as the default: `PlanItem.backgroundMediaId`, now a true
  override (§3.5), a plan write. **This slide** and **All N slides** run `replaceBackground`
  (`ops/slides.ts:361`) with the scope the editor offers, as presentation edits with the "used in N plans"
  line. A picture of another aspect is re-cropped, never stretched.
- **From your photos** opens the native picker (§3.9). The sheet shows the upload, then the preview under the
  Audience screen's look with the photo in place, and enables **Use this** only when the picture is ready
  (images take seconds). Within 12 hours of the plan's service time, a medium that is not ready cannot be
  attached at all (§5.2).
- **Replace picture** on a slide with one picture (an announcement photo) uses `replacePicture`
  (`ops/pictures.ts`), which keeps the box, mask, flips and crop look.

### 2.10 New song from text, add from template (P2)

- **New song from text**: a large textarea for pasted lyrics (SongSelect's copied text, ChordPro, or plain
  text with `[Verse 1]` labels), parsed by `parseLyrics` (`packages/domain/src/lyrics.ts:161`) and shown as
  sections before saving; title, author, CCLI number, key, theme; then "Add to Sunday Service?". Chord lines
  are kept in `Section.chords` as today and not shown.
- **Add from template**: the template slides (slides of presentations tagged `template`) in a strip; one
  field per text box, labeled by the template's own text ("Title", "Date and place"); "Choose photo" for
  its single picture; a preview on the Audience screen with the fit check per field ("12 characters too long
  for this template").
  - The target defaults to **this service's own announcements deck**: the plan's announcements item when no
    other plan uses it, else a new deck "Announcements · 9 Nov" added to the plan. A shared loop is offered
    second, with "Welcome loop is in 5 plans. Add there for every service?".
  - "Add slide" copies the template slide with `cloneSlide` (fresh ids, `views/editor/ops.ts:100`), applies
    `editText` per field and `replacePicture`, and saves one revision.
  - No templates yet: "Your church has no announcement templates. A designer makes them on a computer: any
    presentation tagged 'template'."

### 2.11 History and conflicts (P2)

- **History** (song, deck or plan): revisions newest first with the time and who saved them ("Thu 21:14 ·
  a phone with the edit PIN", or in P3 "Thu 21:14 · Maria's phone"), what changed (slides changed, items
  moved), and **Restore**, which creates a new revision and loses nothing (`POST
/presentations/:id/restore/:rev`, `apps/hub/src/routes.ts:471-478`).
  - **A phone lists revisions without their bodies.** #24's visual history (`RevisionsDialog.tsx`) is the
    desktop's: it fetches each selected revision whole (`GET /presentations/:id/revisions/:rev`, `:59`,
    and again whenever the open draft changes, `:80`) and draws up to 12 thumbnails at 320 px (`:17`,
    `:173`). The list route used to parse every stored revision to read its title, up to 8 MB each (the
    presentation budget since 2026-11-20; 4 MB before); the title is now a summary the hub stores at save
    (`revision_summaries`, migration 15, design/12 "Storage"), and the list reads no body. The `slides` and
    `changed` fields and the caps of §3.4 are still P2's. On a phone the list comes from that summary
    (§3.4), and a revision's slides are drawn only when the person taps
    Preview: one revision at a time, the first six slides at tile width, within the caps of §3.4. Restore
    needs no body on the phone.
  - Restoring a plan revision that names a deleted presentation leaves that item out and says so ("2 items
    were not restored: their presentations were deleted"). An order for this service that names a deleted
    section drops that section.
- **Conflict sheet** (a 409 the three-way merge `mergeThreeWay`, `views/editor/merge.ts:70`, could not
  combine fully): the overlaps by slide, "Keep theirs", "Keep mine" and **Copy my text**, so a typed line is
  never lost even when the person keeps theirs. Cancel has the focus. It is `ConflictDialog`'s content laid
  out for a phone.

### 2.12 States, screen by screen

| State                                  | What the phone shows                                                                                                                                |
| -------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------- |
| First sign-in                          | "Getting the library (1.4 MB)…" with progress; Plans fills first. Later starts paint from the IndexedDB copy at once.                               |
| Empty                                  | Plans: "No plans yet. The first one is made on a computer or iPad." Library: "Nothing in the library yet." Media: "No media yet."                   |
| Offline                                | "Offline · copy from Thu 21:14". Previews for kept items, words for all. Edits become drafts; plans are read-only.                                  |
| Copy expired (14 days without contact) | "This phone has not reached ordo for 14 days. Sign in to see the library again." The copy stays until sign-in or sign-out.                          |
| Session ended, online                  | The copy stays readable with "Sign in to refresh"; Save opens the sign-in sheet over the editor and continues after it.                             |
| Signed out because a PIN changed       | "The edit PIN was changed, so this phone was signed out and its copy removed. Sign in with the new PIN."                                            |
| Locked out (429)                       | The time left, and that everyone on the same Wi-Fi may share it.                                                                                    |
| Locked during the service              | "Live at the venue: locked until the service ends." Save becomes "Keep my change for after the service" (a draft), offered again after End service. |
| Saved during a goLive                  | When the save landed after goLive fetched the plan: "Saved. The running service uses the version from 9:58." (`apps/hub/src/live.ts:356-370`)       |
| Processing (media)                     | "Processing · usually under a minute" for pictures; "Waiting for the service to end" for videos while live.                                         |
| Upload interrupted                     | "Paused: keep ordo open to finish (3 of 5)". It resumes from the hub's offset when the page is back.                                                |
| Phone storage full                     | "This phone is out of space for ordo. Offline previews are off; your drafts are kept." (`QuotaExceededError` empties the preview cache first.)      |
| NAS disk nearly full                   | Upload refused: "The church's storage is nearly full. Ask the tech lead." (507)                                                                     |
| Too large or picture-only              | Read-only with the reason (§2.7).                                                                                                                   |
| Error                                  | In words with one action: "Could not save: the library is restarting. Try again." (the proxy's 503, design/12 "Routing"); the draft is kept.        |
| Permission                             | A `view` session has no Edit buttons; a refused write says "You can look here, but not change anything."                                            |
| App updated                            | The version guard reloads (design/13 "Versioning"); drafts survive in IndexedDB.                                                                    |
| Pass revoked (P3)                      | "This phone was signed out by the church. Its copy of the library was removed."                                                                     |

## 3. Architecture

### 3.1 Where it runs

- **App**: `apps/operator`, edit profile, on `op.<venue>.synology.me`, as on the iPad. The core worker joins
  the hub as an editor (design/15 "The edit profile"): no `LiveCore`, no service cache, no fallback
  authority, every dispatch a no-op.
- **Layout class**: `compact | regular`, `compact` when `profile !== 'full'` and
  `matchMedia('(max-width: 699px), (max-height: 499px)')` matches. It is on `window.__ordo` beside the
  profile for tests. An iPhone in landscape (844x390) stays compact; an iPad in a narrow Split View gets
  the compact views (with its own, uncapped session). A page that is regular stays so while someone types or
  has a dialog or panel open (design/15 "layout class").
- **Forced profile guard**: `?profile=full` or `ordo.profile` is ignored on a device with neither Window
  Management nor WebHID, and on a phone whatever its browser has (it would give a broken operator there). The hub's cap, not this guard, is what
  protects a phone's cookie.
- **Routes**: the existing ones (`#/library`, `#/library/media`, `#/edit/<id>`, `#/plans[/<id>]`,
  `#/previews/<id>/<slide>`) render compact views on the compact layout; `#/plan/<id>`, `#/view/<id>` and
  `#/more` are new and allowed for every role in `allowedForRole` (`lib/route.ts:91-101`). On the compact
  layout Setup, settings, Themes, Fonts, Import and Live go to the library (§2.1).
- **Code split**: the compact path must not download the canvas editor. On main nothing in it is lazy: the
  initial chunk holds `src/views/editor` (257.5 KB), konva, react-konva and react-reconciler (338.5 KB) and
  the renderer's preset geometry (162.6 KB) (§7). The lazy editor chunk takes `EditorView` with what #24
  added: `FloatingContextBar`, `UnifiedTypography`, the Tune drawer (`ObjectPanel`, `SlidePanel`,
  `PresentationPanel`), `ColorPicker`'s `PaintPopover` and the Stage lens dock, where the 2026-11-07 text
  said "the format bar and panels". `LookPreviews` and `SingleLookStagePreview` move out of
  `views/editor` into a module the phone's previews import without the editor. The first edge to cut is
  `components/deckSwatches.ts:4`, which imports the editor store into a shared component (every color
  field reaches it through `ColorPicker`); editor-ux (PR #23) hands the deck to the pickers through a React
  context instead. Settings and Setup are already lazy routes in PR #23 (a1-prep), whose
  `tools/bundle-report.mjs` and CI budget (design/24 "Bundle budget", `24-repo-conventions.md`) will also guard the compact path.

  Status (P0, as built): every page leaves the entry through a page registry (`src/pages.ts`: `chunk`,
  `useChunk`, `PAGES`), not `React.lazy` (its Suspense fallback holds about 300 ms on every first open, even
  from cache, which made the booth computer's live view after sign-in 0.75 s later in a prototype); a loaded page
  renders synchronously. A regular device preloads at startup every regular page its capability profile can
  open (and the operate services on the full profile, `services/operateServices.ts`), in parallel with the
  session request, and the booth computer mounts its Shell once they have settled, so `installOperate` stays
  synchronous and nothing it opens shows a "Loading…"; only the live view and the operate services must have
  loaded (`VENUE_CRITICAL`): any other page that failed is its own page's error, and the gate's Try again reloads the
  page when importing again cannot work (repair round 1, §16); a phone or the compact layout preloads nothing of
  that set. The service worker precaches by device class, chosen once at startup (`./sw.js?set=compact` on a
  phone: the entry, the plans and previews, the core and thumbnail workers). The thumbnail worker starts
  with the first preview on the compact layout and the document's fonts load on the regular layout only, so
  a phone's first load holds neither. Import sites moved instead of the editor: `services/fonts.ts` imports
  the renderer's font module, not its barrel; `ColorField` has its own module (so the deck swatches edge no
  longer reaches every number field); the plan item titles left `PlanPane`. `LookPreviews` and
  `SingleLookStagePreview` stay in `views/editor` until P1: the Previews chunk on the compact path imports
  them without the editor. Three checks keep it so: `apps/operator/test/entry.test.ts` (no static import from
  the entry into editor, live, settings, Setup or output code), the bundle report's compact violations, and
  `e2e/phone/split.spec.ts` (what a phone requests and precaches).

### 3.2 Sessions, caps and credentials

Every session gets a **cap**, checked by both processes: a session as today is `full`; a capped one is a row of
the side table `capped_sessions` in `ordo.db` (P0 as built: a side table rather than a column of `sessions`, so a
hub downgraded past it never finds a capped cookie and answers 401):

| Cap     | Who                                                       | Can                                                                                                                      |
| ------- | --------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------ |
| `full`  | Sessions as today: the booth computer, the iPad, a laptop | Its role (operate or edit), unchanged                                                                                    |
| `light` | A phone, whatever PIN matched (edit or operate)           | Read everything an edit session reads; write presentations, plans, uploads, media names and tags, restores. Nothing else |
| `view`  | The view PIN (P1), a view pass (P3)                       | Read, with deck notes, Inbox media, source documents and stored client scenes left out. No writes                        |

- **How a phone gets `light`**: the sign-in on an edit-profile device whose shorter **screen** side (from
  `screen.width` and `screen.height`, not the viewport) is under 600 CSS px sends `cap: 'light'`. The
  viewport would leak: Safari's "Request Desktop Website" gives a 980 px layout viewport (verify that
  `screen` stays at the device size there), and unfolded foldables and tablets are wide. An unfolded
  foldable is a tablet and gets what an iPad gets. The cap protects the phone's cookie, not the PIN: anyone
  who knows the operate PIN can still use it at a computer.
- **Refused for `light`**, at the route: every `DELETE`; `/fonts/*`; `/themes/*`, theme revisions and
  their restore included (`apps/hub/src/routes.ts:547-588`); `/import/*` and re-import or make-editable;
  folders; settings writes (Themes' "Set as default" writes `settings.general`); PINs and passes; outputs
  and tokens; backups; media playback fields (loop, gain, audio pair); every operate and live route. Every
  route declares the lowest cap it accepts beside its role (design/21 "Authorization"); the startup check
  fails a route without one, and the default refuses capped sessions, so a new route is closed to phones
  until it says otherwise. (P0 as built: `apps/hub/test/phones-routes.test.ts` is the list, for the
  single-process hub and both processes; the cap is checked before the role, so a phone on an operate route
  gets 403 `cap`.)
- _Since design/47 no slide, section of a song or file has lights: what is said of `Slide.midiCues`, `Slide.midi`, `Section.midi`,
  `Media.midi` and a plan item's `midi` in this document is about trigger rows, headings and `PlanItem.trigger` now (fields `item.trigger`,
  `item.header` and `trigger`), and a slide can be duplicated or merged on a phone whatever its item does._
- **Refused for `light`, per field**: `Slide.midiCues` (show control: MIDI notes to the lighting desk and
  the console, `schemas.ts:565`), and a plan item's `audioMediaId` and `countdownTimer`
  (`schemas.ts:773-775`). Presentation and plan saves are whole-document PUTs (`routes.ts:444-455`,
  `:530-538`), so the hub compares a capped session's body with the stored document, per slide id and per
  item id, and answers 403 `cap` (with the field's name) when one of these differs: a new slide or item may
  not carry them, a slide that has MIDI cues may not be removed, and a kept one keeps them unchanged. (P0 as
  built, after its review: also a slide's `audio` and `durationMs`, playback as a plan item's fields are, and
  the presentation's `loop` timing; a new presentation's `source` may only be of a typed kind, `manual`, `paste`
  or `songselect`, with no file, the seam for P2's "New song from text".) The lighting triggers main's PR #37 added
  (`Slide.midi`, the uniform trigger the editor writes now, with `midiCues` as the older form; `Section.midi`; a
  plan item's `midi`; `Media.midi`) are show control as the cues are: the same comparison for a slide (field
  `midiCues`), and field `midi` for a section, a plan item and a media item (`mediaPatchRefusal`); a section that
  had a trigger may not be removed either.
- **Plates**: a phone never bakes the decoration plates of M9 (design/27; decisions: never on phones or
  compact layouts, never while live except the go-live bake). A phone's save may leave a plate stale; the
  booth computer re-bakes it after its own save or at Go live, and readiness lists it (§5.2).
- **Never remembered**: a capped sign-in ignores and clears the `ordo_device` cookie (today
  `remembered = remember || deviceOk`, `routes.ts:360-366`), so it is a 1-hour sliding session (PRD 09).
- **Role**: a capped session's role is `edit` whatever PIN matched, so everything the hub already refuses
  to the edit role stays refused: `live.event` at the socket (`ws.ts:416`), every operate route, live
  state. The cap only narrows it further.
- **View PIN (P1, optional)**: Settings → PINs and phones gains "View PIN (optional, for musicians)", empty by default
  (off). Its sessions are always `view`. It shares the PIN rate buckets.
- **Revocation before passes**: changing the edit or view PIN ends those sessions (`apps/hub/src/auth.ts:88-97`).
  The hub's 401 then carries `reason: 'pin-changed'`, on which a phone wipes its copy. It also signs out
  the worship leader's iPad; the volunteer guidance says so.
- **Passes (P3, ADR 0015)**: a per-device credential with a label ("Maria's phone"), a preset (`view`,
  `light`, or `upload`: Inbox uploads and its own uploads only) and a lifetime (90 days unused, one year at
  most). No accounts: ADR 0010 holds.
  - Stored in a `passes` table in `ordo.db` (id, label, cap, passkey credential id and public key, created
    by, created, last seen, last network class, expires, revoked). The names `ordo_device` and `devices`
    are taken by the remembered-device cookie and table (`routes.ts:57`, `apps/hub/src/db.ts:51`), which
    stay for the booth computer.
  - **Issued** in Settings → Phones from an operate session on the iPad or the booth computer, refused while a
    service is live. It shows a QR code and an 8-character code for 2 minutes, or makes a single-use invite
    link valid 24 hours. The code is 128 bits in the URL fragment (not in DSM logs or `Referer`).
  - **Claimed** with a **passkey**: the phone registers a WebAuthn platform credential with user
    verification (Face ID, fingerprint or the phone's code) for the pass. Afterward "Unlock" is one tap and
    a biometric: no PIN typed on the public hostname, a short session, and the passkey is shared between
    Safari and the home-screen app through the phone's keychain (verify on iOS and Android), which removes the
    two-cookie-jars problem. A phone without passkeys gets an `ordo_pass` cookie (`HttpOnly; Secure;
SameSite=Strict`, host-only) instead. The hub needs a WebAuthn verifier: a new dependency under
    design/21 "Dependencies".
  - **Claim limits**: 10 failures per IP per 15 minutes. No hub-wide claim bucket: 128-bit codes cannot be
    guessed, and a hub-wide bucket would let anyone block real claims.
  - **Revoked** from Settings → Phones ("Revoke", "Revoke all phones"): its sockets close at once (as
    `disconnectOutput` does), its next request gets `401 revoked`, and the phone wipes its copy. Passes
    survive PIN changes.
  - Pass writes record the label in `updatedBy` and in revisions; creation, claim and revocation are logged
    with the label and network class, never a code.

### 3.3 Protocol: what reaches a phone

A capped socket receives `welcome`, `venue`, `library.poke` and `bye`; it may send `hello` and
`time.ping`. It never receives live state, `library.delta`, tokens or settings with tokens. Nor does it
get `health.summary`, which the hub sends to operate sockets only, at hello (`apps/hub/src/ws.ts:404`): the
phone's Live now strip comes from `venue`, and readiness from the library copy. `window.__ordo.ui` and
`setUi` exist in every operator build, the compact shell included; they read and set UI state only, and
the `light` review lists them.

```ts
// packages/protocol, hub → editor sockets (Zod schemas, design/24)
type Venue = {
  t: 'venue';
  v: 1;
  mode: 'idle' | 'live';
  planId?: Id;
  planName?: string;
  since?: string; // no cue, no slide text
  lockedPresentationIds: Id[];
};
type LibraryPoke = { t: 'library.poke'; v: 1; seq: number }; // capped sockets, instead of library.delta
```

- `venue` is sent after `welcome` and on goLive, End service and lock changes, built once and written to
  every editor socket. It replaces the 8 s `/live/summary` poll on phones; the poll remains only while the
  socket is down and the page is visible. The iPad's chip keeps using `/live/summary` as design/15 says.
- `library.poke` carries only the library sequence. The phone's core then fetches
  `GET /library/snapshot?since=<seq>` (`routes.ts:420-431`), debounced 2 s and only while visible. That
  request is answered by the library process (redacted for `view`) and only streamed through the live
  process, so an 8 MB deck saved during a service costs the live process one small string per phone
  instead of 8 MB per phone.
- Both are new message types: one `APP_VERSION` bump in P1 (design/13 "Versioning").
- **P0: the stripped `library.delta` until P1's `library.poke`.** In P0 a capped socket gets the
  `library.delta` an edit socket gets (no tokens) and the compact client polls `GET /live/summary` (without
  `liveLabel` below full) for the Live now strip; it may send `hello` (edit) and `time.ping` only, a
  `live.event` is acked `forbidden: cap` and anything else above its cap is dropped (design/13 "Per-message
  caps"). `welcome` gains no cap field until P1.

### 3.4 Hub changes per phase

| Phase | Change                                                                                                                                                    | Process | Why                                                                                                                                                                                                                                                                                                   |
| ----- | --------------------------------------------------------------------------------------------------------------------------------------------------------- | ------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| P0    | Session `cap` (`full`, `light`, `view`); `POST /auth/pin { pin, cap }`; every route declares its lowest cap; capped sign-ins clear the device cookie      | both    | §3.2: a phone cookie can neither drive a service nor delete. Built in P0 (hub lane).                                                                                                                                                                                                                  |
| P0    | `Origin` check and an `X-Ordo` header on every non-GET API request                                                                                        | both    | Writes rely on `SameSite=Lax` alone today; the hub checks `Origin` only on socket upgrades (`ws.ts:169-185`). Built in P0 (hub lane).                                                                                                                                                                 |
| P0    | Private (LAN) addresses leave the global PIN bucket (50 per 15 minutes, `auth.ts`); the per-IP bucket stays                                               | both    | A scanner on the public name must not lock out the booth computer. Built in P0 (hub lane).                                                                                                                                                                                                            |
| P0    | `DELETE /fonts/:id` answers 423 for fonts the live copy uses, like `DELETE /media/:id` (`routes.ts:669-671`)                                              | library | Today a font can be removed under a running service (`routes.ts:781-784`). Built in P0 (hub lane).                                                                                                                                                                                                    |
| P0    | `affectsContext` (`apps/hub/src/librarylink.ts:66-68`) counts a media change only for the logo and the looks' holding images                              | live    | Today every media change, when no logo is set, makes every output refetch its config (`apps/output/src/link-core.ts:434-437`). Built in P0 (hub lane).                                                                                                                                                |
| P0    | While live: heavy jobs (video, GIF) wait until End service plus 2 minutes; light jobs run under `nice 19` with one thread                                 | library | Today uploads and ffmpeg run at full priority during a service. P0 as built: every heavy job (also documents and LibreOffice's pictures) with Phones on; with it off, those a phone's request queued; `ORDO_PACE_GRACE_MS`. Built in P0 (hub lane).                                                   |
| P0    | `broadcastLibrary` builds the `stripped` string only when a batch has a settings change                                                                   | live    | It stringifies every delta twice (`ws.ts:519-541`). Built in P0 (hub lane).                                                                                                                                                                                                                           |
| P1    | `venue` and `library.poke` (§3.3); at most 80 capped sockets in total                                                                                     | live    | No per-phone serialization, no per-phone polling                                                                                                                                                                                                                                                      |
| P1    | `view` cap and the optional view PIN; `view` redaction in snapshots and `?since=`: no `Slide.notes` on decks and loops, no Inbox media                    | library | Musicians read without the edit PIN                                                                                                                                                                                                                                                                   |
| P1    | `GET /files/:hash` for `view` principals limited to delivery files, preview renditions, posters and fonts; never source documents or stored client scenes | both    | Any principal can fetch any hash (`routes.ts:951-961`): a stored `.pptx` or client scene (`:878-886`) holds speaker notes                                                                                                                                                                             |
| P1    | `Media.preview` renditions and their backfill, which runs only while no service is live                                                                   | library | §3.8                                                                                                                                                                                                                                                                                                  |
| P1    | gzip (level 6) for JSON answers over 32 KB, cached per library sequence in the library process                                                            | library | The snapshot shrinks five to ten times; gzip rather than Brotli to spare the NAS CPU                                                                                                                                                                                                                  |
| P1    | `Plan.serviceTime`; dates in the venue's time zone                                                                                                        | domain  | §2.3, §5.2                                                                                                                                                                                                                                                                                            |
| P1    | Public `GET /health` answers `{ ok, version }`; mode and sequence for authenticated callers only (check its consumers first)                              | live    | Today it tells anyone whether a service is running (`routes.ts:324-331`)                                                                                                                                                                                                                              |
| P2    | Plan revisions: `plan_revisions`, `GET /plans/:id/revisions[/:rev]`, `POST /plans/:id/restore/:rev` (423 while live)                                      | library | Today a plan has a `rev` and a 409 but no history                                                                                                                                                                                                                                                     |
| P2    | Revision retention for both kinds: newest 50 or 30 days, whichever is more, but at most 200 revisions and 64 MB per presentation or plan                  | library | Today's prune has no cap (`apps/hub/src/library.ts:392-401`), and phone saves add revisions                                                                                                                                                                                                           |
| P2    | Revision summaries (`title` done, migration 15; `slides`, `changed` to do) kept at save, listed without bodies; capped: 200 rows, 20 bodies per 10 min    | library | The title is kept at save and the list reads no body (`apps/hub/src/revisions.ts`); History fetches whole revisions (§2.11)                                                                                                                                                                           |
| P2    | `updatedBy` on presentations and plans; the per-service item fields; the background override (§3.5)                                                       | domain  | §3.5                                                                                                                                                                                                                                                                                                  |
| P2    | Write budget per session: 60 writes a minute (burst 20) and, while live, 8 MB of request bodies a minute; uploads: 50 files and 4 GiB a day               | library | A stolen session cannot flood the NAS or the live process                                                                                                                                                                                                                                             |
| P2    | Request bodies may be `Content-Encoding: gzip` (decompressed size capped at the presentation budget)                                                      | library | A save sends the whole presentation, up to 8 MB (`routes.ts:444-455`)                                                                                                                                                                                                                                 |
| P2    | Image ingest removes location and device metadata from the stored original and the delivery file, applies orientation before reading dimensions; backfill | library | Images up to 3840 px are served as uploaded (`apps/hub/src/media/service.ts:381-395`), GPS included                                                                                                                                                                                                   |
| P2    | Free-space floor: uploads and backfills stop when the data volume has less than max(5 GiB, 5%) free (`fs.statfs`), with 507 and a health line             | library | No free-space check exists; the same volume holds `live.db`, `ordo.db` and the backups. Built in r2b sub-wave 2 (design/29 A25, `ORDO_MIN_FREE_GB`, the floor clamped to 5 to 25 GiB so a large NAS volume is not refused at 200 GB free): this lane reuses `DiskFloor` (`apps/hub/src/diskfloor.ts`) |
| P2    | Job priority for media the next plan uses; the `inbox` tag on uploads from capped sessions                                                                | library | §5.2, §4                                                                                                                                                                                                                                                                                              |
| P3    | Passes: table, principal, `/passes` routes, WebAuthn registration and assertion, claim limits, 3 sockets per pass, revocation closes sockets              | both    | §3.2; ADR 0015                                                                                                                                                                                                                                                                                        |

### 3.5 Domain changes

| Change                                                                           | Where                                | Meaning                                                                                                                                                                                                                                                                                                                                                    |
| -------------------------------------------------------------------------------- | ------------------------------------ | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `PlanItem.sections?: Id[]` (at most 500)                                         | `schemas.ts:765-788`, `cues.ts`      | The section order for this service. When set it wins over `arrangementId`; ids the presentation no longer has are skipped. One plan write instead of a new presentation arrangement plus a plan write, which are not atomic and pile up                                                                                                                    |
| `PlanItem.hiddenSlides?: Id[]`                                                   | same                                 | Slides hidden in this service. Their cues are marked `hidden`, exactly as `Slide.hidden` is: sequential navigation skips them, a click on one still shows it (design/27 §9)                                                                                                                                                                                |
| `PlanItem.backgroundMediaId` becomes a true override                             | `cues.ts:46`                         | Today a slide's own background wins (`slideBackground(slide) ?? item.backgroundMediaId ?? p.backgroundMediaId`), so for ProPresenter imports, which set one per slide (`packages/importers/src/pro7.ts:1488`), the booth computer's "Background override" (`ItemSettings.tsx:129-135`) does nothing. The order becomes item, then slide, then presentation |
| `updatedBy?: { kind: 'operate' \| 'edit' \| 'light' \| 'pass'; label?: string }` | `Presentation`, `Plan`               | Who made the last change, for the booth computer's marks. Today `savedBy` is `role@ip` in the revisions table only (`library.ts:372-415`), and plans record nothing                                                                                                                                                                                        |
| `Plan.serviceTime?: string` (`HH:MM`)                                            | `Plan`                               | With `serviceDate`, in the venue's time zone: ordering, readiness windows, the warning                                                                                                                                                                                                                                                                     |
| `Media.preview?: { hash, width, height }`                                        | `Media`                              | A JPEG at most 640 px wide (PNG with alpha) for drawings under 960 px                                                                                                                                                                                                                                                                                      |
| `template` and `inbox` tags                                                      | `Presentation.meta.tags`, media tags | Conventions, no schema change                                                                                                                                                                                                                                                                                                                              |
| `planView`, `planReadiness`, `applyPlanOps`                                      | `packages/domain`                    | Pure functions shared by the phone and the booth computer                                                                                                                                                                                                                                                                                                  |

All fields are optional and additive (design/27 §3.2). The cue changes go with renderer and cue goldens and
one `APP_VERSION` bump (to the next version, with the shared-source digest re-recorded, design/13
"Versioning"). The override changes how existing plans look at their next Go live where an item background
sits over a song with per-slide backgrounds; before the first service there are few such plans, and the venue
PC's plan editor marks them once ("Background for this service now covers every slide").

Since 2026-11-07 a plan item already has `audioMediaId` and `countdownTimer` (`schemas.ts:773-775`; it also had
`keepBackground` until ADR 0042), all refused to capped sessions (§3.2), and PR #23 brings two things this table
builds on:

- **Item-entry effects on whichever cue enters an item** (live-safety, 377bd90). On main the clear when an
  item has no background and the item's countdown sit on the item's first cue (`cues.ts:47-49`, `:80-82`),
  so hiding that slide (`Slide.hidden` today, `hiddenSlides` in P2) loses them. The fix marks every cue of
  the item (`clearOnEntry`) and applies them when a GO enters the item. `hiddenSlides` ships after it. (Since
  ADR 0042 entering an item clears no background; the countdown still starts this way.)
- **ProPresenter backdrops** (pro7-effects). #20's importer draws a presentation's or a slide's color as
  an opaque full-slide shape at the bottom of the slide's objects, above any background; pro7-effects marks
  it as the slide's backdrop (`origin.role: 'bg'`), the editor's background replace removes it, and cues
  whose background is the item's override draw without it (`Cue.backgroundOverride`). The true override
  above changes the order on top of that; the §8 flow uses a ProPresenter song with such backdrops.

### 3.6 Presentation edits and drafts

- Edits go through `useEditor` (§2.7). A save sends the whole presentation, gzip-compressed with
  `CompressionStream` when larger than 32 KB.
- **Drafts** live in an IndexedDB `drafts` store: `{ presentationId, baseRev, draft, savedAt }`, written 1 s
  after each change and on `pagehide` and `visibilitychange` to hidden. At most 20 drafts of up to 8 MB;
  after 30 days a draft is offered once more, then dropped. Opening the presentation again offers the draft
  ("You have an unsaved change from Thu 21:14").
- A save whose answer was lost and is tapped again gets a 409 whose "theirs" is the phone's own save; the
  three-way merge then has nothing to combine and nothing to save.
- A 423 keeps the change as a draft marked "after the service"; when the `venue` push says idle, the phone
  offers it, merged with any newer version.

### 3.7 Plan operations and rebase

```ts
type PlanOp =
  | { k: 'move'; itemId: Id; after: Id | null } // null = to the top
  | { k: 'add'; item: PlanItem; after: Id | null } // item.id made on the phone
  | { k: 'remove'; itemId: Id }
  | { k: 'arrangement'; itemId: Id; arrangementId?: Id; sections?: Id[] }
  | { k: 'hide'; itemId: Id; hiddenSlides: Id[] }
  | { k: 'background'; itemId: Id; mediaId?: Id };
```

- Each operation is applied to the phone's copy at once and saved with `PUT /plans/:id` and the `rev` it
  was made on.
- **On 409** the phone fetches the plan, re-applies its unsaved operations in order by item id, and saves
  again, at most twice before it shows the conflict. A `move` after an item that is gone goes to the end,
  with a note; an operation on an item that is gone is dropped with a note ("Amazing Grace was removed on
  another device; your order change was not kept").
- **Idempotent by item id**: an `add` whose item id exists is skipped, so a save whose answer was lost never
  adds the song twice.
- **On 423** (the plan went live) nothing is saved; the phone lists what was not saved and offers "Apply
  again after the service" from History.
- `applyPlanOps` is pure, with property tests (re-applying is idempotent, item ids stay unique). The
  regular layout's `PlanEditor` uses it too, so the iPad and the booth computer stop dropping a change on a
  409 (`views/plans/PlanEditor.tsx:69-84` today says "Reloaded the latest version; redo your last
  change").

### 3.8 Previews as they will look

- **Drawing**: the thumbnail worker draws each slide with the shared rasterizer under a look, as the
  Previews page, #24's Stage lens and its 4-screen tray do (`apps/operator/src/workers/thumb.worker.ts:138-179`,
  design/15 "Look previews"); the worker is its own 395 KB chunk, loaded with the first preview. Tiles draw
  at their CSS width × min(devicePixelRatio, 2); a drawn tile is cached as a blob keyed by the slide, the
  look, the renditions it uses and the font generation, so scrolling back is instant and a change redraws
  only what changed.
- **Preview renditions**: every image gets `Media.preview`, made by the delivery downscale (`downscaleImage`,
  `apps/hub/src/media/service.ts:381-395`) as a light job; videos use their 640x360 poster
  (`apps/hub/src/media/ffmpeg.ts:237-238`). Imported page pictures are media and get one too. A 3840 px
  background of 1 to 3 MB becomes about 60 KB. The worker uses `preview` under 960 px and the delivery file
  above.
- **Fonts**: on the compact layout `syncFonts` (`services/fonts.ts:25-46`, which today loads every library
  font) registers every face but loads one only when a slide on screen uses its family
  (`referencedFontFamilies`, `packages/domain/src/resolve.ts:154`) or needs it for its script
  (`textScripts`, `readable.ts:75`: Arabic, Hebrew, Devanagari and CJK faces by script, not only by family).
  A preview drawn before its font arrived is redrawn when the resolver's generation changes (design/27 §10).
- **Honesty**: a preview drawn without a font it needs, or without its rendition yet, says "Preview may
  differ: Montserrat not loaded yet".
- **WebKit text**: the text engine measures with canvas `measureText`, probed in Chromium
  (`packages/renderer/src/text/measure.ts:4-22`). WebKit may measure, space letters or apply `lang`
  differently, so an iPhone could break a line where the booth computer does not. P1 adds a test that compares
  the line-break positions of every paragraph in WebKit and Chromium over the fixture library (and, at the
  gate, the church's library). Where they differ, previews on WebKit carry "Line breaks on this phone may
  differ from the screens", and the fix is to measure from the font's own advance widths (the sfnt reader
  in `packages/pptx-scene/src/metrics.ts` that table layout uses, which M9 moves to
  `packages/renderer/src/text/sfnt/reader.ts`; verify it covers shaping well enough). The PowerPoint
  converter measures with those metrics, so a deck parsed in WebKit equals one parsed in Chromium, but only
  when faces are given; a phone never parses a deck (`light` refuses `/import/*`). The claim "as they will
  look" is made only where the test holds.
- **WebKit effects**: a ProPresenter picture's soft edge is blurred with `ctx.filter` on main
  (`packages/renderer/src/text2d.ts:446-487`), which Safari lacks, so phones and iPads draw a hard inset
  rectangle where the screens draw a feather. pro7-effects (PR #23) draws picture shadows and soft edges as
  shapes' are, Safari-safe, prepared and cached; a WebKit golden guards it. Uncached, each such picture
  costs two device-size canvases per draw, which a phone's grid of tiles cannot afford.

### 3.9 Uploads from the camera roll

- The picker is `<input type="file" multiple
accept="image/jpeg,image/png,image/webp,video/mp4,video/quicktime">`, so iOS hands over JPEG; a HEIC that
  slips through is refused with "This photo is HEIC. Choose 'Most compatible' in the camera settings, or share
  it as JPEG." (the sniffer refuses HEIC, `apps/hub/src/store.ts:76`).
- Uploads use the resumable route (`POST /media/uploads`, `PATCH` with `Upload-Offset`,
  `routes.ts:686-762`) in 4 MB chunks, one file at a time, resuming from `GET /media/uploads/:id` after a
  dropped connection or a suspended page. While an upload runs the phone holds a Screen Wake Lock (Safari
  16.4 and later; in home-screen apps verify the iOS version) and says "Keep ordo open until this finishes";
  iOS has no background upload for web apps.
- Uploads from capped sessions are tagged `from-phone` and `inbox` (and in P3 the pass label). An Inbox
  item is usable at once by editors (choosing it in an edit approves it) and hidden from `view` principals
  until approved.
- **While a service is live** (from the `venue` push): files up to 25 MB go ahead; larger ones wait with
  "Waiting: a service is running at the venue" and start after End service.
- **Privacy**: the hub removes location and device fields from the stored original and the delivery file,
  keeping only orientation, which it applies before reading the size, so a portrait iPhone photo is upright
  and its width and height are right for `replaceBackground`.
- **iPhone HDR video**: tone mapping to BT.709 is a hub follow-up; until then the sheet says "May look
  washed out on the screens".
- **Android "Share to ordo"** (P2, Chrome only): a `share_target` in the manifest posts shared photos to the
  service worker, which keeps them in IndexedDB and opens the upload sheet. iOS does not support share
  targets for web apps.

### 3.10 Offline copy, cache and expiry

| Store                            | Contents                                                        | Bound                                                                          | Lifetime                                                       |
| -------------------------------- | --------------------------------------------------------------- | ------------------------------------------------------------------------------ | -------------------------------------------------------------- |
| IndexedDB library copy (exists)  | Snapshot, changes, search index                                 | The library (budgets in design/27 §3.4)                                        | Readable 14 days after the last signed-in contact; wiped below |
| IndexedDB `drafts` (new)         | Unsaved presentation drafts and pending plan operations         | 20 drafts, 8 MB each                                                           | Until saved or discarded; 30 days                              |
| Cache Storage `ordo-phone` (new) | Preview renditions, posters, fonts used, drawn tiles            | 150 MB or 10% of `navigator.storage.estimate().quota`, least recently used out | Until sign-out or eviction                                     |
| `localStorage`                   | Words or Slides, filters, language, last signed-in contact time | small                                                                          | as today                                                       |

- **Keep offline**: the next plan's previews, backgrounds and fonts (about 5 to 10 MB for six songs, a
  sermon deck, ten backgrounds and three font families). The first time, the phone shows the size and asks
  ("Keep Sunday Service offline? 8.2 MB"); afterward it follows the choice made in More (Automatically, Ask
  each time, Off). It never downloads while a service is live or while the page is hidden. iOS does not
  tell a web page whether it is on Wi-Fi, so the person chooses.
- **Expiry and wipe**: the copy is readable without a PIN for 14 days after the last signed-in contact;
  then it asks for sign-in before showing anything. Sign-out (after asking about drafts), `401
pin-changed` and `401 revoked` wipe the library copy, drafts and `ordo-phone`. This is the trade-off made
  explicit: a phone in airplane mode shows what it last saw for up to 14 days; after that, or after the
  church changes the PIN, it shows nothing.
- `navigator.storage.persist()` is asked once after sign-in, as on the iPad. Safari may drop
  script-written storage after 7 days without use outside an installed web app; the copy then reloads from
  the hub.
- A `QuotaExceededError` empties `ordo-phone` first, then turns Keep offline off with a line saying so;
  drafts are never evicted by ordo.

### 3.11 Installable web app and the phone lifecycle

- The manifest, icons and safe-area variables exist (design/15 "Installable web app and lifecycle"). On
  current iOS, Add to Home Screen opens ordo as a web app with its own cookies and storage: a second
  sign-in and a second copy. The sign-in sheet says so in Safari ("Using ordo from your home screen? Sign in
  there; it keeps its own copy"), and P3 passkeys make the second sign-in one tap.
- **Bottom bars and the keyboard**: the viewport meta adds `interactive-widget=resizes-content` (Android
  Chrome); the bottom search field and the save bar follow `visualViewport` so they sit above the keyboard
  in Safari, where a `position: fixed` element stays in the layout viewport. Safari's own bottom address
  bar is the reason detail screens hide the tab bar (§2.2); check the floating bar of the current iOS
  design on a device.
- On `pageshow` (including `persisted`, the restore iOS often uses), `visibilitychange` to visible and
  `online`: the core reconnects and catches up with `?since=`, Live now refreshes, nothing that did not
  change is redrawn. Android may freeze or discard hidden pages; drafts in IndexedDB survive that.
- **No write is resent by itself** except upload chunks, which the hub checks against `Upload-Offset`.
- Nothing polls while the page is hidden.

### 3.12 The booth computer side (P2)

Each item lands on a weekday with its own test, and none touches Go live:

- **Marks in the plan editor** only: items whose presentation, or the plan itself, changed in the last 24
  hours from a capped session or a pass ("Lyrics changed Thu 21:14 · a phone", P3 "· Maria's phone"), from
  `updatedBy` and `updatedAt`. Non-modal, never taking focus (design/15 "Session expiry": a focused field
  would take the GO key), never beside Go live, never blocking it.
- **Readiness** in the plan editor, from the same `planReadiness` as the phone, plus one input only the
  PC has: "New since this PC downloaded for offline use: download again", from comparing the plan's files
  with its cache (design/17 "Preparing").
- `PlanEditor` applies plan changes as operations with rebase (§3.7) instead of dropping them on a 409.
- "New for this service" (`ItemSettings.tsx:57-70`) writes the item's `sections` instead of creating a
  presentation arrangement; "Background override" becomes "Background for this service" and covers every
  slide (§3.5).
- **The warning window** (§2.8) uses `serviceDate` and `serviceTime` in the venue's time zone. Whether the
  last hour warns or blocks is the church's choice (§12).

## 4. Security on the public hostname

`op.` is public so people can prepare from home (PRD 09). Phones bring more PIN typing on that hostname,
lost and shared phones, links forwarded in group chats and personal photos.

| Threat                                              | Control                                                                                                                                                                                                                                                                                                                                         |
| --------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| A scanner guesses PINs and trips the global bucket  | LAN addresses leave the global bucket (P0); per-IP 5 per 15 minutes stays, counted before the PIN is verified, so a burst gets 5 guesses, not hundreds (P0 repair). LAN addresses have no hub-wide ceiling: on church Wi-Fi a guesser who changes address gets 5 more per address (owner question 15). Passes (P3) remove PIN typing on phones. |
| A lost or stolen phone drives the service           | `light` sessions are refused every live and operate route and `live.event` (§3.2).                                                                                                                                                                                                                                                              |
| A lost phone empties a plan                         | `light` may save a whole plan (§3.2), though no P0 screen writes: action and timer items and the item fields of §3.2 stay, but its presentations and media can be taken out, and plans have no revisions until P2; a backup restores them (owner question 16: plan saves at `full` until P2's plan revisions).                                  |
| A lost phone deletes a song and its revisions       | `light` refuses every `DELETE` (today `DELETE /presentations/:id` also removes all revisions, `routes.ts:456-463`), fonts, themes, imports and folders.                                                                                                                                                                                         |
| A lost phone shows the library offline              | 14-day expiry after the last signed-in contact; wiped on sign-out, `pin-changed` and `revoked` (§3.10). Change the edit PIN to cut off every phone (P0 to P2; as built, an edit PIN change ends every capped session, an operate PIN change those that signed in with it); revoke one pass (P3).                                                |
| A phone holds an output or stage URL                | Never given: edit sessions receive no tokens (`ws.ts:519-541`). Opening the stage URL on a phone would also supersede and close the venue's stage screen (`ws.ts:386-394`); the volunteer guidance says so.                                                                                                                                     |
| CSRF on writes                                      | `Origin` check and an `X-Ordo` header on every non-GET request (P0); cookies stay host-only. The risk is low (`synology.me` is a public suffix) but the docs must match the code.                                                                                                                                                               |
| A shared invite link (P3)                           | Single use, 24 hours, 128 bits in the fragment, shown as "claimed by a phone over the internet at 21:14", revocable at once. Issued only from the iPad or the booth computer, never while live.                                                                                                                                                 |
| Script injection through slide text, names or files | Text rendered with `textContent`; the strict CSP as today (design/21 "Transport and headers"); API files under `default-src 'none'; sandbox`, an SVG sent as a download and drawn as a still (svg-media, PR #23).                                                                                                                               |
| A stolen session floods the NAS                     | Write and upload budgets per session or pass; the free-space floor; uploads over 25 MB wait while live.                                                                                                                                                                                                                                         |
| Location and faces in photos                        | Location removed from every stored file, with a backfill (P2). Phone uploads land in the Inbox, hidden from `view` until approved. Consent for photos of people, children above all, is the church's policy (§12).                                                                                                                              |
| Pastoral notes on many phones                       | `view` gets songs and plans in full and decks without `Slide.notes`; `/files/:hash` refuses source documents and stored client scenes to `view` (§3.4).                                                                                                                                                                                         |
| Everyone at church behind one address               | Without split DNS, phones on church Wi-Fi reach the public name through the router and share one per-IP bucket: five wrong PINs lock the building out for 15 minutes. Split DNS is an install item (§5.4).                                                                                                                                      |
| `GET /health` tells anyone when a service runs      | Public answer reduced to `{ ok, version }` (P1).                                                                                                                                                                                                                                                                                                |
| A phishing page that looks like ordo                | Invites never ask for a PIN; the sign-in page shows the venue's name and hostname; volunteers are told "ordo never asks for a PIN in a link".                                                                                                                                                                                                   |

Doc corrections that come with P0, citing the code: cookies are host-only (no `Domain`, `routes.ts:347-353`),
which is safer and stays; HTTP writes had no `Origin` check before P0; the stage window authenticates with a
token principal. (P0 as built: design/12 "Auth" and design/21 "Transport and headers" say so; a write with a
foreign `Origin` is 403 `origin`; `x-ordo` is needed from capped sessions always and from full sessions once
Phones is on.)

## 5. Reliability and degraded modes

### 5.1 The live boundary

- The live plan and its presentations answer 423 to every write (`routes.ts:368-375`, `:444-478`,
  `:530-545`); the phone shows the lock first, from the `venue` push.
- Even an unlocked write cannot reach a running service: goLive freezes a copy (`resolved`,
  `packages/domain/src/live.ts:25-57`, design/13 "Live events"). A save that lands during goLive says which
  version the service uses (§2.12).
- What does reach the outputs mid-service is their **config**: settings, fonts and the logo (design/12 "Data
  between them"). Phones cannot write settings, fonts or themes (`light`), fonts the live copy uses are
  locked (P0; as built: `DELETE /fonts/:id` answers 423 for a face of the frozen copy, in both processes,
  `LiveService.locks().fonts`), and media changes no longer refresh the outputs' config unless they touch the logo or a
  holding image (P0; as built: `contextMediaIds`, and a schema walk over every settings key keeps the list
  whole: a photo upload sends an output no delta, where `d0f49cb` sent three).

### 5.2 Protecting the next service

A phone can break a Sunday without touching live state by making the next Go live fail or the booth computer's
offline copy incomplete. goLive refuses missing presentations and media that is still processing or
failed (`packages/domain/src/goLive.ts:243-257`).

- **Readiness** (`planReadiness`, from the library copy, no hub call), shown on the phone's Plan and in the
  booth computer's plan editor:

  | Finding                                     | Level         | Example                                                           |
  | ------------------------------------------- | ------------- | ----------------------------------------------------------------- |
  | A presentation or medium is missing         | Go live fails | "Item 4: the presentation was deleted"                            |
  | Media processing or failed                  | Go live fails | "Offering video is still processing"                              |
  | A video waiting for End service             | Go live fails | "Uploaded during the 9:00 service; it is processed after it ends" |
  | A font is missing                           | Check         | "Montserrat is used on 6 slides and is not in the library"        |
  | Text does not fit                           | Check         | "Sermon, slide 14: the last line will be cut"                     |
  | PowerPoint pictures still drawing           | Check         | "Sermon: 3 slides are still being drawn"                          |
  | Decoration plates to draw (M9)              | Check (PC)    | "Sermon: 4 slides get their plates at Go live"                    |
  | Item music missing or processing            | Check         | "Welcome loop: its music is still processing; it plays without"   |
  | Hidden slides                               | Note          | "Amazing Grace: 1 slide hidden in this service"                   |
  | Changed from a phone in the last 24 hours   | Note          | "Lyrics changed Thu 21:14 · a phone"                              |
  | New since the PC downloaded for offline use | Check (PC)    | "2 new pictures: download again"                                  |

- **Rules near the service**: within 12 hours of a plan's service time, a phone attaches only media that is
  ready, item music and item backgrounds included; outside that window it can attach a processing medium,
  and readiness shows it until it is ready. On main an item's music missing or processing refuses Go live
  and the hub's media delete check (`presentationsUsingMedia`, `apps/hub/src/routes.ts:1069`) does not look
  at plans; live-safety (PR #23) makes the music optional (the item plays without it, with a warning)
  and counts plans in the check, so the finding is a check, not "Go live fails". Decoration plates
  (M9) are baked on the booth computer or a desktop editor, never on a phone (§3.2), so a phone's change can
  leave some for the booth computer's Go live.
  The hub runs jobs for media the next plan uses first, and between two services on one morning.
- **Disk**: uploads and backfills stop above the free-space floor (§3.4); the booth computer's health shows "NAS
  storage nearly full".

### 5.3 Load on the live process

The live process is the front door (design/12 "Routing"). For each phone it handles: the built app and
fonts (it serves every font and the live plan's media itself), the socket, `venue` and `library.poke`
messages, `/auth/me`, and the proxying of every other request and upload body, including the hold of each
write's answer until the change is applied (up to 2.5 s, design/12 "Read your writes"). Its heartbeat must
reach the supervisor every 500 ms and it is restarted after 5 s of silence.

So phones are not free, and the budget is measured, not assumed:

- No per-phone serialization: capped sockets get `library.poke` and fetch changes from the library process.
- No per-phone polling: Live now is pushed.
- While live: no Keep offline downloads, uploads over 25 MB wait, 8 MB of request bodies a minute per
  session, heavy jobs wait, light jobs are niced. (P0 as built: heavy jobs wait while live and for the grace
  after End service, every one with Phones on and those a phone queued whatever the switch says; a heavy job
  running at goLive is stopped and queued again; light tools run at `nice 19` on one thread with Phones on.
  The other budgets are P1 and P2.)
- At most 80 capped sockets (3 per pass in P3).
- **The gate**: during a rehearsal service with 20 phones signed in, browsing and two of them uploading
  photos and saving decks: zero missed vsync on every output, live-process event-loop lag p99 within 5 ms of
  a run without phones, and no late supervisor heartbeat.

### 5.4 Degraded behavior

| Situation                                 | Reading                               | Editing                                                                             | Service                     |
| ----------------------------------------- | ------------------------------------- | ----------------------------------------------------------------------------------- | --------------------------- |
| Online                                    | Fresh                                 | Normal                                                                              | Unaffected                  |
| Slow or flaky connection                  | The copy at once, refreshed behind    | "Saving…", then the result; uploads resume by themselves                            | Unaffected                  |
| Offline                                   | The copy with its time; kept previews | Drafts only; plans read-only                                                        | Unaffected                  |
| Library process restarting (503)          | The copy                              | "The library is restarting. Try again", draft kept                                  | Unaffected (design/12)      |
| Hub or NAS down                           | The copy                              | As offline                                                                          | Continues (design/17)       |
| A service is live                         | Everything; Live now strip            | Live plan and its presentations locked; others editable; large uploads wait         | Unaffected (§5.3, measured) |
| The plan goes live while a phone edits it | The copy                              | Pending operations listed as not saved, kept for after the service                  | Unaffected                  |
| Session ended                             | The copy, "Sign in to refresh"        | Sign-in sheet, then the save continues                                              | n/a                         |
| Storage evicted (Safari, 7 days)          | Reload from the hub                   | Drafts lost only if evicted with it; the installed app and `persist()` make it rare | n/a                         |
| At church, internet down                  | The copy (see split DNS below)        | As offline                                                                          | Unaffected                  |
| App version changed                       | Reload on `bye version`               | Drafts survive                                                                      | n/a                         |

**Split DNS is an install item.** Fixing a typo found at rehearsal is a core use, but without hairpin NAT a
phone on church Wi-Fi cannot reach the public hostname at all, and with it every phone shares the router's
address in the PIN buckets. design/22 gains a step beside the PC's hosts file (step 3): the DSM DNS Server
or the router answers `op.<venue>.synology.me` with the NAS's LAN address on church Wi-Fi. The fallback, said
in the volunteer guidance, is "use mobile data". Tested at the venue at the P1 gate.

### 5.5 Conflicts with the booth computer and the iPad

| Collision                                              | Outcome                                                                             |
| ------------------------------------------------------ | ----------------------------------------------------------------------------------- |
| Phone and iPad change different slides of one song     | 409; the three-way merge combines both: "Combined with a change saved at 21:10"     |
| Both change the same line                              | Conflict sheet: Keep theirs, Keep mine, Copy my text                                |
| Phone saves a song the PC just put live                | 423; the draft is kept and offered after End service, merged with any newer version |
| Phone saved just as the PC went live                   | Saved; the phone says which version the service uses (§2.12)                        |
| Phone reorders a plan while the PC edits the same plan | 409; the phone's operations are re-applied by item id (§3.7)                        |
| A draft made offline on Tuesday is saved on Friday     | 409 against Tuesday's base, merged as above; never sent without a tap               |
| The song was deleted elsewhere                         | 404: "This song was deleted on another device. Save your text as a new song?"       |
| A PowerPoint follow-up job saved the deck meanwhile    | Taken over as the editor does today (`adoptJobSaves`)                               |
| Two phones add the same song                           | Two items (both people meant it); each has its own Undo                             |
| A phone change at 9:55 before a 10:00 service          | The warning first (§2.8); the booth computer marks it and readiness lists it        |

Presence ("Maria is editing Amazing Grace") would prevent some of these, but it means a fan-out on the live
process for every open editor. It is left for after P2's measurements (§11).

## 6. Accessibility and languages

- **One hand**: primary actions (Save, Add, Upload, Use this, Done) in the bottom third; search at the
  bottom; sheets from the bottom; nothing essential in the home-indicator band or within 16 px of the side
  edges (the back swipe).
- **Targets and type**: 44 px targets and 16 px inputs (design/15 "Touch"); text in `rem`, with
  `font: -apple-system-body` on the root in WebKit so iOS Dynamic Type applies, and Android's font scale
  through `rem`. Layouts reflow at 320 CSS px and at 200% text (WCAG 1.4.10, 1.4.4); list rows grow rather
  than cut the second line. The words editor at 200% has its own screenshot test.
- **Glanceable**: titles first, one secondary line, every status a word plus an icon ("Locked", "Hidden",
  "Processing"), never color alone.
- **Screen readers**: headings per screen and section; a list row is one control named "Amazing Grace, song,
  key G, verses 1 to 4"; a slide preview is named from its text ("Slide 3 of 8, verse 2: 'Twas grace that
  taught my heart…"); the save state is a polite live region; reorder by the move buttons; the Undo bar is
  reachable and History keeps the change (WCAG 2.2.1).
- **Voice Control**: accessible names match the visible labels ("Save", not "Save presentation").
- **Sheets**: focus moves in and back, the page behind is `inert`, the escape gesture closes them.
- **Zoom**: pinch zoom stays on (design/15) and works on the slide preview; the swipe never takes it over.
- **Contrast and motion**: WCAG 2.2 AA in the operator's dark colors (`--fg3` is checked at 4.5:1 by
  `apps/operator/test/styles.test.ts`); `prefers-contrast`, `forced-colors` and `prefers-reduced-motion`
  (no sheet slides, no swipe animation) respected.
- **Content direction**: every paragraph of slide text, notes and titles is its own block with
  `dir="auto"` and `unicode-bidi: plaintext`, using the stage's paragraph code (design/16 "Direction") moved
  to a shared module; `TextObject.lang` becomes `lang` where known. Textareas are `dir="auto"`.
- **UI language**: the new compact views take their strings from a catalog (English first; ICU plurals;
  the church names the next languages, §12), chosen from `navigator.languages` with an override in More;
  `<html lang dir>` follows it; CSS logical properties so the compact UI mirrors in a right-to-left
  language, including the Previous and Next buttons, the swipe and the chevrons; dates through
  `Intl.DateTimeFormat`. **Known gap**: the regular layout (iPad, booth computer) stays English with inline
  strings, so a volunteer who reads the phone in Arabic sees English on the iPad. The catalog is where
  that can start.
- **Search** folds every combining mark (§2.4): "الله" finds "اللّٰه".

Status (P0, as built by the compact shell): the compact layout's strings live in an English catalog
(`apps/operator/src/i18n/`: `en.ts` holds what a phone needs before the compact chunk, the sign-in and the
first-run note, and `enCompact.ts` the compact views' strings, which load with the compact chunk so the venue
PC never downloads them; read through `t(key, params)` with one/other plurals by `Intl.PluralRules`;
`uiLanguage(navigator.languages)` answers `en`; times and dates through `Intl.DateTimeFormat` in the device's
locale), the compact App sets `<html lang>` from it, `compact.css` uses logical properties only, and titles that
come from content carry `dir="auto"` (brought forward from P1). P1 adds the next languages, the override in
More, `<html dir>`, mirrored chevrons and the right-to-left layout pass, and `dir="auto"` on slide text, notes
and textareas beyond titles. The regular layout keeps its inline English (the known gap above).

## 7. Performance budgets

| Budget                                     | Target                                                                                                                  | Measured by                                 |
| ------------------------------------------ | ----------------------------------------------------------------------------------------------------------------------- | ------------------------------------------- |
| First load, cold, 4G                       | Compact path ≤ 300 KB gzip (main's initial chunk: 535.2 KB; the editor lazy, below); interactive ≤ 3 s                  | Playwright phone projects with throttling   |
| Warm start (installed, cached)             | Plans painted from IndexedDB ≤ 1 s                                                                                      | Same                                        |
| First sync of a typical library            | ≤ 10 MB transferred (gzip snapshot)                                                                                     | At the venue with the church's library      |
| Search                                     | ≤ 100 ms per keystroke for 2,000 presentations                                                                          | Unit benchmark of the core index            |
| Previews                                   | First visible row ≤ 1.5 s after opening a song (fonts cached); ≤ 80 ms per tile at 360 px × 2 on a three-year-old phone | Rehearsal device test                       |
| Opening a song online, renditions cached   | ≤ 300 KB                                                                                                                | Network log                                 |
| Save                                       | A song (gzip body ≤ 64 KB): p95 ≤ 2 s on 4G. A larger deck: ≤ 2 s plus 1 s per 500 KB of gzip body                      | Client timing                               |
| Memory                                     | ≤ 300 MB JS heap on an iPhone; at most 400 drawn tiles in memory                                                        | Safari Web Inspector at the gate            |
| Data and battery                           | No polling while hidden; Keep offline only on request or as chosen; tiles at DPR ≤ 2                                    | Network log over a week of normal use       |
| The service while phones browse and upload | Zero missed vsync on every output; live-process lag p99 within 5 ms of a run without phones; no late heartbeat          | Rehearsal gate with output telemetry (§5.3) |

The first-load row is the target and the CI gate is looser: since 2026-11-20 the gate is 600,000 B gzip
(`tools/bundle-baseline.json` `compact.firstLoadGzip`, pinned by `e2e/phone/split.spec.ts`; the owner doubled it
from 300,000 B, design/24 "Bundle budget"), and the 300 KB stays the target (the compact first load measured
281,600 B gzip at PR #29).

**What the code split must cut.** Main's initial operator chunk (`bd9dbcd`, `vite build`) is 1,713.5 KB,
535.2 KB gzip, with 43.6 KB of CSS (9.3 KB gzip); at #24's merge (`1764e05`) it was 1,713.3 KB and 535.1 KB,
and before #24 (`d07fe12`) 1,685.4 KB and 527.3 KB. The core worker (301.7 KB) and the thumbnail worker
(395.1 KB) are their own chunks. By sourcemap attribution the initial chunk holds:

| Part                                                                        | kB (raw) | On the compact path                     |
| --------------------------------------------------------------------------- | -------- | --------------------------------------- |
| konva, react-konva, react-reconciler                                        | 338.5    | No: the canvas editor's                 |
| `src/views/editor` (EditorView, #24's floating bar and typography, panels)  | 257.5    | No, apart from the look previews (§3.1) |
| React, react-dom and scheduler                                              | 224.1    | Yes                                     |
| The renderer's preset geometry and cost (`packages/renderer/src/geom`)      | 162.6    | No: drawn in the workers and the editor |
| zod                                                                         | 97.8     | Yes                                     |
| Control surfaces (Stream Deck, MIDI)                                        | 79.8     | No: operate only                        |
| Settings and Setup views                                                    | 61.0     | No: lazy in PR #23                      |
| Themes, Fonts and Import tabs                                               | 49.4     | No (§2.4)                               |
| Live views                                                                  | 45.6     | No: operate only                        |
| Editor-only components (ColorPicker, TextStyleEditor, FontPicker, swatches) | 33.3     | No                                      |
| Everything else (domain, client, library and plan views, stores)            | 362.2    | Yes                                     |

Cutting the rows marked No leaves about 684 KB raw, about 214 KB gzip at the chunk's average ratio (an
estimate; the split measures it with `tools/bundle-report.mjs` from PR #23). The thumbnail worker loads
with the first preview and counts against "Opening a song" above, not the first load. PR #23 takes the
initial chunk to 1,708.0 KB (535.9 KB gzip) with M9 inside: lazy M9 drawers and lazy Setup (a1-prep, 1,684.6
kB) and then its editor, live and media fixes (23.4 KB); merged, 1,710.0 KB. Wave r2a takes it to 1,714.8 KB
(538.7 KB gzip): the decoration files' store, the live follow-ups and the repair's dialog focus trap and sprite
cache rasters; the geometry units stay in the workers (design/27, the M9 rollout's "The first paint stays as
fast").

**Measured after P0's code split** (`d0f49cb` against p0/client; sizes from `tools/bundle-report.mjs` and
`e2e/phone/split.spec.ts`; timings from the planner's probe, Chromium 1280x720 for the booth computer with the
operate PIN and WebKit iPad Pro 11 landscape, 5 runs each in two interleaved pairs on a shared machine at load
average 6 to 8, so medians of each pair):

| Measure                                                 | `d0f49cb`                                             | P0                                                |
| ------------------------------------------------------- | ----------------------------------------------------- | ------------------------------------------------- |
| Initial operator chunk                                  | 1,710.9 KB (537.1 KB gzip)                            | 502.1 KB (159.2 KB gzip)                          |
| A phone's first load (sign in, Library, 3 s idle)       | 778.9 KB gzip: entry, CSS, core and thumbnail workers | 262.5 KB gzip: entry, CSS, core worker            |
| Headroom under 300 KB gzip                              | none                                                  | 37,475 B (the compact shell and P1's views)       |
| A phone's precache                                      | every built file (the import worker, the editor)      | 13 files, 426.8 KB gzip, no forbidden source      |
| Booth computer: every script but the workers            | 1,837.3 KB (580.0 KB gzip) in 6 files                 | 1,849.6 KB (597.0 KB gzip) in 33 files, preloaded |
| Booth computer: DOMContentLoaded                        | 295 / 209 ms                                          | 153 / 174 ms                                      |
| Booth computer: OK on the PIN to the live view          | 380 / 293 ms                                          | 292 / 367 ms                                      |
| Booth computer: first editor open                       | 34 / 33 ms                                            | 36 / 38 ms                                        |
| Booth computer: first Settings open                     | 313 / 313 ms ("Loading…", the `React.lazy` fallback)  | 20 / 13 ms                                        |
| iPad: first editor open                                 | 134 / 127 ms                                          | 134 / 153 ms                                      |
| iPad: PIN tapped 1.5 s after load, first tap to Library | 843 / 923 ms                                          | 695 / 926 ms                                      |

With the PIN tapped the instant the page has loaded (a script, not a person) the iPad reaches the Library about
150 to 230 ms later than `d0f49cb` (medians 1,049 / 1,093 against 870 / 822 ms): the regular pages it preloads
evaluate during that sign-in, where `d0f49cb` evaluated them inside its entry before the sign-in screen showed;
from the navigation's start to the Library it is the same (2,600 / 3,080 against 2,721 / 2,967 ms with the
pause). Throttled 4G timings ("interactive ≤ 3 s", "Opening a song") are P1's (§9).

## 8. Testing

Following design/23.

- **Playwright projects** beside the iPad ones (`playwright.config.ts`): `webkit-iphone` (390x844, touch,
  iPhone descriptor) and `chromium-android` (360x800, touch, Pixel descriptor, `?profile=edit` because
  desktop Chromium has Window Management), both on `e2e/phone/*.spec.ts`; and `chromium-tablet` (an
  Android tablet at 800x1280) running the iPad specs, since Android tablets and unfolded foldables get the
  regular layout and it has only been tested in WebKit. Each spec starts its own hub, as the iPad specs do.
  CI's single job already runs about 30 minutes of its 45 (#24's run took 30 min 41 s), retries once and
  runs on a 2-core runner, so the phone projects get their own job or shard, with the CI-scaled timing
  bounds the other specs use.
- **Layout**: on every compact route `scrollWidth <= innerWidth`, every pane's `scrollLeft === 0` after
  focusing each field (the 360 px Library pans today, §Today), every visible control at least 44 px (the
  audit editor-ux adds for the iPad, `e2e/ipad/touch-targets.spec.ts` in PR #23, run on the compact routes
  too), the Live now strip, the tab bar and the save bar inside the visual viewport (also with the keyboard
  open), sheets within 360 px; 844x390 stays compact; the full profile's screenshots are unchanged, also in
  a window under 500 px tall. The compact layout never mounts `SlideCanvas`, the floating bar or the Tune
  drawer, and never downloads the editor's chunk (checked from the network log).
- **Screenshot baselines** (the compact screens, 200% text, right to left) are recorded on the CI runner,
  as the renderer goldens are: hinting differs between a laptop and the runner, and WebKit's screenshots
  differ from Chromium's more still.
- **Flows**: browse Plans; open a plan, a song and a slide preview on every screen (a loop shows nothing on
  the Bottom-Third Stream; a deck slide's `bottomThirdText` wins there); search by title, by a lyric line, by
  a CCLI number and by an unvocalised Hebrew word; fix a lyric line, save, undo, save, restore from History
  (no revision body fetched until Preview); split a formatted verse at the caret and auto-split a four-line
  verse, then reload: numbering and bold on the right letters, no "1. 1."; add a translation line under each
  line; hide a slide in this service and everywhere; duplicate a slide (the "used in N plans" step); add a
  song to a plan with an order for this service; reorder by the move buttons and by dragging; set a background
  for this service on a ProPresenter song with per-slide backgrounds and color backdrops and see it on every
  slide; upload a JPEG fixture and use it; add an announcement from a template into this service's deck; new
  song from pasted text.
- **Conflicts**: a second client saves the same song (different slides: merged; same line: the sheet); a
  second client reorders the plan (operations re-applied); a lost save answer (route aborted after the hub
  applied it: no duplicate item, no conflict); a 423 while editing (draft kept, offered after End service);
  a save during goLive (the version message); a deleted song (save as new).
- **Drafts**: the page is closed with no `beforeunload` (Chromium `Page.close`, WebKit context close) one
  second after typing; the draft is offered on reopening.
- **Offline**: with the network blocked the app loads from the shell and IndexedDB, previews show from
  `ordo-phone`, the freshness line shows, edits become drafts, plans are read-only; with the clock moved 15
  days the copy asks for sign-in; a `401 pin-changed` wipes it.
- **Lifecycle**: Chromium `Page.setWebLifecycleState` frozen then active; WebKit `pageshow` with
  `persisted`; the session expiring mid-edit.
- **Live boundary**: a `light` session's `live.event`, `/actions`, `/live/events`, every `DELETE`, fonts,
  themes and theme revisions, imports and settings writes are refused; a capped save that adds, changes or
  removes `Slide.midiCues`, or changes an item's `audioMediaId` or `countdownTimer`, is
  refused with the field named, and one that leaves them alone is saved; a forced `?profile=full` on the touch
  projects stays `edit`; a capped sign-in clears the device cookie; a live plan can be edited (design/39 §6); the Live now
  strip never contains slide text; a media upload while live makes no output refetch its config. (P0 as
  built, the hub side measured by `e2e/phone/live-boundary.spec.ts`: a phone signed in with the operate PIN
  during a service gets 403 `cap` for `/live/events`, `/actions`, a `DELETE`, a settings write, a font, a
  theme and an import, `forbidden: cap` for a socket `live.event`, `bye forbidden` for `hello operate`, 403
  `cap` with `field: 'midiCues'` for a cue change, no device cookie, a one-hour session and a summary without
  `liveLabel`; at `d0f49cb` all sixteen checks fail. The rest are unit and route tests:
  `apps/hub/test/phones-*.test.ts`.)
- **Readiness**: each finding of §5.2 from a fixture; attaching a processing video within 12 hours is
  refused; the free-space floor (a small test volume) refuses an upload with 507.
- **Hub**: renditions made and backfilled (never while live); deferred heavy jobs while live; location
  gone from stored originals and delivery files and a portrait photo upright with the right size; plan
  revisions and restore (423 while live); retention caps; write budgets; `view` redaction in snapshots,
  `?since=` and `/files`; the global bucket ignoring LAN addresses; `Origin` refusals. (P0 as built: deferred
  heavy jobs measured by `e2e/phones-live-load.spec.ts`: with Phones on, a phone's video uploaded during a
  service stays `uploaded` with its job waiting, is ready within the grace after End service, and the live
  output makes no config request for it or a photo; at `d0f49cb` the video transcoded during the service and
  the output refetched its config six times. The LAN bucket and `Origin` refusals: `phones-rate.test.ts`,
  `phones-origin.test.ts`.)
- **Text**: line-break positions per paragraph in WebKit and Chromium agree over the fixture library
  (§3.8): synthetic fixtures plus the committed public decks of `golden-pptx/` (worship and sermon text,
  bilingual, pinyin, Spanish); the list of disagreements is the gate's evidence. A WebKit golden draws a
  feathered and a shadowed ProPresenter picture.
- **Passes (P3)**: each cap opens only its routes; a claim code works once and not after its time; the
  claim and PIN buckets are independent; a passkey assertion creates a session (WebAuthn virtual
  authenticator in Chromium); revoke closes sockets within 1 s and the phone wipes its copy.
- **Accessibility**: axe on every compact screen; screenshots at 200% text and with an RTL UI language; a
  manual VoiceOver and TalkBack pass at each gate.
- **Devices**: the gates run on real phones: the two newest major iOS versions and the oldest one the
  volunteers use, and a current Android Chrome (§12).

## 9. Milestones

Nothing here changes the live path of the booth computer before the first service. The hub parts of P0 land after
the first live service (milestones.md "After the first service"), on a weekday, each behind its own test;
every phase ships behind the setting `phones.enabled` (design/24: feature flags are settings), off by
default. In P0 the switch gates what would change the booth computer's flows: the `x-ordo` check of full sessions
and the pacing of every heavy job. The rest of P0's hub lane is always on (the caps and capped sign-ins, the
`Origin` check, the LAN bucket and the attempt counted before its verify, the live font lock, the narrower
`affectsContext`, one stringify per delta), because each part leaves the booth computer's requests and answers as
they were or only takes work away from the outputs, and each has its own test that says so (§16 "The switch",
"Repair round 1"). The compact shell alone changes nothing for the full profile
(its screenshot tests say so) and may land earlier, as may the fail-closed default of the route caps (every
route declares its lowest cap; until a route does, capped sessions are refused), which costs nothing while no
session is capped. Each gate includes a rehearsal service with phones in use.

Since the revision against main, P0 also carries the 44 px rule on the compact layout and the code split
(the editor lazy, §3.1, §7), and P2's words editor is the Lyric Script's operations, which editor-fixes
first makes write through `editText` (§2.7). #24's own touch-target regressions on the iPad are fixed in PR
#23 by editor-ux, before any phase (§16).

| Phase                              | Ships                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                | Exit criteria                                                                                                                                                                                                                                                                                                                                                                                                                                                                                          |
| ---------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| **P0. A phone is safe to sign in** | Caps (`light`, `view`) at every route, failing closed; capped sign-ins never remembered; `Origin` and header checks; LAN out of the global bucket; live fonts locked; narrower `affectsContext`; jobs paced while live; one stringify per delta. The compact shell on main's flex column (tab bar instead of the nav, `.page` the one scroller), layout class, sheets, sign-in; every compact control at least 44 px; the editor, Setup and settings out of the compact bundle (≤ 300 KB gzip as the target, §7; the CI gate is 600 KB since 2026-11-20); the phone and tablet Playwright projects                                                                                                                                                                                                                                                   | Every compact route passes the layout and 44 px checks in WebKit and Chromium; the compact first load is at most 600 KB gzip (the CI gate since 2026-11-20, 300 KB until then; the 300 KB stays the target, §7) and fetches no editor chunk; the full profile's screenshots are unchanged; every refusal test of §8 "Live boundary" passes; a 500 MB video uploaded during a rehearsal service waits for End service, a photo upload makes no output refetch, and the outputs report zero missed vsync |
| **P1. The library in your pocket** | Plans, Plan with readiness, Library with bottom search, Song or deck (Words and Slides), slide preview on every screen through the Stage lens (Audience, Bottom-Third Stream, Stage; the loop rules and `bottomThirdText`), Media grid, More; `venue` and `library.poke`; the view cap, view PIN and redaction; renditions and backfill; lazy fonts by family and script; Keep offline, expiry and wipe; gzip; `serviceTime`; search folding; the string catalog and `dir="auto"`; the WebKit line-break test; split DNS in design/22                                                                                                                                                                                                                                                                                                                | The worship lead and two tech volunteers find any song in under 10 s, read Sunday's plan in airplane mode, and confirm on five real slides (main, lobby, stream, stage) that previews match the screens, or the line-break note shows where they do not; a musician reads the plan with the view PIN and sees no deck notes; budgets of §7 met at the venue with the church's library; a phone on church Wi-Fi reaches ordo                                                                            |
| **P2. Light changes**              | Words editor on the Lyric Script's operations through `editText` (text, split at the caret, Auto-split into 2-line slides, the stream tag, arrangement steps, merge, find and replace, stage notes, hide, duplicate), drafts, History and restore (revision summaries, bodies on Preview only); Plan editing with operations, rebase, plan revisions and retention caps; per-service order, hidden slides (after the item-entry fix) and background override; the "Hidden everywhere" rename; the per-field caps (`midiCues`, item music, countdown; the hub refusal lands in P0); camera-roll uploads with Inbox, location removal, Wake Lock and Android share; templates; new song from text; conflict sheet; `updatedBy`; write and upload budgets; the free-space floor; on the booth computer the marks, readiness and `PlanEditor` operations | The scripted conflict, lock and readiness scenarios pass end to end; in a usability session the worship lead does every light change of the direction one-handed on her own phone; during a rehearsal service 20 phones browse and two upload and save, with the §5.3 gate met; no 423 bypass in any test                                                                                                                                                                                              |
| **P3. Phones for the whole team**  | Passes with passkeys (`view`, `light`, `upload`), QR and invite claims, Settings → Phones on the iPad and the booth computer, labels in History and the marks, socket caps per pass, wipe on revoke; ADR 0015                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                        | A band of eight reads the plan on view passes for two weeks; revoking a pass closes its sockets within 1 s and wipes the copy on its next contact; the pass tests pass; the external scan (milestones 3.10) is repeated                                                                                                                                                                                                                                                                                |

_Revised 2026-12-25 (owner): editing comes before band access, and Decks before Booth. §17.2 has the order._

**The P0 rehearsal (hub side, as built).** Turn **Protect the hub during services** on in Settings → PINs and phones
(owner question 11), run a rehearsal service on the booth computer with its outputs, and beside it `pnpm soak
--phones 20 --upload-video 500 --upload-photo --minutes 60` (design/23 "Soak test"): 20 capped phones with a
socket each and the Live now poll, one uploading a 500 MB video and a photo during the service. It passes with
zero missed frames on every output, the video waiting for End service (`waited`), no output config refetch and
no refused phone request; real phones in the room do the same by hand. A two-minute smoke of the same
(`--phones 3 --upload-video 50`) runs headless on any machine.

**P0 status (integrated 2026-11-14).** Where each exit criterion is checked, and what is still open:

1. _Every compact route passes the layout and 44 px checks in WebKit and Chromium_: `e2e/phone/shell.spec.ts`
   (`layoutChecks` with the shared audit, no exceptions) on `#/library`, `#/library/media`, `#/plans`, a
   plan, a presentation's previews, the sign-in and every sheet, in `webkit-iphone` (390x844, 390x664, 844x390,
   320x568) and `chromium-android` (360x800), and at 200% root text. Open: the bars inside the visual
   viewport with the keyboard open (a device check at the gate).
2. _The compact first load is at most 600 KB gzip (the CI gate since 2026-11-20, 300 KB until then; the 300 KB
   stays the target, §7) and fetches no editor chunk_: `e2e/phone/split.spec.ts`
   (the built assets a phone fetches, no forbidden source, no thumbnail worker or font before a preview,
   `#/edit` and the settings routes fetch no chunk, Request Desktop Website never mounts the editor, the
   precache holds no forbidden file) in both phone projects, and `tools/bundle-report.mjs --check` (the
   compact first load against 600,000 B gzip, no compact violation). The budget is the gzip size of those
   files; the hub serves them uncompressed until gzip ships in P1 (§3.4, the P1 row), so a P0 phone downloads
   about 0.9 MB raw on a cold load.
3. _The full profile's screenshots are unchanged_: the 34 A/B screenshots against `d0f49cb` (the full profile at
   1280x720, 1024x768, 1280x480 and 600x900; the iPad in both orientations), `e2e/layout-class.spec.ts`,
   `e2e/split-full.spec.ts` and the existing chromium and iPad suites.
4. _Every refusal test of §8 "Live boundary" passes_: `apps/hub/test/phones-routes`, `phones-ws`,
   `phones-fields`, `phones-sessions`; `e2e/phone/live-boundary.spec.ts` in both phone projects, signed in on
   the keypad; `e2e/phone/split.spec.ts` (a forced `?profile=full` stays edit); `e2e/phone/shell.spec.ts` (a
   capped, unremembered sign-in; no Edit control and no slide text on any compact route); `phones-context`
   and `e2e/phones-live-load.spec.ts` (a media upload while live refetches no output config). The phone specs
   also fail on any refusal a compact screen meets (`watchRefusals`).
5. _A 500 MB video uploaded during a rehearsal service waits for End service_: `apps/hub/test/phones-pacing`,
   `e2e/phones-live-load.spec.ts` and the soak smoke here (`waited`). Open: the 500 MB video at a rehearsal
   service (the owner's gate, the procedure above).
6. _A photo upload makes no output refetch_: `phones-context` (no library delta to an output, three at
   `d0f49cb`) and `e2e/phones-live-load.spec.ts` (no `/output/config` request between Go live and End service).
7. _The outputs report zero missed vsync_: printed by `e2e/phones-live-load.spec.ts` and the soak, asserted only
   with `ORDO_E2E_REAL_GPU=1`; unproven until the rehearsal with real outputs. The soak counts from a sample
   taken before the phones sign in, runs the uploads beside its GO loop and fails on a missed or late frame
   while they run (its "While the phones uploaded" section; repair round 1).

## 10. What a phone must never do

1. Send anything on the live path (`live.event`, `/actions`, `/live/events`, `preview`, `live.adopt`,
   `rtc.signal`), run `LiveCore`, or be forced into the full profile.
2. Hold the operate role, an output or stage token, or an output or stage URL.
3. Open Setup or Screens, send or clear the Banner, change settings, looks, themes, fonts or PINs, or issue
   passes.
4. Delete presentations, plans, media or fonts.
5. Import PowerPoint, PDF or ProPresenter files.
6. Edit slide layout on a canvas (at the Decks launch too; §17.3 says what may follow), or change a slide's MIDI cues or lighting trigger or an item's music, countdown or background
   carry-over.
7. Send a change the person did not tap, or replay one after a reconnect.
8. Start a heavy job or a large upload while a service is live, or attach media that is not ready within 12
   hours of a plan's service.
9. Show slide text, the next slide or timers of a running service.
10. Ask for a PIN in a link, or keep a library copy after sign-out, a PIN change or revocation.
11. Bake decoration plates (M9) or start any other heavy rendering job for the venue.

## 11. Not now

Each item is out of scope by the tech lead's direction. The second column says why; the third what it would
need if the church wants it after the first service.

| Not now                                                             | Why                                                                                                                                                                                     | What it would need later                                                                                                                                                                                                                         |
| ------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| **Live control from a phone** (GO, Next, Back, clears, logo, jumps) | The booth computer is the authority. `next` and `prev` are relative and double-advance on a retry; a hub applying phone commands would break the fallback bus and the hold (design/17). | An ADR for requests relayed to the booth computer's core, which decides them like a Stream Deck press: absolute intents with an expected position, a short expiry, no replay, a visible owner, scoped grants claimed at the PC, a rehearsal gate |
| **A phone remote or clicker**                                       | The same, and the worst stories in other products are remotes fighting the booth and stale presses after a phone wakes                                                                  | The same ADR, grants scoped to one item ("this sermon only"), and a guard against the PC's own keys pressing the same intent                                                                                                                     |
| **Confidence or stage view on a phone**                             | Live state on phones needs honest freshness, Wake Lock and load caps; reusing the stage token would supersede and close the stage screen (`ws.ts:386-394`)                              | One bounded projection of the live state from a pure function, cached per variant and capped, sent from the live process, and a rehearsal gate with output telemetry                                                                             |
| **Audience lyrics feed**                                            | Lyric licensing on personal devices is unanswered; a crowd must never reach the live process                                                                                            | The church's license answer, then a separate supervised feed process on its own port and hostname, LAN-only and live-only by default, songs only, no history                                                                                     |
| **Messages to the booth**                                           | They land on the volunteer's screen during a service                                                                                                                                    | A relay to operate sockets that changes nothing until the volunteer acts, never takes focus, rate limited                                                                                                                                        |
| **"Where are we" for greeters, run of show**                        | A service-time view of live state                                                                                                                                                       | The projection above                                                                                                                                                                                                                             |
| **Live look-ahead for interpreters**                                | It follows the live slide                                                                                                                                                               | The projection above with a whole-song variant. Before Sunday, interpreters read the plan (P1)                                                                                                                                                   |
| **Presence** ("Maria is editing")                                   | A fan-out on the live process for every open editor; merges and operations already handle collisions                                                                                    | A message on editor sockets, coalesced per presentation, once P2's load measurements leave room                                                                                                                                                  |
| **Chord charts**                                                    | `Section.chords` is per section and the parser drops chord positions (`lyrics.ts:318-328`)                                                                                              | Chords stored per lyric line, importer updates, then a chord view in Words                                                                                                                                                                       |
| **Imports on a phone** (PowerPoint, PDF, ProPresenter)              | Heavy jobs refused while live, and the import report needs a bigger screen (design/15 "PowerPoint imports")                                                                             | Built for Decks (§17.11): PowerPoint and PDF as new decks. ProPresenter and importing again stay on a computer                                                                                                                                   |
| **Canvas layout, themes, looks and fonts on a phone**               | Precision work on a 160x90 slide (§Today), and looks reach the screens' config                                                                                                          | Nothing planned: a tablet or computer does this                                                                                                                                                                                                  |
| **Offline plan editing and background sync**                        | A plan change applied days later can undo someone else's rebuild                                                                                                                        | Operation-based sync with a review step ("3 changes from Tuesday: apply?")                                                                                                                                                                       |
| **Push notifications** ("the plan changed")                         | A push service and the WAN; on iOS only for installed apps                                                                                                                              | A Web Push sender in the library process, opt-in per phone, never on the live path                                                                                                                                                               |
| **"Show until" dates on announcement slides**                       | A date rule in cue building for one convenience; per-service decks (§2.10) avoid most stale slides                                                                                      | A slide or item field honored by `cues.ts`, with goldens                                                                                                                                                                                         |
| **A native app**                                                    | Separate apps fall behind; the web app from the same image stays current through the version guard                                                                                      | Nothing planned                                                                                                                                                                                                                                  |
| **User accounts**                                                   | ADR 0010; passes name devices without accounts                                                                                                                                          | An ADR replacing ADR 0010 (milestones.md lists cloud sync and accounts as a later candidate)                                                                                                                                                     |

_Revised 2026-12-25: user accounts are built (design/34). A phone as the clicker of a speaker's own show in Decks is
a someday idea (§17.7); live control of a service from a phone stays out._

## 12. Open questions for the church

_Answered since (owner, 2026-12-25): question 1, whoever may edit a deck on a computer may edit it from a phone, and
passes do not come first; question 2's timing, musicians come last; question 13, Google sign-in covers most of what
passes were for. Questions 17 to 21 came with §17._

1. **Who edits from a phone?** Everyone with the edit PIN (P0 to P2), or only named phones with passes (P3)?
   Should P3 come before P2?
2. **Musicians**: do you want the view PIN in P1? Should their phones see sermon and announcement decks
   with or without slide notes (default: without)?
3. **Licensing**: does your CCLI (or local) license cover song words kept on team members' own phones for
   rehearsal, or must the offline copy be limited to the next plan?
4. **The last hour**: should phone changes to the next plan in the hour before its service be warned (the
   default), blocked, or neither? Is 12 hours right for the "media must be ready" rule?
5. **Service times**: what are your service times, and do you hold more than one service on a day?
6. **Templates**: who makes the announcement templates, and which do you need (event, notice, photo with
   caption, welcome)?
7. **Photos of people**: what is your consent policy for photos from personal camera rolls, children above
   all? Is the Inbox (hidden from musicians until an editor approves) enough?
8. **Phones in use**: which iOS and Android versions do your volunteers have? That sets the oldest version
   tested.
9. **Offline copy**: is 14 days without contact the right limit before a phone hides its copy?
10. **History**: is "newest 50 or 30 days, at most 200" enough for songs and plans, or should plans keep a
    year?
11. **The NAS**: which model is it (CPU cores, free space)? It decides whether the 25 MB threshold, the job
    pacing and the free-space floor are enough while a service runs.
12. **Church Wi-Fi**: can the router or DSM answer the ordo hostname with the NAS's LAN address (split
    DNS)? Who looks after the router?
13. **Passes**: is a passkey (Face ID or fingerprint) acceptable to your team, and is a new dependency on
    the hub for it acceptable? Are 90 days unused and one year in total right? Who reviews the list when
    volunteers leave?
14. **Languages**: which languages should the phone screens speak first, and is one of them right to left?
15. **Wrong PINs on church Wi-Fi** (P0 review): each address on the venue's network gets 5 tries per 15
    minutes and the network as a whole has no ceiling, so a guest who keeps changing address keeps guessing.
    Should the LAN get a shared ceiling too (for example 200 failures per 15 minutes), knowing it would lock
    out the booth computer and the iPads that sign in during an attack unless they are remembered devices?
16. **Plan saves from phones before P2** (P0 review): no P0 screen writes, but a phone's session may save a
    whole plan, and plans have no history until P2. Keep plan saves to the booth computer and the iPad until P2's
    plan revisions (the default proposed), or allow them now?
17. **Booth's lyrics and the Decks launch** (§17.2): one after the other, or side by side? _Default: Decks first._
18. **Hide and duplicate slides** (§17.3): at the Decks launch, or later? _Default: at the launch; both operations
    exist._
19. **Bent text** (§17.5): may Bend stay on computers, since a phone does not load the code that draws it? _Default:
    yes._
20. **A waiting draft before Go live** (§17.4): should Booth be warned? _Default: yes, with the person's name and never
    a private deck's title._
21. **The preview while typing lyrics** (§17.6): away while the keyboard is up, as in Decks? _Default: yes._

## 13. Risks

1. **A phone blocks the next service** (media not ready, an offline copy no longer complete, a change
   minutes before). Mitigated by readiness on both screens, the 12-hour rule, job priority for the next
   plan, the PC's "download again" line and the free-space floor.
2. **Phones load the live process during a service.** Mitigated by pokes instead of deltas, pushes instead
   of polls, budgets while live and socket caps; the rehearsal gate with real phones and the real library
   decides.
3. **A lost phone exposes or erases.** Mitigated by the `light` cap, the 14-day expiry, wipe on PIN change
   and revocation, and passes with passkeys in P3.
4. **Edits do nothing or change too much.** Mitigated by the true background override, per-service order
   and hidden slides as one plan write, and the "used in N plans" step for song-wide changes.
5. **Previews are not as they will look on an iPhone** (WebKit text measurement, a late font, a
   rendition). Mitigated by the line-break test, the honest labels and the same rasterizer.
6. **Scope and timing**: about fifteen hub changes on a system that has not run its first service.
   Mitigated by landing hub changes after the first service, one per weekday, each with its test and the
   `phones.enabled` switch.
7. **More people asking for the edit PIN** before P3. Mitigated by the view PIN in P1.
8. **The Live now strip grows into a service view.** Held off by the `venue` message having no field for
   it, by §10 item 9 and by §11: any service-time feature needs its own ADR.
9. **A second set of views to maintain.** Mitigated by shared stores and operations (no second save path)
   and the phone projects in CI.
10. **PIN guessing on church Wi-Fi.** Each address's 5 tries are counted before the PIN is verified, so a
    burst gets no more; but with LAN addresses out of the hub-wide bucket, a guest who changes address (IPv6
    link-local and ULA too) gets 5 more per address, about one try per Argon2 verification. Mitigated by the
    6 to 12 digit PINs, the logged lockouts, split DNS (which keeps phones on their own addresses) and passes in
    P3; owner question 15 decides a shared LAN ceiling.
11. **A lost phone empties a plan.** A `light` session may save a whole plan before P2 (no P0 screen writes
    one), and plans have no revisions until then. §4's row "A lost phone empties a plan" holds the threat and
    the restore from a backup; owner question 16 decides whether plan saves move to `full` until P2's plan
    revisions.

## 14. Documents to update with each phase

| Document                                                 | Change                                                                                                                                                                                    |
| -------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `design/15-operator-app.md`                              | "iPad editing" gains "Phones": the layout class, compact views, capped sign-in, the forced-profile guard, plan operations, the PC's marks; "Touch" names the compact layout's 44 px audit |
| `design/11-domain-model.md`                              | The item fields, the background override, `updatedBy`, `serviceTime`, `Media.preview`, plan revisions, the tag conventions                                                                |
| `design/12-hub.md`                                       | Caps, pokes and `venue`, renditions, gzip, plan revisions, job pacing, upload hygiene, the free-space floor, budgets; passes in P3                                                        |
| `design/13-protocol.md`                                  | `venue` and `library.poke`                                                                                                                                                                |
| `design/21-security.md`                                  | Caps per route, `Origin` checks, the LAN exemption, `view` redaction and file scope, the corrections of §4; passes and WebAuthn in P3                                                     |
| `design/22-deployment.md`                                | Split DNS for church Wi-Fi                                                                                                                                                                |
| `deploy/README.md`                                       | The PIN lockout as built (P0: LAN addresses out of the hub-wide bucket, attempts counted on arrival)                                                                                      |
| `design/23-testing.md`                                   | The phone and tablet projects, their CI job and the phone gates                                                                                                                           |
| `design/24-repo-conventions.md` "Bundle budget"          | The compact path's budget (600,000 B gzip since 2026-11-20, 300 KB before) beside the initial chunk's                                                                                     |
| `prd/03-editor.md`, `prd/09-security-and-remote-prep.md` | "On a phone"; caps, the view PIN and passes as credentials                                                                                                                                |
| `milestones.md`                                          | P0 to P3 with their gates                                                                                                                                                                 |
| An ADR of its own (P3)                                   | Device passes for phones, if they are still wanted beside accounts: scoped, revocable, never live, never tokens (ADR 0015 went to the live adjustments)                                   |
| An ADR of its own (§17.4)                                | Drafts kept on the hub: whose they are, who may read them, how long they wait                                                                                                             |
| `design/31-decks-app.md`, `prd/11-presenting-decks.md`   | The Decks launch of §17.3 as built                                                                                                                                                        |

## 15. Changes after the completeness review

The review of the synthesis (2026-11-07) found claims the code contradicts and gaps. What changed:

- **Live now showed slide text**: the strip used `liveLabel`, the first text of the live slide. Now the
  `venue` message has no such field (§2.2, §3.3), and a test checks the strip.
- **"Phones add no live-process work"** was wrong: the live process is the front door. Now §5.3 lists the
  cost, capped sockets get pokes, Live now is pushed, the double stringify goes, writes have a byte budget
  while live, and the rehearsal gate measures it.
- **Media writes refetched output config** whenever no logo was set, and **fonts could be deleted** under a
  service: `affectsContext` is narrowed and live fonts are locked (P0).
- **"Background for this service" did nothing** for songs with per-slide backgrounds: the item background
  becomes a true override (§3.5).
- **An arrangement for this service was two non-atomic writes**: it is now the item's `sections`, one
  plan write. Hide and duplicate on a song are no longer silently song-wide (§2.7, §3.5).
- **`savedBy` was not in the library copy**: `updatedBy` is added (§3.5).
- **"Nothing is deleted from a phone" held only in the UI**: the hub's `light` cap refuses deletes, fonts,
  themes, imports and folders (§3.2).
- **The offline copy had no limit** and sign-out kept it: the 14-day expiry and the wipe rules (§3.10).
- **"Remember off" did not end 12-hour sessions**: capped sign-ins clear the device cookie.
- **The pass cookie and table names were taken**: `ordo_pass` and `passes`.
- **The CSRF claim did not match the code**: `Origin` and header checks are now a P0 change.
- **The cap leaked through the layout**: the compact layout needs a non-full profile, and the cap comes
  from the screen size, not the viewport (§3.1, §3.2).
- **Moving output tokens** was not needed for phones (edit sessions never receive them) and touched the
  booth computer's launch path: dropped.
- **Split DNS** is an install item (§5.4). **Search folding** uses `\p{Mn}`. **Pixel-equal previews** became a
  line-break test with an honest label (§3.8). **Service times** and the venue's time zone are added.
  **Stage previews** follow the plan's order. **Booth computer changes** are listed with their tests (§3.12).
  **Save time** is budgeted by body size, with compressed bodies.
- **Gaps covered**: readiness and the next service (§5.2), the free-space floor, drafts written as you type,
  revision caps, restoring a plan that names deleted items, templates into a per-service deck, the view PIN
  for musicians, passkeys for passes, issuing passes away from a running service, the missing states
  (§2.12), the phone platform items (§3.11), focus in sheets, Voice Control, pinch zoom, mirrored
  controls, fonts by script, the catalog gap, location removal from originals with a backfill, the Inbox,
  file scope for `view`, the claim bucket and `/health`.
- **Not taken**: presence and "show until" dates are in §11 with reasons; the booth computer's plan editor,
  not the Go live area, carries the marks.

## 16. Revision against main (2026-11-13)

Main gained the owner's PRs #2 to #25 after this design was written against `8ea4456`. The revision
re-measured phones and the iPad on main's build (`bd9dbcd`, §Today) and re-checked every file and line
reference. What changed:

- **Words.** The owner's names for screens and pages (Audience, Stage, Bottom-Third Stream, Banner,
  Screens, Setup, Lyric Script) replace "main screen, lobby lower third, stream key" (Words, §2.5).
  Mockups 05, 06 and 08 were redrawn.
- **The shell.** `.app` is a flex column and `.page` the scroller, so the old root fix is gone; the nav is
  cut instead of widening the page, and the compact layout replaces it with the tab bar (§2.2).
- **What #24 changed on coarse pointers.** A touch device keeps the docked layout (`EditorView.tsx:523`,
  `:527`); the floating bar never shows on touch (`:960-961`) and the touch object tools stay
  (`objectToolsSpot`, `views/editor/touchGeometry.ts`); the coarse `.editor.canvas-first` rules
  (`styles.css:2219-2235`) never apply; the Stage lens dock and the 4-screen tray sit under the stage; Find
  is a fixed 324 px card; History is 760 px wide. The compact layout uses none of these, apart from the look
  previews (§3.1, decision 21).
- **Library rows** link to the editor; on the compact layout they open `#/view` (§2.4). **Songs** open on
  the canvas on touch; the compact layout opens the words editor (decision 5).
- **The words editor** is the Lyric Script's operations (split at the caret, Auto-split, the stream tag,
  arrangement steps) once editor-fixes makes them write through `editText` (§2.7).
- **Previews** reuse #24's Stage lens at tile width and follow the screens' rules: `presentationKind`,
  `bottomThirdText`, scripture straps and the loop rules (§2.5).
- **History** lists revisions without their bodies on a phone, with caps on the revision routes (§2.11,
  §3.4).
- **Caps** gained theme revisions, `Slide.midiCues` and the item fields `audioMediaId`
  and `countdownTimer`, enforced per field on whole-document saves (§3.2); stored client scenes are not for
  `view` (§3.4); `health.summary` is for operate sockets only (§3.3); plates are never baked on phones
  (§3.2, §5.2).
- **The naming clash** of main's "Hidden in service" pill with per-service hiding, and item-entry effects
  against `hiddenSlides`, are settled before P2 (§2.5, §3.5).
- **Bundle**: 1,713.5 KB, 535.2 KB gzip on main against the 300 KB compact budget, with what the split must
  cut (§7).
- **Phases**: touch targets and the code split are in P0, the words editor's reuse in P2 (§9).

**#24's regressions that touch phones and tablets.** Both are among the ten regressions of #24 verified on
`1764e05` with a failing Playwright spec each, fixed in PR #23:

- **The canvas-first top bar at 1024 px.** At 1024x768 the top bar's Slide, Presentation, Tune and Full
  screen are off-screen and cannot be reached: the bar is one `nowrap` row (`styles.css:981-991`) in an
  editor that clips (`:972-980`), and it needs about 1,250 px. A booth computer at 1024 px meets it, and so does
  an iPad with a Magic Keyboard or a mouse, which reports a fine pointer and gets the canvas-first layout.
  **Fixed by editor-ux** (PR #23): below about 1,250 px the three triggers fold into one Panels menu and the
  title gives way, and the right zone wraps if it still does not fit (`e2e/editor-fit.spec.ts`).
- **Touch targets.** On the iPad the selected slide card's Duplicate, + Like and Visible are 22 px, the
  lens pills 24 px and the paint tabs 26 px, under design/15's 44 px, because #24's class rules beat the
  coarse rule (§Today counts 23 such controls in the docked editor). **Fixed by editor-ux** (PR #23): 44 px
  again on a coarse pointer for these and for the arrangement pills, section buttons, drawer tabs and the
  picker's chips; the dead coarse canvas-first rules removed; and an iPad audit of every visible control in
  both orientations (`e2e/ipad/touch-targets.spec.ts`).

Two more findings of §Today are fixed in the same PR without being counted as regressions of the layout:
editor-fixes docks the Find card in the stage pane, so it no longer covers the touch toolbar, and makes the
Lyric Script's splits cut at the caret and keep the song's own text (§2.7, `e2e/editor-script.spec.ts`). The phone's own
problems (the 160x90 slide, the 18 px script fields, the cut nav, the panned Library) are this design's P0
and P2, not fixes to the iPad layout.

### P0 as built

Where this differs from the text above, this is what the code does. Three lanes built P0 from `d0f49cb`: the hub
(branch `p0/hub`), the code split and then the compact shell (branch `p0/client`); `p0/integrate` merges them
(`057a53e`, `24ceacb`) and wires them together (the last group below).

**The hub** (branch `p0/hub`):

- **Caps at every route, failing closed.** Every route declares its access role and the lowest cap it
  accepts (`view`, `light`, `full`); the process does not start with a route that declares none, and at run
  time a missing cap means `full`. A capped session's cap is checked before its role, so a phone on an
  operate route gets 403 `cap` (`need`, and the message the phone shows), never `forbidden`. Full sessions,
  tokens and anonymous callers never meet the check. The table is `apps/hub/test/phones-routes.test.ts`.
- **Capped sessions live in a side table** (`capped_sessions`, migration 11), not "on their row": a hub
  downgraded past it never finds a capped cookie (401). Role `edit` whatever PIN matched, one hour sliding,
  never remembered (the device cookie is cleared and its row forgotten), ended by a change of the edit PIN
  (every phone, §4) or of the PIN it signed in with (repair round 1: before, an edit PIN change spared a phone
  that had typed the operate PIN). `POST /auth/pin { pin, cap }`; `GET /auth/me` carries `cap` and lists `caps` signed in or not, so a
  client sends `cap` only to a hub that grants it.
- **Per-field caps** on whole-document saves (`apps/hub/src/capfields.ts`): `Slide.midiCues`, `Slide.audio`
  and `Slide.durationMs` (repair round 1), `Slide.pptx`, `Presentation.source` (so a phone never queues a
  LibreOffice follow-up; a new presentation may name a typed source, `manual`, `paste` or `songselect`, with no
  file) and `Presentation.loop`, a plan item's
  `audioMediaId` and `countdownTimer`, action and timer items, media items' `loop`, `onEnd`,
  `audio`, and `PUT /media/:id`'s `loop`, `isBackground`, `audio`; checked only when the save's `rev` matches,
  so a stale save answers 409 as before. 403 `cap` names the `field` and the `slideId` or `itemId`.
- **WebSocket caps** (`apps/hub/src/caps.ts`): a capped socket sends `hello` (edit) and `time.ping`; a
  `live.event` is acked `forbidden: cap`, anything else above its cap is dropped; it never receives live
  state, health, signaling or previews, and gets the stripped `library.delta` until P1's `library.poke`.
  `welcome` is unchanged. `GET /live/summary` leaves `liveLabel` out below full.
- **Origin and `x-ordo`** on every API write: a present foreign `Origin` is 403 `origin`; `x-ordo` is needed
  from capped sessions always and from signed-in full sessions once **Phones** is on (403
  `x_ordo_required`, "Reload ordo: this page is older than the hub."). Every ordo client sends it.
- **The switch** `settings.phones.enabled` ("Protect the hub during services", Settings → PINs and phones, off by
  default) gates the full-session header here and the pacing of every heavy job (below); everything else of the hub
  lane is always on.
- **LAN out of the global PIN bucket** (`auth_global_failures`, migration 12): the 429 says `scope`
  (`network` or `everyone`). Each attempt is counted as a failure in the tick that checks the buckets and
  settled after its verify (repair round 1: concurrent guesses had all been verified).
- Measured by `e2e/phone/live-boundary.spec.ts` (all its checks fail at `d0f49cb`), `e2e/phones-writes.spec.ts`
  and `apps/hub/test/phones-*.test.ts`.
- **Live fonts locked**: `DELETE /fonts/:id` of a face the frozen live copy draws with answers 423 "This font is
  used by the live plan", in both processes (the live process reports the font ids with its locks).
- **A narrower `affectsContext`**: a media change touches the outputs' config, and the live process's copy, only
  when the settings name that media (the logo, a look's holding image; a schema walk over every settings key
  keeps the list whole). A photo upload sends an output no delta, where `d0f49cb` sent three. The `phones`
  settings key refreshes the live process's copy and reaches no output (repair round 1).
- **One stringify per library delta**, the tokenless copy only for a batch with the outputs' tokens; every
  socket receives the bytes it received before.
- **Jobs paced while live** (`pacing.ts`, `job_paced`, migration 13): with Phones on, every heavy job (video and
  GIF transcodes, document imports, LibreOffice's pictures) waits while live and for `ORDO_PACE_GRACE_MS`
  (2 min) after End service, with `Job.waiting: 'service'` and its media `uploaded`; a heavy job running at
  goLive is stopped and queued again without counting an attempt; light tools run at `nice 19` with one thread,
  and so do a phone's light jobs (an audio upload, a large photo) whatever the switch says (repair round 1).
  The paced scope (`reqctx.ts`, an `AsyncLocalStorage`) is entered by the library API's capped requests and by
  paced jobs only: the live process's routes never enter it, and a hub with no phone never does, so neither
  turns on Node's promise tracking (repair round 1). goLive and End service send clients only the jobs whose
  `waiting` changed, in one library change.
  With Phones off, a heavy job queued during a capped request (an upload, a resumable upload's completion, the
  PowerPoint follow-up a phone's save queues) waits all the same. A library restarted during a service keeps
  held jobs held. A tool whose job was stopped before it started no longer runs to its end.
- **The rehearsal**: `tools/soak --phones N --upload-video MB --upload-photo` (design/23 "Soak test"; §9).
  Measured by `e2e/phones-live-load.spec.ts` (at `d0f49cb` the video transcoded during the service and the
  output refetched its config six times).

**The code split** (branch `p0/client`, its first nine commits):

- **Layout class and phone class** (`apps/operator/src/lib/layout.ts`): `layoutFor(capabilityProfile,
compactViewport)` from `deviceProfile('operate')` (the device's capability profile, never the session's:
  the edit role gives every device the edit profile); `useLayout` once at the top of `App`, deferring regular
  to compact while the editor is open; `startLayout`/`applyLayout` in `main.tsx` before the first render;
  `html[data-layout="compact"]` on the compact layout only; `window.__ordo.layout`. `isPhone`
  reads `screen`, never the viewport; the page decides its phone class once (`thisIsPhone`, the integration's
  fix below). The forced-profile guard is in `profileFor`.
- **Routes** (`lib/route.ts` `pageFor`, `compactRedirect`): on the compact layout or on a phone (Request Desktop
  Website included; the shell adds a capped session) refused routes are decided during render and replaced, so
  their chunks are never requested; `#/edit/<id>` opens `#/previews/<id>` until P1's `#/view`.
- **The code split** (§3.1 status, §7 table): the page registry (`src/pages.ts`, no `React.lazy`), the startup
  preload and the booth computer's strict gate, the operate services in their own module, the import sites moved
  (`services/fonts.ts`, `components/ColorField.tsx`, `lib/planItems.ts`), the thumbnail worker and the
  document's fonts on first use on the compact layout, the service worker's precache by device class
  (`src/sw/sets.ts`, `src/sw/register.ts`), the bundle report's compact section and CI budget (300,000 B gzip, 600,000 B
  since 2026-11-20; `tools/bundle-baseline.json` `compact`), and `apps/operator/test/entry.test.ts`. Nothing under
  `views/editor/` changed. The full profile's 34 screenshots (Chromium 1280x720, 1024x768, 1280x480, 600x900;
  WebKit iPad in both orientations) are byte-identical to `d0f49cb`'s.
- **Where it differs from the plan**: `COMPACT_FORBIDDEN` applies to the page's files, and a compact worker must
  be the core or the thumbnail worker (the thumbnail worker draws with the preset geometry, the core worker
  holds the Stream Deck key renderer); the phone's service worker still serves every app file cache-first once
  fetched (it precaches the compact set only).
- **Projects** (design/23 "Projects"): `webkit-iphone` (390x844), `chromium-android` (Pixel 5 at 360x800) and
  `chromium-tablet` (Galaxy Tab S4 at 800x1280, the iPad specs), in the CI job `e2e-phones`. The Chromium
  projects model Android Chrome with `e2e/touchdevice.ts`, an init script that deletes `Navigator.prototype.hid`
  and `getScreenDetails`; measured on Chromium 1243, `getScreenDetails` is an own property of `window` (Window is
  a [Global] interface), so it is deleted there too. With it both projects detect the edit profile and a forced
  `?profile=full` meets the guard, so the `?profile=edit` fallback was not needed. Playwright WebKit reports a
  context's given `screen` (390x844 in a 980x2120 viewport), so the Request Desktop Website test runs; a real
  iPhone's `screen` under Request Desktop Website is still the device check of §3.2.

**The compact shell** (branch `p0/client`, after the code split; §2.2 and §6 have the status lines):

- **Frame** (`apps/operator/src/views/compact/`, the chunk `PAGES.compact`, the compact first load's start
  module): the Live now strip, the freshness line, the header with Back, `.page` as the one scroller and the tab
  bar (Plans, Library, Media, More), in `compact.css`, every rule under `html[data-layout="compact"]`, logical
  properties only. The booth computer and the iPad's regular layout never load the chunk (`e2e/split-full.spec.ts`,
  `e2e/layout-class.spec.ts`); the full profile's and the iPad's 34 screenshots are byte-identical to
  `d0f49cb`'s (three runs: 34, 33 and 34 of 34; the one difference of the second run was the key look's
  thumbnail on the 1024x768 Previews page, at most 23 levels in one channel, and the third run matched again).
- **Sheets**: every dialog on the compact layout (`components/Dialog.tsx`'s compact branch, the regular markup
  byte for byte as before): portalled, full width from the bottom, `#root` inert, Escape, focus back on the
  opener (the control pressed just before, where Safari did not focus it).
- **P0 tab bodies**, read-only and replaced by P1: the Library with its search, Media with the preview sheet,
  Plans and a plan, a presentation's previews one slide at a time through `LookPreviews` as it is. Their
  captions are `LookPreviews`' own ("Main screen", "Lobby / overflow lower third", "Livestream key"), not yet
  the owner's Audience, Stage and Bottom-Third Stream: P1's Stage-lens previews caption by role and look (§2.5),
  and `views/editor/` is not edited in P0.
- **Live now and freshness** from the 8 s `/live/summary` poll (`status` after two failures; immediate polls on
  `pageshow` and `online`), never the cue label; the last contact in `ordo.op.lastContact`.
- **Sign-in**: no Remember on a phone, `cap: 'light'` to a hub that lists it (else the PIN alone; one retry
  without `cap` when an older hub refuses it), the venue's host, the phone line, Safari's home-screen note, the
  lockout's end by scope; the one sign-out of a pre-upgrade uncapped session (`sessionStorage`
  `ordo.op.phoneSignIn`); Setup's note on a phone. `capOf` and `hubGrants` read `/auth/me` through the
  protocol's `SessionCap` and `AuthMeRes`, defensively (an unknown cap is `view`, a malformed `caps` grants none).
- **Strings**: `src/i18n` (`en.ts` in the entry: sign-in, Setup's note, the wait; `enCompact.ts` with the compact
  chunk), `t` with one/other plurals, `formatTime`/`formatDayTime`/`formatDate` through Intl, `<html lang>` on
  compact; titles `dir="auto"` (brought forward from P1).
- **Numbers** (`tools/bundle-report.mjs --check`): the operator's initial chunk 510.8 KB (+1.7% on the split's
  baseline; the compact strings left it after a first measure at +2.2%); the compact first load 274,932 B gzip in
  7 files (entry, CSS, core worker, the compact chunk at 17.8 KB, 5.6 KB gzip, and its imports; the phone spec
  measures the same files on the wire), headroom 25,068 B; the compact precache 10 files, 421.6 KB gzip. The report found the start module by its source map,
  which never lists a re-export-only barrel: it now finds a barrel by its folder's files and fails on a start
  module no chunk holds.
- **Tests**: `e2e/phone/shell.spec.ts` (10 tests, one hub each per phone project: 9 in both and the offline
  start in Chromium only, as Playwright WebKit cannot reload an offline context; the 18 runs of the first nine
  all fail at `d0f49cb`), `e2e/phone/demo.spec.ts` (the Pages demo), `e2e/layout-class.spec.ts`, `e2e/touchaudit.ts` (the
  iPad audit, shared), `layoutChecks`; unit tests `compactCss`, `compactImports`, `compactTabs`, `dialogSheet`,
  `i18n`, `liveStrip`, `freshness`, `venueLive`, `loginView`, `session`.
- **Not in P0, and where it goes**: axe on every compact screen (P1: axe-core is not in the lockfile, and a new
  dependency is a design/21 decision); the bars inside the visual viewport with the keyboard open, and the
  VoiceOver and TalkBack passes, including VoiceOver's escape gesture arriving as Escape (device checks at the
  gate); right-to-left layouts, `<html dir>`, mirrored chevrons and the language override (P1); `dir="auto"`
  beyond titles (P1); the venue push and `library.poke` behind `liveStrip`'s input, Plans by service time, the
  offline expiry and wipe, "Getting the library (1.4 MB)" with progress, the view PIN (P1); every edit (P2). The
  200% check covers the shell and the P0 bodies; the pieces they reuse at fixed px sizes (`LookPreviews`,
  `MediaPreview`) scale with P1's views.

**The integration** (`p0/integrate`, after the two merges; one commit per step):

- **The client reads the cap through the protocol** (`state/session.ts` `capOf`, `hubGrants`; `views/auth`'s
  sign-in requests typed as `AuthPinReq`), still defensively; `session.test` checks that every `SessionCap` the
  protocol names is read as itself.
- **The phone specs run against the real hub.** `capsShim` is gone; `e2e/phone/shell.spec.ts` checks the
  recorded sign-in body (`{ pin, cap: 'light' }`, never `remember`), no `ordo_device`, `ordo_session` within an
  hour and `/auth/me` `{ role: 'edit', cap: 'light' }` (`phonehelpers.expectCappedSession`); the pre-upgrade test
  starts from a real remembered, uncapped session (an API sign-in with `remember`, its cookies copied), which
  the phone signs out once before its capped keypad sign-in. The integrate-only test is folded into these two.
- **The live boundary signs in on the keypad**: `e2e/phone/live-boundary.spec.ts` runs in `webkit-iphone` and
  `chromium-android` only (on `p0/hub` it ran in the chromium project in a 390x844 touch context), the client
  asks for the cap, and every expectation is hard.
- **Refusals watched**: `phonehelpers.watchRefusals` lists every 403 `cap`, `x_ordo_required` or `origin` and
  every 429 in a phone's browser context; the shell and split specs fail on any (the lockout test allows its own
  429s), and the live-boundary spec checks that it sees the eight refusals it provokes. A phone on the regular layout
  (Request Desktop Website) makes none either: its bake boot does not read `/capabilities` (`mayReadCaps`, design/15).
- **The booth computer with Phones on**: `e2e/phones-writes.spec.ts` also runs a service through the code-split live
  view (Go live, Next, End service) with the switch on.
- **Found on the merged build**: the hub's scan of the clients' writes (`phones-clients.test.ts`) could not
  follow the phone sign-in's injected `api` call, so the default calls `api()` visibly (same request); and
  `thisIsPhone()` re-read `screen` on every render, so where `screen` follows the window (Playwright's WebKit) a
  landscape iPad under a simulated keyboard (1194x474) became a phone for a moment and its open editor was sent
  to the previews (`e2e/ipad/touch.spec.ts`, 2 of 3 runs; 0 of 3 at `d0f49cb`): the page now decides its phone
  class once. The booth computer and the tablets are checked to sign in as before, `{ pin, remember: true }` and no cap
  (`e2e/layout-class.spec.ts`, `e2e/ipad/split.spec.ts`).
- **Numbers on the merged build** (`tools/bundle-report.mjs --check`, nothing re-recorded): the operator's
  initial chunk 511.0 KB (162.2 KB gzip; +1.8% on the split's baseline of 502.1 KB; 1,710.9 KB and 537.1 KB gzip
  at `d0f49cb`); the compact first load 275,118 B gzip in 7 files (headroom 24,882 B; the phone spec measures the
  same files on the wire); the compact precache 10 files, 421.8 KB gzip; the regular total 1,877.4 KB (606.0 KB
  gzip) in 35 files. `APP_VERSION` stays 0.6.0, with the hub lane's protocol digest.
- **Checks on the merged build** (2026-11-14, a shared machine): lint, typecheck, the whole vitest run (417 files),
  build, the Pages build, the bundle budget and the goldens (no new case against the baseline) pass; the new P0
  specs passed three times in all six projects (56 tests each); the whole e2e suite's only failures were timing
  checks of SwiftShader media playback (`outputs`, `pptx-media`, `slide-media`), which pass alone and fail as
  often at `d0f49cb`; the full profile's and the iPad's 34 screenshots are byte-identical to `d0f49cb`'s; the soak
  smoke's phones pass (3 capped phones, no refusal, no output config request, the video waited). Renderer
  benches over budget against the wave's baseline are this machine's (`d0f49cb` itself has the same rows; the
  renderer is unchanged). Two timings are slower than `d0f49cb` by about 20 to 45 ms in three of four pairs: the
  booth computer's sign-in to the live view (its DOMContentLoaded is about 110 ms faster) and the iPad's first editor
  open, as the regular pages now evaluate after the sign-in.

**Repair round 1** (`p0/integrate`, after the review of the integrated build; each fix with a test that fails
before it):

- **The PIN buckets hold against a burst.** `POST /auth/pin` checked the buckets, awaited two Argon2 verifies
  and only then recorded the failure, so every request of a burst passed the check (the review: 300 of 300
  concurrent guesses from one LAN address verified, the last one, the right PIN, signed in; 80 concurrent
  public failures left 80 rows against the cap of 50; through the live proxy 69 to 103 per address). Each
  attempt is now counted as a failure in the tick that checks the buckets and settled after its verify
  (`Auth.beginAttempt`, `settleAttempt`, `cancelAttempt` for a malformed body): `phones-rate.test.ts` sends 20
  concurrent wrong PINs from one address (at most 5 verified) and 80 from public addresses (50 global failures),
  in one process and through the live proxy. Sequential sign-ins are counted as before. LAN addresses still have
  no hub-wide ceiling (§4, §13 risk 10, owner question 15).
- **An edit PIN change ends every phone** (§4), whichever PIN it typed; an operate PIN change ends the phones
  that typed it (`phones-sessions.test.ts`; Settings → PINs and phones says so).
- **More fields refused for `light`**: `Slide.audio`, `Slide.durationMs` and `Presentation.loop` (a looping
  +100 dB slide sound and a 1 ms auto-advance were accepted); a new presentation may name a typed source
  (`manual`, `paste`, `songselect`, no file), the seam for P2's "New song from text" (`capfields.test.ts`,
  `phones-fields.test.ts`). Whole-plan saves stay `light` as §3.2 says; their risk is in §4 (owner question 16).
- **A phone's light jobs are paced whatever the switch says**: an audio upload or a large photo from a phone
  during a service runs its tools at `nice 19` on one thread with Phones off too (`lightToolPace(pacing,
paced)`; `phones-pacing.test.ts`).
- **The live process never enters the paced scope.** The first `AsyncLocalStorage.run` turns on Node 22's
  promise tracking for the whole process for good; one phone's `GET /live/summary` did, which the review
  measured as about 2x the CPU of a GO and its read. The scope is now the library API's only (`routeFn(app, {
paced })`), and a job enters it only when it is paced or a scope is already set, so a hub with no phone never
  does (`phones-pacing.test.ts` "the paced scope"; re-measured with the review's harness: after a phone's
  `/live/summary` the promise micro-bench no longer slows, where one `run` makes it 4 to 6 times slower).
- **goLive and End service send only the jobs whose `waiting` changed**, in one library change: with Phones off
  and no phone they send nothing, as `d0f49cb` did (29 and 29 before, for 29 queued heavy jobs).
- **The Phones switch reaches no output**: the `phones` settings key refreshes the live process's copy but is
  left out of what output sockets receive (`SETTINGS_NOT_FOR_OUTPUTS`; `phones-context.test.ts`, both process
  models).
- **The session ends under a sheet**: every open sheet closes (`dismissSheets`) and the compact sign-in is a
  layer of its own outside `#root`, which is inert behind it. Before, a sheet had made `#root` inert, the
  sign-in drawn inside it took no taps and they landed on the hidden sheet (five digits of six in portrait;
  none at 844x390, or the hidden Sign out). `e2e/phone/shell.spec.ts` ends the session under More, the Live
  sheet and a media preview, in portrait and landscape, and signs in on the overlay's keypad with `{ pin, cap:
'light' }`; on a phone it says "Signed out. A phone signs in for an hour at a time, and a PIN change signs it
  out. Enter the PIN to keep looking." A 401 from the Live now poll brings the sign-in at once (it read "can't
  reach ordo" for 10 to 15 s); the iPad's chip counts it as before.
- **Safe areas and the strip**: sheets and the compact sign-in pad the side insets (`--safe-x`, the larger of
  the two) and the top one themselves, being outside `#root`; the Live now strip keeps to two lines (a 140
  character plan name made it five, 111 px). `layoutChecks(page, where, { insets })` and `simulateInsets` check
  them at 844x390 with 47 px on both sides (design/23).
- **Copy in the phone's words**: "Connecting to ordo…" and "Can't reach ordo. Trying again…" before the shell on
  the compact layout; More's "Signed in on this phone" or "on this device" (an iPad in a narrow Split View); a
  video held for the service reads "Waiting for the service to end" (`views/compact/mediaState.ts`, from the
  item, the Live now summary and the switch, as the hub's rule holds it). That label follows the switch only:
  with Phones off the hub also holds a heavy job a capped session queued (`job_paced`), which the phone would
  read as "Queued". No P0 screen uploads, so nothing a volunteer sees is wrong; when P1 adds uploads the state
  comes from the hub (a `waiting` flag on the media item or on what a light session receives), not from the
  phone's copy of the rule. The previews' captions stay `LookPreviews`' own until P1 (above).
- **The sign-in's phone class is the page's** (`LoginView`'s `phone = thisIsPhone()`): a tablet whose `screen`
  shrinks under the keyboard never signs in capped (`loginView.test.ts`).
- **A chunk that fails on the booth computer**: the gate waits for every regular page to settle but holds the Shell
  only for the live view and the operate services (`VENUE_CRITICAL`, `gateState`); a page that failed is its own
  page's error. Try again, there and on a page's error, loads again and, when that cannot work (Chromium keeps a
  failed import for the document), reloads the page if the hub answers and no service runs from it
  (`retryOrReload`). Before that it fetches the preloaded modules: WebKit keeps one that failed in memory, and gives the
  reloaded page the failure without asking the hub (measured on WebKitGTK 2.52, and on the iPhone project in CI). While one runs, a page's Try again that cannot load it says so on the page's error (it
  loads again after the service; `PageHost`'s `retryPage`, `pageHost.test.ts`) instead of leaving the card as
  it was. `e2e/split-full.spec.ts` (f) fails the Import tab once: the live view and its keys come up at
  once, the tab shows its error and loads on Try again; (g) fails the live view's chunk once: the error card, and
  Try again brings up the live view (by a reload).
- **The rehearsal tool sees the uploads**: `tools/soak` samples every output before the phones sign in, runs the
  uploads beside its GO loop (it goes on until they are done) and reports their window on its own, failing on a
  missed or late frame in it (`report.test.ts`).
- **The bundle**: the baseline is re-recorded at this build, `regularTotal` included (`tools/bundle-report.mjs
--check` holds the booth computer's regular total to the same 2%): the operator's initial chunk 512.4 KB (162.7 KB
  gzip; 511.0 KB at the integration, the gate's and the strings' code since), the regular total 1,879.6 KB
  (606.9 KB gzip), the compact first load 276,068 B gzip (headroom 23,932 B). The thumbnail worker's test now
  says what it means (no font message before the worker starts, then fonts before any render) and passes on the
  tree merged with wave r2a, whose worker gets `{ t: 'init' }` first.
- **Checks of the repair** (`4785c05`, a shared machine): lint, typecheck, build, the Pages build, the bundle
  budget and the goldens (no new case against the baseline) pass; the whole vitest run passes but for one
  search timing check that ran at load 17 and passed three times alone; the P0 specs passed three times in all six
  projects (62 tests each, 3 skipped as before); the whole e2e suite passed (171, 7 skipped); the new e2e tests
  all fail against the pre-repair client.

## 17. Revision for Decks and accounts (2026-12-25)

Since the last revision Decks was built, a second app for speakers (design/31), and accounts, teams and sharing
(design/34, prd/12, prd/13). The owner went through the phone's part again. This section is the plan that came of it;
it was checked against main at `e68dbcf5` (0.24.0) by reading the code, not on a phone. §17.8 says what of it is built,
and how; the tables below describe the phone before it.

### 17.1 What a phone does today

|                    | Booth                                           | Decks                                                                                                      |
| ------------------ | ----------------------------------------------- | ---------------------------------------------------------------------------------------------------------- |
| Find               | Plans, library and media, search in the library | Decks, folders and teams, search in names and slide words                                                  |
| See slides         | Every slide under every look (`PreviewP0`)      | The first slide of each deck. Opening one answers "Editing needs a computer or a tablet" (`decks/App.tsx`) |
| A link to one deck |                                                 | Every slide and its comments, without signing in (ADR 0022, `SharedDeck.tsx`)                              |
| Change             | Nothing                                         | Nothing                                                                                                    |

design/31 W1 and prd/11 J18 said that Decks shows previews on a phone. It does not: a deck's card links to the editor,
which a phone never opens. The hub already takes most of what the launch needs from a `light` session: saving a deck
and making one, the slide locks, revisions and restore, comments, uploads and Bible passages. It refuses deleting,
sharing, links, moving, folders and imports (`apps/hub/test/phones-routes.test.ts`).

### 17.2 The order (owner)

| Step                | In Decks                                                                         | In Booth                                                                        | Designed in             |
| ------------------- | -------------------------------------------------------------------------------- | ------------------------------------------------------------------------------- | ----------------------- |
| 0. Groundwork       | Drafts kept on the hub; the banner of a waiting draft on phones and computers    | P0's gate: a rehearsal with real phones, and the device checks                  | §17.4, §9               |
| 1. The Decks launch | Open a deck; fix words, photos and the order of slides; undo                     | Nothing new: looking, as in P0                                                  | §17.3 to §17.5          |
| 2. Lyrics           |                                                                                  | The words editor for songs; search and the song's view as they need it          | §17.6, §2.4, §2.5, §2.7 |
| 3. Fast follows     | History, a new deck, layouts then boxes, a mark in Booth for a late edit (maybe) | The order of a song                                                             | §2.11, §17.3            |
| 4. Plans            |                                                                                  | Plan revisions first; then add, remove and reorder, readiness, the offline copy | §2.3, §2.8, §3.7, §5.2  |
| 5. Musicians        |                                                                                  | View-only access for the band                                                   | §3.2, §17.2             |

- **Decks first**, because the first person to edit from a phone is a speaker who fixes their own slides.
- **Lyrics before plans**: songs and decks have revisions to go back to, and plans have none.
- **Musicians last.** They needed a level that did not exist: Booth access was none, prepare or run (design/34 §4.1).
  It is now also **view** (§17.10).
- **The rule stays.** A phone changes nothing in a running service. The booth may fix the words of a slide that is off
  air (ADR 0015); doing the same from a phone was considered and left out as too complex.
- Each step still ships behind its rehearsal gate where it adds load on a running service (§5.3, §9).

### 17.3 The Decks launch

- **Open a deck** and go through its slides, a person's own and those shared with them. Everything else needs it.
- **Who**: whoever may edit the deck on a computer. No access of its own for phones.
- **Words**, with every text tool of the computer (§17.5). While the keyboard is up the slide is away and the text panel
  has the room, several lines of it; the slide comes back when the keyboard closes.
- **Fit**: a note when the words do not fit their box, from the check the editor has (`views/editor/textFit.ts`). A
  phone's browser may break a line differently from the venue PC (decision 16), so the note is a hint and the slide is
  the check.
- **Photos** from the camera roll and from the shared media, with the uploads of §3.9. Crop, position and rotation are
  made on the photo, full screen and inside the frame it has (`setCrop`, `ops/pictures.ts`), so no slide canvas is
  needed. The editor's own crop control draws with Konva and stays on computers.
- **Slides**: change their order. Hide and duplicate: question 18.
- **Undo**, a step at a time. The history of the deck comes in step 3; automatic saves within ten minutes fold into one
  revision, so it would not help with a slip.
- **Moving, resizing and adding boxes** are step 3 and need a design first. Layouts come before free dragging: Decks
  already gives a slide another layout and keeps its words (`relayoutSlide`).
- **Repeats of a song in a deck** change together, as on a computer (design/31 W14), and the phone says so.

### 17.4 Drafts and Done

On a phone, changes are kept in a draft as they are made and go into the deck with **Done**. A computer goes on saving
by itself, with undo for slips. The draft belongs to the person, not to the device, so a computer shows it too, and
the hub has to keep it. That is step 0 and comes before the editor.

| When                                      | What happens                                                                                                            |
| ----------------------------------------- | ----------------------------------------------------------------------------------------------------------------------- |
| Someone types                             | The slide is locked for them, as on a computer (design/31 W4)                                                           |
| They leave without Done                   | The draft waits with "Not in the deck yet", and the deck says so when they open it again                                |
| A draft waits                             | It holds no slide: a forgotten Done must not keep others out                                                            |
| They open the deck on a computer          | The same banner: put it in, look at it, or discard it                                                                   |
| Done, and somebody changed the same slide | Both versions stay, as `keepBoth` does today: the second is a hidden slide named for its author                         |
| A service with the deck is live           | Done is refused (423) and the draft waits until End service. It never goes in by itself. The screens show the old words |
| Go live with a draft waiting              | Open (question 20): Booth is warned                                                                                     |
| A session with a PIN                      | It belongs to nobody, so its draft stays on that phone                                                                  |

**What it costs.** Far more than saving by itself. Today a draft lives in the browser that made it, with the version it
was made from (`state/draftJournal.ts`), and the hub has no place for one. It needs: a table of drafts for a person and
a deck with the version they started from; the access rule of design/34 on every read, and an answer for a person who
loses the deck while a draft waits; files that only a draft names kept from the clean-up of unused media; backups and
restore; and the banner with its three choices in the phone's pages and in Decks on a computer. An ADR goes with it.

### 17.5 The text tools

All of the computer's, the common ones first and the rare ones deeper (owner):

| Where                        | Tools                                                                                                                                                                                                                                                       |
| ---------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| In the bar over the keyboard | Bold, italic, size, colour, alignment, bullets                                                                                                                                                                                                              |
| One tap deeper               | Font, underline, strikethrough, highlight, numbered and lettered lists, indent, line spacing, link, clear formatting                                                                                                                                        |
| Deepest                      | Superscript, subscript, caps, letter spacing, space before and after, a list's first number, place in the box, direction, language, opacity, outline, shadow, glow, gradient, box behind the text, the ready-made styles, shrink to fit, Bend (question 19) |

Bend is the exception to settle: the warp code is kept off phones (`WARP_CODE`, `pageSets.ts`), so a phone could set a
bend and not show it. Some tools need selected characters, so the panel keeps the selection while a menu is open.

### 17.6 The Lyric Script on a phone

The owner asked for the computer's lyrics editor to be adapted, and most of it can be:

| The Lyric Script on a computer                                          | On a phone                                                       |
| ----------------------------------------------------------------------- | ---------------------------------------------------------------- |
| Sections, slides, the words' fields, the notes with the band's cues     | As they are                                                      |
| Split at cursor, Auto-split (2 lines), the livestream warning           | As they are; a slide's buttons become one bar over the keyboard  |
| The Screen previews pane (350 px, at least 280)                         | Away while the keyboard is up, back when it closes (question 21) |
| The toolbar: theme, background, song info, title slide, lines per slide | In the `⋯` sheet                                                 |
| The arrangement strip                                                   | Step 3. The order for one service writes a plan: step 4          |
| Lighting                                                                | Not on a phone: the hub refuses it (§3.2)                        |
| Right-click menus                                                       | A `⋯` sheet for each slide                                       |

- **One script, two frames.** The script of `SongReflowEditor.tsx` becomes a component that the computer's editor and
  the phone's page both use, so a fix reaches both. The operations are apart from it already (`songScript.ts`), and
  since §2.7 was written they go through `editText`, and a split no longer repeats lighting cues.
- **Not the file as it is.** Beside the pane, it imports the slide menu, which reaches the crop control and with it
  Konva, and the renderer's barrel with the preset geometry. Both are in `COMPACT_FORBIDDEN`. The menu has to be handed
  in, and the imports narrowed, before a phone may load it.
- Every control is at least 44 px, and "Used in 3 plans" (§2.7) stays.

### 17.7 Someday

Not planned, and none of it on the live path of a service: a phone as the clicker of a speaker's own show in Decks;
edits suggested by a reviewer (a link that looks or comments is enough for now); a message to the booth about a late
edit; help from an AI with placing text on a slide.

### 17.9 Boxes on a phone (step 3)

Written before it was built, as §17.3 asks. It covers moving, resizing, adding and deleting what is on a slide in Decks.

- **A page of its own**, "Boxes", from the row under the slide. On the slide's page a tap opens words or a photo and a
  swipe turns the slide, so a finger that moves boxes there would be in the way of both.
- **Layouts first.** "Layout" is beside "Boxes" and comes before it. Most slides need another layout and not a dragged
  box.
- **Choose, then move.** A tap chooses the topmost box under the finger, and another tap there the one below it. Only the
  chosen box moves, so scrolling past the slide moves nothing. The names of the boxes are under the slide too, for a
  screen reader and for boxes too small to tap.
- **One finger moves, one corner resizes.** The handle is at the lower right corner, 44 px, outside the box. The upper left
  corner stays where it is. A picture keeps its shape. There is no second handle: moving and one corner reach every
  place, and eight handles cover a small box on a slide 360 px wide.
- **Lines to snap to** are the slide's edges and middle and those of the other boxes (`snapping.ts`), within 5 px of the
  screen, and they show while they hold.
- **Buttons do the same** without dragging: Left, Right, Up, Down, Wider, Narrower, Taller, Shorter, 20 px of the slide
  a tap.
- **The outline moves with the finger and the slide is drawn again when it lifts.** There is no canvas (§17.3), and a
  picture for each step of a drag would not keep up.
- **A group moves and resizes whole**, as on a computer. What is locked cannot be chosen, and a picture over the whole
  slide is its background.
- **Add**: a text box, in the middle and with its words open at once, or a photo, which opens the photo page. **Delete**,
  **To front** and **To back** are for the chosen box.
- **Not here**: turning a box, shapes, tables and charts, and choosing several boxes. They stay on computers. One that is
  on the slide already can be moved, resized and deleted.
- Each finished drag is one step of Undo. What is changed waits for Done, as everything else does.

### 17.8 As built

The defaults of questions 17 to 21 (§12) were taken as they stand. All of it was tried in Chromium modelled as an Android
phone; WebKit runs the same specs on CI. None of it has been on a real phone: the rehearsal gate and the device checks
of §9 are still to be done.

**Step 0, drafts on the hub** (ADR 0030): `apps/hub/src/drafts.ts`, `state/deckDrafts.ts`, `views/editor/phoneDraft.ts`.
Computers show a waiting draft in the list, over the deck, and before Go live.

**Step 1, the Decks launch**: `decks/phone/`, one chunk that a phone loads when it opens a deck.

- `PhoneEditor.tsx` is the deck: a drawn slide with a place to tap over each text and photo, the same as a list, the
  slides' strip, and Earlier, Later, Hide and Duplicate. `PhoneWords.tsx` is one text, with the common tools over the
  keyboard; `PhoneTextTools.tsx` loads with the first tool that is a tap deeper. `PhonePhoto.tsx` is one photo.
- **No canvas.** `test/phoneImports.test.ts` fails if a static import reaches Konva, the computer's editor or the
  bent-text code, or if the page itself reaches the preset shapes. Several editor files were split for it (`deckArea.ts`,
  the renderer's `text/wordRange.ts`) and import the renderer's parts by name instead of its barrel.
- **Down to 320 px wide nothing is cut off.** Under 390 px the header gives up its gaps and Done is narrower; under 360 px Present is in
  the deck's sheet, and Italic with the other letters a tap deeper, so that what stays keeps its 44 px. A dialog is never wider than
  the screen.
- **The hub is away**: the editor fills the screen, so the line of `HubAway.tsx` is inside it, above the header of each of its pages. It says
  that the changes stay on this phone until Done, since nothing goes into the deck by itself (§17.4). Its header has no room for the
  compact words a computer has (design/31 §4.2), and this is what the phone must not leave out. Where only live updates are missing it says that
  Done still saves. The phone's Home has the compact words in its top bar.
- **What loads later never takes the page with it** (`components/lazyPart.tsx`): the text tools, Boxes, the shared photos and the version
  history are loaded when they are first opened. Where the hub is gone by then, the editor and what is being written stay, and the sheet says
  that it could not be shown, with Try again. Booth does the same on a phone: on the page of a song's words (Order, Version history,
  the generated backgrounds), on that of a deck's words, which has a way back where it could not be loaded itself, and on a plan's page (its
  sheets, its history). React.lazy is not used for these: it throws where there is no file, and keeps the failure, so that not even Try
  again brings it.
- **A sheet stands on the keyboard** (`viewport.ts`, `--ph-h`), here and in Booth, so what is searched for and the button
  below a field are never behind it.
- **The field shows the line of its caret** when that is set by a tap on the slide (`showCaret`, `fieldSelection.ts`): browsers
  scroll to a caret for a key, and not for a selection that is set.
- **The slide of the words' page takes what is left** over the field and its tools, and is away where that is less than 72 px. With
  less than 260 px to see (a phone on its side with the keyboard up, whether the browser lays the keyboard over the page or makes
  the page shorter) the page is the header, the field, which is several lines high then, and the tools; what is said about the slide
  and the hub comes back with the slide, when the keyboard closes. In Booth the slide goes away while the keyboard is up, which is
  told from `visualViewport`, and only while a field has the focus.
- **A photo is drawn again before it is sent** (`photoFile.ts`): upright, at most 3,840 px, and without the place and time
  the camera wrote. A HEIC photo works where the browser can read it, else the page says what to do.
- **A photo's frame stays where it is on the slide.** Turning a photo a quarter swaps the sides of its box about the same
  middle, so it covers the same place, and crops it again to fill.
- Leaving the page, or signing out, never puts a waiting change into the deck. Signing out asks only about what the hub
  does not have.

**Step 2, Booth's lyrics**: `views/words/WordsPage.tsx`, a chunk of its own that a phone keeps for offline starts.

- **One script.** `SongScript.tsx` is the script of both frames. The computer hands in its right-click menu and its
  lighting; the phone hands in what opens a slide's sheet. The phone's words, drafts and Done are those of Decks
  (`views/editor/phone/`), so §17.4 took the place of §2.7's save bar and of its question on leaving. A phone signed in
  with a PIN keeps its draft itself. What an earlier page load left on the phone is told like the hub's drafts
  (`state/draftsHere.ts`): on the Library's row, on the song's page and in More, not for another person who signed in
  on the same phone. More says "All edits are synced." only once the hub has answered. A plan's change comes back when the
  plan is opened (or with Review in More): the plan then says "Not saved" with Try again and Discard.
- **A song has a page**, `#/view/<id>`, with its words or its slides (§2.5). From a plan it is in that plan's order, with
  what the plan hides marked. Rows of the Library and of a plan open it. On a computer the link opens the previews.
- **Search** strips the marks of every script (§2.4), and shows the line it found with its section.
- **Fit is asked of the thumbnail worker** (`thumbs.fit`), since a phone's page may not hold the text engine's shapes.
- **A phone makes no copy that the hub would refuse**: a duplicate leaves the sound, the timing and the PowerPoint data
  behind, in Decks too. A slide with lighting is not duplicated, deleted or joined to the one before it, and a section with
  lighting stays.
- Booth's phone page changes songs only. Decks changes the slides of the others.
- A phone that asks for the desktop site still gets the previews for `#/edit/<id>`.

**Step 3, the fast follows.**

- **Version history** (§2.11): `views/editor/phone/PhoneHistory.tsx`, the same in Decks and Booth. The list comes without
  slides; a version is fetched when it is opened, one at a time, and its first six slides are drawn. It says how many
  slides are different now. Restoring makes a new version at once, so it waits until this phone's own changes are in or
  discarded.
- **A new deck** starts from the strip that computers have. The deck exists from then on; what is changed in it waits for
  Done, as in any other. Its name is in the deck's sheet, with the history and Delete for the open slide.
- **A new slide and Layout** use the computer's layouts (`LayoutTiles` in `DeckTools.tsx`), the words kept.
- **Boxes** (§17.9): `decks/phone/PhoneBoxes.tsx` and `phoneBoxes.ts`, loaded when the page is opened.
- **The order of a song**: `views/words/SongOrder.tsx`, the computer's arrangement editor in a sheet. Making, naming and
  deleting arrangements stays on computers.
- **The mark for a late edit**: the hub writes "phone" beside who saved a version, so the histories say it too, and `GET
/plans/:id/check` names the decks and songs that a phone changed in the last 24 hours. Booth's plan page says it
  in its readiness strip, as news and not as a warning, and Live says nothing. This took the place of `updatedBy` on
  presentations (§3.5): an older hub refuses a top-level field that it does not know.

**Step 4, plans.** `views/plans/`, a chunk of its own that a phone keeps for offline starts.

- **A plan has a history and a time.** Every save of a plan is a version on the hub (`apps/hub/src/planhistory.ts`,
  migration 24); saves by one person within two minutes are one. The newest 50 are kept, those of the last 30 days up to 200.
  Restoring leaves out items that are gone, and says how many. `serviceTime` is kept in a table beside the plan, so
  that a hub from before it can still save plans after a rollback. Computers have both, in the plan's page.
- **Edit is a mode.** A plan opens to be read; Edit shows a grip, up and down, and `⋯` on each item: the order, hidden
  slides and background for this service, and Remove. A line with Undo stays for ten seconds. Each change is one operation
  (`packages/domain/src/planOps.ts`), saved at once and not on Done: a plan is short, and two people work on it.
- **A conflict** is put together by item with the merge the computer has (`packages/domain/src/planMerge.ts`), not by running the
  operations again on the newer plan as §3.7 says. The result is the same for these operations, and there is one merge.
- **Readiness** is one list for the plan's page and its row in Plans (`lib/planFindings.ts`): decks and files that are
  missing or not ready, and missing fonts. Hidden slides are told and not counted. Whether a text fits, and pictures of a
  PowerPoint slide that are being drawn, are not in it: the computer's strip has them.
- **Close to the service.** Within an hour of its start Edit asks first. Within twelve hours a background that is not ready
  is refused. A live plan cannot be changed.
- **A new plan** on a phone is a copy of another for a new date, made by the hub, so that its timers come along. An empty
  plan is made on a computer.
- **Keep offline** (§3.10): the stills and fonts of a plan go where the thumbnail worker looks first, at most 150 MB or a
  tenth of what the browser gives. It is asked for on the plan, with its size, or always for the next plan. It never runs
  while a service is live.
- **The copy on a phone ends** (§3.10) when the phone is signed out, when the PIN is changed, and after 14 days without the
  hub. What was typed and not saved stays.

### 17.10 Musicians (step 5)

Decided while building, and open to the owner's objection (ADR 0031): **Booth: view**, a fourth level of access between none
and prepare. It is set on the People page and in invitations like the others.

- They sign in with their own account, on any device, and see Plans, Library and Media: the pages of a phone, on a large
  screen too, since the pages for computers are for making changes. No page offers a change and the hub refuses each one:
  their session in Booth has the cap `view` (§3.2), whatever the device asked for.
- **Not for them**: the notes on the slides of a deck that they see only because Booth has it, and its comments. The hub
  leaves them out of every answer and of what it sends when something changes. A song's notes are for the band, so those
  stay.
- With Decks as well, they make decks of their own there as anybody does. What Booth has, they only look at.
- **No view PIN** (§3.2). A shared PIN cannot be taken from one person, and accounts exist now. A church without accounts
  has no view-only access.
- The licence for song words on musicians' phones (§12, question 3) is the church's to check.

### 17.11 Import on a phone (2027-01-02, asked for by the owner)

**Import** above the starting points of Decks' Home makes new decks of PowerPoint and PDF files, from the phone or from Google
Drive ([design/48](48-google-drive.md)). `decks/phone/PhoneImport.tsx`, a chunk of its own, and `phoneImport.ts`.

- **What the hub lets a phone do for it**: `POST /import/document`, `GET /jobs/:id`, `GET /capabilities` and `POST /drive/slides`
  take `light`. An import makes a deck and changes none. Importing again over a deck, ProPresenter, the list of jobs, fonts, folders and every
  delete stay refused, so a lost phone can add decks and take none away.
- **256 MB at most** (`PHONE_IMPORT_BYTES`), where a computer may send 1 GB.
- **The hub reads the file**, never the phone. A heavy job of a phone (a PDF) waits while a service is live, as its other jobs do.
- **No report.** A file is imported, with Open deck, or it is not, with the reason. What to look at is told on a computer.
- The sheet can be closed: the files go on, and a line says when each is there. The page has to stay open until they are uploaded.
- **Not on a phone**: deck files (.ordo), which may bring fonts for everyone, and slides of a file into a deck that exists.
