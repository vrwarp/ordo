import { hexToRgba, type Rgba, type SlideObject, type TextObject, type TextStyle } from '@ordo/domain';
import { formatSelection, resizeSelection, setParagraphs, type TextTargetArg } from './actions.ts';
import { refocusText } from './formatControls.tsx';
import {
  CLEAR_FORMATTING,
  type RunPatch,
  type RunStyle,
  type SelectionStyle,
  selectionParas,
  selectionStyle,
  type TextRange,
} from './ops/text.ts';
import { alignOf, alignPatch } from './ParagraphStrip.tsx';
import { BOLD_FROM, CARD_OUTLINE, CARD_SHADOW, isBold, TEXT_SIZE } from './textLooks.ts';

/*
 * What the text controls of the floating bar (TextControls.tsx) and of the Object panel (UnifiedTypography.tsx)
 * show and do. With no characters selected they work on the box style; with a selection, on its characters
 * (`formatSelection`, one undo step each) and, for the alignment, on the paragraphs it touches. The values come from
 * `selectionStyle` (ops/text.ts): a field that differs inside the selection is 'mixed'. A value equal to the box's
 * own removes the override (the characters take the box style again), so the runs stay as sparse as the import
 * wrote them.
 */

/** A colour swatch: the colour and the name a screen reader reads. */
export type Swatch = { color: Rgba; name: string };

/** Size − / + multiply the sizes of a selection that has several by this (and its inverse). */
export const SIZE_STEP = 1.1;
/** Superscript and subscript (verse numbers): PowerPoint's default baselines (design/27 §3.1). */
export const SUPERSCRIPT = 0.3;
export const SUBSCRIPT = -0.25;

/** Highlight colours (a text marker's). */
export const HIGHLIGHTS: readonly Swatch[] = [
  { color: hexToRgba('#ffff00'), name: 'Yellow' },
  { color: hexToRgba('#00ff00'), name: 'Bright green' },
  { color: hexToRgba('#00ffff'), name: 'Turquoise' },
  { color: hexToRgba('#ff66cc'), name: 'Pink' },
  { color: hexToRgba('#d9d9d9'), name: 'Light gray' },
];

const sameColor = (a: Rgba | undefined, b: Rgba | undefined) =>
  !!a && !!b && a.r === b.r && a.g === b.g && a.b === b.b && a.a === b.a;

/** Caps as the box draws them ('all' for a box shown in capitals). */
const boxCaps = (s: TextStyle): 'none' | 'all' => (s.transform === 'uppercase' ? 'all' : 'none');

/** A field of the selection: its value, the box's when nothing says otherwise, or 'mixed'. */
function field<K extends keyof RunStyle>(
  sel: SelectionStyle,
  k: K,
  dflt: RunStyle[K],
): RunStyle[K] | 'mixed' {
  if (sel.mixed.includes(k)) return 'mixed';
  return sel.style[k] !== undefined ? sel.style[k] : dflt;
}
const tri = (v: unknown, on: (x: never) => boolean): boolean | 'mixed' =>
  v === 'mixed' ? 'mixed' : on(v as never);

/** What the text controls show for a selection (pressed states, values, 'mixed'). */
export type BarState = {
  bold: boolean | 'mixed';
  italic: boolean | 'mixed';
  underline: boolean | 'mixed';
  strike: boolean | 'mixed';
  superscript: boolean | 'mixed';
  subscript: boolean | 'mixed';
  caps: 'none' | 'all' | 'small' | 'mixed';
  /** The selection's colour (undefined: mixed). */
  color: Rgba | undefined;
  /** Its highlight: none, a colour, or 'mixed'. */
  highlight: Rgba | 'none' | 'mixed';
  /** The font family (undefined: mixed). */
  font: string | undefined;
  /** The font weight (undefined: mixed). */
  weight: number | undefined;
  /** The size in logical px, before autofit (undefined: mixed). */
  sizePx: number | undefined;
  letterSpacing: number | undefined;
  outline: boolean | 'mixed';
  shadow: boolean | 'mixed';
  /** The language tag ('' for none; undefined: mixed). */
  lang: string | undefined;
};

