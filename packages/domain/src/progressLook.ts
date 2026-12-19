/**
 * 0.18 ET6 (roadmap 0.18, shipped in 0.16.0; owner 2026-12-19 evening: the Progress item is the chart, with a goal
 * label, an outlined track and a shadow over photos): the drawn part of the progress look. A chart shape's own
 * `shadow` (`ShapeObject.shadow`, stored since M6) is drawn by the chart drawer behind this switch; off, a chart's
 * shadow is not drawn, as in 0.15.0. The one switch of that drawing, read as an injected default by every reader,
 * tested both ways and never edited by a test:
 * - the renderer's chart drawer draws the shape's shadow under the chart's marks (`@ordo/renderer` `chart/draw.ts`,
 *   through its host's `shadow`); its reach grows by the shadow (`chart/reach.ts`);
 * - the picture key marks a chart shape that has a shadow (`drawnPart`, `chartShadow: 1`), so a picture drawn without
 *   the shadow (0.15.0, or the switch off) never matches the key of one drawn with it, and the hub's key rows carry
 *   the mark (`sigMarks`, ADR 0006 compat row);
 * - the editor writes a chart's `shadow` only while it is on (never a shadow this build would not draw).
 * The goal label and the outlined track use fields 0.15.0 already draws (`fmts`, `lines`), so they need no switch here.
 */
export const PROGRESS_LOOK_ON = true;
