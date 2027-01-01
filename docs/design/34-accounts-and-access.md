# Design 34: Accounts, access and teams (plan)

Packages and apps involved:

- `apps/hub`: Google sign-in, people, teams, shares, the booth computer, and one access rule applied to everything
  the hub sends.
- `apps/demo`: sample people in place of Google (§8.1).
- `apps/operator`: the sign-in page of both apps, People and Teams pages, the Share window, a library cache for
  each person.
- `packages/protocol`, `packages/client`: who is signed in, what they may open, the new refusals.

Status: **phases 1 to 4 built** (2026-12-25, 0.21.0), team managers since (0.22.0), sharing by whoever can edit (0.24.0, [prd/13](../prd/13-sharing.md)), phase 5 not. §13 says what differs from the plan below and what has
not been tried. Nothing was tried against the real Google.

## 1. The shape

People sign in with Google. The hub decides what each person may open. The booth computer opens with a PIN and does
not need Google or the internet.

```
   a person, anywhere                          the booth computer, at church
   "Continue with Google"                      PIN
          │                                          │
          ▼                                          ▼
   ┌─────────────┐   Decks: yes / no         ┌───────────────┐
   │   person    │   Booth: none/view/prepare│ booth computer│
   │   + teams   │          / run            │ (nobody's own)│
   └──────┬──────┘                           └───────┬───────┘
          │ own files, and files shared              │ only files shared
          │ with them, a team or everyone            │ with Booth
          ▼                                          ▼
   ┌─────────────────────────────────────────────────────────┐
   │        decks and folders, each with an owner            │
   └─────────────────────────────────────────────────────────┘
```

### 1.1 Asked by the owner (2026-12-24)

1. A more durable sign-in than PINs, with Google.
2. Deck access.
3. Booth access.
4. Files of a person's own, which Booth cannot use unless they are shared with Booth.
5. Groups or teams, so files and folders can be shared between them.
6. The local booth can be guarded by a PIN.

### 1.2 What this changes

- [design/31](31-decks-app.md) §1.1, 6: "Everyone who signs in to Decks sees every deck. No accounts and no private
  decks." Reversed.
- design/31 W8, the Decks PIN: not built. An account with Decks and no Booth does its job. The other half of W8,
  "Keep on this computer", stays.
- design/31 W10, "Booth already sees every deck": "Add to a service" becomes "Share with Booth and add".
- [ADR 0010](../adr/0010-security-public-hub.md), two PINs and no accounts: superseded by a new record, 0025.
- [ADR 0022](../adr/0022-links-to-one-deck.md), links to one deck: kept. A link now ends with the access of the person
  who made it, and no longer with the edit PIN.

## 2. What Tally does, and its lessons

Tally signs people in with Google only, through Firebase. Signing in gives nothing by itself: a server function
(`functions/src/access.ts`) creates the person from a pinned admin list, an existing profile or an invitation. Each
person has a role and an active flag. The lobby kiosk has an identity of its own and is not a volunteer's account.

ordo keeps those rules and drops Firebase. The hub is one server at the church that has to work on a Sunday without the
internet, so sessions and access live in its own database, and Google is asked only at the moment of signing in.

| What went wrong in Tally                                                                 | What ordo does                                                                                            |
| ---------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------- |
| A pop-up sign-in hung in the installed Android app and was blocked in the one on iPhone  | The whole page goes to Google and comes back. No pop-up                                                   |
| The redirect failed with "missing initial state" while the handler was on another domain | Google returns to the same hostname the person started from                                               |
| Google's script could hold the page for 15 seconds and more on a bad network             | No Google script. The button is a link, and the content policy stays `'self'`                             |
| Google refuses the browsers inside Messenger, WeChat and Instagram                       | The page says so and offers Copy link. It does not block the button, since the detection can be wrong     |
| An address not registered with Google fails with `redirect_uri_mismatch`                 | The return address is built from `ORDO_DOMAIN`, never from the request, and Settings shows it for copying |
| The wrong Google account is the commonest failure                                        | Google always asks which account; an invitation asks "Join as …?" before it is used                       |
| A refused person did not know what to tell anyone                                        | The page shows the exact address with Copy, who to ask, and "Use a different Google account"              |
| `j.smith@gmail.com` and `jsmith@gmail.com` are one mailbox but did not match             | Invitations compare Gmail addresses without dots and `+tag`; no other domain is changed                   |
| A changed Workspace address made a second person                                         | A person is found by Google's permanent id (`sub`), never by address; one person may have several         |
| An admin could be locked out by an edit                                                  | `ORDO_ADMIN_EMAILS` makes those people admins at every sign-in                                            |
| A device tied to a person stopped, with no message, when that person was suspended       | The booth computer belongs to nobody                                                                      |
| Data stayed on a shared computer after signing out                                       | Signing out deletes that person's copy of the library, after asking about unsaved work                    |
| A shared account (`nursery@…`) hid who did what                                          | People have their own accounts; the shared case is the booth computer, and history says so                |
| Tests cannot reach Google                                                                | A pretend Google runs in the tests, through the hub's replaceable `fetch`                                 |

