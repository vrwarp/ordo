/** How this browser's presenter view is laid out: the slide's share of the width, the grid, the notes' size. */
export type PresenterPrefs = { split: number; grid: boolean; notes: number };

const KEY = 'ordo.presenter';
export const MIN_SPLIT = 30;
export const MAX_SPLIT = 80;
const NOTES = [14, 16, 18, 20, 22, 26, 30, 36, 42, 50, 60, 72];

/** Stored or dragged values, held to what the page can show. */
export function cleanPrefs(v: unknown): PresenterPrefs {
  const p = (typeof v === 'object' && v ? v : {}) as Partial<Record<keyof PresenterPrefs, unknown>>;
  const split = typeof p.split === 'number' && Number.isFinite(p.split) ? p.split : 60;
  return {
    split: Math.min(MAX_SPLIT, Math.max(MIN_SPLIT, split)),
    grid: p.grid === true,
    notes: NOTES.includes(p.notes as number) ? (p.notes as number) : 22,
  };
}

/** The next size of the notes, or the same at either end. */
export function stepNotes(size: number, step: 1 | -1): number {
  return NOTES[NOTES.indexOf(size) + step] ?? size;
}

export function readPresenterPrefs(): PresenterPrefs {
  try {
    return cleanPrefs(JSON.parse(localStorage.getItem(KEY) ?? 'null'));
  } catch {
    return cleanPrefs(null);
  }
}

export function savePresenterPrefs(p: PresenterPrefs): void {
  try {
    localStorage.setItem(KEY, JSON.stringify(p));
  } catch {
    /* no storage: this visit only */
  }
}

export type MobilePresenterFocus = 'slides' | 'notes';
const MOBILE_KEY = 'ordo.presenter.mobileView';

export function readMobilePresenterFocus(): MobilePresenterFocus {
  try {
    return localStorage.getItem(MOBILE_KEY) === 'notes' ? 'notes' : 'slides';
  } catch {
    return 'slides';
  }
}

export function saveMobilePresenterFocus(v: MobilePresenterFocus): void {
  try {
    localStorage.setItem(MOBILE_KEY, v);
  } catch {
    /* no storage: this visit only */
  }
}
