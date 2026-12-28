# Design 35: Decks that belong to a team, and a trash

**Status: built** (0.28.0, all three steps of §8 at once). The decision record is
[ADR 0029](../adr/0029-decks-that-belong-to-a-team.md), the journeys are [prd/14](../prd/14-team-decks.md), and §10 says what differs
from the plan below.

## 1. Why

- A deck made in Booth has no owner. The page says "The church", but what it means is that everybody with Booth access may
  change and delete it. Nothing says so.
- "Booth" in the list of Decks looks like a place, but is a list of what is shared with Booth. So "Move…" there reads as
  "move out of Booth" and only changes the folder, and "Remove…" reads as "take out of Booth" and archives or deletes.
- What a team works on belongs to one person. When they leave, an admin has to hand their files over.
- Delete is at once and for good.

## 2. The model

**Every deck and folder lives in one place: a person's My decks, or a team. From there it can also be shared.**

- _Living_ in a team means that the team owns it. This is the shared drive of Google.
- _Sharing_ stays as it is, and is what differs from a shared drive: Maria shares her sermon with Booth and it stays hers.
- A folder and all that is in it live in the same place.
- **Booth is a built-in team.** It is always there and cannot be renamed, left or deleted. Its people are those with Booth
  access (prepare or run), which only admins give, and the booth PIN. Admins are its managers.
- "The church" is no longer an owner.

Booth is a team in what people see and in the access rule. It is not a row in `teams`: being in a team never lets anyone
into an app, and a team manager must not be able to let people run a service.

## 3. Who can do what with what a team owns

| What                                         | Members | Managers | Booth PIN (in Booth) | Others it is shared with |
| -------------------------------------------- | ------- | -------- | -------------------- | ------------------------ |
| Open, comment, make a copy                   | Yes     | Yes      | Yes                  | Yes                      |
| Change it, add new ones, archive             | Yes     | Yes      | Yes                  | Change, if "can edit"    |
| Move it anywhere inside the team             | Yes     | Yes      | Yes                  | No                       |
| Delete it (to the trash), restore it         | Yes     | Yes      | Yes                  | No                       |
| Share it, change who has it                  | Yes     | Yes      | No                   | If "can edit", as today  |
| **Move it out of the team, or give it away** | No      | Yes      | No                   | No                       |
| **Delete it from the trash, for good**       | No      | Yes      | No                   | No                       |

- A member who wants it elsewhere makes a copy, which is their own. The Move window says so, and names the managers.
- A team without a manager that can act has the admins, as today.
- An admin who is not in a team manages it without seeing its private decks, as today. Restoring a deleted team (§5) is the
  one thing they do with files they do not see.
- When somebody who is not a manager shares a team's deck outside the team, or changes who has it, its managers are told, as an
  owner is today.

## 4. Moving

"Move…" offers My decks, each team the person is in, and the folders of both.

| From            | To               | Who                                   | What the window says                                                     |
| --------------- | ---------------- | ------------------------------------- | ------------------------------------------------------------------------ |
| My decks        | A team           | Its owner, who is in that team        | "Youth will own this. You can still edit it, but not move it out again." |
| A team          | The same team    | Its members                           | Who gains and loses access, if a folder's shares change that             |
| A team          | Another team     | A manager of the first, in the second | "Booth will own this", and who loses it                                  |
| A team          | Own My decks     | A manager                             | "You will own this. Youth loses it."                                     |
| Somebody else's | Anywhere outside | Nobody but its owner                  | Offers a copy                                                            |

- The second sentence of the first row is left out for a manager.
- Shares set on the deck itself go with it. Those it had from its old folder end. The window lists the outcome before the
  move, as today, and says when a playlist loses the deck.
- **Undo.** The message after a move has "Undo", for whoever moved it and nobody else. It puts the deck or folder back where it was,
  with the shares it had there, also when a member could not move it out. The hub allows it for 10 minutes, and only while nobody
  has moved or deleted it since. Slides changed in between are kept. After that it takes a manager.
- **A folder with other people's decks in it.** Ben moves his folder Youth slides to Youth. He cannot give away Omar's deck
  that lies in it. It goes to Omar's My decks and stays shared with everybody who had it through the folder. Omar is told,
  with one button: "Move it to Youth too". Ben reads how many decks this concerns before he moves.

## 5. The trash

For everything, My decks too, so that there is one meaning of Delete.

- "Delete" puts a deck or folder into the trash of the place it lives in. A folder goes as one thing with all in it.
- After **30 days** it is deleted for good. A manager, or the owner in My decks, can do that earlier.
- In the trash it is in no list and search, cannot be edited or presented, and its links do not open. Its shares, links and
  playlist entries are kept, not removed.
- **Restore** puts it back into its folder with all of that. If the folder is gone, it goes to the top of its place.
- The trash shows who deleted it, when, and how many days are left. Managers get no message for each deletion.
- **Services.** Deleting warns when a playlist uses the deck. The item then says "In the trash", with Restore for whoever may;
  Go live leaves it out as it does an unshared one. A running service keeps its copy.
- The daily clean-up does not run while a service is live.
- Files stay on the disk until then. When the disk is short, the storage page says how much the trash holds.
- **A deleted team** goes to the trash too, with what it owns, for 30 days. Admins can restore it whole. The question before
  it counts the decks, and offers to move them to another team first.
