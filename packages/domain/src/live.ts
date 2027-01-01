import { z } from 'zod';
import {
  ContentHash,
  FileRef,
  Font,
  Id,
  ItemBand,
  Look,
  Media,
  type MediaOnEnd,
  type MidiCue,
  MidiPreset,
  Playlist,
  PlaylistItem,
  Presentation,
  Slide,
  CountdownLength,
  TimerSpec,
  type Transition,
} from './schemas.ts';
import type { StageTimer } from './stageTimer.ts';

/** A resolved MIDI cue carried on a flattened Cue, optionally annotated with its venue preset name. */
export type ResolvedMidiCue = MidiCue & { presetName?: string };

/** The sizes a screen fetches of a pre-rendered slide's picture (design/29 §1.2, §1.7): 4K, and the 1080p copy. */
export const PrerenderSize = z.union([z.literal(3840), z.literal(1920)]);
export type PrerenderSize = z.infer<typeof PrerenderSize>;

/**
 * A pre-rendered slide's picture file (design/29 §1.7): which slide it is of, its key (the variant without
 * backdrops has a key of its own), its size and its content-store file. What goLive lists and `prerender.add`
 * announces; outputs never compute keys.
 */
export const PrerenderPicture = z.object({
  presentationId: Id,
  slideId: Id,
  key: ContentHash,
  size: PrerenderSize,
  file: ContentHash,
});
export type PrerenderPicture = z.infer<typeof PrerenderPicture>;

/** At most this many pictures and keys a goLive carries. */
export const PRERENDERS_MAX = 20_000;
/**
 * At most this many pictures `state.prerendered` keeps (the go-live bake's, newest last): two sizes of the
 * slides of a long service. Past it the oldest go; their slides are drawn live, never cut.
 */
export const PRERENDERED_MAX = 4_096;
/** At most this many slides `state.drawOverride` keeps ("Use the picture during this service"). */
export const DRAW_OVERRIDE_MAX = 1_000;
/**
 * At most this many picture rows `state.stalePictures` keeps (Q152: rows of slides whose text was fixed live). A
 * fix that would pass it is refused, so a stale row never fits again.
 */
export const STALE_PICTURES_MAX = 4_096;
/**
 * At most this many text fixes `state.pendingTextEdits` keeps (fixes of the slide on air, made once it has left). A
 * fix that would pass it is refused.
 */
export const PENDING_TEXT_EDITS_MAX = 64;
/** Boxes whose words were fixed that a service remembers (`LiveState.fixedTexts`): the newest. */
export const FIXED_TEXTS_MAX = 500;

/** One entry of the service cache manifest. Content addressed by sha256. */
export const ManifestFile = z.object({ hash: z.string(), bytes: z.number().int(), mime: z.string() });
export type ManifestFile = z.infer<typeof ManifestFile>;

/**
 * The frozen copy of a playlist made live, with everything an output needs to render any cue
 * without asking the hub again.
 */
export const ResolvedPlaylist = z.object({
  playlist: Playlist,
  presentations: z.record(z.string(), Presentation),
  media: z.record(z.string(), Media),
  fonts: z.array(Font),
  looks: z.array(Look),
  /** Snapshot of venue MIDI presets at goLive so live services are immune to mid-week preset edits. */
  midiPresets: z.array(MidiPreset).max(64).optional(),
  logoMediaId: Id.optional(),
  files: z.array(ManifestFile),
  /**
   * The content-store files the slides draw besides media and fonts: geometry and decoration files
   * (`drawnShapeFileRefs`, design/27 §3.1 `ShapeGeom.ref`) and pre-rendered slides' pictures, heads and pages
   * (design/29 §1.7), in cue order. Their hashes are in `files` too, so outputs cache them with the pictures;
   * the live process serves them from here while the library is down. Absent when no slide draws one.
   */
  geoms: z.array(FileRef).max(100_000).optional(),
  /**
   * design/29 §1.7: the pictures of the service's pre-rendered slides the hub has, the newest per slide, variant
   * and size; `standby` marks one found by its stand-by id (an older renderer or font set, W39). Their files are
   * in `files` (and `geoms`, for the live process) in cue order. Absent when there are none.
   */
  prerenders: z
    .array(PrerenderPicture.extend({ standby: z.boolean().optional() }))
    .max(PRERENDERS_MAX)
    .optional(),
  /**
   * design/29 §1.3: the picture keys of the service's presentations (the hub's `prerender_keys`): the live
   * process accepts `prerender.add` only for one of them. Absent when there are none.
   */
  prerenderKeys: z.array(ContentHash).max(PRERENDERS_MAX).optional(),
  manifestId: z.string(),
  /**
   * Content that failed validation at goLive and was quarantined (design/25): a bad slide is replaced by an
   * empty slide, a damaged presentation is reset. One entry per affected cue; `cueIndex` is -1 when the bad
   * content produced no cue (a skipped playlist item, an unreadable presentation). Absent when all is well.
   */
  degraded: z
    .array(
      z.object({
        cueIndex: z.number().int().min(-1),
        reason: z.string().max(500),
        presentationId: Id.optional(),
        slideId: Id.optional(),
        /** The playlist's row a left-out deck had (`GoLiveInputs.leftOut`): it is not in this copy's playlist. */
        itemId: Id.optional(),
      }),
    )
    .max(1000)
    .optional(),
});
export type ResolvedPlaylist = z.infer<typeof ResolvedPlaylist>;

