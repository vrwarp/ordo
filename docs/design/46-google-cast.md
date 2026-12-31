# 46. A deck on a TV over Google Cast

Status: **built** (2026-12-29), not yet tried on a real Chromecast as a feature: what is known of one comes from the trial (§3).
Steps 1 to 4 of §11 are there; step 5, hours on a real device, is not done. The decision is [ADR 0039](../adr/0039-google-cast-from-decks.md).

## 1. What it is

**Present on a TV (Google Cast)…** beside the other ways to present in Decks. The show runs in the laptop's page as any other,
with the presenter view; in place of a window there is a TV.

It is there when the hub has a Cast application (`ORDO_CAST_APP_ID`), the browser can cast (Chrome and Edge on a computer, Chrome
on Android), and the deck is on the hub: not in Guest Decks.

## 2. In short

**The TV draws the slides itself**, with ordo's own renderer on a plain canvas. The laptop says which slide and step it is. Videos
are files the TV's own player plays. All pictures on the TV share one limit of 96 MB.

Mirroring a tab is no way to do it: the laptop encodes again what it plays, which is what makes cast videos stutter.

## 3. What the trial said

A Chromecast Ultra (firmware 1.56, on a TV set to 30 Hz), 2026-12-29, with `apps/cast/trial`:

| Asked                                               | Answer                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                        |
| --------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Browser                                             | Chrome 90. No WebGPU, WebGL 2 or `VideoFrame`; `findLastIndex`, `structuredClone`, `letterSpacing` and `roundRect` are missing                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                |
| Page                                                | 1280x720 at 1.5: 1080p                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                        |
| Drawing a slide                                     | Words, a table, text on a photo: 30 to 70 ms, up to 240 ms the first time. A traced PowerPoint slide: 400 ms, 1.4 s the first time                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                            |
| Movement, nothing below it                          | 30 frames a second, which is all this TV shows: crossfade, push, wipe, cube, a build of six lines, 50 pieces                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                  |
| Movement over a 1080p60 video                       | Plain canvas: crossfade 18, push 23, wipe 14, cube 10, build 17 frames a second. WebGL 9 to 20, the browser's own layers 10 to 23                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                             |
| A video under a still slide                         | Smooth: 30 frames a second, no frame lost                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                     |
| A video drawn into the canvas                       | 17 frames a second: not a way                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                 |
| Full-screen pictures held                           | The last figure was 16 (133 MB), then the Chromecast **froze and had to be unplugged**. 12 (100 MB) held with a 1080p60 video playing, and again after 160 slides                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                             |
| 160 slides at 1080p, with builds, photos and videos | 0.2 s a slide from the first to the last, the slowest 1.8 s; nothing seen to pile up                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                          |
| An endless deck at 1080p                            | Yes, since photos leave no buffers behind either (§7): 1 hour 58 minutes in one run, 10,608 slides and 265 videos, none failed, and it was still going. A slide took 328 ms on average in the first ten minutes and 352 in the last eight, and script memory went from 7 to 10 MB of 148: slow, and far more slides than a service has. Before that every kind of run that drew slides ended by itself, "something went wrong", and the TV went back to its own screen: after 14 minutes with videos, 3 without, 6 without large photos, and once of two times with a photo of twelve megapixels every four slides (the other went on for 16 minutes, until it was stopped). Only videos: 23 minutes and 625 of them, until it was stopped. Likely the copies of photos in graphics memory (§7): with photos that leave none it went on for 30 minutes, 2,754 slides and 69 videos, a slide with a photo made in some 320 instead of 200 ms. It then ended in the trial's own look for room, which let go of all it had and took up to 100 MB anew. A second run of the same kind, without the look for room, ended by itself after 24 minutes (slide 2,236, 56 videos): the buffers of the WebGL canvas were still kept then |

Not known yet: an evening on end, a TV at 60 Hz, lighter videos, decks with their own fonts, other Chromecasts.

## 4. Who does what

| The laptop                                                 | The TV                                                |
| ---------------------------------------------------------- | ----------------------------------------------------- |
| Runs the show: slide, step, black, the state of a video    | Draws the slide and the step                          |
| Makes photos the size of the TV and leaves them at the hub | Fetches the slides, photos, fonts and videos it needs |
| Draws what the TV cannot (§8) and sends that as a picture  | Draws the next slide ahead                            |
| Shows in the presenter view what the TV has said           | Says what it shows, and what it could not             |

