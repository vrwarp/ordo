/*
 * The one module behind every editor-tools part (editorParts.tsx; deepen 2, BND): its own chunk, loaded the first
 * time any part renders. One chunk, not one per module: five chunks each importing their share of the editor chunk
 * cost about 5.5 kB more import and export glue than one.
 */
export { BendBarAction } from './BendBar.tsx';
export { ChartDataGrid, ChartGallery, ChartSection } from './ChartTools.tsx';
export { EffectsBarAction, EffectsSection } from './Effects.tsx';
export { QrDialog, QrGallery, QrSection } from './QrTools.tsx';
export {
  ChangeShapePicker,
  CropShapePicker,
  CropToShapeButton,
  FlipButtons,
  PictureBarCropToShape,
  ProgressGallery,
  ShapeBarChangeShape,
  ShapeGeometryEditor,
  ShapeInsertGallery,
} from './ShapeTools.tsx';
export { TextLookSection, WordArtGallery } from './TextLook.tsx';
// ed1 EO-8
export { TextEffectsBarAction } from './TextEffectsBar.tsx';
export { shapeInsert } from './ShapeTools.tsx';
