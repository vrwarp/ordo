/** MIDI cues and triggers. */
import { z } from 'zod';
import { Id, name } from './primitives.ts';

export const MidiCueType = z.enum(['noteOn', 'noteOff', 'cc', 'programChange']);
export type MidiCueType = z.infer<typeof MidiCueType>;

export const MidiCue = z.object({
  id: Id,
  deviceName: z.string().max(500).optional(),
  channel: z.number().int().min(1).max(16).default(1),
  type: MidiCueType.default('noteOn'),
  number: z.number().int().min(0).max(127).default(0),
  value: z.number().int().min(0).max(127).default(127),
  delayMs: z.number().int().min(0).max(60_000).optional(),
});
export type MidiCue = z.infer<typeof MidiCue>;

/** Named venue-level MIDI/lighting preset (e.g. "Lights: Full", "Lights: Half"). */
export const MidiPreset = z.object({
  id: Id,
  name: name(),
  color: z.string().max(32).optional(),
  cues: z.array(MidiCue).min(1).max(8),
});
export type MidiPreset = z.infer<typeof MidiPreset>;

/** Uniform MIDI trigger attached to a PlaylistItem, Section, or Slide. */
export const MidiTrigger = z.discriminatedUnion('kind', [
  z.object({ kind: z.literal('preset'), presetId: Id }),
  z.object({ kind: z.literal('cues'), cues: z.array(MidiCue).min(1).max(8) }),
]);
export type MidiTrigger = z.infer<typeof MidiTrigger>;
