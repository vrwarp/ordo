import type { PictureBake, SheetBake } from '../bake.ts';
import type { RasterMode } from '../raster-plan.ts';
import type {
  EmittedRaster,
  EmittedRasterInfo,
  PutBackResult,
  RasterGeometry,
  RasterPutBack,
  RasterRegistry,
  RegisteredRaster,
} from '../raster-emit.ts';
import type { M9Field } from '../emit-ctx.ts';
import type { DecorFile, GeomFile, ImageObject, Slide, TextObject } from '@ordo/domain';
import type { ArtInfo, Classification, ShapeElement } from '../ir.ts';
import type { EmittedClip } from '../media.ts';
import type { EmittedSheet } from '../sheet.ts';
import type { PlatePlan } from '../decor.ts';

/*
 * What the emitter is asked for and gives back, its placeholder names and its bounds.
 */

/** The prefix of placeholder media ids. */
export const MEDIA_PREFIX = 'pptxmedia:';

/** The prefix of clip placeholders (`media.ts`): `pptxmedia:clip<n>`, one per clip part and trim. */
export const CLIP_PREFIX = `${MEDIA_PREFIX}clip`;

/**
 * The prefix of baked pictures' placeholders (M6, `bake.ts`): `pptxmedia:bake<n>`, one per picture part and
 * recipe, listed in `EmitResult.media` with their `bake`.
 */
export const BAKE_PREFIX = `${MEDIA_PREFIX}bake`;

/**
 * The prefix of geometry files' placeholders (M6 round 2, `ShapeGeom.ref`): `pptxgeom:<n>`, one per distinct
 * file, listed in `EmitResult.geoms` with its content; the hub stores each and names it by its SHA-256.
 */
export const GEOM_PREFIX = 'pptxgeom:';

/** Objects one ordo slide holds (`Slide.objects` in `@ordo/domain`). */
export const MAX_OBJECTS = 1_000;

