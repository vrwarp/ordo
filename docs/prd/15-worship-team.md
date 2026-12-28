# The worship team's week

**Status: proposed (2026-12-28). None of the chart journeys is built.** These are the journeys of the people who choose, practise and
play the songs, from an empty plan to the week after, with what goes wrong on the way and how they get back. They come before the
requirements: what to build, and in which order, follows from them, and is in [prd/16](16-charts.md).

The band uses WorshipTools for this today. ordo runs the screens.

"Today" is 0.41.0, in which Booth runs a whole weekend without the hub and iPads can follow it directly
([design/42](../design/42-running-without-the-hub.md), [ADR 0038](../adr/0038-ipads-follow-booth.md)). What that release does for the stage page
is what the charts need as well, and several recovery paths below are built on it.

**The aim:** every musician has the right chart, in the key and order the band will play, and nothing that breaks takes it away from
them in the middle of a song.

## What is settled

| Decision (owner, 2026-12-28)              | What follows                                                                                  |
| ----------------------------------------- | --------------------------------------------------------------------------------------------- |
| No scheduling                             | ordo does not know who plays on Sunday. The set goes to everyone in the band                  |
| A web app on the iPad                     | The limits in [What a web app cannot do](#what-a-web-app-cannot-do) are part of every journey |
| No Pencil for now                         | Notes are typed. Whoever draws on charts today loses that                                     |
| Chord charts **and** PDFs, both in full   | [Two kinds of chart](#two-kinds-of-chart). A song may have both, and each person picks        |
| Each person chooses who turns their pages | [Who turns my pages](#who-turns-my-pages). Nobody has to know how the band does it today      |

Also taken as given, and open to objection: practice tracks with a mix for each instrument are not rebuilt; ordo links to recordings.

## The people in these journeys

| Who                       | What they need from a chart                                             | Access         |
| ------------------------- | ----------------------------------------------------------------------- | -------------- |
| **Grace**, worship leader | Chooses the songs, sets keys and orders, leads from guitar with a pedal | Booth: prepare |
| **Leah**, acoustic guitar | Shapes she can play: capo, in a key of her own                          | Booth: view    |
| **Sam**, keys             | The sounding key; sometimes a PDF with notes on staves                  | Booth: view    |
| **Ivy**, bass             | Numbers instead of letters                                              | Booth: view    |
| **Jo**, vocals            | Words only, large                                                       | Booth: view    |
| **Dan**, drums            | Tempo, order, and what happens where. Hardly any chords                 | Booth: view    |
| **Nia**, stands in        | Everything, two hours before the service, never having used ordo        | None yet       |
| **Vic**, booth volunteer  | Runs the slides. Follows the band and does not read music               | Booth: run     |
| **Ruth**, admin           | Lets people in, and out                                                 | Admin          |

**Words used here.** A _chart_ is a song's words with its chords. The _set_ is the songs of one plan. The _sounding key_ is what the room
hears; the _reading key_ is what one person sees (with a capo they differ). A _section_ is Verse 1, Chorus, or an instrumental. To
_follow_ is to let the running service move the chart.

## Two kinds of chart

A **chord chart** is text: ordo knows each word and chord. A **PDF** is a picture of pages. Both are kept offline, open in the set, follow the
band, and take the pedal. What differs:

|                                           | Chord chart         | PDF                                                      |
| ----------------------------------------- | ------------------- | -------------------------------------------------------- |
| Another key                               | Any, at once        | Only the keys there is a PDF in                          |
| Capo, numbers, words only, larger letters | Yes                 | No. Two fingers enlarge the page                         |
| Follows by section                        | By itself           | Once somebody has marked where each section begins (W36) |
| This Sunday's order                       | Drawn in that order | The pages stay; ordo jumps to the marked place           |
| Notes at a section                        | Beside it           | At the mark, in the margin                               |
| Words changed on a slide                  | Change here too     | Do not. The PDF is marked "older than the words"         |

A song can have a chord chart and several PDFs: in D and in B, for piano and for voices. Each person picks one for each song. ordo opens the PDF
in Sunday's key if there is one, and **never one in another key without saying so.**

## Who turns my pages

Each person chooses for their own iPad, and can choose again at any time, also in the middle of a service. It changes nothing for anybody else.

| Choice                       | What moves the chart                                                                | For                                                     |
| ---------------------------- | ----------------------------------------------------------------------------------- | ------------------------------------------------------- |
| **The band** (to begin with) | The booth in a service; whoever leads in a practice without one (W14)               | Most people                                             |
| **The band, by the song**    | The next song comes by itself. Within the song they turn                            | Who plays from a PDF nobody marked, or likes to read on |
| **Me**                       | Only their pedal or touch. "The band is at: Chorus" shows, and one touch goes there | Who knows the songs, or is distracted by movement       |

Two things are chosen apart from it: what a **pedal** does (turn the page, or move within the section only), and whether this person **may lead**
others (whoever may prepare plans). A pedal or a touch always wins for the moment, whatever was chosen (rule 3).

## Nine rules for when things break

The recovery paths below all come from these. A design that breaks one of them needs a reason.

1. **The chart stays.** No update, lost connection, ended sign-in or error takes a chart off the screen while it is being read.
2. **Each iPad can finish the service alone.** Following is a help. Without it, the whole set is still there and turns by hand.
3. **The musician's hand wins.** Touch the chart or the pedal, and it stops following until they say so.
4. **It never pretends.** It says whether it follows, and how old its copy is. Out of date and labelled is fine; out of date and
   silent is not.
5. **Nothing jumps mid-song.** A change to the song being played waits behind a small notice. Songs not yet played change at once.
6. **Everyone's or only mine** is said on the control, before it is pressed. Personal settings never reach anybody else.
7. **One touch back, no typing.** On stage, every recovery is one large target or one press of the pedal, short or long. Signing in is never one of them.
8. **The band's iPads never change the screens.** What the congregation sees is moved by Booth alone ([ADR 0038](../adr/0038-ipads-follow-booth.md)).
9. **What was changed can be undone,** and it shows who changed it and when.

**The ladder.** When something fails, a musician drops one step and plays on. Each step works without the
ones above it. From 1 to 2 nobody notices anything; from 2 to 3 the chart says so.

| Step | What they have                                          | Lost when                                                                        |
| ---- | ------------------------------------------------------- | -------------------------------------------------------------------------------- |
| 1    | A chart that follows the service, through the hub       | The hub is gone, or the way to it                                                |
| 2    | A chart that follows Booth directly, without the hub    | The iPad was never paired with that computer, was reloaded, or the Wi-Fi is gone |
| 3    | The whole set on this iPad, turned by pedal or touch    | The iPad is flat, broken or forgotten                                            |
| 4    | A spare iPad or a phone, or the stand of a neighbour    | There is none in reach                                                           |
| 5    | Paper, printed that morning                             | Nobody printed it, or the key has changed                                        |
| 6    | The words on the stage screen, and Grace calling it out | —                                                                                |

## The journeys at a glance

"Today" is ordo's current build: **yes**, **partly** (pieces exist, the journey does not) or **no**. "When" is a proposal: **first**
(the band cannot leave WorshipTools without it), **next**, or **later**.

| #                      | Journey                                 | Who             | Today  | When  |
| ---------------------- | --------------------------------------- | --------------- | ------ | ----- |
| **Choose the songs**   |                                         |                 |        |       |
| W1                     | Choose Sunday's songs                   | Grace           | Partly | First |
| W2                     | Bring in a song we do not have          | Grace           | Partly | First |
| W3                     | Get the chart right                     | Grace           | No     | First |
| W36                    | Make a PDF follow the band              | Grace, Sam      | No     | First |
| W4                     | Set the key, order and notes for Sunday | Grace           | Partly | First |
| W5                     | Plan with someone, or hand it over      | Grace           | Partly | Next  |
| **Get it to the band** |                                         |                 |        |       |
| W6                     | Tell the band that the set is ready     | Grace           | No     | First |
| W7                     | Get it on my iPad, once                 | All             | Partly | First |
| W8                     | Make the chart mine                     | All             | No     | First |
| W9                     | The set changes on Thursday             | Grace, all      | Partly | First |
| W10                    | Somebody stands in                      | Nia, Grace      | Partly | Next  |
| **Practise alone**     |                                         |                 |        |       |
| W11                    | Learn the songs                         | All             | Partly | First |
| W12                    | Work on the hard part                   | All             | No     | Later |
| W13                    | Practise where there is no internet     | All             | Partly | First |
| **Practise together**  |                                         |                 |        |       |
| W14                    | Practise with nobody in the booth       | Grace, all      | No     | Next  |
| W15                    | "Can we try it lower?"                  | Grace, all      | No     | First |
| W16                    | Try another order, and keep it or not   | Grace, all      | Partly | First |
| W17                    | Write down what we decided              | All             | Partly | First |
| W18                    | Practise with the slides                | Vic, Grace, all | Partly | First |
| **The morning**        |                                         |                 |        |       |
| W19                    | Am I ready?                             | All             | No     | First |
| W20                    | Is the band ready?                      | Grace           | No     | Next  |
| W21                    | Soundcheck                              | All             | Partly | First |
| W22                    | A change before the doors open          | Grace, Vic      | Partly | First |
| W23                    | An iPad is flat, broken or at home      | Anyone          | No     | First |
| **The service**        |                                         |                 |        |       |
| W24                    | Play the set                            | All             | No     | First |
| W25                    | The band leaves the plan                | Grace, Vic, all | Partly | First |
| W26                    | Look ahead, and come back               | Anyone          | No     | First |
| W27                    | Instrumentals, prayer and the talk      | All             | No     | First |
| W28                    | A song nobody planned                   | Grace, Vic      | Partly | Next  |
| W29                    | The connection goes                     | All             | Partly | First |
| W30                    | My iPad fails in the middle of a song   | Anyone          | No     | First |
| W31                    | The second service, and the other room  | All             | Partly | Next  |
| W32                    | A weekend without the hub               | All             | Partly | Later |
| **Afterwards**         |                                         |                 |        |       |
| W33                    | Keep what we learned                    | Grace           | Partly | Next  |
| W34                    | Report the songs, and not repeat them   | Grace, Ruth     | No     | Next  |
| W35                    | Somebody leaves, or an iPad is lost     | Ruth            | Partly | First |

---

## Choose the songs

### W1. Choose Sunday's songs

**Who and when.** Grace, on Monday evening on her sofa, with the sermon's theme and an empty plan.

**The journey.**

1. She copies last week's plan to a new date, or starts an empty one.
2. She searches by title, a line, a tag or a theme, and narrows by key and tempo. Each song says when it was last played.
3. She adds five, drags them into order, and sees keys, tempos and time (4/4, 6/8) side by side: G, G, D, B, B.
4. She puts two more under "Maybe". The band does not see those as part of the set. (**Next**; the rest of this journey is First, because
   she has it in WorshipTools today.)

**Done when.** Five songs are in order in ten minutes, without a spreadsheet of what was sung when.

**Today.** Plans, dates, copying a plan, order and search are there. Nothing sorts by key, tempo or last played, though services are
kept for a year, and there is no "Maybe".

| What goes wrong                           | How it shows                                                                                                           | The way back                                                                                            |
| ----------------------------------------- | ---------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------- |
| There are three versions of the song      | They stand together, with key, last played and chart                                                                   | She opens two side by side and picks. The others are not deleted                                        |
| The song was sung last week               | "Played last Sunday" on its row before it is added                                                                     | She adds it anyway or not. It is a hint and never refuses                                               |
| It was planned last week and then skipped | It does not say "Played last Sunday": what was on the screens in a service counts, not the plan, "Maybe" or a practice | —                                                                                                       |
| The song has words but no chart           | "No chart" in the search and in the plan                                                                               | She adds one (W3) or keeps it. It stays on the list of what is missing before the set is announced (W6) |
| She edits the wrong Sunday                | The date is at the top of the plan at all times                                                                        | Undo, or the plan's history                                                                             |
| Her connection drops                      | "Not saved yet" on the plan                                                                                            | She goes on. It is saved when the connection is back; if somebody changed the plan meanwhile, W5        |

### W2. Bring in a song we do not have

**Who and when.** Grace, with a song from SongSelect, a ChordPro file from a friend, a PDF she bought, or words from a web page.

**The journey.**

1. She drops the file, or pastes the text.
2. She sees the chart and the slides it makes, side by side, before anything is saved: title, key, tempo, time, sections, credits.
3. She corrects what was read wrong, and saves one song. The slides and the chart come from the same words.
4. A PDF is attached to a song as another chart of it, with the key it is in.

**Done when.** A SongSelect file is a song with a correct chart and slides in one minute, and the chords stand over the same syllables
as in the file.

**Today.** SongSelect and ChordPro files, and pasted text, make slides. The place of every chord is lost, as are a section that has only chords, the
time signature and the capo, and the file itself is not kept. A PDF becomes slides.

| What goes wrong                                                                      | How it shows                                             | The way back                                                                                                                         |
| ------------------------------------------------------------------------------------ | -------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------ |
| The song is there already                                                            | "You have this song" with both, before saving            | Add the chart to the song she has, keep both, or stop. Never a silent second copy                                                    |
| It is there under another title                                                      | The CCLI number is the same, and that is looked at first | As above                                                                                                                             |
| Their SongSelect gives only a PDF or plain words                                     | "Words only", and what is missing                        | Attach the PDF (W36), or paste the chords over the words. Which files their subscription gives has to be looked up before the change |
| Chords pasted from a web page have slipped, because its letters are not equally wide | Chords stand in the middle of words in the preview       | One press: "Move all to the next syllable". Then one by one (W3)                                                                     |
| The song came in before ordo kept chords                                             | "No chart" in the library, with a list of all such songs | Drop the file again: it adds chords to the existing song. Its slides, orders and past plans stay                                     |
| The words in the file and on the slides differ                                       | The lines that differ are marked                         | She picks, line by line, which is right. Nothing is overwritten unasked                                                              |
| A chord or a line cannot be read                                                     | It is marked in the preview, in its place                | She types it, or leaves it as plain text. The rest of the song is imported all the same                                              |
| A chord line is taken for words, or the other way round                              | It looks wrong in the preview                            | One press on the line: "These are chords"                                                                                            |
| No key is given                                                                      | "Key?" with a guess from the chords                      | She confirms it. Until then the song cannot be transposed, and says so                                                               |
| The PDF is a scan, or too large                                                      | Its size, and "Shown as it is: no key change, no capo"   | It is made smaller for the iPad; the original is kept                                                                                |
| The file is broken or is not a song                                                  | What is wrong, in words                                  | Paste the text instead. Nothing half-made stays in the library                                                                       |

### W3. Get the chart right

**Who and when.** Grace, at a computer or on her iPad. The chart is nearly right: a chord is on the wrong syllable, the band plays an
intro that has no words, and the bridge has a note for the drums.

**The journey.**

1. She opens the chart, touches a syllable and picks or types a chord. She moves one by dragging it, or a
   letter at a time with two arrows, because a finger covers what it drags.
2. She adds sections for the band only: Intro, Turnaround, Instrumental. She fills them with bars, since there is no
   syllable to touch: `G | D/F# | Em7 | C`. They are in the order with the others, and **the congregation
   never sees them**.
3. She adds a direction that belongs to the song in general: "Drums in on beat 3".
4. She looks at it as each person will: capo 4, numbers, words only.

**Done when.** She fixes a chord in ten seconds; a change to the words shows on the slides and in the chart, and she made it once.

**Today.** No chart exists. Notes for the stage can be typed on slides, by hand.

| What goes wrong                                                 | How it shows                                                                                                                                              | The way back                                                                                                                      |
| --------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------- |
| Someone changes the words, and a chord has no syllable any more | The chord stays at the nearest place, marked "check"                                                                                                      | She drags it or removes it. A chord is never dropped by an edit of words                                                          |
| A line is split over two slides                                 | Not at all: the chart shows whole lines, whatever the slides do                                                                                           | Nothing to do. Slide breaks belong to the slides                                                                                  |
| A band-only section appears on a screen                         | It must not. This is a fault, and a test                                                                                                                  | Booth clears the words, as for any slide                                                                                          |
| Chinese words, or two languages in one song                     | Chords stand over characters, and a long chord makes its character wider instead of running into the next one. The second language can be shown or hidden | She chooses for the song which line carries the chords. If a person hides that line, the chords move to the other one, by section |
| Two people edit the same chart                                  | Each sees that the other is there; at saving, what clashes                                                                                                | Both versions are kept to choose from, as with slides                                                                             |
| She spoils it                                                   | —                                                                                                                                                         | Undo, then the song's history. The imported file can always be read again                                                         |
| The change is right for Sunday but not for good                 | Saving asks: "For this Sunday" or "For the song"                                                                                                          | If the wrong one was chosen, "Move this change to the song" in the plan                                                           |

### W36. Make a PDF follow the band

**Who and when.** Grace after attaching a PDF, or Sam who reads it. Once for each PDF.

**The journey.**

1. ordo lists the song's sections: Intro, Verse 1, Chorus. They touch the place on the page where each begins. If the PDF has text in it, ordo
   has found the headings already, and they only look them over.
2. Repeats and jumps on the page need nothing: Chorus is where Chorus was marked, however often it comes.
3. On Sunday the page turns to the marked place, with the part before the page's edge in view early enough to read on.

**Done when.** A three-page PDF follows the band after one minute of marking, for everyone who opens it.

**Today.** No. A PDF becomes slides.

| What goes wrong                                | How it shows                                                        | The way back                                                                         |
| ---------------------------------------------- | ------------------------------------------------------------------- | ------------------------------------------------------------------------------------ |
| Nobody marked it                               | "Turns by hand" on the plan and on the iPad                         | It opens and turns by pedal as any PDF. Marking can be done at practice, on the iPad |
| A mark is in the wrong place                   | The page jumps wrongly                                              | Hold the mark and move it, now or later. "Stay here" for the rest of the song        |
| The PDF has other sections than the song       | "Not on the page: Bridge 2"                                         | Point both at the same place, or leave it: at that section the page stays            |
| A newer PDF replaces it, or one in another key | "Marks from the old one. Check them"                                | The marks are carried over by page and heading, and count after a look               |
| The band plays another order than the page     | The order at the top is ours, and the page jumps                    | A direction by hand: "After the bridge: page 1"                                      |
| A page turn comes in the middle of a line      | —                                                                   | Half a page at a time: the next half is there before it is needed                    |
| The PDF cannot be opened                       | "This PDF does not open here", when it is attached and again in W19 | The chord chart, or the file saved anew. Never found out during the song             |

### W4. Set the key, order and notes for Sunday

**Who and when.** Grace, Tuesday. Jo sings the third song and needs it lower. The last one ends with two choruses and no bridge.

**The journey.**

1. On the song in the plan she sets the key for this Sunday: D becomes B. The song itself stays in D.
2. She sets its order: `i v1 c v2 c c`. Slides and charts follow the same order.
3. She sets the tempo, and types a note for the band: "Soft pad under the prayer".
4. The row in the plan says it all: "B (usually D) · 72 · Jo leads".

**Done when.** The key and the order are set once, in one place, for everyone. Next month's plan starts from the song's own key.

**Today.** The order for one service is there. Key and tempo belong to the song and are only shown, and a song in a plan has no note.

| What goes wrong                                          | How it shows                                                                | The way back                                                                                 |
| -------------------------------------------------------- | --------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------- |
| The set says B, and there is a PDF in D only             | "PDF in D, we play in B" on the plan and on the iPad, in the warning colour | In this order: attach the PDF in B; the chord chart in B; what to play from the D page (W15) |
| The song changes key in the middle                       | The chart shows both keys. A new key moves both                             | If the second one is wrong, she sets it by itself                                            |
| The order leaves out the only place where a line is sung | "Not in the order: Bridge"                                                  | It stays in the song and can be played all the same (W25)                                    |
| The copied plan brings last month's keys                 | "Copied: B (usually D)" on each such song                                   | "Use the songs' own keys" for one or for all                                                 |
| B# or F## in the new key                                 | It must not: ordo spells chords as the key does                             | She can choose where both are used: F# or G♭, C# or D♭                                       |
| Only the last chorus goes up                             | The order says `c c+2`: the same chorus, a whole step higher                | She sets it on that place in the order. The chorus is not copied                             |

### W5. Plan with someone, or hand it over

**Who and when.** Grace plans with another leader. Or she is ill on Wednesday, and he takes the set over.

**The journey.** Both open the plan and see each other's changes as they are made. A second leader needs only the access Grace has. The
plan's history says who chose what.

**Done when.** The other one can finish the set without a phone call, and nothing Grace did is lost.

**Today.** Plans have a history, changes reach open pages, and two sets of changes are put together item by item.

| What goes wrong                             | How it shows                            | The way back                                                                      |
| ------------------------------------------- | --------------------------------------- | --------------------------------------------------------------------------------- |
| Both set another key for the same song      | "He set A a minute ago. You set B"      | One press for either. The last answer counts, and the history has both            |
| One reorders while the other deletes a song | Both are done; the deletion is named    | Undo brings the song back to where it was                                         |
| Grace planned offline, he online            | On reconnecting, what differs is listed | Take each or leave it. Nothing older replaces something newer without being asked |
| Nobody else has the access                  | He can see the plan and not change it   | Ruth raises his access; it counts at once, without signing in again               |

---

## Get it to the band

### W6. Tell the band that the set is ready

**Who and when.** Grace, Wednesday. Until now the set was hers to change; from now on people practise it.

**The journey.**

1. She presses "Ready for the band". ordo first lists what is missing: a song without a chart, a PDF in the wrong key, a link somebody reported as dead.
2. The plan is at the top of everybody's iPad, marked "Ready". Before that they see it as "Being planned".
3. ordo gives her a message to paste into the band's chat: date, songs, keys, and a link that opens the set.
4. **Next:** whoever wants it gets a notification from ordo on the iPad. The chat stays, because not everybody will allow them.

**Done when.** Everyone knows which plan counts, and that they can begin. Nobody practises a song that was only an idea.

**Today.** Whoever has Booth: view sees every plan, finished or not. Nothing says that it is ready, and ordo sends no messages.

| What goes wrong                                  | How it shows                                                       | The way back                                                                            |
| ------------------------------------------------ | ------------------------------------------------------------------ | --------------------------------------------------------------------------------------- |
| She forgets to press it                          | "Being planned" is what everyone sees, two days before the service | A reminder on her own page. The set can be opened and practised all the same            |
| Someone never reads the chat                     | "Who has it" (W20) shows no copy on their device                   | She asks them. ordo does not claim that a message was read                              |
| The link opens in the browser instead of the app | The set is shown, with "Open it from your Home Screen to keep it"  | The app has the same plan on top. Links do not open web apps on an iPad                 |
| Notifications are off, or the iPad is not used   | Nothing: ordo cannot tell                                          | The chat, and "Who has it" (W20). A notification is never the only way                  |
| The link reaches someone without access          | "Ask Ruth or Grace for access", and nothing of the set             | W10                                                                                     |
| It was ready too early                           | —                                                                  | "Not ready yet" takes the mark away. Copies stay, and say that the set is being changed |

### W7. Get it on my iPad, once

**Who and when.** Leah, at home or in the hall, with an iPad and an invitation.

**The journey.**

1. She scans Ruth's code and signs in.
2. ordo shows how to add it to the Home Screen, with pictures for her version of iPadOS, and says why: only there does her copy stay.
3. She opens it from the Home Screen and picks what she plays (W8). She is signed in already: when a page is added, the iPad copies the sign-in
   along. So she has to **sign in first and add it afterwards**, and the page says so in this order.
4. It fetches the next set by itself and says "Ready for Sunday, 5 songs".

**Done when.** Five minutes, one person, no help; and it never has to be done again on that iPad.

**Today.** Invitations, sign-in, the Home Screen app and "Keep offline" for a plan's slides are there. Safari and the Home Screen
app are two separate places. A sign-in made before adding should be copied; nobody has tried it with ordo.

| What goes wrong                                               | How it shows                                                              | The way back                                                                                                       |
| ------------------------------------------------------------- | ------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------ |
| She stays in Safari                                           | "This copy can be deleted by the iPad" on the set's page                  | The same steps, again. Everything works meanwhile                                                                  |
| She added it before she signed in                             | The Home Screen app asks for the sign-in                                  | She signs in there, once                                                                                           |
| She fetched the set in Safari, and then opens the app         | The app is empty at first: what was fetched is not copied                 | The app fetches it by itself. In Safari ordo does not offer "Keep offline" on an iPad, but shows how to add it     |
| The invitation has run out                                    | It says so, and who can send another                                      | Ruth shows a new code                                                                                              |
| She signs in with another Google account than the invited one | "You are signed in as …, and that account is not invited"                 | Sign in with the other one, or Ruth adds this one                                                                  |
| The iPad is too old (before iPadOS 18.4)                      | At the first start: what will not work, above all that the screen may dim | Update it. Models from 2017 and early 2018 cannot be (iPad 6th generation, iPad Pro 10.5"): set Auto-Lock to Never |
| The iPad is shared by the church                              | It asks "Yours, or the church's?"                                         | A church iPad has no personal account: it holds the current set, and asks for an instrument each time              |
| No room on the iPad                                           | "Needs 40 MB", and what is kept now                                       | Old sets go first by themselves. Charts go before recordings and PDFs                                              |

### W8. Make the chart mine

**Who and when.** Everyone, once, and then whenever a song is awkward.

**The journey.**

1. Picks a starting point: Guitar (chords), Keys (chords), Bass (numbers), Vocals (words only), Drums (order and notes).
2. Sets size, one or two columns, pages or scrolling, dark or light, and [who turns the pages](#who-turns-my-pages).
3. For one song: Leah sets capo 4 and reads G where the room hears B. The control offers the capos with easy shapes first and says what
   she will read. Sam, on a keyboard that is transposed, sets a reading key directly.

**Done when.** She changes it without affecting anyone, and finds it as she left it next month and on her phone.

**Today.** No.

| What goes wrong                                           | How it shows                                                              | The way back                                                                                                                                                     |
| --------------------------------------------------------- | ------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| She changes the key for everyone when she meant only hers | She cannot: with view access there is only "My capo" and "My reading key" | Grace has both, in two places, named "Everyone" and "Only me"                                                                                                    |
| The set's key changes after she chose a capo              | "The key is now A. Capo 4 would read F. Capo 2 reads G"                   | One press takes the suggestion. Until then her capo stays and the chords are right for it                                                                        |
| She forgets that a capo is set, and plays without one     | "Capo 4" stays large at the top of the chart, on every page               | One press: "No capo"                                                                                                                                             |
| The letters are too small on stage                        | —                                                                         | Two fingers make them larger, and the lines break anew. Nothing slides off the edge. A PDF is enlarged as a picture, and half a page at a time keeps it readable |
| Her settings are gone                                     | They are kept with her account, not only on the iPad                      | Sign in, and they are back                                                                                                                                       |
| Two of her devices disagree                               | —                                                                         | The later change counts. It is a view, so nothing is lost                                                                                                        |

### W9. The set changes on Thursday

**Who and when.** Grace swaps a song and changes a key. Half the band has practised already.

**The journey.**

1. After "Ready", each change is collected. When she is done she presses "Tell the band". It sends the notification of W6 once, and not one
   for each change, and gives her the text to paste: "Song 3 is now
   … Song 4 is in A instead of B."
2. When Leah opens ordo, the top of the set says what is new **since she last looked**, and each changed song is marked until she has opened it.

**Done when.** Nobody finds out on Sunday. Each person can say what changed without comparing.

**Today.** A changed plan reaches every open page. Nothing says what is different, or that anything is.

| What goes wrong                            | How it shows                                                              | The way back                                                                             |
| ------------------------------------------ | ------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------- |
| Leah has not opened the app since Tuesday  | On her iPad: "Copy from Tuesday". On Grace's: "Leah: Tuesday's set" (W20) | Opening the app fetches it. An iPad does not fetch anything for a web app that is closed |
| She is offline when she opens it           | "Copy from Tuesday. There may be changes"                                 | It looks again by itself as soon as there is a connection                                |
| The removed song was the one she practised | It is listed under "Taken out", and still opens                           | —                                                                                        |
| Grace changes something and tells nobody   | The set shows it to everyone all the same                                 | "2 changes the band has not been told about" on Grace's page                             |
| The change was a mistake                   | —                                                                         | Undo or the history. If nobody has fetched it, it leaves no trace for the band           |

### W10. Somebody stands in

**Who and when.** Sunday, 7:10. Ivy is ill. Nia can play bass and has her own iPad. She has never used ordo.

**The journey.**

1. Grace or Ruth shows a code: "Guest for this service". Nia scans it and picks Bass.
2. She has this set and nothing else, until the evening.
3. She sees the songs in the order they come, with "What to know": key, tempo, order, notes.

**Done when.** From the code to the first chart in under two minutes, without an account.

**Today.** Ruth can invite her with a code that is valid for ten minutes. She then has an account, and sees the whole library.

| What goes wrong                             | How it shows                                               | The way back                                                                                                  |
| ------------------------------------------- | ---------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------- |
| Ruth is not there                           | Grace can give guest access to a set, and nothing more     | That is the reason for a guest code beside the invitation                                                     |
| Nia has no iPad                             | —                                                          | A church iPad (W7), a phone, or paper (W23)                                                                   |
| The guest Wi-Fi does not reach the hub      | The page does not open at all, and ordo cannot say why     | The band's Wi-Fi, whose name and code are on the same page as the guest code, above it. Otherwise mobile data |
| The code is photographed and passed on      | Grace sees how many devices used it                        | End it. The devices lose the set at the next contact, and at the latest in the evening                        |
| The set has a PDF the church bought         | "Not for guests" on that song, unless Grace says otherwise | The chord chart, or the page on paper. What a guest may have is a question of the licence                     |
| The guest access ends during a late service | It does not end while a service runs                       | —                                                                                                             |
| Nobody stands in                            | —                                                          | Dan and Sam read what the bass would play: any instrument's view opens on any iPad                            |

---

## Practise alone

### W11. Learn the songs

**Who and when.** Sam, Wednesday night, headphones on, forty minutes.

**The journey.**

1. Opens the set. New and changed songs come first; "Not played since March" is marked too.
2. Opens a song: the chart, in Sunday's key and order, and the recording Grace chose, which opens in YouTube or Spotify.
3. Plays along, by hand, with the pedal, or with the chart scrolling. The scrolling goes by the bars of each section where they are known, and
   by the length of the song where they are not. By tempo alone it would drift.
4. Marks it "I know this". Only Sam sees that.

**Done when.** Sam comes to practice with the right version in the right key, and spent the time playing instead of searching.

**Today.** Sam can read words, key and order. There is no chart and no recording.

| What goes wrong                                                      | How it shows                                                             | The way back                                                                                                      |
| -------------------------------------------------------------------- | ------------------------------------------------------------------------ | ----------------------------------------------------------------------------------------------------------------- |
| The recording is in another key                                      | "Recording in D, we play in B" beside the link                           | "Read in the recording's key" while practising. It is only Sam's, and ends when the song is closed                |
| The recording has another order                                      | "Not our order" when Grace has said so                                   | The chart can be shown in the song's own order for practice                                                       |
| The link is dead, or blocked in this country                         | It opens the other app, which says so; ordo cannot know                  | "This link does not work" tells Grace. A second link may be there                                                 |
| Opening the recording leaves ordo, or the sound stops on coming back | —                                                                        | Same song, same place. YouTube beside ordo on the split screen goes on playing; Spotify goes on in the background |
| Sam practised in the wrong key all evening                           | The set's key is at the top of the chart, and a practice key is coloured | It cannot carry over to Sunday: practice settings end with the song                                               |

### W12. Work on the hard part

**Who and when.** Dan has one fill he cannot get. Jo does not know the second verse. Leah changes chords too slowly.

**Ideas, in the order of what they give for what they cost:**

| Idea                                                                                         | Who gains  | On an iPad's web app                                                            |
| -------------------------------------------------------------------------------------------- | ---------- | ------------------------------------------------------------------------------- |
| **Loop a section**: only this part of the chart, again and again, at the tempo               | All        | Works, without sound                                                            |
| **Slower**: the tempo at 70, 80, 90%, with a flashing beat and the chart scrolling along     | Leah, Dan  | Works                                                                           |
| **Hide the words**, a few more each time, to learn them by heart                             | Jo         | Works                                                                           |
| **From one song into the next**: the last lines of one and the first of the other, with keys | Sam, Grace | Works                                                                           |
| **Only what is new to me**: the songs and sections this person has not marked as known       | All        | Works                                                                           |
| **Shape of the chord**: touch a chord and see how to play it                                 | Beginners  | Works. There are free collections of shapes (MIT licence)                       |
| **Run the whole set** at tempo, with the pauses, as on Sunday                                | All        | Works while the app is in front                                                 |
| **Record myself** and listen                                                                 | Jo         | Possible, but the microphone and sound of a web app are not reliable enough yet |
| **The church's own recording**, in our key, slower without going lower                       | All        | Possible; sound may stop when the app is left. Needs a licence for the files    |
| **A mix without my instrument**                                                              | All        | Not in ordo: link to a service that has it                                      |

**Done when.** Someone can stay on eight bars for ten minutes without touching the screen.

**Today.** No.

| What goes wrong                               | How it shows                                               | The way back                                                                       |
| --------------------------------------------- | ---------------------------------------------------------- | ---------------------------------------------------------------------------------- |
| The scrolling runs away from the player       | —                                                          | A touch or the pedal holds it; the next one goes on from the place that is in view |
| No tempo is known                             | "Tempo?"                                                   | Tap it four times. It is only this person's until Grace takes it for the song      |
| The beat falls behind                         | It is a picture of the beat, from the iPad's clock         | It starts again on a touch. Two iPads are never promised to flash together         |
| The beat stops the recording that plays along | It must not: the beat makes no sound and never asks for it | —                                                                                  |
| Practice settings are still on at the service | They must not be                                           | Following or a service that starts ends practice, and says so                      |

### W13. Practise where there is no internet

**Who and when.** Leah on a train, or in a hall without a signal.

**The journey.** She opens ordo from the Home Screen. The set is there, in her capo, with its charts and PDFs. She changes her capo, and
types a note. Both go to the hub when she is home.

**Done when.** With the iPad in flight mode, everything but the recordings works, from a cold start.

**Today.** Words of plans can be read offline. A copy ends after 14 days without the hub.

| What goes wrong                          | How it shows                                             | The way back                                                                                         |
| ---------------------------------------- | -------------------------------------------------------- | ---------------------------------------------------------------------------------------------------- |
| The set was never fetched                | "Not on this iPad", on the set, before she needs it      | A phone as a hotspot for a minute. The last set and the songs in it are still there                  |
| Only part of it is there                 | Each song says for itself whether it is complete         | It goes on from where it stopped. A part never counts as "Ready"                                     |
| The iPad has thrown the copy away        | "This iPad deleted the copy", with the date              | It is fetched again. Home Screen apps are less exposed to this than Safari                           |
| She was away for three weeks             | The copy has ended by today's rule                       | The rule must not catch a musician on a stage: the next set stays readable until its service is over |
| Her sign-in ended (after 90 days)        | "Sign in when you have a connection". The set stays open | A week before it ends, ordo asks at a quiet moment, and never on the day of a service                |
| Her note clashes with one made meanwhile | Both are kept                                            | —                                                                                                    |

---

## Practise together

### W14. Practise with nobody in the booth

**Who and when.** Thursday, 8 PM. The band, no projector, no Vic.

**The journey.**

1. Grace presses "Lead the band" on her iPad. The others see "Grace is leading" and touch it once.
2. Her pedal turns everyone, by section: each sees it in their own key, size and columns.
3. "From the bridge": she touches it, and all are there.

**Done when.** Eight people start at the bridge without anyone asking which page.

**Today.** No. Only a computer that runs a service moves other devices. This leads iPads only, never a screen (rule 8).

| What goes wrong                               | How it shows                                                    | The way back                                                                                     |
| --------------------------------------------- | --------------------------------------------------------------- | ------------------------------------------------------------------------------------------------ |
| Grace's iPad sleeps, or she answers a message | "Grace is not leading at the moment" after some seconds         | Everyone stays where they are and turns by hand. When she is back, it goes on                    |
| Two people lead                               | The second takes over at one touch. Grace reads "Ben leads now" | One leads at any time, and each follower sees the name. Grace has "Take it back", also one touch |
| Vic starts a real service meanwhile           | "The booth is running now. Follow the booth?"                   | Nobody is moved over without a touch. Grace's iPad stops leading once she agrees                 |
| Someone does not follow                       | They see their own chart, and "Not following"                   | One touch. Nobody is forced                                                                      |
| Somebody has chosen to turn alone             | Their name is not marked as lost. They see where the band is    | They touch it when they want to                                                                  |
| The hall has no Wi-Fi                         | Leading needs the hub, and says so                              | Each turns alone, and Grace calls the sections                                                   |

### W15. "Can we try it lower?"

**Who and when.** In the middle of practice. B is too high for Jo.

**The journey.**

1. Grace sets A, for everyone.
2. Every iPad shows A within two seconds. Leah's capo is worked out anew, and it says so. Ivy's numbers have not moved.
3. They play. It is better. Grace keeps it for Sunday. Or she presses "Back to B".

**Done when.** From the question to the first chord in the new key takes less than ten seconds, with nobody asking "what is it for me?"

**Today.** No. And a running service keeps the versions it began with ([ADR 0034](../adr/0034-pinned-versions.md)): an edit reaches it only when Booth
takes it, as Booth can now take a newer deck. The key has to be something that is changed in the running service itself, like the order.

| What goes wrong                                                                | How it shows                                                                                                   | The way back                                                                                                                                                                    |
| ------------------------------------------------------------------------------ | -------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| One iPad did not get it                                                        | It says "Not connected" at its top. The key is written large on every chart                                    | Its owner sets it by hand: "Everyone is in A" offers all keys. Their own iPad then agrees                                                                                       |
| Someone is reading when it changes                                             | Between songs it changes at once. In a song: "Now in A", and a touch                                           | Rule 5. If Grace says "now", the touch is a single large one                                                                                                                    |
| There is no PDF in A                                                           | "PDF in B, we play in A" on that person's iPad, large                                                          | One touch: the chord chart in A. If there is none, the iPad says what to do with the B page: "set the keyboard's transpose to -2". A capo helps only when the new key is higher |
| The new key is too low for the shapes Leah likes: her capo would be below zero | "Take the capo off. You read A", large, because she has to do something with her hands                         | The next easy shape is offered. ordo keeps which shapes she likes, not only a number                                                                                            |
| They tried four keys and nobody knows which one won                            | The plan has the last one, and the history the others                                                          | Grace picks from "Tried today"                                                                                                                                                  |
| It was meant for tonight only                                                  | "Keep for Sunday?" at the end of practice                                                                      | "No" puts B back for everyone                                                                                                                                                   |
| Someone without the right wants to change it                                   | Only the reading key can be changed                                                                            | They tell Grace, or Grace lets them                                                                                                                                             |
| The hub is away                                                                | Grace's iPad says "Only Booth can change it for everyone now": without the hub iPads listen and do not command | Vic changes it in Booth, and it reaches every iPad that follows. Those that do not set it by hand                                                                               |

### W16. Try another order, and keep it or not

**Who and when.** "Let us go twice through the bridge and leave out the last chorus."

**The journey.** Grace changes the order on her iPad, with sections as large blocks. All charts and the slides of that service follow. After
trying it she keeps it for Sunday, makes it the song's own order, or drops it.

**Done when.** The slides on Sunday have the order the band practised, and nobody told Vic about it separately.

**Today.** The order is set in the plan, and in a running service from the booth for songs that are not on. A phone or an iPad cannot do it
while a service runs.

| What goes wrong                                | How it shows                                                                                                                                  | The way back                                                                                   |
| ---------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------- |
| The song is being played                       | In a practice the new order counts from the next section: they stop and go again at once. In a service it waits: "From the next time through" | "Now" in the booth. Otherwise the band leaves the plan as in W25                               |
| Vic and Grace both change it                   | Each sees the other's change with the name                                                                                                    | The booth decides while a service runs                                                         |
| Someone reads an order they have in their head | The order is at the top of every chart, with what is new marked                                                                               | —                                                                                              |
| A new section is needed                        | —                                                                                                                                             | Grace adds a band-only one at once (W3). One with new words needs the slides, and ordo says so |
| The practised order is not kept                | "Practised, not kept" on the plan                                                                                                             | One press within the next days                                                                 |

### W17. Write down what we decided

**Who and when.** "Drums out in verse 2." "Jo starts alone." Someone types it, or everybody forgets.

**The journey.** Hold a section and touch one of the usual words: `Drums out`, `Keys only`, `Build`, `Soft`, `Hold`, `Cut`, `2x`. It takes a second,
which is about what a pencil takes. Or type. And choose who it is for: **everyone** or **only me**. It stands beside that section, for this
Sunday. Everyone can write for themselves; Grace writes for all, or lets the band.

**Done when.** On Sunday the note is beside the bar it is about, in every layout and key, without anybody writing it twice.

**Today.** Notes belong to a slide and to the song for good, and whoever has view access cannot write any.

| What goes wrong                                       | How it shows                                                         | The way back                                                                                       |
| ----------------------------------------------------- | -------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------- |
| The song is edited, and the place of the note is gone | The note moves to the start of its section, marked                   | Move it or delete it. A note is never deleted by an edit                                           |
| A private note is sent to all                         | "Everyone" or "Only me" is chosen before typing, and shows in colour | Its writer takes it back. It disappears everywhere at the next contact                             |
| Notes cover the chords                                | They have a place of their own and never lie on a line               | Fold them away; a mark stays                                                                       |
| The keyboard does not come up                         | A page pedal counts as a keyboard, and the iPad then hides its own   | The usual words need none. For more: switch the pedal off, and ordo says so beside the empty field |
| Last month's notes are in the way                     | A plan's notes end with the plan. A copied plan asks                 | "Keep for the song" for those that hold every time                                                 |
| No connection                                         | "Not sent yet" on the note                                           | It is sent later. The others are told in words, as ever                                            |

### W18. Practise with the slides

**Who and when.** Thursday or Sunday morning, with Vic. It is Vic's practice too.

**The journey.** Beside "Go live" there is **"Rehearse"**. The audience's screens stay as they are, it does not count as a service, and what is
changed goes into Sunday's plan. The iPads follow the slides. Vic learns where Grace repeats, and sees on the booth's screen
what the band sees: the order, the band-only sections, the notes for this song.

**Done when.** What was changed in practice, words, order, key and notes, is there on Sunday without being done again.

**Today.** Words, order and hidden slides that are changed live are kept when the service ends, and merged with what others saved. With
the hub away they are kept in Booth, count in the next service at once, and go home afterwards. A newer deck can join the running service.

| What goes wrong                                       | How it shows                                            | The way back                                                                              |
| ----------------------------------------------------- | ------------------------------------------------------- | ----------------------------------------------------------------------------------------- |
| Someone corrects a chart in the library while it runs | "The service has the earlier version"                   | Booth takes the newer one into the running service. What is on stays until the next press |
| Vic forgets to end the practice                       | Sunday's Go live says which service is still on         | One press ends it. Its changes are kept                                                   |
| Vic pressed "Go live" for a practice                  | "Was this a practice?" at the end                       | It can be said later too (W34)                                                            |
| Vic is still in "Rehearse" when the service begins    | "Rehearsal: the audience sees nothing", large, on Booth | One press goes live from the same slide                                                   |
| Vic wants to see it on the projector                  | —                                                       | "Show the audience" in the rehearsal, and off again                                       |

---

## The morning

### W19. Am I ready?

**Who and when.** Each musician, at home before leaving, and again at the stand. Home is the better place: there is still time.

**The journey.** The app opens on the next set, with one answer at the top: **Ready**, or the one thing to do. Behind it are the parts:

| Check                                        | ordo can tell                                           | Otherwise the page asks                      |
| -------------------------------------------- | ------------------------------------------------------- | -------------------------------------------- |
| Every chart, PDF and font of the set is here | Yes                                                     |                                              |
| It is the newest version                     | When there is a connection                              | "Copy from 7:40"                             |
| The sign-in lasts through today              | Yes                                                     |                                              |
| It goes on following if the hub fails        | Yes: paired with the booth computer, and with the spare | "Paired with the booth. Not with the spare"  |
| It runs from the Home Screen                 | Yes                                                     |                                              |
| The screen stays on                          | That it was granted                                     | Look at it for a minute                      |
| The pedal arrives                            | "Press your pedal": it lights up                        |                                              |
| Battery, Do Not Disturb, orientation lock    | No: a web app cannot see them                           | Three lines to tick, with where to find them |

**Done when.** Ten seconds, one word. "Ready" is never shown when something is missing.

**Today.** The booth's computer has such a check. An iPad has not.

| What goes wrong                                       | How it shows                                                                                                       | The way back                                                                                                                                                           |
| ----------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------ | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| A song is missing                                     | "Holy Forever is not here"                                                                                         | It is being fetched. At home, or on the church's Wi-Fi; else a hotspot                                                                                                 |
| The church's Wi-Fi wants a login page, or is full     | "Connected to Wi-Fi, but not to ordo": it asks ordo itself, because the iPad says "online" behind a login page too | The band's network, by name. The set from home works without any                                                                                                       |
| ordo itself was updated overnight                     | It uses the version it has until a quiet moment                                                                    | A new version never loads on the day of a service unless it is asked for. Today a new version takes over as soon as it is there, so this has to be built               |
| The iPad was updated overnight, and something is off  | The check runs again after every update of the iPad                                                                | What fails is named. Worst: step 4 or 5 of the ladder, two hours ahead                                                                                                 |
| The pedal does nothing                                | The test stays dark                                                                                                | In this order: its battery, Bluetooth, its **keyboard** mode. Some that are keyboard and mouse at once send nothing to a web app. Then touch, or following without one |
| It was ready at home, and Grace changed the set since | "1 change since 7:40"                                                                                              | One touch at the stand                                                                                                                                                 |

### W20. Is the band ready?

**Who and when.** Grace, 8:15, with a hundred other things to do.

**The journey.** One page: each device that opened this set, with the name, "Ready", or what it lacks. "Leah: Tuesday's set." Grace calls
across the stage.

**Done when.** She sees in five seconds whom to talk to.

**Today.** No.

| What goes wrong                  | How it shows                                                          | The way back                                             |
| -------------------------------- | --------------------------------------------------------------------- | -------------------------------------------------------- |
| Someone is not on the page       | ordo does not know who plays today, so it cannot miss anyone          | The page says "devices that opened this set". She counts |
| "Ready" was an hour ago          | Each line has its time                                                | The next contact renews it                               |
| People do not want to be watched | It shows this set's state only: never when or how long they practised | A promise of the product, and said on the page           |

### W21. Soundcheck

**Who and when.** 8:30. Everything on for the first time, together.

**The journey.** Vic opens "Run without the hub" and lets every iPad of the band follow: once for each iPad, and only while the hub is there.
Then Vic goes live. Every iPad shows "Follow the booth?" and is touched once. Vic goes through one song, and all charts move
with it. Grace tries her pedal.

**Done when.** Every device has followed one change of section before the doors open, and would go on following if the hub stopped.

**Today.** Stage pages follow. Booth lets each iPad in with one press, and it then follows with the hub and without. That is for the stage page:
an iPad with charts does not exist, and has to be paired in the same way.

| What goes wrong                               | How it shows                                                                     | The way back                                                                                    |
| --------------------------------------------- | -------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------- |
| One iPad does not follow                      | It says why: another network, another set, not signed in                         | The one step it names. If it takes more than two minutes: play without following                |
| It looks connected and is not, after sleeping | It must not: on waking it makes a new connection instead of trusting the old one | —                                                                                               |
| An iPad follows another room                  | "Following: Chinese service"                                                     | Touch it, and choose. The room is remembered for this Sunday                                    |
| Vic is live with last week's plan             | "The booth runs another set", on every iPad                                      | Vic starts the right one. The charts stay where they are                                        |
| Charts lag behind the slides                  | —                                                                                | They go by the section, so a late one lands in the right place. If it goes on: another network  |
| An iPad was never paired                      | "Follows the hub only" beside its name in Booth                                  | "Let it follow", one press. If nobody does it, all is well for as long as the hub is there      |
| The iPads cannot be told apart in the list    | They need names: "Leah, guitar" and not "Stage"                                  | Touch the iPad, and its line in Booth lights up                                                 |
| A pedal turns the page, and following is lost | "You are ahead. Back to the band"                                                | One touch. If this happens to someone often, "Pedal only moves within the section" is a setting |

### W22. A change before the doors open

**Who and when.** 8:50. Jo has lost her voice. Grace sings, in D. One song is dropped.

**The journey.** Grace changes the key and skips the song, from her iPad or by asking Vic. All iPads and the slides have it. Everyone sees
the short list "Changed since 8:30".

**Done when.** One change, one place, and the band hears about it from the leader and not from the congregation.

**Today.** Vic can skip a song and change an order in a running service. The key is not part of it, and Grace's iPad may not do it.

| What goes wrong                       | How it shows                                                       | The way back                                                                                                                                                                         |
| ------------------------------------- | ------------------------------------------------------------------ | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| An iPad is in a bag, or asleep        | It takes the change on waking, and shows the list before the chart | —                                                                                                                                                                                    |
| An iPad is offline                    | "Not connected", and Grace's page says it lacks the change         | Its owner sets the key by hand (W15)                                                                                                                                                 |
| The paper is already printed          | "Printed 8:20" on each sheet, with the key                         | "Print what changed": one sheet instead of the packet. The hub makes the PDF, so it can be printed from the booth's computer: printing from a Home Screen app is not to be relied on |
| Grace and Vic change different things | Both are done                                                      | If it is the same thing, the booth decides                                                                                                                                           |
| The change was wrong                  | —                                                                  | "Undo" on Grace's iPad until the song begins                                                                                                                                         |

### W23. An iPad is flat, broken or at home

**Who and when.** Ten minutes to go. Sam's iPad is on the kitchen table.

**The journey.** Any iPad or phone: "Use this one for today". Sam scans a code from Grace's or anyone's iPad, picks Keys, and has the set. If he
signs in, his settings come too. If there is no device, Grace prints: any instrument's view, in its key.

**Done when.** He plays the first song. Two minutes with a device, five with paper.

**Today.** No. Decks can be printed, songs cannot.

| What goes wrong                           | How it shows                                               | The way back                                                                               |
| ----------------------------------------- | ---------------------------------------------------------- | ------------------------------------------------------------------------------------------ |
| He does not remember his password         | Not needed for today: a code from someone who is signed in | The church iPad opens the current set without a person                                     |
| The borrowed iPad belongs to someone else | It opens as "Guest", beside the owner's account            | "Give it back" removes everything of today's                                               |
| The printer is out of reach               | A PDF of the packet, from any device with the set          | Print it elsewhere, or read it from a phone                                                |
| Only one iPad for two people              | —                                                          | Large letters, both columns, words and chords. Capo is off, and it says so                 |
| Everything fails                          | —                                                          | Paper of the set's songs in the sounding key, printed each Sunday: a line on the checklist |

---

## The service

### W24. Play the set

**Who and when.** Everyone, 10:00. Both hands are busy.

**The journey.**

1. The set is open, the first chart is up, the screen stays on.
2. The booth shows a slide, and each chart brings that section to the upper part of the screen. What comes next is in view **before**
   it is needed.
3. Between songs, the next chart comes with its key, capo and tempo in large letters.
4. Dan touches the tempo: it flashes, and nobody hears it.

**Done when.** In a whole service, nobody touches a screen because of ordo, and nobody waits for a line.

**Today.** No.

| What goes wrong                                 | How it shows                                                  | The way back                                                                                              |
| ----------------------------------------------- | ------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------- |
| Vic is late with a slide, and the chart with it | A singer is a line ahead of the marked part                   | The chart shows the section after as well. A touch or the pedal goes on alone; "Back to the band" returns |
| Vic presses too early, or the wrong slide       | The chart moves to the wrong section                          | It returns with Vic's next press. "Stay here" holds it for the rest of the song                           |
| Vic is not there, or does something else        | Nothing moves                                                 | Pedal and touch, as without following. Nothing has to be switched                                         |
| A palm on the screen                            | A resting hand does nothing; a turn needs a tap at the edge   | "Back to the band"                                                                                        |
| The app is swiped away by accident              | —                                                             | Opened again, the same song and section are there within two seconds                                      |
| A message covers the chart                      | A web app cannot prevent it                                   | Do Not Disturb, on the morning's list (W19)                                                               |
| The screen dims                                 | The iPad may take the permission back when its battery is low | A touch. The morning's list asks for a charger, and says that Auto-Lock can be set to Never               |
| The sun, or the light on the stage              | —                                                             | Light and dark, one touch, in the same place                                                              |
| The chart has a wrong chord                     | —                                                             | Hold it: "Wrong here". A mark for after the service (W33), and nobody types on a stage                    |

### W25. The band leaves the plan

**Who and when.** Grace feels that the chorus should come again. She does not ask anybody.

**The journey.**

1. She sings it. Vic hears it and touches Chorus. Every chart goes back to the chorus.
2. The charts show it as "again", and the order at the top shows where they are now.
3. After it Grace goes to the bridge that was left out. It is one touch for Vic, and it is in every chart, under "Not in the order".

**Done when.** The screens and the charts are never in different places for longer than a line, and no musician did anything.

**Today.** Vic can jump to any section that is in the plan. Following by section is what ordo's design is good for: a layout of its own on
each iPad does not matter.

| What goes wrong                          | How it shows                                                | The way back                                                                                                                                  |
| ---------------------------------------- | ----------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------- |
| Vic does not notice                      | The band sings a chorus while the bridge is on              | Each finds the chorus by touch: the sections are a row of large blocks. Grace waves                                                           |
| Which of the three choruses?             | The next one after the last place, unless Vic picks another | It is the same music. Only what follows differs, and Next goes on from there                                                                  |
| Grace wants to tell Vic                  | —                                                           | "Again", "Bridge", "End" from Grace's iPad, as a wish on the booth's screen. Vic presses. **Later**                                           |
| She changes the key in the middle        | It cannot be ordo's to follow in time                       | Each touches **"+½"** or **"+1"**, which show the new key: "G → A♭", "G → A". Only theirs, until the end of the song. Ivy's numbers are right |
| She ends early                           | The chart waits at the last section                         | The next song comes with Vic's next press, or by a touch                                                                                      |
| Half follow, half have turned themselves | "Not following" is at the top of each one that does not     | One touch                                                                                                                                     |

### W26. Look ahead, and come back

**Who and when.** Sam wants to see the next song's intro during the last chorus.

**The journey.** He touches the next song. His iPad stops following. A large button stays: "Back to the band: Chorus".

**Done when.** He never loses his place because the booth moved, and he is back with one touch, or by holding the pedal down. A short
press goes on turning pages in the song he is looking at.

**Today.** The lectern's notes view can peek and return. Nothing for charts.

| What goes wrong                                   | How it shows                                       | The way back                                                         |
| ------------------------------------------------- | -------------------------------------------------- | -------------------------------------------------------------------- |
| He forgets that he is not following               | The button is in colour and says where the band is | When the next song begins, it asks more loudly. It does not move him |
| He opens the wrong song and does not know the way | "Set" is always in the same corner                 | "Back to the band"                                                   |

### W27. Instrumentals, prayer and the talk

**Who and when.** Eight bars without words. A prayer over soft chords. Then thirty minutes in which nobody plays.

**The journey.**

1. **Instrumental.** The order has it as a band-only section. When Vic takes the words away, the charts go to it, if it comes next.
2. **Prayer.** Vic clears the words. The chart stays where it is.
3. **Talk.** The charts show the next song and "After the talk". The iPad may sleep.
4. **The last song.** On waking, the iPad is in the right place within two seconds.

**Done when.** An empty screen never means an empty chart.

**Today.** The booth can take the words away and leave the background. ordo has no section without a slide, so a chart that follows would have
nothing to go to.

| What goes wrong                                       | How it shows                                                                        | The way back                                                                                            |
| ----------------------------------------------------- | ----------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------- |
| Vic leaves the last words up during the instrumental  | The chart stays on the section before; the instrumental is below it                 | Both are in view, or a touch                                                                            |
| Vic takes the words away for another reason           | The chart might go to the instrumental too soon                                     | It moves only so far that both are readable. The next slide puts it right                               |
| The iPad slept through a change                       | On waking: "Changed: last song in A", then the chart                                | —                                                                                                       |
| It wakes and has no connection                        | "Not following", with the place where it was                                        | By hand (W29)                                                                                           |
| The hub is away, and the iPads slept through the talk | "Not following" on several at once: the connection to Booth may not live through it | By hand for the last song. When the hub is away ordo asks people to leave it open during the talk (W29) |

### W28. A song nobody planned

**Who and when.** The pastor turns round: "Can we close with Amazing Grace?"

**The journey.**

1. Grace finds it on her iPad and says the key. Every iPad gets "Amazing Grace, in G" as the next one.
2. Vic finds the words and puts them on the screens.
3. After the service it is part of what was played.

**Done when.** The band has the chart in fifteen seconds, the congregation the words in twenty. Either works without the other.

**Today.** Vic's half is built: a song or verse that is not in the plan is found and put on within twenty seconds, joins the running service, and
afterwards the plan goes on from where it was; also without the hub. The stage page shows its words. Nobody gets a chart, and Grace cannot send
anything.

| What goes wrong                      | How it shows                                                                                                                          | The way back                                                 |
| ------------------------------------ | ------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------ |
| No hub                               | iPads that follow Booth get the song from it. The others have the library: words and chords of every song are small enough to be kept | Each finds it alone. Grace calls the key                     |
| It is not in the library             | "Not here"                                                                                                                            | Grace calls the chords. An import on stage is not a way back |
| It has words and no chart            | "Words only"                                                                                                                          | The words, for Jo; the others play by ear                    |
| Vic finds another version than Grace | Both see which one the other has                                                                                                      | Vic takes hers with one press                                |
| Grace sends the wrong song           | "Next" can be replaced while the current one is played                                                                                | Send another. Nobody is moved before the song begins         |

### W29. The connection goes

**Who and when.** Three hundred phones have joined the Wi-Fi. Or somebody has unplugged the wrong thing.

**The journey.**

1. The chart stays, whatever happened.
2. If the hub is gone, or cannot be found, Booth takes over within ten seconds and paired iPads follow it directly. Nobody on stage does anything.
3. If Booth cannot be reached either, a small line says "Not following" after some seconds. Everyone turns by hand.
4. When it is back, whoever has touched nothing follows again. Whoever has turned by hand gets "Back to the band".

**Done when.** No musician has to know what broke, and nobody handles a code during a song.

| What is gone                                                  | The screens                               | The iPads                                                                                                                                                                                                              | The way back                                                                                                                                                        |
| ------------------------------------------------------------- | ----------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| The internet; the church's network works                      | Go on                                     | **Only if the router knows the hub's name.** The booth computer has the address written down (deploy/README §7). An iPad cannot: without the internet it may not find the name, though the hub is in the same building | The church's router answers for the name with the hub's own address. It is set once and then tested by unplugging the internet. Until then: as if the hub were gone |
| The hub                                                       | Go on: Booth takes over                   | Paired: follow Booth. Not paired: stop, with the whole set                                                                                                                                                             | Nothing to do for the first. By hand for the others                                                                                                                 |
| The hub, and then one iPad closes or reloads its page         | Go on                                     | That one has lost Booth: only the hub, or a code each way, can introduce them again                                                                                                                                    | By hand until the song ends. The code between songs, or not at all                                                                                                  |
| The hub, and then Booth's page is reloaded                    | Come back with Booth                      | **All** iPads have lost it                                                                                                                                                                                             | By hand. The codes, one iPad after the other, only in a long break                                                                                                  |
| The Wi-Fi                                                     | Go on                                     | Stop following                                                                                                                                                                                                         | By hand, for the rest of the service if need be                                                                                                                     |
| The Wi-Fi keeps devices from each other, as guest networks do | Go on                                     | Follow through the hub, and stop when it is gone                                                                                                                                                                       | A network of the band's own. The pairing shows it on the first try, so it is found in the week and not on Sunday                                                    |
| It comes and goes                                             | Go on                                     | Follow, stop, follow: without jumping                                                                                                                                                                                  | After the third time an iPad waits for a touch before it moves                                                                                                      |
| Booth's computer; the hub is there                            | The spare, or a restart                   | Stay at the last section, then follow whoever runs the service                                                                                                                                                         | Nothing to do                                                                                                                                                       |
| Booth's computer, and the hub is away                         | The spare takes over within three minutes | Follow the spare, if they were paired with it too                                                                                                                                                                      | By hand until then. A spare is paired at church, by itself                                                                                                          |
| Only one iPad                                                 | Go on                                     | That one says it                                                                                                                                                                                                       | By hand. Turning its Wi-Fi off and on is for between songs                                                                                                          |
| The power                                                     | Dark                                      | Go on by battery, by hand                                                                                                                                                                                              | The band can play the set without any of it                                                                                                                         |

**Today.** The stage page does all this: it follows the hub or, once paired, Booth; it says "Out of date" over the last words; and "Connect with
a code" brings it back. It has the words of the running service only. It was tested between browsers and **not with a real iPad**, and
design/42 names more than two iPads as a reason to build it another way. A band brings five to eight.

The address of the hub on iPads without the internet is a gap in the setup of today, for the stage page too. It is worth closing before any
chart is built.

### W30. My iPad fails in the middle of a song

**Who and when.** Leah, second verse. The app has closed itself; or the iPad has gone dark; or it lies on the floor.

**The journey.** She looks at the stage screen for the words and plays on. If the iPad lives, she touches the icon and has her place within
two seconds. If it does not, she reads with Sam until the song ends, and takes the spare.

**Done when.** The app never needs more than one touch to be where it was. What is on the iPad is enough for that.

**Today.** No.

| What goes wrong                                                        | How it shows                                                                                       | The way back                                                                     |
| ---------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------- |
| The app closes itself again and again                                  | After the second time it starts plainly: words and chords, or one PDF page at a time, no following | It stays plain until the end of the service, and says what it left out           |
| One song makes it fail                                                 | That song opens as plain text                                                                      | The other songs are not touched by it                                            |
| A large PDF fills the memory, and the iPad ends the app without a word | It counts its own starts: one that did not last ten seconds is a failure                           | Only the pages in view are held. After two failures it starts plainly            |
| The iPad starts again and asks for its code                            | —                                                                                                  | Its owner types it: the one thing ordo cannot spare them. Church iPads have none |
| It is flat                                                             | —                                                                                                  | The spare (W23) between songs                                                    |
| It asks for a sign-in                                                  | It must not, on a day with a service                                                               | The set opens without one                                                        |
| The hub is away while it starts again                                  | "Not following. Turn by hand"                                                                      | It has lost Booth (W29). The place is known from before, and the set is there    |
| The pedal dies                                                         | Nothing turns                                                                                      | Following needs no pedal. Otherwise touch                                        |

### W31. The second service, and the other room

**Who and when.** 11:30, the same set with one song less. Or the Chinese service, with other musicians, in two languages.

**The journey.** The first service ends and the charts go back to the top. What was changed live is in the next plan if it is the same one. In
the other room each iPad follows its own booth.

**Done when.** The second service begins with what the first one learned, and no iPad ever follows the wrong room.

**Today.** Rooms are there, each with its own service, and live changes are kept at the end.

| What goes wrong                    | How it shows                                 | The way back                                                       |
| ---------------------------------- | -------------------------------------------- | ------------------------------------------------------------------ |
| The two services are two plans     | "Take over today's changes?" with the list   | Each, or all                                                       |
| Someone plays in both rooms        | It asks which one, when both run             | One touch. It never changes by itself                              |
| There are ten minutes between them | "Ready" is worked out again for the next set | W19, at the stand                                                  |
| The first service was never ended  | The iPads still show its last song           | "Next service" on the iPad opens the other set. Vic ends the first |

### W32. A weekend without the hub

**Who and when.** The retreat: five sessions, one laptop, a small router, no internet. Or internet that goes on Sunday. Vic takes the laptop, the band
its iPads.

**The journey.**

1. **At church.** Vic's "Run without the hub" is ready for every session. Each iPad opens ordo once, says "Ready for 5 sets", and is paired with
   the laptop and with the spare.
2. **There.** The iPads follow the laptop over the router. In breaks they keep ordo open.
3. **The set changes.** Vic changes it in Booth, order, key or a new song, and goes live. iPads that follow get what Booth has.
4. **Monday.** What was changed in Booth goes to the hub after the last session. What the musicians typed on their iPads goes from each iPad.

**Done when.** The band plays five sessions, and nobody needs the internet or the hub for a chart. A set that was changed there reaches the
iPads, or everyone knows that it did not.

**Today.** Booth does its part of this: every session in one check, new songs and edits, a spare from a file, and everything home once. iPads on
the stage page follow it. They get a set only when its service begins, so nobody can practise from them beforehand.

| What goes wrong                                                                | How it shows                                | The way back                                                                                                                                                                       |
| ------------------------------------------------------------------------------ | ------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| An iPad was not paired at church                                               | It is not in Booth's list                   | Booth lets it in at the retreat too, by sound or with a code each way (since [ADR 0038](../adr/0038-ipads-follow-booth.md)). It has only the sets it brought, and what Booth sends |
| An iPad was not opened at church                                               | No set on it                                | A phone's hotspot for a minute, if there is a signal. Otherwise a neighbour's stand, or paper                                                                                      |
| It slept for hours, or was reloaded                                            | "Not following"                             | A code each way between sessions: iPad reads laptop, laptop's camera reads iPad                                                                                                    |
| The iPad leaves the router for mobile data, because the router has no internet | "Not following", though Booth is there      | On the list for packing: flight mode on, Wi-Fi on, and "use without internet" when it asks                                                                                         |
| A set was changed, and an iPad does not follow                                 | "Friday's set", on that iPad                | Follow once, and it has the new one. Otherwise the key is set by hand (W15)                                                                                                        |
| Grace wants to change the key from her iPad                                    | "Only Booth can change it for everyone now" | She tells Vic                                                                                                                                                                      |
| A new song was typed in without chords                                         | "Words only"                                | Paste it as ChordPro in Booth; that must work without the hub too                                                                                                                  |
| The laptop dies                                                                | The charts stay where they are              | The spare opens the file. iPads paired with it follow by themselves                                                                                                                |
| Both the church and the retreat changed a song                                 | On Monday, in Booth, side by side           | The hub's stays, ours is one press away. **A changed chord, key or note has to be compared like words**, or it is lost here                                                        |
| Someone's note was typed there and never came home                             | "3 notes not sent yet", on that iPad        | It goes the next time ordo is opened with a connection. An iPad sends nothing while ordo is closed                                                                                 |

---

## Afterwards

### W33. Keep what we learned

**Who and when.** Grace, Sunday at lunch or on Monday.

**The journey.** One short list: "Played in A, planned in B." "The bridge twice." "Wrong chord marked by Sam, verse 2." "Two notes for
everyone." For each: keep it for the song, or let it go with the day. What is
probably for good stands first (wrong chords, typing errors, the key), what was probably for the day below (a chorus more).

**Done when.** Next time the song is chosen, it comes as the band really plays it. The list takes two minutes and can be ignored.

**Today.** Changes to words and order are saved into the library when the service ends. Nobody is asked, and nothing is said about it unless
two people changed the same thing.

| What goes wrong                                  | How it shows                                           | The way back                                                                    |
| ------------------------------------------------ | ------------------------------------------------------ | ------------------------------------------------------------------------------- |
| She never opens the list                         | The plan still says what was played                    | It is offered once more when the song is chosen the next time: "Last time in A" |
| What worked for Jo becomes the rule for everyone | "For Jo" as a named version, beside the song's own key | Choose between the two when planning (W4)                                       |
| A change was kept by mistake                     | —                                                      | The song's history                                                              |

### W34. Report the songs, and not repeat them

**Who and when.** Ruth, twice a year or every month, for the licence. Grace, when planning (W1).

**The journey.** ordo knows what was played. Ruth picks two dates and gets a list with title, author, CCLI number and how often, and whether
it was printed or streamed as far as ordo knows it. She enters it with CCLI.

WorshipTools can report to CCLI by itself. The church does not use that (owner, 2026-12-28), so nothing is lost with a list.

**Done when.** Nobody has to remember what was sung.

**Today.** Each service leaves a record for a year. There is no list. CCLI is not told by ordo.

| What goes wrong                    | How it shows                                 | The way back                                                           |
| ---------------------------------- | -------------------------------------------- | ---------------------------------------------------------------------- |
| A song has no CCLI number          | It is at the top of the list, marked         | She adds it; earlier services are corrected with it                    |
| Practices are counted              | Marked as practice, and left out             | Change the mark for each                                               |
| A song was planned and not played  | What was on the screens counts, not the plan | Add or take out by hand                                                |
| Records older than a year are gone | The list says how far back it reaches        | A small count for each song is kept for longer than the service itself |

### W35. Somebody leaves, or an iPad is lost

**Who and when.** Ruth. Someone has moved away. Or an iPad was left on a bus.

**The journey.** She ends that person's access, or only that device's. At its next contact with the hub, everything of ordo on it is
removed.

**Done when.** The church's songs are not on devices of people who are not in the band, as far as a web app can do that, and what they
contributed stays.

**Today.** Access and single sign-ins can be ended. Copies on phones end with them, and after 14 days without the hub.

| What goes wrong                             | How it shows                                                        | The way back                                                                                                                              |
| ------------------------------------------- | ------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------- |
| The lost iPad never goes online again       | "Not seen since Sunday"                                             | The copy ends after a time, but only when somebody opens ordo: a closed web app can delete nothing. The iPad's own code is the protection |
| A PDF was saved outside of ordo             | ordo cannot reach it                                                | Saving and printing is for those who may prepare plans                                                                                    |
| It is ended by mistake, on a Sunday morning | The person sees it at the next contact, not in the middle of a song | Ruth gives it back; settings and notes are still there. A guest code until then (W10)                                                     |
| Grace leaves                                | Her plans and songs belong to Booth                                 | Nothing has to be handed over. Her private notes go with her                                                                              |

---

## The same failure, at different moments

To find holes: each kind of failure, and the journey that has the way back.

| Failure                             | At home      | At practice | That morning | In the middle of a song |
| ----------------------------------- | ------------ | ----------- | ------------ | ----------------------- |
| No internet, or no hub              | W13          | W14         | W19          | W29                     |
| The iPad is flat, broken, forgotten | W11, a phone | W23         | W23          | W30                     |
| The app closed, or was reloaded     | W13          | W14         | W19          | W24, W30                |
| Signed out                          | W13          | W13         | W19, W23     | W30: must not happen    |
| An old copy of the set              | W9           | W15         | W19, W20     | W22, W27                |
| The wrong key                       | W11          | W15         | W22          | W25                     |
| The wrong order                     | W11          | W16         | W22          | W25                     |
| No chart, or a wrong one            | W2, W3       | W3, W17     | W19          | W24, W28                |
| A PDF in another key                | W4           | W15         | W15, W22     | W15: the chord chart    |
| A PDF that does not follow          | W36          | W36         | W21          | W24: pedal and touch    |
| The pedal does nothing              | W19          | W19         | W19          | W30                     |
| Someone is missing                  | W5           | W14         | W10          | W10: any view, any iPad |
| The booth is late, wrong or empty   | —            | W14         | W21          | W24, W25                |
| Two people changed the same thing   | W5           | W16         | W22          | The booth decides       |
| Changed by mistake                  | Undo, W3     | W15         | W22          | Back to the band        |
| Following the wrong service or room | —            | W14         | W21          | W31                     |

## What a web app cannot do

These are limits of the iPad, not choices. They were read about on 2026-12-28 and **not tried on a real iPad yet**.

| It cannot                                                                                                   | So                                                                                                                              | Journeys      |
| ----------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------- | ------------- |
| Fetch a set while it is closed                                                                              | "Ready" always has a time, and the app has to be opened once after the last change. It can show a notification that asks for it | W6, W9, W19   |
| Go on following while the iPad sleeps or another app is in front                                            | On coming back it goes to the right place, or says that it does not know it                                                     | W24, W27      |
| Find Booth again by itself after a reload, when the hub is away                                             | The chart never needs a reload; a code each way, in a break                                                                     | W29, W30, W32 |
| Promise that a copy is never deleted                                                                        | The Home Screen app, which is spared the deletion after seven days that Safari has; a check before leaving home, and paper      | W13, W19      |
| Keep the screen on before iPadOS 18.4, from the Home Screen                                                 | 18.4 is the oldest version. iPads from 2017 and early 2018 do not get it                                                        | W7            |
| Get every pedal's presses: only those that act as a keyboard, and not all of those that are a mouse as well | The pedal test, a list of those that work, and following without one                                                            | W19           |
| Show its own keyboard while a pedal is connected                                                            | Nothing on stage needs typing                                                                                                   | W17           |
| See the battery or Do Not Disturb, or silence messages                                                      | The person ticks them off                                                                                                       | W19           |
| Rely on sound after another app was in front                                                                | A beat that is seen, and recordings in their own apps                                                                           | W11, W12      |
| Open a link from a chat in the Home Screen app                                                              | The set that counts is on top when the app opens. Whether a notification opens the app is to be tried                           | W6            |
| Use MIDI or Bluetooth directly                                                                              | Those stay with the booth                                                                                                       | —             |

## What 0.41.0 means for the charts

Six things to hold to when the charts are designed, because the weekend without the hub is built:

1. **Pairing belongs to a page.** The stage page keeps its key in its own storage. If the charts are in another app, that one is paired for itself.
   A musician should be paired once, and not once for each page.
2. **What Booth sends must be enough for a chart:** chords, key, notes and band-only sections, and the attached PDFs with their marks, as files. Today the copy has slides.
3. **The set comes before the service.** The stage page gets a set at Go live. The charts need it from Wednesday, and keep it by themselves.
4. **Without the hub, iPads listen only.** Whatever Grace changes for all from her iPad needs the hub. If that is too little, ADR 0038 has to be
   opened again, for one iPad that Vic has let in.
5. **What waits for the hub has a list in Booth, and needs one on each iPad** for notes and settings, taken once by the same kind of id.
6. **Every rule of a running service is in `packages/live-core`** and holds for the hub and Booth alike. A key that changes live goes there.

## What came from outside

An independent review (2026-12-28) compared these journeys with WorshipTools. What stood up is worked in above. Left out, and why:

- **"Tablets do not count for the licence", "guests are covered".** CCLI's pages could not be read here. It stays question 8.
- **"Printing from a Home Screen app is broken."** One person's test on an iPhone, who later saw it open again. Printing goes through the hub all the same.
- **A desktop app at the retreat for more than two iPads.** Decided after H11, with real iPads.
- **Names of fields and messages.** They belong in the design.

## To try before anything is built

One afternoon, on the band's own iPads, with a page made for it. Each line can change a journey.

The page is `tools/ipad-test`, published with the demo under `/ipad-test/`. It covers every line but 6, which needs the church's own
hub, and the half of 5 that goes through the hub. It uses the connection between iPads that Booth uses, holds no church data, keeps its
results on the iPad, and gives them as text to send. It has been run in Chromium only (`e2e/pages-demo-ipad-test.spec.ts`), so what it
says on an iPad is news.

1. Every pedal the band has, right after opening the app, and again after the iPad slept.
2. The screen stays on for 90 minutes, on battery, below 20% too.
3. Sleep for 30 minutes, wake: how long until it is in the right place?
4. A cold start in flight mode, one day and one week after fetching.
5. Eight iPads that follow at once, on the church's Wi-Fi, on a Sunday: through the hub, and then with the hub switched off.
   Is Booth's computer still quick, and are the screens?
6. The internet unplugged at the church: do the iPads still reach the hub?
   Do this one first: it needs no chart, and the stage page has the same question.
   Then design/42's H11: pair, cut, sleep for an hour, wake, reload, a code each way.
7. A PDF of ten scanned pages: does it turn at once, and does the app stay open for a whole service?
8. Sign in, then add to the Home Screen: is the app signed in? Does a notification open the app, and not Safari?
9. A chart at two meters, in the light of the stage: which size, and how many lines fit?

## To be answered by the band

1. **Which songs do they have as PDF only,** and in how many keys can they get them? The band shifts keys, which WorshipTools cannot do with a
   PDF, so what they read is most likely chords over words. Both kinds of chart are built; chord charts are tried first with real songs.
2. **Does anybody draw on charts?** They lose the most.
3. **How do they turn pages today?** Not needed any more to decide what is built: each person chooses. It only says which choice to begin with.
4. **Do they practise with someone in the booth?** It decides how early W14 comes.
5. **Who may change the key for everyone?** Proposed: whoever may prepare plans.
6. **May everyone write notes for all?** Proposed: Grace decides, once.
7. **Which iPads and pedals are there,** how many follow at once, and does the church have a spare?
8. **What does the licence cover?** Charts on people's own iPads, copies for guests, printing, and the church's own recordings. The church
   has to check this.
9. **Which languages** do the charts need, and which line carries the chords?
10. **Which SongSelect subscription do they have,** and does it give chords as text, or PDFs only?
11. **Do they play to a click or to backing tracks,** and does the chart follow those today?

## How we will know

Proposed measures, over four Sundays with ordo beside WorshipTools, then four without it:

| Measure                                                         | Aim                        |
| --------------------------------------------------------------- | -------------------------- |
| A chart left the screen while it was being read                 | Never                      |
| Someone played from a wrong key or order because ordo showed it | Never                      |
| iPads that were "Ready" before leaving home                     | All but one                |
| Touches of the screen during a song, for a person who follows   | None                       |
| From a failure to playing again, with the iPad still working    | One touch, under 5 seconds |
| Songs entered twice, in ordo and in WorshipTools                | None, after the change     |
