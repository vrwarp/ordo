/**
 * @ordo/pptx-scene: PowerPoint decks as ordinary ordo slides (design/27).
 *
 *   const scene = parseDeck(parts);          // untrusted deck → hub-internal scene IR
 *   const out = emitSlides(scene, { ... });  // IR → ordo Slides with `pptxmedia:<n>` picture ids
 *
 * Pure TypeScript: no DOM, no zip, no fs, no runtime dependency. The input is the deck's parts by name
 * (`extractZip`'s `files`); media parts may be empty (spilled to disk), only their names are used.
 */
import type { Slide } from '@ordo/domain';
import { missingEntry } from '@ordo/domain/missing.ts';
import { XmlBoundError } from './xml.ts';
import { type BudgetPlan, wholeAnchorKinds } from './budget.ts';
import { classifySlide } from './classify.ts';
import { slideContext } from './context.ts';
import { type DeckInfo, readDeck, type SlideRef } from './deck.ts';
import { readBackground } from './background.ts';
import { bakeKey, type PictureBake, type SheetBake, sheetKey } from './bake.ts';
import { DECOR_PREFIX } from './decor.ts';
import { SHEET_PREFIX } from './sheet.ts';
import {
  ALL_M9_FIELDS,
  BAKE_PREFIX,
  CLIP_PREFIX,
  type EmitOptions,
  type EmitResult,
  type EmittedSlide,
  emitDeck,
  GEOM_PREFIX,
  type M9Field,
  MEDIA_PREFIX,
} from './emit.ts';
import { frameOf, slideRect } from './frame.ts';
import type { RasterMaker } from './raster.ts';
import { rasterRegistry } from './raster-emit.ts';
import { applyUnclaimedForms, planRasters, type RasterMode } from './raster-plan.ts';
import type { Background, DeckScene, Element, Frame, SectionInfo, SlideScene } from './ir.ts';
import { clean, type Log, noteList } from './log.ts';
import {
  type FileLayout,
  type FileTheme,
  fileTheme,
  finishLayout,
  layoutKey,
  lostBoxes,
  layoutName,
  type LayoutPlans,
  madeUpSlide,
  paintPlaces,
  planLayouts,
  withMadeUp,
} from './layouts.ts';
import { openPackage, type Package, type PartSource } from './opc.ts';
import { readSlideSounds } from './media.ts';
import type { FaceMetrics, FaceSource } from './metrics.ts';
import { MAX_DPI, MIN_DPI, type PictureHeader } from './picture.ts';
import { movedShapes } from './builds.ts';
import { readSlideTiming } from './timing.ts';
import { walkSlide } from './walk.ts';
import type { MetafileKind } from './metafile/index.ts';
import { CHART_ON } from '@ordo/domain/charts.ts';
import {
  BG_FILL_WINDOW_ON,
  OWN_STYLE_FIRST_ON,
  PLACEHOLDER_NO_DEFAULT_TEXT_ON,
  METAFILE_ON,
  OLE_PREVIEW_ON,
  SAT_OVER_ON,
  SVG_BLIP_ON,
  SYMBOL_RUNS_ON,
} from '@ordo/domain/pptxWeb016.ts';
import { CHART_PPT_ON } from '@ordo/domain/chartPpt.ts';
import { CHART_AXIS_READ_ON, CHART_LINE_STYLE_ON } from '@ordo/domain/fx016.ts';
import { TABLE_VERT_ON } from '@ordo/domain/tableVert.ts';

