/**
 * What this converter is (design/27 §15 M9, the regroup's import core): its version and the stored M9 fields
 * it writes. One definition, read by every place that parses a deck (the hub's pool task, the client parse
 * in the operator and the Pages demo, the fidelity harness), so a scene parsed in a browser and the hub that
 * stores it can only agree or tell that they do not.
 */
import { CHART_ON } from '@ordo/domain/charts.ts';
import { CHART_PPT_ON } from '@ordo/domain/chartPpt.ts';
import { CHART_AXIS_READ_ON, CHART_LINE_STYLE_ON } from '@ordo/domain/fx016.ts';
import { PPT_TEXT_ON, GAP_OF_LINE_ON } from '@ordo/domain/officeAscent.ts';
import { PICTURE_FX_ON } from '@ordo/domain/pictureFx.ts';
import { PICTURE_SHADOW_ON } from '@ordo/domain/pictureShadow.ts';
import { SONG_TOOLS_ON } from '@ordo/domain/songtools.ts';
import {
  BG_FILL_WINDOW_ON,
  OWN_STYLE_FIRST_ON,
  PLACEHOLDER_NO_DEFAULT_TEXT_ON,
  STORED_FIT_HOLD_ON,
  METAFILE_ON,
  OLE_PREVIEW_ON,
  SVG_BLIP_ON,
  SYMBOL_RUNS_ON,
} from '@ordo/domain/pptxWeb016.ts';
import { TABLE_VERT_ON } from '@ordo/domain/tableVert.ts';
import { WORDART_ON } from '@ordo/domain/wordart.ts';
import { ALL_M9_FIELDS, type M9Field } from './emit-ctx.ts';

/**
 * The converter switches that change what an import stores (B3 WordArt, B4 song tools, B5 picture effects, C3 X1
 * picture outer shadow and soft edge). Each is required: a caller names every switch it means.
 */
export type ConverterSwitches = {
  wordart: boolean;
  songTools: boolean;
  pictureFx: boolean;
  pictureShadow: boolean;
  /** Track K (0.15.0): chart frames read into `ShapeObject.chart` (`chart.ts` `readChart`). */
  charts: boolean;
  /**
   * 0.16.0 HD-2: tables with `vert`/`vert270` cells kept as the table object (`TABLE_VERT_ON`). Optional so the
   * callers of 0.15.0 keep their numbers; absent = off.
   */
  tableVert?: boolean;
  /** 0.16.0 HD-3: pictures drawn from stored sheets (`PPTX_SHEETS`). Optional; absent = off. */
  sheets?: boolean;
  /** 0.16.0 N1: a placeholder's own `p:style` before inherited `p:spPr` (`OWN_STYLE_FIRST_ON`). Optional; absent = off. */
  ownStyleFirst?: boolean;
  /** 0.16.0 N3: placeholders leave out defaultTextStyle (`PLACEHOLDER_NO_DEFAULT_TEXT_ON`). Optional; absent = off. */
  placeholderNoDefaultText?: boolean;
  /** 0.16.0 N2: useBgFill shapes filled with a gradient or picture background (`BG_FILL_WINDOW_ON`). Optional; absent = off. */
  bgFillWindow?: boolean;
  /** 0.16.0 N5: symbol-font characters in runs mapped to Unicode (`SYMBOL_RUNS_ON`). Optional; absent = off. */
  symbolRuns?: boolean;
  /** 0.16.0 N6: a blip without a raster draws its svgBlip part (`SVG_BLIP_ON`). Optional; absent = off. */
  svgBlip?: boolean;
  /** 0.16.0 N4: shrink-to-fit boxes marked `fitHold` (`STORED_FIT_HOLD_ON`). Optional; absent = off. */
  fitHold?: boolean;
  /** Text boxes marked `pptText` (`PPT_TEXT_ON`). Optional; absent = off. */
  pptText?: boolean;
  /** Percentage paragraph gaps of the line (`GAP_OF_LINE_ON`). Optional; absent = off. */
  gapOfLine?: boolean;
  /** An embedded object drawn as its preview picture (`OLE_PREVIEW_ON`). Optional; absent = off. */
  olePreview?: boolean;
  /**
   * 0.16.0 N7 (d): a line series without its own width stored at its chart style's (`CHART_LINE_STYLE_ON`). Optional;
   * absent = off.
   */
  chartLineStyle?: boolean;
  /** N7 check: a value axis's own major unit and crossing read (`CHART_AXIS_READ_ON`). Optional; absent = off. */
  chartAxisRead?: boolean;
  /** Chart kinds, axes and style defaults read as PowerPoint draws them (`CHART_PPT_ON`). Optional; absent = off. */
  chartPpt?: boolean;
  /** What appears, leaves or turns on a slide, and the way slides give way (design/36). Optional; absent = off. */
  builds?: boolean;
  /** Text turned a quarter (`vert`, `vert270`) drawn in shapes and SmartArt. Optional; absent = off. */
  turnedText?: boolean;
  /** SmartArt without a saved drawing laid out by ordo (`smartart-draw.ts`). Optional; absent = off. */
  smartArtLayout?: boolean;
  /** Metafiles drawn by ordo, and the previews a legacy drawing names (`METAFILE_ON`). Optional; absent = off. */
  metafile?: boolean;
};

