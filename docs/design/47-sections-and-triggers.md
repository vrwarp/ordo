# Design 47: Sections and triggers

Status: built (2026-12-31), decided in [ADR 0040](../adr/0040-triggers-in-the-playlist.md). The direction is the owner's: a trigger is the concept
underneath, the interface is opinionated, and there is one way out of it. §12 says where what was built differs from the text before it.

## 1. In short

- **A service is made of sections**, and ordo knows what each kind does. Planning one is a heading, "Worship", with songs under it.
- **As a section starts, its trigger runs**: the lights, the stage layout, the timer, the music, what is cleared. No slide or
  row of its own is needed, and it does not matter which item of the section comes first.
- **A trigger is a list of actions and when it runs.** The section writes it. Nobody has to know the word.
- **A deck says what is shown, the playlist says what happens around it.** Triggers are in the playlist alone. Lights and music come
  off slides, song sections and media.
- **What was there is dropped** (the owner, 2026-12-31): no move of old settings, no reading of the old form.
- **The way out is a custom trigger**: the same thing with the actions chosen by hand, under **Add to playlist > More**.
- **ProPresenter's trigger slides become sections** on import, once somebody agrees.

## 2. Why

### Decks stay clean

A deck is made in Decks by people who know nothing of the lights in a room, is shown on a laptop, a TV or by a guest, and is used in several services.
Lights and music in it are wrong in each of these places. They also cost: the editor hides them in Decks and has to carry them through every copy, split and
re-flow, a phone may not touch them, and a guest's deck comes without them. With triggers in the playlist none of that is needed.

The line is this:

| In the deck: what the slide looks like, and how it moves             | In the playlist: what happens in the room |
| -------------------------------------------------------------------- | ----------------------------------------- |
| Objects, backgrounds, "no background here" (`Slide.clearBackground`) | Lights                                    |
| Transitions, builds, how long a slide stays                          | Music started or faded                    |
| A sound or video that is part of the slide                           | Stage layout, stage timer, countdown      |
| Notes, labels, hot keys                                              | Clearing what others left on the screens  |

`clearBackground` stays, as it says what is behind the words of this slide. A playlist reads a deck. A deck never knows a playlist.

### What the slides of ProPresenter are used for

ProPresenter hangs everything on slides. To do something between two items, people make an empty slide with a macro on it. ordo
imports that as what it looks like: a black slide called "Group 1".

One church's export shows what such slides are for: nine services, their songs and decks, and the Configuration (12 macros).

- **Each service has five trigger slides, and all five come right after a heading.** One starts what plays before the service. Four send
  "Next Lighting Scene": at Worship, Announcements, Response Worship and Post Service.
- **What else a section needs is on its first slide**: a macro with the stage layout, the timer, and what is cleared. Eight of the
  12 macros set a stage layout.
- **For songs that is the wrong place.** "Worship Set 1" and "Worship Set 2" are saved in the songs and go where the songs go. With the songs
  as they are in the export, seven of the nine services have a mismatch:

| What goes wrong                         | Services | For example                                                       |
| --------------------------------------- | -------- | ----------------------------------------------------------------- |
| The macro of the other set              | 2        | The second set's layout and its 10 minutes start in the first set |
| No macro as a set begins                | 3        | The music before the service is not stopped and no timer starts   |
| The macro of the same set a second time | 3        | The timer starts over                                             |

(One service has two of these.) All of it is about a section, and is on a slide because ProPresenter has no other place.

Guides for volunteers put macros on the first slide of a song or of the announcements, so this church is not alone in the second half. None
of those found describes a trigger with a place of its own in the playlist.

**Loops had the same trouble** (design/37): "Announcement loop" was a type of deck, though it said how something is played and not what it
is. They moved into the playlist.

## 3. What people see

### The heading

A heading in the playlist has a **Section**: none, or one of the church's. It says in one line what it does:

> **Worship** · Lights: next · Stage: Worship - Set 1 · 20 min

Its settings are these and no more. Each has the church's default, and a change is for this playlist only:

