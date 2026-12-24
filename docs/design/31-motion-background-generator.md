# Design 31: Motion background generator (proposal)

Status: **proposal, not accepted.** Nothing here is built. It needs an owner decision on the
questions in §13 and a look at a prototype (§12, phase G0) before any renderer work starts.

Packages and apps this would touch:

- `packages/domain`: a generated background as a kind of media, and its spec schema.
- `packages/renderer`: the generator passes, their pipelines, the spec clamps, the Canvas 2D still.
- `apps/output`: the render worker runs the passes; the link worker plans a generated background
  like any other.
- `apps/operator`: a picker with curated presets, a small set of knobs, stills for thumbnails.
- `tools` and `packages/renderer/bench`: goldens at fixed times, a GPU cost bench for venue machines.

## 1. Summary

Motion backgrounds behind worship lyrics are almost all abstract: slow gradients, drifting
particles, light rays, simple geometry, flowing waves, and sometimes a symbol such as a cross.
Every one of those can be drawn by a few small shaders, so ordo can generate them on the output's
GPU instead of playing a video file.

The generator is a fixed stack of layers. A background is a small piece of data: which layers are
on, a palette, an energy level and a seed. Each layer animates on its own period, and the periods
share no common multiple, so the composition does not visibly repeat during a service.

The picture at any moment depends only on that data and the hub clock. Nothing is simulated from
one frame to the next. That single rule is what makes it fit ordo: every output draws the same
picture, a relaunched output rejoins mid-song without a jump, and a test can render any instant.

## 2. Why generate instead of play

| Concern                 | Video loop today                                   | Generated                                              |
| ----------------------- | -------------------------------------------------- | ------------------------------------------------------ |
| Repetition              | Repeats every 10 to 60 s; the restart can show     | No restart, no visible repeat                          |
| Lyric legibility        | Depends on the clip being dark in the right place  | A brightness ceiling the generator enforces (§7)       |
| Song changes            | Crossfade between two unrelated clips              | Crossfade now; later, the colours and motion can morph |
| Service cache           | A delivery file per clip, cached in OPFS           | No file; a few hundred bytes in the library            |
| Main thread             | A `<video>` element and frame transfers (ADR 0005) | None; all in the render worker                         |
| Resolution              | Fixed by the file                                  | Drawn for the output's size                            |
| Hub down, WAN down      | Needs the file to be cached already                | Nothing to fetch                                       |
| Matching the song       | Pick another clip                                  | Turn energy or palette                                 |
| Photographic content    | Yes                                                | No, by design (§3)                                     |
| GPU cost                | Close to nothing                                   | Real, and unmeasured on the venue PC (§9)              |
| Looks good by default   | Made by a motion designer                          | Only as good as the presets we curate (§10)            |

The last two rows are the risks. The rest are gains.

## 3. Goals and non-goals

Goals:

1. Cover the six abstract families and the symbol family with one layer stack (§4).
2. A volunteer picks a preset and at most adjusts four knobs. Nobody tunes a shader.
3. No visible loop over a two-hour service.
4. Lyrics stay readable over every preset, at every knob setting, without the operator checking.
5. No missed frames on the venue PC at 1080p60 (prd/08), with a still as the fallback when the
   GPU cannot afford it.
6. The same picture on every audience output at the same hub time.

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

Seven layer types, always composited in this order. A background turns each one on or off.

| # | Layer     | Family it covers          | How it is drawn                                                    | Blend    |
| - | --------- | ------------------------- | ------------------------------------------------------------------ | -------- |
| 1 | Field     | Gradients, colour haze    | Low-frequency noise, warped by a second noise, mapped to palette   | Replace  |
| 2 | Flow      | Fluid waves, ribbons      | Soft bands displaced by summed sines and noise                     | Screen   |
| 3 | Light     | Rays, leaks, flares       | Radial or directional streaks from a point, noise along the angle  | Add      |
| 4 | Geometry  | Circles, grids, triangles | Distance functions: concentric rings, a grid, a tiling; soft edges | Add      |
| 5 | Particles | Particles, bokeh          | One soft disc per grid cell, position hashed from the cell (§5.2)  | Add      |
| 6 | Symbol    | Cross and other imagery   | A distance field of the symbol: soft fill, glow, light from behind | Add      |
| 7 | Finish    | All                       | Brightness ceiling, text zone, vignette, grain (§7)                | Final    |