/** `trigger`: a row that only does something (design/47); what it does is in its item. */
export type CueKind = 'slide' | 'media' | 'timer' | 'trigger';

/** A flat, ordered position the operator can go to. Produced by expandCues. */
export type Cue = {
  index: number;
  itemId: Id;
  itemIndex: number;
  /** In a loop: the entry the cue is of (`LoopEntry.id`, design/37). */
  entryId?: Id;
  kind: CueKind;
  label: string;
  presentationId?: Id;
  sectionId?: Id;
  sectionLabel?: string;
  sectionShort?: string;
  /** Index of this section occurrence within the arrangement (a repeated chorus has distinct indices). */
  arrangementPos?: number;
  slideId?: Id;
  /** 0.16.0 SO-3: the slide's hot key (`Slide.hotKey`), read by `hotKeyAction` when `HOTKEYS_ON`. */
  hotKey?: string;
  /** 0.16.0 SO-3: the section's hot key (`Section.hotKey`). */
  sectionHotKey?: string;
  /** 0.16.0 SO-2: the item asks its media to show on looks that allow it (`PlaylistItem.showMedia`). */
  showMedia?: true;
  slideIndexInSection?: number;
  backgroundMediaId?: Id;
  /**
   * `backgroundMediaId` is the playlist item's Background override (the slide has no background picture of
   * its own): the slide is drawn without its backdrops (`withoutBackdrops`: the imported solid or gradient
   * background under its objects, a ProPresenter slide's or presentation's colour), so the override shows.
   */
  backgroundOverride?: true;
  /**
   * The slide clears the running background (only when it has none of its own). Without it a slide that has no
   * background leaves the running one on, whichever item started it.
   */
  clearBackground?: boolean;
  /**
   * The slide shows the background of the slide after it (`Slide.backgroundFromNext`, and none of its own). The three
   * fields above are then what that gives (`withNextBackgrounds`): the next slide's background as an override, its
   * clear, or what the slide would show by itself where the next one brings nothing.
   */
  backgroundFromNext?: true;
  transition?: Transition;
  mediaId?: Id;
  mediaKind?: 'video' | 'image' | 'audio';
  loop?: boolean;
  onEnd?: z.infer<typeof MediaOnEnd>;
  audio?: { pairId?: Id; gainDb?: number };
  /**
   * A timer cue's timer, or on every slide cue of an item its countdown (`PlaylistItem.countdownTimer`),
   * started by the GO that enters the item, whichever cue that is.
   */
  timerId?: Id;
  timer?: TimerSpec;
  /**
   * The cue is in a loop (design/37), and moves on after this many ms: a slide or picture after its time, a video at the
   * latest then (it moves on when it ends). Set on every cue of a loop and on no other: "in a loop" is asked by it.
   */
  autoAdvanceMs?: number;
  /**
   * A hidden PowerPoint slide (design/27 §9) or per-service hidden slide (ADR 0015): Next, Prev, the cue a GO
   * arms, auto-advance, onEnd 'advance', Next item and Previous item skip it; a GO with its index shows it.
   * Only ever `true` on a slide cue.
   */
  hidden?: boolean;
  /**
   * The cue belongs to a skipped playlist item (ADR 0015): sequential navigation steps over it; an explicit GO
   * into the item auto-unskips it.
   */
  skipped?: true;
  /*
   * A slide cue's own media (design/27 §3.3, §8), set by expandCues only for media in `resolved.media`.
   * The playing video also fills mediaId, mediaKind 'video', loop, onEnd and audio above.
   */
  /** The ImageObject that plays `mediaId` in its box. */
  /** The clicks within the slide (design/36), 0 when what moves needs none; absent: the slide comes up complete. */
  clicks?: number;
  /** How long each step plays, ms (`BuildTimeline.stepMs`); with `clicks`. */
  stepMs?: number[];
  /** The slide moves on by itself this long after it came up, once all its clicks are made. Not a loop's. */
  advanceMs?: number;
  mediaObjectId?: string;
  mediaStart?: 'auto' | 'click';
  mediaShowWhenStopped?: boolean;
  /** The slide's sound; it plays on until the live cue leaves [this cue, untilCue]. */
  slideAudio?: {
    mediaId: string;
    start: 'auto' | 'click';
    loop: boolean;
    gainDb?: number;
    untilCue: number;
    /** A loop's music: it is heard from this cue on, wherever in the loop it began. */
    fromCue?: number;
    /** The songs of the loop's music playlist (`LoopItem.music`), one after the other; `mediaId` is the first. */
    list?: true;
  };
  /** A video with sound: music waits while it is on. */
  holdsMusic?: true;
};