## 3. Signing in

### 3.1 With Google

1. The button opens `/api/v1/auth/google/start`. The hub keeps a one-time state, nonce and PKCE verifier in a cookie
   (`HttpOnly`, `SameSite=Lax`, ten minutes) and sends the browser to Google with `prompt=select_account`.
   `Strict` would lose the cookie on the way back.
2. Google returns to `/api/v1/auth/google/callback` on the same host. The service worker never handles `/api/`, so
   an installed app does not swallow it.
3. The hub exchanges the code itself, over HTTPS with the client secret, and checks issuer, audience, expiry, nonce
   and `email_verified`. A few minutes of clock error on the NAS are allowed.
4. The person is found, or let in by an invitation, or refused. In every case the browser is sent to a page of the
   app: the API's own content policy would sandbox an error page.

Only `openid email profile` is asked for. ordo cannot read anyone's mail or Drive. `redactUrl` (`apps/hub/src/log.ts`)
must also hide `code` and `state`; today it hides `token` and `pin` only.

Decks and Booth have separate hostnames and session cookies, so each asks once. Both return addresses are registered.
`hub.` is another name for Booth and is sent to `op.` first.

Not every hub has the role hosts set up, so a sign-in that starts on the bare domain also ends there, on the page of the app
it was for (`/` or `/decks/`), with a return address of its own. There both apps share one host name, so they share the
session too: it opens whatever the person may open, and signing in again replaces it for both.

### 3.2 Who gets in

Nobody signs themselves up. An admin invites by address, or with a single-use link or QR code, and chooses the access
and teams the invitation carries. A link expires after 14 days, a QR code after 10 minutes. Only hashes are stored.

### 3.3 Sessions

- "Keep me signed in" lasts **90 days from the sign-in**, then Google is asked again. Without it, 12 hours, and the
  library is not kept on the computer afterward.
- The 90 days are fixed, not renewed by use. Google deletes an OAuth client that is unused for six months; with
  endless sessions a church could lose its sign-in that way. A session is not ended while it runs a service: past its date
  it goes on during one as long as it was used in the last 15 minutes.
- A session is not tied to the browser's version. Today a remembered device is checked against its user agent
  (`deviceValid`, `apps/hub/src/auth.ts`), so it can be forgotten when Chrome updates.
- Each person sees their sessions and can end them. An admin can end anyone's.
- Suspending a person ends their sessions. Open sockets already notice an ended session (`touchSession`,
  `apps/hub/src/ws.ts`); a suspension also closes them at once. A device that is offline keeps what it already has
  until it connects or its session date passes.
- Phones keep today's `light` limit (design/28 §3.2), now with a session that lasts.

### 3.4 Without the internet

| What is down              | Booth computer, PIN                                | Person already signed in            | New Google sign-in |
| ------------------------- | -------------------------------------------------- | ----------------------------------- | ------------------ |
| The internet, at church   | Works                                              | Works on the church network         | No: use the booth  |
| Google                    | Works                                              | Works                               | No                 |
| The hub's library process | Works, once the PIN check moves (below)            | Works as today                      | No                 |
| The whole hub             | Opens from its own copy, as today, without the PIN | Opens from their own copy, as today | No                 |

The PIN is checked by the library process today. The check moves to the live process, so a locked booth can still be
opened while the library restarts.

## 4. Who may open what

### 4.1 The two apps

Set for each person on the People page. The two are independent.

| Access             | Gives                                                                                                           |
| ------------------ | --------------------------------------------------------------------------------------------------------------- |
| **Decks**          | Decks, own files, what is shared with them, and songs to copy. No playlists or booth settings                   |
| **Booth: view**    | Plans, words and slides to read, for musicians; no slide notes or comments of decks. Changes nothing (ADR 0031) |
| **Booth: prepare** | Today's edit PIN: songs, media, playlists. Cannot go live                                                       |
| **Booth: run**     | Today's operate PIN: also Go live, outputs and settings                                                         |
| **Admin**          | People, teams, invitations, booth computers and backups. Does not include seeing private decks                  |

### 4.2 Files

