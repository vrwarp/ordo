/** Decorations. */
import { z } from 'zod';
import { Gradient, LineDash, PathFillMode, Rgba, Shadow, coord, length } from './primitives.ts';
import { ix } from './tables.ts';

/*
 * A decoration (design/27 M9, `ShapeObject.decor`, origin.role 'decor', locked): a z-run of plain PowerPoint
 * shapes drawn as one object, each part a path in the decoration's own `w × h` space with one of its paints.
 * Older builds strip it and draw the object's legacy fields, a line with no stroke: nothing. `ref` names a
 * decoration file (`DecorFile`), stored, named, collected and shipped as geometry files are (`pptxdecor:<n>`
 * from the converter, a SHA-256 from the hub); while it is read, its parts are drawn and `parts` is ignored.
 */
export const DECOR_LIMITS = {
  paints: 64,
  parts: 256,
  /** Path points of all its parts. */
  points: 16_384,
  /** Source shapes with a shadow (each is its own sprite). */
  shadowed: 24,
} as const;

/** One look of a decoration: what one PowerPoint shape drew. */
export const DecorPaint = z.object({
  /** A solid fill; alpha allowed. */
  fill: Rgba.optional(),
  /** Over `fill`, laid on each part's `frame`. */
  gradient: Gradient.optional(),
  stroke: z.object({ width: length, color: Rgba }).optional(),
  dash: LineDash.catch('solid').optional(),
  /** Under each source shape of this paint. */
  shadow: Shadow.optional(),
});
export type DecorPaint = z.infer<typeof DecorPaint>;

/** One path of a decoration, in its `w × h` space; parts are drawn in order. */
export const DecorPart = z.object({
  /** M L C Q Z and numbers (`cleanPathData`), at most 4,096 points. */
  d: z.string().max(40_000),
  /** Paint index; one out of the palette is not drawn. */
  p: ix(DECOR_LIMITS.paints),
  /** The first part of a source shape: its unit of shadow and stroke. */
  s: z.literal(1).optional(),
  /** A preset path's own fill mode. */
  fill: PathFillMode.catch('norm').optional(),
  /** false: not stroked (preset paths that only fill). */
  stroke: z.boolean().optional(),
  /** Continues the part before it (one path stored in pieces), as `ShapeGeomPath.cont`. */
  cont: z.boolean().optional().catch(undefined),
  /** The gradient frame: the source shape's x, y, w, h and rotation in the decoration's space. */
  frame: z.tuple([coord, coord, length, length, z.number().min(-360).max(360)]).optional(),
});
export type DecorPart = z.infer<typeof DecorPart>;

export const DecorData = z.object({
  w: z.number().min(0).max(1e9),
  h: z.number().min(0).max(1e9),
  paints: z.array(DecorPaint).min(1).max(DECOR_LIMITS.paints),
  /** Ignored while the file `ref` names is read (as `ShapeGeom.paths` beside `ShapeGeom.ref`). */
  parts: z.array(DecorPart).max(DECOR_LIMITS.parts),
  ref: z.string().min(1).max(100).optional().catch(undefined),
});
export type DecorData = z.infer<typeof DecorData>;

/** A decoration file (`DecorData.ref`): its parts, JSON of at most `GEOM_FILE_MAX_BYTES` in the content store. */
export const DecorFile = z.object({ parts: z.array(DecorPart).min(1).max(DECOR_LIMITS.parts) });
export type DecorFile = z.infer<typeof DecorFile>;
