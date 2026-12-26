# Design 35: Slide transitions and animations

Status: sketch (2026-12-26). Nothing here is built. It lists what PowerPoint and Google Slides have, how often real
decks use it, and what ordo would need for the common part. It would change two lines of
[prd/11](../prd/11-presenting-decks.md) "Out of scope" (other transitions; animation beyond a reveal by paragraph), so
those need the owner's decision first (§7).

Two words, used as PowerPoint uses them. A **transition** is how one slide replaces another. An **animation** is
how one thing on a slide appears, moves or leaves while the slide is up; most wait for a click.

## 1. In short

- **Clicks matter more than effects.** Of 122 public church decks, 84 (69 %) have animations. An imported deck shows
  every point at once in ordo, so the speaker's clicks do something else than in PowerPoint. That is a wrong show; a fade
  in place of a wipe is only a different look.
- **Few effects cover most decks.** Fade, Wipe, Split and Push are 83 % of the transitions. Appear, Fade, Wipe, Float,
  Fly and Zoom are most of the animations, and nearly all of those are entrances, on paragraphs.
- **Exit, emphasis, motion paths and triggers are rare**: 22 of 2,158 effects are exits or emphasis; no motion path and
  no trigger was found.
- **Build order**: clicks first (Appear, Fade), then the wipe family for transitions and animations together, then
  movement (Float, Fly, Zoom), then making them in the editor.

## 2. What exists

### PowerPoint

| Kind        | Effects                                                                                                              | In the file                               |
| ----------- | -------------------------------------------------------------------------------------------------------------------- | ----------------------------------------- |
| Transitions | About 50. Subtle (Fade, Push, Wipe, Split, Reveal, Cover, Morph), showy (Curtains, Origami, Vortex) and moving content (Pan, Ferris Wheel, Conveyor) | `p:transition`, with `p14:`, `p15:` and Morph extensions |
| Entrance    | About 40: Appear, Fade, Fly In, Float In, Split, Wipe, Shape, Wheel, Random Bars, Grow & Turn, Zoom, Swivel, Bounce    | `presetClass="entr"` in `p:timing`        |
| Exit        | The same, backwards                                                                                                  | `exit`                                    |
| Emphasis    | Pulse, Spin, Grow/Shrink, colour and transparency changes                                                            | `emph`                                    |
| Motion path | Lines, arcs, shapes, drawn paths                                                                                     | `path`                                    |

The two totals are approximate. Every animation also has a **start** (on click, with the previous one, after the previous one), a delay and a
duration. It aims at a whole object or at one paragraph; text can come in by word or by letter. An effect can also be
started by clicking a certain object (a trigger).

### Google Slides

Far smaller, which makes full coverage realistic. This list is from general knowledge, because Google's help pages could
not be opened from the build environment. Check it against the product before relying on it.

- **Transitions**: none, Dissolve, Fade, Slide from right, Slide from left, Flip, Cube, Gallery.
- **Animations**: Appear and Disappear, Fade in and out, Fly in and out (four sides), Zoom in and out, Spin.
- **Starts**: on click, after previous, with previous; "By paragraph" for text.

**The Slides API gives none of this.** Its definition (v1, revision 20261217) has 155 schemas and does not contain the word
animation or transition. The way in is therefore the PowerPoint file Google exports, or possibly the clipboard
(design/31 §4.6), which has not been looked at.

**What the exported file holds** (read 2026-12-26 from a test deck made in Google Slides, 12 slides). Transitions and
animations are both there, as ordinary PowerPoint ones. The deck's seven transitions match Google's menu in number and order,
so the names on the left are taken from that order:

| Google           | In the file                                              |
| ---------------- | -------------------------------------------------------- |
| Dissolve         | `p:fade`, an ordinary crossfade                          |
| Fade             | `p:fade thruBlk="1"`, **through black**                  |
| Slide from right | `p:push` (no `dir`: it moves left)                       |
| Slide from left  | `p:push dir="r"`                                         |
| Flip             | `p14:flip dir="l"`, with a fade for older programs       |
| Cube             | `p14:prism dir="l"`, the same                            |
| Gallery          | `p14:gallery dir="l"`, the same                          |

