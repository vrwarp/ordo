import type { Box, Transition } from '@ordo/domain';
import {
  type CSSProperties,
  type KeyboardEvent as KeyEvent,
  type ReactNode,
  useEffect,
  useId,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
} from 'react';
import { createPortal } from 'react-dom';
import { Icon } from './Icons.tsx';
import { pickOf, TRANSITIONS, transitionFor } from '../lib/transitions.ts';
import { useFieldTag } from './fieldTag.ts';
import { useCoarsePointer } from './pointer.ts';
import { usePopupOf } from './popupOf.ts';

/**
 * A caption over a control. One input is wrapped in its `<label>`; `group` is for several controls (a row of
 * buttons, a picker, X/Y/W/H), where a label would press the first one when its caption is clicked. `htmlFor`
 * names the input when buttons stand before it.
 */
export function Field(props: {
  label: ReactNode;
  children: ReactNode;
  hint?: ReactNode;
  htmlFor?: string;
  group?: boolean;
}) {
  const id = useId();
  const body = (
    <>
      <span id={props.group ? id : undefined}>{props.label}</span>
      {props.children}
      {props.hint && <span className="muted small">{props.hint}</span>}
    </>
  );
  return props.group ? (
    <div className="field" role="group" aria-labelledby={id}>
      {body}
    </div>
  ) : (
    <label className="field" htmlFor={props.htmlFor}>
      {body}
    </label>
  );
}

/**
 * Compact 2-column desktop inspector row: muted label on the left, compact control on the right
 * (design/30 §3.5). Optional `hint` renders as a tooltip on the label and subtle info icon.
 */
export function PropertyRow({
  label,
  hint,
  align = 'center',
  children,
}: {
  label: ReactNode;
  hint?: string;
  align?: 'center' | 'start';
  children: ReactNode;
}) {
  return (
    <div className={`prop-row${align === 'start' ? ' prop-row-start' : ''}`}>
      <span className="prop-label" title={hint}>
        <span className="ellipsis">{label}</span>
        {hint && <Icon name="info" size={12} className="prop-hint-ico" />}
      </span>
      <div className="prop-control">{children}</div>
    </div>
  );
}

/** Monospace keyboard shortcut badge (`Esc`, `F1`, `F2`, `Ctrl+Shift+L`). */
export function Kbd({ children }: { children: ReactNode }) {
  return <kbd className="kbd">{children}</kbd>;
}

/** Compact flush segmented control for desktop mode/tab switches. */
export function SegmentedControl<T extends string>({
  value,
  options,
  onChange,
  size = 'sm',
  ariaLabel,
}: {
  value: T;
  options: readonly { value: T; label: ReactNode; title?: string; badge?: boolean; disabled?: boolean }[];
  onChange: (v: T) => void;
  size?: 'xs' | 'sm';
  ariaLabel?: string;
}) {
  return (
    <div className={`segmented segmented-${size}`} role="tablist" aria-label={ariaLabel}>
      {options.map((opt) => {
        const active = opt.value === value;
        return (
          <button
            key={opt.value}
            type="button"
            role="tab"
            aria-selected={active}
            disabled={opt.disabled}
            title={opt.title}
            className={`seg-btn${active ? ' active' : ''}`}
            onClick={() => onChange(opt.value)}
          >
            {opt.label}
            {opt.badge && <span className="seg-dot" aria-hidden="true" />}
          </button>
        );
      })}
    </div>
  );
}

