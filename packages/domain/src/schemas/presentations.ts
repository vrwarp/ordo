/** Presentations and themes. */
import { z } from 'zod';
import { Transition } from './motion.ts';
import { Box, Id, MAX, coord, length, name } from './primitives.ts';
import {
  DECK_LAYOUTS_MAX,
  DECK_THEMES_MAX,
  DeckGuides,
  DeckLayout,
  DeckLook,
  DeckTheme,
  DrawAs,
} from './slides.ts';
import { Arrangement, Section, SongLink, SongPdf, SongVariant } from './songs.ts';
import { TextStyle } from './text.ts';

export const PresentationKind = z.enum(['song', 'slides', 'loop']);
export type PresentationKind = z.infer<typeof PresentationKind>;

/** What draws a PowerPoint's slides into pictures on import (design/20 "PPTX and PDF"). */
export const PptxRenderer = z.enum(['libreoffice', 'pptx-preview']);
export type PptxRenderer = z.infer<typeof PptxRenderer>;

/** What a native PowerPoint import made of the deck (design/27 §3.1, M3): converter version and class counts. */
export const PptxNativeSource = z.object({
  version: z.number().int().min(1).max(1_000_000),
  slides: z.number().int().min(0).max(100_000),
  native: z.number().int().min(0).max(100_000),
  hybrid: z.number().int().min(0).max(100_000),
  picture: z.number().int().min(0).max(100_000),
  /** The deck's area in the 1920x1080 frame (a 4:3 deck leaves bars), the editor's guide. */
  slideRect: z.object({ x: coord, y: coord, w: length, h: length }).optional(),
});
export type PptxNativeSource = z.infer<typeof PptxNativeSource>;

export const Presentation = z.object({
  id: Id,
  rev: z.number().int().min(0).default(1),
  title: z.string().max(1000),
  kind: PresentationKind,
  meta: z
    .object({
      author: z.string().max(2000).optional(),
      ccli: z.string().max(200).optional(),
      copyright: z.string().max(5000).optional(),
      key: z.string().max(50).optional(),
      tempo: z.number().min(0).max(10_000).optional(),
      /** 4/4, 6/8. */
      time: z.string().max(20).optional().catch(undefined),
      /** The capo the chart was written for: a remark, its chords are as they are. */
      capo: z.number().int().min(1).max(11).optional().catch(undefined),
      tags: z.array(z.string().max(200)).max(200).default([]),
      /**
       * Detailed slides: Pre-rendered or Live (design/29 §1.2), the default of every pre-rendered slide without
       * its own `Slide.draw`. In `meta`, not at the top level: an older hub's `Presentation.strict()` PUT body
       * would refuse a new top-level key, while `meta` strips what it does not know.
       */
      draw: DrawAs.optional().catch(undefined),
      /** Optional auto-generated title slide from song metadata (title, author, copyright, CCLI #). */
      titleSlide: z.boolean().optional().catch(undefined),
      /** The deck's look (design/31 W3); absent: read from its boxes when it is changed. */
      look: DeckLook.optional().catch(undefined),
      /** The deck's own layouts; absent: the ready-made ones. */
      layouts: z.array(DeckLayout).max(DECK_LAYOUTS_MAX).optional().catch(undefined),
      /** The themes of the file the deck was read from. */
      themes: z.array(DeckTheme).max(DECK_THEMES_MAX).optional().catch(undefined),
      guides: DeckGuides.optional().catch(undefined),
      /** A template (design/50): a deck that others start theirs from. The hub sets it when it is made, and keeps it. */
      template: z.literal(true).optional().catch(undefined),
      /** The template a deck was made from, and its version then. Kept by the hub; nothing follows it. */
      fromTemplate: z
        .object({ id: Id, rev: z.number().int().min(0) })
        .optional()
        .catch(undefined),
      /** Its PDFs, in the order they are offered. */
      pdfs: z.array(SongPdf).max(30).optional().catch(undefined),
      links: z.array(SongLink).max(20).optional().catch(undefined),
      variants: z.array(SongVariant).max(30).optional().catch(undefined),
      /** Which of its languages carries the chords in a song with two (SONG-6): the first line of each pair, or the second. */
      chordLine: z
        .union([z.literal(1), z.literal(2)])
        .optional()
        .catch(undefined),
      /** How long the recording is, seconds: for a chart that scrolls by itself (PRAC-5). */
      seconds: z.number().min(1).max(7200).optional().catch(undefined),
      /** The text it was imported from, as it was (IN-7). */
      original: z
        .object({ name: z.string().max(300), text: z.string().max(200_000) })
        .optional()
        .catch(undefined),
    })
    .default({ tags: [] }),
  folderId: Id.optional(),
  themeId: Id.optional(),
  backgroundMediaId: Id.optional(),
  transition: Transition.optional(),
  sections: z.array(Section).max(2000).default([]),
  arrangements: z.array(Arrangement).max(500).default([]),
  loop: z.object({ defaultSlideMs: z.number().min(0).max(MAX.ms) }).optional(),
  linesPerSlide: z.number().int().min(1).max(12).optional(),
  source: z
    .object({
      kind: z.enum(['pro7', 'songselect', 'pptx', 'pdf', 'manual', 'paste']),
      fileId: Id.optional(),
      /** What drew a PowerPoint's slide pictures (design/20 "PPTX and PDF"). */
      renderer: PptxRenderer.optional(),
      log: z.string().max(MAX.long).optional(),
      /** Set by the native PowerPoint import; `renderer` stays unset (it is never widened, design/27 §3.2). */
      native: PptxNativeSource.optional(),
    })
    .optional(),
  archived: z.boolean().default(false),
  createdAt: z.string().max(100).optional(),
  updatedAt: z.string().max(100).optional(),
});
export type Presentation = z.infer<typeof Presentation>;

export const Theme = z.object({
  id: Id,
  name: name(),
  lyricBox: Box,
  text: TextStyle,
  textBoxDefaults: TextStyle,
  rev: z.number().int().min(0).optional(),
  updatedAt: z.string().max(100).optional(),
});
export type Theme = z.infer<typeof Theme>;
