import { pushHistoryLayer } from '@ordo/client/historyLayers.ts';
import { type ReactNode, useEffect, useRef } from 'react';
import { createPortal } from 'react-dom';

/** What lies over the page: a sheet with a heading; a touch beside it, Escape, or Back closes it. */
export function Sheet(p: { title: string; onClose: () => void; children: ReactNode; wide?: boolean }) {
  const ref = useRef<HTMLDialogElement>(null);
  const close = useRef(p.onClose);
  close.current = p.onClose;
  useEffect(() => {
    const d = ref.current;
    if (d && !d.open) d.showModal();
  }, []);
  useEffect(() => pushHistoryLayer(() => close.current()), []);
  return (
    <dialog
      ref={ref}
      className={`sheet${p.wide ? ' wide' : ''}`}
      aria-label={p.title}
      onClose={p.onClose}
      onClick={(e) => e.target === ref.current && p.onClose()}
    >
      <div className="in">
        <header>
          <h2>{p.title}</h2>
          <button type="button" className="bt" onClick={p.onClose}>
            Close
          </button>
        </header>
        {p.children}
      </div>
    </dialog>
  );
}

/** A choice of a few, each of them one touch. */
export function Pick<T extends string | number | boolean>(p: {
  label: string;
  value: T | undefined;
  of: readonly (readonly [T, ReactNode])[];
  onPick: (v: T) => void;
  hint?: string;
}) {
  return (
    <fieldset className="pick">
      <legend>{p.label}</legend>
      {p.hint && <small>{p.hint}</small>}
      <div>
        {p.of.map(([v, label]) => (
          <button
            type="button"
            className="bt"
            aria-pressed={v === p.value}
            key={String(v)}
            onClick={() => p.onPick(v)}
          >
            {label}
          </button>
        ))}
      </div>
    </fieldset>
  );
}

/** The messages stand one above the other at the foot of the page, and it leaves room for them (`--says`). */
const says = document.createElement('div');
says.className = 'says';
document.body.append(says);
new ResizeObserver(() =>
  document.documentElement.style.setProperty('--says', `${says.offsetHeight}px`),
).observe(says);

/** One line at the foot of the page that says what to do or what was done, with one touch to do it. */
export function Say(p: {
  tone?: 'ok' | 'bad' | 'loud';
  children: ReactNode;
  acts?: readonly (readonly [string, () => void])[];
  id?: string;
}) {
  return createPortal(
    <div className={`say ${p.tone ?? ''}`} role="status" data-say={p.id}>
      <p>{p.children}</p>
      {p.acts?.map(([label, run], i) => (
        <button type="button" className={`bt${i ? '' : ' go'}`} key={label} onClick={run}>
          {label}
        </button>
      ))}
    </div>,
    says,
  );
}

export const when = (at: number): string => {
  const d = new Date(at);
  const day = d.toDateString() === new Date().toDateString();
  return d.toLocaleString(
    [],
    day ? { hour: '2-digit', minute: '2-digit' } : { weekday: 'long', hour: '2-digit', minute: '2-digit' },
  );
};
export const dayText = (iso: string | undefined): string =>
  iso
    ? new Date(`${iso}T12:00:00`).toLocaleDateString([], { weekday: 'long', month: 'long', day: 'numeric' })
    : 'No date';
