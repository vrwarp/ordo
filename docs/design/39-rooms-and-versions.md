# Design 39: Several services and many people at once (plan)

Status: **step 0 is built** (0.35.0; the owner, 2026-12-27: "It should start on the safety fixes"). The rest is a **plan**,
revised on 2026-12-28 after talking it through with the owner: pinned versions in place of the lock, practice as a thing of its own, and rooms. Written
2026-12-27 from the code at 0.34.0, which is what "today" means in §2 to §7 unless it says otherwise. §10 has what is decided and what is open.

How each claim about today was checked: **[ran]** two operator sessions against a real test hub, over its HTTP and WebSocket
API (not through the browser UI); **[read]** from the code. Nothing here was tried on a booth computer or the NAS.

## 1. In short

- **Editing is ready for many people. Running a service is not.** Slide locks, merging, drafts, teams and private decks all
  exist. But a hub has exactly one live service, one set of screens and one set of booth settings.
- **Two booths on one hub collide today.** The second cannot go live while the first is, and what it presses acts on the
  first one's service: Next, Clear, Launch, mute, End service.
- **Pinned versions replace the lock.** A running service uses the versions it started with, and those cannot disappear while it needs
  them. Everybody else goes on editing. The lock (ADR 0007) goes.
- **Practice is not a service.** A band changes words and order and wants to see it at once. Practice runs a playlist on its own computer, follows
  the newest version of everything and locks nothing.
- **A room is a set-up with its own live service:** its screens, its sound, its lighting. "9:00", "11:00", "Chapel" and "Retreat" can
  each be one, also when they never run at the same time. Monitors, MIDI ports and the preview speakers belong to a _computer_.
- **History has holes where many people share things:** media, and "what did we actually run". Pins fill the second.

The order: guard rails (built), pinned versions, practice, rooms, then history (§9). ordo does not carry every Sunday yet, so what is
expensive to change later is cheapest now.

## 2. Who does what at the same time

Weighed by how often it happens, how bad it is when it fails, and how far today is from it.

### Must work

| #   | Journey                                                                                    | Today                                                                                                                          |
| --- | ------------------------------------------------------------------------------------------ | ------------------------------------------------------------------------------------------------------------------------------ |
| J1  | **Sanctuary and Chapel run different services at once**                                    | **Impossible.** One live state for the hub                                                                                     |
| J2  | **Nobody in one room can disturb another**: stop it, advance it, take its screens, mute it | **Broken in all four ways** (§3)                                                                                               |
| J3  | **Someone improves a song or deck for next week while a service with it runs**             | **Refused** (423) until End service, for everyone, also from home                                                              |
| J4  | **The 11:00 team prepares while the 9:00 runs**, with many of the same songs               | Partly. Their playlist can be edited; shared songs are locked and imports refused                                              |
| J5  | **The booth computer dies and a spare takes over the same room**                           | Partly. The service carries on, but the spare inherits the other's monitors and MIDI ports, and its own Launch overwrites them |
| J6  | **Two people edit one deck**                                                               | Works: slide locks, merge, both versions kept                                                                                  |
| J7  | **Someone breaks something on Saturday night and it has to be undone on Sunday morning**   | Works for decks, songs, themes and playlists. Not for looks, screens, audio, MIDI, media or anything deleted without accounts  |

J5 is why the unit is a room and not a browser. Were a service tied to one browser, a spare could not take it over.

What this church does, from the owner (2026-12-28). It adds two journeys that must work and says how often J1 happens:

| #   | Journey                                                                                                 | Today                                                                                                          |
| --- | ------------------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------- |
| J16 | **A band practises in another space, on its own computer, while a service runs.** Often with its songs  | **No.** Practice would have to go live, which one hub allows once. The songs of the running service are locked |
| J17 | **A retreat runs its own services, a few times a year**, on another computer, maybe with poor internet  | Only with a hub of its own                                                                                     |
| J18 | **Services with their own computer accounts** each keep their own set-up, also when they do not overlap | No. One set of screens, looks and volume for all of them                                                       |
| J19 | Later: iPads follow a practice, a retreat or a service. Today it is one person at one computer          | Stage and phones follow the one service                                                                        |

### Should work