/**
 * The version bits of the 0.16.0 converter switches. Provisional: the integrator assigns the next free powers of
 * two across tracks; tests read these names, never a literal.
 */
export const VERSION_BIT_TABLE_VERT = 32;
export const VERSION_BIT_SHEETS = 64;
/** 0.16.0 N1 (pptweb findings): an own `p:style` before inherited `p:spPr` (`OWN_STYLE_FIRST_ON`). Provisional too. */
export const VERSION_BIT_OWN_STYLE_FIRST = 128;
/** 0.16.0 N3 (pptweb findings): placeholders leave out defaultTextStyle (`PLACEHOLDER_NO_DEFAULT_TEXT_ON`). Provisional. */
export const VERSION_BIT_PLACEHOLDER_NO_DEFAULT_TEXT = 256;
/** 0.16.0 N2 (pptweb findings): useBgFill shapes filled with a gradient or picture background (`BG_FILL_WINDOW_ON`). Provisional. */
export const VERSION_BIT_BG_FILL_WINDOW = 512;
/** 0.16.0 N5 (pptweb findings): symbol-font characters in runs mapped to Unicode (`SYMBOL_RUNS_ON`). Provisional. */
export const VERSION_BIT_SYMBOL_RUNS = 1024;
/** 0.16.0 N6 (pptweb findings): a blip without a raster draws its svgBlip part (`SVG_BLIP_ON`). Provisional. */
export const VERSION_BIT_SVG_BLIP = 2048;
/**
 * 0.16.0 N4 (pptweb findings): shrink-to-fit boxes marked `fitHold` (`STORED_FIT_HOLD_ON`). Provisional. Past the chart
 * track's bits (d/fx: 4096 `CHART_LINE_STYLE_ON`, 8192 `CHART_AXIS_READ_ON`): two switches on one bit would give two
 * converters one version.
 */
export const VERSION_BIT_FIT_HOLD = 16384;
/**
 * N7 (d), `CHART_LINE_STYLE_ON`. Past the importer track's bits (d/imp: 128 own style first, 256, 512, 1024 and 2048),
 * so the two tracks merge without sharing a bit: two switches on one bit would give two converters one version.
 */
