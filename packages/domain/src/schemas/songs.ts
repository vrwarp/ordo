/** Songs: chords, lines, their PDFs, and what the band is told. */
import { z } from 'zod';
import { MidiTrigger } from './midi.ts';
import { ContentHash } from './prerender.ts';
import { Id, MAX, Rgba, bounded, name } from './primitives.ts';
import { HotKey, Slide } from './slides.ts';

/** A chord of a chart line: before which character of the line it stands. `*text` is said over the words and is no chord. */
export const SongChord = z.object({
  at: z.number().int().min(0).max(2000),
  c: z.string().min(1).max(60),
  /** The words under it have gone, and nobody has looked at it since (SONG-2). */
  check: z.literal(true).optional().catch(undefined),
});
export type SongChord = z.infer<typeof SongChord>;
/** A line of a song's chart (songChart.ts): its words when the chords were placed, or bars, a direction, a new key. */
export const SongLine = z.object({
  text: z.string().max(2000),
  chords: z.array(SongChord).max(200),
  /** Bars to play, and no words. */
  bars: z.literal(true).optional().catch(undefined),
  /** A direction that always holds: "Drums in on beat 3". */
  note: z.string().max(300).optional().catch(undefined),
  /** The song is in this key from here on. */
  key: z.string().max(20).optional().catch(undefined),
});
export type SongLine = z.infer<typeof SongLine>;

/** Where a section begins on a PDF: its page (0 is the first) and how far down it, 0 to 1. */
export const PdfMark = z.object({
  section: Id,
  /** The how-manieth time it comes; absent: every time. */
  nth: z.number().int().min(1).max(99).optional(),
  page: z.number().int().min(0).max(500),
  y: z.number().min(0).max(1),
});
export type PdfMark = z.infer<typeof PdfMark>;
/**
 * A PDF of a song (prd/16 PDF-1). iPads show `files`, a picture of each page, and never open the PDF, which stays as
 * `ref`. Both names are what the hub's collector looks for (collect.ts `refsIn`).
 */
export const SongPdf = z.object({
  id: Id,
  /** The first one that this is a newer version of: who chose that one has this one. */
  first: Id.optional().catch(undefined),
  name: name(),
  /** The key it is in; a PDF is shown as it is. */
  key: z.string().max(20).optional().catch(undefined),
  ref: ContentHash,
  bytes: z.number().int().min(0).optional(),
  files: z.array(ContentHash).min(1).max(200),
  /** Width over height of each page. */
  ratios: z.array(z.number().min(0.05).max(20)).max(200),
  /** `wordsPrint` of the song when it was attached: another one now, and it is older than the words. */
  words: z.string().max(40).optional(),
  marks: z.array(PdfMark).max(500).optional().catch(undefined),
  /** The marks came along from an older PDF, and nobody has looked at them since. */
  unsure: z.boolean().optional().catch(undefined),
  /** What the PDF's own text says stands where: headings to propose as marks. */
  found: z
    .array(
      z.object({ text: z.string().max(100), page: z.number().int().min(0), y: z.number().min(0).max(1) }),
    )
    .max(200)
    .optional()
    .catch(undefined),
});
export type SongPdf = z.infer<typeof SongPdf>;
/** A recording to practise with (PRAC-1). */
export const SongLink = z.object({
  id: Id,
  name: name(),
  url: z
    .string()
    .max(2000)
    .regex(/^https?:\/\//i),
  key: z.string().max(20).optional().catch(undefined),
  /** It is played in another order than ours. */
  otherOrder: z.boolean().optional().catch(undefined),
  /** Somebody said that it does not open (PRAC-4). */
  dead: z.boolean().optional().catch(undefined),
});
export type SongLink = z.infer<typeof SongLink>;
/** A key a song is sung in by somebody or on some occasion: "for Jo" (AFTER-2). */
export const SongVariant = z.object({ name: name(), key: z.string().max(20) });
export type SongVariant = z.infer<typeof SongVariant>;

/** What a plan says of a song for the band, and the song itself does not (PLAN-1, PLAN-2). */
export const ItemBand = z.object({
  key: z.string().max(20).optional().catch(undefined),
  tempo: z.number().min(0).max(10_000).optional().catch(undefined),
  note: z.string().max(1000).optional().catch(undefined),
  /** Who leads it. */
  leader: z.string().max(100).optional().catch(undefined),
  /** From this place of the order on (0 is the first), so many half steps up: `c c+2`. */
  rises: z
    .array(z.object({ at: z.number().int().min(0).max(500), by: z.number().int().min(-11).max(11) }))
    .max(20)
    .optional()
    .catch(undefined),
  /** The copied plan it came along from; gone once somebody has looked at it (PLAN-3). */
  from: z.string().max(200).optional().catch(undefined),
  /** Sections as they are for this plan only (EDIT-3): the chart of a section, by its id. */
  charts: bounded(z.record(z.string().max(100), z.array(SongLine).max(2000)), 200)
    .optional()
    .catch(undefined),
  /** Sections only this plan has, by the band alone. */
  extra: z
    .array(
      z.object({
        id: Id,
        label: z.string().max(200),
        short: z.string().max(100),
        chart: z.array(SongLine).max(2000),
      }),
    )
    .max(50)
    .optional()
    .catch(undefined),
});
export type ItemBand = z.infer<typeof ItemBand>;

/** What the band had of a plan when it was told last: for "what changed" (NEWS-2, NEWS-4). */
export const ToldSong = z.object({
  item: Id,
  title: z.string().max(1000),
  key: z.string().max(20).optional(),
  order: z.string().max(4000).optional(),
  note: z.string().max(1000).optional(),
  rev: z.number().int().optional(),
});
export type ToldSong = z.infer<typeof ToldSong>;
export const PlaylistBand = z.object({
  /** The leader said that it is ready; absent: it is being planned (NEWS-1). */
  ready: z
    .object({ at: z.string().max(100), by: z.string().max(200).optional() })
    .optional()
    .catch(undefined),
  /** It was ready before, and is being changed. */
  wasReady: z.boolean().optional().catch(undefined),
  told: z
    .object({ at: z.string().max(100), songs: z.array(ToldSong).max(500) })
    .optional()
    .catch(undefined),
  /** Songs somebody thinks of, which the band does not see (MAYBE-1). */
  maybe: z.array(Id).max(200).optional().catch(undefined),
});
export type PlaylistBand = z.infer<typeof PlaylistBand>;

export const Section = z.object({
  id: Id,
  label: z.string().max(MAX.name),
  short: z.string().max(100),
  slides: z.array(Slide).max(5000).default([]),
  /** The names of its chords without their place, from imports before `chart`; nothing reads them. */
  chords: z.array(z.string().max(2000)).max(20_000).optional(),
  /** Its chords and what else the band reads (prd/16). With no slides: a section only the band sees. */
  chart: z.array(SongLine).max(2000).optional().catch(undefined),
  /** Optional MIDI trigger fired once when entering this section occurrence (repeats included). */
  midi: MidiTrigger.optional().catch(undefined),
  /** 0.16.0 SO-3: the group colour (ProPresenter), shown on the section chip. */
  color: Rgba.optional().catch(undefined),
  /** 0.16.0 SO-3: the group hot key (ProPresenter), acting during a service when `HOTKEYS_ON`. */
  hotKey: HotKey,
});
export type Section = z.infer<typeof Section>;

export const Arrangement = z.object({ id: Id, name: name(), sectionIds: z.array(Id).max(10_000) });
export type Arrangement = z.infer<typeof Arrangement>;
