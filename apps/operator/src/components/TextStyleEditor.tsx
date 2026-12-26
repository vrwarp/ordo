import {
  canRefit,
  TEXT_OVERFLOW_LABEL,
  TEXT_OVERFLOW_OPTIONS,
  type TextOverflow,
  type TextStyle,
  textOverflowOf,
  withTextOverflow,
} from '@ordo/domain';
import { type ReactNode, useContext } from 'react';
import {
  CARD_BOX,
  CARD_OUTLINE,
  CARD_SHADOW,
  isBold,
  LETTER_SPACING,
  LINE_HEIGHT,
  OUTLINE_WIDTH,
  TEXT_SIZE,
} from '../lib/textValues.ts';
import { AlignIcon, VAlignIcon } from './AlignIcons.tsx';
import { ColorField } from './ColorField.tsx';
import { heldAtStoredFit } from './fitHeld.ts';
import { Check, Field, NumberField, Select } from './fields.tsx';
import { FontPicker } from './FontPicker.tsx';
import { fontWeightOptions } from './fontWeights.ts';
import { Icon } from './Icons.tsx';
import { OverrideMark } from './OverrideMark.tsx';
import { Radios } from './Radios.tsx';
import { fontFamilies } from '../services/fonts.ts';
import { DeckSwatchesSource } from './deckSwatches.ts';
import { useLibrary } from '../state/library.ts';

/** The four sides of a text box's insets. */
export type InsetSide = 'l' | 't' | 'r' | 'b';

/** `s` with `k` set to `v`, or without `k` when `v` is undefined (the field's default). */
export function withField<K extends keyof TextStyle>(
  s: TextStyle,
  k: K,
  v: TextStyle[K] | undefined,
): TextStyle {
  if (v !== undefined) return { ...s, [k]: v };
  if (!(k in s)) return s;
  const { [k]: _, ...rest } = s;
  return rest as TextStyle;
}

/** The space between the box and its text on each side: `insets`, else `padding` on every side. */
export function insetsOf(s: TextStyle): { l: number; t: number; r: number; b: number } {
  const p = s.padding;
  return s.insets ?? { l: p, t: p, r: p, b: p };
}

/**
 * `s` with one inset set: the four become `insets` (which replace `padding` where they exist), and `padding`
 * becomes the smallest of them, the closest legacy value (design/27 §3.2), so an older build still draws the
 * text inside the box.
 */
export function withInset(s: TextStyle, side: InsetSide, v: number): TextStyle {
  const insets = { ...insetsOf(s), [side]: Math.max(0, v) };
  return { ...s, insets, padding: Math.min(insets.l, insets.t, insets.r, insets.b) };
}

/**
 * `s` with its fallback font (the first of `fallbackFonts`: the face tried for characters the box's font
 * lacks, a bilingual congregation's second script) set to `family`, or removed for ''. The other fallbacks
 * stay after it.
 */
export function withFallback(s: TextStyle, family: string): TextStyle {
  const rest = (s.fallbackFonts ?? []).slice(1).filter((f) => f !== family);
  const list = family ? [family, ...rest].slice(0, 8) : rest;
  return withField(s, 'fallbackFonts', list.length ? list : undefined);
}

/** The sizes one press away. */
const FONT_SIZES = [24, 36, 48, 64, 80];
const OUTLINE_SIZES = [2, 4, 6, 8];

/** The readability cards: the four looks they are, what each does for the text. */
const CONTRAST_CARDS: readonly (Pick<TextStyle, 'outline' | 'shadow'> & {
  id: 'clean' | 'shadow' | 'outline' | 'both';
  label: string;
  hint: string;
})[] = [
  { id: 'clean', label: 'Clean', hint: 'No outline or shadow' },
  { id: 'shadow', label: 'Soft shadow', hint: 'Natural depth', shadow: CARD_SHADOW },
  { id: 'outline', label: 'Outline', hint: 'Sharp on bright screens', outline: CARD_OUTLINE },
  {
    id: 'both',
    label: 'Outline + shadow',
    hint: 'Maximum contrast',
    outline: CARD_OUTLINE,
    shadow: CARD_SHADOW,
  },
];

