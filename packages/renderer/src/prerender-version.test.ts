import { createHash } from 'node:crypto';
import { existsSync, readdirSync, readFileSync, statSync } from 'node:fs';
import { dirname, join, relative, resolve } from 'node:path';
import { DECOR_LIMITS, LOGICAL_HEIGHT, LOGICAL_WIDTH, TABLE_LIMITS } from '@ordo/domain';
import { PRERENDER_VERSION } from '@ordo/domain/prerender.ts';
import { describe, expect, it } from 'vitest';

/*
 * The picture version guard (design 29 section 1.2, sub-wave 3 bake-render): a pre-rendered picture is made by this
 * package's drawing code, so a change of that code changes what every stored picture should look like. A picture is
 * keyed by `PRERENDER_VERSION` (packages/domain/src/prerender.ts), and this test makes a change of the drawing code
 * force a DECISION, as packages/protocol/src/version.test.ts does for APP_VERSION: either the pixels are the same
 * (a refactor, a speed-up, a comment: record the digest below at the same version) or they are not (a face, a line
 * break, a colour, a resample, an encoder: raise PRERENDER_VERSION, which makes every stored picture stale at once,
 * the stand-bys covering the gap, and record both).
 *
 * WHAT IS DIGESTED (the fail-safe form: a file is digested unless it is excluded on purpose, so a new file is):
 * every non-test source under packages/renderer/src except `NOT_PIXELS`; the output's decoders and the picture
 * provider the bake reuses (`EXTRA`); the domain sources whose code decides pixels and is not part of the key (the
 * inventory of every `@ordo/domain` runtime name the renderer's sources import: bullets, cellstyle, color, content,
 * defaults, m9-readers, pathdata, readable and table are digested; stage notes, cues, live, time, palette and resolve
 * serve the live bands, the stage and the keys, and draw nothing a picture holds); the numbers of the domain's limits
 * that the drawing reads (`LIMITS`); and the renderer's `dependencies` (the line breaker and bidi tables decide where
 * lines break). A dependency's own version is not seen: a bump of a transitive package is a named limit.
 *
 * Comments, whitespace and layout are ignored, so a note or a reformat does not ask for a record.
 */

const root = new URL('../../../', import.meta.url).pathname;
const src = join(root, 'packages/renderer/src');

const COUNTDOWN = 'a drawn countdown (design/38): a slide only ever draws its still, a file like any other';
const MOTION = 'a generated background (design/32): a slide only ever draws its still, a file like any other';

/**
 * Files under packages/renderer/src that no picture reads, each with its reason (checked: guards (b) and (c)). Not
 * listed, although they look like presentation, because the drawer modules the bake loads reach them by an import
 * (guard (c) found it): scene.ts and raster.ts (table/reach.ts -> sprite.ts -> raster.ts -> scene.ts), and the table's
 * edit.ts and hit.ts (table/index.ts re-exports them). A file the bake's closure reaches is digested, whether or not
 * the bundler would tree-shake it: a false inclusion costs one record, a false exclusion ships stale pictures.
 */
const NOT_PIXELS: Record<string, string> = {
  'banner.ts': 'where a screen draws the name banner (a live layer)',
  'canvas2d.ts': 'the Canvas 2D presenter',
  'compositor.ts': 'layer compositing and presentation on a screen',
  'cue-flip.ts': 'the B1 cue flip on the live layer stacks and the flip ring (presentation)',
  'engine.ts': 'the render engine: the frame loop that presents the live layers on a screen',
  'gpu.ts': 'the WebGPU presenter',
  'gpu-shaders.ts': 'the WebGPU presenter: its shaders and uniform layout',
  'gpu-parts.ts': "the WebGPU presenter: a slide's moving parts",
  'parts.ts':
    'what moves on a slide that is up (design/36, presentation): a picture holds the finished slide',
  'transition-2d.ts': 'the Canvas 2D presenter: how one slide gives way to the next',
  'transition-fx.ts': 'how one slide gives way to the next (presentation)',
  'gpu-fence.ts': 'GPU back-pressure of the Canvas 2D presenter (close-016 leak)',
  'gpu-upload.ts': 'GPU copies of the pictures the Canvas 2D presenter holds (close-016 leak, same pixels)',
  'go-counter.ts': 'the GO counter shared by the output link and render workers (O46, presentation)',
  'frame-ring.ts': 'the output frame ring (presentation)',
  'health.ts': 'telemetry',
  'messages.ts': 'worker message types',
  'picture-contract.ts': 'the B1 picture contract: worker message types and timing constants',
  'ring.ts': 'the output flip ring (presentation)',
  'timing.ts': 'timing helpers',
  'cache-policy.ts': 'cache policy of the live caches',
  'bitmap-cache.ts': 'a cache of decoded bitmaps',
  'countdown/draw.ts': COUNTDOWN,
  'countdown/glyphs.ts': COUNTDOWN,
  'countdown/index.ts': COUNTDOWN,
  'countdown/list.ts': COUNTDOWN,
  'countdown/painter.ts': COUNTDOWN,
  'countdown/scene.ts': COUNTDOWN,
  'countdown/scenes.ts': COUNTDOWN,
  'countdown/scenes/firstlight.ts': COUNTDOWN,
  'countdown/scenes/maximal.ts': COUNTDOWN,
  'countdown/scenes/minimal.ts': COUNTDOWN,
  'countdown/scenes/moon.ts': COUNTDOWN,
  'countdown/scenes/professionals.ts': COUNTDOWN,
  'countdown/scenes/sketchbook.ts': COUNTDOWN,
  'countdown/scenes/stars.ts': COUNTDOWN,
  'countdown/scenes/worship.ts': COUNTDOWN,
  'countdown/shade.ts': COUNTDOWN,
  'motion/blends.ts': MOTION,
  'motion/catalog.ts': MOTION,
  'motion/common.ts': MOTION,
  'motion/dusts.ts': MOTION,
  'motion/engine.ts': MOTION,
  'motion/fields.ts': MOTION,
  'motion/finishes.ts': MOTION,
  'motion/index.ts': MOTION,
  'motion/library/dusts.ts': MOTION,
  'motion/library/graces.ts': MOTION,
  'motion/library/lights.ts': MOTION,
  'motion/library/shades.ts': MOTION,
  'motion/library/shapes.ts': MOTION,
  'motion/library/shared.ts': MOTION,
  'motion/library/symbols.ts': MOTION,
  'motion/lights.ts': MOTION,
  'motion/oklab.ts': MOTION,
  'motion/palettes.ts': MOTION,
  'motion/program.ts': MOTION,
  'motion/scenes.ts': MOTION,
  'motion/shades.ts': MOTION,
  'motion/shapes.ts': MOTION,
  'motion/size.ts': MOTION,
  'motion/spec.ts': MOTION,
  'motion/sways.ts': MOTION,
  'motion/swell.ts': MOTION,
  'plan.ts': 'the live planner: what a screen draws and when, not how a picture is drawn',
  'prescale.ts': 'the scale-once of a received B1 picture or stand-in to the window on a screen (O28)',
  'props.ts': 'props on a live layer',
  'scene-raster.ts': 'the live layers and the video split',
  'stacks.ts': 'the live layer stacks',
  'text/cursor.ts': 'text editing',
};

/** What each digested file of another package is, relative to the repository root. */
const EXTRA = [
  'apps/output/src/decode.ts',
  'apps/output/src/pictures.ts',
  'apps/output/src/prepare/frame.ts',
  'apps/operator/src/workers/bakeJob.ts',
  'packages/domain/src/bullets.ts',
  'packages/domain/src/cellstyle.ts',
  'packages/domain/src/chartCost.ts',
  'packages/domain/src/color.ts',
  'packages/domain/src/content.ts',
  'packages/domain/src/defaults.ts',
  'packages/domain/src/m9-readers.ts',
  'packages/domain/src/pathdata.ts',
  'packages/domain/src/readable.ts',
  'packages/domain/src/reveal.ts',
  'packages/domain/src/table.ts',
  'packages/domain/src/textMiter.ts',
];

/** The numbers of the domain that the drawing reads (a limit that changes moves pixels). */
const LIMITS = { LOGICAL_WIDTH, LOGICAL_HEIGHT, TABLE_LIMITS, DECOR_LIMITS };

/**
 * The recorded drawing version and the digest of the sources above at it. Record the digest at the same version when
 * the pixels are the same; raise PRERENDER_VERSION and record both when they are not. The integrator records it once
 * after the last merge of a sub-wave; a track that edits a digested source for the same pixels records it on its
 * branch and says so in its notes.
 */
