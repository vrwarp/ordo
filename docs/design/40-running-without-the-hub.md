# Design 40: A weekend without the hub

Status: **plan**, nothing built (2026-12-28). Written from the code at `5a5961c`.

How each claim about today was checked: **[ran]** the real module in a throwaway unit test, with a simulated hub and no browser; **[read]** from
the code. Nothing here was tried on a booth computer.

## 1. In short

- **The case is a youth retreat:** Friday evening to Monday afternoon, five sessions, one laptop, speakers with PowerPoint files. Either there is no
  internet at all, or it works until Sunday morning and returns on Monday.
- **Booth stays Booth.** It runs services and keeps changes until the hub has them. The hub remains the permanent record. There is no second hub.
- **Two faults come first**, because they are in what people already use: live fixes are lost between sessions, and a session that was ended
  without the hub can come back on the screens when the hub returns (§3).
- **Then the missing half:** importing PowerPoint, with its videos, and editing without the hub (§4, steps 4 and 5).
- **Every step has browser tests that switch the hub off**, and one long test plays the whole weekend (§5).
- **After step 6 a retreat can be run**, with PowerPoint itself as the way out for a deck ordo cannot draw.

## 2. The journeys

| #   | Journey                                                                              | Works when                                                              | Step |
| --- | ------------------------------------------------------------------------------------ | ----------------------------------------------------------------------- | ---- |
| J1  | **Pack.** One check before leaving covers every session                              | It says what is missing by session, and goes stale when something changes | 3    |
| J2  | **Start cold.** Friday 6:30 PM, switched on without internet, on screen by 7:00      | Under 10 minutes, no sign-in                                            | 2    |
| J3  | **Rehearse, then run.** The band changes the order and a word, ends, goes live again | Everything changed in rehearsal is there                                | 1    |
| J4  | **A speaker's PowerPoint** arrives by USB 45 minutes before the session              | On screen, its problems named by slide, within 10 minutes               | 4, 5 |
| J5  | **The set changes.** A song is added, or its words are typed in                      | It can go live at once                                                  | 5    |
| J6  | **The laptop dies.** A spare takes over                                              | Lyrics are back within 3 minutes, at most one session's changes lost    | 6    |
| J7  | **Late slides**, or a rewritten talk, while worship runs                             | They join the running service and the lyrics never flicker              | 7    |
| J8  | **"Let's sing that other one."** A song or verse that is not in the playlist         | On screen within 20 seconds                                             | 8    |
| J9  | **The internet drops** in the middle of a session                                    | The same slide stays, control returns within 10 seconds                 | 2    |
| J10 | **It comes and goes** all day                                                        | The screens never change by themselves                                  | 1, 2 |
| J11 | **It returns on Monday** in the middle of the last session                           | Nothing changes until End service, and what ended on Sunday stays ended | 1    |
| J12 | **Back home.** Everything goes to the hub                                            | Nothing twice, nothing lost, clashes shown                              | 5, 9 |
| J13 | **The band follows on an iPad**                                                      | It keeps up, or says that it does not                                   | 12   |

## 3. What is wrong today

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

## 4. The steps

Sizes are relative. Each step is one pull request unless it says otherwise, and ends with its tests green in CI.

### Step 0. Test tools: a laptop that can be switched off (small)

`e2e/venue.ts`, used by every step after it:

| Helper                   | What it does                                                                                                                                     |
| ------------------------ | ------------------------------------------------------------------------------------------------------------------------------------------------ |
| `laptop(profileDir)`     | Chromium with a profile on disk (`launchPersistentContext`), and no name but `*.localhost` resolving, so anything that needs the internet fails   |
| `laptop.powerOff()`      | Kills the browser process, without closing pages first. `laptop(profileDir)` again is the cold start                                              |
| `internet.cut()`         | The hub is refused at once (`TcpProxy` in front of `HubProcess`; the hub goes on running, as it does at church)                                   |
| `internet.stall()`       | Connected, but nothing arrives (`TcpProxy.freeze`)                                                                                                |
| `internet.flap(n, ms)`   | Back for `ms`, gone again, `n` times                                                                                                              |
| `watchScreen(out)`       | Records every slide the output window shows, with its time, from inside the window. The test then compares the list; it does not poll             |
| `church(api)`            | A second computer that edits songs and goes live in another room while the laptop is away                                                         |