export interface EmitOptions {
  /** A new id for each slide and object; default: deterministic `pptx-<n>`. */
  newId?: () => string;
  /**
   * The media id of a picture part; default `pptxmedia:<n>`, numbered from 1 in first-use order (part names
   * can be long; a slide's ids must stay within the schema's 200 characters).
   */
  mediaId?: (part: string) => string;
  /**
   * The placeholder media id of a clip, by `media.ts` `clipKey` (its part and trim); default
   * `pptxmedia:clip<n>`, numbered from 1 in first-use order.
   */
  clipId?: (key: string) => string;
  /** 'Import transition sounds' (default false): a slide's transition sound becomes its sound. */
  transitionSounds?: boolean;
  /**
   * B4 song tools (default `SONG_TOOLS_ON`): the other box of a bilingual slide (`bilingual`) gets origin role
   * 'translation', which the lyric-only band shows with the lyric (owner OQ4). In the converter version
   * (`converterVersion`), so a client scene and the hub agree on it.
   */
  songTools?: boolean;
  /**
   * Write large geometries in geometry files (M6 round 2, `ShapeGeom.ref`; default true). With false every
   * geometry's paths stay in the slide (what the importer writes while the schema ships one release ahead
   * of it, §3.2), counted toward `MAX_SLIDE_BYTES` all the same.
   */
  geomFiles?: boolean;
  /**
   * The placeholder of a geometry file by its JSON (`GeomFile`); default `pptxgeom:<n>`, numbered from 1 in
   * first-use order. Asked once per distinct file.
   */
  geomId?: (json: string) => string;
  /**
   * The placeholder id of a baked picture (M6, `bake.ts`), by its source part and recipe; default
   * `pptxmedia:bake<n>`, numbered from 1 in first-use order. Asked once per part and recipe.
   */
  bakeId?: (part: string, bake: PictureBake) => string;
  /**
   * M9 (`decor-conv`): the placeholder of a decoration file (`DecorData.ref`) by its JSON (`DecorFile`);
   * default `pptxdecor:<n>`, numbered from 1 in first-use order. Asked once per distinct file. With
   * `geomFiles: false`, or without 'decorFile' in `m9Writes`, decorations keep their parts in the slide.
   */
  decorId?: (json: string) => string;
  /**
   * M9 (`decor-conv`, `sheet.ts`): the placeholder media id of a sheet (a composite or an atlas) by its recipe;
   * default `pptxmedia:sheet<n>`, numbered from 1 in first-use order. Asked once per distinct recipe.
   */
  sheetId?: (bake: SheetBake) => string;
  /**
   * M9 (`decor-conv`): draw pictures from sheets where the slide budgets plan them (composites and atlases,
   * `EmitResult.sheets`; default true). With false every picture is its own object, as an importer that
   * cannot make sheets needs (the slide may then hold more than 150 objects and 12 pictures, within the
   * render clamp's 200 and 16 as planned by the budgets' guard).
   */
  sheets?: boolean;
  /**
   * Q53 (`raster-emit.ts`): write the pictures of shapes the parse planned (`ParseOptions.rasters` 'plan': each run of
   * `SlideScene.rasters` becomes one locked picture, its recipe in `EmitResult.rasters`, the objects it holds in
   * `EmittedSlide.rasters`). With anything else every planned run is written as today's shapes. Default 'off'.
   */
  rasters?: RasterMode;
  /** Q53: the renderer's wide compile and build, which the recipe builder reads a shape's geometry with (no default: the hub's pool and the harness inject `WIDE_GEOMETRY`, `raster-wide.ts`; the browser's import worker only ever detects, so it does not carry `raster-wide.ts`). */
  rasterGeometry?: RasterGeometry;
  /** Q53, `convertDeck`'s: the recipes of the whole call (its slides are emitted one by one). */
  rasterRegistry?: RasterRegistry;
  /**
   * B5 Part A ("Make shapes editable", Q62, Q91): the stored picture of shapes to write as its put-back objects
   * (`raster-emit.ts` `RasterPutBack`), with `rasters` 'plan'. The hub's put-back job converts one slide with it;
   * every other run stays a picture placeholder, which the job never stores. `EmittedSlide.putBack` says what came of it.
   */
  rasterPutBack?: RasterPutBack;
  /** Solid backgrounds cover the whole 1920x1080 frame instead of the slide area (default true). */
  extendBackgrounds?: boolean;
  /**
   * Write `ImageObject.crop` (design/27 §3.1: `a:srcRect` fractions, negative values pad with transparency)
   * and fold `a:fillRect` into it. Default true. With false, pictures are stretched and uncropped (the
   * legacy value an older build draws), and each cropped picture is noted.
   */
  crop?: boolean;
  /**
   * Write rich text (design/27 §3.1, M2; `richtext.ts`): runs, paragraph styles and the office box fields,
   * the box being the shape's text rectangle. Default true. With false, each body is written as M1 wrote
   * it, in today's fields only (the dominant run's style, insets and paragraph margins folded into the box,
   * a `wrap="none"` box widened): what the importer writes while the schema ships one release ahead of it
   * (§3.2).
   */
  richText?: boolean;
  /**
   * For the fidelity harness only (`--lo-compat`, design/27 §14.1): write text with LibreOffice 24.2's
   * policies where they differ from PowerPoint's (`RichOptions.lo` in `richtext.ts`), so the native column
   * compares like for like with LibreOffice's pictures. Never set by the hub.
   */
  loCompat?: boolean;
  /**
   * 0.16.0 N4: mark every shrink-to-fit text box `TextStyle.fitHold` (default `STORED_FIT_HOLD_ON`), so an output
   * draws it at the stored `normAutofit` scale until it is edited, as PowerPoint draws the file. Not with `loCompat`.
   */
  fitHold?: boolean;
  /** Mark text boxes `TextStyle.pptText` (default `PPT_TEXT_ON`): PowerPoint's baselines. Not with `loCompat`. */
  pptText?: boolean;
  /** Percentage paragraph gaps are of the line (default `GAP_OF_LINE_ON`), as PowerPoint's. Not with `loCompat`. */
  gapOfLine?: boolean;
  /**
   * 0.16.0 N6: an SVG picture is drawn as it is, never baked (default `SVG_BLIP_ON`, as `ParseOptions.svgBlip`, which
   * `convertDeck` passes here too). False: 0.15.0.
   */
  svgBlip?: boolean;
  /**
   * M9: whether LibreOffice can draw what ordo does not (default true: the art of a hybrid slide and the
   * metafile pictures are planned for the follow-up, `EmittedSlide.art` and `.metafiles`). With false (a hub
   * without LibreOffice, design/27 §15 M9) neither is planned on any slide, a picture-class one's included:
   * the slide keeps what version 1 draws, what the art or the conversion would have drawn is listed in
   * `EmittedSlide.missing`, and the notes never name LibreOffice (`hybrid.ts` `withoutLibreOffice`,
   * `noteWithoutLibreOffice`).
   */
  libreoffice?: boolean;
  /**
   * M9: the stored fields the converter may write (`M9_FIELDS`; default every one, the hub's `M9_WRITES`), a
   * kill switch per field: without one, the converter writes what an older build draws for it (§3.2).
   */
  m9Writes?: ReadonlySet<M9Field>;
}