Per-layer settings are few and bounded:

- **Field:** scale, warp amount, drift direction, how many palette stops it uses.
- **Flow:** band count, width, amplitude, direction.
- **Light:** origin (a point, may be off-screen), spread, ray count, softness.
- **Geometry:** pattern (rings, grid, triangles), scale, line weight, rotation rate.
- **Particles:** density, size range, depth blur, drift direction, stretch.
- **Symbol:** which symbol, position, size, glow radius. Built-in symbols first: a Latin cross and
  a circle. An uploaded mask comes later (§12, phase G3).
- **Finish:** not optional. Every generated background ends with it.

Each layer also has an opacity and one palette slot it tints from, so layers always agree on
colour. Field is always on; a background with every other layer off is the plain gradient family.

Presets are named combinations. Examples of what the stack expresses:

| Preset idea      | Layers on                       | Energy |
| ---------------- | ------------------------------- | ------ |
| Colour haze      | Field                           | Low    |
| Rising dust      | Field, Light, Particles         | Low    |
| Ribbon           | Field, Flow                     | Medium |
| Concentric       | Field, Geometry (rings)         | Medium |
| Neon grid        | Field, Geometry (grid), Light   | High   |
| Cross at dawn    | Field, Light, Symbol            | Low    |
| Pentecost        | Field, Particles, Symbol        | Medium |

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
  preset?: string;            // the curated preset this started from, for display
  seed: number;               // uint32
  palette: Rgb[];             // 2 to 4 colours
  energy: number;             // 0..1
  ceiling: number;            // max relative luminance, default 0.18 (§7.1)
  textZone?: Box;             // logical 1920x1080 space; default: none
  layers: {
    field: FieldLayer;        // always present
    flow?: FlowLayer;
    light?: LightLayer;
    geometry?: GeometryLayer;
    particles?: ParticleLayer;
    symbol?: SymbolLayer;
  };
};
```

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
  pass G: layers 1 to 6 → a reduced-size texture                 (one pass, one draw per layer)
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

- The generator's pipelines (one per layer type, plus Finish) are compiled at startup with the
  others, before the window reports ready. A spec is data for those fixed shaders; no shader text
  is ever built from a spec.
- The two reduced-size textures (one per stack), the uniform buffers and the bind groups are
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

## 9. Performance

The venue's presentation PC has an integrated GPU, and the container this project is built in has
no GPU at all (design/14, "Measuring on venue machines"). So the cost is unknown until it is
measured there, and this proposal makes no claim that it fits.

What bounds the cost:

- Pass G's size (a half or a third of the output).
- The number of layers on.
- Noise octaves in Field and Flow, and the neighbourhood searched in Particles.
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

| Knob         | Control                                    | What it changes                               |
| ------------ | ------------------------------------------ | --------------------------------------------- |
| Palette      | Swatches from a curated list, or 2-4 picks | Colour of every layer                         |
| Energy       | One slider                                 | Speed, density and contrast together (§5.4)   |
| Variation    | A "shuffle" button                         | The seed: same style, different arrangement   |
| Brightness   | One slider, capped                         | The ceiling (§7.1), downward from the default |

Layer-level settings (§4) sit behind an "Advanced" disclosure. The expectation is that most
venues never open it.

Curated palettes can follow the liturgical colours that commercial packs are tagged with: violet
for Advent and Lent, white and gold for Christmas and Easter, red for Pentecost, green for
Ordinary Time.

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

| What                         | How                                                                                         |
| ---------------------------- | ------------------------------------------------------------------------------------------- |
| Spec schema and clamps       | Unit tests and a fuzz test: any input clamps to a spec within bounds, never throws          |
| Phases                       | Unit tests: continuity across each wrap, 64-bit hub times in, values in 0..1 out            |
| Determinism                  | Same spec and time twice, across a simulated restart: identical uniforms                    |
| Each layer and each preset   | Golden images at fixed times in the pinned container (SwiftShader), as for the compositor   |
| Brightness ceiling           | For every preset at maximum energy, sampled times: no pixel over the ceiling                |
| Flash limit                  | For every preset at maximum energy: regional mean luminance over time stays under the limit |
| Hot path                     | The existing lint rule on the per-frame code                                                |
| Canvas 2D still              | Unit test of the drawn bitmap; e2e specs see it on every Canvas 2D output                   |
| Crossfades                   | Compositor fakes: generated to video, to still, to generated; both stacks' passes run       |
| Cost                         | The venue bench (§9); the soak run with a generated background on every audience output     |

SwiftShader checks correctness, not speed. No figure from CI says anything about the venue PC.

## 12. Phases

Each phase ends in something the owner can look at and accept or stop.

| Phase | What                                                                                                                              | Gate                                                              |
| ----- | --------------------------------------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------- |
| G0    | A standalone prototype page, outside the renderer: Field, Particles, Finish, the four knobs, phases as in §5.3, three tiers       | Owner judges the look. Frame times measured on the venue PC       |
| G1    | Domain kind and schema, clamps, passes G and F in the render worker, the Canvas 2D still, the kill switch, three shipped presets  | Rehearsal with a generated background: zero missed frames         |
| G2    | Flow, Light, Geometry and Symbol layers; the full preset set; the adjust panel and live thumbnails                                | Presets reviewed against commercial examples by the worship team  |
| G3    | Parameter morph between two generated backgrounds instead of a crossfade; follow tempo; uploaded symbol masks                     | Each is optional and decided on its own                           |

G0 is deliberately throwaway. It answers the two questions that decide whether the rest is worth
building: does it look good enough to choose over a purchased loop, and can the venue PC afford
it. If either answer is no, the work stops there at small cost.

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

## 14. Risks

| Risk                                            | Why it matters                                           | Mitigation                                                  |
| ----------------------------------------------- | -------------------------------------------------------- | ----------------------------------------------------------- |
| It looks like a screensaver                     | The feature is pointless if nobody chooses it            | G0 gate; curated presets and palettes; few exposed knobs    |
| The integrated GPU cannot afford it             | A missed frame is a failed requirement                   | G0 measurement; tiers; kill switch; still fallback          |
| Light leaks and smoke look synthetic            | These are the most organic of the families               | Ship them last; drop the preset if it does not convince     |
| Per-layer repetition is noticeable              | Undermines the "does not loop" claim                     | Judge in G0; longer periods or a second phase per layer     |
| Outputs on different GPUs differ slightly       | Two projectors side by side                              | Soft content hides rounding; check by eye at the venue      |
| `Media` change ripples through hub and importers | More migration work than the feature itself              | Audit readers of `Media.original` before G1 starts          |
| Scope grows toward a shader editor              | Unbounded GPU cost and support burden                    | Non-goal (§3); fixed shaders, bounded spec                  |

## 15. Background

The families in §4 come from a survey of commercial worship background catalogues and church
media guides (Motion Worship, ShareFaith, Church Motion Graphics, WorshipHouse Media, Life.Church
Open Network and others). Their shared advice is what §7 turns into rules: simple shapes and
subtle motion, speed matched to the song, dark and low-detail areas behind text, and no visible
restart. Those sources are vendors and practitioners; none is a study of reading speed over
moving backgrounds.