> **Since 0.28.0** ([design/35](35-team-owned-decks.md), [ADR 0029](../adr/0029-decks-that-belong-to-a-team.md)): a deck or folder
> belongs to a person **or to a team**, Booth being one, and no longer to "the church". A team's people archive and delete what it owns, into
> the trash for 30 days. Where this section says otherwise, design/35 holds.

- Every deck and folder has one owner. A new deck made in Decks is **private**. What is made in Booth belongs to the
  church and is shared with Booth.
- It can be shared with a person, a team, **Booth**, or everyone in Decks, as **can view** (and comment) or
  **can edit**. Booth is a fixed entry in the same Share window.
- A folder's shares apply to everything inside it. Access is the sum of all shares; there is no "deny". Moving a deck
  says who gains and who loses access before it happens.
- **Whoever can edit it can share it**, as in Google Docs: with people, teams, Booth, everyone in Decks and by link, and can
  change or end what others gave. There is no switch for this; to keep a deck to oneself, share it as "can view". Being able
  to edit only through Booth does not count, and a PIN shares nothing but taking out of Booth: it has no name.
- **A deck is not called private while a link opens it.** The Share window says that anyone with the link can open it too, and
  the owner's card on Home says Link instead of Private, until the last link they made has ended.
- Moving it takes "can edit" on it, on the folder it is in and on the one it goes to. Taking it out of a folder is the same
  move, to no folder: it is then in its owner's My decks, with the shares of its own. This asks first only when somebody
  gains or loses access.
- Only the owner archives and deletes it and gives it away, and nobody ends the owner's own access. The owner is not asked
  but **told**: one line at the top of Decks for each change that still stands (`file_news`), with Undo where they could
  undo it, links included. The line goes when things are as before, or with OK. Whoever puts a deck into a shared folder leaves
  to that folder who has it: when the folder is shared or moved, the folder's owner is told, not the owner of each deck in it.
  The access log has every share and link, and every move that is of somebody else's thing or changes who has it.
- Anyone who can view a deck can make a copy, which is their own and private.
- Decks shows My decks, Shared with me, one entry for each team, and Everyone.

### 4.3 Teams

A team is a name and a list of people, with decks of its own: it does not give access to Decks or Booth. **Anyone with Decks
makes a team** and is its first **team manager**; a manager is always one of its people, and there may be several.

| Who          | Can                                                                                           |
| ------------ | --------------------------------------------------------------------------------------------- |
| Its people   | See who is in it, share with it, leave                                                        |
| Its managers | Also add and remove people, rename it, make somebody a manager, delete it                     |
| Admins       | All of that in every team, take the role from a manager, and leave a team without one         |
| All others   | See its name, how many are in it and who manages it, and share with it; not who else is in it |

- A manager does not take the role, or the team, from another manager. They step down or leave themselves, but not as the
  last one: they name somebody first, or delete the team. A team whose managers are all suspended or removed goes on working,
  and the Teams page tells admins that it has none. Teams from before managers have none either until an admin names one.
- A manager adds people who have Decks already. Inviting somebody to Ordo, and what they may open, stays with admins; the page
  that finds nobody names them.
- What a team owns is its people's to change, and its managers' to move out or delete for good (design/35 §3). What is only shared with it
  gives a manager no more than anyone else in it.
- Whoever is put into a team, or made its manager, by somebody else reads so at the top of Decks until they say OK.
- Making a team, each change of its people and managers, leaving and deleting are in the access log.

[prd/12](../prd/12-teams.md) has the journeys. A person who joins gets the team's files at once, and one who leaves loses them. Files keep a person as owner; when
someone leaves the church, an admin hands their files to another person.

### 4.4 Booth and private files

- Booth lists only what is shared with Booth, whoever is signed in there, the owner included. Someone preparing a
  playlist under their own account also finds "Your decks", with **Share with Booth and add** for those they own or can edit
  in Decks; for one they only view it says whom to ask.
- The check is made by the hub twice: when a deck is added to a playlist, and at Go live
  (`/internal/golive/:playlistId`, `apps/hub/src/libproc.ts`, which today resolves whatever the playlist names).
- Sharing is by reference, not a copy. A correction by the speaker on Saturday night reaches the booth.
- **An unshared deck never stops a service.** Its item shows "Not shared with Booth" in the playlist and in the
  readiness check, and Go live offers to go on without it. The owner is warned if a playlist uses the deck.
- Unsharing does not touch a service that is running, which keeps the copy it went live with (ADR 0007). It counts from
  the next Go live. Tested with `ORDO_LIVE_BYREF` on and off.
- Sharing with Booth means **can edit** by default, so a typo can be fixed on Sunday. Booth can remove such a deck from
  Booth, but cannot delete it.