/**
 * Where the live slide is among its clicks (design/36): `n` clicks made, the last at hub ms `at`. 0 for `at`: what it
 * started has long ended (Back into a slide shows it finished). Beside `live` and not in the slide layer, so a click
 * neither starts the slide's transition again nor is forgotten while the words are hidden.
 */
export type LiveStep = { n: number; at: number };

export type SlideContent = { kind: 'slide'; cueIndex: number; presentationId: Id; slideId: Id };
export type BackgroundContent = { kind: 'background'; mediaId: Id };
export type MediaContent = {
  kind: 'media';
  cueIndex: number;
  mediaId: Id;
  mediaKind: 'video' | 'image';
  loop: boolean;
  onEnd: 'hold' | 'black' | 'advance';
  state: 'playing' | 'paused' | 'ended';
  /** Hub ms at which position 0 played (for playing) */
  startedAt: number;
  /** Position in ms when paused or ended. */
  positionMs: number;
  /** As `AudioContent.keyCue`. */
  keyCue?: number;
  /** A slide cue's video: the ImageObject of slide `cueIndex` it plays in (design/27 §7.2). */
  objectId?: string;
};
export type LowerThirdContent = { kind: 'lowerThird'; text: string };
export type AudioContent = {
  cueIndex: number;
  /** The position its player is known by, once an update of the show moved its slide: it plays on. */
  keyCue?: number;
  mediaId: Id;
  loop: boolean;
  state: 'playing' | 'paused' | 'ended';
  startedAt: number;
  positionMs: number;
  pairId?: Id;
  gainDb?: number;
  /** A slide's own sound (design/27 §8): cleared once the live cue leaves [cueIndex, untilCue]. */
  slideOwned?: boolean;
  untilCue?: number;
  /** A loop's music (`Cue.slideAudio.fromCue`): its range begins here, not at `cueIndex`. */
  fromCue?: number;
  /** The music playlist (`Playlist.music`) that a trigger started: it goes on, whatever is shown. */
  list?: Id;
  /** Paused by a video with sound, not by the operator: it goes on with what comes next. */
  waits?: true;
  /** A music playlist (`songAt`): which song this is, counted since the music began, and what it is shuffled by. */
  song?: number;
  seed?: number;
};

/** Where the music of a loop was when it stopped, so that it goes on from there when somebody goes back (design/41). */
export type MusicPlace = {
  mediaId: Id;
  positionMs: number;
  song?: number;
  seed?: number;
  /** Somebody faded it out: it stays out until the loop is left. */
  off?: true;
};

/** A layer always exists; `at` is the hub time its current content (or emptiness) takes effect. */
export type LayerState<T> = { content: T | null; at: number; seq: number; transition?: Transition };

