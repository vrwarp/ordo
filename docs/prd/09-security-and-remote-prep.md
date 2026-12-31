# PRD 09: Security and remote preparation

The hub is published on the internet through the Synology DSM reverse proxy on the
venue's synology.me hostname so volunteers can prepare from home. The security model
must hold on a public address from M1.

## Two ways to sign in

A hub has PINs. When the church sets up Google (`deploy/README.md`, section 6), people also have accounts
([ADR 0025](../adr/0025-accounts-with-google.md)). Without it a hub works with PINs alone, as below.

### People

- A person signs in with Google. Nobody signs themselves up: an admin invites them by address, link or QR code, and chooses what
  they may open. A refused person sees the address they used, whom to ask, and how to use another one.

| Access         | Gives                                                                                                                                    |
| -------------- | ---------------------------------------------------------------------------------------------------------------------------------------- |
| Decks          | Decks: own files, what is shared with them, and Booth's songs to copy. No playlists or booth settings                                    |
| Booth: view    | Plans, words and slides, for musicians; no notes or comments of decks. Changes nothing (ADR 0031)                                        |
| Booth: prepare | Songs, media, playlists, and the decks that Booth has. Cannot go live                                                                    |
| Booth: run     | Also Go live, outputs and settings                                                                                                       |
| Admin          | People, teams, invitations, booth computers and backups. Always has Decks. Sees no private deck, but can hand somebody's files to anyone |

- "Keep me signed in" lasts 90 days. Without it, 12 hours, and nothing of the library stays on the computer afterward. Each
  person sees where they are signed in and can end it; an admin can end anyone's. Suspending somebody ends all of theirs at once.
- A sign-in does not run out under a running service. An admin can end one at any time, and is asked first when a service runs that may be theirs.
- A deck is private until its owner shares it, and then whoever can edit it can share it on: [prd/11](11-presenting-decks.md) "Whose deck it is".

### The booth computer

- A computer is made the booth computer once, in Settings. From then on it opens with the operate PIN, which is the booth's, also
  without the internet ([ADR 0026](../adr/0026-the-booth-computer.md)). In a locked room the PIN can be switched off.
- An admin chooses where the booth's PIN counts: everywhere, or only on booth computers, with or without the church network. Where
  it does not count, it is answered like a wrong one.
- "Lock now" is always there. Locking after a time is off at first and never happens during a service.
- A PIN opens what Booth has. It opens no private deck, no people and no backups.

## Roles and credentials

| Role    | Grants                                                                | Credential                                                |
| ------- | --------------------------------------------------------------------- | --------------------------------------------------------- |
| Operate | Operator view, live control, launching outputs, stage tools, settings | Operate PIN, or a person with Booth: run                  |
| Edit    | Library, editor, playlists, imports, media upload; no live control    | Edit PIN, or a person with Booth: prepare                 |
| Decks   | Decks only: own files and what is shared with them                    | A person without Booth                                    |
| Output  | An output or stage window: receives live state and media only         | Per-output token in the URL, issued by the hub, rotatable |

- PINs are at least 6 digits, stored hashed on the hub, set during first-run setup and
  changeable by the Operate role.
- A PIN session lasts 12 hours on the booth computer (remembered device) and 1 hour elsewhere,
  renewed on activity. Sessions are HTTP-only, Secure, SameSite cookies.
- A phone's session is capped (design/28 §3.2): whatever PIN matched it is an edit session that can look at
  everything and make light changes (presentations, plans, uploads, media names and tags, restores), never
  delete, change settings, fonts or themes, import, or run a service. It is never remembered (one hour,
  renewed on activity) and ends when the PIN it signed in with changes. The cap protects the phone's cookie,
  not the PIN: anyone who knows the operate PIN can still use it at a computer.
- Rate limiting: 5 failed PIN attempts per IP per 15 minutes, then a lockout of 15 minutes
  with a clear message. Attempts are logged. The hub-wide limit (50 per 15 minutes) counts only attempts from
  the internet and never locks out a device on the church network (design/28 P0).
- Phones (design/28 P0): Settings → PINs and phones has "Phones are used during services", off by default. Phones can
  sign in either way (they look at everything, never run a service); on, videos and
  other slow jobs uploaded during a service wait until it ends, and the hub accepts changes only from ordo
  pages that are up to date (a tab left open across the upgrade is told to reload). Turn it on for the
  rehearsal service with phones in use.
- Output tokens are long random strings embedded in the output URL that the operator app
  generates when launching. Opening an output URL without a valid token shows nothing.
  Tokens can be rotated from settings, which relaunches outputs.

## Editing from home

- The edit role can do everything in the library except touch the live playlist and the
  presentations it references, which are locked while a playlist is live.
- Concurrent editors: last save wins with a revision created for every save; the editor
  warns when the presentation changed since it was opened and offers to reload.
- Uploads from home are transcoded on the NAS and appear when done.

## Transport

- TLS terminated by DSM's reverse proxy using the DSM-managed wildcard certificate.
- The hub trusts `X-Forwarded-*` headers only from the reverse proxy's address.
- Strict security headers on every page: `Origin-Agent-Cluster: ?1`, CSP limiting scripts
  to self, `Permissions-Policy` allowing only what each role needs (HID and MIDI on the
  operator origin, full screen and window management on outputs), HSTS.
- WebSocket connections carry the session cookie or the output token; unauthenticated
  sockets are closed after the first message.

## Data

- No analytics or external calls from the booth computer. The hub itself asks Google for a font when one is added, and who somebody
  is when they sign in. ordo asks Google for a person's address, name and nothing else.
  With Google Drive set up ([design/48](../design/48-google-drive.md)), a page that can import asks Google for its picker, and for the files somebody
  chooses in it; in Booth not while a service runs.
- Backups stay on the NAS; offsite copies are the venue's Hyper Backup configuration.

## Acceptance

- A scanner hitting the public hostname sees a login page and is locked out after five
  wrong PINs.
- An output URL copied without its token renders nothing and logs the attempt.
- The edit role cannot GO, clear or launch outputs even by crafting API calls.
- A person with no access finds no trace of a private deck: not its name, its id, its folder, its pictures or its files, in any
  answer or message of the hub.
- A service is run from a locked booth to its end with the internet unplugged.
- The booth's PIN, tried from mobile data when it counts only on booth computers, opens nothing and is answered like a wrong one.