The deck's slides go to the TV by way of the hub, as a shared deck's do, without its notes. A Cast message holds 64 kB and carries only the state.

A change made to the deck while it is shown reaches the TV as a new revision; the laptop says which one to show. A slide whose own
words, photos and fonts are the same is not drawn again for it.

## 5. Drawing

The TV's page has two parts. A small shell, for any browser since 2018, opens the pass and says what is wrong if something is. It
then loads the renderer, with what Chrome 90 lacks filled in (`shim.ts`). A TV that cannot load it says so on the laptop, and nothing is shown.
`e2e/cast.spec.ts` takes everything newer than Chrome 90 out of the TV's browser (`e2e/oldtv.ts`), so that a use of it fails there.

- **Plain canvas, not WebGL.** WebGL was no faster over a video and not needed without one; the drawing of transitions and builds
  on a plain canvas exists (`FxPainter`, `planBuild`, `drawParts`); and text is drawn on a canvas in any case.
- **At 1080p.** While something moves, at 1280 wide, which is what the trial measured for transitions and builds.
- **One slide ahead.** The next slide is drawn while the present one is up. A jump to a heavy slide leaves the present one up until the other is ready.
- **Drawing gives way.** The next slide is not drawn while something moves, and is dropped halfway when another one is asked for.

**Drawn countdowns** ([design/38](38-drawn-countdowns.md)) the TV draws itself (`apps/cast/src/timer.ts`), with the outputs' painter, on a canvas
between the background and the words. The laptop says once which it is and what is left.

- **As often as the TV keeps up**: 15 times a second, else 4, else once a second at full size. Drawing on a canvas only asks the graphics chip,
  which can fall behind unseen, so after every four pictures the page waits for it, and that time counts.
- **Memory.** Some of the timers keep pictures of their own, up to 45 MB (Full bloom). While a countdown is up the next slide is therefore not made
  ahead. What the timer kept is given back at once.
- **The first slide after it** took about a second on the Ultra to come. So the laptop sends 32 x 18 dots of it along (`glimpse`, 2 kB): the TV
  fades to those colours at once (`veil.ts`), stops the countdown under them, draws the slide and fades to it. If the slide does not come within 4 s
  of a failure the countdown is there again.
- **Two of them** (First light, the stars) have a generated sky under them, which needs WebGL 2. The TV shows them on their plain dark ground.
- **Where a video plays on the slide** the countdown is not shown: only its picture without numerals is.

All 20 draw in a desktop Chrome 90. How often the Ultra draws them is not measured.

## 6. Movement

| On the slide                                    | A change of slide                                                        | A step of a build   |
| ----------------------------------------------- | ------------------------------------------------------------------------ | ------------------- |
| No video on either slide                        | As the deck says                                                         | As the deck says    |
| A video on either slide, or a moving background | At once                                                                  | It is there at once |
| A drawn countdown on either slide               | A cut, or a fade of 150 ms; from one, by way of the next slide's colours | It is there at once |

**Beside a video nothing moves.** A fade of 150 ms was tried on the Ultra and stuttered. A new video comes over its still once the player says
that a picture of it has been on the screen: having loaded is not enough on an Ultra, which was filmed showing white in its place for about 0.1 s. Whether this
cures it there is not known yet; a desktop Chrome shows no white either way.

**A video that goes on is left alone.** A TV that jumps in a video is behind again by the time it has jumped, so it did with every
slide. Now one that goes on from slide to slide is not moved, unless it was moved on the laptop, and a moving background never is. What lies
under a moving background is the same on every slide that has it, so only what is over it is drawn.

The presenter view says so where the deck asks for more. If lighter copies of videos (720p, 30 frames) prove to leave room for
movement, the hub makes them for decks shown on a TV; that is not decided.

## 7. Memory

A Chromecast that is out of memory does not lose the page: it froze, and somebody had to pull its plug. The laptop cannot help then. So
the limit is one that is never passed, not one that is tidied up after.

**One budget of 96 MB for every picture on the TV**, which each part asks before it makes one:

| Share                                  | MB  |
| -------------------------------------- | --- |
| The slide, the next slide, the screen  | 24  |
| The pieces of a build                  | 24  |
| Decoded photos                         | 24  |
| Drawn text, shadows, outlines of fonts | 16  |
| Work in progress                       | 8   |