export type { BlipReader, ColorCtx } from './color.ts';
export type { SlideCtx, Source } from './context.ts';
export type { DeckInfo, SlideRef } from './deck.ts';
export type { FileLayout, FileTheme } from './layouts.ts';
export type { EmitOptions, EmitResult, EmittedSlide, M9Field } from './emit.ts';
export {
  ALL_M9_FIELDS,
  BAKE_PREFIX,
  CLIP_PREFIX,
  GEOM_FILE_CHARS,
  GEOM_PREFIX,
  M9_FIELDS,
  MEDIA_PREFIX,
  SLIDE_BYTES_NOTE,
  storedSlideBytes,
  TEXT_BUDGET_BYTES,
} from './emit.ts';
export type { BakeRaster, PictureBake, SheetBake, SheetCell, TileBake } from './bake.ts';
export { applySheet, cellSourceSize, checkSheet, SHEET_LIMITS } from './bake.ts';
export {
  type BudgetOptions,
  type BudgetPlan,
  MAX_DRAWN_OBJECTS,
  MAX_DRAWN_PICTURES,
  MAX_SLIDE_OBJECTS_TEXT,
  WHOLE_ANCHORED,
  WHOLE_OBJECTS_MAX,
  type WholeAnchorKind,
} from './budget.ts';
export { DECOR_PREFIX, type PlatePlan, platePlan } from './decor.ts';
export type {
  EmittedRaster,
  EmittedRasterInfo,
  PutBackResult,
  RasterGeometry,
  RasterPutBack,
  RasterRegistry,
  RegisteredRaster,
} from './raster-emit.ts';
export {
  RASTER_MAY_HOLD,
  RASTER_POINTS,
  RASTER_PREFIX,
  RASTER_VERSION,
  type RasterMaker,
  type RasterRecipe,
} from './raster.ts';
export type { RasterMode, RasterPlan } from './raster-plan.ts';
export { type EmittedSheet, SHEET_DENSITY, SHEET_PREFIX } from './sheet.ts';
export type { EmittedClip } from './media.ts';
export { type PictureHeader, pictureSize } from './picture.ts';
export {
  CONVERTER_VERSION,
  type ConverterSwitches,
  converterVersion,
  EMBEDDED_FONTS_ON,
  heldBack,
  M9_HELD_BACK,
  M9_WRITES,
  PPTX_SHEETS,
} from './version.ts';
export * from './ir.ts';
export { addNote, type Log, SLIDE_NOTES } from './log.ts';
export {
  advanceOf,
  type BodyMeasure,
  ESTIMATED_ADVANCE,
  type FaceMetrics,
  type FaceSource,
  type FaceStyle,
  heightOf,
  metricsOfTables,
  type SfntTables,
  sfntMetrics,
} from './metrics.ts';
export {
  type Decision,
  decisionOf,
  drawnWithoutArt,
  missingKindOf,
  RESIDUAL_ROWS,
  type ResidualRow,
  rowOf,
} from './residual.ts';
export type { Package, PartSource, Rel } from './opc.ts';
export { RESCUE_DEPTH, RESCUE_NOTE, rescueDeck } from './rescue.ts';
export type { Theme } from './theme.ts';