export type Timer = {
  id: Id;
  spec: TimerSpec;
  running: boolean;
  startedAt?: number;
  /** For elapsed timers that were stopped: the frozen elapsed value. */
  elapsedMs?: number;
};

export type StageMessage = { id: Id; text: string; sentAt: number; expiresAt?: number };

export type PropsState = { logo: boolean; countdownTimerId?: Id; at: number; seq: number };

/**
 * The slide on air after a show took its deck's newer version (`goLive` with `keep`, design/31 W7). It is shown as it
 * was drawn, under the keys it was drawn with, so no screen draws it again; the live cue stays the older one too.
 */
export type HeldSlide = {
  /** Its deck as it was, with that slide alone. */
  deck: Presentation;
  /** The position and the copy it was drawn for: parts of the keys of its picture and its video. */
  cueIndex: number;
  manifestId: string;
  /**
   * The deck has it no longer: its cue is the last one, hidden, and this is the position of the slide after it (the
   * number of the other cues when there is none).
   */
  gone?: number;
};

/** A Bible passage over what is live (design/49), part by part. */
export type LivePassage = {
  /** One for each time a passage is looked up: whose passage this is, for the computer that put it up. */
  id: Id;
  /** "Romans 8:28–39 (ESV)". */
  title: string;
  slides: Slide[];
  /** The part on the screens, and since when. */
  index: number;
  at: number;
  seq: number;
};
/** The parts of one passage at most: 200 verses, one on each. */
export const PASSAGE_PARTS_MAX = 200;

/** The presentations as cue `cueIndex` shows them: the held slide's deck for the live one while it is held. */
export function shownPresentations(
  s: Pick<LiveState, 'held' | 'live' | 'resolved'>,
  cueIndex: number,
): Record<Id, Presentation> | undefined {
  return s.held && cueIndex === s.live ? { [s.held.deck.id]: s.held.deck } : s.resolved?.presentations;
}

/** One run of a trigger. `n` counts every run of the service, which is their order. */
export type TriggerRun = {
  n: number;
  /** How often this one ran: whoever sends the lights sends each time once (`TriggerLights`). */
  times: number;
  /** When it ran whole; coming back to it later does not change that. */
  at: number;
  /** The lighting presets this run sends, in order: on the way back only those that name a look. */
  presets: Id[];
};

/** What the triggers of a service did (design/47). */
export type TriggersRan = {
  /** The `seq` of the Go live, or of the end of its rehearsal: from where these count. */
  since: number;
  n: number;
  /** How many scenes the lights were moved on, less those they were moved back. */
  steps: number;
  /** By header, trigger row or item. */
  by: Record<Id, TriggerRun>;
};

/** `TriggersRan.by` of the scenes somebody moved the lights on or back by hand. */
export const LIGHT_STEP_IDS = { next: 'light-step-next', prev: 'light-step-prev' } as const;