- **Lights**: a lighting preset, or no change.
- **Stage layout**: a stage look, or no change.
- **Minutes**, for the kinds with a timer.
- **Music**, for the kinds with music.

A heading without a section is what it is today: a divider.

### The kinds

| Kind              | ordo does by itself                               | The church sets once          |
| ----------------- | ------------------------------------------------- | ----------------------------- |
| **Pre-service**   | Counts down to the service's time                 | Lights, stage layout, music   |
| **Worship**       | Fades the music out, dismisses the stage messages | Lights, stage layout, minutes |
| **Announcements** | Clears the background                             | Lights, stage layout          |
| **Sermon**        | Clears the background                             | Lights, stage layout, minutes |
| **Post-service**  |                                                   | Lights, stage layout, music   |
| **Other**         |                                                   | Lights, stage layout, minutes |

- They are in **Settings > Sections**. A church can have several of one kind, such as "Worship" and "Response Worship", with their own names
  and minutes. The kind decides what ordo does by itself, and that is not a setting.
- A new church has one of each kind but Other, without lights or a stage layout. They are useful before anything is set.
- **Add to playlist > Section** offers them by name. A playlist that is copied keeps its sections.

### In the service

- The heading in Live says what it will do, and then when it did: "Ran 9:31".
- Is there something it cannot do, it says so before the service, in the readiness strip: "Worship: the lighting preset is gone", "MIDI is off".
- **Run now** and **Run again** are in the heading's menu.

### The way out

**Add to playlist > More > Custom trigger** adds a row with a name and the actions, chosen from a list. Next stops on it, and it
leaves the screens as they are unless an action clears them. **Run when an item starts** moves it onto that item. It
takes the place of today's action rows ("Clear all", "Logo", "Black").

It is not offered in Live while a service runs: an item's settings are read-only there, so a new one could never be told what to do.
Playlists offers it all the time, as what is changed there is for the next service.

Two rules keep it the exception:

- Nothing in the normal way of doing things offers it or asks about it.
- Changing the lights or the minutes of a section is not it. That is a field of the heading.

## 4. When it runs

A section begins with its heading and ends at the next one, as for the stage timer today (`group` in `stageTimers.ts`). "Entering" is going to
any cue under a heading from one that is not under it, or going live there.

| What happens                                       | What runs                                                                                 |
| -------------------------------------------------- | ----------------------------------------------------------------------------------------- |
| A section is entered for the first time            | All of its trigger, also when it is entered in its middle                                 |
| It is entered again, back or forward               | Only what sets something: the stage layout, a preset that names a look. No step, no music |
| Moving inside it                                   | Nothing                                                                                   |
| A section was jumped over on the way forward       | Nothing of it. A lighting step in it is offered (§5)                                      |
| Every item of a section is skipped, or it is empty | It is not entered. Its lighting step is offered too                                       |
| The booth reconnects or is reloaded                | Nothing                                                                                   |
| Going live again                                   | Everything is new: nothing has run                                                        |

**Order.** The section's trigger comes first, then the item's. The narrower one wins where they touch the same thing. A background the first slide brings is
shown: "clears the background" is about what ran before.

**The lights change with the first slide of the section.** Many songs begin with an empty slide, so they change before the words come. Whoever needs
them earlier has the custom trigger.

## 5. Lights that only know "next"

A MIDI note does not say whether it calls a scene by name or moves one on. For the second kind, twice is one too many, and ordo cannot see
where the lights are. So:

- A lighting preset has **Moves to the next scene** or **Moves to the previous scene**, set once in Settings > MIDI. The import asks for it, and
  proposes it where the name says so ("Next Lighting Scene").
- **A step runs once for each section and never again by itself.** Going back leaves the lights where they are.
- Are they out of step with what is live, a line in the Live bottom bar says so: "Lights are at Announcements" or "1 light change skipped", with
  **Previous** and **Next**. It counts the steps ordo sent. It does not know what somebody did at the desk, and says "ordo sent", not
  "the lights are".

The same goes for the trigger of an item and for a trigger row. Today, Previous onto a slide or item that sends such a preset sends it again.