The existing specs kill the hub instead. That is another case: a hub that restarts, not one that kept running and still has the service. F3 needs the second.

_Done when_ a baseline spec passes on today's code: go live, cut, GO, restore, hand back, with exactly the expected slides in `watchScreen`.

### Step 1. Fixes stay, and what ended stays ended (medium, two pull requests)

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

| Test   | Level         | What it proves                                                                                                                                             |
| ------ | ------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------- |
| T1.1   | domain        | A second fix of a line is saved when the library has the first one; somebody else's words still win                                                        |
| T1.2   | domain        | For any order of fixes, services and saves, the newest words here or somebody else's words are kept, never older ones of ours (property test, `fast-check`) |
| T1.3   | operator      | `liveCore`: F3's four steps end in idle. The same with a restart between steps 3 and 4                                                                      |
| T1.4   | hub           | `endTaken`: ends its service; leaves another one, a used one and an unknown id alone; asked twice, does nothing more                                       |
| T1.5   | **e2e**       | Cut; go live here; fix a word, skip a song, hide a slide; End; **power off**; cold start; go live: all three are there                                     |
| T1.6   | **e2e**       | Fix a line on the hub, cut, fix it again, End, restore: the hub has the newest words, and one version for the change                                      |
| T1.7   | **e2e**       | `church` changes that line meanwhile: theirs stays, and Booth shows ours as left out                                                                       |
| T1.8   | **e2e**       | **The Monday fault:** live on the hub, GO, cut, End here, run another service, End, restore: the screens stay empty, and the hub's service ends           |
| T1.9   | **e2e**       | As T1.8, but restored in the middle of the second service: `watchScreen` has no slide that was not asked for                                              |
| T1.10  | **e2e**       | As T1.8, but `church` has gone live with something else in that room: it is left running                                                                   |

_Done when_ T1.5 and T1.8 fail on the code before this step and pass after it.

### Step 2. The real laptop, and the drop in the middle (small in code, an afternoon by hand)

| Test | Level   | What it proves                                                                                                                          |
| ---- | ------- | --------------------------------------------------------------------------------------------------------------------------------------- |
| T2.1 | **e2e** | Cold start with the hub cut: page, library, fonts, pictures, output window and first slide, all from disk                              |
| T2.2 | **e2e** | The same without "Keep me signed in": Booth says before leaving that this computer will not be able to run without the hub (F4)         |
| T2.3 | **e2e** | Power off in the middle of a song, then a cold start: the same slide                                                                    |
| T2.4 | **e2e** | `cut` and `stall` in the middle of a session: the slide stays, and a GO works within the 5 s grace, or 12 s for a stall                |
| T2.5 | **e2e** | Ten flaps in a service that began on the hub, and ten in one that began here: every slide once, in order                                |
| T2.6 | **e2e** | The sign-in has expired when the hub returns: the service goes on, and the sign-in is asked for after End service                      |
| T2.7 | unit    | A service left running for more than 8 hours: what a restart then does, and what it says                                               |

By hand, because no test browser shows it, on the laptop that goes along: **§6**.

_Done when_ the tests pass and §6 has been done once, with its results written into this document.

### Step 3. "Get ready to run without the hub" (medium)

- One button for the room: it downloads what every upcoming playlist needs, one after the other, and goes on after an interruption.
- One list by session: ready, what is missing, or changed since. It also checks "Keep me signed in", free space, and that the browser may not throw the copy away
  (`navigator.storage.persist`).
- While the hub is there, it runs again by itself after End service. Its line reads "Ready without the hub until Session 5".

| Test | Level   | What it proves                                                                                                                 |
| ---- | ------- | ------------------------------------------------------------------------------------------------------------------------------ |
| T3.1 | **e2e** | Three playlists, one button, cut, power off, cold start: each of them goes live with its pictures                              |
| T3.2 | **e2e** | Cut in the middle of the download: it says which session is not ready, and goes on by itself when restored                     |
| T3.3 | **e2e** | `church` adds a picture to a song afterwards: "ready" becomes "changed", and names the session                                 |
| T3.4 | unit    | Shared files count once; too little space is said before the download starts                                                   |

### Step 4. Videos in PowerPoint, without the hub (medium)