| #   | Journey                                                             | Today                                                                                                                                                                                   |
| --- | ------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| J8  | See or rerun exactly what was shown on a past Sunday                | No. A playlist version names decks, not their versions                                                                                                                                  |
| J9  | Import a PowerPoint at home while church is on                      | Refused while anything is live (PowerPoint and ProPresenter files)                                                                                                                      |
| J10 | One deck or song is live in two rooms, and both fix a typo          | Cannot happen yet. Rooms alone would make it lose a fix (§6)                                                                                                                            |
| J11 | Someone deletes a deck or clip that another person's playlist needs | Media in use is refused until confirmed. A deck: with accounts the page names the playlists and it is in the trash for 30 days; without accounts neither, and all its versions are gone |
| J12 | Two people change settings                                          | The last save wins, silently                                                                                                                                                            |
| J13 | Two people prepare one playlist                                     | Works: merged item by item, and says when something had to give                                                                                                                         |
| J14 | Several people present their own decks from Decks                   | Works: a show is local and touches nothing ([ADR 0021](../adr/0021-shows-on-the-presenting-pc.md))                                                                                      |
| J15 | A leader at home sees what each room is doing                       | One "Live now" line, for the one service                                                                                                                                                |

### Later, or not at all

- **Later:** a second operator in a room with a part of the job (sound, lights); two rooms joining for one service; one room
  following another. An overflow TV needs none of this: it is a screen of the main room.
- **Not:** a saved deck changing the screens of a running service (owner, 2026-12-27; practice is where that happens); letter-by-letter editing together; several churches on one hub.

## 3. What happens with two booths today

Booth A is live with playlist A. Booth B is another computer on the same hub.

| B does this                                  | What happens                                                                                                                          | Checked    |
| -------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------- | ---------- |
| Opens Live                                   | Sees A's service; B's own playlist is deselected (`controller.ts`, `afterState`)                                                      | read       |
| Presses Next                                 | **A's service moves on**                                                                                                              | ran        |
| Presses Go live for playlist B               | The page disables the button. **The hub itself accepts it and replaces A's service**, also on A's screens                             | ran        |
| Presses Go live in the same moment as A      | Both are told it worked; the later one wins                                                                                           | ran        |
| Launches screens                             | **A's windows are told to close** (`superseded`), and B's monitor positions are saved over A's                                        | ran / read |
| Mutes                                        | **A is muted**: the volume is one setting for the church                                                                              | ran        |
| Picks speakers after A did, from an old copy | A's choice is gone, without a message                                                                                                 | ran        |
| Turns MIDI on                                | It turns on at A too. Every operator computer then sends every cue its ports match, so a shared lighting network gets it twice        | read       |
| Edits a look                                 | A's screens change at once                                                                                                            | read       |
| Ends the service                             | **A's service ends**, screens clear. The question it asks does not say whose service it is                                            | ran / read |
| The hub goes away                            | A and B both become the authority for the same service, each for its own windows. When it returns, the one with more key presses wins | read       |

After B replaces A's service, A's decks are also unlocked while A still believes it is running.

**Until rooms exist, use one hub for each room that runs at the same time.** They then share no library.

## 4. The model: church, room, computer, person

| Level        | What it is                                                   | Examples                                                |
| ------------ | ------------------------------------------------------------ | ------------------------------------------------------- |
| **Church**   | What everybody shares                                        | Library, playlists, looks, themes, media, people        |
| **Room**     | A set-up with its own service. At most one service at a time | Chapel, 9:00, 11:00, Retreat: screens, speakers, volume |
| **Computer** | One browser in one computer account, set to a room           | Monitors, MIDI ports, Stream Deck, preview speakers     |
| **Person**   | Whoever is signed in                                         | Name, access, drafts                                    |

- **A church with one room never sees the word.** The upgrade makes one room out of what is there. The room picker
  and names appear with the second.
- **A room need not be a place.** Services that share a building but have their own computer accounts can be a room each: to ordo each account is
  a computer of its own already. Whoever switches accounts switches rooms with it.
- **Rooms that share equipment** are marked so. Going live in one while another is still live then asks: "9:00 is still live. End it?" It is a
  reminder and refuses nothing. Left alone, a forgotten service could go on playing sound or sending lighting cues from a loop.