export interface ParseOptions {
  /** Receives deck-level notes as they happen (they are also in `DeckScene.notes`). */
  log?: Log;
  /**
   * The pixel size of a picture part whose bytes are not in `src` (spilled to disk), e.g. from its first
   * bytes on disk. Asked at most once per part; sides outside 1..1,000,000 count as unknown. Without it a
   * spilled picture's size is unknown, and a background picture of unknown size is drawn as a stretched
   * image over the slide rather than as the slide background (design/27 §4 "Backgrounds"). `pictureSize`
   * (exported) reads both from a header, `alpha` included: only a background known to be opaque becomes
   * the slide background.
   */
  pictureSize?: (part: string) => PictureHeader | undefined;
  /**
   * Read only the slides whose place in the deck's order (`SlideRef.index`) is in [from, to): one batch of
   * the hub's pool task (design/27 §2). Deck facts (frame, sections, notes) are read whole either way.
   */
  range?: { from: number; to: number };
  /**
   * Whether a clip part (video, sound) is a video or a sound, from its bytes, when the caller can tell: the
   * hub sniffs each spilled clip (design/27 §4 "Media": pptxgenjs writes sounds under `a:videoFile`). Asked
   * at most once per part. Only 'audio' overrides the element (a sniff may call a sound it cannot tell a
   * video); 'video' decides only a clip whose element and timing do not. Undefined, or without it: the
   * element and the slide's timing decide.
   */
  mediaKind?: (part: string) => 'video' | 'audio' | undefined;
  /**
   * The font face of a family in a weight and slant, as the caller's fonts would draw it (M6 tables: a row is
   * as tall as its text, measured with the faces' advances; `metrics.ts` `sfntMetrics` reads a font file).
   * Asked at most once per family, weight and slant, and for at most `MAX_FACE_LOOKUPS` of them per call; a
   * family it has no face for is undefined, and its text is measured with estimated widths (noted).
   */
  fontFace?: FaceSource;
  /**
   * The fidelity harness's A/B only (`--budget-art`; never the hub): the slide budgets of M6 and M9 wave 1,
   * which send tables, SmartArt drawings, real 3-D and shapes without text past the object budget to
   * LibreOffice's art, instead of M9's native decorations, composites and atlases (`classify.ts`
   * `ClassifyOptions.budgetArt`). Plan §4 names it an emit option; it is read here because a slide is
   * classified as it is parsed.
   */
  budgetArt?: boolean;
  /**
   * M9: the stored fields the converter may write (`EmitOptions.m9Writes`, the same set). Read here too
   * because a slide's budgets are planned as it is parsed: without 'decor' no decoration is planned
   * (`budget.ts` `BudgetOptions.decorations`); without 'table' a table is counted as its M6 group and M6's
   * cell cap holds (`BudgetOptions.tables`).
   */
  m9Writes?: ReadonlySet<M9Field>;
  /**
   * Track K: whether chart frames are read and drawn by ordo (`chart.ts` `readChart`; default `CHART_ON`), when the
   * import writes 'chart' too. False: every chart stays residual (LibreOffice's art), as in 0.14.0. Tests inject it.
   */
  charts?: boolean;
  /**
   * 0.16.0 HD-2: whether a table with `vert`/`vert270` cells is kept as the table object (default `TABLE_VERT_ON`).
   * False: residual (LibreOffice's art), as 0.15.0. Tests inject it.
   */
  tableVert?: boolean;
  /**
   * 0.16.0 N1: whether an element's own `p:style` is read before the inherited (layout, master) `p:spPr` for its fill,
   * outline and effects (default `OWN_STYLE_FIRST_ON`). False: 0.15.0's order. Tests inject it.
   */
  ownStyleFirst?: boolean;
  /**
   * 0.16.0 N3: whether a placeholder's paragraph chain leaves out the presentation's defaultTextStyle (default
   * `PLACEHOLDER_NO_DEFAULT_TEXT_ON`). False: 0.15.0, placeholders read it after the master's style. Tests inject it.
   */
  placeholderNoDefaultText?: boolean;
  /**
   * 0.16.0 N2: whether a `useBgFill` shape over a gradient or picture background is filled with it, as a window onto
   * it (default `BG_FILL_WINDOW_ON`). False: 0.15.0, such a shape draws no fill. Tests inject it.
   */
  bgFillWindow?: boolean;
  /**
   * 0.16.0 N5: whether a run's U+F020-U+F0FF characters in a symbol face (its `a:sym`, else its Latin one) are
   * mapped to Unicode, and Symbol's double arrows too (default `SYMBOL_RUNS_ON`). False: 0.15.0, they stay as they
   * are. Tests inject it.
   */
  symbolRuns?: boolean;
  /**
   * 0.16.0 N6: whether a picture whose blip names no raster draws its `asvg:svgBlip` part (default `SVG_BLIP_ON`).
   * False: 0.15.0, such a picture is missing. Tests inject it.
   */
  svgBlip?: boolean;
  /** Whether an embedded object is drawn as its preview picture (default `OLE_PREVIEW_ON`). Off: LibreOffice's art. */
  olePreview?: boolean;
  /**
   * What the caller has converted this metafile part (EMF, WMF) into, a picture ordo draws (`metafile/index.ts`
   * `convertMetafile`): it is then a picture like any other, its size asked of `pictureSize`. Absent, or undefined for
   * a part: LibreOffice converts it. Ignored while `METAFILE_ON` is false, but for a test's `metafileOn`.
   */
  metafile?: (part: string) => MetafileKind | undefined;
  /** `METAFILE_ON`, injected by tests: false reads metafiles and legacy previews as before. */
  metafileOn?: boolean;
  /** Whether saturation may pass 100% between modifiers (default `SAT_OVER_ON`). False: LibreOffice's colours. */
  satOver?: boolean;
  /**
   * N7 (d): whether a line series without its own width takes its chart style's (default `CHART_LINE_STYLE_ON`).
   * False: 2.25 pt, as before. Tests inject it.
   */
  chartLineStyle?: boolean;
  /**
   * N7 check: whether a value axis's own major unit and crossing are read (default `CHART_AXIS_READ_ON`). False:
   * neither, as before. Tests inject it.
   */
  chartAxisRead?: boolean;
  /** Whether charts are read as PowerPoint draws them (default `CHART_PPT_ON`): more kinds, the style's look. */
  chartPpt?: boolean;
  /**
   * 0.16.0 HD-4: list up to this many slides (`MAX_LISTED` with `PPTX_SPLIT_ON`, the hub's split import); a caller then
   * reads them in windows of `MAX_SLIDES` (`range`). Absent: 0.15.0's `MAX_SLIDES`.
   */
  listMax?: number;
  /**
   * M9: whether pictures are drawn from sheets (`EmitOptions.sheets`, the same flag). Read here too: without
   * sheets no composite or atlas is planned (`BudgetOptions.sheets`).
   */
  sheets?: boolean;
  /**
   * M9: whether LibreOffice can draw what ordo does not (`EmitOptions.libreoffice`, the same flag; default
   * true). Read here too: with it, what the slide budgets' guard leaves out goes to LibreOffice's art, as at
   * M9 wave 1 (`budget:shapes` / `budget:pictures`); without it, it is left out and listed
   * (`BudgetOptions.libreoffice`). Parse and emit a deck with the same flag.
   */
  libreoffice?: boolean;
  /**
   * Q24.b (the first pre-render release): keep an eligible slide whole instead of cutting it (`budget.ts`
   * `BudgetOptions.whole`): no guard, no picture limit, within `WHOLE_OBJECTS_MAX` planned objects. Default
   * false: the converter plans as before. Parse and emit a deck with the same flag.
   */
  wholeSlides?: boolean;
  /**
   * Which backgrounds keep a slide out of `wholeSlides` (Q25.c.b, decided: 'motion', the default: only a video
   * counts; 'own': a picture background counts too). The converter cannot import the importers' constant
   * (`WHOLE_BACKGROUND_ANCHORS`), so every caller passes it.
   */
  wholeAnchors?: 'own' | 'motion';
  /** Q24.a's gate (`BudgetOptions.anchored`): the importers pass easy-plan's `PRERENDER_ANCHORED`. */
  wholeAnchored?: boolean;
  /**
   * Q53 (the pictures of many-point shapes, `raster-plan.ts`): 'plan' draws the custom-path shapes with more than
   * `RASTER_POINTS` points, or past a geometry limit, into pictures (`SlideScene.rasters`; each run is written as one
   * picture and its recipe is in `EmitResult.rasters`), on slides with no animation anchor; 'detect' only counts the
   * candidates and plans nothing; 'off' (the default) is the converter of before, byte for byte. Parse and emit a
   * deck with the same value. A caller that plans pictures must be able to make them: the hub decides once per import.
   */
  rasters?: RasterMode;
  /**
   * Measure only (the census sweep 64 / 128 / 256 / 512 of `tools/pptx-fidelity` `--raster-points`): the point count past which a
   * custom-path shape is a candidate with `rasters` 'plan' or 'detect'. The product never sets it: `RASTER_POINTS`.
   */
  rasterPoints?: number;
  /** Who draws the pictures (read with 'plan' only): the words of a shape go into a picture only for the 'page'. Default 'page'. */
  rasterMaker?: RasterMaker;
  /**
   * The fidelity harness's census only (never the hub, never stored): what the slide budgets planned for each
   * slide as it is read (`BudgetPlan`: whole or not and why, the planned objects and pictures, what the guard
   * left out), with its elements and background. Called once per slide, after its budgets; a throw is ignored.
   */
  onBudget?: (slide: SlideBudget) => void;
}

