# Design 36: Slide transitions and animations

Status: built (2026-12-26, version 0.30.0), except what §8 lists. §2 and §3 say what PowerPoint and Google Slides have
and how often real decks use it; the rest is how ordo does it. The owner decided on 2026-12-26 that clicks play in
Decks, and in Booth only where a playlist item turns them on.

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
- **ordo draws** 16 transitions besides the cut and the crossfade, and 12 effects (each in and out, but Spin), which is all
  of Google Slides' list. With them 94 % of the animated slides counted in §3 are exact.

## 2. What exists

### PowerPoint

| Kind        | Effects                                                                                                                                              | In the file                                              |
| ----------- | ---------------------------------------------------------------------------------------------------------------------------------------------------- | -------------------------------------------------------- |
| Transitions | About 50. Subtle (Fade, Push, Wipe, Split, Reveal, Cover, Morph), showy (Curtains, Origami, Vortex) and moving content (Pan, Ferris Wheel, Conveyor) | `p:transition`, with `p14:`, `p15:` and Morph extensions |
| Entrance    | About 40: Appear, Fade, Fly In, Float In, Split, Wipe, Shape, Wheel, Random Bars, Grow & Turn, Zoom, Swivel, Bounce                                  | `presetClass="entr"` in `p:timing`                       |
| Exit        | The same, backwards                                                                                                                                  | `exit`                                                   |
| Emphasis    | Pulse, Spin, Grow/Shrink, colour and transparency changes                                                                                            | `emph`                                                   |
| Motion path | Lines, arcs, shapes, drawn paths                                                                                                                     | `path`                                                   |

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

| Google           | In the file                                        |
| ---------------- | -------------------------------------------------- |
| Dissolve         | `p:fade`, an ordinary crossfade                    |
| Fade             | `p:fade thruBlk="1"`, **through black**            |
| Slide from right | `p:push` (no `dir`: it moves left)                 |
| Slide from left  | `p:push dir="r"`                                   |
| Flip             | `p14:flip dir="l"`, with a fade for older programs |
| Cube             | `p14:prism dir="l"`, the same                      |
| Gallery          | `p14:gallery dir="l"`, the same                    |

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

| Effect                                                | Slides | Decks | ordo before 0.30.0  |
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

| Entrance                     | Effects | Decks | Sources | How it is made                                       |
| ---------------------------- | ------: | ----: | ------: | ---------------------------------------------------- |
| Fade                         |     457 |    40 |       5 | opacity                                              |
| Float In (up or down)        |     464 |     – |       2 | opacity, and a rise of a tenth of the slide's height |
| Appear                       |     409 |    19 |       3 | at once                                              |
| Wipe                         |     221 |    13 |       5 | an edge passes over it                               |
| Fly In                       |     130 |     7 |       3 | moves in from outside the slide                      |
| Zoom (plain and fading)      |     100 |     – |       4 | size                                                 |
| Peek In                      |      84 |     2 |       1 | slides out from behind its own edge                  |
| Dissolve                     |      83 |     6 |       1 | specks                                               |
| Split                        |      73 |     8 |       2 | two edges                                            |
| Circle                       |      62 |    10 |       2 | a growing or shrinking circle                        |
| Stretch, Random Bars, others |      53 |     – |       – |                                                      |

"Sources" is the number of different places whose decks use it, out of 6 with animations.

- 1,923 effects aim at a **paragraph**, so work on whole objects only would miss most of them.
- 483 of the 562 slides use a **single kind** of effect.
- An animated slide has 2 clicks in the middle case and 24 at most. **120 slides need no click**: they play by themselves.
- 192 slides have an "after previous", 122 have a "with previous", and 271 effects have a delay. Order and timing are
  needed from the start.
- By letter: 20 effects. Sounds, repeats and "dim after": none.

How far each step gets, counting a slide or deck only when **everything** on it is right:

| Effects drawn right                      |      Effects |     Slides |     Decks |
| ---------------------------------------- | -----------: | ---------: | --------: |
| Appear, Fade                             |   869 (40 %) | 205 (36 %) | 22 (26 %) |
| and Wipe                                 | 1,091 (51 %) | 275 (49 %) | 25 (30 %) |
| and Split, Circle, Dissolve and the like | 1,326 (61 %) | 342 (61 %) | 36 (43 %) |
| and Float                                | 1,794 (83 %) | 449 (80 %) | 62 (74 %) |
| and Fly, Zoom                            | 2,024 (94 %) | 529 (94 %) | 77 (92 %) |

An effect that is not drawn right would still come **at the right click**, as a fade. So the clicks are right for all of
them from the first step. Text by letter counts as right here, though it would come in whole.

## 4. What is stored

**A transition's style** is an optional field of the crossfade (`TransitionStyle` in `packages/domain/src/schemas.ts`):

```ts
{ kind: 'crossfade', ms: 700, style?: { name: 'push', dir?: 'l' | 'r' | 'u' | 'd' | 'in' | 'out' } }
```

It is not a new `kind`, because an older build refuses a playlist or presentation with a kind it does not know. It drops
`style` and crossfades. `dir` is the side the new slide comes **from** (for `uncover`, the side the old one leaves by);
PowerPoint's `dir` says which way things move, so the importer and the export turn it round.

