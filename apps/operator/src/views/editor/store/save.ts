import type { Presentation } from '@ordo/domain';
import { autoSave, sayUnsaved, shownElsewhere, told } from './autosave.ts';
import { content, isDraftDirty, noteSent, refusedSent, sentBefore, unanswered } from './sent.ts';
import { upsertLocal, useLibrary } from '../../../state/library.ts';
import { currentSlide, type EditorState, useEditor } from './state.ts';
import {
  history,
  isParked,
  type PresentationSession,
  sessions,
  syncActiveToSessions,
  syncRegistryForSession,
  unsavedOf,
  waits,
} from './sessions.ts';
import { api, ApiFailure } from '@ordo/client';
import { closedNow, refusedSave } from './closed.ts';
import { saveSizeCheck } from '../../../lib/sizes.ts';
import { FILE_FORM_REFUSAL, fileFormGuard } from '../fileForm.ts';
import { errorText, toast } from '../../../state/toasts.ts';
import { type MergeConflict, prepareMerge, same, theirsOf } from '../merge.ts';
import { activateSession, openPresentation } from './open.ts';
import { keepBoth } from '../ops/keepBoth.ts';
import { navigate } from '../../../useRoute.ts';
import type { RevisionInfo } from '@ordo/protocol';
import { onlyJobSaves, rebaseOnJobs } from '../../../lib/pptxImport.ts';
import { fixSelection, selectObjects } from './select.ts';

/*
 * Saving, and merging with what others saved (part of the editor's store, editorStore.ts).
 */

/** Presentations already warned about this session for passing the presentation budget (8 MiB, design/27 §3.4). */
const warnedLarge = new Set<string>();

/** The person's draft on the hub that the next save of a deck puts in: it goes with the save, on the hub's side. */
export const puttingIn = new Map<string, number>();

export function putsInDraft(id: string, draftRev: number | undefined): void {
  if (draftRev === undefined) puttingIn.delete(id);
  else puttingIn.set(id, draftRev);
}

/**
 * Drafts of an earlier visit that Decks put back without asking (`draftRecovery.ts`), by deck: what is said once the hub
 * has all of it. Such a save is a version of its own in the history, so the one before it stays there.
 */
export const putBack = new Map<string, () => void>();

/**
 * `sent` is on the hub as `saved`: whatever holds the deck now goes on from there, with what was typed since. The deck may
 * have been opened, or left, while the save ran.
 */
function saveLanded(saved: Presentation, sent: Presentation): void {
  told.delete(saved.id);
  puttingIn.delete(saved.id);
  unanswered.delete(saved.id);
  // An earlier save of this page may be found under what somebody else saved since (`landedBelow`).
  if ((useLibrary.getState().data.presentations.find((p) => p.id === saved.id)?.rev ?? 0) <= saved.rev)
    upsertLocal('presentations', saved);
  const typedSince = (draft: Presentation | undefined) =>
    !!draft && draft !== sent && isDraftDirty(saved, draft);
  const cur = useEditor.getState();
  if (!typedSince(cur.id === saved.id ? cur.draft : sessions.get(saved.id)?.draft)) {
    putBack.get(saved.id)?.();
    putBack.delete(saved.id);
  }
  if (cur.id === saved.id) {
    const dirty = typedSince(cur.draft);
    useEditor.setState({
      base: saved,
      draft: dirty ? { ...cur.draft!, rev: saved.rev } : saved,
      dirty,
      saving: false,
      conflict: false,
      mergeConflicts: [],
      notYours: undefined,
    });
    syncActiveToSessions();
    return;
  }
  const parked = sessions.get(saved.id);
  if (parked && typedSince(parked.draft)) {
    parked.base = saved;
    parked.draft = { ...parked.draft, rev: saved.rev };
    parked.dirty = true;
    parked.saving = false;
    parked.conflict = false;
    parked.mergeConflicts = [];
    syncRegistryForSession(parked, saved.id);
  } else {
    sessions.delete(saved.id);
    syncRegistryForSession(undefined, saved.id);
  }
}

/** The save of `sent` did not work: whatever holds the deck now is not being saved any more. */
function saveFailed(sent: Presentation, e: unknown): void {
  const answered = e instanceof ApiFailure && e.status > 0 && e.status < 500;
  if (answered) refusedSent(sent);
  const cur = useEditor.getState();
  if (cur.id === sent.id) {
    useEditor.setState({ saving: false, dirty: isDraftDirty(cur.base, cur.draft) });
    syncActiveToSessions();
    return;
  }
  const parked = sessions.get(sent.id);
  if (!parked) return;
  parked.saving = false;
  syncRegistryForSession(parked, parked.id);
}

