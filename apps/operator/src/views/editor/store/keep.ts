import {
  fromUiPersist,
  history,
  type PresentationSession,
  sessions,
  setDeckActions,
  setHistory,
  syncActiveToSessions,
  syncRegistryForSession,
  uiMemory,
  unsavedOf,
  waits,
} from './sessions.ts';
import { autoSave, sayUnsaved, shownElsewhere, told } from './autosave.ts';
import { keeping, putBack, puttingIn, savePresentationById } from './save.ts';
import { closedNow } from './closed.ts';
import { errorText, toast } from '../../../state/toasts.ts';
import { content, isDraftDirty, unanswered } from './sent.ts';
import {
  DEFAULT_EDITOR_UI,
  EMPTY_GUIDES,
  EMPTY_TEXT_RANGE,
  firstSlideId,
  NO_PREVIEW,
  useEditor,
} from './state.ts';
import { History } from '../history.ts';
import type { Presentation } from '@ordo/domain';
import { fixSelection } from './select.ts';
import { useLibrary } from '../../../state/library.ts';
import { activateSession, loadPresentation, wantedPresentationId, wantPresentation } from './open.ts';
import { type EditorUiPersist, journalRemove } from '../../../state/draftJournal.ts';
import { mergeThreeWay, same } from '../merge.ts';
import { keepBoth } from '../ops/keepBoth.ts';
import { getSlide } from '../ops.ts';
import { removeUnsaved } from '../../../state/unsaved.ts';

/*
 * Keeping, discarding and restoring unsaved drafts (part of the editor's store, editorStore.ts).
 */

/** Once the save that runs has ended: what is unsaved then was typed after it began. */
async function afterSaving(id: string): Promise<void> {
  for (let i = 0; i < 400 && unsavedOf(id)?.saving; i++) await new Promise((r) => setTimeout(r, 50));
}

/** Save deck `id` now if it has unsaved changes (Decks: leaving it, or its slide taken over). */
export async function flushDeck(id: string): Promise<void> {
  if (waits) return void (await waits.flush(id));
  if (!autoSave) return;
  await afterSaving(id);
  if (unsavedOf(id)?.dirty) await savePresentationById(id);
}

/**
 * Save deck `id`, open or not, or keep what is unsaved in it as a deck of this person's own when it is closed to them:
 * it may be in no list any more, so telling them to open it would leave them stuck (signing out, and Decks' Home).
 */
async function keepPresentation(id: string): Promise<boolean> {
  await afterSaving(id);
  if (!unsavedOf(id)?.dirty) return true;
  if (!closedNow(id)) {
    keeping.add(id);
    if (await savePresentationById(id).finally(() => keeping.delete(id))) return true;
  }
  const draft = unsavedOf(id)?.draft;
  if (!draft || !closedNow(id)) return false;
  // Loaded when it is needed: it uses this module.
  const { keptWords, saveAsCopy } = await import('../deckCopy.ts');
  try {
    const { saved, left } = await saveAsCopy(draft);
    dropDraft(id);
    told.delete(id);
    toast(keptWords(saved.title, left), left ? 'warn' : 'ok', 10_000);
    return true;
  } catch (e) {
    if (!shownElsewhere(e))
      sayUnsaved(id, `“${draft.title}” could not be saved as a copy yet: ${errorText(e)}`, 'warn', 10_000);
    return false;
  }
}

/** The draft of deck `id` is kept somewhere else now (a copy of its own): nothing here is unsaved. */
export function dropDraft(id: string): void {
  sessions.delete(id);
  unanswered.delete(id);
  putBack.delete(id);
  const s = useEditor.getState();
  if (s.id === id && s.base) {
    setHistory(new History<Presentation>(200, 800));
    useEditor.setState({
      draft: s.base,
      dirty: false,
      conflict: false,
      mergeConflicts: [],
      canUndo: false,
      canRedo: false,
      notYours: undefined,
      ...NO_PREVIEW(s),
    });
    fixSelection();
  }
  syncRegistryForSession(undefined, id);
}

/** The journal's entry of deck `id` again: the hub has its draft now (`DraftWaits.stamp`). */
export function stampDraft(id: string): void {
  if (useEditor.getState().id === id) syncActiveToSessions();
  else if (sessions.has(id)) syncRegistryForSession(sessions.get(id), id);
}

