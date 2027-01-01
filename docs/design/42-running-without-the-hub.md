# Design 40: Booth as a mini-hub

Status: **built** (2026-12-28), steps 0 to 12, and every journey of §3 is a test. Decided in [ADR 0037](../adr/0037-booth-without-the-hub.md) and
[ADR 0038](../adr/0038-ipads-follow-booth.md). **§7 is still to be done**: nothing here has run on a booth computer, a projector or a real iPad.

§4 and the plans in §5 are kept as they were written, from the code at `5a5961c`; "As built" says where the code went another way.

How each claim about today was checked: **[ran]** the real module in a throwaway unit test, with a simulated hub and no browser; **[read]** from
the code.

## 1. In short

- **The case is a youth retreat:** Friday evening to Monday afternoon, five sessions, one laptop, speakers with PowerPoint files. Either there is no
  internet at all, or it works until Sunday morning and returns on Monday.
- **Booth becomes the mini-hub** (§2). One rule keeps it simple: **it runs services and keeps changes for the hub; the hub stays the permanent record.**
- **It needs three new parts, not a second hub:** a live core that hub and Booth share, a list of waiting changes, and a connection to iPads. The first keeps the two from
  drifting apart, so its tests come before anything is built on it.
- **Two faults come first**, because they are in what people already use: live fixes are lost between sessions, and a session that was ended
  without the hub can come back on the screens when the hub returns (§4).
- **Then the missing half:** importing PowerPoint, with its videos, and editing without the hub (§5, steps 4 and 5).
- **Every step has browser tests that switch the hub off**, and one long test plays the whole weekend (§6).
- **After step 6 a retreat can be run**, with PowerPoint itself as the way out for a deck ordo cannot draw.

## 2. The mini-hub

### What it does

| Capability                                    | Hub                     | Booth alone, today                | **Mini-hub**                                                     | Step |
| --------------------------------------------- | ----------------------- | --------------------------------- | ---------------------------------------------------------------- | ---- |
| **Run a service**                             |                         |                                   |                                                                  |      |
| Go live                                       | Yes                     | Yes, from its saved copy          | Yes, with everything changed here                                | 1, 5 |
| GO, Clear, timers, messages, loops            | Yes                     | Yes, partly with code of its own  | Yes, with the hub's code                                         | 0, 7 |
| Screens and stage display on its own computer | Yes                     | Yes                               | Yes                                                              |      |
| Add to a running service, replace a deck      | No                      | No                                | Yes, and the hub too                                             | 7    |
| A song or verse that is not in the playlist   | No                      | No                                | Yes, and the hub too                                             | 8    |
| iPads follow                                  | Yes                     | No                                | Yes, those that opened the stage page before                     | 12   |
| Another computer takes the service over       | Yes                     | No                                | From a file, starting the playlist again at the right slide      | 6    |
| **Content**                                   |                         |                                   |                                                                  |      |
| Live fixes reach the library                  | Yes                     | Later, with F1 and F2             | Yes, and count here at once                                      | 1    |
| Edit decks, songs, playlists                  | Yes                     | Drafts that Go live does not use  | Yes                                                              | 5    |
| Import PowerPoint                             | Yes                     | No; the demo does, without videos | Yes, with videos. LibreOffice's pictures come later from the hub | 4, 5 |
| Import ProPresenter and SongSelect files      | Yes                     | No; the demo does                 | Yes, the same importers                                          | 5    |
| Convert video                                 | Everything ffmpeg reads | Only for uploads to the hub       | What the browser can decode; not WMV, AVI or MPG                 | 10   |
| **Around it**                                 |                         |                                   |                                                                  |      |
| Record of past services                       | A year                  | No                                | Kept here and sent home                                          | 11   |
| Sign-in                                       | PIN, accounts           | Opens from its saved copy         | The same                                                         |      |
| A copy elsewhere                              | Backups                 | No                                | A file on a USB stick                                            | 6    |

**Left to the hub on purpose:** delete, share and move to a team; accounts; trash and history; backups; more than one room; phones for the congregation. Each would bring the hub's rules
over a second time.

**Not in the plan for now:** PDF import (moved out by the owner, 2026-12-28). Without the hub, a speaker with a PDF exports it as PowerPoint or pictures, or uses their own laptop.

**Not possible in a browser:** a device that has never opened ordo joins without the hub, and anything goes on when the laptop is off.

**One computer is in charge.** iPads follow, they do not change slides (design/39 §4).

### The three parts

**1. A shared live core.** The reducer (`packages/live-state`), `resolvePlaylist` (`packages/domain`) and the messages (`packages/protocol`) are shared already. What wraps them is written
twice, and differs:

| Rule                             | Hub (`live.ts`)                                            | Booth (`liveCore.ts`)            | In the end        |
| -------------------------------- | ---------------------------------------------------------- | -------------------------------- | ----------------- |
| A loop moves on                  | 100 ms ahead, never in the past, tried again when it fails | 50 ms ahead, neither of the two  | The hub's, once   |
| "The video has ended"            | Refused when stale, or from the wrong screen               | Only its shape is checked        | The hub's, once   |
| A command's time that is far off | Corrected                                                  | Taken as it is                   | The hub's, once   |
| The same command twice           | Known by its id                                            | Known by its id, in other code   | Once              |
| A deck Booth does not have       | Left out by the hub's own rule                             | A second copy, `localResolve.ts` | Once, in `domain` |