/**
 * The text controls' state for `sel` (`selectionStyle` of the range) over box `o`: each field as the
 * selection resolves it, the box's value where it says nothing.
 */
export function barState(o: TextObject, sel: SelectionStyle): BarState {
  const s = o.style;
  const weight = field(sel, 'fontWeight', s.fontWeight);
  const baseline = field(sel, 'baseline', 0);
  const color = field(sel, 'color', s.color);
  const highlight = field(sel, 'highlight', undefined);
  const scale = field(sel, 'sizeScale', 1);
  const outline = field(sel, 'outline', s.outline ?? null);
  const shadow = field(sel, 'shadow', s.shadow ?? null);
  const font = field(sel, 'fontFamily', s.fontFamily);
  const spacing = field(sel, 'letterSpacing', s.letterSpacing);
  const lang = field(sel, 'lang', s.lang ?? '');
  return {
    bold: tri(weight, (w: number) => w >= BOLD_FROM),
    italic: tri(field(sel, 'fontStyle', s.fontStyle), (v: string) => v === 'italic'),
    underline: tri(field(sel, 'underline', s.underline ?? false), (v: boolean) => v === true),
    strike: tri(field(sel, 'strike', false), (v: boolean) => v === true),
    superscript: tri(baseline, (b: number) => b > 0),
    subscript: tri(baseline, (b: number) => b < 0),
    caps: (field(sel, 'caps', boxCaps(s)) ?? 'none') as BarState['caps'],
    color: color === 'mixed' ? undefined : color,
    highlight: highlight === 'mixed' ? 'mixed' : (highlight ?? 'none'),
    font: font === 'mixed' ? undefined : font,
    weight: weight === 'mixed' ? undefined : (weight ?? s.fontWeight),
    sizePx: scale === 'mixed' ? undefined : s.fontSizePx * (scale ?? 1),
    letterSpacing: spacing === 'mixed' ? undefined : spacing,
    outline: tri(outline, (v: unknown) => !!v),
    shadow: tri(shadow, (v: unknown) => !!v),
    lang: lang === 'mixed' ? undefined : (lang ?? ''),
  };
}

/** The toggles, as Ctrl+B / Ctrl+I / Ctrl+U name three of them. */
export type FormatToggle = 'bold' | 'italic' | 'underline' | 'strike' | 'superscript' | 'subscript';

/**
 * The patch a toggle applies: on when it is off or mixed, else off. Bold is weight 700 over a normal box
 * and the box's own weight (no override) over a bold one; off is the reverse (400 over a bold box). Italic
 * and underline alike; strike, superscript (+0.3) and subscript (−0.25) set or remove their override.
 */
export function togglePatch(t: FormatToggle, o: TextObject, state: BarState): RunPatch {
  const on = state[t] !== true;
  const s = o.style;
  switch (t) {
    case 'bold': {
      const box = isBold(s);
      return { fontWeight: on ? (box ? undefined : 700) : box ? 400 : undefined };
    }
    case 'italic': {
      const box = s.fontStyle === 'italic';
      return { fontStyle: on ? (box ? undefined : 'italic') : box ? 'normal' : undefined };
    }
    case 'underline': {
      const box = s.underline === true;
      return { underline: on ? (box ? undefined : true) : box ? false : undefined };
    }
    case 'strike':
      return { strike: on ? true : undefined };
    case 'superscript':
      return { baseline: on ? SUPERSCRIPT : undefined };
    case 'subscript':
      return { baseline: on ? SUBSCRIPT : undefined };
  }
}

