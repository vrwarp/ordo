# ADR 0023: Generated backgrounds, first version (0.18.0)

Status: accepted. Date: 2026-12-24, amended 2026-12-25 (the light) and 2026-12-26 (the finder, at the end). Accepts the first step of
[design/32](../design/32-motion-background-generator.md) and departs from it where this record says so. Adds one
exception to [design/14](../design/14-output-renderer.md) "nothing is scaled on the GPU".

## Context

- Design/31 proposed abstract backgrounds that the screens draw themselves in place of a video loop. A prototype
  (design/32 §12.1, §12.2) settled the look and the speed on the owner's phone, and the owner asked for the first
  version: choose one of the 74 scenes in the background picker, see it move on the screens, one switch that makes
  every one a still, off by default.
- The proposal put the drawing into the render worker as WebGPU passes, and the recipe into a fourth media kind with
  no file. Both reach into the parts a service depends on: every reader of `Media.original` (the hub's pipeline, the
  service cache's manifest, thumbnails, importers, older builds), and the one worker that must never miss a frame.
- What was not known when this was decided: the speed on the venue's presentation PC, and the look on a projector.

## Decision

1. **A generated background is a picture with its recipe attached**, not a media kind of its own. The operator's
   browser draws the first moment at 1920 x 1080 and uploads it as a PNG; the recipe (`Media.generated`,
   `GeneratedSpec`) goes with that same upload. Everything that knows pictures (cache, manifest, thumbnails,
   pictures of slides, phones, exports, 0.16.1 and older) treats it as one and shows the still. A recipe that does
   not read is refused at upload and dropped from a stored item; the picture stays.
2. **The recipe is whole.** It holds every option by name, not a pointer into the app's list, so a song keeps its
   background when a later version changes the list. The scene's name is kept to find the item again: choosing the
   same scene twice gives the same item.
3. **The movement is drawn in a worker of its own** (`motion.worker.ts`), with WebGL 2, and handed to the render
   worker as `VideoFrame`s through the path a video's frames take. The render worker's own work per frame is that of
   one more video. The worker is outside the supervised set: when it dies the still is under it, it is started again
   three times, and the service never waits for it. A pipeline per scene is compiled there, never in the render
   worker.
4. **The still is always there first.** An output draws the still as the background's base and lays the moving
   picture over it only while frames of that very background arrive. A picture depends on the recipe and the time
   alone and the first moving frame is the still, so there is no jump, nothing to wait for at GO, and stopping is
   always possible.
5. **Three checks decide whether an output moves.** (a) WebGPU: a machine without it draws on the CPU, and stays a
   still. (b) One plain-coloured test frame must come back from the compositor in the right colour before any other
   is taken: a graphics driver that cannot import such a frame fails the whole draw, the words included. (c) A guard
   on the drawing time stops a background that takes over 14 ms of GPU time, or 40 ms until done, over two windows
   of 90 pictures, and keeps its still.
6. **Drawn small, shown large.** The layers are drawn at a third of the size in each direction and the last pass at
   full size, about 30 times a second. This is the exception to design/14's one-to-one rule: it scales the
   generator's own soft layers, never text or a picture.
7. **A venue's own mixes are recipes like the scenes.** The mixer (design/32 §0) starts from a scene, a mix or
   nothing and writes the same `GeneratedSpec`. It never changes an item of the library: a changed recipe is a new
   item, because a song elsewhere may use the old one, and its still would no longer be its first moment. An option
   is stored by its name, so a name of the catalogue is kept for good once a version with it is released.
8. **Two switches in Settings, General** (`settings.motion`): `enabled`, off by default, and `moving`, the still
   switch. Both act on the click, also during a service. With `enabled` off, the outputs behave as before this
   version, and a background made earlier shows its still.

## Consequences

- Nothing in the hub's media pipeline, the service cache or the importers had to learn a new kind, and there is no
  migration. The price is a file of about 3 MB per scene used, and that the still must be drawn by a browser with
  WebGL 2: the hub cannot make one.
- Two outputs at the same moment draw the same picture, and an output opened again in the middle of a song rejoins
  where the others are: the time counts from the moment the background went live, on the hub's clock.
- Three slots, of the seven frames the compositor holds, are kept for generated backgrounds. A fourth at the same
  time would show its still.
- The operator's previews and the picker show stills; the mixer alone moves, in a worker of the page. The Audience screens' diagnostics say what moves, how fast,
  and why something does not.
- Not every mix a person can make is good, or light on the graphics card. The guard of point 5 holds for a mix as for
  a scene, and the preview shows sample words over it.
- Not in this version, and still as design/32 proposes: following the song and the service (§5.7), a brightness floor
  for dark text.
- Measured after the decision, on the presentation PC (NVIDIA T600): at most 5.1 ms a scene (design/32 §0). To be
  checked by the owner before it is used in a service: ordo itself with both projectors on, and the look on them.

## Amendment 2026-12-25: light that shines, as version 2 of the recipe

The owner found the light the weakest part: a ceiling on the whole picture made every sun a grey disc.

9. **Only the place of the words is kept dark enough for white text; elsewhere light may be bright.** The recipe names
   that place (`words`), as the background does not know the slide. A slide whose words stand elsewhere needs the choice
   changed in the mixer: the program does not notice it by itself.
10. **The new light is version 2 of the recipe, and version 1 is kept as it was.** The still in the library is the
    picture's first moment (point 4); drawn differently, every background in use would jump when it starts to move. So both
    ways are in the shaders, a song keeps its look until somebody uses its background again from the mixer, and a released
    version never changes its look.

- The price is a longer shader file, up to 15 programs for one picture, and about a tenth more drawing time
  (measured on a processor only).
- An older build does not know version 2: it shows the still and does not move it.

## Amendment 2026-12-26: the finder, and a small model in the browser

The mixer asks for a choice in eleven lists. For somebody who only knows a good one when they see it, the picker got a
finder (design/32 §0 "Finding one"): five pictures for the song, _Like_ or _Skip_, and a search in words.

11. **It chooses a named idea first, and then one of its versions by lot.** Learning from answers which of a thousand
    options somebody likes was built first and dropped: it took many answers to feel, and the first five did not suit the
    song.
12. **What words mean is told by an embedding model that runs in the operator's browser, `@ternlight/base`.** It is the
    first such model in ordo. The alternatives were lists of words alone, which find only what is written the same way,
    and a service on the internet, which would send the song away and fail offline. The words alone still work where it
    does not run.
13. **The model is fetched at first use, not with the app.** It is 10 MB, 7 MB where a proxy compresses, and most venues have generated
    backgrounds off. The service worker keeps it from then on, until the next version of
    ordo. A venue that opens the finder for the first time while offline gets the choice by words.
14. **A search and the liked ones are kept in that browser only.** They do not steer a new search. What is used is in the
    library anyway.

- The package is young and has one maintainer. Its version is pinned exactly; if it is given up, the version we have goes
  on working.
- An older build does not know `place` or the light `underwings`: it would draw such a picture in the middle or show its
  still. The version of the app changes with it, so open pages reload.
