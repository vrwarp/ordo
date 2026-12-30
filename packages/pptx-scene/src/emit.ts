/*
 * IR → ordo objects (design/27 §1 `emit.ts`, §3.2 "The importer always writes the closest legacy values").
 *
 * It emits today's objects (`TextObject`, `ImageObject`, `ShapeObject`), plus `ImageObject.crop` (design/27
 * §3.1; on unless `EmitOptions.crop` is false) and, since M2, rich text: `TextObject.runs`, `paras` and the
 * office box fields (`richtext.ts`; `EmitOptions.richText: false` writes the M1 text described below).
 * Pictures carry placeholder media ids, `pptxmedia:<n>` by default (numbered in first-use order; the part
 * each stands for is listed in `EmitResult.media`), which the harness (and later the hub) maps to real media.
 *
 * - **Placement.** Every element's affine is mapped to the 1920x1080 logical canvas (`frame.ts`: contain-
 *   fit, 4:3 decks centred). Boxes keep their rotation; a reflection (of the shape, of a group, or both) is
 *   `flipH` with the rotation that makes it exact (a vertical flip is a horizontal one turned half a turn),
 *   written on pictures and on shapes whose geometry or gradient it changes (M6).
 * - **Rich text** (default): one `TextObject` per body, `richtext.ts`, its box the shape's text rectangle
 *   (the preset's, turned a quarter for vertical text); insets and margins are written, not folded.
 * - **Legacy text** (`richText: false`): one `TextObject` per body in its dominant run's style (most
 *   characters): size (times a stored `normAutofit` fontScale), colour, bold, italic, the Latin typeface
 *   (the East Asian or complex-script one when the text is mostly in those scripts), caps, letter spacing.
 *   `algn` → align (justify → left, distribute → center), anchor → valign, line spacing → lineHeight
 *   (single = 1.2 × the font size, the office line model; a `lnSpcReduction` is subtracted), text outline
 *   → `outline` with width w/2 (ordo strokes twice the width under the fill), hollow text → alpha 0 plus
 *   the outline, the run's outer shadow (or the shape's, when the shape itself draws nothing) → `shadow`.
 * - **Text rectangle.** The geometry's text rectangle (M6: every preset of POI's table, a custom
 *   geometry's `a:rect`), placed through the shape's affine, so it is mirrored with a flipped shape.
 *   For legacy text `padding` is the smallest body inset and the difference to each other inset is folded
 *   into the box, so the text area is PowerPoint's exactly; `wrap="none"` widens the box on the side(s) the
 *   alignment grows into, so ordo never wraps it. `vert`/`vert270`/`eaVert` turn the box a quarter turn.
 * - **Shapes**: rect, roundRect (radius from its `adj`), ellipse as today's fields, and beside them since M6
 *   (`geom.ts`) the preset (`geom.preset`, `adj`) or custom geometry (`geom.paths`), the gradient, dash,
 *   arrowheads, flips and effects (outer shadow, glow, soft edge). Lines and straight connectors are one
 *   `line` object at any angle; bent and curved connectors one `line` object whose midline joins their ends
 *   (what an older build draws) with their route as `geom.paths`. Other presets' legacy is the nearest of
 *   rect and ellipse; a thin custom geometry's is a line (no fill). Fills' legacy colour: solid; a
 *   gradient's first stop; a pattern's blend (noted). A picture fill is an image clipped to the geometry.
 * - **Paragraph margins** (legacy text) fold into the text box, as `padding` does: the box is narrowed on
 *   the paragraphs' start side by the margin all of their text keeps clear of (`marL`; for a paragraph
 *   without a bullet, the first line's `marL + indent` when that is less), since a legacy `TextObject` has
 *   one left edge.
 * - **Pictures** (`p:pic` and picture fills) are stretched images. `a:fillRect` folds into the box (clipped
 *   to the shape) and, with `crop`, into the crop together with `a:srcRect`. roundRect and ellipse clips
 *   become `radius` (an ellipse is exact for a circle) for an older build, every clip geometry `mask` (M6);
 *   a picture outline is a stroke-only shape above it along the same geometry.
 *   An unrotated picture reaching past ±2× the canvas (the render clamp, design/27 §12) is cut there and
 *   the cut folded into the crop, so the clamp never squeezes it. A recoloured picture (duotone, clrChange,
 *   grayscl, biLevel, lum) and a tiled fill (one picture over the whole box) are baked (M6, `bake.ts`): their
 *   placeholder is `pptxmedia:bake<n>`, one per part and recipe, listed in `EmitResult.media` with it.
 * - **Geometry files** (M6 round 2): a geometry's paths of more than `GEOM_FILE_CHARS` on a slide (one
 *   geometry's JSON times the times the slide draws it), and then the largest others while the slide as the
 *   hub stores it is within 4 KB of `MAX_SLIDE_BYTES`, are written once in a geometry file (`ShapeGeom.ref`, placeholder
 *   `pptxgeom:<n>`, one per distinct file, listed in `EmitResult.geoms`) instead of in the slide. A slide
 *   still past it (its text formatting, or its objects with every path in files) keeps its class and is
 *   flagged `overBudget` for the importer's budget ladder (M9; it was picture class before).
 * - **SmartArt** drawn from its drawing cache (M6, `smartart.ts`): its objects are a locked group (origin
 *   role 'diagram'; text objects unlocked), and its text is never the lyric box.
 * - **Backgrounds**: a plain stretched picture known to be opaque whose aspect is known and matches a 16:9
 *   slide → `backgroundMediaId` (drawn cover-fit, on black); any other picture, one that may be transparent
 *   or of unknown size or alpha included (a spilled part without `ParseOptions.pictureSize`) → a bottom
 *   image stretched over the slide area, on white; solid,
 *   gradient (M6: its `gradient`, stops laid on white) and pattern → a bottom rect over the whole 1920x1080
 *   frame (`extendBackgrounds`, default) or
 *   the slide area; none → white, as PowerPoint shows it.
 * - **Video and sound** (`media.ts`): the first slide video plays in its poster's box (`ImageObject.play`),
 *   the first slide sound is `Slide.audio`, a looping muted full-slide video is the slide's motion background
 *   (`backgroundMediaId`); clips carry `pptxmedia:clip<n>` placeholders, listed in `EmittedSlide.clips`.
 * - **Tables** (M6, `tables.ts` `emitTable`): locked grid shapes (background, cell fills, lines) and one rich
 *   `TextObject` per cell, in one group; a table classed residual emits nothing (LibreOffice's art).
 * - **The object budget** (M6, `classify.ts`): on a slide past it, a run of z-adjacent shapes of one look
 *   (`ShapeElement.merge`) is one shape object of all their paths (`emitMerged`), and an element the budget
 *   sent to the art ('budget:shapes') emits nothing, as a residual table; so does a shape without text the
 *   drawing budget sent there ('custGeom:complex', 'geom:complex', `walk.ts`).
 * - **Lyric box** (design/27 §4 "Church mappings"): the slide's own body placeholder with the most
 *   characters; else the largest other text by characters × area (not title, date, footer, slide number);
 *   the title only when it is the only text. On a bilingual slide (the two boxes with the most text in
 *   different languages, of comparable length) the first of them in reading order.
 * - **Origin** (`ObjectOrigin`, design/27 §3.1; since the M4 scaffold): every object carries the shape it came
 *   from, its placeholder, its role and its group (`originOf`), so the editor selects a flattened group or a
 *   shape with its text together, restyles similar boxes, and a re-import tells imported objects from the
 *   operator's own. The M1 emission (`richText: false`) writes none.
 * - **M9 seams** (design/27 §15 M9, `conv-seams`). The emitter is split so that each M9 area owns its part:
 *   `emit-ctx.ts` (the context, the M9 field gate and the box and colour helpers), `emit-text.ts` (text
 *   bodies; `text-conv`), `emit-budget.ts` (the slide's JSON budget; `ladder`), `emit-table.ts` (tables;
 *   `tables-conv`), and this module (the slide, backgrounds, shapes, pictures, origin, lyric box). Each new
 *   stored field is written by a dispatch stub its area fills: `emitTableObject` (`emit-table.ts`),
 *   `emitChart` (`chart.ts`), `emitDecor` (`decor.ts`), `look3dOf` (`three3d.ts`), `warpOf` and `writingOf`
 *   (`emit-text.ts`), each only for a field `EmitOptions.m9Writes` names (`M9_FIELDS`; default all), each
 *   writing nothing yet. `EmitOptions.libreoffice: false` (a hub without LibreOffice) plans no art and no
 *   metafile conversion on any slide: what they would draw is listed in `EmittedSlide.missing`, and the
 *   notes say 'not drawn' where they would name LibreOffice (`hybrid.ts`).
 *
 * Owned by work item C (inherit-emit).
 */