In the demo's no-server mode, which already imports PowerPoint in the browser. It does not wait for step 5.

- `assemblePptxScene` (`packages/importers/src/pptx-client.ts`) drops every clip today. It keeps them when the caller says it can store them, and returns each with
  its part, its use (in place, background, sound) and its trim.
- Which clips are used, their names, limits and warnings come out of `apps/hub/src/pptx/clips.ts` into the importers package. **The hub and the browser then
  use one implementation.**
- A clip is read from the file as a stream into the file store and never held whole in memory.
- Each clip is tried in this browser: it plays, or its slide is named. A trimmed clip shows its still picture for now, with a warning.
- Not in it: loudness (left out on purpose), conversion and trims (step 10).

| Test | Level   | What it proves                                                                                                                    |
| ---- | ------- | --------------------------------------------------------------------------------------------------------------------------------- |
| T4.1 | unit    | Hub and browser plan the same clips for every deck in `e2e/pptxdecks.ts` and the corpus                                           |
| T4.2 | unit    | A 500 MB deck, made as it is read: memory stays under a set limit                                                                 |
| T4.3 | **e2e** | The deck of `pptx-media.spec.ts` in the demo: plays in its box, loops, waits for its click, sound on, on WebGPU and Canvas 2D      |
| T4.4 | **e2e** | A deck with a WMV, a linked and a trimmed clip: three slides named before Go live, their still pictures shown                     |

### Step 5. Import and edit without the hub (large, three pull requests)

**5a. A list of waiting changes.** The store of step 1 learns "new" and "changed" for decks, songs, playlists and media, each with an id of its own. `withWaiting` already
puts them on top. Booth's Save goes there when the hub is away; the drafts and the merge of today are used, not replaced.

**5b. Import.** "Import PowerPoint" works without the hub: the worker's parse, step 4's clips, pictures and the original file in this computer's store, the problems by slide.
Typing in a song or pasting its words works the same way.

**5c. Sending home, the basic part.** In order: files, media, decks and songs, playlists, live fixes. Each has its id, so sending twice makes one. It waits while a service
runs. Nothing is removed here before the hub has confirmed it.

- **The deck keeps its ids and its edits.** The hub gets the deck as it was run, together with the original file. It must not import the original as a new deck: the
  playlist, the hidden slides and the live fixes all name the slides of the first. Its own tools (LibreOffice, ffmpeg) then improve only slides nobody has edited.

| Test | Level   | What it proves                                                                                                                                                 |
| ---- | ------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| T5.1 | **e2e** | **Saturday morning:** cold, cut; import a deck with a video, a missing font and a picture ordo cannot draw; read the three problems; into the playlist; go live |
| T5.2 | **e2e** | The same after a power off between import and Go live                                                                                                          |
| T5.3 | **e2e** | A song typed in, one changed, one moved: all in the next service                                                                                               |
| T5.4 | **e2e** | An upload that is cut at 60 %: the import is made here from the same file, and the hub has one deck at the end                                                 |
| T5.5 | **e2e** | Restore: the hub has the deck, its video and its original, once, with the ids and the hidden slides it was run with. Cut and restore three times while it sends |
| T5.6 | **e2e** | Restore in the middle of a service: nothing is sent before End service                                                                                         |
| T5.7 | hub     | A repeated change does nothing; the hub's better drawing leaves an edited slide alone                                                                          |
| T5.8 | unit    | The disk is full: it is said, the import fails whole, and the running service goes on                                                                          |

_Done when_ T5.1 and T5.5 pass, and three real speaker decks have been through it.

### Step 6. A copy on a USB stick, and the spare laptop (medium)

- After End service: "Save this weekend to a file". The waiting changes with their files, or everything needed to run the rest.
- The spare opens it and has the same sessions. **Only one of the two may send home:** the file carries the change ids, so the hub takes each change once, whoever sends it.

| Test | Level   | What it proves                                                                                                             |
| ---- | ------- | -------------------------------------------------------------------------------------------------------------------------- |
| T6.1 | **e2e** | Two laptops: save, kill the first, open on the second (never online since it was packed), go live with Saturday's changes  |
| T6.2 | **e2e** | Both come home and both send: one of everything                                                                            |
| T6.3 | unit    | A file that is cut short, changed, or from a newer version is refused before anything is replaced                          |

