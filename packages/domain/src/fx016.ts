/**
 * 0.16.0 tracks BT (bent text) and FX (effects): the switches of the round, one per behaviour. Each is a compile-time
 * constant like `WARP_OUTLINE_ON`; readers take it as an injected default and are tested both ways; a test never edits
 * it. All off gives 0.15.0 exactly. The judge-40 fixes (`GLOW_AROUND_OUTLINE_ON`, `EVEN_BENT_OUTLINE_ON`, below) are bug fixes and default on;
 * each can be turned off at build time if a venue sees a problem, and off draws 0.16.0's pixels before the fix.
 * 0.16.0 ships `WARP_SPACING_ON`, `WARP_BOX_ON` and `SHADOW_SKIP_OPAQUE_ON` on (owner 2026-12-21T08:40Z, the tracks'
 * recommendation); `SOFT_EDGE_FAST_ON` stays off.
 */

/**
 * BT1: letter spacing on bent text. The warp painter measures each run with its own spacing, takes the trailing
 * spacing after a run's last letter off its ink and keys its cuts by spacing (`@ordo/renderer` `text/warp-core.ts`).
 * The picture key (`prerender.ts` `drawnPart`) adds `warpSpacing: 1` to a warped text with a non-zero spacing.
 */
export const WARP_SPACING_ON = true;

/**
 * BT2: the Boxed look (`TextStyle.fill`) on bent text. The box is the rectangle bounding the warped ink grown by the
 * insets (the warp painter's `box` hook, `text/paint.ts` `paintRich`), not the flat layout's ink box. The picture key
 * adds `warpBox: 1` to a warped, boxed text with non-blank text.
 */
export const WARP_BOX_ON = true;

/**
 * FX1: a picture's outer shadow (and glow) layer is not drawn under the picture's own opaque pixels: the layer draw is
 * clipped to the layer rect minus the opaque rect (`@ordo/renderer` `effects.ts` `drawEffected`, `EffectSource.opaque`
 * set by `picture-effects.ts` only while this is on). Pixels identical by construction, so no key bit.
 */
export const SHADOW_SKIP_OPAQUE_ON = true;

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

/**
 * Judge-40 check gochk-2 (owner: "fix"; default on): the glow's blur is drawn at a reduced resolution. The glow pass
 * (`@ordo/renderer` `text/paint.ts` `paintEffects`, `text/glowBlur.ts`) casts the same calls as before (the fill and,
 * with `GLOW_AROUND_OUTLINE_ON`, the outline's stroke; plain, device-pixel and warp painters), but their shadows are
 * drawn into a scratch canvas at 1/4 or 1/2 of the device resolution (the largest whose reduced deviation stays 2.5 px
 * or more; a smaller glow keeps the full resolution), blurred there by the same deviation and enlarged with smoothing
 * onto the device rect they cover; the glyphs are drawn over them without a shadow. The same glow at a fraction of the
 * blur's work (a glowing outlined slant in a 1680 x 600 box at density 2 drew in about 75 ms). The picture key
 * (`prerender.ts` `drawnPart`) adds `glowBlur: 1` to a text with a glow, and a table whose base has one, while on. Off:
 * the glow blurred at full resolution, pixel for pixel as before.
 */
export const GLOW_REDUCED_BLUR_ON = true;

/**
 * N7 (pptweb findings, a fix that defaults on): the chart drawer lays a chart out as PowerPoint does (`@ordo/renderer`
 * `chart/layout.ts`, `chart/format.ts` `autoScale`): horizontal bars run bottom-up (the first category and the first
 * series lowest, OOXML's `orientation minMax`; a side legend lists the series top-down as the bars stack), a reversed
 * category axis (`ChartAxis.reverse`, `maxMin`) runs the other way, columns included; the automatic value axis adds 5 %
 * of the span past the data and rounds out to the smallest 1-2-5 major unit the axis has room for (its length over
 * about 1.9 label heights up the side, 4.9 across), so data up to 5 shows 0-6 as PowerPoint does, not 0-5; percent
 * stacking stays 0-100 % (beside other groups too, without headroom on its part); the axis's own major unit
 * (`ChartAxis.major`) is taken as it is; a reversed category axis puts the value axis on the far side (above horizontal
 * bars, right of columns) unless it crosses at the maximum category; a line series' legend key is a line sample with its marker, not a hollow square. The picture
 * key (`prerender.ts` `drawnPart`) adds `chartLook: 1` to a chart shape with a group other than a pie or doughnut while
 * on. Off: the marks of 0.16.0 before the fix (`look-off.fixture.json` pins them).
 */
export const CHART_LOOK_ON = true;

/**
 * N7 (d) (a fix that defaults on): the converter reads a line series without its own line width at its chart style's
 * width (`@ordo/pptx-scene` `chart.ts` `chartLineWidthPt`): 0.75 pt times 3 for styles 1-8 (the default style 2:
 * 2.25 pt, as before), 5 for 9-24 and 33-48, 7 for 25-32 (LibreOffice's factors; PowerPoint for the web draws style 18
 * at 3.75 pt). A fixed base, whatever the theme's subtle line: no PowerPoint picture shows it following the theme.
 * Changes what an import stores, so the converter version gains its bit
 * (`VERSION_BIT_CHART_LINE_STYLE`, `version.ts`). Off: 2.25 pt for every style, as before.
 */
export const CHART_LINE_STYLE_ON = true;

/**
 * N7 check (a fix that defaults on): the converter reads a value axis's own major unit (`c:majorUnit`) and where it
 * crosses the category axis (`c:crosses` min or max) into `ChartAxis.major` / `crosses` (`@ordo/pptx-scene` `chart.ts`
 * `readAxis`), which the drawer lays out by under `CHART_LOOK_ON` (the axis's steps, as PowerPoint; a reversed category
 * axis's value axis on the far side unless it crosses at the maximum). Changes what an import stores, so the converter
 * version gains its bit (`VERSION_BIT_CHART_AXIS_READ`, `version.ts`). Off: neither is read, as before.
 */
export const CHART_AXIS_READ_ON = true;