export {
  MEDIA_PREFIX,
  CLIP_PREFIX,
  BAKE_PREFIX,
  GEOM_PREFIX,
  MAX_OBJECTS,
  type EmitOptions,
  type EmittedSlide,
  type EmitResult,
} from './emit/types.ts';
export { MIN_RECT_COVERAGE } from './emit/shapes.ts';
export { type CroppedImage, placePicture, cutToClamp } from './emit/pictures.ts';
export { METAFILE_MEDIA } from './emit/elements.ts';
export { emitDeck, digestOf } from './emit/deck.ts';
export { linearOverFrame, overWhite } from './emit/background.ts';
// The parts split out of this module in M9 (`conv-seams`), under the names they always had here.
export {
  compactRuns,
  GEOM_FILE_CHARS,
  MAX_SLIDE_BYTES,
  SLIDE_BUDGET_NOTE,
  SLIDE_BYTES_NOTE,
  storedSlideBytes,
  TEXT_BUDGET_BYTES,
} from './emit-budget.ts';
export { ALL_M9_FIELDS, insetBox, legacyColor, M9_FIELDS, type M9Field } from './emit-ctx.ts';
export {
  dominant,
  legacyText,
  MAX_FONT_PX,
  MAX_TEXT,
  marginOf,
  MIN_FONT_PX,
  SINGLE_LINE,
} from './emit-text.ts';