/** The patches of the other controls: a value equal to the box's removes the override. */
export const valuePatch = {
  font: (o: TextObject, family: string): RunPatch => ({
    fontFamily: family === o.style.fontFamily ? undefined : family,
  }),
  color: (o: TextObject, c: Rgba | undefined): RunPatch => ({
    color: !c || sameColor(c, o.style.color) ? undefined : c,
  }),
  highlight: (c: Rgba | undefined): RunPatch => ({ highlight: c }),
  caps: (o: TextObject, caps: 'none' | 'all' | 'small'): RunPatch => ({
    caps: caps === boxCaps(o.style) ? undefined : caps,
  }),
  letterSpacing: (o: TextObject, px: number): RunPatch => ({
    letterSpacing: px === o.style.letterSpacing ? undefined : px,
  }),
  /** An outline on (the box's, else the one "Outline" gives) or off (`null` over an outlined box). */
  outline: (o: TextObject, on: boolean): RunPatch => ({
    outline: on ? (o.style.outline ? undefined : CARD_OUTLINE) : o.style.outline ? null : undefined,
  }),
  /** A shadow on (the box's, else the one "Soft shadow" gives) or off (`null` over a box with one). */
  shadow: (o: TextObject, on: boolean): RunPatch => ({
    shadow: on ? (o.style.shadow ? undefined : CARD_SHADOW) : o.style.shadow ? null : undefined,
  }),
  lang: (o: TextObject, tag: string): RunPatch => ({
    lang: !tag || tag === (o.style.lang ?? '') ? undefined : tag,
  }),
};

/** A BCP 47 language tag as the schema bounds it (letters, digits and hyphens, at most 35). */
export function validLang(tag: string): boolean {
  return tag.length <= 35 && /^[A-Za-z]{2,8}(-[A-Za-z0-9]{1,8})*$/.test(tag);
}

/** The shortcut of a key press in the text field: Ctrl (⌘) + B, I or U. */
export function shortcutOf(e: {
  key: string;
  ctrlKey: boolean;
  metaKey: boolean;
  altKey: boolean;
  shiftKey: boolean;
}): FormatToggle | undefined {
  if (!(e.ctrlKey || e.metaKey) || e.altKey || e.shiftKey) return undefined;
  return ({ b: 'bold', i: 'italic', u: 'underline' } as const)[e.key.toLowerCase() as 'b' | 'i' | 'u'];
}

/** The next size of − / +: 4 px on, within `TEXT_SIZE`; a size beyond the range (an import) never moves the other way. */
export function steppedSize(px: number, dir: -1 | 1): number {
  return dir > 0
    ? Math.max(px, Math.min(TEXT_SIZE.max, px + TEXT_SIZE.step))
    : Math.min(px, Math.max(TEXT_SIZE.min, px - TEXT_SIZE.step));
}

/**
 * Changes the box style (no characters selected) as one undo step: `fn` of the current style; `key` names the
 * field (repeated changes of it coalesce), `overridePath` the theme overrides it marks on a themed lyric box.
 */
export type SetTextStyle = (
  fn: (s: TextStyle) => TextStyle,
  key: string,
  overridePath?: string | string[],
) => void;

/** `setStyle` for a text object through the bar's `setObj` (the undo key `style:<id>:<field>`). */
export function textObjectStyle(
  id: string,
  setObj: (fn: (x: SlideObject) => SlideObject, key?: string, overridePath?: string | string[]) => void,
): SetTextStyle {
  return (fn, key, overridePath) =>
    setObj((x) => (x.type === 'text' ? { ...x, style: fn(x.style) } : x), `style:${id}:${key}`, overridePath);
}

type HAlign = TextStyle['align'];

/** `s` aligned `align`; justification goes with it (it is stored beside `align`, and draws over it). */
export function withAlign(s: TextStyle, align: HAlign): TextStyle {
  const { justify: _, ...rest } = s;
  return { ...rest, align };
}

/** `s` in the solid colour `color`: a gradient on the text would paint over it, so it goes. */
export function withTextColor(s: TextStyle, color: Rgba): TextStyle {
  const { paint: _p, paintSpan: _s, ...rest } = s;
  return { ...rest, color };
}