A new package, `packages/live-core`, takes these rules. It has no storage, sockets or timers of its own; it is given them:

```ts
type LiveCorePorts = {
  now(): number;
  timer(fn: () => void, ms: number): () => void; // returns its cancel
  keep(event: LiveEvent, state: LiveState): void; // the hub: SQLite; Booth: IndexedDB
  tell(delta: LiveDelta, state: LiveState): void; // the hub: sockets; Booth: the fallback bus
  resolve(playlistId: string): Promise<ResolvedPlaylist> | ResolvedPlaylist;
};
```

What stays apart: SQLite, processes, accounts and preparing a Go live in the hub; IndexedDB, the windows, and taking over and handing back in Booth.

**Tests before code:** a set of recorded services runs through the hub's `LiveService` and Booth's `LiveCore`, and the states after each command must be equal (step 0). It fails today on the rows above;
those are listed as known differences, and each one that is removed leaves the list. A new difference fails CI. The rules then move one at a time (loops in step 1, the rest in step 7), because `live.ts` runs every Sunday.

**2. A list of waiting changes.** One store in IndexedDB, written by the core worker alone:

```ts
type Waiting = {
  id: string; // sent twice, taken once
  at: number;
  state: 'waiting' | 'confirmed' | 'left-out';
} & (
  | { kind: 'fixes'; fixes: LiveFixes } // step 1
  | { kind: 'ended'; service: string; seq: number } // step 1
  | { kind: 'save'; what: 'presentation' | 'playlist' | 'media' | 'font'; entity; base?; given? } // steps 5, 9, 10
  | { kind: 'record'; record: HeldService } // step 11
);
```

(`apps/operator/src/core/waiting.ts`. `base`: the hub's copy it was made from, for the merge. `given`: the save another laptop has in a file, so the hub gets that
one first.)

`withWaiting(library, waiting)` puts it on top of the hub's copy, and everything in Booth reads the result. It is **a list for the hub, not a second library**: no versions, no
history, no rights. Going home it uses the hub's own save and merge.

**3. A connection to iPads.** The fallback bus already talks through a small interface (`BusEndpoint`, `packages/client/src/fallback.ts`). WebRTC becomes its third kind, beside the port and the
window. See step 12.

### Why not a hub in the desktop app

The Electron shell (`apps/shell`) could run the hub's own code and accept connections: iPads would join and reconnect by themselves, and LibreOffice and ffmpeg could come along. It costs an install and its updates on each
laptop, a packed hub, and a copy of the library that is kept in step; today the shell holds no app code at all. **The browser is enough for §3.** Choose the shell instead if one of these becomes a must: new
devices join at the retreat, more than two iPads, or decks that only LibreOffice draws. Parts 1 and 2 are needed either way, so nothing before step 12 is lost.

## 3. The journeys

| #   | Journey                                                                              | Works when                                                                | Step |
| --- | ------------------------------------------------------------------------------------ | ------------------------------------------------------------------------- | ---- |
| J1  | **Pack.** One check before leaving covers every session                              | It says what is missing by session, and goes stale when something changes | 3    |
| J2  | **Start cold.** Friday 6:30 PM, switched on without internet, on screen by 7:00      | Under 10 minutes, no sign-in                                              | 2    |
| J3  | **Rehearse, then run.** The band changes the order and a word, ends, goes live again | Everything changed in rehearsal is there                                  | 1    |
| J4  | **A speaker's PowerPoint** arrives by USB 45 minutes before the session              | On screen, its problems named by slide, within 10 minutes                 | 4, 5 |
| J5  | **The set changes.** A song is added, or its words are typed in                      | It can go live at once                                                    | 5    |
| J6  | **The laptop dies.** A spare takes over                                              | Lyrics are back within 3 minutes, at most one session's changes lost      | 6    |
| J7  | **Late slides**, or a rewritten talk, while worship runs                             | They join the running service and the lyrics never flicker                | 7    |
| J8  | **"Let's sing that other one."** A song or verse that is not in the playlist         | On screen within 20 seconds                                               | 8    |
| J9  | **The internet drops** in the middle of a session                                    | The same slide stays, control returns within 10 seconds                   | 2    |
| J10 | **It comes and goes** all day                                                        | The screens never change by themselves                                    | 1, 2 |
| J11 | **It returns on Monday** in the middle of the last session                           | Nothing changes until End service, and what ended on Sunday stays ended   | 1    |
| J12 | **Back home.** Everything goes to the hub                                            | Nothing twice, nothing lost, clashes shown                                | 5, 9 |
| J13 | **The band follows on an iPad**                                                      | It keeps up, or says that it does not                                     | 12   |

