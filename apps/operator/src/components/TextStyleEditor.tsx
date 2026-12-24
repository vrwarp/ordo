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
import { AlignIcon, VAlignIcon } from './AlignIcons.tsx';
import { ColorField } from './ColorField.tsx';
import { heldAtStoredFit } from './fitHeld.ts';
import { Check, Field, NumberField, Select } from './fields.tsx';
import { FontPicker } from './FontPicker.tsx';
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

const FONT_SIZES = [
  { label: '24', size: 24 },
  { label: '36', size: 36 },
  { label: '48', size: 48 },
  { label: '64', size: 64 },
  { label: '80', size: 80 },
];

/**
 * Modern visual typography & projection inspector for slide text objects and themes.
 * Uses segmented controls, steppers, projection readability cards, and progressive disclosure.
 */
export function TextStyleEditor(props: {
  value: TextStyle;
  /**
   * A change of field `key`; `also` names the other fields one choice set (a contrast card sets both the
   * outline and the shadow), so a themed lyric box marks every one of them as its own.
   */
  onChange: (s: TextStyle, key: keyof TextStyle, also?: readonly (keyof TextStyle)[]) => void;
  marks?: Set<string>;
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
  onRefit?: () => void;
  /** When `'fineTune'`, omits Font/Size/Style/Align/Color rows that already live in the Scope-Aware Typography header & Floating Bar. */
  mode?: 'full' | 'fineTune';
  /**
   * Track W (WORDART_EDIT_ON): the Text look section, drawn in place of the contrast cards. Absent: the cards
   * exactly as 0.14.0.
   */
  look?: ReactNode;
}) {
  const s = props.value;
  const fineTuneOnly = props.mode === 'fineTune';
  const set = <K extends keyof TextStyle>(k: K, v: TextStyle[K]) => props.onChange({ ...s, [k]: v }, k);
  const setOpt = <K extends keyof TextStyle>(k: K, v: TextStyle[K] | undefined) =>
    props.onChange(withField(s, k, v), k);
  const boxes = props.selected?.length ? props.selected : [s];
  const overflow = boxes.every((b) => textOverflowOf(b) === textOverflowOf(boxes[0]!))
    ? textOverflowOf(boxes[0]!)
    : undefined;
  const pickOverflow = (v: TextOverflow) => {
    if (v === overflow) return;
    if (props.onOverflow) props.onOverflow(v);
    else props.onChange(withTextOverflow(s, v), 'autofit', ['overflow']);
  };
  const ins = insetsOf(s);
  const mark = (k: keyof TextStyle) =>
    props.marks?.has(`style.${k}`) ? (
      <span className="override-mark" title="Overrides the theme">
        {' '}
        ●
      </span>
    ) : null;

  const activeContrastMode =
    s.outline && s.shadow ? 'outline-shadow' : s.outline ? 'outline' : s.shadow ? 'shadow' : 'clean';

  return (
    <div className="col" style={{ gap: 14 }}>
      {!fineTuneOnly && (
        <>
          {/* 1. Font Family */}
          <div className="col" style={{ gap: 6 }}>
            <div className="row" style={{ justifyContent: 'space-between', alignItems: 'center' }}>
              <span
                className="small bold"
                style={{ letterSpacing: '0.04em', textTransform: 'uppercase', color: 'var(--fg2)' }}
              >
                Font Family{mark('fontFamily')}
              </span>
            </div>
            <FontPicker value={s.fontFamily} label="Font" onChange={(f) => set('fontFamily', f)} />
          </div>

          {/* 2. Font Size (Stepper + Slider + Presets) */}
          <div className="col" style={{ gap: 8 }}>
            <div className="row" style={{ justifyContent: 'space-between', alignItems: 'center' }}>
              <span
                className="small bold"
                style={{ letterSpacing: '0.04em', textTransform: 'uppercase', color: 'var(--fg2)' }}
              >
                Font Size{mark('fontSizePx')}
              </span>
              <div className="row" style={{ gap: 4 }}>
                {FONT_SIZES.map(({ label, size }) => (
                  <button
                    key={label}
                    type="button"
                    className={`small ${s.fontSizePx === size ? 'active' : ''}`}
                    style={{
                      padding: '2px 8px',
                      borderRadius: 6,
                      fontSize: 12,
                      fontWeight: s.fontSizePx === size ? 700 : 500,
                      background: s.fontSizePx === size ? 'var(--accent)' : 'var(--bg3)',
                      color: s.fontSizePx === size ? '#fff' : 'var(--fg)',
                      border: '1px solid var(--line)',
                      cursor: 'pointer',
                    }}
                    onClick={() => set('fontSizePx', size)}
                  >
                    {label}
                  </button>
                ))}
              </div>
            </div>
            <div className="row" style={{ gap: 10, alignItems: 'center' }}>
              <div className="stepper-box">
                <button
                  type="button"
                  aria-label="Decrease font size"
                  onClick={() => set('fontSizePx', Math.max(8, s.fontSizePx - 4))}
                >
                  −
                </button>
                <input
                  type="number"
                  aria-label="Font size in pixels"
                  value={s.fontSizePx}
                  min={8}
                  max={300}
                  onChange={(e) =>
                    set('fontSizePx', Math.max(8, Math.min(300, Number(e.target.value) || 40)))
                  }
                />
                <button
                  type="button"
                  aria-label="Increase font size"
                  onClick={() => set('fontSizePx', Math.min(300, s.fontSizePx + 4))}
                >
                  +
                </button>
              </div>
              <input
                type="range"
                min={12}
                max={160}
                step={2}
                value={s.fontSizePx}
                onChange={(e) => set('fontSizePx', Number(e.target.value))}
                style={{ flex: 1 }}
              />
            </div>
          </div>

          {/* 3. Style & Casing (Segmented Pills) */}
          <div className="col" style={{ gap: 6 }}>
            <span
              className="small bold"
              style={{ letterSpacing: '0.04em', textTransform: 'uppercase', color: 'var(--fg2)' }}
            >
              Style & Casing{mark('fontWeight')}
              {mark('fontStyle')}
              {mark('transform')}
            </span>
            <div className="segmented-bar">
              <button
                type="button"
                className={s.fontWeight >= 600 ? 'active' : ''}
                onClick={() => set('fontWeight', s.fontWeight >= 600 ? 400 : 700)}
                aria-label="Box font bold"
              >
                <b>B Bold</b>
              </button>
              <button
                type="button"
                className={s.fontStyle === 'italic' ? 'active' : ''}
                onClick={() => set('fontStyle', s.fontStyle === 'italic' ? 'normal' : 'italic')}
                aria-label="Box font oblique"
              >
                <i>I Italic</i>
              </button>
              <button
                type="button"
                className={s.transform === 'uppercase' ? 'active' : ''}
                onClick={() => set('transform', s.transform === 'uppercase' ? 'none' : 'uppercase')}
                aria-label="Box font uppercase"
              >
                AA Caps
              </button>
            </div>
          </div>

          {/* 4. Alignment (Horizontal & Vertical SVG Segmented Bars) */}
          <div className="grid2" style={{ gap: 8 }}>
            <div className="col" style={{ gap: 6 }}>
              <span
                className="small bold"
                style={{ letterSpacing: '0.04em', textTransform: 'uppercase', color: 'var(--fg2)' }}
              >
                Align{mark('align')}
              </span>
              <div className="segmented-bar">
                {(['left', 'center', 'right'] as const).map((a) => (
                  <button
                    key={a}
                    type="button"
                    className={s.align === a ? 'active' : ''}
                    onClick={() => set('align', a)}
                    aria-label={`Align ${a}`}
                  >
                    <AlignIcon align={a} />
                  </button>
                ))}
              </div>
            </div>
            <div className="col" style={{ gap: 6 }}>
              <span
                className="small bold"
                style={{ letterSpacing: '0.04em', textTransform: 'uppercase', color: 'var(--fg2)' }}
              >
                Vertical{mark('valign')}
              </span>
              <div className="segmented-bar">
                {(['top', 'middle', 'bottom'] as const).map((v) => (
                  <button
                    key={v}
                    type="button"
                    className={s.valign === v ? 'active' : ''}
                    onClick={() => set('valign', v)}
                    aria-label={`Vertical align ${v}`}
                  >
                    <VAlignIcon valign={v} />
                  </button>
                ))}
              </div>
            </div>
          </div>

          {/* 5. Unified Text Color Pill (opens HSV + Alpha + Deck & Theme Swatches) */}
          <div className="prop-line">
            <span className="prop-line-label">Text Color{mark('color')}</span>
            <ColorField value={s.color} onChange={(color) => set('color', color)} />
          </div>
        </>
      )}

      {/* 6. Projection Contrast & Legibility Cards (track W: the Text look section instead) */}
      {props.look}
      {!props.look && (
        <div className="col" style={{ gap: 8 }}>
          <div className="col" style={{ gap: 2 }}>
            <span
              className="small bold"
              style={{ letterSpacing: '0.04em', textTransform: 'uppercase', color: 'var(--fg2)' }}
            >
              Projection Contrast & Readability{mark('outline')}
              {mark('shadow')}
            </span>
            <span className="muted" style={{ fontSize: 11 }}>
              Optimized for auditorium screens and motion video backgrounds.
            </span>
          </div>
          <div
            style={{
              display: 'grid',
              gridTemplateColumns: 'repeat(2, minmax(0, 1fr))',
              gap: 8,
              width: '100%',
              boxSizing: 'border-box',
            }}
          >
            <button
              type="button"
              className={`contrast-card-btn ${activeContrastMode === 'clean' ? 'active' : ''}`}
              onClick={() =>
                props.onChange({ ...s, outline: undefined, shadow: undefined }, 'outline', ['shadow'])
              }
            >
              <span
                style={{
                  fontSize: 13.5,
                  fontWeight: 700,
                  color: '#fff',
                  textAlign: 'center',
                  lineHeight: 1.2,
                }}
              >
                Clean Text
              </span>
              <span className="muted small" style={{ fontSize: 10.5, textAlign: 'center' }}>
                No stroke or shadow
              </span>
            </button>

            <button
              type="button"
              className={`contrast-card-btn ${activeContrastMode === 'shadow' ? 'active' : ''}`}
              onClick={() =>
                props.onChange(
                  {
                    ...s,
                    outline: undefined,
                    shadow: { dx: 0, dy: 4, blur: 12, color: { r: 0, g: 0, b: 0, a: 0.7 } },
                  },
                  'shadow',
                  ['outline'],
                )
              }
            >
              <span
                style={{
                  fontSize: 13.5,
                  fontWeight: 700,
                  color: '#fff',
                  textAlign: 'center',
                  lineHeight: 1.2,
                  textShadow: '0 4px 10px rgba(0,0,0,0.8)',
                }}
              >
                Soft Shadow
              </span>
              <span className="muted small" style={{ fontSize: 10.5, textAlign: 'center' }}>
                Natural depth
              </span>
            </button>

            <button
              type="button"
              className={`contrast-card-btn ${activeContrastMode === 'outline' ? 'active' : ''}`}
              onClick={() =>
                props.onChange(
                  {
                    ...s,
                    outline: { width: 4, color: { r: 0, g: 0, b: 0, a: 1 } },
                    shadow: undefined,
                  },
                  'outline',
                  ['shadow'],
                )
              }
            >
              <span
                style={{
                  fontSize: 13.5,
                  fontWeight: 700,
                  color: '#fff',
                  textAlign: 'center',
                  lineHeight: 1.2,
                }}
              >
                Outline (Church)
              </span>
              <span className="muted small" style={{ fontSize: 10.5, textAlign: 'center' }}>
                Sharp on bright screens
              </span>
            </button>

            <button
              type="button"
              className={`contrast-card-btn ${activeContrastMode === 'outline-shadow' ? 'active' : ''}`}
              onClick={() =>
                props.onChange(
                  {
                    ...s,
                    outline: { width: 4, color: { r: 0, g: 0, b: 0, a: 1 } },
                    shadow: { dx: 0, dy: 4, blur: 12, color: { r: 0, g: 0, b: 0, a: 0.7 } },
                  },
                  'outline',
                  ['shadow'],
                )
              }
            >
              <span
                style={{
                  fontSize: 13.5,
                  fontWeight: 700,
                  color: '#fff',
                  textAlign: 'center',
                  lineHeight: 1.2,
                  textShadow: '0 4px 10px rgba(0,0,0,0.8)',
                }}
              >
                Outline + Shadow
              </span>
              <span className="muted small" style={{ fontSize: 10.5, textAlign: 'center' }}>
                Maximum contrast
              </span>
            </button>
          </div>

          {/* Outline Fine-Tuning when Outline is active */}
          {s.outline && (
            <div
              className="col"
              style={{
                gap: 8,
                background: 'var(--bg3)',
                padding: '10px 12px',
                borderRadius: 8,
                border: '1px solid var(--line)',
              }}
            >
              <div className="row" style={{ justifyContent: 'space-between', alignItems: 'center' }}>
                <span className="small bold">Outline Thickness ({s.outline.width} px)</span>
                <div className="row" style={{ gap: 4 }}>
                  {[2, 4, 6, 8].map((w) => (
                    <button
                      key={w}
                      type="button"
                      className={`small ${s.outline?.width === w ? 'active' : ''}`}
                      style={{
                        padding: '2px 6px',
                        borderRadius: 4,
                        fontSize: 11,
                        background: s.outline?.width === w ? 'var(--accent)' : 'transparent',
                        color: s.outline?.width === w ? '#fff' : 'var(--fg)',
                        border: '1px solid var(--line)',
                        cursor: 'pointer',
                      }}
                      onClick={() => set('outline', { ...s.outline!, width: w })}
                    >
                      {w}px
                    </button>
                  ))}
                </div>
              </div>
              <input
                type="range"
                min={1}
                max={16}
                step={0.5}
                value={s.outline.width}
                onChange={(e) => set('outline', { ...s.outline!, width: Number(e.target.value) })}
              />
            </div>
          )}
        </div>
      )}

      {/* 7. Advanced Typography, Insets & Text Box Properties */}
      <div
        className="col"
        style={{
          background: 'var(--bg3)',
          border: '1px solid var(--line)',
          borderRadius: 8,
          padding: '10px 12px',
          gap: 12,
        }}
      >
        <span
          className="small bold"
          style={{
            fontSize: 12,
            letterSpacing: '0.04em',
            textTransform: 'uppercase',
            color: 'var(--fg2)',
          }}
        >
          Fine-tune & Insets
        </span>
        <div className="col" style={{ gap: 12, marginTop: 12 }}>
          {/* Spacing Controls */}
          <div className="grid2" style={{ gap: 8 }}>
            <label className="col" style={{ gap: 3 }}>
              <span className="small muted">
                Line height{mark('lineHeight')} ({s.lineHeight ?? 1.2})
              </span>
              <input
                type="range"
                min={0.8}
                max={2.5}
                step={0.05}
                value={s.lineHeight ?? 1.2}
                onChange={(e) => set('lineHeight', Number(e.target.value))}
              />
            </label>
            <label className="col" style={{ gap: 3 }}>
              <span className="small muted">
                Letter sp.{mark('letterSpacing')} ({s.letterSpacing ?? 0} px)
              </span>
              <input
                type="range"
                min={-2}
                max={12}
                step={0.5}
                value={s.letterSpacing ?? 0}
                onChange={(e) => set('letterSpacing', Number(e.target.value))}
              />
            </label>
          </div>

          <Select
            label={<>Exact Font Weight{mark('fontWeight')}</>}
            value={String(s.fontWeight)}
            options={['100', '200', '300', '400', '500', '600', '700', '800', '900']}
            onChange={(v) => set('fontWeight', Number(v))}
          />

          {!props.box && (
            <NumberField
              label={<>Padding{mark('padding')}</>}
              value={s.padding}
              min={0}
              onChange={(v) => set('padding', v)}
              width={70}
            />
          )}

          {/* Text Box Container Properties */}
          {props.box && (
            <div
              className="col"
              role="group"
              aria-label="Text box"
              style={{ gap: 10, borderTop: '1px solid var(--line)', paddingTop: 10 }}
            >
              <span
                className="small bold"
                style={{ textTransform: 'uppercase', letterSpacing: '0.04em', color: 'var(--fg2)' }}
              >
                Text box
              </span>
              <div className="col" style={{ gap: 4 }}>
                <span className="small muted">
                  {TEXT_OVERFLOW_LABEL}
                  {mark('autofit') ?? mark('overflow')}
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
                    onClick={props.onRefit}
                  >
                    Re-fit text
                  </button>
                  <span className="muted small">
                    {s.fitScale && boxes.length === 1
                      ? `Shrunk to ${Math.round(s.fitScale.font * 100)} %, kept while the text fits. Re-fit sizes it again from full size.`
                      : boxes.length === 1 && canRefit(s) && heldAtStoredFit(s)
                        ? 'Drawn at full size, as PowerPoint draws the file. Re-fit sizes it to the box.'
                        : boxes.some((b) => b.fitScale)
                          ? 'Kept at their sizes while the text fits. Re-fit sizes them again from full size.'
                          : 'Shrunk as far as the text needs.'}
                  </span>
                </div>
              )}
              <Check
                label={<>Wrap lines{mark('wrap')}</>}
                value={s.wrap !== false}
                onChange={(on) => setOpt('wrap', on ? undefined : false)}
              />
              <div className="grid2" style={{ gap: 6 }}>
                {(
                  [
                    ['l', 'Inset left'],
                    ['t', 'Inset top'],
                    ['r', 'Inset right'],
                    ['b', 'Inset bottom'],
                  ] as const
                ).map(([side, label]) => (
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
                    onChange={(v) => props.onChange(withInset(s, side, v), 'insets')}
                  />
                ))}
              </div>
              <div className="grid2" style={{ gap: 8 }}>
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
                <Select
                  label={<>Line spacing model{mark('lineModel')}</>}
                  value={s.lineModel ?? 'ordo'}
                  options={[
                    { value: 'ordo', label: 'ordo' },
                    { value: 'office', label: 'PowerPoint' },
                  ]}
                  onChange={(v) => setOpt('lineModel', v === 'ordo' ? undefined : v)}
                />
              </div>
              <FallbackFontField
                label={<>Fallback font{mark('fallbackFonts')}</>}
                value={s.fallbackFonts?.[0] ?? ''}
                onChange={(f) => props.onChange(withFallback(s, f), 'fallbackFonts')}
              />
            </div>
          )}

          {/* Shadow & Background Fine-Tuning */}
          {s.shadow && (
            <div className="col" style={{ gap: 6, borderTop: '1px solid var(--line)', paddingTop: 10 }}>
              <span className="small bold">Shadow Fine-Tuning</span>
              <div className="grid3" style={{ gap: 6 }}>
                <NumberField
                  label="dx"
                  value={s.shadow.dx}
                  onChange={(dx) => set('shadow', { ...s.shadow!, dx })}
                  width={60}
                />
                <NumberField
                  label="dy"
                  value={s.shadow.dy}
                  onChange={(dy) => set('shadow', { ...s.shadow!, dy })}
                  width={60}
                />
                <NumberField
                  label="Blur"
                  value={s.shadow.blur}
                  min={0}
                  onChange={(blur) => set('shadow', { ...s.shadow!, blur })}
                  width={60}
                />
              </div>
              <ColorField
                value={s.shadow.color}
                onChange={(color) => set('shadow', { ...s.shadow!, color })}
              />
            </div>
          )}

          <div className="col" style={{ gap: 6, borderTop: '1px solid var(--line)', paddingTop: 10 }}>
            <div className="prop-line">
              <span className="prop-line-label">Backplate fill{mark('fill')}</span>
              {s.fill ? (
                <div className="row" style={{ gap: 6, alignItems: 'center' }}>
                  <ColorField value={s.fill.color} onChange={(color) => set('fill', { ...s.fill!, color })} />
                  <button
                    type="button"
                    className="small prop-toggle-btn"
                    aria-label="Remove backplate fill"
                    title="Remove backplate fill"
                    onClick={() => set('fill', undefined)}
                  >
                    −
                  </button>
                </div>
              ) : (
                <button
                  type="button"
                  className="small prop-toggle-btn"
                  aria-label="Add backplate fill"
                  title="Add backplate fill behind text"
                  onClick={() => set('fill', { color: { r: 0, g: 0, b: 0, a: 0.55 }, radius: 12 })}
                >
                  +
                </button>
              )}
            </div>
            {s.fill && (
              <NumberField
                label="Backplate radius"
                value={s.fill.radius}
                min={0}
                onChange={(radius) => set('fill', { ...s.fill!, radius })}
                width={64}
                suffix="px"
              />
            )}
          </div>
        </div>
      </div>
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
      <select value={props.value} onChange={(e) => props.onChange(e.target.value)} style={{ maxWidth: 220 }}>
        <option value="">None</option>
        {families.map((f) => (
          <option key={f} value={f}>
            {f}
          </option>
        ))}
      </select>
    </Field>
  );
}