- Every transition says `spd="med"` and none has `p14:dur`, so the file gives no exact duration. ordo reads that as 750 ms.
- Animations keep their start (click, with, after) and duration. Seen: Appear, Fade in and Zoom out (`exit`, preset 23: width
  and height to 0). There is no `p:bldLst`, and most `p:cTn` have no `id`, so the reader must need neither.
- **By paragraph** is one click effect for each paragraph, aimed as PowerPoint aims it (`p:txEl`/`p:pRg st end`).
- **Fly in** is preset 2 from all four sides (subtype 8 left, 2 right, 1 top, 4 bottom). It starts exactly one slide width or
  height away (`#ppt_x-1`), where PowerPoint starts just outside the edge. So the reader takes the distance from the file.
- **Spin** is an emphasis (`emph`, preset 8, `p:animRot by="-21600000"`): one full turn, anticlockwise.
- Google's fastest speed is written as a duration of 1 ms. It is what the person chose, so ordo keeps it: the effect
  happens at once.
- Not seen, and expected to be the same backwards: Fly out, Fade out, Disappear, Zoom in.

## 3. What real decks use

Counted 2026-12-26 with a one-off script over the church decks in `reference/`: 122 decks after removing duplicates, 1,554
slides. 93 decks (76 %) use a transition or an animation.

**How far to trust this.** It is a small, uneven sample: 71 of the decks come from two sources (`soundteaching`, 45,
and `lh`, 26), so one person's taste moves the numbers. Broad findings (clicks, entrances, paragraphs) hold across sources.
The order of effects below Fade does not. The 19 worship lyric decks have no effects at all, yet the larger private set
found paragraph builds in 21.8 % of worship decks (design/27 §9). None are Google decks.

### Transitions (855 slides in 70 decks)

| Effect                                                | Slides | Decks | ordo today          |
| ----------------------------------------------------- | -----: | ----: | ------------------- |
| Fade                                                  |    505 |    35 | Right               |
| Wipe                                                  |    109 |    11 | Crossfade, reported |
| Split                                                 |     83 |     9 | Crossfade, reported |
| Circle, Wedge, Wheel, Blinds, Strips, Diamond         |     58 |     – | Crossfade, reported |
| Push, Pan, Pull (Uncover)                             |     34 |     – | Crossfade, reported |
| Dissolve                                              |      8 |     4 | Crossfade           |
| Morph                                                 |      8 |     4 | Crossfade, reported |
| Showy ones (Drape, Gallery, Doors, Prestige, Flip, …) |     50 |     – | Crossfade, reported |

Adding Wipe, Split and Push raises the decks shown right from 27 to 47 of 70, with Dissolve drawn too. Adding the two
other simple rows raises it to 56.

### Animations (2,158 effects on 562 slides in 84 decks)

| Entrance                      | Effects | Decks | Sources | How it is made                                       |
| ----------------------------- | ------: | ----: | ------: | ---------------------------------------------------- |
| Fade                          |     457 |    40 |       5 | opacity                                              |
| Float In (up or down)         |     464 |     – |       2 | opacity, and a rise of a tenth of the slide's height |
| Appear                        |     409 |    19 |       3 | at once                                              |
| Wipe                          |     221 |    13 |       5 | an edge passes over it                               |
| Fly In                        |     130 |     7 |       3 | moves in from outside the slide                      |
| Zoom (plain and fading)       |     100 |     – |       4 | size                                                 |
| Peek In                       |      84 |     2 |       1 | slides out from behind its own edge                  |
| Dissolve                      |      83 |     6 |       1 | specks                                               |
| Split                         |      73 |     8 |       2 | two edges                                            |
| Circle                        |      62 |    10 |       2 | a growing or shrinking circle                        |
| Stretch, Random Bars, others  |      53 |     – |       – |                                                      |

"Sources" is the number of different places whose decks use it, out of 6 with animations.

- 1,923 effects aim at a **paragraph**, so work on whole objects only would miss most of them.
- 483 of the 562 slides use a **single kind** of effect.
- An animated slide has 2 clicks in the middle case and 24 at most. **120 slides need no click**: they play by themselves.
- 192 slides have an "after previous", 122 have a "with previous", and 271 effects have a delay. Order and timing are
  needed from the start.
