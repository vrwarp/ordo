import { type ReactNode, type RefObject, useEffect, useLayoutEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { usePopupOf } from '../../components/popupOf.ts';
import { onLockEngage } from './lockedWrite.ts';

/*
 * The one popover of the editor's Insert and style galleries (design-editor-tools P5, design/30 §2): portalled,
 * placed under its trigger and kept in the viewport, registered as a popup (live keys do not leak), closed by an
 * outside press, by Escape (focus returns to the trigger) and by the live lock engaging. Below 700 px of width it
 * is a bottom sheet (Apple HIG: popovers only in wide layouts). One at a time: a gallery that needs a second
 * level replaces its own content with a Back button (`InsertPanel`) instead of opening another popover.
 */

/** Below this viewport width the popover is a bottom sheet. */
export const SHEET_BELOW = 700;
const VIEWPORT_PAD = 10;

export interface InsertPopoverProps {
  /** The trigger: placement, focus on Escape, outside-press test. */
  anchor: RefObject<HTMLElement | null>;
  open: boolean;
  onClose: () => void;
  /** The dialog's accessible name. */
  label: string;
  /** Its width on wide layouts (px). */
  width: number;
  className?: string;
  children: ReactNode;
}

export function InsertPopover({
  anchor,
  open,
  onClose,
  label,
  width,
  className,
  children,
}: InsertPopoverProps) {
  const popRef = useRef<HTMLDivElement>(null);
  const [pos, setPos] = useState<{ top: number; left: number; sheet: boolean }>({
    top: 0,
    left: 0,
    sheet: false,
  });
  const close = useRef(onClose);
  close.current = onClose;

  usePopupOf(popRef, anchor, open, () => close.current());

  useLayoutEffect(() => {
    if (!open || typeof window === 'undefined') return;
    const place = () => {
      const sheet = window.innerWidth < SHEET_BELOW;
      const r = anchor.current?.getBoundingClientRect();
      if (sheet || !r) {
        setPos({ top: 0, left: 0, sheet: true });
        return;
      }
      const h = popRef.current?.offsetHeight ?? 0;
      const left = Math.max(VIEWPORT_PAD, Math.min(r.left, window.innerWidth - width - VIEWPORT_PAD));
      const below = r.bottom + 6;
      const top = Math.max(VIEWPORT_PAD, Math.min(below, window.innerHeight - h - VIEWPORT_PAD));
      setPos({ top, left, sheet: false });
    };
    place();
    window.addEventListener('resize', place);
    window.addEventListener('scroll', place, true);
    return () => {
      window.removeEventListener('resize', place);
      window.removeEventListener('scroll', place, true);
    };
  }, [open, anchor, width]);

  useEffect(() => {
    if (!open) return;
    const onDown = (e: PointerEvent) => {
      const t = e.target as Node | null;
      if (!t || popRef.current?.contains(t) || anchor.current?.contains(t)) return;
      close.current();
    };
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== 'Escape') return;
      e.stopPropagation();
      close.current();
      anchor.current?.focus();
    };
    const offLock = onLockEngage(() => close.current());
    document.addEventListener('pointerdown', onDown, true);
    document.addEventListener('keydown', onKey, true);
    return () => {
      offLock();
      document.removeEventListener('pointerdown', onDown, true);
      document.removeEventListener('keydown', onKey, true);
    };
  }, [open, anchor]);

  if (!open || typeof document === 'undefined') return null;
  return createPortal(
    <div
      ref={popRef}
      className={`ins-pop${pos.sheet ? ' ins-sheet' : ''}${className ? ` ${className}` : ''}`}
      role="dialog"
      aria-label={label}
      style={pos.sheet ? undefined : { top: pos.top, left: pos.left, width }}
    >
      {children}
    </div>,
    document.body,
  );
}

/**
 * A grid's keyboard move (design-editor-tools P7: galleries are arrow-key grids): the index after `key` from
 * `i` in a grid of `cols` columns holding `count` items; edges clamp, Home and End jump, other keys stay.
 */
export function gridMove(i: number, key: string, cols: number, count: number): number {
  const n = Math.max(0, Math.floor(count));
  if (n === 0) return 0;
  const c = Math.max(1, Math.floor(cols));
  const at = Number.isFinite(i) ? Math.min(n - 1, Math.max(0, Math.floor(i))) : 0;
  switch (key) {
    case 'ArrowRight':
      return at % c < c - 1 && at + 1 < n ? at + 1 : at;
    case 'ArrowLeft':
      return at % c > 0 ? at - 1 : at;
    case 'ArrowDown':
      return at + c < n ? at + c : at;
    case 'ArrowUp':
      return at - c >= 0 ? at - c : at;
    case 'Home':
      return 0;
    case 'End':
      return n - 1;
    default:
      return at;
  }
}

/**
 * The same over tiles that wrap (the shape gallery: rows of any length, under headings): the index after `key` from
 * `i`, by where each tile is. Left and Right go through all of them; Up and Down go to the nearest tile of the next row.
 */
export function wrapMove(at: readonly { x: number; y: number }[], i: number, key: string): number {
  const cur = at[i];
  if (!cur) return 0;
  if (key === 'ArrowRight') return Math.min(at.length - 1, i + 1);
  if (key === 'ArrowLeft') return Math.max(0, i - 1);
  if (key === 'Home') return 0;
  if (key === 'End') return at.length - 1;
  if (key !== 'ArrowDown' && key !== 'ArrowUp') return i;
  const down = key === 'ArrowDown';
  let to = i;
  at.forEach((t, k) => {
    if (down ? t.y <= cur.y : t.y >= cur.y) return;
    const best = at[to]!;
    const nearer = Math.abs(t.x - cur.x) < Math.abs(best.x - cur.x);
    if (to === i || (down ? t.y < best.y : t.y > best.y) || (t.y === best.y && nearer)) to = k;
  });
  return to;
}

/** Keys `gridMove` and `wrapMove` handle. */
export const GRID_KEYS: ReadonlySet<string> = new Set([
  'ArrowRight',
  'ArrowLeft',
  'ArrowDown',
  'ArrowUp',
  'Home',
  'End',
]);
