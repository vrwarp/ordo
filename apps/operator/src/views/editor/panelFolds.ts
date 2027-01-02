import { create } from 'zustand';
import type { SectionGroup } from './objectSections.ts';

/*
 * ed1 EO-2a: which of an object's panel groups are open, for the editor session (not stored). Content opens by
 * default; Arrange and Advanced open themselves when their summary is non-empty the first time the object is shown;
 * Look (EO-2b, owner 2026-12-21) only when its summary is non-empty and the object came from an imported file
 * (`importedObject`: effects a volunteer added here keep Look folded). The user's open/close wins after that.
 */

type Folds = Partial<Record<SectionGroup, boolean>>;

export const usePanelFolds = create<{ folds: Record<string, Folds> }>(() => ({ folds: {} }));

/**
 * The group's first-shown state: Content open; Look open when its summary is non-empty and `imported` (the object
 * came from an imported file), or when it is what the object is mostly changed by (`main`: a line's width, dash and
 * heads); Arrange and Advanced open when their summary is non-empty.
 */
export function foldDefault(
  group: SectionGroup,
  summary: readonly string[],
  imported = false,
  main = false,
): boolean {
  if (group === 'content') return true;
  if (group === 'look') return main || (imported && summary.length > 0);
  return summary.length > 0;
}

/**
 * Whether `group` of object `id` is open: the remembered state, else the first-shown one, remembered now (outside
 * a render it is written at once; a render reads it through `useFoldOpen`).
 */
export function foldOpen(
  id: string,
  group: SectionGroup,
  summary: readonly string[],
  imported = false,
): boolean {
  const now = usePanelFolds.getState().folds[id]?.[group];
  if (now !== undefined) return now;
  const open = foldDefault(group, summary, imported);
  setFoldOpen(id, group, open);
  return open;
}

export function setFoldOpen(id: string, group: SectionGroup, open: boolean): void {
  const folds = usePanelFolds.getState().folds;
  if (folds[id]?.[group] === open) return;
  usePanelFolds.setState({ folds: { ...folds, [id]: { ...folds[id], [group]: open } } });
}

/** For the tests and a new editor session. */
export function resetPanelFolds(): void {
  usePanelFolds.setState({ folds: {} });
  Object.assign(usePanelFolds.getInitialState(), { folds: {} });
}

/** The panel's read: the remembered state or the first-shown one (remembered after the render). */
export function useFoldState(
  id: string,
  group: SectionGroup,
  summary: readonly string[],
  imported = false,
  main = false,
): boolean {
  const stored = usePanelFolds((s) => s.folds[id]?.[group]);
  return stored ?? foldDefault(group, summary, imported, main);
}

/**
 * Open the panel group holding the section `sectionId` of object `id`, then scroll to the section (the bar's
 * "More effects…", "More bends…").
 */
export function openPanelSection(id: string, group: SectionGroup | undefined): void {
  if (group) setFoldOpen(id, group, true);
}