/** One slide's budgets as `ParseOptions.onBudget` reports them. */
export interface SlideBudget {
  /** `SlideRef.index`: the slide in the deck. */
  index: number;
  plan: BudgetPlan;
  elements: readonly Element[];
  background: Background;
}

/** Families, weights and slants `ParseOptions.fontFace` is asked for per call (a deck can name thousands). */
export const MAX_FACE_LOOKUPS = 256;
/** Scripts `FaceSource.script` is asked for per call (M9; ISO 15924 codes, at most a few dozen exist in decks). */
export const MAX_SCRIPT_LOOKUPS = 64;

/**
 * `ParseOptions.fontFace` asked once per family, weight and slant (case-insensitive), and once per script
 * when it answers `script` (M9), each answer checked. Exported for its tests.
 */
export function faceSources(get: FaceSource | undefined): FaceSource | undefined {
  if (!get) return undefined;
  const checked = (ask: () => FaceMetrics | undefined): FaceMetrics | undefined => {
    try {
      const got = ask();
      return got && typeof got.advance === 'function' ? got : undefined;
    } catch {
      return undefined; // a face the caller cannot read is missing
    }
  };
  const known = new Map<string, FaceMetrics | undefined>();
  const out: FaceSource = (family, bold, italic) => {
    const key = `${family.trim().toLowerCase()}|${bold ? 1 : 0}|${italic ? 1 : 0}`;
    if (known.has(key)) return known.get(key);
    if (known.size >= MAX_FACE_LOOKUPS) return undefined;
    const v = checked(() => get(family, bold, italic));
    known.set(key, v);
    return v;
  };
  const script = get.script;
  if (typeof script === 'function') {
    const scripts = new Map<string, FaceMetrics | undefined>();
    out.script = (code) => {
      if (scripts.has(code)) return scripts.get(code);
      if (scripts.size >= MAX_SCRIPT_LOOKUPS) return undefined;
      const v = checked(() => script.call(get, code));
      scripts.set(code, v);
      return v;
    };
  }
  return out;
}

/** `ParseOptions.mediaKind` asked once per part, its answer checked. */
function mediaKinds(get: ParseOptions['mediaKind']): ParseOptions['mediaKind'] {
  if (!get) return undefined;
  const known = new Map<string, 'video' | 'audio' | undefined>();
  return (part) => {
    if (known.has(part)) return known.get(part);
    let v: 'video' | 'audio' | undefined;
    try {
      const got = get(part);
      v = got === 'video' || got === 'audio' ? got : undefined;
    } catch {
      v = undefined; // a kind the caller cannot tell is unknown
    }
    known.set(part, v);
    return v;
  };
}

/** Picture sides a caller's size may have (`picture.ts` reads headers to the same bound). */
const MAX_PICTURE_SIDE = 1_000_000;

/** `ParseOptions.pictureSize` asked once per part, its answer checked. */
function pictureSizes(
  get: ParseOptions['pictureSize'],
): ((part: string) => PictureHeader | undefined) | undefined {
  if (!get) return undefined;
  const known = new Map<string, PictureHeader | undefined>();
  return (part) => {
    if (known.has(part)) return known.get(part);
    let v: PictureHeader | undefined;
    try {
      const got = get(part);
      const ok = (n: unknown): n is number =>
        typeof n === 'number' && Number.isFinite(n) && n >= 1 && n <= MAX_PICTURE_SIDE;
      if (got && ok(got.w) && ok(got.h)) {
        v = { w: got.w, h: got.h, ...(typeof got.alpha === 'boolean' ? { alpha: got.alpha } : {}) };
        // M6: a stated resolution sizes tiles (`bake.ts`).
        const dpi = got.dpi;
        const okDpi = (n: unknown): n is number =>
          typeof n === 'number' && Number.isFinite(n) && n >= MIN_DPI && n <= MAX_DPI;
        if (dpi && okDpi(dpi.x) && okDpi(dpi.y)) v.dpi = { x: dpi.x, y: dpi.y };
      }
    } catch {
      v = undefined; // a size the caller cannot read is unknown
    }
    known.set(part, v);
    return v;
  };
}