- **A computer is told its room once** and remembers it. A booth computer (`booth_computers`, design/34 §5) keeps it on the hub.
  Without accounts it is in the browser, and is asked again when the browser's data is cleared.
- **A screen belongs to a room**, so its link says which service it shows, whatever computer opened it.
- **A playlist may be live in two rooms.** With pins each has its own copy, and what is changed live is merged back (step 0). So 9:00 left
  running does not stop 11:00 from using the same playlist.
- **A room is not a permission.** Whoever may run services may run any room, after choosing it on purpose. This guards
  against accidents. The hub checks by room from the start, so a rule per room can come later without changing the model.

**Who runs a service** is chosen at Go live. The room only remembers the usual choice:

|                                           | **Shared**                            | **This computer only**                                  |
| ----------------------------------------- | ------------------------------------- | ------------------------------------------------------- |
| Who holds the current slide               | The hub                               | The computer. The hub gets a copy when it can           |
| A spare takes over, a second person helps | Yes                                   | No. A spare starts the playlist again                   |
| The internet goes away                    | The computer takes over, as today     | Nothing changes                                         |
| iPads follow (later)                      | Yes                                   | Yes, while there is a connection                        |
| iPads change slides (later)               | Can be added, with permission by room | No: a late press would move the slide at the wrong time |
| Usual for                                 | Services at church                    | Retreats                                                |

"This computer only" is what the operator's PC does today when the hub is away (design/17), chosen on purpose and without the hand-back in the middle.
Only one of the two is ever in charge of a service.

## 5. Settings: what is shared and what is not

"Now" is where it lives today. All rows marked "church" are one value for every booth, saved whole, with no check for a
newer version (`PUT /settings/:key`; `Library.putSetting`).

| Setting                                                       | Now      | Should be                               | Why                                                                  |
| ------------------------------------------------------------- | -------- | --------------------------------------- | -------------------------------------------------------------------- |
| Looks                                                         | church   | **church**                              | One style, reused. Which look a screen has is the screen's           |
| Themes, default theme, lines per slide, title slide           | church   | **church**                              | They shape the library                                               |
| Church name, time zone, clock, CCLI number                    | church   | **church**                              |                                                                      |
| Logo                                                          | church   | **church**, a room may have its own     | A youth room often has one. Later                                    |
| Stage message presets                                         | church   | **church**                              | Harmless to share                                                    |
| Keyboard map                                                  | church   | **church**                              | Volunteers move between rooms; the same key must do the same thing   |
| Phones used in services                                       | church   | **church**                              |                                                                      |
| Generated backgrounds: offered / moving                       | church   | **church** / **room**                   | "Moving" is the emergency brake for one slow computer                |
| Screens: name, look, on or off, which one plays sound, link   | church   | **room**                                | Chapel's Launch must not open Sanctuary's screens                    |
| Volume and mute                                               | church   | **room**                                | The worst collision there is                                         |
| Main speakers, channels of each stereo pair                   | church   | **room**                                | Different mixers. The _names_ of pairs stay shared (below)           |
| Lighting presets: the MIDI they send                          | church   | **room**                                | Different desks. The _names_ stay shared (below)                     |
| Monitor each screen opens on                                  | church   | **computer**                            | Launch rewrites it by itself; two computers undo each other for ever |
| MIDI on or off, default MIDI port, pedal and controller map   | church   | **computer**                            | Hardware                                                             |
| Preview speakers                                              | church   | **computer**                            | Its own hint says "on this computer"                                 |
| Stream Deck pages                                             | church   | **church**, a computer may have its own | Decks have 6 to 32 keys                                              |
| Making videos smaller before upload                           | church   | **church**                              | Later per computer, if one is too slow                               |
| Name, PIN on or off, lock after a time (booth computer)       | computer | **computer**                            | Right already                                                        |
| Chosen playlist, thumbnail size, click to go, panes, spelling | browser  | **browser**                             | Right already (`localStorage`)                                       |

What concerns style and the library is right already, and so is what the browser keeps. What is wrong is **screens, sound and hardware**.

**One name, a value for each room.** Songs and playlists point at a stereo pair (`pairId`) and a lighting preset (`presetId`). If
those moved into the room whole, a song made for Sanctuary would point at nothing in Chapel. So the id and the name stay the church's, and
each room fills in the channels or the MIDI. A preset that a room has not filled in does nothing there, and says so in the
readiness check. A trigger with MIDI typed straight into a slide or playlist item has no name to look up; it is sent as it
is, and the editor suggests a preset once there are two rooms.