/** Number input that commits on blur/Enter and accepts typing freely; text that is no number is put back. */
export function NumberField(props: {
  label?: ReactNode;
  /** The input's name when there is no `label` (and the number half of a SliderNumberField's). */
  ariaLabel?: string;
  /** Undefined: the values it stands for differ (an empty field with 'Mixed' in it). */
  value: number | undefined;
  onChange: (v: number) => void;
  step?: number;
  min?: number;
  max?: number;
  width?: number;
  disabled?: boolean;
  suffix?: string;
  stepper?: boolean;
  /** 0 means "not set" here (a song's tempo): shown as an empty field, and emptying the field sets it. */
  blankZero?: boolean;
  /** ed1 EO-2: the stored path the field writes (`data-field`); absent, no attribute. */
  field?: string;
}) {
  const shown = (v: number | undefined) =>
    v === undefined || (props.blankZero && v === 0) ? '' : String(round(v));
  const [text, setText] = useState(shown(props.value));
  // biome-ignore lint/correctness/useExhaustiveDependencies: `shown` only formats
  useEffect(() => setText(shown(props.value)), [props.value]);
  const clampVal = (v: number) => {
    let out = v;
    if (props.min !== undefined) out = Math.max(props.min, out);
    if (props.max !== undefined) out = Math.min(props.max, out);
    return round(out);
  };
  const commit = () => {
    // Left as it was: a stored value outside the range (an import) is not pulled into it.
    if (text === shown(props.value)) return;
    let v = text.trim() === '' && !props.blankZero ? Number.NaN : Number(text);
    if (!Number.isFinite(v)) {
      setText(shown(props.value));
      return;
    }
    v = clampVal(v);
    if (v !== props.value) props.onChange(v);
    else setText(shown(props.value));
  };
  const stepBy = (dir: -1 | 1) => {
    if (props.disabled || props.value === undefined) return;
    const next = clampVal(props.value + dir * (props.step ?? 1));
    if (next !== props.value) props.onChange(next);
  };
  const id = useId();
  const input = (
    <span
      className={props.stepper ? 'num-field row has-stepper' : 'row'}
      style={{ gap: props.stepper ? 3 : 4 }}
      data-field={props.field}
    >
      {props.stepper && (
        <button
          type="button"
          className="num-step-btn"
          disabled={
            props.disabled ||
            props.value === undefined ||
            (props.min !== undefined && props.value <= props.min)
          }
          onClick={() => stepBy(-1)}
          aria-label="Decrease"
        >
          <Icon name="minus" size={11} />
        </button>
      )}
      <input
        type="number"
        id={props.stepper ? id : undefined}
        aria-label={props.ariaLabel}
        placeholder={props.value === undefined ? 'Mixed' : undefined}
        value={text}
        step={props.step ?? 1}
        min={props.min}
        max={props.max}
        disabled={props.disabled}
        style={{ width: props.width ?? 80 }}
        onChange={(e) => setText(e.target.value)}
        onBlur={commit}
        onKeyDown={(e) => {
          if (e.key === 'Enter') commit();
        }}
      />
      {props.stepper && (
        <button
          type="button"
          className="num-step-btn"
          disabled={
            props.disabled ||
            props.value === undefined ||
            (props.max !== undefined && props.value >= props.max)
          }
          onClick={() => stepBy(1)}
          aria-label="Increase"
        >
          <Icon name="plus" size={11} />
        </button>
      )}
      {props.suffix && <span className="muted small">{props.suffix}</span>}
    </span>
  );
  return props.label ? (
    <Field label={props.label} htmlFor={props.stepper ? id : undefined}>
      {input}
    </Field>
  ) : (
    input
  );
}

/**
 * ed1 EO-1: a range slider with a number field (and a suffix), one control. The slider covers
 * `sliderMin..sliderMax`; the field accepts `min..max` (unbounded where absent), so a stored value outside the
 * slider's range shows exactly in the field with the slider at its end, and nothing is written for it. A drag
 * calls `onDragStart`, `onValue` per move and `onDragEnd`; keys on the slider call `onValue` (the caller's writer
 * merges them as keys); the field commits on blur or Enter (`onCommit`). Pure UI: the caller owns the writer.
 */
