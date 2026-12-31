/** Triggers: what happens in the room as the service goes on (design/47). They are in playlists, never in decks. */
import { z } from 'zod';
import { CountdownLength } from './media.ts';
import { Id, MAX, name } from './primitives.ts';
import { TimerSpec } from './timers.ts';

/** The most actions a trigger has, and the most sections a church has. */
export const TRIGGER_ACTIONS_MAX = 8;
export const SERVICE_PARTS_MAX = 50;

const lights = z.object({ do: z.literal('lights'), presetId: Id });
/** The stage screens show this look in place of their own. */
const stageLook = z.object({ do: z.literal('stageLook'), lookId: Id });
/** A music playlist (`Settings.music`) begins and goes on until something else plays, or what plays fades out. */
const music = z.object({ do: z.literal('music'), play: Id.optional() });

/** What an item can do as it begins. */
export const ItemAction = z.discriminatedUnion('do', [
  lights,
  stageLook,
  music,
  z.object({ do: z.literal('clear'), what: z.enum(['background', 'messages']) }),
]);
export type ItemAction = z.infer<typeof ItemAction>;

/** What a section or a row of its own can do besides: it has no slide that it would take off the screens. */
export const TriggerAction = z.discriminatedUnion('do', [
  lights,
  stageLook,
  music,
  z.object({ do: z.literal('clear'), what: z.enum(['background', 'messages', 'words', 'all']) }),
  z.object({
    do: z.literal('stageTimer'),
    lengthMs: CountdownLength,
    /** As `StageTimerSpec`. */
    pastZero: z.literal(false).optional(),
    warn: z.literal(true).optional(),
  }),
  /** The room's countdown. */
  z.object({ do: z.literal('countdown'), timer: TimerSpec }),
  z.object({ do: z.literal('screen'), what: z.enum(['logo', 'black']) }),
]);
export type TriggerAction = z.infer<typeof TriggerAction>;

/** The kinds of section ordo knows. What each does by itself: `SERVICE_PART_KINDS`. */
export const ServicePartKind = z.enum(['before', 'worship', 'announcements', 'sermon', 'after', 'other']);
export type ServicePartKind = z.infer<typeof ServicePartKind>;

/** A section as the church has it set up. "Section" to people; a song has sections too, so not in the code. */
export const ServicePart = z.object({
  id: Id,
  name: name(),
  kind: ServicePartKind,
  presetId: Id.optional(),
  stageLookId: Id.optional(),
  minutes: z.number().int().min(1).max(600).optional(),
  musicId: Id.optional(),
  /** What of a ProPresenter import it stands for (`knownUnits`), so that the next one does not ask again. */
  imported: z.array(z.string().max(500)).max(200).optional(),
});
export type ServicePart = z.infer<typeof ServicePart>;
/** The settings document `serviceParts`. */
export const ServiceParts = z.array(ServicePart).max(SERVICE_PARTS_MAX);

/** The section of a header: which one, and what is different in this playlist. `null`: none of that here. */
export const HeaderPart = z.object({
  typeId: Id,
  presetId: Id.nullable().optional(),
  stageLookId: Id.nullable().optional(),
  minutes: z.number().int().min(1).max(600).nullable().optional(),
  musicId: Id.nullable().optional(),
});
export type HeaderPart = z.infer<typeof HeaderPart>;

/** A row that is a trigger: its name in the playlist. */
export const TriggerTitle = z.string().max(MAX.name);