- By letter: 20 effects. Sounds, repeats and "dim after": none.

How far each step gets, counting a slide or deck only when **everything** on it is right:

| Effects drawn right                                    |        Effects |        Slides |        Decks |
| ------------------------------------------------------ | -------------: | ------------: | -----------: |
| Appear, Fade                                           |      869 (40 %) |    205 (36 %) |   22 (26 %) |
| and Wipe                                               |    1,091 (51 %) |    275 (49 %) |   25 (30 %) |
| and Split, Circle, Dissolve and the like               |    1,326 (61 %) |    342 (61 %) |   36 (43 %) |
| and Float                                              |    1,794 (83 %) |    449 (80 %) |   62 (74 %) |
| and Fly, Zoom                                          |    2,024 (94 %) |    529 (94 %) |   77 (92 %) |

An effect that is not drawn right would still come **at the right click**, as a fade. So the clicks are right for all of
them from the first step. Text by letter counts as right here, though it would come in whole.

## 4. Where ordo is

- **Stored**: `Transition` is a cut or a crossfade (`packages/domain/src/schemas.ts`). A cue takes the item's, else the
  slide's, else the presentation's. A look set to cut always cuts.
- **Drawn**: each layer holds two finished pictures and mixes them by one weight (`pairShader` in `gpu.ts`; Canvas 2D does
  the same). Nothing within a slide can move, except a playing clip.
- **Read**: `pptx-scene/src/transition.ts` reads every transition and reduces it. `timing.ts` reads `p:timing` for clips
  only; the rest of the tree is ignored.
- **Clicks**: "Split reveal into slides" makes one slide per point, by hand. `TextPara.hidden` keeps the place of a hidden line.
- **Made in the editor**: a transition for the presentation or a playlist item, not for one slide. No animations.
- **Given out**: the PowerPoint export has a picture per slide and writes neither. The Google paste drops both.
- **Slide timings** ("after 5 seconds") are read, but only a loop uses them (10 of the 122 decks have some).

## 5. What to build

### 5.1 Transitions

**Stored.** `style`, an optional field on the crossfade, and not a new `kind`:

```ts
{ kind: 'crossfade', ms: 700, style?: { name: 'wipe' | 'split' | 'push' | …, dir?: 'l' | 'r' | 'u' | 'd' | 'in' | 'out' } }
```

An older build then drops `style` and crossfades. A new `kind` would make it refuse the playlist or presentation, where
`Transition` has no `.catch`. `clampTransition` and the import's `sanitize.ts` copy field by field, so both must learn it.

**Drawn.** In place of one weight for the picture, a weight for each pixel:

- **Masks**: Wipe, Split, Circle, Wedge, Wheel, Blinds, Strips, Diamond, Dissolve. A function of place and time in the
  shader; a clip or a gradient mask on Canvas 2D.
- **Through black**: Google's Fade, and PowerPoint's Fade with that option. The old slide fades to black, then the new one
  comes out of it.
- **Shifts**: Push, Pan, Cover, Uncover, and Google's Slide from left and right. The pictures are read at an offset.
- **Turns**: Cube, Gallery and Flip. The slides turn about an upright axis only, so every column of pixels stays upright and
  is just moved and made taller or shorter. The shader works that out for each pixel. Canvas 2D draws the picture as narrow
  upright strips, each at its own height; how narrow they must be, and what that costs at 4K, has to be measured. When the
  background changes too, it turns with the slide. What shows behind a turning slide is the look's empty-screen colour.
- **Approximated**: the showy ones (Drape, Origami, Vortex) as a crossfade, in the report. Morph stays a crossfade; matching objects between slides would be a project of its own.

**Two layers.** PowerPoint moves the whole slide, while ordo keeps the background apart. When a GO changes both, both get
the same style and start time and look like one picture. When the background stays, only the slide's content moves.
The lower third and the stage keep their own cut or fade.

### 5.2 Animations: clicks

**Stored.** `Slide.build`, optional; an older build shows the finished slide, as today.

