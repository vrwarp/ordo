/** Ids, sizes, colors, outlines and the other values the rest is made of. */
import { z } from 'zod';
import { BEVEL_PRESETS, CAMERA_PRESETS, LIGHT_DIRECTIONS, LIGHT_RIGS, MATERIALS } from '../three-names.ts';

/**
 * Bounds (design/25 "validate at entry"): every string, array, record and number has a limit far above any
 * real use, so a damaged or hostile record is refused at the boundary instead of reaching a renderer. The
 * render plan clamps further at the point of use.
 */
export const MAX = {
  id: 200,
  name: 500,
  text: 20_000,
  long: 200_000,
  coord: 100_000,
  ms: 86_400_000,
} as const;
export const name = () => z.string().max(MAX.name);
/** A record with at most `n` keys. */
export function bounded<T extends z.ZodType>(schema: T, n: number): T {
  return schema.refine((o) => Object.keys(o as object).length <= n, { message: `at most ${n} entries` }) as T;
}

/** ULID string identifiers for every stored entity. */
export const Id = z.string().min(1).max(MAX.id);
export type Id = z.infer<typeof Id>;

/** Logical canvas is 1920x1080; outputs scale. */
export const LOGICAL_WIDTH = 1920;
export const LOGICAL_HEIGHT = 1080;

/*
 * Media playing in place (design/27 §3.1, §8). Enums inside these new fields use .catch(default), so a
 * value a later release adds degrades instead of failing Slide.safeParse. Trims are baked into the clip at
 * ingest, so there are no trim fields.
 */

export const MediaOnEnd = z.enum(['hold', 'black', 'advance']);
export type MediaOnEnd = z.infer<typeof MediaOnEnd>;

/** The clip an ImageObject plays in its box; `ImageObject.mediaId` stays the poster an older build draws. */
export const Play = z.object({
  mediaId: Id,
  /** click: goes live paused at 0, and F8 plays it. */
  start: z.enum(['auto', 'click']).catch('auto').optional(),
  loop: z.boolean().optional(),
  /** 'black' is PowerPoint's "Rewind after playing": the poster shows again. */
  onEnd: MediaOnEnd.catch('hold').optional(),
  /** 20·log10(vol/100000) of PowerPoint's volume. */
  gainDb: z.number().min(-100).max(100).optional(),
  muted: z.boolean().optional(),
  /** false: PowerPoint's "Hide while not playing" (no poster). */
  showWhenStopped: z.boolean().optional(),
});
export type Play = z.infer<typeof Play>;

/** One sound per slide (PowerPoint's embedded audio). */
export const SlideSound = z.object({
  mediaId: Id,
  start: z.enum(['auto', 'click']).catch('auto').optional(),
  loop: z.boolean().optional(),
  gainDb: z.number().min(-100).max(100).optional(),
  muted: z.boolean().optional(),
  /** PowerPoint's numSld: plays across this many shown slides of the same plan item. */
  slides: z.number().int().min(1).max(999).optional(),
});
export type SlideSound = z.infer<typeof SlideSound>;

const channel = z.number().min(0).max(255);
/** The colours of a deck's theme by what they are for (`DeckLook`), then by the names PowerPoint has for them. */
export const ThemeColor = z.enum([
  'title',
  'body',
  'background',
  'lt1',
  'dk1',
  'lt2',
  'dk2',
  'accent1',
  'accent2',
  'accent3',
  'accent4',
  'accent5',
  'accent6',
  'hlink',
]);
export type ThemeColor = z.infer<typeof ThemeColor>;

/**
 * A colour as it is drawn. `theme`: the theme colour it was taken as, or stands in for, so that it goes along when the
 * deck gets another theme (design/31 §4.8d). Only the editor reads it: what is drawn is always the value beside it, and
 * a build that does not know it drops it.
 */
export const Rgba = z.object({
  r: channel,
  g: channel,
  b: channel,
  a: z.number().min(0).max(1),
  theme: ThemeColor.optional().catch(undefined),
});
export type Rgba = z.infer<typeof Rgba>;