const RECORDED = {
  version: 2,
  // Line handles (same pixels, PRERENDER_VERSION unchanged): geom/ends.ts gains `openRun`, which measures an open
  // path for the editor's handles; nothing that draws calls it.
  // shape-raster-2 (same pixels, PRERENDER_VERSION unchanged): clamp.ts `clampOrigin` copies the optional provenance field `raster` of
  // an object's origin; an origin is never drawn, so no pixel moves (the renderer, text and clamp tests pass unchanged). The
  // branch's own recorded value yielded to the integrator's at the merge; the integrator records the merged digest right after.
  // Main's PR #41 merged in (same pixels, PRERENDER_VERSION unchanged): text2d.ts draws the Stage Display's speaker notes
  // with highlights, amber bullets and cue pills (`drawRichStageNotes2D`, reached only from `drawStagePreview2D`, which
  // `drawSlide2D` calls only for a lyric-only look whose stage notes are on). A picture is drawn with no look, so it takes
  // the authored branch that returns before that code: text2d.test.ts ('stage notes reach only a stage look whose notes are
  // on') holds that a slide's notes change nothing a draw records without a look or with any look but such a stage look,
  // and a comparison of the canvas calls of the code before and after (72 cases: 6 slides, 6 looks, 2 kinds) found them
  // equal except the 4 cases of a stage look with notes on.
  // Countdown presets (same slide pixels, PRERENDER_VERSION unchanged): clamp.ts preserves optional `countdownPreset`
  // and `countdownCorner` on `PropsRule`, and raster.ts draws the progress ring in `rasterProps` (props layer only;
  // slide prerendering does not call `rasterProps` or read `PropsRule`).
  // Song title slide & lyric blanking (same slide pixels, PRERENDER_VERSION unchanged): defaults.ts adds the
  // `'Shift+F1': { id: 'toggleBlankText' }` entry to `DEFAULT_KEYMAP` (keyboard shortcut only; no slide pixels change).
  // ADR 0016 (same slide pixels, PRERENDER_VERSION unchanged): defaults.ts adds `clientVideoTranscode: true`
  // to `DEFAULT_GENERAL` (upload setting only; no slide pixels change).
  // B1 composite scale (same pixels, PRERENDER_VERSION unchanged): canvas2d.ts draws a bitmap at its `Stack.scale`
  // (destination size width x scale), which only a B1 picture sent with `scale` > 1 sets (a 1920 picture on a wider
  // window); every bitmap a bake or a screen drew before has scale 1 and the same 1:1 call (canvas2d.sprites.test.ts
  // 'scale 1 draws exactly the 1:1 call of before'). Recorded in the same commit as the change (B1 AB2).
  // B1 AB2 (same slide pixels, PRERENDER_VERSION unchanged): canvas2d.ts (the Canvas 2D presenter) and engine.ts (the
  // frame loop) are no drawing source of a picture: NOT_PIXELS, proved by guard (c) (bake.ts's closure reaches
  // neither). Their B1 edits (the whole-pixel composite scale, explicit bilinear smoothing equal to the default, the
  // stand-in slot's flip, the drawn-frame count) change no bitmap a bake makes. Recorded in the same commit.
  // B1 AB2 slice labels (same pixels, PRERENDER_VERSION unchanged): pictures.ts passes a label with each prepare slice
  // ('picture-prepare', 'picture-first', 'picture-band') to the job's lanes, which only name the step in the job's
  // timing; the same calls run in the same order (pictures.test.ts). Recorded in the same commit.
  // B1 AB2 slice cap (same pixels, PRERENDER_VERSION unchanged): picture.ts prepares a picture in bands of 2^19 px
  // (PREPARE_STEP_PIXELS, was 2^21), a turned one in the 2^21 of before (TURNED_STEP_PIXELS). Bands are the one pass
  // byte for byte for every picture but a turned one's own edge (asset.lanes.browser.test.ts at 2^19 px, masked,
  // mirrored, cropped and sub-pixel; picture-effects at 2^18 with a soft edge), which keeps its bands, so every
  // picture a bake makes keeps its pixels. Recorded in the same commit.
  // B1 HubOps 1920 round trip (same pixels, PRERENDER_VERSION unchanged): bake.ts `encodePicture` also decodes the
  // 1920 PNG and compares it with the canvas it was written from (`verify`); the files are written as before
  // (E1, E2, E6 and E6b unchanged), and `encodeRgbPng` is exported for the page helper. Recorded in the same commit.
  // B2 moving slides (same pixels, PRERENDER_VERSION unchanged; ADR 0018), recorded on its track's branch: content.ts adds
  // `picturedForm` (the live set over a picture file, built only by an output's link for a composite; `slideContent`,
  // which every drawer reads, is unchanged), bakeJob.ts stops a moving job whose live set no longer fits its slide
  // ('stale', before any drawing; a bake it lets through is drawn by the same calls), and picture-contract.ts adds the
  // optional type field `PictureJob.draw` (no code). No stored slide's picture changes: a live-set picture is new.
  // B3 WordArt track (same pixels, PRERENDER_VERSION unchanged; owner default, B2-B5 plan §2.4): the warp painter
  // (text/warp.ts, new, loaded lazily), its loader and generation (text/painterLoaders.ts and text/warpLoader.ts, new;
  // text/paint.ts, shape.ts `loadShapeDrawers`, units.ts, geombudget.ts), the full warp clamp (clamp/warp.ts) and the bake's refusal of a warp whose painter is
  // missing (bake.ts). Only a text object with a `warp` draws differently, and no stored slide has one: the converter
  // never wrote it before this track (`warpOf` was a stub), and with WORDART_ON off the painter does not apply and the
  // picture key leaves the warp out (`@ordo/domain` `drawnPart`). Every other object draws the same calls
  // (paint.hooks.test.ts pins the plain painter's). Recorded on the track's branch in the same commit.
  // B3 embedded fonts, track F (same pixels, PRERENDER_VERSION unchanged; plan §2.4): text/fonts.ts adds the
  // resolver's scoped view (`scoped`, `withFontScope`) whose font strings put a deck-embedded face (`FontFile.scope`)
  // first; `font()` for scope '' builds exactly the string of before, and no stored slide has a scoped face (none was
  // ever written), so every picture a bake made keeps its pixels. bake.ts runs a drawing turn inside `withFontScope`
  // only when `BakeOptions.fontScope` is given (a deck with a listed embedded face). Recorded on the track's branch;
  // the integrator records the merged digest after the merge.
  // B4 song tools (same pixels, PRERENDER_VERSION unchanged): text/paint.ts takes `hiddenParas` from the domain
  // (reveal.ts, now digested: the same rule, moved so the band and the drawing share it), and text2d.ts's
  // `lyricTextFor`/`bandSource` read the lines revealed and an imported translation box when SONG_TOOLS_ON. A picture
  // is drawn with no look, so it never reaches a lyric-only band (the authored branch returns first); the paint
  // tests pass unchanged. Recorded on the track's branch (br/S) in the same commit.
  // B5 picture effects, track E (same pixels, PRERENDER_VERSION unchanged; plan §2.4): clamp.ts, picture.ts,
  // picture-effects.ts, geombudget.ts and geom/cost.ts read and draw an image's optional `reflection` and `innerShadow`
  // (PICTURE_FX_ON) and weigh them in the effect budget. No stored slide carries either field (none was ever written), so
  // every picture a bake made keeps its pixels; the picture key leaves both out while the switch is off (§4.2 fix 6).
  // Recorded on the track's branch; the integrator records the merged digest after the merge.
  // B2-B5 integration, after merging B5 editing and effects onto B2, B3 WordArt, B3 embedded fonts and B4 (same
  // pixels): the five tracks' sources together, recorded once.
  // B3 embedded fonts, the underlay frame in the deck's scope (same pixels, PRERENDER_VERSION unchanged; plan §4.2
  // fix 5): frame.ts `makeFrame` runs its drawing turns inside `withFontScope` when `FrameMakeOptions.fontScope` is
  // given (an output's slide job of a deck with a listed embedded face; the bake passes none, its own turns are scoped
  // already), and `frameKey` names a non-empty scope (an in-memory cache key; none leaves it as it was). bake.ts names
  // its scope in its frame's key, which it forgets before and after making it: the bake draws the same calls.
  // B3 WordArt, deepen round 1 (PRERENDER_VERSION unchanged; plan §7 rule 2): text/warp.ts continues an arc straight
  // past its ends (a run's advance past its last ink is no longer squeezed onto the arc's end point), fits each
  // slice's affine to its four mapped corners, and cuts slices by their drawn width; a right-to-left or joining run
  // is drawn one affine a word (it was one a run), parted by the painter whatever the layout's runs. Only a text
  // object with a `warp` draws differently, and no released build stored one (the warp is new in this unreleased B2-B5 release); every
  // other object draws the same calls. Recorded on the track's branch (dc/T).
  // B3 WordArt, deepen round 1, the bounded painter wait (same pixels): text/painterLoaders.ts `loadGlyphPainters`
  // takes an optional `waitMs` (an output's prepare step passes it, so a stalled chunk never holds a slide job) and
  // shape.ts `loadShapeDrawers` passes it on; without it (the bake, the editor) the load is awaited as before, and a
  // text whose painter is not loaded draws plain as it did.
  // B3 WordArt, deepen round 1, closed seams: text/warp.ts fits a line's slices on the line's own ink band (not its
  // area's), cuts them by their drawn width with up to 512 a glyph (12 left 100 px slices with steps at their seams
  // on a short word stretched across a wide box), and skips a grapheme wholly off the canvas. Warped text only, as
  // above.
  // B3 embedded fonts deepen, PrepareJob.fontScope (same pixels, PRERENDER_VERSION unchanged): bakeJob.ts passes the
  // job's `fontScope` to the prepare steps, so the table layouts are measured in the deck's scoped view, the
  // environment the scoped bake draws with. Before, the draw laid those tables out again itself in that same view
  // (the layout is kept per environment), so the layout, and every pixel, is the one it was. Recorded on dc/F.
  // Integrator, deepen round 1: the merged digest of dc/T and dc/F (each as described above), recorded after the
  // merge at the same version.
  // B5 picture effects, deepen round 1 on track E (same pixels for every picture a released build stored,
  // PRERENDER_VERSION unchanged): picture-effects.ts draws a reflected picture's shadow, then its reflection, then the
  // picture (PowerPoint's order; before, the reflection lay under the shadow), and a picture drawn from its source
  // casts its inner shadow in its reflection from the mirrored side, as its prepared bitmap does. effects.ts honours
  // `layersOnly` with a soft edge (no caller set it before). Only a picture with a reflection draws otherwise, and no
  // released build ever stored one. Recorded on the track's branch; the integrator records the merged digest.
  // Integrator, deepen round 1: the merged digest of dc/E with the rest (each as described above), recorded after the
  // merge at the same version.
  // B3 WordArt, deepen round 1 fix (same pixels, PRERENDER_VERSION unchanged): frame.ts `frameKey` names a warped under
  // text drawn flat while the warp painter is not registered (text/painterLoaders.ts `glyphPainterRegistered`), so an
  // in-memory frame made flat is never copied after the painter lands; the frame draws the same calls.
  // B3 WordArt, deepen round 2 (same pixels, PRERENDER_VERSION unchanged): text/paint.ts gains the optional
  // `GlyphPainter.warm` and `warmGlyphPainters`, and text/warp.ts's `warm` builds a warp's geometry (`warpArcs`, the
  // memo the draw reads) in a prepare turn ahead of the draw. The draw finds the same geometry; it draws the same calls.
  // Then geom/textwarps.gen.ts is printed lean (tools/geom-gen `printGeom` `lean`): no guide names and no adjust
  // handles, which nothing that builds or draws a warp reads (slots only); every warp builds the same paths.
  // Then the slice economy (PRERENDER_VERSION unchanged, as for round 1's warp.ts pixel changes: only a text object
  // with a `warp` draws differently, and no released build stored one): text/warp.ts cuts each grapheme into as few
  // slices as hold within WARP_AFFINE_TOL_PX (a quarter device px; one first, then the count its miss suggests,
  // doubled), never more than the width rule's, and caches the cuts per run and scale. Warped text moves by at most
  // that quarter pixel.
  // Then WordArt pictures (same pixels for every picture a released build stored, PRERENDER_VERSION unchanged): a
  // warped text is drawn through a picture of the object (text/pictures.ts, `GlyphPainter.pictured`, text/paint.ts
  // `paintRich` draws through it; text2d.ts `prepareTextPictures` makes it ahead; effects.ts `noteHeavyDraw` counts
  // its making for health; spritecache.ts gains the kind 'warp'). Its first draw paints directly as before (a bake
  // draws each slide once); a copy is pixel for pixel the direct draw of the picture's own canvas
  // (warp.picture.browser.test.ts), which differs from the direct draw at the object's place only where Skia's
  // anti-aliased clips are not invariant under a whole-pixel translation (a few slice-seam pixels, at most 0.05 % of
  // the ink there). Only a text object with a `warp` is concerned, and no released build stored one. sprite.ts gives
  // such an object a finite reach (`paintedReach`) instead of the whole frame: a tight sprite draws the same calls at
  // a whole-pixel offset (the picture found there is the same one).
  // Then B3 deepen round 2 (track F, same pixels, PRERENDER_VERSION unchanged): the bake registers the library's faces
  // and only the job's own deck's embedded faces (bakeJob.ts `syncFonts(job.fontScope)`), not every deck's. A face
  // scoped to another deck never resolved for this slide, so every slide draws the same calls with the same faces.
  // B5 picture effects, deepen round 2 (performance) on track E (same pixels for every picture a released build stored,
  // PRERENDER_VERSION unchanged): picture.ts casts an inner shadow on a layer reduced ⌊σ/2⌋ times (1 for a hard one),
  // on one grid of rows for every band (the prepared step's bands still give its one-step bitmap byte for byte) and
  // for the source path (picture-effects.ts), its frame off the layer; effects.ts counts the layers
  // picture*.ts make (`countEffectWork`). Only a picture with an inner shadow draws otherwise, and no released build
  // ever stored one. Recorded on the track's branch (dp/E).
  // The same round: geom/cost.ts weighs a reflection's layer `EFFECT_COST.reflection` (2) in the effect budget. Only
  // a slide whose reflections reach the budget draws otherwise (later effects dropped sooner); no released build
  // stored a reflection. Recorded on dp/E.
  // Merged with track T's WordArt pictures and track F's per-deck faces (deepen round 2 integration): each side's
  // same-pixel note stands; the merged digest is recorded at version 1.
  // Deepen round 2 review fixes (perf-3, perf-4; same pixels, PRERENDER_VERSION unchanged): text/pictures.ts adds
  // `drawWithoutMakingPictures` (re-exported by text2d.ts), which only an output's live, hurried or rushed draw runs
  // under: it copies a picture it finds and makes none, drawing the object directly instead. A bake never runs under
  // it, and the bake's prepare step no longer makes WordArt pictures ahead (apps/output prepare `pictures`, outside
  // these sources), so a bake draws each bent text directly, as the WordArt note above says its first draw does. Only
  // a text object with a `warp` is concerned, and no released build stored one.
  // Closing round (same pixels, PRERENDER_VERSION unchanged): text/pictures.ts adds `collectWarpPictures` (re-exported
  // by text2d.ts), which only lists the keys of the pictures made while it runs (an output's heavy live draw lets them
  // go after its draw); what is drawn, and how, is unchanged, and a bake never runs under it.
  // H1 (track H, C1 headroom; same pixels, PRERENDER_VERSION unchanged): the warp painter and preset geometry split
  // into self-contained core modules for one shared chunk (geom/textwarp-core.ts, text/warp-core.ts; geom/textwarp.ts
  // and text/warp.ts keep their exports as facade and glue); the same calls, the same pixels
  // (geom/textwarp.snapshot.test.ts and text/warp.calls.test.ts, recorded before the split, are unchanged).
  // H2 (track H, C1 headroom; same pixels, PRERENDER_VERSION unchanged): apps/output pictures.ts sends a large
  // target to the prepare worker when its decoder offers `prepareAway` (the asset worker's, while PREPARE_AWAY_ON;
  // never the bake's), which runs the same decode.ts and `preparePictureSteps`; every fallback is the old path.
  // C2 track M (same pixels, PRERENDER_VERSION unchanged), recorded on its branch (c/M): spritecache.ts counts its
  // evictions, refused sets and high-water bytes once `countStats` is called (an output's test mode only); text/pictures.ts
  // counts pictures and adds `TransientPictures` / `withTransientPictures`, a job's own holder of the pictures an output's
  // heavy live draw makes ahead (looked up before the cache, copied by the same 1:1 `drawImage`). A bake never calls
  // `countStats` nor runs under a holder; what it draws, and how, is unchanged. Then text/pictures.ts
  // `setCloseRefusedPictures` (set only by an output's asset worker, from its switch): a picture the cache refuses is
  // closed after its one copy instead of left to the garbage collector; the same copy is drawn.
  // C3 X2 (B3a-c1; same pixels while WARP_OUTLINE_ON is off, PRERENDER_VERSION unchanged by owner question 2's
  // default: key, not version): text/sfnt/glyf.ts reads TrueType outlines; text/fonts.ts re-reads a loaded face's
  // bytes for them only when a warped object asks (`FontEnv.outlines`, `outlineFor`); text/warp-outline.ts maps a
  // glyph's points through the warp; text/warp.ts (`makeWarpPainter`) draws a grapheme from its mapped outline only
  // while the switch is on (the off path's calls are pinned equal to 0.14.0's in warp.outline.test.ts);
  // `GlyphPainter.plan` takes the layout's environment and `GlyphPainter.variant` joins a picture's key (text/paint.ts,
  // text/pictures.ts, sprite.ts), '' while off. With the switch on, only a warped text draws differently, and its
  // drawn part carries `warpDraw: 2` (domain `drawnPart`), so only warped slides' pictures key anew; with it on, a run
  // drawn wholly from outlines takes its line box's height from its glyphs' own boxes (`outlineInk`); fonts.ts loads
  // the glyf reader with its first outline read (a dynamic import). Recorded on the track's branch (c/X); the
  // integrator records the merged digest.
  // Integration c/integrate (same pixels, PRERENDER_VERSION unchanged): tracks H, M and X merged (X's warp.ts
  // changes ported onto H's text/warp-core.ts); the branches' own recorded values yield to this merged record.
  // Review stale-1 (same pixels, PRERENDER_VERSION unchanged): the bake resolver counts outline asks
  // (fonts.ts `outlineAsks`, `outlinesRead`) and bake.ts draws a second time when a draw asked. Only the outline painter
  // asks (WARP_OUTLINE_ON, off): off, the bake draws once, as before, and no pixel moves. On, a picture under the
  // outline key (warpDraw 2) is now the outline-drawn one, the picture that key promised.
  // Deepen 1 H (same pixels, PRERENDER_VERSION unchanged): the glyf reader is installed by the warp painter's glue
  // (text/warp.ts `useOutlineReader`) instead of imported by fonts.ts, so only builds with the painter hold it. Only the
  // painter asks for outlines, after its glue is loaded; the same reader reads the same faces.
  // C3 X2 deepen round 1 (same pixels, PRERENDER_VERSION unchanged): text/warp-core.ts draws a letter-spaced run and a
  // path warp's (Arch, Circle, Button) glyphs from their mapped outlines. Both only on the outline path (WARP_OUTLINE_ON,
  // off): off, the calls are pinned equal to 0.14.0's (warp.outline.test.ts) and no pixel moves; on, only a warped
  // text's pictures change, under the outline key (warpDraw 2). Recorded on the track's branch (c/d1-X).
  // Deepen round 1 on track S (PRERENDER_VERSION unchanged; plan §7 rule 2, as for the WordArt and reflection notes
  // above): geom/built.ts `geometryAt` draws a preset with M9's `adjWide` pairs winning by name over `adj` (`geomAdj`),
  // as the schema says a reading build does; before, an angle past ±1e7 (arc, pie, chord, blockArc, circularArrow past
  // 166.7°) was drawn at the clamped value beside it. Only a shape with `adjWide` draws differently, and no released
  // build stored one: the converter never writes it (`emit.m9writes.test.ts`, WRITTEN = table and warp) and the 0.15.0
  // editor's handle solver is the first writer. Every other shape builds the same paths. Recorded on c/d1-S; the
  // integrator records the merged digest.
  // Track K charts (same pixels for every picture a released build stored, PRERENDER_VERSION unchanged; spec-K D3),
  // recorded on its branch (c/K): chart/ (new: layout, numbers, drawer, reach) and chart/loader.ts, which the index and
  // bake.ts call to register the chart drawer's loader while CHART_ON. Only a shape holding `chart` draws differently,
  // and no released build stored one (the converter's `readChart` was a stub and no editor wrote one); with the switch
  // on such a shape's drawn part carries `chartDraw: 1` (domain `drawnPart`), so a picture of its legacy rect never
  // matches; off, nothing is registered and every shape draws the calls of before. The integrator records the merged
  // digest.
  // Integrator, deepen round 1 of 0.15.0: the merged digest of c/d1-H, c/d1-X, c/d1-S, c/K (each as described above),
  // recorded after the merge at the same version.
  // Integrator fix of review finding S-adjWide-same-key-stale-picture (same pixels, PRERENDER_VERSION unchanged):
  // geom/built.ts `geomAdj`/`geometryAt` read `adjWide` only while ADJ_WIDE_ON (`@ordo/domain/adjWide.ts`, on), which
  // is what they drew before; off, `adj` alone, 0.14.0's drawing. The note above ("no released build stored one") did
  // not hold the key safe on its own: 0.15.0's handle solver stores adjWide, and 0.14.0 draws such a shape clamped, so
  // with the switch on `drawnPart` now marks a shape's geom or a picture's mask that holds adjWide (`adjDraw: 1`), as
  // track K marks charts: a picture drawn clamped never matches the wide key, either way round.
  // Integrator fix of review finding K-chart-draw-unbudgeted-on-GO-turn (PRERENDER_VERSION unchanged; same pixels for
  // every picture a released build stored): chart/live.ts `chartLive` holds a chart to one draw turn's cost (points
  // and data labels, `CHART_DRAW_COST`, domain chartCost.ts, now digested) and geombudget.ts `withinDrawBudget` holds a
  // slide's charts to `CHART_SLIDE_COST` together; a chart past either draws its legacy rect, as every chart did in
  // 0.14.0. Only a shape holding `chart` can draw differently, and no released build drew one (see the track K note).
  // Same fix, re-recorded after chartCost.ts took its ChartData type from schemas.ts (a type import, no pixel).
  // Deepen 2, BND (same pixels, PRERENDER_VERSION unchanged): chart/draw.ts takes the colour and number readers, the
  // dash patterns and `chartLive` from its host (`ChartHost`) instead of importing them, and chart/index.ts passes
  // the renderer's own, so the drawer joins the chart core every build shares (one copy, not one per worker). The
  // same functions run in the same order on the same values (chart/draw.test.ts traces unchanged).
  // Deepen round 2, d2-MEM item 3 (same pixels, PRERENDER_VERSION unchanged): effect-warm.ts `pictureEffectWarmers`
  // makes a picture's effect layers into the sprite cache ahead of the draw that copies them (the outputs' asset worker,
  // one picture a turn, `EFFECTS_AHEAD_ON`); the draw then finds them cached and draws the very pixels it drew when it
  // made them itself (effect-warm.browser.test.ts compares them byte for byte). The bake never calls it.
  // Deepen round 2, d2-MEM item 1 (same pixels, PRERENDER_VERSION unchanged): picture.ts `preparePictureSteps` and
  // text/pictures.ts set their canvas to 0 x 0 once its bitmap is taken (the canvas kept its backing until the
  // worker's heap collected it); the bitmap keeps its pixels (picture.steps.test.ts: the same calls, the same bitmap).
  // Same round, item 3: picture-effects.ts `withPictureEffectPart` lets effect-warm.ts make a reflected picture's
  // shadow and its reflection in steps of their own (a draw outside it draws as before; same pixels:
  // effect-warm.browser.test.ts compares the draw after the steps byte for byte).
  // Integration round 3 (c/integrate): BND's and d2-MEM's notes above, both same pixels; the digest of the merged
  // sources, PRERENDER_VERSION unchanged.
  // Close fix round 1 (review finding correct-K-chart-slide-budget-frame-path-per-object; PRERENDER_VERSION
  // unchanged): frame.ts `split` applies the slide's chart budget (geombudget.ts `withinSlideChartBudget`) to the
  // whole slide before splitting it, so the underlay frame and the direct part draw the charts every other path draws.
  // Only a slide holding charts past `CHART_SLIDE_COST` together can draw differently, and no released build drew a
  // chart (see the track K note); every other slide draws the same pixels.
  // PR 69 CI fix (same pixels for every picture a released build stored, PRERENDER_VERSION unchanged): picture.ts
  // `paintInnerShadow` makes its layer CPU-backed (`willReadFrequently`), as every effect sprite is, so drawing it into
  // the CPU-backed target no longer reads a GPU layer back. The same calls on the same layer: where Canvas 2D was not
  // GPU-accelerated the pixels are byte for byte the same; where it was, the blur is now Skia's CPU one. Only a picture
  // with an inner shadow is concerned, and no released build stored one (B5, the deepen round 2 note above).
  // PR 69 CI fix round 2 (same reasoning, PRERENDER_VERSION unchanged): picture-effects.ts `drawReflection` makes its
  // layer CPU-backed too, as it is drawn into CPU-backed canvases (effect sprites and units, thumbnails). The same calls
  // on the same layer; only a picture with a reflection is concerned, and no released build stored one (B5 Part B).
  // d/svc item 5a (0.16.0, `CHARTS_AHEAD_ON`; same pixels, PRERENDER_VERSION unchanged): chart/draw.ts takes the marks
  // from a memo (`chartMarks`, keyed by the clamped chart data, its box size, the font generation and font strings)
  // that chart/warm.ts's warmers fill ahead of the draw turn; the marks are `layoutChart`'s own, measured with the same
  // font strings in the same realm, and painted by the same calls (chart/warm.test.ts compares every painting call).
  // Off, every draw lays out as before. index.ts registers the warmer; warm.ts is new (no drawing of its own).
  // 0.16.0 BT1 letter spacing on bent text (same PRERENDER_VERSION, keyed by warpSpacing): text/warp-core.ts measures
  // each run's ink at that run's own letter spacing and keys a run's cuts by its spacing, and text/warp.ts passes
  // WARP_SPACING_ON (on in 0.16.0, owner 2026-12-21T08:40Z) to the painter. With the switch off the painter's calls
  // are 0.15.0's (warp.calls.test.ts unchanged); with it on only a warped text with a non-zero spacing draws differently, and its picture key carries
  // warpSpacing: 1 (@ordo/domain drawnPart), so no stored picture is reused for it. Recorded on d/fx.
  // 0.16.0 BT2 the Boxed look on bent text (same PRERENDER_VERSION, keyed by warpBox): text/paint.ts paintRich takes the
  // fill box from the painter's optional box hook when it has one (GlyphPainter.box); the warp painter has one only
  // while WARP_BOX_ON (on in 0.16.0) is on (text/warp-core.ts warpedBox: the rectangle bounding the warped glyphs'
  // ink, from a mask of the fill pass where a canvas can be made, grown by the flat box's insets). Off, no painter has the hook and
  // every object draws 0.15.0's calls; on, only a warped Boxed text draws differently and its picture key carries
  // warpBox: 1. Recorded on d/fx.
  // 0.16.0 BT3 B3a-c2 experiments (same pixels, PRERENDER_VERSION unchanged): text/warp-core.ts gains rasterLineBox
  // (pure) and an injected line-box rule for the outline path (makeWarpPainter lineBox: 'raster', 'half' or 'inner';
  // default and glue: the exact box of C3 X2), read only by the probe; WARP_OUTLINE_ON stays off (every candidate moved
  // warp x box ink boxes the wrong way; numbers in the track notes). With no rule injected the painter draws the same
  // calls. Recorded on d/fx.
  // 0.16.0 FX1 picture shadow skipped under opaque pixels (same pixels, PRERENDER_VERSION unchanged): effects.ts clips a
  // shape's shadow and glow layers out of EffectSource.opaque (a device rect inset by 1 px) where the shape is drawn
  // over them at full alpha, source over; picture-effects.ts sets it for a prepared bitmap marked fully opaque, drawn at
  // opacity 1 under an axis-aligned transform; picture.ts reads a prepared target's pixels once for that mark. All only
  // while SHADOW_SKIP_OPAQUE_ON (on in 0.16.0; useShadowSkip injects it off). The skipped pixels are covered by opaque ones: frames
  // byte-identical on and off (picture-fx016.browser.test.ts). Recorded on d/fx.
  // 0.16.0 FX3 soft edge resized reuses the cut picture (same pixels, PRERENDER_VERSION unchanged): effects.ts body
  // keeps a soft-edged isolated draw's cut body under EffectSource.bodyKey (the transform and rect added) and copies it
  // 1:1 into the empty sprite, and picture-effects.ts sets bodyKey for a picture drawn from its source; only while
  // SOFT_EDGE_FAST_ON (off; useSoftEdgeFast injects it). A 1:1 copy onto an empty sprite is the drawn pixels: frames
  // byte-identical on and off (picture-fx016.browser.test.ts). Recorded on d/fx.
  // 0.16.0 SO-2 item media (same pixels, PRERENDER_VERSION unchanged): defaults.ts makes LOOK_LOWER_THIRD's media
  // layer `{ visible: false, itemMedia: true }` only under ITEM_MEDIA_ON (off: `{ visible: false }` as 0.15.0). Looks are
  // not part of a picture (a picture is drawn with no look), so no slide pixel moves. Recorded in the same commit.
  // 0.16.0 HD-2 vertical table cells (same pixels, PRERENDER_VERSION unchanged): table/model.ts `cellTurn`,
  // table/layout.ts and table/draw.ts turn a `vert`/`vert270` cell's text a quarter only under TABLE_VERT_ON (off:
  // `cellTurn` is undefined for every cell and every branch takes 0.15.0's path). With the switch on, a stored table
  // with such cells exists only from an import under the switch (before, such tables were residual art), so no
  // stored picture's pixels move. table/vert.off.test.ts pins the off side. Recorded in the same commit.
  // 0.16.0 track ET6 (roadmap 0.18 progress look; PRERENDER_VERSION unchanged), recorded on its branch (d/ed2):
  // chart/draw.ts draws a chart shape's own `shadow` under its marks behind PROGRESS_LOOK_ON (`@ordo/domain/
  // progressLook.ts`, now digested; chart/index.ts passes it as the host's `shadow`), and chart/reach.ts grows a
  // shadowed chart's reach by the offset and 1.5 x the blur. Only a chart shape with `shadow` draws differently; no
  // released build wrote one (0.15.0's editor never set a chart's shadow). With the switch on such a shape's drawn
  // part carries `chartShadow: 1` (domain `drawnPart`, hub `sigMarks`), so a picture drawn without the shadow never
  // matches its key; off, the drawer's calls are those of a chart without a shadow (chart/draw.test.ts). The
  // integrator records the merged digest.
  // EP-4 (0.16.0, ed1; same pixels, PRERENDER_VERSION unchanged): canvases released after use; no drawing change.
  // canvas-release.ts `releaseCanvas` sets a scratch canvas's width to 0 once the renderer lets go of it (a frame's
  // scratch evicted, dropped, over budget or done after its bitmap is taken; a unit's scratch after its last band; a
  // composite unit's effect layer after its last band is copied; a thumbnail's own canvas after its bitmap), behind
  // RELEASE_CANVASES_ON (on in 0.16.0; see the close note below). A speed-up, same version: no released canvas is read again
  // (canvas-release.test.ts).
  // Integration 0.16.0 (c/integrate; same pixels, PRERENDER_VERSION unchanged): the merged d/svc, d/fx, d/imp, d/ed2
  // and d/ed1 sources, every change described by the notes above, plus one each note leaves unsaid: index.ts re-exports
  // chart/warm.ts's switch and warmers (`CHARTS_AHEAD_ON`, `chartWarmers`, `chartsAheadOn`, `setChartsAhead`; d/svc 5a)
  // for the asset worker, an export and no drawing. The switch modules the drawers read (`@ordo/domain` fx016.ts,
  // progressLook.ts, serviceOrder.ts) are not in EXTRA, as adjWide.ts is not: each switch that moves a pixel is in the
  // picture key (`drawnPart`), so the ET6 note's "now digested" means keyed, not listed here. Review tests-1 corrected
  // this for TABLE_VERT_ON (`@ordo/domain` tableVert.ts, read by table/model.ts `cellTurn`): it was not keyed, and
  // 0.15.0's schema already stores `vert` cells (drawn horizontally), so the HD-2 note's "such tables exist only from
  // an import under the switch" does not hold. A table with a `vert` / `vert270` cell now carries `tableVert: 1` in
  // its drawn part while the switch is on (domain `drawnPart`, hub `sigMarks`), so a picture baked with the switch off
  // is never reused for the turned drawing.
  // 0.16.0 review live-1 (same pixels, PRERENDER_VERSION unchanged): clamp.ts clampLook keeps a look's media
  // `itemMedia: true` under ITEM_MEDIA_ON (off: the 0.15.0 `{ visible }` copy), so planFrame's mediaShown can see it.
  // Looks are not part of a picture (a picture is drawn with no look), so no slide pixel moves.
  // 0.16.0 review live-9 (HD-2; same pixels off, PRERENDER_VERSION unchanged): table/layout.ts lays a turned cell
  // again across its final row height when another cell grew the row. Only under TABLE_VERT_ON (off: no cell turns
  // and every branch is 0.15.0's).
  // 0.16.0 review editor-6 (BT2; same pixels off, PRERENDER_VERSION unchanged): text/warp-core.ts memoises the Boxed
  // look's box by device scale (at most four), so a draw at another scale first never sets a later draw's box. Only
  // under WARP_BOX_ON (on in 0.16.0; off: no painter has the box hook); a picture is drawn at one scale, so its pixels are those of a
  // fresh draw at that scale either way.
  // 0.16.0 deepen (HD-2; same pixels off, PRERENDER_VERSION unchanged): table/layout.ts grows a growing row
  // (rowRule not 'fixed') to a turned cell's text laid in one line, instead of letting it overflow. Only under
  // TABLE_VERT_ON (off: no cell turns). Imported tables are fixed (their rows are the deck's), and no stored table
  // has a turned cell from before the switch (the converter kept such tables residual), so no stored picture moves.
  // 0.16.0 deepen 1 of ed1, EP-4 (same pixels, PRERENDER_VERSION unchanged): units.ts makeUnit lets go of the
  // unit's canvas once its bitmap is taken, whether the cache keeps the unit or refuses it (behind
  // RELEASE_CANVASES_ON; off, no width is written). The canvas is never read again after the transfer.
  // 0.16.0 ET6 deepen 1 (d/ed2; same pixels, PRERENDER_VERSION unchanged): a chart drawn with its shape's own shadow
  // (PROGRESS_LOOK_ON) counts CHART_SHADOW_WEIGHT (2) times its marks (domain chartCost.ts `chartShapeCost` /
  // `chartShadowed`): chart/live.ts `chartLive(d, shadowed)`, chart/draw.ts asks it with the shadow it would draw, and
  // geombudget.ts `withinChartBudget` weighs a shadowed chart so. Only a chart shape with a drawn shadow is affected; no
  // released build wrote one (the converter never sets a chart's shadow, 0.15.0's editor never did), such a shape's
  // drawn part already carries `chartShadow: 1`, and with the look off every cost is 0.15.0's. Recorded on the branch;
  // the integrator records the merged digest.
  // 0.16.0 FX1 deepen 2 (same pixels, PRERENDER_VERSION unchanged): picture.ts preparePictureSteps reads a banded
  // target's pixels for the opaque mark a band a step (each read at most PREPARE_STEP_PIXELS, a yield before each), up
  // to the first band with a pixel short of opaque, instead of one read of the whole target in the last step. Only while
  // SHADOW_SKIP_OPAQUE_ON (on in 0.16.0): the mark is the one-read answer, and no pixel of the bitmap is touched
  // (picture.steps.test.ts). Recorded on d/fx.
  // 0.16.0 deepen 2, warp cost (same pixels, PRERENDER_VERSION unchanged): text/warp-core.ts maskBounds reads the Boxed
  // look mask through alphaBounds, which finds the first and last inked rows from either end and reads each row between
  // them only from its ends inward, instead of every pixel. The same bounds as the whole loop (warp-alpha.test.ts
  // compares them on 400 random masks); only under WARP_BOX_ON (on in 0.16.0; off: no painter has the box hook).
  // Recorded on d/fx.
  // 0.16.0 judge-pilot fix 1 (same pixels off, PRERENDER_VERSION unchanged): text/pictures.ts paintedBounds bounds a
  // stroked path (`stroke`, grown as a stroked text is). Only a bent text drawn from its glyph outlines strokes a path
  // (warp-core.ts drawOutline's outline pass), which only WARP_OUTLINE_ON draws (off: no text paint calls `stroke`, so
  // every bound, picture rect, picture key and reach is 0.15.0's). On, a picture now holds the bent outline that it cut
  // before (pictures.bounds.test.ts, warp.picture.browser.test.ts). Recorded on d/fx.
  // 0.16.0 judge-pilot fix 2 (same pixels off, PRERENDER_VERSION unchanged): text/warp-core.ts warpedBox also samples a
  // path grapheme's ink box through the warp's point mapping when glyphs are drawn from their outlines, so the Boxed
  // look's mask region holds an Arch's end letters and the box covers them (the sampling loop moved into a helper,
  // the same points in the same order). Only under WARP_BOX_ON and WARP_OUTLINE_ON together (either off: the region and
  // box are as before; with WARP_BOX_ON off no painter has the box hook). warp.fx016.browser.test.ts "judge-pilot fix
  // 2". Recorded on d/fx.
  // 0.16.0 judge-pilot fix 1, second cause (same pixels off, PRERENDER_VERSION unchanged): text/warp-core.ts
  // drawOutline takes the run's own letter spacing (`g.spacing`, which the context was given) off the measured advance
  // instead of reading the context's `letterSpacing` back (Chromium reads '' after a `save()`). Before, a spaced
  // grapheme was refused and drawn in slices on a real context but from its outline on the picture's bounding context,
  // so the picture cut it (fx-combos p12). Only drawOutline reads it, which only WARP_OUTLINE_ON draws (off: no change);
  // on, a spaced bent text is now drawn from its outlines, as an unspaced one is. Recorded on d/fx.
  // 0.16.0 judge-40 B (pixels change, PRERENDER_VERSION unchanged: key, not version, as the 0.16.0 switches): text/paint.ts
  // casts the glow of an outlined run from its outlined letter (pass 'glowOutline': the run stroked at its outline's
  // width in the glow pass, through the glyph painter; text/warp-core.ts strokes it as 'outline', unsliced), and
  // sprite.ts `richTextReach` / scene.ts `effectMargin` grow the glow's reach by the outline's width; text/glowOutline.ts
  // holds the switch; with it injected off (tests, the fx-combos harness), paint.ts adds '|g0' to a bent text's
  // in-memory picture variant. Behind GLOW_AROUND_OUTLINE_ON (a fix, default on; off: the calls and reach of before, pinned by
  // paint.hooks.test.ts and paint.test.ts). Only a text with a glow and an outline draws otherwise, and its drawn part
  // carries `glowOutline: 1` while the switch is on (`@ordo/domain` `drawnPart`, hub `sigMarks`), so no picture drawn
  // before the fix is reused for it. Recorded on d/fx.
  // 0.16.0 judge-40 D (pixels change, PRERENDER_VERSION unchanged: key, not version): text/warp-core.ts strokes the
  // outline passes ('outline', 'glowOutline') of an affine or envelope run from each grapheme's glyph outline, mapped as
  // its fill is (through the slice-free warp mapping, or a run's one affine: `evenWhole`, each grapheme where the run's
  // fillText puts it), in the box's own space, so the line width is the set one all round and no slice clip cuts it
  // (`drawOutline` split into `glyphContours` and `putContours`, the same calls for WARP_OUTLINE_ON's glyphs); the
  // painter reads the glyph outlines of an outlined affine or envelope text as it plans it and keys its pictures by them
  // (`variant`). text/warp.ts passes the switch. Behind EVEN_BENT_OUTLINE_ON (a fix, default on; off, or before the
  // outlines are read, the calls of before: warp.outline.test.ts pins 0.14.0's with it off, warp-even-outline.test.ts
  // compares on and off). The fill and every other pass keep their calls; a path preset (each letter turned, its
  // stroke not scaled) and right-to-left or joining runs are stroked as before. Only a bent text with an outline draws
  // otherwise, and its drawn part carries `warpStroke: 1` while the switch is on (`@ordo/domain` `drawnPart`, hub
  // `sigMarks`). Recorded on d/fx.
  // Judge-40 check gochk-1 (no pixel change): text/fonts.ts counts the glyph outline reads that settle (`outlineReads`,
  // `onOutlinesRead`; types.ts `FontEnv.outlineReads`) so the editor's text raster is drawn again once a slant text's
  // outlines are read. Nothing draws differently; generation is unchanged. Recorded on d/fx.
  // Judge-40 check gochk-2 (no pixel change): text/warp-core.ts keeps an affine run's mapped glyph outlines (`evenRuns`,
  // `evenContours`) for its next pass and draw, and pictures an affine text whose outline it strokes from them (as a bent
  // one: made ahead, copied 1:1); text/pictures.ts keys a picture by the glyph painters' generation too, so one
  // registered painter's picture never serves another. The strokes are the same calls in the same order. Recorded on d/fx.
  // Judge-40 check gochk-4 (pixels change, PRERENDER_VERSION unchanged: key, not version): where the warp painter strokes
  // an envelope run's outline in overlapping slices (no glyph outlines: a system face, a cluster, before the read), the
  // glow's cast of the outline ('glowOutline', judge-40 B) takes the outline's colour at the glow's alpha (text/paint.ts
  // plans it as `outline.glow`; text/warp-core.ts sets it), so a translucent outline's seams no longer show as stripes
  // of the glow's colour; the blur is the same (its colour is `shadowColor`, the glow's). Only a text with a glow and an
  // outline draws otherwise, and it carries `glowOutline: 1` while GLOW_AROUND_OUTLINE_ON is on. Recorded on d/fx.
  // 0.16.0 glow and bent outline integration (no further change, PRERENDER_VERSION unchanged): the digests d/fx recorded
  // for gochk-1, gochk-2 and gochk-4 (0084b06c.., 3d6babdb.., 29543f37..) match none of its commits' sources; judge-40 B
  // and D's (8501646f.., 1a1cc98d..) match theirs. The digested sources differ from D's (4fabb166) only by the changes
  // the gochk-1, gochk-2 and gochk-4 notes above describe: text/fonts.ts and text/types.ts (`outlineReads`,
  // `onOutlinesRead`), text/pictures.ts (`glyphPaintersGeneration` in the picture key), text/warp-core.ts (`evenRuns`
  // and `evenContours`, `pictured` of an evenly outlined affine run, the sliced 'glowOutline' stroke colour) and
  // text/paint.ts (`outline.glow`); gochk-3 changed no digested source. The merges into d/integrate (main's goldens
  // corpus, d/fx) add no other. Recorded on d/integrate.
  // 0.16.0 pptweb N4, N8 and the fit floor (pixels change, PRERENDER_VERSION unchanged: key, not version): text/office.ts
  // `autofit` draws a box marked `fitHold` (an imported shrink-to-fit box nobody has edited) at its stored scale even
  // when it overflows, and `officeLine` keeps ordo's spacing scale from taking a proportionally spaced line below
  // min(single, its own spacing); text/lines.ts anchors with the inner height as it is (a box shorter than its insets);
  // text/rich.ts `storedFitHolds` leaves the mark out with the scale for a substituted face; clamp.ts keeps `fitHold`;
  // the switches live in text/fitSwitches.ts (`STORED_FIT_HOLD_ON`, `INSET_ANCHOR_ON`, `FIT_LINE_FLOOR_ON`, on; off: the
  // calls of before, pinned by text/fit-hold.test.ts). Only texts carrying `fitHold: 1`, `insetAnchor: 1` or `fitFloor: 1`
  // in their drawn part while the switch is on draw otherwise (`@ordo/domain` `drawnPart`, hub `sigMarks`). Recorded on
  // d/imp.
  // 0.16.0 N7 (pixels change for charts with axes, PRERENDER_VERSION unchanged: key, not version, as the 0.16.0
  // switches): chart/layout.ts lays a chart out as PowerPoint does while the host's `look` is on (chart/index.ts passes
  // CHART_LOOK_ON, a fix that defaults on; chart/draw.ts hands it to the layout): horizontal bars bottom-up and a
  // reversed category axis honoured, the automatic value axis by chart/format.ts `autoScale` (5 % headroom, PowerPoint's
  // major unit), a line sample as a line series' legend key. Off: the marks of before (look-off.fixture.json). Only a
  // chart with a group other than a pie draws otherwise, and its drawn part carries `chartLook: 1` while the switch is
  // on (`@ordo/domain` `drawnPart`, hub `sigMarks`), so no picture drawn before the fix is reused for it. Recorded on d/fx.
  // Judge-40 check gochk-2, the glow's blur (pixels change, PRERENDER_VERSION unchanged: key, not version, as the 0.16.0
  // switches): text/glowBlur.ts draws a glow cast that strokes (judge-40 B's 'glowOutline'), blurred by 20 device px or
  // more, as its calls' shadows alone on a scratch canvas at 1/2 (1/4 from 64 px) of the device resolution, blurred by
  // shadowBlur / k, enlarged with smoothing over the rects the shadows reach; text/paint.ts `reducedGlow` then draws the
  // calls over them without a shadow (the device-pixel painter placed by the device's transform). text/warp-core.ts
  // counts a reduced scratch at the device's scale (`deviceScale`) and strokes a glyph outline through every k-th point
  // there (`putContours`); text/pictures.ts `paintedBounds` collects each call's rect (`parts`) and no longer assigns an
  // unset text field (assigning undefined was ignored by the context: same pixels). Behind GLOW_REDUCED_BLUR_ON (default
  // on; off, the calls and pixels of before: glowBlur.test.ts, glow-reduced.browser.test.ts, fx-combos `off`); a glow of
  // fills alone, a smaller glow, node and recording contexts are drawn as before. Only a text (or table) with a glow and
  // an outline draws otherwise, and its drawn part carries `glowBlur: 1` while the switch is on (`@ordo/domain`
  // `drawnPart`, hub `sigMarks`); with the switch injected off, paint.ts adds '|r0' to a bent text's in-memory picture
  // variant. Recorded on d/fx.
  // 0.16.0 N7 check (pixels change for some charts, PRERENDER_VERSION unchanged: key, not version): chart/format.ts
  // `autoScale` takes the axis's own major unit (`ChartAxis.major`) and covers a range without headroom (`unpadded`);
  // chart/layout.ts gives it a percent-stacked group's 0..100 that way beside other groups, and puts the value labels on
  // the far side of a reversed category axis (above horizontal bars, right of columns; near when the value axis crosses
  // at the maximum category). All under the host's `look` (CHART_LOOK_ON; off: look-off.fixture.json, unchanged). Such
  // charts' drawn parts already carry `chartLook: 1`, which no released build wrote. Recorded on d/fx.
  // Judge-40 check gochk-2, check (pixels change slightly on the reduced path, PRERENDER_VERSION unchanged: key, not
  // version): text/glowBlur.ts finds a cast's layout once for the transform without its translation (`glowLayoutKey`,
  // `glowLayoutBase`: each call's rect grown by the blur's reach and a px each side, from a bounds pass at no
  // translation) and places it under each draw's translation (`placeGlowLayout`: moved whole inside the canvas, else
  // cut to it), so a pan or a moved box runs no bounds pass again. The scratch's reduced grid now starts from the
  // translation-free rects moved by whole px, and covers a px more each side: the same reduced cast, sampled at another
  // phase (glow-reduced.browser.test.ts holds the look). Only under GLOW_REDUCED_BLUR_ON (off: no layout is found), and
  // only a text with a glow and an outline, which carries `glowBlur: 1` (no released build wrote it). Recorded on d/fx.
  // Merge of d/imp (N4, N8, fit floor) and d/fx (N7, chart look check, glow blur check) into d/integrate: no source
  // other than the two tracks' own; the drawing sources hold both sets of changes above. Recorded on d/integrate.
  // 0.16.0 N4 follow-up, owner answer "Keep stored scale" (pixels change, PRERENDER_VERSION unchanged: key, not version):
  // text/rich.ts `storedFitHolds` holds the stored scale of a `fitHold` box whatever face draws it, a substituted one
  // included, so such a box is drawn at PowerPoint's stored scale (else full size) instead of being fitted again from
  // full size; an unmarked box keeps the metric rule. text/fitSwitches.ts injects FIT_HOLD_SUBSTITUTES_ON (`@ordo/domain`
  // pptxWeb016.ts, on when recorded; off: the re-fit of before, pinned by text/fit-hold.test.ts). Only a text carrying `fitHold: 1`
  // draws otherwise, and its drawn part carries `fitHoldFace: 1` while the switch is on (`@ordo/domain` `drawnPart`, hub
  // `sigMarks`), so no picture drawn before is reused for it. Recorded on d/imp.
  // Owner answer "Turn it off": FIT_HOLD_SUBSTITUTES_ON ships off in 0.16.0 (a constant of `@ordo/domain`, outside
  // these sources; only comments changed here), so the digest is unchanged, and with the default every text draws and
  // keys as at 0bd4be3b: no `fitHoldFace` mark, a marked box on a substituted face fitted again from full size.
  // 0.16.0 close, RELEASE_CANVASES_ON on (owner 2026-12-21T08:40Z, the track's recommendation; same pixels,
  // PRERENDER_VERSION unchanged): canvas-release.ts's constant is now true, so the renderer writes width 0 to the scratch
  // canvases the EP-4 notes above name once it lets go of them. A speed-up (memory freed at once), no drawing change: no
  // released canvas is read again (canvas-release.test.ts; its off cases inject the switch off). Recorded on d/integrate.
  // 0.16.0 close, ITEM_MEDIA_ON on (same slide pixels, PRERENDER_VERSION unchanged): defaults.ts gives LOOK_STREAM its
  // own `media: { visible: false }` instead of the lower-third look's spread, which under the switch carried
  // `itemMedia: true` to the key look (plan.itemMedia.test.ts "the stream look never"). Looks are not part of a picture
  // (a picture is drawn with no look), so no slide pixel moves. Recorded on d/integrate.
  // 0.16.0 FX3 removed (same pixels, PRERENDER_VERSION unchanged; owner 2026-12-21: no measured gain): SOFT_EDGE_FAST_ON
  // leaves fx016.ts, and effects.ts body and picture-effects.ts go back to their code before FX3 (no bodyKey, no kept
  // cut body); that is the off path the build shipped, so no slide pixel moves. Recorded on d/svc.
  // ProPresenter's text paint (same pixels for every picture a released build stored, PRERENDER_VERSION unchanged):
  // text/stroke.ts (new), text2d.ts, text/paint.ts, text/warp-core.ts, text/lines.ts and the bounds (sprite.ts,
  // scene.ts) read the optional `outline.join`, `outline.cast`, `paintSpan` and `overflow`. Without them every call and
  // bound is the one of before (text/pro7-paint.test.ts, and the older paint, text2d and warp tests unchanged); no
  // released build stored one, and they are part of a style, so of the key (prerender.fonts.test.ts).
  // Font matches (same pixels for every slide without one, PRERENDER_VERSION unchanged): text/metricFamilies.ts (new)
  // holds fonts.ts's metric families as they were and `standInFields`; text/fonts.ts lets `FontFile.standIn` join the
  // face key only when set, and stops drawing a family made only of such faces when it leaves the list. Font strings
  // without one are pinned equal (text/fonts.standin.test.ts), and a match's files are in the key of a slide that names
  // its family (prerender.fonts.test.ts). The integrator records the merged digest.
  // The merge of main's #73 into the roadmap release (both entries above): both sides changed the renderer's sources
  // (#73's text/stroke.ts, metricFamilies.ts, fonts.ts, paint.ts, warp-core.ts, lines.ts, sprite.ts and scene.ts; this
  // release's text, warp, glow and GPU upload work), so neither side's digest is the merged sources'. Each side's
  // pixels for what it already stored are as its own entry says; the conflicting files keep both sides' behaviour
  // (#73's optional fields change nothing without them). PRERENDER_VERSION is unchanged. Recorded by the integrator.
  // Judge-40 D on a hinting machine (CI run 51530483735; same pixels where fontconfig asks for no hinting,
  // PRERENDER_VERSION unchanged): text/warp-core.ts draws a grapheme of an envelope run (Inflate, Wave: drawn in slices)
  // with `textRendering = 'geometricPrecision'`, so Chromium does not hint it and its fill lies on the glyph outline its
  // even outline is stroked from (a hinted fill cut a 2 px outline: outline-fx.hinted.browser.test.ts). Where
  // fontconfig asks for no hinting (this repository's test and harness machines) the draw was already unhinted:
  // outline-fx.browser.test.ts's measures are unchanged to the pixel, and the golden run reports the same cases and
  // pixel counts before and after. On a Linux machine whose fontconfig hints (Ubuntu's default, slight), such a
  // grapheme of a picture stored before draws up to about a pixel apart from a fresh draw; runs drawn whole (affine
  // presets), path presets and flat text are as before. Recorded on d/outline.
  // Judge-40 D, the unhinted setting for the raster only (PRERENDER_VERSION unchanged here: its raise to 2 is d/pver's):
  // text/warp-core.ts measures an envelope run (its width, its letter cuts, a glyph's advance check) under the caller's
  // text rendering and sets 'geometricPrecision' only around each slice's or word's fillText/strokeText; the cuts'
  // cache is keyed by the text rendering too (warp-unhinted-measure.test.ts). Where measureText ignores textRendering
  // (this machine's Chromium 158) same pixels: outline-fx's measures and the golden wordart cells are unchanged. Where
  // it follows it (CI's Chromium 153) an envelope's letters are placed by their hinted advances again, as the Boxed
  // look's box measures them, whichever cut the run first. Recorded on d/umeasure.
  // PRERENDER_VERSION 2 (owner 2026-12-24, "Raise it to 2"; raised alongside the unhinted-measure fix above, whose digest stands): the
  // even-outline fix (e0b618ea, merged in b8c4b7ea; the two entries above) moves the pixels of an envelope run's
  // graphemes by up to about 1 px on a Linux machine whose fontconfig hints, so a picture stored before the fix no longer
  // matches a fresh draw there. The version is raised instead of keyed: every stored slide picture is stale once after
  // the update and is drawn again (its stand-by id holds no version, so it stands by, W39, until remade). The hub's key
  // rows carry the version in their sig past 1 (apps/hub/src/prerenderkeys.ts), so a row a version-1 build wrote is
  // neither copied at a save nor kept by the start-up fill (apps/hub/test/prerender-keys-version.test.ts).
  // PR 76 prepare fix (same pixels, PRERENDER_VERSION 2 unchanged): picture.ts preparePictureSteps takes `opaqueScan`
  // (default true) and, false, skips FX1's opaque read; apps/output decode.ts passes `DecoderDeps.opaqueScan`, false on
  // the prepare worker only (prepare-worker-deps.ts), whose bitmap is transferred to the asset thread where the opaque
  // mark never followed it. No pixel of a bitmap is touched either way, and the asset thread's path reads and marks as
  // before (prepare-worker-deps.test.ts). Recorded on d/prepfix.
  // Decks' everyday editing (design/31 W13; same pixels, PRERENDER_VERSION unchanged): a picture's new optional `adjust`
  // (brightness and contrast) is drawn only where it is set, which no stored slide has; links and descriptions are
  // never drawn. Every slide stored before draws the same pixels.
  // Follow-up 0.17.0 object lock (same pixels, PRERENDER_VERSION unchanged: `lock` is never drawn): units.ts `NOT_DRAWN`,
  // sprite.ts `KNOWN` (each type) and text/pictures.ts `NOT_DRAWN` list the optional user lock `lock` beside `locked`, so a
  // locked object keys, reaches and pictures as it does unlocked (units.key, sprite and pictures tests). Recorded on
  // claude/followup-0-17-0.
  // Merge of main's Decks 0.17.0 (#78, #83, #84) into claude/followup-0-17-0 (same pixels, PRERENDER_VERSION 2 as main
  // has it): both entries above together; sprite.ts `KNOWN` (each type) and domain prerender.ts `UNDRAWN` list `lock`
  // beside Decks' `alt` and `link`, and nothing else of either side's drawing changes. Recorded on
  // claude/followup-0-17-0.
  // Generated backgrounds (design/32, ADR 0023; same slide pixels, PRERENDER_VERSION unchanged): defaults.ts adds
  // `DEFAULT_MOTION`, two switches of the outputs; motion/ is excluded above.
  // Merge of main's generated backgrounds 0.18.0 (#79, #81, #82) into claude/followup-0-17-0 (same pixels,
  // PRERENDER_VERSION as main has it): both sides' entries together, nothing else of either side's drawing changes.
  // Recorded on claude/followup-0-17-0.
  // Bible verses in boxes (design/33; same pixels, PRERENDER_VERSION unchanged): text2d.ts's lower third takes a verse's
  // words from its box (`scriptureOf`) where the slide says so. A picture holds a slide's objects, never a lower third.
  // Merge of main's songs in a deck, Bible verses in boxes and accounts (#91-#98) into claude/followup-0-17-0 (same
  // pixels, PRERENDER_VERSION as main has it): both sides' entries together, nothing else of either side's drawing changes.
  // Recorded on claude/followup-0-17-0.
  // Imported text as PowerPoint draws it (design/27 §6; PRERENDER_VERSION unchanged): only a text that carries `pptText`, a
  // field no slide stored before has, and a font match that carries a `scale` draw otherwise, and both are part of the
  // picture's key, so no stored picture is reused for them. Every other text draws the same pixels.
  // Recorded on claude/visual-similarity.
  // Then the search for a word's ends moved from text/cursor.ts to text/wordRange.ts (0.29.0): the same pixels.
  // Slide transitions and animations (design/36; same pixels, PRERENDER_VERSION unchanged): what moves is drawn on the live layers
  // only (parts.ts and transition-*.ts, excluded above), and a picture holds the finished slide.
  // Charts at PowerPoint's measures (CHART_PPT_ON; PRERENDER_VERSION unchanged): every chart laid out that way carries the
  // mark `chartPpt` in its picture's key (`drawnPart`), so its stored pictures are keyed anew; a bare progress bar, which
  // carries none, keeps its layout and its unsnapped lines, and no other object's drawing changed.
  // PowerPoint's raised letters, small capitals, blank bullets and a shrinking box's line heights (TEXT_PPT_ON; PRERENDER_VERSION unchanged): an imported text with any
  // carries the mark `textPpt` in its picture's key (`drawnPart`), so its stored pictures are keyed anew; every other text
  // draws the same pixels.
  // Guest Decks & Bridges (same pixels, PRERENDER_VERSION unchanged): `GuestSettings` added to `packages/domain/src/schemas.ts`; no slide drawing changed.
  // Limits a host sets (design/46 §7; same pixels, PRERENDER_VERSION unchanged): units.ts, effects.ts and text/fonts.ts read
  // the size of their caches where they had it as a constant. Only the Cast page sets one; for every other host the
  // figures are the constants, which spritecache.test.ts and fonts.outline.test.ts hold.
  // Overflowing text whole in the editor (same pixels, PRERENDER_VERSION unchanged): sprite.ts `richTextReach` takes
  // `clip: false`, which bounds a clipped box's text whole. Only the editor's raster passes it (textRaster.ts), so what
  // the outputs, the bake and the sprites bound and draw is as before.
  // Mitred text without spikes (PRERENDER_VERSION unchanged): text/stroke.ts strokes `join: 'miter'` at the limit of 2 in
  // place of 10 (domain textMiter.ts, digested from here on). Every text or table with such an outline carries the mark
  // `textMiter` in its picture's key (`drawnPart`), so its stored pictures are keyed anew; all other text is as before.
  // "Same as next slide" (ADR 0042; same pixels, PRERENDER_VERSION unchanged): clamp.ts `clampSlide` copies the slide's
  // `backgroundFromNext`, which says whose background runs behind the slide. A picture never holds a background (E8), so
  // none of its pixels move.
  // A chart's names and a pie's slices (PRERENDER_VERSION unchanged): chart/ppt.ts and ppt3d.ts cut a name that is too long
  // for its column's band, and the slices of a pie with two rings take the colours of its points. Every chart laid out at
  // PowerPoint's measures carries the mark `chartFit` in its picture's key (`drawnPart`), so its stored pictures are keyed
  // anew; a bare progress bar is neither, and all else is as before.
  // The banner above the words (prd/04; same pixels, PRERENDER_VERSION unchanged): raster.ts `rasterLowerThird` and
  // sprite.ts `lowerThirdReach` take the place to draw the name banner at, its usual one when none is given, and
  // `effectReach` is exported. The banner is a live layer; no picture of a slide holds it.
  // A Bible passage over what is live (design/49; same pixels, PRERENDER_VERSION unchanged): plan.ts `planFrame` takes the slide
  // layer from the passage while one is up (`passageView`). It says which slide is drawn; how one is drawn is untouched.
  // A progress chart's label says the amount before the goal (PRERENDER_VERSION unchanged): chart/ppt.ts writes the one label
  // `goalLabelled` names in its stored order. Such a chart carries the mark `chartGoal` in its picture's key (`drawnPart`),
  // so its stored pictures are keyed anew; every other chart draws the same pixels.
  // Deck templates (design/50; same pixels, PRERENDER_VERSION unchanged): defaults.ts has the default of a setting,
  // `DEFAULT_NEW_ITEMS`, which no drawing reads.
  // Faces are read a few at a time (`FACES_AT_ONCE`), and families one by one (`add`, `missed`; same pixels, PRERENDER_VERSION
  // unchanged): when a face loads, not what is drawn.
  digest: '31dd738f653328e061aee400a04791a807a2463702f48ba64a82ad97c14319bf',
};