**A look edited during a service** reaches the screens at once today: a screen takes the look from the settings before the one in the service's
copy (`link-core.ts`). With rooms that would be every live room. A running service keeps the looks it started with (§6), and saving one
offers "Show it now in Sanctuary".

**Output addresses.** There are six (`out1` to `out6`), unique in the church. They only keep windows in one Chrome apart, so
"unique" becomes "unique in a room" and each room gets six.

## 6. Pinned versions instead of a lock

**The rule: a running service uses the versions it started with, and those cannot disappear while it needs them.** Nobody is refused an
edit because something is live.

Today the lock (423) covers every deck and song of the live playlist, and the playlist, for everybody. ADR 0007 gives two reasons: the
service has a complete set of files, and "arming never finds a changed slide". The service's own copy gives the second by itself. The first
needs a pin.

| What a running service needs      | Today                                                                                      | With pins                                              |
| --------------------------------- | ------------------------------------------------------------------------------------------ | ------------------------------------------------------ |
| Words and layout                  | In its own copy                                                                            | The same, and the version of each deck is written down |
| Name, trim, loop, volume of clips | In its own copy                                                                            | The same                                               |
| Files: video, pictures, fonts     | Named by the copy, not in it. The lock stops a delete or a trim, which let the old file go | **Pinned:** kept until no pin names them               |
| Ready-made pictures of slides     | Named by the copy                                                                          | Pinned like files                                      |
| Looks                             | In its own copy, but screens prefer the current settings                                   | Screens use the copy's                                 |

- **A pin is made at Go live**, never while planning: until then a playlist means the newest version of everything.
- **Editing** goes to the library. The editor says: "9:00 is showing an earlier version. Your changes are for next time." with a link to the live
  text fix of [ADR 0015](../adr/0015-closed-manifest-live-adjustments.md) for whoever runs that service.
- **Deleting** works as well. The thing leaves the library, and its files and pinned versions stay until nothing pins them.
- **Imports** wait their turn instead of being refused (J9). Heavy jobs can already be held during a service (`jobs.ts`, `pacing`).
- **Cleaning up** skips what is pinned: the pruning of old versions (decks, playlists, themes, settings) and the collection of files.
- **A forgotten service** costs disk space and stops nobody.
- **Words fixed live** are merged into the newest version at the end, by the hub, comparing three versions. Step 0 built this; it is what made the lock removable.

**A pin outlives the service** as its record (§7), so a past Sunday can be opened as it was. The cost is disk space, nearly all of it video that would
otherwise have gone.

**Videos in old versions** are the part that is not solved by keeping files. A trim changes the clip everywhere, also in an old version of a deck
that uses it. A running service is safe, as it has its own copy of the trim. A record is not, until it keeps the clip's details too
or clips have versions (step 4).

## 6b. Practice

"Practise this playlist" runs a playlist on this computer's own screens. It is not live.

|                                  | A service                                | Practice                                                         |
| -------------------------------- | ---------------------------------------- | ---------------------------------------------------------------- |
| Songs, decks and playlist        | As they were at Go live                  | The newest, taken in as they are saved, whoever saves them       |
| The slide that is up             | Stays                                    | Stays until somebody goes to a slide; everything after it is new |
| Words, order, skips changed here | In the service's copy, merged at the end | Saved to the song and the playlist at once                       |
| Locks or pins                    | Pins                                     | None                                                             |
| Which playlist                   | Today's                                  | Often next Sunday's                                              |
| Who runs it                      | §4                                       | Always this computer                                             |

Much of it exists. A show from Decks ([ADR 0021](../adr/0021-shows-on-the-presenting-pc.md)) runs on its own computer, touches nothing on the hub, and
takes a newer deck in the middle (`updateShow`, `carry.ts`). Going live without the hub resolves a whole playlist on the computer (`resolveLocal`). New: a
playlist instead of one deck, newer versions without pressing Update, Booth running it while the hub has a service of its own, and
the volume, screens and MIDI of that computer kept apart from the service's.

If the sanctuary is live with one of the songs, the band can change it: the pin keeps the sanctuary's version. **That is why pins come before practice.**

