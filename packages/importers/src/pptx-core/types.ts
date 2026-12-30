import type { ArtInfo, EmittedClip, EmittedSlide, SectionInfo, SlideClass, SlideRef } from '@ordo/pptx-scene';
import type { SceneScan, SceneSlideExtra } from '../pptx-scan.ts';
import type { ImageObject, MissingKind, Presentation, Slide } from '@ordo/domain';
import type { EmittedRaster } from '@ordo/pptx-scene/raster-emit.ts';
import type { ImportLog } from '../pptx-report.ts';

/*
 * What the import core works on and gives back.
 */

/** One converted slide, with its media map (placeholder → part) and what the import reads beside it. */
export type Converted = {
  s: EmittedSlide;
  media: Map<string, string>;
  extra?: SceneSlideExtra;
  /**
   * Objects a bound on outline files left out (a batch's `geomOver`, or a client scene's: the slide's new
   * files did not fit), with what they drew.
   */
  geomLeft?: { dropped: number; unmasked: number; missing: MissingKind[] };
  /** Only its text, from the rescue (M9 `ladder`): its conversion failed. */
  rescued?: boolean;
};

/** One slide on its way to version 1. */
export type Draft = {
  ref: SlideRef;
  slide: Slide;
  /** Its batch's placeholder ids → picture parts (`EmitResult.media`). */
  media: Map<string, string>;
  cls: SlideClass;
  /**
   * The converter's notes, then the import's, each added with `addNote` (as the converter adds its own), so
   * the list stays within the schema's 16 with 'and N more' last and a note of the import's is counted, not
   * cut.
   */
  notes: string[];
  /** Hybrid slides: what the art holds (`EmittedSlide.art`, item D). */
  art?: ArtInfo;
  /** Text baked into the art or the page picture (`pptx.artText`). */
  artText?: string;
  /**
   * M9 `ladder`: what the budgets or a failure left out of the slide (`Slide.pptx.missing` entries: decoration,
   * chart, slide), with LibreOffice or without (nothing draws it; the guard's left-outs are LibreOffice's art
   * on a hub with it, `budgetLeft`).
   */
  dropped?: string[];
  /** The budget ladder simplified it (`simplified` in the result). */
  simplified?: boolean;
  /**
   * Metafile pictures version 1 leaves out (`EmittedSlide.metafiles`, item D): LibreOffice converts each part
   * and the follow-up puts the object back just under `before`.
   */
  metafiles?: { part: string; object: ImageObject; before?: string }[];
  /** The clips the slide plays or names (`EmittedSlide.clips`, `clips.ts`). */
  clips?: EmittedClip[];
  /**
   * Q53: the pictures of shapes the slide draws (`EmittedSlide.rasters`): each is stored by the job (its placeholder is in
   * `media`) or put back (`putBackRaster`) before the placeholders are mapped, so no picture is ever dropped for want of its
   * file; the words of a stored one join the slide's imported text (`artText`, Q68).
   */
  rasters?: EmittedRaster[];
  /**
   * M9, without LibreOffice: what nothing draws on the slide (`Slide.pptx.missing` entries). A picture-class
   * slide lists 'slide' instead (`provenance`).
   */
  missing?: string[];
  /** M9, with LibreOffice: the kinds its art holds (`artKinds`), for `PptxLoSlide.kinds`. */
  artKinds?: MissingKind[];
};

/** One slide of the LibreOffice follow-up, as version 1 left it (the hub's `pptx-lo` payload). */
export type PptxLoSlide = {
  slideId: string;
  /** `SlideRef.index`: the slide in the render copy. */
  index: number;
  /** `SlideRef.shown`: its page in a print of the shown slides. */
  shown?: number;
  class: SlideClass;
  /** Hybrid slides: the art to draw (`EmittedSlide.art`). */
  art?: ArtInfo;
  /**
   * Metafile pictures version 1 left out, as emitted (their `mediaId` any placeholder): once LibreOffice has
   * converted `part`, each goes in just under the object `before` names (on top when absent or gone; on top
   * with a note when the slide was edited).
   */
  metafileObjects?: { part: string; object: ImageObject; before?: string }[];
  /** Version 1's digest of the slide (`Slide.pptx.digest`): the follow-up patches only an unedited slide. */
  digest: string;
  /**
   * Version 1's objects of `ArtInfo.replaces`, each with `digestOf([object])`: [id, digest] pairs. On a slide
   * edited meanwhile the art still replaces those that are exactly as they were.
   */
  replaced?: [string, string][];
  /**
   * M9: what the slide lacks if LibreOffice never draws it (`Slide.pptx.missing` entries, `@ordo/domain`
   * `MISSING_KINDS`): written when a hub that lost LibreOffice clears `pending` (`withoutLibreOffice`).
   * Absent in plans made before M9 (the kinds are then read from the slide's class).
   */
  kinds?: string[];
};

