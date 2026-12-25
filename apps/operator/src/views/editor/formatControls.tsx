import { type MouseEvent, type ReactNode, useEffect, useState } from 'react';
import { NumberField } from '../../components/fields.tsx';
import { Icon } from '../../components/Icons.tsx';
import { keepFocus } from '../../components/Radios.tsx';
import { TEXT_SIZE } from './textLooks.ts';

/*
 * Small controls shared by the text controls and the paragraph strip (M4 item C), built from the design
 * system's classes (`button.small`, `.on`, `label.field`, `.row`), so they get its 44 px targets and 16 px
 * inputs under a coarse pointer (styles.css) and no new styles:
 * - `Toggle`: a toggle button with `aria-pressed` (true, false or 'mixed') and an accessible name;
 * - `SizeField`: the font size, typed or stepped;
 * - `MixedNumber`: a labelled number field that shows 'Mixed' when the selection's values differ.
 * Buttons keep the text field's focus under a mouse or a finger (their mousedown does not take it), so the
 * textarea's selection stays visible while a volunteer formats it.
 */

/** The text field the text controls and the paragraph strip work on (ObjectPanel's textarea). */
export const TEXT_FIELD_ID = 'ordo-text-editor';

/** The text field, when it is on the page. */
export function textField(): HTMLTextAreaElement | null {
  if (typeof document === 'undefined') return null;
  const el = document.getElementById(TEXT_FIELD_ID);
  return el instanceof HTMLTextAreaElement ? el : null;
}

/** Give the text field its focus and the selection `[start, end)` back (after a format button). */
export function refocusText(start: number, end: number): void {
  const el = textField();
  if (!el || el.disabled) return;
  if (document.activeElement !== el) el.focus({ preventScroll: true });
  if (el.selectionStart !== start || el.selectionEnd !== end) el.setSelectionRange(start, end);
}

/** A toggle button: pressed, not pressed, or mixed (the selection has both). */
export function Toggle(props: {
  /** The accessible name (the visible content may be a letter: B, I, U). */
  label: string;
  pressed: boolean | 'mixed';
  disabled?: boolean;
  /** Its tooltip: why it is off, else its name. */
  title?: string;
  onPress: () => void;
  children: ReactNode;
  /** ed1 EO-2: the stored path the toggle writes (`data-field`); absent, no attribute. */
  field?: string;
}) {
  return (
    <button
      type="button"
      data-field={props.field}
      className={`small${props.pressed === true ? ' on' : ''}`}
      aria-label={props.label}
      aria-pressed={props.pressed}
      title={props.title ?? props.label}
      disabled={props.disabled}
      onMouseDown={keepFocus}
      onClick={props.onPress}
    >
      {props.children}
    </button>
  );
}

/** A value between − and + (`name`: 'level' gives 'Decrease level'); a press keeps the text field's focus. */
export function Stepper(props: {
  name: string;
  /** What the value reads as. */
  shown: string;
  atMin?: boolean;
  atMax?: boolean;
  onStep: (dir: -1 | 1) => void;
  /** ed1 EO-2: the stored path written (`data-field`); absent, no attribute. */
  field?: string;
}) {
  const step = (dir: -1 | 1, label: string, end: boolean | undefined) => (
    <button
      type="button"
      className="small"
      aria-label={label}
      title={label}
      disabled={end}
      onMouseDown={keepFocus}
      onClick={() => props.onStep(dir)}
    >
      <Icon name={dir > 0 ? 'plus' : 'minus'} size={12} />
    </button>
  );
  return (
    <span className="row" style={{ gap: 4 }} data-field={props.field}>
      {step(-1, `Decrease ${props.name}`, props.atMin)}
      <span className="small" aria-live="polite">
        {props.shown}
      </span>
      {step(1, `Increase ${props.name}`, props.atMax)}
    </span>
  );
}

/**
 * The font size of the box or of the selected characters: a field for an exact one (whole px, 'Mixed' for several)
 * between − and +.
 */
