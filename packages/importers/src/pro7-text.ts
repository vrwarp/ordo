import {
  type Box,
  DEFAULT_THEME,
  newId,
  type TextLineMask,
  type TextObject,
  type TextPara,
  type TextRun,
  type TextStyle,
} from '@ordo/domain';
import { faceMetricsPx, naturalLineHeight } from './face-metrics.ts';
import { drawnWeight, fallbackFontsOf, fontNameOf } from './fontname.ts';
import { approx, type Ctx, skip } from './pro7-context.ts';
import { scaleBox, type SlideSize, slideScale } from './pro7-geometry.ts';
import { probablyCut, trimBar } from './pro7-overflow.ts';
import { colorOf, gradientFrom, middleColor, outlineFrom, sameColor, shadowOf } from './pro7-paint.ts';
import {
  type LinkedText,
  sourceOf,
  type TextSource,
  transformed,
  transformOf,
  withWordsOf,
} from './pro7-textsource.ts';
import type { Msg } from './proto.ts';
import { parseRtf, type RtfResult } from './rtf.ts';
import { clampBox, IMPORT_LIMITS } from './sanitize.ts';
import { coversLowerCase, overlayRuns, type TextRange, unionOf } from './text-runs.ts';

/*
 * A ProPresenter text box as an ordo text object.
 *
 * What is drawn is the RTF. `text.attributes` is a copy of some of it, stale in many files (ProPresenter for
 * Windows leaves another font's family there): it answers only where the RTF says nothing. The exceptions are
 * `customAttributes`, ranges of capitals, gradient fills and authored sizes, which exist nowhere else.
 */

const VALIGN: Record<string, TextStyle['valign']> = {
  VERTICAL_ALIGNMENT_TOP: 'top',
  VERTICAL_ALIGNMENT_MIDDLE: 'middle',
  VERTICAL_ALIGNMENT_BOTTOM: 'bottom',
};
const PARA_ALIGN: Record<string, TextStyle['align']> = {
  ALIGNMENT_LEFT: 'left',
  ALIGNMENT_RIGHT: 'right',
  ALIGNMENT_CENTER: 'center',
  ALIGNMENT_JUSTIFIED: 'left',
  ALIGNMENT_NATURAL: 'left',
};

const finite = (v: unknown): number | undefined =>
  typeof v === 'number' && Number.isFinite(v) ? v : undefined;
const positive = (v: unknown): number | undefined => {
  const n = finite(v);
  return n !== undefined && n > 0 ? n : undefined;
};
const string = (v: unknown): string | undefined => (typeof v === 'string' && v ? v : undefined);
const px = (v: number) => Math.round(v * 100) / 100 || 0;

export const hasWords = (text: string) => /[^\s\u200b-\u200d\ufeff]/.test(text);

/** Everything the steps below read. */
type TextIn = {
  ctx: Ctx;
  el: Msg;
  /** `el.text`, its attributes and their ranges. */
  t: Msg;
  attrs: Msg;
  custom: Msg[];
  /** The box's own RTF, and whether it is one with words, whose styles then decide. */
  parsed: RtfResult;
  styled: boolean;
  /** Its own words, which `customAttributes` count in, and what is shown. */
  own: TextSource;
  src: TextSource;
  linked: boolean;
  scale: number;
};

