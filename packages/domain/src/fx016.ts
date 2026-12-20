/**
 * 0.16.0 tracks BT (bent text) and FX (effects): the switches of the round, one per behaviour. Each is a compile-time
 * constant like `WARP_OUTLINE_ON`; readers take it as an injected default and are tested both ways; a test never edits
 * it. All off gives 0.15.0 exactly. The judge-40 fixes (`GLOW_AROUND_OUTLINE_ON`, `EVEN_BENT_OUTLINE_ON`, below) are bug fixes and default on;
 * each can be turned off at build time if a venue sees a problem, and off draws 0.16.0's pixels before the fix.
 */

/**
 * BT1: letter spacing on bent text. The warp painter measures each run with its own spacing, takes the trailing
 * spacing after a run's last letter off its ink and keys its cuts by spacing (`@ordo/renderer` `text/warp-core.ts`).
 * The picture key (`prerender.ts` `drawnPart`) adds `warpSpacing: 1` to a warped text with a non-zero spacing.
 */
export const WARP_SPACING_ON = false;

/**
 * BT2: the Boxed look (`TextStyle.fill`) on bent text. The box is the rectangle bounding the warped ink grown by the
 * insets (the warp painter's `box` hook, `text/paint.ts` `paintRich`), not the flat layout's ink box. The picture key
 * adds `warpBox: 1` to a warped, boxed text with non-blank text.
 */
export const WARP_BOX_ON = false;

/**
 * FX1: a picture's outer shadow (and glow) layer is not drawn under the picture's own opaque pixels: the layer draw is
 * clipped to the layer rect minus the opaque rect (`@ordo/renderer` `effects.ts` `drawEffected`, `EffectSource.opaque`
 * set by `picture-effects.ts` only while this is on). Pixels identical by construction, so no key bit.
 */
export const SHADOW_SKIP_OPAQUE_ON = false;

/**
 * FX3: a picture drawn from its source with a soft edge keeps its cut body (the picture laid out and cut to its shape,
 * its inner shadow included) under its own key and copies it 1:1 into the empty sprite, so a soft edge of another size
 * (a slider drag in the editor) remakes only the soft mask, not the picture (`@ordo/renderer` `effects.ts` `body`,
 * `EffectSource.bodyKey` set by `picture-effects.ts` only while this is on). Pixels identical.
 */
export const SOFT_EDGE_FAST_ON = false;

/**
 * Judge-40 theme B (a bug fix, default on): the glow of an outlined text surrounds the outlined letter, as PowerPoint
 * draws it. The glow pass (`@ordo/renderer` `text/paint.ts` `paintEffects`) also strokes each outlined run at the
 * outline's line width in the glow's paint (pass 'glowOutline', through the glyph painter, so bent text too); before,
 * the glow was cast from the glyph fill alone and an outline as wide as about half the glow's radius covered it. The
 * picture key (`prerender.ts` `drawnPart`) adds `glowOutline: 1` to a text with a glow and an outline while on. Off:
 * 0.16.0's glow, cast from the fill alone.
 */
export const GLOW_AROUND_OUTLINE_ON = true;

/**
 * Judge-40 theme D (a bug fix, default on): the outline of bent text is of the set width all round and follows each
 * letter. Affine presets (the slants) and the sliced envelope painter stroked the text under the warp's non-uniform
 * transform, which scaled the line width with the stretch (a 2 px outline several times thicker sideways). On, the
 * warp painter (`@ordo/renderer` `text/warp-core.ts`) strokes the outline passes of an affine or envelope run from each
 * grapheme's glyph outline, mapped as its fill is, in the box's own space (one path a grapheme, no slice clip, so it is
 * not cut); the fill keeps its calls. The glyph outlines are read for an outlined bent text as it is planned; until they
 * are in (and for a face without TrueType outlines, a cluster, right-to-left or joining text) the outline is stroked as
 * before. The picture key adds `warpStroke: 1` to a warped text with an outline while on. Off: 0.16.0's outline.
 */
export const EVEN_BENT_OUTLINE_ON = true;