**Each journey is a test of that name** in `e2e/journeys.spec.ts`: Booth in a real browser, against a real hub that is cut off, pressing what a volunteer presses. What a step has beside it, in
"venue" specs of its own:

| Journey     | Also in                                                                     |
| ----------- | --------------------------------------------------------------------------- |
| J1          | `venue-ready` T3.1 to T3.4                                                  |
| J2, J9, J10 | `venue-laptop` T2.1 to T2.7                                                 |
| J3, J11     | `venue-services` T1.5 to T1.12                                              |
| J3          | `venue-golive`: the connection goes for a moment as Go live is pressed      |
| J4, J5      | `venue-content` T5.1 to T5.8, `venue-files` T10.1, T10.2, `pages-demo` T4.3 |
| J6          | `venue-spare` T6.1, T6.2                                                    |
| J7, J8      | `venue-running` T7.1 to T8.2                                                |
| J12         | `venue-home` T9.1 to T9.4, T11.1                                            |
| J13         | `venue-ipad` T12.1 to T12.4, between browsers: no real iPad                 |

`ORDO_SHOTS=<folder> pnpm e2e e2e/journeys.spec.ts` takes a picture at each point worth seeing, and `pictures.jsonl` says what it shows.

## 4. What is wrong today, as it was before step 1

### F1. A live fix is gone at the next Go live [read]

`services/serviceFixes.ts` keeps the fixes of a service that ended without the hub, for the hub. `resolveLocal` (`core/engine.ts`) builds the next service
from Booth's copy of the library, which does not have them. So the typo that was fixed in rehearsal is back in the session.

### F2. The second fix of a line is dropped [ran]

`fixedTexts` takes a fix only where the library still has the words the service began with. Two services from the same version, or one that began on the hub and
ended here, each send a fix of the same line. The first is saved, the second finds other words and is left out:

| The library had | First fix     | Second fix     | Saved         |
| --------------- | ------------- | -------------- | ------------- |
| Amazing Grase   | Amazing Grace | Amazing Grace! | Amazing Grace |

For a service the hub did not run, that is only written to the hub's log.

### F3. Sunday's session comes back on Monday [ran]

1. A service runs on the hub, and the hub goes. Booth takes over (`authority: 'fallback'`, not `held`).
2. It is ended here. The hub still has it live.
3. Another service is started here (`held`) and ended.
4. The hub returns. `reconcileWith` finds `afterHeld` and takes the hub's state: **the service from step 1 is live again**, without a question.

Without step 3 the conflict dialog opens, but says that "someone went live elsewhere". `staleOnHub` already ends the hub's copy in one rare case (a hand-back that was
too large), so the rule exists and is only not used here.

### F4. Smaller ones

- A service left open on Saturday refuses Sunday's Go live [ran]. That is right, but the message does not say which service.
- Without "Keep me signed in" the library is kept on the computer only while a service runs from it [read]. A laptop that is restarted between two sessions
  then has nothing to run.
- Playlists are downloaded one at a time, and starting one cancels another [read].
- An offline edit stays a draft, and Go live does not use it [read].

## 5. The steps

Sizes are relative. Each step is one pull request unless it says otherwise, and ends with its tests green in CI.

### Step 0. Test tools: a laptop that can be switched off (small)

`e2e/venue.ts`, used by every step after it:

| Helper                 | What it does                                                                                                                                    |
| ---------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------- |
| `laptop(profileDir)`   | Chromium with a profile on disk (`launchPersistentContext`), and no name but `*.localhost` resolving, so anything that needs the internet fails |
| `laptop.powerOff()`    | Kills the browser process, without closing pages first. `laptop(profileDir)` again is the cold start                                            |
| `internet.cut()`       | The hub is refused at once (`TcpProxy` in front of `HubProcess`; the hub goes on running, as it does at church)                                 |
| `internet.stall()`     | Connected, but nothing arrives (`TcpProxy.freeze`)                                                                                              |
| `internet.flap(n, ms)` | Back for `ms`, gone again, `n` times                                                                                                            |
| `watchScreen(out)`     | Records every slide the output window shows, with its time, from inside the window. The test then compares the list; it does not poll           |
| `church(api)`          | A second computer that edits songs and goes live in another room while the laptop is away                                                       |

The existing specs kill the hub instead. That is another case: a hub that restarts, not one that kept running and still has the service. F3 needs the second.

The comparison of the two live cores (§2) is part of this step too:

| Test | Level        | What it proves                                                                                                                                      |
| ---- | ------------ | --------------------------------------------------------------------------------------------------------------------------------------------------- |
| T0.1 | hub+operator | Recorded services (songs, loops, clips, timers, live fixes, late and repeated commands) give the same states in both, except the listed differences |
| T0.2 | hub+operator | The same with random commands (`fast-check`)                                                                                                        |

_Done when_ a baseline spec passes on today's code: go live, cut, GO, restore, hand back, with exactly the expected slides in `watchScreen`.

### Step 1. Fixes stay, and what ended stays ended (medium, three pull requests)

**1a. Live fixes (F1, F2)**

