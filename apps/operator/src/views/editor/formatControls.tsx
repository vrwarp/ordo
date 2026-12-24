import { type ReactNode, useEffect, useState } from 'react';
import { keepFocus } from '../../components/Radios.tsx';

/*
 * Small controls shared by the format bar and the paragraph strip (M4 item C), built from the design
 * system's classes (`button.small`, `.on`, `label.field`, `.row`), so they get its 44 px targets and 16 px
 * inputs under a coarse pointer (styles.css) and no new styles:
 * - `Toggle`: a toggle button with `aria-pressed` (true, false or 'mixed') and an accessible name;
 * - `MixedNumber`: a labelled number field that shows 'Mixed' when the selection's values differ.
 * Buttons keep the text field's focus under a mouse or a finger (their mousedown does not take it), so the
 * textarea's selection stays visible while a volunteer formats it.
 */

/** The text field the format bar and the paragraph strip work on (ObjectPanel's textarea). */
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
      disabled={props.disabled}
      onMouseDown={keepFocus}
      onClick={props.onPress}
    >
      {props.children}
    </button>
  );
}

/** A plain button of the bars: an accessible name and the text field's focus kept under a pointer. */
export function BarButton(props: {
  label?: string;
  disabled?: boolean;
  onPress: () => void;
  children: ReactNode;
  /** ed1 EO-2: the stored path written (`data-field`); absent, no attribute. */
  field?: string;
}) {
  return (
    <button
      type="button"
      className="small"
      data-field={props.field}
      aria-label={props.label}
      disabled={props.disabled}
      onMouseDown={keepFocus}
      onClick={props.onPress}
    >
      {props.children}
    </button>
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
  disabled?: boolean;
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
          disabled={props.disabled}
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
