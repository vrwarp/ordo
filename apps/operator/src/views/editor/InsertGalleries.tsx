import type { Media, SlideObject, Theme } from '@ordo/domain';
import { lazy, type ReactNode, Suspense, useRef, useState } from 'react';
import type { EditorTools } from './editorTools.ts';
import { GRID_KEYS, gridMove } from './InsertPopover.tsx';
import type { InsertKindId } from './insertKinds.ts';
import { newShape } from './ops.ts';
import {
  ChartGallery,
  ProgressGallery,
  QrGallery,
  ShapeInsertGallery,
  WordArtGallery,
} from './editorParts.tsx';
import type { InsertColours } from './shapeInsert.ts';
import { TableGallery } from './TableInsertPicker.tsx';

/*
 * The insert galleries behind the registry's gallery entries (design-editor-tools §2, P3: an insert gallery
 * closes after one insert, so `onInsert` is called once and the host closes it). Track I's: the shape gallery
 * of 0.14.0's three shapes (S replaces it with the preset gallery under SHAPE_TOOLS_ON) and the table gallery.
 * W adds 'wordart'; S adds 'line' (the lines and arrows alone) and 'progress' (ShapeTools.tsx).
 */

const CountdownGallery = lazy(() =>
  import('../countdown/CountdownGallery.tsx').then((m) => ({ default: m.CountdownGallery })),
);

export interface GalleryProps {
  readonly theme: Theme;
  readonly tools: EditorTools;
  /** Track S: the colours a new shape, line or progress bar takes on this slide (shapeInsert.ts). */
  readonly colours?: InsertColours;
  /**
   * Insert these objects (one `change()`, one undo step); the host then closes the gallery. `edit`: the last
   * one is a text box to type into at once (S's callouts).
   */
  onInsert(objects: SlideObject[], opts?: { edit?: boolean; draw?: boolean }): void;
  /** A countdown was chosen: no object, it fills the slide behind them (design/38). */
  onCountdown?(media: Media): void;
}

const LEGACY_SHAPES = [
  { id: 'rect', label: 'Rectangle' },
  { id: 'ellipse', label: 'Oval' },
  { id: 'line', label: 'Line' },
] as const;

function ShapeIcon({ kind }: { kind: 'rect' | 'ellipse' | 'line' }) {
  return (
    <svg width="28" height="28" viewBox="0 0 28 28" aria-hidden="true">
      {kind === 'rect' && <rect x="4" y="7" width="20" height="14" fill="currentColor" />}
      {kind === 'ellipse' && <ellipse cx="14" cy="14" rx="10" ry="7" fill="currentColor" />}
      {kind === 'line' && <line x1="4" y1="22" x2="24" y2="6" stroke="currentColor" strokeWidth="2.5" />}
    </svg>
  );
}

/** 0.14.0's shapes as gallery tiles: arrow keys move, Enter or a tap inserts. */
export function LegacyShapeGallery({ onInsert }: GalleryProps) {
  const [at, setAt] = useState(0);
  const tiles = useRef<(HTMLButtonElement | null)[]>([]);
  return (
    <div className="ins-gallery" data-gallery="shape">
      <div
        className="ins-shape-grid"
        role="grid"
        aria-label="Shapes"
        onKeyDown={(e) => {
          if (!GRID_KEYS.has(e.key)) return;
          e.preventDefault();
          const next = gridMove(at, e.key, LEGACY_SHAPES.length, LEGACY_SHAPES.length);
          setAt(next);
          tiles.current[next]?.focus();
        }}
      >
        <div role="row" className="ins-shape-row">
          {LEGACY_SHAPES.map((s, i) => (
            <button
              key={s.id}
              ref={(el) => {
                tiles.current[i] = el;
              }}
              type="button"
              role="gridcell"
              tabIndex={i === at ? 0 : -1}
              className="ins-shape-tile"
              data-shape={s.id}
              aria-label={s.label}
              onFocus={() => setAt(i)}
              onClick={() => onInsert([newShape(s.id)])}
            >
              <ShapeIcon kind={s.id} />
              <span>{s.label}</span>
            </button>
          ))}
        </div>
      </div>
    </div>
  );
}

/** The gallery of a registry entry, or undefined for an action entry. */
export function galleryFor(id: InsertKindId, props: GalleryProps): ReactNode | undefined {
  switch (id) {
    case 'shape':
      return props.tools.shapes ? <ShapeInsertGallery {...props} /> : <LegacyShapeGallery {...props} />;
    case 'line':
      return props.tools.shapes ? <ShapeInsertGallery {...props} lines /> : undefined;
    case 'progress':
      return props.tools.shapes ? <ProgressGallery {...props} /> : undefined;
    case 'table':
      return <TableGallery theme={props.theme} onInsert={(t) => props.onInsert([t])} />;
    case 'wordart':
      return props.tools.wordart ? <WordArtGallery {...props} /> : undefined;
    case 'chart':
      return props.tools.charts ? <ChartGallery {...props} /> : undefined;
    case 'qr':
      return <QrGallery {...props} />;
    case 'countdown':
      return (
        <Suspense fallback={<span className="muted">Loading…</span>}>
          <CountdownGallery onPick={(m) => props.onCountdown?.(m)} />
        </Suspense>
      );
    default:
      return undefined;
  }
}