export function textObjectFrom(
  el: Msg,
  size: SlideSize,
  ctx: Ctx,
  opts: { link?: LinkedText | null; scroller?: Msg; live?: boolean } = {},
): TextObject | null {
  const t = (el.text ?? {}) as Msg;
  const parsed = parseRtf((t.rtfData as Uint8Array | undefined) ?? '');
  const ownSource = sourceOf(parsed);
  const { link, scroller } = opts;
  let src = link ? transformed(withWordsOf(ownSource, link.source), link.transform) : ownSource;
  const transform = transformOf(t.transform);
  src = transformed(src, transform);
  const text = src.text;
  if (!hasWords(text)) return null;

  const attrs = (t.attributes ?? {}) as Msg;
  const scale = slideScale(size).s;
  const custom = (attrs.customAttributes ?? []) as Msg[];
  const styled = !parsed.plain && parsed.text !== '';
  const input: TextIn = {
    ctx,
    el,
    t,
    attrs,
    custom,
    parsed,
    styled,
    own: ownSource,
    src,
    linked: !!link,
    scale,
  };
  if (parsed.plain && parsed.text)
    approx(ctx, 'plain-text (non-RTF) elements imported with the attribute style only');
  if (!transform && t.transform && t.transform !== 'TRANSFORM_NONE')
    skip(
      ctx,
      `text transform ${String(t.transform).replace('TRANSFORM_', '').toLowerCase().replace(/_/g, ' ')}`,
    );
  if ((t.chordPro as Msg | undefined)?.enabled)
    skip(ctx, 'chords above the words (ordo draws none on slides)');

  const box = clampBox(scaleBox(el.bounds, size, el.rotation ?? 0));
  const own = { ...box };
  const base = DEFAULT_THEME.textBoxDefaults;
  const face = boxFace(input);
  const style: TextStyle = {
    ...base,
    fontFamily: face.family || base.fontFamily,
    fontWeight: face.weight,
    fontStyle: face.italic ? 'italic' : 'normal',
    color: parsed.color ?? colorOf(attrs.textSolidFill) ?? base.color,
    align:
      parsed.align ??
      PARA_ALIGN[(attrs.paragraphStyle as Msg | undefined)?.alignment as string] ??
      (parsed.plain ? 'center' : 'left'),
    valign: VALIGN[t.verticalAlignment as string] ?? 'top',
    padding: 0,
    insets: marginsOf(t.margins as Msg | undefined, scale),
    outline: undefined,
    shadow: undefined,
    transform: 'none',
  };
  const uStyle = attrs.underlineStyle as Msg | undefined;
  if (uStyle?.style && uStyle.style !== 'STYLE_NONE') style.underline = true;
  if (scroller?.shouldScroll) applyScroller(style, scroller, ctx);
  if (parsed.paras?.length && parsed.paras.every((p) => p.rtl)) style.direction = 'rtl';

  const lines = applySizeAndPitch(style, box, input);
  const tracking = parsed.letterSpacingPt ?? finite(attrs.kerning) ?? 0;
  if (tracking) style.letterSpacing = px(tracking * scale * lines.enlarged);
  const stroke =
    parsed.strokeWidth !== undefined ? parsed.strokeWidth / 20 : (finite(attrs.strokeWidth) ?? 0);
  style.outline = outlineFrom(
    stroke,
    style.fontSizePx,
    parsed.strokeWidth !== undefined ? parsed.strokeColor : colorOf(attrs.strokeColor),
  );

  const fonts = new Map([[style.fontFamily, face.name]]);
  let runs = runsOf(style, lines, fonts, input);
  runs = applyCapitals(style, runs, input);
  runs = applyTextFill(style, runs, input);
  style.shadow = shadowOf(t.shadow, scale);
  noteBoxPaint(input, style);

  const paras = parasOf(style, input);
  style.lineMask = lineMaskOf(el, scale);
  // The renderer leaves out the last paragraph's space; ProPresenter for Windows counts it in the block.
  if (!parsed.cocoa && paras && paras.length > 1) style.insets!.b += paras[0]?.spaceAfterPx ?? 0;
  applyBaseline(style, box, lines);
  applyTrailingTracking(style, text);
  for (const k of ['l', 't', 'r', 'b'] as const) style.insets![k] = px(style.insets![k]);

  style.fallbackFonts = fallbackFontsOf(style.fontFamily, fonts.keys(), text);
  ctx.fonts.element(fonts);

  // ProPresenter draws the strokes of hollow text at full strength whatever the element's opacity.
  const hollow = style.color.a === 0 && !!style.outline && !style.paint;
  const opacity = opacityOf(el, ctx);
  const o: TextObject = {
    id: newId(),
    type: 'text',
    box,
    text,
    style,
    opacity: hollow && opacity > 0 ? 1 : opacity,
    ...(runs.length ? { runs } : {}),
    ...(paras ? { paras } : {}),
  };
  // Text linked to a timer or a clock is not what is shown.
  const grows = t.scaleBehavior === 'SCALE_BEHAVIOR_ADJUST_CONTAINER_HEIGHT';
  const natural = lines.asc + lines.desc + lines.gap;
  if (!opts.live && probablyCut(o, own, grows, natural)) ctx.cut.add(o.id);
  trimBar(o, own, grows, natural);
  return o;
}

