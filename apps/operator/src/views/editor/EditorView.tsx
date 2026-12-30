import { isLocalTransport } from '@ordo/client';
import {
  arrangedSections,
  type Box,
  hasSongChart,
  type Media,
  dressing,
  isPictureFrame,
  SVG_HEAD_BYTES,
  slideNumber,
  type SlideObject,
} from '@ordo/domain';
import {
  lazy,
  type MouseEvent,
  Suspense,
  useCallback,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
} from 'react';
import { type FindQuery, FindReplaceDialog, NO_QUERY } from './FindReplaceDialog.tsx';
import { fmtShortcut, openContextMenu } from '../../components/ContextMenu.tsx';
import { ErrorBoundary, PaneError } from '../../components/ErrorBoundary.tsx';
import { DeckSwatchesSource, deckColorCounts, type SwatchSource } from '../../components/deckSwatches.ts';
import { Icon } from '../../components/Icons.tsx';
import { installKeepVisible } from '../../components/keepVisible.ts';
import { Menu } from '../../components/Menu.tsx';
import { useAppMode } from '../../components/appMode.ts';
import { DeckSongBar, SongDialog } from './DeckSongs.tsx';
import { PassageRow, SplitBar } from './Verses.tsx';
import { useVerses } from './verseTools.ts';
import { DecksHeader } from './DecksHeader.tsx';
import { insertSlides } from './fileSlides.ts';
import { sortFiles, useFileDrop } from '../../lib/fileDrop.ts';
import { LockBar, NameDialog, PeopleHere, SlideFinder } from './DeckTools.tsx';
import { useClosed, useDeckLocks, useDeckSaving, useStillThere } from './useDeckEditing.ts';
import { heldBy, useLocks } from '../../state/slideLocks.ts';
import { useLive } from '../../state/live.ts';
import { useCoarsePointer, useMedia } from '../../components/pointer.ts';
import { useLiveIds, useMediaLookup } from '../../hooks.ts';
import { useProfile } from '../../lib/capabilities.ts';
import { useLibrary } from '../../state/library.ts';
import { roleNow, useSession } from '../../state/session.ts';
import { toast } from '../../state/toasts.ts';
import {
  addToSlide,
  insertOnSlide,
  armPlainPaste,
  type ClipboardReadable,
  consumePlainPaste,
  copySelection,
  copySlideSelection,
  copyTableCellSelection,
  copyTextSelection,
  inlineText,
  markExternalClipboard,
  tableKey,
  cutSelection,
  cutSlideSelection,
  cutTableCellSelection,
  cutTextSelection,
  deleteSelection,
  putCountdownOn,
  removeCountdownFrom,
  duplicateSelection,
  handleTextPaste,
  mayAdd,
  moveSelection,
  pasteIntoSelectedTableCell,
  pasteTableFromClipboard,
  readSystemClipboard,
  replaceBackgroundWith,
  fillPictureFrame,
  replacePictureWith,
  reorderSelection,
  tryPasteObjectsFromClipboard,
  tryPasteSlidesFromClipboard,
  ungroupSelection,
  lockSelection,
  selectAllOnSlide,
  groupSelection,
  groupCommandFor,
  writeLastObjectClip,
  writeLastSlideClip,
  writeLastTableCellClip,
} from './actions.ts';
import { lockShortcut, selectionShortcut } from './selectionKeys.ts';
import { escapeSelection } from './ops/group.ts';
import { previewLooks } from '../../lib/lookPreviews.ts';
import { uploadFiles } from '../library/mediaShared.tsx';
import { MediaPickerDialog } from './BackgroundPicker.tsx';
import { ConflictDialog } from './ConflictDialog.tsx';
import { buildCanvasContextMenu } from './editorContextMenu.ts';
import { choiceDialog, confirmDialog } from '../../components/Confirm.tsx';
import { canEditorClipboard, historyKey, keyLetter, keyPlace, slideNavKey, stepSlide } from './editorKeys.ts';
import { MotionPanel } from './MotionPanel.tsx';
import { SlidePlay, useSlidePlay } from './SlidePlay.tsx';
import { FloatingContextBar } from './FloatingContextBar.tsx';
import { LookPreviews, SingleLookStagePreview } from './LookPreviews.tsx';
import { addVideo, newVideo, replaceVideo } from './mediaOps.ts';
import {
  adoptJobSaves,
  change,
  closedNow,
  currentObject,
  discardPresentationById,
  type EditorUiState,
  enterPresentation,
  panelForSelection,
  parkActivePresentation,
  redo,
  reloadLatest,
  save,
  selectObject,
  selectObjects,
  selectSlide,
  setEditorUi,
  setTextRange,
  currentSlide,
  startInlineEditing,
  stopInlineEditing,
  undo,
  useEditor,
} from './editorStore.ts';
// `window.__ordo.editor`, read by the end-to-end specs (e2e/editorhelpers.ts).
import './inspect.ts';
import { navigate } from '../../useRoute.ts';
import { ObjectPanel } from './ObjectPanel.tsx';
import { getSlide, newImage, newShape, newText, themeOf, updateObject, type ZOrder } from './ops.ts';
import { themeNow } from './slideActions.ts';
import {
  hasGroup,
  htmlToRichText,
  newTable,
  parseTableClipboard,
  pasteRichText,
  sizeWords,
} from './ops/index.ts';
import { CountdownPanel } from './CountdownPanel.tsx';
import { CountdownNote } from './BackgroundReplace.tsx';
import { pickCountdown, useCountdownPick } from './countdownPick.ts';
import { CommentsButton, CommentsPanel } from './CommentsPanel.tsx';
import { SpeakerNotesDock } from './SpeakerNotesDock.tsx';

const DeckNotesEditor = lazy(() => import('./DeckNotesEditor.tsx'));
import { PresentationPanel } from './PresentationPanel.tsx';
import { insertBox, svgDeclared } from './insertBox.ts';
import { RevisionsDialog } from './RevisionsDialog.tsx';
import { SlideCanvas } from './SlideCanvas.tsx';
import { makeSlideEditable, SlidePanel } from './SlidePanel.tsx';
import { SlidesPanel } from './SlidesPanel.tsx';
import { AltDialog, CharactersDialog, LinkDialog, ShortcutsDialog } from './DeckDialogs.tsx';
import { ClosedBar, NotYoursBar } from './ClosedBar.tsx';
import { DraftBanner } from './DraftBanner.tsx';
import { closedToast, closedWords } from './deckAccess.ts';
import { copyAndOpen } from './deckCopy.ts';
import { deckKey } from './deckKeys.ts';
import { deckTheme } from './deckTheme.ts';
import { themeColors } from './ops/deckLook.ts';
import { ThemeDialog } from './ThemeDialog.tsx';
import type { DeckTool } from './DecksHeader.tsx';
import { layoutArtOf, LayoutsPanel } from './LayoutsPanel.tsx';
import { openLayout } from './ops/layouts.ts';
import { deleteSlides, duplicateSlides, pickAllSlides, pickedSlides, useSlidePicks } from './slidePicks.ts';
import { insertCharacters, putCaret, stopPaint, usePaint } from './textCommands.ts';
import { SongBandDialog } from '../band/SongBand.tsx';
import { SongReflowEditor } from './SongReflowEditor.tsx';
import { TableInsertPicker } from './TableInsertPicker.tsx';
import { commandRegistry } from '../../commands/commandRegistry.ts';
import { EditorToolsContext, type EditorTools, toolsOf } from './editorTools.ts';
import type { EditorOptions } from './editorOptions.ts';
import { afterTextEffectsInsert } from './effectsMenuState.ts';
import { newWordArt } from './ops/insert.ts';
import { DEFAULT_LOOK } from './textLooks.ts';
import { PaintTabsContext } from '../../components/ColorPicker.tsx';
import { InsertIsland, InsertReason } from './InsertIsland.tsx';
import { InsertPanel } from './InsertPanel.tsx';
import { InsertPopover } from './InsertPopover.tsx';
import {
  type InsertKindId,
  insertBlocked,
  insertEntries,
  insertFocusGroup,
  insertFocusSection,
  paletteEntries,
  paletteKeywords,
  wantsTextEffects,
} from './insertKinds.ts';
import {
  ChartDataDockHost,
  ChartDataHost,
  chartGridOpen,
  closeChartGrid,
  openChartGrid,
} from './chartGrid.tsx';
import { placeAtCentre, visibleCentre } from './insertPlace.ts';
import { insertBackground, insertColours } from './shapeInsert.ts';
import { setLiveLocked, setPreviewOverride } from './lockedWrite.ts';
import { setEditorFontScope } from '../../services/fonts.ts';
import './groupSelectionAction.tsx';
import { openPanelSection } from './panelFolds.ts';

/** Nudge steps (px in slide units) offered by the touch toolbar; the keyboard uses 1 and Shift 10. */
const STEPS = [1, 10, 50] as const;

/** Move the selection (a group as one) by (dx, dy); consecutive nudges coalesce into one undo step. */
function nudge(dx: number, dy: number): void {
  if (currentObject()) moveSelection(dx, dy);
}

/** Focus the selected text box's text field (Enter, double-tap, or the Edit text button). */
function focusTextEditor(): void {
  const el = document.getElementById('ordo-text-editor') as HTMLTextAreaElement | null;
  // Synchronous when the field is already there: iPadOS only raises the keyboard for a focus() made
  // inside the user's gesture.
  if (el) el.focus();
  else
    setTimeout(() => (document.getElementById('ordo-text-editor') as HTMLTextAreaElement | null)?.focus(), 0);
}

/** What Decks' toolbar inserts; the rest is in its Insert menu. */
const DECKS_ISLAND: readonly InsertKindId[] = ['text', 'image', 'shape', 'line'];

const LOOKS_OPEN_KEY = 'ordo.editor.looksOpen';
function storedLooksOpen(): boolean | null {
  try {
    const v = localStorage.getItem(LOOKS_OPEN_KEY);
    return v === null ? null : v === '1';
  } catch {
    return null;
  }
}

const setTab = (next: EditorUiState['tab']) => setEditorUi({ tab: next });
const setDrawerOpen = (next: boolean) => setEditorUi({ drawerOpen: next });
/** The drawer's panels, in the one order the top bar's tabs, its Panels menu and the drawer's own tabs use. */
/** A countdown is one slide's, never all those of a layout. */
const NOT_ON_LAYOUTS: readonly InsertKindId[] = ['countdown'];

const PANEL_TABS = [
  {
    id: 'object',
    label: 'Object',
    title: 'Fine-tune the selected object',
    offTitle: 'Select an object on the slide first',
  },
  {
    id: 'slide',
    label: 'Slide',
    title: 'Slide background, sound and lighting',
    offTitle: 'Choose a slide first',
  },
  {
    id: 'motion',
    label: 'Motion',
    title: 'How the slide comes in and what moves on it',
    offTitle: 'Choose a slide first',
  },
  { id: 'presentation', label: 'Presentation', title: 'Presentation settings', offTitle: '' },
] as const;

/** The touch bar's nudge buttons: the name, the way it moves, and the arrow's turn. */
const NUDGES = [
  ['Left', -1, 0, -90],
  ['Up', 0, -1, 0],
  ['Down', 0, 1, 180],
  ['Right', 1, 0, 90],
] as const;

/** Why the canvas's tools are off in the Lyric Script and the Speaker Notes view. */
const OPEN_CANVAS = 'Open the slide canvas first';

/**
 * The views of a presentation, the same two buttons in the same place on every bar: a song's Lyric Script or a
 * deck's Speaker Notes (every slide in one list), and the slide canvas.
 */
function ModeSwitch({
  song,
  script,
  onPick,
}: {
  song: boolean;
  script: boolean;
  onPick(script: boolean): void;
}) {
  const list = song
    ? { label: 'Script', name: 'Lyric script', title: 'Lyric script: every slide’s lyrics in one list' }
    : { label: 'Notes', name: 'Speaker notes', title: 'Speaker notes: every slide’s notes in one list' };
  // After a click the keys are the view's again (Tab, Delete and the arrows on the canvas), not the button's.
  const pick = (script: boolean) => (e: MouseEvent<HTMLButtonElement>) => {
    if (e.detail > 0) e.currentTarget.blur();
    onPick(script);
  };
  return (
    <div className="ed-mode-switch" role="group" aria-label="View">
      <button
        type="button"
        className={`small ${script ? 'on' : 'ghost'}`}
        aria-label={list.name}
        aria-pressed={script}
        title={list.title}
        onClick={pick(true)}
      >
        {list.label}
      </button>
      <button
        type="button"
        className={`small ${script ? 'ghost' : 'on'}`}
        aria-label="Slide canvas"
        aria-pressed={!script}
        title="Slide canvas: one slide at a time"
        onClick={pick(false)}
      >
        Canvas
      </button>
    </div>
  );
}

