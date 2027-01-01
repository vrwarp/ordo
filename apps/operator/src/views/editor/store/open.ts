import {
  history,
  type PresentationSession,
  sessions,
  setHistory,
  syncActiveToSessions,
  syncRegistryForSession,
  uiMemory,
} from './sessions.ts';
import { DEFAULT_EDITOR_UI, EMPTY_GUIDES, EMPTY_TEXT_RANGE, firstSlideId, useEditor } from './state.ts';
import { fixSelection, selectSlide } from './select.ts';
import type { Presentation } from '@ordo/domain';
import { unanswered } from './sent.ts';
import { History } from '../history.ts';
import { getSlide } from '../ops.ts';
import { api, ApiFailure } from '@ordo/client';
import { hasOwners } from '../../../lib/access.ts';
import { upsertLocal, useLibrary } from '../../../state/library.ts';
import { refuseDeck } from './closed.ts';
import { autoSave } from './autosave.ts';
import { errorText, whyNot } from '../../../state/toasts.ts';

/*
 * Opening a deck, and coming back to a parked one (part of the editor's store, editorStore.ts).
 */

/** Monotonic target id for `enterPresentation` so an earlier presentation's slow GET cannot clobber a newer one. */
export let wantedPresentationId: string | undefined;

export function wantPresentation(id: string | undefined): void {
  wantedPresentationId = id;
}

export function activateSession(sess: PresentationSession): void {
  setHistory(sess.history);
  useEditor.setState({
    id: sess.id,
    base: sess.base,
    draft: sess.draft,
    slideId: sess.slideId ?? firstSlideId(sess.draft),
    objectId: sess.objectId,
    objectIds: [...sess.objectIds],
    dirty: sess.dirty,
    saving: sess.saving,
    conflict: sess.conflict,
    mergeConflicts: [...sess.mergeConflicts],
    guides: EMPTY_GUIDES,
    canUndo: history.canUndo,
    canRedo: history.canRedo,
    cell: sess.cell,
    cellRange: sess.cellRange,
    inlineEditingId: undefined,
    inlineEditingCell: undefined,
    textRange: EMPTY_TEXT_RANGE,
    loadError: undefined,
    chartGrid: undefined,
    ui: { ...sess.ui },
  });
  fixSelection();
}

/**
 * Open presentation `p` cleanly as the active presentation (clearing any prior draft/history for `p.id`).
 * Any *other* presentation that was active and dirty is parked in `sessions` first so its edits are never lost.
 */
export function openPresentation(p: Presentation): void {
  const prev = useEditor.getState();
  if (prev.id && prev.id !== p.id) {
    syncActiveToSessions();
  }
  wantPresentation(p.id);
  sessions.delete(p.id);
  unanswered.delete(p.id);
  syncRegistryForSession(undefined, p.id);
  setHistory(new History<Presentation>(200, 800));
  const remembered = uiMemory.get(p.id);
  const candidateSlide = prev.id === p.id && prev.slideId ? prev.slideId : remembered?.slideId;
  const keepSlide = candidateSlide && getSlide(p, candidateSlide) ? candidateSlide : undefined;
  const nextUi = remembered ? { ...remembered.ui } : { ...DEFAULT_EDITOR_UI };
  useEditor.setState({
    id: p.id,
    base: p,
    draft: p,
    slideId: keepSlide ?? firstSlideId(p),
    objectId: undefined,
    objectIds: [],
    dirty: false,
    saving: false,
    conflict: false,
    mergeConflicts: [],
    guides: EMPTY_GUIDES,
    canUndo: false,
    canRedo: false,
    cell: undefined,
    cellRange: undefined,
    inlineEditingId: undefined,
    inlineEditingCell: undefined,
    textRange: EMPTY_TEXT_RANGE,
    loadError: undefined,
    chartGrid: undefined,
    ui: nextUi,
  });
}

/** The deck is on this slide when the editor is opened on it, whether it is loaded already or not. */
export function openAtSlide(id: string, slideId: string): void {
  if (useEditor.getState().id === id) {
    selectSlide(slideId);
    return;
  }
  uiMemory.set(id, { ui: uiMemory.get(id)?.ui ?? { ...DEFAULT_EDITOR_UI }, slideId });
  const parked = sessions.get(id);
  if (parked && getSlide(parked.draft, slideId))
    Object.assign(parked, {
      slideId,
      objectId: undefined,
      objectIds: [],
      cell: undefined,
      cellRange: undefined,
    });
}

/**
 * Loads deck `id` from the hub, else from `fallback`, without what was done to it here. `held`: the version this page
 * shows of it already; where nobody saved the deck since, it stays as it is, with its undo steps and its open text box.
 */
export async function loadPresentation(
  id: string,
  fallback?: Presentation,
  held?: Presentation,
): Promise<void> {
  wantPresentation(id);
  const show = (p: Presentation) => {
    const { id: open, base } = useEditor.getState();
    // Another version than the one held came in meanwhile: a save of this page, or somebody else's.
    const same = held && open === id && base && (base === held ? p.rev === held.rev : p.rev <= base.rev);
    if (same) useEditor.setState({ loadError: undefined });
    else openPresentation(p);
  };
  const unsaved = () => useEditor.getState().id === id && useEditor.getState().dirty;
  // Asked for with changes in it, they are to go. Else they came while the hub was asked, from "Restore": they stay.
  const discards = unsaved();
  const settled = () => wantedPresentationId !== id || (!discards && unsaved());
  try {
    const p = await api<Presentation>(`/presentations/${id}`);
    if (settled()) return;
    show(p);
  } catch (e) {
    if (settled()) return;
    // The copy on this computer may be older than what was taken away: the hub's word counts.
    if (e instanceof ApiFailure && e.status === 404 && hasOwners(useLibrary.getState().data)) {
      refuseDeck(id, 'gone');
      useEditor.setState({ loadError: 'It is not shared with you, or it was deleted.' });
    } else if (fallback) show(fallback);
    else useEditor.setState({ loadError: autoSave ? whyNot(e) : errorText(e) });
  }
}

/**
 * Enter `#/edit/:id` from `EditorView`: parks any previous presentation's edits, restores a parked dirty
 * session for `id` immediately with its full undo stack and workspace UI, or asks the hub for it when clean. The deck
 * this page had open last, back from another page (Practice) and not saved by anybody since, goes on as it was left.
 */
export async function enterPresentation(id: string, fallback?: Presentation): Promise<void> {
  const cur = useEditor.getState();
  if (cur.id === id && (cur.dirty || cur.saving || cur.conflict) && cur.draft) {
    wantPresentation(id);
    syncActiveToSessions();
    return;
  }
  syncActiveToSessions();
  wantPresentation(id);
  const parked = sessions.get(id);
  if (parked && (parked.dirty || parked.saving || parked.conflict)) {
    activateSession(parked);
    return;
  }
  await loadPresentation(id, fallback, cur.id === id && cur.draft ? cur.base : undefined);
}

/** Discard local changes and load the latest version from the hub. */
export async function reloadLatest(): Promise<void> {
  const s = useEditor.getState();
  if (!s.id) return;
  sessions.delete(s.id);
  syncRegistryForSession(undefined, s.id);
  await loadPresentation(s.id);
}

export function replaceBase(p: Presentation): void {
  openPresentation(p);
  upsertLocal('presentations', p);
}
