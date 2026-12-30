/** Text: runs, paragraphs, styles and warps. */
import { z } from 'zod';
import { Glow, Gradient, MAX, Rgba, Shadow, coord, length } from './primitives.ts';

/*
 * Rich text and PowerPoint fields (design/27 §3). Every new field is optional and bounded, and enums inside
 * new fields use .catch(default), so a value a later release adds degrades instead of failing
 * Slide.safeParse in this one. An older build strips them all and draws the legacy values beside them.
 */

export const TextLineMask = z.object({
  style: z.enum(['fullWidth', 'lineWidth', 'maxLineWidth']).catch('fullWidth'),
  heightOffsetPx: z.number().min(-2000).max(2000).optional(),
  vOffsetPx: z.number().min(-2000).max(2000).optional(),
  widthOffsetPx: z.number().min(-4000).max(4000).optional(),
  hOffsetPx: z.number().min(-4000).max(4000).optional(),
  fill: Rgba.optional(),
  gradient: Gradient.optional(),
});
export type TextLineMask = z.infer<typeof TextLineMask>;

/** A text outline, `width` px outside the glyphs' edge and under their fill. */
const TextOutline = z.object({
  width: length,
  color: Rgba,
  /** Corners: round when absent; miter as ProPresenter (CoreGraphics, limit 10). */
  join: z.enum(['round', 'miter']).catch('round').optional(),
  /** true: the outline casts the text's shadow with the glyphs (ProPresenter). Absent: the glyphs alone. */
  cast: z.boolean().optional(),
});

export const TextStyle = z.object({
  fontFamily: z.string().max(300),
  fontWeight: z.number().min(0).max(1000).default(400),
  fontStyle: z.enum(['normal', 'italic']).default('normal'),
  fontSizePx: z.number().min(0).max(5000),
  color: Rgba,
  align: z.enum(['left', 'center', 'right']).default('center'),
  valign: z.enum(['top', 'middle', 'bottom']).default('middle'),
  lineHeight: z.number().min(0).max(100).default(1.2),
  letterSpacing: z.number().min(-1000).max(1000).default(0),
  padding: coord.default(0),
  outline: TextOutline.optional(),
  shadow: Shadow.optional(),
  fill: z.object({ color: Rgba, radius: length.default(0) }).optional(),
  /** Applied when drawn; the text itself keeps its authored casing (ProPresenter's ALL CAPS). */
  transform: z.enum(['none', 'uppercase']).default('none'),
  /** How lines are spaced: ordo's (`lineHeight` × size) or LibreOffice/PowerPoint's (design/27 §6). */
  lineModel: z.enum(['ordo', 'office']).catch('ordo').optional(),
  /**
   * true on an imported box (`PPT_TEXT_ON`), with `lineModel` 'office': baselines where PowerPoint puts them, by the
   * font's own ascent (`officeAscent`), each font's own stand-in tried first, and a character bullet in its font's
   * regular weight. Absent: a whole size below the line's top, the box's stand-ins in their order, the first word's
   * weight. An older build strips it.
   */
  pptText: z.boolean().optional(),
  /** Space between the box and the text on each side; replaces `padding` when present. */
  insets: z.object({ l: length, t: length, r: length, b: length }).optional(),
  /** false: lines never wrap (PowerPoint wrap="none"); they grow from their alignment. */
  wrap: z.boolean().optional(),
  /** shrink: smaller text and spacing until the text fits the box. */
  autofit: z.enum(['none', 'shrink']).catch('none').optional(),
  /**
   * The shrink scale in use: PowerPoint's stored normAutofit, or the last fit. Kept by edits while the text
   * still fits at it (design/27 §11).
   */
  fitScale: z
    .object({
      font: z.number().min(0.01).max(1),
      spacing: z.number().min(0).max(1),
      /**
       * Logical px of one point of the file's slide, on a `pptText` box: PowerPoint rounds the shrunk sizes to whole
       * points of the file, which are 2 px only on a 13.33 in wide slide. Absent: rounded at 2 px a point, as before.
       */
      ptPx: z.number().min(0.01).max(1000).optional().catch(undefined),
    })
    .optional(),
  /**
   * true on an imported shrink-to-fit box nobody has edited (0.16.0 N4, `STORED_FIT_HOLD_ON`): drawn at `fitScale`
   * (else full size) even when the text overflows there, as PowerPoint draws the file. An edit of the box's text, size
   * or face drops it (`fitHold.ts`), and the box is fitted again. An older build strips it and fits as before.
   */
  fitHold: z.boolean().optional(),
  /** Justify every paragraph of the box (`align` is never widened). */
  justify: z.boolean().optional(),
  /** Base direction of paragraphs that set none; auto takes it from the first strong character. */
  direction: z.enum(['ltr', 'rtl', 'auto']).catch('auto').optional(),
  /** BCP 47 language tag (line breaking, shaping, hyphenation). */
  lang: z.string().max(35).optional(),
  /** Families tried after `fontFamily`: metric substitute, east Asian/complex-script fonts, script fallbacks. */
  fallbackFonts: z.array(z.string().max(300)).max(8).optional(),
  underline: z.boolean().optional(),
  glow: Glow.optional(),
  /** Gradient text: the glyphs of runs without their own colour are painted with it, over the box. */
  paint: Gradient.optional(),
  /** What `paint` spans: the box (absent), or the laid-out lines' block (ProPresenter's default). */
  paintSpan: z.enum(['box', 'text']).catch('box').optional(),
  /**
   * clip: nothing is drawn outside the box, and an overlong unwrapped line starts at its start edge
   * (ProPresenter's scrolling text boxes). Absent or visible: overflowing text stays readable.
   */
  overflow: z.enum(['visible', 'clip']).catch('visible').optional(),
  /** ProPresenter line-fill mask: paints per-line backing straps with `fill` or `gradient` over the box. */
  lineMask: TextLineMask.optional(),
});
export type TextStyle = z.infer<typeof TextStyle>;