/**
 * Read a deck into the scene IR. Never throws for one bad slide: that slide gets `error` (it is
 * quarantined as class 'picture'). Throws only when the deck has no readable presentation part.
 */
export function parseDeck(src: PartSource, opts: ParseOptions = {}): DeckScene {
  const r = openScene(src, opts);
  const slides = r.refs.map(r.readSlide);
  return { frame: r.frame, slides, sections: r.deck.sections, notes: r.notes };
}

/** A deck opened for reading: its facts, the slides to read, and a reader for one slide. */
interface SceneReader {
  deck: DeckInfo;
  frame: Frame;
  /** The slides of the range (all of them without one), in order. */
  refs: SlideRef[];
  readSlide: (ref: SlideRef) => SlideScene;
  /** Deck-level notes so far (the list grows as slides are read). */
  notes: string[];
}

/** `made`: the package and slides to read in place of the deck's own (`convertLayouts`). */
function openScene(
  src: PartSource,
  opts: ParseOptions,
  made?: (pkg: Package, deck: DeckInfo) => { pkg: Package; refs: SlideRef[] },
): SceneReader {
  const deckNotes = noteList();
  const log: Log = (msg) => {
    deckNotes.log(msg);
    opts.log?.(msg);
  };
  let pkg = openPackage(src, log);
  const deck = readDeck(pkg, opts.listMax !== undefined ? { listMax: opts.listMax } : {});
  const frame = frameOf(deck.size.cx, deck.size.cy);
  const pictureSize = pictureSizes(opts.pictureSize);
  const mediaKind = mediaKinds(opts.mediaKind);
  const fontFace = faceSources(opts.fontFace);
  const range = opts.range;
  const rasterMode: RasterMode = opts.rasters ?? 'off';
  let refs = range ? deck.slides.filter((r) => r.index >= range.from && r.index < range.to) : deck.slides;
  if (made) ({ pkg, refs } = made(pkg, { ...deck, slides: refs }));
  const readSlide = (ref: SlideRef): SlideScene => {
    const t0 = performance.now();
    const { notes, log: slideLog } = noteList();
    const base = {
      index: ref.index,
      ...(ref.shown !== undefined ? { shown: ref.shown } : {}),
      hidden: ref.hidden,
      part: ref.part,
    };
    try {
      const ctx = slideContext(pkg, deck, frame, ref, slideLog, {
        ...(pictureSize ? { pictureSize } : {}),
        ...(mediaKind ? { mediaKind } : {}),
        ...(fontFace ? { fontFace } : {}),
        ...(rasterMode === 'off' ? {} : { rasters: rasterMode }),
        ...(rasterMode === 'off' || opts.rasterPoints === undefined
          ? {}
          : { rasterPoints: opts.rasterPoints }),
        ...((opts.m9Writes ?? ALL_M9_FIELDS).has('warp') ? { warps: true } : {}),
        ...((opts.m9Writes ?? ALL_M9_FIELDS).has('picReflection') ? { picReflection: true } : {}),
        ...((opts.m9Writes ?? ALL_M9_FIELDS).has('picInnerShadow') ? { picInnerShadow: true } : {}),
        ...((opts.m9Writes ?? ALL_M9_FIELDS).has('picShadow') ? { picShadow: true } : {}),
        ...((opts.m9Writes ?? ALL_M9_FIELDS).has('picSoftEdge') ? { picSoftEdge: true } : {}),
        ...((opts.charts ?? CHART_ON) && (opts.m9Writes ?? ALL_M9_FIELDS).has('chart')
          ? { charts: true }
          : {}),
        ...((opts.tableVert ?? TABLE_VERT_ON) ? { tableVert: true } : {}),
        ownStyleFirst: opts.ownStyleFirst ?? OWN_STYLE_FIRST_ON,
        placeholderNoDefaultText: opts.placeholderNoDefaultText ?? PLACEHOLDER_NO_DEFAULT_TEXT_ON,
        bgFillWindow: opts.bgFillWindow ?? BG_FILL_WINDOW_ON,
        symbolRuns: opts.symbolRuns ?? SYMBOL_RUNS_ON,
        svgBlip: opts.svgBlip ?? SVG_BLIP_ON,
        olePreview: opts.olePreview ?? OLE_PREVIEW_ON,
        ...((opts.metafileOn ?? METAFILE_ON) ? { metafile: opts.metafile ?? (() => undefined) } : {}),
        satOver: opts.satOver ?? SAT_OVER_ON,
        ...((opts.chartLineStyle ?? CHART_LINE_STYLE_ON) ? { chartLineStyle: true } : {}),
        ...((opts.chartAxisRead ?? CHART_AXIS_READ_ON) ? { chartAxisRead: true } : {}),
        ...((opts.chartPpt ?? CHART_PPT_ON) ? { chartPpt: true } : {}),
      });
      // Clip timing is read before the shape tree, which attaches it to each poster (`media.ts`).
      ctx.timing = readSlideTiming(ctx.slide);
      if (ctx.timing.build.length) ctx.moved = movedShapes(ctx.timing.build);
      const used = { points: 0 };
      const elements = walkSlide(ctx, used);
      const background = readBackground(ctx);
      // Q53: the pictures of many-point shapes, planned before the budgets (the guard culls by cost, and a picture
      // holds what it would cull), only on a slide with no animation anchor (Q53.d: the same IR test as the
      // whole-slide route; a video background counts, a picture background does not: Q25.c.b).
      const rasterPlan =
        rasterMode === 'off'
          ? undefined
          : planRasters(elements, background, frame, {
              mode: rasterMode,
              maker: opts.rasterMaker ?? 'page',
              anchored:
                wholeAnchorKinds(elements, background, {
                  ...(opts.wholeAnchors ? { anchors: opts.wholeAnchors } : {}),
                  ...(opts.wholeAnchored !== undefined ? { anchored: opts.wholeAnchored } : {}),
                }).length > 0,
              pointsUsed: used.points,
            });
      if (rasterPlan && rasterMode === 'plan') {
        applyUnclaimedForms(elements, rasterPlan);
        // A shape that stays a shape says what the walk would have said about it.
        for (const e of elements)
          if (e.kind === 'shape' && e.rasterOf?.notes && e.raster === undefined)
            for (const n of e.rasterOf.notes) slideLog(n);
      }
      const classified = classifySlide(ctx, elements, background, {
        budgetArt: opts.budgetArt === true,
        ...(opts.onBudget
          ? { onBudget: (plan, els) => opts.onBudget!({ index: ref.index, plan, elements: els, background }) }
          : {}),
        budget: {
          decorations: (opts.m9Writes ?? ALL_M9_FIELDS).has('decor'),
          sheets: opts.sheets !== false,
          libreoffice: opts.libreoffice !== false,
          tables: (opts.m9Writes ?? ALL_M9_FIELDS).has('table'),
          ...(opts.wholeSlides === true ? { whole: true } : {}),
          ...(opts.wholeAnchors ? { anchors: opts.wholeAnchors } : {}),
          ...(opts.wholeAnchored !== undefined ? { anchored: opts.wholeAnchored } : {}),
        },
      });
      // W9 and W10 (design/29 section 3): a design past the reader's bounds and the shapes the walk cut are listed on the slide.
      const cut = [...(ctx.unread ?? []).map((u) => missingEntry('decoration', u.kind)), ...(ctx.cut ?? [])];
      const classification: typeof classified = cut.length
        ? {
            ...classified,
            class: classified.class === 'native' ? 'hybrid' : classified.class,
            reasons: [
              ...classified.reasons,
              ...(ctx.unread?.length ? ['detail:design'] : []),
              ...(ctx.cut?.size ? ['cut:shapes'] : []),
            ],
            missing: [...new Set([...(classified.missing ?? []), ...cut])],
          }
        : classified;
      return {
        ...base,
        layoutPart: ctx.layoutPart,
        masterPart: ctx.masterPart,
        background,
        elements,
        classification,
        notes,
        ms: performance.now() - t0,
        ...(rasterPlan?.candidates ? { rasters: rasterPlan } : {}),
        ...readSlideSounds(ctx, ctx.timing),
        ...(ctx.timing.build.length ? { build: ctx.timing.build } : {}),
      };
    } catch (e) {
      const error = clean(e instanceof Error ? e.message : String(e));
      return {
        ...base,
        background: { fill: { kind: 'none' }, from: 'none' },
        elements: [],
        // A part past the reader's bounds adds the reason `detail` (W9): the slide is too detailed to read, not malformed.
        classification: {
          tier: 'fallback',
          class: 'picture',
          reasons: e instanceof XmlBoundError ? ['unreadable', 'detail'] : ['unreadable'],
        },
        notes: [...notes, `slide could not be read: ${error}`],
        error,
        ms: performance.now() - t0,
      };
    }
  };
  return { deck, frame, refs, readSlide, notes: deckNotes.notes };
}

