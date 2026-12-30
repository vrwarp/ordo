/** What the annotations say, and what is read of a part and a shape on the way to them. */
import type { XNode } from '@ordo/pptx-scene/xml.ts';

/**
 * What ordo applies to a rendered run because pptx-preview gets it wrong or ignores it. Only properties
 * this module can resolve from the XML are set; the rest of the run is drawn as pptx-preview draws it.
 */
export type RunStyle = {
  /** The run's Latin typeface, theme references (`+mn-lt`) resolved. */
  latin?: string;
  /** The run's East Asian typeface, theme references resolved. */
  ea?: string;
  /** Font size in points (`sz`, inherited; 18 when nothing sets it), before any shrink to fit. */
  size?: number;
  /** Extra space between characters in points (`spc`). pptx-preview ignores it and condenses Latin text. */
  spc?: number;
  /** OOXML baseline shift: thousandths of a percent of the font size (30000 = raised 30 %). */
  baseline?: number;
  /** Shadows drawn behind the glyphs, in points of the slide, topmost first. */
  shadows?: TextShadow[];
  /**
   * A gradient text fill (`a:gradFill` in the run's properties, or inherited), as a CSS gradient over the
   * run's text box. pptx-preview ignores it and draws the text black.
   */
  gradient?: string;
  /** The text colour a list style gives the run (only when the run sets none itself). */
  color?: string;
  /**
   * Hollow text (`a:noFill`): only its outline is drawn (`a:ln`, width in points), or nothing when it has
   * none. pptx-preview fills it black.
   */
  hollow?: { width: number; color?: string };
  /** The run's paragraph (index into `Annotation.paras`). */
  p?: number;
  /** The run's text box (index into `Annotation.bodies`). */
  b?: number;
};

export type TextShadow = { dx: number; dy: number; blur: number; color: string };

/** Paragraph properties ordo applies to the run's `<p>`. */
export type ParaStyle = {
  /**
   * Line spacing as a percentage of single spacing, in thousandths (100000 = single). Single spacing is
   * 1.2 times the font size, whatever the font; pptx-preview uses the font size itself.
   */
  lnSpcPct?: number;
  /** Exact line spacing in points. */
  lnSpcPt?: number;
  /** Space before and after the paragraph: points, or a multiple of the paragraph's font size. */
  spcBef?: Spacing;
  spcAft?: Spacing;
  /** The paragraph's end mark (`a:endParaRPr`): what an empty paragraph's height comes from. */
  end?: RunStyle;
  /**
   * Alignment (`algn`, inherited; left when nothing says). pptx-preview knows only l/ctr/r/dist and centres
   * justified text (`just`), common on scripture slides.
   */
  align?: 'l' | 'ctr' | 'r' | 'just' | 'dist' | 'justLow' | 'thaiDist';
  /**
   * The paragraph's bullet as the nearest bullet setting of its chain decides: `none` when that is
   * `a:buNone` (or nothing sets one), so the bullet pptx-preview merged in from further up is removed; the
   * label of an automatic number (`a:buAutoNum`, counted from `startAt` along the box, as PowerPoint and
   * LibreOffice do; pptx-preview always counts from 1 and knows few formats); `char` for a character
   * bullet, which pptx-preview draws itself. Absent when the paragraph is empty (no bullet is drawn).
   */
  bullet?: { none: true } | { num: string; color?: string } | { char: true; color?: string };
  /**
   * Left margin and first-line indent in points (`marL`, `indent`, inherited): a negative indent hangs the
   * bullet or number in the margin, the text of every line starting at the margin. pptx-preview puts every
   * line at the margin plus the indent.
   */
  marL?: number;
  indent?: number;
  /**
   * The margins in points (left, top, right, bottom) of the table cell the paragraph is in (`a:tcPr`
   * `marL`/`marT`/`marR`/`marB`, PowerPoint's defaults when unset): pptx-preview rounds them down, takes
   * a point off left and right, and uses 5 and 3 points when they are unset.
   */
  cell?: [number, number, number, number];
};

export type Spacing = { pt: number } | { em: number };