/**
 * The query of a save: Decks' automatic ones say so and carry the person's name. One that puts a draft in is a version
 * of its own in the history.
 */
function saveQuery(id: string): string {
  const put = puttingIn.get(id);
  const q = [
    ...(autoSave && !waits && put === undefined && !putBack.has(id) ? ['auto=1'] : []),
    ...(autoSave ? [`by=${encodeURIComponent(autoSave.by())}`] : []),
    ...(put === undefined ? [] : [`draft=${put}`]),
  ];
  return q.length ? `?${q.join('&')}` : '';
}

/** A save merges someone else's version at most this many times before it shows the conflict dialog. */
const MAX_MERGES = 3;

/**
 * Save with the base rev. On 409 the editor first takes over a revision only the PowerPoint jobs saved
 * (`adoptJobSaves`), else merges the version that won (`mergeTheirs`) and saves again (a second 409 merges
 * again, `MAX_MERGES` at most), else opens the conflict dialog with what could not be merged. `force` ('Save
 * mine anyway') saves over theirs without merging. A presentation
 * over the 8 MiB budget saves with a warning (once per session); one over the hub's 32 MiB body limit is
 * refused here with the reason (design/27 §3.4). `merges` counts the merges this save made.
 */
export async function save(force = false, adopted = false, merges = 0): Promise<boolean> {
  const s = useEditor.getState();
  if (!s.draft || !s.base || s.saving) return false;
  // Never asked of the hub: the editor shows what can be done with the draft.
  if (closedNow(s.draft.id)) return false;
  const size = saveSizeCheck(s.draft);
  if (size.refuse) {
    sayUnsaved(s.draft.id, `Could not save: ${size.refuse}`, 'error');
    return false;
  }
  // The same guard for every way the draft can have changed without `change()` (undo, redo, the hub's job saves, a merge).
  const refusal = fileFormGuard(s.base, s.draft);
  if (refusal) {
    sayUnsaved(s.draft.id, `Could not save: ${refusal}`, 'error');
    return false;
  }
  noteSent(s.draft);
  useEditor.setState({ saving: true });
  syncActiveToSessions();
  try {
    let rev = s.base.rev;
    if (force) rev = (await api<Presentation>(`/presentations/${s.draft.id}`)).rev;
    const saved = await api<Presentation>(`/presentations/${s.draft.id}${saveQuery(s.draft.id)}`, {
      method: 'PUT',
      json: { ...s.draft, rev },
    });
    saveLanded(saved, s.draft);
    if (size.warn && !warnedLarge.has(saved.id)) {
      warnedLarge.add(saved.id);
      toast(size.warn, 'warn');
    }
    return true;
  } catch (e) {
    saveFailed(s.draft, e);
    if (refusedSave(e, s.draft)) return false;
    // The hub's own check of the same rule (a client that did not guard): not a conflict with someone else's save.
    // The draft stays unsaved (dirty), so the unsaved list and the draft journal still hold it.
    if (e instanceof ApiFailure && e.code === 'stand_in_stale') {
      sayUnsaved(s.draft.id, `Could not save: ${FILE_FORM_REFUSAL}`, 'error');
      return false;
    }
    if (e instanceof ApiFailure && e.status === 409) {
      // Saved meanwhile only by the hub's PowerPoint jobs (version 2 of an import): take their work over and
      // save again, instead of offering to overwrite it.
      if (!force && !adopted && useEditor.getState().id === s.id) {
        if ((await adoptJobSaves().catch(() => 'other')) === 'adopted') return save(false, true, merges);
      }
      // Saved by someone else: their version merged with the draft and saved again (design/27 §11 item 17).
      const below = !force && (await landedBelow(s.base, theirsOf(e)));
      if (below === 'unknown') return false;
      if (below) {
        if (useEditor.getState().id !== s.id || useEditor.getState().dirty)
          return savePresentationById(s.id!, false, adopted, merges);
        openPresentation(theirsOf(e)!);
        return true;
      }
      const merged = force || merges >= MAX_MERGES ? undefined : mergeTheirs(s, theirsOf(e));
      if (merged === 'same') return true;
      // An earlier save of this page: only what was typed after it is left.
      if (merged === 'own') return useEditor.getState().dirty ? save(false, adopted, merges) : true;
      if (merged === 'merged') {
        const ok = await save(false, adopted, merges + 1);
        if (ok && merges === 0 && !autoSave)
          toast('Saved and combined with changes someone else made.', 'ok');
        return ok;
      }
      if (useEditor.getState().id === s.id) {
        useEditor.setState({ conflict: true, mergeConflicts: merged ?? [] });
        syncActiveToSessions();
      }
      return false;
    }
    if (!shownElsewhere(e)) sayUnsaved(s.draft.id, `Could not save: ${errorText(e)}`, 'error');
    return false;
  }
}

