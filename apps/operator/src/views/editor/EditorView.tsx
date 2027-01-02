import { isLocalTransport } from '@ordo/client';
import { goBackOr, previousAppHash } from '@ordo/client/historyLayers.ts';
import { zoomBy } from './zoom.ts';
import { startDraw, stopDraw } from './drawTool.ts';
import {
  arrangedSections,
  type Box,
  hasSongChart,
  isTemplate,
  type Media,
  dressing,
  EVERY_LAYOUT,
  SVG_HEAD_BYTES,
  slideNumber,
  type SlideObject,
} from '@ordo/domain';
import { shownBackground } from '@ordo/domain';
import { lazy, Suspense, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { type FindQuery, FindReplaceDialog, NO_QUERY } from './FindReplaceDialog.tsx';
import { openContextMenu } from '../../components/ContextMenu.tsx';
import { ErrorBoundary, PaneError } from '../../components/ErrorBoundary.tsx';
import { DeckSwatchesSource, deckColorCounts, type SwatchSource } from '../../components/deckSwatches.ts';
import { Icon } from '../../components/Icons.tsx';
import { installKeepVisible } from '../../components/keepVisible.ts';
import { useAppMode } from '../../components/appMode.ts';
import { DeckSongBar, SongDialog } from './DeckSongs.tsx';
import { PassageRow, SplitBar } from './Verses.tsx';
import { useVerses } from './verseTools.ts';
import { DecksHeader } from './DecksHeader.tsx';
import { insertSlides } from './fileSlides.ts';
import { sortFiles, useFileDrop } from '../../lib/fileDrop.ts';
import { ImportDialog } from './ImportDialog.tsx';
import { LockBar, NameDialog, SlideFinder } from './DeckTools.tsx';
import { useClosed, useDeckLocks, useDeckSaving, useStillThere } from './useDeckEditing.ts';
import { heldBy, useLocks } from '../../state/slideLocks.ts';
import { useHubSaid } from '../../state/hubSaid.ts';
import { useLive } from '../../state/live.ts';
import { useCoarsePointer, useMedia } from '../../components/pointer.ts';
import { useLiveIds, useMediaLookup } from '../../hooks.ts';
import { useProfile } from '../../lib/capabilities.ts';
import { useLibrary } from '../../state/library.ts';
import { roleNow, useSession } from '../../state/session.ts';
import { dismissToast, toast } from '../../state/toasts.ts';
import {
  addToSlide,
  insertOnSlide,
  deleteSelection,
  putCountdownOn,
  removeCountdownFrom,
  duplicateSelection,
  fillPictureFrame,
  reorderSelection,
} from './actions.ts';
import { groupCommandFor } from './actions/groups.ts';
import { previewLooks } from '../../lib/lookPreviews.ts';
import { uploadFiles } from '../library/mediaShared.tsx';
import { ConflictDialog } from './ConflictDialog.tsx';
import { buildCanvasContextMenu } from './editorContextMenu.ts';
import { SlidePlay, useSlidePlay } from './SlidePlay.tsx';
import { FloatingContextBar } from './FloatingContextBar.tsx';
import { LookPreviews, SingleLookStagePreview } from './LookPreviews.tsx';
import {
  adoptJobSaves,
  change,
  closedNow,
  type EditorUiState,
  enterPresentation,
  panelForSelection,
  parkActivePresentation,
  save,
  selectObject,
  selectSlide,
  currentSlide,
  slideInEdit,
  startInlineEditing,
  stopInlineEditing,
  undo,
  useEditor,
} from './editorStore.ts';
// `window.__ordo.editor`, read by the end-to-end specs (e2e/editorhelpers.ts).
import './inspect.ts';
import { getSlide, newImage, newText, themeOf, type ZOrder } from './ops.ts';
import { hasGroup } from './ops/index.ts';
import { pickCountdown, useCountdownPick } from './countdownPick.ts';
import { CommentsPanel } from './CommentsPanel.tsx';
import { SpeakerNotesDock } from './SpeakerNotesDock.tsx';
import { insertBox, svgDeclared } from './insertBox.ts';
import { RevisionsDialog } from './RevisionsDialog.tsx';
import { SlideCanvas } from './SlideCanvas.tsx';
import { useReadAhead } from './canvasPictures.ts';
import { makeSlideEditable } from './SlidePanel.tsx';
import { SlidesPanel } from './SlidesPanel.tsx';
import { AltDialog, CharactersDialog, LinkDialog, ShortcutsDialog } from './DeckDialogs.tsx';
import { ClosedBar, NotYoursBar } from './ClosedBar.tsx';
import { DraftBanner } from './DraftBanner.tsx';
import { closedToast } from './deckAccess.ts';
import { deckTheme } from './deckTheme.ts';
import { themeColors } from './ops/deckLook.ts';
import { ThemeDialog } from './ThemeDialog.tsx';
import type { DeckTool } from './DecksHeader.tsx';
import { editLayouts, LayoutsPanel } from './LayoutsPanel.tsx';
import { insertGround, layoutArtOf } from './ops/insertBackground.ts';
import { openLayout } from './ops/layouts.ts';
import { TemplateBar } from './TemplateBar.tsx';
import { useSlidePicks } from './slidePicks.ts';
import { insertCharacters, putCaret, stopPaint } from './textCommands.ts';
import { SongBandDialog } from '../band/SongBand.tsx';
import { SongReflowEditor } from './SongReflowEditor.tsx';
import { commandRegistry } from '../../commands/commandRegistry.ts';
import { EditorToolsContext, type EditorTools, toolsOf } from './editorTools.ts';
import type { EditorOptions } from './editorOptions.ts';
import { afterTextEffectsInsert } from './effectsMenuState.ts';
import { newWordArt } from './ops/insert.ts';
import { DEFAULT_LOOK } from './textLooks.ts';
import { PaintTabsContext } from '../../components/ColorPicker.tsx';
import { InsertIsland } from './InsertIsland.tsx';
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
import { ChartDataDockHost, ChartDataHost, openChartGrid } from './chartGrid.tsx';
import { placeAtCentre } from './insertPlace.ts';
import { colouredHere, insertColoursOn } from './shapeInsert.ts';
import { setLiveLocked, setPreviewOverride } from './lockedWrite.ts';
import { setEditorFontScope } from '../../services/fonts.ts';
import './groupSelectionAction.tsx';
import { openPanelSection } from './panelFolds.ts';
import { QrDialog } from './editorParts.tsx';
import { typeInShape, wordsIn } from './actions/shapeText.ts';
import { holdsWords, wordsOf } from './ops/shapeText.ts';
import { isQrPlace } from './ops/qrPlace.ts';
import { editQr, qrEditable, useQrEdit } from './qrEdit.ts';
import { BoothBar } from './page/BoothBar.tsx';
import { MediaPickers } from './page/MediaPickers.tsx';
import { ModeSwitch } from './page/ModeSwitch.tsx';
import { ScreensDock } from './page/ScreensDock.tsx';
import { SidePanel } from './page/SidePanel.tsx';
import { TouchBar } from './page/TouchBar.tsx';
import { BANNER_MARGIN, EditorBanners } from './page/banners.tsx';
import {
  NOT_ON_LAYOUTS,
  OPEN_CANVAS,
  PANEL_TABS,
  setDeckMode,
  setDrawerOpen,
  setNotesDockOpen,
  setSongMode,
  setStageLens,
  setTab,
  setZoom,
  storedLooksOpen,
} from './page/editorUi.ts';
import { focusSectionSoon, visibleInsertAt } from './page/insertFocus.ts';
import { type Route, routeHash } from '../../lib/route.ts';
import { leaveUnsaved } from './page/leaveUnsaved.ts';
import { nudge, useEditorKeys } from './page/useEditorKeys.ts';

const DeckNotesEditor = lazy(() => import('./DeckNotesEditor.tsx'));

/** Nudge steps (px in slide units) offered by the touch toolbar; the keyboard uses 1 and Shift 10. */
const STEPS = [1, 10, 50] as const;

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
const DECKS_ISLAND: readonly InsertKindId[] = ['text', 'shape', 'line', 'image'];

/** The touch bar's nudge buttons: the name, the way it moves, and the arrow's turn. */
const NUDGES = [
  ['Left', -1, 0, -90],
  ['Up', 0, -1, 0],
  ['Down', 0, 1, 180],
  ['Right', 1, 0, 90],
] as const;

/** The message about something a layout draws, one at a time. */
let artSaid: number | undefined;

/** The full slide editor (prd/03, design/15). */
export function EditorView({
  id,
  from,
  tools: injectedTools,
}: {
  id: string;
  /** The page it was opened from, when it is not the library's list: Back returns there. */
  from?: Route;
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
  // A plan deleted meanwhile is no place to go back to.
  const planGone = useLibrary((s) => from?.name === 'plans' && !s.data.plans.some((x) => x.id === from.id));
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
  const [soundPick, setSoundPick] = useState(false);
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
  presentRef.current =
    app.present && !(libP && isTemplate(libP))
      ? (fromHere) => app.present?.(id, fromHere ? useEditor.getState().slideId : undefined)
      : undefined;
  const reached = useLive((s) => s.hubConnected || !!s.hubAnswers);
  const said = useHubSaid();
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
    if (reached && loadError && !refused[id]) void enterPresentation(id, libP);
  }, [reached]);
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
  // A song in the Lyric Script: every slide is on the page, so a slide someone has locks itself only (SongScript).
  const reflow = p?.kind === 'song' && (songMode ?? (coarse ? 'canvas' : 'reflow')) === 'reflow';
  const readOnly = deckLocked || (reflow ? ed.id === id && lockState.settling : slideHeld);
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
      useSlidePicks.setState({ ids: [], anchor: undefined });
    };
  }, [app.decks]);
  const [deckTool, setDeckTool] = useState<DeckTool | undefined>();
  const [finderDrop, setFinderDrop] = useState<readonly File[]>();
  // The lock as it is now, for what finishes later (a pasted picture's upload).
  // What was open to change the deck goes with the right to: it would take work that goes nowhere.
  useEffect(() => {
    if (!closed) return;
    setDeckTool((t) => (t === 'shortcuts' || t === 'import' ? t : undefined));
    setImagePick(false);
    setVideoPick(false);
    setSoundPick(false);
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
  const qrId = useQrEdit((s) => s.id);
  useEffect(() => () => editQr(undefined), []);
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
    | { act(id: InsertKindId, draw?: boolean): void; why(): string | undefined; textEffects(): void }
    | undefined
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
  const slide = slideInEdit(p, ed.slideId, ed.shapeWords);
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
  useReadAhead(p, slide?.id, media);

  const { pasteFromUi } = useEditorKeys({
    readOnly,
    canSave: !deckLocked,
    readOnlyNow,
    tools,
    present: presentRef,
    deckKeys,
    inSlides,
    finding: findingRef,
    hidden: hiddenRef,
    studio: studioRef,
    notesDockShown: notesDockShownRef,
    setFinding,
    setDeckTool,
    setGrid,
  });

  const [replacePicId, setReplacePicId] = useState<string | null>(null);
  const [replaceVidId, setReplaceVidId] = useState<string | null>(null);

  /**
   * Files dropped on the editor (Decks): pictures go on the open slide, around the place they were dropped at; the
   * slides of a PowerPoint, PDF or deck file come in after the open slide, or after the one they were dropped on.
   */
  const dropFiles = async (files: File[], at: { x: number; y: number }, onto?: string) => {
    if (deckTool === 'find' || deckTool === 'import') {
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

  const back: Route = from && !planGone ? from : { name: 'library', tab: 'presentations' };
  const onBackClick = (e: React.MouseEvent<HTMLAnchorElement>) => {
    if (e.metaKey || e.ctrlKey || e.shiftKey || e.altKey || e.button !== 0) return;
    if (ed.dirty && p && !(app.decks && !closed)) {
      e.preventDefault();
      void leaveUnsaved(p, { closed, readOnly, decks: app.decks, to: back });
      return;
    }
    const targetHash = routeHash(back);
    const prev = previousAppHash();
    const prevIsDecksHome = prev === '' || prev === '#/' || prev === '#/library';
    if (app.decks && prevIsDecksHome) {
      e.preventDefault();
      goBackOr('#/');
    } else if (!app.decks && prev === targetHash) {
      e.preventDefault();
      goBackOr(targetHash);
    }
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
  /** A deck to look at only, with nothing typed in it before it was closed. */
  const viewing = app.decks && closed === 'view' && !ed.dirty;
  const saveWord = closed
    ? ed.dirty
      ? 'Not saved'
      : closed === 'gone'
        ? 'Not available'
        : viewing && said
          ? said === 'offline'
            ? 'View only · Offline'
            : 'View only · Updates paused'
          : 'View only'
    : app.decks && ed.dirty && !role && !isLocalTransport()
      ? 'Signed out: not saved yet'
      : said === 'offline'
        ? ed.dirty
          ? 'Offline · Not saved yet'
          : 'Offline'
        : ed.saving
          ? 'Saving…'
          : ed.dirty && ed.notYours === ed.draft
            ? 'Not saved'
            : ed.dirty
              ? app.decks
                ? 'Saving…'
                : 'Save'
              : said === 'paused'
                ? 'Saved · Updates paused'
                : 'Saved';
  const saidOff = (!!closed && !viewing) || (ed.dirty && !role);
  // A song in the Lyric Script or a deck in the Speaker Notes view has no stage pane.
  const song = p.kind === 'song';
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
  const template = app.decks && isTemplate(p);
  const banners = (
    <>
      {template && closed !== 'gone' && (
        <TemplateBar p={p} closed={closed} layouts={!!layout} locked={deckLocked} />
      )}
      <DraftBanner id={id} closed={!!closed} margin={BANNER_MARGIN} />
      <EditorBanners
        live={live.has(id)}
        own={
          closed && !(template && closed === 'view' && !ed.dirty) ? (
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
  const insertObjects = (objs: SlideObject[], opts?: { edit?: boolean; draw?: boolean }) => {
    const sl = currentSlide();
    const first = objs[0];
    if (!sl || !first || insertWhyNow()) return;
    setStageLens('canvas');
    // A shape or a line picked with a mouse is drawn on the slide (`drawTool.ts`); under a finger it goes in at once.
    if (opts?.draw && !coarse) {
      stopInlineEditing();
      selectObject(undefined);
      startDraw({ objects: objs, edit: !!opts.edit });
      return;
    }
    putObjects(objs, opts, visibleInsertAt());
  };
  /** Objects put on the slide centred at `at`, or where their boxes say. */
  const putObjects = (objs: SlideObject[], opts?: { edit?: boolean }, at?: { cx: number; cy: number }) => {
    const sl = currentSlide();
    const first = objs[0];
    if (!sl || !first || insertWhyNow()) return;
    const placed0 = at ? placeAtCentre(first, at, sl.objects) : first;
    const dx = placed0.box.x - first.box.x;
    const dy = placed0.box.y - first.box.y;
    const there = objs.map((o, i) =>
      i === 0 ? placed0 : { ...o, box: { ...o.box, x: o.box.x + dx, y: o.box.y + dy } },
    );
    // One shape or text box; the parts of several (a progress bar) lie on each other.
    const placed = there.length === 1 && app.decks ? [colouredHere(p, sl, placed0)] : there;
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
  /** A gallery's picker beside a menu; `close` closes the menu. */
  const picker = (id: InsertKindId, close: () => void) => (
    <InsertPanel
      tools={tools}
      theme={theme}
      initial={id}
      named
      colours={slide ? insertColoursOn(p, slide) : undefined}
      onAction={insertAction}
      onInsert={(objs, _kind, opts) => {
        close();
        insertObjects(objs, opts);
      }}
    />
  );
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
  const openSound = () => {
    selectObject(undefined);
    pickCountdown(undefined);
    setTab('slide');
    setDrawerOpen(true);
    focusSectionSoon('sound');
  };
  const insertAction = (kind: InsertKindId, draw = false) => {
    if (insertWhyNow()) return;
    stopDraw();
    if (kind === 'text') insertObjects([newText(theme, 'Your words', app.decks)], { draw });
    else if (kind === 'image' || kind === 'video') {
      setStageLens('canvas');
      if (kind === 'image') setImagePick(true);
      else setVideoPick(true);
    } else if (kind === 'sound') {
      if (currentSlide()?.audio) openSound();
      else setSoundPick(true);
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
      ? insertGround(p, slide)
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
  /** A press on what a layout draws (`dressing`): whose it is, and the way there. */
  const pressedArt = (artId: string) => {
    const from = p.meta.layouts?.find((l) => l.slide.objects.some((o) => `layout:${o.id}` === artId));
    if (!from) return;
    if (artSaid !== undefined) dismissToast(artSaid);
    artSaid = toast(
      from.id === EVERY_LAYOUT ? 'This is on every slide.' : `This is on the layout “${from.name}”.`,
      'info',
      8000,
      { label: 'Edit layouts', run: () => editLayouts(from.id) },
    );
  };
  const bgId = slide ? shownBackground(p, slide) : p.backgroundMediaId;
  const countdown = slide?.backgroundMediaId ? media(slide.backgroundMediaId)?.countdown : undefined;
  const editText = (objectId?: string) => {
    if (readOnly) return;
    const targetId = objectId ?? ed.objectId;
    if (targetId && targetId !== ed.objectId) selectObject(targetId);
    setTab('object');
    setDrawerOpen(true);
    focusTextEditor();
  };
  const typeIn = (objectId: string, touch: boolean, at: (wordsId: string) => number): boolean => {
    if (readOnly) return false;
    if (!touch) return typeInShape(objectId, at);
    // A finger types in the panel, as in any text box.
    const words = wordsIn(objectId);
    if (words !== undefined) editText(words);
    return words !== undefined;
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
        {obj.type === 'text' || holdsWords(obj) ? (
          <button
            type="button"
            onClick={() => (obj.type === 'text' ? editText() : typeIn(obj.id, true, () => 0))}
          >
            {obj.type === 'text' || wordsOf(slide?.objects ?? [], obj.id) ? 'Edit text' : 'Add text'}
          </button>
        ) : null}
        {qrEditable(obj) && (
          <button type="button" onClick={() => editQr(obj.id)}>
            Change link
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
              (tools.shapes || tools.charts) && insertPanel && slide ? insertColoursOn(p, slide) : undefined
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
        <TouchBar
          add={add}
          addBtn={addBtn}
          app={app}
          canGroup={canGroup}
          closed={closed}
          comments={comments}
          deckLocked={deckLocked}
          duplicate={duplicate}
          ed={ed}
          grouped={grouped}
          insertPanel={insertPanel}
          insertWhy={insertWhy}
          modeSwitch={modeSwitch}
          obj={obj}
          back={back}
          onBackClick={onBackClick}
          p={p}
          pasteFromUi={pasteFromUi}
          readOnly={readOnly}
          remove={remove}
          saveWord={saveWord}
          saidOff={saidOff}
          viewing={viewing}
          scriptStudio={scriptStudio}
          setComments={setComments}
          setFinding={setFinding}
          setImagePick={setImagePick}
          setInsertPanel={setInsertPanel}
          setRevisions={setRevisions}
          setVideoPick={setVideoPick}
          slide={slide}
          theme={theme}
          tools={tools}
          z={z}
        />
      ) : app.decks ? (
        <DecksHeader
          p={p}
          slide={slide}
          obj={obj}
          deckLocked={deckLocked}
          closed={closed}
          readOnly={readOnly}
          saveWord={saveWord}
          saidOff={saidOff}
          viewing={viewing}
          canSave={!deckLocked && ed.dirty && !ed.saving}
          onSave={() => void save()}
          onBack={onBackClick}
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
          onInsert={(k) => insertAction(k, k === 'text')}
          picker={picker}
          island={
            <InsertIsland
              tools={tools}
              theme={theme}
              icons
              only={DECKS_ISLAND}
              blocked={insertWhy}
              onAction={insertAction}
              colours={() =>
                (tools.shapes || tools.charts) && slide ? insertColoursOn(p, slide) : undefined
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
        <BoothBar
          activeLensLook={activeLensLook}
          add={add}
          closed={closed}
          deckLocked={deckLocked}
          drawerOpen={drawerOpen}
          ed={ed}
          finding={finding}
          focusMode={focusMode}
          insertAction={insertAction}
          insertObjects={insertObjects}
          insertWhy={insertWhy}
          modeSwitch={modeSwitch}
          back={back}
          onBackClick={onBackClick}
          openDrawerTab={openDrawerTab}
          p={p}
          panelTabs={panelTabs}
          readOnly={readOnly}
          saveWord={saveWord}
          scriptStudio={scriptStudio}
          setBgPick={setBgPick}
          setFinding={setFinding}
          setImagePick={setImagePick}
          setRevisions={setRevisions}
          setVideoPick={setVideoPick}
          slide={slide}
          theme={theme}
          toggleFullScreen={toggleFullScreen}
          tools={tools}
          zoom={zoom}
        />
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
            holderOf={(slideId) => {
              const other = heldBy(slideId, lockState);
              return other && (other.name || 'Someone else');
            }}
            banners={
              <>
                <LockBar slideId={slide?.id} />
                {banners}
              </>
            }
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
              onSound={() => {
                setGrid(false);
                openSound();
              }}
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
                    onZoomStep={(by) => setZoom(zoomBy(useEditor.getState().ui.zoom, by))}
                    avoidTopRight={finding ? { w: 344, h: 430 } : undefined}
                    onEditText={editText}
                    onTypeIn={typeIn}
                    onDraw={(objs, edit, at) =>
                      putObjects(
                        objs,
                        { edit },
                        at === 'middle' ? visibleInsertAt() : at && { cx: at.x, cy: at.y },
                      )
                    }
                    {...(app.decks
                      ? {
                          verses: layout ? undefined : p,
                          dressing: dressed,
                          deckGuides: p.meta.guides,
                          onGuides: deckLocked
                            ? undefined
                            : (guides) => change((q) => ({ ...q, meta: { ...q.meta, guides } })),
                          onPickPicture: layout
                            ? undefined
                            : (id) =>
                                isQrPlace(slide?.objects.find((o) => o.id === id))
                                  ? editQr(id)
                                  : setReplacePicId(id),
                          onDropFiles: (files, at) => void dropFiles(files, at),
                          spelling: !layout,
                          onArt: layout || deckLocked ? undefined : pressedArt,
                          frames: !!layout,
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
                                  act: (k, draw) => insertRef.current?.act(k, draw),
                                  picker,
                                },
                              }
                            : {}),
                          layout: !!layout,
                          decks: app.decks,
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
              <ScreensDock
                looksShown={looksShown}
                setLooksOpen={setLooksOpen}
                shownLooks={shownLooks}
                stageLens={stageLens}
              />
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
            <SidePanel
              chosenCountdown={chosenCountdown}
              coarse={coarse}
              countdown={countdown}
              ed={ed}
              obj={obj}
              openCountdown={openCountdown}
              p={p}
              panelTabs={panelTabs}
              readOnly={readOnly}
              slide={slide}
              tab={tab}
            />
          )}
        </>
      )}
      {qrId && !readOnly && <QrDialog key={qrId} id={qrId} onClose={() => editQr(undefined)} />}
      {app.decks && deckTool === 'link' && <LinkDialog onClose={() => setDeckTool(undefined)} />}
      {app.decks && deckTool === 'alt' && <AltDialog onClose={() => setDeckTool(undefined)} />}
      {app.decks && deckTool === 'shortcuts' && <ShortcutsDialog onClose={() => setDeckTool(undefined)} />}
      {app.decks && deckTool === 'characters' && (
        <CharactersDialog
          onClose={() => setDeckTool(undefined)}
          onInsert={(c) =>
            insertCharacters(c, () => {
              insertObjects([newText(theme, c, app.decks)], { edit: true });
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
      {app.decks && deckTool === 'import' && (
        <ImportDialog
          p={p}
          slideId={slide?.id}
          blocked={
            closed
              ? closedToast(closed)
              : layout
                ? 'Close the layouts to add slides to this deck.'
                : undefined
          }
          dropped={finderDrop}
          onFiles={(into, files) => {
            setFinderDrop(into === 'some' ? files : undefined);
            setDeckTool(into === 'some' ? 'find' : undefined);
            if (into === 'new') app.importNew?.(files, p);
            else if (into === 'all' && app.slidesFrom)
              void insertSlides(files, app.slidesFrom, slide?.id, () => !closedNow(id));
          }}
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
              : deckTool === 'import'
                ? 'Drop to import'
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
      <MediaPickers
        add={add}
        bgPick={bgPick}
        countdown={countdown}
        imagePick={imagePick}
        media={media}
        openCountdown={openCountdown}
        openSound={openSound}
        p={p}
        readOnly={readOnly}
        readOnlyNow={readOnlyNow}
        replacePicId={replacePicId}
        replaceVidId={replaceVidId}
        setBgPick={setBgPick}
        setImagePick={setImagePick}
        setReplacePicId={setReplacePicId}
        setReplaceVidId={setReplaceVidId}
        setSoundPick={setSoundPick}
        setVideoPick={setVideoPick}
        slide={slide}
        soundPick={soundPick}
        videoPick={videoPick}
      />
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
