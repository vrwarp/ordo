/**
 * Track S (0.15.0): M9's `ShapeGeom.adjWide` drawn by name. A preset's angle past `adj`'s ±1e7 (arc, pie, chord,
 * blockArc, circularArrow past 166.7°) is stored by the 0.15.0 editor's handle solver in `adjWide`, with the clamped
 * value beside it in `adj` (what 0.14.0 draws). On, the renderer draws a pair of `adjWide` over the pair of its name
 * in `adj` (`@ordo/renderer` `geom/built.ts` `geomAdj`), and the picture key marks a shape or a picture's mask that
 * holds `adjWide` (`prerender.ts` `drawnPart`, `adjDraw: 1`), so a picture drawn at the clamped angle (0.14.0, or this
 * switch off) never matches and is never drawn stale. Off gives 0.14.0 exactly: `adj` alone, the drawn part unmarked.
 * A compile-time constant like `CHART_ON`; readers take it as an injected default and are tested both ways; a test
 * never edits it.
 */
export const ADJ_WIDE_ON = true;
