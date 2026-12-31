/** Playlists, loops and music. */
import { z } from 'zod';
import { Transition } from './motion.ts';
import { Id, MAX, MediaOnEnd, Rgba, name } from './primitives.ts';
import { ItemBand, PlaylistBand } from './songs.ts';
import { StageTimerSpec, TimerSpec } from './timers.ts';
import { HeaderPart, ItemAction, TRIGGER_ACTIONS_MAX, TriggerAction, TriggerTitle } from './triggers.ts';

/** Entries a loop holds at most (design/37). */
export const LOOP_ENTRIES_MAX = 50;

/** A deck in a loop: what a presentation item says of its deck (design/37 §3). */
export const LoopDeck = z.object({
  /** Unique in the playlist, among its items too. */
  id: Id,
  kind: z.literal('presentation'),
  presentationId: Id,
  arrangementId: Id.optional(),
  sections: z.array(Id).max(500).optional(),
  hiddenSlides: z.array(Id).max(2000).optional(),
  backgroundMediaId: Id.optional(),
  keepBackground: z.boolean().optional(),
});
export type LoopDeck = z.infer<typeof LoopDeck>;

/** A video or a picture in a loop. */
export const LoopMedia = z.object({
  id: Id,
  kind: z.literal('media'),
  mediaId: Id,
  /** How long a picture stays; absent: the loop's time. A video plays to its end. */
  durationMs: z.number().min(0).max(MAX.ms).optional(),
  audio: z.object({ pairId: Id.optional(), gainDb: z.number().min(-100).max(100).optional() }).optional(),
});
export type LoopMedia = z.infer<typeof LoopMedia>;

export const LoopEntry = z.discriminatedUnion('kind', [LoopDeck, LoopMedia]);
export type LoopEntry = z.infer<typeof LoopEntry>;

/** The most songs a music playlist holds, and the most playlists there are. */
export const MUSIC_SONGS_MAX = 300;
export const MUSIC_PLAYLISTS_MAX = 100;
/** Songs in order, for a loop, or for a trigger to start (design/41). They start over after the last one. */
export const MusicPlaylist = z.object({
  id: Id,
  name: z.string().trim().min(1).max(200),
  /** Each place in the order has an id of its own: a song may be there twice. */
  songs: z
    .array(
      z.object({
        id: Id,
        mediaId: Id,
        /** The file a song waits for: an import names it, and `mediaId` is no media until the file is here. */
        file: z.string().min(1).max(200).optional().catch(undefined),
      }),
    )
    .max(MUSIC_SONGS_MAX)
    .default([]),
  /** In a new order each time through. */
  shuffle: z.literal(true).optional().catch(undefined),
});
export type MusicPlaylist = z.infer<typeof MusicPlaylist>;
/** The settings document `music`: the church's music playlists. */
export const MusicPlaylists = z.array(MusicPlaylist).max(MUSIC_PLAYLISTS_MAX);

/** What happens once as the item begins (design/47); a section's comes before it. */
const ItemTrigger = z.array(ItemAction).max(TRIGGER_ACTIONS_MAX).optional().catch(undefined);