/**
 * Save any dirty presentation by `id` (active or parked in `sessions`, e.g. from the Nav unsaved popover or
 * `Save & Go live`). If a parked presentation hits an unmergeable 409 conflict, activates it and opens `#/edit/:id`
 * so the ConflictDialog can resolve it.
 */
export async function savePresentationById(
  id: string,
  force = false,
  adopted = false,
  merges = 0,
): Promise<boolean> {
  if (useEditor.getState().id === id) {
    return save(force, adopted, merges);
  }
  const sess = sessions.get(id);
  if (!sess || sess.saving) return false;
  const kept = `You can no longer edit “${sess.draft.title}”. Open it to save your version as a copy.`;
  if (closedNow(id)) {
    sayUnsaved(id, kept, 'warn', 10_000);
    return false;
  }
  const size = saveSizeCheck(sess.draft);
  if (size.refuse) {
    sayUnsaved(id, `Could not save “${sess.draft.title}”: ${size.refuse}`, 'error');
    return false;
  }
  // The same guard as `save()`: a parked draft can have changed without `change()` too (the hub's job saves, a merge).
  // Refused is not saved: the session stays dirty, so the unsaved list and the draft journal still hold it.
  const refusal = fileFormGuard(sess.base, sess.draft);
  if (refusal) {
    sayUnsaved(id, `Could not save “${sess.draft.title}”: ${refusal}`, 'error');
    return false;
  }
  const sent = sess.draft;
  noteSent(sent);
  sess.saving = true;
  syncRegistryForSession(sess, id);
  try {
    let rev = sess.base.rev;
    if (force) rev = (await api<Presentation>(`/presentations/${id}`)).rev;
    const saved = await api<Presentation>(`/presentations/${id}${saveQuery(id)}`, {
      method: 'PUT',
      json: { ...sent, rev },
    });
    saveLanded(saved, sent);
    if (size.warn && !warnedLarge.has(saved.id)) {
      warnedLarge.add(saved.id);
      toast(size.warn, 'warn');
    }
    return true;
  } catch (e) {
    saveFailed(sent, e);
    if (refusedSave(e, sent)) {
      // Decks keeps a closed one as a copy, as signing out does, and says that instead (`keepPresentation`).
      if (!(autoSave || keeping.has(id)) || !closedNow(id))
        sayUnsaved(
          id,
          closedNow(id) ? kept : `Could not save “${sess.draft.title}”: ${errorText(e)}`,
          'warn',
          10_000,
        );
      return false;
    }
    // The hub's own check of the same rule: not a conflict with someone else's save, so no conflict dialog.
    if (e instanceof ApiFailure && e.code === 'stand_in_stale') {
      sayUnsaved(id, `Could not save “${sess.draft.title}”: ${FILE_FORM_REFUSAL}`, 'error');
      return false;
    }
    if (e instanceof ApiFailure && e.status === 409) {
      // Opened meanwhile, and perhaps left again: once more, from what is there now.
      if (!isParked(sess)) return savePresentationById(id, force, adopted, merges);
      if (!force && !adopted && (await adoptParkedJobSaves(sess).catch(() => 'other')) === 'adopted') {
        return savePresentationById(id, false, true, merges);
      }
      if (!isParked(sess)) return savePresentationById(id, force, adopted, merges);
      const theirs = theirsOf(e);
      const own = theirs && theirs.rev > sess.base.rev ? sentBefore(theirs) : undefined;
      if (theirs && own) {
        saveLanded(theirs, own);
        return sessions.get(id)?.dirty ? savePresentationById(id, force, adopted, merges) : true;
      }
      const below = !force && (await landedBelow(sess.base, theirs));
      if (below === 'unknown') return false;
      if (below) return unsavedOf(id)?.dirty ? savePresentationById(id, false, adopted, merges) : true;
      if (!isParked(sess)) return savePresentationById(id, force, adopted, merges);
      if (
        !force &&
        merges < MAX_MERGES &&
        theirs &&
        theirs.id === sess.base.id &&
        theirs.rev > sess.base.rev
      ) {
        const merge = prepareMerge(sess.base, theirs);
        const kept = autoSave
          ? keepBoth(sess.base, sess.draft, theirs, autoSave.by() || 'Someone')
          : undefined;
        const r = kept ? { merged: kept.p, conflicts: [] } : merge(sess.draft, true);
        if (kept?.second.length) autoSave?.onSecond?.(kept.second);
        if (r.merged) {
          const nothingLeft = same(content(r.merged), content(theirs));
          sess.history.rebase((snapshot) => merge(snapshot).merged);
          if (nothingLeft) {
            putBack.delete(id);
            const lib = useLibrary.getState().data.presentations.find((x) => x.id === theirs.id);
            if (!lib || lib.rev < theirs.rev) upsertLocal('presentations', theirs);
            sessions.delete(id);
            syncRegistryForSession(undefined, id);
            return true;
          }
          sess.base = theirs;
          sess.draft = r.merged;
          sess.dirty = true;
          syncRegistryForSession(sess, id);
          const ok = await savePresentationById(id, false, adopted, merges + 1);
          if (ok && merges === 0 && !autoSave)
            toast('Saved and combined with changes someone else made.', 'ok');
          return ok;
        }
        sess.conflict = true;
        sess.mergeConflicts = r.conflicts;
      } else {
        sess.conflict = true;
        sess.mergeConflicts = [];
      }
      syncRegistryForSession(sess, id);
      // Decks saves by itself, during a show too: it never opens a page nobody asked for. The next try merges again.
      if (autoSave) return false;
      syncActiveToSessions();
      activateSession(sess);
      navigate({ name: 'edit', id });
      return false;
    }
    if (!shownElsewhere(e)) sayUnsaved(id, `Could not save “${sess.draft.title}”: ${errorText(e)}`, 'error');
    return false;
  }
}