- **First let go, then make.** Room is made before a picture is, and a picture is closed when it is done with, not when the browser gets to it.
- **No room: smaller.** The pieces of a build, then the next slide, are drawn at a lower size. The slide that is up comes last.
- **Photos come at the size of the screen.** Twelve megapixels are 48 MB for a moment, however small they are shown. The TV has no
  way to a photo's own file: the hub refuses it, and where the laptop's copy is not there (yet), the TV says so and gets another.
- **What the renderer keeps** is 10 MB of drawn text and shapes, 4 MB of shadows and effects and 2 MB of font outlines.
- **No room at all**, not even at a third of the size: the TV cannot draw the slide (§8).
- **Not counted**: the renderer's few small canvases for work inside one drawing, what the browser takes for a moment to decode a
  photo, and the font files. Only the fonts of the present and the next slide are asked for, but one that was loaded stays.
- **One video.** It is let go entirely before the next is loaded. The budget does not count it; the 100 MB of the trial were beside one.
- **An output keeps its own limits**: 256 MB of photos, 192 MB of units, 64 to 128 MB of sprites, 48 MB of outlines. The last three are
  what the renderer has by itself, and a host can set others; for outputs nothing changed.

**What the browser keeps besides.** Where the graphics chip draws, Chrome 90 keeps a copy of every decoded picture that was drawn in graphics
memory, and closing the picture does not end it. Measured in a desktop Chrome 90: the endless deck took graphics memory from some 135 to 436 MB, slides
without photos added next to nothing. So a decoded picture goes through WebGL once (`apps/cast/src/photo.ts`), which leaves one that is gone when it is
closed: the same deck then stayed at some 240 MB, with the same colours. On the Ultra the deck then went on for 30 minutes where it had ended after 3 to 14 (§3), so this is likely what ended it so early. It was not all of it: a second run, without the look for room, ended by itself after 24 minutes. Graphics memory was not wholly dealt with.
Both runs were with the photo taken from the WebGL canvas itself. In the desktop Chrome 90 that kept four more buffers the size of a photo, so the photo
now leaves over a plain canvas: the deck's pictures took 126 MB of graphics memory before and 65 to 86 after. With that the Ultra went on for 1 hour 58 minutes, and was
still going (§3). The TV did not hold 100 MB of new
pictures after those 30 minutes, though it had held 133 just started: the 96 MB may be more than there is late in a show.

The budget is a class of its own without a browser in it, so that its rules are tested as such: never over the limit, in any order of asking.

## 8. What the TV does not draw

- **Generated backgrounds** need WebGL 2. The TV shows the still, and once the laptop has made a video of it, that:
  - **Made while the show runs**, one after the other, those of the next slides first (`services/castLoops.ts`, `workers/loop.worker.ts`):
    two minutes at 640×360 and 30 pictures a second, H.264 at 0.5 Mbit/s, some 7 MB. A laptop with a graphics card took about half a
    minute for one, with nothing else to do. A cast is rare, so none is made before one, and none is kept with the library.
  - **It goes round without a seam** and begins as the still (`loop` of `createMotionEngine`): everything in it makes whole rounds. What only
    passes now and then (a falling star) is left out.
  - **The hub holds it in memory for a day**, at most 96 MB of them, for whoever left it: a rehearsal and the service make it once. A hub that
    restarts forgets them; the laptop still has those of its show.
  - **The TV takes it up as soon as it is there**, also under the slide that is up. From then on a slide on it is one with a video under it (§6):
    it changes at once, and its build has no movement.
  - **The still stays** where the venue's generated backgrounds do not move, with **Still backgrounds** on, on a phone, in a browser without H.264, beside the
    computer's own outputs, on a computer that would need more than two and a half minutes for one, and where the TV cannot play it.
- **A slide the renderer fails on**, or takes longer than 3 s for: the TV says so, and the laptop sends a picture of it, for each step
  of a build one, until the slide is changed. The 3 s are looked at between two pieces of work and do not count what the network takes.
- **Some slides it does not try**, which go the same way: with letters set apart or together in a script whose letters join or that
  runs right to left (Arabic, Hebrew, the scripts of India), with more on them than an output draws in one go, or with more than 100 photos. A slide that is so heavy
  that the deck keeps it in a file of its own the laptop draws without asking.
  Other letters set apart the TV draws: Chrome 90 has no `letterSpacing`, so `apps/cast/src/spacing.ts` places them one by one. In a
  desktop Chrome 90 the space added is that of today's Chrome, with the same kerning. It is also how imported PowerPoint text keeps "fi" two letters.
