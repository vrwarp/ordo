# ADR 0033: Drawn countdowns

Status: accepted. Date: 2026-12-27. The design is [design/38](../design/38-drawn-countdowns.md).

## Context

Most of the owner's decks open with a link to a countdown on the web, and the playlist's own countdown is a small one in a
corner. The owner asked for countdowns that ordo draws, in the way of the generated backgrounds ([ADR 0023](0023-generated-backgrounds.md)):
twenty of them, each with numerals that never move while they count and an ending of its own, for a length or to a time of day.

## Decision

1. **A drawn countdown is a picture with its recipe attached** (`Media.countdown`, `CountdownSpec`), as a generated background is.
   The operator's browser draws two stills and uploads them as one item: with the starting time, for lists, pages and exports
   (`original`), and without numerals, for the screens (`delivery`).
2. **A screen that cannot draw it shows no time**, never one that stands still. That is why there are two stills.
3. **People do not meet it as a background.** It is stored in a slide's `backgroundMediaId`, because it lies behind everything and
   fills the slide, and a deck then needs nothing new to be shown, copied, exported or shared. In the editor it is inserted, chosen, set and deleted
   like an object. What the slide had before is kept in `backgroundBefore` and comes back when it is deleted.
4. **In a playlist it is a timer item** with a `mediaId`. Timers can count for a length now too (`countdownFor`).
5. **The time follows from when it came up**, on the hub's clock. Every screen works it out alike and one that joins late is right.
   Consecutive slides with the same item go on counting; an item with other settings, or coming back, starts again.
6. **It does not depend on `settings.motion`.** That switch is about backgrounds that move; a countdown is asked for as one.
7. **Settings are never changed in place.** Another length is another item of the library, because another deck may use this one.
   The same settings give the same item.
8. **Each showing is drawn differently** (the owner, 2026-12-27, in place of a button for it). The live state holds the number of the
   drawing, not each screen and not the time it came up: the next countdown's first picture is on the screens before its GO.

## Consequences

- The hub, the service cache and the importers learned one field, and there is no migration.
- A version from before shows the picture without numerals on a slide. It does not know a timer for a length and refuses to save a
  playlist that has one, so going back means restoring a backup from before, as with ADR 0032.
- The library gets an item for every setting used. They are named by what they count ("Tide line, 5:00").
- The numerals are outlines in the source, so no screen waits for a font (`packages/renderer/src/countdown/FONTS.md`).

## Alternatives

- _An object on the slide._ It would have needed drawing between a slide's objects, on screens that hold a slide as one picture, and
  handles that mean nothing for something that fills the slide.
- _A video for each._ One file per length, none for a time of day, and a wrong time after any pause.
- _Listing them among the backgrounds._ Nobody looks for a countdown there (the owner, 2026-12-27).
