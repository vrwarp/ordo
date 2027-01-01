/** The objects of a slide. */
import { z } from 'zod';
import { ChartData } from './charts.ts';
import { DecorData } from './decor.ts';
import {
  ArrowEnd,
  Box,
  Glow,
  Gradient,
  Id,
  LineCap,
  LineDash,
  LineJoin,
  Look3d,
  MAX,
  Play,
  Reflection,
  Rgba,
  Shadow,
  ShapeGeom,
  frac,
  length,
} from './primitives.ts';
import { TableData } from './tables.ts';
import { TextPara, TextRun, TextStyle, TextWarp, Writing } from './text.ts';

/**
 * Q53, Q66 (the provenance of the owner's named later project Q62): the picture of shapes an import drew many-point shapes
 * into (an image object of origin role 'raster'). `file` is the deck's SHA-256 and `slide` its place in the deck (the
 * containing slide's `pptx.fileId` and `pptx.index`, written again to detect a transplanted picture; the importer adds them),
 * `from` the scope the members came from, `cv`, `rv` and `pts` the converter version, the picture's version and the point
 * rule that planned the run, `h` the recipe hash's first 16 hex characters (the placeholder's tail), `n` the members, and
 * `refs` the members as [shapeId, nth, count] runs in z order (`nth` is the place among the elements of that scope with
 * that id, from 0, because ids repeat in real decks; absent when more than 32 runs are needed). About 1 KB at most.
 */
export const RasterOrigin = z.object({
  file: z
    .string()
    .regex(/^[0-9a-f]{64}$/)
    .optional(),
  slide: z.number().int().min(0).max(100_000).optional(),
  from: z.enum(['slide', 'layout', 'master']).catch('slide'),
  cv: z.number().int().min(1).max(1_000_000),
  rv: z.number().int().min(1).max(1_000),
  pts: z.number().int().min(1).max(1_000_000),
  h: z.string().regex(/^[0-9a-f]{16}$/),
  n: z.number().int().min(1).max(2_048),
  refs: z
    .array(
      z.tuple([
        z.number().int().min(0).max(2_147_483_647),
        z.number().int().min(0).max(100_000),
        z.number().int().min(1).max(2_048),
      ]),
    )
    .max(32)
    .optional(),
});
export type RasterOrigin = z.infer<typeof RasterOrigin>;

/** Where an object came from (an imported PowerPoint shape), for grouping, re-import and 'apply to similar'. */
export const ObjectOrigin = z.object({
  /** 'pptx' */
  src: z.string().max(16),
  /** p:cNvPr id */
  shapeId: z.number().int().min(0).max(2_147_483_647).optional(),
  /** 'title' | 'body' | 'body:2' | 'subTitle' ... */
  ph: z.string().max(40).optional(),
  /**
   * title|body|text|picture|shape|bg|deco|poster|cell|grid|art|table|chart|decor|ole|ink|math (a string: the
   * list can grow). cell: a table cell's text; grid: a table's locked fills and lines (M6); table, chart: the
   * object carries `table` or `chart` (M9); decor: a decoration (`ShapeObject.decor`); ole, ink, math: the
   * deck's own fallback picture of an embedded object, ink or an equation, locked.
   */
  role: z.string().max(20).optional(),
  /** A flattened group or a shape+text pair: selected together. */
  group: z.number().int().min(0).max(100_000).optional(),
  /** Q53, Q66: what a picture of shapes (role 'raster') was made of, for the named later project Q62. Only that role carries it. */
  raster: RasterOrigin.optional(),
});
export type ObjectOrigin = z.infer<typeof ObjectOrigin>;

/**
 * Fields every slide object has. `locked`: move, resize, delete and z-order only (the content mark on imported art).
 * `lock` (0.17.0): the user's lock, 'all' (Lock) or 'position' (Lock position only); 'none' only on an imported
 * background (`origin.role 'bg'`, locked when it has none) the user unlocked. A malformed value is dropped and the
 * object kept. `alt`: what it shows, for people who cannot see it. `link`: where a click on it leads in a show
 * (`safeLink`). None of these is drawn.
 */
