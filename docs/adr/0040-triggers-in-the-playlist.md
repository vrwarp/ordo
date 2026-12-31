# ADR 0040: What happens in the room is said by the sections of a playlist, never by a deck

Status: accepted, built 2026-12-31. Date: 2026-12-31. The design is [design/47](../design/47-sections-and-triggers.md).

## Context

Lights and music could be set on a slide, a section of a song, a background and an item of a playlist: four places, each with rules about the others.
Decks are made by people who know nothing of a room's lights, and are shown on laptops, TVs and by guests, where lights mean nothing. ProPresenter hangs everything
on slides, and an export of one church showed what that costs: seven of its nine services had the wrong stage layout, timer or music somewhere, because a song brings its
macro along into whichever set it is sung.

## Decision

1. **A deck says what a slide looks like. The playlist says what happens around it.** No slide, song or file names a lighting preset, a stage look or music.
2. **A heading can be a section** of a kind ordo knows: Pre-service, Worship, Announcements, Sermon, Post-service, Other. It is set up once for the church and
   changed where one service differs. It runs with the first slide under it, whichever that is.
3. **Underneath is one thing, a trigger**: a list of actions. The live state knows only that. Its reducer runs it, so the hub, the booth without the hub and the demo do the same.
4. **One way out**: a custom trigger, a row of the playlist with the actions chosen by hand, or done as the next item starts. Nothing in the normal way asks about it.
5. **A preset that calls "the next scene" is sent once for each section**, and never on the way back. ordo says when that leaves the desk somewhere else.
6. **What was set before is dropped**, not moved.

## Consequences

- Lights and music can no longer change in the middle of a song or deck. If that is wanted one day, a trigger in the playlist can name a slide of its item; the deck will
  still not know.
- The editor, Decks, phones, guests' decks and the PowerPoint re-import carry nothing of a room any more.
- Lights and music set on slides, songs, backgrounds and items by an older version are gone after the update, as are its action rows. The backup before an update is the way back.
- An import from ProPresenter asks once whether its headings are sections. Until then each trigger slide is a custom trigger.
- The stage layout is one for all stage screens, but for those that keep their own.