/**
 * Somebody else saved on top of a save of this page that got no answer. It can only be the version right after `base`: then
 * the deck goes on from that one, and only what came after it is put together with theirs.
 */
async function landedBelow(
  base: Presentation,
  theirs: Presentation | undefined,
): Promise<boolean | 'unknown'> {
  if (!theirs || theirs.rev <= base.rev + 1 || !unanswered.has(base.id) || sentBefore(theirs)) return false;
  let next: Presentation;
  try {
    next = await api<Presentation>(`/presentations/${base.id}/revisions/${base.rev + 1}`);
  } catch (e) {
    return e instanceof ApiFailure && e.status > 0 && e.status < 500 ? false : 'unknown';
  }
  const own = sentBefore({ ...next, id: base.id });
  if (!own || unsavedOf(base.id)?.base !== base) return false;
  saveLanded({ ...next, id: base.id, rev: base.rev + 1 }, own);
  return true;
}

/** Somebody else's save came by itself, into the deck that is open: as `mergeTheirs`, once it is known what is one's own. */
export async function takeTheirs(
  at: { id: string; base: Presentation },
  theirs: Presentation,
): Promise<void> {
  // Landed: the deck has a new base, and is asked for again with it. Not known: the next save asks.
  if (unanswered.has(at.id) && (await landedBelow(at.base, theirs))) return;
  mergeTheirs(at, theirs);
}

async function adoptParkedJobSaves(sess: PresentationSession): Promise<'adopted' | 'other' | 'none'> {
  const [latest, revisions] = await Promise.all([
    api<Presentation>(`/presentations/${sess.id}`),
    api<RevisionInfo[]>(`/presentations/${sess.id}/revisions`),
  ]);
  if (latest.rev <= sess.base.rev) return 'none';
  if (!isParked(sess)) return 'none';
  if (!onlyJobSaves(revisions, sess.base.rev, latest.rev)) return 'other';
  upsertLocal('presentations', latest);
  const oldBase = sess.base;
  const reimported = revisions.some(
    (r) => r.rev > oldBase.rev && r.rev <= latest.rev && r.savedBy === 'pptx-reimport',
  );
  if (reimported) {
    const merge = prepareMerge(oldBase, latest);
    const r = merge(sess.draft, true);
    if (!r.merged) return 'other';
    sess.draft = r.merged;
    sess.history.rebase((snapshot) => merge(snapshot).merged);
  } else {
    sess.draft = rebaseOnJobs(oldBase, sess.draft, latest);
    sess.history.rebase((snapshot) => rebaseOnJobs(oldBase, snapshot, latest));
  }
  sess.base = latest;
  sess.dirty = isDraftDirty(latest, sess.draft);
  syncRegistryForSession(sess.dirty ? sess : undefined, sess.id);
  return 'adopted';
}

/** The decks `keepPresentation` is saving: it says itself what became of a closed one. */
export const keeping = new Set<string>();