const common = {
  origin: ObjectOrigin.optional(),
  locked: z.boolean().optional(),
  lock: z.enum(['all', 'position', 'none']).optional().catch(undefined),
  alt: z.string().max(2000).optional().catch(undefined),
  link: z.string().max(2000).optional().catch(undefined),
};

/**
 * Where a verse begins in the text of a box (design/33 §8): `digits` is the length of its number when that is shown.
 * `verse` 0: pasted words with no verse known. `para`: it begins a paragraph (2), or goes on from a quotation in one (1).
 */
export const VerseMark = z.object({
  at: z.number().int().min(0).max(MAX.text),
  digits: z.number().int().min(0).max(3),
  chapter: z.number().int().min(0).max(1000),
  verse: z.number().int().min(0).max(1000),
  para: z
    .union([z.literal(1), z.literal(2)])
    .optional()
    .catch(undefined),
});
export type VerseMark = z.infer<typeof VerseMark>;

/**
 * The Bible passage in a box. Its marks move with the words in every edit (textEdit.ts); `end` is where the words stop
 * and the box's own reference line may follow. `id` is the same on every slide of one reading. An older build drops it
 * and keeps the words.
 */
export const Passage = z.object({
  id: Id,
  /** "ESV", "web-protestant": `translationLabel` gives what people read. */
  translation: z.string().max(200),
  book: z.string().max(200),
  provider: z.string().max(200),
  fetchedAt: z.string().max(100),
  /** Its slides were made for it: the verses can go over more or fewer of them. Absent: a verse in someone's box. */
  reading: z.boolean().optional().catch(undefined),
  /** How the reading is shared over its slides; absent: even words. */
  split: z.literal('paragraphs').optional().catch(undefined),
  /** `passageMade` of the words as they were added, while nobody has changed them. */
  made: z.string().max(20).optional().catch(undefined),
  end: z.number().int().min(0).max(MAX.text),
  marks: z.array(VerseMark).min(1).max(1000),
});
export type Passage = z.infer<typeof Passage>;

/** The longest prompt of an empty box (`TextObject.prompt`). */
export const PROMPT_MAX = 200;

export const TextObject = z.object({
  id: Id,
  type: z.literal('text'),
  box: Box,
  text: z.string().max(MAX.text),
  style: TextStyle,
  opacity: z.number().min(0).max(1).default(1),
  runs: z.array(TextRun).max(2000).optional(),
  paras: z.array(TextPara.nullable()).max(5000).optional(),
  /** M9: the text drawn bent to a WordArt shape. */
  warp: TextWarp.optional().catch(undefined),
  /** M9: vertical text in its quarter-turned box. */
  writing: Writing.optional().catch(undefined),
  /**
   * M9, PowerPoint anchorCtr: the text block, as wide as its widest line, is centred in the box and the
   * paragraphs align inside it. Older builds draw the lines at their own alignment.
   */
  centerBlock: z.boolean().optional().catch(undefined),
  /** M9: the text's 3-D look (with its shape's, unless `flat`). */
  look3d: Look3d.optional().catch(undefined),
  passage: Passage.optional().catch(undefined),
  /**
   * What the box asks for while it is empty, where its layout says so (design/31 W13): shown in an editor and never on
   * a screen (`withoutFrames`). On a layout itself the words of a placeholder are its prompt.
   */
  prompt: z.string().max(PROMPT_MAX).optional().catch(undefined),
  ...common,
});
export type TextObject = z.infer<typeof TextObject>;

/**
 * The share of the source picture cut from each side (PowerPoint's `a:srcRect`/100,000), applied before
 * `fit`: what is left is the picture `fit` places in the box. A negative share extends the picture past
 * that side instead, and the extension draws transparent (design/27 §3.1).
 */
export const ImageCrop = z.object({ l: frac, t: frac, r: frac, b: frac });
export type ImageCrop = z.infer<typeof ImageCrop>;

