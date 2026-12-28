# Design 40: Importing again, and playlist folders (plan)

Status: plan (2026-12-28). Step 0 is built. Steps 1 to 5 are not; §9 has what the owner still decides.

Packages involved: `packages/importers` (matching, folders), `apps/hub` (imports, trash, folder tables and routes),
`apps/operator` (Import tab, Playlists, Live, phone), `apps/demo` (its own copy of the hub's import and library logic).

## 1. In short

1. **Importing something that is there already asks one question: Keep both, or Overwrite.** With Keep both, a song gets the
   imported version as a new arrangement and nothing that uses the song changes. (Step 1)
2. **Something in the trash can always be restored.** Today an import can make a trashed presentation unrecoverable. (Step 2)
3. **Playlists live in folders, inside each other**, as in ProPresenter. They are Booth's; Decks shows none of it. (Steps 3 to 5)

**Assumed (owner, 2026-12-28): a few imports in all before the church moves to ordo**, not one every week. Whether it will be weekly is not known.
So importing again must lose nothing, each time; it need not be quick to tidy up after.

Each step ships alone, in this order. Step 1 comes before any church imports a second year of playlists; step 2 is small and
touches the same function.

## 2. What is wrong today

The first two were reproduced on a hub without accounts (2026-12-28).

| What people do                                                       | What happens                                                                                                                                                                                                                                      |
| -------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Import a song again, even one that has not changed                   | It is replaced. Its arrangements, sections and slides all get new ids, so a playlist's chosen arrangement and its hidden slides point at nothing. The song also leaves its folder                                                                   |
| Delete an imported presentation, import it again, restore the old one | The hub says it is restored. It is not: the import took its id, the restore writes nothing over it, and the trash entry is removed. The edits in it are lost                                                                                      |
| Import playlists that are in folders                                 | The folder becomes part of the name: "2024 / 20240107"                                                                                                                                                                                            |

An item whose arrangement is gone is shown in authoring order (`arrangementFor`, `packages/domain/src/cues.ts`): every section once,
without the repeats. It does not fall back to the song's first arrangement, so this is seen on the screens.

## 3. Journeys

These are proposed from the owner's two exports and [design/39](39-rooms-and-versions.md)'s Sunday; the owner has not confirmed that each happens.
In the 2024 file 54 of 78 songs are in more than one playlist, one of them in 13, so a song that an import changes is changed in many.
"Plan" is what the steps give; **where a journey changed the plan, it says so**.

### Must work

| #   | Journey                                                                                                                                                                                                       | Today                                                                                               | Plan                                                                                                                                                                     |
| --- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| J1  | **Saturday night's import does not break Sunday morning.** Sunday's playlist was made in ordo and uses a song's short arrangement. Someone imports next month's playlist, which has the same song                 | Sunday's song comes up without its repeats, and the band is already playing                         | Sunday's playlist is as it was, in both modes (step 1)                                                                                                                   |
| J2  | **A late change in ProPresenter.** Thursday the playlist is imported; Friday someone adds music, a countdown and hides two slides in ordo; Saturday a song is added in ProPresenter and the playlist imported again | The song is there. Friday's work is gone from the playlist (it is in its history)                    | Both are there. **Changed the plan:** a playlist is merged, not replaced (§5.6)                                                                                          |
| J3  | **The pastor's own corrections.** The sermon came from ProPresenter and was corrected in ordo. The playlist is imported again for another reason; the sermon in ProPresenter is the old one                       | The corrections are overwritten                                                                     | The corrected one is shown. **Changed the plan:** what only ordo changed is left alone. With Keep both alone, Sunday's playlist would have moved to the old copy (§5.1) |
| J4  | **A typo is fixed in ProPresenter.** "Grace" is misspelled; it is fixed and imported again                                                                                                                      | Fixed everywhere, with the damage of J1                                                             | Overwrite fixes it everywhere. With Keep both, only the imported playlist is right. Importing once more with Overwrite puts it right everywhere (§5.1) |
| J5  | **"Where did our Chinese lines go?"** Someone cleans up and deletes a song that had been translated in ordo. The next import brings the song back plain. A week later it is missed                                 | Restore says it worked, and the translation is gone for good                                        | It is restored, beside the plain one (step 2)                                                                                                                            |
| J6  | **A volunteer opens Booth at 8:45** in a library with years of playlists                                                                                                                                        | The next service is on top if it has a date; below it, everything ever imported                      | The next services on top, everything else in closed folders (step 4)                                                                                                     |

### Should work

| #   | Journey                                                                                                                              | Today                                                                                                  | Plan                                                                                                                                                                                         |
| --- | ------------------------------------------------------------------------------------------------------------------------------------ | ------------------------------------------------------------------------------------------------------ | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| J7  | **Easter again.** In March someone opens 2024, finds Easter, duplicates it and changes three songs                                       | Scroll through a flat list                                                                             | Two clicks. **Changed the plan:** a duplicate goes to the top level. In the folder of the original, Easter 2027 would be filed under 2024                                                     |
| J8  | **Three ministries plan the same Sunday**: English, Chinese and youth, each in a folder of its own                                       | Three playlists with one date; only the name tells them apart                                          | **Changed the plan:** a row on top names its folder ("Youth"), because pinning it took it out of the folder that said so                                                                       |
| J9  | **Moving over from ProPresenter**, one year after the other, while ordo is in use                                                        | Each year overwrites the songs of the one before                                                       | Nothing is lost. The first import of a song sets its default arrangement, so the page advises the newest year first                                                                          |
| J10 | **Two versions on purpose.** The youth team sings a song shorter, from its own ProPresenter                                               | Whoever imports last wins                                                                              | One song, two arrangements (Keep both)                                                                                                                                                       |
| J11 | **On Wednesday, on a phone**, the worship leader looks at how Christmas was built last year                                              | "Earlier" is one long list                                                                             | Folders (step 5)                                                                                                                                                                             |

### Must not change

| #   | Journey                                                                                         | How it is held                                                                                       |
| --- | ----------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------- |
| J12 | **A speaker in Decks** writes and presents, and never sees a playlist folder                      | Folders of their own kind (§7.2), and a test of what a Decks-only account is sent (§7.6)              |
| J13 | **An import during a service.** English is live when the Chinese slides are imported              | The service keeps the versions it began with (design/39 step 1); a test imports the live songs, both modes |
| J14 | **A church with ten playlists and no folders** sees no tree, no arrows and no empty heading       | The tree is drawn once there is a folder                                                              |

**What they say about the order.** J1 to J4 can happen at every import until the church has moved, and only step 1 helps: with a few imports that
is a few times, each before a Sunday. J5 is rare and cannot be undone. J6 and J7 matter from the day the back catalogue is imported, and not before.

## 4. Step 0: playlists imported again (built)

A playlist and its items keep ids made from ProPresenter's UUIDs, so importing again updates the playlist. The service date is read from
a name that begins with one. ([design/20](20-importers.md))

## 5. Step 1: Keep both, or Overwrite

### 5.1 What people see

Under "ProPresenter 7" on the Import tab, remembered on the device:

> **If a presentation is already in the library**
>
> - **Keep both** (recommended). Songs keep their words and arrangements, and the imported version is added as a new arrangement. Other
>   presentations are added as a copy.
> - **Overwrite**. The imported version replaces it. It stays in its folder, and the version before is in History.

The choice is made before the import, for the whole file: a year of services would otherwise ask dozens of times. The card
lists the songs that got a new arrangement. Whoever wants the imported version everywhere (J4) imports the file again with Overwrite. A button for
each song is left out until imports turn out to be frequent.

**What ProPresenter has not changed is left alone, whichever is chosen**: nothing is saved, and it gets no new version. That is so when both are
the same, and also when only ordo changed it since the last import (J3). The exception: Overwrite after Keep both does replace, though the file is
the same one (J4). The import's card says what
was done: "31 already here, 3 songs got a new arrangement, 2 presentations were added as copies."

### 5.2 What each does

|                                         | Not changed | Keep both                                                  | Overwrite                                                                           |
| --------------------------------------- | ----------- | ---------------------------------------------------------- | ----------------------------------------------------------------------------------- |
| The song that is there                  | As it is    | As it is; its first arrangement stays the default          | The import's words, sections and arrangements                                       |
| Sections with the same content          |             | Shared, not added twice                                    | Keep their ids                                                                      |
| Sections with other content             |             | Added as "Verse 1 (imported)", used by the new arrangement | Replace the section with that label, under its id                                   |
| Arrangements                            |             | Added as "Arrangement (imported 2026-12-28)"               | Matched by name, then by order, and keep their ids. One made in ordo only is removed |
| Playlists that use the song             | As they are | As they are                                                | Keep their arrangement and hidden slides, where these are still there               |
| The playlist being imported             | Uses it     | Uses the new arrangement                                   | Uses the replaced one                                                               |
| Folder, tags, archive                   | As they are | As they are                                                | Folder and archive stay; tags of both                                               |
| A presentation that is not a song       | As it is    | A second presentation, used by the imported playlist       | Replaced                                                                            |

- **Importing the same file a third time with Keep both adds nothing**: the arrangement, or the copy, from the second time is found again.
- **Overwrite says what it takes away.** An arrangement that goes, and is used by a playlist, is a warning on the card with the
  playlist's name.
- Presentations that are not songs get a copy because people do not see arrangements on them.

### 5.3 How it is matched

By what is shown, never by ids: everything imported until now has random ids, and must match too. Two slides are the same when all
their fields are, apart from ids, and with the background each would really show. Two arrangements are the same when they show the same
content in the same order.

A prototype was run on the owner's two real exports (parsed only, not saved to a hub):

- The same file imported twice: all 63 and all 214 presentations are "not changed".
- The 31 presentations in both files are "not changed" either way.
- One word changed in each of the 78 songs, then Keep both: the default arrangement stayed in all 78, and a second import added nothing.
  75 got one new section and one new arrangement. In one of the other three the changed section is in no arrangement; the other two are
  to be looked at in the build. A section that no arrangement uses is not added.
- The same with Overwrite: every section, slide and arrangement kept its id, in all 78.

**What the last import brought is kept beside the presentation**: a hash of its content, and whether it was kept or overwritten. The next import is
compared with that, import with import. History cannot serve for it: after Keep both, the version it holds is the song with both in it, and old
versions are pruned. A presentation imported before this has no hash: it is compared with what is stored.

**First thing to test in the build:** that what the hub has _stored_ still matches. Saving may change a slide (media ids, macros linked to
lighting presets, pre-rendered slides), and the prototype did not go through a save. It matters for the first import after this step; later ones
have the hash. If it does not match, unchanged songs would get an arrangement too many, once.

### 5.4 Where

- **`packages/importers/src/pro7-again.ts`** (new, pure): `mergePro7Presentation(stored, imported, how, day)` gives the presentation, a
  map from the import's arrangement ids to the library's, whether anything changed, and what was lost. The hub and the demo both use it.
- **`apps/hub/src/imports.ts`**: `savePro7Presentation` calls it; the playlists of the import are then written with the mapped
  arrangements. An item that names no arrangement means the import's first, which with Keep both is often not the song's first, so it is
  named. A job that goes on after a crash works out the map again.
- **Migration 29:** `pro7_imports` (kind, id, hash, how, and for a playlist its items): what the last import brought. It goes with the item, and
  into the trash and back with it. A hub from before this ignores the table.
- **`POST /import/pro7`** takes `existing: 'keep' | 'overwrite'`, as a form field or in the JSON body. **Absent means `keep`**: today's
  behaviour loses things, so nobody should get it by not asking.
- **`ImportTab.tsx`**, `lib/pptxImport.ts`: the choice and the card's line. **`apps/demo/src/hub.ts`**: the same.
- With accounts, a presentation that a person has taken over is still never touched. The church's copy beside it gets a lasting id
  (`…-again-2`, as playlists have) in place of a random one, so it is no longer added anew by each import.

### 5.5 Tests

Each of J1 to J4, J10 and J13 is a hub test, named for its journey. Matching: unchanged, one word, a section added, two identical sections, other background, no arrangement, a third import. Hub: a playlist
made by hand keeps its arrangement and hidden slides in both modes; the imported playlist shows the imported order; a folder stays; a crash
between presentations and playlists; no `existing` in the request. The demo: one test for each mode.

### 5.6 The playlist itself

Step 0 replaces a playlist's items with the import's, and so loses what was set on them in ordo (J2). Instead three versions are merged: what the
last import brought (`pro7_imports`), what is there now, and the new import. What only one side changed is as that side left it; what both changed is as ordo has
it, with a line on the card. Item ids have been lasting since step 0, and `mergePlaylists` (`apps/operator/src/lib/playlistMerge.ts`) does this
already for two computers; it moves to `packages/domain`. A playlist from before this has no such version: ordo's items stay and new ones are added.

## 6. Step 2: the trash keeps what it has

**The bug.** `mayMakeAs` (`apps/hub/src/access.ts`) refuses an id that is in the trash, but says yes to everything on a hub without
accounts before it looks. Playlists have been safe since step 0; presentations and folders are not.

**The fix, in two places:**

1. **An id in the trash is taken**, with accounts or without. An import then makes a new copy beside it (`…-again-2`), and a client that
   sends such an id gets the 409 it gets today with accounts.
2. **Restore never drops what it cannot put back.** If the id is there again some other way, the restored one comes back under a new id,
   named "… (restored)", and the entry leaves the trash only once it is in the library. Its versions and comments hang on the old id, so
   this is the second line of defence and not the usual way. Playlists and media have the same silent case (`itemBack`) and get the same.

**Tests.** The sequence in §2 with accounts on and off, for a presentation and for a folder; restore over an id that is there, for each kind;
nothing is ever in neither place.

What was lost this way cannot be brought back from the trash. A backup from before the restore still has it.

## 7. Steps 3 to 5: playlist folders

### 7.1 Rules

- **A folder holds playlists and folders.** A playlist is in one folder, or at the top. Up to 32 levels, as the importer reads.
- **They are Booth's.** No owner, no sharing, no team. Whoever may edit playlists may change folders; a phone only looks.
- **The next service never hides in a folder.** Upcoming services are listed above the tree, by date, wherever they are filed.
- **Where a playlist is filed is not part of it.** Moving one makes no version in its history, restoring a version does not move it, and
  moving is allowed while it is live.
- **Deleting a folder keeps what is in it**: playlists and folders move up one level. (Proposed; §9)

### 7.2 Why not the folders presentations have

They nest already, but Decks lists every one it may see, so "2024" would stand there as an empty folder. They also carry owners, shares
and moves between teams (`access.ts`, `places.ts`), none of which a playlist has.

### 7.3 Step 3: storage and import

- **Migration 30:** `playlist_folders` (id, rev, name, parent) and `playlist_places` (playlist, folder). The place is beside the playlist, as
  `playlist_times` is: a hub from before this refuses to save a playlist with a field it does not know, and must go on working after a
  rollback.
- **`Playlist.folderId`** is given on reading. `PUT /playlists/:id` ignores it, so a page from before the update cannot take a playlist
  out of its folder by saving it.
- **Routes:** `GET`, `POST /playlist-folders`; `PUT`, `DELETE /playlist-folders/:id`; `PUT /playlists/:id/folder { folderId | null }`. A move
  into itself or below itself is refused, in the same transaction that writes it.
- **Sync:** `playlistFolders` in the library snapshot and a change kind of its own. A page from before the update ignores a kind it does
  not know. The computer's saved copy of the library without the field reads as no folders.
- **Trash:** a deleted playlist takes its place with it and comes back there, or at the top if the folder is gone.
- **Import:** `collectPlaylists` gives the folders with ids from their UUIDs (`pro7-folder-<uuid>`), and the playlist its own name, without
  the prefix. **An import files a playlist only when it is new**, so one moved in ordo stays where it was put. The exception: a playlist
  that has no place and still has the old name ("2024 / 20240107") is filed once and gets its short name.

After this step the folders are there and nobody sees them, so it ships together with step 4.

### 7.4 Step 4: Booth on a computer

| Where                             | What changes                                                                                                                                                        |
| --------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| **Playlists, the list**           | Upcoming on top, each with its folder's name (J8), then the tree, if there is a folder (J14). Folders open and close, remembered on the device; the open playlist's folders are open. In a folder: folders by name, then playlists as today |
| **New folder, Rename…, Move to…, Delete…** | In the context menu and by dragging. "Move to…" is there because dragging alone cannot be used by keyboard or touch                                       |
| **New playlist**                  | At the top level. It is dated next Sunday, so it is on top                                                                                                          |
| **Duplicate**                     | At the top level (J7), also one made from a past service                                                                                                            |
| **Live, the playlist menu**       | Upcoming first, then one group for each folder, named by its path ("2024 / Easter")                                                                                 |
| **Which playlist opens by itself** | No change: the next service by date                                                                                                                                 |

The list is 170 to 320 px wide. Indenting stops at the fourth level; the full path is in the tooltip.

### 7.5 Step 5: phone and search

- **Phone:** the next services and "Earlier" stay as they are. A "Folders" row below opens a page for each folder, with a way back.
- **Search:** a playlist shows its path and is found by it.
- **Download for offline use** goes by date and does not change.

### 7.6 Decks

- **Screens:** none change: not Home, folders, sharing, the editor or presenting.
- **What it is sent:** with accounts, playlist folders go to those who are sent playlists (`mayBooth`), and nobody else. On a hub with PINs only,
  Decks is sent playlists today without listing them, and folders will be the same.
- **Trash:** Decks and Booth share the list, so a deleted playlist folder would show in Decks to people with Booth. With "moves up one level"
  no folder is ever in the trash.
- **Test:** the library a Decks-only account is sent has no `playlistFolders`, in the snapshot and in the changes after it.

### 7.7 Tests

A folder into itself and below itself; two people who move folders into each other at the same moment; deleting a folder with folders in it; an
old page that saves a playlist; a rollback to the hub before; a move during a service; importing twice after moving a playlist; the owner's
2024 file shape (one folder, 54 playlists), made up, not the file itself. End to end: import, find the playlist in its folder, go live.

## 8. Order, and what can go wrong

| Step | What                            | Depends on | The main risk                                                                                                 |
| ---- | ------------------------------- | ---------- | ------------------------------------------------------------------------------------------------------------- |
| 0    | Playlists imported again        |            | Built. Playlists imported before it are added once more the next time                                         |
| 1    | Keep both, or Overwrite; playlists merged |  | What is stored does not match what is imported (§5.3): unchanged songs get arrangements they do not need      |
| 2    | The trash keeps what it has     |            | A client that makes an item again with a deleted id now gets a 409, as it does with accounts                  |
| 3    | Folders: storage, import        | 1          | An old page or an old hub loses the filing                                                                    |
| 4    | Folders: Booth on a computer    | 3          | The tree crowds a narrow list; the next service must stay the easiest thing to find                           |
| 5    | Folders: phone, search          | 4          |                                                                                                               |

Before step 1 is called done, both real exports are imported into a hub twice, in both modes, on a test data folder. No real export goes into
the repository.

**Not in this plan:** presentation folders in Booth, which are a flat list even when they are nested in Decks; filing imported announcements and
sermons in a folder; and arrangements that the export does not contain (207 items in the 2024 file name one the song no longer has).

## 9. To decide

| #   | Question                                                          | Proposed                                                                                                            |
| --- | ----------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------- |
| Q1  | Deleting a playlist folder: what happens to the playlists in it?  | They move up one level                                                                                              |
| Q2  | Is Keep both or Overwrite chosen once for the file, or song by song? | Once for the file. Song by song only if imports turn out to be frequent                                               |
| Q3  | Presentations that are not songs, with Keep both?                 | A copy beside the first                                                                                             |
| Q4  | May a phone move playlists between folders?                       | Not at first                                                                                                        |
| Q5  | Where do new and duplicated playlists go?                         | The top level. Upcoming ones are on top anyway, and can be filed when they are over                                 |
| Q6  | One item changed both in ordo and in ProPresenter: which stays?   | ordo's, and the card says so                                                                                        |