- **Since [design/39](39-rooms-and-versions.md) step 3** the trash of Booth has playlists and media too, a hub without accounts has it as well, and Booth shows it
  under Library → Trash.
- **Archive stays**, and is something else: put away, for as long as you like. The menu has "Archive" and "Delete" as two
  entries in place of "Remove…".

## 6. What people see

- **Sidebar.** My decks, Shared with me, then a heading "Teams" with Booth first (only for those with Booth access) and the
  others, then Everyone, Archived, Trash.
- **A team's page** has two sections: what lives there, with its folders, and **"Shared with Youth"**, what others lend it.
  - The second has the lent decks and folders, newest first, each with "From Maria". It is left out when there is nothing in it.
  - It is also an entry of its own under the open team in the sidebar, with its count, and the page has a link to it at the
    top. Otherwise Sunday's sermon, which Maria lends to Booth, would be below everything that Booth owns.
  - A lent deck cannot be moved into the team's folders or deleted there: it lives elsewhere. Its owner has "Move to Youth".
- **People** on that page shows who is in it; for Booth, who has access, at which level, and "Anyone with the booth PIN".
- **A new deck** made on a team's page is the team's, and in Shared with me or Everyone it goes to My decks. The line above
  the new-deck strip says where.
- **Cards** say "From Maria" or "From Booth".
- **A lent deck** has "Stop sharing with Booth" (or Youth) in its menu there, for those who may do that today.
- **Folders** have the mark of whoever has them, in every list.

## 7. Moving over

Nothing changes hands without somebody doing it, except what has no owner.

| Today                                 | After                                                             |
| ------------------------------------- | ----------------------------------------------------------------- |
| No owner, shared with Booth           | Booth's. Its other shares stay, Everyone included                 |
| No owner, not shared with Booth       | Booth's too, so Booth **gains** it. Admins see the list           |
| A person's, in their own or no folder | Unchanged                                                         |
| A person's, in a folder nobody owns   | Unchanged owner, taken to their My decks; whoever had it keeps it |
| A person's folder shared with a team  | Unchanged. Its owner is offered "Move it to Youth" once           |
| Songs, playlists, shared media        | Booth's, by the rules they have now                               |
| Archived                              | Archived, in the place it lives in                                |

What people lose by this: with the PIN, or with Booth access and no admin right, a church deck can be deleted for good today.
After, it goes to the trash. Somebody with "can edit" through Everyone alone can no longer archive one.

## 8. Building it

- **Access** (`apps/hub/src/access.ts`). `Grants.owner` becomes a person or a team, Booth being a fixed one. `levelOf` gives
  members a new level between `edit` and `own`, for what §3 allows them. `Need` gets the two manager actions. `makerOf` gives what
  Booth makes to Booth.
- **Data.** A team owner cannot go into `owners.user_id`, where an older build would read an unknown person. It gets a column
  of its own. The trash is a table beside the items, so that restoring brings back exactly what was there.
- **Going back.** An older build would show what is in the trash, and give a team's decks to everybody with Booth. The database
  is marked as needing this version from the first team deck or trashed item on, as for private decks (ADR 0027, 10).
- **Tests.** The stranger test (`private.test.ts`) gets a member of another team, a member, a manager and the PIN. Property tests: an item
  always has one place; a member can never cause a team to lose one, but by Undo of their own move; delete then restore changes nothing.

Each step is a release that can stay in use:

1. **The trash**, with today's owners. Useful alone, and it makes the rest safer. "Remove…" becomes "Archive" and "Delete".
2. **Booth owns** what has no owner, with the sidebar, cards and People of §6.
3. **Teams own**, with Move of §4.

## 9. Decided

By the owner, 2026-12-26:

1. **Members may share a team's deck with people outside it**, as whoever can edit can today. Managers only would be safer, but
   makes S1 of prd/13 wait for somebody. The managers are told, as §3 says.
2. **The PIN may delete to the trash**, as it can be undone for 30 days. The trash says "Booth computer".
3. **Archive stays** beside the trash: removing it would leave the decks archived today without a place.
4. **Whoever moves a deck to a team can undo it** right after (§4).

## 10. As built

The rule is in `apps/hub/src/access.ts`, moving and Undo in `places.ts`, the trash in `trash.ts`. In Decks the lists are made in
`decks/deckList.ts`; the trash is `components/TrashList.tsx`. `e2e/team-decks.spec.ts` goes through D1 to D12.

- **The owner's column is used after all**, with `team:<id>` in it, and not a column of its own: every query about owners stays one
  query, and the mark on the database keeps older builds out in any case.
- **What Booth gained at the update** is one line in the access log with the number, not a list for admins: a row there never
  holds a deck's name.
- **"Move to Youth" is in the menu** of what somebody lends the team, for its owner. Nobody is asked about it once.
- **Who is in Booth** comes from `GET /teams/booth`, for whoever has Booth, and with the PIN.
- **A person's pictures** that a team's deck uses go on being theirs, and stay with the deck when the person is removed or their files are
  handed over.
- **"Shared with me" also lists** what is shared with a team of mine, so that everything I may open is in a list that is not a team's.
- **The storage page** does not say how much the trash holds.
- **The message with Undo** stays for 15 seconds, and only the last one is shown. The hub would allow it for ten minutes.
- **A hub without accounts** has no places and no trash. "Remove…" there asks as before.