/** An element's opacity. ProPresenter always writes it, so one that is missing is 0, as proto3 has it. */
export function opacityOf(el: Msg, ctx: Ctx): number {
  const o = finite(el.opacity);
  if (o !== undefined) return Math.max(0, Math.min(1, o));
  if (!ctx.byProPresenter) return 1;
  approx(ctx, 'elements without an opacity imported invisible, as ProPresenter shows them');
  return 0;
}

function boxFace({ attrs, parsed }: TextIn): ReturnType<typeof fontNameOf> & { name: string } {
  const font = (attrs.font ?? {}) as Msg;
  const stored = string(font.family);
  const name = parsed.fontName ?? string(font.name) ?? stored ?? '';
  const face = fontNameOf(name, stored);
  const [bold, italic] = parsed.fontName ? [parsed.bold, parsed.italic] : [!!font.bold, !!font.italic];
  return { family: face.family, weight: drawnWeight(face, bold), italic: face.italic || italic, name };
}

/** The margins are all there is between the box and its text. */
function marginsOf(m: Msg | undefined, scale: number): NonNullable<TextStyle['insets']> {
  const side = (v: unknown) => Math.max(0, finite(v) ?? 0) * scale;
  return { l: side(m?.left), t: side(m?.top), r: side(m?.right), b: side(m?.bottom) };
}

/**
 * A box that scrolls sideways shows one line, cut at its edges ('Clip to box' in the editor); one that scrolls up or
 * down is as any other.
 */
function applyScroller(style: TextStyle, scroller: Msg, ctx: Ctx): void {
  const dir = scroller.scrollingDirection;
  if (dir !== 'DIRECTION_UP' && dir !== 'DIRECTION_DOWN') {
    style.wrap = false;
    style.overflow = 'clip';
  }
  approx(ctx, 'scrolling text shown still, from its beginning');
}

/** The lines of a box, for the steps that place them: metrics in px at the box's size. */
type Lines = {
  asc: number;
  desc: number;
  gap: number;
  leading: number;
  /** The RTF's size of the box's text, which the runs' sizes are relative to. */
  storedPt: number | undefined;
  /** × the authored size (a box that grows its text). */
  enlarged: number;
};

/**
 * The text size and the line pitch. The pitch is the Mac's for the face (face-metrics.ts), times the line
 * height multiple, plus the leading.
 */
function applySizeAndPitch(style: TextStyle, box: Box, input: TextIn): Lines {
  const { t, attrs, parsed, styled, src, scale, ctx } = input;
  const para = (attrs.paragraphStyle ?? {}) as Msg;
  // Only `\slN\slmult1` is a multiple. A bare `\slN` (Windows writes `\sl20\slmult0`) is not used.
  const multiple = parsed.lineSpacing ?? positive(para.lineHeightMultiple) ?? 1;
  const leading = (styled ? (parsed.leadingPt ?? 0) : (positive(para.lineSpacing) ?? 0)) * scale;
  const natural = naturalLineHeight(style.fontFamily, style.fontWeight) * multiple;
  const count = src.text.split('\n').length;

  const storedPt = parsed.fontSizePt ?? positive(((attrs.font ?? {}) as Msg).size);
  const behavior = t.scaleBehavior;
  const shrinks =
    behavior === 'SCALE_BEHAVIOR_SCALE_FONT_DOWN' || behavior === 'SCALE_BEHAVIOR_SCALE_FONT_UP_DOWN';
  let sizePx = storedPt ? storedPt * scale : style.fontSizePx;
  let enlarged = 1;
  // A line that scrolls is cut at the box however long it is, not fitted across it.
  const scrolls = style.overflow === 'clip';
  if (shrinks) {
    if (!scrolls) style.autofit = 'shrink';
    // The RTF holds the size the text was last shrunk to; ProPresenter fits it again from the authored one.
    // Where that is too tall for the whole box the stored size is kept, being ProPresenter's own fit; where only the
    // margins are in the way, the renderer shrinks it from there, as ProPresenter does.
    const authored = authoredSizePt(input);
    if (authored && storedPt && authored > storedPt && count * authored * scale * natural <= box.h)
      sizePx = authored * scale;
  }
  if (behavior === 'SCALE_BEHAVIOR_SCALE_FONT_UP_DOWN' && natural > 0 && !scrolls) {
    // As tall as the box allows; the renderer brings it down again when a line is too wide. A line is as tall as its
    // largest text, which has to stay within the size limit too, or it would lose its ratio to the rest.
    const { t: top, b: bottom } = style.insets!;
    const ratios = lineRatios(src, storedPt);
    const full = Math.min(
      IMPORT_LIMITS.fontSizeMax / ratios.reduce((a, b) => Math.max(a, b), 1),
      (box.h - top - bottom - count * leading) / (ratios.reduce((a, b) => a + b, 0) * natural),
    );
    if (full > sizePx) {
      enlarged = full / sizePx;
      sizePx = full;
    }
  } else if (behavior === 'SCALE_BEHAVIOR_SCALE_FONT_UP') {
    approx(ctx, 'text that grows to its box imported at its saved size');
  }
  const F = Math.max(IMPORT_LIMITS.fontSizeMin, Math.min(IMPORT_LIMITS.fontSizeMax, px(sizePx)));
  style.fontSizePx = F;

  const m = faceMetricsPx(style.fontFamily, style.fontWeight, F);
  let pitch = multiple * (m.asc + m.desc + m.gap);
  const min = positive(para.minimumLineHeight);
  const max = positive(para.maximumLineHeight);
  if (min || max) {
    pitch = Math.max((min ?? 0) * scale, max ? Math.min(max * scale, pitch) : pitch);
    approx(ctx, 'minimum and maximum line heights approximated as fixed line height');
  }
  style.lineHeight = Math.round(((pitch + leading) / F) * 10_000) / 10_000;
  return { ...m, leading, storedPt, enlarged };
}