## 5. The booth computer and its PIN

- An admin, or someone with Booth: run, opens Settings on that computer once and chooses "This is the booth computer".
  It gets a long random key in a cookie, which the hub knows by its hash and an admin can retire.
- From then on it opens with the PIN. The PIN can also be switched off for a computer in a locked room.
- **The PIN then works only on a booth computer.** From the internet it opens nothing, so a leaked PIN is no longer a way
  in from outside. An admin turns this on once the people who work from home have accounts (phase 2).
- A PIN session may run services and edit what is shared with Booth. It cannot open Decks, private files, People or
  backups. History says "Booth computer", with the typed name as today.
- "Lock now" is always there. Locking after a time is off by default and never happens while a service is live.
- **Recovery.** Clearing the browser's data removes the key, and that may happen on a Sunday without the internet. A
  switch, "Also accept the PIN from the church network", covers it. It is on at first.
- **To check at the venue before relying on that switch.** The hub tells the church network by private addresses
  (`isPrivateAddress`, `apps/hub/src/net.ts`). Some routers put their own private address on visitors from outside, and
  then everyone looks local. Settings shows how the hub sees the current visit; open it once from a phone on mobile
  data. If it says "church network", the switch must be off. A laptop on that phone's mobile data shows the whole page.

## 6. Where a private deck could leak

This is the main work, and the reason private files come after accounts. Today every signed-in browser holds the whole
library, and many answers name decks. **No deck may be called private until every row is done.**

| Place                                                                            | What it does today                                         | What it must do                                                                       |
| -------------------------------------------------------------------------------- | ---------------------------------------------------------- | ------------------------------------------------------------------------------------- |
| `/library/snapshot`, with and without `since`                                    | Sends every deck, folder, song and media item              | Only what the person may see; a full snapshot when their access changed after `since` |
| `library.delta` (`broadcastLibrary`, `apps/hub/src/ws.ts`)                       | Sends each changed deck to every signed-in socket          | Goes to its audience; whoever loses access gets "deleted"                             |
| `/presentations/:id` and all below it                                            | Any editor: revisions, comments, links, pictures, reimport | The share's level, on every route                                                     |
| `copyOf`, `fonts-from`, "Slide from another deck"                                | Read a second deck by id                                   | The same check on the second deck                                                     |
| `/files/:hash`                                                                   | Any signed-in session, any file                            | A file of a deck they may see (`file_refs`), or of the shared media and fonts         |
| Saving a deck                                                                    | May name any media item or file                            | Only what the person may already see, or naming a file would be a way to open it      |
| Media                                                                            | One list for all; an import adds its pictures              | A deck's pictures stay with the deck until someone adds them to the shared media      |
| Folder names, "in use by …" messages, `/jobs`, slide locks                       | Name decks and folders                                     | Leave out, or count without naming, what the person may not see                       |
| Playlists and Go live                                                            | Resolve any deck                                           | §4.4                                                                                  |
| Links to a deck                                                                  | End when the edit PIN changes                              | End when their maker loses the deck or is suspended                                   |
| The library copy in the browser (`LIB_KEY`, `core/engine.ts`) and unsaved drafts | One for each hostname, kept after signing out              | One for each person, deleted at sign-out; never opened for someone else               |
| Diagnostics export                                                               | Names decks                                                | Leaves out private titles                                                             |

The doors for guests, added in 0.40.0, follow the same rule (`apps/hub/test/guest-access.test.ts`):

- **A code for another computer** is its maker's: only they see it, its code and the deck's title, and end it. It stands as a
  link does, only while they may open the deck, and gives the notes only of someone who may read them. A new edit PIN ends those
  a PIN made; signing a person out everywhere ends theirs. "End" on the room computer ends it on the hub, and its browser keeps no
  picture. A code that nobody used makes room for a new one; a computer that is showing the deck never does.
- **Every door ends with whoever opened it** (`apps/hub/src/guestdoors.ts`): links to a deck, codes, drop-off links and the
  passes of TVs. A new edit PIN ends those a PIN made; signing a person out everywhere (not "everywhere else"), suspending or
  removing them ends theirs. A drop-off link stands while its maker could make one, and a TV shows a deck while whoever began the
  show may see it. What was sent by a link that ended stays in the inbox.
