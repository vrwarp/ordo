import type { ShapeObject, Theme } from '@ordo/domain';
import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { fmtShortcut } from '../../components/ContextMenu.tsx';
import { Icon } from '../../components/Icons.tsx';
import { usePopupOf } from '../../components/popupOf.ts';
import { toast } from '../../state/toasts.ts';
import { GRID_KEYS, gridMove } from './InsertPopover.tsx';
import { newTable, parseTableClipboard, sizeWords } from './ops/table.ts';

const CLIPBOARD_HINT = `paste on the slide or in a table cell with ${fmtShortcut('V')}.`;

const GRID_COLS = 8;
const GRID_ROWS = 6;
const POPOVER_W = 244;
const VIEWPORT_PAD = 10;

export function TableInsertPicker({
  theme,
  disabled,
  onInsert,
}: {
  theme: Theme;
  disabled: boolean;
  onInsert: (table: ShapeObject) => void;
}) {
  const [open, setOpen] = useState(false);
  const [hover, setHover] = useState<{ r: number; c: number }>({ r: 4, c: 4 });
  const [headerRow, setHeaderRow] = useState(true);
  const [bandedRows, setBandedRows] = useState(true);
  const [pos, setPos] = useState<{ top: number; left: number }>({ top: 0, left: 0 });
  const btnRef = useRef<HTMLButtonElement>(null);
  const popRef = useRef<HTMLDivElement>(null);

  usePopupOf(popRef, btnRef.current, open, () => setOpen(false));

  useLayoutEffect(() => {
    if (!open || !btnRef.current || typeof window === 'undefined') return;
    const place = () => {
      const r = btnRef.current!.getBoundingClientRect();
      const left = Math.max(VIEWPORT_PAD, Math.min(r.left, window.innerWidth - POPOVER_W - VIEWPORT_PAD));
      const top = Math.min(r.bottom + 6, window.innerHeight - 280);
      setPos({ top, left });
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
    const onDown = (e: PointerEvent) => {
      const t = e.target as Node | null;
      if (!t || popRef.current?.contains(t) || btnRef.current?.contains(t)) return;
      setOpen(false);
    };
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.stopPropagation();
        setOpen(false);
        btnRef.current?.focus();
      }
    };
    document.addEventListener('pointerdown', onDown, true);
    document.addEventListener('keydown', onKey, true);
    return () => {
      document.removeEventListener('pointerdown', onDown, true);
      document.removeEventListener('keydown', onKey, true);
    };
  }, [open]);

  const commit = (rows: number, cols: number) => {
    onInsert(newTable(theme, { rows, cols, headerRow, bandedRows }));
    setOpen(false);
  };

  const pasteFromClipboard = async () => {
    try {
      const text = await navigator.clipboard.readText();
      const matrix = parseTableClipboard('', text);
      if (!matrix) {
        toast('Copy the cells in the spreadsheet first.', 'warn');
        return;
      }
      onInsert(newTable(theme, { cells: matrix, headerRow, bandedRows }));
      setOpen(false);
      toast(
        `Inserted a table of ${sizeWords(matrix.length, Math.max(...matrix.map((r) => r.length)))}`,
        'ok',
      );
    } catch {
      toast(`The browser did not let ordo read the clipboard: ${CLIPBOARD_HINT}`, 'warn');
    }
  };

  return (
    <>
      <button
        ref={btnRef}
        type="button"
        className={`small ghost${open ? ' on' : ''}`}
        disabled={disabled}
        aria-haspopup="dialog"
        aria-expanded={open}
        title="Insert a table"
        onClick={() => setOpen((v) => !v)}
      >
        <Icon name="plus" size={12} /> Table
      </button>
      {open &&
        typeof document !== 'undefined' &&
        createPortal(
          <div
            ref={popRef}
            className="tbl-insert-pop"
            role="dialog"
            aria-label="Insert table"
            style={{ top: pos.top, left: pos.left, width: POPOVER_W }}
          >
            <div className="tbl-pop-head">
              <span className="tbl-pop-title">Insert table</span>
              <span className="tbl-dim-badge" aria-live="polite">
                {hover.c} × {hover.r}
              </span>
            </div>
            <div
              className="tbl-grid-picker"
              role="grid"
              aria-label="Table size picker"
              onMouseLeave={() => setHover({ r: 4, c: 4 })}
            >
              {Array.from({ length: GRID_ROWS }, (_, rIdx) => {
                const r = rIdx + 1;
                return (
                  <div key={r} role="row" className="tbl-grid-row">
                    {Array.from({ length: GRID_COLS }, (_, cIdx) => {
                      const c = cIdx + 1;
                      const active = r <= hover.r && c <= hover.c;
                      return (
                        <button
                          key={c}
                          type="button"
                          role="gridcell"
                          className={`tbl-grid-cell${active ? ' active' : ''}`}
                          aria-label={`${c} by ${r} table`}
                          onMouseEnter={() => setHover({ r, c })}
                          onFocus={() => setHover({ r, c })}
                          onClick={() => commit(r, c)}
                        />
                      );
                    })}
                  </div>
                );
              })}
            </div>
            <div className="tbl-pop-options">
              <label className="tbl-check-row">
                <input type="checkbox" checked={headerRow} onChange={(e) => setHeaderRow(e.target.checked)} />
                <span>Header row</span>
              </label>
              <label className="tbl-check-row">
                <input
                  type="checkbox"
                  checked={bandedRows}
                  onChange={(e) => setBandedRows(e.target.checked)}
                />
                <span>Banded rows</span>
              </label>
            </div>
            <div className="tbl-pop-footer">
              <button
                type="button"
                className="small ghost tbl-paste-btn"
                onClick={() => void pasteFromClipboard()}
              >
                Paste from a spreadsheet…
              </button>
            </div>
          </div>,
          document.body,
        )}
    </>
  );
}