export function SliderNumberField(props: {
  label?: ReactNode;
  /** Both inputs' accessible name (default: `label` when it is a string). */
  name?: string;
  value: number;
  min?: number;
  max?: number;
  sliderMin: number;
  sliderMax: number;
  step?: number;
  suffix?: string;
  disabled?: boolean;
  width?: number;
  onDragStart?: () => void;
  onValue: (v: number) => void;
  onDragEnd?: () => void;
  onKeyUp?: () => void;
  onCommit: (v: number) => void;
  /** ed1 EO-2: the stored path the control writes (`data-field`, e.g. `style.lineHeight`). */
  field?: string;
}) {
  const [shown, setShown] = useState(props.value);
  useEffect(() => setShown(props.value), [props.value]);
  const name = props.name ?? (typeof props.label === 'string' ? props.label : undefined);
  const lo = props.sliderMin;
  const hi = props.sliderMax;
  const end = () => props.onDragEnd?.();
  const control = (
    <span
      className="slider-num row"
      data-field={props.field}
      style={{ gap: 6, alignItems: 'center', flex: 1, minWidth: 0 }}
    >
      <input
        type="range"
        min={lo}
        max={hi}
        step={props.step ?? 1}
        value={Math.max(lo, Math.min(hi, Number.isFinite(shown) ? shown : lo))}
        disabled={props.disabled}
        aria-label={name}
        style={{ flex: 1, minWidth: 0 }}
        onPointerDown={() => props.onDragStart?.()}
        onKeyDown={end}
        onChange={(e) => {
          const v = Number(e.target.value);
          setShown(v);
          props.onValue(v);
        }}
        onPointerUp={end}
        onPointerCancel={end}
        onKeyUp={() => props.onKeyUp?.()}
        onBlur={end}
      />
      <NumberField
        value={shown}
        min={props.min}
        max={props.max}
        step={props.step}
        suffix={props.suffix}
        width={props.width ?? 64}
        disabled={props.disabled}
        ariaLabel={name}
        onChange={(v) => {
          setShown(v);
          props.onCommit(v);
        }}
      />
    </span>
  );
  return props.label ? <Field label={props.label}>{control}</Field> : control;
}

function round(v: number): number {
  return Math.round(v * 1000) / 1000;
}

export function TextField(props: {
  label?: ReactNode;
  value: string;
  onChange: (v: string) => void;
  placeholder?: string;
  multiline?: boolean;
  rows?: number;
  disabled?: boolean;
  commitOnBlur?: boolean;
  maxLength?: number;
  ariaLabel?: string;
  style?: CSSProperties;
}) {
  const [text, setText] = useState(props.value);
  useEffect(() => setText(props.value), [props.value]);
  const onChange = (v: string) => {
    setText(v);
    if (!props.commitOnBlur) props.onChange(v);
  };
  const onBlur = () => {
    if (props.commitOnBlur && text !== props.value) props.onChange(text);
  };
  const el = props.multiline ? (
    <textarea
      value={text}
      rows={props.rows ?? 4}
      placeholder={props.placeholder}
      disabled={props.disabled}
      onChange={(e) => onChange(e.target.value)}
      onBlur={onBlur}
      style={props.style}
    />
  ) : (
    <input
      value={text}
      maxLength={props.maxLength}
      aria-label={props.ariaLabel}
      placeholder={props.placeholder}
      disabled={props.disabled}
      onChange={(e) => onChange(e.target.value)}
      onBlur={onBlur}
      onKeyDown={(e) => {
        if (e.key === 'Enter' && props.commitOnBlur) onBlur();
      }}
      style={props.style}
    />
  );
  return props.label ? <Field label={props.label}>{el}</Field> : el;
}

const VIEWPORT_PAD = 8;