/** The text controls' values and actions for `o`: the characters `range` selects, else the whole box. */
export function textFormat(props: {
  /** The text box, or a table cell's text view. */
  o: TextObject;
  range: TextRange;
  off: boolean;
  setStyle: SetTextStyle;
  /** What a selection's format goes to: the text box (its id), or a table's cell. */
  target?: TextTargetArg;
}) {
  const { o, off, setStyle, target = o.id } = props;
  const s = o.style;
  const start = Math.max(0, Math.min(o.text.length, props.range.start));
  const end = Math.max(start, Math.min(o.text.length, props.range.end));
  const selected = start < end;
  const st = barState(o, selectionStyle(o, start, end));
  const ownAligns = !!o.paras?.some((p) => p?.align);
  const sizePx = selected ? st.sizePx : s.fontSizePx;

  /** Format the selected characters; `refocus`: a button did it, so the text field gets its focus back. */
  const run = (patch: RunPatch, refocus = true) => {
    if (off || !selected) return;
    formatSelection(target, start, end, patch);
    if (refocus) refocusText(start, end);
  };
  const box = <K extends keyof TextStyle>(k: K, v: TextStyle[K]) => {
    if (!off) setStyle((x) => ({ ...x, [k]: v }), String(k), `style.${String(k)}`);
  };
  const setSize = (px: number, refocus: boolean) => {
    if (!selected) box('fontSizePx', px);
    else run({ sizeScale: px === s.fontSizePx ? undefined : px / s.fontSizePx }, refocus);
  };
  return {
    s,
    st,
    selected,
    font: selected ? (st.font ?? s.fontFamily) : s.fontFamily,
    fontMixed: selected && st.font === undefined,
    /**
     * Whole px, as a typed size shows: an imported size is stored to LibreOffice's 600 dpi (14 pt is 28.08 px) and
     * stays so until it is changed. Undefined: the selection has several.
     */
    size: sizePx === undefined ? undefined : Math.round(sizePx),
    color: selected ? (st.color ?? s.color) : s.color,
    bold: selected ? st.bold : isBold(s),
    italic: selected ? st.italic : s.fontStyle === 'italic',
    underline: selected ? st.underline : !!s.underline,
    caps: selected ? st.caps === 'all' : s.transform === 'uppercase',
    weight: selected ? st.weight : s.fontWeight,
    /** 'justify' when the text is justified; undefined when the selected paragraphs differ. */
    align: selected
      ? alignOf(o, selectionParas(o, start, end))
      : ownAligns
        ? alignOf(o, selectionParas(o, 0, o.text.length))
        : s.justify
          ? 'justify'
          : s.align,
    run,
    box,
    setFont: (f: string) => (selected ? run(valuePatch.font(o, f), false) : box('fontFamily', f)),
    setSize: (px: number) => setSize(px, false),
    stepSize(dir: -1 | 1) {
      if (off) return;
      if (sizePx !== undefined) return setSize(steppedSize(sizePx, dir), true);
      resizeSelection(target, start, end, dir > 0 ? SIZE_STEP : 1 / SIZE_STEP);
      refocusText(start, end);
    },
    toggleBold: () => (selected ? run(togglePatch('bold', o, st)) : box('fontWeight', isBold(s) ? 400 : 700)),
    toggleItalic: () =>
      selected
        ? run(togglePatch('italic', o, st))
        : box('fontStyle', s.fontStyle === 'italic' ? 'normal' : 'italic'),
    toggleUnderline: () =>
      selected ? run(togglePatch('underline', o, st)) : box('underline', s.underline ? undefined : true),
    toggleCaps: () =>
      selected
        ? run(valuePatch.caps(o, st.caps === 'all' ? 'none' : 'all'))
        : box('transform', s.transform === 'uppercase' ? 'none' : 'uppercase'),
    setWeight: (w: number) =>
      selected ? run({ fontWeight: w === s.fontWeight ? undefined : w }, false) : box('fontWeight', w),
    setColor(c: Rgba) {
      if (selected) run(valuePatch.color(o, c), false);
      else if (!off) setStyle((x) => withTextColor(x, c), 'color', ['style.color', 'style.paint']);
    },
    setAlign(a: HAlign) {
      if (off) return;
      if (selected) setParagraphs(target, start, end, alignPatch(o, a), 'align');
      // Paragraphs with an alignment of their own do not take the box's.
      else if (ownAligns) setParagraphs(target, 0, o.text.length, alignPatch(o, a), 'align');
      else setStyle((x) => withAlign(x, a), 'align', ['style.align', 'style.justify']);
    },
    clear: () => run(CLEAR_FORMATTING),
  };
}

export type TextFormat = ReturnType<typeof textFormat>;