export function SizeField(props: {
  size: number | undefined;
  disabled?: boolean;
  /** In the floating bar. */
  compact?: boolean;
  onSize: (px: number) => void;
  onStep: (dir: -1 | 1) => void;
  /** ed1 EO-2: the stored path written (`data-field`); absent, no attribute. */
  field?: string;
}) {
  // A press keeps the text field's focus; one from the size field itself leaves it, so that a typed size is set first.
  const down = (e: MouseEvent<HTMLElement>) => {
    if (!e.currentTarget.parentElement?.contains(document.activeElement)) e.preventDefault();
  };
  const step = (dir: -1 | 1, label: string) => (
    <button
      type="button"
      aria-label={label}
      title={label}
      disabled={props.disabled}
      onMouseDown={down}
      onClick={() => props.onStep(dir)}
    >
      <Icon name={dir > 0 ? 'plus' : 'minus'} size={12} />
    </button>
  );
  return (
    <div className={`stepper-box${props.compact ? ' compact' : ''}`} data-field={props.field}>
      {step(-1, 'Decrease font size')}
      <NumberField
        ariaLabel="Font size in pixels"
        value={props.size}
        min={TEXT_SIZE.min}
        max={TEXT_SIZE.max}
        step={TEXT_SIZE.step}
        width={props.compact ? 44 : 56}
        disabled={props.disabled}
        onChange={props.onSize}
      />
      {step(1, 'Increase font size')}
    </div>
  );
}

function fmt(v: number): string {
  return String(Math.round(v * 1000) / 1000);
}

/**
 * A labelled number field for a selection: `value` undefined shows it empty with 'Mixed' as its
 * placeholder. `commit` 'change' applies every valid value as it is typed or stepped (the caller
 * coalesces them into one undo step by its key); 'blur' applies it on Enter or when the field is left.
 * Values outside `min`..`max` are not applied; leaving the field shows the value in effect again.
 */
export function MixedNumber(props: {
  label: ReactNode;
  value: number | undefined;
  onChange: (v: number) => void;
  min?: number;
  max?: number;
  step?: number;
  suffix?: string;
  width?: number;
  commit?: 'change' | 'blur';
  /** ed1 EO-2: the stored path written (`data-field`); absent, no attribute. */
  field?: string;
}) {
  const shown = props.value === undefined ? '' : fmt(props.value);
  const [text, setText] = useState(shown);
  // A new value from outside replaces the text, unless the text already says it ("1." while typing 1.5).
  useEffect(() => {
    setText((t) => (props.value !== undefined && t.trim() !== '' && Number(t) === props.value ? t : shown));
  }, [shown, props.value]);
  const valid = (raw: string): number | undefined => {
    if (!raw.trim()) return undefined;
    const v = Number(raw);
    if (!Number.isFinite(v)) return undefined;
    if (props.min !== undefined && v < props.min) return undefined;
    if (props.max !== undefined && v > props.max) return undefined;
    return v;
  };
  const apply = (raw: string) => {
    const v = valid(raw);
    if (v !== undefined && v !== props.value) props.onChange(v);
  };
  return (
    <label className="field" data-field={props.field}>
      <span>{props.label}</span>
      <span className="row" style={{ gap: 4 }}>
        <input
          type="number"
          value={text}
          placeholder={props.value === undefined ? 'Mixed' : undefined}
          step={props.step ?? 1}
          min={props.min}
          max={props.max}
          style={{ width: props.width ?? 72 }}
          onChange={(e) => {
            setText(e.target.value);
            if (props.commit !== 'blur') apply(e.target.value);
          }}
          onBlur={() => {
            if (props.commit === 'blur') apply(text);
            setText(shown);
          }}
          onKeyDown={(e) => {
            if (e.key === 'Enter' && props.commit === 'blur') apply(text);
          }}
        />
        {props.suffix && <span className="muted small">{props.suffix}</span>}
      </span>
    </label>
  );
}