function DesktopSelect<T extends string>({
  value,
  options,
  onChange,
  disabled,
  style,
  ariaLabel,
  missing,
  field,
}: {
  value: T;
  options: readonly { value: T; label: string; style?: CSSProperties }[];
  onChange: (v: T) => void;
  disabled?: boolean;
  style?: CSSProperties;
  ariaLabel?: string;
  missing?: string;
  field?: string;
}) {
  const [open, setOpen] = useState(false);
  const [focusIdx, setFocusIdx] = useState(0);
  const triggerRef = useRef<HTMLButtonElement>(null);
  const listRef = useRef<HTMLDivElement>(null);
  const [pos, setPos] = useState<{ left: number; top: number; minWidth: number }>({
    left: -9999,
    top: -9999,
    minWidth: 140,
  });

  const chosen = options.find((o) => o.value === value);
  const activeIdx = chosen ? options.indexOf(chosen) : 0;

  usePopupOf(listRef, triggerRef, open, () => setOpen(false));

  useEffect(() => {
    if (disabled && open) setOpen(false);
  }, [disabled, open]);

  useLayoutEffect(() => {
    if (!open || !triggerRef.current || !listRef.current) return;
    const place = () => {
      if (!triggerRef.current || !listRef.current) return;
      const tr = triggerRef.current.getBoundingClientRect();
      const mr = listRef.current.getBoundingClientRect();
      const vw = window.innerWidth;
      const vh = window.innerHeight;
      const width = Math.max(tr.width, mr.width);
      const left = Math.max(VIEWPORT_PAD, Math.min(tr.left, vw - width - VIEWPORT_PAD));
      let top = tr.bottom + 3;
      if (top + mr.height > vh - VIEWPORT_PAD && tr.top - 3 - mr.height >= VIEWPORT_PAD) {
        top = tr.top - 3 - mr.height;
      } else {
        top = Math.max(VIEWPORT_PAD, Math.min(top, vh - mr.height - VIEWPORT_PAD));
      }
      setPos({ left: Math.round(left), top: Math.round(top), minWidth: Math.round(tr.width) });
    };
    place();
    window.addEventListener('resize', place);
    window.addEventListener('scroll', place, true);
    return () => {
      window.removeEventListener('resize', place);
      window.removeEventListener('scroll', place, true);
    };
  }, [open]);

  useEffect(() => {
    if (!open) return;
    const onOutside = (e: Event) => {
      const target = e.target as Node | null;
      if (!target) return;
      if (!triggerRef.current?.contains(target) && !listRef.current?.contains(target)) {
        setOpen(false);
      }
    };
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.stopPropagation();
        setOpen(false);
        triggerRef.current?.focus();
      }
    };
    document.addEventListener('pointerdown', onOutside, true);
    document.addEventListener('keydown', onKey);
    return () => {
      document.removeEventListener('pointerdown', onOutside, true);
      document.removeEventListener('keydown', onKey);
    };
  }, [open]);

  // The chosen option is in view when the list opens, and the focused one stays in view under the keys.
  useEffect(() => {
    if (open) listRef.current?.children[focusIdx]?.scrollIntoView({ block: 'nearest' });
  }, [open, focusIdx]);

  const typed = useRef({ text: '', at: 0 });
  /** Letters typed on the open list go to the option that starts with them (the same letter again: the next). */
  const typeAhead = (key: string) => {
    const now = Date.now();
    const t = typed.current;
    t.text = (now - t.at < 800 ? t.text : '') + key.toLowerCase();
    t.at = now;
    const same = [...t.text].every((c) => c === t.text[0]);
    const i = typeAheadIndex(options, same ? t.text[0]! : t.text, focusIdx + (same ? 1 : 0));
    if (i >= 0) setFocusIdx(i);
  };

  const openMenu = () => {
    if (disabled) return;
    setFocusIdx(activeIdx);
    setOpen(true);
  };

  /**
   * `byPointer`: the option was clicked. The focus then does not go back to the trigger: left there, the next
   * Space opened the list again instead of being GO on the Live page (the trigger keeps Space, Enter and the arrows
   * to itself, as a list does). Chosen by keyboard, the focus stays on the trigger, where the keyboard user is.
   */
  const pick = (v: T, byPointer = false) => {
    setOpen(false);
    if (v !== value) onChange(v);
    if (byPointer) triggerRef.current?.blur();
    else triggerRef.current?.focus();
  };

  const onTriggerKey = (e: KeyEvent<HTMLButtonElement>) => {
    if (disabled) return;
    if (!open) {
      if (e.key === 'ArrowDown' || e.key === 'ArrowUp' || e.key === 'Enter' || e.key === ' ') {
        e.preventDefault();
        openMenu();
      }
      return;
    }
    if (e.key === 'ArrowDown') {
      e.preventDefault();
      setFocusIdx((i) => (i + 1) % Math.max(1, options.length));
    } else if (e.key === 'ArrowUp') {
      e.preventDefault();
      setFocusIdx((i) => (i - 1 + Math.max(1, options.length)) % Math.max(1, options.length));
    } else if (e.key === 'Home') {
      e.preventDefault();
      setFocusIdx(0);
    } else if (e.key === 'End') {
      e.preventDefault();
      setFocusIdx(Math.max(0, options.length - 1));
    } else if (e.key === 'Enter' || e.key === ' ') {
      e.preventDefault();
      const target = options[focusIdx];
      if (target) pick(target.value);
    } else if (e.key.length === 1 && !e.ctrlKey && !e.metaKey && !e.altKey) {
      e.preventDefault();
      typeAhead(e.key);
    }
  };

  const popover = open ? (
    <div
      ref={listRef}
      className="select-popover"
      role="listbox"
      aria-label={ariaLabel}
      style={{ position: 'fixed', left: pos.left, top: pos.top, minWidth: pos.minWidth }}
    >
      {options.map((o, i) => {
        const selected = o.value === value;
        const focused = i === focusIdx;
        return (
          <button
            key={o.value}
            type="button"
            role="option"
            aria-selected={selected}
            className={`select-option${selected ? ' selected' : ''}${focused ? ' focused' : ''}`}
            onMouseEnter={() => setFocusIdx(i)}
            onClick={(e) => pick(o.value, e.detail > 0)}
          >
            <span className="select-opt-check">{selected ? <Icon name="check" size={12} /> : null}</span>
            <span className="ellipsis" style={o.style}>
              {o.label}
            </span>
          </button>
        );
      })}
    </div>
  ) : null;

  return (
    <>
      <button
        ref={triggerRef}
        type="button"
        role="combobox"
        aria-haspopup="listbox"
        aria-expanded={open}
        aria-label={ariaLabel}
        data-field={field}
        disabled={disabled}
        className={`select-trigger${open ? ' open' : ''}`}
        style={style}
        onClick={() => (open ? setOpen(false) : openMenu())}
        onKeyDown={onTriggerKey}
      >
        <span className="ellipsis grow" style={{ textAlign: 'left' }}>
          {chosen?.label ?? missing ?? notFoundLabel(value)}
        </span>
        <Icon name="chevronDown" size={12} className="select-caret" />
      </button>
      {popover && (typeof document !== 'undefined' ? createPortal(popover, document.body) : popover)}
    </>
  );
}

