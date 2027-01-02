/** Settings: keys, Stream Deck, MIDI, phones, guests and the church. */
import { z } from 'zod';
import { ActionId } from './actions.ts';
import { MidiPreset } from './midi.ts';
import { Id, bounded } from './primitives.ts';

/** A surface action's argument: a cue/section number or a short string (a message preset). */
const ActionArg = z.union([z.number().min(-1_000_000).max(1_000_000), z.string().max(500)]);
export const KeyMap = bounded(
  z.record(z.string().max(100), z.object({ id: ActionId, arg: ActionArg.optional() })),
  1000,
);
export type KeyMap = z.infer<typeof KeyMap>;

export const StreamDeckKey = z.object({
  action: z.object({ id: ActionId, arg: ActionArg.optional() }).optional(),
  /** Dynamic keys bind to live state instead of a fixed action. */
  dynamic: z.enum(['section', 'nextItem']).optional(),
  dynamicIndex: z.number().int().min(0).max(10_000).optional(),
  label: z.string().max(200).optional(),
  color: z.string().max(100).optional(),
});
export type StreamDeckKey = z.infer<typeof StreamDeckKey>;

export const StreamDeckPage = z.object({
  name: z.string().max(200),
  keys: bounded(z.record(z.string().max(20), StreamDeckKey), 200),
});
export type StreamDeckPage = z.infer<typeof StreamDeckPage>;

export const MidiParamSource = z.enum(['static', 'velocity', 'ccValue']).default('static');
export type MidiParamSource = z.infer<typeof MidiParamSource>;

export const MidiMapping = z.object({
  id: Id,
  deviceName: z.string().max(500).optional(),
  kind: z.enum(['note', 'noteOff', 'cc', 'programChange']),
  number: z.number().int().min(0).max(127),
  channel: z.number().int().min(1).max(16).optional(),
  threshold: z.number().int().min(0).max(127).default(64),
  action: z.object({ id: ActionId, arg: ActionArg.optional() }),
  paramSource: MidiParamSource.optional(),
});
export type MidiMapping = z.infer<typeof MidiMapping>;

export const SurfaceSettings = z.object({
  streamDeckPages: z.array(StreamDeckPage).max(100).default([]),
  midi: z.array(MidiMapping).max(1000).default([]),
  midiEnabled: z.boolean().default(false),
  midiDefaultOutput: z.string().max(500).optional(),
  midiPresets: z.array(MidiPreset).max(64).default([]),
  messagePresets: z.array(z.string().max(500)).max(200).default([]),
});
export type SurfaceSettings = z.infer<typeof SurfaceSettings>;

/**
 * Phones (design/28, design/24 "Feature flags are settings"): `enabled` says phones are used during services.
 * Off by default, which is today's behaviour for the venue PC; on, the hub holds heavy jobs while live and
 * needs the `x-ordo` header on writes from signed-in full sessions. Phones can sign in either way.
 */
export const PhoneSettings = z.object({
  enabled: z.boolean().default(false),
});
export type PhoneSettings = z.infer<typeof PhoneSettings>;

/**
 * Generated backgrounds (design/32, design/24 "Feature flags are settings"). `enabled` offers them in the background
 * picker and lets the screens move them; off by default. `moving` is the still switch: off, every generated
 * background shows its still, at once and also during a service, whichever songs use one.
 */
export const MotionSettings = z.object({
  enabled: z.boolean().default(false),
  moving: z.boolean().default(true),
});
export type MotionSettings = z.infer<typeof MotionSettings>;

/**
 * Guest access to Decks (off by default): lets unauthenticated visitors use browser-local Decks without
 * signing in. Sponsored links (drop-off, shared deck, pairing) work whenever created by a trusted user.
 */
export const GuestSettings = z.object({
  enabled: z.boolean().default(false),
});
export type GuestSettings = z.infer<typeof GuestSettings>;

/** Who can open what a person makes, until they say otherwise (design/50 §6). */
export const NewItemAccess = z.enum(['edit', 'view', 'mine']);
export type NewItemAccess = z.infer<typeof NewItemAccess>;
export const NewItemSettings = z.object({
  templates: NewItemAccess.default('edit').catch('edit'),
  decks: NewItemAccess.default('mine').catch('mine'),
});
export type NewItemSettings = z.infer<typeof NewItemSettings>;

export const GeneralSettings = z.object({
  venueName: z.string().max(200).default('ordo'),
  timeZone: z.string().max(100).default('UTC'),
  clock24h: z.boolean().default(false),
  logoMediaId: Id.optional(),
  defaultThemeId: Id.optional(),
  defaultLinesPerSlide: z.number().int().min(0).max(100).default(2),
  defaultPreRollMs: z.number().int().min(0).max(60_000).default(33),
  /** Venue CCLI Church Copyright License number displayed on song title slides. */
  ccliLicense: z.string().max(200).optional(),
  /** Whether newly created songs enable the auto-generated title slide by default. */
  defaultTitleSlide: z.boolean().optional(),
  /** Whether the Operator browser pre-transcodes eligible videos with WebCodecs before upload. */
  clientVideoTranscode: z.boolean().default(true).catch(true),
});
export type GeneralSettings = z.infer<typeof GeneralSettings>;