/*
 * Track I (design-editor-tools §3.4): the table gallery on the shared InsertPopover and in the coarse Insert
 * panel. A 6 x 6 size grid: arrow keys move the highlight, Enter inserts; a tap or click on a cell inserts; no
 * choice depends on hover (hover only previews the size). Cells are 44 px on a coarse pointer (styles.css).
 * The gallery closes after one insert (P3); with track I off the picker above is used unchanged.
 */

const SIZE_COLS = 6;
const SIZE_ROWS = 6;

export function TableSizeGrid({ onPick }: { onPick: (rows: number, cols: number) => void }) {
  const [at, setAt] = useState(3 * SIZE_COLS + 3);
  const cells = useRef<(HTMLButtonElement | null)[]>([]);
  const r = Math.floor(at / SIZE_COLS) + 1;
  const c = (at % SIZE_COLS) + 1;
  const move = (next: number) => {
    setAt(next);
    cells.current[next]?.focus();
  };
  return (
    <div className="ins-table">
      <div className="tbl-pop-head">
        <span className="tbl-pop-title">Size</span>
        <span className="tbl-dim-badge" aria-live="polite">
          {c} × {r}
        </span>
      </div>
      <div
        className="ins-table-grid"
        role="grid"
        aria-label="Table size"
        onKeyDown={(e) => {
          if (GRID_KEYS.has(e.key)) {
            e.preventDefault();
            move(gridMove(at, e.key, SIZE_COLS, SIZE_COLS * SIZE_ROWS));
          } else if (e.key === 'Enter') {
            e.preventDefault();
            onPick(r, c);
          }
        }}
      >
        {Array.from({ length: SIZE_ROWS }, (_, ri) => (
          // biome-ignore lint/suspicious/noArrayIndexKey: a fixed grid
          <div key={ri} role="row" className="ins-table-row">
            {Array.from({ length: SIZE_COLS }, (_, ci) => {
              const i = ri * SIZE_COLS + ci;
              const lit = ri + 1 <= r && ci + 1 <= c;
              return (
                <button
                  // biome-ignore lint/suspicious/noArrayIndexKey: a fixed grid
                  key={ci}
                  ref={(el) => {
                    cells.current[i] = el;
                  }}
                  type="button"
                  role="gridcell"
                  tabIndex={i === at ? 0 : -1}
                  className={`ins-table-cell${lit ? ' active' : ''}`}
                  aria-label={`${ci + 1} by ${ri + 1} table`}
                  onMouseEnter={() => setAt(i)}
                  onFocus={() => setAt(i)}
                  onClick={() => onPick(ri + 1, ci + 1)}
                />
              );
            })}
          </div>
        ))}
      </div>
    </div>
  );
}

/** The table gallery: the size grid, the header and band options, and Paste. */
export function TableGallery({ theme, onInsert }: { theme: Theme; onInsert: (table: ShapeObject) => void }) {
  const [headerRow, setHeaderRow] = useState(true);
  const [bandedRows, setBandedRows] = useState(true);
  const paste = async () => {
    try {
      const text = await navigator.clipboard.readText();
      const matrix = parseTableClipboard('', text);
      if (!matrix) {
        toast('Copy the cells in the spreadsheet first.', 'warn');
        return;
      }
      onInsert(newTable(theme, { cells: matrix, headerRow, bandedRows }));
    } catch {
      toast(`The browser did not let ordo read the clipboard: ${CLIPBOARD_HINT}`, 'warn');
    }
  };
  return (
    <div className="ins-gallery" data-gallery="table">
      <TableSizeGrid
        onPick={(rows, cols) => onInsert(newTable(theme, { rows, cols, headerRow, bandedRows }))}
      />
      <div className="tbl-pop-options">
        <label className="tbl-check-row">
          <input type="checkbox" checked={headerRow} onChange={(e) => setHeaderRow(e.target.checked)} />
          <span>Header row</span>
        </label>
        <label className="tbl-check-row">
          <input type="checkbox" checked={bandedRows} onChange={(e) => setBandedRows(e.target.checked)} />
          <span>Banded rows</span>
        </label>
      </div>
      <button type="button" className="small ghost tbl-paste-btn" onClick={() => void paste()}>
        Paste from a spreadsheet…
      </button>
    </div>
  );
}