- **Drop-offs** have one inbox for everyone in Decks. What a submission became is not everyone's: that deck and the link's folder
  are told only to who may see them, and a newer version goes into the deck only by someone who may change it. A guest's deck
  brings words, shapes and its own pictures: no cues, no clips, and no picture of the library that its taker may not open.
  Its pictures (PNG, JPEG, WebP, GIF; 20 MB each, 300 MB a link) wait in `dropoffs/` of the data directory, apart from the
  library's files (`apps/hub/src/guestpictures.ts`). Until somebody accepts the deck only the inbox opens them, and only with the
  deck they came with; then they are media of whoever accepted it, seen by those who may see that deck. They go when the
  submission is dismissed or its link is cleared away. They come in pieces of at most 512 KiB, so the front door still reads
  what strangers send whole, in small bodies. What nobody has looked at stays when its link ends.
  Accepting names the version that was looked at: when the guest sent another since, the hub refuses (`newer_version`) and that one
  is shown. One that is accepted cannot be accepted again, as that would undo what was done to the deck since.
- **An edit link** changes the words of one slide, in any of its text boxes, and can add one box where it has none to type in.
  All else of the slide stays as it is stored, a guest can name no picture or file, and words that somebody changed meanwhile
  are not typed over. The new box has the font and colour of a new text box in the editor, and an outline over a picture
  (`decks/guest/newWords.ts`): the link names the look of such slides.

How it is kept right:

- **One rule, in one place.** A new `apps/hub/src/access.ts` answers "may this person view or edit this?". The library
  process puts the audience on every change it announces, so the live process needs no rule of its own.
- **Closed unless opened.** Every route declares what it checks, and the hub does not start if one does not, as with
  access and caps today (`checkRouteAccess`, `apps/hub/src/http.ts`).
- **A stranger test.** It goes through the full list of routes, sockets and messages as a person with no access and
  looks for the private deck's id, title, folder and files. A new route fails until it is in the list. The pattern is
  `apps/hub/test/phones-routes.test.ts`.

What private does not mean: whoever administers the NAS can read the database and the backups, which are not encrypted.
The Share window and the People page say so.

## 7. Data

New tables beside today's, from migration 20 on. Owners and shares are not written into a deck's own data, which goes
to everyone who may view it and which older builds check.

| Table                   | Holds                                                                                                                                                         |
| ----------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `users`                 | Name, address shown, Decks, Booth, admin, active or suspended                                                                                                 |
| `identities`            | Google's `sub` and address, and the person it belongs to                                                                                                      |
| `invitations`           | Address or hash, the access and teams it carries, expiry, who used it                                                                                         |
| `user_sessions`         | Hash, person, device name, sign-in and end dates, cap                                                                                                         |
| `teams`, `team_members` | Name; who is in it. `team_roles` beside it: who manages it, and what they were not told yet                                                                   |
| `owners`                | Deck, folder or media item, and its owner (none: the church)                                                                                                  |
| `shares`                | Deck, folder or media item; person, team, Booth or everyone; view or edit                                                                                     |
| `booth_computers`       | Name, hash, who set it up, last seen, retired                                                                                                                 |
| `access_log`            | Sign-ins (the first one apart), refusals, PIN unlocks, Google accounts added and removed, links to a deck made and ended, changes to people, teams and shares |

People's sessions have a table of their own for the reason `capped_sessions` has one: an older build does not find them
and asks for a sign-in.

**Moving over.** Every deck that exists becomes the church's, shared with everyone in Decks and with Booth, both as can
edit. Songs, media and playlists stay Booth's. Nobody loses anything on the day of the update. An admin can give a deck
an owner, who can then make it private.

**Going back to an older version.** An older build ignores the new tables and would show private decks to anyone with the
edit PIN. So phase 1 already adds a check that a build refuses a database marked "needs a newer ordo", and phase 3 sets
the mark with the first private deck. Builds before phase 1 do not have the check: the release notes must say not to go
back to them. When the edit PIN is retired, its hash is replaced and not deleted, since a build that finds no PINs
offers first-run setup to whoever arrives first.

**Restoring a backup** can bring back a removed person, share or invitation. A restore ends every person's session, link
and invitation (deck links end already, `apps/hub/src/backup.ts`), and shows admins the list of people to check. Booth
computers and the PIN keep working, since a restore may happen on a Sunday.

## 8. Phases

Each phase is a release that can stay in use. The PINs go on working beside the accounts: the operate PIN away from the
booth until an admin switches that off (phase 2), the edit PIN until phase 5. From phase 3 a PIN session, whichever PIN
and app, gets only what is shared with Booth or with everyone.

