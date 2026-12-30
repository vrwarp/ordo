/** Slides, and what a deck has for all of them: themes, layouts and guides. */
import { z } from 'zod';
import { MidiCue, MidiTrigger } from './midi.ts';
import { BuildEffect, Transition } from './motion.ts';
import { ExtractedText, SlideObject } from './objects.ts';
import { SlidePrerender } from './prerender.ts';
import { Id, MAX, Rgba, SlideSound, name } from './primitives.ts';
import { ScriptureSlideSource, SongSlide } from './sources.ts';

/**
 * Where a slide came from in a PowerPoint deck (design/27 §3.1, M3): provenance only, never drawable
 * content. `artText` is the one exception, kept for search and labels. Enums use .catch(default), so a value
 * a later release adds degrades instead of failing Slide.safeParse.
 */
export const SlidePptx = z.object({
  /** The stored deck: its SHA-256, the `files` row (`Presentation.source.fileId`). */
  fileId: Id,
  /** Position in the deck's slide order (`p:sldIdLst`), hidden slides counted. */
  index: z.number().int().min(0).max(100_000),
  /** Position among the shown slides (the LibreOffice page); absent for a hidden slide. */
  shown: z.number().int().min(0).max(100_000).optional(),
  /** native: every element is an ordo object; hybrid: plus one locked art picture; picture: a page picture. */
  class: z.enum(['native', 'hybrid', 'picture']).catch('native'),
  /** The converter version that wrote the slide. */
  version: z.number().int().min(1).max(1_000_000),
  /** Digest of the objects the converter wrote: the slide is unedited while its objects still match it. */
  digest: z.string().max(100).optional(),
  /** LibreOffice work for this slide (art, metafiles, page picture) is still to come. */
  pending: z.boolean().optional(),
  /** LibreOffice could not draw (part of) this slide: it shows what version 1 had; goLive names it. */
  failed: z.boolean().optional(),
  /** What was approximated or left out, shown in the editor. */
  notes: z.array(z.string().max(200)).max(16).optional(),
  /** Text of the text bodies baked into the art or page picture: search and labels only. */
  artText: z.string().max(MAX.text).optional(),
  /** LibreOffice picture of the whole slide, made on demand ('Show PowerPoint picture'). */
  refMediaId: Id.optional(),
  /**
   * M9: PowerPoint elements on this slide that nothing draws (no ordo drawing, no fallback picture in the deck,
   * no LibreOffice): '<kind>' or '<kind>:<subtype>' with a kind of `MISSING_KINDS` ('chart:surface', 'ole').
   * Such a slide is class hybrid; its notes say what is left out and `artText` keeps the elements' text.
   */
  missing: z.array(z.string().max(40)).max(16).optional().catch(undefined),
  /** What every drawer shows: the objects (default) or the reference picture (`refMediaId`). */
  show: z.enum(['objects', 'picture']).catch('objects').optional(),
});
export type SlidePptx = z.infer<typeof SlidePptx>;

/**
 * 0.16.0 SO-3: a ProPresenter hot key kept on a slide or a section, in the operator keymap's combo form
 * (`@ordo/surfaces` `normalizeCombo`: 'A', 'Digit3', 'Ctrl+Shift+F5'). Malformed: dropped.
 */
export const HotKey = z
  .string()
  .max(32)
  .regex(/^(Ctrl\+)?(Alt\+)?(Shift\+)?[A-Za-z0-9]+$/)
  .optional()
  .catch(undefined);

/** Draw as (design/29 §1.8): from the slide's picture, or live by the screens. */
export const DrawAs = z.enum(['picture', 'live']);
export type DrawAs = z.infer<typeof DrawAs>;

/** A deck's look (design/31 W3): what its title and body boxes and its plain background take, in one place. */
export const DeckLook = z.object({
  titleFont: z.string().max(200),
  bodyFont: z.string().max(200),
  title: Rgba,
  body: Rgba,
  background: Rgba,
});
export type DeckLook = z.infer<typeof DeckLook>;

