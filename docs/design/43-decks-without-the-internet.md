# Design 43: a deck presented without the internet

Status: built (2026-12-29). Not yet tried on a trip with a real projector.

W8 of [design/31](31-decks-app.md), and J13 of [prd/11](../prd/11-presenting-decks.md). A speaker with Decks and without Booth takes a deck
along to a place without the internet, and presents it there. Booth has had this for playlists since [design/42](42-running-without-the-hub.md);
this gives one deck the same, with fewer words.

Packages and apps involved: `apps/operator` (the core worker, Decks), `apps/output` (its service worker).

## 1. The journeys

The person is a guest speaker or a group leader with a laptop of their own. They know Decks, and nothing about hubs or caches.

| #   | Journey                                                                                  | Works when                                                                                      |
| --- | ---------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------- |
| C1  | **Take it along.** The evening before, at home: "Keep on this computer"                  | One press; it says how far it is, and "ready" only when every picture, clip and font is here    |
| C2  | **Switch on there.** The laptop was off, and there is no internet                        | Decks opens without a sign-in, says which decks are here, and presents with picture and clip    |
| C3  | **Wi-Fi that leads nowhere.** Connected, and nothing answers                             | The same as C2, within 15 seconds                                                               |
| C4  | **It drops out in the middle of the talk**                                               | The slide stays, and the next press shows the next one                                          |
| C5  | **The deck changes after it was kept**, by me or by a colleague                          | It follows by itself while there is internet; it never says "ready" with a file missing         |
| C6  | **Fix a word there**, then present                                                       | The show has the new word; it is saved when the internet is back                                |
| C7  | **A deck I did not take along**                                                          | It says what is missing before anything is on the screen, and can be presented all the same     |
| C8  | **The download breaks off, or there is too little space**                                | It says so, and goes on by itself when it can                                                   |
| C9  | **A computer I share**                                                                   | It says that it needs "Keep me signed in"; after signing out nothing of the deck is left there  |
| C10 | **I am done with it**                                                                    | One press, and the space is free again                                                          |

**Each journey is a test of that name** in `e2e/decks-away.spec.ts`: Decks in a real browser with its own profile, against a real hub whose
network is cut or goes silent, pressing what a speaker presses. `ORDO_SHOTS=<folder>` makes them take pictures for a walkthrough.

## 2. What was missing

Most of a show was on the presenting computer already ([ADR 0021](../adr/0021-shows-on-the-presenting-pc.md)). Trying the journeys found what was not:

| Found                                                                                                        | Journey |
| ------------------------------------------------------------------------------------------------------------ | ------- |
| The files of a deck came only with its show, and nothing said whether they were there                         | C1, C7  |
| The page that shows the slides (`/output/`) is kept by its own service worker, which only a first show starts | C2      |
| Decks waited without end for a hub that is connected and says nothing                                         | C3      |
| A deck with unsaved changes could not be presented, since Present saves first                                 | C6      |
| A browser can refuse to store more while its own estimate says there is room                                  | C8      |

## 3. How it works

- **The files.** `core/keptDecks.ts` runs in the core worker of Decks. For each kept deck it resolves the show (`resolveShow`), lists its files
  (`showFiles`: what the screen draws, and the small pictures of the presenter's view), gets what is missing into `ordo-files`, and
  writes the library's copy. It looks again when the library changes and when the hub is back, and every 20 seconds while something failed.
- **What a deck no longer uses goes**, once the new files are here. A file that another kept deck or a running show needs stays. Under one
  address with Booth (`/decks/`) nothing is deleted, because files have no owner there and may be a service's.
- **The page.** `services/showPage.ts` starts the slides' service worker from Decks and asks it whether it is whole and the newest, at every start with a kept
  deck.
- **"Ready"** (`lib/keptLine.ts`) is said only with the files, the words and the page here. The card's mark and the dialog say the same.
- **Whose it is.** The list is one person's (`KEPT_DECKS_KEY` in `PERSONAL_KEYS`) and goes with their other copies when they sign out. Without
  "Keep me signed in" nothing is kept, and the dialog says why.
- **Starting.** Where somebody is kept signed in, Decks waits 6 seconds for the hub and then opens from this computer. The hub is asked again as soon as it answers.
- **Presenting without the hub.** The show is made from the deck with its unsaved changes. First it is checked what this computer lacks; if
  something is missing, it is named and the speaker decides.

## 4. Not done

- A sign-in lasts 90 days. After that, Decks asks for it again, and that needs the internet.
- A show copies its files once more for its own window, so a deck with a long film needs its size twice while it is presented.
- Phones and guests have no "Keep on this computer".
- A new account, sharing, importing a PDF and Bible verses need the hub, as before.
