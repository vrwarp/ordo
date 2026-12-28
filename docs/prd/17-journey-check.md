# PRD 17: The journeys against the requirements

**Status: done on 2026-12-28.** [prd/15](15-worship-team.md) has 36 journeys. This page goes through each of their steps and each thing that goes
wrong, 318 in all, and asks whether a requirement of [prd/16](16-charts.md) would deliver it. It was read through by hand, against the
texts. What already runs is in [What works today](#what-works-today), with the test that holds it.

This page is made from `tools/worship/check.txt` and `tools/worship/tests.txt` by `tools/worship/write-check.ts`. The same files make the tests
(`e2e/worship.spec.ts`) and the walkthrough (`tools/worship/walkthrough`).

## What came out

| Result           | How many | What it means                                          |
| ---------------- | -------- | ------------------------------------------------------ |
| Covered          | 213      | A requirement already said it                          |
| **Gap, closed**  | 83       | It was missing, in whole or in part. prd/16 has it now |
| Works today      | 3        | ordo did it already                                    |
| Later            | 17       | Left for later on purpose                              |
| Nothing to build | 2        | People solve it. ordo only has to stay out of the way  |

The gaps that would have hurt most:

- **Practice without a booth.** Key and order could be changed for everyone only while a service runs, and most practices have none (LEAD-3).
- **The leader could not write an intro.** A song could have sections for the band only, but no requirement let anybody make one (EDIT-5).
- **Chords changed at a retreat** would have been lost on Monday without a word (EDIT-4).
- **During a talk** the charts would have stayed on the last song (FOLL-11).
- **After a change in a hurry** nobody could see which iPads did not have it before release D (LIVE-9).
- **Two mistakes in the journeys themselves:** a page that cannot be reached cannot say so (W10), and ordo cannot find a dead link by itself (W6).

## What works today

12 are there, 41 in part, 265 not yet. A test that is in `e2e/worship.spec.ts` drives the demo at the size of an iPad; the rest of
the journeys are listed there as tests that wait (`test.fixme`).

| No.   | Step, or what goes wrong                                                                    | Not there yet                                                              | Test                         |
| ----- | ------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------- | ---------------------------- |
| W1.1  | She copies last week's plan to a new date, or starts an empty one.                          |                                                                            | `worship.spec.ts`            |
| W1.2  | She searches by title, a line, a tag or a theme, and narrows by key and tempo. Each song …  | key, tempo and "last played" in the search                                 | `worship.spec.ts`            |
| W1.3  | She adds five, drags them into order, and sees keys, tempos and time (4/4, 6/8) side by …   | keys, tempos and time side by side                                         | `worship.spec.ts`            |
| W1.e  | ✗ She edits the wrong Sunday                                                                | the date in sight while she scrolls                                        | `worship.spec.ts`            |
| W1.f  | ✗ Her connection drops                                                                      | saying that it is not saved yet; the work goes on and is sent later        | None in a browser            |
| W2.1  | She drops the file, or pastes the text.                                                     |                                                                            | `worship.spec.ts`            |
| W2.2  | She sees the chart and the slides it makes, side by side, before anything is saved …        |                                                                            | `worship.spec.ts`            |
| W2.3  | She corrects what was read wrong, and saves one song. The slides and the chart come from …  | correcting a chord in the preview itself                                   | `worship.spec.ts`            |
| W2.c  | ✗ Their SongSelect gives only a PDF or plain words                                          |                                                                            | `worship.spec.ts`            |
| W2.g  | ✗ A chord or a line cannot be read                                                          | typing the chord where it is marked                                        | `worship.spec.ts`            |
| W2.i  | ✗ No key is given                                                                           |                                                                            | `worship.spec.ts`            |
| W2.k  | ✗ The file is broken or is not a song                                                       | a file that is broken                                                      | `worship.spec.ts`            |
| W3.2  | She adds sections for the band only: Intro, Turnaround, Instrumental. She fills them with … | writing one in ordo; they come in with a file                              | `worship.spec.ts`            |
| W3.3  | She adds a direction that belongs to the song in general: "Drums in on beat 3".             | writing one; they come in with a file                                      | None in a browser            |
| W3.4  | She looks at it as each person will: capo 4, numbers, words only.                           |                                                                            | `worship.spec.ts`            |
| W3.a  | ✗ Someone changes the words, and a chord has no syllable any more                           | moving it; songChart.test.ts holds that it stays, marked                   | None in a browser            |
| W3.b  | ✗ A line is split over two slides                                                           |                                                                            | `worship.spec.ts`            |
| W3.c  | ✗ A band-only section appears on a screen                                                   |                                                                            | `worship.spec.ts`            |
| W3.d  | ✗ Chinese words, or two languages in one song                                               | two languages in one song; Chinese characters carry chords                 | None in a browser            |
| W3.e  | ✗ Two people edit the same chart                                                            | chords compared one by one; both versions are kept                         | None in a browser            |
| W3.f  | ✗ She spoils it                                                                             | keeping the imported file; undo and history are there                      | None in a browser            |
| W4.2  | She sets its order: i v1 c v2 c c. Slides and charts follow the same order.                 | charts in Sunday's order on an iPad                                        | `worship.spec.ts`            |
| W4.b  | ✗ The song changes key in the middle                                                        | setting the second key by itself; both move together                       | None in a browser            |
| W4.e  | ✗ B# or F## in the new key                                                                  |                                                                            | `worship.spec.ts`            |
| W5.0  | Both open the plan and see each other's changes as they are made. A second leader needs …   | the history that says who chose what                                       | `worship.spec.ts`            |
| W5.d  | ✗ Nobody else has the access                                                                |                                                                            | `accounts-lock.spec.ts`      |
| W8.1  | Picks a starting point: Guitar (chords), Keys (chords), Bass (numbers), Vocals (words …     | starting points by instrument; numbers and words only are there            | `worship.spec.ts`            |
| W8.3  | For one song: Leah sets capo 4 and reads G where the room hears B. The control offers the … | keeping it for this person                                                 | `worship.spec.ts`            |
| W8.a  | ✗ She changes the key for everyone when she meant only hers                                 | "My capo" beside it                                                        | `phone/musician.spec.ts`     |
| W9.2  | When Leah opens ordo, the top of the set says what is new since she last looked, and each … | what changed since she last looked                                         | `worship.spec.ts`            |
| W11.2 | Opens a song: the chart, in Sunday's key and order, and the recording Grace chose, which …  | Sunday's key and order, and the recording                                  | `worship.spec.ts`            |
| W13.0 | She opens ordo from the Home Screen. The set is there, in her capo, with its charts and …   | charts, capo and notes; words and slides are kept                          | `phone/plans.spec.ts`        |
| W18.b | ✗ Vic forgets to end the practice                                                           |                                                                            | `venue-services.spec.ts`     |
| W21.0 | Vic opens "Run without the hub" and lets every iPad of the band follow: once for each …     | charts; the stage page follows                                             | `journeys.spec.ts`           |
| W21.b | ✗ It looks connected and is not, after sleeping                                             | charts; the stage page says it                                             | `venue-ipad.spec.ts`         |
| W22.0 | Grace changes the key and skips the song, from her iPad or by asking Vic. All iPads and …   | the key, and doing it from an iPad on the stage                            | `worship.spec.ts`            |
| W24.2 | The booth shows a slide, and each chart brings that section to the upper part of the …      | charts; the stage page has this slide and the next                         | `worship.spec.ts`            |
| W25.1 | She sings it. Vic hears it and touches Chorus. Every chart goes back to the chorus.         | charts; Booth and the stage page go back to it                             | `worship.spec.ts`            |
| W27.2 | Prayer. Vic clears the words. The chart stays where it is.                                  | keeping the place: the stage page loses this section and has only the next | `worship.spec.ts`            |
| W28.2 | Vic finds the words and puts them on the screens.                                           |                                                                            | `worship.spec.ts`            |
| W29.1 | The chart stays, whatever happened.                                                         | charts; the last words stay on the stage page                              | `venue-ipad.spec.ts`         |
| W29.2 | If the hub is gone, or cannot be found, Booth takes over within ten seconds and paired …    | charts                                                                     | `venue-ipad.spec.ts`         |
| W29.3 | If Booth cannot be reached either, a small line says "Not following" after some seconds. …  | charts                                                                     | `venue-ipad.spec.ts`         |
| W29.c | ✗ The hub, and then one iPad closes or reloads its page                                     | charts                                                                     | `venue-ipad.spec.ts`         |
| W29.h | ✗ Booth's computer; the hub is there                                                        | charts                                                                     | `journeys.spec.ts`           |
| W31.0 | The first service ends and the charts go back to the top. What was changed live is in the … | charts, and taking changes into the next plan                              | `rooms.spec.ts`              |
| W32.1 | At church. Vic's "Run without the hub" is ready for every session. Each iPad opens ordo …   | the iPads of the band                                                      | `journeys.spec.ts`           |
| W32.3 | The set changes. Vic changes it in Booth, order, key or a new song, and goes live. iPads …  | charts, and the key                                                        | `journeys.spec.ts`           |
| W32.4 | Monday. What was changed in Booth goes to the hub after the last session. What the …        | what musicians typed                                                       | `journeys.spec.ts`           |
| W32.a | ✗ An iPad was not paired at church                                                          | charts                                                                     | `venue-ipad.spec.ts`         |
| W32.h | ✗ The laptop dies                                                                           | the iPads                                                                  | `venue-spare.spec.ts`        |
| W32.i | ✗ Both the church and the retreat changed a song                                            | chords, keys and notes                                                     | `venue-home.spec.ts`         |
| W35.0 | She ends that person's access, or only that device's. At its next contact with the hub …    | charts and PDFs on an iPad                                                 | `accounts-computers.spec.ts` |

## Every step and every failure

✗ marks what goes wrong. The numbers count the steps of a journey, and the letters its table of failures. A journey told in one paragraph has the number 0.

### W1. Choose Sunday's songs

| No.  | Step, or what goes wrong                                                                                                                           | Requirement   | Release | Result          | What was missing, or a remark         |
| ---- | -------------------------------------------------------------------------------------------------------------------------------------------------- | ------------- | ------- | --------------- | ------------------------------------- |
| W1.1 | She copies last week's plan to a new date, or starts an empty one.                                                                                 | PLAN-3        | A       | Works today     |                                       |
| W1.2 | She searches by title, a line, a tag or a theme, and narrows by key and tempo. Each song says when it was last played.                             | PLAN-4        | A       | Covered         |                                       |
| W1.3 | She adds five, drags them into order, and sees keys, tempos and time (4/4, 6/8) side by side: G, G, D, B, B.                                       | PLAN-1        | A       | **Gap, closed** | The time signature was not on the row |
| W1.4 | She puts two more under "Maybe". The band does not see those as part of the set. (Next; the rest of this journey is First, because she has it in … | MAYBE-1       | D       | Covered         |                                       |
| W1.a | ✗ There are three versions of the song                                                                                                             | PLAN-8        | A       | **Gap, closed** | No requirement said it                |
| W1.b | ✗ The song was sung last week                                                                                                                      | PLAN-4        | A       | Covered         |                                       |
| W1.c | ✗ It was planned last week and then skipped                                                                                                        | PLAN-5        | A       | Covered         |                                       |
| W1.d | ✗ The song has words but no chart                                                                                                                  | PLAN-7, IN-6  | A       | Covered         |                                       |
| W1.e | ✗ She edits the wrong Sunday                                                                                                                       | PLAN-9, ALL-9 | A       | **Gap, closed** | No requirement said it                |
| W1.f | ✗ Her connection drops                                                                                                                             | PLAN-9, CO-2  | A, D    | **Gap, closed** | No requirement said it                |

### W2. Bring in a song we do not have

| No.  | Step, or what goes wrong                                                                                                        | Requirement  | Release | Result          | What was missing, or a remark                           |
| ---- | ------------------------------------------------------------------------------------------------------------------------------- | ------------ | ------- | --------------- | ------------------------------------------------------- |
| W2.1 | She drops the file, or pastes the text.                                                                                         | IN-1         | A       | Covered         |                                                         |
| W2.2 | She sees the chart and the slides it makes, side by side, before anything is saved: title, key, tempo, time, sections, credits. | IN-2, SONG-5 | A       | Covered         |                                                         |
| W2.3 | She corrects what was read wrong, and saves one song. The slides and the chart come from the same words.                        | IN-2, SONG-1 | A       | Covered         |                                                         |
| W2.4 | A PDF is attached to a song as another chart of it, with the key it is in.                                                      | PDF-1        | A       | Covered         |                                                         |
| W2.a | ✗ The song is there already                                                                                                     | IN-3         | A       | Covered         |                                                         |
| W2.b | ✗ It is there under another title                                                                                               | IN-3         | A       | Covered         |                                                         |
| W2.c | ✗ Their SongSelect gives only a PDF or plain words                                                                              | IN-9         | A       | **Gap, closed** | No requirement said it                                  |
| W2.d | ✗ Chords pasted from a web page have slipped, because its letters are not equally wide                                          | IN-2         | A       | Covered         |                                                         |
| W2.e | ✗ The song came in before ordo kept chords                                                                                      | IN-4, IN-6   | A       | Covered         |                                                         |
| W2.f | ✗ The words in the file and on the slides differ                                                                                | IN-4         | A       | Covered         |                                                         |
| W2.g | ✗ A chord or a line cannot be read                                                                                              | IN-2, SONG-9 | A       | Covered         |                                                         |
| W2.h | ✗ A chord line is taken for words, or the other way round                                                                       | IN-2         | A       | Covered         |                                                         |
| W2.i | ✗ No key is given                                                                                                               | IN-8         | A       | Covered         |                                                         |
| W2.j | ✗ The PDF is a scan, or too large                                                                                               | PDF-3        | A       | **Gap, closed** | It did not say that a PDF has no key change and no capo |
| W2.k | ✗ The file is broken or is not a song                                                                                           | IN-9         | A       | **Gap, closed** | Only said for several files at once                     |

### W3. Get the chart right

| No.  | Step, or what goes wrong                                                                                                                                   | Requirement    | Release | Result          | What was missing, or a remark                                                  |
| ---- | ---------------------------------------------------------------------------------------------------------------------------------------------------------- | -------------- | ------- | --------------- | ------------------------------------------------------------------------------ |
| W3.1 | She opens the chart, touches a syllable and picks or types a chord. She moves one by dragging it, or a letter at a time with two arrows, because a …       | EDIT-1         | A       | Covered         |                                                                                |
| W3.2 | She adds sections for the band only: Intro, Turnaround, Instrumental. She fills them with bars, since there is no syllable to touch: G \| D/F# \| Em7 \| … | SONG-4, EDIT-5 | A       | **Gap, closed** | A song could have band-only sections, but nothing said that she can write them |
| W3.3 | She adds a direction that belongs to the song in general: "Drums in on beat 3".                                                                            | SONG-5, EDIT-5 | A       | **Gap, closed** | As above                                                                       |
| W3.4 | She looks at it as each person will: capo 4, numbers, words only.                                                                                          | EDIT-2         | A       | Covered         |                                                                                |
| W3.a | ✗ Someone changes the words, and a chord has no syllable any more                                                                                          | SONG-2, EDIT-1 | A       | Covered         |                                                                                |
| W3.b | ✗ A line is split over two slides                                                                                                                          | SONG-3         | A       | Covered         |                                                                                |
| W3.c | ✗ A band-only section appears on a screen                                                                                                                  | SONG-4         | A       | Covered         |                                                                                |
| W3.d | ✗ Chinese words, or two languages in one song                                                                                                              | SONG-6         | A       | Covered         |                                                                                |
| W3.e | ✗ Two people edit the same chart                                                                                                                           | EDIT-4         | A       | Covered         |                                                                                |
| W3.f | ✗ She spoils it                                                                                                                                            | ALL-9, IN-7    | A       | Covered         |                                                                                |
| W3.g | ✗ The change is right for Sunday but not for good                                                                                                          | EDIT-3         | A       | Covered         |                                                                                |

### W36. Make a PDF follow the band

| No.   | Step, or what goes wrong                                                                                                                                | Requirement    | Release | Result          | What was missing, or a remark |
| ----- | ------------------------------------------------------------------------------------------------------------------------------------------------------- | -------------- | ------- | --------------- | ----------------------------- |
| W36.1 | ordo lists the song's sections: Intro, Verse 1, Chorus. They touch the place on the page where each begins. If the PDF has text in it, ordo has found … | MARK-1         | B       | Covered         |                               |
| W36.2 | Repeats and jumps on the page need nothing: Chorus is where Chorus was marked, however often it comes.                                                  | MARK-3         | B       | **Gap, closed** | No requirement said it        |
| W36.3 | On Sunday the page turns to the marked place, with the part before the page's edge in view early enough to read on.                                     | FOLL-3         | C       | Covered         |                               |
| W36.a | ✗ Nobody marked it                                                                                                                                      | MARK-3, FOLL-3 | B, C    | **Gap, closed** | No requirement said it        |
| W36.b | ✗ A mark is in the wrong place                                                                                                                          | MARK-1, FOLL-8 | B, C    | **Gap, closed** | Moving a mark was not said    |
| W36.c | ✗ The PDF has other sections than the song                                                                                                              | MARK-3         | B       | **Gap, closed** | No requirement said it        |
| W36.d | ✗ A newer PDF replaces it, or one in another key                                                                                                        | MARK-2         | B       | Covered         |                               |
| W36.e | ✗ The band plays another order than the page                                                                                                            | MARK-3         | B       | **Gap, closed** | No requirement said it        |
| W36.f | ✗ A page turn comes in the middle of a line                                                                                                             | TURN-4         | B       | Covered         |                               |
| W36.g | ✗ The PDF cannot be opened                                                                                                                              | PDF-2, READY-1 | A, B    | Covered         |                               |

### W4. Set the key, order and notes for Sunday

| No.  | Step, or what goes wrong                                                                           | Requirement           | Release | Result          | What was missing, or a remark         |
| ---- | -------------------------------------------------------------------------------------------------- | --------------------- | ------- | --------------- | ------------------------------------- |
| W4.1 | On the song in the plan she sets the key for this Sunday: D becomes B. The song itself stays in D. | PLAN-1                | A       | Covered         |                                       |
| W4.2 | She sets its order: i v1 c v2 c c. Slides and charts follow the same order.                        | PLAN-2                | A       | Covered         |                                       |
| W4.3 | She sets the tempo, and types a note for the band: "Soft pad under the prayer".                    | PLAN-1                | A       | Covered         |                                       |
| W4.4 | The row in the plan says it all: "B (usually D) · 72 · Jo leads".                                  | PLAN-1                | A       | **Gap, closed** | Who leads the song was not on the row |
| W4.a | ✗ The set says B, and there is a PDF in D only                                                     | PDF-4, PLAN-7, LIVE-7 | A, C    | Covered         |                                       |
| W4.b | ✗ The song changes key in the middle                                                               | SONG-8                | A       | Covered         |                                       |
| W4.c | ✗ The order leaves out the only place where a line is sung                                         | PLAN-7                | A       | Covered         |                                       |
| W4.d | ✗ The copied plan brings last month's keys                                                         | PLAN-3                | A       | Covered         |                                       |
| W4.e | ✗ B# or F## in the new key                                                                         | SONG-7                | A       | Covered         |                                       |
| W4.f | ✗ Only the last chorus goes up                                                                     | PLAN-2                | A       | Covered         |                                       |

### W5. Plan with someone, or hand it over

| No.  | Step, or what goes wrong                                                                                                                               | Requirement | Release | Result          | What was missing, or a remark |
| ---- | ------------------------------------------------------------------------------------------------------------------------------------------------------ | ----------- | ------- | --------------- | ----------------------------- |
| W5.0 | Both open the plan and see each other's changes as they are made. A second leader needs only the access Grace has. The plan's history says who chose … | CO-1, ALL-9 | D       | Covered         |                               |
| W5.a | ✗ Both set another key for the same song                                                                                                               | CO-1        | D       | Covered         |                               |
| W5.b | ✗ One reorders while the other deletes a song                                                                                                          | CO-2        | D       | **Gap, closed** | No requirement said it        |
| W5.c | ✗ Grace planned offline, he online                                                                                                                     | CO-2        | D       | **Gap, closed** | No requirement said it        |
| W5.d | ✗ Nobody else has the access                                                                                                                           | ACC-4       | B       | **Gap, closed** | No requirement said it        |

### W6. Tell the band that the set is ready

| No.  | Step, or what goes wrong                                                                                                                              | Requirement            | Release | Result          | What was missing, or a remark                                               |
| ---- | ----------------------------------------------------------------------------------------------------------------------------------------------------- | ---------------------- | ------- | --------------- | --------------------------------------------------------------------------- |
| W6.1 | She presses "Ready for the band". ordo first lists what is missing: a song without a chart, a PDF in the wrong key, a link somebody reported as dead. | NEWS-1, PLAN-7, PRAC-4 | A, B    | **Gap, closed** | ordo cannot find a dead link by itself. It lists the ones somebody reported |
| W6.2 | The plan is at the top of everybody's iPad, marked "Ready". Before that they see it as "Being planned".                                               | NEWS-1, SET-2          | B       | Covered         |                                                                             |
| W6.3 | ordo gives her a message to paste into the band's chat: date, songs, keys, and a link that opens the set.                                             | NEWS-2                 | B       | Covered         |                                                                             |
| W6.4 | Next: whoever wants it gets a notification from ordo on the iPad. The chat stays, because not everybody will allow them.                              | NEWS-5                 | D       | Covered         |                                                                             |
| W6.a | ✗ She forgets to press it                                                                                                                             | NEWS-6                 | B       | **Gap, closed** | No requirement said it                                                      |
| W6.b | ✗ Someone never reads the chat                                                                                                                        | BAND-1                 | D       | Covered         | Only from release D on. Until then she asks in the chat                     |
| W6.c | ✗ The link opens in the browser instead of the app                                                                                                    | SET-9                  | B       | **Gap, closed** | No requirement said it                                                      |
| W6.d | ✗ Notifications are off, or the iPad is not used                                                                                                      | NEWS-5, BAND-1         | D       | Covered         |                                                                             |
| W6.e | ✗ The link reaches someone without access                                                                                                             | ACC-5                  | B       | **Gap, closed** | No requirement said it                                                      |
| W6.f | ✗ It was ready too early                                                                                                                              | NEWS-1                 | B       | **Gap, closed** | Taking "Ready" back was not said                                            |

### W7. Get it on my iPad, once

| No.  | Step, or what goes wrong                                                                                                                              | Requirement    | Release | Result          | What was missing, or a remark           |
| ---- | ----------------------------------------------------------------------------------------------------------------------------------------------------- | -------------- | ------- | --------------- | --------------------------------------- |
| W7.1 | She scans Ruth's code and signs in.                                                                                                                   | SET-1          | B       | Covered         |                                         |
| W7.2 | ordo shows how to add it to the Home Screen, with pictures for her version of iPadOS, and says why: only there does her copy stay.                    | SET-1          | B       | Covered         |                                         |
| W7.3 | She opens it from the Home Screen and picks what she plays (W8). She is signed in already: when a page is added, the iPad copies the sign-in along. … | SET-1, VIEW-1  | B       | Covered         |                                         |
| W7.4 | It fetches the next set by itself and says "Ready for Sunday, 5 songs".                                                                               | SET-2, READY-1 | B       | Covered         |                                         |
| W7.a | ✗ She stays in Safari                                                                                                                                 | SET-9          | B       | **Gap, closed** | No requirement said it                  |
| W7.b | ✗ She added it before she signed in                                                                                                                   | SET-1          | B       | Covered         |                                         |
| W7.c | ✗ She fetched the set in Safari, and then opens the app                                                                                               | SET-9          | B       | **Gap, closed** | No requirement said it                  |
| W7.d | ✗ The invitation has run out                                                                                                                          | ACC-5          | B       | **Gap, closed** | Said today, except who can send another |
| W7.e | ✗ She signs in with another Google account than the invited one                                                                                       | ACC-5          | B       | Works today     | "This address is not invited yet"       |
| W7.f | ✗ The iPad is too old (before iPadOS 18.4)                                                                                                            | ALL-11         | —       | Covered         |                                         |
| W7.g | ✗ The iPad is shared by the church                                                                                                                    | SET-8          | B       | Covered         |                                         |
| W7.h | ✗ No room on the iPad                                                                                                                                 | SET-6          | B       | **Gap, closed** | The sizes were not said                 |

### W8. Make the chart mine

| No.  | Step, or what goes wrong                                                                                                                              | Requirement    | Release | Result          | What was missing, or a remark         |
| ---- | ----------------------------------------------------------------------------------------------------------------------------------------------------- | -------------- | ------- | --------------- | ------------------------------------- |
| W8.1 | Picks a starting point: Guitar (chords), Keys (chords), Bass (numbers), Vocals (words only), Drums (order and notes).                                 | VIEW-1         | B       | Covered         |                                       |
| W8.2 | Sets size, one or two columns, pages or scrolling, dark or light, and who turns the pages.                                                            | VIEW-1, FOLL-2 | B, C    | Covered         |                                       |
| W8.3 | For one song: Leah sets capo 4 and reads G where the room hears B. The control offers the capos with easy shapes first and says what she will read. … | VIEW-2         | B       | Covered         |                                       |
| W8.a | ✗ She changes the key for everyone when she meant only hers                                                                                           | ACC-1, ALL-6   | B       | Covered         |                                       |
| W8.b | ✗ The set's key changes after she chose a capo                                                                                                        | VIEW-3         | B       | Covered         |                                       |
| W8.c | ✗ She forgets that a capo is set, and plays without one                                                                                               | VIEW-3         | B       | **Gap, closed** | "No capo" with one press was not said |
| W8.d | ✗ The letters are too small on stage                                                                                                                  | VIEW-4, TURN-4 | B       | **Gap, closed** | Two fingers on a PDF were not said    |
| W8.e | ✗ Her settings are gone                                                                                                                               | VIEW-6         | B       | Covered         |                                       |
| W8.f | ✗ Two of her devices disagree                                                                                                                         | VIEW-6         | B       | Covered         |                                       |

### W9. The set changes on Thursday

| No.  | Step, or what goes wrong                                                                                                                            | Requirement    | Release | Result  | What was missing, or a remark                  |
| ---- | --------------------------------------------------------------------------------------------------------------------------------------------------- | -------------- | ------- | ------- | ---------------------------------------------- |
| W9.1 | After "Ready", each change is collected. When she is done she presses "Tell the band". It sends the notification of W6 once, and not one for each … | NEWS-2, NEWS-5 | B, D    | Covered |                                                |
| W9.2 | When Leah opens ordo, the top of the set says what is new since she last looked, and each changed song is marked until she has opened it.           | NEWS-3         | B       | Covered |                                                |
| W9.a | ✗ Leah has not opened the app since Tuesday                                                                                                         | ALL-4, BAND-1  | D       | Covered | The leader's side of it only from release D on |
| W9.b | ✗ She is offline when she opens it                                                                                                                  | ALL-4          | —       | Covered |                                                |
| W9.c | ✗ The removed song was the one she practised                                                                                                        | NEWS-3         | B       | Covered |                                                |
| W9.d | ✗ Grace changes something and tells nobody                                                                                                          | NEWS-4         | B       | Covered |                                                |
| W9.e | ✗ The change was a mistake                                                                                                                          | ALL-9, NEWS-3  | B       | Covered |                                                |

### W10. Somebody stands in

| No.   | Step, or what goes wrong                                                                  | Requirement             | Release | Result          | What was missing, or a remark                                               |
| ----- | ----------------------------------------------------------------------------------------- | ----------------------- | ------- | --------------- | --------------------------------------------------------------------------- |
| W10.1 | Grace or Ruth shows a code: "Guest for this service". Nia scans it and picks Bass.        | GUEST-1                 | D       | Covered         |                                                                             |
| W10.2 | She has this set and nothing else, until the evening.                                     | GUEST-2                 | D       | Covered         |                                                                             |
| W10.3 | She sees the songs in the order they come, with "What to know": key, tempo, order, notes. | GUEST-3                 | D       | **Gap, closed** | No requirement said it                                                      |
| W10.a | ✗ Ruth is not there                                                                       | GUEST-1                 | D       | Covered         |                                                                             |
| W10.b | ✗ Nia has no iPad                                                                         | SET-8, SPARE-1, SPARE-2 | B, C    | Covered         |                                                                             |
| W10.c | ✗ The guest Wi-Fi does not reach the hub                                                  | GUEST-3                 | D       | **Gap, closed** | **The journey was wrong.** A page that was never loaded cannot say anything |
| W10.d | ✗ The code is photographed and passed on                                                  | GUEST-2                 | D       | Covered         |                                                                             |
| W10.e | ✗ The set has a PDF the church bought                                                     | GUEST-2                 | D       | Covered         |                                                                             |
| W10.f | ✗ The guest access ends during a late service                                             | GUEST-1                 | D       | Covered         |                                                                             |
| W10.g | ✗ Nobody stands in                                                                        | VIEW-7                  | B       | Covered         |                                                                             |

### W11. Learn the songs

| No.   | Step, or what goes wrong                                                                                                                             | Requirement | Release | Result          | What was missing, or a remark                  |
| ----- | ---------------------------------------------------------------------------------------------------------------------------------------------------- | ----------- | ------- | --------------- | ---------------------------------------------- |
| W11.1 | Opens the set. New and changed songs come first; "Not played since March" is marked too.                                                             | PRAC-3      | B       | **Gap, closed** | No requirement said it                         |
| W11.2 | Opens a song: the chart, in Sunday's key and order, and the recording Grace chose, which opens in YouTube or Spotify.                                | PRAC-1      | B       | Covered         |                                                |
| W11.3 | Plays along, by hand, with the pedal, or with the chart scrolling. The scrolling goes by the bars of each section where they are known, and by the … | PRAC-5      | B       | **Gap, closed** | No requirement said it                         |
| W11.4 | Marks it "I know this". Only Sam sees that.                                                                                                          | PRAC-2      | B       | Covered         |                                                |
| W11.a | ✗ The recording is in another key                                                                                                                    | PRAC-1      | B       | Covered         |                                                |
| W11.b | ✗ The recording has another order                                                                                                                    | PRAC-1      | B       | **Gap, closed** | The song's own order for practice was not said |
| W11.c | ✗ The link is dead, or blocked in this country                                                                                                       | PRAC-4      | B       | **Gap, closed** | No requirement said it                         |
| W11.d | ✗ Opening the recording leaves ordo, or the sound stops on coming back                                                                               | TURN-6      | B       | Covered         |                                                |
| W11.e | ✗ Sam practised in the wrong key all evening                                                                                                         | PRAC-1      | B       | **Gap, closed** | The colour was not said                        |

### W12. Work on the hard part

| No.   | Step, or what goes wrong                                                                   | Requirement | Release | Result | What was missing, or a remark |
| ----- | ------------------------------------------------------------------------------------------ | ----------- | ------- | ------ | ----------------------------- |
| W12.a | ✗ Loop a section: only this part of the chart, again and again, at the tempo               | —           | —       | Later  | Practice tools                |
| W12.b | ✗ Slower: the tempo at 70, 80, 90%, with a flashing beat and the chart scrolling along     | —           | —       | Later  | Practice tools                |
| W12.c | ✗ Hide the words, a few more each time, to learn them by heart                             | —           | —       | Later  | Practice tools                |
| W12.d | ✗ From one song into the next: the last lines of one and the first of the other, with keys | —           | —       | Later  | Practice tools                |
| W12.e | ✗ Only what is new to me: the songs and sections this person has not marked as known       | —           | —       | Later  | Practice tools                |
| W12.f | ✗ Shape of the chord: touch a chord and see how to play it                                 | —           | —       | Later  | Practice tools                |
| W12.g | ✗ Run the whole set at tempo, with the pauses, as on Sunday                                | —           | —       | Later  | Practice tools                |
| W12.h | ✗ Record myself and listen                                                                 | —           | —       | Later  | Practice tools                |
| W12.i | ✗ The church's own recording, in our key, slower without going lower                       | —           | —       | Later  | Practice tools                |
| W12.j | ✗ A mix without my instrument                                                              | —           | —       | Later  | Practice tools                |
| W12.k | ✗ The scrolling runs away from the player                                                  | —           | —       | Later  | Practice tools                |
| W12.l | ✗ No tempo is known                                                                        | —           | —       | Later  | Practice tools                |
| W12.m | ✗ The beat falls behind                                                                    | —           | —       | Later  | Practice tools                |
| W12.n | ✗ The beat stops the recording that plays along                                            | —           | —       | Later  | Practice tools                |
| W12.o | ✗ Practice settings are still on at the service                                            | —           | —       | Later  | Practice tools                |

### W13. Practise where there is no internet

| No.   | Step, or what goes wrong                                                                                                                               | Requirement    | Release | Result          | What was missing, or a remark          |
| ----- | ------------------------------------------------------------------------------------------------------------------------------------------------------ | -------------- | ------- | --------------- | -------------------------------------- |
| W13.0 | She opens ordo from the Home Screen. The set is there, in her capo, with its charts and PDFs. She changes her capo, and types a note. Both go to the … | SET-2, NOTE-4  | B       | Covered         |                                        |
| W13.a | ✗ The set was never fetched                                                                                                                            | SET-3          | B       | Covered         |                                        |
| W13.b | ✗ Only part of it is there                                                                                                                             | SET-3, SET-2   | B       | **Gap, closed** | Going on where it stopped was not said |
| W13.c | ✗ The iPad has thrown the copy away                                                                                                                    | SET-10         | B       | **Gap, closed** | No requirement said it                 |
| W13.d | ✗ She was away for three weeks                                                                                                                         | SET-4          | B       | Covered         |                                        |
| W13.e | ✗ Her sign-in ended (after 90 days)                                                                                                                    | READY-3, SET-4 | B       | Covered         |                                        |
| W13.f | ✗ Her note clashes with one made meanwhile                                                                                                             | NOTE-4         | B       | **Gap, closed** | Keeping both was not said              |

### W14. Practise with nobody in the booth

| No.   | Step, or what goes wrong                                                                        | Requirement    | Release | Result          | What was missing, or a remark                 |
| ----- | ----------------------------------------------------------------------------------------------- | -------------- | ------- | --------------- | --------------------------------------------- |
| W14.1 | Grace presses "Lead the band" on her iPad. The others see "Grace is leading" and touch it once. | LEAD-1         | D       | Covered         |                                               |
| W14.2 | Her pedal turns everyone, by section: each sees it in their own key, size and columns.          | LEAD-1         | D       | Covered         |                                               |
| W14.3 | "From the bridge": she touches it, and all are there.                                           | LEAD-1         | D       | Covered         |                                               |
| W14.a | ✗ Grace's iPad sleeps, or she answers a message                                                 | LEAD-2         | D       | Covered         |                                               |
| W14.b | ✗ Two people lead                                                                               | LEAD-1         | D       | **Gap, closed** | Taking over, and taking it back, was not said |
| W14.c | ✗ Vic starts a real service meanwhile                                                           | LEAD-2         | D       | Covered         |                                               |
| W14.d | ✗ Someone does not follow                                                                       | LEAD-1, FOLL-7 | C, D    | Covered         |                                               |
| W14.e | ✗ Somebody has chosen to turn alone                                                             | FOLL-2, FOLL-7 | C       | Covered         |                                               |
| W14.f | ✗ The hall has no Wi-Fi                                                                         | LEAD-2         | D       | **Gap, closed** | No requirement said it                        |

### W15. "Can we try it lower?"

| No.   | Step, or what goes wrong                                                                                             | Requirement           | Release | Result          | What was missing, or a remark                                    |
| ----- | -------------------------------------------------------------------------------------------------------------------- | --------------------- | ------- | --------------- | ---------------------------------------------------------------- |
| W15.1 | Grace sets A, for everyone.                                                                                          | LIVE-1, LEAD-3        | C, D    | **Gap, closed** | Only possible while a service runs, and most practices have none |
| W15.2 | Every iPad shows A within two seconds. Leah's capo is worked out anew, and it says so. Ivy's numbers have not moved. | LIVE-1, VIEW-3        | B, C    | Covered         |                                                                  |
| W15.3 | They play. It is better. Grace keeps it for Sunday. Or she presses "Back to B".                                      | LIVE-1, REH-3, LEAD-3 | C, D    | **Gap, closed** | As above                                                         |
| W15.a | ✗ One iPad did not get it                                                                                            | CONN-3, LIVE-5        | C       | Covered         |                                                                  |
| W15.b | ✗ Someone is reading when it changes                                                                                 | ALL-5                 | —       | Covered         |                                                                  |
| W15.c | ✗ There is no PDF in A                                                                                               | LIVE-7                | C       | Covered         |                                                                  |
| W15.d | ✗ The new key is too low for the shapes Leah likes: her capo would be below zero                                     | VIEW-3                | B       | **Gap, closed** | A capo below zero was not said                                   |
| W15.e | ✗ They tried four keys and nobody knows which one won                                                                | REH-3, LEAD-3         | C, D    | **Gap, closed** | No requirement said it                                           |
| W15.f | ✗ It was meant for tonight only                                                                                      | REH-3, LEAD-3         | C, D    | **Gap, closed** | No requirement said it                                           |
| W15.g | ✗ Someone without the right wants to change it                                                                       | ACC-1, VIEW-2         | B       | Covered         |                                                                  |
| W15.h | ✗ The hub is away                                                                                                    | LIVE-4                | C       | Covered         |                                                                  |

### W16. Try another order, and keep it or not

| No.   | Step, or what goes wrong                                                                                                                             | Requirement           | Release | Result          | What was missing, or a remark                   |
| ----- | ---------------------------------------------------------------------------------------------------------------------------------------------------- | --------------------- | ------- | --------------- | ----------------------------------------------- |
| W16.0 | Grace changes the order on her iPad, with sections as large blocks. All charts and the slides of that service follow. After trying it she keeps it … | LIVE-2, REH-3, LEAD-3 | C, D    | **Gap, closed** | Keeping it as the song's own order was not said |
| W16.a | ✗ The song is being played                                                                                                                           | LIVE-3                | C       | Covered         |                                                 |
| W16.b | ✗ Vic and Grace both change it                                                                                                                       | LIVE-2                | C       | Covered         |                                                 |
| W16.c | ✗ Someone reads an order they have in their head                                                                                                     | VIEW-5                | B       | **Gap, closed** | Marking what is new was not said                |
| W16.d | ✗ A new section is needed                                                                                                                            | EDIT-5                | A       | **Gap, closed** | No requirement said it                          |
| W16.e | ✗ The practised order is not kept                                                                                                                    | REH-3                 | C       | Covered         |                                                 |

### W17. Write down what we decided

| No.   | Step, or what goes wrong                                                                                                                             | Requirement    | Release | Result          | What was missing, or a remark |
| ----- | ---------------------------------------------------------------------------------------------------------------------------------------------------- | -------------- | ------- | --------------- | ----------------------------- |
| W17.0 | Hold a section and touch one of the usual words: Drums out, Keys only, Build, Soft, Hold, Cut, 2x. It takes a second, which is about what a pencil … | NOTE-1, NOTE-2 | B       | Covered         |                               |
| W17.a | ✗ The song is edited, and the place of the note is gone                                                                                              | NOTE-2         | B       | Covered         |                               |
| W17.b | ✗ A private note is sent to all                                                                                                                      | NOTE-7         | B       | **Gap, closed** | No requirement said it        |
| W17.c | ✗ Notes cover the chords                                                                                                                             | NOTE-2         | B       | **Gap, closed** | Folding was not said          |
| W17.d | ✗ The keyboard does not come up                                                                                                                      | NOTE-6         | B       | **Gap, closed** | No requirement said it        |
| W17.e | ✗ Last month's notes are in the way                                                                                                                  | NOTE-3, PLAN-3 | A, B    | Covered         |                               |
| W17.f | ✗ No connection                                                                                                                                      | NOTE-4         | B       | Covered         |                               |

### W18. Practise with the slides

| No.   | Step, or what goes wrong                                                                                                                                | Requirement          | Release | Result          | What was missing, or a remark           |
| ----- | ------------------------------------------------------------------------------------------------------------------------------------------------------- | -------------------- | ------- | --------------- | --------------------------------------- |
| W18.0 | Beside "Go live" there is "Rehearse". The audience's screens stay as they are, it does not count as a service, and what is changed goes into Sunday's … | REH-1, REH-5, FOLL-1 | C       | Covered         |                                         |
| W18.a | ✗ Someone corrects a chart in the library while it runs                                                                                                 | LIVE-8               | C       | **Gap, closed** | No requirement said it                  |
| W18.b | ✗ Vic forgets to end the practice                                                                                                                       | REH-3                | C       | Works today     | Go live names the running service today |
| W18.c | ✗ Vic pressed "Go live" for a practice                                                                                                                  | REH-4                | C       | Covered         |                                         |
| W18.d | ✗ Vic is still in "Rehearse" when the service begins                                                                                                    | REH-2                | C       | Covered         |                                         |
| W18.e | ✗ Vic wants to see it on the projector                                                                                                                  | REH-1                | C       | Covered         |                                         |

### W19. Am I ready?

| No.   | Step, or what goes wrong                                                                                           | Requirement      | Release | Result          | What was missing, or a remark                  |
| ----- | ------------------------------------------------------------------------------------------------------------------ | ---------------- | ------- | --------------- | ---------------------------------------------- |
| W19.0 | The app opens on the next set, with one answer at the top: Ready, or the one thing to do. Behind it are the parts: | READY-1, SET-2   | B       | Covered         |                                                |
| W19.a | ✗ Every chart, PDF and font of the set is here                                                                     | READY-1          | B       | Covered         |                                                |
| W19.b | ✗ It is the newest version                                                                                         | READY-1, ALL-4   | B       | Covered         |                                                |
| W19.c | ✗ The sign-in lasts through today                                                                                  | READY-1, READY-3 | B       | Covered         |                                                |
| W19.d | ✗ It goes on following if the hub fails                                                                            | CONN-8           | C       | Covered         |                                                |
| W19.e | ✗ It runs from the Home Screen                                                                                     | READY-1          | B       | Covered         |                                                |
| W19.f | ✗ The screen stays on                                                                                              | READY-1, READY-2 | B       | Covered         |                                                |
| W19.g | ✗ The pedal arrives                                                                                                | READY-1          | B       | Covered         |                                                |
| W19.h | ✗ Battery, Do Not Disturb, orientation lock                                                                        | READY-2          | B       | Covered         |                                                |
| W19.i | ✗ A song is missing                                                                                                | SET-3            | B       | Covered         |                                                |
| W19.j | ✗ The church's Wi-Fi wants a login page, or is full                                                                | NET-2            | Before  | Covered         |                                                |
| W19.k | ✗ ordo itself was updated overnight                                                                                | SET-7            | B       | Covered         |                                                |
| W19.l | ✗ The iPad was updated overnight, and something is off                                                             | READY-1          | B       | **Gap, closed** | Again after an update of the iPad was not said |
| W19.m | ✗ The pedal does nothing                                                                                           | READY-4          | B       | **Gap, closed** | No requirement said it                         |
| W19.n | ✗ It was ready at home, and Grace changed the set since                                                            | READY-1, NEWS-3  | B       | Covered         |                                                |

### W20. Is the band ready?

| No.   | Step, or what goes wrong                                                                                                                   | Requirement | Release | Result  | What was missing, or a remark |
| ----- | ------------------------------------------------------------------------------------------------------------------------------------------ | ----------- | ------- | ------- | ----------------------------- |
| W20.0 | One page: each device that opened this set, with the name, "Ready", or what it lacks. "Leah: Tuesday's set." Grace calls across the stage. | BAND-1      | D       | Covered |                               |
| W20.a | ✗ Someone is not on the page                                                                                                               | BAND-1      | D       | Covered |                               |
| W20.b | ✗ "Ready" was an hour ago                                                                                                                  | BAND-1      | D       | Covered |                               |
| W20.c | ✗ People do not want to be watched                                                                                                         | BAND-1      | D       | Covered |                               |

### W21. Soundcheck

| No.   | Step, or what goes wrong                                                                                                                           | Requirement            | Release | Result          | What was missing, or a remark          |
| ----- | -------------------------------------------------------------------------------------------------------------------------------------------------- | ---------------------- | ------- | --------------- | -------------------------------------- |
| W21.0 | Vic opens "Run without the hub" and lets every iPad of the band follow: once for each iPad, and only while the hub is there. Then Vic goes live. … | CONN-2, FOLL-9, FOLL-1 | C       | Covered         |                                        |
| W21.a | ✗ One iPad does not follow                                                                                                                         | CONN-9                 | C       | **Gap, closed** | No requirement said it                 |
| W21.b | ✗ It looks connected and is not, after sleeping                                                                                                    | CONN-3                 | C       | Covered         |                                        |
| W21.c | ✗ An iPad follows another room                                                                                                                     | FOLL-9                 | C       | Covered         |                                        |
| W21.d | ✗ Vic is live with last week's plan                                                                                                                | FOLL-9                 | C       | Covered         |                                        |
| W21.e | ✗ Charts lag behind the slides                                                                                                                     | FOLL-1                 | C       | Covered         |                                        |
| W21.f | ✗ An iPad was never paired                                                                                                                         | CONN-10                | C       | **Gap, closed** | No requirement said it                 |
| W21.g | ✗ The iPads cannot be told apart in the list                                                                                                       | CONN-10                | C       | **Gap, closed** | No requirement said it                 |
| W21.h | ✗ A pedal turns the page, and following is lost                                                                                                    | FOLL-7, TURN-2         | B, C    | **Gap, closed** | The setting for the pedal was not said |

### W22. A change before the doors open

| No.   | Step, or what goes wrong                                                                                                                            | Requirement            | Release | Result          | What was missing, or a remark                                               |
| ----- | --------------------------------------------------------------------------------------------------------------------------------------------------- | ---------------------- | ------- | --------------- | --------------------------------------------------------------------------- |
| W22.0 | Grace changes the key and skips the song, from her iPad or by asking Vic. All iPads and the slides have it. Everyone sees the short list "Changed … | LIVE-1, LIVE-2, LIVE-6 | C       | Covered         |                                                                             |
| W22.a | ✗ An iPad is in a bag, or asleep                                                                                                                    | LIVE-6                 | C       | Covered         |                                                                             |
| W22.b | ✗ An iPad is offline                                                                                                                                | LIVE-5, LIVE-9         | C       | **Gap, closed** | The leader's list was in release D (BAND-1), and this journey needs it in C |
| W22.c | ✗ The paper is already printed                                                                                                                      | SPARE-2, SPARE-3       | C       | Covered         |                                                                             |
| W22.d | ✗ Grace and Vic change different things                                                                                                             | LIVE-2                 | C       | Covered         |                                                                             |
| W22.e | ✗ The change was wrong                                                                                                                              | LIVE-1, ALL-9          | C       | Covered         |                                                                             |

### W23. An iPad is flat, broken or at home

| No.   | Step, or what goes wrong                                                                                                                        | Requirement              | Release | Result          | What was missing, or a remark          |
| ----- | ----------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------ | ------- | --------------- | -------------------------------------- |
| W23.0 | Any iPad or phone: "Use this one for today". Sam scans a code from Grace's or anyone's iPad, picks Keys, and has the set. If he signs in, his … | SPARE-1, SPARE-2, VIEW-6 | B, C    | Covered         |                                        |
| W23.a | ✗ He does not remember his password                                                                                                             | SPARE-1, SET-8           | B, C    | Covered         |                                        |
| W23.b | ✗ The borrowed iPad belongs to someone else                                                                                                     | SPARE-1                  | C       | Covered         |                                        |
| W23.c | ✗ The printer is out of reach                                                                                                                   | SPARE-2                  | C       | Covered         |                                        |
| W23.d | ✗ Only one iPad for two people                                                                                                                  | VIEW-1                   | B       | **Gap, closed** | A view for two people was not said     |
| W23.e | ✗ Everything fails                                                                                                                              | SPARE-2                  | C       | **Gap, closed** | The line on the checklist was not said |

### W24. Play the set

| No.   | Step, or what goes wrong                                                                                                                     | Requirement     | Release | Result          | What was missing, or a remark                                                 |
| ----- | -------------------------------------------------------------------------------------------------------------------------------------------- | --------------- | ------- | --------------- | ----------------------------------------------------------------------------- |
| W24.1 | The set is open, the first chart is up, the screen stays on.                                                                                 | TURN-3          | B       | Covered         |                                                                               |
| W24.2 | The booth shows a slide, and each chart brings that section to the upper part of the screen. What comes next is in view before it is needed. | FOLL-1, FOLL-3  | C       | Covered         |                                                                               |
| W24.3 | Between songs, the next chart comes with its key, capo and tempo in large letters.                                                           | VIEW-3, VIEW-5  | B       | Covered         |                                                                               |
| W24.4 | Dan touches the tempo: it flashes, and nobody hears it.                                                                                      | VIEW-9          | B       | **Gap, closed** | It was among the practice tools for later, but the drummer needs it on Sunday |
| W24.a | ✗ Vic is late with a slide, and the chart with it                                                                                            | FOLL-3, FOLL-7  | C       | Covered         |                                                                               |
| W24.b | ✗ Vic presses too early, or the wrong slide                                                                                                  | FOLL-8          | C       | Covered         |                                                                               |
| W24.c | ✗ Vic is not there, or does something else                                                                                                   | TURN-1, FOLL-7  | B, C    | Covered         |                                                                               |
| W24.d | ✗ A palm on the screen                                                                                                                       | TURN-5          | B       | Covered         |                                                                               |
| W24.e | ✗ The app is swiped away by accident                                                                                                         | TURN-6          | B       | Covered         |                                                                               |
| W24.f | ✗ A message covers the chart                                                                                                                 | READY-2         | B       | Covered         |                                                                               |
| W24.g | ✗ The screen dims                                                                                                                            | TURN-3, READY-2 | B       | Covered         |                                                                               |
| W24.h | ✗ The sun, or the light on the stage                                                                                                         | VIEW-1          | B       | **Gap, closed** | One touch, always in one place, was not said                                  |
| W24.i | ✗ The chart has a wrong chord                                                                                                                | NOTE-5          | B       | Covered         |                                                                               |

### W25. The band leaves the plan

| No.   | Step, or what goes wrong                                                                                                          | Requirement     | Release | Result          | What was missing, or a remark               |
| ----- | --------------------------------------------------------------------------------------------------------------------------------- | --------------- | ------- | --------------- | ------------------------------------------- |
| W25.1 | She sings it. Vic hears it and touches Chorus. Every chart goes back to the chorus.                                               | FOLL-1, FOLL-6  | C       | Covered         |                                             |
| W25.2 | The charts show it as "again", and the order at the top shows where they are now.                                                 | FOLL-6          | C       | **Gap, closed** | Showing the place in the order was not said |
| W25.3 | After it Grace goes to the bridge that was left out. It is one touch for Vic, and it is in every chart, under "Not in the order". | FOLL-6, LIVE-10 | C       | **Gap, closed** | No requirement said it                      |
| W25.a | ✗ Vic does not notice                                                                                                             | VIEW-5          | B       | Covered         |                                             |
| W25.b | ✗ Which of the three choruses?                                                                                                    | FOLL-6          | C       | Covered         |                                             |
| W25.c | ✗ Grace wants to tell Vic                                                                                                         | —               | —       | Later           | Wishes to the booth                         |
| W25.d | ✗ She changes the key in the middle                                                                                               | FOLL-10         | C       | Covered         |                                             |
| W25.e | ✗ She ends early                                                                                                                  | FOLL-1          | C       | Covered         |                                             |
| W25.f | ✗ Half follow, half have turned themselves                                                                                        | ALL-4, FOLL-7   | C       | Covered         |                                             |

### W26. Look ahead, and come back

| No.   | Step, or what goes wrong                                                                              | Requirement | Release | Result          | What was missing, or a remark               |
| ----- | ----------------------------------------------------------------------------------------------------- | ----------- | ------- | --------------- | ------------------------------------------- |
| W26.0 | He touches the next song. His iPad stops following. A large button stays: "Back to the band: Chorus". | FOLL-7      | C       | Covered         |                                             |
| W26.a | ✗ He forgets that he is not following                                                                 | FOLL-7      | C       | **Gap, closed** | Asking louder at the next song was not said |
| W26.b | ✗ He opens the wrong song and does not know the way                                                   | VIEW-10     | B       | **Gap, closed** | No requirement said it                      |

### W27. Instrumentals, prayer and the talk

| No.   | Step, or what goes wrong                                                                                                     | Requirement     | Release | Result          | What was missing, or a remark                     |
| ----- | ---------------------------------------------------------------------------------------------------------------------------- | --------------- | ------- | --------------- | ------------------------------------------------- |
| W27.1 | Instrumental. The order has it as a band-only section. When Vic takes the words away, the charts go to it, if it comes next. | FOLL-5          | C       | Covered         |                                                   |
| W27.2 | Prayer. Vic clears the words. The chart stays where it is.                                                                   | FOLL-5          | C       | Covered         |                                                   |
| W27.3 | Talk. The charts show the next song and "After the talk". The iPad may sleep.                                                | FOLL-11         | C       | **Gap, closed** | FOLL-5 would have left the chart on the last song |
| W27.4 | The last song. On waking, the iPad is in the right place within two seconds.                                                 | TURN-6          | B       | Covered         |                                                   |
| W27.a | ✗ Vic leaves the last words up during the instrumental                                                                       | FOLL-3          | C       | Covered         |                                                   |
| W27.b | ✗ Vic takes the words away for another reason                                                                                | FOLL-3, FOLL-5  | C       | Covered         |                                                   |
| W27.c | ✗ The iPad slept through a change                                                                                            | LIVE-6          | C       | Covered         |                                                   |
| W27.d | ✗ It wakes and has no connection                                                                                             | CONN-3          | C       | Covered         |                                                   |
| W27.e | ✗ The hub is away, and the iPads slept through the talk                                                                      | CONN-3, CONN-11 | C       | **Gap, closed** | No requirement said it                            |

### W28. A song nobody planned

| No.   | Step, or what goes wrong                                                                            | Requirement    | Release | Result           | What was missing, or a remark |
| ----- | --------------------------------------------------------------------------------------------------- | -------------- | ------- | ---------------- | ----------------------------- |
| W28.1 | Grace finds it on her iPad and says the key. Every iPad gets "Amazing Grace, in G" as the next one. | ADHOC-1, SET-5 | B, D    | Covered          |                               |
| W28.2 | Vic finds the words and puts them on the screens.                                                   | ADHOC-1        | D       | Covered          |                               |
| W28.3 | After the service it is part of what was played.                                                    | PLAN-5         | A       | Covered          |                               |
| W28.a | ✗ No hub                                                                                            | ADHOC-2        | D       | Covered          |                               |
| W28.b | ✗ It is not in the library                                                                          | —              | —       | Nothing to build |                               |
| W28.c | ✗ It has words and no chart                                                                         | VIEW-8         | B       | Covered          |                               |
| W28.d | ✗ Vic finds another version than Grace                                                              | ADHOC-1        | D       | Covered          |                               |
| W28.e | ✗ Grace sends the wrong song                                                                        | ADHOC-1        | D       | **Gap, closed**  | Replacing it was not said     |

### W29. The connection goes

| No.   | Step, or what goes wrong                                                                                                                        | Requirement    | Release | Result          | What was missing, or a remark                                 |
| ----- | ----------------------------------------------------------------------------------------------------------------------------------------------- | -------------- | ------- | --------------- | ------------------------------------------------------------- |
| W29.1 | The chart stays, whatever happened.                                                                                                             | ALL-1          | —       | Covered         |                                                               |
| W29.2 | If the hub is gone, or cannot be found, Booth takes over within ten seconds and paired iPads follow it directly. Nobody on stage does anything. | CONN-1         | C       | Covered         |                                                               |
| W29.3 | If Booth cannot be reached either, a small line says "Not following" after some seconds. Everyone turns by hand.                                | CONN-3         | C       | Covered         |                                                               |
| W29.4 | When it is back, whoever has touched nothing follows again. Whoever has turned by hand gets "Back to the band".                                 | CONN-4         | C       | Covered         |                                                               |
| W29.a | ✗ The internet; the church's network works                                                                                                      | NET-1          | Before  | Covered         |                                                               |
| W29.b | ✗ The hub                                                                                                                                       | CONN-1, ALL-2  | C       | Covered         |                                                               |
| W29.c | ✗ The hub, and then one iPad closes or reloads its page                                                                                         | CONN-7         | C       | Covered         |                                                               |
| W29.d | ✗ The hub, and then Booth's page is reloaded                                                                                                    | CONN-7         | C       | Covered         |                                                               |
| W29.e | ✗ The Wi-Fi                                                                                                                                     | ALL-2, CONN-3  | C       | Covered         |                                                               |
| W29.f | ✗ The Wi-Fi keeps devices from each other, as guest networks do                                                                                 | CONN-1, CONN-8 | C       | Covered         |                                                               |
| W29.g | ✗ It comes and goes                                                                                                                             | CONN-5         | C       | Covered         |                                                               |
| W29.h | ✗ Booth's computer; the hub is there                                                                                                            | CONN-4         | C       | **Gap, closed** | The booth's computer changing within one service was not said |
| W29.i | ✗ Booth's computer, and the hub is away                                                                                                         | CONN-1, CONN-8 | C       | Covered         |                                                               |
| W29.j | ✗ Only one iPad                                                                                                                                 | CONN-3         | C       | Covered         |                                                               |
| W29.k | ✗ The power                                                                                                                                     | ALL-2          | —       | Covered         |                                                               |

### W30. My iPad fails in the middle of a song

| No.   | Step, or what goes wrong                                                                                                                             | Requirement     | Release | Result           | What was missing, or a remark        |
| ----- | ---------------------------------------------------------------------------------------------------------------------------------------------------- | --------------- | ------- | ---------------- | ------------------------------------ |
| W30.0 | She looks at the stage screen for the words and plays on. If the iPad lives, she touches the icon and has her place within two seconds. If it does … | TURN-6, SPARE-1 | B, C    | Covered          |                                      |
| W30.a | ✗ The app closes itself again and again                                                                                                              | TURN-7          | B       | **Gap, closed**  | How long it stays plain was not said |
| W30.b | ✗ One song makes it fail                                                                                                                             | TURN-7          | B       | Covered          |                                      |
| W30.c | ✗ A large PDF fills the memory, and the iPad ends the app without a word                                                                             | TURN-7, TURN-8  | B       | Covered          |                                      |
| W30.d | ✗ The iPad starts again and asks for its code                                                                                                        | —               | —       | Nothing to build |                                      |
| W30.e | ✗ It is flat                                                                                                                                         | SPARE-1         | C       | Covered          |                                      |
| W30.f | ✗ It asks for a sign-in                                                                                                                              | SET-4, READY-3  | B       | Covered          |                                      |
| W30.g | ✗ The hub is away while it starts again                                                                                                              | TURN-6, CONN-3  | B, C    | Covered          |                                      |
| W30.h | ✗ The pedal dies                                                                                                                                     | TURN-1, FOLL-1  | B, C    | Covered          |                                      |

### W31. The second service, and the other room

| No.   | Step, or what goes wrong                                                                                                                            | Requirement    | Release | Result          | What was missing, or a remark           |
| ----- | --------------------------------------------------------------------------------------------------------------------------------------------------- | -------------- | ------- | --------------- | --------------------------------------- |
| W31.0 | The first service ends and the charts go back to the top. What was changed live is in the next plan if it is the same one. In the other room each … | ROOM-1, FOLL-9 | C, D    | Covered         |                                         |
| W31.a | ✗ The two services are two plans                                                                                                                    | ROOM-1         | D       | Covered         |                                         |
| W31.b | ✗ Someone plays in both rooms                                                                                                                       | FOLL-9         | C       | Covered         |                                         |
| W31.c | ✗ There are ten minutes between them                                                                                                                | READY-1        | B       | Covered         |                                         |
| W31.d | ✗ The first service was never ended                                                                                                                 | ROOM-1         | D       | **Gap, closed** | "Next service" on the iPad was not said |

### W32. A weekend without the hub

| No.   | Step, or what goes wrong                                                                                                                               | Requirement    | Release | Result          | What was missing, or a remark   |
| ----- | ------------------------------------------------------------------------------------------------------------------------------------------------------ | -------------- | ------- | --------------- | ------------------------------- |
| W32.1 | At church. Vic's "Run without the hub" is ready for every session. Each iPad opens ordo once, says "Ready for 5 sets", and is paired with the laptop … | SET-2, CONN-2  | B, C    | Later           | Five sets at once               |
| W32.2 | There. The iPads follow the laptop over the router. In breaks they keep ordo open.                                                                     | CONN-1         | C       | Covered         |                                 |
| W32.3 | The set changes. Vic changes it in Booth, order, key or a new song, and goes live. iPads that follow get what Booth has.                               | LIVE-4, CONN-6 | C       | Covered         |                                 |
| W32.4 | Monday. What was changed in Booth goes to the hub after the last session. What the musicians typed on their iPads goes from each iPad.                 | NOTE-4         | B       | Covered         |                                 |
| W32.a | ✗ An iPad was not paired at church                                                                                                                     | ALL-2, CONN-2  | C       | Covered         |                                 |
| W32.b | ✗ An iPad was not opened at church                                                                                                                     | SET-3          | B       | Covered         |                                 |
| W32.c | ✗ It slept for hours, or was reloaded                                                                                                                  | CONN-7         | C       | Covered         |                                 |
| W32.d | ✗ The iPad leaves the router for mobile data, because the router has no internet                                                                       | NET-3          | Before  | **Gap, closed** | No requirement said it          |
| W32.e | ✗ A set was changed, and an iPad does not follow                                                                                                       | ALL-4, LIVE-5  | C       | Covered         |                                 |
| W32.f | ✗ Grace wants to change the key from her iPad                                                                                                          | LIVE-4         | C       | Covered         |                                 |
| W32.g | ✗ A new song was typed in without chords                                                                                                               | IN-10          | A       | **Gap, closed** | No requirement said it          |
| W32.h | ✗ The laptop dies                                                                                                                                      | CONN-1, CONN-8 | C       | Covered         |                                 |
| W32.i | ✗ Both the church and the retreat changed a song                                                                                                       | EDIT-4         | A       | **Gap, closed** | Would have lost chords silently |
| W32.j | ✗ Someone's note was typed there and never came home                                                                                                   | NOTE-4         | B       | Covered         |                                 |

### W33. Keep what we learned

| No.   | Step, or what goes wrong                                                                                                                             | Requirement | Release | Result          | What was missing, or a remark      |
| ----- | ---------------------------------------------------------------------------------------------------------------------------------------------------- | ----------- | ------- | --------------- | ---------------------------------- |
| W33.0 | One short list: "Played in A, planned in B." "The bridge twice." "Wrong chord marked by Sam, verse 2." "Two notes for everyone." For each: keep it … | AFTER-1     | D       | **Gap, closed** | The order of the list was not said |
| W33.a | ✗ She never opens the list                                                                                                                           | AFTER-1     | D       | **Gap, closed** | Offering it again was not said     |
| W33.b | ✗ What worked for Jo becomes the rule for everyone                                                                                                   | AFTER-2     | D       | Covered         |                                    |
| W33.c | ✗ A change was kept by mistake                                                                                                                       | ALL-9       | —       | Covered         |                                    |

### W34. Report the songs, and not repeat them

| No.   | Step, or what goes wrong                                                                                                                        | Requirement    | Release | Result          | What was missing, or a remark            |
| ----- | ----------------------------------------------------------------------------------------------------------------------------------------------- | -------------- | ------- | --------------- | ---------------------------------------- |
| W34.0 | ordo knows what was played. Ruth picks two dates and gets a list with title, author, CCLI number and how often, and whether it was printed or … | AFTER-3        | D       | Covered         |                                          |
| W34.a | ✗ A song has no CCLI number                                                                                                                     | AFTER-3        | D       | **Gap, closed** | Correcting earlier services was not said |
| W34.b | ✗ Practices are counted                                                                                                                         | REH-4, AFTER-3 | C, D    | Covered         |                                          |
| W34.c | ✗ A song was planned and not played                                                                                                             | AFTER-3        | D       | **Gap, closed** | Correcting by hand was not said          |
| W34.d | ✗ Records older than a year are gone                                                                                                            | PLAN-6         | A       | Covered         |                                          |

### W35. Somebody leaves, or an iPad is lost

| No.   | Step, or what goes wrong                                                                                                     | Requirement  | Release | Result          | What was missing, or a remark                             |
| ----- | ---------------------------------------------------------------------------------------------------------------------------- | ------------ | ------- | --------------- | --------------------------------------------------------- |
| W35.0 | She ends that person's access, or only that device's. At its next contact with the hub, everything of ordo on it is removed. | ACC-2        | B       | Covered         |                                                           |
| W35.a | ✗ The lost iPad never goes online again                                                                                      | ACC-2        | B       | **Gap, closed** | "Not seen since" and the end of an old copy were not said |
| W35.b | ✗ A PDF was saved outside of ordo                                                                                            | ACC-3        | B       | Covered         |                                                           |
| W35.c | ✗ It is ended by mistake, on a Sunday morning                                                                                | ACC-2, ACC-4 | B       | Covered         |                                                           |
| W35.d | ✗ Grace leaves                                                                                                               | ACC-6        | B       | **Gap, closed** | No requirement said it                                    |