/** What `ImportCore.assemble` needs besides the drafts and their stored pictures. */
export type AssembleInput = {
  /** The presentation's id, chosen before the save. */
  id: string;
  /** Its title (the upload's file name, one line). */
  title: string;
  /** The deck's SHA-256 (`Slide.pptx.fileId`, `source.fileId`). */
  hash: string;
  sections: readonly SectionInfo[];
  slideRect: { x: number; y: number; w: number; h: number };
  scan: Pick<SceneScan, 'loop'>;
  /** Whether a stored picture (its media id) has alpha: a background with alpha is laid on white. */
  hasAlpha(mediaId: string): boolean;
  /** Media ids of the deck's clips: never the presentation's background. */
  clipIds: ReadonlySet<string>;
  /** The families the library's fonts cover (the import card offers an upload for the rest). */
  libraryFamilies: Iterable<string>;
};

/** Version 1 as `ImportCore.assemble` builds it. */
export type Assembled = {
  /** The presentation (sanitized, parsed, digests set, `source.native`, `source.log`). */
  p: Presentation;
  /** The LibreOffice follow-up of its slides that wait (`pptx.pending`). */
  lo: PptxLoSlide[];
  missingFonts: string[];
  /** Q24.b: slides stored with a pre-render record, which is every slide kept whole (0 when `whole` is off). */
  whole: number;
};

export type ImportCoreOptions = {
  /** LibreOffice can draw what ordo cannot (the hub's `HubTools`; a client parse for such a hub). */
  lo: boolean;
  /** `source.log`. */
  log: ImportLog;
  /** A warning of `kind`: the caller writes it to `log` (and, on the hub, to the job's log within bounds). */
  warn: (kind: string, msg: string) => void;
  /** Bytes of outline files the import stores (`PPTX_IMPORT_LIMITS.geomFileBytes`; tests set less). */
  geomFileBytes: number;
  /**
   * A re-import: the bytes of the stored slides it keeps as they are, which share the presentation's size
   * budget with the slides it builds (§3.4).
   */
  reserve?: number;
  /**
   * Q24.b: keep heavy, eligible slides whole (`wholeSlidesFor`): the ladder stops at 'full' or 'grid' for them, at
   * most `WHOLE_SHARE_BYTES` of them are kept, and `assemble` writes their pre-render record. Default false: the
   * ladder and the stored slides are today's.
   */
  whole?: boolean;
  /** A re-import: the bytes of the kept slides that carry a pre-render record, counted against the share. */
  heavyReserve?: number;
  /**
   * B2 (Q24.a): the hub's `ORDO_PRERENDER_MOVING` answer for this import, with `whole`: a heavy slide with something
   * moving in it is kept whole and its record carries its live set. Absent: `PRERENDER_ANCHORED`.
   */
  anchored?: boolean;
  /**
   * Which backgrounds keep a slide from getting a record (default `WHOLE_BACKGROUND_ANCHORS`, Q25.c.b): 'motion', only
   * a video: `assemble` passes `isMotion` (the deck's clips) to `planRecord`; 'own': it passes none, so any own background
   * keeps a slide out. An option so that both arms are tested; every caller leaves the constant's answer.
   */
  wholeAnchors?: 'own' | 'motion';
};

/** One slide's use of its clips, as `place`/`unplace` see it. */
export type ClipUse = { slide: Slide; picture: boolean };