### Step 7. Into the running service (medium)

"Add to this service" for a deck or song, and "Replace" for a new version of a deck. Shows in Decks already take a newer deck without a break (`updateShow`, `live-state/src/carry.ts`); this
gives a service the same, with the hub and without it. It is also design/39's "Update to latest".

| Test | Level   | What it proves                                                                                                                       |
| ---- | ------- | ------------------------------------------------------------------------------------------------------------------------------------ |
| T7.1 | **e2e** | Import during a song and add it: `watchScreen` has no change, and no GO takes longer than the suite's budget                         |
| T7.2 | **e2e** | Replace a deck that is on screen: the slide stays until the next GO, then the new one                                                |
| T7.3 | **e2e** | A replaced deck had a live fix: Booth says that the new file does not have it                                                        |
| T7.4 | **e2e** | The same three with the hub running the service                                                                                      |

### Step 8. Find it and show it (medium)

A search over songs and verses that puts the result on the screens over the current item, and goes back to it afterwards. The Bible text (WEB) is kept on this computer; it needs the hub today.

T8.1 **e2e**: in a service without the hub, find a song that is not in the playlist, two GOs, back to the slide from before. T8.2 **e2e**: the same with a verse.

### Step 9. Sending home, the rest (medium)

Changes on both sides are merged as two editors' are. What clashes is shown side by side, one at a time. A summary at the end says what went, what was left out, and that this computer can be cleared.

| Test | Level   | What it proves                                                                                                                       |
| ---- | ------- | ------------------------------------------------------------------------------------------------------------------------------------ |
| T9.1 | **e2e** | `church` changes another verse: both are kept, nothing is asked                                                                      |
| T9.2 | **e2e** | `church` changes the same line: both are shown, each choice does what it says                                                        |
| T9.3 | **e2e** | `church` has deleted the song: it is asked, not brought back silently                                                                |
| T9.4 | **e2e** | **Half a weekend:** Saturday's changes went to the hub, Sunday's did not. Only Sunday's are sent                                     |

### Steps 10 to 12