## 7. What is versioned, what can be, what should be

| Thing                                   | Now                                     | Can it be?              | Should it be?                                                                                           |
| --------------------------------------- | --------------------------------------- | ----------------------- | ------------------------------------------------------------------------------------------------------- |
| Decks and songs                         | **Yes.** Newest 50 and the last 30 days | –                       | Yes. Versions that were run in a service should be kept longer                                          |
| Playlists                               | **Yes.** The same, at most 200          | –                       | Yes                                                                                                     |
| Themes                                  | **Yes.** Newest 50 and the last 30 days | –                       | Yes                                                                                                     |
| **Looks, screens, sound, lights, keys** | **Yes, since step 0.** Newest 100       | –                       | Yes. Without screen links in it, as those are keys                                                      |
| **A service that was run**              | No. Its copy is thrown away later       | Yes, by naming versions | **Yes** (below)                                                                                         |
| **Media: name, loop, volume, trim**     | No                                      | Yes                     | **Yes.** A trim changes every deck and playlist that uses the clip, old versions too                    |
| **Deleted playlists, media and themes** | Gone at once                            | A trash, as decks have  | **Yes**, for playlists and media.                                                                       |
| Decks deleted without accounts          | Gone at once, versions too **[ran]**    | Yes                     | Yes: the same trash                                                                                     |
| Files (pictures, video, fonts)          | Never change: named by content          | No need                 | No. What matters is **keeping** them while a kept version names them                                    |
| Font matches                            | No                                      | Yes                     | No. Rare, and easy to set again                                                                         |
| Folders, shares, team membership        | Access log only                         | Yes                     | No. The log and Undo answer "who did this". Putting an old access list back could reopen a private deck |
| Comments, drafts                        | No                                      | Yes                     | No. They are conversation and work in progress                                                          |
| The live state itself                   | Journal of the last 5,000 steps         | –                       | No, it is for recovery                                                                                  |
| PINs, keys, sessions, links             | No                                      | Must not be             | **Never.** Restoring one would let somebody back in                                                     |
| Monitors, MIDI ports, speakers          | No                                      | Pointless               | No. An old version describes hardware that may be gone                                                  |
| Pictures of slides, caches, jobs        | No                                      | Pointless               | No. Made again from the rest                                                                            |

The rule: **version what people make and share. Log who may do what. Never version secrets or hardware.**

**Two holes in what is versioned already [read]:**

- **An old version can lose its media.** Deleting a clip checks today's decks, drafts and playlists, not older versions. With a trash,
  the item stays restorable for 30 days, and one that a service record names stays as long as the record.
- **History cannot tell booths apart.** A save by PIN says "Booth computer" at most, or without accounts a role and an IP address. It should
  say which one: "Chapel booth".

**A service record** is the pin, kept after the service. It is written at Go live and closed at End service: room, playlist and its version, the version of each deck and
theme, the looks, who started and ended it, and when. It names versions and copies nothing but the details of its
clips, so it is small. What it names is not cleaned up while it exists (a year, §10). With it come "Open last Sunday's service", "Make a new playlist from it with the
decks as they were", and later the song list for CCLI.

## 8. How rooms are built

- **Live state.** `LiveService` is already one self-contained object with its state, queue and journal. The hub gets one per room. In `live.db` the
  journal, snapshots and saved copies get a room (the snapshot table allows one row today, `CHECK (id = 1)`).
- **Who gets what.** Each socket has a room: an output from its link, an operator from its hello. Live state, deltas, health, the picture
  of the program and previews go to that room only (`ws.ts` sends them to everyone now). Every live route and `/actions` name a room; without one they
  mean the first room, so existing Stream Deck and HTTP set-ups keep working.
- **Pins and "is it live".** The library process hears one `locks` message for the hub. With pins it says what is needed instead of what is refused. It becomes one per
  room, and "held" is the sum of them.
- **This computer only** (§4). The computer sends the hub its state under the room's name, for "Live now" and later for iPads. The hub shows it and
  never acts on it.
- **Hub loss** (design/17). Each room's computer carries its own service and hands back that room only. New rule: **only the
  computer that has the room's screens takes over.** A second one in the room shows "The hub is away" and waits, which ends the double authority of §3.