/** Turn a scene into ordo slides (see `EmitOptions`). Pure: the same scene and options give the same slides. */
export function emitSlides(scene: DeckScene, opts: EmitOptions = {}): EmitResult {
  return emitDeck(scene, opts);
}

export interface ConvertOptions extends ParseOptions, EmitOptions {}

/** `convertDeck`'s answer: the emitted slides of the range, with the deck facts a batch caller needs. */
export interface ConvertResult extends EmitResult {
  frame: Frame;
  /** Sections over the whole deck, by `SlideRef.index`. */
  sections: SectionInfo[];
  /** Every slide the deck lists, in order (all batches): part, hidden flag and shown index. */
  listed: SlideRef[];
}

/**
 * Parse and emit in one call, the entry point of the hub's `pptx-scene` pool task (design/27 §2, M3). With
 * `range`, only that batch of slides is converted; media ids (`pptxmedia:<n>`) and default object ids are
 * numbered per call, so a batch caller maps them through `EmitResult.media` or passes `mediaId`/`newId`.
 * Each slide is emitted as soon as it is read, so one slide's IR is alive at a time (design/27 §12: a batch
 * of 150 slides within the pool's heap); the result is what `emitSlides(parseDeck(src, opts), opts)` gives.
 */
export function convertDeck(src: PartSource, opts: ConvertOptions = {}): ConvertResult {
  return convertRefs(openScene(src, opts), opts);
}

