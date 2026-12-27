# ADR 0032: loops are in the playlist

Status: accepted (the owner's decisions of 2026-12-27). Date: 2026-12-27. The design is [design/37](../design/37-playlist-loops.md).

## Context

"Announcement loop" was a type of presentation, beside song and slides. The other two say what a thing is, this one how it is
played. So a deck could not loop before the service and be clicked through in it, all announcements had to be in one deck, and
a deck made as slides could not become a loop.

## Decision

- **A loop is a playlist item** (`kind: 'loop'`) that holds decks, videos and pictures, by reference. It exists nowhere else.
- **A deck is a deck.** The library's loops became decks, and what showed them in playlists became loops holding them: once,
  by the hub, after a backup and never while live.
- **A show from Decks can repeat.** That is chosen for the one show and not stored.
- **All in one release.** A version from before leaves a loop out of the service and refuses to save its playlist, so going back
  means restoring the backup the hub made before the change.

## Consequences

- Whatever asks a playlist for its decks uses `decksOf` or `mapDecks`. A test looks for places that do not.
- Announcements for several services are copied from playlist to playlist ("Copy a loop from another playlist…"). A change in a
  deck reaches all of them, a change of the loop only its own.
- The old kind is still read: from offline copies, drafts, old versions and backups.

## Alternatives

- _A switch on the deck._ One deck still could not be both.
- _A mark on neighbouring items._ Music and countdown would have no owner, and dragging one out would split the loop.
- _Loops saved in the library._ One more thing with a page, sharing and a trash. It can be added on top of this; it would be hard to
  take away.