- **Housekeeping.** Cleaning up files, emptying the trash and other background work runs only while _nothing_ is live. With several rooms, or one somebody forgot to
  end, that may be never. A room live for more than 12 hours asks if it should end, and housekeeping learns to
  leave live files alone instead of waiting.
- **Upgrade.** Every window already has to run the hub's version, so old and new pages never mix. Once a second room exists the database is marked, as with
  team decks (`PLACES_FORMAT`), so an older build refuses it instead of merging two rooms.

**The technical risk: one room's Go live delaying another room's slide.** Applying a Go live holds the live process's only thread. Measured in this
container with `bench:live`, 5 runs each:

| Size of the service | Median | Worst  |
| ------------------- | ------ | ------ |
| 2 MiB               | 13 ms  | 17 ms  |
| 8 MiB               | 35 ms  | 53 ms  |
| 20 MiB              | 81 ms  | 141 ms |

A GO is sent 33 ms ahead by default, so a large service going live in Chapel can make a slide in Sanctuary late by a frame or a few,
if both happen in that instant. A NAS is likely slower. Today it only delays the service being replaced. Practice does not go through the hub and cannot cause it. Two ways out,
both being tried since 2026-12-28, apart from this plan:

- **A. A thinner hub.** Reading the whole service into memory is what takes the time (`applyPrepared`). The hub needs the running order and the current
  slide, and could leave each deck unread until something asks for it. It removes the cause.
- **B. A process for each room**, behind one front door. A crash in one room then leaves the other alone. It costs memory for every room and a
  part that every live message depends on. Built switched off; the owner decides after measuring.

With B, A is no longer needed for this, only for memory. Either way `LiveService` stays free of shared state.

## 9. The plan

Each step is useful by itself and can be released alone.

### Step 0: guard rails (small)

For every church, also with one room. No new ideas in the UI.

Built, with these details:

1. **Go live.** The hub refuses another playlist while one is live: "“Sunday” is live. End that service first." A request that names the
   running playlist (`goLive.replaces`) takes its place, as before. It is checked when the Go live is applied, so of two pressed
   in one moment one is refused.
2. **End service** names the service, and says when and by whom it was started when that was not this computer. **Launch** asks before it
   opens a screen that is open elsewhere. "Relaunch screens" does not ask: it is what somebody presses when a screen is broken.
3. **Settings** are saved as a change (`PATCH /settings/:key` with the document before and after) and the hub puts the change into what it
   holds (`mergeById`), field by field and screen by screen. There is no 409 and no second round. Where two people changed the same field, the last
   one wins and the history has the other. The pages already followed changes made elsewhere while a draft was open, so what
   this closes is the moment between two saves.
4. **Settings history** (`settings_revisions`, the newest 100 of each document) with Restore, on each settings page. Left out, and left alone by
   Restore: screen links, the monitor of each screen, sound devices, the volume, the MIDI switch and default port. Stream Deck, MIDI
   and stage messages are one document, so they have one history. Phones and generated backgrounds are single switches; no page shows their history.
5. **Live changes are saved by the hub** (`liveaside.ts`, `livefixes.ts`), at End service or when another playlist takes the place. They are compared
   with the version that went live: what somebody else changed since stays, and the log says what was left out. While the library is away they wait in the live process's
   database. A service that ended without the hub keeps them on its computer until the hub is back.

**What step 0 does not do.** A second operator's Next, mute and look edits still act on the one service without a question. That is what one service means, and
it takes rooms (step 3) to change it. A window from before 0.35.0 reloads when it meets the new hub.

_Done:_ each guard has a test with two operator sessions (`apps/hub/test/guard-rails.test.ts`), and two people saving different settings both keep theirs.

### Step 1: pinned versions (medium)

1. A pin at Go live: the versions of the playlist, decks, themes and looks, the files, and the clips' details. Released at End service, or kept as a record.
2. Pruning and collection skip what is pinned, on the hub with one process and with two.
3. The lock goes: saves, trims and deletes are accepted, and the pages say which version a service is showing.
4. Screens use the looks the service started with, with "Show it now".
5. Imports wait instead of being refused.
6. An ADR in place of ADR 0007's lock.

_Done when_ a song and a look are edited, a clip trimmed and another deleted while they are in a running service; no screen changes, also after a screen, the
hub and the booth computer were restarted; a live fix and the edit both survive End service; and everything unpinned is cleaned up afterwards.

