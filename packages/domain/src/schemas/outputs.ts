/** Looks, screens and sound. */
import { z } from 'zod';
import { Transition } from './motion.ts';
import { Box, Id, Rgba, bounded, coord, length, name } from './primitives.ts';
import { TextStyle } from './text.ts';
import { CountdownCorner, CountdownPreset } from './timers.ts';

export const LayerName = z.enum(['background', 'slide', 'lowerThird', 'media', 'props']);
export type LayerName = z.infer<typeof LayerName>;
export const LAYER_ORDER: readonly LayerName[] = ['background', 'slide', 'lowerThird', 'media', 'props'];

export const LayerRule = z.object({ visible: z.boolean() });
export type LayerRule = z.infer<typeof LayerRule>;

export const SlideRule = z.discriminatedUnion('mode', [
  z.object({ mode: z.literal('authored') }),
  z.object({
    mode: z.literal('lyricOnly'),
    style: TextStyle,
    band: Box,
    nextSlide: z.object({ style: TextStyle, band: Box }).optional(),
    nonSong: z.enum(['text', 'none']).default('text'),
  }),
  z.object({ mode: z.literal('hidden') }),
]);
export type SlideRule = z.infer<typeof SlideRule>;

export const PropBox = TextStyle.extend({ box: Box });
export type PropBox = z.infer<typeof PropBox>;

export const StagePreset = z.enum(['auto', 'worship', 'split', 'prompter']);
export type StagePreset = z.infer<typeof StagePreset>;

export const StageNotesScale = z.enum(['sm', 'md', 'lg', 'xl']);
export type StageNotesScale = z.infer<typeof StageNotesScale>;

export const PropsRule = z.object({
  logo: z.boolean().default(false),
  countdown: z.boolean().default(false),
  clock: z.boolean().default(false),
  messages: z.boolean().default(false),
  elapsed: z.boolean().default(false),
  /**
   * Stage look: show the remaining time of the live video. Optional so stored looks need no migration;
   * absent means "follow `elapsed`".
   */
  mediaRemaining: z.boolean().optional(),
  style: bounded(z.record(z.string().max(100), PropBox), 100).default({}),
  /**
   * Stage look: show the live slide's notes (`Slide.notes`) for the preacher, drawn in `style['notes']`
   * or the adaptive stage layout (design/27 §11 item 13). Optional so stored looks need no migration;
   * absent means on for `kind === 'stage'` looks (`stageNotesEnabled`) and off for other looks.
   */
  notes: z.boolean().optional(),
  /** Adaptive stage layout preset when `style['notes']` is not customized; absent means `'auto'`. */
  stagePreset: StagePreset.catch('auto').optional(),
  /** Stage notes font size tier when `style['notes']` is not customized; absent means `'lg'`. */
  notesScale: StageNotesScale.catch('lg').optional(),
  /** Visual preset for the countdown timer on non-stage looks; absent means `'cornerCircle'`. */
  countdownPreset: CountdownPreset.catch('cornerCircle').optional(),
  /** Corner placement when `countdownPreset` is `'cornerCircle'` or `'cornerPill'`; absent means `'bottomRight'`. */
  countdownCorner: CountdownCorner.catch('bottomRight').optional(),
  /**
   * Stage look: the colours of the stage timer from this much time left on, as a ProPresenter layout has them, in the
   * place of ordo's amber and red. The one with the least time that is reached counts.
   */
  timerColors: z
    .array(z.object({ leftMs: z.number().int().min(-86_400_000).max(86_400_000), color: Rgba }))
    .max(8)
    .optional()
    .catch(undefined),
});
export type PropsRule = z.infer<typeof PropsRule>;

export const Look = z.object({
  id: Id,
  name: name(),
  kind: z.enum(['main', 'stage', 'lowerThird', 'stream', 'custom']).default('custom'),
  layers: z.object({
    background: LayerRule,
    slide: SlideRule,
    lowerThird: LayerRule,
    /**
     * 0.16.0 SO-2: `itemMedia` lets an item's `showMedia` show its media while the layer is hidden (lower-third
     * looks). Absent: hidden as before.
     */
    media: LayerRule.extend({ itemMedia: z.boolean().optional().catch(undefined) }),
    props: PropsRule,
  }),
  /** Fill drawn under everything: black, or the key colour for the stream look. */
  clearColor: Rgba,
  /** Optional holding slide image shown when the background layer is hidden (lobby). */
  holdingMediaId: Id.optional(),
  transition: Transition,
});
export type Look = z.infer<typeof Look>;

export const ScreenRef = z.object({
  label: z.string().max(500),
  left: coord,
  top: coord,
  width: length,
  height: length,
});
export type ScreenRef = z.infer<typeof ScreenRef>;

export const OutputKind = z.enum(['output', 'stage']);
export const Output = z.object({
  id: Id,
  name: name(),
  kind: OutputKind.default('output'),
  /** out<k> hostname index; 0 for stage. */
  hostIndex: z.number().int().min(0).max(6),
  lookId: Id,
  /** A stage screen that keeps `lookId` when a section has a stage layout of its own (design/47 §7). */
  ownLayout: z.literal(true).optional().catch(undefined),
  screen: ScreenRef.optional(),
  enabled: z.boolean().default(true),
  audioMaster: z.boolean().default(false),
  /** Plain token is only returned to the operate role; stored hashed at rest is not required for the prototype. */
  token: z.string().max(200).optional(),
});
export type Output = z.infer<typeof Output>;

export const AudioPair = z.object({
  id: Id,
  name: name(),
  left: z.number().int().min(0).max(1024),
  right: z.number().int().min(0).max(1024),
});
export type AudioPair = z.infer<typeof AudioPair>;

/** How long music takes to fade out; `AudioSettings.musicFadeMs` when it is not set. */
export const MUSIC_FADE_MS = 4000;

export const AudioSettings = z.object({
  houseDeviceId: z.string().max(1000).optional(),
  houseDeviceLabel: z.string().max(1000).optional(),
  previewDeviceId: z.string().max(1000).optional(),
  previewDeviceLabel: z.string().max(1000).optional(),
  pairs: z.array(AudioPair).max(256).default([]),
  defaultPairId: Id.optional(),
  masterDb: z.number().min(-100).max(100).default(0),
  /** One for the whole church, not one a room (`rooms.ts`). */
  musicFadeMs: z.number().int().min(0).max(30_000).optional(),
});
export type AudioSettings = z.infer<typeof AudioSettings>;
