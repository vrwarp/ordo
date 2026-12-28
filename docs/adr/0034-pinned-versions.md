# ADR 0034: A service pins versions; nothing is locked

Status: accepted. Date: 2026-12-28. The design is [design/39](../design/39-rooms-and-versions.md) §6. Replaces the lock of
[ADR 0007](0007-service-cache.md); its closed manifest stays, with the live adjustments of
[ADR 0015](0015-closed-manifest-live-adjustments.md).

## Context

While a playlist was live, it and its decks could not be changed (423). With two services on a Sunday and a third in another room, that
is most of the time in which people prepare: the Chinese service's volunteers practise while the English service is on, with songs both
of them sing. The lock was never what kept a service safe. A Go live already makes a copy of everything the service shows, and the
screens draw from that copy.

## Decision

1. **A service keeps the versions it began with.** A Go live records them (`services`), with every file they name (`pinned_files`) and
   the versions its live fixes are compared with (`pinned_revisions`). Pruning and the collection of files leave those alone.
2. **Everything may be edited, trimmed, moved and deleted during a service.** The pages say that the running service has an earlier version.
3. **An edit never reaches a running service by itself.** Words are fixed on Live, as before. A look saved meanwhile waits for
   **Show the saved looks now** on the Looks page.
4. **Live fixes go into the decks at End service**, merged with what others saved. Where both changed the same words the deck keeps the
   saved ones, and whoever ended the service is told which fixes were left out, with their words.
5. **Imports run during a service**, at the lowest priority. `ORDO_HOLD_IMPORTS=1` makes them wait, for a hub that is too small.
6. **Each service leaves a record**: the copy as it was shown, kept for a year with its files.
7. Refused during a service, still: adding and removing font matches, because a match changes how a running deck would be measured.

## Consequences

- A deleted video takes its space for up to a year if a service showed it.
- A service that nobody ended does not hold up the housekeeping for longer than 12 hours. What it shows stays all the same.
- An edit made during practice shows after End and Go live, or as a live fix.
- Going back to a version of ordo from before this needs the backup made at the upgrade.