export const ImageObject = z.object({
  id: Id,
  type: z.literal('image'),
  box: Box,
  mediaId: Id,
  /** The clip this object plays in its box, at its z-order (design/27 §7.2); `mediaId` is its poster. */
  play: Play.optional(),
  fit: z.enum(['contain', 'cover', 'stretch']).default('contain'),
  opacity: z.number().min(0).max(1).default(1),
  radius: length.default(0),
  /** Absent in older builds, which strip it and draw the whole picture (design/27 §3.2). */
  crop: ImageCrop.optional(),
  /**
   * Mirrored about the box's centre before the box's rotation, crop and mask included (PowerPoint's
   * `flipH`/`flipV`; a crop share keeps naming the source's side). Older builds draw the picture unflipped.
   */
  flipH: z.boolean().optional(),
  flipV: z.boolean().optional(),
  /**
   * The picture is cut to this geometry in its box (the union of its filled paths); `radius` applies only
   * without one (design/27 §3.1).
   */
  mask: ShapeGeom.optional(),
  /** Lighter or darker, more or less contrast, -1 to 1 each (0: as it is); an older build draws the picture as it is. */
  adjust: z
    .object({ brightness: z.number().min(-1).max(1), contrast: z.number().min(-1).max(1) })
    .optional()
    .catch(undefined),
  shadow: Shadow.optional(),
  softEdge: length.optional(),
  /**
   * B5 Part B (owner OQ1): the picture's reflection and inner shadow from PowerPoint (`PICTURE_FX_ON`). Optional,
   * no migration; a malformed value is dropped rather than failing the slide, and an older build strips both and
   * draws the picture plain.
   */
  reflection: Reflection.optional().catch(undefined),
  innerShadow: Shadow.optional().catch(undefined),
  /** M9: the picture's 3-D look (a bevelled or turned picture frame). */
  look3d: Look3d.optional().catch(undefined),
  /**
   * M9: the families the text of a vector picture uses (an EMF or WMF the hub converted, `VECTOR_MIME`):
   * shipped and awaited like text fonts. Older builds strip it; they do not draw vector pictures.
   */
  vectorFonts: z.array(z.string().max(300)).max(8).optional().catch(undefined),
  ...common,
});
export type ImageObject = z.infer<typeof ImageObject>;

/**
 * `shape` stays rect, ellipse or line and `fill` a solid colour: what an older build draws. The M6 fields
 * (design/27 §3.1) draw the PowerPoint shape: its geometry, a gradient instead of `fill`, the line's dash and
 * arrowheads, flips about the box's centre (before the rotation) and the effects: an outer shadow, a glow
 * and a soft edge (the shape's edges fading out over that many logical px).
 */
export const ShapeObject = z.object({
  id: Id,
  type: z.literal('shape'),
  box: Box,
  shape: z.enum(['rect', 'ellipse', 'line']),
  fill: Rgba.optional(),
  stroke: z.object({ width: length, color: Rgba }).optional(),
  opacity: z.number().min(0).max(1).default(1),
  radius: length.default(0),
  geom: ShapeGeom.optional(),
  gradient: Gradient.optional(),
  dash: LineDash.catch('solid').optional(),
  lineJoin: LineJoin.catch('miter').optional(),
  lineCap: LineCap.catch('flat').optional(),
  ends: z.object({ head: ArrowEnd.optional(), tail: ArrowEnd.optional() }).optional(),
  flipH: z.boolean().optional(),
  flipV: z.boolean().optional(),
  shadow: Shadow.optional(),
  glow: Glow.optional(),
  softEdge: length.optional(),
  /*
   * M9: what the shape draws instead of its geometry. A drawer keeps at most one, in this order (table,
   * chart, decor), and draws no `look3d` with any of them; an older build draws the legacy fields above.
   */
  table: TableData.optional().catch(undefined),
  chart: ChartData.optional().catch(undefined),
  decor: DecorData.optional().catch(undefined),
  /** A QR code: the text it opens, which its `decor` draws (the editor's ops/qr.ts). An older build drops it and draws the code. */
  qr: z.string().min(1).max(1000).optional().catch(undefined),
  /** M9: the shape's 3-D look. */
  look3d: Look3d.optional().catch(undefined),
  ...common,
});
export type ShapeObject = z.infer<typeof ShapeObject>;

export const SlideObject = z.discriminatedUnion('type', [TextObject, ImageObject, ShapeObject]);
export type SlideObject = z.infer<typeof SlideObject>;

export const ExtractedText = z.object({
  text: z.string().max(MAX.text),
  box: Box,
  fontSizePx: z.number().min(0).max(5000).optional(),
});
export type ExtractedText = z.infer<typeof ExtractedText>;