export const coord = z.number().min(-MAX.coord).max(MAX.coord);
export const length = z.number().min(0).max(MAX.coord);
export const Box = z.object({
  x: coord,
  y: coord,
  w: coord,
  h: coord,
  rotation: z.number().min(-36_000).max(36_000).default(0),
});
export type Box = z.infer<typeof Box>;

/** A drop shadow: offset, blur and colour (TextStyle, runs, and later shapes and pictures). */
export const Shadow = z.object({ dx: coord, dy: coord, blur: length, color: Rgba });
export type Shadow = z.infer<typeof Shadow>;
/**
 * B5 Part B: a picture's reflection (PowerPoint's `a:reflection`, the mirror presets only): a copy of the picture
 * flipped about its bottom edge, `dist` below it, blurred by `blur` (σ = blur / √6, as a shadow), its alpha fading
 * from `stA` at `stPos` to `endA` at `endPos` (shares of the box height; nothing past `endPos`). Older builds strip
 * it and draw the picture plain.
 */
export const Reflection = z.object({
  dist: length,
  blur: length,
  stA: z.number().min(0).max(1),
  stPos: z.number().min(0).max(1),
  endA: z.number().min(0).max(1),
  endPos: z.number().min(0).max(1),
});
export type Reflection = z.infer<typeof Reflection>;
/** A glow around text (a blurred copy with no offset). */
export const Glow = z.object({ radius: length, color: Rgba });
export type Glow = z.infer<typeof Glow>;

/** A signed share of a length, -1..1 (design/27 §3.1). */
export const frac = z.number().min(-1).max(1);

/*
 * Shape geometry and paint (design/27 §3.1, §15 M6). An older build strips these fields and draws the legacy
 * values written beside them: `ShapeObject.shape` (rect, ellipse or line) with `fill` as a solid colour (the
 * first gradient stop), `TextStyle.color`, the whole picture.
 */

/**
 * A linear or radial gradient over a box (a shape's fill, gradient text). Stops are sorted by `at`.
 * - linear: `angle` is OOXML's `a:lin ang` in degrees, clockwise from left→right (90 = top→bottom); the
 *   stops run across the box's projection on that direction, from corner to corner. `scaled` (OOXML
 *   `scaled="1"`) takes the angle in a square and stretches it with the box, so 45° runs corner to corner.
 * - radial (OOXML path gradients): `at` 0 is the focus, 1 the farthest corner of the box, on an ellipse of
 *   the box's aspect; `center` is the focus in box fractions from the top-left corner (absent: the centre,
 *   0.5, 0.5; OOXML's fillToRect l t r b gives ((1 + l − r)/2, (1 + t − b)/2)).
 */
export const Gradient = z.object({
  kind: z.enum(['linear', 'radial']).catch('linear'),
  angle: z.number().min(-36_000).max(36_000).optional(),
  scaled: z.boolean().optional(),
  stops: z
    .array(z.object({ at: z.number().min(0).max(1), color: Rgba }))
    .min(2)
    .max(16),
  center: z.object({ x: frac, y: frac }).optional(),
});
export type Gradient = z.infer<typeof Gradient>;

/** How a geometry path is filled: 'none' unfilled; the shaded modes blend the fill towards white or black. */
export const PathFillMode = z.enum(['norm', 'none', 'lighten', 'lightenLess', 'darken', 'darkenLess']);
export type PathFillMode = z.infer<typeof PathFillMode>;

/**
 * One stored path of a geometry (`ShapeGeom.paths`, `GeomFile.paths`). `d` uses only M, L, C, Q and Z with
 * numbers (the render plan re-tokenises it, at most 4,096 points per path) in the path's own space `w` x `h`,
 * scaled to the box; a side of 0 means the box's own logical px on that axis.
 * `cont` (M6): the path continues the one before it, so the two are drawn as one path (one even-odd fill,
 * stroked together; the first path's fill mode and stroke flag): a traced outline whose holes all sit
 * inside it, too long for one path, is stored in pieces cut at its sub-paths' starts. A build without
 * `cont` fills each piece on its own (holes filled where a piece has no outline); `cont` on the first
 * path means nothing.
 */