/** Discard unsaved changes for presentation `id` (active or parked). */
export async function discardPresentationById(id: string): Promise<void> {
  // Nothing newer to read: it is shown as it was saved last.
  if (closedNow(id) === 'gone') return dropDraft(id);
  sessions.delete(id);
  putBack.delete(id);
  syncRegistryForSession(undefined, id);
  if (useEditor.getState().id === id) {
    const libP = useLibrary.getState().data.presentations.find((p) => p.id === id);
    await loadPresentation(id, libP);
  }
}

setDeckActions({ save: savePresentationById, keep: keepPresentation, discard: discardPresentationById });

/**
 * Restore a persisted presentation draft from the IndexedDB recovery journal (`ordo-drafts`). False when this page has
 * unsaved changes of its own in that deck and the two cannot be combined: then neither is touched. The library need not
 * have the deck: Booth can open one that is not shared with it, for whoever may (draftRecovery.ts asked the hub).
 */
export function restorePresentationDraftFromJournal(
  id: string,
  base: Presentation,
  draft: Presentation,
  slideId?: string,
  ui?: EditorUiPersist,
  sent?: Presentation[],
): boolean {
  const remote = useLibrary.getState().data.presentations.find((p) => p.id === id);
  if (remote && same(content(draft), content(remote))) return true;
  if (sent?.length) unanswered.set(id, [...sent, ...(unanswered.get(id) ?? [])]);
  if (!isDraftDirty(base, draft)) return true;
  // The deck was open again before anyone answered, and somebody typed: their words are not written over.
  const now = unsavedOf(id);
  if (now?.dirty && now.base && now.draft) {
    const kept = autoSave ? keepBoth(base, draft, now.draft, autoSave.by() || 'Someone') : undefined;
    const merged = kept ? kept.p : mergeThreeWay(base, draft, now.draft).merged;
    if (!merged) return false;
    const next = { ...merged, rev: now.base.rev };
    if (useEditor.getState().id === id) {
      history.push(now.draft);
      useEditor.setState({ draft: next, dirty: true, canUndo: history.canUndo, canRedo: history.canRedo });
      fixSelection();
      syncActiveToSessions();
    } else {
      const parked = sessions.get(id)!;
      parked.history.push(parked.draft);
      parked.draft = next;
      syncRegistryForSession(parked, id);
    }
    const n = kept?.second.length ?? 0;
    if (n)
      toast(
        `You changed ${n === 1 ? `slide ${kept!.second[0]!.n}` : `${n} slides`} in the restored draft and again after it. The restored ${n === 1 ? 'version is right after it' : 'versions are right after them'}, hidden.`,
        'warn',
        12_000,
      );
    return true;
  }
  const h = new History<Presentation>(200, 800);
  h.push(base);
  const resolvedUi = fromUiPersist(ui);
  const validSlide = slideId && getSlide(draft, slideId) ? slideId : firstSlideId(draft);
  const sess: PresentationSession = {
    id,
    base,
    draft,
    history: h,
    slideId: validSlide,
    objectId: undefined,
    objectIds: [],
    dirty: true,
    saving: false,
    conflict: false,
    mergeConflicts: [],
    ui: resolvedUi,
  };
  sessions.set(id, sess);
  uiMemory.set(id, { slideId: validSlide, ui: resolvedUi });
  syncRegistryForSession(sess, id);
  // The editor is open on this deck, or waits for it, or could not get it: it has the restored draft at once.
  if (useEditor.getState().id === id || wantedPresentationId === id) activateSession(sess);
  return true;
}

export function resetEditorSessionsForTests(): void {
  for (const id of sessions.keys()) {
    removeUnsaved(`pres:${id}`);
    journalRemove(`pres:${id}`);
  }
  const curId = useEditor.getState().id;
  if (curId) {
    removeUnsaved(`pres:${curId}`);
    journalRemove(`pres:${curId}`);
  }
  sessions.clear();
  uiMemory.clear();
  told.clear();
  unanswered.clear();
  puttingIn.clear();
  putBack.clear();
  wantPresentation(undefined);
  setHistory(new History<Presentation>(200, 800));
  useEditor.setState({
    id: undefined,
    base: undefined,
    draft: undefined,
    slideId: undefined,
    objectId: undefined,
    objectIds: [],
    dirty: false,
    saving: false,
    conflict: false,
    mergeConflicts: [],
    guides: EMPTY_GUIDES,
    canUndo: false,
    canRedo: false,
    chartGrid: undefined,
    cell: undefined,
    cellRange: undefined,
    inlineEditingId: undefined,
    inlineEditingCell: undefined,
    textRange: EMPTY_TEXT_RANGE,
    loadError: undefined,
    ui: { ...DEFAULT_EDITOR_UI },
    refused: {},
    notYours: undefined,
  });
}