export interface EmittedSlide {
  index: number;
  shown?: number;
  hidden: boolean;
  /** An ordinary ordo slide: `Slide.parse` accepts it. */
  slide: Slide;
  classification: Classification;
  /** A digest of the objects written (the "unedited" test of design/27 §5). */
  digest: string;
  notes: string[];
  /** Time spent emitting this slide, in ms. */
  ms: number;
  /** Hybrid slides: what the art holds, for the LibreOffice follow-up (M3 item D). Never without LibreOffice. */
  art?: ArtInfo;
  /**
   * Metafile pictures, left out of `slide` until LibreOffice converts them (M3 item D): each as the image
   * object it becomes (`mediaId` `METAFILE_MEDIA`, replaced by the converted picture's) and the object it
   * goes just under (absent: on top). The shape of the hub's `PptxLoSlide.metafileObjects`. Never without
   * LibreOffice.
   */
  metafiles?: { part: string; object: ImageObject; before?: string }[];
  /**
   * Over the slide budget (design/27 §3.4): its text formatting passed `TEXT_BUDGET_BYTES` (its further text
   * written plain), or the slide as the hub stores it is over `MAX_SLIDE_BYTES` with its large geometries in
   * files (`storedSlideBytes`). Its class is not changed (M9: no budget makes a picture); an importer fits it
   * with its own budget ladder (`@ordo/domain` `fitSlideBudget`), logs that itself and drops
   * `SLIDE_BUDGET_NOTE` and `SLIDE_BYTES_NOTE`.
   */
  overBudget?: true;
  /** The clips the slide plays or names (`media.ts`): what the hub ingests and puts in place of placeholders. */
  clips?: EmittedClip[];
  /**
   * M9, `EmitOptions.libreoffice: false` only: what nothing draws on this slide (`Slide.pptx.missing`
   * entries: '<kind>' of `@ordo/domain` `MISSING_KINDS`), the art and the metafiles left unplanned. The
   * slide is then class hybrid with a `missing:<kind>` reason per kind (`hybrid.ts`).
   */
  missing?: string[];
  /** M9, `EmitOptions.libreoffice: false` only: the text of what the art would have drawn (`Slide.pptx.artText`). */
  artText?: string;
  /**
   * M9 (`decor-conv`, `sheet.ts`): the sheets the slide draws pictures from (`pptxmedia:sheet<n>`), each with
   * the objects drawn from it and those objects as they are without it, which an importer that cannot make
   * the sheet puts back (`EmitResult.sheets` has each recipe once).
   */
  sheets?: EmittedSheet[];
  /**
   * Q53: the pictures of shapes the slide draws (`pptxmedia:raster<16 hex>`), each with the objects drawn from it and
   * those objects as they are without it, which an importer that cannot make the picture puts back
   * (`@ordo/importers` `putBackRaster`); `EmitResult.rasters` has each recipe once.
   */
  rasters?: EmittedRaster[];
  /** Q53: what the picture plan came to on this slide (the import report counts it). */
  rasterInfo?: EmittedRasterInfo;
  /** Q53: the words of the pictured shapes (bottom first, cut at `RASTER_WORDS_MAX`), for the slide's imported text. */
  rasterWords?: string;
  /** B5 Part A: what became of `EmitOptions.rasterPutBack` on this slide; absent when no run matched it. */
  putBack?: PutBackResult;
  /**
   * M9 (`decor-conv`, decisions.md "Slow-to-draw elements"): what the client bakes into the slide's
   * decoration plates (`decor.ts` `platePlan`: the static decoration stack and the objects above it with
   * effect layers), and `pastBudget`, the objects the slide's drawing budgets draw live past them (as their
   * legacy shapes or without their effects, `geom/cost.ts` `slidePlan`) until a plate holds them. Kept whole:
   * the converter never flattens, drops or leaves to LibreOffice what is only slow to draw.
   */
  plate?: PlatePlan & { pastBudget: string[] };
}