- The waiting fixes move from the page's `localStorage` to IndexedDB, **owned by the core worker**, which also builds the local service. Fixes an older version left
  are taken over once. The core records them when a service ends, whatever ended it.
- One pure function in `packages/domain` puts waiting changes on top of the hub's copy: `withWaiting(library, waiting)`. `resolveLocal`, `offlineCheck` and the
  previews use its result. The hub's own copy is kept beside it, because fixes are always worked out against that.
- One waiting fix for each text box: the version it began from, the newest words, and **the words in between** (`was: string[]`, optional in `LiveFixes`).
- `fixedTexts` takes a fix where the library has the first words **or one of `was`**. The playlist's skipped items, order and hidden slides follow the same rule.
- `POST /service-fixes` answers with what it left out. Booth shows it with the words, and lets the operator take them or drop them.

**1b. What ended here (F3)**

- `live.state` names the running service (`service`, the id the hub already gives each one).
- When Booth takes over, it keeps that id and the last sequence it had. When the service ends here, both go into a list in IndexedDB.
- When the hub is back, Booth sends `live.endTaken { service, seq }`. **The hub decides**, in one step: it ends the service if it is still that one and no
  operator has done anything in it since. Loops that moved on by themselves do not count.
- If somebody used it since, Booth asks, and says so in those words. If the hub runs another service, nothing is sent and nothing is asked.
- It is sent at once, also while a later service runs here. The screens hold to this computer then, so they do not see it.

**1c. The first piece of the shared core:** loops move on by one implementation. It is the smallest of the rules, and `ended` depends on telling a loop from a person.

| Test  | Level    | What it proves                                                                                                                                              |
| ----- | -------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------- |
| T1.1  | domain   | A second fix of a line is saved when the library has the first one; somebody else's words still win                                                         |
| T1.2  | domain   | For any order of fixes, services and saves, the newest words here or somebody else's words are kept, never older ones of ours (property test, `fast-check`) |
| T1.3  | operator | `liveCore`: F3's four steps end in idle. The same with a restart between steps 3 and 4                                                                      |
| T1.4  | hub      | `endTaken`: ends its service; leaves another one, a used one and an unknown id alone; asked twice, does nothing more                                        |
| T1.5  | **e2e**  | Cut; go live here; fix a word, skip a song, hide a slide; End; **power off**; cold start; go live: all three are there                                      |
| T1.6  | **e2e**  | Fix a line on the hub, cut, fix it again, End, restore: the hub has the newest words, and one version for the change                                        |
| T1.7  | **e2e**  | `church` changes that line meanwhile: theirs stays, and Booth shows ours as left out                                                                        |
| T1.8  | **e2e**  | **The Monday fault:** live on the hub, GO, cut, End here, run another service, End, restore: the screens stay empty, and the hub's service ends             |
| T1.9  | **e2e**  | As T1.8, but restored in the middle of the second service: `watchScreen` has no slide that was not asked for                                                |
| T1.10 | **e2e**  | As T1.8, but `church` has gone live with something else in that room: it is left running                                                                    |
| T1.11 | **e2e**  | A loop with a clip runs through a cut and a hand-back at the same pace, and "loops" is off the list of differences                                          |

_Done when_ T1.5 and T1.8 fail on the code before this step and pass after it.

**As built.** A loop that went round by itself on the hub does not count as somebody using the service, and what was shown here counts more than it (T1.12). When Booth takes
over a loop, it goes to where the loop would be by now, each step at the time it was due, so it stays in step with one that went on elsewhere.

### Step 2. The real laptop, and the drop in the middle (small in code, an afternoon by hand)

| Test | Level   | What it proves                                                                                                                  |
| ---- | ------- | ------------------------------------------------------------------------------------------------------------------------------- |
| T2.1 | **e2e** | Cold start with the hub cut: page, library, fonts, pictures, output window and first slide, all from disk                       |
| T2.2 | **e2e** | The same without "Keep me signed in": Booth says before leaving that this computer will not be able to run without the hub (F4) |
| T2.3 | **e2e** | Power off in the middle of a song, then a cold start: the same slide                                                            |
| T2.4 | **e2e** | `cut` and `stall` in the middle of a session: the slide stays, and a GO works within the 5 s grace, or 12 s for a stall         |
| T2.5 | **e2e** | Ten flaps in a service that began on the hub, and ten in one that began here: every slide once, in order                        |
| T2.6 | **e2e** | The sign-in has expired when the hub returns: the service goes on, and the sign-in is asked for after End service               |
| T2.7 | unit    | A service left running for more than 8 hours: what a restart then does, and what it says                                        |

By hand, because no test browser shows it, on the laptop that goes along: **§7**.

_Done when_ the tests pass and §7 has been done once, with its results written into this document.

**As built.** A screen's window opens without the hub only when it was opened once with it: each screen has an address of its own, and that is where its page is stored. "Run
without the hub" names the screens that have not been open. The sign-in is written to disk by the browser some time after it is made; a laptop whose power goes in the first
minute after the very first sign-in asks for it again. When the sign-in has ended by the time the hub is back, the question is a card in the corner while this computer runs the
service: GO works before it is answered.