| Phase | Outcome                             | Contents                                                                                                                                             | Gate                                                                                                                                        |
| ----- | ----------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------- |
| 1     | People sign in with Google          | §3; People page, invitations, admins; Booth none, prepare or run; real names in history and slide locks; the version mark of §7. Nothing private yet | Two people sign in on a PC, an Android phone and an iPhone, installed and not; a refused person knows what to do; a service with Google off |
| 2     | The booth opens with its PIN        | §5; the Decks-only account is no longer sent songs, playlists and booth settings (in phase 1 Decks only hides them)                                  | A service with the internet unplugged, starting from a locked booth; the PIN tried from mobile data                                         |
| 3     | Private decks, and Share with Booth | §4.2, §4.4, all of §6                                                                                                                                | The stranger test, an outside review of it, and a Sunday with a deck shared, corrected and unshared                                         |
| 4     | Teams and shared folders            | §4.3, folder shares, handing over a person's files                                                                                                   | Two teams share a folder; someone moves from one team to the other                                                                          |
| 5     | The edit PIN is retired             | The edit PIN's hash replaced (§7); one PIN left, for booth computers                                                                                 | Four weeks in which nobody used the edit PIN (`access_log`)                                                                                 |

Phase 3 is the largest. Phases 1 and 2 are useful without it: they already end shared PINs for work from home.

Without the Google settings the hub has no accounts and stays as it is today, PINs only. A venue that wants no accounts,
the soak runner and most of the tests rely on that. `ORDO_ACCOUNTS=on` turns accounts on without Google; only the demo and
the tests use it.

### 8.1 The Pages demo

The demo ([design/26](26-pages-demo.md)) runs the real hub inside the visitor's browser, so most of this comes with it. It
does not use Google: a static site has nowhere to keep a client secret, and a demo should not ask for a real identity. It
also never shows a copy of Google's sign-in page. It has **sample people** instead.

- **Two people at once.** Booth opens as the booth computer, and Decks as Maria, a speaker with Decks only. The rule shows
  without any explanation: Maria's private deck is not in Booth, and after **Share with Booth** it is.
- **Switch person**, in the demo dialog: Maria; Ben, who prepares playlists and leads the Youth team; Ruth, the admin, for the
  People page. Signing out leads to the same choice, with a line saying that a church's own hub asks Google here.
- **Sample content** (`apps/demo/scripts/seed.ts`): the sermon that exists, as Maria's and shared with Booth; a private draft of
  Maria's; the team Youth with a shared folder; everything else stays Booth's.
- **No way in is added to the real hub for this.** The demo has a root shell in its own machine. A new command,
  `node main.js signin <address>`, prints a one-time sign-in link there, and the demo opens it when a person is first
  chosen. Making a link takes that shell and cannot be asked for over the network; the link works once, for ten minutes. A church has the same command on the NAS, for the day Google or
  the only admin's account does not work. Ready-made sessions in the published demo would not do: they end after 90 days,
  and the site may stay up for longer.
- **One cookie jar for each person.** Today the demo has a single jar for Booth and Decks (`apps/demo/src/vm-host.ts`). Each
  request has to say which app it is from, because the apps' workers make requests too and have no page address.
- **The simple demo** (the service-worker hub, for browsers that cannot run the machine, and for pull request previews) keeps one
  visitor who sees everything. Sharing with people and teams says "needs the full demo", as links to a deck say today. A
  second copy of the access rule there would be one more place to get it wrong. So sharing cannot be tried in a pull request
  preview, only in the full build or once merged.

| Phase | The demo                                                                                                                                                |
| ----- | ------------------------------------------------------------------------------------------------------------------------------------------------------- |
| 1     | No change for a visitor. The `signin` command is built                                                                                                  |
| 2     | The demo sets itself up as a booth computer at start; without that its own PIN sign-in stops working. "Lock now" can be tried, with the PIN on the page |
| 3     | Maria, Ben and Ruth, the private draft, Share with Booth                                                                                                |
| 4     | The team Youth and its folder                                                                                                                           |

A new version of the demo starts afresh in each browser, as today, so no visitor's data has to be moved over.
`e2e/pages-demo-vm.spec.ts` follows the draft: absent in Booth, shared in Decks, present in Booth.

## 9. What the church sets up once

1. A Google Cloud project owned by an account of the church, with a second person as owner.
2. The consent screen: External, only `openid email profile`, then "In production". Left in Testing, only 100 listed
   people can sign in. As far as Google's pages say, these three need no review; without its optional brand check the
   screen shows the address and not a name and logo.
3. A Web client with these return addresses, exactly (the third for signing in on the bare domain):
   `https://op.<venue>.synology.me/api/v1/auth/google/callback`,
   `https://decks.<venue>.synology.me/api/v1/auth/google/callback` and
   `https://<venue>.synology.me/api/v1/auth/google/callback`.
   Google requires a domain on the public suffix list; `synology.me` is on it.