export interface EmitResult {
  slides: EmittedSlide[];
  /**
   * Every picture part the objects reference, with its media id, in first-use order; then each baked picture
   * (M6, `BAKE_PREFIX` ids): its source part and the recipe that derives it (`bake.ts`). An importer that
   * cannot bake one maps it to the source part's picture (drawn without its effects or tiles).
   */
  media: { id: string; part: string; bake?: PictureBake }[];
  /** The deck's area in 1920x1080 logical px (`source.native.slideRect`). */
  slideRect: { x: number; y: number; w: number; h: number };
  notes: string[];
  /**
   * The geometry files the slides name (M6 round 2, `ShapeGeom.ref`), each once in first-use order: its
   * placeholder (`pptxgeom:<n>`) and content. An importer stores each and puts its name in place of the
   * placeholder (the hub: the file's SHA-256); one that cannot leaves the shape drawing its legacy form.
   */
  geoms: { id: string; file: GeomFile }[];
  /**
   * M9 (`decor-conv`): the decoration files the slides name (`DecorData.ref`, `pptxdecor:<n>`), each once in
   * first-use order. An importer stores each as it stores geometry files (the import core's `pptx-geoms.ts`
   * `decorFileOf`, on the hub and the client) and puts its name in place of the placeholder; one that cannot
   * leaves the object out (`withoutFiles`: the decoration would draw nothing) and lists it missing.
   */
  decors: { id: string; file: DecorFile }[];
  /**
   * M9 (`decor-conv`, `sheet.ts`): the sheets the slides draw pictures from, each recipe once in first-use
   * order with its placeholder media id (`pptxmedia:sheet<n>`): pictures made of the cells' parts
   * (`bake.ts` `applySheet`). An importer that cannot make one puts back the objects
   * `EmittedSlide.sheets` lists for it.
   */
  sheets: { id: string; bake: SheetBake }[];
  /**
   * Q53: the recipes of the pictures of shapes the slides draw, each once in first-use order with its placeholder media
   * id (`pptxmedia:raster<16 hex>`): an importer that makes the pictures draws each from its recipe (the hub, with its
   * own browser) and one that cannot puts back the objects `EmittedSlide.rasters` lists for it. Absent without `rasters`.
   */
  rasters?: RegisteredRaster[];
}

/** A text object with the element it came from, for the lyric box. */
export interface Emitted {
  o: TextObject;
  e: ShapeElement;
  area: number;
}