/**
 * Bounds of what a file brings along for new slides. Of 21 real decks the largest has 9 themes and 116 layouts, whose
 * slides are 0.2 to 0.35 MB as stored; every save, sync and kept revision carries them. A list past its count is dropped
 * whole by the schema, so whoever writes one stops at it. The bytes are an import's bound on all its layouts and themes.
 */
export const DECK_THEMES_MAX = 20;
export const DECK_LAYOUTS_MAX = 240;
export const DECK_THEMES_BYTES = 1024 * 1024;

/** The colours of a PowerPoint theme, by their names in the file, resolved. */
export const DeckColors = z.object({
  dk1: Rgba,
  lt1: Rgba,
  dk2: Rgba,
  lt2: Rgba,
  accent1: Rgba,
  accent2: Rgba,
  accent3: Rgba,
  accent4: Rgba,
  accent5: Rgba,
  accent6: Rgba,
  hlink: Rgba,
  folHlink: Rgba,
});
export type DeckColors = z.infer<typeof DeckColors>;

/**
 * What a slide or an item starts or stops as it comes up, beside what it shows (design/41 §7). `music`: a music playlist
 * (`Settings.music`) begins and goes on until something else plays or it is faded out, or what plays fades out.
 */
export const OnShow = z.object({
  music: z
    .union([z.object({ play: Id }), z.object({ fade: z.literal(true) })])
    .optional()
    .catch(undefined),
});
export type OnShow = z.infer<typeof OnShow>;

/**
 * A theme a deck's file brought along (design/31 §4.7): one slide master of it. `look` has the master's own mapping of
 * its text and background colours worked in; `colors` are the theme's as they are named.
 */
export const DeckTheme = z.object({
  id: z.string().min(1).max(100),
  name: name(),
  colors: DeckColors,
  look: DeckLook,
});
export type DeckTheme = z.infer<typeof DeckTheme>;