export const VERSION_BIT_CHART_LINE_STYLE = 4096;
/** N7 check, `CHART_AXIS_READ_ON`: the next free bit past every track's. */
export const VERSION_BIT_CHART_AXIS_READ = 8192;
/** PowerPoint's baselines (`PPT_TEXT_ON`). */
export const VERSION_BIT_PPT_TEXT = 32768;
/** PowerPoint's percentage paragraph gaps (`GAP_OF_LINE_ON`). */
export const VERSION_BIT_GAP_OF_LINE = 65536;
/** Embedded objects as their preview pictures (`OLE_PREVIEW_ON`). */
export const VERSION_BIT_OLE_PREVIEW = 131072;
/** Animations and transition styles read (design/36). */
export const VERSION_BIT_BUILDS = 262144;
/**
 * The switches after the nineteen above, each a power of two counted on its own. A version is stored in a field that
 * takes at most 1,000,000 in every build that may read the deck, so a twentieth bit beside the others does not fit:
 * with any of these on, the whole set is folded into the numbers no earlier converter used (`folded`).
 */
export const LATER_BIT_CHART_PPT = 1;
/** Text turned a quarter drawn, not left to LibreOffice (`TURNED_VERT`). */
export const LATER_BIT_TURNED_TEXT = 2;
/** SmartArt without a saved drawing laid out by ordo. */
export const LATER_BIT_SMARTART_LAYOUT = 4;
/** Metafiles drawn by ordo (`METAFILE_ON`). */
export const LATER_BIT_METAFILE = 8;

/** The first number past every sum of the bits above, and how many (a prime) up to 1,000,000 the folded sets share. */
const LATER_FROM = 524_300;
const LATER_ROOM = 475_691;
/**
 * The version of a converter with later switches on: versions are only ever compared for being the same, so it need
 * not be a sum. Sets one or two switches apart never share a number (`version.test.ts` tries them all).
 */
const folded = (bits: number, later: number) => LATER_FROM + ((bits + later * 104_729) % LATER_ROOM);

/**
 * The converter version for a set of switches: 3 (Q24.b) plus a distinct bit per switch (WordArt 1, song tools 2,
 * picture effects 4, picture shadow 8, charts 16), so every combination has its own number (the later switches': `folded`) and Re-import's version compare (`reimport.ts`)
 * rebuilds a slide whenever any switch differs from the one it was stored by. All off is 3, the version of 0.13.0.
 * The hub's runtime switches (B2 `ORDO_PRERENDER_MOVING`, B3 `ORDO_EMBEDDED_FONTS`) are not in it: they are agreed
 * in the client scene's head or refused there. Never write a literal version: use this or `CONVERTER_VERSION`.
 */
export function converterVersion(f: ConverterSwitches): number {
  const later =
    (f.chartPpt ? LATER_BIT_CHART_PPT : 0) +
    (f.turnedText ? LATER_BIT_TURNED_TEXT : 0) +
    (f.smartArtLayout ? LATER_BIT_SMARTART_LAYOUT : 0) +
    (f.metafile ? LATER_BIT_METAFILE : 0);
  const bits =
    3 +
    (f.wordart ? 1 : 0) +
    (f.songTools ? 2 : 0) +
    (f.pictureFx ? 4 : 0) +
    (f.pictureShadow ? 8 : 0) +
    (f.charts ? 16 : 0) +
    (f.tableVert ? VERSION_BIT_TABLE_VERT : 0) +
    (f.sheets ? VERSION_BIT_SHEETS : 0) +
    (f.ownStyleFirst ? VERSION_BIT_OWN_STYLE_FIRST : 0) +
    (f.placeholderNoDefaultText ? VERSION_BIT_PLACEHOLDER_NO_DEFAULT_TEXT : 0) +
    (f.bgFillWindow ? VERSION_BIT_BG_FILL_WINDOW : 0) +
    (f.symbolRuns ? VERSION_BIT_SYMBOL_RUNS : 0) +
    (f.svgBlip ? VERSION_BIT_SVG_BLIP : 0) +
    (f.fitHold ? VERSION_BIT_FIT_HOLD : 0) +
    (f.chartLineStyle ? VERSION_BIT_CHART_LINE_STYLE : 0) +
    (f.chartAxisRead ? VERSION_BIT_CHART_AXIS_READ : 0) +
    (f.pptText ? VERSION_BIT_PPT_TEXT : 0) +
    (f.gapOfLine ? VERSION_BIT_GAP_OF_LINE : 0) +
    (f.olePreview ? VERSION_BIT_OLE_PREVIEW : 0) +
    (f.builds ? VERSION_BIT_BUILDS : 0);
  return later ? folded(bits, later) : bits;
}