/** What a list shows for a value none of its options has (a device that is unplugged, a deleted theme). */
const notFoundLabel = (value: string) => (value ? '(Not found)' : 'Choose…');

/** The first option from `from` on (going round) whose label starts with `text`, or -1. */
export function typeAheadIndex(options: readonly { label: string }[], text: string, from: number): number {
  for (let n = 0; n < options.length; n++) {
    const i = (from + n) % options.length;
    if (options[i]!.label.toLowerCase().startsWith(text)) return i;
  }
  return -1;
}

export function Select<T extends string>(props: {
  label?: ReactNode;
  value: T;
  /** `style` draws the option's own words (a font family in its own face). */
  options: readonly { value: T; label: string; style?: CSSProperties }[] | readonly T[];
  onChange: (v: T) => void;
  disabled?: boolean;
  style?: CSSProperties;
  ariaLabel?: string;
  /** The word for a value none of the options has ('Mixed' for a selection of several), in place of '(not found)'. */
  missing?: string;
  /** ed1 EO-2: the stored path the select writes (`data-field`); absent, no attribute. */
  field?: string;
}) {
  const coarse = useCoarsePointer();
  const opts = useMemo(
    () =>
      (props.options as unknown[]).map((o) =>
        typeof o === 'string'
          ? { value: o as T, label: o }
          : (o as { value: T; label: string; style?: CSSProperties }),
      ),
    [props.options],
  );
  const el =
    typeof document === 'undefined' || coarse ? (
      <select
        value={props.value}
        disabled={props.disabled}
        style={props.style}
        aria-label={props.ariaLabel}
        data-field={props.field}
        onChange={(e) => {
          props.onChange(e.target.value as T);
          // a native list gives the focus up once chosen from, as the desktop one does after a click
          e.target.blur();
        }}
      >
        {!opts.some((o) => o.value === props.value) && (
          <option value={props.value} disabled>
            {props.missing ?? notFoundLabel(props.value)}
          </option>
        )}
        {opts.map((o) => (
          <option key={o.value} value={o.value} style={o.style}>
            {o.label}
          </option>
        ))}
      </select>
    ) : (
      <DesktopSelect
        value={props.value}
        options={opts}
        onChange={props.onChange}
        disabled={props.disabled}
        style={props.style}
        ariaLabel={props.ariaLabel ?? (typeof props.label === 'string' ? props.label : undefined)}
        missing={props.missing}
        field={props.field}
      />
    );
  return props.label ? <Field label={props.label}>{el}</Field> : el;
}