export const Slide = z.object({
  id: Id,
  objects: z.array(SlideObject).max(1000).default([]),
  lyricObjectId: Id.optional(),
  backgroundMediaId: Id.optional(),
  /**
   * What the slide had for a background before a drawn countdown (`Media.countdown`) took its place: its own picture
   * and the background objects at its bottom, which come back when the countdown is removed. Not drawn, and not a use
   * of those pictures: one that is gone by then stays gone.
   */
  backgroundBefore: z
    .object({ mediaId: Id.optional(), objects: z.array(SlideObject).max(1000).optional() })
    .optional()
    .catch(undefined),
  /**
   * Showing this slide clears the running background (a ProPresenter slide with a clear action). Ignored
   * when the slide has a background of its own.
   */
  clearBackground: z.boolean().optional(),
  durationMs: z.number().min(0).max(MAX.ms).optional(),
  notes: z.string().max(MAX.long).optional(),
  bottomThirdText: z.string().max(MAX.long).optional(),
  overrides: z.array(z.string().max(200)).max(1000).optional(),
  /**
   * A hidden PowerPoint slide (design/27 §9): its cue is flagged `hidden`, so Next, Prev, auto-advance and
   * onEnd 'advance' skip it, while a click in the slide grid (a GO with its index) shows it.
   */
  hidden: z.boolean().optional(),
  /**
   * A second version of a slide two people changed at once (design/31 W4): whose it is, and the slide it stands
   * beside. It is added hidden; un-hiding, editing or deleting it is up to the people. Left out of a copy.
   */
  secondOf: z
    .object({ by: z.string().max(100), of: Id })
    .optional()
    .catch(undefined),
  /** The slide's own transition: a cue uses `item ?? slide ?? presentation` (design/27 §9). */
  transition: Transition.optional().catch(undefined),
  /** What comes, goes and moves while the slide is up, in order (design/36). A build without it shows the finished slide. */
  build: z.array(BuildEffect).max(200).optional().catch(undefined),
  pptx: SlidePptx.optional(),
  imported: z
    .object({
      fileId: Id,
      page: z.number().int().min(0).max(100_000),
      imageMediaId: Id,
      textBoxes: z.array(ExtractedText).max(1000).optional(),
      /**
       * The text boxes are this page's (keyed by shown slide, uniform mapping): text readers may fall back
       * to them (design/27 §11). Legacy boxes, matched by list index, are not trusted.
       */
      textAligned: z.boolean().optional(),
    })
    .optional(),
  scripture: ScriptureSlideSource.optional(),
  /** Set on the slides of a song in a deck; a song's own slides have none. */
  song: SongSlide.optional().catch(undefined),
  /** The slide's own sound (design/27 §8); it can play on across `slides` shown slides. */
  audio: SlideSound.optional(),
  /** Outgoing MIDI cues to fire when this slide goes live (legacy; prefer `midi`). */
  midiCues: z.array(MidiCue).max(32).optional(),
  /** Uniform MIDI trigger (named preset or custom cues) fired when this slide goes live. */
  midi: MidiTrigger.optional().catch(undefined),
  /** What comes with this slide each time it goes live. */
  onShow: OnShow.optional().catch(undefined),
  /**
   * design/29 §1.2: the slide is pre-rendered; its `objects` are then its stand-in (the live objects whole, the
   * rest simplified) and the full slide is in its slide file. Damaged: dropped, and the stand-in draws.
   */
  prerender: SlidePrerender.optional().catch(undefined),
  /** Draw as (design/29 §1.2); absent: the presentation's `meta.draw` (`resolveDraw`). */
  draw: DrawAs.optional().catch(undefined),
  /**
   * What a kept bound left out of a slide not from PowerPoint (design/29 §1.2; a PowerPoint slide uses
   * `pptx.missing`): the import's critical lines, which goLive repeats.
   */
  cut: z.array(z.string().max(200)).max(16).optional().catch(undefined),
  /** 0.16.0 SO-3: the slide's label (a ProPresenter cue name), shown under its thumbnail. */
  label: z.string().max(200).optional(),
  /** 0.16.0 SO-3: the slide's hot key (ProPresenter), acting during a service when `HOTKEYS_ON`. */
  hotKey: HotKey,
  /** The deck layout the slide was made with (`DeckLayout.id`): what is on that layout is drawn on it too. */
  layout: z.string().max(100).optional().catch(undefined),
  /**
   * The theme (`DeckTheme.id`) an imported slide was made with: a new slide after it is offered that theme's layouts. Such a
   * slide has no `layout`, because what its layout draws is among its own objects.
   */
  theme: z.string().max(100).optional().catch(undefined),
});
export type Slide = z.infer<typeof Slide>;

/**
 * A layout of a deck (design/31 W13), itself a slide edited on the canvas: its placeholder boxes (`origin.ph`) are
 * copied to a new slide, and everything else on it is drawn on each slide made with it (`dressedSlide`). The one with
 * the id `every` holds what every slide shows: a logo, the slide's number.
 */
export const DeckLayout = z.object({
  id: z.string().min(1).max(100),
  name: name(),
  slide: Slide,
  /** Its slides do not show what `every` holds. */
  plain: z.boolean().optional(),
  /** The theme it belongs to (`DeckTheme.id`); absent, or a theme the deck has not: one of the deck's own. */
  theme: z.string().max(100).optional().catch(undefined),
});
export type DeckLayout = z.infer<typeof DeckLayout>;

/** Lines a deck's editors put on the canvas to line things up with, in slide px; never on a screen. */
export const DeckGuides = z.object({
  x: z.array(z.number().min(0).max(1920)).max(50),
  y: z.array(z.number().min(0).max(1080)).max(50),
});
export type DeckGuides = z.infer<typeof DeckGuides>;