export const ShapeGeomPath = z.object({
  d: z.string().max(40_000),
  w: z.number().min(0).max(1e9),
  h: z.number().min(0).max(1e9),
  fill: PathFillMode.catch('norm').optional(),
  stroke: z.boolean().optional(),
  cont: z.boolean().optional().catch(undefined),
});
export type ShapeGeomPath = z.infer<typeof ShapeGeomPath>;

/**
 * A DrawingML geometry: a preset by name (POI's table, evaluated at draw time, so a resize keeps the corners
 * and adjust values; `adj` pairs override the preset's adjust values by name, pairs so no deck string is a
 * key), or the paths of a custGeom, already evaluated (`ShapeGeomPath`). A known preset wins over `paths`; an
 * unknown one with no paths draws the legacy shape.
 * `ref` (M6 round 2): the paths are stored once in a geometry file (`GeomFile`), named here by the SHA-256 of
 * its JSON in the content store (`/files/<ref>`), and read like a picture: a traced decoration of 100-1,000 KB
 * of path text, which a layout repeats on every slide and a slide at several sizes, travels once per library
 * instead of inside every slide. While the file is read, its paths are drawn and `paths` beside it (if any)
 * is ignored; without it (not read yet, missing, an older build that strips `ref`) the geometry is `paths`,
 * else the legacy shape. The converter writes placeholders (`pptxgeom:<n>`) that the hub replaces.
 */
export const ShapeGeom = z.object({
  preset: z.string().max(40).optional(),
  adj: z
    .array(z.tuple([z.string().max(16), z.number().min(-1e7).max(1e7)]))
    .max(10)
    .optional(),
  paths: z.array(ShapeGeomPath).max(8).optional(),
  ref: z.string().min(1).max(100).optional().catch(undefined),
  /**
   * Adjust values past `adj`'s ±1e7 (M9): the angles of arc, pie, chord, blockArc and circularArrow go to
   * 21,599,999 (60,000ths of a degree). A build that reads it prefers a pair here over the pair of the same
   * name in `adj`; `adj` beside it holds the value clamped to ±1e7, which an older build draws.
   */
  adjWide: z
    .array(z.tuple([z.string().max(16), z.number().min(-21_600_000).max(21_600_000)]))
    .max(10)
    .optional()
    .catch(undefined),
});
export type ShapeGeom = z.infer<typeof ShapeGeom>;

/**
 * A geometry file (`ShapeGeom.ref`, M6 round 2): one geometry's paths, the JSON the content store holds under
 * its SHA-256 (`application/json`, at most `GEOM_FILE_MAX_BYTES`). Each path is bounded as an inline path is
 * and re-tokenised by every reader. M9 widens a file to 64 paths (262,144 points), a traced outline too large
 * for 8: a file is not part of a slide, so the inline `ShapeGeom.paths` keeps its 8, and an older build that
 * refuses a widened file draws the inline paths, else the legacy shape.
 */
export const GeomFile = z.object({ paths: z.array(ShapeGeomPath).min(1).max(64) });
export type GeomFile = z.infer<typeof GeomFile>;

/** The largest geometry or decoration file a reader parses: 64 paths of 40,000 characters and their fields. */
export const GEOM_FILE_MAX_BYTES = 2_600_000;

/** A geometry file's name in the content store (`ShapeGeom.ref` as the hub writes it): a SHA-256 in hex. */
export function isGeomFileRef(ref: unknown): ref is string {
  return typeof ref === 'string' && ref.length === 64 && /^[0-9a-f]{64}$/.test(ref);
}

/** A line's dash pattern (OOXML prstDash; 'long…' are lgDash…), relative to the line width. */
export const LineDash = z.enum([
  'solid',
  'dot',
  'dash',
  'dashDot',
  'longDash',
  'longDashDot',
  'longDashDotDot',
  'sysDot',
  'sysDash',
  'sysDashDot',
  'sysDashDotDot',
]);
export type LineDash = z.infer<typeof LineDash>;