```ts
build?: Array<{
  start: 'click' | 'with' | 'after';
  delayMs?: number; ms: number;
  target: { objectId: Id; paras?: [first: number, last: number] };
  effect: 'appear' | 'fade' | 'wipe' | …;  // unknown → 'fade'
  dir?: …; out?: boolean;
}>
```

**Live.** The slide on air gets a `step`. This is not the "build steps as extra cues" that design/27 rejected: the
number of cues, the grid, and Stream Deck and MIDI targets stay as they are.

- `next` goes to the next step while there is one, then to the next cue. `prev` goes back a step, then to the slide before in its
  finished state, as in PowerPoint. A jump to a slide starts it from the beginning.
- Every screen works out what to show from the step and its hub start time. A screen that reconnects lands in the right
  place, and all screens move together.
- Effects that need no click start when the transition has ended.
- All apps run the same reducer, so this needs a new protocol version (design/13 "Versioning"). A stale tab then reloads.
- A click-to-play clip should take its place in the same order. Today it has its own key (F8).

**Drawn, first way: pictures of states.** Each step has a finished picture, with what is still to come left out. A GO mixes the
two pictures as a transition does, with the mask held to the box of what appears. Appear, Fade and all the masks come out
exactly right, since everything else is the same in both pictures. Float is shown as a fade. This reuses §5.1's masks,
arm-then-GO and both compositors, so it is most of the value for little new machinery. Limits:

- effects that overlap in both time and place are played one after the other (it affects some of the 122 slides with a
  "with previous");
- only the present and the next step are held, a full picture each: about 8 MB at 1080p, 33 MB at 4K. Fast clicks at 4K must
  be measured.

**Drawn, second way: moving parts.** Float, Fly, Zoom, Peek and Spin need the part itself as a picture, with place, size, turn
and opacity, between what lies under it and over it. design/27 §7.2 names this extension ("Per-element animation"). It is the
largest piece of work here, and it raises fully right slides from 61 % to 94 %.

**Also affected**:

- **Pre-rendered slides** (design/29): animated parts have to stay out of the picture, as text with steps does now, under
  the same limit on their number.
- **Editor**: deleting or duplicating an object or a paragraph must keep `build` in order, and so must a re-import.
- **Bottom third**: shows the revealed lines only, as it does for split reveals.
- **Print, thumbnails, stage**: the finished slide. **Presenter view**: "click 2 of 5". **Shared links**: clicks as in a show.
- **"Split reveal into slides"** stays for worship. The importer uses `build` and never splits, so the open round "B4-c1"
  is no longer needed.

### 5.3 Making them in the editor

People who come from Google Slides look for one panel with both. For one slide: a transition, its duration, "use on every
slide". For what is selected: an effect, a start, a duration, "by paragraph"; and the list in order, to drag. A play button
previews it. Offer the short list (None, Fade, Wipe, Push, Split; Appear, Fade, Wipe, Float, Fly, Zoom, each in or out) and not all
that an import can hold.

### 5.4 Files in and out

- **PowerPoint in**: read the main sequence of `p:timing` into `build`. The behaviours (`animEffect filter="wipe(left)"`)
  say what is drawn, the preset number only what it is called. Exits are read. Of the emphasis
  effects only Spin is, since Google has it; the others are dropped and reported.
- **PowerPoint out**: transitions can be written at once. Animations cannot while each slide is one picture; they
  could once objects are exported.
- **Google in**: the same reader, for an exported file (§2). The clipboard is still to be looked at.

## 6. Order

| Phase | What                                                                                          | Then                                                                          |
| ----- | --------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------- |
| 0     | Add these counts to `tools/pptx-fidelity`'s census; run it on the private set | The numbers of §3 no longer rest on two sources                               |
| 1     | `Slide.build`, steps in the reducer, import, state pictures with Appear and Fade; slide timings | Every deck takes PowerPoint's number of clicks (J9 in prd/11)                 |
| 2     | The masks, shifts and turns, for transitions and animations; written to the PowerPoint export        | 56 of 70 decks have the right transitions; 61 % of animated slides are exact  |
| 3     | The Motion panel; the transition of one slide                                                 | Decks made in ordo can have them                                              |
| 4     | Moving parts: Float, Fly, Zoom, Peek, Spin                                                    | 94 % of animated slides are exact; Google's list is covered |
| Later | Morph, by letter, emphasis but Spin                                                           | Only if the counts of phase 0 ask for it                                      |