export type LiveState = {
  seq: number;
  mode: 'idle' | 'live';
  resolved?: ResolvedPlaylist;
  cues: Cue[];
  live?: number;
  armed?: number;
  /** Absent: no slide with clicks or timed effects is live. */
  step?: LiveStep;
  layers: {
    background: LayerState<BackgroundContent>;
    slide: LayerState<SlideContent>;
    lowerThird: LayerState<LowerThirdContent>;
    media: LayerState<MediaContent>;
  };
  props: PropsState;
  audio: LayerState<AudioContent>;
  timers: Record<Id, Timer>;
  /** By the loop's item id. Absent: no music has stopped yet. */
  music?: Record<Id, MusicPlace>;
  /** The speaker's timer, on stage looks alone; absent: none. Going live and End service take it away. */
  stageTimer?: StageTimer;
  /** Those that began and are not shown, by their item: they count on, for when somebody goes back there. */
  stageTimers?: Record<Id, StageTimer>;
  messages: StageMessage[];
  /** Absent only without a service. */
  ran?: TriggersRan;
  /** The look the stage screens show in place of their own. */
  stageLook?: Id;
  /**
   * Which drawing the drawn countdown that came up last has (design/38): one more for each, so every showing is drawn
   * differently and the next one's drawing is known before its GO. It goes on from service to service. Absent until
   * the first.
   */
  countdownTurn?: number;
  /** Set on clear-all; outputs fade audio and draw clear colour. */
  black: boolean;
  /** Sticky blank-text mute: keeps the audience/stream slide layer empty while advancing cues and backgrounds. */
  blankText?: boolean;
  /**
   * The screens are covered (`toggleBlack`, design/31 W7); everything under the cover plays on, and is there again
   * when it goes. Going to a slide ends it. The Stage and screens with a stage look are not covered.
   */
  blackout?: boolean;
  /**
   * A Bible passage in the place of the slide's words, on every screen; what is under it goes on, as under `blackout`
   * (`passageView`). Going to a slide ends it.
   */
  passage?: LivePassage;
  /** The slide on air as it was before **Update show** changed the deck under it. Going to a slide ends it. */
  held?: HeldSlide;
  /**
   * What is shown for once over the service (`Take.aside`, design/42 step 8): the item, and the cue that comes after its last
   * and before its first. Going to any other item ends it, and Next passes over the item from then on.
   */
  back?: { itemId: Id; cueIndex: number };
  /**
   * design/29 §1.7: pictures the go-live bake made during the service (`prerender.add`, the hub's), newest last,
   * at most `PRERENDERED_MAX`; `resolved` stays as it went live. Absent until the first; cleared at End service.
   */
  prerendered?: PrerenderPicture[];
  /**
   * design/29 §1.7: slides set to Live that draw from their picture for this service (`prerender.use`, the
   * operator's "Use the picture for this slide during this service"), at most `DRAW_OVERRIDE_MAX`. The
   * presentation (locked while live) is unchanged; cleared at End service.
   */
  drawOverride?: { presentationId: Id; slideId: Id }[];
  /**
   * Q152: picture rows (by slide and key) made of words a live text fix (`slide.editText`) replaced. A screen's
   * link never takes a stale row, so the slide is drawn live with its fixed words; `prerender.add` of a stale row is
   * not taken. At most `STALE_PICTURES_MAX`; cleared at End service.
   */
  stalePictures?: { presentationId: Id; slideId: Id; key: string }[];
  /**
   * ADR 0015: text fixes (`slide.editText`) of the slide on air, oldest first, one per text object. The words on the
   * screens do not change while they are read; the event that takes the slide off air makes the fix, so the slide's
   * next showing (a repeated chorus) has it. At most `PENDING_TEXT_EDITS_MAX`; cleared at End service, which saves
   * them to the library with the fixes already made.
   */
  pendingTextEdits?: { presentationId: Id; slideId: Id; objectId: Id; text: string }[];
  /**
   * design/42 step 7: the boxes whose words were fixed since the service began. A newer version that takes the deck's place
   * may not have the fix, and then somebody is told. Cleared at End service.
   */
  fixedTexts?: { presentationId: Id; slideId: Id; objectId: Id }[];
  /**
   * The band rehearses (prd/16 REH-1): the stage and the charts follow, and the audience's screens stay as they were,
   * unless `audience`. It does not count as played.
   */
  rehearsal?: { audience?: true };
  /** The songs that were on the screens in this service, in the order they came, each item once (PLAN-5). */
  played?: { item: Id; song: Id; at: number }[];
};

/** Hub ms; clients derive it from a clock-offset estimate, so it need not be an integer. */
const at = z.number().finite().min(0).max(Number.MAX_SAFE_INTEGER);
/** Cue positions are small; the hub also rejects indices beyond the live cue list. */
const cueIndex = z.number().int().min(0).max(1_000_000);
const sectionIndex = z.number().int().min(0).max(100_000);
/** Stage message lifetime: at most a day. */
const ttlMs = z.number().int().min(0).max(86_400_000);

/**
 * Events applied by the reducer. All times are hub ms carried in the event (the reducer never reads a
 * clock). Every variant is strict: unknown keys are rejected rather than silently stripped, so a client
 * on a newer protocol cannot smuggle fields the hub does not validate.
 */