function isoDate(d: Date): string {
  const y = d.getFullYear();
  const m = String(d.getMonth() + 1).padStart(2, '0');
  const day = String(d.getDate()).padStart(2, '0');
  return `${y}-${m}-${day}`;
}

function parseIso(s: string): Date | null {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(s);
  if (!m) return null;
  const d = new Date(Number(m[1]), Number(m[2]) - 1, Number(m[3]));
  return Number.isNaN(d.getTime()) ? null : d;
}

function formatShortDate(iso: string): string {
  const d = parseIso(iso);
  if (!d) return 'No date';
  return d.toLocaleDateString(undefined, { weekday: 'short', month: 'short', day: 'numeric' });
}

function nextSundayDate(): string {
  const d = new Date();
  const add = (7 - d.getDay()) % 7;
  d.setDate(d.getDate() + add);
  return isoDate(d);
}

/**
 * Custom dark date picker on desktop (`pointer: fine`) replacing raw browser `mm/dd/yyyy` inputs
 * (design/30 §3.5). Falls back to native `<input type="date">` on touch devices.
 */
export function DateField({
  value,
  onChange,
  disabled,
}: {
  value: string;
  onChange: (iso: string) => void;
  disabled?: boolean;
}) {
  const coarse = useCoarsePointer();
  const [open, setOpen] = useState(false);
  const initialMonth = parseIso(value) ?? new Date();
  const [viewYear, setViewYear] = useState(initialMonth.getFullYear());
  const [viewMonth, setViewMonth] = useState(initialMonth.getMonth());
  const triggerRef = useRef<HTMLButtonElement>(null);
  const popRef = useRef<HTMLDivElement>(null);
  const [pos, setPos] = useState<{ left: number; top: number }>({ left: -9999, top: -9999 });

  usePopupOf(popRef, triggerRef, open, () => setOpen(false));

  useLayoutEffect(() => {
    if (!open || !triggerRef.current || !popRef.current) return;
    const place = () => {
      if (!triggerRef.current || !popRef.current) return;
      const tr = triggerRef.current.getBoundingClientRect();
      const pr = popRef.current.getBoundingClientRect();
      const left = Math.max(VIEWPORT_PAD, Math.min(tr.left, window.innerWidth - pr.width - VIEWPORT_PAD));
      let top = tr.bottom + 4;
      if (top + pr.height > window.innerHeight - VIEWPORT_PAD && tr.top - 4 - pr.height >= VIEWPORT_PAD) {
        top = tr.top - 4 - pr.height;
      }
      setPos({ left: Math.round(left), top: Math.round(top) });
    };
    place();
    window.addEventListener('resize', place);
    window.addEventListener('scroll', place, true);
    return () => {
      window.removeEventListener('resize', place);
      window.removeEventListener('scroll', place, true);
    };
  }, [open]);

  useEffect(() => {
    if (!open) return;
    const onOutside = (e: Event) => {
      const target = e.target as Node | null;
      if (!target) return;
      if (!triggerRef.current?.contains(target) && !popRef.current?.contains(target)) setOpen(false);
    };
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.stopPropagation();
        setOpen(false);
        triggerRef.current?.focus();
      }
    };
    document.addEventListener('pointerdown', onOutside, true);
    document.addEventListener('keydown', onKey);
    return () => {
      document.removeEventListener('pointerdown', onOutside, true);
      document.removeEventListener('keydown', onKey);
    };
  }, [open]);

  if (coarse) {
    return (
      <input
        type="date"
        aria-label="Service date"
        value={value}
        disabled={disabled}
        onChange={(e) => onChange(e.target.value)}
      />
    );
  }

  const firstDay = new Date(viewYear, viewMonth, 1);
  const startOffset = firstDay.getDay();
  const daysInMonth = new Date(viewYear, viewMonth + 1, 0).getDate();
  const todayIso = isoDate(new Date());
  const monthLabel = firstDay.toLocaleDateString(undefined, { month: 'long', year: 'numeric' });

  const stepMonth = (delta: number) => {
    const d = new Date(viewYear, viewMonth + delta, 1);
    setViewYear(d.getFullYear());
    setViewMonth(d.getMonth());
  };

  const pick = (next: string) => {
    onChange(next);
    setOpen(false);
    triggerRef.current?.focus();
  };

  const popover = open ? (
    <div
      ref={popRef}
      className="date-popover"
      role="dialog"
      aria-label="Service date"
      style={{ position: 'fixed', left: pos.left, top: pos.top }}
    >
      <div className="date-pop-head row">
        <button
          type="button"
          className="ghost icon-btn"
          onClick={() => stepMonth(-1)}
          aria-label="Previous month"
        >
          <Icon name="chevronLeft" size={13} />
        </button>
        <span className="grow" style={{ textAlign: 'center', fontWeight: 600, fontSize: 12 }}>
          {monthLabel}
        </span>
        <button type="button" className="ghost icon-btn" onClick={() => stepMonth(1)} aria-label="Next month">
          <Icon name="chevronRight" size={13} />
        </button>
      </div>
      <div className="date-grid date-weekdays">
        {['Su', 'Mo', 'Tu', 'We', 'Th', 'Fr', 'Sa'].map((w) => (
          <span key={w}>{w}</span>
        ))}
      </div>
      <div className="date-grid">
        {(['s0', 's1', 's2', 's3', 's4', 's5'] as const).slice(0, startOffset).map((slot) => (
          <span key={slot} />
        ))}
        {Array.from({ length: daysInMonth }, (_, i) => {
          const day = i + 1;
          const cellIso = isoDate(new Date(viewYear, viewMonth, day));
          const isSel = cellIso === value;
          const isToday = cellIso === todayIso;
          return (
            <button
              key={cellIso}
              type="button"
              className={`date-cell${isSel ? ' selected' : ''}${isToday ? ' today' : ''}`}
              onClick={() => pick(cellIso)}
            >
              {day}
            </button>
          );
        })}
      </div>
      <div className="date-pop-foot row">
        <button type="button" className="ghost small" onClick={() => pick(nextSundayDate())}>
          Next Sunday
        </button>
        <span className="spacer" />
        {value && (
          <button type="button" className="ghost small" onClick={() => pick('')}>
            Clear
          </button>
        )}
      </div>
    </div>
  ) : null;

  return (
    <>
      <button
        ref={triggerRef}
        type="button"
        className={`date-trigger${open ? ' open' : ''}`}
        disabled={disabled}
        aria-label="Service date"
        aria-haspopup="dialog"
        aria-expanded={open}
        title={value || 'Set service date'}
        onClick={() => {
          if (disabled) return;
          const base = parseIso(value) ?? new Date();
          setViewYear(base.getFullYear());
          setViewMonth(base.getMonth());
          setOpen((o) => !o);
        }}
      >
        <Icon name="calendar" size={13} />
        <span>{formatShortDate(value)}</span>
      </button>
      {popover && (typeof document !== 'undefined' ? createPortal(popover, document.body) : popover)}
    </>
  );
}