const SIDES: readonly [InsetSide, string][] = [
  ['l', 'Inset left'],
  ['r', 'Inset right'],
  ['t', 'Inset top'],
  ['b', 'Inset bottom'],
];

/**
 * How a text looks, field by field: a slide's text box (its fine tuning, with `box`), a look's text and the notes
 * on the stage display.
 */
export function TextStyleEditor(props: {
  value: TextStyle;
  /**
   * A change of field `key`; `also` names the other fields one choice set (a contrast card sets both the
   * outline and the shadow), so a themed lyric box marks every one of them as its own.
   */
  onChange: (s: TextStyle, key: keyof TextStyle, also?: readonly (keyof TextStyle)[]) => void;
  marks?: ReadonlySet<string>;
  /** Show the text box options (the Object panel). */
  box?: boolean;
  /**
   * With `box`, the styles of every selected text box when there are several: 'Text overflow' shows what they
   * share (nothing when they differ) and `onOverflow` sets it on all of them; every other field is `value`'s.
   */
  selected?: readonly TextStyle[];
  /** A pick of 'Text overflow' (default: `onChange` with both of its fields). */
  onOverflow?: (v: TextOverflow) => void;
  /** 'Re-fit text'; the button is disabled without it (read-only) or without a stored fit scale. */
  /** Beside its name: that the text does not fit. */
  overflowHint?: ReactNode;
  onRefit?: () => void;
  /** `'fineTune'`: without the fields the Typography card above it has (font, size, style, weight, align, color). */
  mode?: 'full' | 'fineTune';
  /**
   * Track W (WORDART_EDIT_ON): the Text look section, drawn in place of the contrast cards, the shadow and the box
   * behind the text, which are its Options.
   */
  look?: ReactNode;
}) {
  const s = props.value;
  const full = props.mode !== 'fineTune';
  const set = <K extends keyof TextStyle>(k: K, v: TextStyle[K]) => props.onChange({ ...s, [k]: v }, k);
  const setOpt = <K extends keyof TextStyle>(k: K, v: TextStyle[K] | undefined) =>
    props.onChange(withField(s, k, v), k);
  const boxes = props.selected?.length ? props.selected : [s];
  const heldAlone = boxes.length === 1 && canRefit(s) && heldAtStoredFit(s);
  const overflow = boxes.every((b) => textOverflowOf(b) === textOverflowOf(boxes[0]!))
    ? textOverflowOf(boxes[0]!)
    : undefined;
  const pickOverflow = (v: TextOverflow) => {
    if (v === overflow) return;
    if (props.onOverflow) props.onOverflow(v);
    else props.onChange(withTextOverflow(s, v), 'autofit', ['overflow']);
  };
  const ins = insetsOf(s);
  /** The override dot when any of `keys` is the box's own. */
  const mark = (...keys: (keyof TextStyle)[]) =>
    keys.some((k) => props.marks?.has(`style.${k}`)) ? <OverrideMark /> : null;
  const card = s.outline ? (s.shadow ? 'both' : 'outline') : s.shadow ? 'shadow' : 'clean';

  return (
    <div className="col" style={{ gap: 14 }}>
      {full && (
        <>
          <div className="col" style={{ gap: 6 }}>
            <h4>Font{mark('fontFamily')}</h4>
            <FontPicker value={s.fontFamily} label="Font" onChange={(f) => set('fontFamily', f)} />
          </div>

          <div className="col" style={{ gap: 6 }}>
            <h4>Size{mark('fontSizePx')}</h4>
            <div className="segmented-bar" role="group" aria-label="Sizes">
              {FONT_SIZES.map((size) => (
                <button
                  key={size}
                  type="button"
                  className={s.fontSizePx === size ? 'active' : ''}
                  aria-pressed={s.fontSizePx === size}
                  onClick={() => set('fontSizePx', size)}
                >
                  {size}
                </button>
              ))}
            </div>
            <NumberField
              ariaLabel="Size"
              value={s.fontSizePx}
              {...TEXT_SIZE}
              stepper
              suffix="px"
              onChange={(v) => set('fontSizePx', v)}
            />
          </div>

          <div className="col" style={{ gap: 6 }}>
            <h4>Style{mark('fontWeight', 'fontStyle', 'transform')}</h4>
            <div className="segmented-bar" role="group" aria-label="Style">
              <button
                type="button"
                className={isBold(s) ? 'active' : ''}
                aria-pressed={isBold(s)}
                onClick={() => set('fontWeight', isBold(s) ? 400 : 700)}
              >
                <b>Bold</b>
              </button>
              <button
                type="button"
                className={s.fontStyle === 'italic' ? 'active' : ''}
                aria-pressed={s.fontStyle === 'italic'}
                onClick={() => set('fontStyle', s.fontStyle === 'italic' ? 'normal' : 'italic')}
              >
                <i>Italic</i>
              </button>
              <button
                type="button"
                className={s.transform === 'uppercase' ? 'active' : ''}
                aria-pressed={s.transform === 'uppercase'}
                onClick={() => set('transform', s.transform === 'uppercase' ? 'none' : 'uppercase')}
              >
                All caps
              </button>
            </div>
            <Select
              label="Font weight"
              value={String(s.fontWeight)}
              options={fontWeightOptions(s.fontWeight)}
              onChange={(v) => set('fontWeight', Number(v))}
            />
          </div>

          <div className="grid2" style={{ gap: 8 }}>
            <div className="col" style={{ gap: 6 }}>
              <h4>Align{mark('align')}</h4>
              <div className="segmented-bar">
                {(['left', 'center', 'right'] as const).map((a) => (
                  <button
                    key={a}
                    type="button"
                    className={s.align === a ? 'active' : ''}
                    aria-pressed={s.align === a}
                    onClick={() => set('align', a)}
                    aria-label={`Align ${a}`}
                    title={`Align ${a}`}
                  >
                    <AlignIcon align={a} />
                  </button>
                ))}
              </div>
            </div>
            <div className="col" style={{ gap: 6 }}>
              <h4>Vertical{mark('valign')}</h4>
              <div className="segmented-bar">
                {(['top', 'middle', 'bottom'] as const).map((v) => (
                  <button
                    key={v}
                    type="button"
                    className={s.valign === v ? 'active' : ''}
                    aria-pressed={s.valign === v}
                    onClick={() => set('valign', v)}
                    aria-label={`Vertical align ${v}`}
                    title={`Vertical align ${v}`}
                  >
                    <VAlignIcon valign={v} />
                  </button>
                ))}
              </div>
            </div>
          </div>

          <div className="prop-line">
            <span className="prop-line-label">Text color{mark('color')}</span>
            <ColorField value={s.color} onChange={(color) => set('color', color)} />
          </div>
        </>
      )}

      {props.look ?? (
        <div className="col" style={{ gap: 8 }}>
          <h4>Contrast{mark('outline', 'shadow')}</h4>
          <div className="grid2" style={{ gap: 8 }}>
            {CONTRAST_CARDS.map((c) => {
              const { outline, shadow } = c;
              return (
                <button
                  key={c.id}
                  type="button"
                  className={`contrast-card-btn ${card === c.id ? 'active' : ''}`}
                  aria-pressed={card === c.id}
                  onClick={() => props.onChange({ ...s, outline, shadow }, 'outline', ['shadow'])}
                >
                  <span
                    style={{
                      fontSize: 13.5,
                      fontWeight: 700,
                      color: '#fff',
                      textAlign: 'center',
                      lineHeight: 1.2,
                      textShadow: shadow ? '0 4px 10px rgba(0,0,0,0.8)' : undefined,
                    }}
                  >
                    {c.label}
                  </span>
                  <span className="muted small" style={{ fontSize: 10.5, textAlign: 'center' }}>
                    {c.hint}
                  </span>
                </button>
              );
            })}
          </div>
          {s.outline && (
            <div className="col" style={{ gap: 6 }}>
              <span className="small muted">Outline width</span>
              <div className="segmented-bar" role="group" aria-label="Outline widths">
                {OUTLINE_SIZES.map((w) => (
                  <button
                    key={w}
                    type="button"
                    className={s.outline?.width === w ? 'active' : ''}
                    aria-pressed={s.outline?.width === w}
                    onClick={() => set('outline', { ...s.outline!, width: w })}
                  >
                    {w}
                  </button>
                ))}
              </div>
              <NumberField
                ariaLabel="Outline width"
                value={s.outline.width}
                min={1}
                max={OUTLINE_WIDTH.max}
                step={OUTLINE_WIDTH.step}
                stepper
                suffix="px"
                onChange={(width) => set('outline', { ...s.outline!, width })}
              />
            </div>
          )}
        </div>
      )}

      <div
        className="col"
        role={props.box ? 'group' : undefined}
        aria-label={props.box ? 'Text box' : undefined}
        style={{ gap: 10 }}
      >
        <h4>{props.box ? 'Text box' : 'Spacing'}</h4>
        <div className="grid2" style={{ gap: 8 }}>
          <label className="col" style={{ gap: 3 }}>
            <span className="small muted">
              Line height{mark('lineHeight')} ({s.lineHeight ?? LINE_HEIGHT.default})
            </span>
            <input
              type="range"
              min={LINE_HEIGHT.min}
              max={LINE_HEIGHT.max}
              step={LINE_HEIGHT.step}
              value={s.lineHeight ?? LINE_HEIGHT.default}
              onChange={(e) => set('lineHeight', Number(e.target.value))}
            />
          </label>
          <label className="col" style={{ gap: 3 }}>
            <span className="small muted">
              Letter spacing{mark('letterSpacing')} ({s.letterSpacing ?? 0} px)
            </span>
            <input
              type="range"
              {...LETTER_SPACING}
              value={s.letterSpacing ?? 0}
              onChange={(e) => set('letterSpacing', Number(e.target.value))}
            />
          </label>
        </div>

        {!props.box && (
          <NumberField
            label={<>Padding{mark('padding')}</>}
            value={s.padding}
            min={0}
            suffix="px"
            onChange={(v) => set('padding', v)}
            width={70}
          />
        )}

        {props.box && (
          <>
            <div className="col" style={{ gap: 4 }}>
              <span className="row small muted">
                <span>
                  {TEXT_OVERFLOW_LABEL}
                  {mark('autofit', 'overflow')}
                </span>
                {props.overflowHint}
              </span>
              <Radios
                bar
                label={TEXT_OVERFLOW_LABEL}
                value={overflow}
                options={TEXT_OVERFLOW_OPTIONS}
                onChange={pickOverflow}
              />
            </div>
            {overflow === 'shrink' && (
              <div className="row wrap" style={{ gap: 6 }}>
                <button
                  type="button"
                  className="small"
                  disabled={!props.onRefit || !boxes.some((b) => canRefit(b))}
                  title="Size the text again from its full size"
                  onClick={props.onRefit}
                >
                  Re-fit text
                </button>
                {(boxes.some((b) => b.fitScale) || heldAlone) && (
                  <span className="muted small">
                    {s.fitScale && boxes.length === 1
                      ? `Shrunk to ${Math.round(s.fitScale.font * 100)}%, kept while the text fits. Re-fit sizes it again from full size.`
                      : heldAlone
                        ? 'Drawn at full size, as PowerPoint draws the file. Re-fit sizes it to the box.'
                        : 'Kept at their sizes while the text fits. Re-fit sizes them again from full size.'}
                  </span>
                )}
              </div>
            )}
            <Check
              label={<>Wrap lines{mark('wrap')}</>}
              value={s.wrap !== false}
              onChange={(on) => setOpt('wrap', on ? undefined : false)}
            />
            <div className="grid2" style={{ gap: 6 }}>
              {SIDES.map(([side, label]) => (
                <NumberField
                  key={side}
                  label={
                    <>
                      {label}
                      {mark('insets')}
                    </>
                  }
                  value={ins[side]}
                  min={0}
                  suffix="px"
                  onChange={(v) => props.onChange(withInset(s, side, v), 'insets')}
                />
              ))}
            </div>
            <Select
              label={<>Direction{mark('direction')}</>}
              value={s.direction ?? 'auto'}
              options={[
                { value: 'auto', label: 'Auto' },
                { value: 'ltr', label: 'Left to right' },
                { value: 'rtl', label: 'Right to left' },
              ]}
              onChange={(v) => setOpt('direction', v === 'auto' ? undefined : v)}
            />
            <FallbackFontField
              label={<>Fallback font{mark('fallbackFonts')}</>}
              value={s.fallbackFonts?.[0] ?? ''}
              onChange={(f) => props.onChange(withFallback(s, f), 'fallbackFonts')}
            />
            <Select
              label={<>Line spacing like{mark('lineModel')}</>}
              value={s.lineModel ?? 'ordo'}
              options={[
                { value: 'ordo', label: 'ordo' },
                { value: 'office', label: 'PowerPoint' },
              ]}
              onChange={(v) => setOpt('lineModel', v === 'ordo' ? undefined : v)}
            />
          </>
        )}
      </div>

      {!props.look && (
        <>
          <div className="col" style={{ gap: 6 }}>
            <h4>Box{mark('fill')}</h4>
            <div className="row" style={{ gap: 6 }}>
              {s.fill ? (
                <>
                  <ColorField value={s.fill.color} onChange={(color) => set('fill', { ...s.fill!, color })} />
                  <button
                    type="button"
                    className="small prop-toggle-btn"
                    aria-label="Remove box"
                    title="Remove box"
                    onClick={() => set('fill', undefined)}
                  >
                    <Icon name="minus" />
                  </button>
                </>
              ) : (
                <button
                  type="button"
                  className="small prop-toggle-btn"
                  aria-label="Add box"
                  title="Add a box behind the text"
                  onClick={() => set('fill', CARD_BOX)}
                >
                  <Icon name="plus" />
                </button>
              )}
            </div>
            {s.fill && (
              <NumberField
                label="Corner radius"
                value={s.fill.radius}
                min={0}
                onChange={(radius) => set('fill', { ...s.fill!, radius })}
                width={64}
                suffix="px"
              />
            )}
          </div>

          {s.shadow && (
            <div className="col" style={{ gap: 6 }}>
              <h4>Shadow{mark('shadow')}</h4>
              <div className="grid3" style={{ gap: 6 }}>
                {(
                  [
                    ['dx', 'Right'],
                    ['dy', 'Down'],
                    ['blur', 'Softness'],
                  ] as const
                ).map(([k, label]) => (
                  <NumberField
                    key={k}
                    label={label}
                    value={s.shadow![k]}
                    min={k === 'blur' ? 0 : undefined}
                    suffix="px"
                    onChange={(v) => set('shadow', { ...s.shadow!, [k]: v })}
                    width={60}
                  />
                ))}
              </div>
              <ColorField
                value={s.shadow.color}
                onChange={(color) => set('shadow', { ...s.shadow!, color })}
              />
            </div>
          )}
        </>
      )}
    </div>
  );
}

/**
 * The fallback font of a box: None, or a family of the library (or the one set), for the characters the
 * box's font does not have (a Hebrew, Arabic, Korean or Chinese line in a Latin box).
 */
export function FallbackFontField(props: {
  label: ReactNode;
  value: string;
  onChange: (family: string) => void;
}) {
  const fonts = useLibrary((st) => st.data.fonts);
  const families = fontFamilies(fonts, useContext(DeckSwatchesSource)?.presentation?.id);
  if (props.value && !families.includes(props.value)) families.unshift(props.value);
  return (
    <Field label={props.label} hint="For characters the font does not have, such as a second language.">
      <Select
        ariaLabel="Fallback font"
        value={props.value}
        options={[{ value: '', label: 'None' }, ...families.map((f) => ({ value: f, label: f }))]}
        onChange={props.onChange}
        style={{ maxWidth: 220 }}
      />
    </Field>
  );
}
