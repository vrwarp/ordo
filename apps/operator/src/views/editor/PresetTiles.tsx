import { type ReactNode, useEffect, useRef } from 'react';
import { isCoarsePointer } from '../../components/pointer.ts';

/*
 * PresetTiles (design-editor-tools §3 "Shared pieces", P2, P3): a row of plain-word tiles, "None" first, the
 * current value pressed, and one "Options" disclosure under the row (level 2). A click or a tap commits. On a
 * fine pointer, resting on a tile for 80 ms previews it (`onPreview`, the editor's previewOverride seam, only
 * for fields cheap to draw); leaving the row ends the preview. No hover on a coarse pointer. W's Text look,
 * Glow and Bend rows, S's Change shape and E's effect rows are built on it.
 */

/** A tile must be rested on this long before it previews (no preview while sweeping a row, §4.3). */
export const HOVER_PREVIEW_MS = 80;

export interface PresetTile<T> {
  readonly id: string;
  readonly label: string;
  readonly value: T;
  readonly icon?: ReactNode;
}

export interface PresetTilesProps<T> {
  readonly label: string;
  readonly tiles: readonly PresetTile<T>[];
  /** The value now (undefined: None); a tile is pressed when `same(current, its value)`. */
  readonly current: T | undefined;
  /** None's label ('None', 'Off'); false: no None tile. */
  readonly none?: string | false;
  readonly disabled?: boolean;
  /** Pick: a tile's value, or undefined for None. */
  onPick(v: T | undefined): void;
  /** Preview a tile's value on hover (desktop), undefined to end it. */
  onPreview?(v: T | undefined, tile: string | undefined): void;
  /** Equality of values (default `Object.is`, then JSON). */
  readonly same?: (a: T | undefined, b: T | undefined) => boolean;
  /** Level 2, collapsed under the row. */
  readonly options?: ReactNode;
}

const defaultSame = <T,>(a: T | undefined, b: T | undefined) =>
  Object.is(a, b) || (a !== undefined && b !== undefined && JSON.stringify(a) === JSON.stringify(b));

export function PresetTiles<T>({
  label,
  tiles,
  current,
  none = 'None',
  disabled,
  onPick,
  onPreview,
  same = defaultSame,
  options,
}: PresetTilesProps<T>) {
  const timer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  const previewing = useRef(false);
  const stop = () => {
    if (timer.current) clearTimeout(timer.current);
    timer.current = undefined;
    if (previewing.current) {
      previewing.current = false;
      onPreview?.(undefined, undefined);
    }
  };
  // biome-ignore lint/correctness/useExhaustiveDependencies: end a preview on unmount only
  useEffect(() => stop, []);
  const hover = (id: string, v: T | undefined) => {
    if (!onPreview || disabled || isCoarsePointer()) return;
    if (timer.current) clearTimeout(timer.current);
    timer.current = setTimeout(() => {
      previewing.current = true;
      onPreview(v, id);
    }, HOVER_PREVIEW_MS);
  };
  const all: { id: string; label: string; value: T | undefined; icon?: ReactNode }[] = [
    ...(none === false ? [] : [{ id: 'none', label: none, value: undefined }]),
    ...tiles,
  ];
  return (
    <div className="preset-tiles">
      <div className="preset-row" role="group" aria-label={label} onMouseLeave={stop}>
        <span className="preset-label">{label}</span>
        {all.map((t) => {
          const on = t.value === undefined ? current === undefined : same(current, t.value);
          return (
            <button
              key={t.id}
              type="button"
              className={`preset-tile${on ? ' on' : ''}`}
              data-tile={t.id}
              aria-pressed={on}
              disabled={disabled}
              onMouseEnter={() => hover(t.id, t.value)}
              onClick={() => {
                stop();
                onPick(t.value);
              }}
            >
              {t.icon}
              <span>{t.label}</span>
            </button>
          );
        })}
      </div>
      {options && (
        <details className="preset-options">
          <summary>Options</summary>
          {options}
        </details>
      )}
    </div>
  );
}
