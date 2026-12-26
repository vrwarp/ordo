# Design 32: Motion background generator

Status: **the first version is built (0.18.0), off by default;** the rest is a proposal. §0 says what
exists and where it departs from the text below, which is kept as it was proposed.
[ADR 0023](../adr/0023-generated-backgrounds.md) records the decisions.

Packages and apps the proposal would touch:

- `packages/domain`: a generated background as a kind of media, and its spec schema.
- `packages/renderer`: the generator passes, their pipelines, the spec clamps, the Canvas 2D still.
- `apps/output`: the render worker runs the passes; the link worker plans a generated background
  like any other.
- `apps/operator`: a picker with curated presets, a small set of knobs, stills for thumbnails.
- `tools` and `packages/renderer/bench`: goldens at fixed times, a GPU cost bench for venue machines.

## 0. The first version, as built

**What it does.** With _Use generated backgrounds_ on (Settings → General, `settings.motion.enabled`), the
background picker has a tab _Generated_ with the 74 scenes of §12.2, by family, with a search over
name and description. (The verses of §4.2 are not shown: the owner found them clutter.) A scene opens in **the
mixer**, moving, where it can be used as it is or changed first; a mix can also be made from nothing, or by chance.
What is used works like any background, for a song, a slide or a playlist item. It moves on the Audience screens. _Move them on the screens_ (`settings.motion.moving`) makes every
one of them a still, at once.

**The item.** An ordinary picture (`kind: 'image'`) whose `original` is the recipe's first moment, 1920 x 1080
PNG, drawn by the operator's browser (`apps/operator/src/workers/generated.worker.ts`), with the recipe in
`Media.generated` (`GeneratedSpec`, packages/domain). The upload carries the recipe as the field `generated`.
The same recipe chosen again uses the same item. A changed recipe is a new item without `preset`; the one it was
made from, and every song that has it, stays as it was.