- **Emoji.** The Ultra showed 🥳 as a box. The TV asks the hub for a font of the emoji on the slide (`apps/hub/src/fonts/emoji.ts`), a kilobyte or
  two for each, cut from Twemoji: its colours are in a form that Chrome 90 draws. It holds those of the slides so far, up to 300 characters. They look
  different from the laptop's, whose emoji are its system's. A sign that is text by itself (✝, ©) stays with the deck's fonts, and an emoji newer than Unicode 15 shows as nothing or a box.
  Where one of the deck's fonts has a sign itself, Chrome 90 takes that also for the emoji: with Inter ❤️ is a heart in the colour of the words.
- **What a video on a slide has besides its place**: crop, mask and mirroring. One thing plays at a time: the slide's own video, else its sound, else the moving background.

## 9. The pass

The TV has no sign-in. `POST /presentations/:id/cast` asks for a pass for one deck, from whoever may see it. It has two halves:

- **The key** stays with the laptop, which leaves pictures (`PUT /casting/:id/pictures/:name`) and videos of generated
  backgrounds (`/casting/:id/loops/:name`: GET asks whether this person left it before, PUT leaves it), and ends the pass (`DELETE /casting/:id`).
- **The secret** goes to the TV over the Cast connection. `POST /cast/:id/open` takes it once and answers with a cookie that
  scripts cannot read, for that pass's addresses only. With it the TV reads this deck's slides without notes, its fonts, the
  pictures left for it, and the videos and sounds it plays; no other file, and no original.

What the TV reads: `GET /cast/:id/slides/:slide?rev=`, `/fonts?rev=`, `/emoji?of=`, `/pictures/:name`, `/loops/:name` and `/files/:hash`. The laptop names the version
of the deck its show has when it asks for the pass; the TV reads that one and newer ones, no older. The slides are cleaned by the
code that cleans a shared deck.

A pass ends with the show, with the hub, after 12 hours in which the laptop did nothing with it, or with whoever began the show
(a new edit PIN, or their sign-out everywhere: design/34 §6). A TV that says the hub does not know its
pass makes the laptop ask for a new one and send its pictures again: this is how a show gets over a restart of the hub.

**This gives the TV more than the first version did**: the words of all slides of the deck, where it had pictures of those shown.

## 10. Ends and losses

- **End show** ends the Cast session and the pass. The TV goes back to its own screen. Another show can begin at once: it waits up to 4 s for the TV to be done with the last.
- **The TV goes** (unplugged, or someone else casts): the show goes on in the presenter view, which says so and offers **Connect to a TV**.
- **The TV says nothing for 15 s**: the presenter view says that it may have frozen and has to be unplugged. It then takes up the show at the same slide. The TV says every 5 s that it is there; one just chosen has
  45 s to load its page.
- **The page is loaded again**: the show goes on, and Google's library finds the TV of this tab.
- **A video comes to its end**: the TV says so, and what the slide says happens (hold, go on, black).
- **A slide left up**: the picture moves a few pixels every three minutes, as Google's terms ask against burning in.

## 11. What was built, and what is left

A first version had the laptop draw every slide and send two pictures of it. Of that stay the menu entry, the connection, the pass
and its addresses, the player, and what plays when.

1. **Done.** The budget (`apps/cast/src/budget.ts`), and limits a host sets, with their tests.
2. **Done.** Slides, fonts and photos drawn on the TV (`draw.ts`, `fonts.ts`).
3. **Done.** The next slide ahead (`show.ts`); the pictures the laptop sends for what the TV cannot draw (`services/castShow.ts`).
4. **Done.** Transitions and builds (`stage.ts`).
5. **Open.** A real deck on the Ultra, for as long as a service (§12), before the entry is there for anyone.

## 12. Open

1. **Older Chromecasts.** The first and second generation have older, weaker hardware and are not tried. Until one is, this is for the Ultra and what is newer.
2. **How a deck's own fonts weigh** on 0.5 GB, and how long they take to load. They are not in the budget (§7).
3. **Lighter videos** (§6).
4. **Booth** has no TV; it has outputs.
5. **Videos of generated backgrounds** (§8) on the Ultra: how they look on a large screen, whether it stops where they go round, and how much a laptop
   has left for the show while it makes them. Their picture was chosen from samples on a laptop.
6. **A real deck from Decks on the Ultra**, for as long as a service and with long waits on one slide. The endless deck ran for two hours (§3), but it never waits, and it does not go by way of Decks. Whether 96 MB is still there late in a show is not known either. Until a real deck went well, a TV is not for a service.
