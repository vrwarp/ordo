# ADR 0037: Booth runs services and keeps changes while the hub is away

Status: accepted. Date: 2026-12-28. The design is [design/42](../design/42-running-without-the-hub.md) §2 and §5. Builds on
[ADR 0034](0034-pinned-versions.md) and [ADR 0035](0035-rooms.md).

## Context

A church takes one laptop to a retreat for a weekend, with no internet, or with internet that goes on Sunday. Booth could run what was
prepared, and nothing else: no speaker's PowerPoint, no new song, and what was fixed live was lost or came back wrong. A service that
ended without the hub could appear again on Monday.

## Decision

1. **Booth runs services and keeps changes for the hub; the hub stays the permanent record.** Booth has no versions, history, rights or
   accounts of its own.
2. **It happens in the browser**, not in a second hub that is installed.
3. **What a running service holds to is written once**, in `packages/live-core`, and used by the hub and Booth. A test runs the same
   services through both and allows no difference.
4. **The hub's API that Booth answers by itself is written once**, in `packages/local-hub`, and used by the demo and Booth. It answers
   what is on a list (`away.ts`) and says of everything else that it needs the hub.
5. **Every change has an id, and the hub takes an id once** (`x-ordo-change`, `taken_changes`). So a lost answer, or a spare laptop that
   sends the same weekend, makes nothing twice.
6. **Changes go home after End service, never during one.**
7. **Where two people changed the same thing, the hub's stays**, and the other is shown beside it with one press to take it.
8. **A spare laptop gets the weekend in a file**, not over a network. The file has no PINs, tokens or addresses.
9. **A service that ended at the retreat is ended on the hub** without asking, if nobody has used it since; else Booth asks.

## Consequences

- A laptop has to be made ready while the hub is there, signed in with "Keep me signed in", with its screens opened once.
- PDF, pictures from LibreOffice, new accounts and shares, and Google Fonts wait for the hub.
- What was changed is on one laptop until it comes home. The file is the only second copy.
- A hub from before this does not know the ids: update the hub before the laptop leaves.

## Alternatives

- _The hub in the desktop app._ An installation and its updates on each laptop, and a copy of the library that has to be kept in step.
  It stays the way out if new devices must join at the retreat, or decks need LibreOffice there.
- _A small server that goes along._ One more device to pack, update and lose.
- _Sync in both directions, all the time._ It would need a rule for every field of every kind of thing, for a case of a few weekends a
  year.