A church whose lighting software takes a note for each scene should use that. Then every section names its look, and going back is right by itself. The
settings page says so where a step is chosen.

## 6. What is stored

```ts
/** What a trigger does. One of a kind at most, but for `lights`. */
type TriggerAction =
  | { do: 'lights'; presetId: Id }
  | { do: 'stageLook'; lookId: Id }
  | { do: 'music'; music: { play: Id } | { fade: true } }
  | { do: 'stageTimer'; timer: StageTimerSpec }
  | { do: 'countdown'; timer: TimerSpec } // the room's
  | { do: 'clear'; what: 'background' | 'messages' | 'words' | 'all' }
  | { do: 'screen'; what: 'logo' | 'black' };

/** The settings document `serviceParts`: the church's sections. */
type ServicePart = {
  id: Id;
  name: string;
  kind: 'before' | 'worship' | 'announcements' | 'sermon' | 'after' | 'other';
  presetId?: Id;
  stageLookId?: Id;
  minutes?: number;
  musicId?: Id;
};

// On a header item: which one, and what is different here. `null`: no change of that, whatever the default is.
part?: { typeId: Id; presetId?: Id | null; stageLookId?: Id | null; minutes?: number | null; musicId?: Id | null };

// A new kind of playlist item, in place of `action`, and the same on a presentation, media, timer or loop item, in place of `midi` and `onShow`.
{ id: Id; kind: 'trigger'; title: string; actions: TriggerAction[]; skipped?: boolean }
trigger?: { title: string; actions: TriggerAction[] };
```

- **`triggerOf(header, type)` in `packages/domain` turns a section into a list of actions.** The live state knows only that list. A new kind of
  section is a change there and nowhere else.
- **At Go live the actions are copied into the playlist the service runs from**, as `withMusic` does with songs. A change in the settings counts from
  the next Go live. A playlist made from a past service leaves them behind: its headings do what the playlist and the settings say then.
- **What a repeat does is not stored.** It follows from the action: a stage look, a clear and a preset set something, a step moves, music and timers begin once.
- The limits are those of the neighbours: at most 8 actions in a trigger, 50 section types.

### What goes

| Dropped                                                         | In its place                                          |
| --------------------------------------------------------------- | ----------------------------------------------------- |
| `Slide.midi`, `Slide.midiCues`, `Slide.onShow`                  | Nothing on the slide; the section's or item's trigger |
| `Section.midi` (a verse or chorus of a song)                    | Nothing                                               |
| `Media.midi` (lights that come with a background)               | Nothing                                               |
| `midi` and `onShow` on playlist items, `midi` on loops          | `trigger` on the item                                 |
| The `action` item                                               | The `trigger` item                                    |
| `StageTimerSpec.startSlideId` (a timer that waits for a slide)  | The timer starts with its item or section             |
| Cue fields `midiCues`, `sectionMidi`, `backgroundMidi`, `music` | The trigger, run by the reducer                       |

With them go the Lighting and Music panels of the slide editor, the lights in the song words editor, in Library > Media and in the background picker, the tags on
slides, and the rules that keep all this through a split, a re-flow, a merge or a paste.

**What can no longer be done: lights or music that change in the middle of a song or deck.** Nothing in the export does it. Is it wanted one day, a trigger
in the playlist can name a slide of its item. The deck would still not know.

`countdownTimer` and `stageTimer` stay on items: they are in the playlist already, and are things shown as much as things done.

### Live state

```ts
/** By heading, trigger row or item with a trigger: how often it ran, and when last. */
triggers?: Record<Id, { n: number; at: number; step?: true }>;
/** The stage layout in place of each stage screen's own. */
stageLook?: Id;
```

The reducer runs triggers (`packages/live-state`), so the hub, the booth without the hub (design/42) and the demo do the same. Going live and End service
take both fields away.

## 7. What has to be built under it

