/** Media, generated backgrounds, countdowns and fonts. */
import { z } from 'zod';
import { MidiTrigger } from './midi.ts';
import { Id, MAX, name } from './primitives.ts';

export const FileRef = z.object({
  hash: z.string().max(128),
  bytes: z.number().int().min(0),
  mime: z.string().max(200),
  path: z.string().max(1000),
});
export type FileRef = z.infer<typeof FileRef>;

export const MediaKind = z.enum(['video', 'image', 'audio']);
export type MediaKind = z.infer<typeof MediaKind>;

/**
 * The part of the original a media item keeps, baked into its delivery at ingest (PowerPoint's trim,
 * design/27 §8 "Hub"). Two items made from the same file with different trims are different clips.
 */
export const MediaTrim = z.object({
  startMs: z.number().int().min(0).max(MAX.ms),
  endMs: z.number().int().min(0).max(MAX.ms),
});
export type MediaTrim = z.infer<typeof MediaTrim>;

/** The name of an option of a generated background (`packages/renderer/src/motion`), a plain word. */
const MotionOption = z
  .string()
  .max(40)
  .regex(/^[a-z][a-z0-9-]*$/);
const MotionColor = z.string().regex(/^#[0-9a-f]{6}$/i);

/**
 * A generated background (design/32, ADR 0023): the recipe of a picture the screens draw themselves, moving, in
 * place of the media item's still. The recipe is whole, not a pointer to a scene of the app's list, so a song keeps
 * its background when a later version changes the list. The item is an ordinary image: its `original` is the
 * recipe's first moment, drawn by the operator's browser. A reader that does not know this field, a screen that
 * cannot draw the recipe and a venue that wants no movement all show that still.
 *
 * `v` is the way it is drawn: 1 as in 0.18.0, 2 with real light. A stored background keeps its own, since its still was
 * drawn that way; a screen that does not know the number shows the still. An option left out is not in the picture.
 */
export const GeneratedSpec = z.object({
  v: z.number().int().min(1).max(1000),
  /** The scene of the app's list it was made from (its name in the picker), for finding the item again. */
  preset: z.string().max(80).optional(),
  field: MotionOption,
  light: MotionOption.optional(),
  shade: MotionOption.optional(),
  shadeBlend: MotionOption.optional(),
  shape: MotionOption.optional(),
  shapeBlend: MotionOption.optional(),
  dust: MotionOption.optional(),
  dustBlend: MotionOption.optional(),
  symbol: MotionOption.optional(),
  symbolStyle: MotionOption.optional(),
  grace: MotionOption.optional(),
  finish: MotionOption.optional(),
  /** The picture mirrored: in water below, from side to side and so on. */
  mirror: MotionOption.optional(),
  /** The symbol on the plain throws a long shadow: over the 'ground', or through the 'air' too. */
  shadow: MotionOption.optional(),
  /** Ground, body and light. */
  colors: z.tuple([MotionColor, MotionColor, MotionColor]),
  /** How lively: 0 barely moves, 1 moves fastest. */
  energy: z.number().min(0).max(1),
  /** Where the light stands on its arc, 0 left to 1 right. */
  sun: z.number().min(0).max(1),
  /** The shadow and the shape stand here, x and y from the middle, and this many times as large; else in the middle. */
  place: z
    .tuple([z.number().min(-1).max(1), z.number().min(-1).max(1), z.number().min(0.2).max(4)])
    .optional(),
  /** The symbol's place: x from the middle, y of its foot, its height; the picture is 1 high. */
  x: z.number().min(-1).max(1).default(0),
  y: z.number().min(-1).max(1).optional(),
  height: z.number().min(0).max(2).optional(),
  seed: z.number().int().min(0).max(1_000_000),
  /** Where the words stand, so that no light dazzles there (from `v` 2): 'top', 'bottom', 'none'; else the middle. */
  words: MotionOption.optional(),
  /** Optional fourth accent colour for split-toning patterns, particles, symbols and grace notes. */
  accent: MotionColor.optional(),
  /** 'dark' (default, dark ceiling for white text) or 'light' (parchment floor for dark text). */
  tone: z.enum(['dark', 'light']).optional(),
  /** Follow the live song's section labels (Verse/Chorus/Bridge/Tag) to open and settle the picture. */
  swell: z.boolean().optional(),
  /** A building or a landscape passes on and on, this way; else back and forth. */
  pan: z.enum(['left', 'right']).optional(),
  /** Independent movement speed (0 still to 1 upbeat praise); absent falls back to `energy`. */
  speed: z.number().min(0).max(1).optional(),
  /** Independent particle density (0 sparse to 1 full); absent falls back to `energy`. */
  density: z.number().min(0).max(1).optional(),
  /** Spatial scale of shadows and patterns (0.5 zoomed out to 2 zoomed in); default 1. */
  scale: z.number().min(0.5).max(2).optional(),
  /** Per-layer strength (0 to 1, default 1). */
  lightAmt: z.number().min(0).max(1).optional(),
  shadeAmt: z.number().min(0).max(1).optional(),
  shapeAmt: z.number().min(0).max(1).optional(),
  dustAmt: z.number().min(0).max(1).optional(),
  symbolAmt: z.number().min(0).max(1).optional(),
  finishAmt: z.number().min(0).max(1).optional(),
  /** Word-pocket softening/protection strength (0 to 1, default 1). */
  zoneAmt: z.number().min(0).max(1).optional(),
});
export type GeneratedSpec = z.infer<typeof GeneratedSpec>;

/** HH:MM in the venue's time zone. */
export const TimeOfDay = z.string().regex(/^\d{2}:\d{2}$/);
/** The longest countdown for a length: a day. */
export const COUNTDOWN_MAX_MS = 24 * 3600_000;
export const CountdownLength = z.number().int().min(1000).max(COUNTDOWN_MAX_MS);

/**
 * A drawn countdown timer (design/38, ADR 0033): the screens draw it from this, over the media item's still. Like a
 * generated background the item is an ordinary image, and this says which drawing it is and what it counts to: a
 * length from the moment it comes up, or a time of day. Exactly one of the two.
 *
 * `original` is the still with the time it starts at on it, for lists, pages and files; `delivery` the one without
 * numerals, which lies under the moving one on a screen and must not show a time that is not true. A build that does
 * not know this field shows that picture.
 */
export const CountdownSpec = z
  .object({
    v: z.number().int().min(1).max(1000),
    /** The timer's id in the renderer's list (`COUNTDOWNS`). */
    scene: z
      .string()
      .max(40)
      .regex(/^[a-z][a-z0-9-]*$/),
    /** The drawing its stills have. On a screen each showing has another (`LiveState.countdownTurn`). */
    seed: z.number().int().min(1).max(1_000_000).default(1),
    lengthMs: CountdownLength.optional(),
    timeOfDay: TimeOfDay.optional(),
  })
  .refine((c) => (c.lengthMs === undefined) !== (c.timeOfDay === undefined), 'a length or a time of day');
export type CountdownSpec = z.infer<typeof CountdownSpec>;

export const Media = z.object({
  id: Id,
  rev: z.number().int().min(0).default(1),
  name: name(),
  tags: z.array(z.string().max(200)).max(200).default([]),
  kind: MediaKind,
  original: FileRef,
  delivery: FileRef.optional(),
  poster: FileRef.optional(),
  state: z.enum(['uploaded', 'processing', 'ready', 'failed']),
  error: z.string().max(5000).optional(),
  durationMs: z
    .number()
    .min(0)
    .max(10 * MAX.ms)
    .optional(),
  /** Full untrimmed duration of `original` (kept across non-destructive re-trims). */
  sourceDurationMs: z
    .number()
    .min(0)
    .max(10 * MAX.ms)
    .optional(),
  width: z.number().min(0).max(MAX.coord).optional(),
  height: z.number().min(0).max(MAX.coord).optional(),
  hasAlpha: z.boolean().optional(),
  loop: z.boolean().default(false),
  isBackground: z.boolean().default(false),
  audio: z
    .object({
      pairId: Id.optional(),
      gainDb: z.number().min(-100).max(100).default(0),
      loudnessLufs: z.number().min(-200).max(100).optional(),
    })
    .optional(),
  trim: MediaTrim.optional(),
  /** Optional MIDI trigger (e.g. stage color preset) fired when this media is used as a slide background. */
  midi: MidiTrigger.optional().catch(undefined),
  /** The recipe of a generated background; `original` is its still. One that does not read is left out: the still stays. */
  generated: GeneratedSpec.optional().catch(undefined),
  /** The recipe of a drawn countdown timer. One that does not read is left out: the still stays. */
  countdown: CountdownSpec.optional().catch(undefined),
  createdAt: z.string().max(100).optional(),
  updatedAt: z.string().max(100).optional(),
});
export type Media = z.infer<typeof Media>;

/** Whose face a stand-in row holds: the matched family and the weight of its face (`Font.standIn`). */
export const FontStandIn = z.object({
  family: z.string().min(1).max(300),
  weight: z.number().min(0).max(1000),
  /** The size it is drawn at, as a share of the text's (`FontMatchFace.scale`); absent: 1. */
  scale: z.number().min(0.5).max(2).optional().catch(undefined),
});
export type FontStandIn = z.infer<typeof FontStandIn>;

export const Font = z.object({
  id: Id,
  family: z.string().max(300),
  weight: z.number().min(0).max(1000),
  style: z.enum(['normal', 'italic']),
  file: FileRef,
  source: z.enum(['upload', 'google', 'bundled']),
  /** CSS `unicode-range` of a subset face (a Google Fonts subset), passed to `FontFace` (design/27 §10). */
  unicodeRange: z.string().max(4000).optional(),
  /**
   * A deck-embedded face (B3 embedded fonts, design/27 §10 M8): the presentation whose objects alone use it, written
   * by the import that decoded it. Absent: a library face. The hub keeps a scoped row in its own table (`deck_fonts`,
   * migration 17), which a build before 0.14 never reads: after a rollback that build neither lists, replaces nor
   * deletes the face, nor uses it as a library face (design/12 "Rollback to 0.13.0").
   */
  scope: Id.optional().catch(undefined),
  /** The embedded face's OS/2 fsType and EOT subset flag (view-only rules come in a later round). */
  embed: z
    .object({ fsType: z.number().int().min(0).max(65_535), subset: z.boolean() })
    .optional()
    .catch(undefined),
  /**
   * A stand-in (a font match, standins.ts): the row is registered under `family`, a family the library lacks, but its
   * file is this other family's face. Absent: the family's own face. A malformed value reads as absent, which would
   * make the row a real face, so the hub parses its own rows with `FontStandIn` and drops one that fails.
   */
  standIn: FontStandIn.optional().catch(undefined),
});
export type Font = z.infer<typeof Font>;
