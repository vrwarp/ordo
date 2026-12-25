# ADR 0023: Generated backgrounds, first version (0.18.0)

Status: accepted. Date: 2026-12-24, amended 2026-12-25 (the finder, at the end). Accepts the first step of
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

## Amendment 2026-12-25: the finder learns in the browser

The mixer asks for a choice in eleven lists. For somebody who only knows a good one when they see it, the picker got a
finder (design/32 §0 "Finding one"): five pictures at a time, "More like this" or "Less like this" to each.

9. **What was liked is learned in the operator's browser, by simple statistics, and nothing is sent.** A ridge regression
   over the answers of this search changes the odds of _Surprise me_ (`lib/explore.ts`, a pure function of a few
   milliseconds). No AI service, no account, nothing on the hub: it works offline, and the same answers and seed give the
   same pictures. The hub, the protocol and the screens do not change; what is used is a picture with its recipe, as in
   points 1 and 2.
10. **A search and the liked ones are kept in that browser, and a search learns from its own answers only.** It goes on
    after a reload, until a picture is used or the user starts over; the 200 newest liked ones stay for later. They do not
    steer a new search, and a venue has no common taste: the next song asks for something else. To keep searches on the hub
    would need a place for them there, in the protocol and in the backup; what is used is in the library anyway.

- The finder draws in a worker of the page, like the mixer, but in small steps, because the same computer often draws the
  screens. That this leaves a live screen alone was not measured on the presentation PC.
- That it learns was measured with simulated people only (design/32 §0). Whether a volunteer feels it has to be seen.

## Amendment 2026-12-25: light that shines, as version 2 of the recipe

The owner found the light the weakest part: a ceiling on the whole picture made every sun a grey disc.

11. **Only the place of the words is kept dark enough for white text; elsewhere light may be bright.** The recipe names
    that place (`words`), as the background does not know the slide. A slide whose words stand elsewhere needs the choice
    changed in the mixer: the program does not notice it by itself.
12. **The new light is version 2 of the recipe, and version 1 is kept as it was.** The still in the library is the
    picture's first moment (point 4); drawn differently, every background in use would jump when it starts to move. So both
    ways are in the shaders, a song keeps its look until somebody uses its background again from the mixer, and a released
    version never changes its look.

- The price is a longer shader file, up to 15 programs for one picture, and about a tenth more drawing time
  (measured on a processor only).
- An older build does not know version 2: it shows the still and does not move it.
