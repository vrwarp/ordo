import { type MouseEvent, type ReactNode, useEffect, useState } from 'react';
import { sectionColorTone, sectionTone } from '../lib/sectionColors.ts';
import { Icon } from './Icons.tsx';
import { DragHandle, useSortable } from './Sortable.tsx';

export type OrderStep = {
  /** Stable React key (e.g. `${id}#${occurrence}` or part id). */
  key: string;
  id: string;
  short: string;
  label: string;
  color?: { r: number; g: number; b: number };
  /** Highlight this step as the currently open/selected slide's section. */
  active?: boolean;
  /** Whether this individual step can be removed (defaults to `steps.length > 1`). */
  removable?: boolean;
};

export type OrderSectionOption = {
  id: string;
  short: string;
  label: string;
};

export type OrderTextEditor = {
  /** Canonical text form of the current order (e.g. "V1 C1 V2 C1"). */
  value: string;
  /** Validation error shown when the typed order has unknown codes. */
  error?: string;
  ariaLabel?: string;
  title?: string;
  /**
   * Called on Enter / Blur. Return `false` to keep the text input open (e.g. on invalid input).
   */
  onCommit: (text: string) => boolean | undefined;
  onCancel?: () => void;
};

/**
 * Shared horizontal song-order strip used across Booth (Live, Playlists, Song Script) and Decks
 * (DeckSongBar, SongDialog): draggable color-coded section chips, inline `+Section` quick-add
 * buttons, and an optional keyboard-entry toggle for typing/pasting an order string.
 */
export function OrderStrip({
  steps,
  available,
  group,
  disabled,
  label,
  surface = 'inline',
  onMove,
  onRemove,
  onAdd,
  onSelectStep,
  onContextMenuStep,
  chipButtonClassName,
  afterAdd,
  trailing,
  textEditor,
}: {
  steps: readonly OrderStep[];
  available: readonly OrderSectionOption[];
  group: string;
  disabled?: boolean;
  label?: ReactNode;
  surface?: 'bar' | 'inline';
  onMove: (from: number, to: number) => void;
  onRemove: (index: number) => void;
  onAdd: (id: string) => void;
  onSelectStep?: (index: number) => void;
  onContextMenuStep?: (index: number, e: MouseEvent) => void;
  chipButtonClassName?: string;
  afterAdd?: ReactNode;
  trailing?: ReactNode;
  textEditor?: OrderTextEditor;
}) {
  const canEdit = !disabled;
  const [typing, setTyping] = useState(false);
  const [draft, setDraft] = useState(textEditor?.value ?? '');

  useEffect(() => {
    if (!typing) setDraft(textEditor?.value ?? '');
  }, [textEditor?.value, typing]);

  const sort = useSortable({
    group,
    axis: 'xy',
    disabled: !canEdit || typing,
    onMove,
  });

  const openTyping = () => {
    if (!textEditor || !canEdit) return;
    setDraft(textEditor.value);
    setTyping(true);
  };

  const commitTyping = () => {
    if (!textEditor) return;
    const ok = textEditor.onCommit(draft);
    if (ok !== false) setTyping(false);
  };

  const cancelTyping = () => {
    setTyping(false);
    setDraft(textEditor?.value ?? '');
    textEditor?.onCancel?.();
  };

  return (
    <div
      className={`order-strip ${surface === 'bar' ? 'order-strip-bar' : 'order-strip-inline'}`}
      data-arrangement-strip
    >
      {label === undefined ? (
        <span className="order-strip-label muted small">Order</span>
      ) : label !== null ? (
        label
      ) : null}

      {typing && textEditor ? (
        <div className="order-strip-typing">
          <input
            autoFocus
            value={draft}
            spellCheck={false}
            aria-label={textEditor.ariaLabel ?? 'Order'}
            aria-invalid={!!textEditor.error}
            title={textEditor.title}
            onChange={(e) => setDraft(e.target.value)}
            onBlur={commitTyping}
            onKeyDown={(e) => {
              if (e.key === 'Enter') {
                e.preventDefault();
                commitTyping();
              } else if (e.key === 'Escape') {
                e.preventDefault();
                e.stopPropagation();
                cancelTyping();
              }
            }}
          />
          <button
            type="button"
            className="ghost small order-strip-done"
            onMouseDown={(e) => e.preventDefault()}
            onClick={commitTyping}
            title="Apply order"
          >
            Done
          </button>
        </div>
      ) : (
        <div className="order-strip-chips" ref={sort.ref}>
          {steps.map((step, i) => {
            const tone = sectionColorTone(step.color) ?? sectionTone(step.label, step.short);
            const removable = canEdit && (step.removable ?? steps.length > 1);
            return (
              <span
                key={step.key}
                {...sort.item(i)}
                {...sort.mouseArea(i)}
                className={`order-chip ${step.active ? 'active' : ''} ${sort.cls(i)}`}
                style={{
                  borderLeftColor: tone.border,
                  cursor: canEdit ? 'grab' : 'default',
                }}
                title={step.label}
                data-arr-strip-chip={i}
                onContextMenu={onContextMenuStep ? (e) => onContextMenuStep(i, e) : undefined}
              >
                {canEdit && <DragHandle label={`Drag ${step.label}`} {...sort.handle(i)} />}
                {onSelectStep ? (
                  <button
                    type="button"
                    className={`order-chip-btn ${chipButtonClassName ?? ''}`.trim()}
                    aria-current={step.active ? 'step' : undefined}
                    onClick={() => onSelectStep(i)}
                  >
                    {step.short || step.label}
                  </button>
                ) : (
                  <span className={chipButtonClassName}>{step.short || step.label}</span>
                )}
                {removable && (
                  <button
                    type="button"
                    className="order-chip-rm"
                    onClick={(e) => {
                      e.stopPropagation();
                      onRemove(i);
                    }}
                    aria-label={`Remove ${step.label}`}
                    title={`Remove ${step.label}`}
                  >
                    <Icon name="close" size={10} />
                  </button>
                )}
              </span>
            );
          })}
          {steps.length === 0 && <span className="muted small">Empty</span>}
          {canEdit && (available.length > 0 || afterAdd || textEditor) && (
            <span className="order-strip-adds">
              {available.map((sec) => (
                <button
                  key={sec.id}
                  type="button"
                  className="order-add-btn"
                  onClick={() => onAdd(sec.id)}
                  title={`Add ${sec.label}`}
                >
                  +{sec.short || sec.label}
                </button>
              ))}
              {afterAdd}
              {textEditor && (
                <button
                  type="button"
                  className="ghost small order-type-btn"
                  onClick={openTyping}
                  aria-label="Type order"
                  title="Type order as text"
                >
                  <Icon name="keyboard" size={12} />
                </button>
              )}
            </span>
          )}
        </div>
      )}

      {trailing && <div className="order-strip-trailing">{trailing}</div>}

      {textEditor?.error && (
        <span className="small order-strip-error" role="alert">
          {textEditor.error}
        </span>
      )}
    </div>
  );
}