/** The slides `r.refs` read and emitted one by one; `until` stops before a slide (`convertLayouts`' time). */
function convertRefs(r: SceneReader, opts: ConvertOptions, until?: () => boolean): ConvertResult {
  // Ids numbered across the slides of the call, as `emitDeck` numbers them over a whole scene.
  let n = 0;
  const newId = opts.newId ?? (() => `pptx-${++n}`);
  const media = new Map<string, string>();
  const mediaId = (part: string) => {
    let id = media.get(part);
    if (id === undefined) {
      id = opts.mediaId ? opts.mediaId(part) : `${MEDIA_PREFIX}${media.size + 1}`;
      media.set(part, id);
    }
    return id;
  };
  // Clip placeholders numbered across the call too (one per part and trim).
  const clips = new Map<string, string>();
  const clipId = (key: string) => {
    let id = clips.get(key);
    if (id === undefined) {
      id = opts.clipId ? opts.clipId(key) : `${CLIP_PREFIX}${clips.size + 1}`;
      clips.set(key, id);
    }
    return id;
  };
  // Baked pictures numbered across the call too (one per part and recipe, M6).
  const bakes = new Map<string, { id: string; part: string; bake: PictureBake }>();
  const bakeId = (part: string, bake: PictureBake) => {
    const key = bakeKey(part, bake);
    let b = bakes.get(key);
    if (!b) {
      b = { id: opts.bakeId ? opts.bakeId(part, bake) : `${BAKE_PREFIX}${bakes.size + 1}`, part, bake };
      bakes.set(key, b);
    }
    return b.id;
  };
  // Geometry files numbered across the call too (one per distinct file, M6 round 2).
  const geomIds = new Map<string, string>();
  const geomId = (json: string) => {
    let id = geomIds.get(json);
    if (id === undefined) {
      id = opts.geomId ? opts.geomId(json) : `${GEOM_PREFIX}${geomIds.size + 1}`;
      geomIds.set(json, id);
    }
    return id;
  };
  // M9 (`decor-conv`): decoration files and sheets numbered across the call too (one per distinct one).
  const decorIds = new Map<string, string>();
  const decorId = (json: string) => {
    let id = decorIds.get(json);
    if (id === undefined) {
      id = opts.decorId ? opts.decorId(json) : `${DECOR_PREFIX}${decorIds.size + 1}`;
      decorIds.set(json, id);
    }
    return id;
  };
  const sheetIds = new Map<string, string>();
  const sheetId = (bake: SheetBake) => {
    const key = sheetKey(bake);
    let id = sheetIds.get(key);
    if (id === undefined) {
      id = opts.sheetId ? opts.sheetId(bake) : `${SHEET_PREFIX}${sheetIds.size + 1}`;
      sheetIds.set(key, id);
    }
    return id;
  };
  // Q53: the recipes of the call, one registry for all its slides (its budget is per call).
  const rasterReg = opts.rasters === 'plan' ? rasterRegistry() : undefined;
  const geoms = new Map<string, EmitResult['geoms'][number]>();
  const decors = new Map<string, EmitResult['decors'][number]>();
  const sheets = new Map<string, EmitResult['sheets'][number]>();
  const slides: EmittedSlide[] = [];
  for (const ref of r.refs) {
    if (until?.()) break;
    const scene: DeckScene = { frame: r.frame, slides: [r.readSlide(ref)], sections: [], notes: [] };
    const one = emitDeck(scene, {
      ...opts,
      newId,
      mediaId,
      clipId,
      bakeId,
      geomId,
      decorId,
      sheetId,
      ...(rasterReg ? { rasterRegistry: rasterReg } : {}),
    });
    slides.push(one.slides[0]!);
    for (const g of one.geoms) if (!geoms.has(g.id)) geoms.set(g.id, g);
    for (const d of one.decors) if (!decors.has(d.id)) decors.set(d.id, d);
    for (const b of one.sheets) if (!sheets.has(b.id)) sheets.set(b.id, b);
  }
  return {
    slides,
    media: [
      ...[...media].map(([part, id]) => ({ id, part })),
      ...[...bakes.values()].map((b) => ({ id: b.id, part: b.part, bake: b.bake })),
    ],
    slideRect: slideRect(r.frame),
    notes: [...r.notes],
    geoms: [...geoms.values()],
    decors: [...decors.values()],
    sheets: [...sheets.values()],
    ...(rasterReg ? { rasters: rasterReg.list() } : {}),
    frame: r.frame,
    sections: r.deck.sections,
    listed: r.deck.slides,
  };
}

