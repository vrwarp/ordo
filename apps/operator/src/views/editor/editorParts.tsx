import type { ComponentType } from 'react';
import { useEditorTools } from './editorTools.ts';
import { lazyPart } from './lazyPart.tsx';
import { type ObjectBarContext, registerBarAction } from './objectBars.ts';

/*
 * The editor-tools parts that load on first use (deepen 2, BND; lazyPart.tsx). The editor chunk grew 112.7 kB with
 * tracks I, W, S, E and K; what only a selection or an insert needs is in one chunk (editorToolsModule.ts), imported
 * the first time any of these parts renders: K's chart section, gallery and data grid (ChartTools.tsx with ops/chart.ts), E's Effects section and bar
 * action (Effects.tsx), W's text-look section, WordArt gallery and Bend bar action (TextLook.tsx, BendBar.tsx and
 * their bend tiles and contrast hint) and S's shape and progress galleries, Change shape, Crop to shape, flips and
 * geometry editor (ShapeTools.tsx). The section and bar registries, the switches and the rules of when each shows
 * stay in the editor chunk: a part renders exactly where and when its component did, a moment later the first time.
 * test/editorParts.test.ts: the editor's static imports reach none of these modules.
 */

/** The module behind every part (one chunk, editorToolsModule.ts), loaded once. */
type Tools = typeof import('./editorToolsModule.ts');
type PartName = { [K in keyof Tools]: Tools[K] extends (p: never) => unknown ? K : never }[keyof Tools];
const part = <K extends PartName>(name: K) =>
  lazyPart<Parameters<Tools[K]>[0]>(() =>
    import('./editorToolsModule.ts').then((m) => m[name] as ComponentType<Parameters<Tools[K]>[0]>),
  );

// K
export const ChartSection = part('ChartSection');
export const ChartGallery = part('ChartGallery');
export const ChartDataGrid = part('ChartDataGrid');
// E
export const EffectsSection = part('EffectsSection');
const EffectsBarAction = part('EffectsBarAction');
// W
export const TextLookSection = part('TextLookSection');
export const WordArtGallery = part('WordArtGallery');
const BendBarAction = part('BendBarAction');
// ed1 EO-8
const TextEffectsBarAction = part('TextEffectsBarAction');
export const ChangeShapePicker = part('ChangeShapePicker');
export const CropShapePicker = part('CropShapePicker');
// A QR code
export const QrGallery = part('QrGallery');
export const QrSection = part('QrSection');
export const QrDialog = part('QrDialog');
// S
export const ShapeInsertGallery = part('ShapeInsertGallery');
export const ProgressGallery = part('ProgressGallery');
export const ShapeBarChangeShape = part('ShapeBarChangeShape');
export const CropToShapeButton = part('CropToShapeButton');
export const FlipButtons = part('FlipButtons');
export const ShapeGeometryEditor = part('ShapeGeometryEditor');
const PictureBarCropToShape = part('PictureBarCropToShape');

const PARTS = [
  ChangeShapePicker,
  CropShapePicker,
  ChartSection,
  ChartGallery,
  ChartDataGrid,
  EffectsSection,
  EffectsBarAction,
  TextLookSection,
  WordArtGallery,
  BendBarAction,
  TextEffectsBarAction,
  QrGallery,
  QrSection,
  QrDialog,
  ShapeInsertGallery,
  ProgressGallery,
  ShapeBarChangeShape,
  CropToShapeButton,
  FlipButtons,
  ShapeGeometryEditor,
  PictureBarCropToShape,
] as const;

/** Loads every part's module (tests render the editor on the server, which shows a part only once loaded). */
export async function preloadEditorParts(): Promise<void> {
  await Promise.all(PARTS.map((p) => p.preload()));
}

// The bar actions the tracks registered when their modules were imported (bar slot registry, objectBars.ts), now
// registered here, in the same order, each loading its module only where its switch shows it.
registerBarAction({
  id: 'crop-to-shape',
  kind: 'picture',
  group: 'main',
  order: 100,
  Component: function CropToShapeSlot(c: ObjectBarContext) {
    return useEditorTools().shapes ? <PictureBarCropToShape {...c} /> : null;
  },
});
registerBarAction({
  id: 'bend',
  kind: 'text',
  group: 'look',
  order: 100,
  Component: function BendSlot(c: ObjectBarContext) {
    const t = useEditorTools();
    // ed1 EO-8: with TEXT_EFFECTS_MENU_ON the text bar's Effects holds the bends.
    if (t.options?.textEffectsMenu) return null;
    return t.wordart && c.o.type === 'text' ? <BendBarAction {...c} /> : null;
  },
});
// ed1 EO-8 (TEXT_EFFECTS_MENU_ON): one `Effects ▾` on the text bar (looks and bends).
registerBarAction({
  id: 'effects',
  kind: 'text',
  group: 'look',
  order: 300,
  Component: function TextEffectsSlot(c: ObjectBarContext) {
    const t = useEditorTools();
    return t.options?.textEffectsMenu && t.wordart && c.o.type === 'text' ? (
      <TextEffectsBarAction {...c} />
    ) : null;
  },
});
// Track E: `Effects ▾` on the shape and picture bars (nothing with E's switch off).
function EffectsSlot(c: ObjectBarContext) {
  return useEditorTools().effects ? <EffectsBarAction {...c} /> : null;
}
registerBarAction({ id: 'effects', kind: 'shape', group: 'look', order: 300, Component: EffectsSlot });
registerBarAction({ id: 'effects', kind: 'picture', group: 'look', order: 300, Component: EffectsSlot });
