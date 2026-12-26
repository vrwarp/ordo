# ADR 0025: People sign in with Google; the hub decides what they may open

Amends [ADR 0010](0010-security-public-hub.md): PINs are no longer the only way in. The plan is
[design/34](../design/34-accounts-and-access.md).

## Context

Two PINs stood for the whole church. Nobody could be let into Decks and not into the songs, a leaked PIN was a way in from
anywhere, somebody who left kept it, and a deck could not belong to anyone. Volunteers already have Google accounts; ordo should
not keep passwords. The hub must still run a service without the internet.

## Decision

1. **The hub does Google's code flow itself**, with state, nonce, and PKCE, with no third-party library or external service in between. Only
   `openid email profile` is asked for. The answer comes from Google over the hub's own HTTPS request, so the identity token's
   signature is not checked again; issuer, audience, expiry, nonce, and `email_verified` are.
2. **Google says who somebody is, and the hub says what they may open.** Google is asked at sign-in only. The person, the
   access, the teams, and the sessions are in the hub's database, so a service and everyone signed in go on without Google.
3. **A person is known by Google's `sub`**, not by the address, which can change hands. One person may have more than one Google
   account. Others see the address of the first; an admin sees them all and can take one away, which ends that person's sessions.
4. **Nobody signs themselves up.** An admin invites by email address, by link (14 days), or by QR code (10 minutes). A link or code
   works once, for whoever opens it, who first sees which account joins. `ORDO_ADMIN_EMAILS` names the first admins.
5. **What a person may open**: Decks (yes or no), Booth (none, prepare, run), and admin, which always has Decks. Prepare and run
   are the edit and operate roles that the routes check already. The last admin cannot be removed.
6. **Sessions of people are in a table of their own.** With "Keep me signed in" 90 days from the sign-in, not renewed by use;
   without it 12 hours, and then nothing of the library stays on the computer (while that computer runs a service, it keeps what it needs). An older build does not find them and asks for a
   sign-in.
7. **A way in that needs no Google**: `node main.js signin <address>`, run in a shell on the hub's own computer, prints a link that
   signs one person in, once, within ten minutes. It cannot be asked for over the network.
8. **Accounts are off until they are set up** (`ORDO_GOOGLE_CLIENT_ID` and `_SECRET`, or `ORDO_ACCOUNTS=on` without Google). A hub
   without them is as it was: the same pages, the same answers, both PINs.

## Consequences

- The PINs stay. The operate PIN becomes the booth's ([ADR 0026](0026-the-booth-computer.md)); the edit PIN works as before until
  the church retires it (design/34 phase 5).
- The church has to make a Google project once, and use the client at least every six months, or Google deletes it.
- Without the internet nobody new can sign in. Whoever is signed in stays, and the booth has its PIN.
- An admin manages people, teams, and booth computers, without gaining access to private decks. Whoever runs the server can read its
  database and its backups; the app says so where it matters.
- After a rollback to a build from before accounts, people are signed out and the PINs are what lets anyone in.