### Step 3. "Get ready to run without the hub" (medium)

- One button for the room: it downloads what every upcoming playlist needs, one after the other, and goes on after an interruption.
- One list by session: ready, what is missing, or changed since. It also checks "Keep me signed in", free space, and that the browser may not throw the copy away
  (`navigator.storage.persist`).
- While the hub is there, it runs again by itself after End service. Its line reads "Ready without the hub until Session 5".

| Test | Level   | What it proves                                                                                             |
| ---- | ------- | ---------------------------------------------------------------------------------------------------------- |
| T3.1 | **e2e** | Three playlists, one button, cut, power off, cold start: each of them goes live with its pictures          |
| T3.2 | **e2e** | Cut in the middle of the download: it says which session is not ready, and goes on by itself when restored |
| T3.3 | **e2e** | `church` adds a picture to a song afterwards: "ready" becomes "changed", and names the session             |
| T3.4 | unit    | Shared files count once; too little space is said before the download starts                               |

### Step 4. Videos in PowerPoint, without the hub (medium)

In the demo's no-server mode, which already imports PowerPoint in the browser. It does not wait for step 5.

- `assemblePptxScene` (`packages/importers/src/pptx-client.ts`) drops every clip today. It keeps them when the caller says it can store them, and returns each with
  its part, its use (in place, background, sound) and its trim.
- Which clips are used, their names, limits and warnings come out of `apps/hub/src/pptx/clips.ts` into the importers package. **The hub and the browser then
  use one implementation.**
- A clip is read from the file as a stream into the file store and never held whole in memory.
- Each clip is tried in this browser: it plays, or its slide is named. A trimmed clip shows its still picture for now, with a warning.
- Not in it: loudness (left out on purpose), conversion and trims (step 10).

| Test | Level   | What it proves                                                                                                                |
| ---- | ------- | ----------------------------------------------------------------------------------------------------------------------------- |
| T4.1 | unit    | Hub and browser plan the same clips for every deck in `e2e/pptxdecks.ts` and the corpus                                       |
| T4.2 | unit    | A 500 MB deck, made as it is read: memory stays under a set limit                                                             |
| T4.3 | **e2e** | The deck of `pptx-media.spec.ts` in the demo: plays in its box, loops, waits for its click, sound on, on WebGPU and Canvas 2D |
| T4.4 | **e2e** | A deck with a WMV, a linked and a trimmed clip: three slides named before Go live, their still pictures shown                 |

### Step 5. Import and edit without the hub (large, three pull requests)

**5a. A list of waiting changes.** The store of step 1 learns "new" and "changed" for decks, songs, playlists and media, each with an id of its own. `withWaiting` already
puts them on top. Booth's Save goes there when the hub is away; the drafts and the merge of today are used, not replaced.

**5b. Import.** "Import PowerPoint" works without the hub: the worker's parse, step 4's clips, pictures and the original file in this computer's store, the problems by slide.
Typing in a song or pasting its words works the same way.

**5c. Sending home, the basic part.** In order: files, media, decks and songs, playlists, live fixes. Each has its id, so sending twice makes one. It waits while a service
runs. Nothing is removed here before the hub has confirmed it.

- **The deck keeps its ids and its edits.** The hub gets the deck as it was run, together with the original file. It must not import the original as a new deck: the
  playlist, the hidden slides and the live fixes all name the slides of the first. Its own tools (LibreOffice, ffmpeg) then improve only slides nobody has edited.

| Test | Level   | What it proves                                                                                                                                                  |
| ---- | ------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| T5.1 | **e2e** | **Saturday morning:** cold, cut; import a deck with a video, a missing font and a picture ordo cannot draw; read the three problems; into the playlist; go live |
| T5.2 | **e2e** | The same after a power off between import and Go live                                                                                                           |
| T5.3 | **e2e** | A song typed in, one changed, one moved: all in the next service                                                                                                |
| T5.4 | **e2e** | An upload that is cut at 60 %: the import is made here from the same file, and the hub has one deck at the end                                                  |
| T5.5 | **e2e** | Restore: the hub has the deck, its video and its original, once, with the ids and the hidden slides it was run with. Cut and restore three times while it sends |
| T5.6 | **e2e** | Restore in the middle of a service: nothing is sent before End service                                                                                          |
| T5.7 | hub     | A repeated change does nothing; the hub's better drawing leaves an edited slide alone                                                                           |
| T5.8 | unit    | The disk is full: it is said, the import fails whole, and the running service goes on                                                                           |

_Done when_ T5.1 and T5.5 pass, and three real speaker decks have been through it.

**As built.** The demo's hub in the browser moved out of `apps/demo` into **`packages/local-hub`** and answers for Booth as well while the hub is away, in a worker of its own.
`away.ts` lists what it answers; everything else says that it needs the hub. ProPresenter files import too, without their folders: those are made on the hub. T5.7's
three real decks from speakers have not been tried (H8).