const CLIENT_EVENTS = [
  /** With `keep` (and `at`): a newer version of what is live, taken without a break (**Update show**). */
  z
    .object({
      k: z.literal('goLive'),
      resolved: ResolvedPlaylist,
      keep: z.literal(true).optional(),
      at: at.optional(),
      /** With `keep`: this item of `resolved` goes on the screens now (`LiveState.back`). */
      aside: Id.optional(),
    })
    .strict(),
  z.object({ k: z.literal('endService'), at }).strict(),
  z.object({ k: z.literal('select'), cueIndex }).strict(),
  z.object({ k: z.literal('go'), cueIndex, at }).strict(),
  z.object({ k: z.literal('next'), at }).strict(),
  z.object({ k: z.literal('prev'), at }).strict(),
  z.object({ k: z.literal('nextItem'), at }).strict(),
  z.object({ k: z.literal('prevItem'), at }).strict(),
  z.object({ k: z.literal('goToSection'), sectionIndex, at }).strict(),
  z
    .object({
      k: z.literal('clear'),
      layer: z.enum(['slide', 'lowerThird', 'props', 'media', 'background', 'audio', 'all']),
      at,
    })
    .strict(),
  z.object({ k: z.literal('blankText'), on: z.boolean().optional(), at }).strict(),
  z.object({ k: z.literal('blackout'), on: z.boolean().optional(), at }).strict(),
  z
    .object({
      k: z.literal('passage.show'),
      id: Id,
      title: z.string().max(300),
      slides: z.array(Slide).min(1).max(PASSAGE_PARTS_MAX),
      index: cueIndex,
      at,
    })
    .strict(),
  /** Another part of the passage that is up. */
  z.object({ k: z.literal('passage.part'), index: cueIndex, at }).strict(),
  z.object({ k: z.literal('passage.end'), at }).strict(),
  z.object({ k: z.literal('logo'), at }).strict(),
  z.object({ k: z.literal('lowerThird'), text: z.string().max(2000), at }).strict(),
  z.object({ k: z.literal('media.play'), at }).strict(),
  z.object({ k: z.literal('media.pause'), at }).strict(),
  z.object({ k: z.literal('media.restart'), at }).strict(),
  z
    .object({
      k: z.literal('media.ended'),
      cueIndex,
      at,
      /** Which start it is the end of: a loop of one video has the same cue every round (design/37). */
      startedAt: at.optional(),
    })
    .strict(),
  z.object({ k: z.literal('audio.stop'), at }).strict(),
  /** `startedAt`: which song it is the end of; the songs of a music playlist have one cue. */
  z.object({ k: z.literal('audio.ended'), cueIndex, at, startedAt: at.optional() }).strict(),
  /** The next song of the loop's music playlist, now. */
  z.object({ k: z.literal('music.next'), at }).strict(),
  /** The live loop's music, that somebody faded out, is on again. */
  z.object({ k: z.literal('music.play'), at }).strict(),
  /** Somebody runs the trigger of this header, row or item, whole, whether it ran or not (design/47). */
  z.object({ k: z.literal('trigger.run'), itemId: Id, at }).strict(),
  /** The lights one scene on or back; 0: they are right as they are. */
  z
    .object({ k: z.literal('lights.step'), by: z.union([z.literal(-1), z.literal(0), z.literal(1)]), at })
    .strict(),
  z.object({ k: z.literal('timer.start'), timerId: Id, spec: TimerSpec.optional(), at }).strict(),
  z.object({ k: z.literal('timer.stop'), timerId: Id, at }).strict(),
  z.object({ k: z.literal('timer.reset'), timerId: Id, at }).strict(),
  /** The speaker's timer (`LiveState.stageTimer`): from its whole length, whatever was there before. */
  z.object({ k: z.literal('stageTimer.start'), lengthMs: CountdownLength, warn: z.boolean(), at }).strict(),
  z.object({ k: z.literal('stageTimer.stop'), at }).strict(),
  z.object({ k: z.literal('stageTimer.resume'), at }).strict(),
  /** Back to its whole length, stopped. */
  z.object({ k: z.literal('stageTimer.reset'), at }).strict(),
  z.object({ k: z.literal('stageTimer.warn'), on: z.boolean(), at }).strict(),
  /** Off the stage. */
  z.object({ k: z.literal('stageTimer.clear'), at }).strict(),
  z
    .object({
      k: z.literal('message.send'),
      id: Id,
      text: z.string().max(500),
      ttlMs: ttlMs.optional(),
      at,
    })
    .strict(),
  z.object({ k: z.literal('message.dismiss'), id: Id }).strict(),
  z.object({ k: z.literal('message.clear') }).strict(),
  /** design/29 §1.7: the operator's "Use the picture for this slide during this service" (operate role). */
  z.object({ k: z.literal('prerender.use'), presentationId: Id, slideId: Id }).strict(),
  /** ADR 0015: skip or unskip an off-air playlist item while live. */
  z.object({ k: z.literal('item.skip'), itemId: Id, skipped: z.boolean() }).strict(),
  /** ADR 0015: set or clear per-service section order on an off-air presentation item while live. */
  z.object({ k: z.literal('item.arrange'), itemId: Id, sections: z.array(Id).max(500).nullable() }).strict(),
  /** ADR 0015: set per-service hidden slides on an off-air presentation item while live. */
  z.object({ k: z.literal('item.hideSlides'), itemId: Id, hiddenSlides: z.array(Id).max(2000) }).strict(),
  /** What the plan says of a song for the band (prd/16 LIVE-1): its key, a note. Nothing on the screens changes. */
  z.object({ k: z.literal('item.band'), itemId: Id, band: ItemBand.nullable() }).strict(),
  /** A rehearsal, or the real thing from the same slide on (REH-2, REH-4). */
  z.object({ k: z.literal('rehearse'), on: z.boolean(), at }).strict(),
  /** The audience's screens join a rehearsal, or leave it. */
  z.object({ k: z.literal('rehearse.audience'), on: z.boolean(), at }).strict(),
  /** ADR 0015: text-only typo hotfix on an off-air native text slide while live. */
  z
    .object({
      k: z.literal('slide.editText'),
      presentationId: Id,
      slideId: Id,
      objectId: Id,
      text: z.string().max(20_000),
    })
    .strict(),
  /**
   * design/39 §6: a service keeps the looks it began with; these, as the library has them now, take the place of those with
   * the same ids, with what they show that the service does not have.
   */
  z
    .object({
      k: z.literal('looks.show'),
      looks: z.array(Look).min(1).max(100),
      media: z.array(Media).max(100).optional(),
      fonts: z.array(Font).max(200).optional(),
    })
    .strict(),
] as const;
/**
 * design/29 §1.7, §1.11: a picture of a key of the live service the hub accepted during it (the go-live bake).
 * Applied by the hub only (`LiveService.apply`): `LiveCommand` leaves it out, so no socket can send one.
 */
