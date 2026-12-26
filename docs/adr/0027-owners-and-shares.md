# ADR 0027: A deck has an owner and shares, and one rule decides who sees it

Amended by [ADR 0029](0029-decks-that-belong-to-a-team.md): teams own decks too, and nothing is "the church's".
Amends [ADR 0022](0022-links-to-one-deck.md) and [ADR 0010](0010-security-public-hub.md).

## Context

Every signed-in browser held the whole library. A speaker's unfinished sermon was in everyone's list and could be put on the
screens by mistake. "Private" had to mean that the hub does not reveal the deck exists, in any answer, to anyone it is not
shared with, while a service never stops because somebody changed their mind.

## Decision

1. **A deck, folder, or kept media item has one owner or is the church's.** Made in Decks it is its maker's and private; made in
   Booth it is the church's and shared with Booth. What existed before is the church's, shared with Booth and with everyone in Decks.
2. **It is shared with a person, a team, Booth, or everyone in Decks**, to view (and comment) or to edit. A folder's shares hold for
   everything in it. Access is the sum; nothing takes access away but ending a share. **Whoever can edit it shares and moves it**
   (since 0.24.0; until then only its owner), and the owner is told afterward. Only the owner deletes it and gives it away. A right
   to edit that comes from Booth alone does not count: the Booth PIN is shared by many and has no name.
3. **One rule, in one place** (`apps/hub/src/access.ts`), in the library process. Changes leave it with their audience, so the
   live process sends and does not decide. Owners and shares are beside a deck, never in it: a deck's data goes to all who may view it.
4. **Closed unless opened.** Every route says what it checks, or the hub does not start. What may not be seen is answered as what
   does not exist.
5. **Booth has what is shared with Booth**, whoever is signed in there. The hub looks when a deck goes into a playlist and again at Go
   live. A deck that Booth lost, or that its owner deleted, is left out with a word about it, and the service starts. A running service
   keeps the copy it began with.
6. **Booth can take a deck out of Booth and cannot delete it.** The owner hears of it before they take a deck away that a playlist uses.
7. **Images and files stay with their deck** until someone adds them to the shared media. A save may name only what its author may
   already open; otherwise naming a file would open it.
8. **Nothing gets lost.** The church's things always keep a share with Booth or everyone. A deck given to somebody leaves its former
   owner able to edit until the new owner ends that. When someone leaves, an admin hands all their files over without being told their
   names; it is in the access log.
9. **Links to a deck** end when their maker could no longer make them: they cannot edit the deck anymore, or they are suspended. This is
   checked on every request so revoked access takes effect immediately.
10. **A database with a private deck is marked**, and a build that does not know what private means refuses it.

## Consequences

- An admin sees no private deck, but could hand somebody's files to themselves. The log shows it. Whoever runs the server can
  read the database and the backups.
- `since` is no longer enough for a library copy: after a change of access the hub sends it whole.
- The stranger test (`apps/hub/test/private.test.ts`) goes through every route, socket, and message as somebody with no access. A new
  route fails until it is in its table.
- Songs, playlists, and shared media stay Booth's. Everyone with Decks may look at a song to copy it into a deck (ADR 0024).
