# ADR 0025: The booth computer has a key, and its PIN counts there

Amends [ADR 0010](0010-security-public-hub.md).

## Context

The computer in the booth is shared. Asking whoever runs Sunday's service for their Google account would leave that account open in
front of the next person, and would need the internet. A PIN suits the booth, but the hub is on the internet, where the same
PIN opened everything too.

## Decision

1. **"This is the booth computer"** gives the browser a long random key in a cookie of Booth's host name; the hub keeps its hash. An
   admin, or anyone who may run services, sets it up, and an admin can retire it, which ends its sessions.
2. **The operate PIN is the booth PIN.** An admin chooses where it counts: everywhere (the start, as before), or only on booth
   computers, with or without the church network. Where it does not count, the answer is the one for a wrong PIN, so nobody learns
   from outside that a PIN is right.
3. **Making it stricter ends the PIN sessions opened elsewhere**, and is refused while a service is live, as one of them could be
   running it. Retiring one computer works also then, after a warning.
4. **The church network is told by address**, never by a header, and never for an address of the reverse proxy itself. Settings shows
   how the hub sees the visit, because some routers make every visitor look local.
5. **A PIN can be switched off** for a computer in a locked room: its key is enough.
6. **Signing in with a PIN is answered by the live process**, so a locked booth opens while the library restarts. It never waits
   for the database inside a step of the service: it tries again beside it, and says that the hub is busy after three seconds.
   Wrong PINs typed on a booth computer are counted for that computer alone.
7. **Lock now ends the session and keeps the key.** Locking after a time is off at first, and never happens during a service or
   while this computer runs the outputs.
8. **A PIN session opens what Booth has**, and no private deck, no people and no backups.

## Consequences

- Clearing the browser's data removes the key. The church network switch, or an admin, is the way back.
- With the whole hub away, Booth opens from its own copy, as before. Nobody can check a PIN then, so a lock only covers the page.
- Each host name has cookies of its own: a computer set up at one name of Booth is not one at another.
