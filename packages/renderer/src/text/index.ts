/** ordo's text engine (design/27 §6): the public surface. README.md describes the pipeline. */
export type { FaceRequest, FontEnv, Ink, LaidLine, Measurer, RichLayout, Seg } from './types.ts';
export {
  RICH_OBJECT_KEYS,
  RICH_STYLE_KEYS,
  clampTextObject,
  drawRichText,
  isRichText,
  layoutRich,
  storedFitHolds,
} from './rich.ts';
export type {
  FaceTarget,
  GlyphPainter,
  GlyphPass,
  PaintHooks,
  PaintPasses,
  PaintPlan,
  PlannedGlyphs,
  PlannedRect,
  RectPass,
} from './paint.ts';
export {
  DIRECT_TARGET,
  PLAIN_PAINTER,
  faceTargetFor,
  glyphPainterFor,
  glyphPaintersWarmable,
  paintPlan,
  paintRich,
  registerFaceTarget,
  registerGlyphPainter,
  warmGlyphPainters,
} from './paint.ts';
export {
  glyphPaintersGeneration,
  glyphPaintersWanted,
  loadGlyphPainters,
  registerGlyphPainterLoader,
} from './painterLoaders.ts';
export type { FaceLike, FontChange, FontFile, FontHost, FontSyncResult } from './fonts.ts';
export type { BakeFontReport, FontProfile, FontResolverOptions } from './fonts.ts';
export {
  FontResolver,
  LEGACY_FONT_ENV,
  METRIC_FAMILIES,
  currentFontEnv,
  internalFamilyName,
  installFontEnv,
  metricCompatible,
  type StandInFields,
  standInFields,
  withFontScope,
} from './fonts.ts';
export { WidthCache, canvasMeasurer, measurerFor } from './measure.ts';
export { firstStrong, hasStrongRtl } from './bidi.ts';
export type {
  CoverageLimits,
  DrawnText,
  GlyphMetrics,
  ProbeBlank,
  ShippedStack,
  TextContext,
} from './coverage.ts';
export { GlyphCoverage, contextMetrics, coverageScripts, shippedStack } from './coverage.ts';
export type { BlankFace } from './blankface.ts';
export { blankFont, registerBlankFace } from './blankface.ts';
export type { CaretRect, SelectionRect, TextEditingOverlayOptions } from './cursor.ts';
export {
  caretPosition,
  drawTextEditingOverlay,
  hitTestText,
  moveCaretVertically,
  paraRangeAt,
  lineRect,
  selectionRects,
  toLocalBoxPoint,
  wordRangeAt,
} from './cursor.ts';