/** Text box properties ordo applies to the run's text wrapper. */
export type BodyStyle = {
  /** Margins in points: left, top, right, bottom (PowerPoint's defaults when the deck sets none). */
  insets: [number, number, number, number];
  /** Where the text sits in the box (`anchor`; PowerPoint's default is the top). */
  anchor: 't' | 'ctr' | 'b';
  /** The box's paragraphs in order (indexes into `Annotation.paras`), one per paragraph pptx-preview draws. */
  paras: number[];
  /** Shrink text on overflow (`a:normAutofit`) and the scale PowerPoint stored, as fractions. */
  autofit?: { fontScale: number; lnSpcReduction: number };
  /** Vertical text (`vert`): not re-fitted or re-placed, pptx-preview's layout is kept. */
  vertical?: boolean;
  /**
   * Lines do not wrap (`wrap="none"`): the box grows sideways from its paragraphs' alignment. pptx-preview
   * wraps them at the box's width.
   */
  nowrap?: boolean;
  /**
   * A preset shape whose text area is not the whole shape (arrows, callouts, diamonds...): pptx-preview's
   * text rectangle and its stored shrink scale are kept.
   */
  shaped?: boolean;
  /**
   * The shape's exact size in points, when it is known from the XML (not in a group, horizontal text):
   * pptx-preview rounds it to whole points, enough to change where lines break and whether text fits.
   */
  size?: { w: number; h: number };
};

/**
 * A slide picture drawn in a shape other than a rectangle (pptx-preview always draws a rectangle). Only
 * pictures directly on a slide (not in groups) are listed; geometry in points.
 */
export type PictureClip = {
  /** The slide's position among the slides pptx-preview draws (0 = first). */
  slide: number;
  x: number;
  y: number;
  w: number;
  h: number;
  shape: 'ellipse' | 'roundRect' | 'path';
  /** Corner radius in points (roundRect). */
  radius?: number;
  /** The outline (`path`: a custom geometry), as SVG path data in points from the picture's corner. */
  d?: string;
};

/** Insets of a rectangle, as fractions of its size (`a:fillRect`, `a:srcRect` give thousandths of a percent). */
export type Insets = { l: number; t: number; r: number; b: number };

/**
 * A slide's background picture as PowerPoint places it (`p:bg/p:bgPr/a:blipFill` of the slide, else of its
 * layout, else of its master, the first that has a background, as pptx-preview looks it up). pptx-preview
 * stretches it over its fill rectangle (or, with a fill rectangle, draws it at its own size: its size has no
 * units), ignoring the crop and the tiling. Lengths are fractions of the slide's width (x) and height (y).
 */
export type BackgroundFill = {
  /** The slide's position among the slides pptx-preview draws (0 = first). */
  slide: number;
  /** Stretched: the rectangle the picture fills (`a:stretch/a:fillRect`), as insets of the slide. */
  rect?: Insets;
  /** Stretched: the part of the picture shown (`a:srcRect`), as insets of the picture. */
  crop?: Insets;
  /**
   * Tiled (`a:tile`): one tile's size (the picture's own size at its resolution, scaled by sx/sy), where one
   * tile's corner lies (alignment plus offset), and the mirroring of every other tile.
   */
  tile?: { w: number; h: number; x: number; y: number; flip: 'none' | 'x' | 'y' | 'xy' };
};
export type HiddenMasterShapes = { slide: number; layout: boolean };