/** Take the version someone else saved; unsaved edits are lost with it, so that asks first. */
async function reloadTheirs(): Promise<void> {
  if (
    useEditor.getState().dirty &&
    !(await confirmDialog(
      'Discard your unsaved changes?',
      'The version someone else saved takes their place.',
      'Reload theirs',
      true,
    ))
  )
    return;
  await reloadLatest();
}

/** The lines above the editor's work area: the live lock, and a version someone else saved meanwhile. */
const BANNER_MARGIN = '8px 12px 0';
function EditorBanners(props: {
  /** The service that runs shows a version of this deck. */
  live: boolean;
  /** What this person's own access says over the deck, in place of the service's words (design/34 §4.2). */
  own?: React.ReactNode;
  /** Where the words of the running service are fixed. */
  toLive: boolean;
  /** The version someone else saved, or undefined. */
  theirs: number | undefined;
  dirty: boolean;
  onKeepEditing: () => void;
}) {
  const style = { margin: BANNER_MARGIN };
  return (
    <>
      {props.own}
      {props.live && !props.own && (
        <div className="banner" style={style} role="status" data-live-banner>
          The service that is live keeps an earlier version of this. What you change here is for next time.
          {props.toLive && (
            <>
              {' '}
              <a href="#/live">Fix words on Live</a>
            </>
          )}
        </div>
      )}
      {props.theirs !== undefined && (
        <div className="banner blue row" style={style}>
          <span className="grow">
            Someone else saved this presentation (version {props.theirs}) since you opened it. Saving combines
            your changes with theirs.
          </span>
          <button type="button" className="small" onClick={() => void reloadTheirs()}>
            {props.dirty ? 'Reload theirs (discard mine)' : 'Reload theirs'}
          </button>
          <button type="button" className="small" onClick={props.onKeepEditing}>
            Keep editing
          </button>
        </div>
      )}
    </>
  );
}
const setStageLens = (next: 'canvas' | string) => setEditorUi({ stageLens: next });

/** Track I: the centre of the part of the slide in view on the canvas (zoom and scroll aware, §2.5). */
function visibleInsertAt(): { cx: number; cy: number } {
  const box = typeof document === 'undefined' ? null : document.querySelector('.canvasbox');
  const stage = box?.firstElementChild;
  if (!box || !stage) return { cx: 960, cy: 540 };
  return visibleCentre(stage.getBoundingClientRect(), box.getBoundingClientRect());
}

/**
 * Track I (§2.5, P4): after an insert on a coarse pointer the docked Object panel shows the new object; scroll it
 * to the kind's first section and put the focus on its first tile or button (never a field: no keyboard pops up).
 */
function focusSectionSoon(section: string, triesLeft = FOCUS_TRIES): void {
  if (typeof requestAnimationFrame !== 'function') return;
  requestAnimationFrame(() =>
    requestAnimationFrame(() => {
      const el = document.querySelector<HTMLElement>(`[data-ed-section="${section}"]`);
      const f =
        el?.querySelector<HTMLElement>('.preset-tile:not([disabled])') ??
        el?.querySelector<HTMLElement>('button:not([disabled])');
      // ed1: a section drawn by a part that loads on first use (editorParts.tsx), or in a group just opened, has
      // nothing to focus for a few frames: try again (a bounded number of times).
      if (!el || !f) {
        if (triesLeft > 0) focusSectionSoon(section, triesLeft - 1);
        else el?.firstElementChild?.scrollIntoView({ block: 'start' });
        return;
      }
      (el.firstElementChild ?? el).scrollIntoView({ block: 'start' });
      f.focus({ preventScroll: true });
    }),
  );
}
/** How many times (two frames each) the post-insert focus looks for its section's first control: about 2 s. */
const FOCUS_TRIES = 60;
const setSongMode = (next: 'reflow' | 'canvas' | null) => setEditorUi({ songMode: next });
const setDeckMode = (next: 'canvas' | 'notes') => setEditorUi({ deckMode: next });
const setNotesDockOpen = (next: boolean | null | ((prev: boolean | null) => boolean | null)) =>
  setEditorUi((prev) => ({
    notesDockOpen: typeof next === 'function' ? next(prev.notesDockOpen) : next,
  }));
const setZoom = (next: 'fit' | 0.5 | 0.75 | 1) => setEditorUi({ zoom: next });

