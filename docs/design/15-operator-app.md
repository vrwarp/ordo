# Design 15: Operator app

`apps/operator`: React 19, TypeScript, Vite, served from `op.<venue>.synology.me`. It
contains the operator view, the editor, settings and imports. It never creates a WebGPU
device.

## Structure: a host and a core worker (design/25, phase C)

```
main thread (host)                                core worker (src/core/core.worker.ts)
──────────────────                                ─────────────────────────────────────
React UI rendering the view model,                HubConnection (socket + clock), LiveCore (optimistic
Zustand read models (useLive, useLibrary),        state, pending re-submission, fallback authority with
keydown → post action (and the clear-all hold),   its 5 s grace, loop auto-advance), FallbackHost fed with
Stream Deck HID I/O, MIDI, window.open and        MessagePorts, actionToEvent with the GO lead, health
window handles, the MessagePort handoff,          aggregation, library store (snapshot + library.delta +
WebRTC program views, the supervisor of the       IndexedDB copy) and search index, service-cache fill and
core and thumbnail workers, the outbox            fallback file serving, Stream Deck key images
                                                  (OffscreenCanvas), error budgets, state persistence
```

- `src/core/engine.ts` (`CoreEngine`) starts the core, takes the messages and actions, and says what happens at a change of
  the live state. What has a state of its own is a part in a file of its own, given what it needs: `goingLive.ts` (a Go
  live prepared on the hub), `offlineFiles.ts`, `ownCache.ts`, `changesHere.ts` (what waits for the hub), `windowPorts.ts`
  (the fallback bus endpoints), `savedCore.ts` (the record on this computer), `deckShows.ts`, `notices.ts`,
  `viewModel.ts`, `stallWatch.ts`.
- `src/core/protocol.ts` is the only contract between the two. The core posts a **view model in
  slices** and only the slices that changed: `live` (the live state without `resolved`, authority,
  reconcile, pending count, hub connection, own cache, clock), `resolved` (posted once per new
  resolved plan and referenced by revision), `health`, `budgets`, `stats` (main-thread stall,
  bus endpoints). The library is posted once in full, then as patches of changed entities (by
  reference identity in the worker). The main thread re-assembles `state.resolved` from its cached
  copy, so React memoization by identity keeps working.
- `src/services/controller.ts` is the main-thread facade with the API the views always used
  (`go`, `select`, `clear`, `goLive`, `dispatch`, `hub.send` …). It turns calls into posted
  actions and applies the view model to `useLive`. Window, audio-gain and launch actions stay on
  the main thread (they need a gesture, a window handle or a settings PUT); everything else goes to
  the core.
- Local library writes after a successful API call (`upsertLocal`, `removeLocal`, `saveSettings`)
  update the read model at once and are forwarded to the core, which does not echo them back. A write
  that arrives before the core has posted its library in full (the 1.5 s after a core restart) does
  not move the posting baseline: the first full post carries it, and the IndexedDB copy, when it
  arrives, is applied underneath the writes already made instead of replacing them.
- Library search runs in the core (`useSearch`); while the core restarts the same index runs on the
  read model.

### GO latency

The `keydown` handler maps the key and posts `{ t: 'action', aid, action }`; the core computes the
event (`actionToEvent` with the GO lead), applies it optimistically and writes it to the socket in
the same task. Nothing on the path waits for React. Every action carries an id (`aid`) that becomes
the command id, so a re-sent action is deduplicated by the hub.

### Supervision and recovery

`CoreClient` (`src/core/client.ts`) runs the core under the `Supervisor` from `@ordo/client`
(heartbeat 250 ms, dead after 1.5 s, at most five restarts a minute) and the thumbnail worker under
the same supervisor (dead after 5 s). On a core restart:

1. The new core restores from IndexedDB (`core` key, validated with `isLiveStateShape` and
   `checkInvariants`): the confirmed hub state, the unconfirmed commands (re-proposed and re-sent
   with their ids on the next full state), the ids of actions already applied, and the authority.
   A core that was the fallback authority less than two minutes ago resumes it at once. Only states
   that pass the invariants are ever persisted: when the live state breaks them (the core then asks
   for a restart), the last good snapshot stays on disk (with a fresh time, so the authority still
   resumes), and the restarted core continues from it.
2. The host re-offers a fresh port (and relay) to every known window.
3. The host re-sends every action the old core did not acknowledge. The core acknowledges an action
   only after the snapshot that contains it is written, so a crash between a keypress and the hub
   send loses nothing and applies nothing twice.
4. The top bar shows "Recovering…" while a restart is in progress, or while the core misses
   heartbeats (over 750 ms) and this thread has been ticking on time.

The supervisor ignores missing heartbeats after a stall of its own thread (the heartbeats are
queued behind the late check), so a long React commit never restarts a healthy core; the
"Recovering…" indicator applies the same correction (`src/lib/recovering.ts`), so it does not flash
after a long main-thread task.

### Session expiry

