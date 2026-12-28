# ADR 0036: Music playlists

Status: accepted. Date: 2026-12-28. The design is [design/41](../design/41-music-playlists.md).

## Context

A loop could play one sound file. Churches play several songs before and after a service, the same ones for weeks, and somebody at the
booth wants to skip one or have it fade out.

## Decision

1. **A music playlist is a thing of the library, not of a service.** It is made once, and playlists refer to it.
2. **It is a settings document**, not an entity with a table of its own.
3. **A service copies the songs at Go live** and keeps them to its end, as it keeps its decks ([ADR 0034](0034-pinned-versions.md)).
4. **Pre-service and Post-service are loops**, not kinds of their own. They differ from an ordinary loop only in what is filled in, and
   in what the stage says.
5. **The place in the music is a counter and a seed in the live state.** Nobody sends a list or a next song.
6. **Music fades as its loop is left**, unless the loop carries it on through one item more.

## Consequences

- An older version takes `musicId` out when it saves a playlist, so its loops lose their music. Going back means restoring a backup
  from before, as with ADR 0032.
- The whole church has one set of music playlists. There is no folder and no access of its own: who may operate may change them.
- A song that is changed or deleted in the middle of a service is still heard in it.

## Alternatives

- _An entity with a table, a route and a revision of its own._ It would have needed sync, trash, access and history built again for a
  list of a few names.
- _The songs in each loop._ The list would be made again every week, which is what people wanted to stop doing.
- _The player of the screen decides what comes next._ A second screen, a reload or a fallback would not know the song.