/** The largest size in each line of `src`, × `storedPt`. */
function lineRatios(src: TextSource, storedPt: number | undefined): number[] {
  const out: number[] = [];
  let first = 0;
  let start = 0;
  for (const line of src.text.split('\n')) {
    const end = start + line.length;
    while (first < src.spans.length && src.spans[first]!.end <= start) first++;
    let most = 0;
    for (let i = first; i < src.spans.length && src.spans[i]!.start < end; i++)
      most = Math.max(most, src.spans[i]!.fontSizePt ?? 0);
    out.push(most && storedPt ? most / storedPt : 1);
    start = end + 1;
  }
  return out;
}

/**
 * The size before ProPresenter shrank the text: of the range the text begins in, else the attributes'. (Blank lines
 * before the text are left out of it. A linked box's ranges count in its own words, whose size it keeps.)
 */
function authoredSizePt({ attrs, custom, own }: TextIn): number | undefined {
  const first = custom.find((c) => {
    if (!positive(c.originalFontSize)) return false;
    const { start, end } = rangeOf(c, own);
    return start === 0 && end > 0;
  });
  return positive(first?.originalFontSize) ?? positive(((attrs.font ?? {}) as Msg).size);
}

/**
 * Move the text to where ProPresenter has its baselines. ordo centres a line's em box, 0.8 of the size above the
 * baseline and 0.2 below; macOS centres ascent and descent (the line gap goes below, and counts only for text
 * at the top or bottom). The line masks move from ordo's line box to the glyph box, whatever the pitch.
 */
function applyBaseline(style: TextStyle, box: Box, { asc, desc, gap, leading }: Lines): void {
  const F = style.fontSizePx;
  const ins = style.insets!;
  const down = (asc - desc) / 2 - 0.3 * F;
  const tail = (gap + leading) / 2;
  const fits = style.autofit === 'shrink';
  if (style.valign === 'middle') {
    const by = Math.abs(down);
    // Text is fitted into the height between the margins, so the box grows with the shift. (Turned, a box that
    // grows on one side would move: there the shift costs height.)
    const grows = fits && !box.rotation;
    ins[down >= 0 ? 't' : 'b'] += grows ? by : 2 * by;
    if (grows) {
      if (down < 0) box.y = px(box.y - by);
      box.h = px(box.h + by);
    }
  } else if (style.valign === 'top') {
    const t = Math.max(0, ins.t + down - tail);
    if (fits) ins.b = Math.max(0, ins.b + ins.t - t);
    ins.t = t;
  } else {
    const b = ins.b - (down - tail);
    // Below the box's edge: insets cannot be negative.
    const below = b < 0 && !box.rotation ? -b : 0;
    if (below) box.h = px(box.h + below);
    if (fits) ins.t = Math.max(0, ins.t + ins.b - Math.max(0, b) + below);
    ins.b = Math.max(0, b);
  }
  const mask = style.lineMask;
  if (mask) {
    const taller = asc + desc - 1.2 * F;
    mask.heightOffsetPx = px((mask.heightOffsetPx ?? 0) + taller);
    mask.vOffsetPx = px((mask.vOffsetPx ?? 0) + 0.9 * F - asc + taller / 2);
  }
}

