# ADR 0030: changes made on a phone wait on the hub until Done

Status: accepted (the owner's plan in [design/28](../design/28-mobile.md) §17.4; the points marked "by default" follow
the proposed answers of its §12, which the owner has not answered yet). Date: 2026-12-26. Builds on ADR 0027.

## Context

Decks on a computer saves by itself. On a phone a change is made in a minute between two other things, by a thumb, and
often not finished. design/28 §17.4 therefore keeps a phone's changes out of the deck until its person says Done, and
wants them to be there on every device that person signs in on. The operator already keeps unsaved work in a journal in
the browser; that is one device, and it goes when somebody signs out.

## Decision

- **One draft for each person and deck, in the library database** (`deck_drafts`, migration 23): the whole draft, the
  version it was made from, whole, and a number that goes up with each save (`draftRev`). A save names the number it goes
  on from; another device's save in between is a 409, and the page puts the two together. The version it was made from is
  kept with it, since the history may let go of it first.
- **It is that person's alone.** No route gives it to anyone else, an admin included. The files it uses are kept
  (`draft_refs`) for as long as it waits. If the deck is deleted or taken from them they get back the lines they wrote,
  and nothing else of the deck.
- **It goes in only with a save its person asks for.** `PUT /presentations/:id?draft=<n>` stores the deck and drops the
  draft in one transaction. It is an ordinary save: the same access, the same 409 and 423, and a version of its own in
  the history. While the deck is in the live service the draft waits, and it does not go in by itself afterwards.
- **A sign-in with a PIN has no drafts on the hub**: there is no person to keep them for. The changes stay in the journal
  of that phone, and the page says so.
- **On a computer** the deck opens as it is, with a line over it: put it in, look at it, discard it. Decks on a computer
  still saves by itself; what is typed there is no draft.
- **Booth is told before a service** (by default): the readiness line and one question at Go live name the person and the
  deck. A deck that is not shared with Booth is named by its place in the playlist only (ADR 0027). It is a warning; Go
  live is one click further.
- Limits: 20 drafts a person, and 90 days without a change, after which one is removed.

## Alternatives

- _Only the journal in the browser._ Loses the change with the phone, and a computer cannot show it.
- _A draft as a hidden copy of the deck._ It would need an owner, shares, a place in lists and in search, and rules to
  keep it out of all of them.
- _Saving by itself, as on a computer._ A half-typed line on a phone would be in the deck, and perhaps on a screen.

## Consequences

- The database backup holds drafts, as it holds decks.
- Presence and slide locks do not see a waiting draft: a slide may be changed by somebody else meanwhile. Done then keeps
  both versions, as Decks does for two people.