The styles: `black`, `wipe`, `split`, `circle`, `diamond`, `wedge`, `wheel`, `blinds`, `strips`, `dissolve`, `push`,
`cover`, `uncover`, `cube`, `gallery`, `flip`.

**What moves on a slide** is `Slide.build`, a list in playing order:

```ts
{ start: 'click' | 'with' | 'after', delayMs?, ms, effect, dir?, out?, turnDeg?, target?: { objectId, paras?: [first, last] } }
```

The effects: `appear`, `fade`, `wipe`, `split`, `circle`, `blinds`, `dissolve`, `float`, `fly`, `zoom`, `peek`, `spin`.
An effect without a target is a click on which nothing moves: the importer writes it for what ordo cannot draw, so
**the number of clicks is always the file's**.

`packages/domain/src/build.ts` reads it, and everything else asks that file: `buildTimeline` (which click, and when after
it), `slideAtStep` (the slide as one still once a click has played), and `buildFollows`, which keeps the list right
when the slide is edited. It runs on every change in the editor: an effect stays with its line when lines are typed or
deleted above it, and an effect whose object is gone is dropped and hands its click to the next one.

## 5. Clicks

A slide has **steps**. Step 0 is what plays by itself once the slide has come in; each click starts the next one.

- `LiveState.step { n, at }` holds the clicks made and the hub time of the last one. It is beside `live` and not in the
  slide layer: a click must not start the slide's transition again, and hiding the words must not lose the place.
- Next makes the next click while there is one, then goes to the next cue. Back takes a click back with nothing playing, then
  shows the slide before as it was left, finished. A jump starts a slide from the beginning. GO is the next click unless the
  operator has picked another cue.
- The number of cues does not change, so the grid, Stream Deck and MIDI stay as they are.
- `Cue.clicks`, `stepMs` and `advanceMs` are there only when the playlist item has `clicks: true`. A show in Decks sets it. In
  Booth it is a switch in the item's settings, off at first, because a volunteer counts one GO for each slide. Off gives
  exactly the cues and pictures of before.
- A slide with "after N seconds" moves on by itself outside a loop, under the same switch: N seconds after it came up, once
  its clicks are made and have played. The item's last slide stays. A loop shows finished slides.
- Every screen works out what to show from the step and its time, so a screen that is reloaded lands in the right place and all
  screens move together.

## 6. On the screens

**Transitions.** `packages/renderer/src/transition-fx.ts` has the formulas once: masks (which slide shows at a point), moves
(offsets) and turns (a slide as a sheet in space). WebGPU has them in the pair shader, and Canvas 2D as clip paths, offsets and,
for the turns, narrow upright strips (`transition-2d.ts`). A test holds the two forms of the masks against each other. A style
travels to the render thread as one number.

The background is a layer of its own. When a GO changes it too, it gets the same style and start time, and the two look
like one picture; when it stays, only the slide's content moves. The lower third and the stage keep their own.

**What moves.** `planBuild` (`parts.ts`) takes a slide apart: what lies below everything that moves stays the slide's ordinary
picture, and everything above is a list of parts, each drawn once as a small picture: an object, some lines of a text, or the still
things that lie over a moving one. A click then changes only a number and a time. Nothing is drawn and nothing is sent but that,
so fast clicks cost nothing. This replaced the first plan (a full picture for each step), which could not draw two things that
move at once and needed 33 MB for each step at 4K.

- Parts travel with the slide's content. Only the audience's full slides get them; the bottom third, the stage, thumbnails
  and prints show the finished slide.
- At most 120 parts and 12.5 million pixels of them; past that they are drawn smaller.
- A playing video stays where the compositor plays it. Effects on it are not played.
- A line's own effects are measured by the line's place (`lineRect`), and those on the whole text by its box.

## 7. Making them, and files

**The Motion panel** in the deck editor (the Motion button, or Slide menu › Transition and motion): how the slide comes in, for how long, and
"Use on all slides"; then a list of what moves, in order, with its effect, side, start, time and "One paragraph at a time". Play shows it
over the canvas: the slide before, the transition, then the clicks one after another. A slide with effects has a mark in the
list of slides. The presenter view shows the slide at its click, "Next click" beside it, and "click 2 of 4".
A blank line between paragraphs that come in one at a time takes no click (`buildTimeline`): it keeps its effect, and comes in by itself
once something is typed on it.

**PowerPoint and Google Slides in.** `packages/pptx-scene`: `transition.ts` and `builds.ts`. Google exports ordinary PowerPoint
effects (§2). What is only alike is shown as the nearest one and said in the import report. Decks imported before 0.30.0 get their
motion when they are imported again. A re-import takes the file's effects, and keeps those on things added in ordo.

**PowerPoint out.** The export has one picture for each slide, so it carries the transitions (`decks/transitionXml.ts`) and no clicks.

## 8. Not done

- Morph, text by letter or word, emphasis other than Spin, motion paths, triggers and animation sounds.
- Effects in the PowerPoint export: they need the export to hold objects rather than pictures.
- Pasting from Google Slides brings no motion: whether the clipboard has it has not been looked at.
- §3's count is not yet part of `tools/pptx-fidelity`, so it still rests on two sources.
- Missed frames during an effect at 4K on the venue's own computer have not been measured.
