# Design 44: The band's page

**Status: built.** This is how releases B, C and D of [prd/16](../prd/16-charts.md) work. Release A, songs with chords, is
[design/45](45-song-charts.md). What rests on something no real iPad has shown yet has a ⚑ in prd/16 and waits for the
[iPad test page](../prd/16-charts.md#what-the-ipads-may-change).

## 1. The address

The page is `apps/band`, served by the hub at Booth's address under `/band/`. It is an app of its own for two reasons: it has to start in a
second on an old iPad with no network, and an error in it must not be an error in Booth. It has Booth's address so that one sign-in is good
for both.

It is called "Band" for now. The name is one constant, `BAND_NAME` in `packages/domain/src/bandName.ts`.

What prepares songs and plans is in Booth: charts, keys, orders, PDFs, "Ready for the band". So is what a service needs: the strip over the
slides (`BandStrip.tsx`) with the band's place, the crew and the way to rehearse. What is told once a service or a rehearsal has ended
(`services/afterEnd.ts`) belongs to no page: the notice and the window "What was different" come wherever Booth is by then.

## 2. Who

The page asks for Booth, `view` or more. Within the band nobody may do more than another (ALL-13), so the routes check only that somebody
belongs to it (`apps/hub/src/bandcaller.ts`). Two things need more: ending a device, and the list of what was played.

A **code** lets in a device without a person: a guest for one set, or an iPad of the church. It is a cookie of `/api/v1/band` alone, so it
opens nothing else. A guest gets one plan and its songs, no private notes, no codes, no list of devices, and hears the hub only: the key of §4
is never given to a guest.

## 3. What is kept

`POST /band/sync` is the one request the page lives on. It says which songs it has and at which revision, brings what was written on it, and
gets the rest. A song goes there without its slides and a plan without what is not the band's (`bandSong`, `bandPlan` in
`packages/domain/src/band.ts`).

| Table                         | What it holds                                                                                                    |
| ----------------------------- | ---------------------------------------------------------------------------------------------------------------- |
| `band_docs`                   | How somebody reads their charts, notes, marks on PDFs, "wrong here". `owner` is a person, or empty for everybody |
| `band_records`, `band_played` | What was tried in a practice, and what was played in a service                                                   |
| `band_codes`, `band_devices`  | The codes, and which device has which set. Not when anybody practised                                            |
| `band_push`                   | Where a browser wants its notifications sent                                                                     |

A document with an owner is given to that person only, admins included. Two people who write at once both keep what they wrote: `putDoc`
makes a second document rather than overwriting (`packages/domain/src/bandDocs.ts`).

**A PDF** becomes a picture of each page on the hub, and the page shows those. Safari's own viewer cannot be turned by a pedal.

**Notifications** are Web Push by hand (`apps/hub/src/push.ts`): encrypted for the one browser and signed by this hub, so the service in
between reads nothing. The hub sends only to the push services of Apple, Google, Mozilla and Microsoft. An address on the church's own network
is refused.

## 4. How the band stays together

Everybody who listens, Booth and the hub included, keeps the same words and makes the same of them (`BandRoom`). There are few kinds:
somebody leads, somebody goes to a place, a change for everyone, the next song, where the service is, "I am here".

- A word has an **id** and a **time**. It goes to the hub and to every device this one is linked to, **at once**. Whoever hears it for the first
  time passes it on, and a second copy is nothing new.
- The order in which words come does not matter. The times do, and the time of a word is always later than any that was heard before it.
- What was said in the last minute is said again every few seconds. A link that breaks while a word is under way loses nothing.

So there is no switching over: when the hub goes, the other way has been in use all along. Leading and changing go on. What only the hub can do
waits: signing in, a new code, and a plan that nobody here has.

**The hub's way** is a stream down (`GET /band/live`) and short requests up. It is not the screens' socket, so eight iPads cost the screens
nothing (ALL-10).

**From device to device** is WebRTC on the local network, without any server of others (`packages/client/src/bandLink.ts`). Both sides prove that
they hold the band's key before a word goes over. The proof covers both certificates, so nobody can sit in between. The hub makes the key, gives
it to everybody in the band, and makes another when a device is ended. While the hub is there, devices are introduced through it with nobody
doing anything. Without it, one shows a code and the other reads it.

**A change in a running service** is said as a word, and whoever runs the service makes it part of it: the hub, or Booth where there is none.
Until then everybody already plays it.

**Several rooms**: a stream is of one room. An iPad goes with one of them and says which.

**The demo** without a hub has a channel of the browser in its place (`apps/band/src/demo.ts`). Each tab is an iPad.

## 5. The page on the iPad

- It draws from what lies on the iPad (IndexedDB, `apps/band/src/db.ts`) and never waits for the network.
- What is written goes into an outbox first. What it says about being old is `NET` in `SetPage.tsx`.
- Its service worker keeps the page. A new version waits, and is not taken on the day of a service or while a song is open.
- Three things make a chart move: the band, a touch, a pedal. A touch or a pedal wins until the person goes back (`Chart.tsx`, `follow.ts`).
- The pill at the right of the top bar says whom the chart goes with. It has one size, whatever it says.
- After two starts that did not last ten seconds, it starts plainly: the words and chords, and nothing else (`plain.ts`).

## Tests

- `packages/domain/src/bandRoom.test.ts` plays the same words in every order. `packages/client/src/bandTalk.test.ts` takes the hub away.
- `apps/hub/test/band.test.ts` runs with one process and with two; `apps/hub/test/push.test.ts` reads a notification as a browser would.
- `e2e/worship*.spec.ts` do the journeys of [prd/15](../prd/15-worship-team.md) with several people at once. [prd/17](../prd/17-journey-check.md)
  says which test does which step.