/**
 * Whether an import draws pictures from sheets (`EmitOptions.sheets`: `pptxmedia:sheet<n>` composites and
 * atlases), on the hub and in a client parse. False until `decor-sheets` stores sheets on both paths: an
 * unresolved sheet placeholder would drop its pictures without a word. Without sheets every picture is its
 * own object, and the slide budgets leave the topmost past the render clamp's 16 out and list them
 * (`budget.ts` `BudgetOptions`).
 */
export const PPTX_SHEETS = false;

/** The switches this converter runs with. */
export const CONVERTER_SWITCHES: ConverterSwitches = {
  wordart: WORDART_ON,
  songTools: SONG_TOOLS_ON,
  pictureFx: PICTURE_FX_ON,
  pictureShadow: PICTURE_SHADOW_ON,
  charts: CHART_ON,
  tableVert: TABLE_VERT_ON,
  sheets: PPTX_SHEETS,
  ownStyleFirst: OWN_STYLE_FIRST_ON,
  placeholderNoDefaultText: PLACEHOLDER_NO_DEFAULT_TEXT_ON,
  bgFillWindow: BG_FILL_WINDOW_ON,
  symbolRuns: SYMBOL_RUNS_ON,
  svgBlip: SVG_BLIP_ON,
  fitHold: STORED_FIT_HOLD_ON,
  chartLineStyle: CHART_LINE_STYLE_ON,
  chartAxisRead: CHART_AXIS_READ_ON,
  pptText: PPT_TEXT_ON,
  gapOfLine: GAP_OF_LINE_ON,
  olePreview: OLE_PREVIEW_ON,
  builds: true,
  chartPpt: CHART_PPT_ON,
  turnedText: true,
  smartArtLayout: true,
  metafile: METAFILE_ON,
};

/**
 * The converter version written to `Slide.pptx.version`, `source.native.version` and a client scene
 * (`PptxClientScene.version`). 2 since M9 (design/27 §15 M9, decisions.md 1): the converter that writes the
 * M9 fields (`M9_WRITES`) and draws 3-D flat. 3 since Q24.b (the first pre-render release): the converter keeps a
 * heavy, eligible slide whole instead of cutting it (`budget.ts` `wholeSlide`), the import's ladder stops such a slide
 * at 'full' or 'grid' and writes its pre-render record (`@ordo/importers` `ImportCore`), so a slide stored by this
 * version differs from one stored by 2 even for the same deck. A hub uses a client scene only from its own version,
 * and a slide of version 2 is rebuilt whole by a Re-import or a Reset slide (`reimport.ts`), never by itself.
 */
export const CONVERTER_VERSION = converterVersion(CONVERTER_SWITCHES);

/**
 * M9 fields that stay off until what reads them is on main (design/27 §15 M9 "Rollout"), the per-field kill
 * switch: a field put here is written as an older build draws it (§3.2) by every import from then on. Empty
 * since `decor-render`: the decoration drawer is registered ('decor', loaded per kind) and the import core
 * names, checks and bounds decoration files on the hub and the client alike ('decorFile', `SHAPE_FILE_KINDS`).
 * A field whose drawer is not on main joins it until its drawer's PR takes it out: B5's picture reflection and inner
 * shadow (`heldBack`) until `PICTURE_FX_ON`.
 */