**The mixer.** `apps/operator`: the page (`views/editor/GeneratedMixer.tsx`), its rules (`lib/mixer.ts`, pure) and the
moving picture (`views/editor/MotionPreview.tsx`, the same worker as the still, 960 x 540). It opens from the
_Generated_ tab (a scene, one of the venue's own mixes, or _Make your own_) and from _Adjust_ beside a chosen generated
background.

| Part               | Choices | Its own controls                                                                                                                           |
| ------------------ | ------- | ------------------------------------------------------------------------------------------------------------------------------------------ |
| Colours            | 60      | Three colours of one's own, optional split-tone accent colour, Dark (white words) or Light parchment (dark words) surface tone             |
| Ground             | 20      |                                                                                                                                            |
| Light              | 111     | Where the light stands, strength                                                                                                           |
| Shadow             | 202     | How it blends (26 ways, in five families), strength, scale; what is solid: back and forth, or on and on to the left or right               |
| Pattern            | 107     | How it blends, strength, scale                                                                                                             |
| Particles          | 57      | How it blends, strength, independent particle density                                                                                      |
| Symbol             | 76      | 19 figures, four of each. How it appears (15 styles incl. mist & sunlit etching), strength, size and place; on the plain, its shadow       |
| Grace note         | 100     | _Show it now_                                                                                                                              |
| Mirror             | 20      |                                                                                                                                            |
| Finish             | 16      | Strength (blend finish softly over motion); includes soft vellum                                                                           |
| Movement and place |         | Independent speed (still to upbeat), particle density, Swell (follow song sections + preview strip), lyric pocket & strength, centre, seed |

The names are `packages/renderer/src/motion/catalog.ts`; `catalog.test.ts` holds them to the shaders. Options keep
each other sensible: the plain's sun brings its ground, on which a symbol stands with a shadow; without it the symbol
floats. _Surprise me_ takes any light and colours and some of the other parts, never all of them, and only blends
that behave with any picture. Leaving with a change asks first; every step can be undone.

**Finding one** (0.25.0). For somebody who does not know what to look for, the _Generated_ tab has _Help me find one_: a
large moving picture under the first lines of the song, the five pictures of the set beside it, and two answers, _Skip_
and _Like_. _Like_ means more in this direction; _Skip_ counts against nothing. After the fifth answer the next five
come. _More like this_ brings five versions of the picture shown large, _Show five others_ five other ideas, the words at
the top ten subjects, and a search box takes any description. The name of the picture stands under it with the reason it
is there. A double click counts as one, _Back_ takes back the last steps, the liked ones stay in a row at the bottom, and
_See all_ shows them large enough to compare. A search goes on where it was left, also after the page was loaded again,
until a picture is used or _Start over_ is pressed. A song always gets its own.

**Ideas and versions.** A picture is chosen in two steps: one of 167 _ideas_ ("Lighthouse", "Cross at break of day",
`lib/ideas.ts`), each a subject, up to four feelings and what it is made of; then one of its _versions_ by lot (colours
that suit the feeling, light, place of the sun, particles). Choosing among recipes instead gave the same few options again
and again, and pictures without a name. An idea may say where its shadow and shape stand and how large (`place` of the
recipe). The rules:

| Step           | What counts                                                                                                                                                 |
| -------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Words          | The song's subjects and feelings by lists of words (`themeWords.ts`, `readSong`), and pictures it names: "river" brings a river into the first five         |
| Meaning        | How near each verse is to the description of each idea (`ideaAbout.ts`), averaged over the verses, less what is usual for that idea; added to the words     |
| Variety        | Five different ideas, at most three of one subject, not twice the same look, and not what the song before had on the screen at last                         |
| After a "Like" | Two of the next five are other versions of what was liked; the others lean to its subject and look                                                          |
| The search box | Nearness to the name, the whole description and its best phrase, and words that are the same. When nothing is near the finder says so and shows the nearest |

**The model** is `@ternlight/base` (MIT), an embedding model of 10 MB (7 MB behind a proxy that compresses; the hub does not) that runs in a worker of the page
(`workers/meaning.worker.ts`). No word leaves the computer. It reads English only, like the lists. It is not in the
service worker's sets: it is fetched when the finder is first opened and kept from then on. Where it does not run, or
takes longer than 8 seconds, the finder goes by the words alone. `lib/ideaVectors.bin` holds the descriptions as the
model reads them and must be made again when an idea or its description changes (`tools/idea-vectors.ts`; a test says
so).

Judged without knowing which way had chosen what, by AI helpers, not yet by volunteers; five pictures a song:

| 179 songs of two songbooks          | Words only | Words and model | By chance |
| ----------------------------------- | ---------- | --------------- | --------- |
| Clearly suit it, of five            | 1.3        | 1.8             | 0.5       |
| Songs without one that clearly does | 43         | 25              | 145       |

97 songs got better, 43 worse. What is usual for an idea was then measured on these songs too, which made the choice less
repetitive; that version was not judged again on them. Of 80 searches in people's own words, 89% had a clearly good
picture in the first five with the model and 57% without it.

What is stored: on the hub nothing, until a picture is used; then it goes the way of every generated background. In the
browser (`localStorage`) are the last 60 steps of the search (`ordo.finder.search`) and the 200 newest liked recipes, the
first 24 with their small stills (`ordo.finder.liked`). If anything in them is broken or not known to this version, it
reads as if it were not there. What was liked in earlier searches is shown but does not steer a new one.

The drawing: one worker with one engine draws the large picture and the small stills, so a picture whose still is there
is shown large at once. Compiling shaders is what could make a live screen on the same computer late, so the engine
takes small steps (`step` in `engine.ts`): at most four programs at the graphics driver for the picture that is waited
for, one at a time for the stills, and a short pause after each step. When the graphics
card goes down, the finder stops until it is opened again, and the picture it went down with is replaced by another: if
that happens twice in a short time, Chromium leaves every window without WebGL, the screens included. The picture stops
moving when nothing was pressed for two minutes.

Not measured: the presentation PC, and whether the finder leaves a live screen on the same computer alone. Try that once
before it is relied on in a service.

**The drawing.** `packages/renderer/src/motion`: the scenes (`scenes.ts`), the options of each layer (`fields`,
`lights`, `shades`, `shapes`, `dusts`, `blends`, `finishes`, with the larger lists of §12.2 in `library/`), song-section
Swell (`swell.ts`), the shader of a scene put together from its options (`program.ts`) and the
WebGL 2 engine (`engine.ts`), which knows a scene, a time and an optional Swell level. The operator's still, the screens'
movement and the tests all use this engine. Quality is the prototype's Medium: layers at a third of the size, the last
pass full. The haze layers use the cheaper of the prototype's two forms.

**The light** (recipes of version 2, from 0.21.1 on). In 0.18.0 the whole picture was pressed under a luminance of 0.18
(§7.1), with a darker box behind the words (§7.2): a sun was a grey disc, colours went dull, and a dark oval stood in the
middle. Now only the place of the words is held down, and light may be bright everywhere else:

| Step                  | What it does (`engine.ts`, `program.ts`)                                                                                                                                            |
| --------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| The light alone       | Drawn on black, a small copy made of it, and one pixel of numbers from that: how strong its strongest parts are, and how much of it is behind the words                             |
| Onto the picture      | Brought to the same strength whatever light, colours and place were chosen; its strongest parts get a bright core and a soft falloff (`core` in `lights.ts` says how much, or none) |
| The layers after it   | As before; a solid shape stops the light, cloud, smoke, rain and cloth let some of it through (`air` in `shades.ts`)                                                                |
| The glow              | A soft copy of what is bright, at a quarter of the layers' size, laid over all but the dark figures                                                                                 |
| The last pass (`lit`) | Very bright light turns paler instead of flat or grey. Where the words stand it is held down with a wide, soft edge                                                                 |

Where the words stand is a part of the recipe (`words`: top, bottom or none, the middle when left out), chosen in the
mixer. The background still knows nothing of the slide (§7.2).

Light also keeps steady: in 0.18.0 all points of a noise changed at the same moments, so that the glints on water grew
bright together every few seconds. In version 2 each point changes at a moment of its own, and a light whose bright parts
would still change fast has a slower pace (`pace` in `lights.ts`).

**A recipe of version 1 looks as it did in 0.18.0**, to the pixel: a song's stored still is its first moment, and the
screen starts from it. Opened in the mixer and used again it becomes one of the newest version, a new item. For the same
reason no version may change its look once it was released: `golden/look1.webp` and `golden/look2.webp` hold them to it.
(`uLook` and `LIVELY` in the shaders say which, constants in each program.)

**The movement of light and shadow** (recipes of version 3, from 0.27.0 on). Before, nearly all that moved was the
pattern and the particles. Now the haze drifts through the light, except on water, which glitters by itself, and a shadow
moves as what it is (`sways.ts`):

| Shadow                       | Moves                                                                                                    |
| ---------------------------- | -------------------------------------------------------------------------------------------------------- |
| Rooted: wheat, trees         | Bends from the ground up                                                                                 |
| Hanging: branches, vines     | Bends from the top down                                                                                  |
| Cloth, water, birds          | Billows, wavers, glides                                                                                  |
| Solid: buildings, landscapes | Never bends: the view pans along it, and soft cloud passes over the light that falls through it or on it |
| What frames the picture      | Stays; cloud passes                                                                                      |

A view pans back and forth, or (`pan` in the recipe) on and on to the left or to the right. One thing, a church or a
window, leaves on one side and comes back on the other; a wall or hills go on, and repeat after 40 heights of the
picture. What is drawn in perspective or round a middle (stairs, a dome) would be stretched out of shape and only goes
back and forth. Twelve shadows with edges as hard as a dot of the picture flickered as they moved: there each dot is the
mean of four places in it (`FINE`), which takes up to twice as long to draw, in all no longer than the slowest others.
That was measured on a processor, not on a graphics card.

Measured in software WebGL, at the still and later moments, over the 74 scenes, every light, finish and mirror, and 40 mixes
made by chance: white words of two lines have a contrast of at least 4.5 to 1 at every pixel under them, four lines that
fill the lyric box at least 3 to 1 (what WCAG asks of large text). Nothing flashes, at full energy either. A picture takes about 1.1 times as long as in
version 1; that is the time on a processor, the graphics cards were not measured.

**On a screen.**

| Part                                                   | Does                                                                                                                                                                                                      |
| ------------------------------------------------------ | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Link worker (`link-core.ts`, `motion-slots.ts`)        | Finds the generated backgrounds on air, armed or fading out, gives each one of three slots and a generation, maps live cue section labels to Swell levels when `swell` is on, and tells the host          |
| Asset worker (`asset.worker.ts`)                       | Decodes the still like any picture and answers a scene: the still, and over it a full-frame place for the slot's frames                                                                                   |
| Host (`motion-host.ts`)                                | Starts the motion worker with the first background that needs it, connects it to the render worker, starts it again after 2, 4 and 6 s when it dies, then gives up until the switch is turned off and on  |
| Motion worker (`motion.worker.ts`, `motion-player.ts`) | Draws about 30 pictures a second per background on air, eases Swell levels (4 s up, 8 s down), one slot a turn, at most two waiting to be shown; holds the first picture of an armed one; stops slow ones |
| Render worker (`render.worker.ts`)                     | Takes no frame until a test frame has come back in the right colour; then draws a slot's frame while its generation matches, as it does a video's                                                         |

**Time.** `MOTION_START` plus the time since the background went live, on the hub's clock. The still is the picture
at `MOTION_START`, so a screen that starts to move starts from the still under it, and all screens agree.

**Seen in the diagnostics.** The row `generated`: how many move or wait, pictures a second, the time each takes, or
why none does. `?motion=force` (test mode) lets them move without a graphics card and on the Canvas 2D compositor.

**Different from the proposal.** A picture with a recipe instead of a media kind (§6.1); WebGL 2 in its own worker
instead of passes in the render worker (§8.1 to §8.3, §8.6); a real still instead of a gradient on Canvas 2D (§8.4);
no quality setting (§9); stills in the picker and the previews (§10.3).

**Measured** (2026-12-24, the prototype in a browser at 1920 x 1080 on the presentation PC, NVIDIA T600, Direct3D 11): at
Medium the 74 scenes took 0.9 to 5.1 ms of GPU time a picture, and a crossfade of the two slowest 2.4 ms, against the
guard's 14 ms. All kept the display's rate but one (Snow, 12 late pictures at a normal 4.5 ms).

**Not built.** One sun, Making room, Panorama and Selah (§5.7). **Not measured:** ordo itself with both projectors on,
a mix heavier than the scenes, and the look on a projector.

**Tests.** `scenes.browser.test.ts` draws all 74 in a browser plus checks the artist controls (parchment light mode
floor, split-tone accent, per-layer strength, scale, word pocket and Swell): each one draws, lets white words be read,
is the same picture for the same moment, moves, and is what its thumbnail shows (`pnpm --filter @ordo/renderer thumbs:generated`
draws the thumbnails again after a change). `options.browser.test.ts` draws every option of the mixer.
`look.browser.test.ts` holds the light to its promises: the contrast of white words over 40 mixes made by chance, at
the place their recipe names, a steady path of the moon, and versions 1 and 2 as they were (`golden/look1.webp`, `golden/look2.webp`, never to be
drawn anew). `swell.test.ts`, `motion-player`, `motion-slots`, `motion-host` and `link-core.motion` cover the rules
above with fakes, `mixer.test.ts` the mixer's, `finder.test.ts` and `ideas.test.ts` the finder's;
`step.browser.test.ts` checks that a picture drawn in small steps is the same picture. `e2e/generated-backgrounds.spec.ts` goes from the picker to a moving
screen and back to a still, on both compositors, adjusts a scene, makes a mix
and finds one.

## 1. Summary

Motion backgrounds behind worship lyrics are almost all abstract: slow gradients, drifting
particles, light rays, simple geometry, flowing waves, and sometimes a symbol such as a cross.
Every one of those can be drawn by a few small shaders, so ordo can generate them on the output's
GPU instead of playing a video file.

The generator is a fixed stack of layers. A background is a small piece of data: which layers are
on, a palette, an energy level and a seed. Each layer animates on its own period, and the periods
share no common multiple, so the composition does not visibly repeat during a service.

The picture at any moment depends only on that data, the hub clock and, if the preset asks for
it, where the service is. Nothing is simulated from one frame to the next. That single rule is
what makes it fit ordo: every output draws the same picture, a relaunched output rejoins mid-song
without a jump, and a test can render any instant.

Replacing video loops is the modest half of the idea. The better half is that a generated
background sits inside the system that knows the service. It can open up when the chorus arrives,
let the light cross the sky between the first song and the last, and carry one picture across two
projectors (§5.7). No purchased loop can do any of that, because a loop does not know what is
being sung.

## 2. Why generate instead of play

| Concern               | Video loop today                                   | Generated                                              |
| --------------------- | -------------------------------------------------- | ------------------------------------------------------ |
| Repetition            | Repeats every 10 to 60 s; the restart can show     | No restart, no visible repeat                          |
| Lyric legibility      | Depends on the clip being dark in the right place  | A brightness ceiling the generator enforces (§7)       |
| Song changes          | Crossfade between two unrelated clips              | Crossfade now; later, the colours and motion can morph |
| Service cache         | A delivery file per clip, cached in OPFS           | No file; a few hundred bytes in the library            |
| Main thread           | A `<video>` element and frame transfers (ADR 0005) | None; all in the render worker                         |
| Resolution            | Fixed by the file                                  | Drawn for the output's size                            |
| Hub down, WAN down    | Needs the file to be cached already                | Nothing to fetch                                       |
| Matching the song     | Pick another clip                                  | Turn energy or palette                                 |
| Photographic content  | Yes                                                | No, by design (§3)                                     |
| GPU cost              | Close to nothing                                   | Real, and unmeasured on the venue PC (§9)              |
| Looks good by default | Made by a motion designer                          | Only as good as the presets we curate (§10)            |

The last two rows are the risks. The rest are gains.

## 3. Goals and non-goals

Goals:

1. Cover the six abstract families and the symbol family with one layer stack (§4).
2. A volunteer picks a preset and at most adjusts four knobs. Nobody tunes a shader.
3. No visible loop over a two-hour service.
4. Lyrics stay readable over every preset, at every knob setting, without the operator checking.
5. No missed frames on the venue PC at 1080p60 (prd/08), with a still as the fallback when the
   GPU cannot afford it.
6. The same picture on every audience output at the same hub time (or, where a venue chooses
   Panorama, adjoining parts of one picture: §5.7).

Non-goals:

- Real footage or scenery, with or without an overlay. Video backgrounds stay as they are for
  anyone who wants them; the generator does not replace the video path.
- Effects that need the previous frame: particle trails, smoke or fluid simulation, feedback
  blur. They break the "picture depends only on data and time" rule. Trails are approximated by
  stretching a particle along its direction of travel.
- User-written shaders or a node editor. The shaders are fixed and shipped; only data varies.
- Reacting to live audio. It is possible later (the audio engine runs in the output window,
  design/18) but it is a different feature with its own sync questions.
- Generated content on the stage, lower-third or stream looks. Those looks hide the background
  layer already (prd/04), and that does not change.

## 4. The layer stack

Eight layer types, always composited in this order. A background turns each one on or off. Order
matters: a layer that darkens or reveals acts only on what is beneath it (§4.5).

| #   | Layer     | Family it covers          | How it is drawn                                                    | Combines by      |
| --- | --------- | ------------------------- | ------------------------------------------------------------------ | ---------------- |
| 1   | Field     | Gradients, colour haze    | Low-frequency noise, warped by a second noise, mapped to palette   | Replace          |
| 2   | Flow      | Fluid waves, ribbons      | Soft bands displaced by summed sines and noise                     | Screen, multiply |
| 3   | Light     | Rays, leaks, flares       | Radial or directional streaks from a point, noise along the angle  | Add, reveal      |
| 4   | Shade     | Shadow over all of them   | A slow shadow pattern: cloud, folds, wings or a window lattice     | Multiply, burn   |
| 5   | Geometry  | Circles, grids, triangles | Distance functions: concentric rings, a grid, a tiling; soft edges | Add, multiply    |
| 6   | Particles | Particles, bokeh          | One soft disc per grid cell, position hashed from the cell (§5.2)  | Add, reveal      |
| 7   | Symbol    | Cross and other imagery   | A distance field of the symbol: soft fill, glow, light from behind | Add, multiply    |
| 8   | Finish    | All                       | Brightness ceiling, text zone, vignette, grain (§7)                | Final            |

Per-layer settings are few and bounded:

- **Field:** scale, warp amount, drift direction, how many palette stops it uses.
- **Flow:** band count, width, amplitude, direction.
- **Light:** origin (a point, may be off-screen), spread, ray count, softness.
- **Shade:** pattern (cloud, folds, wings, lattice), scale, depth, drift direction.
- **Geometry:** pattern (rings, grid, triangles), scale, line weight, rotation rate,
  relief (§4.7).
- **Particles:** density, size range, depth blur, drift direction, stretch.
- **Symbol:** which symbol, position, size, glow radius, how it casts a shadow (§4.7). Built-in symbols first: a Latin cross and
  a circle. An uploaded mask comes later (§12, phase G3).
- **Finish:** not optional. Every generated background ends with it.

Each layer also has an opacity and one palette slot it tints from, so layers always agree on
colour. Field is always on; a background with every other layer off is the plain gradient family.

Presets are named combinations of these layers. The rest of this section is about making them worth
choosing.

### 4.1 Art direction

What separates a background from a screensaver is restraint applied consistently. Every shipped
preset follows six rules, and the shaders are built to make them the easy path:

1. **One light.** A picture has a single light source, and every layer knows where it is. The
   field glows toward it, particles brighten as they drift near it, a symbol is lit from its side,
   and every shadow falls away from it (§4.7).
   This costs one shared uniform, and it is what makes separate layers look like one place.
2. **Darkness is the material.** At least two thirds of the picture stays near the darkest palette
   colour. Light is spent, not spread.
3. **Off centre.** The light, the rings and the symbol sit away from the middle, and often outside
   the frame. The middle belongs to the words.
4. **Depth.** Far things are small, dim and slow. Near things are large, blurred and few.
5. **Nothing hurries.** At low energy nothing crosses the screen in under 20 seconds.
6. **Colour travels through colour.** Palettes blend in a perceptual colour space (OKLab), so blue
   to gold does not pass through grey.

### 4.2 The first collection

Most catalogue loops are named for what they look like. These are named for an image from
scripture and designed from it, so choosing one is a decision about the song and not only its
colour.

| Preset            | From             | What is on the screen                                                                          | Layers                         | Energy   |
| ----------------- | ---------------- | ---------------------------------------------------------------------------------------------- | ------------------------------ | -------- |
| First Light       | Genesis 1:3      | Near black, and one low edge of light whose source is never seen                               | Field, Light                   | Very low |
| Count the Stars   | Genesis 15:5     | Stars at four depths. More come out as the song grows, until there are too many to count       | Field, Particles               | Low      |
| Pillar            | Exodus 13:21     | One tall soft column, off centre: cloud in the pale palettes, fire in the warm ones            | Field, Light, Particles        | Medium   |
| Still Small Voice | 1 Kings 19:12    | Almost nothing: one tone, fine grain, a single mote of dust                                    | Field, Particles               | Very low |
| Still Waters      | Psalm 23:2       | Rings open from a point off screen and pass through one another                                | Field, Geometry (rings)        | Low      |
| Potter's Wheel    | Jeremiah 18:3-4  | Turning rings of clay, slightly out of true                                                    | Field, Geometry (rings)        | Medium   |
| Refiner's Fire    | Malachi 3:2-3    | Dark metal with bright seams moving under the surface, and a few embers                        | Field, Flow, Shade, Particles  | High     |
| Mustard Seed      | Matthew 13:31-32 | Points set at the golden angle, the way a seed head grows, slowly opening outward              | Field, Geometry (spiral)       | Low      |
| The Veil          | Matthew 27:51    | Heavy folds of cloth with light behind them. At the song's peak a seam opens from the top down | Field, Light, Shade (folds)    | Medium   |
| Wind              | John 3:8         | Dust hanging in the air. A gust crosses, and only what it moves shows that it was there        | Field, Particles               | Low      |
| Tongues of Fire   | Acts 2:3         | Many small separate flames, no two moving together                                             | Field, Particles               | High     |
| Rose Window       | Cathedral glass  | Panes of colour that stay still while the light behind them moves                              | Field, Light, Geometry (glass) | Low      |
| Sea of Glass      | Revelation 15:2  | A still horizon, with fire above it and the same fire, dimmer and softer, below                | Field, Light, Particles        | Low      |
| Shadow of Wings   | Psalm 63:7       | Two great soft shadows reach in from the sides, slowly breathing. The words sit in their shade | Field, Light, Shade (wings)    | Low      |
| The Hill          | Luke 23:33       | A low bright horizon, a small cross against it, and its long shadow reaching toward the room   | Field, Light, Symbol           | Low      |

Plain presets (Colour Haze, Ribbon, Neon Grid) ship beside these for anyone who wants a
background to be only a background. The collection adds two Geometry patterns to the list above,
spiral and glass; each is one more distance function.

### 4.3 The cross, found rather than shown

A glowing cross in the middle of the screen competes with the lyrics for the same space, and
after a few weeks nobody sees it. The Symbol layer can draw one, but the presets prefer to let it
appear:

- **Crossing.** Two shafts of light on different periods. Now and then they meet at right angles,
  hold for some seconds and part.
- **Gap.** Four soft panes with darkness between them. The cross is the part that is not lit.
- **Alignment.** Among hundreds of drifting stars, a few pass through the shape of a cross. Most
  people will miss it. Someone will not.

- **Shadow.** The Shade layer's lattice is a window frame. Its bars fall across the light as a
  shadow, and where two of them meet there is a cross.

- **Out of frame.** The cross stands somewhere past the top of the screen. Only its shadow falls
  into the picture (§4.7).

All five stay dim enough to lie behind words, which also solves the placement problem in §7.2.

### 4.4 Pigments, not swatches

Palettes are named after materials, mostly the pigments of illuminated manuscripts, and each is
three colours: a ground, a body and a light. The values are starting points to be tuned by eye in
the prototype.

| Palette   | Ground    | Body      | Light     | Suits                              |
| --------- | --------- | --------- | --------- | ---------------------------------- |
| Lapis     | `#070B1F` | `#1F3A8A` | `#E0B354` | Any Sunday; Christmas Eve          |
| Beeswax   | `#120C05` | `#8A5A1F` | `#F6DFA6` | Christmas and Easter (white, gold) |
| Vigil     | `#0E0718` | `#4B2A6B` | `#C9A9D6` | Advent and Lent (violet)           |
| Vermilion | `#140604` | `#8C2A12` | `#F2A03D` | Pentecost (red)                    |
| Verdigris | `#04110E` | `#1F5E50` | `#BFD8B8` | Ordinary Time (green)              |
| Ash       | `#0B0B0C` | `#3A3A3D` | `#CFC8BC` | Ash Wednesday, Good Friday         |

### 4.5 Taking light away

If every layer adds light, a picture with four layers on is a pale haze, and the brightness
ceiling then flattens what is left. Painters and lighting designers work the other way as well:
they put shadow in. So layers combine in five ways, not one.

| Mode         | What it does                                           | Where it earns its place                                                                          |
| ------------ | ------------------------------------------------------ | ------------------------------------------------------------------------------------------------- |
| **Add**      | Light on top of light                                  | Rays, stars, embers                                                                               |
| **Screen**   | Adds, but levels off instead of blowing out            | Ribbons that overlap                                                                              |
| **Multiply** | Shadow: darkens what is beneath and keeps its hue      | Folds in The Veil, grooves in Potter's Wheel, lead lines in Rose Window, cloud passing over light |
| **Burn**     | Shadow that also deepens colour and swallows the darks | Refiner's Fire: dark metal closing over bright seams                                              |
| **Reveal**   | Brightens only what is already lit; black stays black  | Dust that can be seen only inside the beam: Pillar, First Light                                   |

**Multiply is the workhorse; burn is the spice.** On the Lapis body colour `#1F3A8A`, an 80 % grey
multiplies to `#192E6E`, the same blue in shadow. The same grey burns to `#00096D`: just as deep a
blue, with its red gone and its green nearly gone. That is rich over something bright, but over a
ground as dark as ours most of the picture goes to black. A background may use burn once, in the
Shade layer only. (Both figures are worked on the hex values as a paint program would; §8.6 has the
renderer's version.)

**Reveal** is a simplified colour dodge, `below x (1 + strength x light)`. It is how dust in a
sunbeam behaves, and it makes the one-light rule (§4.1) visible.

**Shadow is also the better Swell.** Under a brightness ceiling there is little room to add light
when the chorus comes, but there is always room to lift a shadow. Presets with a Shade layer open
up mostly by thinning it (§5.7).

What is left out, and why:

| Effect                   | Why not                                                                                                                                                         |
| ------------------------ | --------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Invert, on the picture   | The Lapis ground `#070B1F` becomes `#F8F4E0`, near white behind white lyrics. It leaves the palette, and switching it on or off is a flash                      |
| Difference, exclusion    | Partial inversions: they make colours nobody chose                                                                                                              |
| Subtract                 | Clips to flat black holes and shifts hue (take blue from white and it turns yellow). Multiply gives the shadow without either                                   |
| Reflect, as a blend mode | Blows highlights out, and the ceiling would flatten them again. Reveal covers the useful part                                                                   |
| Overlay, soft light      | Good modes, but they must read the picture beneath as burn does (§8.6), for a look that multiply and reveal together come close to. Revisit after the prototype |

The second prototype includes these modes so that they can be judged by eye (§12.2).

Invert does have one good use: **invert the shape, never the picture.** Any Geometry or Symbol
shape can be turned inside out, so it is the opening and not the object. The Gap cross in §4.3 is
exactly that.

### 4.6 Mirrors and folds

Reflection in the everyday sense is not a way of combining layers. It bends the space they are
drawn in, before they are drawn, so it applies to all of them at once and costs almost nothing.

- **Mirror.** Below a horizon line the picture is drawn upside down, dimmer, softer and gently
  rippled, as on still water. This is Sea of Glass, and an option on Still Waters. The light is
  mirrored with everything else, as it should be.
- **Fold.** The frame is folded into equal wedges round a point, 6 to 12 of them, giving the
  symmetry of a rose window. A fold that turns is a kaleidoscope and pulls the eye, so folds hold
  still and only the light moves. Rose Window is the only preset that uses it.

The Finish layer is never mirrored or folded: the text zone and the ceiling stay where they are.

### 4.7 Shadows

Light is only half of what makes a place look real. With one light in the picture there is one
answer to where every shadow falls, and four kinds of shadow to draw:

| Shadow         | What it is                                                           | Where it is used                               |
| -------------- | -------------------------------------------------------------------- | ---------------------------------------------- |
| **Passing**    | Something unseen moves between the light and the scene               | The Shade layer (§4.5): cloud, folds, lattice  |
| **Form**       | The side of a shape that is turned from the light                    | Ridges in Potter's Wheel, panes in Rose Window |
| **On ground**  | A shape's shadow lying along a floor, longer as the light gets lower | The Hill, the cross out of frame               |
| **In the air** | Dark shafts streaming from a shape that stands in front of the light | The Hill in haze, Pillar with a symbol         |

Three rules:

1. **A shadow is light that did not arrive.** Cast shadows are not painted on top. The Light layer
   works out where it is blocked and adds nothing there, so the field's own colour shows through.
   Shadows are therefore deep blue in Lapis and deep violet in Vigil, and never a grey smear.
2. **Edges soften with distance.** A shadow is crisp where it leaves the shape and dissolves as it
   gets further away.
3. **Shadow is where the words go.** Legibility needs a dark, quiet area behind the lyrics (§7.2),
   and a shadow is one that has a reason to be there. Shadow of Wings is built round this: the text
   zone is the shade itself. "I sing in the shadow of your wings" is the psalm's line, and it is
   also the layout.

**The sundial.** With One sun on (§5.7), the light crosses the sky during the service, so the
shadow in The Hill swings the other way: long to the right in the first song, short at the middle
of the service, long to the left by the last. Nobody has to notice it for it to work.

## 5. Motion

### 5.1 The picture is a function of time

`picture = f(spec, hub time)`. The render worker already reads `hubNow()` once per frame
(design/14, "Frame loop"). The generator keeps no state between frames. Consequences:

- **Outputs agree.** Audience 1 and 2 evaluate the same function at the same hub time. GPUs do
  not round identically, so the pictures match to the eye, not to the bit.
- **Recovery is free.** After a device loss, a worker restart or Relaunch outputs, the next frame
  is the right one. There is nothing to rebuild or catch up.
- **Tests can pin time.** A golden image is the function at a fixed spec and a fixed time.
- **Preview is honest.** The operator's preview runs the same function on the same clock.

Presets that follow the service (§5.7) add a third input, the live cue. It is already shared by
every output and already restored on relaunch, so the consequences above still hold.

### 5.2 Particles without a simulation

A conventional particle system moves each particle a little every frame, which is state. Instead
the screen is divided into a grid in several depth planes. Each cell holds one particle whose
start position, size, brightness and speed come from a hash of the cell index and the seed. Its
position now is the start position plus velocity times time, wrapped within its lane. The shader
looks only at the cells near each pixel. No buffers, no CPU work per particle, and the count is
bounded by the grid, not by a list.

### 5.3 Not looping

Hub time is far too large a number for the GPU's 32-bit floats, so time never goes to a shader
directly. Each animated quantity gets a **phase**: a number from 0 to 1 that the render worker
computes in 64-bit arithmetic as `(hub time mod period) / period`, and writes into a
pre-allocated uniform array. Shaders see only phases.

A layer's motion is built from its phases through functions that are continuous across the wrap
(sines and cosines of the phase, or noise that tiles in the time direction), so a single phase
wrapping is never visible.

The periods are whole seconds chosen to share no common factor. With five phases at 61, 73, 89,
97 and 113 s, the whole composition returns to an earlier state only after the product of those
numbers: about 4.3 billion seconds, roughly 138 years. Even three of them (61, 73, 89) give
4.6 days. Energy scales the periods by one factor, which keeps their ratios.

Each single layer does repeat on its own period. What the eye would need to notice is one layer's
drift returning while the others have moved on. Whether that reads as repetition is a judgement
for the prototype (§12, phase G0); if it does, the fix is longer periods or a second phase per
layer, not a different design.

### 5.4 Energy

One knob, 0 to 1, drives speed, density and contrast together through fixed curves per layer:
phase periods shorten, particle density and brightness rise, geometry rotates faster, light rays
widen. The operator turns one control, and the layers stay in proportion.

`Presentation.meta.tempo` exists in the domain model. A later phase can offer "follow the song's
tempo", mapping beats per minute to energy. It would stay a suggestion the operator can override;
many songs have no tempo recorded.

Energy has a ceiling that keeps brightness changes slow (§7.3).

Energy sets the periods, so changing it on a running background would move every phase at once and
the picture would jump. An edited energy is therefore a new background: on screen it crossfades
like any other change. What rises and falls during a song is light, never speed (§5.7).

### 5.5 Grace notes

Rarely, something small happens once: a single ember crosses the frame, one ray swells and fades,
a ring opens where there was none. It is the difference between a texture and a place.

Time is divided into slots of 47 seconds. A hash of the slot's number and the seed decides whether
that slot has a grace note (about one in three does), which kind, and where. Its brightness starts
and ends at zero inside the slot. Slot numbers only count up, so unlike the phases this part has no
period at all, and it is still a function of time: every output shows the same ember.

### 5.6 New every morning

A preset can take its seed from the service date as well as its own number (Lamentations 3:23).
The same song on the same preset then has a slightly different sky each Sunday, while every
output, and every rehearsal of that service, sees the same one. An operator who likes a particular
arrangement can pin it.

`Playlist.serviceDate` is optional, and the copy of the playlist frozen into the live state does
not carry it today, so the seed would be resolved once at go-live and kept with the live state.

### 5.7 Playing along with the service

These are the ideas a video cannot do. Each is off unless the preset or a setting turns it on, and
each is independent of the others.

**Swell.** The background opens up with the song. Every slide cue carries its section, and the
section's label (Verse, Chorus, Bridge, Tag) maps to a level of light: a verse is held back, a
chorus opens, a bridge goes furthest, a tag settles. On GO the level eases to its new value over
about 4 seconds going up and 8 coming down. It changes brightness, how many particles are lit and
how wide the rays spread, and it thins the Shade layer if there is one. It never changes speed. In Count the Stars the chorus fills the sky; in
The Veil the bridge opens the seam. Sections with labels ordo does not recognise get the middle
level, so an imported song never misbehaves; it only stays even.

**One sun.** All the songs share one light. It rises low on the left in the first song and has
crossed to the right by the last, following the position in the playlist. When two backgrounds
crossfade, the light is in the same place in both, so the room feels like it has a window. Nobody
will notice it happening. They may notice that the end of the service does not feel like the start.
Cast shadows turn with it (§4.7).

**Making room.** Drifting particles and ribbons bend around the lyrics as water goes round a
stone. The slide layer's sprite already has a tight bounding box in the render worker (design/14,
"Layer stacks and arming"); the box eases from the old slide's to the new one's on each GO. It is
skipped when the box covers most of the frame, as an imported full-slide picture does.

**Panorama.** Two projectors become two windows onto one larger picture. Each audience output has
a horizontal offset, so an ember leaves the left screen, passes behind the wall and enters the
right one a moment later. The gap between the screens is a setting, so the wait is believable. The
lyrics stay identical on both. This departs from "Identical content" in prd/04 and needs that line
changed.

**Selah.** One key for prayer. Over about 8 seconds every layer but the field fades and the light
drops to a third; the same key brings it back. The field is slow enough to read as stillness. The
picture does not freeze, because a stopped clock would be state.

| Idea        | What it needs beyond §8                                                    | Cost   | Recommendation                        |
| ----------- | -------------------------------------------------------------------------- | ------ | ------------------------------------- |
| Swell       | The link worker sends a level with each flip; a label-to-level table       | Small  | First: it is the reason to build this |
| One sun     | The playlist position, sent the same way                                   | Small  | With Swell                            |
| Panorama    | An offset and gap per output; the prd/04 change                            | Small  | Next, where a venue has two screens   |
| Making room | The slide sprite's box passed to pass G; shader work in Flow and Particles | Medium | Try in the prototype first            |
| Selah       | A new action, a live-state field, a reducer event, key and Stream Deck     | Medium | Last; ask the worship team            |

Swell and Making room ease from wherever they were when GO was pressed, so for those few seconds
the render worker does remember one value. An output relaunched in the middle of an ease shows the
settled picture straight away; it differs from its neighbours for a few seconds at most.

## 6. Data model

### 6.1 A generated background is media

Backgrounds are referenced by `backgroundMediaId` on the presentation, the slide and the playlist
item, and the live state tracks the running background by that id (design/11). The least invasive
change is a fourth media kind:

```ts
type Media = {
  // existing fields
  kind: 'video' | 'image' | 'audio' | 'generated';
  generator?: GeneratorSpec; // present when kind = 'generated'
};

type GeneratorSpec = {
  v: 1;
  preset?: string; // the curated preset this started from, for display
  seed: number; // uint32
  seedFrom?: 'fixed' | 'service'; // 'service' mixes in the service date (§5.6); default 'fixed'
  palette: Rgb[]; // 2 to 4 colours
  energy: number; // 0..1
  ceiling: number; // max relative luminance, default 0.18 (§7.1)
  textZone?: Box; // logical 1920x1080 space; default: none
  space?: { kind: 'mirror'; horizon: number } | { kind: 'fold'; wedges: number }; // §4.6
  graceNotes?: boolean; // §5.5
  follow?: { swell?: boolean; sun?: boolean; makeRoom?: boolean }; // §5.7
  layers: {
    field: FieldLayer; // always present
    flow?: FlowLayer;
    light?: LightLayer;
    shade?: ShadeLayer;
    geometry?: GeometryLayer;
    particles?: ParticleLayer;
    symbol?: SymbolLayer;
  };
};
```

Each layer that has a choice carries a `blend` from its own short list in §4, and Geometry and
Symbol carry `inverted` (§4.5). Geometry carries `relief` from 0 to 1, and Symbol carries `cast`:
`'none'`, `'ground'` or `'air'` (§4.7). A value outside the list falls back to the layer's first one.

With this, every place that points at a background keeps working: the presentation default, the
per-slide override, the playlist item override, `keepBackground`, `clearBackground`, and
"backgrounds crossfade only when the background asset changes".

What has to be checked before committing to it: `Media.original` is a required file reference
today, and a generated background has no file. Either `original` becomes optional for this kind
or `Media` becomes a union on `kind`. Both need a schema version and a migration, and every
reader of `Media.original` needs a look (the hub's media pipeline, the manifest, the importers,
the library UI). The alternative is a separate `Backdrop` entity and a second reference field,
which avoids touching `Media` but doubles every "which background applies" rule. This document
recommends the media kind; §13 lists it as a decision.

### 6.2 Bounds

The spec is a Zod schema, like every message and entity. Every number has a range and every list
a maximum length (at most four palette colours, one layer of each type, particle density and
octave counts capped). The renderer clamps what it is given a second time, as it does for render
plans ("Render-plan clamps and quarantine", design/14), so a hand-edited or corrupt spec costs a
bounded amount of GPU time and cannot stall a frame.

### 6.3 What the service cache carries

Nothing new. The spec travels inside the media record in the library snapshot the outputs already
hold. There is no delivery file, no poster to fetch and no manifest entry, so a generated
background is available the moment the library is, with the hub up or down.

## 7. Legibility and safety

### 7.1 The brightness ceiling

_Built so in 0.18.0; since version 2 of the recipe the ceiling holds only where the words stand (§0 "The light")._

The Finish layer compresses the picture so that no pixel exceeds a set relative luminance. The
default is 0.18. By the WCAG contrast formula, white text over a background at or below 0.183
has a contrast ratio of at least 4.5 to 1, the standard for body text. Lyrics are large text,
which needs only 3 to 1 (a ceiling of 0.30), so 0.18 leaves margin for projector wash-out. A
preset may lower the ceiling but not raise it past 0.30.

This is a soft compression (a curve that flattens toward the ceiling), not a hard clip, so bright
particles and rays keep their shape instead of turning into flat patches.

The guarantee assumes light text. A song with dark text on a light background is the reverse
case and needs a floor instead of a ceiling; see §13.

### 7.2 Text zone and vignette

An optional box, in the same logical 1920x1080 space as slide objects, where the Finish layer
darkens further and reduces contrast, with a soft edge. The Symbol layer is positioned by the
preset so that it sits outside the usual lyric area (a cross low and to one side, or large and
very dim behind the text).

The first version uses a fixed box set on the background. Reading the live slide's lyric box and
following it is possible later, but it makes the background depend on the slide, which the layer
model keeps separate today.

### 7.3 Flashing

WCAG 2.3.1 limits content to three flashes in any one second. The generator has no hard cuts or
strobes by construction: every term is continuous in time. The remaining risk is fast motion of
bright areas at high energy. The energy curve is capped so that the mean luminance of any large
screen region cannot swing fast enough to count as a flash, and a test measures that over sampled
time sequences for every preset at maximum energy (§11).

### 7.4 Banding

Slow dark gradients show visible steps on 8-bit outputs. The Finish layer adds a small amount of
noise before the picture is quantised, which hides the steps. The noise pattern is a hash of
pixel position and a phase, so it also follows the "function of time" rule. On a stream that is
compressed, fine grain costs bitrate; the stream look does not show backgrounds, so this does not
arise at this venue.

### 7.5 Swell stays under the ceiling

Swell (§5.7) works underneath these rules, never around them. The ceiling is applied last, so a
chorus can fill the picture with light but cannot raise it past the limit the lyrics depend on.
Its eases are seconds long, far from the flash limit, including when an operator presses GO
repeatedly.

## 8. Renderer integration

### 8.1 Where it sits

The compositor today draws each layer from one of three source kinds (a texture, an external
video texture, a scene) and has every crossfade pair between them compiled at startup: 14
pipelines (design/14, "Frame loop"). Adding the generator as a fourth source kind would multiply
those pairs. Instead the generator draws **into the background layer's texture**, and the
compositor goes on treating that layer as an ordinary texture source:

```
every frame, before the main pass, if the background layer is drawn this frame:
  write this frame's phases into the generator's uniform array   (CPU, 64-bit, no allocation)
  pass G: layers 1 to 7 → a reduced-size texture                 (one pass, one draw per layer;
                                                                  two passes with burn, §8.6)
  pass F: upscale + Finish → the background stack's texture      (full output size)
main pass (unchanged): background samples its texture like a still image
```

Consequences:

- **No new compositor pipelines.** Crossfades to and from a video, a still or another generated
  background use the existing texture pairs.
- **A crossfade between two generated backgrounds** runs passes G and F twice, once per stack,
  for the length of the fade. That is the most expensive moment and the one to measure.
- **Skipped when hidden.** The main pass already starts from the top-most opaque full-frame layer
  and skips what is under it. When the background is not drawn, passes G and F do not run.
- **Looks that hide backgrounds** (stage, lower third, stream) never run them.

The background stack's texture is created today for uploads only. It would need to be usable as a
render target as well. That is a one-line usage change, to be confirmed against `gpu.ts`.

### 8.2 Reduced size and the "no scaling" rule

Everything the generator draws is soft, so pass G can run at a half or a third of the output's
size in each direction, which cuts its cost by four or nine times. Pass F enlarges it with linear
filtering and then applies grain at full size, which is what hides the enlargement.

Design 14 states that the compositors copy every bitmap one to one and nothing is scaled on the
GPU. That rule protects text and pictures from blur. Pass F is a deliberate, contained exception:
it scales only the generator's own intermediate, before the compositor sees it. It should be
recorded in an ADR when this is built (§13).

### 8.3 Nothing compiles or allocates at GO

- The generator's pipelines (one per allowed layer and mode, plus Finish: 14 in all) are compiled at startup with the
  others, before the window reports ready. A spec is data for those fixed shaders; no shader text
  is ever built from a spec.
- The reduced-size textures (one per stack, and one shared for burn), the uniform buffers and the bind groups are
  created at startup or at arm.
- Arming a generated background means clamping the spec and writing its constants into the armed
  stack's uniform buffer. There is no upload, so it is `ready` at once.
- The per-frame code writes phases into a pre-allocated `Float32Array` and encodes two passes. It
  falls under the hot-path lint rule like the rest of the frame loop (design/24).

### 8.4 Canvas 2D fallback

When WebGPU is unavailable the Canvas 2D compositor draws the same stacks (design/14,
"Compositor selection"). It cannot run the shaders. For a generated background it draws a
**still**: the palette as a gradient with the vignette and the ceiling applied, drawn once at arm
by the asset worker as an ordinary bitmap. The picture is plain but correct in colour and safe
for text. The e2e specs run on Canvas 2D, so they exercise this path; the shader path is covered
by goldens and the forced-WebGPU specs.

The same still is the fallback when a kill switch is on (§9) and the thumbnail on phones.

### 8.5 Device loss

A rebuilt compositor recreates the generator's pipelines and textures with the rest. Because the
picture is a function of time, the first frame after recovery is already correct.

### 8.6 Blending on the GPU

Four of the five modes are settings of the GPU's own blending hardware, so multiply and reveal
cost the same as add:

| Mode     | Result                  | Source factor                                | Destination factor |
| -------- | ----------------------- | -------------------------------------------- | ------------------ |
| Add      | `src + dst`             | `one`                                        | `one`              |
| Screen   | `src + dst x (1 - src)` | `one`                                        | `one-minus-src`    |
| Multiply | `src x dst`             | `dst`                                        | `zero`             |
| Reveal   | `src x dst + dst`       | `dst`                                        | `one`              |
| Burn     | `1 - (1 - dst) / src`   | none: the shader has to read what is beneath |                    |

A WebGPU shader cannot read the texture it is drawing into. Burn therefore splits pass G in two:
everything beneath is drawn to the shared texture, then the Shade draw reads it, writes the burned
result into the stack's own texture, and the remaining layers continue on top. That is one more
pass, which is why burn is limited to one place and one use. Overlay and soft light would need the
same split.

Three details that decide whether it looks right:

- **Format.** The reduced-size textures are `rgba16float`. Multiply and burn stretch the darkest
  tones, and in 8 bits that would show as the banding §7.4 is trying to hide.
- **Light is linear, burn is not.** Layers combine in linear light, where multiply behaves like a
  real shadow. Burn is worked out on display-encoded values, because that is the look designers
  know by the name.
- **Opacity.** A half-strength multiply is a source moved halfway to white, not a transparent one,
  so each mode applies opacity in its own shader.

A blend mode is part of a WebGPU pipeline, so each allowed pairing in §4 is its own pipeline.
That is the reason for short lists per layer and not a free choice: 14 small pipelines at startup.

### 8.7 Casting shadows

Every shape is a distance function computed from the spec, so the Light layer can evaluate the
symbol's shape itself. It does not need the Symbol layer to have been drawn, and there is no
shadow map, no extra texture and no extra pass.

- **Form.** The slope of the distance function gives the direction a surface faces. Compared with
  the direction of the light, that is the shading. It costs next to nothing.
- **On ground.** For a point on the floor, the line back to the light crosses the upright plane the
  shape stands in at one place, found with a short formula. The point is in shadow if the shape
  covers that place. One evaluation of the shape per pixel, and it works when the shape is off
  screen. The distance along the line sets how soft the edge is.
- **In the air.** The shader takes a fixed number of steps from the pixel toward the light and
  keeps the closest it came to the shape, which also gives a soft edge. This is the only costly
  one: 16, 12 or 8 steps by quality tier (§9), and only in the Light layer.

Only the Symbol casts. Particles do not: hundreds of small shadows would cost a great deal and read
as noise. All of it depends on the spec and the light's position, so the rule in §5.1 holds.

## 9. Performance

The venue's presentation PC has an integrated GPU, and the container this project is built in has
no GPU at all (design/14, "Measuring on venue machines"). So the cost is unknown until it is
measured there, and this proposal makes no claim that it fits. (Since measured: that PC has an NVIDIA T600, not
integrated graphics, and the scenes fit with room to spare; see §0.)

What bounds the cost:

- Pass G's size (a half or a third of the output).
- The number of layers on.
- Noise octaves in Field and Flow, and the neighbourhood searched in Particles.
- Burn, which adds a pass (§8.6). The other modes cost the same as each other.
- Shadows in the air, which take up to 16 steps per pixel (§8.7). The other shadows are cheap.
- A crossfade between two generated backgrounds, which doubles everything for its duration.
- More than one audience output on the same GPU, each running its own passes.

How it is kept safe:

1. **Tiers.** Three fixed quality tiers set the pass G size and the octave counts. The tier is a
   setting chosen after measuring, not something that changes during a service. An adaptive
   tier would change the picture mid-song, and a drop in quality at the moment of load is the
   wrong time to be compiling or reallocating.
2. **A bench.** A new entry beside `bench:gpu` renders every preset at maximum energy, alone and
   in a crossfade, at the display's size and reports frame times and missed frames. It runs with
   `bench:venue` on the venue machines.
3. **A kill switch.** A setting (feature flags are settings, design/24) that makes every output
   draw the still of §8.4 instead. If a rehearsal shows missed frames, the operator loses motion,
   not the service.
4. **Health.** The existing health message already reports missed frames and render-worker
   stalls. Where the adapter supports timestamp queries (the venue bench already records whether
   it does), the generator's pass time can be added to it.

The acceptance figure is the existing one from prd/08: zero missed frames over a service, with
generated backgrounds on every audience output.

## 10. Operator experience

### 10.1 Picking

Generated backgrounds appear in the same background picker as video and image backgrounds, in
their own group, each with a live thumbnail on the venue PC and a still elsewhere. Ordo ships a
set of curated presets as read-only library entries. Choosing one for a presentation or a
playlist item works exactly as choosing a video does today.

### 10.2 Adjusting

"Duplicate and adjust" opens a small panel with a live preview:

| Knob       | Control                                    | What it changes                               |
| ---------- | ------------------------------------------ | --------------------------------------------- |
| Palette    | Swatches from a curated list, or 2-4 picks | Colour of every layer                         |
| Energy     | One slider                                 | Speed, density and contrast together (§5.4)   |
| Variation  | A "shuffle" button                         | The seed: same style, different arrangement   |
| Brightness | One slider, capped                         | The ceiling (§7.1), downward from the default |

Beside the knobs is one switch, **Follows the song**, for Swell and One sun. It is on in the
presets designed for it, and turning it off gives an even background.

Layer-level settings (§4) sit behind an "Advanced" disclosure. The expectation is that most
venues never open it.

The palette list is the pigments of §4.4. They line up with the liturgical colours commercial packs
are tagged with, so the picker can offer the season's palette first.

### 10.3 Preview and thumbnails

- **Venue PC and tablets:** the operator app runs the same shader module in a small canvas for
  the preview panel and the picker. It runs only while visible, and never in the live view's
  critical path.
- **Phones:** the still of §8.4 (design/28 keeps the compact path small).
- **Slide grid thumbnails:** the still, as for video backgrounds today.

The shader source would live in `packages/renderer` and be loaded on first use by the operator,
so it stays out of the initial bundle and the compact path (design/24, "Bundle budget").

### 10.4 Importers

Nothing changes. ProPresenter and PowerPoint imports go on producing video and image
backgrounds. A user may replace an imported background with a generated one afterwards.

## 11. Testing

| What                       | How                                                                                                              |
| -------------------------- | ---------------------------------------------------------------------------------------------------------------- |
| Spec schema and clamps     | Unit tests and a fuzz test: any input clamps to a spec within bounds, never throws                               |
| Phases                     | Unit tests: continuity across each wrap, 64-bit hub times in, values in 0..1 out                                 |
| Determinism                | Same spec and time twice, across a simulated restart: identical uniforms                                         |
| Each layer and each preset | Golden images at fixed times in the pinned container (SwiftShader), as for the compositor                        |
| Brightness ceiling         | For every preset at maximum energy, sampled times: no pixel over the ceiling                                     |
| Flash limit                | For every preset at maximum energy: regional mean luminance over time stays under the limit                      |
| Modes                      | Multiply and burn never brighten any pixel; reveal leaves black black; opacity 0 changes nothing in any mode     |
| Shadows                    | They fall away from the light at every One sun position; an off-screen shape still casts; step counts are fixed  |
| Mirror and fold            | No seam at the horizon or between wedges; the text zone does not move                                            |
| Swell                      | Section labels to levels, unknown labels included; ceiling and flash checks repeated while GO is pressed rapidly |
| Grace notes, panorama      | Same slot gives the same note on every output; adjoining windows agree at a shared edge                          |
| Hot path                   | The existing lint rule on the per-frame code                                                                     |
| Canvas 2D still            | Unit test of the drawn bitmap; e2e specs see it on every Canvas 2D output                                        |
| Crossfades                 | Compositor fakes: generated to video, to still, to generated; both stacks' passes run                            |
| Cost                       | The venue bench (§9); the soak run with a generated background on every audience output                          |

SwiftShader checks correctness, not speed. No figure from CI says anything about the venue PC.

## 12. Phases

Each phase ends in something the owner can look at and accept or stop.

| Phase | What                                                                                                                                                                                                                                                                                                                                    | Gate                                                            |
| ----- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | --------------------------------------------------------------- |
| G0    | A standalone prototype page, outside the renderer: Field, Light, Shade, Particles and Finish under the one-light rule, a switch to compare the modes of §4.5 side by side, the four knobs, phases (§5.3), grace notes, three tiers. Three presets: First Light, Count the Stars, Pillar. Verse, Chorus and Bridge buttons to feel Swell | Owner judges the look. Frame times measured on the venue PC     |
| G1    | Domain kind and schema, clamps, passes G and F in the render worker, the Canvas 2D still, the kill switch, those three presets                                                                                                                                                                                                          | Rehearsal with a generated background: zero missed frames       |
| G2    | Swell and One sun; Flow, Geometry and Symbol layers; mirror and fold; form and cast shadows; the rest of the collection; the adjust panel and live thumbnails                                                                                                                                                                           | Presets reviewed beside commercial examples by the worship team |
| G3    | Panorama, Making room, Selah; morph between two generated backgrounds; follow tempo; uploaded symbol masks                                                                                                                                                                                                                              | Each is optional and decided on its own                         |

G0 is deliberately throwaway. It answers the two questions that decide whether the rest is worth
building: does it look good enough to choose over a purchased loop, and can the venue PC afford
it. If either answer is no, the work stops there at small cost.

### 12.1 What the prototype showed

A first G0 page exists, outside the repository (2026-12-24). It has six scenes: the three planned,
plus Shadow of Wings, The Veil and The Hill, so that shadows could be judged too. It is written in
WebGL 2 so that it opens on any device; the passes and blend modes are those of §8. **Neither gate
is met yet:** the owner has not judged the look, and nothing has been measured on the venue PC.

Findings that change the design:

- **The ceiling dulls colour.** Gold held to a luminance of 0.18 turns khaki. The Finish layer has
  to add a little saturation as it compresses.
- **Grain can break the ceiling.** Noise added after the ceiling took the brightest pixels to 0.185.
  The ceiling needs to sit about 5 % lower to leave room for it; with that, the highest value
  sampled was 0.177.
- **Burn is harsher than §4.5 suggests.** On The Veil it turned violet into blue on black, close to
  subtract. It should stay off unless the scene under it is bright.
- **Phase wraps are not visible.** With grain held still, the picture changes no more across a wrap
  than in the same interval elsewhere.
- **Wings must be a fan.** Separate hanging feathers looked like fingers. Three rows of feathers
  spread from each lower corner read as wings at once.

### 12.2 Ten times the variety

The owner liked the first page and asked for ten times as many variations of every option
(2026-12-24), then for much larger lists of shadows, shapes, lights and particles. The page has
them, still outside the repository:

| Option                   | First page | Now                   |
| ------------------------ | ---------- | --------------------- |
| Scenes                   | 6          | 74                    |
| Palettes                 | 6          | 60                    |
| Shadow patterns          | 4          | 202                   |
| Blend modes, any layer   | 2          | 26                    |
| Particles                | 2          | 57                    |
| Grace notes              | 2          | 20                    |
| Symbols                  | 1          | 22, each in 13 styles |
| Lights, as a choice      | None       | 107                   |
| Grounds, shapes, mirrors | None       | 10, 107, 10           |
| Finishes                 | None       | 15                    |
| Song sections, hymns     | 4, 1       | 10, 10                |

Quality tiers stay at three, and so do the shadows a symbol casts (none, ground, ground and air).

What it adds to the design:

- **One small shader per option, compiled when first used.** A single shader with every option
  would branch at every pixel. Separate ones cost only what is on screen, and a new option is one
  function in a table. The renderer should keep the old background up until the new one has
  compiled, as the page does.
- **Variety comes from parts, not presets.** A scene is a dozen names and a few numbers, so the
  `GeneratorSpec` of §6 should store option names and not a scene kind.
- **Long lists need pictures and a live try-out.** The page can show the current background with up
  to 25 options at once. It draws the same number of pixels as one background. Past about 30
  options a list also needs named groups, buttons that jump to them, and a search that knows the
  group names. The renderer keeps at most about 220 compiled shaders and drops the ones unused for
  longest.
- **All 26 modes can be made safe, but not all are useful.** The modes rejected in §4.5 are there to
  be judged. The burns and the contrast modes had to be weakened, or they crushed the picture to
  black. Invert acts only inside the shape.
- **Realism is the wrong target.** The owner found the literal scenes (the crosses, the crown, the
  boat, the ground) too much like CGI. Adding timber, briar and rough ground made better CGI, not a
  better background. Two things worked. One is to draw less: soft edges, no visible ground surface,
  shapes half lost in the light. The other is a **finish**, a last pass that redraws the whole
  picture. It can blur it into haze, or cut it into a few tones, as paper, ink wash or a woodcut
  would. The owner tried cut paper and preferred **haze**, so the literal scenes use it.
- **Particles need ways to move, not only shapes.** The first list only rose, fell or drifted. It
  now also has fields that turn round a centre, stream out of the light, or gather into it.
- **A finish needs whole shapes.** A cross drawn to fade into haze breaks up when it is cut into flat
  tones, so shapes must know when a finish is on. The finish runs after the layers and before the
  grain, and it keeps to the luminance ceiling.
- **Nothing should turn faster than about once in 20 seconds,** even at full energy. The potter's
  wheel took 13 seconds a turn and felt hurried; it now takes 46.
- **The rules hold across the lists.** With each option at full light, the highest luminance sampled
  was 0.177 against the ceiling of 0.18. The same moment always gave the same picture, and no phase
  wrap changed more than the moments beside it. At verse level, 70 of the 74 scenes are at least
  two-thirds dark; Living Water is the brightest, at 59 %.

These checks sampled each option by itself, not every combination. **Both G0 gates are still
open.** The next step is to cut: keep what the owner would use in a service, and drop the rest
before G1.

## 13. Decisions needed from the owner

1. **Media kind or separate entity** (§6.1). Recommended: a media kind, accepting the schema
   version and migration.
2. **The scaling exception** (§8.2). Recommended: accept it for the generator's intermediate
   only, recorded as an ADR.
3. **Fixed tier or adaptive quality** (§9). Recommended: fixed, chosen after the venue bench.
4. **Dark-on-light songs** (§7.1). Whether to support a brightness floor for dark text in the
   first version or restrict generated backgrounds to light text. Recommended: light text only
   at first.
5. **Shipped symbols** (§4). Which symbols ship built in beyond the Latin cross, and whether any
   should be on by default in a preset.
6. **Where the prototype lives** (§12, G0). A page in `apps/demo`, or a file kept out of the
   repository until the look is accepted.
7. **How far it follows the service** (§5.7). Recommended: Swell and One sun, on by default in the
   presets designed for them; the other three decided after the prototype.
8. **The scripture names** (§4.2). Whether the worship team wants presets named and designed this
   way, and whether any image is wrong for this congregation.

## 14. Risks

| Risk                                             | Why it matters                                | Mitigation                                                              |
| ------------------------------------------------ | --------------------------------------------- | ----------------------------------------------------------------------- |
| It looks like a screensaver                      | The feature is pointless if nobody chooses it | G0 gate; curated presets and palettes; few exposed knobs                |
| The integrated GPU cannot afford it              | A missed frame is a failed requirement        | G0 measurement; tiers; kill switch; still fallback                      |
| Light leaks and smoke look synthetic             | These are the most organic of the families    | Ship them last; drop the preset if it does not convince                 |
| Per-layer repetition is noticeable               | Undermines the "does not loop" claim          | Judge in G0; longer periods or a second phase per layer                 |
| Outputs on different GPUs differ slightly        | Two projectors side by side                   | Soft content hides rounding; check by eye at the venue                  |
| `Media` change ripples through hub and importers | More migration work than the feature itself   | Audit readers of `Media.original` before G1 starts                      |
| Swell draws attention to itself                  | The screen starts leading the song            | Judge in G0 with real songs; slow eases; one switch to turn off         |
| Section labels are missing or odd in imports     | Swell does nothing useful for those songs     | Middle level for unknown labels; the song stays even                    |
| The scripture images turn into kitsch            | Worse than a plain gradient                   | Art direction rules (§4.1); worship team review; plain presets ship too |
| Scope grows toward a shader editor               | Unbounded GPU cost and support burden         | Non-goal (§3); fixed shaders, bounded spec                              |

## 15. Background

The families in §4 come from a survey of commercial worship background catalogues and church
media guides (Motion Worship, ShareFaith, Church Motion Graphics, WorshipHouse Media, Life.Church
Open Network and others). Their shared advice is what §7 turns into rules: simple shapes and
subtle motion, speed matched to the song, dark and low-detail areas behind text, and no visible
restart. Those sources are vendors and practitioners; none is a study of reading speed over
moving backgrounds.

The collection (§4.2), the found cross (§4.3), the pigment palettes (§4.4), the choice of modes (§4.5), shadows (§4.7), grace notes (§5.5) and
the ideas in §5.7 are original to this proposal. They are design ideas and have not been tried on
a screen.