const PrerenderAdd = PrerenderPicture.extend({ k: z.literal('prerender.add') }).strict();
export const LiveEvent = z.discriminatedUnion('k', [...CLIENT_EVENTS, PrerenderAdd]);
export type LiveEvent = z.infer<typeof LiveEvent>;

/**
 * Commands the operator submits. Identical to events except goLive, which carries only the playlist id (the
 * hub resolves it into a goLive event; a client-sent goLive with `resolved` is rejected by the hub), and
 * `prerender.add`, which only the hub applies (design/29 §1.11): a protocol `live.event` or a POST /live/events
 * carrying it is refused at its parse.
 */
/**
 * Something new in the running service (design/42 step 7, `withTaken`): an item to show after `after` (absent: first), or
 * in the place of the one with its id; and decks to be shown as the library has them now.
 */
export const Take = z
  .object({
    items: z
      .array(z.object({ item: PlaylistItem, after: Id.optional() }).strict())
      .max(100)
      .optional(),
    decks: z.array(Id).max(100).optional(),
    /** The one of `items` that goes on the screens now, for once: after it the service goes on where it was. */
    aside: Id.optional(),
  })
  .strict();
export type Take = z.infer<typeof Take>;
export const GoLiveCommand = z
  .object({
    k: z.literal('goLive'),
    playlistId: Id,
    /** The playlist this one takes the place of. While another one is live, going live is refused without its id. */
    replaces: Id.optional(),
    /** The playlist is live, and only this is taken into it: what is on the screens stays until the next GO. */
    take: Take.optional(),
  })
  .strict();
export const LiveCommand = z.union([GoLiveCommand, z.discriminatedUnion('k', [...CLIENT_EVENTS])]);
export type LiveCommand =
  | Exclude<LiveEvent, { k: 'goLive' | 'prerender.add' }>
  | z.infer<typeof GoLiveCommand>;

export const MANUAL_ELAPSED_TIMER_ID = 'manual-elapsed';
export const SERVICE_COUNTDOWN_TIMER_ID = 'service-countdown';