export const M9_HELD_BACK: ReadonlySet<M9Field> = heldBack({
  wordart: WORDART_ON,
  pictureFx: PICTURE_FX_ON,
  pictureShadow: PICTURE_SHADOW_ON,
});

/**
 * The held-back fields for a set of switches: a text's warp (B3 WordArt) stays off while `WORDART_ON` is false,
 * so a warped body stays residual (LibreOffice's art, or plain text) and no `TextObject.warp` is written; a
 * picture's reflection and inner shadow (B5 Part B) stay off while `PICTURE_FX_ON` is false, written as today
 * (the picture without them); a picture's outer shadow and soft edge (C3 X1) stay off while `PICTURE_SHADOW_ON` is
 * false, written as 0.14.0 (the picture without them).
 */
export function heldBack(
  f: Pick<ConverterSwitches, 'wordart' | 'pictureFx' | 'pictureShadow'>,
): ReadonlySet<M9Field> {
  return new Set<M9Field>([
    ...(f.wordart ? [] : (['warp'] as const)),
    ...(f.pictureFx ? [] : (['picReflection', 'picInnerShadow'] as const)),
    ...(f.pictureShadow ? [] : (['picShadow', 'picSoftEdge'] as const)),
  ]);
}

/**
 * The stored M9 fields an import writes (design/27 §15 M9 decision 13; the regroup's rollout rule), passed
 * to the converter as `EmitOptions.m9Writes` by every caller, and to its parse (`ParseOptions.m9Writes`), so
 * the slide budgets plan only what is written. The kill switch of the M9 rollout, per field: take one out and
 * the import writes what an older build draws for it instead (§3.2), so a field found wrong can be withheld
 * without a release of the drawers. Every field but `M9_HELD_BACK` (B5's picture effects until its switch). A client scene records the
 * fields it wrote (`PptxClientScene.m9Writes`); a hub that writes others parses the deck itself.
 */
export const M9_WRITES: ReadonlySet<M9Field> = new Set(
  [...ALL_M9_FIELDS].filter((f) => !M9_HELD_BACK.has(f)),
);

/**
 * 0.16.0 HD-4 (design/29 B13, X4): a deck of 2,001-10,000 listed slides imports as ceil(n/2000) presentations
 * "Title (part k of N)", each an ordinary import of one 2,000-slide part. Off: 0.15.0 (the first 2,000 slides).
 * Changes no slide the converter writes, so no version bit. On in 0.16.0 (owner 2026-12-21T08:40Z, the track's
 * recommendation; part 1 peaks about 33 MB more heap, a named follow-up).
 */
export const PPTX_SPLIT_ON = true;

/**
 * B3 embedded fonts (EOT/MTX/ODTTF faces stored in a deck, decoded at import on the CPU pool and used for that deck
 * only, `Font.scope`): the default of the hub's `ORDO_EMBEDDED_FONTS=auto` (`apps/hub/src/config.ts`
 * `embeddedFontsConfig`). On since the fonts track's switch commit; `ORDO_EMBEDDED_FONTS=off` returns a hub to the
 * import, lists and keys of before (scoped rows and files stay, unseen).
 */
export const EMBEDDED_FONTS_ON = true;

/**
 * C4 (track B): the browser's parse decodes a deck's embedded faces with the hub's decoder
 * (`@ordo/importers/fonts/`), measures its tables with them and names them in its scene (`embeddedFaces`); the hub
 * keeps that scene only when they are exactly the faces it decoded itself. The default of the hub's
 * `ORDO_BROWSER_FONTS=auto` (`apps/hub/src/config.ts` `browserFontsConfig`), effective only under
 * ORDO_EMBEDDED_FONTS. A runtime switch the hub checks in the scene: it never feeds `converterVersion`. On since the
 * track's switch commit; `ORDO_BROWSER_FONTS=off` returns a hub (and the operators it answers) to 0.14.0's parse.
 */
export const BROWSER_FONTS_ON = true;