export const PlaylistItem = z.discriminatedUnion('kind', [
  z.object({
    id: Id,
    kind: z.literal('presentation'),
    presentationId: Id,
    arrangementId: Id.optional(),
    /** Per-service section order override (design/28 §3.5, ADR 0015). When set, overrides arrangementId. */
    sections: z.array(Id).max(500).optional(),
    /** Slide ids hidden for this service only (design/28 §3.5, ADR 0015). */
    hiddenSlides: z.array(Id).max(2000).optional(),
    /** When true, sequential navigation steps over this item until unskipped or jumped to directly (ADR 0015). */
    skipped: z.boolean().optional(),
    stageTimer: StageTimerSpec.optional().catch(undefined),
    transition: Transition.optional(),
    /** Play the clicks and timings within its slides (design/36); absent: every slide comes up complete. */
    clicks: z.boolean().optional().catch(undefined),
    backgroundMediaId: Id.optional(),
    keepBackground: z.boolean().optional(),
    audioMediaId: Id.optional(),
    countdownTimer: TimerSpec.optional(),
    trigger: ItemTrigger,
    /** 0.16.0 SO-2: show this item's media on looks whose media layer is hidden but allow it (`itemMedia`). */
    showMedia: z.boolean().optional().catch(undefined),
    /** For the band, when it is a song (prd/16). */
    band: ItemBand.optional().catch(undefined),
  }),
  z.object({
    id: Id,
    kind: z.literal('media'),
    mediaId: Id,
    skipped: z.boolean().optional(),
    stageTimer: StageTimerSpec.optional().catch(undefined),
    loop: z.boolean().optional(),
    onEnd: MediaOnEnd.optional(),
    audio: z.object({ pairId: Id.optional(), gainDb: z.number().min(-100).max(100).optional() }).optional(),
    trigger: ItemTrigger,
    /** 0.16.0 SO-2: show this item's media on looks whose media layer is hidden but allow it (`itemMedia`). */
    showMedia: z.boolean().optional().catch(undefined),
  }),
  z.object({
    id: Id,
    kind: z.literal('timer'),
    timer: TimerSpec,
    /**
     * design/38: a drawn countdown (`Media.countdown`) that fills the screens, in place of the look's small one. `timer`
     * says the same time, for the item's name and for a build that does not know this field.
     */
    mediaId: Id.optional().catch(undefined),
    skipped: z.boolean().optional(),
    stageTimer: StageTimerSpec.optional().catch(undefined),
    trigger: ItemTrigger,
  }),
  /** design/47: a row that only does something. Next stops on it, and it leaves the screens as they are. */
  z.object({
    id: Id,
    kind: z.literal('trigger'),
    title: TriggerTitle,
    actions: z.array(TriggerAction).max(TRIGGER_ACTIONS_MAX).default([]),
    skipped: z.boolean().optional(),
  }),
  /**
   * design/37: decks, videos and pictures that play one after the other and start over. A build from before leaves the
   * item out of the service (its validatePlaylist skips it with one line).
   */
  z.object({
    id: Id,
    kind: z.literal('loop'),
    /** Absent: the name of what is in it (`loopTitle`). */
    title: z.string().max(200).optional(),
    entries: z.array(LoopEntry).max(LOOP_ENTRIES_MAX).default([]),
    /** For slides and pictures without a time of their own. */
    defaultSlideMs: z.number().min(0).max(MAX.ms),
    /** These as on a presentation item, once for the whole loop. */
    audioMediaId: Id.optional(),
    /** design/41: a music playlist (`Settings.music`) in place of the one song. */
    musicId: Id.optional().catch(undefined),
    /** The playlist as it was at Go live (`withMusic`): only in the copy a service runs from. */
    music: MusicPlaylist.optional().catch(undefined),
    /** The music goes on through the next item, and no further. Absent: it fades as the loop is left. */
    musicCarries: z.literal(true).optional().catch(undefined),
    /** Before or after the service. After it, the Stage does not say that the service starts soon. */
    part: z.enum(['before', 'after']).optional().catch(undefined),
    countdownTimer: TimerSpec.optional(),
    trigger: ItemTrigger,
    transition: Transition.optional(),
    showMedia: z.boolean().optional().catch(undefined),
    skipped: z.boolean().optional(),
    stageTimer: StageTimerSpec.optional().catch(undefined),
  }),
  /**
   * 0.16.0 SO-1: a header / divider row ("Worship", "Message"). Never a cue: navigation steps over it. 0.15.0
   * refuses the item (its validatePlaylist skips it with one line).
   */
  z.object({
    id: Id,
    kind: z.literal('header'),
    title: z.string().max(200),
    color: Rgba.optional().catch(undefined),
    note: z.string().max(500).optional(),
    /** Never set on a header (no cue to skip, nothing to trigger): typed absent so item readers need no narrowing. */
    skipped: z.undefined().optional().catch(undefined),
    /** The section that begins here, up to the next header (design/47). Absent: only a divider. */
    part: HeaderPart.optional().catch(undefined),
    /** What it does as it begins (`withParts`): only in the copy a service runs from. */
    actions: z.array(TriggerAction).max(TRIGGER_ACTIONS_MAX).optional().catch(undefined),
  }),
]);
export type PlaylistItem = z.infer<typeof PlaylistItem>;

/** `action` rows from before design/47 are left out; the same list when there is none. */
export const withoutActionRows = <T>(items: T[]): T[] => {
  const old = (x: T) => (x as { kind?: unknown } | null)?.kind === 'action';
  return items.some(old) ? items.filter((x) => !old(x)) : items;
};

export const Playlist = z.object({
  id: Id,
  rev: z.number().int().min(0).default(1),
  name: name(),
  serviceDate: z.string().max(100).optional(),
  /** When the service begins on that day (HH:MM), in the venue's time zone. */
  serviceTime: z
    .string()
    .regex(/^([01]\d|2[0-3]):[0-5]\d$/)
    .optional(),
  /** The folder it is filed in (design/40 §7), as the hub says; a save does not change it. */
  folderId: Id.optional(),
  items: z.preprocess(
    (v) => (Array.isArray(v) ? withoutActionRows(v) : v),
    z.array(PlaylistItem).max(5000).default([]),
  ),
  /** For the band (prd/16). */
  band: PlaylistBand.optional().catch(undefined),
  /** The music playlists its triggers start (`withMusic`): only in the copy a service runs from. */
  music: MusicPlaylists.optional().catch(undefined),
  createdAt: z.string().max(100).optional(),
  updatedAt: z.string().max(100).optional(),
});
export type Playlist = z.infer<typeof Playlist>;