**Stage layouts that change in a service.** Today a stage screen has the look of its settings (`Output.lookId`) and nothing changes that while live.
`LiveState.stageLook` goes before it in `resolveStageLook` (`apps/stage`) and for an output with a stage look (`apps/output`). The looks are already in what a service
carries (`resolved.looks`). It is one layout for all stage screens. A screen can be set to **Keeps its own layout**. iPads that follow, the
Stage preview, and the Timers tab's "no stage screen shows the timer" have to go by the same function.

**Lights from the state.** The booth's window sends MIDI by comparing two states (`midiCuesOnChange`), not the hub. It sends a trigger's presets when that
trigger's `n` goes up, and nothing after a reload or a reconnect, as now. "Ran" says that ordo ran it. Whether a device got the note is not known, and
a note that could not be sent keeps its warning of today.

**The timer.** `minutes` is a `StageTimerSpec` that belongs to the heading. A timer that lasts until the next heading, counts on underneath and is right again for
whoever comes back is what `stageTimers.ts` does already. An item with its own takes over, as now.

**The countdown and the music before a service.** A Pre-service loop (design/41) has both already. If the section holds one, the loop's go and
the section leaves them alone. Without a loop the countdown has to last through the section: `shouldAutoClearCountdown` ends it with its item today.

## 8. Out of ProPresenter

A **trigger deck** is one in which every slide is empty, shows no media, and at least one has an action. An empty slide in a deck with others is a slide.

1. **Headings are matched by name** without their times and notes: "Worship-9:30a" is Worship. The names ordo knows get their kind; the rest get none.
2. **A heading's macros** are those of the trigger decks right after it and those on the first slide of the item after them. For each name, the macro found most often
   under it, across the playlists of the import, is proposed. So a service in which no song had it gets it too.
   **A deck that is no song goes before that**: it was made for its service, and its macro is what is different in this playlist. In the export the
   sermon has one of two macros, by who preaches, with a stage layout each.
3. **The import card shows it once**, for all playlists: "Worship: next lights, Worship - Set 1, 20 min". Nothing is changed until somebody agrees, as with
   `loopOffers`. What is wrong can be changed there.
4. **Taken**, the headings get their sections, the trigger decks after them leave the playlist, and **the macros that are now a section's do nothing on slides any
   more**. That ends the wrong set and the timer that starts over.
5. **Not taken**, each trigger deck becomes a custom trigger in its place, and a macro on the first slide of a deck becomes the trigger of its item. The same goes for a
   trigger deck that is somewhere else than after a heading.
6. **A macro on a later slide is left out**, and the log names the macro and the slide. Backgrounds and clears of slides come in as today: they are what the slide
   looks like.
7. **A macro ordo does not know** keeps its row, which says "Does nothing yet: import ProPresenter's Configuration".

- A macro that starts two timers gives the one its stage layout shows, as now.
- The choice is kept with the macros, so the next import does the same without asking. A new heading or macro is asked about.
- **Playlists that are here already** are imported again. Black trigger slides from before are deleted by hand.
- What an import still cannot carry is in the log by name: stage layouts that ordo cannot draw, a layout set by a slide itself, resetting a timer.

## 9. What was there, phones, rooms

- **Old settings are not moved.** The fields leave the schema, so they are gone from a deck or playlist the next time it is read. Lights and music set in ordo by hand
  have to be set again, on sections. The release notes say so.
- **Old action rows are left out** when a playlist is read. A playlist with one has to open, save and go live like any other.
- **No older version is thought of**, and there is no step in between. The usual backup before an update is the way back.
- **A phone shows** a heading's section and a trigger's name, and changes neither (`capfields.ts`; it cannot change a header today).
- **Section types are per church.** Lighting presets and looks that a room does not have are "no change" there, with a warning.

## 10. In what order

Released together, since each needs the ones before. Each is a change of its own.

1. **The trigger**: the schema, the reducer, `triggers`, MIDI from it, and the step rule of §5. **The old fields and their panels go in the same change**, so there
   are never two ways.
2. **The stage layout** as an action, on every kind of stage screen.
3. **Sections**: Settings > Sections, the heading's settings, Live, readiness.
4. **The import** and its card.
5. **The custom trigger**: the row and on an item.