/**
 * A sparse style annotation over `TextObject.text`, by UTF-16 offsets [start, end). Runs are sorted and do
 * not overlap; text outside every run takes the box style. Unset fields take the box style too.
 */
export const TextRun = z.object({
  start: z.number().int().min(0).max(MAX.text),
  end: z.number().int().min(0).max(MAX.text),
  fontFamily: z.string().max(300).optional(),
  fontWeight: z.number().min(0).max(1000).optional(),
  fontStyle: z.enum(['normal', 'italic']).catch('normal').optional(),
  /** × style.fontSizePx, so the box size (and a theme) scales every run. */
  sizeScale: z.number().min(0.01).max(50).optional(),
  color: Rgba.optional(),
  highlight: Rgba.optional(),
  underline: z.boolean().optional(),
  strike: z.boolean().optional(),
  /** Raised (+) or lowered (-) by this share of the size: OOXML baseline/100000; +0.3 = superscript. */
  baseline: z.number().min(-1).max(1).optional(),
  letterSpacing: z.number().min(-1000).max(1000).optional(),
  caps: z.enum(['none', 'all', 'small']).catch('none').optional(),
  /** null = no outline here, whatever the box style says. */
  outline: TextOutline.nullable().optional(),
  /** null = no shadow here, whatever the box style says. */
  shadow: Shadow.nullable().optional(),
  lang: z.string().max(35).optional(),
  /** Where these words lead (`safeLink`): a web or mail address, or `slide:<id>` in the same deck. */
  link: z.string().max(2000).optional().catch(undefined),
});
export type TextRun = z.infer<typeof TextRun>;

