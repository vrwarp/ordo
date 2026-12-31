import { type ReactNode, useEffect, useId, useRef } from 'react';
import { installDialogEscape, registerModal } from '../../components/dialogEscape.ts';
import { Icon } from '../../components/Icons.tsx';
import { useViewportHeight } from '../../components/viewport.ts';
import { useHistoryLayer } from '../../lib/useHistoryLayer.ts';

/** A sheet from the bottom of the phone's editor. Its fields may take the keyboard: the words keep their selection. */
export function PhoneSheet(props: { title: string; onClose: () => void; children: ReactNode }) {
  const close = useRef(props.onClose);
  close.current = props.onClose;
  const box = useRef<HTMLDivElement>(null);
  const id = useId();
  useViewportHeight();
  useEffect(() => installDialogEscape(() => close.current()), []);
  useHistoryLayer(true, () => close.current());
  useEffect(() => {
    const el = box.current;
    const off = registerModal(el ?? undefined, document);
    el?.focus({ preventScroll: true });
    return off;
  }, []);
  return (
    <div
      className="ph-backdrop"
      onPointerDown={(e) => {
        if (e.target === e.currentTarget) props.onClose();
      }}
    >
      <div ref={box} className="ph-sheet" role="dialog" aria-modal="true" aria-labelledby={id} tabIndex={-1}>
        <div className="ph-sheet-head">
          <h2 id={id}>{props.title}</h2>
          <button type="button" className="ghost ph-icon" aria-label="Close" onClick={props.onClose}>
            <Icon name="close" size={20} />
          </button>
        </div>
        <div className="ph-sheet-body">{props.children}</div>
      </div>
    </div>
  );
}