### Step 2: practice (medium)

1. What belongs to a computer is kept by it (§5): monitors, MIDI, preview speakers, and the volume of a practice.
2. "Practise this playlist" in Booth (§6b), with changes taken in as they are saved.
3. It says "Practice" where Live says "On air", so nobody takes one for the other.

_Done when_, with the sanctuary live on one of the same songs, a band changes words and order at practice and sees it at once, the sanctuary sees nothing of it, and
the playlist for Sunday has it.

### Step 3: rooms (large)

1. Rooms, the upgrade to one room, and a room for every screen, live state, journal and socket (§8).
2. Looks for each screen, volume, speakers and channels for each room. Names of pairs and presets shared.
3. Choosing a computer's room; the room's name on Live, on Launch and in End service, from two rooms on.
4. "Live now" lists every room (J15). Rooms that share equipment remind of each other.
5. Shared or This computer only (§4), and hand-back by room.

_Done when_, in an end-to-end test, two browsers run two services with one song in common for ten minutes, through Next, mute, Launch, a look edit and a hub restart, and
neither sees anything of the other; a spare computer takes over one of them with its own monitors; a service on This computer only runs through an hour without
internet and its fixes arrive afterwards; and a church with one room sees no difference.

### Step 4: history that answers questions (medium)

"Open last Sunday's service" from its record (J8), a trash for playlists and media and on hubs without accounts (J11), versions of media settings, and the booth's name in history.

_Done when_ a service from two months ago can be opened as it was, although its songs were edited and one clip was put in the trash since.

### Later: iPads

Following a service, a retreat or a practice; then changing slides in a Shared room, for those who may. Following needs nothing that steps 1 to 3 do not
prepare: every run has an identity and a name from the start, and a practice can send the hub a copy as This computer only does.

### Not in the plan

Permission per room, roles for a second operator, rooms that join, a logo for each room, CCLI reports. All of them fit on top.

## 10. Decisions

**Decided** by the owner in conversation, 2026-12-27 and 28:

| Question                                        | Answer                                                                                            |
| ----------------------------------------------- | ------------------------------------------------------------------------------------------------- |
| Rooms?                                          | Yes, also for services that do not overlap. Each has its own computer account                     |
| May decks be edited while a service shows them? | Yes: pinned versions instead of a lock. This reverses ADR 0007, where the venue chose a hard lock |
| Is practice a service?                          | No. Changes must show at once                                                                     |
| iPads?                                          | Following is wanted later. Today it is one person at one computer                                 |

**Proposed**, and used unless the owner says otherwise:

| #   | Question                                                  | Proposed                                                   | If not                                                          |
| --- | --------------------------------------------------------- | ---------------------------------------------------------- | --------------------------------------------------------------- |
| Q1  | Does a **look** saved during a service reach the screens? | Only with "Show it now"                                    | At once, in every live room that uses it                        |
| Q2  | May whoever runs services run **any** room?               | Yes, after choosing it on purpose                          | Permission per room moves into step 3                           |
| Q3  | How long is a **service record** kept?                    | A year                                                     | Longer costs disk: the versions it names, and their media, stay |
| Q4  | Is the retreat's room **kept** between retreats?          | Yes, with its set-up                                       | Rooms need an easy way to be made and removed                   |
| Q5  | Practice **before** rooms?                                | Yes: smaller, needed more often, and it does not need them | Rooms first, and practice waits for the largest step            |
| Q6  | A process for each room (§8, B)?                          | Decide after measuring on the NAS                          | On from the first room, if a crash must never cross over        |

## 11. Not known yet

- How long a Go live holds the thread on the NAS, and how the hub's memory does with two or three large services.
- How many screens one hub serves well. Two rooms double the sockets; the known measurement is for twenty windows connecting at once.
- How good the internet at a retreat is, and whether iPads have to follow there without it. That would take a hub at the retreat.
- Whether the first team logs out or only switches accounts. If its account stays logged in, so do its sound and its lighting.
- How much disk space a year of records takes with this church's videos.
- How practice opens its screens before rooms exist: as a show does, or from the church's list of screens.
- Whether the lighting desks share a MIDI network. If so, a room's presets need channels of their own.
