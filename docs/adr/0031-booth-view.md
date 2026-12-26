# ADR 0031: a view level in Booth, for musicians

Status: accepted by default (the owner's plan in [design/28](../design/28-mobile.md) §17.2 left the choice open; it was made
while building and the owner has not confirmed it). Date: 2026-12-26. Builds on ADR 0025 and 0027.

## Context

Musicians want the plan, the order of each song and its words before Sunday. Until now whoever could open Booth could change
everything in it. design/28 §3.2 had proposed a PIN for viewing, from before there were accounts.

## Decision

- **Booth access is none, view, prepare or run.** `view` is set for a person, as the others are. An older hub reads the
  word as none, so after a rollback these people are shut out and not let in further.
- **The hub enforces it twice.** The person's session in Booth has the cap `view`, so no route that changes something takes
  it. And the access rule (`levelOf`) gives them at most `view` of what Booth has, so their session in Decks, which has
  every cap, changes nothing of Booth's either.
- **Notes and comments of a deck stay with those who made it.** For a deck that they see only through Booth, the hub leaves
  out `Slide.notes` and the comments (`onlyLooks`, `withoutNotes`), in lists, single answers and change messages. Notes of
  songs stay in.
- **They get the phone's pages on every device.**

## Alternatives

- _A view PIN._ One secret for a whole band: it cannot be taken from one person, and it is passed on. It would also serve
  churches without accounts; it can still be added.
- _A share of each plan by link._ Somebody has to send it every week, and the library stays closed.
- _The computer's pages with everything disabled._ Every control of every page would have to know.