### Step 6. A copy on a USB stick, and the spare laptop (medium)

- After End service: "Save this weekend to a file". The waiting changes with their files, or everything needed to run the rest.
- The spare opens it and has the same sessions. **Only one of the two may send home:** the file carries the change ids, so the hub takes each change once, whoever sends it.

| Test | Level   | What it proves                                                                                                            |
| ---- | ------- | ------------------------------------------------------------------------------------------------------------------------- |
| T6.1 | **e2e** | Two laptops: save, kill the first, open on the second (never online since it was packed), go live with Saturday's changes |
| T6.2 | **e2e** | Both come home and both send: one of everything                                                                           |
| T6.3 | unit    | A file that is cut short, changed, or from a newer version is refused before anything is replaced                         |

**As built.** The file (`core/weekendFile.ts`) holds the sessions to come, their files and everything that waits, services that ran included; each file in it is checked by its
SHA-256 before anything is used. It holds no screens, addresses, PINs or tokens, so a spare has to be made ready at church as well. Music playlists are a setting too: the songs' files
are in the file, the lists are those the spare had from church, and they change on the hub only.

### Step 7. The shared live core, then into the running service (large, two pull requests)

**7a.** The rest of the rules of §2 move into `packages/live-core`. It comes before 7b because 7b is the first step that adds a new rule to a running service, and that should be written once.

**7b.** "Add to this service" for a deck or song, and "Replace" for a new version of a deck. Shows in Decks already take a newer deck without a break (`updateShow`, `live-state/src/carry.ts`); this
gives a service the same, with the hub and without it. It is also design/39's "Update to latest".

| Test | Level        | What it proves                                                                                               |
| ---- | ------------ | ------------------------------------------------------------------------------------------------------------ |
| T7.1 | **e2e**      | Import during a song and add it: `watchScreen` has no change, and no GO takes longer than the suite's budget |
| T7.2 | **e2e**      | Replace a deck that is on screen: the slide stays until the next GO, then the new one                        |
| T7.3 | **e2e**      | A replaced deck had a live fix: Booth says that the new file does not have it                                |
| T7.4 | **e2e**      | The same three with the hub running the service                                                              |
| T7.5 | hub+operator | T0.1 and T0.2 with an empty list of differences                                                              |

**As built.** `packages/live-core` has the loop clock, the check of what a screen reports, the correction of times and the ids of commands. The list of differences between hub and
Booth is empty, and stays a test. The music playlists of [design/41](41-music-playlists.md) came to the hub and to Booth as two timers while this was built; they are one there now.
The comparison has a music playlist in its loop since.
The new events are `take` (a newer copy of what runs, with an item more or a deck replaced) and `aside` (step 8).

### Step 8. Find it and show it (medium)

A search over songs and verses that puts the result on the screens over the current item, and goes back to it afterwards. The Bible text (WEB) is kept on this computer; it needs the hub today.

T8.1 **e2e**: in a service without the hub, find a song that is not in the playlist, two GOs, back to the slide from before. T8.2 **e2e**: the same with a verse. A verse is shown from the **Bible** button since 0.50.0 ([design/49](49-live-bible-passage.md)).

### Step 9. Sending home, the rest (medium)

Changes on both sides are merged as two editors' are. What clashes is shown side by side, one at a time. A summary at the end says what went, what was left out, and that this computer can be cleared.

| Test | Level   | What it proves                                                                                   |
| ---- | ------- | ------------------------------------------------------------------------------------------------ |
| T9.1 | **e2e** | `church` changes another verse: both are kept, nothing is asked                                  |
| T9.2 | **e2e** | `church` changes the same line: both are shown, each choice does what it says                    |
| T9.3 | **e2e** | `church` has deleted the song: it is asked, not brought back silently                            |
| T9.4 | **e2e** | **Half a weekend:** Saturday's changes went to the hub, Sunday's did not. Only Sunday's are sent |

### Steps 10 and 11