/**
 * A line's joins (OOXML `a:round`, `a:bevel`, `a:miter` of `a:ln`) and caps (`a:ln cap`: flat, rnd, sq);
 * M6 repair. Absent: miter joins (limit 8) and flat caps, what every build drew before.
 */
export const LineJoin = z.enum(['miter', 'round', 'bevel']);
export type LineJoin = z.infer<typeof LineJoin>;
export const LineCap = z.enum(['flat', 'round', 'square']);
export type LineCap = z.infer<typeof LineCap>;

/** The size of an arrowhead's width or length (OOXML sm, med, lg), relative to the line width. */
const ArrowSize = z.enum(['sm', 'med', 'lg']);

/** An arrowhead at one end of an open path (OOXML headEnd at its start, tailEnd at its end). */
export const ArrowEnd = z.object({
  type: z.enum(['none', 'triangle', 'stealth', 'arrow', 'oval', 'diamond']).catch('none'),
  w: ArrowSize.catch('med').optional(),
  len: ArrowSize.catch('med').optional(),
});
export type ArrowEnd = z.infer<typeof ArrowEnd>;

/*
 * PowerPoint 3-D (design/27 M9, `look3d` on shapes, pictures and text objects): the bevelled, extruded and
 * turned look of `a:scene3d` and `a:sp3d`, in degrees and logical px, names from `three-names.ts`. An older
 * build strips it and draws the object flat (LibreOffice's own look for most worship 3-D); the converter folds
 * a front camera's `rev` into `box.rotation`, so the flat object keeps its turn in the plane.
 */

/** Degrees, a turn on any axis (OOXML 60,000ths of a degree ÷ 60,000). */
const deg = z.number().min(-36_000).max(36_000);

export const BevelPreset = z.enum(BEVEL_PRESETS);
export type BevelPreset = z.infer<typeof BevelPreset>;

/** A bevel: its profile and its width and height in logical px (OOXML's default 76,200 EMU is 12 px). */
export const Bevel = z.object({
  prst: BevelPreset.catch('circle'),
  w: z.number().min(0).max(1_000),
  h: z.number().min(0).max(1_000),
});
export type Bevel = z.infer<typeof Bevel>;

export const Camera3d = z.object({
  prst: z.enum(CAMERA_PRESETS).catch('orthographicFront'),
  /** Degrees (OOXML fov ÷ 60,000). */
  fov: z.number().min(0).max(180).optional(),
  /** lat, lon, rev in degrees: replaces the preset's angles. */
  rot: z.tuple([deg, deg, deg]).optional(),
  zoom: z.number().min(0.01).max(100).optional(),
});
export type Camera3d = z.infer<typeof Camera3d>;

export const Light3d = z.object({
  rig: z.enum(LIGHT_RIGS).catch('threePt'),
  dir: z.enum(LIGHT_DIRECTIONS).catch('t').optional(),
  rot: z.tuple([deg, deg, deg]).optional(),
});
export type Light3d = z.infer<typeof Light3d>;

export const Look3d = z.object({
  /** bevelT: the lit rim of the front face. */
  bevel: Bevel.optional(),
  /** bevelB: seen only past a quarter turn. */
  back: Bevel.optional(),
  /** extrusionH, logical px. */
  depth: z.number().min(0).max(1_000).optional(),
  /** sp3d z: towards the camera (seen with a perspective camera only). */
  lift: z.number().min(-1_000).max(1_000).optional(),
  contour: z.object({ width: z.number().min(0).max(500), color: Rgba }).optional(),
  /** extrusionClr, resolved; absent: the line colour, else the fill colour. */
  side: Rgba.optional(),
  material: z.enum(MATERIALS).catch('warmMatte').optional(),
  /** Absent: threePt from the top. */
  light: Light3d.optional(),
  /** Absent: orthographicFront. */
  camera: Camera3d.optional(),
  /** The silhouette's edge lies this far outside the object's own edge (a picture under its frame). */
  grow: z.number().min(0).max(500).optional(),
  /** Text: a:flatTx, stays flat on a turned shape. */
  flat: z.boolean().optional(),
});
export type Look3d = z.infer<typeof Look3d>;
