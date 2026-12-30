import type { Presentation } from '@ordo/domain';
import { History } from '../history.ts';
import type { MergeConflict } from '../merge.ts';
import type { TableRange } from '../ops/table.ts';
import { DEFAULT_EDITOR_UI, type EditorUiState, useEditor } from './state.ts';
import {
  type EditorUiPersist,
  type HubDraftStamp,
  journalPut,
  journalRemove,
} from '../../../state/draftJournal.ts';
import { removeUnsaved, upsertUnsaved } from '../../../state/unsaved.ts';
import { sentToKeep } from '../../../lib/sent.ts';
import { unanswered } from './sent.ts';
import { closeChartGrid } from './chartGrid.ts';

/*
 * The decks with unsaved changes, open or parked (part of the editor's store, editorStore.ts).
 */

export type PresentationSession = {
  id: string;
  base: Presentation;
  draft: Presentation;
  history: History<Presentation>;
  slideId?: string;
  objectId?: string;
  objectIds: string[];
  dirty: boolean;
  saving: boolean;
  conflict: boolean;
  mergeConflicts: MergeConflict[];
  cell?: number;
  cellRange?: TableRange;
  ui: EditorUiState;
};

/** Active undo/redo stack for the presentation currently mounted in `useEditor`. */
export let history = new History<Presentation>(200, 800);

export function setHistory(h: History<Presentation>): void {
  history = h;
}

/** Dirty (or conflicted / saving) presentation sessions kept across tab and presentation switches. */
export const sessions = new Map<string, PresentationSession>();

/** Lightweight workspace state remembered for clean presentations visited during this session. */
export const uiMemory = new Map<string, { slideId?: string; ui: EditorUiState }>();

function toUiPersist(ui: EditorUiState): EditorUiPersist {
  return {
    tab: ui.tab,
    drawerOpen: ui.drawerOpen,
    stageLens: ui.stageLens,
    songMode: ui.songMode,
    deckMode: ui.deckMode,
    notesDockOpen: ui.notesDockOpen,
    zoom: ui.zoom,
  };
}

export function fromUiPersist(p?: EditorUiPersist): EditorUiState {
  return {
    tab: p?.tab ?? DEFAULT_EDITOR_UI.tab,
    drawerOpen: p?.drawerOpen ?? DEFAULT_EDITOR_UI.drawerOpen,
    stageLens: p?.stageLens ?? DEFAULT_EDITOR_UI.stageLens,
    songMode: p?.songMode ?? DEFAULT_EDITOR_UI.songMode,
    deckMode: p?.deckMode ?? DEFAULT_EDITOR_UI.deckMode,
    notesDockOpen: p?.notesDockOpen ?? DEFAULT_EDITOR_UI.notesDockOpen,
    zoom: p?.zoom ?? DEFAULT_EDITOR_UI.zoom,
  };
}

/** What an unsaved deck's entry offers. The files that save set it, because they are built on this one. */
type DeckActions = {
  save: (id: string) => Promise<boolean>;
  keep: (id: string) => Promise<boolean>;
  discard: (id: string) => Promise<void>;
};

let deckActions: DeckActions | undefined;

export function setDeckActions(a: DeckActions): void {
  deckActions = a;
}

export function syncRegistryForSession(sess: PresentationSession | undefined, id: string): void {
  const regKey = `pres:${id}`;
  if (!sess?.dirty) {
    removeUnsaved(regKey);
    journalRemove(regKey);
    return;
  }
  upsertUnsaved({
    key: regKey,
    kind: 'presentation',
    id,
    label: sess.draft.title || 'Untitled presentation',
    route: { name: 'edit', id },
    saving: sess.saving,
    save: () => (waits ? waits.done(id) : deckActions!.save(id)),
    keep: () => (waits ? waits.done(id) : deckActions!.keep(id)),
    ...(waits ? { waits: () => waits!.safe(id) } : {}),
    draft: () => sess.draft,
    discard: () => deckActions!.discard(id),
  });
  journalPut(regKey, {
    kind: 'presentation',
    id,
    base: sess.base,
    draft: sess.draft,
    sent: sentToKeep(unanswered.get(id)),
    slideId: sess.slideId,
    ui: toUiPersist(sess.ui),
    ...(waits ? { hub: waits.stamp(id) } : {}),
    updatedAt: Date.now(),
  });
}

