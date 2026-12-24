import { type KeyboardEvent, useRef } from 'react';

/** A mousedown that leaves the focus where it is (the text field keeps its selection on screen). */
export const keepFocus = (e: { preventDefault(): void }) => e.preventDefault();

/**
 * A radio group of buttons. `value` undefined checks none (a mixed selection); the checked one (else the
 * first) is the group's tab stop, and the arrow keys move to the previous or next choice and choose it. `bar`: one
 * segmented bar across the panel, for a few choices of several words.
 */
export function Radios<T extends string>(props: {
  label: string;
  value: T | undefined;
  options: readonly { value: T; label: string }[];
  disabled?: boolean;
  bar?: boolean;
  onChange: (v: T) => void;
  /** ed1 EO-2: the stored path written (`data-field`); absent, no attribute. */
  field?: string;
}) {
  const refs = useRef<(HTMLButtonElement | null)[]>([]);
  const at = props.options.findIndex((o) => o.value === props.value);
  const stop = Math.max(at, 0);
  const move = (e: KeyboardEvent, i: number) => {
    const n = props.options.length;
    const d = { ArrowRight: 1, ArrowDown: 1, ArrowLeft: -1, ArrowUp: -1 }[e.key];
    let j: number | undefined;
    if (d) j = (i + d + n) % n;
    else if (e.key === 'Home') j = 0;
    else if (e.key === 'End') j = n - 1;
    if (j === undefined) return;
    // The arrows are the group's own: the editor's nudge must not also move the selected box.
    e.preventDefault();
    e.stopPropagation();
    refs.current[j]?.focus();
    props.onChange(props.options[j]!.value);
  };
  return (
    <div
      className={props.bar ? 'segmented-bar' : 'row wrap'}
      role="radiogroup"
      aria-label={props.label}
      data-field={props.field}
      style={props.bar ? undefined : { gap: 4 }}
    >
      {props.options.map((o, i) => (
        <button
          key={o.value}
          ref={(el) => {
            refs.current[i] = el;
          }}
          type="button"
          role="radio"
          className={props.bar ? (i === at ? 'active' : '') : `small${i === at ? ' on' : ''}`}
          style={props.bar ? { padding: '6px 4px', fontSize: 12 } : undefined}
          aria-checked={i === at}
          tabIndex={i === stop ? 0 : -1}
          disabled={props.disabled}
          onMouseDown={keepFocus}
          onKeyDown={(e) => move(e, i)}
          onClick={() => props.onChange(o.value)}
        >
          {o.label}
        </button>
      ))}
    </div>
  );
}