/** Style of paragraph i, the i-th piece of `text.split('\n')`. A null entry takes the box defaults. */
export const TextPara = z.object({
  align: z.enum(['left', 'center', 'right', 'justify', 'distribute']).catch('left').optional(),
  /** PowerPoint a:br: a line break that continues the previous paragraph (no bullet, no space before). */
  soft: z.boolean().optional(),
  level: z.number().int().min(0).max(8).optional(),
  /** Left margin of the paragraph's lines (marL). */
  indentPx: coord.optional(),
  /** Extra indent of the first line (indent); negative = a hanging bullet. */
  firstLinePx: coord.optional(),
  spaceBeforePx: length.optional(),
  spaceAfterPx: length.optional(),
  /** × single spacing (single = 1.2 × size in the office model). */
  lineSpacing: z.number().min(0).max(13.2).optional(),
  /** Exact line pitch. */
  lineSpacingPx: length.optional(),
  /** null = explicitly no bullet (PowerPoint buNone). */
  bullet: z
    .object({
      /** Unicode (Wingdings and Symbol codes are mapped at import). */
      char: z.string().min(1).max(8).optional(),
      /** OOXML autonumber scheme: 'arabicPeriod', 'arabicParenBoth', ...; unknown → arabicPeriod. */
      auto: z.string().max(40).optional(),
      startAt: z.number().int().min(1).max(32_767).optional(),
      fontFamily: z.string().max(300).optional(),
      color: Rgba.optional(),
      sizePct: z.number().min(0.1).max(4).optional(),
    })
    .nullable()
    .optional(),
  rtl: z.boolean().optional(),
  /** Laid out but not drawn (a split reveal keeps revealed lines in place). */
  hidden: z.boolean().optional(),
});
export type TextPara = z.infer<typeof TextPara>;

/*
 * Looks of a text object that live on the object, never on `TextStyle` (design/27 M9): a style is also a
 * theme's, a text box default, a look's band and stage style and a prop's, and none of those may warp, turn
 * or stand text up. So themes, bands and 'apply style to similar' never carry them.
 */

/** ECMA-376 ST_TextShapeType without textNoShape: the 40 WordArt warps (presetTextWarpDefinitions). */
export const TEXT_WARPS = [
  'textPlain',
  'textStop',
  'textTriangle',
  'textTriangleInverted',
  'textChevron',
  'textChevronInverted',
  'textRingInside',
  'textRingOutside',
  'textArchUp',
  'textArchDown',
  'textCircle',
  'textButton',
  'textArchUpPour',
  'textArchDownPour',
  'textCirclePour',
  'textButtonPour',
  'textCurveUp',
  'textCurveDown',
  'textCanUp',
  'textCanDown',
  'textWave1',
  'textWave2',
  'textDoubleWave1',
  'textWave4',
  'textInflate',
  'textDeflate',
  'textInflateBottom',
  'textDeflateBottom',
  'textInflateTop',
  'textDeflateTop',
  'textDeflateInflate',
  'textDeflateInflateDeflate',
  'textFadeRight',
  'textFadeLeft',
  'textFadeUp',
  'textFadeDown',
  'textSlantUp',
  'textSlantDown',
  'textCascadeUp',
  'textCascadeDown',
] as const;
export type TextWarpPreset = (typeof TEXT_WARPS)[number];

/**
 * A WordArt warp (`a:bodyPr/a:prstTxWarp`): the text is drawn bent to the preset's shape at raster time, so
 * it stays canonical and editable. An unknown name still warps, stretched to the box (textPlain). `adj` are
 * the preset's adjust values by name (pairs: no deck string is a key), angles in 60,000ths of a degree.
 * An older build strips it and draws plain rich text; the converter writes beside an affine or envelope warp
 * the style an unwarped box best fills.
 */
export const TextWarp = z.object({
  preset: z.enum(TEXT_WARPS).catch('textPlain'),
  adj: z
    .array(z.tuple([z.string().max(16), z.number().min(-21_600_000).max(21_600_000)]))
    .max(4)
    .optional(),
});
export type TextWarp = z.infer<typeof TextWarp>;

/**
 * Vertical text in a box turned a quarter (`a:bodyPr vert`): which clusters stand upright (none: every glyph
 * turns with the box, mongolianVert; cjk: UAX #50 upright clusters stand, eaVert; all: every grapheme stands,
 * stacked, wordArtVert), and `reverse`: lines advance the other way across the turned box (left to right on
 * the slide). An older build strips it and draws horizontal text in the turned box.
 */
export const Writing = z.object({
  upright: z.enum(['none', 'cjk', 'all']).catch('cjk'),
  reverse: z.boolean().optional(),
});
export type Writing = z.infer<typeof Writing>;