export function Check(props: {
  label: ReactNode;
  value: boolean;
  onChange: (v: boolean) => void;
  disabled?: boolean;
  title?: string;
}) {
  return (
    <label className="check" title={props.title}>
      <input
        type="checkbox"
        checked={props.value}
        disabled={props.disabled}
        onChange={(e) => props.onChange(e.target.checked)}
      />
      <span>{props.label}</span>
    </label>
  );
}

export function BoxEditor(props: {
  value: Box;
  onChange: (b: Box) => void;
  rotation?: boolean;
  /** ed1 EO-1: the rotation as a slider + field (the caller's control) in place of the number field. */
  rotationSlider?: ReactNode;
}) {
  const b = props.value;
  const set = (patch: Partial<Box>) => props.onChange({ ...b, ...patch });
  const tag = useFieldTag();
  return (
    <div className="ed-box-grid">
      <NumberField label="X" value={b.x} field={tag('box.x')} onChange={(x) => set({ x })} />
      <NumberField label="Y" value={b.y} field={tag('box.y')} onChange={(y) => set({ y })} />
      <NumberField label="W" value={b.w} min={1} field={tag('box.w')} onChange={(w) => set({ w })} />
      <NumberField label="H" value={b.h} min={1} field={tag('box.h')} onChange={(h) => set({ h })} />
      {props.rotation !== false && props.rotationSlider && (
        <div style={{ gridColumn: '1 / -1' }}>{props.rotationSlider}</div>
      )}
      {props.rotation !== false && !props.rotationSlider && (
        <NumberField
          field={tag('box.rotation')}
          label="Rotation"
          value={b.rotation ?? 0}
          onChange={(rotation) => set({ rotation })}
          suffix="°"
        />
      )}
    </div>
  );
}

