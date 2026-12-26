import { ApiFailure, api } from '@ordo/client';
import type { Presentation, SlideObject } from '@ordo/domain';
import { releaseFitHolds } from '@ordo/domain';
import type { RevisionInfo } from '@ordo/protocol';
import { create } from 'zustand';
import { followSongs, makeDifferent, makeSame, repeatSlides } from './ops/deckSongs.ts';
import { deviceProfile } from '../../lib/capabilities.ts';
import { onlyJobSaves, rebaseOnJobs } from '../../lib/pptxImport.ts';
import { saveSizeCheck } from '../../lib/sizes.ts';
import {
  type EditorUiPersist,
  type HubDraftStamp,
  journalPut,
  journalRemove,
} from '../../state/draftJournal.ts';
import { upsertLocal, useLibrary } from '../../state/library.ts';
import { askIfRefused, currentRole } from '../../state/session.ts';
import { errorText, toast, useToasts, whyNot } from '../../state/toasts.ts';
import { removeUnsaved, upsertUnsaved } from '../../state/unsaved.ts';
import { navigate } from '../../useRoute.ts';
import { hasOwners } from '../../lib/access.ts';
import { type Closed, closedToast, closedTo, type Refused } from './deckAccess.ts';
import { FILE_FORM_REFUSAL, fileFormGuard } from './fileForm.ts';
import { heldBy, leaveSlide, touchSlide, setAlsoChanged } from '../../state/slideLocks.ts';
import { keepBoth } from './ops/keepBoth.ts';
import { History } from './history.ts';
import { addSent, sentToKeep } from '../../lib/sent.ts';
import { type MergeConflict, mergeThreeWay, prepareMerge, same, theirsOf } from './merge.ts';
import { type EditorTools018, tools018Of } from './editorTools018.ts';
import { getSlide } from './ops.ts';
import { followLayouts } from './ops/layouts.ts';
import { followBuilds } from './ops/motion.ts';
import { fixedBackground, type LockExempt, lockGuard, songFollowGuard, userLockOf } from './ops/userLock.ts';
import type { TableRange } from './ops/table.ts';
import type { Guides } from './snapping.ts';

export type CanvasTextSelection = {
  start: number;
  end: number;
  caret: number;
};

/**
 * What a text edit goes to (design/15 "Table editing"): a text object, or one cell of a table (`cell`, its
 * index in `TableData.cells`), edited as the cell's text object view and written back through `setCell`.
 */
export type TextTarget = { objectId: string; cell?: number };

export type EditorUiState = {
  tab: 'object' | 'slide' | 'motion' | 'presentation';
  drawerOpen: boolean;
  stageLens: 'canvas' | string;
  songMode: 'reflow' | 'canvas' | null;
  deckMode: 'canvas' | 'notes';
  notesDockOpen: boolean | null;
  zoom: 'fit' | 0.5 | 0.75 | 1;
};

export const DEFAULT_EDITOR_UI: EditorUiState = {
  tab: 'slide',
  drawerOpen: false,
  stageLens: 'canvas',
  songMode: null,
  deckMode: 'canvas',
  notesDockOpen: null,
  zoom: 'fit',
};

export type EditorState = {
  id?: string;
  /** Last saved (or loaded) version. */
  base?: Presentation;
  draft?: Presentation;
  slideId?: string;
  /** The primary selected object: the one the Object panel edits (M4 item B: `Selection.primary`). */
  objectId?: string;
  /**
   * Every selected object, in the slide's z order (a group selected by a click, members added with Shift):
   * empty with no selection, `[objectId]` for one object. Always contains `objectId` when it is set.
   */
  objectIds: string[];
  dirty: boolean;
  saving: boolean;
  /** The hub refused the save with 409 (changed elsewhere). */
  conflict: boolean;
  /**
   * What the last 409's three-way merge could not combine (M4 item H; the conflict dialog lists it): empty when
   * there was nothing to merge (no version in the answer, or 'Save mine anyway').
   */
  mergeConflicts: MergeConflict[];
  guides: Guides;
  canUndo: boolean;
  canRedo: boolean;
  /**
   * The selected cell of the primary object when it is a table (its index in `TableData.cells`): the cell the
   * table bar and panel edit. Undefined: the whole table (or no table).
   */
  cell?: number;
  /**
   * Optional multi-cell rectangular selection range of the primary table (`r0..r1`, `c0..c1`, inclusive).
   * When set, formatting, cell fill, borders, merge, and Delete apply to all cells in this range.
   */
  cellRange?: TableRange;
  inlineEditingId?: string;
  /**
   * With `inlineEditingId` a table's id: the cell edited on the canvas. The inline target is
   * `{ objectId: inlineEditingId, cell: inlineEditingCell }` (`inlineTarget`).
   */
  inlineEditingCell?: number;
  textRange: CanvasTextSelection;
  loadError?: string;
  ui: EditorUiState;
  /**
   * Track I (design-editor-tools §4.5): the live lock as it is now, set by the editor from its lock source
   * (`setLiveLocked`, lockedWrite.ts), so a write that runs later (a throttled slider, a drag, a gallery or
   * palette callback) reads it when it runs, not when it was rendered.
   */
  liveLocked: boolean;
  /**
   * Track I (§4.3): what a desktop hover over a style tile shows on the canvas instead of the object, without
   * changing the draft (`setPreviewOverride`). Cleared by any edit, undo, redo, slide or selection change and the
   * lock.
   */
  previewOverride?: PreviewOverride;
  /**
   * Track K, review finding ux-5: the chart whose data grid (the dock) is open, on the slide it was opened on. Editor
   * session state only (never parked, stored or journalled): closed on a slide change, when the chart leaves the
   * slide (undo, delete), when the editor is left and when a presentation is opened (`openChartGrid`).
   */
  chartGrid?: { readonly slideId: string; readonly id: string };
  /** By deck: what the hub said about whether it may be changed, ahead of the library (design/34 §4.2). */
  refused: Readonly<Record<string, Refused>>;
  /** The draft the hub would not save because it names something that is not this person's to use. */
  notYours?: Presentation;
  /** The edit under way changes every repeat of a song's section (design/31 W14), or was kept to one of them. */
  songEdit?: SongEdit;
};