export type Annotation = {
  /** The deck with a marker in every styled run (the input itself when nothing was marked). */
  bytes: Uint8Array;
  /** Styles by marker id. */
  runs: RunStyle[];
  /** Paragraph styles the runs point to. */
  paras: ParaStyle[];
  /** Text box styles the runs point to. */
  bodies: BodyStyle[];
  /** Pictures to clip to their shape. */
  pictures: PictureClip[];
  /** Slide background pictures tiled, cropped or placed in a fill rectangle. */
  backgrounds: BackgroundFill[];
  /**
   * Slides (positions among those pptx-preview draws) that hide the shapes of their master and layout
   * (`showMasterSp="0"` on the slide, `layout` true) or of their master only (on the layout).
   */
  hiddenMasterShapes: HiddenMasterShapes[];
  /**
   * For each slide pptx-preview draws, in its order (it ignores the presentation's order and sorts slides by
   * the number in their part name), its place in the presentation's order of shown slides, or -1 for a
   * hidden slide (LibreOffice leaves those out). Empty when the order could not be read.
   */
  slideOrder: number[];
  /** Distinct typefaces the marked runs name, for font fallback lookup. */
  families: string[];
  /** Slide size in points (`p:sldSz`, 914400 EMU per inch, 72 points per inch). */
  slideWidthPt: number;
  slideHeightPt: number;
  /** Parts left as they were, and why. */
  notes: string[];
};
export const EMU_PER_PT = 12_700;

export type Theme = {
  major: { latin?: string; ea?: string };
  minor: { latin?: string; ea?: string };
  colors: Record<string, string>;
  effects: XNode[];
};

export type Placeholder = { type: string; idx?: string; lstStyle?: XNode; bodyPr?: XNode; xfrm?: XNode };

/** A layout's or master's placeholders, the first of each key in document order. */
export type Placeholders = {
  byIdx: Map<string, Placeholder>;
  byType: Map<string, Placeholder>;
  /** By the master placeholder type a type falls back to (`masterType`). */
  byMasterType: Map<string, Placeholder>;
};

export type Master = {
  path: string;
  theme: Theme;
  clrMap: Record<string, string>;
  txStyles: { title?: XNode; body?: XNode; other?: XNode };
  placeholders: Placeholders;
};

export type Layout = { path: string; master?: Master; placeholders: Placeholders };

export type PartCtx = {
  kind: 'slide' | 'layout' | 'master';
  master?: Master;
  layout?: Layout;
  defaultTextStyle?: XNode;
};

export type ShapeCtx = {
  ph?: { type: string; idx?: string };
  lstStyle?: XNode;
  shadow?: TextShadow;
  /** The shape's text box (index into the bodies table) and its own `a:bodyPr`. */
  body?: number;
  bodyPr?: XNode;
  /** The shape's own `a:xfrm`, and whether it sits in a group (whose transform scales it). */
  xfrm?: XNode;
  /** Its preset geometry (`a:prstGeom prst`), if it has one. */
  prst?: string;
  grouped?: boolean;
  /** The automatic numbers of the text box being walked. */
  numbering?: Numbering;
  /** The table cell being walked: its margins in points (see `ParaStyle.cell`). */
  cell?: [number, number, number, number];
};

/**
 * A paragraph being walked: its level and properties, its index in the paragraph table (-1 when it is not
 * described), and, computed on first use and shared by its runs, its property chain and what runs inherit.
 */
export type ParaCtx = {
  lvl: number;
  pPr?: XNode;
  index: number;
  chain?: XNode[];
  /** How many of `chain`'s nodes come before the master's text styles (the paragraph's and shape's own). */
  local?: number;
  inherited?: Inherited;
};

/** Run properties a paragraph's runs inherit (the first value along its chain), as written. */
export type Inherited = {
  latin?: string;
  ea?: string;
  sz?: string;
  spc?: string;
  baseline?: string;
  /** The nearest fill a list style gives text (`a:solidFill`, `a:gradFill`, `a:noFill`...). */
  fill?: XNode;
  /** `fill` comes from the paragraph, the shape's list style or its placeholders', not the master's styles. */
  localFill?: boolean;
  /** The nearest text outline (`a:ln`). */
  ln?: XNode;
};

/**
 * What a walk collects: one entry per `a:t`, and the paragraph and text box tables runs point to. The walk
 * stops (`over`) at `limit` entries: more than the part's text tags cannot be aligned with them anyway.
 */
export type Acc = {
  styles: (RunStyle | null)[];
  paras: ParaStyle[];
  bodies: BodyStyle[];
  limit: number;
  over?: boolean;
};

/** The automatic numbers counted so far in a text box, by level: the format, its start and the last number. */
export type Numbering = ({ key: string; n: number } | undefined)[];
