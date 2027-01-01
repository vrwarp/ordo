import {
  type CSSProperties,
  type KeyboardEvent as ReactKeyboardEvent,
  type ReactNode,
  useEffect,
  useId,
  useRef,
  useState,
} from 'react';
import { createPortal } from 'react-dom';
import { useCurrentLayout } from '../lib/layout.ts';
import { useHistoryLayer } from '../lib/useHistoryLayer.ts';
import { useViewportHeight } from './viewport.ts';
import { installDialogEscape, openerFor, registerModal, registerSheet } from './dialogEscape.ts';
import { Icon } from './Icons.tsx';

export function Dialog(props: {
  title: ReactNode;
  /** Controls beside the title, not a part of the dialog's name. */
  head?: ReactNode;
  onClose?: () => void;
  children: ReactNode;
  footer?: ReactNode;
  width?: number;
  /** Where its backdrop is, for one that leaves a part of the page to see and press. A press beside it does not close it then. */
  place?: { className: string; style?: CSSProperties };
  /** The keys pressed in it. */
  onKeyDown?: (e: ReactKeyboardEvent) => void;
}) {
  const { onClose } = props;
  // The compact layout (a phone) shows every dialog as a bottom sheet (design/28 §2.2 "Sheets"); the regular
  // layout's dialog below is unchanged (the live keys' focus rules of design/15 "Dialogs" depend on it).
  const sheet = useCurrentLayout() === 'compact';
  // A sheet stands on the keyboard, not behind it.
  useViewportHeight(sheet);
  // The control the sheet opened from, read before this dialog takes focus (a sheet only).
  const [opener] = useState(() => (sheet ? openerFor() : null));
  const titleId = useId();
  // The latest callback, read on Escape: registering again on every render would reorder stacked dialogs.
  const close = useRef(onClose);
  close.current = onClose;
  const closable = !!onClose;
  useEffect(() => (closable ? installDialogEscape(() => close.current?.()) : undefined), [closable]);
  useHistoryLayer(closable, () => close.current?.());
  // Modal: no live key acts while it is open (dialogEscape.ts `modalOpen`), and a key pressed inside it is its
  // own (`data-keys="off"`): Space on its focused OK presses OK, never Next. Focus moves into it unless a
  // control of its own took it (autoFocus), so Space can never press the button that opened it, and stays in
  // it (`registerModal` with the box): Tab and Shift+Tab cycle over its own controls, never out to Clear all.
  const box = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const el = box.current;
    const off = registerModal(el ?? undefined, document);
    if (el && !el.contains(document.activeElement)) el.focus({ preventScroll: true });
    return off;
  }, []);
  // A sheet: the page behind it is inert while it is open, and focus returns to its opener when it closes.
  useEffect(() => {
    if (!sheet) return;
    const off = registerSheet(document, closable ? () => close.current?.() : undefined);
    return () => {
      off();
      if (opener?.isConnected) opener.focus({ preventScroll: true });
    };
  }, [sheet, opener, closable]);
  if (sheet) {
    const content = (
      <div
        className="backdrop sheet-backdrop"
        data-keys="off"
        onMouseDown={(e) => e.target === e.currentTarget && onClose?.()}
      >
        <div
          ref={box}
          className="dialog sheet"
          role="dialog"
          aria-modal="true"
          aria-labelledby={titleId}
          tabIndex={-1}
        >
          <header>
            <h3 id={titleId}>{props.title}</h3>
            {props.head}
            {onClose && (
              <button type="button" className="ghost small" onClick={onClose} aria-label="Close">
                <Icon name="close" size={14} />
              </button>
            )}
          </header>
          <div className="body">{props.children}</div>
          {props.footer && <footer>{props.footer}</footer>}
        </div>
      </div>
    );
    // Portalled to body, outside #root, which turns inert behind it (rendered in place without a document).
    return typeof document === 'undefined' ? content : createPortal(content, document.body);
  }
  return (
    // biome-ignore lint/a11y/noStaticElementInteractions: the keys are those of the dialog in it
    <div
      className={`backdrop${props.place ? ` ${props.place.className}` : ''}`}
      style={props.place?.style}
      data-keys="off"
      onKeyDown={props.onKeyDown}
      onMouseDown={(e) => !props.place && e.target === e.currentTarget && onClose?.()}
    >
      <div
        ref={box}
        className="dialog"
        style={props.width ? { width: props.width } : undefined}
        role="dialog"
        aria-modal="true"
        aria-labelledby={titleId}
        tabIndex={-1}
      >
        <header>
          <h3 id={titleId}>{props.title}</h3>
          {props.head}
          {onClose && (
            <button type="button" className="ghost small" onClick={onClose} aria-label="Close">
              <Icon name="close" size={14} />
            </button>
          )}
        </header>
        <div className="body">{props.children}</div>
        {props.footer && <footer>{props.footer}</footer>}
      </div>
    </div>
  );
}