/** The first letter with a direction is Hebrew, Arabic or another right-to-left script's. */
const RTL_FIRST = /^\P{L}*[\u0590-\u08ff\ufb1d-\ufdff\ufe70-\ufefc]/u;

/**
 * Cocoa tracks the last glyph of a line too and aligns with that space, so centred text sits half of it off
 * centre. The renderer leaves the space out, as PowerPoint does; the insets put it back. (Right-to-left text
 * was not measured and is left alone.)
 */
function applyTrailingTracking(style: TextStyle, text: string): void {
  const k = style.letterSpacing;
  if (!k || style.direction === 'rtl' || RTL_FIRST.test(text)) return;
  const ins = style.insets!;
  if (style.align === 'right') ins.r = Math.max(0, ins.r + k);
  else if (style.align === 'center') ins[k > 0 ? 'r' : 'l'] += Math.abs(k);
}

/** One run per span that differs from the box style. Adds the spans' families to `fonts`. */
function runsOf(
  style: TextStyle,
  { storedPt, enlarged }: Lines,
  fonts: Map<string, string>,
  { attrs, parsed, src, scale }: TextIn,
): TextRun[] {
  const stored = string(((attrs.font ?? {}) as Msg).family);
  const boxStyle = style.fontStyle ?? 'normal';
  const runs: TextRun[] = [];
  for (const span of src.spans) {
    if (span.end <= span.start) continue;
    const run: TextRun = { start: span.start, end: span.end };
    const face = span.fontName ? fontNameOf(span.fontName, stored) : undefined;
    if (face?.family && face.family !== style.fontFamily) {
      run.fontFamily = face.family;
      if (!fonts.has(face.family)) fonts.set(face.family, span.fontName!);
    }
    if (face || span.bold) {
      const weight = drawnWeight(face ?? { family: '', weight: 400, italic: false }, !!span.bold);
      if (weight !== style.fontWeight) run.fontWeight = weight;
    }
    if (face || span.italic) {
      const slant = span.italic || face?.italic ? 'italic' : 'normal';
      if (slant !== boxStyle) run.fontStyle = slant;
    }
    const sizeScale =
      span.fontSizePt && storedPt ? Math.round((span.fontSizePt / storedPt) * 1000) / 1000 : 1;
    if (Math.abs(sizeScale - 1) > 0.005) run.sizeScale = sizeScale;
    if (span.color && !sameColor(span.color, style.color)) run.color = span.color;
    if (span.highlight) run.highlight = span.highlight;
    if (span.underline && !style.underline) run.underline = true;
    if (span.strike) run.strike = true;
    if (span.baseline) run.baseline = Math.max(-1, Math.min(1, span.baseline));
    if (span.caps) run.caps = span.caps;
    // Said nowhere in the RTF, tracking and stroke are the box's (its attributes'); else silence is none.
    const trackingPt = span.letterSpacingPt ?? (parsed.letterSpacingPt === undefined ? undefined : 0);
    const tracking = trackingPt === undefined ? undefined : px(trackingPt * scale * enlarged);
    if (tracking !== undefined && tracking !== (style.letterSpacing ?? 0)) run.letterSpacing = tracking;
    const stroke = span.strokeWidth ?? (parsed.strokeWidth === undefined ? undefined : 0);
    if (stroke !== undefined) {
      const outline = outlineFrom(stroke / 20, style.fontSizePx * sizeScale, span.strokeColor);
      const same = outline?.width === style.outline?.width && sameColor(outline?.color, style.outline?.color);
      if (!same) run.outline = outline ?? null;
    }
    if (Object.keys(run).length > 2) runs.push(run);
  }
  return runs;
}

