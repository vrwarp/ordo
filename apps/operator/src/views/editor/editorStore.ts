/*
 * The editor's store: the open deck's draft, its selection and history, and the drafts of decks left unsaved.
 */

export {
  type CanvasTextSelection,
  type TextTarget,
  type EditorUiState,
  DEFAULT_EDITOR_UI,
  type EditorState,
  type SongEdit,
  type PreviewOverride,
  useEditor,
  slideInEdit,
  currentSlide,
  currentObject,
  currentObjects,
} from './store/state.ts';
export { closedNow, refuseDeck } from './store/closed.ts';
export {
  parkActivePresentation,
  setEditorUi,
  panelForSelection,
  type DraftWaits,
  setDraftWaits,
  unsavedOf,
  getParkedSessionIds,
} from './store/sessions.ts';
export {
  paragraphRange,
  setTextRange,
  startInlineEditing,
  stopInlineEditing,
  inlineTarget,
} from './store/typing.ts';
export { selectCell, selectCellRange, selectSlide, selectObject, selectObjects } from './store/select.ts';
export {
  openPresentation,
  openAtSlide,
  loadPresentation,
  enterPresentation,
  reloadLatest,
  replaceBase,
} from './store/open.ts';
export { openChartGrid, closeChartGrid, chartGridOpen } from './store/chartGrid.ts';
export { type AutoSave, setAutoSave } from './store/autosave.ts';
export {
  putBack,
  putsInDraft,
  save,
  savePresentationById,
  takeTheirs,
  mergeTheirs,
  adoptJobSaves,
} from './store/save.ts';
export { type ChangeOpts, change, onlyThisOne, matchAgain, undo, redo, withTheme } from './store/edit.ts';
export {
  flushDeck,
  dropDraft,
  stampDraft,
  discardPresentationById,
  restorePresentationDraftFromJournal,
  resetEditorSessionsForTests,
} from './store/keep.ts';
