# ADR 0035: A room is a set-up with its own live service

Status: accepted. Date: 2026-12-28. The design is [design/39](../design/39-rooms-and-versions.md) §4, §5 and §8. Builds on
[ADR 0034](0034-pinned-versions.md).

## Context

A hub had one live service, one set of screens and one set of booth settings. A church with an English and a Chinese congregation, a
practice next door and a retreat a few times a year needs several, some at the same moment. Two booths on one hub acted on each other's
service: Next, Clear, mute and End service.

## Decision

1. **A room has a name and its own live service, screens, volume, speakers and lighting.** It need not be a place: "English" and "Chinese"
   are two rooms in one sanctuary. Songs, decks, playlists, themes and looks belong to the church and are the same in every room.
2. **A church with one room meets the word in one place: Settings → Rooms.** Nothing in the booth speaks of rooms until there are two.
   (Changed 2026-12-30. The page was hidden until the second room, which was added from the General page under a heading that did not say
   "room". That was hard to find, and a room is for more than a second congregation: a practice, a youth night, a retreat.)
3. **A computer is for one room**, chosen once and kept in its browser, as are its monitors, MIDI and preview speakers. Each congregation
   has a computer account of its own, so switching accounts switches rooms.
4. **From the second room on, each room has a live process of its own** behind a front door. A crash or a large Go live in one room does
   not hold up a slide in another. With one room the hub runs as before.
5. **A request names its room** (`x-ordo-room`, `?room=`); one that names none means the first. Existing Stream Deck and HTTP set-ups go on working.
6. **At Go live a service is Shared or on This computer only.** The second one needs no hub: it is for a retreat with poor internet.
7. **When the hub is lost, only the computer that has the room's screens takes over.**
8. **Rooms that share equipment warn each other**; they refuse nothing.
9. **What is deleted goes to a trash for 30 days**, playlists and media too, and also on hubs without accounts.

## Consequences

- The front door and a second room take about 160 MiB on the hub.
- The hub restarts once, for some seconds, when the first second room is added or the last one is removed.
- An older build refuses a database with a second room rather than mixing two.
- Anyone who may run services may run any room. There is no permission for each room.