export interface LayoutOptions extends ConvertOptions {
  /** The slides (`SlideRef.index`) that show their number: the layouts of their masters keep a number box. */
  numbered?: Iterable<number>;
  /** Time after which no further layout is read (ms, default 10,000): the ones read are kept. */
  maxMs?: number;
}

/** The layouts and themes of a deck (`convertLayouts`), its placeholder ids numbered apart from the slides'. */
export interface FileLayouts extends Pick<EmitResult, 'media' | 'geoms' | 'decors'> {
  themes: FileTheme[];
  /** Each master's in the file's order; a layout that could not be read or repeats another is left out. */
  layouts: FileLayout[];
  /** The theme of each slide of the range: [`SlideRef.index`, its place in `themes`]. */
  slides: [number, number][];
}

/**
 * The layouts of every master a slide of `range` uses, as slides with empty boxes, and the masters' themes (`layouts.ts`,
 * design/31 §4.7). Read apart from the slides, after them: it changes nothing `convertDeck` gives. Throws only when the
 * deck cannot be opened.
 */
export function convertLayouts(src: PartSource, opts: LayoutOptions = {}): FileLayouts {
  const {
    range,
    numbered,
    maxMs = 10_000,
    rasters: _r,
    wholeSlides: _w,
    wholeAnchored: _wa,
    onBudget: _b,
    mediaKind: _m,
    ...rest
  } = opts;
  // Nothing draws a layout but ordo: no art is planned for LibreOffice, no picture for the hub's browser.
  const own: ConvertOptions = { ...rest, ...(range ? { range } : {}), libreoffice: false, sheets: false };
  const t0 = performance.now();
  let plan: LayoutPlans | undefined;
  let file: Package | undefined;
  const numbers = new Set<string>();
  const reader = openScene(src, own, (pkg, deck) => {
    file = pkg;
    plan = planLayouts(pkg, deck.slides);
    const of = new Map(plan.slides);
    for (const i of numbered ?? []) {
      const at = of.get(i);
      if (at !== undefined) numbers.add(plan.masters[at]!);
    }
    return { pkg: withMadeUp(pkg, plan.plans, numbers), refs: plan.plans.map((p) => p.ref) };
  });
  const { masters, plans, slides } = plan!;
  const out = convertRefs(reader, own, () => performance.now() - t0 > maxMs);
  const xml = (part: string | undefined) => {
    try {
      return part === undefined ? undefined : file!.xml(part);
    } catch {
      return undefined; // its names are the fallbacks
    }
  };
  const groups = masters.map((master, at) => {
    const seen = new Map<string, { used: number }>();
    const layouts: { name: string; used: number; slide: Slide }[] = [];
    out.slides.forEach((s, i) => {
      const p = plans[i]!;
      if (p.master !== master || s.classification.class === 'picture') return;
      const root = xml(p.layout);
      if (!root) return;
      const { kinds } = madeUpSlide(root, numbers.has(master));
      // More art than a slide holds: without its boxes there is nothing to fill in.
      if (s.missing?.includes('element') && lostBoxes(s.slide, kinds)) return;
      const slide = finishLayout(s.slide, kinds);
      const key = layoutKey(slide);
      const had = seen.get(key);
      if (had) {
        had.used += p.used;
        return;
      }
      const l = { name: layoutName(root, layouts.length + 1), used: p.used, slide };
      seen.set(key, l);
      layouts.push(l);
    });
    const theme = fileTheme(
      xml(master),
      xml(file!.relOfType(master, 'theme')?.target),
      layouts.map((l) => l.slide),
      at + 1,
    );
    return { theme, layouts, key: JSON.stringify([theme, [...seen.keys()]]) };
  });
  // A master copied into the file twice is one theme.
  const themes: FileTheme[] = [];
  const layouts: FileLayout[] = [];
  const first = new Map<string, number>();
  const placed = groups.map((g) => {
    let at = first.get(g.key);
    if (at === undefined) {
      at = themes.push(g.theme) - 1;
      first.set(g.key, at);
      for (const l of g.layouts)
        layouts.push({ ...l, theme: at, slide: paintPlaces(l.slide, g.theme.look.body) });
    }
    return at;
  });
  return {
    themes,
    layouts,
    slides: slides.map(([i, m]) => [i, placed[m]!]),
    media: out.media,
    geoms: out.geoms,
    decors: out.decors,
  };
}