/** Snapshot the active `useEditor` state into `sessions` (when dirty/saving/conflicted) and `unsaved` / `draftJournal`. */
export function syncActiveToSessions(): void {
  const s = useEditor.getState();
  if (!s.id || !s.base || !s.draft) return;
  uiMemory.set(s.id, { slideId: s.slideId, ui: { ...s.ui } });
  if (s.dirty || s.saving || s.conflict) {
    const sess: PresentationSession = {
      id: s.id,
      base: s.base,
      draft: s.draft,
      history,
      slideId: s.slideId,
      objectId: s.objectId,
      objectIds: [...s.objectIds],
      dirty: s.dirty,
      saving: s.saving,
      conflict: s.conflict,
      mergeConflicts: [...s.mergeConflicts],
      cell: s.cell,
      cellRange: s.cellRange,
      ui: { ...s.ui },
    };
    sessions.set(s.id, sess);
    syncRegistryForSession(sess, s.id);
  } else {
    sessions.delete(s.id);
    syncRegistryForSession(undefined, s.id);
  }
}

/** Park the currently active presentation in `sessions` (if dirty) before switching to another presentation. */
export function parkActivePresentation(): void {
  closeChartGrid();
  syncActiveToSessions();
}

export function setEditorUi(
  patch: Partial<EditorUiState> | ((prev: EditorUiState) => Partial<EditorUiState>),
): void {
  const cur = useEditor.getState();
  const delta = typeof patch === 'function' ? patch(cur.ui) : patch;
  const nextUi: EditorUiState = { ...cur.ui, ...delta };
  useEditor.setState({ ui: nextUi });
  if (cur.id) {
    uiMemory.set(cur.id, { slideId: cur.slideId, ui: nextUi });
    const sess = sessions.get(cur.id);
    if (sess) {
      sess.ui = nextUi;
      if (sess.dirty) syncRegistryForSession(sess, cur.id);
    }
  }
}

/**
 * The side panel after the selection changed: Object while something is selected, then back to the panel the user had
 * open, which the caller keeps as `back` in between. A panel picked by hand while something is selected stays.
 */
export function panelForSelection(
  tab: EditorUiState['tab'],
  back: EditorUiState['tab'] | undefined,
  selected: boolean,
): { tab: EditorUiState['tab']; back?: EditorUiState['tab'] } {
  // Motion is about the slide's objects: picking one is how it is given an effect.
  if (selected) return tab === 'object' || tab === 'motion' ? { tab, back } : { tab: 'object', back: tab };
  return { tab: tab === 'object' && back ? back : tab };
}

/**
 * Decks on a phone (design/28 §17.4), set by its page: nothing saves by itself, a change waits as the person's draft
 * until Done. `flush`: hand what is new to the hub's draft now. `done`: put it in. `safe`: hand it over, and whether the
 * hub has all of it. `stamp`: which draft on the hub the one in the journal goes on from.
 */
export type DraftWaits = {
  flush: (id: string) => Promise<unknown>;
  done: (id: string) => Promise<boolean>;
  safe: (id: string) => Promise<boolean>;
  stamp: (id: string) => HubDraftStamp | undefined;
};

export let waits: DraftWaits | undefined;

export function setDraftWaits(w: DraftWaits | undefined): void {
  waits = w;
}

/** Is this still what is kept of a deck that is not open? */
export const isParked = (sess: PresentationSession): boolean =>
  useEditor.getState().id !== sess.id && sessions.get(sess.id) === sess;

/** What this page holds of deck `id`, open or left with changes. */
export const unsavedOf = (id: string) => {
  const s = useEditor.getState();
  return s.id === id ? s : sessions.get(id);
};

export function getParkedSessionIds(): string[] {
  return [...sessions.keys()];
}