4. `ORDO_GOOGLE_CLIENT_ID`, `ORDO_GOOGLE_CLIENT_SECRET` and `ORDO_ADMIN_EMAILS` in the hub's environment on the NAS.
   Not in the database, so they are not in backups. Google shows the secret once.

For development Google accepts `http://localhost:<port>`. `http://op.localhost:8080`, the address in use, is not among
what it documents, so development uses the pretend Google of the tests.

## 10. Open questions

Each has a default the plan assumes. None blocks phase 1.

1. **Does the church use Google Workspace?** It could let a whole domain in without invitations. _Default: no;
   everyone is invited._
2. **Someone without a Google account.** _Default: a deck link for looking and commenting; no second kind of sign-in._
3. **Booth's share: edit, or only use?** _Default: edit, and the owner can choose use only._
4. **May admins open private decks?** _Default: no. They can hand one to a new owner, which the access log records._
5. **May people who can edit a deck also share it?** _Default: no, only the owner. They can make a copy._
6. **Who makes teams?** Anyone with Decks, who is then its first manager (owner, 2026-12-25; it was admins only).
7. **The PIN from the church network.** _Default: on at first, after the check of §5; off when the church is ready._

## 11. Risks

| Risk                                                  | What limits it                                                                                 |
| ----------------------------------------------------- | ---------------------------------------------------------------------------------------------- |
| A private deck shows up somewhere it was not expected | §6: one rule, closed unless opened, the stranger test, and nothing called private before       |
| A sermon deck was not shared, and it is Sunday        | "Not shared with Booth" in the playlist and the readiness check; the service goes on           |
| The booth cannot be opened                            | PIN without the internet; the church network switch; no timed lock during a service            |
| Google closes or loses the client                     | People signed in stay in; the booth does not use Google; 90-day sessions keep the client used  |
| The only admin leaves or cannot sign in               | `ORDO_ADMIN_EMAILS`; the last admin cannot be removed; `node main.js signin` on the NAS (§8.1) |
| Filtering for each person slows the hub               | Audiences computed once for each change; people with the same access share one message         |
| Sharing becomes too much for volunteers               | Four choices in one window: a person, a team, Booth, everyone                                  |

## 12. Documents to change with each phase (design/24)

| Phase | Documents                                                                                                       |
| ----- | --------------------------------------------------------------------------------------------------------------- |
| 1     | ADR 0025 (accounts with Google; supersedes 0010); prd/09; design/12, 13, 21, 22; `deploy/README.md`             |
| 2     | A record for the booth computer; design/15, 17, 21 and 26; design/31 W8                                         |
| 3     | A record for owners and shares, amending 0022; prd/11; design/11, 12, 13, 21 and 26; design/31 §1.1, W10 and §7 |
| 4     | prd/11; design/11, 21 and 26                                                                                    |
| 5     | prd/09; design/21 and 28 §3.2                                                                                   |

## 13. As built: phases 1 to 4 (0.21.0)

Decision records: [0025](../adr/0025-accounts-with-google.md) (people), [0026](../adr/0026-the-booth-computer.md) (the booth),
[0027](../adr/0027-owners-and-shares.md) (owners and shares). [design/21](21-security.md) explains how each part is secured, and
`deploy/README.md` §6 covers church setup.

Decided while building:

- **Go live leaves out a deleted deck too** on a hub with accounts, not only one that is not shared: an owner who deletes their own deck
  must not stop Sunday's service. The banner says "Not shared with Booth, so left out of this service" or "No longer in the library, so
  left out of this service" (`LEFT_OUT_REASON`, `packages/domain/src/goLive.ts`), and says after which item it was, never its own title.
- **What Booth has always stays reachable.** The church's things keep a share with Booth or with everyone. Giving a deck to the church
  shares it with Booth, and whoever gives a deck away can still edit it until the new owner ends that.
- **A change of access is told even when the library process ends in that moment.** What the items granted before, and whose teams changed,
  is written with the change (`access_untold`) and taken out once the open apps were told. The next process tells what is left, so no page
  goes on showing a deck that was taken away while the hub was restarting.
- **What counts is the moment Go live is pressed**, whichever copy the service starts from: the library's, the one prepared a minute
  before, or the hub's saved copy while the library is away. The live process asks `ordo.db` itself. Only when that file cannot be read, or
  is a new one that knows nothing of the playlist, does the saved copy go live as it is: the service comes first, and Booth
  had what is in it.
- **An admin can hand somebody's files to themselves**, and so read them. It is one line in the access log, and the People page and the
  question say it.