export function TransitionEditor(props: {
  value: Transition | undefined;
  onChange: (t: Transition | undefined) => void;
  allowInherit?: boolean;
  disabled?: boolean;
}) {
  const t = props.value;
  const pick = pickOf(t);
  const style = t?.kind === 'crossfade' ? t.style : undefined;
  const dirs = TRANSITIONS.find((x) => x.value === style?.name)?.dirs ?? [];
  return (
    <div className="row wrap" style={{ gap: 6 }}>
      <Select
        ariaLabel="Transition"
        value={pick}
        disabled={props.disabled}
        options={[
          ...(props.allowInherit ? [{ value: 'inherit' as const, label: 'Look default' }] : []),
          { value: 'cut' as const, label: 'Cut' },
          ...TRANSITIONS,
        ]}
        onChange={(v) => props.onChange(transitionFor(v, t))}
      />
      {t?.kind === 'crossfade' && style && dirs.length > 0 && (
        <Select
          ariaLabel="Transition direction"
          value={style.dir ?? dirs[0]!.value}
          disabled={props.disabled}
          options={dirs}
          onChange={(dir) => props.onChange({ ...t, style: { ...style, dir } })}
        />
      )}
      {t?.kind === 'crossfade' && (
        <NumberField
          ariaLabel="Transition time"
          value={t.ms}
          min={0}
          max={10000}
          step={50}
          disabled={props.disabled}
          onChange={(ms) => props.onChange({ ...t, ms })}
          suffix="ms"
          width={64}
        />
      )}
    </div>
  );
}
