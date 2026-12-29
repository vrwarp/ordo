# Design 43: a deck presented without the internet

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