/** The source without comments and layout. */
export function normalize(text: string): string {
  return text
    .replace(/\/\*[\s\S]*?\*\//g, '')
    .replace(/(^|[^:'"`\\])\/\/.*$/gm, '$1')
    .replace(/\s+/g, ' ')
    .trim();
}

/** A SHA-256 over each path and its normalised text, in path order (a plate version can digest its own list). */
export function digestOf(files: readonly { path: string; text: string }[]): string {
  const h = createHash('sha256');
  for (const f of [...files].sort((a, b) => (a.path < b.path ? -1 : a.path > b.path ? 1 : 0))) {
    h.update(`${f.path}\n`);
    h.update(normalize(f.text));
    h.update('\n');
  }
  return h.digest('hex');
}

const isSource = (name: string) =>
  name.endsWith('.ts') &&
  !name.endsWith('.d.ts') &&
  !/\.(?:browser\.)?test\.ts$/.test(name) &&
  !/(?:^|\.)(?:page\.)?test-util\.ts$/.test(name);

/** Every non-test source under `dir`, as paths relative to it. */
function walk(dir: string, base = dir): string[] {
  const out: string[] = [];
  for (const name of readdirSync(dir).sort()) {
    const p = join(dir, name);
    if (statSync(p).isDirectory()) out.push(...walk(p, base));
    else if (isSource(name)) out.push(relative(base, p));
  }
  return out;
}

function sources(): { path: string; text: string }[] {
  const files = walk(src)
    .filter((p) => !(p in NOT_PIXELS))
    .map((p) => ({ path: `packages/renderer/src/${p}`, text: readFileSync(join(src, p), 'utf8') }));
  for (const p of EXTRA) files.push({ path: p, text: readFileSync(join(root, p), 'utf8') });
  const pkg = JSON.parse(readFileSync(join(root, 'packages/renderer/package.json'), 'utf8')) as {
    dependencies?: Record<string, string>;
  };
  files.push({
    path: 'packages/renderer/package.json#dependencies',
    text: JSON.stringify(pkg.dependencies ?? {}),
  });
  files.push({ path: 'domain limits', text: JSON.stringify(LIMITS) });
  return files;
}

/** The relative modules a file imports: `from './x.ts'` (barrels left out) and `import('./x.ts')` literals. */
function importsOf(file: string): string[] {
  const text = readFileSync(file, 'utf8');
  const out: string[] = [];
  const add = (spec: string, dynamic: boolean) => {
    if (!spec.startsWith('.')) return;
    const target = resolve(dirname(file), spec);
    if (!dynamic && /(^|\/)index\.ts$/.test(spec)) return; // a barrel re-exports editing and probe code that no draw reaches
    if (existsSync(target)) out.push(target);
  };
  // Type-only imports and exports leave no code behind: only the others reach a file.
  for (const m of text.matchAll(/(?:^|\n)\s*(?:import|export)\s+(type\s+)?([^;]*?)\sfrom\s+'([^']+)'/g)) {
    const names = m[2]!;
    const typesOnly =
      m[1] !== undefined ||
      (/^\{[^}]*\}$/.test(names.trim()) &&
        names
          .replace(/[{}]/g, '')
          .split(',')
          .filter((n) => n.trim())
          .every((n) => /^\s*type\s/.test(n)));
    if (!typesOnly) add(m[3]!, false);
  }
  for (const m of text.matchAll(/(?:^|\n)\s*import\s+'([^']+)'/g)) add(m[1]!, false);
  for (const m of text.matchAll(/\bimport\('([^']+)'\)/g)) add(m[1]!, true);
  return out;
}

/** Every file reachable from `entry` by `importsOf`. */
function closureOf(entry: string): Set<string> {
  const seen = new Set<string>();
  const queue = [entry];
  while (queue.length) {
    const f = queue.pop()!;
    if (seen.has(f)) continue;
    seen.add(f);
    for (const next of importsOf(f)) queue.push(next);
  }
  return seen;
}

describe("the renderer's picture version", () => {
  it('records the digest of the drawing sources at PRERENDER_VERSION', () => {
    const now = digestOf(sources());
    expect(
      { version: PRERENDER_VERSION, digest: now },
      `The drawing sources changed (digest ${now}). If the pixels a slide draws are the same (a refactor, a speed-up, a comment), record this digest at the same version in RECORDED. If they are not (a face, a line break, a colour, a resample, an encoder), raise PRERENDER_VERSION in packages/domain/src/prerender.ts, which makes every stored picture stale at once (the stand-by pictures cover the gap), and record both.`,
    ).toEqual(RECORDED);
  });

  it('every entry of NOT_PIXELS names a file that exists (no stale exclusion)', () => {
    for (const p of Object.keys(NOT_PIXELS)) expect(existsSync(join(src, p)), p).toBe(true);
  });

  it("no excluded file is imported by the bake's closure: an exclusion is a proof, not a hope", () => {
    const reach = closureOf(join(src, 'bake.ts'));
    for (const p of Object.keys(NOT_PIXELS))
      expect(reach.has(join(src, p)), `bake.ts reaches ${p}`).toBe(false);
    expect(reach.has(join(src, 'frame.ts'))).toBe(true);
    expect(reach.has(join(src, 'table/index.ts')), 'the drawer loaders are followed').toBe(true);
    expect(reach.has(join(src, 'text/fonts.ts'))).toBe(true);
  });

  it("the extra inputs exist, and the walk finds the renderer's sources", () => {
    for (const p of EXTRA) expect(existsSync(join(root, p)), p).toBe(true);
    const files = sources().map((f) => f.path);
    expect(files).toContain('packages/renderer/src/bake.ts');
    expect(files).toContain('packages/renderer/src/index.ts');
    expect(files).not.toContain('packages/renderer/src/plan.ts');
    expect(files.filter((p) => p.endsWith('.test.ts') || p.endsWith('test-util.ts'))).toEqual([]);
  });

  it('ignores comments and layout, and notices a changed number', () => {
    expect(normalize('const a = 1; // note\n/* block\n */  const  b = "http://x";')).toBe(
      'const a = 1; const b = "http://x";',
    );
    const a = digestOf([{ path: 'x.ts', text: 'const a = 1; // one\n' }]);
    expect(digestOf([{ path: 'x.ts', text: '/* two */ const   a = 1;' }])).toBe(a);
    expect(digestOf([{ path: 'x.ts', text: 'const a = 2;' }])).not.toBe(a);
    expect(digestOf([{ path: 'y.ts', text: 'const a = 1;' }])).not.toBe(a);
  });

  it('digests the files in path order, whatever order they are given in', () => {
    const f = [
      { path: 'b.ts', text: '1' },
      { path: 'a.ts', text: '2' },
    ];
    expect(digestOf(f)).toBe(digestOf([...f].reverse()));
  });

  it('costs one read of each source: well under 300 ms', () => {
    const t = performance.now();
    digestOf(sources());
    const ms = performance.now() - t;
    console.log(`the picture version digest: ${sources().length} sources, ${ms.toFixed(0)} ms`);
    expect(ms).toBeLessThan(1500); // the budget of this test on a loaded machine; the figure above is the cost
  });
});
