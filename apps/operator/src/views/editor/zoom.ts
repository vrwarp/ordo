import type { Zoom } from '../../state/draftJournal.ts';

export type { Zoom };

/** The sizes the slide is drawn at, smallest first; past Fit the pane scrolls. */
export const ZOOMS: readonly [Zoom, string][] = [
  [0.5, '50%'],
  [0.75, '75%'],
  ['fit', 'Fit'],
  [1.25, '125%'],
  [1.5, '150%'],
  [2, '200%'],
];
const at = (z: Zoom) => ZOOMS.findIndex(([v]) => v === (z === 1 ? 'fit' : z));

/** The next size up or down; the same at either end. */
export function zoomBy(z: Zoom, by: 1 | -1): Zoom {
  return ZOOMS[Math.min(ZOOMS.length - 1, Math.max(0, at(z) + by))]![0];
}

/** The size a list's value names. */
export const zoomOf = (v: string): Zoom => ZOOMS.find(([z]) => String(z) === v)?.[0] ?? 'fit';
/** The value a list shows for a size. */
export const zoomValue = (z: Zoom): string => String(z === 1 ? 'fit' : z);