/** Where an entry of `customAttributes` lies in the text as shown (without a range: over all of it). */
function rangeOf(c: Msg, src: TextSource): TextRange {
  const r = c.range as Msg | undefined;
  if (!r) return { start: 0, end: src.text.length };
  return { start: src.offset(finite(r.start) ?? 0), end: src.offset(finite(r.end) ?? 0) };
}

/**
 * Capitals. ProPresenter draws them only over the ranges in `customAttributes`; the box's own `capitalization`
 * draws nothing. It counts where there are no ranges to go by: plain text, and words from another element.
 */
function applyCapitals(style: TextStyle, runs: TextRun[], input: TextIn): TextRun[] {
  const { attrs, src, styled, linked, ctx } = input;
  const whole = [{ start: 0, end: src.text.length }];
  const over = (kind: string): TextRange[] =>
    linked || !styled
      ? attrs.capitalization === kind
        ? whole
        : []
      : unionOf(input.custom.filter((c) => c.capitalization === kind).map((c) => rangeOf(c, src)));
  const all = over('CAPITALIZATION_ALL_CAPS');
  let out = runs;
  if (all.length) {
    if (coversLowerCase(src.text, all)) {
      style.transform = 'uppercase';
      return out;
    }
    out = overlayRuns(out, all, { caps: 'all' });
  }
  const small = over('CAPITALIZATION_SMALL_CAPS');
  if (small.length) out = overlayRuns(out, small, { caps: 'small' });
  // The words are saved in title or start case already; only ones that are not would look different.
  for (const [kind, name] of [
    ['CAPITALIZATION_TITLE_CASE', 'title case'],
    ['CAPITALIZATION_START_CASE', 'start case'],
  ] as const)
    if (over(kind).some((r) => /(^|\s)\p{Ll}{4}/u.test(src.text.slice(r.start, r.end))))
      skip(ctx, `${name} capitalization`);
  return out;
}

/** A gradient over the text, which hides the colours of the RTF. */
function applyTextFill(style: TextStyle, runs: TextRun[], input: TextIn): TextRun[] {
  const { attrs, src, linked, ctx } = input;
  let fill = attrs.textGradientFill as Msg | undefined;
  let out = runs;
  if (!fill && !linked) {
    const ranged = input.custom
      .filter((c) => c.textGradientFill)
      .slice(0, IMPORT_LIMITS.runs)
      .map((c) => ({ fill: c.textGradientFill as Msg, range: rangeOf(c, src) }));
    const only = ranged.length === 1 ? ranged[0]! : undefined;
    if (only && !hasWords(src.text.slice(0, only.range.start) + src.text.slice(only.range.end))) {
      fill = only.fill;
    } else {
      let approximated = false;
      for (const { fill: part, range } of ranged) {
        const g = gradientFrom(part.gradient as Msg | undefined);
        if (!g || !(range.end > range.start)) continue;
        out = overlayRuns(out, [range], { color: middleColor(g) });
        approximated = true;
      }
      if (approximated) approx(ctx, 'gradient over part of the text (imported as its middle color)');
    }
  }
  const gradient = gradientFrom(fill?.gradient as Msg | undefined);
  if (gradient) {
    style.paint = gradient;
    style.color = gradient.stops[0]!.color;
    // Despite its name `stretchToDocumentBounds` spans the element's box; without it, the lines of text.
    if (!fill!.stretchToDocumentBounds) style.paintSpan = 'text';
    // The renderer paints only runs without a colour of their own.
    out = out.flatMap(({ color: _, ...run }) => (Object.keys(run).length > 2 ? [run] : []));
  }
  // As with gradients, a fill may be the box's or a range's.
  const filled = (kind: string) => attrs[kind] || (!linked && input.custom.some((c) => c[kind]));
  if (filled('cutOutFill')) skip(ctx, 'text cut out of its background');
  if (filled('mediaFill')) skip(ctx, 'text filled with media');
  if (filled('backgroundEffect')) skip(ctx, 'text filled with a background effect');
  return out;
}