Phase 3 can come before 2 if making decks in ordo matters more than imports. Motion paths, triggers and animation sounds are left
out.

**Tests.** Reducer: next, prev, jump, reconnect in the middle of a step. Renderer: goldens at fixed times on both
compositors, and masks at weight 0 and 1 equal to the plain pictures. Import: clicks per slide over the reference decks
against a count from the XML. Missed frames during an effect at 4K.

## 7. Phase 1, piece by piece

Each piece can be merged alone. Until piece 5 no deck has a `build`, so nothing changes for anyone before then.

1. **The counts** (phase 0). §3's census goes into `tools/pptx-fidelity`, with a count of clicks per slide taken from the XML.
   Piece 5 is tested against it.
2. **The model** (`packages/domain`). `Slide.build` in `schemas.ts`, with `.catch(undefined)` as `Slide.transition` has. Two pure
   functions: `buildSteps(slide)` groups the effects by click, and `slideAtStep(slide, step)` is the slide with what is still to come
   left out: a paragraph by `TextPara.hidden`, so the text does not move, and an object by leaving it out. `expandCues`
   puts the number of clicks on the cue when the item plays them. `PlaylistItem` gets the switch (`clicks`).
3. **Going forward and back** (`packages/live-state`). `step: { n, at }` beside `live` in `LiveState`, not inside the slide layer:
   - the layer's own `at` must not change on a click, or the slide's transition and its timer would start again;
   - the layer is empty while the words are hidden, and the place in the slide has to survive that.

   `next` and `prev` as in §5.2; `go`, `goToSection` and `nextItem` start at step 0. A loop shows finished slides. A new protocol
   version goes with it, and the hub's journal replays old events to the same state.
4. **On the screens** (`packages/renderer`, `apps/output`). `planFrame` draws `slideAtStep`, and the step is part of the slide's
   key. A click takes its fade from the effect and not from the cue. The next step is prepared as the next slide is
   now. "After previous" and delays give a click more than one picture; each screen works out which one from `step.at`. Pre-rendering
   leaves animated parts out of its picture. Stage and thumbnails keep the finished slide.
5. **Import** (`packages/pptx-scene/timing.ts`, `packages/importers`). The main sequence is read into `build`, with the limits the reader
   has now (`MAX_TIMING_NODES`). What cannot be drawn yet becomes a fade, or for an emphasis effect a click where nothing
   moves, so **the number of clicks is always the file's**. `sanitize.ts` copies the field. The report says what looks different.
   Decks imported before this keep showing finished slides until they are imported again.
6. **What people see** (`apps/operator`). The speaker's screen: dots and "click 2 of 4", the next click beside the next slide. Booth: the switch
   under the item's settings, "4 clicks" on a tile, "2 of 4" on the live one. Shared links play clicks as a show does.
7. **Editing keeps it in order.** Deleting, copying, splitting or joining a paragraph or object, and undo, keep `build` pointing at the right
   things. An effect whose object is gone is dropped.
8. **Slide timings.** A slide with "after N seconds" moves on by itself outside a loop too, N seconds after it came up and not before
   its last effect has ended. It stops at the item's last slide. In Booth it follows the same switch as the clicks.

**Done when** a Google export and a PowerPoint file with paragraphs, objects, exits and "with/after previous" take the
same number of clicks in ordo as in their own program, forward and back; a screen that is reloaded in the middle of a slide comes back at the
same click; and a playlist with the switch off gives exactly today's cues and pictures.

**Risks.** Fast clicking at 4K, where each step is a full picture (measured in piece 4, before piece 5 turns it on). Slides with many
steps under the pre-render limit. A remote or Stream Deck whose user expects one press per slide: the switch in Booth is the answer.

prd/11 has to change with piece 5: "Out of scope" there rules out exit and emphasis effects, and phase 2 changes its line on transitions.

## 8. To decide

1. **Do imported clicks count in Booth?** Suggested: on in Decks; in Booth off, with a switch on the playlist item, since a volunteer
   counts one GO per slide.