export type SongEdit = {
  use: string;
  part: string;
  /** The deck before the edit, which gives the other repeats back what they had. */
  before: Presentation;
  /** "Only this one" was chosen. */
  alone?: true;
};

/** A hover preview: object `id` on slide `slideId` drawn as `object` (canvasContent.ts). */
export interface PreviewOverride {
  readonly slideId: string;
  readonly id: string;
  readonly object: SlideObject;
}

type PresentationSession = {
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

const EMPTY_TEXT_RANGE: CanvasTextSelection = { start: 0, end: 0, caret: 0 };
const EMPTY_GUIDES: Guides = { x: [], y: [] };

export const useEditor = create<EditorState>(() => ({
  objectIds: [],
  dirty: false,
  saving: false,
  conflict: false,
  mergeConflicts: [],
  guides: EMPTY_GUIDES,
  canUndo: false,
  canRedo: false,
  inlineEditingId: undefined,
  textRange: EMPTY_TEXT_RANGE,
  ui: { ...DEFAULT_EDITOR_UI },
  liveLocked: false,
  refused: {},
}));

/** Why nothing in this deck can be changed by whoever is signed in; the live lock is not part of it. */
export function closedNow(id: string | undefined = useEditor.getState().id): Closed | undefined {
  return closedTo(useLibrary.getState().data, id, id ? useEditor.getState().refused[id] : undefined);
}

/** The hub said that this deck is only to be looked at, or is not there: `undefined` takes it back. */
export function refuseDeck(id: string, why: Closed | undefined): void {
  const { [id]: was, ...rest } = useEditor.getState().refused;
  if (!why) {
    if (was) useEditor.setState({ refused: rest });
    return;
  }
  const at = useLibrary.getState().data.access?.presentations[id];
  useEditor.setState({ refused: { ...rest, [id]: { why, at } } });
  // Whatever is open to type in would take words that go nowhere.
  if (useEditor.getState().id === id) stopInlineEditing();
}

/** A closed deck says so once, not once for each key. */
function sayClosed(why: Closed): void {
  const words = closedToast(why);
  if (!useToasts.getState().list.some((t) => t.text === words)) toast(words, 'warn');
}

/**
 * A save the hub refused because of who may do what: the draft stays where it is, unsaved, and the editor says what can
 * be done with it. False when it was refused for something else.
 */
function refusedSave(e: unknown, draft: Presentation): boolean {
  askIfRefused(e);
  if (!(e instanceof ApiFailure) || !hasOwners(useLibrary.getState().data)) return false;
  if (e.status === 403 && (e.code === 'view_only' || e.code === 'not_owner')) refuseDeck(draft.id, 'view');
  else if (e.status === 404) refuseDeck(draft.id, 'gone');
  else if (e.status === 403 && e.code === 'not_yours_to_use') useEditor.setState({ notYours: draft });
  else return false;
  return true;
}

/** Active undo/redo stack for the presentation currently mounted in `useEditor`. */
let history = new History<Presentation>(200, 800);
/** Dirty (or conflicted / saving) presentation sessions kept across tab and presentation switches. */
const sessions = new Map<string, PresentationSession>();
/** Lightweight workspace state remembered for clean presentations visited during this session. */
const uiMemory = new Map<string, { slideId?: string; ui: EditorUiState }>();
/** Monotonic target id for `enterPresentation` so an earlier presentation's slow GET cannot clobber a newer one. */
let wantedPresentationId: string | undefined;

/** Presentations already warned about this session for passing the presentation budget (8 MiB, design/27 §3.4). */
const warnedLarge = new Set<string>();

const content = (p: Presentation) => {
  const { rev: _rev, createdAt: _c, updatedAt: _u, ...rest } = p;
  return rest;
};

/**
 * What was sent and not answered, by deck: the hub may have stored it all the same (the line broke before the answer), and
 * the version that then comes back from it is this page's own, not somebody else's. Until the hub has said what it has, the
 * deck counts as unsaved, also when everything was undone.
 */
const unanswered = new Map<string, Presentation[]>();
const noteSent = (sent: Presentation): void => {
  unanswered.set(sent.id, addSent(unanswered.get(sent.id), sent));
};
/** The hub said no to this one. */
function refusedSent(sent: Presentation): void {
  const left = unanswered.get(sent.id)?.filter((x) => x !== sent);
  if (left?.length) unanswered.set(sent.id, left);
  else unanswered.delete(sent.id);
}

function isDraftDirty(base: Presentation | undefined, draft: Presentation | undefined): boolean {
  if (!base || !draft) return false;
  if (unanswered.has(base.id)) return true;
  if (draft === base) return false;
  return !same(content(draft), content(base));
}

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

function fromUiPersist(p?: EditorUiPersist): EditorUiState {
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

function syncRegistryForSession(sess: PresentationSession | undefined, id: string): void {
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
    save: () => (waits ? waits.done(id) : savePresentationById(id)),
    keep: () => (waits ? waits.done(id) : keepPresentation(id)),
    ...(waits ? { waits: () => waits!.safe(id) } : {}),
    discard: () => discardPresentationById(id),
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
function syncActiveToSessions(): void {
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

function activateSession(sess: PresentationSession): void {
  history = sess.history;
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

export function setTextRange(range: { start: number; end: number; caret?: number }): void {
  const start = Math.max(0, Math.min(range.start, range.end));
  const end = Math.max(start, Math.max(range.start, range.end));
  const caret = range.caret !== undefined ? Math.max(start, Math.min(end, range.caret)) : end;
  const cur = useEditor.getState().textRange;
  if (cur.start === start && cur.end === end && cur.caret === caret) return;
  useEditor.setState({ textRange: { start, end, caret } });
}

/**
 * Start editing on the canvas: a text object, or with `cell` that cell of a table (which becomes the selected
 * cell), with the selection `range` (else the one kept).
 */
export function startInlineEditing(
  objectId: string,
  range?: { start: number; end: number; caret?: number },
  cell?: number,
  tools: Pick<EditorTools018, 'objectLock'> = tools018Of(),
): void {
  // Follow-up 0.17.0 item 2: a Lock is not typed in (Enter, a double-click or a cell's edit start nothing).
  if (tools.objectLock) {
    const cur = useEditor.getState();
    const slide = cur.draft?.sections.flatMap((sec) => sec.slides).find((x) => x.id === cur.slideId);
    const o = slide?.objects.find((x) => x.id === objectId);
    if (o && userLockOf(o, tools) === 'all') return;
  }
  const at =
    cell === undefined
      ? { inlineEditingCell: undefined, cellRange: undefined }
      : { inlineEditingCell: cell, cell, cellRange: undefined };
  if (range) {
    const start = Math.max(0, Math.min(range.start, range.end));
    const end = Math.max(start, Math.max(range.start, range.end));
    const caret = range.caret !== undefined ? Math.max(start, Math.min(end, range.caret)) : end;
    useEditor.setState({ inlineEditingId: objectId, ...at, textRange: { start, end, caret } });
  } else {
    useEditor.setState({ inlineEditingId: objectId, ...at });
  }
}

export function stopInlineEditing(): void {
  useEditor.setState({ inlineEditingId: undefined, inlineEditingCell: undefined });
}

/** What the canvas edits inline: a text object, or a table's cell; undefined when nothing is edited. */
export function inlineTarget(s: EditorState = useEditor.getState()): TextTarget | undefined {
  if (!s.inlineEditingId) return undefined;
  return s.inlineEditingCell === undefined
    ? { objectId: s.inlineEditingId }
    : { objectId: s.inlineEditingId, cell: s.inlineEditingCell };
}

/**
 * Select cell `cell` of table `objectId` (the table alone becomes the selection), or with `undefined` the
 * whole table. A new cell starts with an empty text selection; editing another target on the canvas stops.
 */
export function selectCell(objectId: string, cell: number | undefined): void {
  useEditor.setState((s) => {
    const sameCell = s.objectId === objectId && s.cell === cell && !s.cellRange;
    const editing = s.inlineEditingId === objectId && s.inlineEditingCell === cell && cell !== undefined;
    return {
      objectId,
      objectIds: [objectId],
      cell,
      cellRange: undefined,
      inlineEditingId: editing ? s.inlineEditingId : undefined,
      inlineEditingCell: editing ? s.inlineEditingCell : undefined,
      textRange: sameCell ? s.textRange : EMPTY_TEXT_RANGE,
    };
  });
  syncActiveToSessions();
}

/**
 * Select a rectangular cell range of table `objectId`, keeping `anchorCell` as the primary `cell`.
 * Stops inline editing since multi-cell operations act on the range as a whole.
 */
export function selectCellRange(objectId: string, anchorCell: number, range: TableRange): void {
  useEditor.setState({
    objectId,
    objectIds: [objectId],
    cell: anchorCell,
    cellRange: range,
    inlineEditingId: undefined,
    inlineEditingCell: undefined,
    textRange: EMPTY_TEXT_RANGE,
  });
  syncActiveToSessions();
}

function firstSlideId(p: Presentation): string | undefined {
  for (const s of p.sections) if (s.slides[0]) return s.slides[0].id;
  return undefined;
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
  wantedPresentationId = p.id;
  sessions.delete(p.id);
  unanswered.delete(p.id);
  syncRegistryForSession(undefined, p.id);
  history = new History<Presentation>(200, 800);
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

export async function loadPresentation(id: string, fallback?: Presentation): Promise<void> {
  wantedPresentationId = id;
  const unsaved = () => useEditor.getState().id === id && useEditor.getState().dirty;
  // Asked for with changes in it, they are to go. Else they came while the hub was asked, from "Restore": they stay.
  const discards = unsaved();
  const settled = () => wantedPresentationId !== id || (!discards && unsaved());
  try {
    const p = await api<Presentation>(`/presentations/${id}`);
    if (settled()) return;
    openPresentation(p);
  } catch (e) {
    if (settled()) return;
    // The copy on this computer may be older than what was taken away: the hub's word counts.
    if (e instanceof ApiFailure && e.status === 404 && hasOwners(useLibrary.getState().data)) {
      refuseDeck(id, 'gone');
      useEditor.setState({ loadError: 'It is not shared with you, or it was deleted.' });
    } else if (fallback) openPresentation(fallback);
    else useEditor.setState({ loadError: autoSave ? whyNot(e) : errorText(e) });
  }
}

/**
 * Enter `#/edit/:id` from `EditorView`: parks any previous presentation's edits, restores a parked dirty
 * session for `id` immediately with its full undo stack and workspace UI, or loads fresh from the hub when clean.
 */
export async function enterPresentation(id: string, fallback?: Presentation): Promise<void> {
  const cur = useEditor.getState();
  if (cur.id === id && (cur.dirty || cur.saving || cur.conflict) && cur.draft) {
    wantedPresentationId = id;
    syncActiveToSessions();
    return;
  }
  syncActiveToSessions();
  wantedPresentationId = id;
  const parked = sessions.get(id);
  if (parked && (parked.dirty || parked.saving || parked.conflict)) {
    activateSession(parked);
    return;
  }
  await loadPresentation(id, fallback);
}

/**
 * Clears a hover preview (track I) when one is set; with none set (always, with track I off) it adds no key, so
 * the state written is 0.14.0's.
 */
const NO_PREVIEW = (s: EditorState): { previewOverride?: undefined } =>
  s.previewOverride ? { previewOverride: undefined } : {};

/** Is `id` a chart on slide `slideId` of `p`? */
function chartOn(p: Presentation | undefined, slideId: string | undefined, id: string): boolean {
  const o = p ? getSlide(p, slideId)?.objects.find((x) => x.id === id) : undefined;
  return o?.type === 'shape' && !!o.chart;
}

/**
 * ux-5: closes the chart data grid when its chart is no longer on the slide shown (a slide change, an undo of the
 * insert, a delete). Closed for good: a redo or going back to the slide does not reopen it. With none open (always,
 * with charts off) it writes nothing.
 */
function closeStaleChartGrid(): void {
  const s = useEditor.getState();
  const g = s.chartGrid;
  if (g && (g.slideId !== s.slideId || !chartOn(s.draft, s.slideId, g.id)))
    useEditor.setState({ chartGrid: undefined });
}

/** ux-5: open the data grid of chart `id` on the slide shown (one at a time); nothing when it is not a chart there. */
export function openChartGrid(id: string | undefined): void {
  const s = useEditor.getState();
  if (id === undefined || !s.slideId || !chartOn(s.draft, s.slideId, id)) {
    if (s.chartGrid) useEditor.setState({ chartGrid: undefined });
    return;
  }
  useEditor.setState({ chartGrid: { slideId: s.slideId, id } });
}

/** ux-5: close the chart data grid (Done, Escape, leaving the editor). */
export function closeChartGrid(): void {
  if (useEditor.getState().chartGrid) useEditor.setState({ chartGrid: undefined });
}

/** ux-5: the id of the chart whose data grid is open on the slide shown, if any. */
export function chartGridOpen(s: EditorState = useEditor.getState()): string | undefined {
  const g = s.chartGrid;
  return g && g.slideId === s.slideId && chartOn(s.draft, s.slideId, g.id) ? g.id : undefined;
}

/**
 * How Decks saves (design/31 W4), set by its shell; in Booth nothing is set and saving is a button. `by`: this
 * person's name, for the history and for a second version of a slide two people changed at once.
 */
export type AutoSave = { by: () => string; onSecond?: (second: { n: number; deleted: boolean }[]) => void };
let autoSave: AutoSave | undefined;
export function setAutoSave(a: AutoSave | undefined): void {
  autoSave = a;
  told.clear();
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
let waits: DraftWaits | undefined;
export function setDraftWaits(w: DraftWaits | undefined): void {
  waits = w;
}

/** The person's draft on the hub that the next save of a deck puts in: it goes with the save, on the hub's side. */
const puttingIn = new Map<string, number>();
export function putsInDraft(id: string, draftRev: number | undefined): void {
  if (draftRev === undefined) puttingIn.delete(id);
  else puttingIn.set(id, draftRev);
}

const sentBefore = (theirs: Presentation): Presentation | undefined =>
  unanswered.get(theirs.id)?.find((x) => same(content(x), content(theirs)));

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

/** Why a deck did not save by itself, by deck: said once, not at each of Decks' tries. */
const told = new Map<string, string>();
/** A save that did not work. Decks tries again by itself, so there it is told once, until a save works. */
function sayUnsaved(id: string, words: string, kind: 'warn' | 'error', ms?: number): void {
  if (autoSave && !waits) {
    if (told.get(id) === words) return;
    told.set(id, words);
  }
  toast(words, kind, ms);
}
/** What Decks shows a lasting line about instead: the hub is away, or the sign-in ended. */
const shownElsewhere = (e: unknown): boolean =>
  !!autoSave && !waits && (!(e instanceof ApiFailure) || e.status === 0 || e.status === 401);

/**
 * The query of a save: Decks' automatic ones say so and carry the person's name. One that puts a draft in is a version
 * of its own in the history.
 */
function saveQuery(id: string): string {
  const put = puttingIn.get(id);
  const q = [
    ...(autoSave && !waits && put === undefined ? ['auto=1'] : []),
    ...(autoSave ? [`by=${encodeURIComponent(autoSave.by())}`] : []),
    ...(put === undefined ? [] : [`draft=${put}`]),
  ];
  return q.length ? `?${q.join('&')}` : '';
}

/** The slides `next` changes that `prev` had, by id. */
function changedSlides(prev: Presentation, next: Presentation): string[] {
  if (prev.sections === next.sections) return [];
  const was = new Map(prev.sections.flatMap((s) => s.slides).map((s) => [s.id, s]));
  const out: string[] = [];
  const kept = new Set<string>();
  for (const s of next.sections.flatMap((x) => x.slides)) {
    kept.add(s.id);
    const w = was.get(s.id);
    if (w && w !== s) out.push(s.id);
  }
  for (const id of was.keys()) if (!kept.has(id)) out.push(id);
  return out;
}

setAlsoChanged((id) => {
  const { draft } = useEditor.getState();
  return draft ? repeatSlides(draft, id) : [];
});

/** Slide locks: an edit of the open slide takes it; one of a slide someone else holds is refused. */
function locksAllow(
  prev: Presentation,
  next: Presentation,
  slideId: string | undefined,
  whole: boolean,
): boolean {
  const ids = changedSlides(prev, next);
  if (!whole) {
    const other = ids.map((id) => heldBy(id)).find(Boolean);
    if (other) {
      toast(`${other.name || 'Someone else'} is editing this slide.`, 'warn');
      return false;
    }
  }
  if (slideId && ids.includes(slideId) && !heldBy(slideId)) touchSlide(prev.id, slideId);
  return true;
}

/**
 * How a `change()` is made: `key` coalesces rapid edits (typing, nudges); `lockExempt` (follow-up 0.17.0 item 2) is
 * what the lock guard passes it by: the Background controls (`'background'`), whole-slide operations (`'slide'`) and
 * deck-wide commands (`'deck'`); `tools` the switch the guard reads (OBJECT_LOCK_ON), an injected default; `whole`
 * (Decks): a change of the whole deck its maker was warned about, applied to slides others hold too.
 */
export type ChangeOpts = {
  key?: string;
  lockExempt?: LockExempt;
  tools?: Pick<EditorTools018, 'objectLock'>;
  whole?: boolean;
};

/**
 * Apply an edit to the draft and record undo. The second argument is the coalescing key (typing, nudges) or the
 * change's options (`ChangeOpts`); `whole` as `ChangeOpts.whole`.
 */
export function change(
  fn: (p: Presentation) => Presentation,
  keyOrOpts?: string | ChangeOpts,
  whole = false,
): void {
  const opts: ChangeOpts = typeof keyOrOpts === 'string' ? { key: keyOrOpts } : (keyOrOpts ?? {});
  const key = opts.key;
  const wholeDeck = whole || !!opts.whole;
  const s = useEditor.getState();
  if (!s.draft) return;
  const made = fn(s.draft);
  if (made === s.draft) return;
  // Whatever asked (a menu, a key, a drop): a deck that is only to be looked at stays as it is.
  const closed = closedNow(s.draft.id);
  if (closed) {
    sayClosed(closed);
    return;
  }
  // An edited layout takes its slides with it, those others have open too.
  const tools = opts.tools ?? tools018Of();
  const laidOut = followLayouts(s.draft, made, tools);
  // A song's section is the same wherever the song repeats it.
  const { p: followed, synced } = followSongs(s.draft, laidOut, s.slideId);
  if (!locksAllow(s.draft, followed, s.slideId, wholeDeck || laidOut !== made)) return;
  // 0.16.0 N4: a box the edit changed loses its import mark (`fitHold`) and is fitted again (design/27 §11).
  // What moves on a slide stays with the words and objects it was on (design/36).
  const next = releaseFitHolds(s.draft, followBuilds(s.draft, followed));
  // A slide kept as a file on the hub is not edited shape by shape: its simple copy would then differ from its file.
  const refusal = fileFormGuard(s.draft, next);
  if (refusal) {
    toast(refusal, 'warn');
    return;
  }
  // Follow-up 0.17.0 item 2 (OBJECT_LOCK_ON): a write that breaks a lock is refused the same way, the single backstop
  // behind the controls that the editor disables (ops/userLock.ts `lockGuard`). Off: nothing is read.
  // An edited layout's slides follow it and skip what a lock holds (`followLayouts`); what they take is checked as
  // the Background controls' writes are (the backdrop follows the layout's background), the edit itself as any other.
  // The repeats of a song's section take over the edit of one singing (`followSongs`) under its object ids: what each
  // takes is checked against what stood there before, with the edit's own exemption (`songFollowGuard`).
  const locked =
    followed === made
      ? lockGuard(s.draft, next, opts.lockExempt, tools)
      : (lockGuard(s.draft, made, opts.lockExempt, tools) ??
        (laidOut === made
          ? undefined
          : lockGuard(made, followed === laidOut ? next : laidOut, 'background', tools)) ??
        (followed === laidOut ? undefined : songFollowGuard(laidOut, followed, opts.lockExempt, tools)));
  if (locked) {
    toast(locked, 'warn');
    return;
  }
  // A key coalesces on the open slide only: object ids repeat across slides (the steps of a split reveal share
  // them, plan §4.2 fix 3), so typing on one step and then on the next is two undo steps, not one.
  history.push(s.draft, key === undefined ? undefined : `${s.slideId ?? ''}\u0000${key}`);
  const dirty = isDraftDirty(s.base, next);
  useEditor.setState({
    draft: next,
    dirty,
    canUndo: history.canUndo,
    canRedo: history.canRedo,
    ...NO_PREVIEW(s),
    ...(synced && !wholeDeck && (s.songEdit?.part !== synced.part || s.songEdit.alone)
      ? { songEdit: { use: synced.use, part: synced.part, before: s.draft } }
      : {}),
  });
  closeStaleChartGrid();
  syncActiveToSessions();
}

/** "Only this one": the repeats get back what they had before this edit, and this one is a section of its own. */
export function onlyThisOne(): void {
  const { songEdit: e, draft: was } = useEditor.getState();
  if (!e || e.alone) return;
  // A whole-slide write (follow-up 0.17.0 item 2): the repeats get back their slides as they were, objects and all.
  change((p) => makeDifferent(p, e.before, e.use, e.part), { lockExempt: 'slide' });
  // Refused when someone else has one of them.
  if (useEditor.getState().draft !== was) useEditor.setState({ songEdit: { ...e, alone: true } });
}

/** "Make it match again": the open slide's part shows what its section shows elsewhere. */
export function matchAgain(use: string, part: string): void {
  change((p) => makeSame(p, use, part), { lockExempt: 'slide' });
  useEditor.setState({ songEdit: undefined });
}

export function undo(tools: SelectTools = tools018Of()): void {
  const s = useEditor.getState();
  if (!s.draft || closedNow(s.draft.id)) return;
  const prev = history.undo(s.draft);
  if (prev) {
    const dirty = isDraftDirty(s.base, prev);
    useEditor.setState({
      draft: prev,
      dirty,
      canUndo: history.canUndo,
      canRedo: history.canRedo,
      songEdit: undefined,
      ...NO_PREVIEW(s),
    });
  }
  fixSelection(tools);
  closeStaleChartGrid();
  syncActiveToSessions();
}

export function redo(tools: SelectTools = tools018Of()): void {
  const s = useEditor.getState();
  if (!s.draft || closedNow(s.draft.id)) return;
  const next = history.redo(s.draft);
  if (next) {
    const dirty = isDraftDirty(s.base, next);
    useEditor.setState({
      draft: next,
      dirty,
      canUndo: history.canUndo,
      canRedo: history.canRedo,
      songEdit: undefined,
      ...NO_PREVIEW(s),
    });
  }
  fixSelection(tools);
  closeStaleChartGrid();
  syncActiveToSessions();
}

/** The selection after the draft changed under it (undo, redo, a session restored): what is still there and selectable. */
function fixSelection(tools: SelectTools = tools018Of()): void {
  const s = useEditor.getState();
  if (!s.draft) return;
  const slide = getSlide(s.draft, s.slideId);
  if (!slide) {
    useEditor.setState({
      slideId: firstSlideId(s.draft),
      objectId: undefined,
      objectIds: [],
      cell: undefined,
      cellRange: undefined,
      inlineEditingId: undefined,
      inlineEditingCell: undefined,
    });
    return;
  }
  // A state set with `objectId` alone (older callers) selects that one object.
  const sel = s.objectIds.length ? s.objectIds : s.objectId ? [s.objectId] : [];
  const ids = selectable(
    sel.filter((id) => slide.objects.some((o) => o.id === id)),
    tools,
  );
  const primary = s.objectId && ids.includes(s.objectId) ? s.objectId : ids[0];
  if (primary !== s.objectId || ids.length !== s.objectIds.length)
    useEditor.setState({ objectId: primary, objectIds: [...ids] });
  // A cell an undo took away (a row or column inserted, then undone) is no longer selected nor edited.
  const hasCell = (id: string | undefined, i: number | undefined) => {
    const o = id === undefined || i === undefined ? undefined : slide.objects.find((x) => x.id === id);
    return o?.type === 'shape' && !!o.table && i! < o.table.cells.length;
  };
  const st = useEditor.getState();
  if (st.cell !== undefined && !hasCell(st.objectId, st.cell))
    useEditor.setState({ cell: undefined, cellRange: undefined });
  else if (st.cellRange) {
    const o = st.objectId ? slide.objects.find((x) => x.id === st.objectId) : undefined;
    if (
      o?.type !== 'shape' ||
      !o.table ||
      st.cellRange.r1 >= o.table.rows.length ||
      st.cellRange.c1 >= o.table.cols.length
    ) {
      useEditor.setState({ cellRange: undefined });
    }
  }
  if (st.inlineEditingCell !== undefined && !hasCell(st.inlineEditingId, st.inlineEditingCell))
    useEditor.setState({ inlineEditingId: undefined, inlineEditingCell: undefined });
}

export function selectSlide(slideId: string | undefined): void {
  leaveSlide(slideId);
  const was = useEditor.getState();
  const stays =
    !!was.songEdit && !!was.draft && getSlide(was.draft, slideId)?.song?.part === was.songEdit.part;
  useEditor.setState({
    ...NO_PREVIEW(was),
    ...(stays ? {} : { songEdit: undefined }),
    slideId,
    objectId: undefined,
    objectIds: [],
    cell: undefined,
    cellRange: undefined,
    inlineEditingId: undefined,
    inlineEditingCell: undefined,
    textRange: EMPTY_TEXT_RANGE,
  });
  closeStaleChartGrid();
  syncActiveToSessions();
}

/** The switches the selection filter reads (follow-up 0.17.0 item 1): BG_FIXED_ON, and OBJECT_LOCK_ON for an unlocked one. */
type SelectTools = Pick<EditorTools018, 'bgFixed' | 'objectLock'>;

/**
 * The selection filter (follow-up 0.17.0 item 1, `BG_FIXED_ON`): `ids` without the fixed backgrounds of the open slide
 * (`fixedBackground`), which no path selects: a click, Alt-click, box select or select all, a restore. The one place
 * every selection of the store goes through (`selectObjects`, `selectObject`, `fixSelection`). Off: `ids` itself.
 */
function selectable(ids: readonly string[], tools: SelectTools): readonly string[] {
  if (!tools.bgFixed || !ids.length) return ids;
  const slide = currentSlide();
  if (!slide) return ids;
  const fixed = new Set(slide.objects.filter((o) => fixedBackground(o, tools)).map((o) => o.id));
  return fixed.size ? ids.filter((id) => !fixed.has(id)) : ids;
}

/**
 * Select one object (or none): it is the whole selection. The object already selected keeps its cell. A fixed
 * background selects nothing (`selectable`).
 */
export function selectObject(objectId: string | undefined, tools: SelectTools = tools018Of()): void {
  if (objectId !== undefined && !selectable([objectId], tools).length) objectId = undefined;
  useEditor.setState((s) => {
    const sameObj = !!objectId && objectId === s.objectId;
    const editing = !!objectId && objectId === s.inlineEditingId;
    return {
      ...NO_PREVIEW(s),
      objectId,
      objectIds: objectId ? [objectId] : [],
      cell: sameObj ? s.cell : undefined,
      cellRange: sameObj ? s.cellRange : undefined,
      inlineEditingId: editing ? s.inlineEditingId : undefined,
      inlineEditingCell: editing ? s.inlineEditingCell : undefined,
      textRange: sameObj ? s.textRange : EMPTY_TEXT_RANGE,
    };
  });
  syncActiveToSessions();
}

/**
 * Select several objects (a group, design/27 §11 item 5): `ids` kept in the open slide's z order, `primary`
 * (default: the first of `ids`) the one the Object panel edits. Ids not on the open slide are left out, and so are
 * its fixed backgrounds (`selectable`, follow-up 0.17.0 item 1).
 */
export function selectObjects(
  ids: readonly string[],
  primary?: string,
  tools: SelectTools = tools018Of(),
): void {
  ids = selectable(ids, tools);
  const slide = currentSlide();
  const want = new Set(ids);
  const ordered = slide ? slide.objects.filter((o) => want.has(o.id)).map((o) => o.id) : [];
  const first = primary && ordered.includes(primary) ? primary : ids.find((id) => ordered.includes(id));
  useEditor.setState((s) => ({
    ...NO_PREVIEW(s),
    objectId: first,
    objectIds: ordered,
    cell: ordered.length === 1 && first === s.objectId ? s.cell : undefined,
    cellRange: ordered.length === 1 && first === s.objectId ? s.cellRange : undefined,
    inlineEditingId: undefined,
    inlineEditingCell: undefined,
    textRange: first && first === s.objectId ? s.textRange : EMPTY_TEXT_RANGE,
  }));
  syncActiveToSessions();
}

export function currentSlide() {
  const s = useEditor.getState();
  return s.draft ? getSlide(s.draft, s.slideId) : undefined;
}

export function currentObject(): SlideObject | undefined {
  const s = useEditor.getState();
  return currentSlide()?.objects.find((o) => o.id === s.objectId);
}

/** Every selected object of the open slide, in z order. */
export function currentObjects(): SlideObject[] {
  const s = useEditor.getState();
  const ids = new Set(s.objectIds);
  return currentSlide()?.objects.filter((o) => ids.has(o.id)) ?? [];
}

/** A save merges someone else's version at most this many times before it shows the conflict dialog. */
const MAX_MERGES = 3;

/**
 * Save with the base rev. On 409 the editor first takes over a revision only the PowerPoint jobs saved
 * (`adoptJobSaves`), else merges the version that won (`mergeTheirs`) and saves again (a second 409 merges
 * again, `MAX_MERGES` at most), else opens the conflict dialog with what could not be merged. `force` ('Save
 * mine anyway') saves over theirs without merging. 423 means locked by the live playlist. A presentation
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
          toast('Saved together with the changes someone else saved meanwhile.', 'ok');
        return ok;
      }
      if (useEditor.getState().id === s.id) {
        useEditor.setState({ conflict: true, mergeConflicts: merged ?? [] });
        syncActiveToSessions();
      }
      return false;
    }
    if (e instanceof ApiFailure && e.status === 423)
      sayUnsaved(
        s.draft.id,
        waits
          ? 'This is in the service that is live now. Your changes wait: put them in when it has ended.'
          : deviceProfile(currentRole()) === 'edit'
            ? 'This presentation is in the playlist that is live at the venue. It can be edited again after the service.'
            : 'This presentation is in the live playlist and locked until End service.',
        'warn',
      );
    else if (!shownElsewhere(e)) sayUnsaved(s.draft.id, `Could not save: ${errorText(e)}`, 'error');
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
  const kept = `“${sess.draft.title}” is not yours to change any more. Open it to save your version as a copy.`;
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
            toast('Saved together with the changes someone else saved meanwhile.', 'ok');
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
    if (e instanceof ApiFailure && e.status === 423)
      sayUnsaved(
        id,
        deviceProfile(currentRole()) === 'edit'
          ? `“${sess.draft.title}” is in the playlist that is live at the venue. It can be edited again after the service.`
          : `“${sess.draft.title}” is in the live playlist and locked until End service.`,
        'warn',
      );
    else if (!shownElsewhere(e))
      sayUnsaved(id, `Could not save “${sess.draft.title}”: ${errorText(e)}`, 'error');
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

/** Is this still what is kept of a deck that is not open? */
const isParked = (sess: PresentationSession): boolean =>
  useEditor.getState().id !== sess.id && sessions.get(sess.id) === sess;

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

/** What this page holds of deck `id`, open or left with changes. */
export const unsavedOf = (id: string) => {
  const s = useEditor.getState();
  return s.id === id ? s : sessions.get(id);
};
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

/** The decks `keepPresentation` is saving: it says itself what became of a closed one. */
const keeping = new Set<string>();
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
  const { keptWords, saveAsCopy } = await import('./deckCopy.ts');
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
  const s = useEditor.getState();
  if (s.id === id && s.base) {
    history = new History<Presentation>(200, 800);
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
  syncRegistryForSession(undefined, id);
  if (useEditor.getState().id === id) {
    const libP = useLibrary.getState().data.presentations.find((p) => p.id === id);
    await loadPresentation(id, libP);
  }
}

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

export function getParkedSessionIds(): string[] {
  return [...sessions.keys()];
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
  wantedPresentationId = undefined;
  history = new History<Presentation>(200, 800);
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