/**
 * Merge `theirs` (the version that won a 409, `theirsOf`) with the draft over the base (M4 item H, `merge.ts`).
 * Merged: the draft becomes the merge on theirs' revision, its undo and redo steps move onto theirs too, and
 * the caller saves again ('merged'); 'same' when theirs already holds every change of the draft (nothing is
 * left to save); 'own' when it is what this page sent before without getting an answer. The conflicts when it cannot merge; undefined when there is nothing to merge with, or the
 * editor moved on since the save began (`start`).
 */
export function mergeTheirs(
  start: Pick<EditorState, 'id' | 'base'>,
  theirs: Presentation | undefined,
): 'merged' | 'same' | 'own' | MergeConflict[] | undefined {
  const cur = useEditor.getState();
  const { base, draft } = cur;
  if (!theirs || !base || !draft || cur.saving || cur.id !== start.id || base !== start.base)
    return undefined;
  if (theirs.id !== base.id || theirs.rev <= base.rev) return undefined;
  const own = sentBefore(theirs);
  if (own) {
    saveLanded(theirs, own);
    return 'own';
  }
  const merge = prepareMerge(base, theirs);
  // Decks asks nothing: a slide both changed is kept twice (keepBoth).
  const kept = autoSave ? keepBoth(base, draft, theirs, autoSave.by() || 'Someone') : undefined;
  const r = kept ? { merged: kept.p, conflicts: [] as [] } : merge(draft, true);
  if (!r.merged) return r.conflicts;
  if (kept?.second.length) autoSave?.onSecond?.(kept.second);
  const nothingLeft = same(content(r.merged), content(theirs));
  if (nothingLeft) putBack.delete(theirs.id);
  history.rebase((snapshot) => merge(snapshot).merged);
  useEditor.setState({
    base: theirs,
    draft: nothingLeft ? theirs : r.merged,
    dirty: !nothingLeft,
    conflict: false,
    mergeConflicts: [],
    canUndo: history.canUndo,
    canRedo: history.canRedo,
  });
  fixSelection();
  syncActiveToSessions();
  // Nothing to save: the library takes theirs over (unless it already holds a newer one).
  const lib = useLibrary.getState().data.presentations.find((x) => x.id === theirs.id);
  if (nothingLeft && (!lib || lib.rev < theirs.rev)) upsertLocal('presentations', theirs);
  return nothingLeft ? 'same' : 'merged';
}

/**
 * When only the hub's PowerPoint jobs saved the open presentation since it was opened (`onlyJobSaves`: its
 * LibreOffice follow-up, reference pictures, the text repair, a re-import), take their revision over: the
 * whole of it when nothing is unsaved, else with the unsaved edits kept.
 */
export async function adoptJobSaves(): Promise<'adopted' | 'other' | 'none'> {
  const s = useEditor.getState();
  if (!s.id || !s.base || !s.draft) return 'none';
  const [latest, revisions] = await Promise.all([
    api<Presentation>(`/presentations/${s.id}`),
    api<RevisionInfo[]>(`/presentations/${s.id}/revisions`),
  ]);
  if (latest.rev <= s.base.rev) return 'none';
  if (!onlyJobSaves(revisions, s.base.rev, latest.rev)) return 'other';
  const cur = useEditor.getState();
  if (cur.id !== s.id || cur.base !== s.base || !cur.draft || cur.saving) return 'none';
  upsertLocal('presentations', latest);
  if (!cur.dirty) {
    const { objectId, objectIds } = cur;
    openPresentation(latest);
    const kept = objectIds.filter((id) => currentSlide()?.objects.some((o) => o.id === id));
    if (kept.length) selectObjects(kept, objectId);
    return 'adopted';
  }
  const oldBase = cur.base!;
  const reimported = revisions.some(
    (r) => r.rev > oldBase.rev && r.rev <= latest.rev && r.savedBy === 'pptx-reimport',
  );
  let draft: Presentation;
  let move: (snapshot: Presentation) => Presentation | undefined;
  if (reimported) {
    const merge = prepareMerge(oldBase, latest);
    const r = merge(cur.draft, true);
    if (!r.merged) return 'other';
    draft = r.merged;
    move = (snapshot) => merge(snapshot).merged;
  } else {
    draft = rebaseOnJobs(oldBase, cur.draft, latest);
    move = (snapshot) => rebaseOnJobs(oldBase, snapshot, latest);
  }
  history.rebase(move);
  const dirty = isDraftDirty(latest, draft);
  useEditor.setState({ base: latest, draft, dirty, canUndo: history.canUndo, canRedo: history.canRedo });
  fixSelection();
  syncActiveToSessions();
  return 'adopted';
}
