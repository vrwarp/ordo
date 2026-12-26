/**
 * What every per-slide reader receives: the package, the deck, the slide's parsed parts, its theme and its
 * colour context. Shared by all work items; change it only by adding fields.
 */
import type { MetafileKind } from './metafile/index.ts';
import { CHART_SLIDE_COST } from '@ordo/domain/chartCost.ts';
import {
  BG_FILL_WINDOW_ON,
  OWN_STYLE_FIRST_ON,
  PLACEHOLDER_NO_DEFAULT_TEXT_ON,
  OLE_PREVIEW_ON,
  SVG_BLIP_ON,
  SYMBOL_RUNS_ON,
} from '@ordo/domain/pptxWeb016.ts';
import { isWordArtPreset } from '@ordo/domain/wordart.ts';
import { type ColorCtx, colorContext } from './color.ts';
import { type DeckInfo, type SlideParts, type SlideRef, slideParts } from './deck.ts';
import type { Frame } from './ir.ts';
import type { Log } from './log.ts';
import type { FaceSource } from './metrics.ts';
import type { Package } from './opc.ts';
import { readTheme, type Theme } from './theme.ts';
import type { SlideTiming } from './timing.ts';
import { child, type XNode } from './xml.ts';

export interface SlideCtx {
  pkg: Package;
  deck: DeckInfo;
  frame: Frame;
  ref: SlideRef;
  /** The slide part and its root (`p:sld`). */
  part: string;
  slide: XNode;
  layoutPart?: string;
  /** `p:sldLayout`. */
  layout?: XNode;
  masterPart?: string;
  /** `p:sldMaster`. */
  master?: XNode;
  theme: Theme;
  /** The theme part, for the relationships of its picture fills (added by work item C). */
  themePart?: string;
  /**
   * Master clrMap with the layout's and then the slide's clrMapOvr: used for the slide's own, inherited and
   * background colours.
   */
  color: ColorCtx;
  /** This slide's notes (approximations, skipped content). */
  log: Log;
  /**
   * The pixel size of a picture part whose bytes are not in the package (spilled to disk), when the caller
   * can tell (`ParseOptions.pictureSize`). Undefined: unknown.
   */
  pictureSize?: (part: string) => { w: number; h: number } | undefined;
  /**
   * Whether a clip part is a video or a sound, from its bytes, when the caller can tell
   * (`ParseOptions.mediaKind`; M5 hub scope; `readMediaRef` has the rule). Undefined: the element and the
   * timing decide.
   */
  mediaKind?: (part: string) => 'video' | 'audio' | undefined;
  /** The parts of its design past the reader's bounds, read without (`SlideParts.unread`). */
  unread?: SlideParts['unread'];
  /**
   * What the reading of this slide cut and nothing draws, as `Slide.pptx.missing` entries (`element:shapes`: the walk stopped at
   * `MAX_SHAPES_PER_SLIDE`); `readSlide` lists them in the slide's classification (W10, design/29).
   */
  cut?: Set<string>;
  /** The slide's `p:timing` and transition sound (`timing.ts`), read before its shape tree. */
  timing?: SlideTiming;
  /** Ids of the shapes and groups its effects are on; absent: none. */
  moved?: ReadonlySet<number>;
  /**
   * The font faces text is measured with when the caller has them (`ParseOptions.fontFace`, M6 tables: a
   * row grows to its text). Undefined: widths are estimated.
   */
  fontFace?: FaceSource;
  /**
   * Q53 (`ParseOptions.rasters`): 'plan' marks the custom-path shapes the planner may draw into pictures and keeps
   * them out of the walk's counters; 'detect' only marks them. Undefined: the walk is today's.
   */
  rasters?: 'plan' | 'detect';
  /** The census sweep (`ParseOptions.rasterPoints`): the point count past which a custom-path shape is a candidate. */
  rasterPoints?: number;
  /**
   * B3 WordArt: whether the import writes a text's warp (`ParseOptions.m9Writes` has 'warp', which `WORDART_ON`
   * decides through `version.ts` `heldBack`). Then a known preset is native (`TextObject.warp`, drawn bent); else
   * a warped body is residual as before (LibreOffice's art, or plain text). Undefined: residual.
   */
  warps?: boolean;
  /**
   * B5 Part B: whether the import writes a picture's reflection and inner shadow (`ParseOptions.m9Writes` has
   * 'picReflection' / 'picInnerShadow', which `PICTURE_FX_ON` decides through `version.ts` `heldBack`). Then the walk
   * reads them onto the picture and the classifier no longer rates them approx; else both stay approx, not drawn.
   */
  picReflection?: boolean;
  picInnerShadow?: boolean;
  /**
   * C3 X1: whether the import writes a picture's outer shadow and soft edge (`ParseOptions.m9Writes` has 'picShadow'
   * / 'picSoftEdge', which `PICTURE_SHADOW_ON` decides through `version.ts` `heldBack`). Then the walk reads them onto
   * the picture (a plain offset shadow only) and the classifier no longer rates a written soft edge approx.
   */
  picShadow?: boolean;
  picSoftEdge?: boolean;
  /**
   * Track K: whether the walk reads a chart frame (`chart.ts` `readChart`): charts are on (`ParseOptions.charts`,
   * default `CHART_ON`) and the import writes 'chart'. Undefined: every chart stays residual, as in 0.14.0.
   */
  charts?: boolean;
  /**
   * Track K: what the slide's charts read natively may still cost to draw in one turn (`CHART_SLIDE_COST`, spent in
   * z-order by `readChart`); one past it stays residual (LibreOffice's picture). Shared by every copy of the context.
   */
  chartBudget?: { left: number };
  /** 0.16.0 HD-2: tables with `vert`/`vert270` cells are the table object (`ParseOptions.tableVert`). */
  tableVert?: boolean;
  /**
   * 0.16.0 N1: an element's own `p:style` is read before the inherited `p:spPr` for its fill, outline and effects
   * (`ParseOptions.ownStyleFirst`; `slideContext` sets it, undefined reads as `OWN_STYLE_FIRST_ON`).
   */
  ownStyleFirst?: boolean;
  /**
   * 0.16.0 N3: a placeholder's paragraph chain leaves out the presentation's defaultTextStyle
   * (`ParseOptions.placeholderNoDefaultText`; `slideContext` sets it, undefined reads as
   * `PLACEHOLDER_NO_DEFAULT_TEXT_ON`).
   */
  placeholderNoDefaultText?: boolean;
  /**
   * 0.16.0 N2: a `useBgFill` shape over a gradient or picture background is filled with it as a window onto it
   * (`ParseOptions.bgFillWindow`; `slideContext` sets it, undefined reads as `BG_FILL_WINDOW_ON`).
   */
  bgFillWindow?: boolean;
  /**
   * 0.16.0 N5: a run's U+F020-U+F0FF characters in a symbol face are mapped to Unicode (`ParseOptions.symbolRuns`;
   * `slideContext` sets it, undefined reads as `SYMBOL_RUNS_ON`).
   */
  symbolRuns?: boolean;
  /**
   * 0.16.0 N6: a blip without a raster draws its `asvg:svgBlip` part (`ParseOptions.svgBlip`; `slideContext` sets
   * it, undefined reads as `SVG_BLIP_ON`).
   */
  svgBlip?: boolean;
  /** An embedded object is drawn as its preview picture (`ParseOptions.olePreview`; `slideContext` sets `OLE_PREVIEW_ON`). */
  olePreview?: boolean;
  /**
   * What a metafile part became when ordo draws it (`ParseOptions.metafile`): the caller has converted it into a picture
   * (`metafile/`). Undefined: none is, and a preview only the legacy drawing names is not read (`METAFILE_ON` off).
   */
  metafile?: (part: string) => MetafileKind | undefined;
  /** Saturation may pass 100% between modifiers (`ColorCtx.satOver`; `slideContext` sets `SAT_OVER_ON`). */
  satOver?: boolean;
  /** N7 (d): a line series without its own width takes its chart style's (`ParseOptions.chartLineStyle`). */
  chartLineStyle?: boolean;
  /** N7 check: a value axis's own major unit and crossing are read (`ParseOptions.chartAxisRead`). */
  chartAxisRead?: boolean;
  /** Charts read as PowerPoint draws them: every flat kind, the style's defaults (`ParseOptions.chartPpt`). */
  chartPpt?: boolean;
}