| Step | What                                                                                                   | Its test                                                                                 |
| ---- | ------------------------------------------------------------------------------------------------------ | ---------------------------------------------------------------------------------------- |
| 10   | **Fonts and videos:** fonts in the PowerPoint or from USB; conversion (ADR 0016's converter) and trims | A 4K and a trimmed clip play as in PowerPoint; a conversion waits while screens are live |
| 11   | **Records of past services**, kept here and sent home                                                  | Sunday's sessions are in Past services with their times and fixes                        |

### Step 12. iPads follow (large)

- **Before leaving,** each iPad opens the stage page once, so that it is stored there, and is paired. The hub makes the introduction (`rtc.signal`, which the program view uses).
- **At the retreat** a small router links laptop and iPads; it needs no internet. A paired iPad that was reloaded is introduced again with a QR code each way. Or by sound, with a press on each.
- New work: messages and files in pieces, pairing in place of "my opener is Booth", a stage page that starts by itself, and reconnecting after sleep.
- A paired iPad does not count as "this computer has the screens", or the wrong computer could take over.
- **First an afternoon's trial** with the real iPads: does WebRTC connect on that router, and what is left of it after an hour's sleep? If it does not hold, this step is the case for the shell.

| Test  | Level   | What it proves                                                                                 |
| ----- | ------- | ---------------------------------------------------------------------------------------------- |
| T12.1 | **e2e** | Two browsers paired through the hub, then cut: the stage page follows every GO                 |
| T12.2 | **e2e** | The stage page is stopped and comes back: right within 10 s, or it says that it is out of date |
| T12.3 | **e2e** | A device that is not paired gets nothing; one that sends commands is not obeyed                |
| T12.4 | **e2e** | The connection dies during a GO: the main screen is not a frame late                           |
| T12.5 | **e2e** | A reloaded iPad is introduced by sound, though the first code is lost and a hiss is over it    |
| T12.6 | **e2e** | An iPad that never met Booth is let in without the hub, by sound, once somebody says yes       |

**As built.** Decided in [ADR 0038](../adr/0038-ipads-follow-booth.md).

- A WebRTC data channel with addresses of the local network only: no server, no internet. `packages/client/src/peerLink.ts` is the connection, `peerBus.ts` makes it a third
  kind of fallback bus, `pairCode.ts` and `scan.ts` are the codes.
- **Paired at church:** "Let it follow" beside the iPad in "Run without the hub". The two share a key from then on, and each proves it over both certificates, so what introduced them
  need not be trusted.
- **At the retreat** nothing is there to introduce them, so an iPad that was reloaded, or a Booth page that was, needs **a code each way**: the iPad reads Booth's from the screen, and
  Booth's camera reads the iPad's. One that slept may come back by itself while neither page was closed; how long a
  sleep that survives is for the trial with real iPads (§7, H11).
- **Or by sound,** for a laptop without a camera, or an iPad that is fixed to a stand: "By sound" on both, side by side. One button on each ("Connect", "Connect an iPad…") explains both ways and says whether the browser will ask for the camera or the
  microphone. A meter shows that the microphone hears, a test sound that the loudspeaker is on, and Booth says nothing until Start. Booth says its code, about five seconds long, until an
  iPad answers with its own, six times at most. One iPad at a time. `sound.ts` is the sound: tones between 1.5 and 6 kHz, which anybody hears, three bytes at a time, with enough
  spare (`reedSolomon.ts`) to mend 16 wrong bytes. `soundTalk.ts` has the loudspeaker and the microphone, and `pairBytes.ts` makes the code a third shorter. The tests
  (`sound.test.ts`) hear it over noise as loud as itself, in an echo, over a held tone and with a quarter of a second missing. That is a simulated room: a real one is H12's.
- **One that was never let in** can be let in at the retreat, if its stage page was opened once while the hub was there (else there is nothing on it to open). After 15 s without the hub
  the page offers "Connect"; the code or the sound go each way as before, and then Booth asks "May this iPad follow?". Both screens show the same four figures, made of both certificates. On
  a yes, Booth gives it a key over the encrypted connection; the key is never in the code or the sound. Without a yes it gets nothing.
- An iPad only listens. Booth takes "ready", its health and requests for files from it, and nothing else. It does not count as a screen of this computer.
- One that has lost Booth says **"Out of date"** over the last words, after 5 s.
- A spare laptop has to be paired with the iPads by itself, at church or in the same way at the retreat. The iPad follows whichever of the two runs the service.
- It needs https, as the camera does.

## 6. The weekend as one test

`e2e/retreat-weekend.spec.ts`, marked `@nightly`. Two runs share it: **never online**, and **online until Sunday**. It uses the screens and buttons a volunteer uses, and one profile from
Friday to Monday.

| When        | What happens                                                                          | It fails if                                                    | From |
| ----------- | ------------------------------------------------------------------------------------- | -------------------------------------------------------------- | ---- |
| Friday 3:30 | Get ready; cut (first run only)                                                       | A session is not ready                                         | 3    |
| Friday 6:30 | Power on, launch the screen, countdown, welcome, End                                  | Anything asks for the hub                                      | 2    |
| Sat 9:15    | A speaker's deck by file, with a video that cannot play                               | The slide is not named before Go live                          | 5    |
| Sat 9:30    | Rehearse: skip a verse, fix a word, End, go live                                      | One of them is missing                                         | 1    |
| Sat 10:20   | Five more slides during a song                                                        | The screen changes                                             | 7    |
| Sat noon    | End, save to a file                                                                   | The file does not open on the spare                            | 6    |
| Sat 7:40 PM | The laptop is killed in a song                                                        | The slide is not the same after the cold start                 | 2    |
| Sun 10:25   | **Cut in the middle of Session 3** (second run), fix a line that was fixed on the hub | A slide is missing, doubled or late                            | 1, 2 |
| Sun 10:30   | At church, English goes live in its room and somebody edits a shared song             | Either side notices the other                                  | 1    |
| Sun noon    | End Session 3, power off                                                              |                                                                | 1    |
| Sun 7:00 PM | Session 4 with five short connections                                                 | A slide that nobody asked for                                  | 1    |
| Mon 10:40   | **Restored in the middle of Session 5**, with an expired sign-in                      | The screen changes, or a sign-in covers the page               | 1, 2 |
| Mon noon    | End, sign in, send home                                                               | **Session 3 is live anywhere**; anything is doubled or missing | 5, 9 |

The last row compares by content: every song, deck, playlist, video and fix that the test made, against what the hub has, one to one. Then the spare comes home with its copy of Saturday,
sends it as well, and nothing on the hub changes.

The journeys and this test found two faults that no test of a single step had: a weekend file with a finished service in it could not be opened, and a spare that sent the same video saved it once more.

## 7. By hand, on the laptop that goes along

| #   | Do this                                                                                                | Right when                                                                     |
| --- | ------------------------------------------------------------------------------------------------------ | ------------------------------------------------------------------------------ |
| H1  | Get ready, shut down, take the network away, wait a night, switch on                                   | On screen in under 10 minutes                                                  |
| H2  | Pull the projector's cable in a song and put it back                                                   | Booth says which screen is gone; it is back in a minute                        |
| H3  | Close the lid for a minute, and for an hour                                                            | The same slide                                                                 |
| H4  | A 4:3 projector, and a 1080p one that says it is 4K                                                    | Nothing is cut off                                                             |
| H5  | A video with sound through the room's speakers                                                         | The sound comes from the right place                                           |
| H6  | The speaker's clicker                                                                                  | It moves the slide, whatever window was clicked last                           |
| H7  | On battery through a whole session                                                                     | No stutter                                                                     |
| H8  | Three real speaker decks, one with a video                                                             | The speaker accepts them                                                       |
| H9  | PowerPoint beside Booth: to it for the talk, and back                                                  | Under 15 seconds, and the desktop does not show                                |
| H10 | §6's second run in a room, with a volunteer who did not build it                                       | They finish without help                                                       |
| H11 | A real iPad on the retreat's router: pair, cut, sleep an hour, wake, reload, a code each way           | It follows, or says that it does not                                           |
| H12 | The same iPad beside the laptop, by sound: in a quiet room, with people talking, with the band playing | It follows within half a minute in the first two; the QR code is for the third |

## 8. Order, and where to stop

| Stop after | What a retreat can count on                                                                                   |
| ---------- | ------------------------------------------------------------------------------------------------------------- |
| Step 1     | What is prepared at church, with fixes that stay, and a safe Monday                                           |
| Step 3     | The same, checked before leaving                                                                              |
| **Step 6** | **A whole retreat:** speakers' decks, new songs, a spare. Late slides wait for a break: End and go live again |
| Step 9     | Everything in §3 but the iPads; the hub and Booth share one live core                                         |

Steps 0 and 1 come first. After them, steps 2, 3 and 4 do not depend on each other. Step 5 needs 1 and 4; steps 6, 7b and 9 need 5. Step 7a needs only step 0, and moves forward if the
comparison finds a difference that shows on the screens.

**In CI:** each step's specs run with its pull request, in the area `live` or `import` (`tools/ci-select.mjs`), with ports of their own (`e2e/ports.ts`). `venue-services`, which has T1.8, is in the core set; the others run when Booth, the hub or the shared packages change (area `away`). §6 runs every night (`nightly.yml`).

## 9. Open questions

| #   | Question                                                      | Proposed                                              | If not                                                   |
| --- | ------------------------------------------------------------- | ----------------------------------------------------- | -------------------------------------------------------- |
| Q1  | May Booth end the hub's copy of a service without asking?     | Yes, when it is the same one and nobody used it since | It asks each time, on Monday, in front of people         |
| Q2  | A fix clashes with somebody else's words: whose win?          | Theirs, and ours is shown with one click to take it   | The newest wins, and somebody's work goes without a word |
| Q3  | Does the hub draw a retreat's decks again with its own tools? | Yes, but only slides nobody has edited                | They stay as the laptop drew them                        |
| Q4  | How long does the laptop keep what it has sent?               | Two weeks after the hub confirmed it                  | A mistake found on Wednesday has no copy                 |
| Q5  | Is the spare a second laptop?                                 | Yes, packed the same way                              | Step 6 is only a safety copy, and can come later         |
| Q6  | Browser or desktop app for the mini-hub?                      | Browser; decided again after the trial in step 12     | The shell, from step 12 on (§2)                          |

## 10. Not known yet

- Whether a laptop that was really off for a night opens Booth without the internet (H1). `local-golive.spec.ts` covers a hub that is gone, but in a browser that never closed.
- What real speakers' videos look like. Of 295 decks in the repository five have a video, all of them small samples.
- Whether the hub can always tell an operator's action from a loop that moved on by itself (step 1b). If not, the question is asked more often.
- How long an import takes on that laptop, and whether it disturbs a running video (T7.1 measures it in CI, H8 there).
- How much space a weekend of videos needs, and what the browser allows.
- Whether two windows of Booth on one computer can both write the list of waiting changes. The core worker is meant to be its only writer; that has to be checked first.
