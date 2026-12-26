# ADR 0029: A deck lives in one place, a person's or a team's, and Delete is the trash

Status: accepted (owner decisions of 2026-12-26). Amends [ADR 0027](0027-owners-and-shares.md), points 1, 2, 6 and 8. The plan is
[design/35](../design/35-team-owned-decks.md), the journeys are [prd/14](../prd/14-team-decks.md).

## Context

- What a team works on belonged to one person, and had to be handed over when they left.
- What was made in Booth belonged to "the church", which meant in fact that everybody with Booth could change and delete it. No page said so.
- "Booth" in Decks was a list of what is shared with it but looked like a place, so Move and Remove there were misread.
- Delete was at once and for good, with the booth PIN too.

## Decision

1. **Every deck and folder lives in one place**: a person's My decks, or a team. The place owns it. A folder and all in it live together.
2. **Booth is a built-in team.** Its people are those with Booth access and the PIN, its managers are the admins. It is no row in
   `teams`: being in a team never lets anyone into an app. "The church" is no owner any more.
3. **Move changes the place, Share does not.** Whoever moves their own deck to a team gives it up, and is told so before. They can undo it
   for ten minutes, as long as nobody moved or deleted it since.
4. **A team's people change, sort, archive, delete and restore** what it owns, and share it. Only its managers move it out, give it away or
   delete it for good. When a member shares it, the managers are told.
5. **Delete puts it into the trash of its place** for 30 days, with its shares, links and playlist entries, so that Restore brings all of it
   back. A deleted team goes there whole, and admins restore it.
6. **What had no owner is Booth's**, for Booth to edit. That includes what only everyone in Decks had until now.
7. **What is somebody else's in a folder that changes hands stays theirs**: it goes to its owner's My decks, shared as before, and they are told.

## Consequences

- A team as an owner is written into `owners.user_id` as `team:<id>`. An older build would take it for a person it does not know, so the
  database is marked (`PLACES_FORMAT`) from the first team deck or trashed item on, and older builds refuse it.
- The booth PIN can no longer delete anything for good. Somebody who can edit a deck of Booth's only through "everyone in Decks" can no
  longer archive it.
- A member who needs a team's deck elsewhere makes a copy, and the two go their own ways.
- Trashed decks keep their files on the disk until the 30 days are over. The clean-up waits while a service is live.
- A hub without accounts has no places and no trash: Delete there is what it was.