A `bye` with reason `unauthorized` or `forbidden` (an expired or revoked session, a sign-out
elsewhere) is not a hub loss: the hub is up and the outputs, which authenticate with their own
tokens, stay on it. `HubConnection` emits `auth` once and backs its reconnects off to 30 s, doubling
to 2 minutes; the core neither arms nor runs the fallback grace while refused, posts `hub` `auth` to
the host and sets `hubRefused` in the live slice (the top bar says "Session ended: sign in again
(the screens stay on the hub)"; `src/lib/hubStatus.ts` picks the line). The host calls
`refreshSession()`; with no role left, the app keeps the shell, the output windows and the core
mounted and shows the sign-in view over them, with one persistent banner (no toast per attempt;
operator keys are off meanwhile). After a successful sign-in the host posts `hub.resume` and the
core reconnects at once and rejoins as the hub's client.

A refusal while the operator is already the fallback authority (the hub came back after the
fallback took over, and this operator's session had expired meanwhile) keeps it the authority until
the hand-back after sign-in: the outputs stay on the fallback bus and never jump back to the hub's
older state. A hub that restarts with a state equal to a window's would make the window follow it
(design/17, "hub caught up"), and with the session refused no hand-back ever catches it up, so the
window would drop the operator's next GO and show the hub's older state from then on. So from the
refusal until the hub accepts the operator again (a welcome) every `fallback.hello` and heartbeat
carries `hubRefused`, and a window on the bus takes nothing from the hub meanwhile: not that equal
state, and not the answer to a resync it asked for when it followed the hub a moment before the
refusal (the race behind `chaos-operator.spec.ts:818`). The operator's silence or `hubUp` ends it, as
any fallback. The core also re-introduces the bus (`fallback.hello`) to every window the moment the
refusal arrives, which brings back a window that followed the hub just before, and, while refused and
the authority, to any proven window that has said nothing on the bus for `RECALL_MS` (3 s; a window
on the bus reports health every second), at most once per 3 s per window: a safety net for a window
that does not know the flag.
In that state the UI must not block the service: the top bar reads "Running from this
PC — session ended; sign in to hand back to the hub", the sign-in is a non-modal card in the corner
of the live view (`.signin-overlay.nonmodal`) whose banner says the same, the PIN field is not
autofocused (a focused text field would take the GO key), and the keyboard, Stream Deck and MIDI
keep working (`keysOn` stays true while `authority === 'fallback'`), so a volunteer advances slides
during worship and signs in between songs. Once signed in, the hub accepts the socket, the core
adopts the operator's state at the hub (the "Hub back: handing over…" line wins over the refusal
text) and the outputs return to the hub bus. Covered end to end by `e2e/chaos-operator.spec.ts`.

### People, and the lock of the booth computer

With accounts ([design/34](34-accounts-and-access.md)) `state/session.ts` knows a person or a PIN, and the copy of the library
and the unsaved drafts are kept for each person apart. A copy is never opened for someone else.

- **Signing out of Decks** asks about unsaved work, that of the person's other tabs too (`state/signOut.ts`), and deletes their library,
  show and drafts (`state/copies.ts`). Their other tabs of this browser leave their pages at once (`watchOtherTabs`,
  `state/session.ts`). A show ends with it: its window closes and what it kept goes. Under one address for both apps the pictures of a
  show stay in the file cache, where they have no name; with a hostname for Decks they go too. The words somebody added to the spelling
  dictionary in Decks are theirs (`ordo.words:<person>`) and go with their drafts.
- **A save whose answer got lost** may be on the hub all the same. What was sent without an answer is kept with the draft, in
  the journal too (`lib/sent.ts`): when the hub has it, also under a save of somebody else, the page goes on from there. Until
  then the item counts as unsaved, even when everything was undone.
- **A tab that is too busy to say what is unsaved in it** when another signs out is asked about from the journal.
- Every page keeps its last words before it goes in a record of its own, and one tab at a time writes the journal's index
  (a Web Lock), so that closing a window with several tabs loses none of their drafts.
- The window of a show hears on the channel `ordo-show-window` that its show is over, that whoever opened it signed out, or
  that somebody else signed in, and closes itself, also when the tab that opened it is gone. A show that a PIN began goes on
  after "Sign out", as before accounts.
- A computer that is not a booth computer keeps Booth's copies while a service goes on after "Sign out". They go when Booth is
  next opened there with no service running and nobody signed in.
- The booth computer keeps the outputs' tokens in its copy when the next sign-in may only prepare, or it could open for a
  service without the hub and have no screens. One that has never been signed in to run a service there has none.
- While this computer runs the service without the hub, a sign-in that the hub knows only as "prepare" is asked for again over
  the running service. It takes nothing away from it.
- Known limit: in a deck above some 2.6 MB, what was typed in the last two seconds before the page closed is not kept when the hub is away.
- **What signing out writes down first.** That the hub is to be told (`ordo.op.signOut`) and what is to be deleted (`ordo.op.forget`), before
  anything is waited for: the hub may be silent (it gets 5 s), the page may be closed at any moment, and the next page finishes both before it
  asks who is here. An answer of the hub from before the sign-out is not believed.
- **A show that runs** holds a Web Lock, `ordo-show-<scope>`, until its window is gone; without Web Locks (no HTTPS) it renews a mark in
  `localStorage` (`ordo.op.shows`). Whoever deletes copies looks at it first and leaves the show's deck, state and files; the rest is written
  down and goes when the show is over (`state/copies.ts`). In whatever tab somebody signs out, they are asked about the show and what is unsaved in all of them.
- **In Booth** the other tabs hear of a lock or a sign-out over a `BroadcastChannel` too, with the hub or without it. On a booth computer
  they are covered, and one that runs the service without the hub keeps its keys. On another computer they stop their core and leave, and only then
  the copy is deleted; a tab with a service stays, and the copy with it.
- **After a reconnect** the page asks the hub once who it is, within three seconds, and draws nothing again when the answer is the same
  (`askQuietly`). A page that may run the service waits until none is live. A save refused with `forbidden` asks too.
- **A sign-in that ends by itself** (its time, a suspension, "End" on another device): once the hub has said so, the library goes from the
  computer, with or without "Keep me signed in", and nothing opens without the hub anymore. An open page is covered whole
  (`components/useWall.ts`, the wall of the booth's lock); while a show runs it is a card in the corner. Drafts wait for the same
  person, at most 14 days, and go as soon as somebody else signs in. A hub that does not answer has said nothing.
  Booth is different: its copy opens after the sign-in ended, since it may be what runs the service.
- **A page belongs to its person.** Decks says whose it is with every request and in the socket's hello (`HEADER_PERSON`); the hub answers
  401 `other_person`, or refuses the socket, when the cookie is somebody else's by now.
- Without "Keep me signed in" the library is not written to the computer, except in Booth while a service runs: after a reload without
  the hub, the screens are known from it alone. It goes when the service ends (`keepWhileLive`, `core/engine.ts`).
- Booth does not sign out while this computer runs the service without the hub: nothing could open the page again.

- The links that carry a one-time secret (`#/signin/…`, `#/join/…`) are read before the shell mounts; the secret is taken out of the
  address first and kept only in memory (`views/auth/arrival.ts`).
- A sign-in that ends over a running page leaves the page mounted, as above. When a service, a show or unsaved work would be lost by
  going to Google in this window, a second window signs in and the first goes on by itself.
- "Lock now" and the lock after a time (`services/lock.ts`, `views/LockCover.tsx`) end the session and cover the page, which stays
  mounted: outputs go on, dialogs and typed text are there after the PIN. The time never runs out while a service is live or this
  computer runs the outputs, nor while a file is on its way to the hub (two hours at most); "Lock now" asks first then. Without the
  hub nobody can check a PIN; then a button opens the page from its own copy, and the hub
  ends the locked session as soon as it answers. A page that started without the hub still knows that it is a booth computer (its
  name is kept beside the last role), opens to run a service whatever was signed in last, and offers "Lock", not "Sign out". Signed out, a
  booth computer is as if it were locked.
- The cover ends full screen, where the browser would draw nothing beside the element, and hides that element until it has
  (`endFullScreen`, `components/useWall.ts`).
- The cover says "locked" only after a lock (a mark in `localStorage`, for every tab, until the next sign-in). A session that ended in
  another way says that it ended, and that the booth PIN may have been changed. Settings, PINs asks before the booth PIN changes
  while a service runs. The edit PIN opens a booth computer too: during a service a line says that it cannot run the service.
- The lock is Booth's. Decks has an address and a sign-in of its own: somebody who opened Decks on the booth computer signs out there.
- What a person may do with a deck comes with the library (`library.access`). `lib/access.ts` answers for the page; the hub decides.
- A hub without accounts sends none of this, and the pages are as they were.

### Main-thread watchdog

The host posts a tick every 250 ms; the core measures the gap (`mainThreadStallMs`, peak over the
last minute) and logs stalls over 1 s. A stall delays keys (they are handled on the main thread by
necessity) but neither the hub socket, the fallback heartbeat, nor a GO from a path that does not
touch the main thread. The top bar says "This page is slow: use the Stream Deck" (its tooltip has the peak), and the checklist tells the
volunteer to use the Stream Deck as the second route.

### Error budgets

Counted per subsystem (`src/lib/budgets.ts`): socket drops, command rejections, fallback
activations and cache-fill failures in the core; core restarts and Stream Deck/MIDI errors on the
host. An exceeded budget turns the top bar red with exactly one action (Reconnect, Reload from the hub, Reload
page, Diagnostics, Try again, Reconnect Stream Deck); a cache fill whose budget is spent
stops retrying until the operator asks, and the operator's own cache numbers then describe the new
manifest (nothing filled), not the previous service's finished fill. The printed checklist lists each red state with its action.

### Output health

Each output reports its drawing figures; `outputIssues` (`src/lib/health.ts`) turns them into issues with a level
(design/14 "Health message"). A performance alarm of a screen at 1080 or below is a warning: the output's dot in
the top bar turns amber and the top bar says it. Since B1 (0.13.0) the performance alarms of a screen running above
1080 (its raster budget is past the 1080 one, as with `?res=3840x2160`) are notes, like the font notes: only
Diagnostics and the dot's tooltip list them, for the tech to look at before the next service (Q105.d,
[ADR 0017](../adr/0017-b1-picture-chain.md)). The 1080 bounds keep their top-bar behavior.

### Own service cache

The core fills its Cache API store from the live manifest (`fillOwnCache`) so it can serve files to
the outputs in fallback. Its downloads in flight are shared across fills (`src/lib/downloads.ts`, the
rule the output got in review 2026-11-04 item 11): a manifest change (goLive, an edit during the
service) stops the previous fill's queue and cancels only the downloads whose hash left the manifest;
a file still wanted keeps downloading and the new fill joins it instead of starting the clip over.

## State

- `live` (`useLive`): read model of the core's live slice plus host-side isolation state
  (recovering, workers, budgets, core stats).
- `library` (`useLibrary`): read model of the core's library store; the core keeps the IndexedDB
  copy and applies `library.delta`.
- `ui`: selection, panels, dialogs. Persisted to `localStorage` per device.
- The hub bus and the fallback bus both live in the core ([design/17](17-offline-and-degraded.md)).

Every action in the UI dispatches an `Action` from `packages/surfaces`; actions map to
reducer events. Keyboard, Stream Deck and MIDI dispatch the same actions.

## Operator view components

| Component     | Notes                                                                                                                                                                                                                                          |
| ------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `TopBar`      | Warnings on the left, the clock with ON AIR / Not live, End service (off with no service), Launch; the Audience and Stage lamps are the nav's (`OutputLamps`), on every page                                                                   |
| `PlanPane`    | Virtualized list; drag to reorder when not live                                                                                                                                                                                                |
| `SlideGrid`   | Sections as headed groups following the arrangement; thumbnails from the thumbnail worker; live and armed markers; click to select, double-click to GO; hidden PowerPoint slides dimmed with a `hidden` tag and still clickable (design/27 §9) |
| `ProgramView` | One `<video>` per output fed by WebRTC, one large and the others small; without a picture from a connected window, the slide it should show, drawn here with the clock, timers, message and logo on air                                        |
| `StageTools`  | Tabs: message with recent and saved ones, timers (the stage timer first; its time is on the tab), banner and logo, notes of the live and the next slide                                                                                        |
| `LayerBar`    | Clear layer menu with the number of layers on, media transport and Stop audio, lighting presets, volume, Blank slide, Clear all. No button moves when the state changes: words that change keep the width of the longest (`.steady-label`)     |

Thumbnails: a supervised worker runs the shared text rasterizer and a 2D compositor at 320x180,
cached by (slide rev, look). The main thread never rasterizes; a restarted thumbnail worker gets the
fonts again and re-renders the jobs that were in flight. Stream Deck key images are drawn in the core
worker on an OffscreenCanvas; only the HID writes stay on the main thread.

## Keyboard

A single `keydown` listener on `window` with the key map from settings. Handled keys call
`preventDefault`. Text inputs opt out by focus: a field one types in (an input of a typed kind, a textarea,
editable text) and a list keep their keys. A checkbox, a radio button or a slider does not while a service is
live (`KeyboardOptions.live`): it has the focus only because it was just clicked, so Space after ticking "Click =
GO" or "Follow live" is GO, the arrows after the Size slider step the slides, and the control keeps its value.
With no service live those controls keep their own keys, so Settings works by keyboard. A field gives the focus
up once Enter has sent its stage message or banner, and a list once an option was clicked, so the next Space is
GO again. The handler only maps the key and posts the action
to the core worker (plus the clear-all hold timer); the core applies it optimistically and sends it.

Dialogs: Escape closes the dialog opened last and does nothing else (it is also Blank slide on the live,
plans and library screens). Each open dialog marks Escape handled in the capture phase on `window`
(`preventDefault`, so the live keys, which skip handled events, never see it whatever order the listeners
were added in) and closes in the bubble phase (`components/dialogEscape.ts`). A popover inside the dialog
(a menu, the color picker) that stops Escape to close itself keeps the dialog open.

Every dialog is modal (`aria-modal`), closable or not: while one is open no live key acts, not even with focus
outside it (the keyboard driver's `blocked()` asks the dialogs' registry, `modalOpen`, and so does the Clear
all hold), and a key pressed inside it is the dialog's (`data-keys="off"` on its root). Space or Enter on a
focused button presses that button: Space on End service's confirmation ends the service (it was Next, and
the button never pressed). A dialog takes the focus when it opens unless one of its controls did (autoFocus),
and keeps it while it is the topmost (`registerModal` with its box): Tab past its last control goes to its
first and Shift+Tab before its first to its last, focus that lands outside it comes back to it, and when it
closes the dialog below it gets the focus back. A pop-up a control of the dialog opened and the page renders at
the end of the body (a Menu's list since #26, the color picker) is the dialog's (`components/popupOf.ts`,
`registerPopup`): the focus may move into it, Tab in it is its own, and it carries the dialog's
`data-keys="off"`, so Enter and Space press its items and the arrows move its slider; any other element (a
pop-up of the page behind, the editor's non-modal Find card) stays outside (menuDialog.browser.test.ts). Such a
pop-up open when a dialog opens (a key or the hub opened it, no click closed the pop-up first) closes then: it is
drawn above every backdrop, so a click on one of its items would act behind the dialog (`registerPopup`'s
`close`; land re-review of #26). A key that
still reaches the page behind it (focus on the body) acts on nothing and, for Space, Enter, the arrows, Page
Up/Down, Home, End and every mapped key, loses its browser default too (`KeyboardDriver`), so it can never press
or scroll a control behind the dialog (review r2a: one Shift+Tab from Diagnostics reached Clear all, and two
Spaces blacked every Audience screen). The Stream Deck and MIDI are not keys and keep working with a dialog
open (design/19).

On the compact layout (a phone, design/28 §2.2 "Sheets") every dialog is a bottom sheet: the same component
(`components/Dialog.tsx`) portals it into `body` with the classes `dialog sheet`, full width from the bottom,
its `width` ignored, at most the viewport's height under the top safe area (all of it under 500 px tall), a
44 px close, the footer padded by the bottom safe area, no slide-in under `prefers-reduced-motion`. While one is
open `#root` is `inert` (`registerSheet`, counted like the modals), Escape closes it as above, and focus returns
to the control it opened from (the focused one, or the control pressed just before it: Safari does not focus a
tapped button; `openerFor`, `trackPresses`). The regular layout's dialog and markup are unchanged
(`apps/operator/test/dialogSheet.test.ts` pins them).

## Launching screens

1. The operator clicks Launch (a user gesture). With no outputs known it opens nothing and says why:
   before the library has loaded (from the cache or the hub) that it is still loading and to press again in a
   moment; once the hub has not answered and the PC has no saved copy, that the library could not be loaded
   and to press again once ordo is connected (the library loads again when the hub connects); never "No
   screens yet", which it says only once the library has loaded with none (`launchLoading.test.ts`). A window
   that is open and shows its page is only brought to the front, so Launch, Open and Bring to front never
   darken a screen; Relaunch is what loads them again.
2. The app requests `window.getScreenDetails()` (Window Management API permission,
   remembered per origin). For each enabled output it finds the screen matching the saved
   `ScreenRef` by label, then by position; unmatched outputs open on the primary screen
   and show a placement dialog. In the desktop app (`apps/shell`) on a computer with one display, full-screen windows
   would cover Booth, so Launch, Relaunch and Setup's Open first ask (`mayCover`: small windows, full screen, or Cancel).
   Small windows are then the setting of Setup; full screen is asked once for each opening of the page.
3. `window.open(outputUrl + '?token=…', 'ordo-out-' + k, 'popup,left=…,top=…,width=…,height=…')`
   with the screen's bounds. The handle stays on the main thread (open, close, focus only).
   The host calls `offerPort(win, origin, outputId)` and transfers its end into the core, which
   registers it with the fallback host; it offers again 1.5, 4 and 8 s later (the first offer may
   reach `about:blank`), whenever the window asks (`ordo.port.request`), when the hub reports the
   window reconnected, and every 10 s while the window's bus is silent. A legacy relay over
   `window.postMessage` is handed to the core alongside, for a window that never takes a port.
4. The output, on load, calls `requestFullscreen({ screen })` for its screen. Chrome
   allows this on a window opened by a gesture.
5. Relaunch closes every handle, waits 500 ms, and repeats. A tablet in Booth mode opens one screen with Launch and
   Relaunch, the first audience screen; Relaunch under Stage in the top bar opens the stage there (`relaunchStage`).
6. Stage opens the same way with the stage origin.

Window names are stable so a reload of the operator can re-acquire windows by opening
the same name with an empty URL (`window.open('', 'ordo-out-' + id)` returns the existing window of that
name without navigating it; a fresh blank window means there was none, and it is closed at once).
`window.open` needs a user gesture, so re-acquisition runs on gestures while live
(`services/reacquire.ts`), on the top bar's "N screens not reachable: reconnect" tag, on Relaunch (which first takes
the old windows over so it can close them) and on Diagnostics' "Reconnect screens". Which names
are tried:

- Path mode (one origin): only windows a BroadcastChannel probe confirms running in this browser, so no
  blank window flashes and no focus is stolen.
- Domain mode (op./outN./stage. hosts, the venue setup): a channel never crosses origins, so the probe
  confirms nothing. A gesture tries the outputs this browser session launched (a sessionStorage flag kept
  across reloads) that the hub reports connected; the explicit actions try every output launched here or
  reported connected. While this PC runs the service, or the hub's socket is down during one (`hubSilent`), no
  hub reports anything: a gesture then tries every output launched here, and the reconnect tag
  counts them (`fallbackLink`). An operator tab reloaded with the hub down used to step its own view while the
  screens stood still until Launch was clicked. A window that is not in this browser (another tab or another computer runs it) stays
  missing, and the tag says so: "could not be reached: opened by another tab or another computer. Press
  Relaunch to take them over." Each output is tried at most once a minute
  on gestures.

## Program view

Receive-only `RTCPeerConnection` per output with host ICE only. Each `<video>` is muted,
`playsInline`, 320x180. Reconnects when the output reconnects.

## Unsaved drafts across tabs and reloads

- **Non-destructive tab switching (`src/state/unsaved.ts`, `editorStore.ts`, `themeDrafts.ts`, `settingsDrafts.ts`, `planOutbox.ts`).**
  Switching top-nav routes, Library sub-tabs, Settings sub-tabs, or opening a second presentation never unmounts or
  clobbers pending work: `editorStore.ts` keeps a `Map<string, PresentationSession>` of dirty presentations (each
  with its own 200-step `History<Presentation>` and workspace UI state `tab`, `drawerOpen`, `stageLens`, `songMode`,
  `deckMode`, `notesDockOpen`, `zoom`), `themeDrafts.ts` keeps dirty Lyric Theme drafts, `settingsDrafts.ts` keeps
  per-document Settings drafts (sharing `surfaces` across Stage messages, Stream Deck and MIDI), and
  `planOutbox.ts` runs debounced plan flushes outside component life cycles so an unmount or failed `PUT`
  retains the draft. Undoing back to `base` clears `dirty` structurally (`lib/jsonEqual.ts`).
  A deck without unsaved changes is asked of the hub again when its editor opens. The one this page had open last
  (left for another page, such as Decks' Practice) goes on as it was left, with its undo steps, selection and open text box,
  when the hub still has the version it was made from (`loadPresentation`'s `held`); one that somebody else saved
  meanwhile is shown as saved.
- **Ambient shell indicators and non-editor views.** Every non-editor view (`Library`, `Plans`, `PreviewsView`,
  `Live`) strictly reads the saved hub version and marks items that have a background editor draft with an `unsaved`
  tag (or a banner in `PreviewsView` linking to the editor). Whenever visible unsaved drafts exist, `Nav.tsx`
  renders a compact `N unsaved` pill opening a portaled popover (`usePopupOf`) with `Open`, `Save`, `Discard`
  and `Save all`.
- **Explicit exit, Go live, Sign out, and crash/update recovery (`draftJournal.ts`, `draftRecovery.ts`).**
  Clicking `← Library` in `EditorView` or `← Back to Themes` in `ThemesTab` while dirty prompts `Save` / `Discard` /
  `Keep draft`. `startService` flushes pending plan edits and prompts `Save & Go live` / `Discard & Go live` /
  `Cancel` only when drafts affecting that service (presentations in the plan, their themes, or
  `outputs`/`looks`/`audio` settings) are dirty, leaving unrelated drafts parked. `Shell` installs a global `beforeunload` listener across all
  stores (and for a live service: "Leaving during a service" below), bypassed after flushing `JsonStore('ordo-drafts')` during automated `bye: version` hub updates and explicit
  `Discard & Sign out`. On startup (once the library has loaded and while no service runs live on this PC),
  `checkStartupDraftRecovery` drops journal entries that already match the hub (a deck is asked of the hub itself, for 3 s at most:
  the library may be this computer's older copy, from before a save that landed as the page was left), puts back and saves what Decks can without asking (next), and prompts `Restore unsaved drafts?`
  (`[Restore]` / `[Discard all]`). On a device that runs services the prompt waits until the page knows the live
  state (`mayPromptRecovery`: the hub's first `live.state` since the load, `stateKnown`; with the hub unreachable,
  the startup wait and what the core restored), and looks again just before the dialog opens: decided on the empty
  state a reloaded page starts with, it covered the live view in the middle of a service and kept Right and Escape
  to itself until it was answered.
- **Decks asks only when there is something to decide** (`unasked`, draftRecovery.ts). It saves every change by itself, so a draft whose save never
  reached the hub is put back and saved, and "Saved changes you made earlier to “<deck>”." is said once the hub has it
  (`putBack`, store/save.ts). Only where nobody else changed the deck: the hub answers, and has the version the draft was made from, or this
  page's own save that got no answer. It is saved on that version, so somebody who saves in between is met as at any save (409,
  then merged, both versions of a slide kept), and as a version of its own in the history, not folded into an earlier automatic one. The old
  entry goes when this page's own is in the journal, and that one when the hub has the deck. It asks as before when somebody else changed
  the deck, this person may no longer change it or it is gone, the hub does not say, two pages left a draft of it, the page has unsaved changes in
  it, it waits for Done on a phone, or the page that wrote it may be open still (`surelyLeft`: without https nobody can tell). Booth always asks.
- **Whose draft it is.** Two tabs may hold unsaved work on one deck, and a reloaded page opens the deck again before anybody has answered for the
  draft of the page before it. So the journal knows which page load wrote an entry (`owners`): a page writes and removes only its own,
  and moves another's aside to `<key>#<page>` before it takes the plain key. `Restore` takes them oldest first. A deck that somebody has typed in again since gets both, box by box; where they meet, Decks keeps
  both versions of the slide, and Booth leaves the older draft in the journal for the next start. A draft of a deck this person may no longer
  change comes back as a copy: this is looked at when somebody has answered, not when the question opened, since it may stand for an hour. A
  deck that left Booth and that the person may still open (`GET /presentations/:id`) is offered there and saved into it. With accounts each
  person has a journal of their own, `ordo-drafts:<person>` ([design/34](34-accounts-and-access.md) §13 says how long it waits).
- **Which page is still open.** A page holds a Web Lock, `ordo-page-<id>`, from its first draft on. A draft whose page is open is that
  page's work, and no other tab offers it (`journalLeftBehind`). Without Web Locks (no HTTPS) it is offered, as before.
- **When it is written.** 400 ms after the last change, and at the latest 2 s after the first one, so typing without a pause is kept too. A page that is asked to
  close, or goes, cannot count on IndexedDB anymore: what is not written yet goes to `localStorage` (`ordo-drafts-last`, `journalLeaving`),
  and whoever reads the journal next takes it in.
- **Whose save it was.** A save may be stored by the hub and its answer lost on the way. The next one then meets a newer version, which is the page's
  own: the editor and the plans remember what they sent without an answer, and take it for what it is instead of keeping
  "somebody else's" version beside it. A save that ends lands on whatever holds the deck by then, the open editor or a parked draft.
- **A plan changed on two computers** is put together item by item from what both started from (`packages/domain/src/planMerge.ts`): added, taken out,
  moved, renamed. Where both changed the same thing the hub's stays, and the page says so.
- **Folders of plans** ([design/40](40-importing-again-and-playlist-folders.md) §7, `lib/planFolders.ts`): services to come are above the
  tree, each with its folder's name, and without a folder there is no tree.

## Leaving during a service

A Booth tab that is closed, reloaded or sent elsewhere in the middle of a service takes the keyboard, the Stream Deck and MIDI
with it, and the way to the output windows this browser opened (the fallback bus, [design/17](17-offline-and-degraded.md)). When
this computer runs the service without the hub, the screens keep their picture and nothing moves them until the page is back. So
the Shell's `beforeunload` listener asks (the browser's own "Leave site?") also when nothing is unsaved: on a page that runs
services (its core's role is operate) while one is live (`src/lib/leaveGuard.ts`, `asksBeforeLeaving`). That holds under the sign-in
of an ended session or a lock too, where the Shell stays mounted.

- **Not asked:** an edit-profile device and a phone, which run no service; the demo; a reload the page starts by itself, where
  nobody may be there to answer (a hub update, signing out: `markBypassBeforeUnload`); and, for the service alone, a reload at
  a button of the page that says so (`reloadKnowingly`: "Reload page" of a red state, "Go to …" after "… is still live").
  Unsaved work is asked about at those buttons as before.
- **"Sign out" asks too** ("Sign out during the service?", `state/signOut.ts`), on the same pages: the screens keep their slide,
  but nobody can change it until someone signs in again. A phone and an edit-profile device are not asked.
- **A browser asks only on a page somebody has used** (a click or a key since it loaded), and in its own words: the page cannot
  say why.
- **The Electron shell** has no question of its own and would keep the window open without a word, so it asks ("Leave this
  page?", with Stay first: `apps/shell/src/main.ts`, `will-prevent-unload`).
- Tests: `apps/operator/test/leaveGuard.test.ts`; `e2e/reload-live.spec.ts` (the tab closed during a service, and after End
  service); `apps/shell/test/policy.test.ts` and `e2e/electron/shell.spec.ts` for the shell.

## Editor

<!-- m9:render-seams -->

_Object panel sections (M9 render-seams; `views/editor/objectSections.ts`, `ObjectPanel.tsx`)._ The Object panel
renders a list of sections, each a component given one context (the object, `readOnly` for a deck closed to this person or a
locked object, `liveLocked` for the first alone, the slide and draft, whether it is the themed lyric box and its override marks,
and `set`, the one way a section changes the object as an undo step). The built-in sections keep today's order and
markup (heading, lock and group notes, text, position and size, opacity, text style, picture, video, slide
operations, shape; `OBJECT_SECTION_ORDER` 100 to 1000), and the markup of every panel is unchanged
(`test/ObjectPanel.test.ts` pins it). M9's editor tracks add their sections with one line in
`OBJECT_SECTIONS`: a section has an `order` among the built-ins, applies
to the objects it says, and may stand in for built-in sections for those objects (`replaces`, such as a table's
cells in place of the shape fields).
<!-- /m9:render-seams -->

- Canvas-based editor with `react-konva` for selection, transforms and guides; the
  visual preview inside the editor uses the shared rasterizer for text so WYSIWYG holds.
  Rich text objects (design/27) are drawn by the rich engine into their cached canvas at the stage
  scale × `devicePixelRatio` (keyed by the font generation), legacy ones at 1:1 as before.
- Going from slide to slide (canvasPictures.ts): the pictures of the next two slides and the one before are read
  while a slide is open. Where one is still to come (a jump to a far slide), the slide before stays on the stage
  until it is there, for at most 500 ms; after that the slide shows with a gray box in the picture's place.
- Canvas drawing (SlideCanvas.tsx): the stage has the background layer, the objects layer (with the
  Transformer, guides and crop handles) and a text editing layer of its own that takes no pointer events
  (`TextEditingOverlay`): the selection highlight and the blinking caret of the box being edited are drawn
  there, in that object's node's frame (so they follow a drag or a transform), and the caret's 530 ms blink
  re-renders and redraws only that layer. A non-text object's node is cached as a bitmap at the stage's
  density (`nodeCacheRect`: what its drawer reaches, `objectReach`, with its hit area; text has its own
  raster cache; an object whose reach the renderer does not know, or one over 8 M device px, is drawn live)
  and drawn again only when it, its picture or geometry file, the fonts or the density change, so a
  keystroke or a drag copies the slide's other objects instead of drawing them. A node's cache starts on the
  stage's device pixel grid (`alignCacheRect`, wholeDraw.ts; a turned node keeps its rectangle), so the copy onto
  the layer is one pixel to one pixel and the edges in it are not blurred: with the dashed red overflow guides
  hidden the stage then scores 0.9477 to 0.9829 against the Audience page's drawing (grayscale 960x540 SSIM, a
  device scale of 2, the 17 survey slides: 0.01 to 0.02 more than with the corner between two device px). The floating bar's and the
  touch tools' sizes are kept by a ResizeObserver (`useMeasuredSize`), not read on every render. On a slide
  of 181 objects (90 shapes with gradients, dashed strokes and shadows, 91 text boxes) an idle caret cost
  192-247 ms of main-thread time per 6 s before (about 20 ms a blink: SlideCanvas re-rendered and the
  objects layer was redrawn) and 32-59 ms after (CDP Performance TaskDuration, headless Chromium, two runs
  of three rounds each).
- A text box being resized (`resizedText`, canvas/text.ts): the Transformer scales its node, and the words are laid
  out again each frame in the box at that size with the scale taken off, so they wrap as they will once it is let
  go and are never stretched. The caret and selection follow; spelling marks wait, as in a drag. A whole group
  resized from a corner scales its words with it, as it is stored.
- Objects past the slide's drawing budget, drawn whole (SlideCanvas.tsx, `wholeDraw.ts`, `wholeState.ts`; leaf-editor).
  The slide's budget (`slideBudget`, design/27 §12-13) draws an object past it as a lighter copy: a stored
  geometry without its geometry, gradient or dash, a shape or picture without its shadow, glow or soft edge. The
  Audience screens draw such objects whole from units; the editor draws them whole into the node cache it keeps
  for every object, so the editor and the screens agree. It does so only on a fine pointer, while no service is
  live (the hub's service as the operator mirrors it, on any computer: the browser cannot tell the computer that
  runs the service from one that edits, so every computer keeps the lighter drawing, and a GO is never behind a
  whole drawing), and not with the technician's `?editor=light` on the operator's URL (beside `?profile=`, read
  once). An iPad with a keyboard and trackpad reports a mouse and is treated as a desktop, as its thumbnails
  already are. The rule is a function of the slide's objects, its budget, the selection and the last plan
  (`planWhole`, `drawWhole`, `sameDrawn`): an object goes whole when its own drawing is within one geometry
  estimate and one slide of effect area (`WHOLE_BOUND`), its cache fits the canvas's 8 M device px node cache at
  this zoom (past it the node would be drawn live at every redraw) and the whole caches together stay within 32 M
  device px (`WHOLE_MAX_PX`); otherwise it keeps the copy, counted. The selected object is drawn whole in the plan
  that finds it (an edit never shows the copy for a frame); the others one a turn in z-order at idle moments
  (`requestIdleCallback`, timeout 200 ms; 16 ms without it), the next turn asked for only after the last one's
  frame. A move or a turn keeps a whole object whole (the cache is over the box at the node's origin, unrotated);
  a changed drawing is the copy until it is made again; a zoom within a tenth keeps the cache, past it every whole
  node is made again in its turn, drawing from its old cache meanwhile. Going live demotes nothing (a node that is
  unchanged keeps its bitmap); a node that changes while live draws the copy until End service, when the queue
  fills again. A stored path past `GEOM_COST.geometry` stays its simple form in the editor (the screens draw it
  from a sliced unit), and so does an object too big to cache at a high zoom (zooming out draws it whole).
  Wherever the editor keeps the copy of the selected object for a lasting reason (those two, a live service, a
  coarse pointer, `?editor=light`), the Object panel says so in one muted line under the object's name, "Too
  detailed to draw here while you edit; the screens draw it whole." (OQ-LE2, the owner's words of 2026-11-20;
  `WholeNote.tsx`, fed by the list `planWhole` returns and the canvas hook publishes after each commit): it is
  gone once the whole drawing has replaced the copy, and an object waiting for its turn has none (the selected one
  never waits). The counts are on `window.__ordo.editor().whole` (`wanted`, `drawn`, `pending`, `blocked`, `px`,
  `skipped` by bound, cache and total, `stale`, `live`, `coarse`, `light` and the times of the last whole draws).
- Editing a text box's plain text keeps its formatting: `editText` (`@ordo/domain`) shifts, trims and
  splits the runs and paragraph styles with the change, placed by the textarea's caret; splitting and
  merging slides cut and join them with the lines (design/27 §11).
- Lyric Script (`SongReflowEditor.tsx`, pure parts in `songScript.ts`; songs open in it on a desktop,
  'Slide Canvas' switches): the sections as cards, each slide's words in a field, the arrangement's steps,
  chords and notes, and the screen previews beside them; 'Song info' has the fields of the Presentation panel's
  song section (`SongInfoFields.tsx`), and a slide's right-click menu is the slide list's (`slideMenu.ts`).
  A slide someone else is editing (design/31 W4) is named so and is locked alone; opened, it has the bar with
  'Ask for it' and 'Take over'. A change, an undo or a redo that would touch it is refused.
  A field shows the slide's lyric object's own stored
  text (`scriptText`: its `lyricObjectId`, else its first text box), never `firstText`, which writes
  automatic numbers and bullets into the text for bands and labels; it writes through the same `editText` as
  the Object panel's field, placed by the field's `selectionEnd` (`typeScript`), and an unchanged value
  records no undo step. So typing in a numbered or formatted song keeps its numbers a paragraph style
  (before, each keystroke stored the labels again: '1. 1. Amazing grace') and bold or italic on their
  letters; a plain song stays plain. Every split cuts that raw text through the domain's slide split
  (`splitSlidePieces`, as the slide list's 'Split lyrics' does: the new slides are copies of the slide with
  their piece of the lyric object, runs and paragraph styles kept on both sides; a copy keeps the slide's
  other objects, background, notes and hidden flag, but its Bottom-Third Stream text and own sound stay on the
  first piece only, so each piece's strap shows its own words,
  `e2e/editor-script.spec.ts`), one undo step, the focus
  then in the first new slide's field: '---' and Enter (the typed value is stored first); 'Split at cursor'
  and Alt+Enter (Opt+Enter) at the caret of the field that has the focus only (a field never focused
  reports a caret at 0), an empty next slide when the caret is at the end, nothing at the start or without
  the focus (never a cut in the middle of a word); Auto-split (2 lines) by the raw lines that hold words.
  The stream tag ('3 lines: too long for the livestream (2 lines)') counts those raw lines.
- Text ops (M4; `views/editor/ops/text.ts`, applied through `actions.ts`, one undo step each, nothing
  recorded when nothing changes): `formatRange` formats the textarea's selection (runs split, normalized,
  equal neighbors merged, at most 2,000, values bounded as the schema bounds them; Clear formatting
  removes every run field), `resizeRange` scales its sizes relative to the box size (an effective
  2-1,000 px; back to the box size drops the override), `setParas` styles the whole PowerPoint paragraphs
  it touches (a soft line inherits the change; exact and proportional line spacing replace each other),
  `selectionStyle` / `selectionParas` give the text controls and the paragraph strip their values (resolved
  as the engine resolves them, mixed fields listed), and `refitText` is 'Re-fit text'. A text edit never
  touches the box style, so PowerPoint's stored fit scale (`fitScale`) holds while the text fits and the
  engine fits smaller when it does not; only 'Re-fit text' clears it.
- Themes keep the lyric runs' structure (`themedRuns`): applying one drops each run's face, color, size,
  letter spacing, outline, shadow and highlight, keeps weight, italics, underline, strike, caps, language
  and the verse superscripts (`baseline`) and paragraph styles, and drops the stored fit scale (the theme's
  box is fitted again). Formatting the lyric object of a themed presentation marks the slide's override
  `runs.<field>` (`runs.color`, `runs.sizeScale`, ...; `runs` keeps every one), so the next theme keeps it,
  as `style.<field>` keeps a box style field. A choice that sets several fields marks every one of them: each
  contrast choice (the floating bar's Clean, Soft shadow, Outline and Outline + shadow, `contrastChoice`) sets
  the outline and the shadow and marks `style.outline` and `style.shadow` (Clean also takes a glow, a box and a
  gradient off, as the look "Clean" does, and marks those), and a tile of the Object panel's Text
  look marks every field a look sets (`LOOK_FIELDS`), so the next theme keeps exactly what was chosen.
- A theme saved with another text style or lyric box, or restored from its history, is offered to the songs that
  use it (`state/themeOffers.ts`, `views/library/ThemeOffer.tsx`, over the theme's picture; a new name or "New
  text boxes" offers nothing). It counts the songs (`kind: 'song'`, not decks) that Apply would change. "Update"
  (`themeSongs.ts` `updateSongs`) takes them one after the other: `withTheme` runs Apply through the same steps as
  `change()`, and the save carries the song's `rev`, so a newer version is never overwritten. A song that is view
  only, has an unsaved draft on this page, or has a slide held by someone is left as it is and named, with Try
  again; when the hub does not answer, the rest is left too. Each song's history has the version before. A
  running service keeps the versions it began with (ADR 0034). The offer lasts until it is answered or the page is
  closed.
- The Background dialog has a row of colors at its top (`BackgroundColors`): the theme's and any other, for this slide or for all without
  an image, by the same `setSlideColor` as the Slide panel's color; on a slide with an image or a countdown it takes its place
  (`colorInPlace`). Not for a whole song.
- The canvas-first top bar's Background (beside + Text, + Picture, + Video and Shapes) is the Slide panel's
  'Replace…' for this slide (`replaceBackgroundWith(slide, media, 'slide')`, one undo step, the picker asks
  for media with a known size): on a slide imported from PowerPoint its bottom background shapes go and its
  background picture is re-cropped to the new one, a video becomes the slide's motion background, so the
  picked background shows on the canvas and the screens (before, it set `backgroundMediaId` under the
  slide's own PowerPoint background shape, which still covered it).
- Property panel bound to the selected object's schema.
- Clipboard (`views/editor/ops/clipboard.ts`, `actions.ts`): text copied in ordo keeps its runs and
  paragraph styles (`data-ordo-rich`); HTML from other apps (Bible Gateway's verse numbers and red letters,
  Word, Google Docs, web pages) becomes runs and paragraphs; slide objects copy as `data-ordo-objects`, so
  they paste on another slide, another tab or another device. Both payloads carry their format (`v`,
  `CLIPBOARD_FORMAT`): ordo reads its own and the unversioned first one and leaves a newer one alone (the
  paste falls back to the HTML's text). Clipboard HTML is untrusted (design/21): the reader is a small
  tokenizer, linear in the HTML whatever it holds, bounded by `CLIPBOARD_LIMITS` (4 M characters read,
  100,000 nodes, 256 levels, 20,000 characters of text, 200 objects) and never throws (fuzzed in
  `clipboardHtml.fuzz.test.ts`). An object pasted from the system clipboard is kept only if it passes the
  slide object schema (its parsed data: unknown keys dropped), the importers' sanitize dispatch
  (`@ordo/importers` `sanitizeObject`, loaded with the first such paste so it stays in the importer's chunk;
  M9's tables, charts, decorations, warps and 3D looks included) and the render clamp; its re-import
  identity (`origin.shapeId`, `ph`, `role`) is dropped and only `origin.group` kept, renumbered, so a pasted
  shape with its text still selects as one. A paste inside ordo (the in-memory copy) and Duplicate keep the
  whole origin and `locked`, as before. A text paste never takes a box past 20,000 characters. When objects
  of a `data-ordo-objects` payload are left out, a toast says how many ("2 pasted objects could not be used
  on a slide: nothing was added"); a payload whose objects all fail is still an object paste (its HTML's text
  is not pasted as a text box). #24's readers that need no open panel (the floating bar's `o.style` and
  `o.text`, the hidden backing text field, the deck swatches) only ever see objects that passed: they and the
  Object panel are server-rendered for thousands of mutated objects the paste keeps
  (`untrustedReaders.test.ts`).
- Every add stops at what the screens draw (`canAdd`, `ops/slides.ts`): the render clamp draws at most 200
  objects and 16 distinct pictures of a slide at once and drops the topmost, which would be the volunteer's newest.
  The toolbar's Text, Image, Video and shapes, a pasted picture, text or objects, and Duplicate check first
  and say why they did not add ("This slide already has the most objects a slide can show (200)" or "…the
  maximum number of images (16)…"). A picture pasted from the clipboard is added when its upload finishes, unless the
  presentation went live meanwhile.
- More than 16 pictures, up to 50 (`MANY_PICTURES_ON`, `SLIDE_PICTURES_MAX`), go on a slide that the screens can show
  whole in another way (`picturesRefusal` of the domain, design/29 §1.14). Refused as before, with what to do about it:
  a slide with effects, and one with more than 16 pictures in front of a playing video. Pictures are counted as the
  slide is shown, those of its layout too, and the words say so when some came with the theme. `change()` refuses the
  reverse (`picturesGuard`: an effect or a video behind the pictures of a slide that has more than 16, a replaced
  picture, a picture put on the layout), so no way in is missed; a slide that an import made so stays editable, and
  one that comes into the deck as a new slide is said (`newSlideNote`).
- Errors (`components/ErrorBoundary.tsx`): a render error stays in the part of the page it happened in. In
  the canvas-first editor the stage (the Stage lens or the canvas), the side panel, the tray of screen
  previews and the Lyric Script each sit in an error boundary whose fallback says that part could not be shown,
  that the screens and the live controls are not affected, and offers Try again and Undo (a new slide or an
  undo draws it again by itself). The floating bar has a boundary of its own whose fallback is no bar, so an
  object the bar cannot read never blanks the canvas under it. The app puts one around each page, so the
  navigation, the toasts and the sign-in overlay always stay (`PageError`: 'Try again', and the menu to go
  on; on the Live page, whose slide grid and buttons are the live controls, it says instead that the screens
  keep showing what is live and the keyboard and pedals still work, and to press Try again). Each is logged.
- Pictures are drawn with their crop, flips and mask (`ImageObject.crop`, `flipH`, `flipV`, `mask`) by the
  same `drawImageFit` every other drawer uses (design/27 §11 item 6; M4 item D, `CropControl.tsx`, pure ops
  in `ops/pictures.ts`, one undo step each, the crop fields coalescing per picture). The Object panel's
  picture section has:
  - Crop: Left, Right, Top and Bottom as percentages of the picture, named as seen on the slide (a
    mirrored picture's Left is its source's right share), each kept short of its opposite side; a negative
    share leaves that side empty. 'Reset crop' shows the whole picture. A stretched picture whose cropped
    part is not the shape of its box (a 4:3 photo stretched over a 16:9 box) says so and offers 'Keep
    proportions': the largest part of it with the box's aspect, centered where it is.
  - 'Crop' (`aria-pressed`): the whole picture is drawn faintly around its box; dragging it
    (or the box) moves the picture behind the box, the arrow keys move it by 1 px (Shift: 10), and eight
    handles (30 px under a finger) scale it at its own aspect about the opposite corner or side, so the
    handles never distort it. The box stays; the selection's Transformer is hidden meanwhile. Enter or
    Escape, a click on another object or on the slide, or the button again ends it. Every handle has its
    numeric field.
  - 'Crop to shape' (the shape gallery; with track S off a radio group: None, Oval, Rounded). 'Corner radius' has
    one place (`PictureCornerField`): px for a plain picture, % of the shorter side under the Rounded shape,
    disabled under any other shape, which draws its own corners; removing the shape also drops a radius that was
    only the importer's stand-in for it. A PowerPoint mask the radio group does not offer (another preset,
    custom paths or a geometry file) checks no choice; picking one replaces it. Flip horizontal and Flip vertical are toggle buttons.
  - 'Replace' keeps the look, not the crop numbers: a stretched picture is cover-cropped to its box,
    centered on the old crop's center, so a picture of another aspect is never distorted; a contained or
    covered one keeps its fit and drops the crop. Box, mask, flips, opacity, radius and a video's clip stay.
  - All of these are read-only on locked art and while the presentation is locked.
- Saves via `PUT /presentations/:id` with `rev`. On 409 a revision only the PowerPoint jobs saved is taken
  over (`adoptJobSaves`, also as soon as the library shows it: unsaved edits are kept, a follow-up's slides
  taken slide by slide, a re-import's through the three-way merge below, so a slide the volunteer changed
  while the re-import rebuilt it is a conflict, not a silent loss; the undo and redo steps move with the
  draft, so an undo never takes the job's work back out); else the version that won (the 409 body's `current`) is merged with the draft by
  a three-way merge over the base (`views/editor/merge.ts`, design/27 §11 item 17): edits to different
  slides, or to different boxes of one slide, are combined, the draft becomes the merge on their revision
  (undo and redo move with it, so an undo never takes their work out) and saves again, with a toast. Where
  both changed the same box, slide field or presentation field differently, the conflict dialog
  (`ConflictDialog.tsx`) lists what overlaps by slide number and keeps 'Reload theirs (discard mine)' and
  'Save mine anyway'; Cancel has the focus, which goes back where it was when the dialog closes. The
  'Someone else saved' banner says that saving combines the two.
- Speaker notes (PR #28): the Speaker Notes Dock under the canvas (`SpeakerNotesDock.tsx`; Alt+N opens and
  closes it, and it opens by itself on a deck with notes in a tall window; the first Alt+N closes a dock that
  opened by itself, as it opens one that did not) edits the slide's `Slide.notes`
  with `**highlights**`, bullets and `[PAUSE]` cues (Ctrl+B in it marks a key phrase) and shows them as the
  stage will. On a desktop it is the one place to write them on the canvas (the Slide panel has its own field on
  touch only, where there is no dock). The slide list's 'Speaker Notes' and the top bar's switch,
  'Notes' beside 'Canvas' on a deck as 'Script' beside 'Canvas' on a song, open the Speaker Notes view
  (`DeckNotesEditor.tsx`, lazy), every slide's notes in place of the canvas. All of them edit through
  one field (`NoteField.tsx`), which writes through `updateSlide` on the draft.
- Disabled with a banner when the presentation is referenced by the live plan.
- The editor's shortcuts follow the focus (`views/editor/editorKeys.ts`): an open dialog keeps every key
  (Delete on its Close button never deletes the object behind it, Enter presses its buttons); a field keeps
  its own keys (Ctrl+S still saves); a focused button, link, radio or menu item keeps Enter, Space, the
  arrows (a radio group moves between its choices without nudging the box) and Delete, and only the Ctrl
  commands (undo, redo, duplicate, find) apply; with the focus on the slide canvas or the page, Delete, the
  arrow nudges, Enter (edit the text) and Escape (drop the selection) apply too. The non-modal Find card
  (`data-nonmodal`) is not a dialog for this: its fields are fields and the canvas keeps every shortcut
  while it is open. In the canvas-first layout a selected text box has a hidden backing text field
  (`#ordo-text-editor` marked `data-backing-text`, SlideCanvas.tsx), which the inline editor and the
  floating bar type and format through; when inline editing ends (Escape, a click away) and that field
  still has the focus, it is blurred (`releaseBackingField`), so the next ArrowRight nudges the box, Delete
  deletes it and Escape drops the selection, instead of moving an invisible caret or deleting letters
  nobody sees. While a text box is typed in, Tab and Shift+Tab go to the slide's next and previous text box that
  can be typed in (`tabTyping`: in the order of the stack, from the last to the first again; locked boxes are passed
  over; the caret after the box's words, so that nothing written is replaced), also with the Object panel open; the
  slide's only text box stays the one typed in. So the keys never go to a control beside the slide (Decks' speaker
  notes) while the caret blinks in the words. A table's cell keeps its own Tab ("Table editing"), and in Decks a list
  (indent) and an offered verse (take it) have the key first. Escape ends the typing. In Booth Tab then goes from control
  to control, as it does with a box only selected. In Decks on a computer it goes from thing to thing on the slide (`tabSelection`:
  in the order of the stack, a group as one, locked things too, not the fixed background; with nothing selected the first, or
  the last with Shift), and Enter types in a box or a shape. Past the last thing, or before the first, the key is the browser's
  again, so nobody is held on the slide: Shift+Tab, Tab is the short way out from nothing selected. A picked table cell has its
  Tab first. The backing field sits on the stage at the caret (`caretOnSlide` × the stage scale, turned
  with its box), so an input method's candidate window opens by the text being typed. Keys an input method
  is composing with (Chinese, Japanese, Korean: `isComposing`, or key code 229) are its own in every editor
  key handler (`composing`, editorKeys.ts: the inline editor, the backing field, the Object panel's text
  field, the typography card's shortcuts, Find's Enter and Escape, the Lyric Script's Alt+Enter): Escape
  cancels a candidate without ending inline editing, Enter confirms it without jumping to the next match or
  splitting a slide, and the arrows choose a candidate. In the Speaker Notes view and the Lyric Script the
  canvas is not shown, and the focus is often on the page, which reads as the canvas (the button that opened
  the studio is gone; a click outside the Lyric Script's text leaves the focus on the page): what the canvas
  had selected stays selected but no key acts on it there, neither the arrows' nudge, Delete, Backspace, Enter,
  Tab or Escape (a table's cell keys included), nor duplicate, copy, cut or paste onto the slide (`studioRef`
  in EditorView.tsx; e2e/editor-keys.spec.ts, and e2e/editor-table.spec.ts over a selected cell). Ctrl+S, undo
  and redo, Find and Alt+N still apply; Up and Down (and Page Up and Page Down) move between slides there even
  while the hidden canvas has something selected; and the studio's own fields keep their keys.
- Groups and locked objects (design/27 §11 item 5 and "Locked objects"; pure ops in `views/editor/ops/group.ts`,
  the panel's parts in `GroupPanel.tsx`). The selection is a set of objects with a primary one, which the
  Object panel edits. A click on an object of a group (`origin.group`: a flattened PowerPoint group, or a
  shape with its text) selects the whole group, a click on an object already selected keeps the selection
  (so the press can drag it), Alt-click or a long press under a finger (500 ms) selects one member, and
  Shift-click adds or takes out an object's group (Shift+Alt one member). The Transformer spans every
  selected object (but for a shape with its words, "Words in a shape" below): a drag of any of them moves them all (the group box snaps as one), its handles scale every
  member's box about the group box (font sizes, insets and stroke widths do not scale) and turn them about
  its center. Delete, Ctrl+D (the copy is a group of its own, 20 px off, selected), the arrow keys and the
  touch nudge bar, the z-order buttons (the selection moves as one contiguous block) and Ungroup (toolbar;
  the touch Arrange menu while a group is selected) act on the selection, one undo step each. With several
  objects selected the panel says so, offers 'Select one' (Alt-click's equivalent) and Ungroup, and its box
  editor edits the group box (X, Y, W, H and 'Rotate by', which a selection with a table or a locked object does not
  have); a member selected alone offers 'Select the group (N)' and 'Take out of the group'. A locked object (PowerPoint art, SmartArt, table grids) has a lock badge on
  the canvas and 'From PowerPoint (not editable)' in the panel: it can be moved, resized (art keeps its
  aspect: corner handles only, W and H linked), deleted and reordered; it does not turn, and its text, style
  and geometry fields are disabled.
- 'Align to slide' (the box section's bar in the Object panel: left, center, right, top, middle, bottom; and,
  for a selection of several objects, the floating bar's Align menu) and 'Screen placement' (a text box's
  cards: Center, Lower third, Tall lower third, Top; `lib/placements.ts`, the theme editor's too) act on the whole selection as one block, as
  the box fields and the Transformer do (`actions.ts` `placeSelection` through `placement.ts`
  `placeObjects`, one undo step): a
  PowerPoint shape with its text, a group or a table's cells never come apart. The block is the
  selection's bounds as drawn (`groupBox`: each member turned about its center), so a turned box aligns by
  what the screens show and keeps its turn; a placement card scales the block onto its box (members keep
  their place in it, a locked picture its aspect). On a deck that is not 16:9 both work inside the deck's
  own area (`source.native.slideRect`, the canvas's 4:3 guide), the cards' boxes scaled into it
  (`presetIn`); the card whose box the block is near shows as active. Placing a themed song's lyric box
  marks its `box` override, as the box fields do. Nothing moves under the live lock; a locked object's box
  may.
- Formatting text (M4; `views/editor/UnifiedTypography.tsx`, `TextControls.tsx` and `ParagraphStrip.tsx`,
  applying `ops/text.ts` through `actions.ts`, one undo step each; their values and actions are
  `textFormat.ts`). The panel's 'Typography' controls over the text field and the floating bar work on the
  selected characters (the panel's pill says 'Selection'), else on the box ('Whole box'): font, size (typed, or − / + by 4 px, within
  `TEXT_SIZE`), Bold, Italic, Underline, All caps, weight, color (a solid color takes the place of a
  gradient) and alignment (it ends Justify; on a selection it is the touched paragraphs'). Strikethrough,
  Superscript and Subscript (verse numbers), the highlight, Clear formatting and, under 'More for selected
  characters', caps, letter spacing, outline, shadow and language are for characters only: they keep their
  place and are disabled with the reason while nothing is selected (in the bar they are in the `Aa` menu, see "Object
  bars"). In the options panel (`OPTIONS_PANEL_ON`) these and the weight are folded under 'More text formatting', which
  keeps the panel within the Look cuts' count (`test/lookCuts.test.ts`). Pressed states and values show the
  selection (`aria-pressed="mixed"` and 'Mixed' where it differs), and a value equal to the box's removes the
  override. A field a themed lyric box sets itself has a dot (`OverrideMark.tsx`).
  Ctrl+B / Ctrl+I / Ctrl+U work in the field; a button gives the field its focus and selection back, and a
  pointer never takes them away. Ctrl+Z and Ctrl+Y (Ctrl+Shift+Z) in the field are the editor's undo and
  redo, not the field's own (which knows nothing of a Bold), so Bold then Ctrl+Z takes the Bold back; the
  caret stays where it was. The field's range is put back as the key is handled (after an undo, a redo, a
  cut or a paste the editor made), never a frame later, so a click or keys that follow at once keep their
  own selection (`fieldSelection.ts`). The 'Paragraph' strip under the field styles the PowerPoint paragraphs the
  selection or the caret touches, and every one when only the box is selected, whatever caret typing left (`paragraphRange`): Align and Direction (Auto, Left to right, Right to left) as radio groups, List (bullets
  • ● ■ ▪ ➢ ✓, numbers 1. (1) 1) a. i. with 'Start at'; a list started on paragraphs without an indent gets
  a hanging one wide enough for its labels, and "No bullets" takes that away again but not what else a paragraph was moved in by, `withoutBullets`), Level and Indent − / + (each paragraph from its own value),
  space before and after, and line spacing (as the box, a multiple of single, or exactly). Number fields
  apply as they are typed, coalesced into one undo step per field. Every control is a design-system
  button or field (44 px under a finger).
- Text box options (TextStyleEditor's `box`, in the Object panel only; themes and looks keep their editor):
  Text overflow, one choice of 'Show all text' (the default), 'Shrink to fit' and 'Clip to box' for every
  selected text box (`autofit: 'shrink'` and `overflow: 'clip'`, read and written only by `textOverflow.ts` in
  `@ordo/domain`: a box with both fields shows and shrinks as 'Shrink to fit', and keeps the clip until another
  choice is picked; boxes that differ show no choice); 'Re-fit text' beside 'Shrink to fit' (clears
  PowerPoint's stored fit scale, so the text is fitted again from full size); Wrap lines, which is
  independent of it, the four insets in place of Padding (the padding keeps the smallest, the
  closest value for an older build), Direction, a fallback font for a second script and 'Line spacing like' (ordo or PowerPoint).
- Guides (`CanvasGuides.tsx`, `textFit.ts`): a text box whose text does not fit, laid out as the drawers lay
  it out (the rich engine's `overflow`, a shrink-to-fit box only past its smallest fit; legacy text whose
  lines are taller than the box), has a dashed red edge on the canvas, and the Object panel says "Text does
  not fit: set Text overflow to Shrink to fit or enlarge the box" (a box already shrinking: enlarge it or
  shorten the text; with Wrap lines off, turning it on is named too). A box set to 'Clip to box' has neither:
  its text is cut on purpose, and is shown whole while it is edited. An imported deck that is not 16:9 (`source.native.slideRect`) has its area outlined and the
  bars outside it shaded, so text stays inside what PowerPoint showed.
- Slide and presentation ops for churches (design/27 §11 items 6-11; pure ops in `views/editor/ops/slides.ts`
  through `actions.ts`, one undo step each, saved with the presentation). 'Find…' in the toolbar (Ctrl+F
  outside a text field) opens Find and replace (`FindReplaceDialog.tsx`): Find, Replace with, Match case,
  Whole words (letters, marks and digits are word characters; a typed space also finds a no-break space);
  the count ('3 matches on 2 slides', a polite live region) and every match listed by slide number with the
  text around it before anything is replaced, hidden slides included and tagged, locked objects left out; a
  listed match opens its slide and starts inline editing on the canvas with the match selected
  (`goToMatch`; under the live lock, on a locked box or on a slide that shows its PowerPoint picture the
  match is only highlighted), so what is typed next shows where it lands. The card is non-modal and docked
  at the top right of the stage pane (in the Lyric Script, which has no stage, it floats over the page): it
  never covers the slide list or the open side panel's tabs, and the floating bar keeps clear of it. Escape
  ends inline editing first, then closes the card, then drops the selection. Replace all replaces every match
  as typing the same change in the text field would: only the part of the match that differs is replaced
  and takes the formatting of the text it replaces (a bold red date stays bold and red, the plain words a
  match also covers stay plain; the box style and its stored fit are untouched). A match on a slide that
  shows its PowerPoint picture on the screens is marked, since the change does not show there. The slide list dims a
  hidden slide (its number and picture; the Hidden tag stays readable), and the selected slide's actions
  have 'New slide like this' (a copy right after it with its text cleared, keeping each box's style, its
  first paragraph's style and the formatting of a run over its whole first paragraph, without notes, the
  hidden flag, a scripture reference or the PowerPoint picture; the new slide opens) and a 'Hidden' toggle
  (`aria-pressed`). The Slide panel's Background shows the picture the slide shows and where it comes from
  (from PowerPoint, this slide only, the next slide's, the presentation's default), 'Replace…' (images and
  videos) with a scope radio group, 'This slide' or 'All N slides using it'. Over them is the switch of where
  the background comes from (ADR 0042; `backgroundFrom`, a radio group drawn as one bar): 'Same as before' (the
  slide has none of its own; it reads 'Default' where the presentation has a background, which then shows),
  'Same as next' (`Slide.backgroundFromNext`) and 'Its own'. The first two are `slideBackgroundFrom` (one undo
  step): the slide gives up its own picture or countdown, an unlocked PowerPoint background picture and page
  colour and a ProPresenter clear, and the section says what it then shows, with a see-through preview where
  that is no picture. 'Its own' offers the picture and, where the slide shows none, the colour; the slide
  changes when one is chosen, and a countdown chosen for it makes it its own too. 'All N slides without a
  background image' leaves the other slides that show the next slide's as they are. It takes the place of
  'None' and 'Use the default'. Every picture of a slide in its
  deck alone (the slide list, the canvas, look previews, cards, print, exports, a link) asks `shownBackground`;
  a plan item has no "keep the previous background" any more, since every item does. The Presentation panel
  has 'Replace on all slides…' for the deck's background (its
  default, else the picture most slides show). A replace rewrites every use of the picture: slides' and the
  presentation's `backgroundMediaId` (drawn cover-fit) and `role: 'bg'` pictures, re-cropped by the picture
  replace rule so a picture of another aspect is never distorted; a slide with a solid PowerPoint background
  loses that shape so the picture shows; a video becomes a motion background. A box from a PowerPoint
  placeholder (or layout shape) offers 'Apply to similar boxes…' in the Object panel, confirmed with the
  count ('Apply to 12 boxes on 12 slides?'): the similar boxes take its style and paragraph styles by level,
  keeping their text and runs (a themed lyric box marks the style fields it now overrides). A picture that
  covers the whole screen offers 'Use as background', which moves it to the slide's `backgroundMediaId`
  (on a 4:3 deck a picture covering only the slide area stays a picture: a background is drawn over the
  whole screen and would lose a quarter of its height). The pickers of 'Replace' and the background replace
  list a picture still being processed but let it be chosen only once its size is known (a stretched
  picture replaced by one of unknown size would be distorted; `replacePicture` gives such a picture
  `fit: 'cover'` as a safety net); each thumbnail is a button named by the media name.
- Media playing in place (design/27 §8, §11 item 14; `views/editor/MediaPanels.tsx`, pure ops in
  `mediaOps.ts`, one undo step each). '+ Video' (touch: Add → Video…) adds an ImageObject whose `mediaId`
  is the video, so every drawer shows its poster, with `play` {start automatically, no loop, hold the last
  frame}, sized to the video and centered. Its Object panel has a Video section: Start (automatically, or on
  click: live paused at 0, F8 plays it), Loop, At the end (hold the last frame, rewind to the poster, go to
  the next slide), Volume (dB, default the media's gain), Mute, Hide while not playing, 'Replace video…' (the
  object then shows the new video's poster) and Use poster only. A slide plays one video, the lowest object
  with `play`: the panel of any other names the one that plays and offers 'Play this one instead', which
  removes `play` from the others. A picture whose media is a video offers 'Play the video in the slide'.
  The Slide panel's Sound section picks an audio file for `Slide.audio` (Start, Loop, Volume, Mute, 'Keep
  playing for (slides)') and says that it stops plan audio that is playing when it starts (as the slide goes live, or on F8 for an on-click sound). Both panels say when the clip is
  missing, still processing or failed (the slide then shows its poster or stays silent). Picture pickers
  list, open and upload images only (a dropped file of another kind is not uploaded); the canvas marks an
  object with `play` with a ▶ badge; the slide grid tags slides with `video` / `audio` (amber when the clip
  will not play).
- PowerPoint shapes (design/27 §11 "Mapping", §15 M6; `views/editor/ObjectShapeFields.tsx`, its patches pure
  functions in the same file). The Shape section shows a stored geometry read-only in place of the
  rect/ellipse/line picker: the preset's name with each adjust value (the stored one, else the preset's
  default, evaluated as the drawer evaluates it), or a freeform's path count. Fill is none, a solid color,
  or a linear (angle) or radial gradient of 2 to 16 stops, each with a color and a position; every gradient
  edit also writes the legacy `fill` as the first stop's color, which an older build draws. The stroke has
  a dash and, on an open outline (a line, an arc, a bracket, a connector, or a shape that already has one), a
  start and an end arrowhead with its size; a solid dash and no arrowheads store nothing, so a plain shape
  keeps its legacy drawing. Shadow on adds PowerPoint's 'Offset: Bottom Right' outer shadow, or keeps an
  imported one. A locked shape's style fields are read-only; its box stays editable.

### Object bars

_The floating bar's registry (`views/editor/objectBars.ts`, `FloatingContextBar.tsx`)._ Like the Object panel's
sections, the floating bar is a list of bars, each a component given one context (the object; `off` for the
live lock or a locked object, `readOnly` for the live lock alone; `setObj`, the one way a bar changes the object
as an undo step; the tail actions; the text selection; the slide, the draft and how many objects are selected).
The bar shown is the first by `order` among those that apply to the primary object (for a selection of
several objects, among the multi-selection bars). The built-ins
(`BUILTIN_BARS`, `OBJECT_BAR_ORDER`): the multi-selection bar (Align), a text box's, a plain shape's (geometry,
fill, outline), a picture's (Crop, Replace, Use as background, Loop) and the neutral bar, last: what the object is
('Chart' with 'Edit data', 'Decoration', 'Rectangle' with 'From PowerPoint (not editable)' when it is locked:
`objectName.ts`, one name for the panel, the bars and the menu), then the tail actions (`ObjectActions.tsx`:
Arrange, Duplicate, Delete; also in the panel's title row, since the bar is hidden while the panel is open).
A locked text box, picture or table gets the neutral bar too. The shape bar applies to unlocked shapes
without a table, a chart or a decoration only: its geometry select and fill pill write the legacy fields
(`shape`, `fill`, `gradient`) that only an older build draws for those, and a locked shape's fields are
read-only, so those objects get the neutral bar (`test/objectBars.test.ts`). M9's editor tracks add their bars
with one line in `OBJECT_BARS`, as the panel's sections are added: the
table's is there (see "Table editing"); a chart and a decoration keep the neutral bar until their tracks add
theirs.
Actions of one kind of built-in bar (W's Bend on text, S's Crop to shape, E's Effects) register
with `registerBarAction({ kind, group, order, Component })` (track I's slot registry): the text, shape and picture
bars render them by order in the group each names (`main` or `look`), with `INSERT_SURFACE_ON`.

Every bar is built alike, so that one learned is all of them:

- **Groups** (`BarGroup.tsx`) with a line between two, always in this order: what the object is or holds (font and
  size; Change shape; Crop, Crop to shape, Replace…), its colors and lines, its look (Contrast and Bend; Opacity and
  Effects), then the tail: Arrange, Duplicate, Delete, and More…. Ungroup is in the Arrange menu, there only while a
  selected object is of a group.
- **One button**: flat, 28 px, no box; blue while it is on or its menu is open. Only what is typed or picked in place
  has a box: the font and the size. The warning of a font the hub does not have is inside the font's box.
- **Words** where a picture would not say it, and a color always with what it paints: `Fill ■`, `Outline ■`, an `A`
  and a marker over their colors (`PaintFace`), never a bare hex code. The dash is drawn as it is.
- **Nothing off for long**: what works only on selected characters is one menu, `Aa` (All caps; Strikethrough,
  Superscript, Subscript, Clear formatting), under a heading that says so. The highlight alone keeps its place and is off.
- **Nothing moves**: no button comes, goes or changes its width as the selection inside the object changes. The bar
  does not write out its scope (the canvas shows it); it is there for a screen reader (`aria-live`).

### Insert surface (0.15.0, track I)

_One registry of Insert entries (`views/editor/insertKinds.ts`) drives the desktop island, the coarse Insert panel
and the Command Palette's Insert group (switch `INSERT_SURFACE_ON`, `editorTools.ts`; off is 0.14.0's island and
flat Add menu, pinned by `test/insertSurfaceOff.test.ts`)._ Entries in order (`INSERT_KINDS`): `+ Text`, `+ Picture`,
`+ Video`, `Shape`, `Line`, `Table`, `WordArt`, `Progress`, `Chart`, `Countdown`, `QR code`, `Sound`; an entry whose track's switch is off is
left out (`Line` and `Progress` with `SHAPE_TOOLS_ON`, `WordArt` with `WORDART_EDIT_ON`, `Chart` with
`CHART_ON`), the others keep their order. On a laptop the
island shows them as buttons (galleries with a caret) and folds them from the right into `More…` when the toolbar is
narrow (priority+: `+ Text` and `+ Picture` never fold; measured widths, `data-island-free`). Under a finger `Add` opens
the Insert panel (96 x 80 tiles; a bottom sheet below 700 px), Table included, so the iPad can insert a table; a
gallery replaces the panel's content with a Back button and its name. A gallery opened from its own button does not write
the name again (the button is lit right above it), except in a bottom sheet. Every gallery sits on `InsertPopover` (portal, outside press
and Escape close it, focus back to the trigger, the live lock closes it) and closes after one insert. An insert lands
at the center of the visible slide (zoom and scroll aware), nudged 24 px off an equal object, as one undo step; on a
song slide whose lyric box is the fallback the box is pinned first (`lyricObjectId`), and a slide whose stage or
strap text changes shows a 6 s note. A slide kept as a file disables the entries with its reason. After an insert a
laptop selects the object (a text box in inline edit, "Your words" selected); a tablet scrolls the docked Object panel
to the kind's section (`data-ed-section`) with the focus on its first tile. Every write of the new tools reads the
lock when it runs (`lockedWrite.ts`: `liveLocked` in the store, a frame writer for drags canceled when the deck closes), and a
desktop hover can preview a cheap style (`previewOverride`, drawn by the canvas before the budget, never stored).
Tested by `test/insertSurface.test.ts`, `test/insertLock.test.ts`, `test/insertUi.test.ts`,
`e2e/editor-insert.spec.ts` and `e2e/ipad/insert.spec.ts` (touch audit with the panel and galleries open).

### WordArt editing (0.15.0, track W)

_Switch `WORDART_EDIT_ON` (`views/editor/editorTools.ts`, on). Off is the 0.14.0 editor exactly: the four contrast
cards, no WordArt insert entry, no Text look section, no Bend action on the bar (`test/wordartUi.test.ts` pins it).
No new stored field: a bend is `TextObject.warp`, drawn while `WORDART_ON` (design/27 B3)._

- **Insert.** `WordArt` (island, Insert panel, Command Palette "Insert: WordArt…") opens the look gallery (eight
  tiles drawn as real text in the theme font, "Outline + shadow" first); one tap inserts an unbent 1200 x 300 text box,
  120 px bold, "Your words" selected (a tablet focuses the Text look tiles). White on a dark or media background; on a
  light solid background a deck color with 4.5:1 contrast, else black, with a white outline or glow.
- **Text look** (Object panel; replaces the contrast cards): Style tiles (`textLooks.ts`, one table; its first four
  are the 0.14.0 cards' values), Fill (solid, linear, radial), Glow, Bend (None, six common bends and `All bends…`, the
  40 presets drawn by the renderer's warp painter, lazily), the bend's adjust sliders with Reset, Options (outline,
  shadow, box, glow size) and a contrast hint with Fix. A look picked on a themed lyric box marks every field it writes
  (`LOOK_FIELDS`: color, fill, glow, paint, outline, shadow) as the box's own, so a later theme change keeps them; the
  0.14.0 cards marked only outline and shadow. Owner decision R3-Q2 (2026-12-19): kept as designed.
- **Bar.** `Bend` on the text bar (track I's action slot): None, six bends and "All bends…". Choosing a bend while
  the box is edited ends the edit first; a bent box being typed in is drawn flat and says "The bend shows when you
  finish typing". The lyrics box offers no bend (stage and lower thirds draw it flat).
- **Undo.** Each tile is one `change()`; a slider drag is one undo step (`createFrameWriter`, keys
  `warp:<id>:adj` and `style:<id>:<field>`). Every committed bend, adjust or look changes the slide's drawn part, so a
  pre-rendered slide's picture is made again after the save; None gives the flat key back exactly.

### 0.15.0 switches

Each 0.15.0 feature has its own compile-time switch: a constant read as an injected default and tested both ways (a
test never edits one). With every switch below at its off value the app behaves as 0.14.0. Turning one off is a
build change (edit the constant and rebuild); the hub's key rows follow the drawn-part switches (`CHART_ON`,
`ADJ_WIDE_ON`, `WARP_OUTLINE_ON`, as `WORDART_ON` and `PICTURE_FX_ON` before them), so no picture keyed with a
switch on is served by a build with it off.

| switch                  | where                                  | track | value   | off (0.14.0)                                                          |
| ----------------------- | -------------------------------------- | ----- | ------- | --------------------------------------------------------------------- |
| `INSERT_SURFACE_ON`     | operator `views/editor/editorTools.ts` | I     | on      | 0.14.0 island, Add menu and table picker                              |
| `WORDART_EDIT_ON`       | operator `views/editor/editorTools.ts` | W     | on      | contrast cards; no WordArt insert, Text look or Bend                  |
| `SHAPE_TOOLS_ON`        | operator `views/editor/editorTools.ts` | S     | on      | three-item Shapes menu, legacy select, read-only pill                 |
| `EFFECTS_EDIT_ON`       | operator `views/editor/editorTools.ts` | E     | on      | shape shadow toggle only; no picture or shape effects                 |
| `CHART_ON`              | domain `charts.ts`                     | K     | on      | charts are LibreOffice art; no chart drawer, Chart entry or section   |
| `ADJ_WIDE_ON`           | domain `adjWide.ts`                    | S     | on      | `adjWide` not drawn: arcs at the clamped angle in `adj`               |
| `GO_ARM_STANDIN`        | renderer `stacks.ts`                   | G     | on      | the GO path as 0.14.0 (also per window: `?arm=wait`)                  |
| `PREPARE_AWAY_ON`       | domain `prepareAway.ts`                | H     | on      | no prepare worker; 3840 picture targets prepared on the asset thread  |
| `LIVE_BENT_PICTURES_ON` | domain `liveBentPictures.ts`           | M     | on      | a composite draws its bent texts directly in its draw turn            |
| `EFFECTS_AHEAD_ON`      | renderer `effect-warm.ts`              | E/MEM | on      | a GO's draw turn makes its pictures' effect layers itself             |
| `PICTURE_SHADOW_ON`     | domain `pictureShadow.ts`              | X     | on      | the converter writes no picture outer shadow; soft edge approx        |
| `WARP_OUTLINE_ON`       | domain `warpOutline.ts`                | X     | **off** | (off is the shipped value) sliced warp drawing as 0.14.0              |
| `BROWSER_FONTS_ON`      | pptx-scene `version.ts`                | B     | on      | embedded faces decoded by the hub only; such a deck parses on the hub |

`WARP_OUTLINE_ON` stays off in 0.15.0 by owner decision (2026-12-18): turning it on moves two measured text bounds by
1 px (`textInflate` 12 vs 11, `textStop` 31 vs 30). It is a named follow-up (B3a-c2: recover them by a real line-box or
rasterization fix, or the owner revisits the 1 px re-baseline then); do not turn it on without that. Off, warped text
keys and draws as in 0.14.0. 0.16.0 tried B3a-c2 (owner 2026-12-19: on only if all six presets meet their bounds
unchanged) and keeps it off: the product's rule still gives Inflate 12 (bound 11) and Stop 31 (bound 30); an
experimental "inner" line-box rule met all six bounds but moved 47 of 105 ink boxes the wrong way, by up to 4 px, and
was rejected. Judging it against PowerPoint's own pictures is a 0.17.0 follow-up (ADR 0020).

### 0.16.0 switches

Each 0.16.0 behavior has its own compile-time switch, read as an injected default and tested both ways (a test
never edits one). With every switch below at its off value the app behaves as 0.15.0. Where a switch changes what an
output or the operator does at run time, a per-window URL override gives its off path on one build, so a measurement
compares on and off without a second build.

| switch                     | where                                                               | track | value   | off (0.15.0)                                                         |
| -------------------------- | ------------------------------------------------------------------- | ----- | ------- | -------------------------------------------------------------------- |
| `STANDIN_CPU_CANVAS_ON`    | output `standin-canvas.ts` (asset worker)                           | SS    | on      | the stand-in on a GPU-backed canvas (also `?standin=gpu`)            |
| `JUMP_STANDIN_ON`          | output `jump-standin.ts` (asset worker)                             | SS    | **off** | a GO to a cold cue draws once, whole (also `?jump=whole`)            |
| `FLIP_TIMER_ON`            | output `flip-timer.ts` (render worker frame loop)                   | SS    | on      | frames only on rAF (also `?flip=raf`)                                |
| `CHARTS_AHEAD_ON`          | renderer `chart/warm.ts` (asset worker warm steps)                  | SS    | on      | charts laid out and painted in the draw turn (also `?charts=inturn`) |
| `FRAMES_OVER_NOTICE_ON`    | domain `framesOverNotice.ts` (output health + operator `health.ts`) | SS    | on      | no framesOver fields, no W46 line in the top bar                     |
| `VENUE_POLL_BACKOFF_ON`    | operator `lib/venueLive.ts`                                         | RB    | on      | the venue summary polled every 8 s, also while unreachable           |
| `LIVE_STALE_MARK_ON`       | operator `lib/venueLive.ts` (`views/Nav.tsx` chip)                  | RB    | on      | no stale mark on the iPad's Live now chip                            |
| `CUES_IN_WORKER_ON`        | hub `golive-worker.ts`                                              | RB    | on      | the cue list serialized and hashed on the live loop                  |
| `HELLO_PACING_ON`          | hub `hello-pacing.ts` (`ws.ts`)                                     | RB    | on      | every hello's state sent in its own turn                             |
| `BENCH_PAGE_ON`            | hub `benchPage.ts` (`ORDO_BENCH_PAGE=on` per hub)                   | RB    | on      | no bench route, no bench assets served, no Diagnostics link          |
| `GPU_LOSS_FRESH_CANVAS_ON` | renderer `engine.ts` (render worker)                                | RB    | on      | a lost device rebuilt on the same canvas (black after a GPU crash)   |
| `HOLD_CPU_CANVAS_ON`       | output `hold-canvas.ts` (main thread)                               | RB    | on      | the hold copy on a GPU-backed canvas (blank after a GPU crash)       |
| `HOLD_BACKUP_ON`           | output `hold-canvas.ts` (main thread, `host.ts`)                    | RB    | on      | a hold canvas lost with the GPU process stays blank                  |
| `CANVAS2D_LOSS_HOLD_ON`    | renderer `engine.ts` (render worker)                                | RB    | on      | a lost Canvas 2D context tells nothing (black after a GPU crash)     |
| `GPU_FENCE_ON`             | renderer `gpu-fence.ts` (Canvas 2D compositor)                      | MEM   | on      | every Canvas 2D frame drawn, GPU queue unbounded (arm N growth)      |
| `GPU_UPLOAD_ON`            | renderer `gpu-upload.ts` (render worker)                            | MEM   | on      | pictures drawn from memory, kept in the 2D image cache               |

`JUMP_STANDIN_ON` ships off in 0.16.0 (owner 2026-12-20, "wait": a GO to a cold cue waits for the full slide, as
0.15.0); its code stays, and a test-mode window turns it on with `?jump=standin` (refused outside test mode), which the
asset-lanes browser test and the chaos-output stand-in spec use.

`GPU_FENCE_ON` and `GPU_UPLOAD_ON` (close-016, owner 2026-12-22T02:09Z "the leak still needs to be fixed") bound what
a Canvas 2D output queues on its GPU: the fence holds idle and fade frames while the GPU still runs the last drawn
frame (never past 250 ms, never a frame that flips a layer or the cue marker: owner 2026-12-23T02:38Z "Draw GO frames
at once"), and each arriving picture is copied once into a GPU image so the 2D context's image cache does not keep it.
The uploader's WebGL canvas is made once at the size the window's full pictures arrive at (the window's own size up to
1920 wide, 1920 wide beyond it, the stand-ins' rule) and is never resized: a picture of any other size (a strip over a
video, a sprite) is not copied and is held as it came, as in 0.15.0 (close-016 r14: a resize waited 1.1-2.1 s on the
GPU process while a video played, past the render worker's 3 s heartbeat, so a Canvas 2D window never showed a
video-background slide). Off, neither the fence nor the copies exist and Canvas 2D draws as in 0.15.0 (unit tests pin
both ways; WebGPU outputs are not affected). Evidence (ADR 0020), arm N 1080 against the 680 MB ceiling: 1075-1414 MB
before the fix; after the GO-frame change and before the uploader rule 595.7-685.3 MB without LibreOffice (12 runs, 2
over the ceiling) and 608.9-664.1 MB with it (5 runs); with the uploader rule (6242e178) 592.5-613.0 MB without (11
runs) and 594.9-619.2 MB with it (9 runs; a tenth ended on the O11 warm beat check, 162.4 ms), 0 of 222 GOs lost each,
margin 60.8-87.5 MB. With both off the GPU process grew 134 to 2659 MB in one run. Arm N 3840 stays over its 950 MB
ceiling (known limit, owner 2026-12-22T15:24Z): 1197.4-1280.9 MB, 6-78 of 222 GOs late or unseen.

### 0.16.0 editor switches (roadmap 0.18: tables, charts, selection, grouping)

The same rules as the 0.15.0 switches: each a compile-time constant read as an injected default, tested both ways;
with every one off the editor is 0.15.0's. The operator ones are in `views/editor/editorTools018.ts` (fields of
`EditorTools`, `toolsOf`); `PROGRESS_LOOK_ON` changes pixels, so it is in `@ordo/domain` and the hub's key rows follow it
(`chartShadow` in `sigMarks`, ADR 0006 compat row).

| switch                   | where                                     | value | off (0.15.0)                                                |
| ------------------------ | ----------------------------------------- | ----- | ----------------------------------------------------------- |
| `MARQUEE_ON`             | operator `views/editor/editorTools018.ts` | on    | a press on empty space only clears the selection            |
| `SELECT_ALL_ON`          | operator `views/editor/editorTools018.ts` | on    | Ctrl/Cmd+A does nothing on the canvas                       |
| `GROUP_CMD_ON`           | operator `views/editor/editorTools018.ts` | on    | no Group command; 0.15.0 group wording                      |
| `GROUP_INSIDE_ON`        | operator `views/editor/editorTools018.ts` | on    | no click-again, Escape clears, no dashed group outline      |
| `GROUP_SCALE_ON`         | operator `views/editor/editorTools018.ts` | on    | a group's resize scales boxes only, side handles shown      |
| `TABLE_MENUS_ON`         | operator `views/editor/editorTools018.ts` | on    | Rows & columns menu; Split and Distribute always shown      |
| `TABLE_HANDLES_ON`       | operator `views/editor/editorTools018.ts` | on    | grip rails, mouse only                                      |
| `TABLE_TAB_ROW_ON`       | operator `views/editor/editorTools018.ts` | on    | Tab past the last selected cell leaves the canvas           |
| `TABLE_PANEL_ON`         | operator `views/editor/editorTools018.ts` | on    | 0.15.0 Table section                                        |
| `CHART_DOCK_ON`          | operator `views/editor/editorTools018.ts` | on    | the chart data floats over the canvas (full sheet on touch) |
| `PROGRESS_CHART_ONLY_ON` | operator `views/editor/editorTools018.ts` | on    | both Progress paths in Insert (shape bar and chart)         |
| `PROGRESS_LOOK_ON`       | domain `progressLook.ts`                  | on    | a chart shape's own shadow is not drawn                     |

- **Selection** (`MARQUEE_ON`, `SELECT_ALL_ON`): a drag from empty space (the slide's backdrop counts as empty) draws a
  dashed box; the release selects every object wholly inside it (`marqueeSelection`: drawn bounds, a table at its grown
  height; a group only when all of it is inside; a locked object alone and the backdrop are skipped); Shift adds. A
  press without a drag clears, as before; a second finger or Escape cancels. Under a finger the same one-finger drag
  (10 px threshold): the canvas never scrolls (`overflow: hidden; touch-action: none`), so nothing clashes; a drag that
  starts on an object still moves it. Ctrl/Cmd+A on the canvas selects all (`selectAllIds`, same skip rules); in a
  field it is the field's.
- **Group** (`GROUP_CMD_ON`): Group on the floating bar, the multi-selection's right-click menu and the More menu, and
  Ctrl/Cmd+G, for two units or more (a unit: a group or a single object); Ctrl/Cmd+Shift+G ungroups a whole group or
  takes a member selected alone out of it. Stored flat as imported groups are: one fresh `origin.group` number on every
  member (`src: 'ordo'` for an object with no origin; an imported origin keeps its shapeId, ph and role), the members
  gathered into one block at the topmost member's place. No schema change. The panel reads "Group of N" (with "(from
  PowerPoint)" when every member is imported), "N objects selected" for a temporary multi-selection, and "Inside a
  group of N" for a member selected alone. With the multi-selection panel (`MULTI_PANEL_ON`, ed1 EO-5) the same
  command is the panel's Group action (`groupSelectionAction.tsx`, through `registerSelectionAction`): Group for two
  units or more, Ungroup for exactly one whole group, as the floating bar offers for that selection (`groupCommandFor`);
  nothing without `GROUP_CMD_ON` or while read-only; one undo step.
- **Inside a group** (`GROUP_INSIDE_ON`): a click on a member of the selected group (no drag, no modifier) selects that
  member alone; a double-click on a text member types into it (the first click narrows, the double-click edits);
  Escape goes up a level (member to group, group to nothing); a member selected alone shows its group's box dashed.
- **Group resize** (`GROUP_SCALE_ON`): a whole group resizes from its corners only, keeping its aspect, and its
  content scales with it (`ops/groupScale.ts`: font sizes to 1 px and never below 12 px, insets, outline and stroke
  widths, shadows, glows, soft edges, radii, table cell text and lines, chart texts and lines; imported groups too,
  owner 2026-12-19). A temporary multi-selection keeps the free resize of boxes only. The panel's W/H fields on a whole
  group do the same: the side typed leads, the other keeps the group's aspect, and the content scales (`GroupPanel.tsx`
  `selectionBoxWrite`, `setSelectionBox` with `scaleContent`), with a note under the fields; on a temporary
  multi-selection they resize the boxes only, as before.

### 0.16.0 switches (imp: service order and heavy decks)

Each flip was decided at release close (owner 2026-12-21, the tracks' recommendations): `PLAN_HEADERS_ON`,
`ITEM_MEDIA_ON`, `PRO7_KEEP_ON`, `LOOK_PROPS_ON` and `PPTX_SPLIT_ON` ship on in 0.16.0 (with `STAGE_RTL_ON`, design/16);
`HOTKEYS_ON` and `FINISH_LATER_ON` stay off. Off, the operator is 0.15.0's (each reader tested with its switch
injected off). The look rows (`e2e/item-media.spec.ts`, `e2e/look-props.spec.ts`) run on the plain build; the TEST-ONLY
build override that turned these two on for them before the close (`ORDO_E2E_SWITCHES`) is gone.

- `PLAN_HEADERS_ON` (domain `serviceOrder.ts`): "Add header" in the plan editor. A stored header always shows as a
  divider row (no number, no Skip entry) in the plan editor, the live plan pane, the slide grid and the compact
  plan. Its title is renamed in place (double-click the title in the plan editor; Enter or leaving keeps it, Escape
  does not; not while the plan is locked) or in its settings (title, one of five colors, a note). Headers are not
  items: the shown numbers, `goToItem`, the readiness check ("Plan is empty" for a plan of headers only) and the
  compact plan's item count leave them out.
- `ITEM_MEDIA_ON`: an item's "Show media" checkbox and a look's "item media" sub-toggle (lower-third looks).
- `PRO7_KEEP_ON` / `HOTKEYS_ON`: ProPresenter slide labels, hotkeys and group colors are kept; the slide grid shows the
  label and a section's own color, the editor's slide panel shows the label and hotkey read-only, and a slide's hotkey
  acts during a service (mapped keys win; inputs and dialogs never reach it).
- `LOOK_PROPS_ON`: look previews draw the look's props (clock, countdown "5:00", elapsed, a sample message when the look
  shows messages, the venue logo when it shows the logo) over the slide at a fixed sample instant; the thumbnail key
  carries the logo's picture, so a new logo re-renders the preview.
- `PPTX_SPLIT_ON` / `FINISH_LATER_ON` (hub): the import card says design/29 W7 ("This file has 4,100 slides. ordo
  imported it as 3 presentations: ...") when a deck over 2,000 slides is split, and W8 ("Slides 4 to 12 show only their
  text for now; ordo finishes them when the hub is not busy (never during a service).") when its conversion time ran
  out. W8 is critical, so it is the card's first line, as a banner (design/29 §1.10). A hub with the switches off sends
  neither field, so the card is unchanged.

### 0.16.0 switches (ed1: editor options and editor speed)

Each item of the editor-options and editor-speed track has its own compile-time switch, read as an injected default
(`toolsOf(...).options`, `useEditorOptions()`) and tested both ways; a test never edits one. With every switch below
off the editor behaves as 0.15.0 (`toolsOf({ options: ALL_OPTIONS_OFF })` is 0.15.0's value exactly; the characterization digests of
`test/ObjectPanel.test.ts` and `test/objectBars.test.ts` stay green). An end-to-end spec turns them on for its own
window with `?edopts=all` (or a comma list of names) on the operator page (`windowOptions`); `-name` in the list turns
that switch off for the window (the off path of a switch shipped on, e.g. `?edopts=-editLayer`); no real window passes
it.

| switch                 | where                                    | item | value   | off (0.15.0)                                                        |
| ---------------------- | ---------------------------------------- | ---- | ------- | ------------------------------------------------------------------- |
| `SLIDER_FIELDS_ON`     | operator `views/editor/editorOptions.ts` | EO-1 | on      | number fields for rotation, opacity, corner radius, stroke width    |
| `OPTIONS_PANEL_ON`     | operator `views/editor/editorOptions.ts` | EO-2 | on      | the 0.15.0 section list                                             |
| `SHADOW_ANGLE_ON`      | operator `views/editor/editorOptions.ts` | EO-3 | on      | four direction chips                                                |
| `THEME_RESET_ON`       | operator `views/editor/editorOptions.ts` | EO-4 | on      | slide-level Reset to theme only                                     |
| `MULTI_PANEL_ON`       | operator `views/editor/editorOptions.ts` | EO-5 | on      | the selection box view only                                         |
| `KIND_RULES_ON`        | operator `views/editor/editorOptions.ts` | EO-6 | on      | rotation on tables, glow/soft edge on lines, disabled locked fields |
| `EDITOR_FIXES_ON`      | operator `views/editor/editorOptions.ts` | EO-7 | on      | clipped alpha field, cut tile label, no per-selection spacing/lang  |
| `TEXT_EFFECTS_MENU_ON` | operator `views/editor/editorOptions.ts` | EO-8 | on      | separate Bend and contrast menus; WordArt in Insert                 |
| `PAINT_TABS_ON`        | operator `views/editor/editorOptions.ts` | EO-9 | on      | paint pills as 0.15.0                                               |
| `EDIT_LAYER_ON`        | operator `views/editor/editorOptions.ts` | EP-1 | on      | every edit redraws the whole objects layer                          |
| `GRID_BATCH_ON`        | operator `views/editor/editorOptions.ts` | EP-2 | **off** | the chart grid writes the store once a keystroke                    |
| `EDITOR_CSS_LAZY_ON`   | (removed in 0.16.0: no measured gain)    | EP-3 | removed | editor-tools CSS in the entry CSS (right after styles.css)          |
| `RELEASE_CANVASES_ON`  | renderer `canvas-release.ts`             | EP-4 | on      | scratch canvases dropped without `width = 0`                        |

0.16.0 ships EO-1 to EO-9 on (owner 2026-12-21: `OPTIONS_PANEL_ON` and `THEME_RESET_ON` after the six Look cuts, the
others as the track recommended); `EDIT_LAYER_ON` ships on after its close-016 rebuild (owner 2026-12-21: on only if
the slider's worst frame and frames over 16 ms are no worse than off and nothing else regresses, measured with every JS
entry timed): no object changes layer anymore, the objects layer draws a burst's other objects from two snapshots
(`views/editor/editLayerDraw.ts`), drawn while idle for the selection. During a burst the split frame equals the whole
draw only up to rounding at the edges of see-through, shadowed or turned snapshot objects (at most 10 levels measured);
the settled stage is exact. The chart grid's batched writes (EP-2) are their own switch, `GRID_BATCH_ON`, off.
`EDITOR_CSS_LAZY_ON` (the editor tools' CSS with the editor chunk, build env `ORDO_EDITOR_CSS_LAZY`) was removed in
0.16.0 (no measured gain: 11 KB less entry CSS, the same bytes fetched before the editor opens since its chunk is
prefetched at idle); `RELEASE_CANVASES_ON` ships on (same pixels, drawing digest re-recorded at version 1). Each
flipped in a commit of its own; `?edopts=-name` is a window's off path.

### Shapes, lines and the progress bar (0.15.0, track S)

_`Shape`, `Line` and `Progress` open galleries of the Insert surface; a shape's geometry is edited in place
(switch `SHAPE_TOOLS_ON`, `editorTools.ts`; off is 0.14.0's three shapes, legacy select and read-only geometry,
pinned by `test/objectBars.test.ts` and `test/editorShapes.test.ts` with the switches injected off)._ The shape
gallery (`ShapeTools.tsx`, `shapeCatalog.ts`) shows about 60 built-in presets in rows with visible headings (Basic,
Arrows, Callouts with text, Stars & banners, Symbols; `Line` opens the lines and arrows alone, and `Change shape`
shows them first), a Recent row (`localStorage`
`ordo-shape-recents`, eight, try/catch), Search (names and aliases: "cross", "speech") and `All 187` in
PowerPoint's nine categories (`Fewer` returns). Tiles are 44 px icons drawn from `PRESET_GEOMS`; a caption strip names
the tile under the pointer, focused with a key or pressed (on a laptop `Line`'s few tiles have a tooltip and no strip), and a long press names a tile without inserting. On a laptop the first tile takes the
focus and typing searches; under a finger nothing takes the focus. A tile picked with a mouse is drawn on the slide, as
in Google Slides (`drawTool.ts`, `DrawLayer.tsx`): a line runs from the press to the release, a shape fills the box
between them, Shift keeps sides equal or a line to 45 degrees, a click places the usual size there and Escape stops.
The Text button draws its box the same way. Decks'
toolbar has Select, Text, Shape and Line in that order, the tool in hand pressed, and Image apart from them; Line draws the line used last, its
arrow opens the others. One drawing, and Select is back. At its
right end Format options is always there: the panel of what is selected, or the slide's. Its Insert menu is grouped, with
pictures, and has the shape, line, table and chart pickers beside it (a context menu `flyout`); New slide adds one at
once, and a layout is picked from the toolbar's pictures, not from a list of names. The right-click menu's Insert has the
same lines (`insertMenu.ts`), and its Change shape and Crop to shape open the gallery. Arrange groups, rotates and flips. The canvas zooms past Fit (`zoom.ts`:
50% to 200% of it; Ctrl/Cmd+wheel, a trackpad's pinch, Ctrl+Alt+plus and minus), its pane then scrolling (`useZoomPan.ts`). A line's weight and heads are in
its bar (`LineBar.tsx`) and its panel opens at Look; several selected things have Space evenly and Group there. A key
after a click in a bar is the slide's (`givesKeysBack`), but for those that press the control.
With the keyboard or under a finger it goes in at the visible center. It takes a deck
color with 3:1 contrast (`pickDeckColour`; lines white or black, white over pictures): a preset stores its nearest
legacy kind beside `geom.preset`; Rectangle, Oval, Line, Arrow and Double arrow store legacy objects. Callouts and
word banners come with a text box in the preset's text rectangle, readable on the fill, typed into at once (one
undo step for both, grouped with it since ADR 0043, "Words in a shape" below; for one made before, the panel's "Words are
a separate text box" selects it). `Progress` asks for Goal, Raised and a
prefix and inserts a track, a fill as wide as the share and a label, three plain objects in one undo step. Editing:
the shape bar's one `Change shape v` (replacing the legacy select and the name pill) and the Shape section's name,
`Change shape` and Adjust sliders named by `shapeAdjLabels.ts` (only adjust values a handle moves; presets outside
the table show none); yellow canvas adjust handles on one selected unlocked preset shape (`AdjustHandles.tsx`; 44 px
hit area under a finger, hidden on a box too small to hold one, moved aside where one would meet a resize anchor; solved by
`shapeHandles.ts` from the renderer's guides). Lines, arrows and connectors have a handle for the line's width and one
for each arrowhead's size (small, medium or large, width and length apart; `lineHandles.ts`).
A curved connector, or a stored path that is one open curve, is edited by its points (`lineCurve.ts`): its ends, the
points between, two controls a piece, a faint point in the middle of each piece that adds one when dragged, and a
double click that removes one (12 pieces at most). The first edit stores the connector as `geom.paths`; the box is
fitted to the curve. A straight line, an arrow or an elbow connector has its two ends. An end near the
middle of a side or a corner of something takes hold there (`lineSnap.ts`), drawn or dragged, and while it is there it goes where that
place goes: moved, resized or turned, by hand, key or panel, in the same undo step (`followLines`, run on every edit
with the words of shapes; `useLineFollow.tsx` draws it during a drag). Nothing is stored for it, so the lines of an
imported file follow as well. A line goes its own way once its end is moved off, and an end that is also on something
that stays does too. None of these has a resize box
or a rotation marker (Position and size has its two ends and, when straight, its length, in Decks: `LinePlace.tsx`); several selected objects do. Change shape to Line, Arrow or Double arrow gives
the line that tile's heads, whatever it had. What is moved, resized (unturned) or drawn
goes to the edges and middles of the slide, of what is on it and of the deck's guides within 10 px, and what is moved
also to where it stands as far from its neighbors as they do from each other, each equal space shown as a bar
(`snapping.ts`). In Decks a drag let go with Alt (or Ctrl, but on a
Mac) puts a copy there and leaves the thing where it was; Ctrl or Cmd with Up or Down is the order, all the way with
Shift; a letter typed with a text box, a shape or a cell selected goes in after its words. Slider and handle drags are one undo step (`geom:<id>:adj`) and one write per frame, read
against the live lock. Arrange (Position and size) gains Flip horizontal and vertical for shapes and pictures; a
picture's Crop to shape (any closed preset, None first) replaces the two-mask choice, in the Picture section and
the picture bar; the context menu's Change shape and Flip use the same writes. Tested by `test/shapeTools.test.ts`
(handle property test over all 120 handle presets), `test/shapeUi.test.ts`, `e2e/editor-shapes.spec.ts` and
`e2e/ipad/shapes.spec.ts` (touch audit with each gallery and the Shape section open).

### Words in a shape (ADR 0043)

- **Stored** as the PowerPoint import stores them: a `TextObject` right over its `ShapeObject` in one `origin.group`
  (design/27 §6). Centered both ways, shrunk to fit, white or black, whichever reads on the fill (`ops/shapeText.ts`).
- **Which text is the shape's** (`shapeTextPairs`): the one in the shape's text area (`textAreaOf`: the preset's text
  rectangle at its size and adjust values, flipped and turned with it, within 2 px), or the one PowerPoint had as the same
  shape (`origin.shapeId`) while its center lies in the shape. Any other text grouped with a shape is not. Not the words of
  a line, table, chart, picture place, QR code or locked object.
- **Typing**: a double-click on the shape or its words, Enter with either selected, "Add text" or "Edit text" in the
  right-click menu; a finger double-taps or uses the same button, and types in the panel as in any text box
  (`actions/shapeText.ts`). A shape without words gets its box with the first edit: until then it is only
  `EditorState.shapeWords`, drawn and typed in but in no draft, so nothing typed leaves nothing to save or undo. Left empty,
  the box goes without a step of its own and the shape leaves the group (`store/shapeWords.ts`).
- **As one**: a click selects both, a second click takes neither alone (Alt-click does), and there is no group outline. The
  Transformer holds the shape; its words wrap again as it is dragged. Whatever reshapes the shape (a handle, the W and H
  fields, an adjust handle, Change shape, a flip) puts the words in the new area (`followShapes`, in `change()`); their size
  never changes. The bar has the shape's fill and outline beside the words' look; the panel has a Shape | Text switch. The
  Motion panel has one row for the two.
- **In a larger group** the pair is one member: a second click selects both, Escape goes from the words to the pair to the
  group, and the group scales the two as it scales the rest. Ungroup leaves each pair together; on a pair alone it parts it.

### A slide's sound

`Insert > Sound…` (in Booth too: both edit the same decks) is no object: it picks an audio file for `Slide.audio`, as one
undo step, and then opens the Slide panel at its Sound section. A slide that has a sound goes straight there. The entry is
the last one, so on Booth's toolbar, where a plan has its own music, it folds into `More…` first. It is not there
while a layout is open. In the slide list and the grid a slide with a sound has a speaker, which names the file, is
crossed out when the sound is muted, and opens the same section.

### QR codes (ADR 0043)

Insert, QR code asks for a link, or any words, up to 213 bytes, and says what it opens (`church.org/give` gets its
https://). `ops/qr.ts` makes one shape: `decor` is a white square and the dark modules as one outline (so no seam shows
between them), `qr` the text, `alt` "QR code for …". Double-click, Enter or Change link… gives it another link in its
place, one undo step. It stays square on every resize, and fill, outline, opacity, flips, effects and Change shape are left
out. On a shared link's page and in a downloaded PowerPoint file the code is also a link (`linkAreas(slide, true)`), for
someone who reads it on the phone they would scan it with; while presenting, a click on it is Next. `e2e/editor-insert.spec.ts`
and `e2e/decks-editing.spec.ts` read it off the live output, a show and a shared deck.

### Table editing

_A table (`ShapeObject.table`, design/27 M9) is edited cell by cell (`SlideCanvas.tsx`, `actions.ts`,
`editorStore.ts`; renderer `table/edit.ts`)._

- **Cells as text.** The store's selection has the table's selected cell (`cell`, its index in
  `TableData.cells`) and the inline target `{ objectId, cell }` (`inlineEditingId`, `inlineEditingCell`;
  `inlineTarget()`). The text actions take a target (`typeText`, `formatSelection`, `resizeSelection`,
  `setParagraphs`, `pasteRichSelection`, and cut and paste with the cell's view): a cell is edited as its text
  object view (domain `cellTextObject`) and written back through `setCell`, so every text op works on cells
  unchanged; typing coalesces into one undo step per cell (`cell:<id>:<i>`), as per text box.
- **Canvas.** The canvas loads the renderer's table module with the first table on a slide (the editor's chunk
  holds no table code). A press on the table already selected alone selects the cell under it
  (`cellAtPoint`: `tablePoint` and `tableHit`); a double-click, or Enter, edits it, the caret where the click
  landed (Enter: at its end). A double-click (double-tap) on the canvas is two presses on it with no press elsewhere
  on the page between them (`doublePress.ts`; Konva alone pairs any two clicks on one shape inside 400 ms, also
  with a click on the panel between); while a cell is edited, Tab and Shift+Tab go to the next or previous cell in
  reading order (its text selected), and Tab in the last cell adds a row (`insertRow`, the last row's look, one
  undo step), as PowerPoint does. With a cell only selected (not edited), Tab and Shift+Tab select the next or
  previous cell and add no row (0.16.0, `TABLE_TAB_ROW_ON`: Tab in the last selected cell adds a row as typing does,
  one undo step, and selects its first cell; Shift+Tab, a range, a locked or read-only table keep the rule below),
  and the arrow keys select the cell beside it as drawn (`cellBeside`: past a
  merged cell's span; a right-to-left table's left is its next column; at an edge the cell stays selected);
  Tab past the last or first cell, and Tab with the whole table selected, are not the table's, so focus
  leaves the canvas (review of r2b sub-wave 1). A press on the selected table before the table module has
  loaded is kept and selects its cell when it arrives (`pressTable`); the editor's inspect hook reports
  `tableKit` once it has. Escape goes from the cell back to the whole table, a second Escape drops the selection;
  Delete and Backspace with a cell selected empty that cell (with the whole table selected they delete the
  table). The cell is edited as its edit view (`cellEditView`): the drawn cell text in slide coordinates (the
  table's corner plus the cell's, moved by its vertical anchor), memoized per laid cell and box, so the caret,
  the selection, a click and the arrow keys (`text/cursor.ts`) land on the drawn glyphs (same line breaks,
  caret within 0.5 px: `table/edit.test.ts`); the selected cell is outlined on the editing layer. Typing a
  character lays out that one cell again (the cell layout cache is keyed by each cell's content: in a
  160-cell table one layout changes). The table's hit area, node cache rect and Transformer frame are its
  drawn height (`drawnHeight`: a table made in ordo grows its rows with their text past `box.h`); a height drag
  sets `box.h` from it (a drag of the width alone keeps it, `tableBoxAfterTransform`), and an imported table's
  fixed rows it squashes get back what their text needs (below); tables do not turn in the editor (no
  rotate handle; a stored turn is kept and drawn).
- **The table bar and the Table section** (`TableTools.tsx`; the bar is `OBJECT_BARS`' table line, the section
  `OBJECT_SECTIONS`' one, in place of the shape section). With a cell selected the bar is the text bar on the
  cell's view (font, size, bold, italic, underline, the `Aa` menu, color, highlight,
  alignment; `TextControls.tsx`), without the contrast menu or shrink-to-fit (a cell style holds neither,
  domain `cellStyleOf`; a cell's row grows instead of its text shrinking), and All caps for selected characters only.
  With a cell or the whole table selected it has `Table`, `Fill` ('Cell fill': solid or none,
  `setCellFill`: the selected cell, or every cell with none selected; a fill they already have is no step) and Borders.
  The `Table` menu holds the row and column ops, which the panel has under 'Rows & columns' (Insert row above, Insert row below,
  Insert column left, Insert column right, Delete row, Delete column: around the selected cell, at the table's edges with none;
  left and right as drawn, so in a right-to-left table 'Insert column left' adds the column after the cell's last;
  each one undo step; disabled past `TABLE_LIMITS`, at the last row or column, and for a delete with no cell;
  the selection follows its cell), then Distribute columns and rows, Merge cells (off, with 'Shift-click a second cell first'
  above it, until a range is selected) and Split cell (a merged one). Align text drops a justified cell's
  or box's justification (`withAlign`; a justified paragraph keeps `align` beside `justify`). The panel's section has the cell's text field (`#ordo-text-editor`, which
  the canvas's inline editing types through while the panel is open; Ctrl+B, I and U format the selected
  words; a paste or cut in it goes through as typing, plain), the bar's text controls in a plain row, and the
  six row and column ops as buttons, all 44 px under a finger (`.ed-cell-format`;
  `e2e/ipad/table-targets.spec.ts`). On a tablet a tap on the selected table selects the cell, and a
  double-tap opens the panel on its text; the section's hint then reads 'Tap a cell, then double-tap to
  type.' ('Click a cell to edit its text (double-click on the slide).' with a mouse). Both also have 'Borders' (`TableBordersPopover.tsx`: the selected
  cells', one cell's own, or the whole table's with none selected); the section adds the alignment, 'Cell padding'
  (every side by the same step, so sides that differ keep their differences), 'Header row' and 'Banded rows' (on
  while the rows have the fills the tick paints; off takes only those off; the bands are dark under light words and light under
  dark ones, and the header's words are light on its blue) and even columns and rows. Columns and
  rows are resized and moved on the canvas (`TableCanvasOverlay.tsx`). Not built: table styles.
- **0.16.0 table tools** (`TABLE_MENUS_ON`, `TABLE_HANDLES_ON`, `TABLE_PANEL_ON`): one command model
  (`tableCommands.ts`) serves the bar, the right-click menu, the handles and the section: Insert (row above/below,
  column left/right as drawn) and Delete (the selected rows, columns, or the table; never the last row or column),
  and Merge, Unmerge (a merged cell) and Distribute rows/columns (a selection over 2+ rows/columns) only when they
  apply. The rails show column letters and row numbers (A, B, ... AA; 1, 2, ...); a click selects the row or column
  (Shift extends) and opens its menu; they and the edge add buttons show under a finger too, 44 px, outside the table
  box; a finger held on a handle for the long press (300 ms, as a list's drag handle) and then dragged reorders, a
  quicker swipe does nothing and a tap opens the handle's menu (deepen 1). With `TABLE_HANDLES_ON` off the grip
  rails keep 0.15.0's drag: a finger past 5 px reorders at once, as a mouse. In a right-to-left table the letters still
  run A, B, C across the screen, and Insert left / right are as drawn. The section adds Rows and Columns steppers
  (plus adds at the end, minus takes the last away unless a merged cell reaches into it) and "Split the selected cell into" rows and columns (`splitCellInto`: lines inserted inside
  the cell, its row height and column width shared, crossing cells spanning over them; a merged cell into its own grid
  is Unmerge, into other counts its area is cut into equal bands as PowerPoint's Split Cells does, using the table's
  own lines where a band edge falls on one and drawing a new line through that row or column where not).
- **Rows follow the text on an edit** (sub-wave 1b, tables-form; `tableFit.ts`). An imported table stores
  LibreOffice's rows, fixed (`rowRule: 'fixed'`, design/27 §15 "The stored form"), so the drawer does not grow
  them; every op that commits a table change grows them instead, in the same undo step: an edit of a cell
  (`editCell`: typing, a format, paragraph styles, a paste), Find & Replace in cells (`findInCells`), a row or
  column added or deleted (`rowCol`: `keepWidth` narrows the columns), and the box resized (`updateObject`: the
  canvas's Transformer and the Object panel's size fields; `transformGroup`; a single object's screen placement).
  `fitRows(before, after, layout, cellOf)` (pure) lays both out with the drawer's layout (renderer
  `layoutTable`; a cell's `need` is its text height plus its insets) and grows a single-row cell's row by how
  much more its text falls short of the row than before, max(0, (needAfter - rowAfter) - max(0, needBefore -
  rowBefore)), the largest per row, then a merged cell's last row the same way over its rows' sum; rows never
  shrink, the others stay, `box.h` follows (domain `growRow`). While a row keeps its height (every content edit)
  that is max(0, needAfter - max(row, needBefore)): by the increase only, since where the drawer's lines are
  taller than the converter's model of LibreOffice's (2 Corinthians 3 vs 7, Churchcraft), cells need a few px
  more than their fixed row before any edit, so a one-letter fix or a Find & Replace that wraps nothing moves no
  row, and a long line grows its row by what it added. A shorter box (a height or corner drag, the Object
  panel's H) takes room from every row; each gets back what its text needs, down to its text and no further (a
  row with room keeps only what its text needs; a row already short keeps that shortfall), so no cell's text
  spills over the row below, as in PowerPoint (review 1b). A cell is the same cell before and after by its
  index (an edit, a resize) or by its place across the row or column added or deleted (`cellsByPlace`, from the
  op; a merged cell over a deleted row keeps itself and grows its last row if its text no longer fits); a new
  cell grows nothing. A table made in ordo grows its rows itself (`rowRule` 'grow'). The layout is the
  canvas's table kit (the renderer's table module, a chunk of its own), measured as the canvas measures; the
  editor's ops ask for it when they load, so Find & Replace in a table on a slide not yet shown grows its rows
  too; until it is here, an op changes no row.
- **What the editor shows of the stored form** (sub-wave 1b). The size field shows whole px as a typed size
  shows (`TextControls.tsx`): an imported cell stored at LibreOffice's 600 dpi size (14 pt is 14.04 pt, 28.08 px)
  shows 28, the stored size unchanged (Size − and + step from the stored one). A cell has no margin fields: its
  insets as stored (LibreOffice's lift moved into the top and bottom, its spill shrinking them) are drawn, not
  shown or edited. A cell's text copied and pasted into a text box takes the box's size, its runs keeping their
  ratio to the cell's size (a slice carries run formatting, never the cell's box): no 600 dpi size travels.
- **Find & Replace and New slide like this.** Find & Replace searches and replaces in the cells of every
  unlocked table as in text boxes (`findInCells` in `ops/slides.ts`, the one place the find walks cells; a
  match carries its `cell`); the Find card lists a cell's match and opens it for editing on the canvas. 'New
  slide like this' empties a table's cells (text, runs and paragraph styles; each cell keeps its style, fill
  and span). A table is never the lyric box, whatever `lyricObjectId` names, and 'Make lyric box' is not offered
  for it.

### Effects (0.15.0, track E)

_Picture and shape effects as presets first, numbers second (`Effects.tsx`, `effects.ts`; switch `EFFECTS_EDIT_ON`,
`editorTools.ts`; off is 0.14.0's shape Shadow toggle and no picture effects)._ The Object panel has an Effects section
after Picture (`picture-effects`) and after Shape (`shape-effects`): a row of plain-word tiles per effect, None first
(pictures: Shadow None/Subtle/Strong, Soft edges None/Small/Medium/Large, Reflection Off/On, Inner shadow None/Soft/Strong; shapes: Shadow, Glow
None/Small/Medium/Large with its color, Soft edges), and one Options disclosure with two sliders per effect and the
number in a readout (shadow softness and distance, four direction chips and a color; glow size; reflection size and gap; soft edge size as a share of the box's shorter side). Subtle is the old toggle's
value, so the toggle is gone while the switch is on. A row shows only when its drawer is on too (`PICTURE_SHADOW_ON`
for a picture's shadow and soft edge, `PICTURE_FX_ON` for its reflection and inner shadow). On a laptop the shape and
picture bars carry `Effects` (two rows and "More effects…", which opens the section), registered through the bar
slot registry. Every write is bounded (`CLAMP.maxEffectPx`, finite numbers, color channels) and goes through
`lockedWrite`; a tile is one undo step, a slider drag one step under `fx:<id>:<effect>` (one write per frame; a
picture's soft edge and inner shadow, which re-prepare its pixels, one per 100 ms and no hover preview). Tables,
charts, decorations and videos take none; picture glow is not in the schema. Tested by `test/effectsOps.test.ts`,
`test/effectsUi.test.ts`, `e2e/editor-effects.spec.ts` (canvas probes for shadow, reflection and glow) and
`e2e/ipad/effects.spec.ts` (touch audit with Options open).

### Charts (0.15.0, track K)

0.16.0 (`CHART_DOCK_ON`): the data grid is docked in the editor's center column above the speaker notes, so the canvas
pane shrinks and the slide refits above it; its toggle collapses it to one line and its top edge resizes it (120 px
to 60% of the column), both remembered per viewer (localStorage, private mode tolerated); a narrow window gets a
bottom sheet. 0.16.0 (`PROGRESS_CHART_ONLY_ON`, owner 2026-12-19 evening, superseding the R3 "keep both entries"
default): Progress is the chart only in Insert (the shape bar's entry is gone; bars already on slides are untouched);
its tile asks for a Title (none unless one is typed), Goal, Raised and Before numbers, and the chart's Raised label reads "$40,000 of $100,000" (the value in
a prefix-escaped `#,##0` format and the goal in the one category's text joined by the label separator ' of ', fields
0.15.0 draws the same way), the Goal track is outlined, and over a picture or video the chart takes a shadow, drawn by
the chart drawer while `PROGRESS_LOOK_ON` (keyed `chartShadow`). The label stands on the raised bar from half the track on, before
that beside it on the track, in the color that reads there and no larger than there is room for (`placedLabel`, again with every
change of the data). The Chart section of such a chart shows Before numbers and Shadow; as another kind it keeps the prefix
and the field for it.

Where the names came out at the smallest size, cut or left out, the Chart section says so quietly (`namesTooSmall`) and what may help.

**Colors (2027-01-01).** The Chart section lists the series, or the slices of a pie, each with a color to choose and "Automatic" to go back
(`ops/chartColours.ts`). A chosen color is a fill after the chart's own (for a line also a line) whose `was` names the one it stands in for; an
imported chart is as its file has it until then. Labels on it stay readable (`slicesRead`, `placedLabel`, `labelOn`). A series keeps its color in
another kind; a slice's is its slice's and goes when the chart is no pie any more. When the theme changes, or a slide's background to
another color, charts made in ordo take the colors a new one would get there, in the same step (`ops/chartTheme.ts`, `inColours`): chosen colors stay,
and where the fills are not ones ordo gives (`madeFills`) only the words and lines change. Imported charts are left alone.

_Charts made and edited in the editor (`ChartTools.tsx`, `ops/chart.ts`; switch `CHART_ON`, `@ordo/domain/charts.ts`,
read as `EditorTools.charts`; off is 0.14.0: no Chart entry, and a chart shape shows the shape section)._ Chart is the
Insert registry's last entry (island, coarse Insert panel, Ctrl/Cmd+K "Insert: Chart…"): its gallery's tiles Column,
Bar, Line, Pie and Progress (progress to goal: the same word as the Progress entry's bar, and Ctrl/Cmd+K "goal" or
"progress" finds both paths, one value set for both; P8, review finding ux-6) insert a chart with sample data (3 categories x 1 series; progress: Goal 100,000 and
Raised 40,000 as one horizontal bar over another with a 96 px value label) at the visible center, one undo step, and
open its data grid at once. The grid is a dock at the bottom of the editor on a laptop and a full sheet on a coarse
or narrow (< 700 px) screen: the first column is the categories, the header row the series; type, or paste a
spreadsheet's copy (tab- or comma-separated) at any cell; Add row, Add series and the remove buttons change its
size, within `CHART_GRID`
(24 categories, 8 series, 64 characters a label, |value| <= 1e12; a paste past them keeps what fits and says so).
Which chart's grid is open is editor session state (`useEditor` `chartGrid`, review finding ux-5): it closes on a
slide change, when its chart leaves the slide (undo of the insert, delete) and when the editor is left or another
presentation opened; a redo, a return to the slide or re-entering the editor never reopens it.
The Object panel's Chart section stands in for the shape fields: type tiles (switching keeps the grid; Progress shows two numbers, so it asks
before it drops the others), Title,
Legend and Data labels checkboxes, the title's words, Edit data. Every write goes through `lockedWrite` and is one
history step (typing merges per cell). The chart is the stored `ShapeObject.chart` (no new field); its text is
projection-sized (at least 32 pt, 64 px, P9: axes, legend and data labels 64 px, title 80 px, the progress
value 96 px; review finding ux-7) in the theme's font, its colors the deck color
rule's first and a fixed palette after it (light colors on a dark slide, deep ones on a light one), its ink white or black by the
slide's background. A pie's labels have one color that reads on every slice; a color of the chart on which it would not is left
out when a chart is made a pie (`sliceFills`, `slicesRead`). The names under columns and beside bars are as large as all of them
fit: with each change of a chart's names, kind or size `ops/chartFit.ts` lays it out with one size after the other, from 64 px to
24 px, and stores what it finds on the category axis (`text`, and `skip: 1`, none left out). A name too long even then ends in
"…", and only with very many are some left out, by PowerPoint's rule. What a chart already has stays until it is edited, and an
imported chart is never fitted. A chart keeps the
neutral floating bar. Tested by `test/chartOps.test.ts`, `test/chartUi.test.ts`, `e2e/editor-chart.spec.ts` and
`e2e/ipad/chart.spec.ts` (touch audit with the gallery, the grid and the section open).

### Canvas-first layout

The desktop editor (a fine pointer; #24) puts the slide first. A touch device keeps the docked panel
described under Touch: the classes below are set for a fine pointer only, and the floating bar never shows
under a finger.

- **Columns and the side panel.** Two columns, the slide list (224 px) and the stage. The panels (Object,
  Slide, Presentation) share a side panel of 316 px, closed by default, opened from the top bar or the floating
  bar's 'More object options', closed by its 'Close panel' or by pressing the open panel's tab on the top bar
  again. Selecting an object does not open it. Object is off, and says why, while nothing is selected.
- **One place for a control.** The top bar's left part, and 'Find…' and 'Full screen' at its right end, are the
  same at the same place on the canvas, in the Lyric Script and in the Speaker Notes view; only what needs the
  canvas (the insert island, zoom, the panels) goes with it. A Go-live lock or a shown screen disables a control
  and says why in its title; it never takes it away.
- **Top bar, three zones.** Left: Library, the title (edited in place), Save with 'Version N' (the version
  history), the view switch (Script | Canvas on a song, Notes | Canvas on a deck), Undo, Redo. Center, the insert
  island: Text, Image, Video, Shapes, Background. Right: zoom (Fit, 50%, 75%, 100% = Fit), the panels'
  tabs Object, Slide and Presentation, Find… and Full screen. The tabs are the same three, in the same order and
  place, with the side panel open or closed: the open panel's tab is pressed, and nothing on the bar moves when
  it opens (while they show, the side panel names its panel instead of repeating them). Full screen is the whole
  page (`document.documentElement`), so menus, dialogs, pickers and toasts show in it too: the navigation, the
  status bar and the slide list go, the panels still open, and leaving the editor leaves full screen. The bar fits any window (`e2e/editor-fit.spec.ts`): below
  1,250 px the three tabs are one 'Panels' menu (`components/Menu.tsx`: Object, Slide, Presentation, and 'Close
  panel' while the side panel is open; it then shows the tabs itself), and the title gives way (190 px down
  to 64 px) before anything moves; if the bar still does not fit (a song at 1024 px, a wider system font),
  the right zone wraps to a second row as one unit, at the right. Nothing is cut off: every control can be
  clicked at 1024x768 and 1280x720, and the editor clips rather than scrolls (`overflow: clip`), so
  focusing a control by keyboard never shifts the slide list off screen (`e2e/editor-fit.spec.ts`).
- **Work area.** The canvas fills its pane, not the slide alone (`workArea` in `SlideCanvas.tsx`): an object off the
  slide is drawn there, faded, with a light glow around its very shape on a dark page and a soft shadow on a light one (`OffSlide`), and is selected, box-selected and dragged back as on the
  slide; the screens and the thumbnails cut it at the slide's edge as ever. The slide's own element
  (`data-stage-box`) keeps the slide's size, and the fields, rails and badges over the canvas are placed in it. The
  Konva Stage is larger and offset by the work area, so a pointer read from it goes through `pointerOnSlide`. At
  Fit at least 32 px are left on each side (12 px under a coarse pointer); 75% and 50% leave more.
- **Floating bar** (`FloatingContextBar.tsx`, placed by `floatingBarSpot` in `touchGeometry.ts`). It shows
  while an object is selected, unless the side panel is open on Object; the bar is the registry's (see "Object
  bars"), and every bar ends with Arrange, Duplicate, Delete and 'More…' (the Object panel). Its tiers: above the box and its rotate handle; below a
  box near the top of the slide; docked inside the top edge of a tall box (the top bezel while its text is
  edited inline); clear of an open Find card, and docked at the bottom where it would cover the selected cell of a table
  (`clearOf`). While the slide is pressed the bar lets the pointer through: it can come under the pointer, and a release
  over one of its disabled buttons would send no mouseup, so the object would stay stuck to the pointer. It fits its pane (`e2e/editor-fit.spec.ts`): its width is its one-row width,
  at most the pane's less 16 px whatever its offset. Every bar is one row in a pane of 800 px (a 1024 px window): in one
  under 920 px (`narrow`) the font's box is shorter, the buttons closer and Arrange a picture. In a smaller pane (a side
  panel open at 1024 px leaves 484 px) it goes on in a second row by whole groups, instead of
  running under the slide list or the side panel. It keeps clear of a selected table's column rail and "+ Add row" (`around`). SlideCanvas
  measures that size and `floatingBarSpot` clamps the bar inside the pane, so it never starts past the
  pane's left edge, and it never covers the selection's handles at Fit, 75% and 50%.
- **Font select.** The family select is named 'Font' wherever it is shown (the floating bar, the Typography
  card, the text style editor, the Themes tab); over a selection of several fonts it shows 'Mixed' and is
  named 'Font (mixed)' (`e2e/editor-fit.spec.ts`), and a family picked there applies to the whole selection.
- **Paint picker** (`PaintPopover` in `components/ColorPicker.tsx`; every color field opens it). Tabs
  None (where the field allows it), Solid, Linear, Radial; the color square, hue and alpha sliders, the hex
  and % fields and the eyedropper act on the solid color or the active stop; then the deck's swatches and
  Recent; a gradient has its ramp (a click adds a stop there, pins drag), the angle chips and one bar for the
  active stop (hex, position, + in the widest gap, ×). Each edit is a pure function of `paintStops.ts`: the
  stops stay sorted by position and the stop being edited stays active, so a pin dragged past another keeps
  moving the same stop; a gradient keeps 2 to 16 stops; Linear ↔ Radial keeps the stops, the angle, the
  focus (`center`) and `scaled`; Solid keeps the color shown; a gradient from a color runs to a darker
  shade of it. The sliders follow the color by value, so an open picker on None is idle (#24's
  re-rendered for as long as it was open; `e2e/editor-fit.spec.ts`).
- **Deck swatches** (`components/deckSwatches.ts`). Up to 8: the applied theme's text color, then the
  deck's most used colors (text and run colors, shape fills, gradient stops of shapes and gradient text,
  and M9's palettes: a table's text, run and fill colors, a decoration's fills, gradients and outlines, a
  chart's fills), then the built-in defaults. The scan stops after 50,000 colors and skips anything that
  is not a color (a deck's objects are untrusted). The editor hands the deck to the pickers through a
  React context (`DeckSwatchesSource`), so no shared component imports the editor's store and the editor
  route can be loaded on its own; a picker outside the editor offers the built-in defaults.
- **Stage lens.** Under the stage, 'Editing' and one pill per look (`previewLooks`: Main, Lobby,
  Livestream, Stage) and 'All 4 screens' (as many as there are), the tray of look previews.
  A look's pill replaces the canvas with that look drawn at 1280 px by the thumbnail worker (`SingleLookStagePreview`, 100 ms after the last
  change); a key look is drawn over a made-up camera picture, and its 'Show key color' shows the color the
  screen sends instead. An action that needs the canvas (insert, paste, a palette command) goes back to 'Editing'
  first, so nothing changes on a slide that cannot be seen.

### Touch

Under a finger (iPad Safari) every gesture has a button and nothing depends on hover, `title` tooltips
or HTML5 drag and drop; all of it is gated by `(pointer: coarse)`, so a mouse sees the desktop layout.
Reordering (plan items, arrangement chips, slides across sections, sections) uses one pointer-event
sortable (`components/Sortable.tsx`, math in `sortableMath.ts`): a visible grip with
`touch-action: none` picks the item up after a 300 ms hold (a quicker swipe scrolls), the item follows the
finger, a line marks the slot, the list auto-scrolls near its edges, Escape or a canceled touch puts it
back; a mouse still drags the whole row. Move buttons are always there (row arrows, Earlier/Later for
the picked arrangement chip, slide and section up/down). The slide editor has 30 px transformer anchors
with a wider hit area, the rotate handle 64 px out (50 px with a mouse; on both, flipped below or beside the box when it would fall
off the pane, and inside a box that leaves no room: `rotaterSpot` in `touchGeometry.ts`; the resize and
crop handles that the pane's edge would clip are drawn just inside it, `shiftsIntoView`), `touch-action: none` on the stage, and pinch suppressed rather than zooming: the slide is
already fitted to its pane, numeric fields and the nudge toolbar cover fine work, and a two-finger
gesture must not also move an object. A double-tap on a text box focuses its text field (inside the
gesture, so the keyboard opens). On a coarse pointer the editor toolbar is one row: Library, the title (edited in
the Presentation panel), the view switch, Save, Undo, Redo, an Add menu (Text, Image, Video,
Rectangle, Oval, Line), an Edit menu (cut, copy, paste, front, forward, backward, back, duplicate, delete,
ungroup), Find… and 'Version N' (`components/Menu.tsx`: 44 px items, closed by a tap
outside or Escape, nothing on hover; its list is portalled to the body so no scrolling panel clips it, and with
it open Tab or the Down arrow on the trigger goes to its first item, the arrows, Home and End move between the
items, and Tab past the last closes it and goes on from the trigger; the focus moving to another control closes
it, and a click on its padding or a disabled item leaves the focus on the list). Where the row is wider than the
screen (an upright tablet, half a screen) Booth's goes sideways under a finger, and the edge with more behind it
fades out; a button that the keys focus comes into view (`views/editor/page/sideScroll.ts`; owner, 2026-12-31). While an object is selected its keyboard-only actions (nudge with a
1/10/50 px step, edit text, deselect) float in a bar just above or below it, clear of its anchors and
rotate handle, or at the pane edge away from a box that fills the slide (`objectToolsSpot` in
`touchGeometry.ts`); the bar overlays the pane, so the stage never moves when a selection starts. A mouse
keeps the full toolbar. A focused
field scrolls back into the visual viewport when the software keyboard shrinks it (`keepVisible.ts`).
Controls are 44 px with 16 px inputs (no focus zoom), the canvas-first editor's compact controls included
(the paint picker's tabs, the Stage lens pills, the selected slide card's actions, which wrap in the slide
list, and the Lyric Script's arrangement pills get 44 px back under a coarse pointer);
`e2e/ipad/touch-targets.spec.ts` audits every visible control of the editor, the docked panel, the slides
list, the paint picker and the Lyric Script in both orientations, the ramp's stop pins and a color pill's
chip its named exceptions; `e2e/ipad/table-targets.spec.ts` does the same with a table's cell
selected (its Table section: the cell's text, its format row, Cell fill, Rows & columns; `TABLE_TOOLS`, with
the same exceptions, `TABLET_EXCEPTIONS`) in the three tablet projects. The audit itself is
`e2e/touchaudit.ts` (`auditTargets`); a phone's
compact layout runs it on every compact route and sheet with links, `role="button"` and checkbox labels added
and no exceptions (`layoutChecks` in `e2e/phone/phonehelpers.ts`, design/28 §8 "Layout"). In portrait the editor's property panel and the
plan's add panel move under the main pane. File pickers are a plain button to the native picker
(Files, Photos): photos arrive as JPEG because Safari transcodes HEIC when the accept list does not name
it (the hub does not accept HEIC), videos as MOV or MP4.

## Media library

The Media tab hides the pictures imports make for presentations (pages tagged `document`, native-import
pictures tagged `pptx`) unless 'Slide images' is ticked (design/27 §11 item 15). Every picker of Decks
(`MediaPickerDialog`) does the same with the same switch and rule (`setAside`, lib/mediaUse.ts), except for the pictures the
open deck shows, and a search says how many of them match and offers to show them; in Booth the picker lists all. Deleting
media that stored presentations or plans use (a plan's media item, an item's background or its
music) names them in the confirmation first, since a missing picture or media item refuses goLive and
missing music leaves the pre-service loop silent: the hub answers such a `DELETE /media/:id` with 409
`media_in_use` (the titles and names in its message, `presentations` and `plans` in its body) unless
it carries `?force=1`, which the tab sends once the user has confirmed.

**SVG pictures** (design/14 "Pictures that are SVGs"). `uploadMedia` (`src/services/upload.ts`) draws an SVG
through an `<img>` into a canvas at `svgRasterSizeFor` (`rasterizeSvg`: 10 s at most; a decode error, a
tainted canvas or no page sends the SVG alone) and posts the PNG beside it as `raster`, which the hub keeps as
its delivery: thumbnails, the editor canvas and outputs draw that still. Tiles where media is picked (the
Media tab's rows and preview, the media pickers, the background swatches: `tileHash`) show the SVG itself, so
an animated one moves there, and say "SVG · moves in previews only" (`svgNote`): Audience screens show its
first frame. An SVG over 24 MB goes through the resumable upload alone; once the hub has it the operator
draws its still and sends it to `PUT /media/:id/still` (sent again while the hub is still processing the SVG;
`sendStill`). An SVG without a still (this browser could not draw it, the hub refused it, or it predates
stills: such a one keeps the advice below, nothing redraws it) says instead that each Audience screen draws it itself when
it is shown, or, over 2 MB (`SVG_SCREEN_MAX_BYTES`), that the screens do not show it: upload it again from a
browser, or a PNG of it. An SVG's media size is its still's (at least 1,920 px on its longer side), so '+ Picture'
and a paste start it at the size its root element declares (`insertBox.ts`: a 200 x 80 logo at 200 x 80, not
slide-wide), half the slide wide at its ratio when it declares only a viewBox; any other picture starts at its
pixel size, at most the slide's width.

## Settings

Outputs and looks, audio devices and pairs, key map, Stream Deck pages, MIDI mappings,
PINs, output tokens, backups, diagnostics export; with accounts also booth computers and, for an admin, People, Teams and History of access (which Decks has too, under the account button). Each page is a form over the matching
`/settings/*` resource.

- **Screens** (`views/settings/OutputsPage.tsx`, #17): each output is badged by the role its look gives it:
  Stage screen (a stage output), Bottom-third stream (a lower-third or stream look, or any lyric-only
  look) and Audience screen (the rest). Screens and Looks share the names and edits of a look
  (`views/settings/lookParts.ts`) and one Save, since the hub checks the two documents against each other
  (`saveScreensDraft`). The role decides what an output shows during an announcement loop
  (prd/04 "Screens and announcement loops"): the loop on Audience, 'Service Starting Soon' on Stage, no
  band on Bottom-Third Stream (`lyricTextFor` returns no text for a loop on a non-stage look; the lobby
  shows its holding slide). This is the owner's choice, kept deliberately; a lobby that should show the
  loop uses the Main look.

- **The stage look's notes** (design/27 §11 item 13, M4). 'Speaker notes' among a look's overlays
  (`PropsRule.notes`; every look has it, stage looks start with it on) opens the section of the same name
  (`src/views/settings/StageNotesOptions.tsx`): the layout and the notes size, which Screens has too. 'Use my own
  notes box and text' stores `style['notes']`, from the stage's default box under the next-slide band, and shows the
  box (a `BoxEditor` without rotation, in a fieldset) and the text (`TextStyleEditor`); choosing a layout removes it
  again. A box that overlaps the current lyrics band is said in a status banner: the stage shows only the part
  beside the lyrics. The preview (`LookPreview.tsx`) draws a sample slide with its notes.

## PowerPoint imports

The import screen (`views/library/ImportTab.tsx`) asks how a PowerPoint is imported
([design/27](27-pptx-native-renderer.md) §2, M3): 'Editable (recommended)', the native import, or 'Pictures
(LibreOffice)', plus 'Extend plain backgrounds to 16:9' for the native import; radio buttons and a checkbox
inside their labels, remembered per device (`ordo.pptxImport`, `ordo.pptxExtendBackgrounds`; the hub
defaults to editable). A PDF is always pictures. A native import's card (`PptxImportCard.tsx`) shows the
slides per class (editable, partly a picture, picture), slides made compact to fit the size budget, the
LibreOffice follow-up as it waits, runs, finishes or fails, fonts to upload "for exact line breaks" (a link
to the Fonts tab), the slides whose import approximated something (`Slide.pptx.notes`, numbered as in the
editor) and the import's notes. Job results are read defensively (`lib/pptxImport.ts`): another hub version
or a failed job shows less, never breaks the card, and deck text is only ever shown as text. Follow-up jobs
(`pptx-lo`, `pptx-reference`, the text repair, the re-import) are not listed as imports.

A PowerPoint imported as editable slides is parsed in this browser first (design/27 §2 "Where the deck is
parsed"; `services/pptxParse.ts`): in the import worker (`workers/import.worker.ts`, a bundle of its own, so
the importer never weighs on the page), one worker per deck, terminated when it answers or after 90 s, with
the library's faces for the families a deck with a table names (fetched from the hub). The upload then
carries the scene (`clientScene`) for the hub to check and build from; the import's progress bar shows the
parse as its first half. The browser does not parse while a plan is live (its hands are for the screens; the hub parses), and any failure, timeout or a table in a face only the hub can measure (WOFF, WOFF2)
uploads the deck without a scene, so the hub parses it: the volunteer sees the same import either way.
Settings › Diagnostics counts the decks parsed here and those left to the hub, by reason ('a plan was
live', 'the browser took too long', 'the browser could not read it', 'this browser cannot parse in the
background'); each is in the operator log and its export too.

In the editor, a slide imported natively has a 'PowerPoint options' card in the Slide panel
(`PptxSlideCard.tsx`): its class, what was approximated, the hub's work still pending, and 'Compare with
PowerPoint', which lays the PowerPoint picture of the slide (`Slide.pptx.refMediaId`) over the canvas so a
volunteer can compare; the canvas takes the pointer meanwhile. It is a view of the editor and changes
nothing stored. When there are no pictures yet, turning it on saves unsaved edits, asks the hub for them
(`POST /presentations/:id/pptx-reference` with `{ showPicture: [] }`: no slide switches to its picture) and
follows the job; when it is done the editor takes the pictures over, keeping edits made meanwhile. A slide
set to show its PowerPoint picture on the screens (`Slide.pptx.show`) says so, with 'Show the objects
instead'. The canvas, the thumbnails and the look previews draw a slide as the outputs
do (design/27 §5 "One rule for every drawer", `slideContent`): a slide set to show its PowerPoint picture
shows that picture and only the objects added in ordo (the imported objects, marked by `origin`, are
neither drawn nor selectable on the canvas), and a picture slide its page picture under its objects.

The card also (M4, design/27 §11 item 12) says when the slide was edited in ordo since the import (its
imported objects no longer match `Slide.pptx.digest`; objects added in ordo do not count), names the fonts
of its text the hub cannot draw with their own widths (neither the family nor a metric-compatible fallback
of the box, such as Carlito for Calibri, is a library font) with 'Upload font' (the Fonts tab), and offers:

- 'Show the PowerPoint picture' (`Slide.pptx.show`, one undo step through `actions.ts`
  `setSlideShows`, saved with the presentation): on an edited slide a confirmation first says that the
  picture shows the slide as imported, without the edits (objects added in ordo still draw over it); with
  no picture yet it saves unsaved edits and asks the hub for the pictures with this slide switched
  (`showPicture: [slide]`), then takes the job's revision over.
- 'Reset slide from PowerPoint', for an edited slide or one LibreOffice could not draw: after a
  confirmation it saves unsaved edits and runs the hub's re-import of that slide (`pptx-reimport` with
  `{ slideIds, reset }`), its progress in the card (a live region); the slide gets the deck's objects back,
  keeping its id, notes, timing, background, Bottom-Third Stream text and the objects added in ordo on top. The version history keeps the slide as it was.

<!-- shape-raster:reset -->

'Reset slide from PowerPoint' on a slide that holds a picture of shapes (an object of origin role `raster`) is enabled even when
the slide is unedited, with its own hint ("Brings the shapes back as shapes. Shapes too large for ordo stay boxes. The changes
you made to imported objects are replaced.") and a confirm that says the pictures become shapes again. Every Reset slide
request carries `rasters: 'off'` (the hub converts that slide again with no picture step) and the done message says "The slide's
shapes are shapes again; shapes too large for ordo stay boxes." The Re-import dialog says that a whole Re-import draws the
pictures again, also for the slides you reset (Q67). The picture is locked (move, resize, delete and z-order only); the words in
it are no longer text (search, the cue label and the Stage still find them, Q68).
<!-- /shape-raster:reset -->

'Make editable' on a legacy PowerPoint page (a picture import from before M3) rebuilds the page from the
stored deck: the hub reroutes it to the re-import of that slide (202 and the job), the editor follows the
job and takes it over, and the page becomes the native slide with the objects added over it on top and its
notes. Since sub-wave 1b the same holds for LibreOffice's page that a native import stored (an older
library's table page becomes the table object to edit); a slide the deck still gives as LibreOffice's page
(too large as objects) gets its text boxes over the page from the same job, and the editor says it could not
rebuild the slide. A PDF page, or a deck no longer stored, keeps today's text boxes over the page picture.

The Presentation panel of a PowerPoint presentation ends with its import report (`PptxReport.tsx`): the
slides per class (`source.native`) or, for a legacy import, that its slides are pictures; legacy pages
left; hidden and edited slides; slides waiting for LibreOffice or that it could not draw; the fonts to
upload; the approximated slides (each a button that opens the slide); and the import log (`source.log`,
the newest 200 lines, warnings tagged), all deck text shown as text. A deck that
PowerPoint plays as a loop is a deck like any other, and the report says how to loop it: in a plan, with 'Play as a loop'
(design/37). 'Re-import from PowerPoint…' opens a
dialog with the hub's plan (`GET /presentations/:id/pptx-reimport`, nothing written): slides rebuilt,
picture slides made editable, edited slides kept, other slides kept, and what is always kept; slides made
editable by an older build are listed, each with 'Slide N: keep as it is'. 'Re-import' saves unsaved edits
first, queues the job and closes the dialog (focus goes back to the button, or to the report while the job
runs); the report shows its progress, and when it is done the editor takes its revision over like a
PowerPoint follow-up's (`PPTX_JOB_SAVERS` includes 'pptx-reimport': an unsaved edit of a slide stays, every
other slide shows the re-import) and says what changed. Nothing runs while the presentation is live.

<!-- m9:lo-detect -->

_M9 (design/27, track `lo-detect`): a hub without LibreOffice._ The operator reads what the hub's tools allow
(`lib/hubCaps.ts`: `GET /capabilities` with the protocol's `.catch` defaults, 404 meaning a hub before M9 with
LibreOffice, a network error keeping the last answer, asked again on every reconnect) and offers only that:

- the import screen hides 'Pictures (LibreOffice)'; a choice remembered from a hub that had it imports as
  editable slides and the screen says "This hub has no LibreOffice, so PowerPoint files are imported as
  editable slides"; the drop zone takes .pptx, .ppsx, .potx, .pptm and, with poppler-utils, .pdf;
- the import card says nothing of LibreOffice on such a hub (nothing waits for it) and names the slides with
  something ordo cannot draw and what it is ("2 slides have something ordo cannot draw: a chart, a vector
  picture"); the import report counts them;
- the slide card shows "Not drawn: a chart" (`Slide.pptx.missing`), keeps 'Compare with PowerPoint' for a slide that
  already has its picture, and offers 'Add PowerPoint's pictures (PDF)…' (the deck exported as PDF from
  PowerPoint, sent to `pptx-reference` as multipart) where LibreOffice would have drawn them.

<!-- /m9:lo-detect -->

**Missing fonts of a ProPresenter import** (`views/library/Pro7MissingFonts.tsx`). The import's card lists the
families the hub lacks as the PowerPoint card does ("Upload Avenir for exact line breaks", 'Upload fonts'), read
defensively from the job (`readPro7Fonts`; none from an older hub). A family Google Fonts has also gets
'Download', for a session with full access: a click asks the hub for it (`POST /fonts/google`), the row follows
that job and says why it failed, and nothing is ever downloaded without the click. A family on the hub now,
however it came, says so; the slides keep the font's name, so nothing is imported again. The PowerPoint card and report
offer the same 'Download' (`ImportMissingFonts`); their job does not say what Google Fonts has, so they ask the hub, as the
Fonts page does.

**Font matches in the operator** (design/20 "Font matches"). The two import cards and the PowerPoint report share one row.
What it offers comes from the match table, the library's rows and the hub's `fontMatches`, not from the job's result, so
the card of an older import offers matches too. For a session with full access:

- _Offered:_ "Upload Avenir for exact line breaks, or use a close match from Google Fonts." with 'Use Geom'. Under an offer:
  "Applies to every presentation that uses these fonts, on every screen." With two or more offers, 'Use all N matches'.
- _Offered, from ordo:_ when the match's files come with ordo, "…or use a close match that comes with ordo." with 'Use TeX
  Gyre Adventor'; nothing about it names Google Fonts. When it is the missing font itself: "TeX Gyre Adventor comes with
  ordo." with 'Use it', and then "TeX Gyre Adventor is drawn with the copy that comes with ordo." with 'Undo'. That one is
  never called close, asks for no upload and brings no line-break warning, on the slide's PowerPoint card either.
- _On its way:_ "Avenir: Adding Geom…" with 'Cancel', which withdraws the job. A view with these rows reads `GET /jobs` when
  it opens and follows the `font-match` jobs in it and in the library's updates, so a reload and a second device show the
  same. A match asked for just before a service says "Geom is added after the service ends."; until then the hub
  cancels nothing. A failure says why, as an alert, and the button returns.
- _In use:_ "Avenir is drawn with Geom now. Upload Avenir for exact line breaks." with 'Undo'. Georgia's row says "for the
  exact letters" instead, since Gelasio keeps its line breaks; the Fonts page's sample says so too.
- _No match:_ the row is as above. Helvetica Neue says that Liberation Sans, which draws it, is the closest free font.
- A family Google Fonts has itself gets 'Download', never a match. While a service is live the buttons are disabled:
  "A service is running. Fonts can be changed after it ends." The buttons stay focusable, and a second press within
  600 ms of a change does nothing.
- When a focused button goes ('Use all' or 'Download' once done), the focus moves to its family's row, which says how it
  ended, or to the list, never to another button (`KeepFocus`).

The Fonts page lists only real fonts ('Fonts (12)'; under 'On the hub' once something stands above them). Above them, each hidden when empty, are 'Missing fonts' and
'Matched fonts', because the bundled families alone fill the page. 'Matched fonts' has each family with what draws it ("Drawn with
Geom and Nunito Sans", or "Drawn with the copy that comes with ordo") and 'Remove', which asks first. 'Missing fonts' names the fonts any presentation in the library
uses and the hub lacks ("Named by 12 presentations"), with the same offers, for songs imported long ago; it is worked out
only while the page is open. For a family without a match it asks the hub (`GET /fonts/google/search`, once per family)
whether Google Fonts has it: then the row has 'Download', and only otherwise "No close match: upload it." 'Use all' counts
from what was asked for, though each finished family leaves the list. When a row changes its section, the keyboard's
focus goes with it (`FollowFocus`); after 'Use all' it goes to the list itself, never to another family's button.

Uploads from this page keep the names and weight in the file, and the message says which ("Added BebasNeue-Book.otf as
Bebas Neue Book 400."). 'Upload' in a matched family's sample passes that family to the hub, but only for a file that
names itself so: as its family, full or PostScript name (`fontFile.ts`; TTF, OTF and WOFF, each file on its own). Bebas
Neue Book needs this, because its file's family name is Bebas Neue. Any other file is stored under its own name, and the
message adds "It is not used for Century Gothic." A WOFF2's names cannot be read in the browser, so it always keeps them.

The font pickers never list a matched family as an installed one; where a text already uses
it, the tag reads "Drawn with Geom", or "From ordo" for the font itself; in the Tune panel it has its own line under the
font and size. Phones have none of this.

## Service checklist

One page generated from the current settings (`lib/checklist.ts`): launch steps with the keys that are set,
health colors, Relaunch, and the ProPresenter switch procedure. It names what is on the page, so a change of a
button's words changes it too. Setup shows it, and its Print prints the checklist alone, black on white with
boxes to tick (`views/checklist/ChecklistView.tsx`). `/checklist` opens Setup.

## iPad editing

The worship lead builds the service from home on an iPad in Safari (prd/03): library, search, the
editor, plans and arrangements, imports, media and fonts, and previews of every look. Running a
service stays on the booth computer's Chrome. Everything below is gated by capability or input type, never by
the user agent, so Chrome on the booth computer behaves exactly as before.

### Capability profile

`src/lib/capabilities.ts` detects once: `hid`, `midi`, `windowManagement` (`getScreenDetails`),
`sinkId`, `opfs`, `webgpu`, `coarsePointer` (`pointer: coarse` and `hover: none`) and `standalone`
(`display-mode: standalone` or `navigator.standalone`). The **profile** is `full` only where the
device has Window Management or WebHID (both Chromium-only: the booth computer); it is `edit` otherwise
(iPadOS Safari, a phone, Firefox, desktop Safari) or when the session role is `edit`. A phone
(`phoneTouch`: `pointer: coarse` and a screen under 600 CSS px on its shorter side) is `edit` also where its
browser has those APIs. The Full screen
API is deliberately not a qualifier: iPadOS has it, and reports a fine pointer with hover as soon as a
trackpad or mouse is attached (a Magic Keyboard), which must not turn the worship lead's iPad into an
operator. `?profile=edit|full` or localStorage `ordo.profile` forces it for
support and tests (never over the edit role); a forced `full` holds only where Window Management or
WebHID exist and the device is no phone (the forced-profile guard, design/28 §3.1 and §10 item 1): on a phone or a tablet it would
give a broken operator, so it is ignored there, and a forced `edit` works everywhere. The result is on
`window.__ordo.capabilities` (with `deviceProfile`) for tests.

The **layout class** (`src/lib/layout.ts`, design/28 decision 3) is `compact` when the device's
capability profile (`deviceProfile('operate')`, never the session's profile: the edit role gives every
device the edit profile) is not `full` and `matchMedia('(max-width: 699px), (max-height: 499px)')`
matches, `regular` otherwise; the booth computer never gets it, whatever its window or PIN. `useLayout` runs
once at the top of `App` and follows the viewport, except that a change from regular to compact waits
while the editor is open (an iPad Split View narrowing switches at the next navigation), and while a field
has the focus or a dialog or panel is open (an Android tablet's keyboard in landscape takes the page under
500 px; the other layout would drop what was typed), until a second after that ends; compact to
regular is immediate. `main.tsx` decides it before the first render (`startLayout`), so the sign-in
screen is compact from its first paint. The compact layout sets `html[data-layout="compact"]` (removed
on the regular layout) and is on `window.__ordo.layout`. The **phone class** (`isPhone`) is an edit-
capability device whose shorter **screen** side (`screen.width`, `screen.height`, never the viewport)
is under 600 CSS px: a phone with Safari's "Request Desktop Website" still is one, an iPad in a narrow
Split View is not. The page decides it once (`thisIsPhone`, at its first call in `main.tsx`), so a tablet
whose window shrinks never turns into a phone where a browser's `screen` follows the window (an iPad under
a simulated keyboard in Playwright's WebKit would otherwise lose its open editor to the previews). A phone's
sign-in asks for the `light` cap (design/28 §3.2); the sign-in's form follows the same one
decision (`LoginView`'s `phone` is `thisIsPhone()`), so a tablet under the keyboard never signs in capped.

### The edit profile

- The core worker joins the hub as an **editor** whatever the session role (`startController`): no
  own service-cache fill (no multi-GB downloads onto a tablet), no fallback-bus authority (no output
  windows exist), no core snapshot, and every dispatch is a no-op. No output windows, program views,
  keyboard driver, Stream Deck or MIDI are installed; `OutputWindows.launch` refuses on an editor core.
- Navigation: Library, Plans, Previews and (operate PIN only) Settings with Looks, Stage messages,
  General, Themes and PINs. The live view, the checklist and the output, audio, key map, Stream Deck,
  MIDI, backups and diagnostics pages redirect to the library (`allowedForRole(route, role, profile)`).
  `pageFor(route, { role, profile, layout, restricted })` (`src/lib/route.ts`) decides each route's page
  during render: on the regular layout of a device that is not a phone, exactly these rules (a refused
  route now renders nothing before its redirect is pushed); on the compact layout, or on any phone
  (`restricted`: the phone class, so Safari's "Request Desktop Website" on the regular layout too),
  `compactRedirect` sends Setup and the checklist, every settings page, the live view, Themes, Fonts and
  Import, and Previews without a presentation to the Library, and the canvas editor to the presentation's
  previews (`#/edit/<id>` -> `#/previews/<id>`), replacing the history entry (`navigate(r, { replace:
true })`), so the refused page's chunk is never requested (design/28 §2.1, §3.1).
- **Page sets** (`src/pages.ts`, `src/pageSets.ts`): the entry holds the shell, the Library's Presentations
  and Media tabs and the sign-in; every other page is a registry module. A regular device preloads the
  pages its capability profile can open at startup (the full profile: the live view, the editor,
  plans, previews, settings, Setup, Themes, Fonts, Import and the operate services; the edit profile
  the same without the live view, Setup and the operate services), so the iPad opens them as before. A
  phone, on either layout, never loads or precaches the canvas editor (`SlideCanvas`, #24's floating bar,
  the side panel, `PaintPopover`, the docked panel), the live view, Setup, the settings pages, the output
  and control-surface services, the preset geometry or the import worker; its first load is the entry, the
  stylesheet and the core worker (262.5 KB gzip), and the thumbnail worker and the library's fonts wait for
  the first preview.
- A plan shows "Go live from the booth computer." instead of Go live; the nav says "This device edits;
  run services from the booth computer" (operate PIN, wide screens).
- **Live now.** The hub sends live state only to operators and outputs, so an iPad (edit or operate PIN)
  polls `GET /live/summary` (8 s, and at once when the page becomes visible; `src/lib/venueLive.ts`):
  `{ seq, mode, planId?, planName?, liveLabel?, lockedPresentationIds }`, no tokens and no full
  state. It feeds the nav chip "Live now: <plan>, <cue>" and `useLiveIds`/`useLivePlanId`: the
  editor, the plan and its lists say that the running service keeps an earlier version, and can be changed all the same
  (ADR 0034). A hub without the summary answers 404: an operate session then falls back to `GET /live`.
  On the compact layout (a phone) the nav chip is replaced by the Live now strip (design/28 §2.2): "Live at
  the venue: <plan>" from the same poll's plan name, never the cue label; "Live
  status unknown" when offline or after two failed polls; polled at once on `pageshow` and `online` there; a
  401 there (the hub refused the session) asks `/auth/me` at once (`refreshSession`), so the sign-in comes up
  instead of "can't reach ordo"; the iPad's chip counts it as a failed poll, as before. The strip keeps to two
  lines (the Live sheet has the whole name).
  The hub leaves `liveLabel` out for a capped session (a phone, design/28 §3.4); an iPad's uncapped session
  keeps it for its chip.

### Phones

A phone (the phone class above) gets the compact layout when its viewport is small, which on a phone is always
(design/28 decision 3; `html[data-layout="compact"]`, `lib/layout.ts`), and the edit profile whatever PIN it
signs in with; a forced `?profile=full` meets the forced-profile guard. The compact views are their own chunk
(`views/compact/`: the frame with the Live now strip, the freshness line, the header with Back, `.page` and the
tab bar; More; the P0 bodies of the Library, Media, Plans and a presentation's previews), which the booth computer and
the iPad's regular layout never load; every dialog is a bottom sheet there (see "Dialogs"); every compact
control is at least 44 px. When the session ends on the compact layout every open sheet closes
(`dismissSheets`, each through its own onClose) and the sign-in over it is a layer of its own, portalled
outside `#root`, which is inert behind it: the sign-in is never under an inert page (a sheet had made `#root`
inert and its keypad's taps landed on the sheet). It says "Signed out. A phone signs in for an hour at a time,
and a PIN change signs it out. Enter the PIN to keep looking." on a phone. The waits before the shell read
"Connecting to ordo…" and "Can't reach ordo. Trying again…" on the compact layout (the regular layout keeps its
text); sheets and the sign-in keep to the side and top safe areas themselves (`--safe-x`), being outside
`#root` and its padding. On any phone (Request Desktop Website included) and in any capped session, `pageFor`
sends Setup, the settings, the live view, Themes, Fonts, Import and the canvas editor elsewhere (design/28 §2.1).

**Sign-in** (`views/auth/LoginView.tsx`, `phoneSignIn.ts`): a phone's form has no "Remember this device", asks
for `cap: 'light'` when the hub's `GET /auth/me` lists it in `caps` (`hubGrants` beside `capOf`
in `state/session.ts`, through the protocol's `SessionCap` and `AuthMeRes` but read defensively: an unknown
cap is `view`, a malformed list grants none), sends the PIN alone to a hub that lists none, and asks once more without
`cap` when an older hub refuses the field (400 `invalid` naming `cap`); it never sends `remember`. The hub
answers a capped sign-in with `{ role: 'edit', cap: 'light' }`, a one-hour sliding session that is never
remembered, and clears `ordo_device` (design/28 §3.2; the hub lane). The form names the venue's host, says what a
phone may do, adds Safari's home-screen note, focuses nothing, and shows a lockout's end from
`details.retryAfterS` in the phone's own time, by `details.scope` ("from this network ... Everyone on the same
Wi-Fi may share this wait", or "tried on ordo" for the hub-wide bucket). Every other device keeps today's form
byte for byte (nothing autofocused on the compact layout). **Pre-upgrade sessions** (owner question 12): when
`/auth/me` shows a signed-in, uncapped session from a hub that grants caps on a phone, the client signs out once
(a `sessionStorage` mark stops a loop; none where the storage is blocked) and the sign-in says "Phones now sign
in for an hour at a time. Enter the PIN again."; the next sign-in is capped. A phone that never loads this
release keeps its old session until it expires: the hub cannot tell a phone's session from an iPad's. The first
run's setup form is not offered on the compact layout: "ordo is not set up yet. Set it up on the booth computer: it
sets the PINs." `pageFor` is restricted for a capped session (`capOf(me) !== 'full'`) as for a phone.

**The hub's side** of these contracts is in design/12 ("Auth": capped sessions in `capped_sessions`, the
`cap` and `caps` of `/auth/me`; "HTTP API": every route's lowest cap, checked before the role, the per-field
caps and the refusals; "WebSocket": a capped socket's messages; "Media pipeline": heavy jobs paced while live)
and design/21 (the cap check, the `Origin` check and `x-ordo` on writes, the LAN out of the hub-wide PIN
bucket). The P0 compact screens call no route above `light` and write nothing; the phone specs fail on any
refusal (design/23 "Projects", `watchRefusals`).

### Look previews

`LookPreviews` (`src/views/editor/LookPreviews.tsx`) draws the selected slide under every look in
settings, main first, then the lobby lower third, the livestream key (on its key color) and the stage
look with the next slide (following the presentation's first arrangement, as the stage display does
when the song is played through it; a plan naming another arrangement is not known here), in the
thumbnail worker with the shared rasterizer (480 px wide in the
editor's compact form, 960 px on the Previews page), ~150 ms after the last edit. A preview job carries
the look's clear color and the next slide (`ThumbJob.clear`, `ThumbJob.nextSlide`; both absent for
ordinary thumbnails, which render as before); the background shows only when the look's background
layer is visible, else the look's holding image, as the outputs do. The Previews page
(`#/previews/<presentation>/<slide>`) picks a presentation, steps through its slides in a strip, and
shows every look full width. Uploaded and Google fonts reach the worker as `FontFace`s in
`self.fonts`, which WebKit supports in workers (verified in Playwright WebKit: an uploaded face loads
and changes the measured width in an `OffscreenCanvas`). The worker, the editor canvas and the look
previews resolve families through the same font resolver as the outputs (design/27 §10): faces under
internal names, so a face that loads late is used by the next draw; the worker then tells its client,
which drops the cached thumbnails, and the editor redraws.

### Pictures of heavy slides: the bake service

A desktop computer with ordo open makes the missing pictures of heavy slides, quietly, so the screens can draw them
from one picture each (design/29 section 1.4). Four small pieces, every one of them a lazy chunk: `services/bakeBoot.ts`
(fetched by the regular layout only: the gate, the actions, the diagnostics), `services/bake.ts` (the service: sweeps,
queue, upload, holds), `services/bakePlan.ts` (what is wanted: pure) and `workers/bake.worker.ts` (one picture of one
slide, with the renderer's own `bakeSlide`). The only code in the first load of every layout is the gate's decision
(`canBake` and the engine probe in `lib/capabilities.ts`; what reads the real browser for it is `lib/bakeWorld.ts`, in the
boot's chunk) and the press of Go live (`services/bakeHold.ts`: a call that does nothing until the boot has registered
itself). The editor and the Go-live check read `state/bake.ts` (a store; its words are theirs).

- **Who bakes** (`lib/capabilities.ts` `canBake`): a Chromium on a desktop (`navigator.userAgentData` that is not
  mobile, `navigator.hid` or `getScreenDetails`: all three Chromium-only and secure-context-only, so a page opened over
  plain http by a LAN address does not bake), a regular layout, a fine pointer, not a phone, not the Pages demo, 4 GB or
  more where the browser says, `OffscreenCanvas` and `Worker`, an operate or edit session, the hub's own switch
  (`ORDO_PRERENDER`, from `GET /capabilities`) on, and no `?bake=off` (or `localStorage` `ordo.bake` = `off`). An iPad
  with a mouse has none of the three APIs and does not bake; it still LISTS (`list`), so the editor can say "pictures
  are made on the booth computer". A phone and the demo do nothing at all and never fetch the service's chunk; the boot reads
  `GET /capabilities` (the gate needs the hub's switch) at its start and on each reconnect of the hub link only where the page
  may, so a phone on the regular layout (Request Desktop Website) and a session capped below `full` ask nothing, as the hub
  would refuse the question with 403 `cap`.
- **When**: the first sweep 15 s after the page has its library (plus up to 5 s of jitter), one sweep 3 s after the last
  change of a burst of library changes (a presentation, a media file or a font), 2 minutes after End service, every 5
  minutes ONLY while something is still pending (a library whose pictures are all made or failed arms no timer and sends
  no request), and when the hub's keys catch up (2, 5, 15, 60 and 120 s after a save the hub has not keyed yet, then at
  the next change). "Make the pictures now" skips every wait but a service.
- **Never during a service**: three holds, in this order: the Controller's first line of `goLive`, `goLiveFromSaved` and
  `goLiveLocal` stops a running picture on the spot (the worker is TERMINATED, not asked); the stores (`mode` live, a
  held service, the fallback authority, a Go live the hub is preparing); and the hub's own 503 on every upload. A
  picture that is stopped is dropped: nothing is uploaded and nothing is posted.
- **Which pictures**: only for a key the hub LISTS (`GET /presentations/:id/prerenders`): the local key is computed
  with the domain's own `pictureSource` and `prerenderKey` over this page's library, and equal keys prove the same slide,
  the same media files and the same faces. A key is worked out once (the plan keeps it per presentation), and for a slide
  of 300 objects or more by a tiny keys worker rather than on the main thread. A key the hub does not list yet waits; before each picture and before its first
  upload the slide is read again, so a copy that moved under the bake drops it. Only the sizes the hub lacks are sent,
  1920 then 3840 then 640, never a replace; a key with 1920 and 3840 is ready. A slide kept in a slide file is keyed by
  the hub (the page never loads or keys a 16 MB slide): the worker rebuilds the full slide, computes the key itself and
  uploads only if it equals the listed one.
- **A failure** of the slide itself (a character no face has, a file past the limit, 60 s, an object that would not
  draw) is posted once with its one-line reason and not tried again until the slide changes or someone presses "Make
  picture again". A cause that is not the slide's (a service, the network, the hub's budget or disk, a worker that
  broke) is never posted: it is retried after 10 s and 60 s, or held.
- **Cost** (measured on a 4-core machine that draws 4K on the CPU, software canvases; a booth computer decides): from 0.4 s
  (a 340-object slide) to 2.9 s (300 distinct 1600 x 1200 photographs) of one core a picture, 130 to 230 MB above an
  idle page while it runs, only after an idle callback and a one-second gap, the worker released 30 seconds after its
  last picture and a hard stop at 65 s.

### Installable web app and lifecycle

- Installing it, and Decks beside it, from a button: [design/51](51-installing-the-apps.md).
- `public/manifest.webmanifest` (short name Booth, standalone, `start_url` and `scope` `./`,
  the operator's background and bar colors, 192/512 and maskable icons), an `apple-touch-icon`
  (180), the `apple-mobile-web-app-*` metas and `viewport-fit=cover` without disabling zoom.
  `src/ipad.css` defines `--safe-top/right/bottom/left` (from `env(safe-area-inset-*)`, 0 on the venue
  PC), pads `#root` with them and sets `touch-action: manipulation` on controls (no double-tap zoom;
  pinch zoom stays). The icons are committed PNGs; the manifest and icons are not precached (the
  installed app keeps its icon; the shell is precached as before). The service worker precaches by
  device class, decided once at startup (`src/sw/register.ts`): an iPad, an Android tablet and the
  booth computer register `./sw.js` at once and precache every built file, as before (an iPad starting in a
  narrow Split View too, so it keeps the editor offline); a phone registers `./sw.js?set=compact` after
  load and idle and precaches only the compact set (`src/sw/sets.ts`: the entry, the plans and
  previews, the core and thumbnail workers). A layout change never re-registers.
- On the first sign-in an edit-profile device asks once for `navigator.storage.persist()` (Safari may
  grant it to an installed app; otherwise script-written storage goes after 7 days unused).
- Back from a suspension the core reconnects on its own: the hub connection judges liveness by the time
  since the last pong, so a socket that died while the page was frozen is declared lost within a
  second of resuming and reopened after the backoff. A library copy Safari evicted reloads from the
  hub snapshot. Both are covered in `e2e/ipad/edit.spec.ts`.

### Tests

The Playwright projects `webkit-ipad` (iPad Pro 11 landscape) and `webkit-ipad-portrait` run
`e2e/ipad/*.spec.ts` in WebKit with touch, each test on its own hub (its port from the e2e port table, design/23 "Ports";
path mode `http://localhost:<port>/`); `chromium-tablet` runs them too as an Android tablet (Galaxy Tab S4
at 800x1280, the regular layout), and `webkit-iphone` (iPhone 13, 390x844) and `chromium-android` (Pixel 5
at 360x800) run `e2e/phone/*.spec.ts` (design/28 §8). The Chromium projects model Android Chrome with
`e2e/touchdevice.ts`: an init script removes WebHID and the Window Management API, which desktop Chromium
has and Android Chrome lacks, so the page detects the edit profile and a forced `?profile=full` meets the
guard. The touch and group specs build WebKit TouchLists and skip outside WebKit. The Chromium project
ignores `e2e/ipad/` and `e2e/phone/`. The WebKit projects exist only when WebKit is installed (`npx
playwright install webkit`; CI does), so a plain `pnpm e2e` after `playwright install chromium` still runs;
`ORDO_E2E_WEBKIT=1` insists on them. `ORDO_E2E_SHOTS=<dir>` keeps a screenshot of each screen per orientation.