/** What the box itself draws comes from its shape (`slideFromCue`), except under line masks. */
function noteBoxPaint({ el, ctx }: TextIn, style: TextStyle): void {
  const masked = !!(el.textLineMask as Msg | undefined)?.enabled;
  const stroked = !!(el.stroke as Msg | undefined)?.enable && !!positive(el.stroke.width);
  if (masked && stroked) skip(ctx, 'borders of text boxes with line masks');
  const shaped = !masked && (!!(el.fill as Msg | undefined)?.enable || stroked);
  if (!shaped && !style.shadow && (el.shadow as Msg | undefined)?.enable) skip(ctx, 'text box shadows');
}

/** Per-paragraph styles, or undefined when every paragraph has the box's. */
function parasOf(style: TextStyle, { attrs, parsed, src, scale }: TextIn): (TextPara | null)[] | undefined {
  const count = src.text.split('\n').length;
  const known = src.paras.length === count ? src.paras : undefined;
  const para = (attrs.paragraphStyle ?? {}) as Msg;
  const bullets = !!parsed.hasBulletList || !!(para.textList as Msg | undefined)?.isEnabled;
  if (!known && !bullets) return undefined;
  const indentPt = parsed.indentPt ?? finite(para.headIndent) ?? 41;
  const firstLinePt = parsed.firstLinePt ?? -indentPt;
  const allRtl = style.direction === 'rtl';

  const out = Array.from({ length: Math.min(count, IMPORT_LIMITS.paras) }, (_, i): TextPara | null => {
    const from = known?.[i] ?? {};
    const p: TextPara = {};
    if (from.align && from.align !== style.align) p.align = from.align;
    if (from.rtl && !allRtl) p.rtl = true;
    if (from.spaceBeforePt) p.spaceBeforePx = px(from.spaceBeforePt * scale);
    if (from.spaceAfterPt) p.spaceAfterPx = px(from.spaceAfterPt * scale);
    if (from.indentPt !== undefined) {
      p.indentPx = px(from.indentPt * scale);
      p.firstLinePx = px((from.firstLinePt ?? -from.indentPt) * scale);
    }
    if (from.isBullet || bullets) {
      p.bullet = { char: from.bulletChar || '•' };
      if (p.indentPx === undefined) {
        p.indentPx = px(indentPt * scale);
        p.firstLinePx = px(firstLinePt * scale);
      }
    }
    return Object.keys(p).length > 0 ? p : null;
  });
  // Cocoa has no space before a last paragraph that no line break closes. (Measured on its files alone.)
  if (parsed.cocoa && !src.trailingNewline && out.length > 1) {
    const { spaceAfterPx: _, ...rest } = out[out.length - 2] ?? {};
    out[out.length - 2] = Object.keys(rest).length > 0 ? rest : null;
  }
  return out.some(Boolean) ? out : undefined;
}

/** The straps behind the lines, as offsets from ProPresenter's own (`applyBaseline` makes them ordo's). */
function lineMaskOf(el: Msg, scale: number): TextLineMask | undefined {
  const mask = el.textLineMask as Msg | undefined;
  const fillMsg = el.fill as Msg | undefined;
  if (!mask?.enabled || !fillMsg?.enable) return undefined;
  const gradient = gradientFrom(fillMsg.gradient as Msg | undefined);
  const fill = colorOf(fillMsg.color) ?? gradient?.stops[0]?.color;
  if (!fill) return undefined;
  const offset = (v: unknown) => {
    const n = finite(v);
    return n === undefined ? undefined : px(n * scale);
  };
  const height = offset(mask.heightOffset);
  const v = offset(mask.verticalOffset);
  const width = offset(mask.widthOffset);
  const h = offset(mask.horizontalOffset);
  return {
    style:
      mask.maskStyle === 'LINE_MASK_STYLE_LINE_WIDTH'
        ? 'lineWidth'
        : mask.maskStyle === 'LINE_MASK_STYLE_MAX_LINE_WIDTH'
          ? 'maxLineWidth'
          : 'fullWidth',
    ...(height !== undefined ? { heightOffsetPx: height } : {}),
    ...(v !== undefined ? { vOffsetPx: v } : {}),
    ...(width !== undefined ? { widthOffsetPx: width } : {}),
    ...(h !== undefined ? { hOffsetPx: h } : {}),
    fill,
    ...(gradient ? { gradient } : {}),
  };
}
