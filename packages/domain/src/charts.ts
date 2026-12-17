/**
 * Track K (0.15.0, owner "Add to 0.15.0", 2026-12-17): charts drawn by ordo (`ShapeObject.chart`, the stored M9
 * field since 0.6.0, unchanged). The one switch of the feature, read as an injected default by every reader, tested
 * both ways and never edited by a test:
 * - the renderer registers the lazy chart drawer in every host (`@ordo/renderer` `chart/loader.ts`); off, a chart
 *   shape draws its legacy rect, as 0.14.0;
 * - the picture key marks a chart shape (`drawnPart`, `chartDraw: 1`); off, the drawn part is 0.14.0's;
 * - the converter reads a chart frame (`@ordo/pptx-scene` `readChart`) and its version gains bit 16
 *   (`converterVersion`); off, every chart stays residual (LibreOffice's art) as in 0.14.0;
 * - the editor lists the Chart insert and the chart section; off, neither.
 */
export const CHART_ON = false;
