# PRD 16: Charts for the band

**Status: draft for the owner (2026-12-28). Release A is being built: [design/43](../design/43-song-charts.md) says what is done.** [prd/15](15-worship-team.md) says what the worship team does in a week and what
goes wrong. This page says what ordo must do for it, and in which order. How it is built is in the design documents.

**The aim:** the band can stop using WorshipTools after the third release below, without losing anything it uses today except drawing on
charts.

## How to read it

- Every requirement has a number that stays, says **must**, and names the journeys (W1 to W36) it comes from.
- Requirements are grouped by release. A release is useful by itself, and the band tries it before the next one is started.
- **⚑** marks a requirement that rests on something no real iPad has shown yet. [What the iPads may change](#what-the-ipads-may-change) says what
  happens if the answer is no.
- "Everyone" is everyone who has Booth: view or more. "Leader" is whoever has Booth: prepare.

## The order

| Release                       | What the band has then                                                                                        | Needs the iPad test   |
| ----------------------------- | ------------------------------------------------------------------------------------------------------------- | --------------------- |
| **A. Songs with charts**      | Grace brings in songs with chords or PDFs, corrects them, and sets key, order and notes                       | No: can start now     |
| **B. The set on my iPad**     | Everyone has Sunday's set, in their own key and layout, offline. They turn the pages                          | Before it is designed |
| **C. The band and the booth** | Charts follow the slides, with and without the hub. Key and order change live. **WorshipTools can go**        | Before it is designed |
| **D. The rest of the week**   | Guests, "Is the band ready?", leading without the booth, unplanned songs, what was learned, the list for CCLI | Answered by then      |
| **Later**                     | Practice tools, wishes to the booth, a retreat without the hub                                                | —                     |

One thing comes before all of them, because today's stage page has the same gap: **the church's network must find the hub without the internet**
(NET-1).

## Not in it

Scheduling people. Drawing on charts. Practice tracks with a mix for each instrument. An app from the App Store. Sound of any kind from the charts. Finding or
buying songs inside ordo. Sending reports to CCLI. Controlling the screens from the band's iPads.

---

## Always

These hold in every release. A release that breaks one is not finished.

| No.    | Requirement                                                                                                                                                                        | From        |
| ------ | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ----------- |
| ALL-1  | An update, a lost connection, an ended sign-in or an error **must never** take a chart off the screen while it is open                                                             | Rule 1      |
| ALL-2  | A set that is on an iPad **must** open and turn from beginning to end with no network, from a cold start                                                                           | Rule 2, W13 |
| ALL-3  | A touch or a pedal press that turns the page **must** win over following, until the person goes back                                                                               | Rule 3      |
| ALL-4  | Every chart **must** show whether it follows and, when it is not the newest known version, how old it is                                                                           | Rule 4      |
| ALL-5  | A change to the song that is open in a running service **must** wait for a touch. Changes to other songs count at once                                                             | Rule 5      |
| ALL-6  | A control **must** say "Everyone" or "Only me" before it is used. Personal settings **must not** reach anybody else                                                                | Rule 6, W8  |
| ALL-7  | In a running service every way back **must** be one touch on a target of at least 60 points. None may need typing or a sign-in                                                     | Rule 7, W30 |
| ALL-8  | What the audience sees at this moment **must** be changed by Booth only, never by a band's iPad                                                                                    | Rule 8      |
| ALL-9  | Each change to a song, a plan or a note for everyone **must** be undoable and show who made it and when                                                                            | Rule 9, W3  |
| ALL-10 | Charts **must not** cost the screens a frame: the budget of [prd/08](08-reliability.md) holds with eight iPads following                                                           | prd/08      |
| ALL-11 | Everything here **must** work in a web app on iPadOS 18.4 and later, opened from the Home Screen, and in Chrome on a computer. On an older iPad it **must** say what will not work | W7          |
| ALL-12 | A chart **must** be readable for people who do not see colours: whatever colour says, a word or a shape says too                                                                   | W8, W11     |

---

## Before: the network

| No.   | Requirement                                                                                                                                                                                                                                           | From     |
| ----- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | -------- |
| NET-1 | The setup guide **must** say how the church's router answers for the hub's name with its address in the building, so that iPads reach the hub when the internet is gone. The guide **must** end with a test: unplug the internet, reload a stage page | W29      |
| NET-2 | ordo **must** say on an iPad which of these it is: no network, a network without ordo, or no sign-in. It **must** ask the hub and not trust what the iPad says about being online                                                                     | W19, W29 |

## Release A: songs with charts

For Grace, at a computer or on an iPad. The band gets nothing new yet, but the songs they need are ready when it does.

### Chords belong to the words

| No.    | Requirement                                                                                                                                                                                                      | From    |
| ------ | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------- |
| SONG-1 | A song **must** keep each chord at its place in the words, and slides and chart **must** use the same words: a word corrected in one is corrected in the other                                                   | W2, W3  |
| SONG-2 | An edit of the words **must never** drop a chord. One that lost its syllable stays at the nearest place, marked "check"                                                                                          | W3      |
| SONG-3 | A chart **must** show whole lines of a song, wherever the slides break them                                                                                                                                      | W3      |
| SONG-4 | A song **must** be able to have **band-only sections**: with bars and chords, with or without words, and in the order with the others. They **must never** be on an audience's screen, a stream or a lower third | W3, W27 |
| SONG-5 | A song **must** keep key, tempo, time, capo of the source, and directions for a section that always hold ("Drums in on beat 3")                                                                                  | W2, W3  |
| SONG-6 | Chords **must** stand over Chinese characters as over syllables. In a song with two languages the leader chooses which line carries the chords, and they move to the other line for whoever hides that one       | W3      |
| SONG-7 | A song **must** be shown in any key with the chords spelled as that key spells them, and **never** as B♯ or F𝄪. Where two spellings are usual, the leader chooses                                                | W4      |
| SONG-8 | A song that changes key inside **must** move all its keys together. The second one can also be set by itself                                                                                                     | W4      |
| SONG-9 | A chord ordo does not understand **must** be kept as typed, shown, and marked. It is not transposed, and says so                                                                                                 | W2      |

### Bringing songs in

| No.  | Requirement                                                                                                                                                                                                                      | From   |
| ---- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------ |
| IN-1 | SongSelect's ChordPro, any other ChordPro, and pasted text with chords over the words **must** become one song with chart and slides, with every chord over the syllable it had                                                  | W2     |
| IN-2 | Before saving, chart and slides **must** be shown side by side, with whatever could not be read marked in its place. One press **must** change a line from words to chords and back, or move slipped chords to the next syllable | W2     |
| IN-3 | A song that is there already **must** be recognised, by its CCLI number first and then by title. The choices are: add the chart to that song, keep both, or stop                                                                 | W2     |
| IN-4 | Adding a chart to an existing song **must** keep its slides, orders and past plans. Lines whose words differ are shown, and the leader picks for each                                                                            | W2     |
| IN-5 | Several files at once **must** be possible, with one list at the end: added, has a question, not read. This is how the band's songs move over from WorshipTools                                                                  | W2     |
| IN-6 | The library **must** list the songs without a chart, beginning with those used most in the last year                                                                                                                             | W2     |
| IN-7 | The file that was imported **must** be kept, and can be read again                                                                                                                                                               | W2, W3 |
| IN-8 | If no key is given, ordo **must** propose one and ask. Until it is answered the song says that it cannot be put in another key                                                                                                   | W2     |

### PDFs

| No.   | Requirement                                                                                                                   | From    |
| ----- | ----------------------------------------------------------------------------------------------------------------------------- | ------- |
| PDF-1 | A song **must** be able to have several PDFs, each with a name and the key it is in, beside its chord chart                   | W2      |
| PDF-2 | A PDF **must** be tried when it is attached. One that does not open is refused with the reason, and never found out later     | W36     |
| PDF-3 | A large scan **must** be made smaller for iPads, with the original kept                                                       | W2      |
| PDF-4 | A PDF **must never** be shown in a key other than the one that is played without saying so in the warning colour and in words | W4, W15 |
| PDF-5 | After an edit of the song's words its PDFs **must** say "older than the words"                                                | W3      |

### Editing a chart

| No.    | Requirement                                                                                                                                             | From |
| ------ | ------------------------------------------------------------------------------------------------------------------------------------------------------- | ---- |
| EDIT-1 | A leader **must** be able to add, change, move and remove a chord by touch, on an iPad and with a mouse. A chord can also be moved one letter at a time | W3   |
| EDIT-2 | The leader **must** see the chart as others will: in any key, with a capo, as numbers, as words only                                                    | W3   |
| EDIT-3 | Saving from inside a plan **must** ask "For this Sunday" or "For the song", and the first **must** be movable to the song later                         | W3   |
| EDIT-4 | Two people on one chart **must** see each other, and when they clash both versions are kept to choose from, as for slides                               | W3   |

### Planning

| No.    | Requirement                                                                                                                                                                                                                     | From    |
| ------ | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------- |
| PLAN-1 | A song in a plan **must** be able to have its own key, tempo, order and note, without changing the song. The row shows them, and what is usual: "B (usually D)"                                                                 | W4      |
| PLAN-2 | The order of a song in a plan **must** drive slides and charts alike, may contain band-only sections, and may raise the key at one place: `c c+2`                                                                               | W4      |
| PLAN-3 | A copied plan **must** say which keys it brought along and offer the songs' own keys. For notes it asks                                                                                                                         | W4, W17 |
| PLAN-4 | Searching for a song **must** show key, tempo, time, when it was last played and whether it has a chart, and narrow by key and tempo                                                                                            | W1      |
| PLAN-5 | "Last played" **must** count what was on the screens in a service. A plan and a practice do not count                                                                                                                           | W1, W34 |
| PLAN-6 | From this release on, ordo **must** keep a small record of each time a song was played, with date and key, for good. The record of a whole service is deleted after a year; the first of those goes at the end of December 2027 | W34     |
| PLAN-7 | The plan **must** say which songs have no chart, no PDF in this key, or an order that leaves out a section                                                                                                                      | W4, W6  |

**A is finished when** the band's thirty most used songs are in ordo with correct charts, brought in by Grace alone, and a SongSelect file takes one minute.
On the screens nothing has changed.

## Release B: the set on my iPad

For everyone, from Wednesday to Sunday's front door. The chart is turned by hand.

### Getting it, and keeping it

| No.   | Requirement                                                                                                                                               | From     |
| ----- | --------------------------------------------------------------------------------------------------------------------------------------------------------- | -------- |
| SET-1 | ordo **must** guide a musician from the invitation to the Home Screen in the right order, sign in first and add it then, with pictures for their iPadOS ⚑ | W7       |
| SET-2 | From the Home Screen ordo **must** open on the next set and fetch all of it by itself: charts, PDFs, marks, notes, fonts                                  | W7, W13  |
| SET-3 | Each song **must** say whether it is complete on this iPad. "Ready" **must never** be shown when something is missing or older than what ordo knows of    | W13, W19 |
| SET-4 | The next set **must** stay readable until its service is over, whatever other limits run out: the 14 days without the hub, or the sign-in ⚑               | W13, W30 |
| SET-5 | The words and chords of the whole library **must** be on the iPad too, for a song nobody planned. PDFs only for the sets                                  | W28      |
| SET-6 | When room is short, old sets **must** go before the next one, and PDFs before charts                                                                      | W7       |
| SET-7 | A new version of ordo **must not** load by itself on the day of a service, nor while a set is open                                                        | W19      |
| SET-8 | An iPad of the church **must** be able to show the current set without a personal account, and ask for the instrument each time                           | W7, W23  |

### Knowing what counts

| No.    | Requirement                                                                                                                                          | From   |
| ------ | ---------------------------------------------------------------------------------------------------------------------------------------------------- | ------ |
| NEWS-1 | A plan **must** be "Being planned" until the leader marks it ready. Before that, ordo lists what is missing                                          | W6     |
| NEWS-2 | ordo **must** write the message for the band's chat, for "ready" and for later changes: date, songs, keys, what changed, and a link                  | W6, W9 |
| NEWS-3 | The set **must** show each person what changed since **they** last looked, and mark each changed song until they open it. Songs taken out still open | W9     |
| NEWS-4 | The leader **must** see which changes the band has not been told about                                                                               | W9     |

### My chart

| No.    | Requirement                                                                                                                                                                                                              | From    |
| ------ | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ | ------- |
| VIEW-1 | Each person **must** be able to pick a starting point (guitar, keys, bass, vocals, drums) and to change what it shows: letters or numbers, words only, order and notes, size, columns, pages or scrolling, light or dark | W8      |
| VIEW-2 | For each song a person **must** be able to set a capo, or a reading key, and pick which chart or PDF opens. The capos with easy shapes come first, and each says what they will read                                     | W8      |
| VIEW-3 | A capo **must** be large at the top of the chart, on every page. When the key of the set changes, the chords stay right for the capo, and a better one is offered                                                        | W8, W15 |
| VIEW-4 | Making the letters larger **must** break the lines anew. A chord **must** stay with its syllable, and nothing may leave the screen at the side                                                                           | W8      |
| VIEW-5 | Key, tempo, time and this Sunday's order **must** be at the top of each chart. The sections of the order can be touched to go there                                                                                      | W4, W25 |
| VIEW-6 | Personal settings **must** be kept with the account, and be the same on each of the person's devices                                                                                                                     | W8      |
| VIEW-7 | Any instrument's view **must** open on any iPad                                                                                                                                                                          | W10     |
| VIEW-8 | A song without a chart **must** open with its words and "Words only"                                                                                                                                                     | W28     |

### Turning by hand

| No.    | Requirement                                                                                                                                                                         | From     |
| ------ | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | -------- |
| TURN-1 | A touch at the edge or a press of the pedal **must** turn the page within 100 ms on a chart, and within 300 ms on a PDF ⚑                                                           | W24, W36 |
| TURN-2 | Pedals that act as a keyboard **must** work: arrows, Page Up and Page Down, Space, Enter. Each person can set what the two switches do ⚑                                            | W19      |
| TURN-3 | The screen **must** stay on while a set is open. If the iPad takes that back, ordo asks for it again and says so ⚑                                                                  | W24      |
| TURN-4 | PDFs **must** be able to turn half a page at a time                                                                                                                                 | W24, W36 |
| TURN-5 | A hand that rests on the screen **must not** turn the page                                                                                                                          | W24      |
| TURN-6 | Opened again, after a crash, a swipe or sleep, ordo **must** be at the same song and place within two seconds ⚑                                                                     | W24, W30 |
| TURN-7 | After it has failed twice in a short time, ordo **must** start plainly: words and chords, or one PDF page at a time. A song that makes it fail **must not** take the others with it | W30      |
| TURN-8 | A PDF of ten scanned pages **must** last for a service of two hours on the band's oldest iPad ⚑                                                                                     | W30      |

### Notes, marks and practice

| No.    | Requirement                                                                                                                                                                                                            | From     |
| ------ | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | -------- |
| NOTE-1 | Everyone **must** be able to put a note at a section of a song in the set, "only me", from usual words without a keyboard, or typed. Leaders also for "everyone", and may let others do so                             | W17      |
| NOTE-2 | A note **must** stand beside its section in every layout and key, and never over a line. If its section goes, it moves to the nearest one, marked                                                                      | W17      |
| NOTE-3 | Notes of a plan **must** end with the plan, unless "Keep for the song" is chosen                                                                                                                                       | W17      |
| NOTE-4 | Notes and settings made without a connection **must** be sent when there is one, once each, and the iPad **must** say what has not been sent                                                                           | W13, W32 |
| NOTE-5 | "Wrong here" **must** be possible on any chord or line without typing. The leader finds it with the song                                                                                                               | W24, W33 |
| MARK-1 | Everyone **must** be able to mark where each section begins on a PDF. Marks from someone who is not a leader count for that person until a leader takes them for everyone. Headings in the PDF's own text are proposed | W36      |
| MARK-2 | A newer PDF **must** take the marks along, to be looked over before they count                                                                                                                                         | W36      |
| PRAC-1 | A song **must** be able to have links to recordings, with their key and "not our order". A person can read in the recording's key until they close the song, and it **must not** last longer                           | W11      |
| PRAC-2 | A person **must** be able to mark a song "I know this". Nobody else sees it                                                                                                                                            | W11      |

### Ready, and who may

| No.     | Requirement                                                                                                                                                                          | From     |
| ------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ | -------- |
| READY-1 | At the top of the set **must** be one answer: "Ready", with its time, or the one thing to do. Behind it: the files, the version, the sign-in, the Home Screen, the pedal, the screen | W19      |
| READY-2 | What the iPad cannot know **must** be asked, and not claimed: battery, Do Not Disturb, orientation lock                                                                              | W19      |
| READY-3 | A sign-in that will end within the next week **must** be renewed or asked for before, and **never** on the day of a service                                                          | W13, W19 |
| ACC-1   | Booth: view **must** be enough for everything a musician does here. What it allows beyond reading is their own settings, notes and marks                                             | W8, W17  |
| ACC-2   | When access ends, for a person or one device, the copy **must** go at the next contact, but not while a chart is open in a running service                                           | W35      |
| ACC-3   | Saving a PDF outside ordo, and printing, **must** need Booth: prepare                                                                                                                | W35      |

**B is finished when** each musician has prepared two Sundays from ordo, and played one practice from it, turning by hand. WorshipTools stays beside
it.

## Release C: the band and the booth

For the hall. After four Sundays the band decides whether WorshipTools goes.

### Following

| No.     | Requirement                                                                                                                                                                           | From     |
| ------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | -------- |
| FOLL-1  | Charts **must** follow the running service by **section**, whatever each person's key, size, columns or kind of chart                                                                 | W24, W25 |
| FOLL-2  | Each person **must** be able to choose who turns: the band, the band by the song, or only they. It starts with "the band", and can be changed at any time                             | W8, W24  |
| FOLL-3  | The section **must** come to the upper part of the screen, with what comes next in view before it is needed. On a PDF the marked place comes, and an unmarked PDF follows by the song | W24, W36 |
| FOLL-4  | A chart **must** move within half a second after the slide, on a network that works                                                                                                   | W24      |
| FOLL-5  | A band-only section **must** be shown when the booth takes the words away and it is next in the order. Otherwise an empty screen leaves the chart where it is                         | W27      |
| FOLL-6  | If a section comes more than once, the chart **must** go to the next place after the last one, unless the booth picks another. A section outside the order can be followed too        | W25      |
| FOLL-7  | Whoever turned by hand **must** see where the band is, and go there with one touch. If their pedal tells ordo that it is held down, holding it does the same ⚑                        | W24, W26 |
| FOLL-8  | "Stay here" **must** hold the chart for the rest of the song                                                                                                                          | W24, W36 |
| FOLL-9  | An iPad **must** say which service it follows. It **must not** begin to follow one, or change to another, without a touch, and **must** say when the booth runs another set           | W21, W31 |
| FOLL-10 | A musician **must** be able to shift the chart of the open song by a half or a whole step with one touch, for this song only, for a change of key nobody planned                      | W25      |

### Changes while it runs

| No.    | Requirement                                                                                                                                                                                      | From     |
| ------ | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ | -------- |
| LIVE-1 | A leader **must** be able to change the key of a song for everyone in the running service, from an iPad. Everyone has it within two seconds, and "Back to B" undoes it                           | W15, W22 |
| LIVE-2 | A leader **must** be able to change the order of a song that is not on, and skip one, from an iPad, for charts and slides. Where the booth and an iPad change the same thing, the booth's counts | W16, W22 |
| LIVE-3 | A change of order to the song that is on **must** wait for the next time through in a service, and count from the next section in a rehearsal                                                    | W16      |
| LIVE-4 | Without the hub, key and order **must** be changeable in Booth, and iPads that follow it get the change. A leader's iPad says that only Booth can do it                                          | W15, W32 |
| LIVE-5 | An iPad that missed a change **must** offer "Everyone is in …" with all keys, for its owner to set by hand                                                                                       | W15, W22 |
| LIVE-6 | On waking or connecting, an iPad **must** say what changed before it shows the chart                                                                                                             | W22, W27 |
| LIVE-7 | If a PDF is not in the new key, one touch **must** open the chord chart in it. If there is none, ordo says what to do with this page: the keyboard's transpose, or a capo where that helps       | W15      |

LIVE-1 and LIVE-2 do not break ALL-8: they change what comes later. What the audience sees at that moment is moved by Booth alone.

### Rehearse

| No.   | Requirement                                                                                                                                                                                | From          |
| ----- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ | ------------- |
| REH-1 | Booth **must** have "Rehearse" beside "Go live": charts and stage follow, the audience's screens stay as they are, and it does not count as played. "Show the audience" can be switched on | W18           |
| REH-2 | Booth **must** say all the time that it is a rehearsal, and go live from the same slide with one press                                                                                     | W18           |
| REH-3 | At its end ordo **must** list the keys, orders and notes that were tried and offer to keep each for Sunday. What is not kept stays available for a week                                    | W15, W16, W18 |
| REH-4 | A service that was started by "Go live" for a practice **must** be markable as one afterwards                                                                                              | W18, W34      |
| REH-5 | Booth **must** show the operator what the band sees of a song: the order with its band-only sections, and the notes for everyone                                                           | W18           |

### When the connection goes

| No.    | Requirement                                                                                                                                                                       | From     |
| ------ | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | -------- |
| CONN-1 | When the hub is gone, iPads that are paired with the booth's computer **must** follow it within ten seconds, with nobody on stage doing anything ⚑                                | W29      |
| CONN-2 | A musician's iPad **must** be paired once for each booth computer, for charts and the stage page together. The operator lets it in with one press and sees a name: "Leah, guitar" | W21      |
| CONN-3 | An iPad that has heard nothing for five seconds **must** say "Not following", and never look connected when it is not. On waking it connects anew ⚑                               | W21, W29 |
| CONN-4 | When the connection is back, whoever has turned nothing **must** follow again without a touch. Whoever has turned by hand gets "Back to the band"                                 | W29      |
| CONN-5 | After a connection was lost three times in five minutes an iPad **must** wait for a touch before it moves again                                                                   | W29      |
| CONN-6 | What Booth sends without the hub **must** be enough for a chart: chords, key, order, band-only sections, notes, and PDFs with their marks                                         | W29, W32 |
| CONN-7 | An iPad that was reloaded without the hub **must** be able to follow again with a code each way, offered only between songs                                                       | W29, W32 |
| CONN-8 | READY-1 **must** also say whether the iPad is paired with the booth and with the spare                                                                                            | W19, W21 |

### Another device, or paper

| No.     | Requirement                                                                                                                                                                             | From     |
| ------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | -------- |
| SPARE-1 | Someone **must** be able to use another iPad or a phone for today by scanning a code from a person who is signed in, and have the set in two minutes. "Give it back" removes everything | W23      |
| SPARE-2 | A leader **must** be able to print the set, or one song, for any instrument and capo, from any device, as a PDF the hub makes. Each sheet has its key and time of printing              | W22, W23 |
| SPARE-3 | "Print what changed" **must** print only the sheets that are out of date                                                                                                                | W22      |

**C is finished when** four Sundays have been played with it and the [measures](#how-we-will-know) are met. One of them has the hub switched off on purpose,
in a rehearsal.

## Release D: the rest of the week

In this order, unless the band says otherwise. If they practise without anyone in the booth, LEAD comes first, and may move into C.

| No.     | Requirement                                                                                                                                                                                                                       | From     |
| ------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | -------- |
| LEAD-1  | A leader **must** be able to lead the band's iPads by section without a service and without a screen. Following them takes one touch, the name is shown, and one person leads at a time                                           | W14      |
| LEAD-2  | When the leader's iPad is away, the others **must** say so and stay. When the booth starts a service, each is asked whether to follow the booth                                                                                   | W14      |
| GUEST-1 | A leader **must** be able to give a guest one set with a code, without an account, until the evening and in any case until the service has ended. From the code to the first chart in two minutes                                 | W10      |
| GUEST-2 | A guest **must** see nothing but that set. PDFs are left out unless the leader allows them. The leader sees how many devices used the code, and can end it                                                                        | W10      |
| BAND-1  | A leader **must** see the devices that opened this set, each with name, state and time. Nothing about when or how long someone practised is kept or shown                                                                         | W20      |
| ADHOC-1 | A leader **must** be able to send any song of the library, with a key, to everyone as the next one. Nobody is moved before it begins, and the booth can take the same version with one press                                      | W28      |
| ADHOC-2 | Without the hub, a song the booth puts on **must** open on iPads that follow it, and be findable on all others                                                                                                                    | W28, W32 |
| CO-1    | Two leaders in one plan **must** see each other's changes as they are made. If both set the same thing, both are told, and either can be taken                                                                                    | W5       |
| ROOM-1  | At the end of a service charts **must** go to the next set. What was changed is taken into a second plan of the day only after asking                                                                                             | W31      |
| AFTER-1 | After a service the leader **must** get one list of what differed from the plan or was marked: keys, orders, wrong chords, notes. Each is kept for the song or let go, and the list can be ignored                                | W33      |
| AFTER-2 | A song **must** be able to have named variants of its key ("for Jo"), offered when it is planned                                                                                                                                  | W33      |
| AFTER-3 | An admin **must** be able to get a list of the songs played between two dates, with title, author, CCLI number, count, and what ordo knows of printing and streaming. Songs without a number stand first. Rehearsals are left out | W34      |
| MAYBE-1 | A plan **must** be able to hold songs under "Maybe", which the band does not see as part of the set                                                                                                                               | W1       |
| NEWS-5  | Whoever allows it **must** get one notification for "ready" and one for "Tell the band". It is never the only way ⚑                                                                                                               | W6, W9   |

## Later

Wanted, not promised, and nothing before may stand in their way: practice tools (loop a section, a seen beat, slower, hiding words, W12); wishes
from the leader's iPad on the booth's screen (W25); five sets for a retreat and what the iPads bring home from it (W32), for which SET-2, NOTE-4 and
CONN-6 lay the ground.

---

## What the iPads may change

Nobody has tried these on a real iPad. The page for it is ready ([prd/15](15-worship-team.md#to-try-before-anything-is-built)). **Release A depends on none of
them.** B and C should not be designed in detail before.

| If the test says                                            | Then                                                                                                                                                                     | Touches        |
| ----------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------ | -------------- |
| Some pedals send nothing                                    | A list of pedals that work, and following becomes the way for the others. If it is most of them: new pedals, or no pedals                                                | TURN-2         |
| The screen goes dark all the same                           | Auto-Lock to Never becomes a step of the setup and of READY-1                                                                                                            | TURN-3         |
| A set is gone after a week, or does not open in flight mode | Paper is printed every Sunday, and the question of an app that is not a web app is open again                                                                            | ALL-2, SET-4   |
| After sleep it takes longer than two seconds                | ordo asks people to leave it open during the talk                                                                                                                        | TURN-6         |
| Long PDFs end the app                                       | The hub turns each page into a picture of the right size, and iPads never open the PDF itself                                                                            | TURN-1, TURN-8 |
| Eight iPads do not follow one computer, or not after sleep  | Without the hub everyone turns by hand. Or something other than a browser serves them, which [design/42](../design/42-running-without-the-hub.md) names as the other way | CONN-1, CONN-3 |
| The sign-in is not copied to the Home Screen                | People sign in twice, once. The guide says so                                                                                                                            | SET-1          |
| A notification opens Safari                                 | No notifications. The chat does it                                                                                                                                       | NEWS-5         |
| A held pedal cannot be told from a pressed one              | The way back is a touch. **The test page does not measure this yet**                                                                                                     | FOLL-7         |

## Proposed, until somebody objects

The journeys left these open. The document is written as if the answer were yes.

| No. | Proposal                                                                                         | If not                                                                        |
| --- | ------------------------------------------------------------------------------------------------ | ----------------------------------------------------------------------------- |
| 1   | Whoever may prepare plans may change key and order for everyone, also in a running service       | A right of its own, or only the booth (LIVE-1, LIVE-2)                        |
| 2   | Leaders write notes for everyone, and may let others                                             | NOTE-1                                                                        |
| 3   | WorshipTools stays until C has been used for four Sundays. Songs are kept in both until then     | B and C are built as one release, and the band waits longer for the first use |
| 4   | A person's private notes and "I know this" are seen by nobody, admins included. The page says so | NOTE-1, PRAC-2                                                                |
| 5   | A half-second delay behind the slide is good enough                                              | FOLL-4                                                                        |

## What we need to know from the band

| Question                                                                              | Needed for                       |
| ------------------------------------------------------------------------------------- | -------------------------------- |
| Which languages do the charts need, and which line carries the chords?                | A (SONG-6)                       |
| What does the church's licence cover: charts on people's own iPads, printing, guests? | B (ACC-3), C, D (GUEST-2)        |
| Which iPads and pedals are there, and does the church have a spare?                   | B                                |
| Does anybody draw on charts? They lose that                                           | B, before they are asked to move |
| Do they practise with someone in the booth?                                           | Whether LEAD moves into C        |
| Do they play to a click or backing tracks that move the chart today?                  | C                                |

**Follow-up, waiting for the owner:** three real songs, exported from WorshipTools or SongSelect. The import (IN-1) is built from published
descriptions of the formats until then, and is checked against real files before the band moves its songs (IN-5). WorshipTools
documents no export of the whole library. What it offers is copying a song's ChordPro out of the editor one at a time, and a PDF from a
service's Rehearse tab. SongSelect gives ChordPro with a Premium subscription, for the songs that have it.

## How we will know

The measures of prd/15, over four Sundays of release C, and four more without WorshipTools.

| Measure                                                         | Aim                        | Checked by                                       |
| --------------------------------------------------------------- | -------------------------- | ------------------------------------------------ |
| A chart left the screen while it was being read                 | Never                      | Asking the band, and what each iPad noted itself |
| Someone played from a wrong key or order because ordo showed it | Never                      | Asking the band                                  |
| iPads that were "Ready" before leaving home                     | All but one                | The time of "Ready" on each iPad                 |
| Touches during a song, for a person who follows                 | None                       | Asking the band                                  |
| From a failure to playing again, with the iPad still working    | One touch, under 5 seconds | Tried in a rehearsal                             |
| Frames the screens missed with eight iPads following            | None                       | [prd/08](08-reliability.md)'s own counters       |
| Songs entered twice                                             | None, after the change     | Asking Grace                                     |

Each requirement also gets a test in the repo before its release is called finished, named by its number. Those marked ⚑ are tried on the band's iPads as
well.

## Where each journey is covered

Taken from the last column of the tables above.

| Journey | Requirements                                                       |
| ------- | ------------------------------------------------------------------ |
| W1      | PLAN-4, PLAN-5, MAYBE-1                                            |
| W2      | SONG-1, SONG-5, SONG-9, IN-1 to IN-8, PDF-1, PDF-3                 |
| W3      | ALL-9, SONG-1 to SONG-6, IN-7, PDF-5, EDIT-1 to EDIT-4             |
| W4      | SONG-7, SONG-8, PDF-4, PLAN-1 to PLAN-3, PLAN-7, VIEW-5            |
| W5      | CO-1                                                               |
| W6      | PLAN-7, NEWS-1, NEWS-2, NEWS-5                                     |
| W7      | ALL-11, SET-1, SET-2, SET-6, SET-8                                 |
| W8      | ALL-6, ALL-12, VIEW-1 to VIEW-4, VIEW-6, ACC-1, FOLL-2             |
| W9      | NEWS-2 to NEWS-5                                                   |
| W10     | VIEW-7, GUEST-1, GUEST-2                                           |
| W11     | ALL-12, PRAC-1, PRAC-2                                             |
| W12     | Later                                                              |
| W13     | ALL-2, SET-2 to SET-4, NOTE-4, READY-3                             |
| W14     | LEAD-1, LEAD-2                                                     |
| W15     | PDF-4, VIEW-3, LIVE-1, LIVE-4, LIVE-5, LIVE-7, REH-3               |
| W16     | LIVE-2, LIVE-3, REH-3                                              |
| W17     | PLAN-3, NOTE-1 to NOTE-3, ACC-1                                    |
| W18     | REH-1 to REH-5                                                     |
| W19     | NET-2, SET-3, SET-7, TURN-2, READY-1 to READY-3, CONN-8            |
| W20     | BAND-1                                                             |
| W21     | FOLL-9, CONN-2, CONN-3, CONN-8                                     |
| W22     | LIVE-1, LIVE-2, LIVE-5, LIVE-6, SPARE-2, SPARE-3                   |
| W23     | SET-8, SPARE-1, SPARE-2                                            |
| W24     | TURN-1, TURN-3 to TURN-6, NOTE-5, FOLL-1 to FOLL-4, FOLL-7, FOLL-8 |
| W25     | VIEW-5, FOLL-1, FOLL-6, FOLL-10                                    |
| W26     | FOLL-7                                                             |
| W27     | SONG-4, FOLL-5, LIVE-6                                             |
| W28     | SET-5, VIEW-8, ADHOC-1, ADHOC-2                                    |
| W29     | NET-1, NET-2, CONN-1, CONN-3 to CONN-7                             |
| W30     | ALL-7, SET-4, TURN-6 to TURN-8                                     |
| W31     | FOLL-9, ROOM-1                                                     |
| W32     | NOTE-4, LIVE-4, CONN-6, CONN-7, ADHOC-2; the rest later            |
| W33     | NOTE-5, AFTER-1, AFTER-2                                           |
| W34     | PLAN-5, PLAN-6, REH-4, AFTER-3                                     |
| W35     | ACC-2, ACC-3                                                       |
| W36     | PDF-2, TURN-1, TURN-4, MARK-1, MARK-2, FOLL-3, FOLL-8              |
