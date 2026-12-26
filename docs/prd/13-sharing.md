# Sharing

Whoever can edit a deck or a folder can share it and move it, as in Google Docs. Its owner is told afterwards and can put it
back. The rules in full are in [design/34 §4.2](../design/34-accounts-and-access.md); teams are in [prd/12](12-teams.md).

**The aim:** the person who is there gets the deck to whoever needs it, without waiting for its owner, and the owner is never
surprised.

**What a folder is given, its decks are given.** Whoever puts a deck into a shared folder leaves it to that folder who has the
deck. When somebody shares the folder with more people, its owner is told, not the owner of each deck in it. A deck that must not
go further stays out of a folder that others can edit.

**Not here:** approvals, a switch that keeps editors from sharing, and what a team owns: since 0.28.0 a deck belongs to a person or to a
team, and [prd/14](14-team-decks.md) has those journeys.

## The people in these journeys

| Who                   | Who they are                                                                         |
| --------------------- | ------------------------------------------------------------------------------------ |
| **Maria**, speaker    | Has Decks. Writes sermons, and lets others help with some                            |
| **Ben**, team manager | Has Decks, prepares Sunday in Booth. Owns the folder Youth slides, which Youth edits |
| **Omar**, helper      | Has Decks, in Youth. Keeps his own decks in Ben's folder                             |
| **Cleo**, new         | Has Decks, in Youth                                                                  |
| **Ruth**, admin       | Looks after people and access, and sees no private decks                             |

## The journeys

### S1. Pass it on

Omar can edit Maria's sermon and wants Cleo to read it. In Share he adds Cleo; the window says that Maria is told. **Done when**
Cleo has it at once, and Maria reads who did it and for whom, on the page she has open.

### S2. Get it into Sunday

Ben prepares Sunday in Booth. Omar's deck, which Youth can edit, is not in Booth yet. He presses "Share with Booth and add".
**Done when** it is in the playlist without a message to Omar, and Omar is told.

### S3. Fix who has it

Cleo can edit Omar's deck and should only read it. Ben changes it to "can view", or ends it. What comes from a folder is shown
with the folder's name, and is changed there. **Done when** the list is right. Omar himself cannot be taken off it.

### S4. Keep it to myself

Maria wants a comment on her draft and no more. She shares it with Omar as "can view". **Done when** he can read, comment and
copy it, and neither share nor move it. The window tells him whom to ask.

### S5. Tidy the team folder

Omar's autumn deck is in the way in Youth slides. Ben picks "Take out of Youth slides". First he reads who loses it and
whether a playlist uses it. **Done when** it is out of the folder and in Omar's My decks, and Omar is told. Nothing is deleted.

### S6. Move it where it belongs

Omar moves Ben's packing list from Youth slides to Camp; he can edit both. The page says who gains and who loses. **Done when** it
is in Camp and still Ben's.

### S7. A move that is not allowed

Cleo can only view Camp. It cannot be chosen, and the page says why. **Done when** she does not have to try and be refused.

### S8. What happened to my deck?

Omar opens Decks and reads what others did with his decks: who, what, and which folder. **Done when** one press puts a thing
back, and OK puts the line away. What was put back in the meantime is not told.

### S9. It went too far

Omar shared Maria's sermon with everyone. From the line she opens Share, ends that, and changes Omar to "can view". **Done when**
only those she wants have it, and he cannot do it again.

### S10. Who did this?

Ruth is asked who gave Cleo a deck. History of access has each share, move and link, with the person and the time, and no deck
names. **Done when** she can answer without seeing what is private.

### S11. Booth stays limited

A volunteer opens Booth with the PIN. **Done when** they can use, edit and take out of Booth what Booth has, and can share
nothing with people nor move it between people's folders: a PIN is shared and has no name.

## Who can do what

| What                                   | Can view | Can edit           | Owner | Booth PIN |
| -------------------------------------- | -------- | ------------------ | ----- | --------- |
| Read, comment, make a copy             | Yes      | Yes                | Yes   | Yes       |
| Change the slides                      | No       | Yes                | Yes   | If shared |
| Share it, change or end others' shares | No       | Yes                | Yes   | No        |
| Take it out of Booth                   | No       | Yes                | Yes   | Yes       |
| Make a link                            | No       | Yes                | Yes   | No        |
| Move it, take it out of a folder       | No       | If the folders too | Yes   | No        |
| Archive, delete, give away             | No       | No                 | Yes   | No        |

The church's own decks have no owner to tell. Whoever can edit one in Decks can share it; an admin or somebody with Booth also
archives it, deletes it and gives it an owner.

## When a hub is updated to 0.24.0

Whoever could edit a deck already can share it from then on. To prevent that for a deck, change them to "can view".