/** The full slide editor (prd/03, design/15). */
export function EditorView({
  id,
  tools: injectedTools,
}: {
  id: string;
  tools?: Partial<Omit<EditorTools, 'options'>> & { options?: Partial<EditorOptions> };
}) {
  // The editor-tools switches (editorTools.ts), injected by tests; one value per render of the editor.
  const injectedKey = JSON.stringify(injectedTools ?? {});
  const tools = useMemo(
    () => toolsOf(JSON.parse(injectedKey) as Parameters<typeof toolsOf>[0]),
    [injectedKey],
  );
  const ed = useEditor();
  // Decks (design/31 W3): what only a service needs is left out, and Present is here.
  const app = useAppMode();
  // 0.18 ET5: a phone or a narrow window shows the chart data as a bottom sheet.
  const phoneSheet = typeof window !== 'undefined' && !!window.matchMedia?.('(max-width: 700px)').matches;
  // ed1 EO-7 (EDITOR_FIXES_ON): the audit's CSS fixes are scoped under this root attribute (off: 0.15.0's CSS).
  const fixes = !!tools.options?.fixes;
  useEffect(() => {
    if (!fixes || typeof document === 'undefined') return;
    document.documentElement.setAttribute('data-ed-fixes', '');
    return () => document.documentElement.removeAttribute('data-ed-fixes');
  }, [fixes]);
  // B3: the canvas draws this deck's embedded faces while it is open (set before the canvas renders).
  useMemo(() => setEditorFontScope(id), [id]);
  useEffect(() => () => setEditorFontScope(undefined), []);
  const libP = useLibrary((s) => s.data.presentations.find((p) => p.id === id));
  const themes = useLibrary((s) => s.data.themes);
  const general = useLibrary((s) => s.data.settings.general);
  const allLooks = useLibrary((s) => s.data.settings.looks);
  const live = useLiveIds();
  // Only to be looked at by whoever is signed in, or taken away while it is open (design/34 §4.2).
  const closed = useClosed(id);
  const media = useMediaLookup();
  const { tab, drawerOpen, stageLens, songMode, deckMode, notesDockOpen, zoom } = ed.ui;
  const [bgPick, setBgPick] = useState(false);
  const [focusMode, setFocusMode] = useState(false);
  // The paint pickers' deck swatches: components/deckSwatches.ts reads the deck from this context, so the
  // shared components never import the editor's store.
  const swatchSource = useMemo<SwatchSource>(
    () => ({
      presentation: ed.draft,
      theme: ed.draft?.themeId ? themes.find((t) => t.id === ed.draft?.themeId) : undefined,
      ...(app.decks && ed.draft
        ? { colors: () => themeColors(ed.draft!, getSlide(ed.draft!, ed.slideId)) }
        : {}),
    }),
    [ed.draft, ed.slideId, themes, app.decks],
  );

  // The whole page goes full screen, not the editor's element: a browser draws only what is inside the full-screen
  // element, and menus, dialogs, pickers and toasts are drawn on the page's body.
  const toggleFullScreen = async () => {
    try {
      if (document.fullscreenElement) await document.exitFullscreen();
      else await document.documentElement.requestFullscreen();
    } catch {
      setFocusMode((v) => !v);
    }
  };

  useEffect(() => {
    const onFsChange = () => setFocusMode(!!document.fullscreenElement);
    document.addEventListener('fullscreenchange', onFsChange);
    return () => {
      document.removeEventListener('fullscreenchange', onFsChange);
      if (document.fullscreenElement) void document.exitFullscreen().catch(() => {});
    };
  }, []);
  const [revisions, setRevisions] = useState(false);
  const [imagePick, setImagePick] = useState(false);
  const [videoPick, setVideoPick] = useState(false);
  // 'Find…' (Ctrl+F outside a text field): find and replace across the presentation (M4 item E).
  const [finding, setFinding] = useState(false);
  // What the Find card holds, kept while the card moves between the canvas and the script views.
  const [findQuery, setFindQuery] = useState<FindQuery>(NO_QUERY);
  // The window key handler reads it without re-binding (its effect depends on readOnly only).
  const findingRef = useRef(false);
  findingRef.current = finding;
  // Whether the Speaker Notes Dock is shown (`effectiveNotesDockOpen`, below): Alt+N flips what is on screen, which
  // is not `notesDockOpen` while the dock opened by itself.
  const notesDockShownRef = useRef(false);
  // The all-slides Speaker Notes view or the Lyric Script is shown instead of the slide canvas (set where the render
  // decides it, below).
  const studioRef = useRef(false);
  // What the canvas has selected is not on the page: one of those views is shown, or a screen's preview stands in the
  // canvas's place with an object selected. The window's handlers then leave that selection alone.
  const hiddenRef = useRef(false);
  const [dismissedRev, setDismissedRev] = useState(0);
  // The newest revision found saved by someone else (not only by the hub's PowerPoint jobs): the banner's.
  const [otherRev, setOtherRev] = useState(0);
  const libRev = libP?.rev ?? 0;
  const baseRev = (ed.id === id && ed.base?.rev) || 0;
  // A revision saved only by a PowerPoint job (version 2 of an import, reference pictures, the text repair)
  // is taken over, unsaved edits kept, instead of being announced as someone else's.
  useEffect(() => {
    // A deck only looked at just follows (useDeckSaving); its history is not this person's to read.
    if (!libRev || !baseRev || libRev <= baseRev || ed.saving || closed) return;
    let gone = false;
    void adoptJobSaves().then(
      (r) => {
        if (!gone && r === 'other') setOtherRev(libRev);
      },
      () => {
        if (!gone) setOtherRev(libRev);
      },
    );
    return () => {
      gone = true;
    };
  }, [libRev, baseRev, ed.saving, closed]);
  const presentRef = useRef<((fromHere: boolean) => void) | undefined>(undefined);
  presentRef.current = app.present
    ? (fromHere) => app.present?.(id, fromHere ? useEditor.getState().slideId : undefined)
    : undefined;
  const hubConnected = useLive((s) => s.hubConnected);
  const [step, setStep] = useState<(typeof STEPS)[number]>(10);
  // Look previews: open by default on a touch device in landscape, collapsed in narrow portrait and on
  // the desktop (where the slide canvas keeps its full height until someone opens them).
  const touchLandscape = useMedia('(pointer: coarse) and (orientation: landscape)');
  // A finger gets one compact toolbar row with menus and the object tools floating by the selection; a
  // mouse keeps the full toolbar (design/15 "Touch").
  const coarse = useCoarsePointer();
  const role = useSession(roleNow);
  const profile = useProfile(role);
  const [looksOpen, setLooksOpen] = useState<boolean | null>(storedLooksOpen);
  const root = useRef<HTMLDivElement>(null);
  // The root renders only once *this* presentation's draft is in the store (the store keeps the previous
  // one's draft while the next loads, so `ed.draft` alone would be true before the root exists).
  const hasRoot = ed.id === id && !!ed.draft;
  // biome-ignore lint/correctness/useExhaustiveDependencies: install once the editor root has rendered
  useEffect(() => {
    const el = root.current;
    return el ? installKeepVisible(el) : undefined;
  }, [hasRoot]);

  // biome-ignore lint/correctness/useExhaustiveDependencies: intentional dependency list
  useEffect(() => {
    void enterPresentation(id, libP);
    return () => parkActivePresentation();
  }, [id]);
  // The hub was away when the deck was opened: again as soon as it is back.
  // biome-ignore lint/correctness/useExhaustiveDependencies: only when the connection changes
  useEffect(() => {
    const { loadError, refused } = useEditor.getState();
    if (hubConnected && loadError && !refused[id]) void enterPresentation(id, libP);
  }, [hubConnected]);
  // The side panel follows the selection (Object while something is selected) and goes back to the panel the user had
  // open. Stepping through Find's matches selects their boxes and leaves the panel alone.
  const backTab = useRef<EditorUiState['tab'] | undefined>(undefined);
  // A slide's countdown is chosen like an object (design/38), until another slide or an object is.
  const countdownSlide = useCountdownPick((s) => s.slideId);
  useEffect(() => {
    if (countdownSlide && countdownSlide !== ed.slideId) pickCountdown(undefined);
  }, [countdownSlide, ed.slideId]);
  useEffect(() => () => pickCountdown(undefined), []);
  // biome-ignore lint/correctness/useExhaustiveDependencies: only a change of the selection moves the panel
  useEffect(() => {
    if (ed.objectId && document.activeElement?.closest('.ed-find-floating')) return;
    if (ed.objectId) pickCountdown(undefined);
    const next = panelForSelection(tab, backTab.current, !!ed.objectId || !!countdownSlide);
    backTab.current = next.back;
    if (next.tab !== tab) setTab(next.tab);
  }, [ed.objectId, countdownSlide]);

  const p = ed.id === id ? ed.draft : undefined;
  const tallViewport = useMedia('(min-height: 800px)');
  const deckHasNotes = useMemo(
    () => (p ? p.sections.some((sec) => sec.slides.some((sl) => Boolean(sl.notes?.trim()))) : false),
    [p],
  );
  useStillThere(id, ed.id === id && !!ed.draft);
  /** Nothing in the whole deck can be changed: the live service has it, or it is closed to this person. */
  const deckLocked = !!closed;
  // Someone else edits the open slide (design/31 W4), or their last words are still on the way: it is only looked at.
  const lockState = useLocks();
  const slideHeld = ed.id === id && (!!heldBy(ed.slideId, lockState) || lockState.settling);
  const readOnly = deckLocked || slideHeld;
  const [chords, setChords] = useState(false);
  useDeckLocks(id, ed.id === id && !deckLocked);
  useDeckSaving(id, app.decks, deckLocked);
  const [comments, setComments] = useState(false);
  // All the slides side by side in place of the canvas.
  const [grid, setGrid] = useState(false);
  const deckKeys = useRef<{ grid: boolean; layouts: boolean } | undefined>(undefined);
  // Whether the slide list was the last thing pressed: Delete, Ctrl+A and Ctrl+D are then about slides.
  const inSlides = useRef(false);
  useEffect(() => {
    if (!app.decks) return;
    const press = (e: PointerEvent) => {
      const el = e.target as Element | null;
      if (!el?.closest?.('.gs-menus, .ctx-menu, [role="menu"], [role="dialog"]'))
        inSlides.current = !!el?.closest?.('.ed-slide-card');
    };
    window.addEventListener('pointerdown', press, true);
    return () => {
      window.removeEventListener('pointerdown', press, true);
      stopPaint();
      useSlidePicks.setState({ ids: [] });
    };
  }, [app.decks]);
  const [deckTool, setDeckTool] = useState<DeckTool | undefined>();
  const [finderDrop, setFinderDrop] = useState<readonly File[]>();
  // The lock as it is now, for what finishes later (a pasted picture's upload).
  // What was open to change the deck goes with the right to: it would take work that goes nowhere.
  useEffect(() => {
    if (!closed) return;
    setDeckTool((t) => (t === 'shortcuts' ? t : undefined));
    setImagePick(false);
    setVideoPick(false);
    setBgPick(false);
    setRevisions(false);
  }, [closed]);
  const readOnlyNow = useRef(readOnly);
  readOnlyNow.current = readOnly;
  // Track I (design-editor-tools §4.5): the lock as it is now, for the writes that run later (lockedWrite.ts).
  useLayoutEffect(() => {
    if (tools.insert) setLiveLocked(readOnly);
  }, [tools.insert, readOnly]);
  useEffect(
    () => () => {
      setPreviewOverride(undefined);
      setLiveLocked(false);
    },
    [],
  );
  // Track I: the Insert panel (coarse Add, the palette's gallery entries) and the stage-text note (§4.5).
  const [insertPanel, setInsertPanel] = useState<{ initial?: InsertKindId } | undefined>();
  const addBtn = useRef<HTMLButtonElement>(null);
  const islandAnchor = useRef<HTMLElement | null>(null);
  const [stageNote, setStageNote] = useState(0);
  useEffect(() => {
    if (!stageNote) return;
    const t = setTimeout(() => setStageNote(0), 6000);
    return () => clearTimeout(t);
  }, [stageNote]);
  const insertRef = useRef<
    { act(id: InsertKindId): void; why(): string | undefined; textEffects(): void } | undefined
  >(undefined);
  // The palette's Insert group (§2.4): registered while the editor is mounted; each entry reads the lock when run.
  useEffect(() => {
    if (!tools.insert) return;
    return commandRegistry.register(
      paletteEntries(tools).map((k) => ({
        id: `insert-${k.id}`,
        group: 'Insert' as const,
        title: k.paletteTitle,
        keywords: paletteKeywords(k, tools),
        // ed1 EO-8: Text chosen by "WordArt" inserts a text box with the default look, its Effects menu open.
        run: (query?: string) =>
          k.id === 'text' && wantsTextEffects(query ?? '', tools)
            ? insertRef.current?.textEffects()
            : insertRef.current?.act(k.id),
        disabled: () => {
          const r = insertRef.current;
          return r ? (r.why() ?? false) : 'Open a presentation first';
        },
      })),
    );
  }, [tools]);
  const slide = p ? getSlide(p, ed.slideId) : undefined;
  const obj = slide?.objects.find((o) => o.id === ed.objectId);
  // The deck's layouts are open: one of them is on the canvas (design/31 W13).
  const layout = app.decks ? openLayout(p, slide?.id) : undefined;
  deckKeys.current = app.decks && !coarse ? { grid, layouts: !!layout } : undefined;
  const beforeLayouts = useRef<string | undefined>(undefined);
  if (slide && !layout) beforeLayouts.current = slide.id;
  // Undone, or deleted by someone else: a slide that is there opens.
  const firstSlide = p?.sections.flatMap((s) => s.slides)[0]?.id;
  // Not while the store still has the deck before this one: its slides are none of this deck's.
  const gone = app.decks && !!p && !!ed.slideId && !slide;
  useEffect(() => {
    if (gone) selectSlide(beforeLayouts.current === ed.slideId ? firstSlide : beforeLayouts.current);
  }, [gone, firstSlide, ed.slideId]);
  // The Bible verse tools' previews (design/33): a slide not added yet, or the open one as a button would leave it.
  const passageRow = app.decks && deckTool === 'bible' && !layout && !readOnly;
  const draftSlide = useVerses((s) => (s.draft ? s.draft.slides[s.draft.at] : undefined));
  const hovered = useVerses((s) => s.hover);
  const canvasSlide = draftSlide ?? (hovered && hovered.id === slide?.id ? hovered : undefined);
  const playing = useSlidePlay((s) => s.slideId);
  const dressed = useMemo(() => {
    if (!app.decks || !p || !slide) return undefined;
    if (draftSlide) return dressing(p, draftSlide, slideNumber(p, slide.id) + 1);
    return layout ? layoutArtOf(p, layout) : dressing(p, slide, slideNumber(p, slide.id));
  }, [app.decks, p, slide, layout, draftSlide]);

  const pasteClipboardPayload = useCallback(
    (
      data: ClipboardReadable | null,
      rawFile: File | null,
      plainOnly: boolean,
      syncInline?: (caret: number) => void,
    ): boolean => {
      const st = useEditor.getState();
      if (!st.draft || !st.slideId) return false;

      // 1. Inline text box or table cell editing.
      const inline = st.inlineEditingId ? inlineText() : undefined;
      if (inline) {
        const { view, target } = inline;
        if (!plainOnly && target.cell !== undefined) {
          const html = data?.getData('text/html') ?? '';
          const plain = data?.getData('text/plain') ?? '';
          if (pasteTableFromClipboard(target.objectId, target.cell, html, plain)) {
            stopInlineEditing();
            return true;
          }
        }
        const caret = handleTextPaste(
          view,
          st.textRange.start,
          st.textRange.end,
          data as DataTransfer | null,
          target,
          plainOnly,
        );
        if (caret !== null) {
          setTextRange({ start: caret, end: caret, caret });
          syncInline?.(caret);
          return true;
        }
        return false;
      }

      // 1b. Selected table on the canvas: paste spreadsheet matrix or single-cell text directly into selected cell(s).
      const selObj = currentObject();
      if (selObj?.type === 'shape' && selObj.table && !selObj.locked) {
        if (pasteIntoSelectedTableCell(selObj.id, st.cell, st.cellRange, data, plainOnly)) {
          return true;
        }
      }

      // 2. Copied Ordo slides (`data-ordo-slides` or in-memory slide clipboard).
      const pastingSlides = tryPasteSlidesFromClipboard(data);
      if (pastingSlides) return true;

      // 3. Image file/blob in the clipboard (e.g. screenshot or copied image).
      if (rawFile) {
        const ext = rawFile.type.split('/')[1]?.replace('jpeg', 'jpg') || 'png';
        const named =
          !rawFile.name || rawFile.name === 'image.png'
            ? new File([rawFile], `pasted-${Date.now()}.${ext}`, { type: rawFile.type })
            : rawFile;
        const targetSlideId = st.slideId;
        void uploadFiles([named]).then(async (uploaded) => {
          const m = uploaded[0];
          if (!m) return;
          const declared = await svgDeclared(m, () => named.slice(0, SVG_HEAD_BYTES).text());
          const imgObj = newImage(m.id, insertBox(m, declared));
          if (readOnlyNow.current) return;
          if (!fillPictureFrame(targetSlideId, m)) addToSlide(targetSlideId, imgObj);
        });
        return true;
      }

      // 4. Copied Ordo slide objects (`data-ordo-objects` or in-memory object clipboard).
      const pastingObjs = tryPasteObjectsFromClipboard(data);
      if (pastingObjs) return true;

      // 5. Tabular spreadsheet data pasted onto the slide -> create a new Table.
      const html = data?.getData('text/html') ?? '';
      const plain = data?.getData('text/plain') ?? '';
      const booth = themeNow(st.draft);
      const curTheme = deckKeys.current ? deckTheme(booth, st.draft, currentSlide()) : booth;
      if (!plainOnly) {
        const pastedMatrix = parseTableClipboard(html, plain);
        if (pastedMatrix) {
          addToSlide(st.slideId, newTable(curTheme, { cells: pastedMatrix }));
          toast(
            `Inserted a table (${sizeWords(pastedMatrix.length, Math.max(...pastedMatrix.map((r) => r.length)))}).`,
            'ok',
          );
          return true;
        }
      }

      // 6. Rich or plain text pasted directly onto the slide canvas -> create a new TextObject.
      const richSlice = plainOnly
        ? plain
          ? { text: plain }
          : null
        : (html && htmlToRichText(html, curTheme.textBoxDefaults)) || (plain ? { text: plain } : null);
      if (richSlice?.text.trim()) {
        const baseObj = newText(curTheme, '');
        const { object } = pasteRichText(baseObj, 0, 0, richSlice);
        addToSlide(st.slideId, object);
        return true;
      }
      return false;
    },
    [],
  );

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      // A control that handled the key itself (a radio group's arrows, a menu's Escape) keeps it.
      if (e.defaultPrevented) return;
      const ctrl = e.ctrlKey || e.metaKey;
      // Where the focus is decides which shortcuts apply (editorKeys.ts): a dialog keeps every key, a field
      // its own keys, a button Enter, Space, the arrows and Delete; the slide canvas gets them all.
      const place = keyPlace(e.target);
      // F5 presents, Shift+F5 from this slide (design/31 W5).
      if (e.key === 'F5' && !ctrl && presentRef.current && place !== 'dialog') {
        e.preventDefault();
        presentRef.current(e.shiftKey);
        return;
      }
      if (ctrl && e.key.toLowerCase() === 's') {
        e.preventDefault();
        if (!readOnly && place !== 'dialog') void save();
        return;
      }
      if (e.altKey && !ctrl && keyLetter(e) === 'n' && place !== 'dialog') {
        e.preventDefault();
        // The dock is on the canvas's page only.
        if (!studioRef.current)
          setNotesDockOpen((prev) => (prev === null ? !notesDockShownRef.current : !prev));
        return;
      }
      if (ctrl && !e.altKey && e.key.toLowerCase() === 'f' && place !== 'dialog') {
        e.preventDefault();
        setFinding(true);
        return;
      }
      const mine = deckKeys.current;
      const typing = (e.target as Element | null)?.id === 'ordo-text-editor';
      if (mine && place !== 'dialog' && (place !== 'field' || typing) && !studioRef.current) {
        const tool = deckKey(e, mine.layouts, readOnly);
        if (tool) {
          e.preventDefault();
          if (tool !== 'done') setDeckTool(tool);
          return;
        }
      }
      if (place === 'field' || place === 'dialog') return;
      // Escape closes an open Find & replace card first (one Escape, one thing), even when the focus left it.
      if (e.key === 'Escape' && !ctrl && findingRef.current) {
        e.preventDefault();
        setFinding(false);
        return;
      }
      // The same for the chart data dock (non-modal, ux-1): Escape on the canvas closes it before anything else.
      if (e.key === 'Escape' && !ctrl && chartGridOpen()) {
        e.preventDefault();
        closeChartGrid();
        return;
      }
      const step = historyKey(e);
      if (step) {
        e.preventDefault();
        if (!readOnly) (step === 'undo' ? undo : redo)();
        return;
      }
      const st = useEditor.getState();
      // In the all-slides Speaker Notes view, the Lyric Script or a screen's preview the canvas is not shown, and the
      // focus is often on the page, which reads as the canvas (`keyPlace`): a click outside the Lyric Script's text
      // leaves the focus there. What the canvas had selected (an object, a table's cell, or a text box or cell being
      // typed in) is hidden there: no key acts on it (no nudge, Delete, Enter, Tab, Escape, table key, duplicate,
      // copy or cut), and Up and Down move between slides, which those views show.
      const hidden = hiddenRef.current;
      const o = hidden ? undefined : currentObject();

      // When nothing has focus (no object is selected on the canvas, and focus is not in a field or dialog),
      // Up/Down arrows and PageUp/PageDown navigate to the previous / next slide.
      if (mine && !o && !st.inlineEditingId && !hidden) {
        const all = ctrl && !e.altKey && !e.shiftKey ? e.key.toLowerCase() : '';
        if (all === 'a' && (inSlides.current || mine.grid) && !mine.layouts) {
          e.preventDefault();
          pickAllSlides();
          return;
        }
        if (!readOnly && !mine.layouts && (inSlides.current || mine.grid)) {
          const del = !ctrl && !e.altKey && (e.key === 'Delete' || e.key === 'Backspace');
          if (del || all === 'd') {
            e.preventDefault();
            (del ? deleteSlides : duplicateSlides)(pickedSlides());
            return;
          }
        }
        if (mine.grid && (e.key === 'Enter' || e.key === 'Escape') && place === 'canvas') {
          e.preventDefault();
          setGrid(false);
          return;
        }
        // The layouts are a list of their own.
        const by = slideNavKey(e);
        if (mine.layouts && by !== 0 && st.draft?.meta.layouts) {
          e.preventDefault();
          const ids = st.draft.meta.layouts.map((l) => l.slide.id);
          const next = stepSlide(ids, st.slideId, by);
          if (next) selectSlide(next);
          return;
        }
      }
      if (!o && (hidden || !st.inlineEditingId) && st.draft) {
        const delta =
          mine?.grid && !ctrl && (e.key === 'ArrowLeft' || e.key === 'ArrowRight')
            ? e.key === 'ArrowLeft'
              ? -1
              : 1
            : slideNavKey(e);
        if (delta !== 0) {
          const allSlides = st.draft.sections.flatMap((sec) => sec.slides);
          const nextId = stepSlide(
            allSlides.map((s) => s.id),
            st.slideId,
            delta,
          );
          e.preventDefault();
          if (nextId && nextId !== st.slideId) {
            selectSlide(nextId);
          }
          return;
        }
      }

      // Copy/Cut/Plain-paste shortcuts apply on both canvas and UI controls (like Ctrl+D/Z/Y/F),
      // unless the user highlighted text in UI chrome. Ctrl+C also works in read-only presentations.
      if (!hidden && !st.inlineEditingId && ctrl && !e.altKey) {
        const k = e.key.toLowerCase();
        if (k === 'v' && e.shiftKey && canEditorClipboard(place, 'paste')) {
          armPlainPaste();
          return;
        }
        if (k === 'c' && !e.shiftKey && canEditorClipboard(place, 'copy')) {
          if (o?.type === 'shape' && o.table && (st.cell !== undefined || st.cellRange)) {
            copyTableCellSelection();
          } else if (o) {
            copySelection();
          } else if (st.slideId && !mine?.layouts) {
            copySlideSelection();
          }
          return;
        }
        if (k === 'x' && !e.shiftKey && !readOnly && canEditorClipboard(place, 'cut')) {
          if (o?.type === 'shape' && o.table && (st.cell !== undefined || st.cellRange)) {
            cutTableCellSelection();
          } else if (o) {
            cutSelection();
          } else if (st.slideId && !mine?.layouts) {
            cutSlideSelection();
          }
          return;
        }
      }

      // 0.18 selection shortcuts (selectionKeys.ts): Ctrl/Cmd+A, and Ctrl/Cmd+G / Ctrl/Cmd+Shift+G.
      const shortcut = selectionShortcut(e, {
        tools,
        place,
        inlineEditing: !!st.inlineEditingId,
        studio: !!studioRef.current,
        readOnly,
      });
      if (shortcut === 'selectAll') {
        e.preventDefault();
        selectAllOnSlide();
        return;
      }
      if (shortcut === 'group' || shortcut === 'ungroup') {
        // Browsers bind Ctrl+G to "find next"; on the canvas it is the editor's.
        e.preventDefault();
        const cur = currentSlide();
        const cmd = cur ? groupCommandFor(cur.objects, st.objectIds) : undefined;
        if (shortcut === 'group' && cmd === 'group') groupSelection();
        else if (shortcut === 'ungroup' && (cmd === 'ungroup' || cmd === 'takeOut')) ungroupSelection();
        return;
      }
      // Follow-up 0.17.0 item 2 (`OBJECT_LOCK_ON`): Alt+Shift+L toggles Lock on the selection (selectionKeys.ts).
      if (
        lockShortcut(e, {
          tools,
          place,
          inlineEditing: !!st.inlineEditingId,
          studio: !!studioRef.current,
          readOnly,
        })
      ) {
        e.preventDefault();
        if (st.objectIds.length) lockSelection('toggle');
        return;
      }

      const picked = useCountdownPick.getState().slideId;
      if (!o && picked && picked === st.slideId && place === 'canvas' && !hidden && !ctrl && !e.altKey) {
        const del = e.key === 'Delete' || e.key === 'Backspace';
        if (!(del && !readOnly) && e.key !== 'Escape') return;
        e.preventDefault();
        if (del) removeCountdownFrom(picked);
        pickCountdown(undefined);
        return;
      }
      if (!o || !st.slideId || readOnly) return;
      // The selection acts as one block: a group, or what Shift-click gathered (design/27 §11 item 5).
      if (ctrl && e.key.toLowerCase() === 'd') {
        e.preventDefault();
        duplicateSelection();
        return;
      }
      if (place !== 'canvas' || ctrl || e.altKey) return;
      // A selected table's cells: Enter, Tab, Escape and Delete (design/15 "Table editing").
      if (tableKey(e, o, readOnly, { tabRow: tools.tableTabRow })) {
        e.preventDefault();
        return;
      }
      if (e.key === 'Delete' || e.key === 'Backspace') {
        e.preventDefault();
        deleteSelection();
        return;
      }
      const by = e.shiftKey ? 10 : 1;
      const d = { ArrowLeft: [-by, 0], ArrowRight: [by, 0], ArrowUp: [0, -by], ArrowDown: [0, by] }[e.key];
      if (d) {
        e.preventDefault();
        nudge(d[0]!, d[1]!);
        return;
      }
      if (e.key === 'Enter' && o.type === 'text') {
        e.preventDefault();
        startInlineEditing(o.id);
      }
      if (e.key === 'Escape') {
        if (usePaint.getState().paint) {
          stopPaint();
          return;
        }
        stopInlineEditing();
        // 0.18 ES3 (`GROUP_INSIDE_ON`): a member selected alone goes up to its group first.
        const cur = currentSlide();
        const up = tools.groupInside && cur ? escapeSelection(cur, st.objectIds) : undefined;
        if (up) selectObjects(up.ids, up.primary);
        else selectObject(undefined);
      }
    };

    const syncInlineTextarea = (caret: number) => {
      requestAnimationFrame(() => {
        const f = document.getElementById('ordo-text-editor');
        if (f instanceof HTMLTextAreaElement) f.setSelectionRange(caret, caret);
      });
    };

    const onCopy = (e: ClipboardEvent) => {
      if (e.defaultPrevented) return;
      const place = keyPlace(e.target);
      if (!canEditorClipboard(place, 'copy')) return;
      // The script views' own fields copy as fields do; the hidden canvas's selection is not copied (onKey).
      if (hiddenRef.current) return;
      const st = useEditor.getState();
      // A text box or a table's cell edited on the canvas (`inlineText`).
      const inline = st.inlineEditingId && st.draft && st.slideId ? inlineText() : undefined;
      if (inline) {
        if (copyTextSelection(inline.view, st.textRange.start, st.textRange.end, e.clipboardData)) {
          e.preventDefault();
        }
        return;
      }
      const selObj = currentObject();
      if (selObj?.type === 'shape' && selObj.table && (st.cell !== undefined || st.cellRange)) {
        if (copyTableCellSelection(e.clipboardData) || writeLastTableCellClip(e.clipboardData)) {
          e.preventDefault();
        }
        return;
      }
      if (selObj) {
        if (copySelection(e.clipboardData) || writeLastObjectClip(e.clipboardData)) {
          e.preventDefault();
        }
        return;
      }
      if (copySlideSelection(e.clipboardData) || writeLastSlideClip(e.clipboardData)) {
        e.preventDefault();
      }
    };

    const onCut = (e: ClipboardEvent) => {
      if (e.defaultPrevented || readOnly) return;
      const place = keyPlace(e.target);
      if (!canEditorClipboard(place, 'cut')) return;
      if (hiddenRef.current) return;
      const st = useEditor.getState();
      const inline = st.inlineEditingId && st.draft && st.slideId ? inlineText() : undefined;
      if (inline) {
        const { view, target } = inline;
        const caret = cutTextSelection(view, st.textRange.start, st.textRange.end, e.clipboardData, target);
        if (caret !== null) {
          e.preventDefault();
          setTextRange({ start: caret, end: caret, caret });
          syncInlineTextarea(caret);
        }
        return;
      }
      const selObj = currentObject();
      if (selObj?.type === 'shape' && selObj.table && (st.cell !== undefined || st.cellRange)) {
        if (cutTableCellSelection(e.clipboardData) || writeLastTableCellClip(e.clipboardData)) {
          e.preventDefault();
        }
        return;
      }
      if (selObj) {
        if (cutSelection(e.clipboardData) || writeLastObjectClip(e.clipboardData)) {
          e.preventDefault();
        }
        return;
      }
      // If `onKey` already cut the selection or slide, write the pending clip into `clipboardData`.
      if (
        writeLastObjectClip(e.clipboardData) ||
        writeLastTableCellClip(e.clipboardData) ||
        writeLastSlideClip(e.clipboardData) ||
        cutSlideSelection(e.clipboardData)
      ) {
        e.preventDefault();
      }
    };

    const onPaste = (e: ClipboardEvent) => {
      if (e.defaultPrevented || readOnly) return;
      const place = keyPlace(e.target);
      if (!canEditorClipboard(place, 'paste')) return;
      // Nothing is pasted onto the hidden canvas (a picture, objects or a new text box) or into its box or cell.
      if (hiddenRef.current) return;
      const plainOnly = consumePlainPaste();
      const items = [...(e.clipboardData?.items ?? [])];
      const imgItem = items.find((it) => it.kind === 'file' && it.type.startsWith('image/'));
      const rawFile =
        imgItem?.getAsFile() ??
        [...(e.clipboardData?.files ?? [])].find((f) => f.type.startsWith('image/')) ??
        null;
      if (pasteClipboardPayload(e.clipboardData ?? null, rawFile, plainOnly, syncInlineTextarea)) {
        e.preventDefault();
      }
    };

    window.addEventListener('keydown', onKey);
    window.addEventListener('copy', onCopy);
    window.addEventListener('cut', onCut);
    window.addEventListener('paste', onPaste);
    window.addEventListener('blur', markExternalClipboard);
    return () => {
      window.removeEventListener('keydown', onKey);
      window.removeEventListener('copy', onCopy);
      window.removeEventListener('cut', onCut);
      window.removeEventListener('paste', onPaste);
      window.removeEventListener('blur', markExternalClipboard);
    };
  }, [readOnly, pasteClipboardPayload, tools]);

  const [replacePicId, setReplacePicId] = useState<string | null>(null);
  const [replaceVidId, setReplaceVidId] = useState<string | null>(null);

  const pasteFromUi = async (plainOnly = false) => {
    if (readOnly) return;
    const sys = await readSystemClipboard();
    const readable: ClipboardReadable | null = sys
      ? {
          getData: (type: string) =>
            type === 'text/html' ? sys.html : type === 'text/plain' ? sys.plain : '',
        }
      : null;
    if (!pasteClipboardPayload(readable, sys?.imageFile ?? null, plainOnly) && !sys) {
      toast('Use Ctrl+V (⌘V on Mac) to paste from another app.', 'warn');
    }
  };

  /**
   * Files dropped on the editor (Decks): pictures go on the open slide, around the place they were dropped at; the
   * slides of a PowerPoint, PDF or deck file come in after the open slide, or after the one they were dropped on.
   */
  const dropFiles = async (files: File[], at: { x: number; y: number }, onto?: string) => {
    if (deckTool === 'find') {
      setFinderDrop(files);
      return;
    }
    const { decks, documents, pictures, other } = sortFiles(files);
    const slides = [...documents, ...decks];
    const { slidesFrom } = app;
    if (readOnlyNow.current) {
      const why = closedNow(id);
      toast(why ? closedToast(why) : 'This deck is locked, so nothing can be added to it now.', 'warn');
      return;
    }
    if (other.length)
      toast(
        `${other.map((f) => f.name).join(', ')}: drop images, PowerPoint, PDF, or deck files. To add a video, use Insert → Video.`,
        'warn',
        8000,
      );
    if (slides.length) {
      if (layout) toast('Close the layouts first, then drop the slides.', 'warn');
      else if (slidesFrom)
        void insertSlides(
          slides,
          slidesFrom,
          onto ?? useEditor.getState().slideId,
          () => !readOnlyNow.current,
        );
    }
    const sl = currentSlide();
    if (!sl || !pictures.length) return;
    const done = await uploadFiles(pictures);
    for (const [i, m] of done.entries()) {
      const file = pictures.find((f) => f.name === m.name || f.name.replace(/\.[^.]+$/, '') === m.name);
      const declared = await svgDeclared(m, async () => (file ? file.slice(0, SVG_HEAD_BYTES).text() : ''));
      const box = insertBox(m, declared);
      const put = (v: number, size: number, max: number) =>
        Math.round(Math.min(Math.max(0, max - size), Math.max(0, v - size / 2 + i * 40)));
      if (readOnlyNow.current) return;
      const under = ({ box: b }: { box: Box }) =>
        at.x >= b.x && at.x <= b.x + b.w && at.y >= b.y && at.y <= b.y + b.h;
      if (fillPictureFrame(sl.id, m, under)) continue;
      addToSlide(sl.id, newImage(m.id, { ...box, x: put(at.x, box.w, 1920), y: put(at.y, box.h, 1080) }));
    }
  };

  const dropping = useFileDrop((files, e) => {
    const card = (e.target as Element | null)?.closest?.('[data-slide-id]');
    void dropFiles(files, { x: 960, y: 540 }, card?.getAttribute('data-slide-id') ?? undefined);
  }, app.decks);

  const onBackToLibraryClick = (e: React.MouseEvent<HTMLAnchorElement>) => {
    if (e.metaKey || e.ctrlKey || e.shiftKey || e.altKey || e.button !== 0) return;
    if (!ed.dirty || !p) return;
    // Decks saves by itself: leaving saves what is left (useDeckSaving), unless this person may not save any more.
    if (app.decks && !closed) return;
    e.preventDefault();
    void (async () => {
      const choice = await choiceDialog<'save' | 'discard' | 'keep' | 'cancel' | 'copy'>({
        title: 'Unsaved changes',
        text: closed
          ? closedWords(closed, true, app.decks)
          : readOnly
            ? `“${p.title}” is in the live playlist and can’t be saved until the service ends. Keep your draft or discard changes?`
            : `Save changes to “${p.title}” before returning to the library?`,
        cancelValue: 'cancel',
        choices: closed
          ? [
              { value: 'cancel', label: 'Cancel' },
              { value: 'discard', label: 'Discard', tone: 'danger' },
              {
                value: 'copy',
                label: app.decks ? 'Save as your own copy' : 'Save as a copy',
                tone: 'primary',
                autoFocus: true,
              },
            ]
          : readOnly
            ? [
                { value: 'cancel', label: 'Cancel' },
                { value: 'discard', label: 'Discard', tone: 'danger' },
                { value: 'keep', label: 'Keep draft', tone: 'primary', autoFocus: true },
              ]
            : [
                { value: 'cancel', label: 'Cancel' },
                { value: 'discard', label: 'Discard', tone: 'danger' },
                { value: 'keep', label: 'Keep draft' },
                { value: 'save', label: 'Save', tone: 'primary', autoFocus: true },
              ],
      });
      if (choice === 'cancel') return;
      if (choice === 'copy') {
        await copyAndOpen(p, true);
        return;
      }
      if (choice === 'save') {
        if (await save()) navigate({ name: 'library', tab: 'presentations' });
        return;
      }
      if (choice === 'discard') {
        await discardPresentationById(p.id);
        navigate({ name: 'library', tab: 'presentations' });
        return;
      }
      navigate({ name: 'library', tab: 'presentations' });
    })();
  };

  if (ed.loadError && ed.id !== id)
    return (
      <div className="center">
        <div className="col" style={{ gap: 12, alignItems: 'center' }}>
          <div className="banner red">
            Could not open {ed.refused[id] ? 'the deck' : 'the presentation'}: {ed.loadError}
          </div>
          {ed.refused[id] && (
            <a className="btn" href="#/library">
              {app.decks ? 'Back to decks' : 'Back to the library'}
            </a>
          )}
        </div>
      </div>
    );
  if (!p) return <div className="center muted">Loading…</div>;
  const theme = app.decks ? deckTheme(themeOf(p, themes, general), p, slide) : themeOf(p, themes, general);
  const saveWord = closed
    ? ed.dirty
      ? 'Not saved'
      : closed === 'gone'
        ? 'Not available'
        : 'View only'
    : app.decks && ed.dirty && !role && !isLocalTransport()
      ? 'Signed out: not saved yet'
      : app.decks && ed.dirty && !hubConnected && !isLocalTransport()
        ? 'Offline: not saved yet'
        : ed.saving
          ? 'Saving…'
          : ed.dirty && ed.notYours === ed.draft
            ? 'Not saved'
            : ed.dirty
              ? app.decks
                ? 'Saving…'
                : 'Save'
              : 'Saved';
  // A song in the Lyric Script or a deck in the Speaker Notes view has no stage pane.
  const song = p.kind === 'song';
  const reflow = song && (songMode ?? (coarse ? 'canvas' : 'reflow')) === 'reflow';
  const deckNotesStudio = !song && deckMode === 'notes';
  const scriptStudio = reflow || deckNotesStudio;
  studioRef.current = scriptStudio;
  const changedElsewhere =
    !app.decks &&
    !closed &&
    !!libP &&
    !!ed.base &&
    libP.rev > ed.base.rev &&
    !ed.saving &&
    otherRev >= libP.rev &&
    libP.rev !== dismissedRev;
  const banners = (
    <>
      <DraftBanner id={id} closed={!!closed} margin={BANNER_MARGIN} />
      <EditorBanners
        live={live.has(id)}
        own={
          closed ? (
            <ClosedBar p={p} why={closed} unsaved={ed.dirty} margin={BANNER_MARGIN} />
          ) : !deckLocked && ed.notYours && ed.dirty && !ed.saving ? (
            <NotYoursBar p={p} margin={BANNER_MARGIN} />
          ) : undefined
        }
        toLive={profile === 'full' && !app.decks}
        theirs={changedElsewhere ? libP.rev : undefined}
        dirty={ed.dirty}
        onKeepEditing={() => setDismissedRev(libP?.rev ?? 0)}
      />
    </>
  );
  const z = (zz: ZOrder) => obj && reorderSelection(zz);
  // 'Ungroup' applies while a selected object belongs to a group (a PowerPoint group, a shape with its text).
  const grouped = !!slide && hasGroup(slide.objects.filter((o) => ed.objectIds.includes(o.id)));
  // 0.18 ES2 (`GROUP_CMD_ON`): 'Group' applies to two units or more that are not one group already.
  const canGroup = !!slide && !readOnly && groupCommandFor(slide.objects, ed.objectIds) === 'group';
  const add = (o: SlideObject) => {
    if (!slide || readOnly) return;
    addToSlide(slide.id, o);
  };
  // Track I (design-editor-tools §2.5): every insert of the registry's entries.
  const insertWhy = scriptStudio
    ? OPEN_CANVAS
    : insertBlocked({ readOnly, slide, why: closed && closedToast(closed) });
  const insertWhyNow = () =>
    studioRef.current
      ? OPEN_CANVAS
      : insertBlocked({
          readOnly: readOnlyNow.current || useEditor.getState().liveLocked,
          slide: currentSlide(),
          why: closed && closedToast(closed),
        });
  const insertObjects = (objs: SlideObject[], opts?: { edit?: boolean }) => {
    const sl = currentSlide();
    const first = objs[0];
    if (!sl || !first || insertWhyNow()) return;
    setStageLens('canvas');
    const at = visibleInsertAt();
    const placed0 = placeAtCentre(first, at, sl.objects);
    const dx = placed0.box.x - first.box.x;
    const dy = placed0.box.y - first.box.y;
    const placed = objs.map((o, i) =>
      i === 0 ? placed0 : { ...o, box: { ...o.box, x: o.box.x + dx, y: o.box.y + dy } },
    );
    const done = insertOnSlide(sl.id, placed);
    if (!done) return;
    if (done.stageChanged) setStageNote(Date.now());
    const last = placed[placed.length - 1]!;
    // Track K: a new chart opens its data grid at once (§3.6).
    if (tools.charts && last.type === 'shape' && last.chart) openChartGrid(last.id);
    if (coarse) {
      // ed1: with the options panel the section sits in a group, opened first (a folded group renders nothing).
      const panel = !!tools.options?.panel;
      const group = insertFocusGroup(last, panel);
      if (group) openPanelSection(last.id, group);
      focusSectionSoon(insertFocusSection(last, panel));
    } else if (last.type === 'text' && (placed.length === 1 || opts?.edit))
      startInlineEditing(last.id, { start: 0, end: last.text.length });
  };
  const openCountdown = () => {
    if (!slide) return;
    selectObject(undefined);
    pickCountdown(slide.id);
    setTab('object');
    setDrawerOpen(true);
  };
  const insertCountdown = (m: Media) => {
    setInsertPanel(undefined);
    if (!slide || insertWhyNow()) return;
    inSlides.current = false;
    putCountdownOn(slide.id, m.id);
    openCountdown();
  };
  const insertAction = (kind: InsertKindId) => {
    if (insertWhyNow()) return;
    if (kind === 'text') insertObjects([newText(theme, 'Your words')]);
    else if (kind === 'image' || kind === 'video') {
      setStageLens('canvas');
      if (kind === 'image') setImagePick(true);
      else setVideoPick(true);
    } else {
      islandAnchor.current = document.querySelector<HTMLElement>('.ed-insert-island');
      setInsertPanel({ initial: kind });
    }
  };
  // ed1 EO-8 (TEXT_EFFECTS_MENU_ON): "WordArt" found Text: a text box with the default look (as WordArt inserted),
  // its Effects menu opened on the bar.
  const insertTextEffects = () => {
    if (insertWhyNow()) return;
    const bg = slide
      ? insertBackground(p, slide)
      : ({ kind: 'solid', color: { r: 0, g: 0, b: 0, a: 1 } } as const);
    const t = newWordArt(theme, DEFAULT_LOOK, { cx: 960, cy: 540 }, bg, deckColorCounts(p));
    insertObjects([t]);
    // The bar's Effects menu when the floating bar shows; else the Object panel's Look group (one place each time).
    afterTextEffectsInsert(t.id, !coarse && !(drawerOpen && tab === 'object'), () => {
      setTab('object');
      setDrawerOpen(true);
    });
  };
  insertRef.current = { act: insertAction, why: insertWhyNow, textEffects: insertTextEffects };
  const bgId = slide?.backgroundMediaId ?? p.backgroundMediaId;
  const countdown = slide?.backgroundMediaId ? media(slide.backgroundMediaId)?.countdown : undefined;
  const editText = (objectId?: string) => {
    if (readOnly) return;
    const targetId = objectId ?? ed.objectId;
    if (targetId && targetId !== ed.objectId) selectObject(targetId);
    setTab('object');
    setDrawerOpen(true);
    focusTextEditor();
  };
  const openDrawerTab = (target: EditorUiState['tab']) => {
    if (drawerOpen && tab === target) {
      setDrawerOpen(false);
    } else {
      setTab(target);
      setDrawerOpen(true);
    }
  };
  /** What the import could not bring across on this slide (the Slide panel's PowerPoint card has the detail). */
  const pptxMissing = ((slide?.pptx as { missing?: string[] } | undefined)?.missing ?? []).filter(Boolean);
  const shownLooks = previewLooks(allLooks);
  const activeLensLook = stageLens === 'canvas' ? undefined : shownLooks.find((l) => l.id === stageLens);
  const duplicate = () => {
    if (obj && slide) duplicateSelection();
  };
  const remove = () => {
    if (obj && slide) deleteSelection();
  };
  const looksShown = looksOpen ?? touchLandscape;
  hiddenRef.current = scriptStudio || (!!activeLensLook && !!obj);
  const find = finding && (
    <FindReplaceDialog
      readOnly={readOnly}
      query={findQuery}
      onQuery={setFindQuery}
      view={reflow ? 'script' : deckNotesStudio ? 'notes' : 'canvas'}
      onClose={() => setFinding(false)}
    />
  );
  const modeSwitch = (
    <>
      <ModeSwitch
        song={song}
        script={scriptStudio}
        onPick={(script) =>
          song ? setSongMode(script ? 'reflow' : 'canvas') : setDeckMode(script ? 'notes' : 'canvas')
        }
      />
      {song && !reflow && (
        <button
          type="button"
          className="ghost small"
          onClick={() => setChords(true)}
          data-song-chart-open
          title="Chords, PDFs, recordings and keys"
        >
          <Icon name="notes" size={13} />
          Chords
        </button>
      )}
      {chords && song && (
        <SongBandDialog
          p={p}
          readOnly={readOnly}
          change={(fn, tag) => change(fn, tag)}
          first={hasSongChart(p) || readOnly ? 'read' : 'edit'}
          onClose={() => setChords(false)}
          steps={arrangedSections(p).map((section, i) => ({ key: `${section.id}-${i}`, section }))}
        />
      )}
    </>
  );
  const showProps = coarse || drawerOpen;
  const chosenCountdown = countdown && !obj && countdownSlide === slide?.id ? countdownSlide : undefined;
  /** A panel's tab, the same on the top bar and in the panel: pressed while open, off with nothing to show. */
  const panelTabs = PANEL_TABS.map((t) => {
    const on = showProps && tab === t.id;
    if (t.id === 'object' && chosenCountdown && !obj)
      return { ...t, label: 'Countdown', title: 'The countdown that fills this slide', on, off: false };
    const off = !on && (t.id === 'object' ? !obj : t.id === 'slide' || t.id === 'motion' ? !slide : false);
    return { ...t, on, off };
  });
  // Touch: the keyboard-only actions as buttons, floating by the selected object (SlideCanvas places them).
  const objectTools =
    coarse && obj && !readOnly ? (
      <>
        <span className="ed-nudge">
          {NUDGES.map(([label, dx, dy, turn]) => (
            <button key={label} type="button" aria-label={label} onClick={() => nudge(dx * step, dy * step)}>
              <Icon name="arrowUp" style={{ transform: `rotate(${turn}deg)` }} />
            </button>
          ))}
          <select
            aria-label="Nudge step"
            value={step}
            onChange={(e) => setStep(Number(e.target.value) as (typeof STEPS)[number])}
          >
            {STEPS.map((n) => (
              <option key={n} value={n}>
                {n} px
              </option>
            ))}
          </select>
        </span>
        {obj.type === 'text' && (
          <button type="button" onClick={() => editText()}>
            Edit text
          </button>
        )}
        <button type="button" onClick={() => selectObject(undefined)}>
          Deselect
        </button>
      </>
    ) : undefined;

  const effectiveNotesDockOpen = notesDockOpen ?? ((app.decks || deckHasNotes) && !coarse && tallViewport);
  notesDockShownRef.current = effectiveNotesDockOpen;
  /** Decks on a computer: the layout people know from Google Slides (DecksHeader). */
  const plainDecks = app.decks && !coarse;
  const showGrid = plainDecks && grid && !layout;

  const page = (
    <div
      className={`editor ${plainDecks ? 'gs ' : ''}${showGrid ? 'grid-mode ' : ''}${focusMode ? 'focus-mode' : ''} ${!coarse ? (drawerOpen ? 'drawer-open' : 'canvas-first') : ''}`}
      ref={root}
    >
      {tools.insert && (
        <InsertPopover
          anchor={coarse ? addBtn : islandAnchor}
          open={!!insertPanel && !readOnly && !!slide}
          onClose={() => setInsertPanel(undefined)}
          label="Insert"
          width={insertPanel?.initial === 'countdown' ? 560 : 432}
        >
          <InsertPanel
            key={insertPanel?.initial ?? ''}
            tools={tools}
            theme={theme}
            initial={insertPanel?.initial}
            skip={layout ? NOT_ON_LAYOUTS : undefined}
            onCountdown={insertCountdown}
            onAction={(k) => {
              setInsertPanel(undefined);
              insertAction(k);
            }}
            colours={
              (tools.shapes || tools.charts) && insertPanel && slide
                ? insertColours(deckColorCounts(p), insertBackground(p, slide))
                : undefined
            }
            onInsert={(objs, _kind, opts) => {
              setInsertPanel(undefined);
              insertObjects(objs, opts);
            }}
          />
        </InsertPopover>
      )}
      {tools.charts && (
        <ChartDataHost
          slideId={slide?.id}
          objects={slide?.objects ?? []}
          readOnly={readOnly}
          docked={tools.chartDock}
        />
      )}
      {tools.insert && stageNote > 0 && !app.decks && (
        <div className="ed-stage-note" role="status">
          The Stage screen and lower-third looks will now show this text.
        </div>
      )}
      {coarse ? (
        <div className="toolbar ed-toolbar-touch">
          <a className="btn small ghost" href="#/library" onClick={onBackToLibraryClick}>
            <Icon name="chevronLeft" size={13} /> {app.decks ? 'Decks' : 'Library'}
          </a>
          {app.decks ? (
            <input
              aria-label="Deck title"
              className="ed-title"
              value={p.title}
              disabled={deckLocked}
              onChange={(e) => change((q) => ({ ...q, title: e.target.value }), 'pres:title')}
            />
          ) : (
            <b className="ellipsis ed-title">{p.title}</b>
          )}
          {app.decks && <PeopleHere />}
          {(!app.decks || scriptStudio) && modeSwitch}
          <button
            type="button"
            className={!app.decks && (ed.dirty || ed.saving) ? 'primary' : 'ed-saved-pill'}
            aria-label={saveWord}
            disabled={deckLocked || !ed.dirty || ed.saving}
            onClick={() => void save()}
            title={fmtShortcut('S')}
          >
            {saveWord}
          </button>
          <button
            type="button"
            aria-label="Undo"
            disabled={readOnly || !ed.canUndo}
            onClick={() => undo()}
            title={`Undo (${fmtShortcut('Z')})`}
          >
            <Icon name="undo" size={16} />
          </button>
          <button
            type="button"
            aria-label="Redo"
            disabled={readOnly || !ed.canRedo}
            onClick={() => redo()}
            title={`Redo (${fmtShortcut('Y')})`}
          >
            <Icon name="redo" size={16} />
          </button>
          {tools.insert ? (
            <>
              <button
                ref={addBtn}
                type="button"
                aria-haspopup="dialog"
                aria-expanded={!!insertPanel}
                className={insertPanel ? 'on' : ''}
                disabled={!!insertWhy}
                title={insertWhy}
                onClick={() => setInsertPanel((v) => (v ? undefined : {}))}
              >
                Add
                <Icon name="chevronDown" size={12} />
              </button>
              <InsertReason why={insertWhy} />
            </>
          ) : (
            <Menu
              label="Add"
              disabled={!!insertWhy}
              title={insertWhy}
              items={[
                { label: 'Text', onSelect: () => add(newText(theme)) },
                { label: 'Image…', name: 'Image', onSelect: () => setImagePick(true) },
                { label: 'Video…', name: 'Video', onSelect: () => setVideoPick(true) },
                { label: 'Rectangle', onSelect: () => add(newShape('rect')) },
                { label: 'Oval', onSelect: () => add(newShape('ellipse')) },
                { label: 'Line', onSelect: () => add(newShape('line')) },
              ]}
            />
          )}
          <Menu
            label="Edit"
            disabled={readOnly || !slide || scriptStudio}
            title={scriptStudio ? OPEN_CANVAS : undefined}
            items={[
              ...(obj
                ? [
                    { label: 'Cut', onSelect: () => void cutSelection() },
                    { label: 'Copy', onSelect: () => void copySelection() },
                  ]
                : []),
              { label: 'Paste', onSelect: () => void pasteFromUi(false) },
              ...(obj
                ? [
                    { label: 'Bring to front', onSelect: () => z('front') },
                    { label: 'Bring forward', onSelect: () => z('forward') },
                    { label: 'Send backward', onSelect: () => z('backward') },
                    { label: 'Send to back', onSelect: () => z('back') },
                    { label: 'Duplicate', onSelect: duplicate },
                    { label: 'Delete', danger: true, onSelect: remove },
                    ...(tools.groupCmd && canGroup ? [{ label: 'Group', onSelect: groupSelection }] : []),
                    ...(grouped ? [{ label: 'Ungroup', onSelect: ungroupSelection }] : []),
                  ]
                : []),
            ]}
          />
          <span className="spacer" />
          {app.decks ? (
            <>
              <CommentsButton deckId={p.id} open={comments} onClick={() => setComments((v) => !v)} />
              <Menu
                label="More"
                align="right"
                items={(() => {
                  const pres = app.presentItems?.(p.id, slide?.id) ?? [];
                  if (pres[0]) pres[0] = { ...pres[0], heading: 'Present' };
                  const deck = [
                    ...(app.keep?.(p.id) ?? []),
                    { label: 'Share a link…', onSelect: () => app.share?.(p.id) },
                    ...(app.downloads?.(p.id) ?? []),
                    { label: 'Find and replace…', onSelect: () => setFinding((v) => !v) },
                    ...(closed ? [] : [{ label: 'Version history', onSelect: () => setRevisions(true) }]),
                  ];
                  if (deck[0]) deck[0] = { ...deck[0], heading: 'Deck' };
                  return [...pres, ...deck];
                })()}
              />
            </>
          ) : (
            <>
              <button
                type="button"
                onClick={() => setFinding((v) => !v)}
                title={`Find and replace (${fmtShortcut('F')})`}
              >
                Find…
              </button>
              <button
                type="button"
                aria-label={`Version ${ed.base?.rev ?? p.rev}, version history`}
                title="Version history"
                disabled={!!closed}
                onClick={() => setRevisions(true)}
              >
                Version {ed.base?.rev ?? p.rev}
              </button>
            </>
          )}
          {app.present && (
            <button type="button" className="primary" onClick={() => app.present?.(p.id, slide?.id)}>
              Present
            </button>
          )}
        </div>
      ) : app.decks ? (
        <DecksHeader
          p={p}
          slide={slide}
          obj={obj}
          deckLocked={deckLocked}
          closed={closed}
          readOnly={readOnly}
          saveWord={saveWord}
          canSave={!deckLocked && ed.dirty && !ed.saving}
          onSave={() => void save()}
          onBack={onBackToLibraryClick}
          canUndo={ed.canUndo}
          canRedo={ed.canRedo}
          zoom={zoom}
          onZoom={setZoom}
          comments={comments}
          onComments={() => setComments((v) => !v)}
          onHistory={() => setRevisions(true)}
          onFind={() => setFinding((v) => !v)}
          onPaste={(plainOnly) => void pasteFromUi(plainOnly)}
          onTool={setDeckTool}
          layouts={!!layout}
          grid={showGrid}
          onGrid={() => {
            stopInlineEditing();
            selectObject(undefined);
            setGrid((v) => !v);
          }}
          onBackground={() => setBgPick(true)}
          inserts={insertEntries(tools).filter((k) => !layout || !NOT_ON_LAYOUTS.includes(k.id))}
          onDeleteCountdown={
            chosenCountdown
              ? () => {
                  removeCountdownFrom(chosenCountdown);
                  pickCountdown(undefined);
                }
              : undefined
          }
          insertBlocked={insertWhy}
          onInsert={insertAction}
          island={
            <InsertIsland
              tools={tools}
              theme={theme}
              icons
              only={DECKS_ISLAND}
              blocked={insertWhy}
              onAction={insertAction}
              colours={() =>
                (tools.shapes || tools.charts) && slide
                  ? insertColours(deckColorCounts(p), insertBackground(p, slide))
                  : undefined
              }
              onInsert={(objs, _kind, opts) => insertObjects(objs, opts)}
            />
          }
          drawer={drawerOpen ? tab : undefined}
          onDrawer={openDrawerTab}
          notesOpen={effectiveNotesDockOpen}
          onNotes={() => setNotesDockOpen(!effectiveNotesDockOpen)}
          allNotes={deckNotesStudio}
          onAllNotes={() => setDeckMode(deckNotesStudio ? 'canvas' : 'notes')}
          onFullScreen={() => void toggleFullScreen()}
        />
      ) : (
        <div className="toolbar ed-toolbar-calm">
          {/* Left: the way back, the title, Save with the version, the views, Undo and Redo. */}
          <a className="btn small ghost" href="#/library" onClick={onBackToLibraryClick}>
            <Icon name="chevronLeft" size={13} /> Library
          </a>
          <input
            aria-label="Presentation title"
            className="ed-inline-title"
            value={p.title}
            disabled={deckLocked}
            onChange={(e) => change((q) => ({ ...q, title: e.target.value }), 'pres:title')}
          />
          <div className="ed-save-rev-group">
            <button
              type="button"
              className={ed.dirty || ed.saving ? 'primary small' : 'ed-saved-pill small'}
              aria-label={saveWord}
              disabled={deckLocked || !ed.dirty || ed.saving}
              onClick={() => void save()}
              title={`Save presentation (${fmtShortcut('S')})`}
            >
              {saveWord}
            </button>
            <button
              type="button"
              className="small ghost ed-rev-btn"
              aria-label={`Version ${ed.base?.rev ?? p.rev}, version history`}
              title="Version history"
              disabled={!!closed}
              onClick={() => setRevisions(true)}
            >
              {`Version ${ed.base?.rev ?? p.rev}`}
            </button>
          </div>

          {modeSwitch}

          <button
            type="button"
            className="small ghost"
            disabled={readOnly || !ed.canUndo}
            onClick={() => undo()}
            title={`Undo (${fmtShortcut('Z')})`}
            aria-label="Undo"
          >
            <Icon name="undo" size={14} />
          </button>
          <button
            type="button"
            className="small ghost"
            disabled={readOnly || !ed.canRedo}
            onClick={() => redo()}
            title={`Redo (${fmtShortcut('Y')})`}
            aria-label="Redo"
          >
            <Icon name="redo" size={14} />
          </button>

          <span className="spacer" />

          {/* Centre: what can be put on the slide. */}
          {!scriptStudio && tools.insert && (
            <InsertIsland
              tools={tools}
              theme={theme}
              blocked={insertWhy}
              backgroundDisabled={readOnly || !slide}
              onAction={insertAction}
              colours={() =>
                (tools.shapes || tools.charts) && slide
                  ? insertColours(deckColorCounts(p), insertBackground(p, slide))
                  : undefined
              }
              onInsert={(objs, _kind, opts) => insertObjects(objs, opts)}
              onBackground={() => setBgPick(true)}
            />
          )}
          {!scriptStudio && !tools.insert && (
            <div className="ed-insert-island" role="group" aria-label="Insert onto slide">
              <button
                type="button"
                className="small ghost"
                disabled={readOnly || !slide}
                onClick={() => {
                  setStageLens('canvas');
                  add(newText(theme));
                }}
                title="Add text box"
              >
                + Text
              </button>
              <button
                type="button"
                className="small ghost"
                disabled={readOnly || !slide}
                onClick={() => {
                  setStageLens('canvas');
                  setImagePick(true);
                }}
              >
                + Image
              </button>
              <button
                type="button"
                className="small ghost"
                disabled={readOnly || !slide}
                onClick={() => {
                  setStageLens('canvas');
                  setVideoPick(true);
                }}
                title="Add a video that plays in the slide"
              >
                + Video
              </button>
              <Menu
                label="Shapes"
                disabled={readOnly || !slide}
                items={[
                  {
                    label: 'Rectangle',
                    onSelect: () => {
                      setStageLens('canvas');
                      add(newShape('rect'));
                    },
                  },
                  {
                    label: 'Oval',
                    onSelect: () => {
                      setStageLens('canvas');
                      add(newShape('ellipse'));
                    },
                  },
                  {
                    label: 'Line',
                    onSelect: () => {
                      setStageLens('canvas');
                      add(newShape('line'));
                    },
                  },
                ]}
              />
              <TableInsertPicker
                theme={theme}
                disabled={readOnly || !slide}
                onInsert={(t) => {
                  setStageLens('canvas');
                  add(t);
                }}
              />
              <button
                type="button"
                className="small ghost"
                disabled={readOnly || !slide}
                onClick={() => setBgPick(true)}
                title="Choose slide background media"
              >
                Background
              </button>
            </div>
          )}

          <span className="spacer" />

          {/* Right: the canvas's zoom and panel tabs (folded into one Panels menu on a narrow window), then Find and
              Full screen, which every view has, at the same place. One unit: when the bar does not fit it wraps to a
              second row, kept at the right. */}
          <div className="ed-zone-right">
            {/* The same three tabs, in the panel's order, whether it is open or closed: the open panel's tab is
                pressed (pressing it again closes the panel) and nothing on the bar moves. */}
            {!scriptStudio && (
              <>
                <select
                  aria-label="Canvas zoom"
                  className="ed-zoom-select"
                  value={String(zoom)}
                  disabled={!!activeLensLook}
                  onChange={(e) => {
                    const v = e.target.value;
                    setZoom(v === 'fit' ? 'fit' : (Number(v) as 0.5 | 0.75 | 1));
                  }}
                  title={activeLensLook ? 'Go back to editing to zoom the canvas' : 'Canvas zoom'}
                >
                  <option value="fit">Fit</option>
                  <option value="0.5">50%</option>
                  <option value="0.75">75%</option>
                  <option value="1">100%</option>
                </select>
                <div className="ed-drawer-triggers ed-panels-wide" role="group" aria-label="Panels">
                  {panelTabs.map((t) => (
                    <button
                      key={t.id}
                      type="button"
                      className={`small ${t.on ? 'on' : 'ghost'}`}
                      aria-pressed={t.on}
                      disabled={t.off}
                      onClick={() => openDrawerTab(t.id)}
                      title={t.on ? `Close the ${t.label} panel` : t.off ? t.offTitle : t.title}
                    >
                      {t.label}
                    </button>
                  ))}
                </div>
                {/* Below ~1,250 px the three tabs are one menu (styles.css), so the bar keeps one calm row on a
                    1024 px booth PC (e2e/editor-fit.spec.ts); the panel then shows the tabs itself. */}
                <div className="ed-drawer-triggers ed-panels-menu">
                  <Menu
                    label="Panels"
                    align="right"
                    items={[
                      ...panelTabs.map((t) => ({
                        label: t.label,
                        disabled: t.off,
                        onSelect: () => {
                          setTab(t.id);
                          setDrawerOpen(true);
                        },
                      })),
                      ...(drawerOpen ? [{ label: 'Close panel', onSelect: () => setDrawerOpen(false) }] : []),
                    ]}
                  />
                </div>
              </>
            )}
            <button
              type="button"
              className={`small ghost ${finding ? 'on' : ''}`}
              onClick={() => setFinding((v) => !v)}
              title={`Find and replace (${fmtShortcut('F')})`}
            >
              Find…
            </button>
            <button
              type="button"
              className={`small ghost ${focusMode ? 'on' : ''}`}
              onClick={() => void toggleFullScreen()}
              title={focusMode ? 'Exit full screen' : 'Full screen'}
              aria-label={focusMode ? 'Exit full screen' : 'Full screen'}
            >
              <Icon name={focusMode ? 'minimize' : 'maximize'} size={14} />
            </button>
          </div>
        </div>
      )}
      {reflow ? (
        <ErrorBoundary
          name="editor Lyric Script"
          resetKey={p}
          fallback={(retry) => <PaneError what="Lyric script" retry={retry} undo={() => undo()} />}
        >
          <SongReflowEditor
            presentation={p}
            readOnly={readOnly}
            selectedSlideId={slide?.id}
            onSwitchToCanvas={() => setSongMode('canvas')}
            banners={banners}
          />
        </ErrorBoundary>
      ) : deckNotesStudio ? (
        <ErrorBoundary
          name="editor Speaker Notes"
          resetKey={p}
          fallback={(retry) => <PaneError what="Speaker notes" retry={retry} undo={() => undo()} />}
        >
          <Suspense fallback={<div className="center muted">Opening the speaker notes…</div>}>
            <DeckNotesEditor
              presentation={p}
              readOnly={readOnly}
              selectedSlideId={slide?.id}
              onSwitchToCanvas={() => setDeckMode('canvas')}
              banners={banners}
            />
          </Suspense>
        </ErrorBoundary>
      ) : (
        <>
          {layout ? (
            <LayoutsPanel
              p={p}
              open={layout}
              readOnly={deckLocked}
              onDone={() => selectSlide(beforeLayouts.current ?? firstSlide)}
            />
          ) : (
            <SlidesPanel
              p={p}
              readOnly={deckLocked}
              onOpenDeckNotes={!song && !app.decks ? () => setDeckMode('notes') : undefined}
              onOpenSongInfo={() => {
                setTab('presentation');
                setDrawerOpen(true);
              }}
              onDeckTool={app.decks && coarse ? setDeckTool : undefined}
              onAllNotes={app.decks ? () => setDeckMode('notes') : undefined}
              plain={app.decks}
              grid={showGrid}
              onOpen={app.decks ? () => setGrid(false) : undefined}
            />
          )}
          <div className={`stagewrap${ed.songEdit && !ed.songEdit.alone ? ' song-repeats' : ''}`}>
            {/* Docked in the stage pane: it never covers the slide list or the open panel's tabs. */}
            {find}
            <LockBar slideId={slide?.id} />
            {app.decks && slide?.song && <DeckSongBar p={p} slide={slide} readOnly={readOnly} />}
            {banners}
            {/* Only when there is something to say or do: a page that came in as a picture (nothing on it
                can be selected until it is made editable), or PowerPoint content that did not come across.
                An ordinary imported slide has no strip; its PowerPoint card is in the Slide panel, which a touch
                device always shows. Opening a panel or a screen's preview leaves the strip where it is. */}
            {slide && (slide.imported || pptxMissing.length > 0) && !coarse && (
              <div className="ed-pptx-stage-pill" data-pptx-stage-pill>
                <span className="small muted">
                  {slide.imported
                    ? `Imported as an image (page ${slide.imported.page})`
                    : `Not imported from PowerPoint: ${pptxMissing.join(', ')}`}
                </span>
                {slide.imported?.textBoxes?.length && !readOnly ? (
                  <button
                    type="button"
                    className="small primary"
                    onClick={() => void makeSlideEditable(slide, p, ed.dirty)}
                  >
                    Make editable
                  </button>
                ) : null}
                <button
                  type="button"
                  className="small"
                  onClick={() => {
                    setTab('slide');
                    setDrawerOpen(true);
                  }}
                >
                  {slide.pptx ? 'PowerPoint options' : 'Open the Slide panel'}
                </button>
              </div>
            )}
            {slide ? (
              <ErrorBoundary
                name="editor stage"
                resetKey={slide}
                fallback={(retry) => <PaneError what="This slide" retry={retry} undo={() => undo()} />}
              >
                {activeLensLook ? (
                  <SingleLookStagePreview look={activeLensLook} presentation={p} slideId={slide.id} />
                ) : (
                  <SlideCanvas
                    slide={canvasSlide ?? slide}
                    number={slideNumber(p, slide.id)}
                    backgroundMediaId={bgId}
                    media={media}
                    readOnly={readOnly || !!draftSlide}
                    zoom={zoom}
                    avoidTopRight={finding ? { w: 344, h: 430 } : undefined}
                    onEditText={editText}
                    {...(app.decks
                      ? {
                          verses: layout ? undefined : p,
                          dressing: dressed,
                          deckGuides: p.meta.guides,
                          onGuides: deckLocked
                            ? undefined
                            : (guides) => change((q) => ({ ...q, meta: { ...q.meta, guides } })),
                          onPickPicture: layout ? undefined : setReplacePicId,
                          onDropFiles: (files, at) => void dropFiles(files, at),
                          spelling: !layout,
                        }
                      : {})}
                    objectTools={objectTools}
                    onEmpty={countdown && !layout ? openCountdown : undefined}
                    emptyChosen={!!chosenCountdown}
                    over={
                      playing === slide.id
                        ? (size) => <SlidePlay p={p} slide={slide} media={media} {...size} />
                        : undefined
                    }
                    hasExternalTextEditor={showProps && tab === 'object'}
                    floatingBar={
                      !coarse && !app.decks && obj && !(drawerOpen && tab === 'object') ? (
                        // Its own boundary: an object the bar cannot read costs the bar, never the canvas.
                        <ErrorBoundary name="editor floating bar" resetKey={obj} fallback={() => null}>
                          <FloatingContextBar
                            readOnly={readOnly}
                            onToggleDrawer={() => openDrawerTab('object')}
                          />
                        </ErrorBoundary>
                      ) : undefined
                    }
                    slideRect={p.source?.native?.slideRect}
                    onCanvasContextMenu={(e) => {
                      const st = useEditor.getState();
                      openContextMenu(
                        e,
                        buildCanvasContextMenu({
                          shapes: tools.shapes,
                          tools018: tools,
                          p,
                          slide,
                          theme,
                          readOnly,
                          objectIds: st.objectIds,
                          primaryId: st.objectId,
                          cell: st.cell,
                          cellRange: st.cellRange,
                          mediaLookup: media,
                          onPaste: (plainOnly) => void pasteFromUi(plainOnly),
                          onEditText: (objectId) => editText(objectId),
                          onOpenInspector: (t) => {
                            setTab(t);
                            setDrawerOpen(true);
                          },
                          onOpenBackgroundPicker: () => setBgPick(true),
                          onOpenImagePicker: () => setImagePick(true),
                          onOpenVideoPicker: () => setVideoPick(true),
                          onReplacePicture: (objectId) => setReplacePicId(objectId),
                          onReplaceVideo: (objectId) => setReplaceVidId(objectId),
                          onAddObject: add,
                          ...(tools.insert
                            ? {
                                insert: {
                                  entries: insertEntries(tools).filter(
                                    (k) => !layout || !NOT_ON_LAYOUTS.includes(k.id),
                                  ),
                                  act: (k) => insertRef.current?.act(k),
                                },
                              }
                            : {}),
                          layout: !!layout,
                        }),
                        { ariaLabel: 'Canvas actions' },
                      );
                    }}
                  />
                )}
              </ErrorBoundary>
            ) : (
              <div className="center muted">
                {p.sections.some((s) => s.slides.length) ? 'Choose a slide.' : 'Add a slide to start.'}
              </div>
            )}

            {passageRow && <PassageRow p={p} onClose={() => setDeckTool(undefined)} />}
            {app.decks && slide && !readOnly && !passageRow && !layout && <SplitBar p={p} slide={slide} />}

            {/* 0.18 ET5 (CHART_DOCK_ON): the chart's data docked above the speaker notes */}
            {tools.chartDock && (
              <ChartDataDockHost
                slideId={slide?.id}
                objects={slide?.objects ?? []}
                readOnly={readOnly}
                sheet={phoneSheet}
              />
            )}

            {/* The slide's speaker notes, docked under the canvas. */}
            {slide && !coarse && !layout && (
              <SpeakerNotesDock
                slide={slide}
                presentation={p}
                readOnly={readOnly}
                open={effectiveNotesDockOpen}
                onToggleOpen={(open) => setNotesDockOpen(open)}
              />
            )}

            {/* What the pane above shows (the canvas, or the slide on one screen), and every screen in a tray. */}
            {slide && !app.decks && (
              <div className="ed-lens-dock">
                <div className="ed-lens-pills" role="tablist" aria-label="Stage view lens">
                  <button
                    type="button"
                    role="tab"
                    aria-selected={stageLens === 'canvas'}
                    className={`ed-lens-pill${stageLens === 'canvas' ? ' on' : ''}`}
                    onClick={() => setStageLens('canvas')}
                  >
                    Editing
                  </button>
                  {shownLooks.map((look) => (
                    <button
                      key={look.id}
                      type="button"
                      role="tab"
                      aria-selected={stageLens === look.id}
                      className={`ed-lens-pill${stageLens === look.id ? ' on' : ''}`}
                      onClick={() => setStageLens(stageLens === look.id ? 'canvas' : look.id)}
                    >
                      {look.name}
                    </button>
                  ))}
                </div>
                <button
                  type="button"
                  className={`small ghost ed-all-looks-btn${looksShown ? ' on' : ''}`}
                  aria-expanded={looksShown}
                  onClick={() => {
                    const next = !looksShown;
                    setLooksOpen(next);
                    try {
                      localStorage.setItem(LOOKS_OPEN_KEY, next ? '1' : '0');
                    } catch {
                      /* private mode */
                    }
                  }}
                >
                  All {shownLooks.length} screens
                  <Icon name={looksShown ? 'chevronDown' : 'chevronRight'} size={12} />
                </button>
              </div>
            )}

            {looksShown && !app.decks && (
              <div className="ed-looks" data-looks-tray>
                <ErrorBoundary
                  name="editor screen previews"
                  resetKey={slide}
                  fallback={(retry) => <PaneError what="The screen previews" retry={retry} />}
                >
                  <LookPreviews
                    presentation={p}
                    slideId={slide?.id}
                    compact
                    onSelectLook={(lookId) => setStageLens(stageLens === lookId ? 'canvas' : lookId)}
                  />
                </ErrorBoundary>
              </div>
            )}
          </div>
          {showProps && (
            <aside className={coarse ? 'props' : 'props ed-slideover-drawer'} aria-label="Side panel">
              <div className="row ed-drawer-hdr">
                {/* With the top bar's tabs showing (a wide window) it names its panel; else its own tabs. */}
                {!coarse && (
                  <strong className="ed-drawer-title grow">
                    {panelTabs.find((t) => t.id === tab)?.label}
                  </strong>
                )}
                <div className="ed-seg-bar ed-drawer-tabs" style={{ flex: 1 }}>
                  {panelTabs.map((t) => (
                    <button
                      key={t.id}
                      type="button"
                      className={`small ${t.on ? 'on' : ''}`}
                      aria-pressed={t.on}
                      disabled={t.off}
                      title={t.off ? t.offTitle : t.title}
                      onClick={() => setTab(t.id)}
                    >
                      {t.label}
                    </button>
                  ))}
                </div>
                {!coarse && (
                  <button
                    type="button"
                    className="small ghost icon-btn"
                    aria-label="Close panel"
                    title="Close panel"
                    onClick={() => setDrawerOpen(false)}
                  >
                    <Icon name="close" size={13} />
                  </button>
                )}
              </div>
              <ErrorBoundary
                key={`${tab}:${ed.objectId ?? ''}`}
                name={`editor ${tab} panel`}
                resetKey={slide}
                fallback={(retry) => <PaneError what="This panel" retry={retry} undo={() => undo()} />}
              >
                {tab === 'object' && obj && <ObjectPanel o={obj} readOnly={readOnly} />}
                {tab === 'object' && !obj && slide && countdown && chosenCountdown && (
                  <CountdownPanel slide={slide} spec={countdown} readOnly={readOnly} />
                )}
                {tab === 'object' && !obj && !chosenCountdown && (
                  <span className="muted">Select an object on the slide.</span>
                )}
                {tab === 'slide' && slide && (
                  <SlidePanel slide={slide} p={p} readOnly={readOnly} notes={coarse} />
                )}
                {tab === 'motion' && slide && (
                  <MotionPanel key={slide.id} slide={slide} p={p} readOnly={readOnly} />
                )}
                {tab === 'presentation' && <PresentationPanel p={p} readOnly={readOnly} title={coarse} />}
              </ErrorBoundary>
            </aside>
          )}
        </>
      )}
      {app.decks && deckTool === 'link' && <LinkDialog onClose={() => setDeckTool(undefined)} />}
      {app.decks && deckTool === 'alt' && <AltDialog onClose={() => setDeckTool(undefined)} />}
      {app.decks && deckTool === 'shortcuts' && <ShortcutsDialog onClose={() => setDeckTool(undefined)} />}
      {app.decks && deckTool === 'characters' && (
        <CharactersDialog
          onClose={() => setDeckTool(undefined)}
          onInsert={(c) =>
            insertCharacters(c, () => {
              insertObjects([newText(theme, c)], { edit: true });
              putCaret(c.length, c.length, false);
            })
          }
        />
      )}
      {app.decks && deckTool === 'look' && <ThemeDialog p={p} onClose={() => setDeckTool(undefined)} />}
      {app.decks && deckTool === 'find' && (
        <SlideFinder
          p={p}
          read={app.slidesFrom}
          dropped={finderDrop}
          onClose={() => {
            setFinderDrop(undefined);
            setDeckTool(undefined);
          }}
        />
      )}
      {dropping && (
        <div className="page-drop light" role="status">
          <b>
            {deckTool === 'find'
              ? 'Drop to choose from its slides'
              : 'Drop to add slides or an image to this deck'}
          </b>
        </div>
      )}
      {app.decks && deckTool === 'song' && <SongDialog p={p} onClose={() => setDeckTool(undefined)} />}
      {app.decks && comments && (
        <CommentsPanel p={p} slideId={slide?.id} onSlide={selectSlide} onClose={() => setComments(false)} />
      )}
      {app.decks && <NameDialog />}
      {/* The right to change the deck counts, not who holds the one slide that is open. */}
      {revisions && !closed && (
        <RevisionsDialog id={p.id} readOnly={deckLocked} onClose={() => setRevisions(false)} />
      )}
      {scriptStudio && find}
      {bgPick && slide && !readOnly && (
        <MediaPickerDialog
          title="Slide background"
          note={
            countdown && (
              <CountdownNote
                slideId={slide.id}
                onOpen={() => {
                  setBgPick(false);
                  openCountdown();
                }}
              />
            )
          }
          kinds={['image', 'video']}
          backgroundsFirst
          needsSize
          onClose={() => setBgPick(false)}
          onPick={(m) => {
            // The Slide panel's Replace… for this slide (one undo step): an imported slide's bottom
            // background shapes go, its background picture is re-cropped to the new one, a video becomes
            // the slide's motion background (writing backgroundMediaId alone left them drawn over it).
            replaceBackgroundWith(slide.id, m, 'slide');
            setBgPick(false);
          }}
        />
      )}
      {imagePick && !readOnly && (
        <MediaPickerDialog
          title="Insert image"
          kinds={['image']}
          onClose={() => setImagePick(false)}
          onPick={(m) => {
            setImagePick(false);
            // An SVG starts at the size it declares (its media size is its still's, `insertBox`).
            void svgDeclared(m).then((declared) => {
              if (readOnlyNow.current) return;
              if (slide && fillPictureFrame(slide.id, m)) return;
              add(newImage(m.id, insertBox(m, declared)));
            });
          }}
        />
      )}
      {videoPick && !readOnly && (
        <MediaPickerDialog
          title="Insert video"
          kinds={['video']}
          onClose={() => setVideoPick(false)}
          onPick={(m) => {
            setVideoPick(false);
            if (!slide || readOnly || !mayAdd(slide.id, newVideo(m))) return;
            let added: ReturnType<typeof addVideo> | undefined;
            change((q) => {
              added = addVideo(q, slide.id, m);
              return added.p;
            });
            if (!added?.id) return;
            selectObject(added.id);
            if (added.playing)
              toast(
                `This slide already plays “${media(added.playing.play.mediaId)?.name ?? 'a video'}”. A slide can play only one video, so the new one shows its poster image. Choose “Play this one instead” in its Video options to switch.`,
                'warn',
                10000,
              );
          }}
        />
      )}
      {replacePicId && !readOnly && (
        <MediaPickerDialog
          title={
            slide?.objects.some((o) => o.id === replacePicId && isPictureFrame(o))
              ? 'Add an image'
              : 'Replace image'
          }
          kinds={['image']}
          needsSize
          onClose={() => setReplacePicId(null)}
          onPick={(m) => {
            replacePictureWith(replacePicId, m);
            setReplacePicId(null);
          }}
        />
      )}
      {replaceVidId && slide && !readOnly && (
        <MediaPickerDialog
          title="Replace video"
          kinds={['video']}
          onClose={() => setReplaceVidId(null)}
          onPick={(m) => {
            change((q) => updateObject(q, slide.id, replaceVidId, (x) => replaceVideo(x, m)));
            setReplaceVidId(null);
          }}
        />
      )}
      {/* A 409 the three-way merge could not resolve (M4 item H): what overlaps, Reload theirs, Save mine. */}
      {ed.conflict && <ConflictDialog />}
    </div>
  );
  return (
    <EditorToolsContext.Provider value={tools}>
      <PaintTabsContext.Provider value={!!tools.options?.paintTabs}>
        <DeckSwatchesSource.Provider value={swatchSource}>{page}</DeckSwatchesSource.Provider>
      </PaintTabsContext.Provider>
    </EditorToolsContext.Provider>
  );
}
