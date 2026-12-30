/** Timers and countdowns on screens. */
import { z } from 'zod';
import { CountdownLength, TimeOfDay } from './media.ts';
import { Id } from './primitives.ts';

export const CountdownPreset = z.enum(['cornerCircle', 'cornerPill', 'centerHero']);
export type CountdownPreset = z.infer<typeof CountdownPreset>;

export const CountdownCorner = z.enum(['topLeft', 'topRight', 'bottomLeft', 'bottomRight']);
export type CountdownCorner = z.infer<typeof CountdownCorner>;

export const TimerSpec = z.discriminatedUnion('kind', [
  z.object({
    kind: z.literal('countdownTo'),
    timeOfDay: TimeOfDay,
    label: z.string().max(200).optional(),
    /** Optional per-timer visual preset override on non-stage looks; absent inherits from the Look. */
    preset: CountdownPreset.optional().catch(undefined),
    /** Optional per-timer corner override on non-stage looks; absent inherits from the Look. */
    corner: CountdownCorner.optional().catch(undefined),
  }),
  /** design/38: for a length from its GO. A build from before leaves the item out of the service, with one line. */
  z.object({
    kind: z.literal('countdownFor'),
    lengthMs: CountdownLength,
    label: z.string().max(200).optional(),
    preset: CountdownPreset.optional().catch(undefined),
    corner: CountdownCorner.optional().catch(undefined),
  }),
  z.object({ kind: z.literal('elapsed'), label: z.string().max(200).optional() }),
]);
export type TimerSpec = z.infer<typeof TimerSpec>;

/**
 * The timer for the speaker and crew that comes with an item (design/16), on stage screens alone. The audience's
 * countdown is another thing with a number of its own: neither follows the other.
 */
export const StageTimerSpec = z
  .object({
    /** For a length from its start, or else to a time of day. */
    lengthMs: CountdownLength.optional(),
    timeOfDay: TimeOfDay.optional(),
    /** A length: the slide of the deck that starts it. Absent, or gone: the first one. */
    startSlideId: Id.optional(),
    /** Absent: it counts on past zero. */
    pastZero: z.literal(false).optional(),
    /** Amber near the end. */
    warn: z.literal(true).optional(),
  })
  .refine((t) => (t.lengthMs === undefined) !== (t.timeOfDay === undefined), 'a length or a time of day');
export type StageTimerSpec = z.infer<typeof StageTimerSpec>;