| Step | What                                                                                                       | Its test                                                                                                               |
| ---- | ---------------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------- |
| 10   | **Fonts and videos:** fonts in the PowerPoint or from USB; conversion (ADR 0016's converter) and trims     | A 4K and a trimmed clip play as in PowerPoint; a conversion waits while screens are live                               |
| 11   | **One live core:** loops, times and the end of a video are worked out in one package for hub and Booth     | The same recorded services through both give the same states. Runs in CI from then on                                   |
| 12   | **iPads:** the stage view follows Booth over the local network                                             | An iPad that slept through a talk is right within 10 s, or says that it is out of date                                  |

Step 11 can be done earlier, and should be if another difference between the two turns up.

## 5. The weekend as one test

`e2e/retreat-weekend.spec.ts`, marked `@nightly`, grows with the steps. Two runs share it: **never online**, and **online until Sunday**. It uses the screens and buttons a volunteer uses, and one profile from
Friday to Monday.

| When         | What happens                                                                              | It fails if                                                    | From |
| ------------ | ----------------------------------------------------------------------------------------- | -------------------------------------------------------------- | ---- |
| Friday 3:30  | Get ready; cut (first run only)                                                           | A session is not ready                                         | 3    |
| Friday 6:30  | Power on, launch the screen, countdown, welcome, End                                      | Anything asks for the hub                                      | 2    |
| Sat 9:15     | A speaker's deck by file, with a video that cannot play                                   | The slide is not named before Go live                          | 5    |
| Sat 9:30     | Rehearse: skip a verse, fix a word, End, go live                                          | One of them is missing                                         | 1    |
| Sat 10:20    | Five more slides during a song                                                            | The screen changes                                             | 7    |
| Sat noon     | End, save to a file                                                                       | The file does not open on the spare                            | 6    |
| Sat 7:40 PM  | The laptop is killed in a song                                                            | The slide is not the same after the cold start                 | 2    |
| Sun 10:25    | **Cut in the middle of Session 3** (second run), fix a line that was fixed on the hub     | A slide is missing, doubled or late                            | 1, 2 |
| Sun 10:30    | At church, English goes live in its room and somebody edits a shared song                 | Either side notices the other                                  | 1    |
| Sun noon     | End Session 3, power off                                                                  |                                                                | 1    |
| Sun 7:00 PM  | Session 4 with five short connections                                                     | A slide that nobody asked for                                  | 1    |
| Mon 10:40    | **Restored in the middle of Session 5**, with an expired sign-in                          | The screen changes, or a sign-in covers the page               | 1, 2 |
| Mon noon     | End, sign in, send home                                                                   | **Session 3 is live anywhere**; anything is doubled or missing | 5, 9 |

The last row compares by content: every song, deck, playlist, video and fix that the test made, against what the hub has, one to one.

## 6. By hand, on the laptop that goes along

| #   | Do this                                                                                          | Right when                                              |
| --- | ------------------------------------------------------------------------------------------------ | ------------------------------------------------------- |
| H1  | Get ready, shut down, take the network away, wait a night, switch on                             | On screen in under 10 minutes                           |
| H2  | Pull the projector's cable in a song and put it back                                             | Booth says which screen is gone; it is back in a minute |
| H3  | Close the lid for a minute, and for an hour                                                      | The same slide                                          |
| H4  | A 4:3 projector, and a 1080p one that says it is 4K                                              | Nothing is cut off                                      |
| H5  | A video with sound through the room's speakers                                                   | The sound comes from the right place                    |
| H6  | The speaker's clicker                                                                            | It moves the slide, whatever window was clicked last    |
| H7  | On battery through a whole session                                                               | No stutter                                              |
| H8  | Three real speaker decks, one with a video                                                       | The speaker accepts them                                |
| H9  | PowerPoint beside Booth: to it for the talk, and back                                            | Under 15 seconds, and the desktop does not show         |
| H10 | §5's second run in a room, with a volunteer who did not build it                                 | They finish without help                                |

## 7. Order, and where to stop

| Stop after | What a retreat can count on                                                                                                                      |
| ---------- | ------------------------------------------------------------------------------------------------------------------------------------------------ |
| Step 1     | What is prepared at church, with fixes that stay, and a safe Monday                                                                              |
| Step 3     | The same, checked before leaving                                                                                                                 |
| **Step 6** | **A whole retreat:** speakers' decks, new songs, a spare. Late slides wait for a break: End and go live again                                    |
| Step 9     | Everything in §2 but the iPads                                                                                                                   |

Steps 0 and 1 come first. After them, steps 2, 3 and 4 do not depend on each other. Step 5 needs 1 and 4; steps 6, 7 and 9 need 5.

**In CI:** each step's specs run with its pull request, in the area `live` or `import` (`tools/ci-select.mjs`), with ports of their own (`e2e/ports.ts`). T1.8 and T2.1 join the core set. §5 runs every night.

## 8. Open questions

| #   | Question                                                            | Proposed                                                       | If not                                                         |
| --- | ------------------------------------------------------------------- | -------------------------------------------------------------- | -------------------------------------------------------------- |
| Q1  | May Booth end the hub's copy of a service without asking?           | Yes, when it is the same one and nobody used it since          | It asks each time, on Monday, in front of people               |
| Q2  | A fix clashes with somebody else's words: whose win?                | Theirs, and ours is shown with one click to take it            | The newest wins, and somebody's work goes without a word       |
| Q3  | Does the hub draw a retreat's decks again with its own tools?       | Yes, but only slides nobody has edited                         | They stay as the laptop drew them                              |
| Q4  | How long does the laptop keep what it has sent?                     | Two weeks after the hub confirmed it                           | A mistake found on Wednesday has no copy                       |
| Q5  | Is the spare a second laptop?                                       | Yes, packed the same way                                       | Step 6 is only a safety copy, and can come later               |

## 9. Not known yet

- Whether a laptop that was really off for a night opens Booth without the internet (H1). `local-golive.spec.ts` covers a hub that is gone, but in a browser that never closed.
- What real speakers' videos look like. Of 295 decks in the repository five have a video, all of them small samples.
- Whether the hub can always tell an operator's action from a loop that moved on by itself (step 1b). If not, the question is asked more often.
- How long an import takes on that laptop, and whether it disturbs a running video (T7.1 measures it in CI, H8 there).
- How much space a weekend of videos needs, and what the browser allows.
- Whether two windows of Booth on one computer can both write the list of waiting changes. The core worker is meant to be its only writer; that has to be checked first.