/**
 * Whether a warped body of `preset` is drawn natively (B3 WordArt): the import writes warps (`SlideCtx.warps`)
 * and the preset is one of the 40 (`isWordArtPreset`). Otherwise it is residual, as before: LibreOffice's art, or
 * plain text without LibreOffice. The walk and the classifier ask the same question.
 */
export function nativeWarp(ctx: Pick<SlideCtx, 'warps'>, preset: string | undefined): boolean {
  return ctx.warps === true && isWordArtPreset(preset);
}

/** Where an element comes from in the inheritance chain. */
export type Source = 'slide' | 'layout' | 'master';

/** The part that holds a source's XML, for resolving its relationships (`r:embed`, `r:link`). */
export function partOf(ctx: SlideCtx, from: Source): string | undefined {
  return from === 'slide' ? ctx.part : from === 'layout' ? ctx.layoutPart : ctx.masterPart;
}

/** The root of a source's part. */
export function rootOf(ctx: SlideCtx, from: Source): XNode | undefined {
  return from === 'slide' ? ctx.slide : from === 'layout' ? ctx.layout : ctx.master;
}

/** Read a slide's parts and build its context. Throws when the slide part itself cannot be read. */
export function slideContext(
  pkg: Package,
  deck: DeckInfo,
  frame: Frame,
  ref: SlideRef,
  log: Log,
  extra: Pick<
    SlideCtx,
    | 'pictureSize'
    | 'mediaKind'
    | 'fontFace'
    | 'rasters'
    | 'rasterPoints'
    | 'warps'
    | 'picReflection'
    | 'picInnerShadow'
    | 'picShadow'
    | 'picSoftEdge'
    | 'tableVert'
    | 'chartLineStyle'
    | 'chartAxisRead'
    | 'chartPpt'
    | 'charts'
    | 'ownStyleFirst'
    | 'placeholderNoDefaultText'
    | 'bgFillWindow'
    | 'symbolRuns'
    | 'svgBlip'
    | 'olePreview'
    | 'metafile'
    | 'satOver'
  > = {},
): SlideCtx {
  const parts = slideParts(pkg, ref.part);
  const theme = readTheme(parts.theme);
  // W9 (design/29 section 3): a design part past the reader's bounds is not an error of the slides that use it, it is said on each.
  for (const u of parts.unread ?? [])
    log(
      `its ${u.kind} has too much drawing detail to read: the slide is read without the ${u.kind}'s artwork`,
    );
  return {
    ...(parts.unread?.length ? { unread: parts.unread } : {}),
    pkg,
    deck,
    frame,
    ref,
    part: ref.part,
    slide: parts.slide,
    layoutPart: parts.layoutPart,
    layout: parts.layout,
    masterPart: parts.masterPart,
    master: parts.master,
    theme,
    themePart: parts.themePart,
    color: colorContext(
      theme,
      child(parts.master, 'p:clrMap'),
      child(parts.slide, 'p:clrMapOvr'),
      child(parts.layout, 'p:clrMapOvr'),
      extra.satOver,
    ),
    log,
    ...(extra.pictureSize ? { pictureSize: extra.pictureSize } : {}),
    ...(extra.mediaKind ? { mediaKind: extra.mediaKind } : {}),
    ...(extra.fontFace ? { fontFace: extra.fontFace } : {}),
    ...(extra.rasters ? { rasters: extra.rasters } : {}),
    ...(extra.rasters && extra.rasterPoints !== undefined ? { rasterPoints: extra.rasterPoints } : {}),
    ...(extra.warps ? { warps: true } : {}),
    ...(extra.picReflection ? { picReflection: true } : {}),
    ...(extra.picInnerShadow ? { picInnerShadow: true } : {}),
    ...(extra.picShadow ? { picShadow: true } : {}),
    ...(extra.picSoftEdge ? { picSoftEdge: true } : {}),
    ...(extra.charts ? { charts: true, chartBudget: { left: CHART_SLIDE_COST } } : {}),
    ...(extra.tableVert ? { tableVert: true } : {}),
    ownStyleFirst: extra.ownStyleFirst ?? OWN_STYLE_FIRST_ON,
    placeholderNoDefaultText: extra.placeholderNoDefaultText ?? PLACEHOLDER_NO_DEFAULT_TEXT_ON,
    bgFillWindow: extra.bgFillWindow ?? BG_FILL_WINDOW_ON,
    symbolRuns: extra.symbolRuns ?? SYMBOL_RUNS_ON,
    svgBlip: extra.svgBlip ?? SVG_BLIP_ON,
    olePreview: extra.olePreview ?? OLE_PREVIEW_ON,
    ...(extra.metafile ? { metafile: extra.metafile } : {}),
    ...(extra.chartLineStyle ? { chartLineStyle: true } : {}),
    ...(extra.chartAxisRead ? { chartAxisRead: true } : {}),
    ...(extra.chartPpt ? { chartPpt: true } : {}),
  };
}