- **An admin may shut somebody out during a service**, by Suspend, Remove, "Sign out" or taking Booth: run away. The page asks first when a
  service runs and the person has Booth: run, since it may be they who run it. What runs out by itself never ends under a service.
- **"Share with Booth and add" gives "can edit"**, as §4.4 has it. The Share window offers "Can view" and "Can edit" for Booth like for
  everyone else and picks neither.
- **An address invitation lasts 90 days.** Wrong secrets of links and invitations are counted apart from wrong PINs, so nobody can lock
  the booth's PIN by guessing links.
- **Stricter PIN rules end the PIN sessions opened elsewhere**, and are refused while a service is live.
- **A picture is deleted only when nothing uses it.** When a deck that the caller cannot see uses it, the answer says how many and not
  which, and forcing it is refused.
- **A picture or clip that stands in a playlist by itself** is not looked at again at Go live, only decks are.
- **Everyone with Decks may look at Booth's songs, to copy them into a deck** (design/31 §4.8; decided by the owner, 2026-12-25). They
  see all of a song that Booth has, find it only in the "Song" window, and change none of it. A deck that becomes a song can so be read
  by everyone with Decks, and the button that makes it one says so. Which songs a running service holds is still told to Booth only.
- **Songs are always Booth's**, from whichever app they are made. A deck becomes a song only after it was shared with Booth, and then keeps a
  share with Booth of its own: nobody can take a song out of Booth (409 `last_share`), it is made slides again first. Restoring an
  old version that was a song gives slides, unless Booth has the deck.
- **The mark that keeps older builds out** is set with the first private deck, folder or picture.
- **A booth computer that was retired stays retired** after a backup is restored over the library it came from (one that shares at least
  one person or booth computer with it). On a new disk all of the backup's booth computers stay, and each asks for the PIN. The
  restore prints that the PINs are those of the backup.
- **Booth learns whose a deck is, never what it is called.** For a deck in a playlist that Booth may not have, the check answers its
  owner's name, so the page can say "Ask Maria to share it with Booth". Only the owner sees the title there.
- **Left out by this computer alone.** When the hub is unreachable and the booth computer starts the service itself, it cannot tell unshared
  from deleted, and says "Not shared with Booth, or deleted".
- **Fonts.** Anyone in Decks may add a font: it changes only decks that name it. Removing one, or choosing a stand-in for a missing one, changes
  every screen and needs Booth.
- **An admin sees and removes a person's Google accounts**, but not the last one, which ends that person's sessions. Others see one address, that of the
  first account. The Share window finds a person by any of their exact addresses (`POST /share-targets`); nobody is
  given the others.
- **Few places for Google's answers**: eight sign-ins at once may wait for Google, six from one network, and fewer for a network whose codes Google
  refused, so a flood of made-up ones keeps nobody out.
- **A team is changed by who joins and who leaves**, never by a whole list, and a person's teams likewise. An admin's window may be
  a quarter of an hour old; whoever came in by an invitation meanwhile stays in.
- **Lock and Sign out reach the other tabs at once.** The process that answers closes every socket of that session, also while the
  library process is away, so no tab left open can move the service. Without accounts a session's sockets close within 30 s, as before.
  The tabs of one browser also tell each other, so it works without the hub.
- **"Sign out" waits five seconds for the hub.** Then the page goes, and the hub is told as soon as it answers, before anyone
  can be taken for the person who left.
- **The booth computer that was signed out opens like one that was locked** when the hub is dead: with "Open without the PIN", to
  run a service. Without the hub it always opens to run one, whichever PIN was typed last (§3.4).
- **A show is the browser's, not one tab's.** Every tab knows that one runs. What it needs stays on the computer until it is over, also when
  its person's sign-in has ended, and whoever signs out in another tab is asked first. A PIN typed over a person's page ends their show and
  deletes what they had not saved: the page says so before a PIN can be typed.
- **After a reconnect the page asks who it is.** Access that was taken away while a laptop slept is noticed then, or at the first save that is refused.
- **Removing a person** ends what they were importing. A copy or an import whose folder is gone, or takes nothing from its maker anymore,
  is made without a folder.
- **What stays on a shared computer.** When a sign-in to Decks ends by itself, the library copy goes as soon as the hub has said so; unsaved
  work waits for the same person, 14 days at most, and goes when somebody else signs in. A show ends with signing out
  ([design/15](15-operator-app.md)). The tick "Keep me signed in" is off whenever the sign-in page opens, also for who had it before.
- **Wrong PINs typed on the booth computer are counted for it alone**, so nobody else can lock it out.

What someone without access can still notice: that an id was used before (it says nothing about what, and ids cannot be guessed).
A file that somebody opened while they had access may stay in their browser's cache.