### How it is tested

- A property test: for any playlist and any walk through it, no lighting step is sent twice for a section, and none on the way back.
- A made-up export with the shape of the one in §2, not the church's own: nine services with a song in the other set, a set without a macro, and one with it twice.
  After the import every section runs its own once, whichever song is first.
- A deck says nothing of the room: a test that fails when a preset, a music playlist or a stage look is named in the schema of a presentation or of media.
- A playlist from before, with every dropped field and an action row, opens, saves and goes live.
- The background stays while a trigger row runs. The countdown of a Pre-service without a loop lasts through it.
- The live tests of design/42 with sections, without the hub.
- End to end: import, agree, go live, walk through, step back; the notes that were sent are the ones expected.

## 11. What was to be decided

Built as proposed in each: no lights at the sermon until they are set, loops asked on the import card, the word Section, and no trigger row that
moves on by itself.

1. **Does the sermon get lights?** In the export no step comes at the sermon. The default is "no change" and it can be set.
2. **Do pre-service songs loop by default** when ProPresenter's trigger started them, or is that asked as today (design/41 §6)? Proposed: asked, on the same card.
3. **The word.** A song has sections too (Verse, Chorus). Proposed: "Section" on the heading, where songs are not in sight, and `ServicePart` in the code.
4. **May a trigger row move on by itself** after some seconds, such as lights down before a video? Proposed: not now.

### Not chosen

- _Only sections, with rules of their own._ Smaller, but the first exception would need everything of §6 again.
- _Named triggers saved in the library, for use anywhere._ One more thing with a page, and a section type is that for all the export shows. It can be added on top.
- _Lights and music on slides, as today, beside sections._ Two ways to do one thing, and Decks keeps carrying what it cannot use.
- _Triggers on slides of a playlist_, with rules for a chorus that is sung three times and for slides that are deleted. Nothing in the export needs it. It fits on top.
- _Keeping ProPresenter's trigger slides_, drawn better. They would still be pressed by hand, and still be missed.

## 12. As built

The code goes before the text above where they differ.

- **What is stored** is flatter than in §6: `{ do: 'music', play?: Id }` (without `play` it fades), `{ do: 'stageTimer', lengthMs, warn }`, and a
  `trigger` on an item is its list of actions, without a title. `partActions` and `withParts` (`packages/domain/src/triggers.ts`) are what §6 calls `triggerOf`.
- **What ran** is `LiveState.ran`: for each heading, row or item when it ran first (`at`), how often (`times`), its place in the order (`n`) and the
  presets it sent; `steps` counts the scenes on and back; `since` is new for each service, and after a rehearsal, so that the service does everything anew.
  `times` is what the booth sends by: it shows a GO before the hub has answered, and may take it back.
- **An item cannot clear the words or show the logo** as it starts: these would take away what it shows. Only a row can.
- **Moving a row onto the item after it** is a button in the row's settings, "Do it as the next item starts", and "Make it a row of its own" is the way back.
- **Out of step** is a strip of its own under the slides in Live, "Lights", as for music, and not a line in the bottom bar. It has
  **Next scene**, **Previous scene** and **The lights are right**.
- **A cue with a delay** waits for its time while the slides of its section go on. The next lights, or the end of the service, stop it.
- **In the import**: a heading ordo does not know, with something under it, is offered as kind Other. What was agreed to is kept with the
  section (`ServicePart.imported`), so an export with nothing new under its headings is set up without a question. A trigger deck is not saved as a deck.
  A stage timer that a later slide starts begins with its item. A preset that comes with the import is marked "next scene" by its name; one that was here is
  marked if the card's tick stays.
- **The tests** of §10 are `packages/live-state/src/triggers.test.ts` (walks at random), `packages/domain/src/triggers.test.ts`, `apps/hub/test/pro7-sections.test.ts`,
  `e2e/sections.spec.ts`, `e2e/triggers.spec.ts` and `e2e/pro7-sections.spec.ts`, where a pretend lighting desk keeps every note.
